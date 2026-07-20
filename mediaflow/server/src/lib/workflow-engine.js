import { randomUUID } from 'crypto';
import {
  scanQueue, encodeQueue, verifyQueue, audioRemoveQueue,
  audioPatchQueue, foreignScanQueue,
} from '../jobs/queues.js';
import db from '../db/index.js';
import { parseFilename, applyPattern } from '../api/naming.js';
import { renameSync, existsSync } from 'fs';
import { dirname, join } from 'path';

const ACTION_TO_QUEUE = {
  'analyze':        scanQueue,
  'encode':         encodeQueue,
  'fix-audio-sync': audioPatchQueue,
  'remove-tracks':  audioRemoveQueue,
  'foreign-scan':   foreignScanQueue,
  'verify':         verifyQueue,
};

function buildActionSteps(flow) {
  const { nodes = [], edges = [] } = flow;
  if (!nodes.length) return [];

  const adj = {};
  for (const e of edges) {
    if (!adj[e.source]) adj[e.source] = [];
    adj[e.source].push(e.target);
  }

  const hasIncoming = new Set(edges.map(e => e.target));
  const starts = nodes.filter(n => !hasIncoming.has(n.id));

  const visited = new Set();
  const queue = starts.map(n => n.id);
  const order = [];

  while (queue.length) {
    const id = queue.shift();
    if (visited.has(id)) continue;
    visited.add(id);
    const node = nodes.find(n => n.id === id);
    if (node) order.push(node);
    for (const next of (adj[id] || [])) queue.push(next);
  }

  return order
    .filter(n => n.data?.actionType)
    .map(n => ({ actionType: n.data.actionType, config: n.data.config || {} }));
}

// Execute inline steps from the front of the array, return index of first queue step.
async function consumeLeadingInlineSteps(steps, mediaId) {
  let i = 0;
  for (; i < steps.length; i++) {
    const { actionType, config = {} } = steps[i];
    if (actionType === 'rename') {
      await performRename(mediaId, config).catch(e => console.warn('[workflow:rename]', e.message));
    } else if (actionType === 'plex-refresh') {
      const cfg = resolvePlexConfig(config);
      if (cfg) firePlexRefresh(cfg).catch(e => console.warn('[workflow:plex-refresh]', e.message));
    } else {
      break;
    }
  }
  return i;
}

export async function executeWorkflow(flow, mediaId) {
  const steps = buildActionSteps(flow);
  if (!steps.length) return 0;

  // Run any leading inline steps (rename, plex-refresh) synchronously first
  const idx = await consumeLeadingInlineSteps(steps, mediaId);

  if (idx >= steps.length) return steps.length; // all inline steps, nothing to queue

  // Queue only the first BullMQ step; store the rest in workflow_runs
  const first = steps[idx];
  const remaining = steps.slice(idx + 1);

  const q = ACTION_TO_QUEUE[first.actionType];
  if (!q) {
    console.warn('[workflow] Unknown action type:', first.actionType);
    return idx;
  }

  const runId = randomUUID();
  const job = await q.add(
    first.actionType,
    { mediaId, workflowRunId: runId, ...first.config },
    { attempts: 2, backoff: { type: 'fixed', delay: 5000 } }
  );

  db.prepare(
    `INSERT INTO workflow_runs (id, media_id, pending_steps, current_job_id, status) VALUES (?, ?, ?, ?, 'running')`
  ).run(runId, mediaId, JSON.stringify(remaining), job.id);

  return steps.length;
}

// Called by bridgeQueueEvents on job completion — advances the workflow to its next step.
export async function advanceWorkflowOnJobComplete(jobId) {
  const run = db.prepare(
    "SELECT * FROM workflow_runs WHERE current_job_id = ? AND status = 'running'"
  ).get(jobId);
  if (!run) return;

  const steps = JSON.parse(run.pending_steps);

  if (!steps.length) {
    db.prepare("UPDATE workflow_runs SET status = 'completed', current_job_id = NULL WHERE id = ?").run(run.id);
    return;
  }

  // Execute any inline steps at the head of the remaining list
  const idx = await consumeLeadingInlineSteps(steps, run.media_id);

  if (idx >= steps.length) {
    db.prepare("UPDATE workflow_runs SET status = 'completed', current_job_id = NULL WHERE id = ?").run(run.id);
    return;
  }

  const next = steps[idx];
  const remaining = steps.slice(idx + 1);

  const q = ACTION_TO_QUEUE[next.actionType];
  if (!q) {
    console.warn('[workflow] Unknown action type in run', run.id, ':', next.actionType);
    db.prepare("UPDATE workflow_runs SET status = 'failed', current_job_id = NULL WHERE id = ?").run(run.id);
    return;
  }

  const job = await q.add(
    next.actionType,
    { mediaId: run.media_id, workflowRunId: run.id, ...next.config },
    { attempts: 2, backoff: { type: 'fixed', delay: 5000 } }
  );

  db.prepare(
    "UPDATE workflow_runs SET current_job_id = ?, pending_steps = ? WHERE id = ?"
  ).run(job.id, JSON.stringify(remaining), run.id);
}

// Called by bridgeQueueEvents on job failure — marks the workflow run as failed.
export function failWorkflowOnJobFailed(jobId) {
  db.prepare(
    "UPDATE workflow_runs SET status = 'failed', current_job_id = NULL WHERE current_job_id = ? AND status = 'running'"
  ).run(jobId);
}

export async function runWorkflowsForEvent(type, mediaId) {
  const workflows = db.prepare('SELECT * FROM workflows WHERE enabled = 1').all();
  let total = 0;
  for (const wf of workflows) {
    const flow = JSON.parse(wf.flow_json);
    const hasTrigger = flow.nodes.some(n => n.data?.triggerType === type);
    if (!hasTrigger) continue;
    total += await executeWorkflow(flow, mediaId);
  }
  return total;
}

async function performRename(mediaId, { pattern = '{Title} ({Year})' } = {}) {
  const row = db.prepare('SELECT * FROM media_files WHERE id = ?').get(mediaId);
  if (!row) return;

  const parsed = parseFilename(row.filename);
  const newFilename = applyPattern(pattern, parsed, row);
  if (newFilename === row.filename) return;

  const newPath = join(dirname(row.path), newFilename);
  if (!existsSync(row.path)) throw new Error('File not found on disk');
  if (existsSync(newPath)) throw new Error(`Target already exists: ${newFilename}`);

  const batchId = `rename-${Date.now()}`;
  renameSync(row.path, newPath);
  db.prepare(`
    INSERT INTO rename_log (batch_id, media_id, old_filename, new_filename, old_path, new_path)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(batchId, mediaId, row.filename, newFilename, row.path, newPath);
  db.prepare('UPDATE media_files SET filename = ?, path = ? WHERE id = ?')
    .run(newFilename, newPath, mediaId);
}

function resolvePlexConfig(config) {
  if (config.plexUrl && config.plexToken) return config;
  const svc = db.prepare("SELECT * FROM services WHERE type = 'plex' AND enabled = 1 LIMIT 1").get();
  if (!svc) return null;
  return { ...config, plexUrl: svc.url, plexToken: svc.token };
}

async function firePlexRefresh({ plexUrl, plexToken, sectionId, refreshMode }) {
  const base = plexUrl.replace(/\/$/, '');
  const path = sectionId
    ? `/library/sections/${sectionId}/refresh`
    : '/library/sections/all/refresh';
  const url = `${base}${path}?X-Plex-Token=${plexToken}`;
  const res = await fetch(url, { method: 'GET' });
  if (!res.ok) throw new Error(`Plex HTTP ${res.status}`);
}

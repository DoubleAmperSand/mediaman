import { randomUUID } from 'crypto';
import {
  scanQueue, encodeQueue, verifyQueue, audioRemoveQueue,
  audioPatchQueue, audioSyncQueue, foreignScanQueue, trackRemoveQueue,
} from '../jobs/queues.js';
import db from '../db/index.js';
import { parseFilename, applyPattern } from '../api/naming.js';
import { renameSync, existsSync } from 'fs';
import { dirname, join } from 'path';

const ACTION_TO_QUEUE = {
  'analyze':        scanQueue,
  'encode':         encodeQueue,
  'fix-audio-sync': audioSyncQueue,
  'remove-tracks':  trackRemoveQueue,
  'foreign-scan':   foreignScanQueue,
  'verify':         verifyQueue,
};

// Maps workflow actionType → jobs table type (what the UI displays)
const ACTION_TO_JOB_TYPE = {
  'analyze':        'scan',
  'encode':         'encode',
  'fix-audio-sync': 'audio-sync',
  'remove-tracks':  'track-remove',
  'foreign-scan':   'foreign-scan',
  'verify':         'verify',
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

export async function executeWorkflow(flow, mediaId, workflowId = null) {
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

  const media = db.prepare('SELECT path FROM media_files WHERE id = ?').get(mediaId);
  const runId = randomUUID();
  const jobId = randomUUID();
  const jobType = ACTION_TO_JOB_TYPE[first.actionType] || first.actionType;

  let extraData = {};
  if (first.actionType === 'remove-tracks') {
    const { audioIndices, subtitleIndices } = resolveTrackIndices(mediaId, first.config);
    if (audioIndices.length === 0 && subtitleIndices.length === 0) {
      console.log(`[workflow] remove-tracks: no tracks to remove for media ${mediaId}, skipping step`);
      return idx; // nothing to do, treat as if no queue step
    }
    extraData = { audioIndices, subtitleIndices };
  }

  const data = { mediaId, filePath: media?.path, workflowRunId: runId, ...first.config, ...extraData };

  await q.add(first.actionType, data, { jobId, attempts: 2, backoff: { type: 'fixed', delay: 5000 } });

  db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data, workflow_run_id) VALUES (?, ?, ?, ?, ?)')
    .run(jobId, jobType, 'pending', JSON.stringify(data), runId);

  db.prepare(
    `INSERT INTO workflow_runs (id, media_id, workflow_id, pending_steps, current_job_id, status) VALUES (?, ?, ?, ?, ?, 'running')`
  ).run(runId, mediaId, workflowId, JSON.stringify(remaining), jobId);

  return steps.length;
}

// Called by bridgeQueueEvents on job completion — advances the workflow to its next step.
export async function advanceWorkflowOnJobComplete(jobId) {
  // Atomic claim: read + clear current_job_id in a single transaction so that
  // double-fire from BullMQ reconnects cannot advance the workflow twice.
  let run;
  const claimed = db.transaction(() => {
    run = db.prepare("SELECT * FROM workflow_runs WHERE current_job_id = ? AND status = 'running'").get(jobId);
    if (!run) return false;
    const r = db.prepare("UPDATE workflow_runs SET current_job_id = NULL WHERE id = ? AND current_job_id = ?").run(run.id, jobId);
    return r.changes === 1;
  })();
  if (!claimed || !run) return;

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

  const media = db.prepare('SELECT path FROM media_files WHERE id = ?').get(run.media_id);
  const nextJobId = randomUUID();
  const jobType = ACTION_TO_JOB_TYPE[next.actionType] || next.actionType;

  let extraData = {};
  if (next.actionType === 'remove-tracks') {
    const { audioIndices, subtitleIndices } = resolveTrackIndices(run.media_id, next.config);
    if (audioIndices.length === 0 && subtitleIndices.length === 0) {
      console.log(`[workflow] remove-tracks: no tracks to remove for media ${run.media_id}, skipping step`);
      db.prepare("UPDATE workflow_runs SET current_job_id = NULL, pending_steps = ? WHERE id = ?")
        .run(JSON.stringify(remaining), run.id);
      if (!remaining.length) {
        db.prepare("UPDATE workflow_runs SET status = 'completed', current_job_id = NULL WHERE id = ?").run(run.id);
      }
      return;
    }
    extraData = { audioIndices, subtitleIndices };
  }

  const data = { mediaId: run.media_id, filePath: media?.path, workflowRunId: run.id, ...next.config, ...extraData };

  await q.add(next.actionType, data, { jobId: nextJobId, attempts: 2, backoff: { type: 'fixed', delay: 5000 } });

  db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data, workflow_run_id) VALUES (?, ?, ?, ?, ?)')
    .run(nextJobId, jobType, 'pending', JSON.stringify(data), run.id);

  db.prepare(
    "UPDATE workflow_runs SET current_job_id = ?, pending_steps = ? WHERE id = ?"
  ).run(nextJobId, JSON.stringify(remaining), run.id);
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
    total += await executeWorkflow(flow, mediaId, wf.id);
  }
  return total;
}

function resolveTrackIndices(mediaId, config) {
  const {
    keepLanguages = [],
    removeCommentary = false,
    removeDescriptive = false,
    keepSubtitleLangs = [],
    keepForcedSubsOnly = false,
    removeAllSubs = false,
  } = config;

  const row = db.prepare('SELECT audio_tracks, subtitle_tracks FROM media_files WHERE id = ?').get(mediaId);
  if (!row) return { audioIndices: [], subtitleIndices: [] };

  const audioTracks    = JSON.parse(row.audio_tracks    || '[]');
  const subtitleTracks = JSON.parse(row.subtitle_tracks || '[]');

  const keepLangsLower = keepLanguages.map(l => l.toLowerCase());
  const audioIndices = audioTracks
    .filter(t => {
      const lang = (t.language || 'und').toLowerCase();
      if (keepLangsLower.length && !keepLangsLower.includes(lang)) return true;
      if (removeCommentary   && /commentary/i.test(t.title || ''))                          return true;
      if (removeDescriptive  && /descriptive|description|visually.?impaired|\bvi\b/i.test(t.title || '')) return true;
      return false;
    })
    .map(t => t.index);

  let subtitleIndices = [];
  if (removeAllSubs) {
    subtitleIndices = subtitleTracks.map(t => t.index);
  } else {
    const keepSubLangsLower = keepSubtitleLangs.map(l => l.toLowerCase());
    subtitleIndices = subtitleTracks
      .filter(t => {
        const lang = (t.language || 'und').toLowerCase();
        if (keepSubLangsLower.length && !keepSubLangsLower.includes(lang)) return true;
        if (keepForcedSubsOnly && !t.forced) return true;
        return false;
      })
      .map(t => t.index);
  }

  return { audioIndices, subtitleIndices };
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

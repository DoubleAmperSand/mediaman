import { Router } from 'express';
import { randomUUID } from 'crypto';
import db from '../db/index.js';
import { executeWorkflow } from '../lib/workflow-engine.js';
import { explainJobError } from '../lib/error-explain.js';

const router = Router();

// ── Workflow CRUD ─────────────────────────────────────────────────────────────

router.get('/workflows', (req, res) => {
  const rows = db.prepare('SELECT * FROM workflows ORDER BY created_at DESC').all();
  res.json(rows.map(r => ({ ...r, flow_json: JSON.parse(r.flow_json), enabled: !!r.enabled })));
});

router.post('/workflows', (req, res) => {
  const { name = 'New Workflow', flow_json = { nodes: [], edges: [] } } = req.body;
  const id = randomUUID();
  db.prepare('INSERT INTO workflows (id, name, flow_json) VALUES (?, ?, ?)')
    .run(id, name, JSON.stringify(flow_json));
  res.json({ id, name, enabled: true, flow_json });
});

router.put('/workflows/:id', (req, res) => {
  const { name, flow_json, enabled } = req.body;
  const wf = db.prepare('SELECT * FROM workflows WHERE id = ?').get(req.params.id);
  if (!wf) return res.status(404).json({ error: 'Not found' });

  db.prepare(`
    UPDATE workflows SET
      name       = COALESCE(?, name),
      flow_json  = COALESCE(?, flow_json),
      enabled    = COALESCE(?, enabled),
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(
    name ?? null,
    flow_json ? JSON.stringify(flow_json) : null,
    enabled !== undefined ? (enabled ? 1 : 0) : null,
    req.params.id,
  );
  res.json({ ok: true });
});

router.delete('/workflows/:id', (req, res) => {
  db.prepare('DELETE FROM workflows WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ── Workflow run history ──────────────────────────────────────────────────────

router.get('/workflow-runs', (req, res) => {
  const { page = 1, limit = 30 } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);

  const total = db.prepare('SELECT COUNT(*) as n FROM workflow_runs').get().n;
  const runs  = db.prepare(`
    SELECT wr.*, w.name as workflow_name, mf.filename as media_filename, mf.path as media_path
    FROM workflow_runs wr
    LEFT JOIN workflows w ON wr.workflow_id = w.id
    LEFT JOIN media_files mf ON wr.media_id = mf.id
    ORDER BY wr.created_at DESC
    LIMIT ? OFFSET ?
  `).all(parseInt(limit), offset);

  const runIds = runs.map(r => r.id);
  let jobsByRun = {};
  if (runIds.length) {
    const placeholders = runIds.map(() => '?').join(',');
    const jobRows = db.prepare(
      `SELECT id, type, status, error, created_at, data, workflow_run_id FROM jobs WHERE workflow_run_id IN (${placeholders}) ORDER BY created_at ASC`
    ).all(...runIds);
    for (const j of jobRows) {
      if (!jobsByRun[j.workflow_run_id]) jobsByRun[j.workflow_run_id] = [];
      jobsByRun[j.workflow_run_id].push({ ...j, data: JSON.parse(j.data || '{}'), explanation: explainJobError(j) });
    }
  }

  res.json({
    total,
    data: runs.map(r => ({
      ...r,
      jobs: jobsByRun[r.id] || [],
    })),
  });
});

// ── Manual run ────────────────────────────────────────────────────────────────

router.post('/workflows/:id/run', async (req, res) => {
  const { mediaId } = req.body;
  if (!mediaId) return res.status(400).json({ error: 'mediaId required' });

  const wf = db.prepare('SELECT * FROM workflows WHERE id = ?').get(req.params.id);
  if (!wf) return res.status(404).json({ error: 'Workflow not found' });

  const flow = JSON.parse(wf.flow_json);
  const queued = await executeWorkflow(flow, mediaId, wf.id);
  res.json({ ok: true, jobsQueued: queued });
});

// ── Auto-register webhook with Sonarr / Radarr ───────────────────────────────

router.post('/register-webhook', async (req, res) => {
  const { type, serviceId, webhookUrl } = req.body;
  if (!type || !serviceId || !webhookUrl) {
    return res.status(400).json({ error: 'type, serviceId and webhookUrl required' });
  }

  const svc = db.prepare('SELECT * FROM services WHERE id = ? AND type = ?').get(serviceId, type);
  if (!svc) return res.status(404).json({ error: 'Service not found' });

  try {
    if (type === 'sonarr') await registerSonarrWebhook(svc, webhookUrl);
    else if (type === 'radarr') await registerRadarrWebhook(svc, webhookUrl);
    else return res.status(400).json({ error: 'Unsupported type' });
    res.json({ ok: true });
  } catch (err) {
    console.error('[register-webhook]', err.message);
    res.status(502).json({ error: err.message });
  }
});

async function registerSonarrWebhook(svc, webhookUrl) {
  const base    = svc.url.replace(/\/$/, '');
  const headers = { 'X-Api-Key': svc.api_key, 'Content-Type': 'application/json' };

  // Remove existing MediaMan notifications to avoid duplicates
  const existing = await fetch(`${base}/api/v3/notification`, { headers }).then(r => r.json());
  for (const n of existing) {
    if (n.name === 'MediaMan') {
      await fetch(`${base}/api/v3/notification/${n.id}`, { method: 'DELETE', headers });
    }
  }

  const body = {
    name: 'MediaMan',
    implementation: 'Webhook',
    implementationName: 'Webhook',
    configContract: 'WebhookSettings',
    onGrab: false, onDownload: true, onUpgrade: true, onRename: true,
    onSeriesAdd: false, onSeriesDelete: false, onEpisodeFileDelete: false,
    onEpisodeFileDeleteForUpgrade: false, onHealthIssue: false,
    onHealthRestored: false, onApplicationUpdate: false,
    onManualInteractionRequired: false, includeHealthWarnings: false,
    fields: [
      { name: 'url', value: webhookUrl },
      { name: 'method', value: 1 },
      { name: 'username', value: '' },
      { name: 'password', value: '' },
    ],
  };

  const r = await fetch(`${base}/api/v3/notification`, {
    method: 'POST', headers, body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Sonarr API returned ${r.status}`);
}

async function registerRadarrWebhook(svc, webhookUrl) {
  const base    = svc.url.replace(/\/$/, '');
  const headers = { 'X-Api-Key': svc.api_key, 'Content-Type': 'application/json' };

  const existing = await fetch(`${base}/api/v3/notification`, { headers }).then(r => r.json());
  for (const n of existing) {
    if (n.name === 'MediaMan') {
      await fetch(`${base}/api/v3/notification/${n.id}`, { method: 'DELETE', headers });
    }
  }

  const body = {
    name: 'MediaMan',
    implementation: 'Webhook',
    implementationName: 'Webhook',
    configContract: 'WebhookSettings',
    onGrab: false, onDownload: true, onUpgrade: true, onRename: false,
    onMovieAdded: false, onMovieDelete: false, onMovieFileDelete: false,
    onMovieFileDeleteForUpgrade: false, onHealthIssue: false,
    onHealthRestored: false, onApplicationUpdate: false,
    onManualInteractionRequired: false, includeHealthWarnings: false,
    fields: [
      { name: 'url', value: webhookUrl },
      { name: 'method', value: 1 },
    ],
  };

  const r = await fetch(`${base}/api/v3/notification`, {
    method: 'POST', headers, body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Radarr API returned ${r.status}`);
}

export default router;

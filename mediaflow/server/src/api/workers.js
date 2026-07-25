import { Router } from 'express';
import db from '../db/index.js';
import { requireAuth, requireWorkerSecret } from '../lib/auth.js';

const router = Router();

router.get('/', requireAuth, (req, res) => {
  const workers = db.prepare('SELECT * FROM workers ORDER BY created_at DESC').all();
  const now = Date.now();
  const result = workers.map(w => ({
    ...w,
    status: (now - new Date(w.last_heartbeat).getTime()) > 30000 ? 'offline' : w.status
  }));
  res.json(result);
});

router.post('/register', requireWorkerSecret, (req, res) => {
  const { id, name, host, has_gpu = 0, max_concurrent = 2, control_url } = req.body;
  if (!id) return res.status(400).json({ error: 'id required' });

  // Replace any prior entries with the same name — a new registration means the old container is gone
  db.prepare(`DELETE FROM workers WHERE name = ? AND id != ?`).run(name || id, id);

  db.prepare(`
    INSERT INTO workers (id, name, host, has_gpu, max_concurrent, control_url, status, last_heartbeat)
    VALUES (?, ?, ?, ?, ?, ?, 'online', CURRENT_TIMESTAMP)
    ON CONFLICT(id) DO UPDATE SET
      name           = excluded.name,
      host           = excluded.host,
      has_gpu        = excluded.has_gpu,
      max_concurrent = excluded.max_concurrent,
      control_url    = excluded.control_url,
      status         = 'online',
      paused         = 0,
      last_heartbeat = CURRENT_TIMESTAMP
  `).run(id, name || id, host || req.ip || null, has_gpu ? 1 : 0, max_concurrent, control_url || null);

  res.json({ ok: true, id });
});

router.put('/:id/heartbeat', requireWorkerSecret, (req, res) => {
  const { current_job, status = 'online' } = req.body;
  db.prepare(`
    UPDATE workers
    SET last_heartbeat = CURRENT_TIMESTAMP, status = ?, current_job = ?
    WHERE id = ?
  `).run(status, current_job || null, req.params.id);
  res.json({ ok: true });
});

// POST /api/workers/:id/command — proxy a control command to the worker's control server
router.post('/:id/command', requireAuth, async (req, res) => {
  const { command, value } = req.body;
  if (!command) return res.status(400).json({ error: 'command required' });

  const worker = db.prepare('SELECT * FROM workers WHERE id = ?').get(req.params.id);
  if (!worker) return res.status(404).json({ error: 'Worker not found' });

  if (!worker.control_url) {
    return res.status(400).json({ error: 'Worker has no control_url — it may be running an older version' });
  }

  try {
    const r = await fetch(`${worker.control_url}/api/command`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ command, value }),
      signal:  AbortSignal.timeout(8000)
    });
    const data = await r.json();
    if (!r.ok) return res.status(502).json({ error: data.error || 'Worker returned an error' });

    // Mirror paused state in DB for the UI
    if (command === 'pause')  db.prepare("UPDATE workers SET paused=1, status='paused' WHERE id=?").run(req.params.id);
    if (command === 'resume') db.prepare("UPDATE workers SET paused=0, status='online' WHERE id=?").run(req.params.id);
    if (command === 'set-concurrency' && value) {
      db.prepare("UPDATE workers SET max_concurrent=? WHERE id=?").run(parseInt(value), req.params.id);
    }

    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: `Could not reach worker: ${e.message}` });
  }
});

router.delete('/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM workers WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

export default router;

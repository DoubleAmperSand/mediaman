import { Router } from 'express';
import { randomBytes } from 'crypto';
import db from '../db/index.js';
import { publicRedisUrl } from '../lib/redis-url.js';
import { requireAuth, requireWorkerAuth, requireWorkerSecret, generateWorkerToken } from '../lib/auth.js';

const router = Router();

// The longest path prefix shared by every library, e.g. ['/Media/TV', '/Media/Movies'] -> '/Media'.
// Workers use this to translate server-side paths onto their own mount point. Returning it at
// pair time means the operator never has to work out SERVER_MEDIA_PATH by hand — getting it
// wrong silently disables translation and every job fails with "Source file not accessible".
function serverMediaRoot() {
  const paths = db.prepare('SELECT path FROM libraries').all().map(r => r.path).filter(Boolean);
  if (!paths.length) return '';

  const split = paths.map(p => p.split('/').filter(Boolean));
  const common = [];
  for (let i = 0; i < split[0].length; i++) {
    const seg = split[0][i];
    if (!split.every(parts => parts[i] === seg)) break;
    common.push(seg);
  }
  // A single library yields its own directory; step up so the prefix is the media root.
  if (paths.length === 1 && common.length > 1) common.pop();
  return common.length ? '/' + common.join('/') : '';
}

router.get('/', requireAuth, (req, res) => {
  const workers = db.prepare('SELECT * FROM workers ORDER BY created_at DESC').all();
  const now = Date.now();
  // last_heartbeat is SQLite's CURRENT_TIMESTAMP: UTC, but written without a zone
  // ("2026-11-29 03:30:00"). new Date() would read that as local time, so with TZ set (e.g.
  // Pacific/Auckland) every worker looked hours stale and showed offline. Parse it as UTC.
  const seenMs = ts => ts ? Date.parse(String(ts).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? '' : 'Z')) : NaN;
  const result = workers.map(w => {
    const age = now - seenMs(w.last_heartbeat);
    return { ...w, status: !(age <= 30000) ? 'offline' : w.status };
  });
  res.json(result);
});

router.post('/register', requireWorkerAuth, (req, res) => {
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

router.put('/:id/heartbeat', requireWorkerAuth, (req, res) => {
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

// ── Pairing code system ───────────────────────────────────────────────────────

router.post('/pairing-code', requireAuth, (req, res) => {
  db.prepare("DELETE FROM pairing_codes WHERE expires_at < datetime('now')").run();
  const code      = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  db.prepare("INSERT OR REPLACE INTO pairing_codes (code, expires_at, used) VALUES (?, datetime('now', '+10 minutes'), 0)").run(code);
  res.json({ ok: true, code, expiresAt });
});

router.post('/pair', (req, res) => {
  const { code, workerId, workerName } = req.body;
  if (!code || !workerId) return res.status(400).json({ error: 'code and workerId required' });

  const row = db.prepare(
    "SELECT * FROM pairing_codes WHERE code = ? AND used = 0 AND expires_at > datetime('now')"
  ).get(code);
  if (!row) return res.status(400).json({ error: 'Invalid or expired pairing code' });

  db.prepare("UPDATE pairing_codes SET used = 1 WHERE code = ?").run(code);

  const token = generateWorkerToken();

  const updated = db.prepare("UPDATE workers SET token = ? WHERE id = ?").run(token, workerId).changes;
  if (!updated) {
    db.prepare("INSERT INTO workers (id, name, token) VALUES (?, ?, ?)").run(workerId, workerName || workerId, token);
  }

  // The worker reached us at req.hostname, so that's where it can reach a bundled Redis too.
  res.json({ ok: true, token, mediaRoot: serverMediaRoot(), redisUrl: publicRedisUrl(req.hostname) });
});

export default router;

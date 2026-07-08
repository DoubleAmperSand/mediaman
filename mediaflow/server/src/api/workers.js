import { Router } from 'express';
import db from '../db/index.js';

const router = Router();

router.get('/', (req, res) => {
  const workers = db.prepare('SELECT * FROM workers ORDER BY created_at DESC').all();
  const now = Date.now();
  const result = workers.map(w => ({
    ...w,
    status: (now - new Date(w.last_heartbeat).getTime()) > 30000 ? 'offline' : w.status
  }));
  res.json(result);
});

router.post('/register', (req, res) => {
  const { id, name, host, has_gpu = 0, max_concurrent = 2 } = req.body;
  if (!id) return res.status(400).json({ error: 'id required' });

  db.prepare(`
    INSERT INTO workers (id, name, host, has_gpu, max_concurrent, status, last_heartbeat)
    VALUES (?, ?, ?, ?, ?, 'online', CURRENT_TIMESTAMP)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      host = excluded.host,
      has_gpu = excluded.has_gpu,
      max_concurrent = excluded.max_concurrent,
      status = 'online',
      last_heartbeat = CURRENT_TIMESTAMP
  `).run(id, name || id, host || null, has_gpu ? 1 : 0, max_concurrent);

  res.json({ ok: true, id });
});

router.put('/:id/heartbeat', (req, res) => {
  const { current_job, status = 'online' } = req.body;
  db.prepare(`
    UPDATE workers
    SET last_heartbeat = CURRENT_TIMESTAMP, status = ?, current_job = ?
    WHERE id = ?
  `).run(status, current_job || null, req.params.id);
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM workers WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

export default router;

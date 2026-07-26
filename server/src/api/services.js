import { Router } from 'express';
import db from '../db/index.js';
import { testPlexConnection } from '../lib/plex.js';
import { testArrConnection } from '../lib/arr.js';

const router = Router();

function sanitize(row) {
  // Never send credentials in list/get responses — UI only needs to know if they're set
  return {
    id: row.id, type: row.type, name: row.name, url: row.url,
    poll_interval: row.poll_interval, enabled: !!row.enabled,
    has_api_key: !!row.api_key, has_token: !!row.token,
  };
}

router.get('/', (req, res) => {
  const { type } = req.query;
  const rows = type
    ? db.prepare('SELECT * FROM services WHERE type = ? ORDER BY id').all(type)
    : db.prepare('SELECT * FROM services ORDER BY type, id').all();
  res.json(rows.map(sanitize));
});

router.post('/', (req, res) => {
  const { type, name, url, api_key, token, poll_interval, enabled } = req.body;
  if (!type || !name || !url) return res.status(400).json({ error: 'type, name, url required' });
  const r = db.prepare(
    'INSERT INTO services (type, name, url, api_key, token, poll_interval, enabled) VALUES (?,?,?,?,?,?,?)'
  ).run(type, name, url, api_key || null, token || null, poll_interval || 15, enabled !== undefined ? (enabled ? 1 : 0) : 1);
  res.json({ id: r.lastInsertRowid, ok: true });
});

router.put('/:id', (req, res) => {
  const { name, url, api_key, token, poll_interval, enabled } = req.body;
  const svc = db.prepare('SELECT * FROM services WHERE id = ?').get(req.params.id);
  if (!svc) return res.status(404).json({ error: 'Not found' });
  // Only update credentials if a new non-empty value is provided
  db.prepare(
    'UPDATE services SET name=?, url=?, api_key=?, token=?, poll_interval=?, enabled=? WHERE id=?'
  ).run(
    name, url,
    api_key || svc.api_key,
    token  || svc.token,
    poll_interval || 15,
    enabled ? 1 : 0,
    req.params.id
  );
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM services WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

router.post('/:id/test', async (req, res) => {
  const svc = db.prepare('SELECT * FROM services WHERE id = ?').get(req.params.id);
  if (!svc) return res.status(404).json({ error: 'Not found' });
  try {
    const result = svc.type === 'plex'
      ? await testPlexConnection(svc.url, svc.token)
      : await testArrConnection(svc.url, svc.api_key);
    res.json(result);
  } catch (err) {
    res.json({ ok: false, error: err.message });
  }
});

export default router;

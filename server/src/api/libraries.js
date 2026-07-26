import { Router } from 'express';
import { existsSync, readdirSync, statSync } from 'fs';
import { join, extname, resolve } from 'path';
import db from '../db/index.js';
import { scanQueue } from '../jobs/queues.js';
import { v4 as uuidv4 } from 'uuid';
import { isVideoFile } from '../lib/ffmpeg.js';

const router = Router();

router.get('/', (req, res) => {
  const libraries = db.prepare(`
    SELECT l.*, COUNT(m.id) as file_count,
           SUM(m.size) as total_size
    FROM libraries l
    LEFT JOIN media_files m ON m.library_id = l.id
    GROUP BY l.id
    ORDER BY l.created_at DESC
  `).all();
  res.json(libraries);
});

const BLOCKED_ROOTS = ['/etc', '/proc', '/sys', '/dev', '/run', '/boot',
  '/usr', '/bin', '/sbin', '/lib', '/lib64', '/snap', '/tmp'];

router.post('/', (req, res) => {
  const { name, path: rawPath, category = 'unknown' } = req.body;
  if (!name || !rawPath) return res.status(400).json({ error: 'name and path are required' });
  const path = resolve(rawPath); // normalise away ../ traversals
  if (BLOCKED_ROOTS.some(r => path === r || path.startsWith(r + '/'))) {
    return res.status(400).json({ error: 'Path is in a restricted system directory' });
  }
  if (!existsSync(path)) return res.status(400).json({ error: 'Path does not exist on server' });

  try {
    const result = db.prepare(
      'INSERT INTO libraries (name, path, category) VALUES (?, ?, ?)'
    ).run(name, path, category);
    const library = db.prepare('SELECT * FROM libraries WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json(library);
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'This path is already added' });
    }
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM libraries WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

router.post('/:id/scan', async (req, res) => {
  const library = db.prepare('SELECT * FROM libraries WHERE id = ?').get(req.params.id);
  if (!library) return res.status(404).json({ error: 'Library not found' });

  const jobId = uuidv4();
  await scanQueue.add('scan-library', { libraryId: library.id, path: library.path }, {
    jobId,
    attempts: 2,
    backoff: { type: 'exponential', delay: 5000 }
  });

  db.prepare(
    'INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)'
  ).run(jobId, 'scan', 'pending', JSON.stringify({ libraryId: library.id, path: library.path }));

  res.json({ jobId, message: 'Scan queued' });
});

router.get('/:id/browse', (req, res) => {
  const library = db.prepare('SELECT * FROM libraries WHERE id = ?').get(req.params.id);
  if (!library) return res.status(404).json({ error: 'Not found' });

  const subPath = req.query.path || library.path;
  if (!subPath.startsWith(library.path)) return res.status(403).json({ error: 'Forbidden' });

  try {
    const entries = readdirSync(subPath).map(name => {
      const full = join(subPath, name);
      const stat = statSync(full);
      return { name, path: full, isDirectory: stat.isDirectory(), size: stat.size };
    });
    res.json(entries);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;

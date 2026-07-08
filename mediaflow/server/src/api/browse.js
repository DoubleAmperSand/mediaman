import { Router } from 'express';
import { readdir, stat } from 'fs/promises';
import { resolve, dirname } from 'path';

const router = Router();

router.get('/', async (req, res) => {
  const raw  = req.query.path || '/';
  const safe = resolve('/', raw);          // normalise — prevents traversal below /

  let entries = [];
  try {
    const names = await readdir(safe);
    const settled = await Promise.allSettled(
      names.map(async name => {
        const full = `${safe === '/' ? '' : safe}/${name}`;
        const s = await stat(full);
        return s.isDirectory() ? { name, path: full } : null;
      })
    );
    entries = settled
      .filter(r => r.status === 'fulfilled' && r.value)
      .map(r => r.value)
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const parent = safe === '/' ? null : dirname(safe);
  res.json({ path: safe, parent, dirs: entries });
});

export default router;

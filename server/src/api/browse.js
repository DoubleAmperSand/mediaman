import { Router } from 'express';
import { readdir, stat } from 'fs/promises';
import { resolve, dirname } from 'path';
import db from '../db/index.js';

const router = Router();

function isAllowedPath(target) {
  const libs = db.prepare('SELECT path FROM libraries').all();
  const roots = libs.map(l => resolve(l.path));
  return roots.some(root => target === root || target.startsWith(root + '/') || root.startsWith(target + '/'));
}

router.get('/', async (req, res) => {
  const raw    = req.query.path || '/';
  const target = resolve('/', raw);

  // Allow browsing within or one level above existing library paths so users
  // can pick a parent directory when adding a new library. If no libraries exist
  // yet (first-run setup), permit one level of root browsing only.
  const libs = db.prepare('SELECT path FROM libraries').all();
  if (libs.length === 0) {
    // First-run: only allow listing / or /mnt, /media, /volume* style roots
    const SAFE_ROOTS = ['/', '/mnt', '/media', '/volume1', '/volume2', '/volume3', '/data', '/storage'];
    if (!SAFE_ROOTS.includes(target) && !SAFE_ROOTS.some(r => target.startsWith(r + '/'))) {
      return res.status(403).json({ error: 'Path not accessible during initial setup. Add a library first.' });
    }
  } else if (!isAllowedPath(target)) {
    return res.status(403).json({ error: 'Path is outside configured library roots' });
  }

  let entries = [];
  try {
    const names = await readdir(target);
    const settled = await Promise.allSettled(
      names.map(async name => {
        const full = `${target === '/' ? '' : target}/${name}`;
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

  const parent = target === '/' ? null : dirname(target);
  res.json({ path: target, parent, dirs: entries });
});

export default router;

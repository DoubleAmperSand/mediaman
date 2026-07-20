import { Router } from 'express';
import { renameSync, existsSync } from 'fs';
import { dirname, join } from 'path';
import db from '../db/index.js';

const router = Router();

// ---------- filename parser ----------

function parseFilename(filename) {
  const base = filename.replace(/\.[^.]+$/, '');

  // TV: Show.Name.S01E05 / Show Name - S01E05
  const tvMatch = base.match(/^(.+?)[.\s_-]+[Ss](\d{1,2})[Ee](\d{1,2})/);
  if (tvMatch) {
    return {
      type: 'tv',
      title: cleanTitle(tvMatch[1]),
      season: tvMatch[2].padStart(2, '0'),
      episode: tvMatch[3].padStart(2, '0'),
      year: extractYear(base)
    };
  }

  // Movie: Title.2023. / Title (2023)
  const yearMatch = base.match(/^(.+?)[.\s_(]+(\b(?:19|20)\d{2}\b)/);
  if (yearMatch) {
    return {
      type: 'movie',
      title: cleanTitle(yearMatch[1]),
      year: yearMatch[2],
      season: null,
      episode: null
    };
  }

  return { type: 'unknown', title: cleanTitle(base), year: null, season: null, episode: null };
}

function cleanTitle(str) {
  return str
    .replace(/[._]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function extractYear(str) {
  const m = str.match(/\b(19\d{2}|20\d{2})\b/);
  return m ? m[0] : null;
}

function resolutionLabel(height) {
  if (!height) return '';
  if (height >= 2160) return '4K';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  return 'SD';
}

function applyPattern(pattern, parsed, row) {
  const ext = (row.filename.match(/(\.[^.]+)$/) || ['', ''])[1];
  const res = resolutionLabel(row.height);
  const codec = (row.video_codec || '').toUpperCase();

  let result = pattern
    .replace(/\{Title\}/g,      parsed.title || 'Unknown')
    .replace(/\{Year\}/g,       parsed.year || '')
    .replace(/\{Resolution\}/g, res)
    .replace(/\{Codec\}/g,      codec)
    .replace(/\{Season\}/g,     parsed.season ? `S${parsed.season}` : '')
    .replace(/\{Episode\}/g,    parsed.episode ? `E${parsed.episode}` : '');

  // Remove empty parens/brackets left by missing tokens
  result = result
    .replace(/\(\s*\)/g, '')
    .replace(/\[\s*\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+-\s+$/, '')
    .trim();

  return result + ext;
}

export { parseFilename, applyPattern };

// ---------- routes ----------

// POST /api/naming/preview
router.post('/preview', (req, res) => {
  const { pattern = '{Title} ({Year})', library_id, limit = 300 } = req.body;

  let query = 'SELECT id, filename, path, height, video_codec FROM media_files WHERE 1=1';
  const params = [];
  if (library_id) { query += ' AND library_id = ?'; params.push(library_id); }
  query += ' ORDER BY filename LIMIT ?';
  params.push(parseInt(limit));

  const rows = db.prepare(query).all(...params);

  const previews = rows.map(row => {
    const parsed = parseFilename(row.filename);
    const proposed = applyPattern(pattern, parsed, row);
    return {
      id: row.id,
      currentFilename: row.filename,
      proposedFilename: proposed,
      changed: proposed !== row.filename,
      type: parsed.type
    };
  });

  res.json({ previews, pattern });
});

// POST /api/naming/apply
router.post('/apply', (req, res) => {
  const { pattern, fileIds } = req.body;
  if (!pattern || !Array.isArray(fileIds) || fileIds.length === 0) {
    return res.status(400).json({ error: 'pattern and fileIds required' });
  }

  const batchId = `rename-${Date.now()}`;
  const results = { renamed: 0, skipped: 0, errors: [] };

  const updateStmt = db.prepare('UPDATE media_files SET filename = ?, path = ? WHERE id = ?');
  const logStmt = db.prepare(`
    INSERT INTO rename_log (batch_id, media_id, old_filename, new_filename, old_path, new_path)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const applyBatch = db.transaction(() => {
    for (const id of fileIds) {
      const row = db.prepare('SELECT * FROM media_files WHERE id = ?').get(id);
      if (!row) { results.skipped++; continue; }

      const parsed = parseFilename(row.filename);
      const newFilename = applyPattern(pattern, parsed, row);
      if (newFilename === row.filename) { results.skipped++; continue; }

      const newPath = join(dirname(row.path), newFilename);

      if (!existsSync(row.path)) {
        results.errors.push({ id, error: 'File not found on disk' });
        continue;
      }
      if (existsSync(newPath)) {
        results.errors.push({ id, error: `Target already exists: ${newFilename}` });
        continue;
      }

      try {
        renameSync(row.path, newPath);
        logStmt.run(batchId, id, row.filename, newFilename, row.path, newPath);
        updateStmt.run(newFilename, newPath, id);
        results.renamed++;
      } catch (e) {
        results.errors.push({ id, error: e.message });
      }
    }
  });

  applyBatch();
  res.json({ batchId, ...results });
});

// GET /api/naming/log
router.get('/log', (req, res) => {
  const batches = db.prepare(`
    SELECT batch_id, COUNT(*) as count, MIN(renamed_at) as renamed_at
    FROM rename_log
    GROUP BY batch_id
    ORDER BY renamed_at DESC
    LIMIT 50
  `).all();
  res.json(batches);
});

// POST /api/naming/undo/:batchId
router.post('/undo/:batchId', (req, res) => {
  const { batchId } = req.params;
  const entries = db.prepare('SELECT * FROM rename_log WHERE batch_id = ?').all(batchId);
  if (entries.length === 0) return res.status(404).json({ error: 'Batch not found' });

  const results = { restored: 0, errors: [] };

  const undoBatch = db.transaction(() => {
    for (const entry of entries) {
      if (!existsSync(entry.new_path)) {
        results.errors.push({ id: entry.media_id, error: 'File not at renamed path' });
        continue;
      }
      if (existsSync(entry.old_path)) {
        results.errors.push({ id: entry.media_id, error: 'Original path already occupied' });
        continue;
      }
      try {
        renameSync(entry.new_path, entry.old_path);
        db.prepare('UPDATE media_files SET filename = ?, path = ? WHERE id = ?')
          .run(entry.old_filename, entry.old_path, entry.media_id);
        results.restored++;
      } catch (e) {
        results.errors.push({ id: entry.media_id, error: e.message });
      }
    }
    if (results.restored > 0) {
      db.prepare('DELETE FROM rename_log WHERE batch_id = ?').run(batchId);
    }
  });

  undoBatch();
  res.json(results);
});

export default router;

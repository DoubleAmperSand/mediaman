import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import db from '../db/index.js';
import { audioPatchQueue, audioSyncQueue } from '../jobs/queues.js';
import { blockIfConflicting, findConflictingJob } from '../lib/job-guard.js';

const router = Router();

// ISO 639-2 language codes
const LANGUAGES = {
  eng: 'English', ger: 'German', fra: 'French', spa: 'Spanish',
  ita: 'Italian', jpn: 'Japanese', kor: 'Korean', chi: 'Chinese',
  rus: 'Russian', tur: 'Turkish', pol: 'Polish', por: 'Portuguese',
  dut: 'Dutch',   swe: 'Swedish', und: 'Unknown/Clear'
};

// ---------- helpers ----------

function parseAudioTracks(row) {
  try { return JSON.parse(row.audio_tracks || '[]'); } catch (_) { return []; }
}

// Given track + actions, return a list of human-readable change strings
function describePlan(track, actions) {
  const changes = [];
  if (actions.language && actions.language !== track.language)
    changes.push(`language: ${track.language || 'und'} → ${actions.language}`);
  if (actions.codec && actions.codec !== 'copy' && actions.codec !== track.codec)
    changes.push(`codec: ${track.codec || '?'} → ${actions.codec}`);
  if (actions.bitrate && actions.bitrate !== 'original')
    changes.push(`bitrate: ${track.bitrate || '?'}k → ${actions.bitrate}`);
  if (actions.stereoDownmix && track.channels !== 2)
    changes.push(`channels: ${track.channels || '?'} → 2 (stereo)`);
  if (actions.title !== null && actions.title !== undefined && actions.title !== track.title)
    changes.push(`title: "${track.title || ''}" → "${actions.title}"`);
  if (actions.clearHandler)
    changes.push('clear handler_name');
  return changes;
}

// Determine if a track matches the filter conditions
function trackMatchesConditions(track, conditions) {
  if (conditions.language && conditions.language !== 'any') {
    if ((track.language || 'und') !== conditions.language) return false;
  }
  if (conditions.codec && conditions.codec !== 'any') {
    if ((track.codec || '').toLowerCase() !== conditions.codec.toLowerCase()) return false;
  }
  return true;
}

function buildFilesQuery(conditions) {
  const whereClauses = ['scanned_at IS NOT NULL'];
  const params = [];
  if (conditions.library_id) {
    whereClauses.push('library_id = ?');
    params.push(conditions.library_id);
  }
  return {
    sql: `SELECT id, filename, path, audio_tracks FROM media_files WHERE ${whereClauses.join(' AND ')} ORDER BY filename LIMIT 2000`,
    params
  };
}

// ---------- routes ----------

// GET /api/audiotools/languages
router.get('/languages', (req, res) => res.json(LANGUAGES));

// POST /api/audiotools/preview
// Returns planned changes without touching any files
router.post('/preview', (req, res) => {
  const { conditions = {}, actions = {} } = req.body;

  const { sql, params } = buildFilesQuery(conditions);
  const rows = db.prepare(sql).all(...params);

  const files = [];
  let totalTrackChanges = 0;

  for (const row of rows) {
    const tracks  = parseAudioTracks(row);
    const planned = [];

    for (const track of tracks) {
      if (!trackMatchesConditions(track, conditions)) continue;
      const changes = describePlan(track, actions);
      if (changes.length === 0) continue;

      planned.push({
        audioIndex: track.index,
        current: {
          language: track.language || 'und',
          codec:    track.codec    || '?',
          bitrate:  track.bitrate  || null,
          channels: track.channels || null,
          title:    track.title    || ''
        },
        changes
      });
    }

    if (planned.length > 0) {
      files.push({ id: row.id, filename: row.filename, path: row.path, tracks: planned });
      totalTrackChanges += planned.length;
    }
  }

  res.json({ totalFiles: files.length, totalTrackChanges, files: files.slice(0, 500) });
});

// POST /api/audiotools/apply-bulk
// Queue one audio-patch job per affected file
router.post('/apply-bulk', async (req, res) => {
  const { conditions = {}, actions = {}, replaceOriginal = false } = req.body;

  const { sql, params } = buildFilesQuery(conditions);
  const rows = db.prepare(sql).all(...params);

  const jobStmt = db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)');
  let queued = 0, skipped = 0;

  const queueAll = db.transaction(async () => {
    for (const row of rows) {
      const tracks  = parseAudioTracks(row);
      const toPath  = [];

      for (const track of tracks) {
        if (!trackMatchesConditions(track, conditions)) continue;
        const changes = describePlan(track, actions);
        if (changes.length === 0) continue;

        toPath.push({
          audioIndex:   track.index,
          codec:        actions.codec        || null,
          bitrate:      actions.bitrate      || null,
          stereoDownmix:!!actions.stereoDownmix,
          language:     actions.language     || null,
          title:        actions.title        !== undefined ? actions.title : null,
          clearHandler: !!actions.clearHandler
        });
      }

      if (toPath.length === 0) continue;
      // Another job is already rewriting this file — queueing a second one would have the
      // two race to rename their output over the same original.
      if (findConflictingJob(row.path, row.id)) { skipped++; continue; }

      const jobId = uuidv4();
      const data  = { mediaId: row.id, filePath: row.path, tracks: toPath, replaceOriginal };

      await audioPatchQueue.add('audio-patch', data, { jobId });
      jobStmt.run(jobId, 'audio-patch', 'pending', JSON.stringify(data));
      queued++;
    }
  });

  await queueAll();
  res.json({ queued, skipped });
});

// POST /api/audiotools/apply-single  — patch one file directly
router.post('/apply-single', async (req, res) => {
  const { mediaId, tracks, replaceOriginal = false } = req.body;
  if (!mediaId || !Array.isArray(tracks)) return res.status(400).json({ error: 'mediaId and tracks required' });

  const media = db.prepare('SELECT * FROM media_files WHERE id = ?').get(mediaId);
  if (!media) return res.status(404).json({ error: 'Not found' });

  if (blockIfConflicting(req, res, { type: 'audio-patch', filePath: media.path, mediaId })) return;

  const jobId = uuidv4();
  const data  = { mediaId, filePath: media.path, tracks, replaceOriginal };

  await audioPatchQueue.add('audio-patch', data, { jobId });
  db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)')
    .run(jobId, 'audio-patch', 'pending', JSON.stringify(data));

  res.json({ jobId });
});

// POST /api/audiotools/fix-sync  — queue a sync-fix job for one file
router.post('/fix-sync', async (req, res) => {
  const { mediaId } = req.body;
  if (!mediaId) return res.status(400).json({ error: 'mediaId required' });

  const media = db.prepare('SELECT * FROM media_files WHERE id = ?').get(mediaId);
  if (!media) return res.status(404).json({ error: 'Not found' });

  if (blockIfConflicting(req, res, { type: 'audio-sync', filePath: media.path, mediaId })) return;

  const jobId = uuidv4();
  const data  = { mediaId, filePath: media.path };

  await audioSyncQueue.add('audio-sync', data, { jobId });
  db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)')
    .run(jobId, 'audio-sync', 'pending', JSON.stringify(data));

  res.json({ jobId });
});

// POST /api/audiotools/fix-sync-all  — queue sync-fix for every out-of-sync file
router.post('/fix-sync-all', async (req, res) => {
  const { library_id } = req.body;
  let sql = 'SELECT id, path FROM media_files WHERE audio_sync_ok = 0';
  const params = [];
  if (library_id) { sql += ' AND library_id = ?'; params.push(library_id); }

  const rows = db.prepare(sql).all(...params);
  const jobStmt = db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)');
  let queued = 0, skipped = 0;

  for (const row of rows) {
    if (findConflictingJob(row.path, row.id)) { skipped++; continue; }
    const jobId = uuidv4();
    const data  = { mediaId: row.id, filePath: row.path };
    await audioSyncQueue.add('audio-sync', data, { jobId });
    jobStmt.run(jobId, 'audio-sync', 'pending', JSON.stringify(data));
    queued++;
  }

  res.json({ queued, skipped });
});

export default router;

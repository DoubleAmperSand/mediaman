import { Router } from 'express';
import { existsSync } from 'fs';
import { extname, dirname } from 'path';
import { v4 as uuidv4 } from 'uuid';
import db from '../db/index.js';
import { encodeQueue, verifyQueue, scanQueue, audioRemoveQueue, subtitleExtQueue, foreignScanQueue, subtitleBurnQueue, subtitleRemoveQueue, trackRemoveQueue, audioSyncQueue, getQueueStats } from '../jobs/queues.js';
import { activeEncodes } from '../lib/ffmpeg.js';
import { workerLabel } from '../lib/worker-label.js';
import { blockIfConflicting, findConflictingJob } from '../lib/job-guard.js';
import { requestCancel, clearCancel } from '../lib/job-cancel.js';
import { explainJobError } from '../lib/error-explain.js';
import { queueState, pauseQueue, resumeQueue } from '../lib/queue-pause.js';

const router = Router();

router.get('/', (req, res) => {
  const { status, type, page = 1, limit = 20 } = req.query;
  const conditions = [];
  const params = [];

  if (status) { conditions.push('status = ?'); params.push(status); }
  if (type) { conditions.push('type = ?'); params.push(type); }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const offset = (parseInt(page) - 1) * parseInt(limit);

  const total = db.prepare(`SELECT COUNT(*) as n FROM jobs ${where}`).get(...params).n;
  // rowid breaks the tie. A batch queued in one go shares an identical created_at (the column
  // is only second-resolution), so ordering by it alone left the newest job anywhere in the
  // group — the reason the most recent failure did not appear at the top of the list.
  const jobs = db.prepare(`
    SELECT * FROM jobs ${where}
    ORDER BY created_at DESC, rowid DESC
    LIMIT ? OFFSET ?
  `).all(...params, parseInt(limit), offset);

  res.json({
    total,
    page: parseInt(page),
    data: jobs.map(j => ({
      ...j,
      data: JSON.parse(j.data || '{}'),
      result: j.result ? JSON.parse(j.result) : null,
      worker_label: workerLabel(j.worker_id),
      explanation: explainJobError(j)
    }))
  });
});

router.get('/queue-stats', async (req, res) => {
  try {
    const stats = await getQueueStats();
    res.json(stats);
  } catch {
    res.json({ scan: {}, encode: {}, verify: {} });
  }
});

// Clear finished jobs. Declared before '/:id' so the literal path wins the route match.
// Only terminal states are ever removed — deleting a pending or active row would orphan the
// BullMQ job that is still running and lose the only record of it.
const CLEARABLE = ['completed', 'failed', 'cancelled'];

// Pause / resume the whole queue. Running jobs finish; nothing new starts until resumed.
router.get('/queue-state', async (req, res) => {
  try { res.json(await queueState()); } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/pause', async (req, res) => {
  try { res.json(await pauseQueue()); } catch (e) { res.status(500).json({ error: `Could not pause the queue: ${e.message}` }); }
});
router.post('/resume', async (req, res) => {
  try { res.json(await resumeQueue()); } catch (e) { res.status(500).json({ error: `Could not resume the queue: ${e.message}` }); }
});

router.delete('/history', (req, res) => {
  const { status } = req.query;
  let statuses = CLEARABLE;
  if (status) {
    statuses = String(status).split(',').map(s => s.trim()).filter(s => CLEARABLE.includes(s));
    if (!statuses.length) {
      return res.status(400).json({ error: `status must be one or more of: ${CLEARABLE.join(', ')}` });
    }
  }
  const placeholders = statuses.map(() => '?').join(',');
  const info = db.prepare(`DELETE FROM jobs WHERE status IN (${placeholders})`).run(...statuses);
  res.json({ ok: true, deleted: info.changes, statuses });
});

router.get('/:id', (req, res) => {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Not found' });
  res.json({
    ...job,
    data: JSON.parse(job.data || '{}'),
    result: job.result ? JSON.parse(job.result) : null,
    worker_label: workerLabel(job.worker_id),
    explanation: explainJobError(job)
  });
});

router.post('/:id/retry', async (req, res) => {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Not found' });
  if (!['failed', 'cancelled'].includes(job.status)) {
    return res.status(400).json({ error: 'Only failed or cancelled jobs can be retried' });
  }
  {
    const d = JSON.parse(job.data || '{}');
    if (blockIfConflicting(req, res, { type: job.type, filePath: d.filePath, mediaId: d.mediaId })) return;
  }

  const queueMap = { encode: encodeQueue, verify: verifyQueue, scan: scanQueue, 'audio-remove': audioRemoveQueue, 'subtitle-extract': subtitleExtQueue, 'foreign-scan': foreignScanQueue, 'subtitle-burn': subtitleBurnQueue, 'subtitle-remove': subtitleRemoveQueue, 'track-remove': trackRemoveQueue, 'audio-sync': audioSyncQueue };
  const q = queueMap[job.type];
  if (!q) return res.status(400).json({ error: `Unknown job type: ${job.type}` });

  try {
    // Drop any cancellation flag first, or the retried job aborts instantly on the stale one.
    await clearCancel(job.id);
    const data = JSON.parse(job.data || '{}');
    const bullJob = await q.getJob(job.id);
    if (bullJob) {
      await bullJob.retry();
    } else {
      await q.add(job.type, data, { jobId: job.id });
    }
    db.prepare("UPDATE jobs SET status='pending', error=NULL, progress=0, result=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(job.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Not found' });
  if (!['pending', 'failed', 'active'].includes(job.status)) {
    return res.status(400).json({ error: 'Only pending, active, or failed jobs can be cancelled' });
  }
  try {
    // Kill the FFmpeg process. If this job is running on a remote worker its pid is not in
    // our map, so also broadcast the cancel — the box that owns the pid kills it.
    const ffmpegPid = activeEncodes.get(req.params.id);
    if (ffmpegPid) {
      try { process.kill(ffmpegPid, 'SIGKILL'); } catch (_) {}
      activeEncodes.delete(req.params.id);
    }
    await requestCancel(req.params.id);

    const queueMap = { encode: encodeQueue, verify: verifyQueue, scan: scanQueue, 'audio-remove': audioRemoveQueue, 'subtitle-extract': subtitleExtQueue, 'foreign-scan': foreignScanQueue, 'subtitle-burn': subtitleBurnQueue, 'subtitle-remove': subtitleRemoveQueue, 'track-remove': trackRemoveQueue, 'audio-sync': audioSyncQueue };
    const q = queueMap[job.type];
    if (q) {
      try {
        const j = await q.getJob(req.params.id);
        if (j) {
          // An active job is lock-held by the worker running it, so we cannot move it to
          // failed from here — attempting it threw, and the 500 was why Cancel looked dead.
          // Killing FFmpeg above makes the processor throw, and BullMQ fails the job itself.
          if (job.status !== 'active') await j.remove();
        }
      } catch (err) {
        // Queue bookkeeping is best-effort: the DB row below is the source of truth for the
        // UI, and a stalled BullMQ entry gets reconciled at startup.
        console.warn(`[cancel] queue cleanup for ${req.params.id} failed:`, err.message);
      }
    }
    db.prepare("UPDATE jobs SET status='cancelled', error='Cancelled by user', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(req.params.id);
    res.json({ ok: true, cancelled: req.params.id });
  } catch (err) {
    console.error(`[cancel] ${req.params.id}:`, err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/encode', async (req, res) => {
  const { mediaId, codec = 'h265', crf = 23, preset = 'medium', useCuda = false, container, speed, gpu } = req.body;
  if (!mediaId) return res.status(400).json({ error: 'mediaId required' });

  const media = db.prepare('SELECT * FROM media_files WHERE id = ?').get(mediaId);
  if (!media) return res.status(404).json({ error: 'Media not found' });

  if (blockIfConflicting(req, res, { type: 'encode', filePath: media.path, mediaId })) return;

  const jobId = uuidv4();
  const data = { mediaId, filePath: media.path, codec, crf, preset, useCuda, container, speed, gpu };

  await encodeQueue.add('encode-file', data, { jobId });
  db.prepare(
    'INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)'
  ).run(jobId, 'encode', 'pending', JSON.stringify(data));

  res.json({ jobId });
});

router.post('/verify', async (req, res) => {
  const { mediaId, deep = false, checkArtifacts = false } = req.body;
  if (!mediaId) return res.status(400).json({ error: 'mediaId required' });

  const media = db.prepare('SELECT * FROM media_files WHERE id = ?').get(mediaId);
  if (!media) return res.status(404).json({ error: 'Media not found' });

  const jobId = uuidv4();
  const data = { mediaId, filePath: media.path, deep: !!deep, checkArtifacts: !!checkArtifacts };

  await verifyQueue.add('verify-file', data, { jobId });
  db.prepare(
    'INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)'
  ).run(jobId, 'verify', 'pending', JSON.stringify(data));

  res.json({ jobId });
});

router.post('/scan', async (req, res) => {
  const { libraryId } = req.body;
  if (!libraryId) return res.status(400).json({ error: 'libraryId required' });

  const library = db.prepare('SELECT * FROM libraries WHERE id = ?').get(libraryId);
  if (!library) return res.status(404).json({ error: 'Library not found' });

  const jobId = uuidv4();
  const data = { libraryId: library.id, path: library.path };

  await scanQueue.add('scan-library', data, { jobId });
  db.prepare(
    'INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)'
  ).run(jobId, 'scan', 'pending', JSON.stringify(data));

  res.json({ jobId });
});

router.post('/audio-remove', async (req, res) => {
  const { mediaId, trackIndex } = req.body;
  if (mediaId == null || trackIndex == null) return res.status(400).json({ error: 'mediaId and trackIndex required' });
  const idx = parseInt(trackIndex, 10);
  if (!Number.isInteger(idx) || idx < 0) return res.status(400).json({ error: 'trackIndex must be a non-negative integer' });

  const media = db.prepare('SELECT * FROM media_files WHERE id = ?').get(mediaId);
  if (!media) return res.status(404).json({ error: 'Media not found' });

  if (blockIfConflicting(req, res, { type: 'audio-remove', filePath: media.path, mediaId })) return;

  const jobId = uuidv4();
  const data = { mediaId, filePath: media.path, trackIndex: idx };

  await audioRemoveQueue.add('audio-remove', data, { jobId });
  db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)').run(jobId, 'audio-remove', 'pending', JSON.stringify(data));

  res.json({ jobId });
});

router.post('/subtitle-extract', async (req, res) => {
  const { mediaId, trackIndex, language } = req.body;
  if (mediaId == null || trackIndex == null) return res.status(400).json({ error: 'mediaId and trackIndex required' });
  const idx = parseInt(trackIndex, 10);
  if (!Number.isInteger(idx) || idx < 0) return res.status(400).json({ error: 'trackIndex must be a non-negative integer' });

  const media = db.prepare('SELECT * FROM media_files WHERE id = ?').get(mediaId);
  if (!media) return res.status(404).json({ error: 'Media not found' });

  const jobId = uuidv4();
  const data = { mediaId, filePath: media.path, trackIndex: idx, language };

  await subtitleExtQueue.add('subtitle-extract', data, { jobId });
  db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)').run(jobId, 'subtitle-extract', 'pending', JSON.stringify(data));

  res.json({ jobId });
});

router.post('/foreign-scan', async (req, res) => {
  const { mediaId, scanMode = 'multi-sample' } = req.body;
  if (!mediaId) return res.status(400).json({ error: 'mediaId required' });

  const media = db.prepare('SELECT * FROM media_files WHERE id = ?').get(mediaId);
  if (!media) return res.status(404).json({ error: 'Media not found' });

  const jobId = uuidv4();
  const data  = { mediaId, filePath: media.path, scanMode };

  await foreignScanQueue.add('foreign-scan', data, { jobId });
  db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)')
    .run(jobId, 'foreign-scan', 'pending', JSON.stringify(data));

  res.json({ jobId });
});

router.post('/subtitle-burn', async (req, res) => {
  const { mediaId, codec = 'h265', crf = 23, useCuda = false, replaceOriginal = false, existingSrtPath } = req.body;
  if (!mediaId) return res.status(400).json({ error: 'mediaId required' });

  const media = db.prepare('SELECT * FROM media_files WHERE id = ?').get(mediaId);
  if (!media) return res.status(404).json({ error: 'Media not found' });

  if (existingSrtPath != null) {
    const ALLOWED_EXTS = new Set(['.srt', '.ass', '.ssa', '.vtt']);
    const ext = extname(existingSrtPath).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      return res.status(400).json({ error: 'existingSrtPath must be a subtitle file (.srt, .ass, .ssa, .vtt)' });
    }
    if (!existsSync(existingSrtPath)) {
      return res.status(400).json({ error: 'existingSrtPath does not exist' });
    }
    const libs = db.prepare('SELECT path FROM libraries').all();
    const mediaDir = dirname(media.path);
    const withinLib = libs.some(lib => existingSrtPath.startsWith(lib.path + '/') || existingSrtPath === lib.path);
    const withinMediaDir = dirname(existingSrtPath) === mediaDir;
    if (!withinLib && !withinMediaDir) {
      return res.status(400).json({ error: 'existingSrtPath must be within a configured library' });
    }
  }

  if (blockIfConflicting(req, res, { type: 'subtitle-burn', filePath: media.path, mediaId })) return;

  const jobId = uuidv4();
  const data  = { mediaId, filePath: media.path, codec, crf, useCuda, replaceOriginal, existingSrtPath };

  await subtitleBurnQueue.add('subtitle-burn', data, { jobId });
  db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)')
    .run(jobId, 'subtitle-burn', 'pending', JSON.stringify(data));

  res.json({ jobId });
});

router.post('/subtitle-remove', async (req, res) => {
  const { mediaId, trackIndex } = req.body;
  if (mediaId == null || trackIndex == null) return res.status(400).json({ error: 'mediaId and trackIndex required' });
  const idx = parseInt(trackIndex, 10);
  if (!Number.isInteger(idx) || idx < 0) return res.status(400).json({ error: 'trackIndex must be a non-negative integer' });

  const media = db.prepare('SELECT * FROM media_files WHERE id = ?').get(mediaId);
  if (!media) return res.status(404).json({ error: 'Media not found' });

  if (blockIfConflicting(req, res, { type: 'subtitle-remove', filePath: media.path, mediaId })) return;

  const jobId = uuidv4();
  const data  = { mediaId, filePath: media.path, trackIndex: idx };

  await subtitleRemoveQueue.add('subtitle-remove', data, { jobId });
  db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)').run(jobId, 'subtitle-remove', 'pending', JSON.stringify(data));

  res.json({ jobId });
});

router.post('/track-remove', async (req, res) => {
  const { mediaId, audioIndices = [], subtitleIndices = [] } = req.body;
  if (mediaId == null) return res.status(400).json({ error: 'mediaId required' });
  if (!Array.isArray(audioIndices) || !Array.isArray(subtitleIndices)) {
    return res.status(400).json({ error: 'audioIndices and subtitleIndices must be arrays' });
  }
  if (audioIndices.length === 0 && subtitleIndices.length === 0) {
    return res.status(400).json({ error: 'At least one track must be selected for removal' });
  }

  const media = db.prepare('SELECT * FROM media_files WHERE id = ?').get(mediaId);
  if (!media) return res.status(404).json({ error: 'Media not found' });

  if (blockIfConflicting(req, res, { type: 'track-remove', filePath: media.path, mediaId })) return;

  const jobId = uuidv4();
  const data = {
    mediaId,
    filePath: media.path,
    audioIndices: audioIndices.map(Number).filter(n => Number.isInteger(n) && n >= 0),
    subtitleIndices: subtitleIndices.map(Number).filter(n => Number.isInteger(n) && n >= 0)
  };

  await trackRemoveQueue.add('track-remove', data, { jobId });
  db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)')
    .run(jobId, 'track-remove', 'pending', JSON.stringify(data));

  res.json({ jobId });
});

export default router;

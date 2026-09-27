import { Router } from 'express';
import { spawn } from 'child_process';
import { existsSync, statSync, createReadStream } from 'fs';
import db from '../db/index.js';
import { rescanMediaFile } from '../lib/mediaScan.js';
import { estimateEncode, modelSummary } from '../lib/savings.js';

const FFMPEG = existsSync('/workspace/bin/ffmpeg') ? '/workspace/bin/ffmpeg' : 'ffmpeg';

const router = Router();

router.get('/', (req, res) => {
  const {
    library_id, codec, min_height, max_height, search, bad_metadata,
    page = 1, limit = 50, sort = 'filename', order = 'asc'
  } = req.query;

  const conditions = [];
  const params = [];

  if (library_id) { conditions.push('m.library_id = ?'); params.push(library_id); }
  if (codec) { conditions.push('m.video_codec = ?'); params.push(codec); }
  // Resolution filters compare the width-aware tier, not raw height (see lib/resolution.js).
  if (min_height) { conditions.push('m.res_class >= ?'); params.push(parseInt(min_height)); }
  if (max_height) { conditions.push('m.res_class <= ?'); params.push(parseInt(max_height)); }
  if (search) {
    const pattern = '%' + search.trim().replace(/\s+/g, '%') + '%';
    conditions.push('m.filename LIKE ?');
    params.push(pattern);
  }
  if (bad_metadata === '1') { conditions.push('m.duration > 86400'); }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const safeSorts = ['filename', 'size', 'bitrate', 'height', 'duration', 'created_at'];
  const safeSort = safeSorts.includes(sort) ? sort : 'filename';
  const safeOrder = order === 'desc' ? 'DESC' : 'ASC';

  const offset = (parseInt(page) - 1) * parseInt(limit);

  const total = db.prepare(`SELECT COUNT(*) as n FROM media_files m ${where}`).get(...params).n;
  const rows = db.prepare(`
    SELECT m.*, l.name as library_name, l.category
    FROM media_files m
    LEFT JOIN libraries l ON l.id = m.library_id
    ${where}
    ORDER BY ${safeSort === 'height' ? `m.res_class ${safeOrder}, m.width ${safeOrder}` : `m.${safeSort} ${safeOrder}`}
    LIMIT ? OFFSET ?
  `).all(...params, parseInt(limit), offset);

  res.json({
    total,
    page: parseInt(page),
    limit: parseInt(limit),
    pages: Math.ceil(total / parseInt(limit)),
    data: rows.map(parseMediaRow)
  });
});

router.get('/bad-metadata-count', (req, res) => {
  const row = db.prepare('SELECT COUNT(*) as n FROM media_files WHERE duration > 86400').get();
  res.json({ count: row.n });
});

router.get('/stats', (req, res) => {
  const totals = db.prepare(`
    SELECT
      COUNT(*) as total_files,
      SUM(size) as total_size,
      COUNT(CASE WHEN res_class = 2160 THEN 1 END) as uhd_count,
      COUNT(CASE WHEN res_class = 1080 THEN 1 END) as fhd_count,
      COUNT(CASE WHEN res_class = 720 THEN 1 END) as hd_count,
      COUNT(CASE WHEN res_class < 720 THEN 1 END) as sd_count,
      COUNT(CASE WHEN scanned_at IS NOT NULL THEN 1 END) as scanned_count
    FROM media_files
  `).get();

  const codecs = db.prepare(`
    SELECT video_codec as codec, COUNT(*) as count
    FROM media_files
    WHERE video_codec IS NOT NULL
    GROUP BY video_codec
    ORDER BY count DESC
  `).all();

  const resolutions = db.prepare(`
    SELECT
      CASE
        WHEN res_class IS NULL THEN 'Unknown'
        WHEN res_class = 2160 THEN '4K'
        WHEN res_class = 1080 THEN '1080p'
        WHEN res_class = 720 THEN '720p'
        ELSE 'SD'
      END as label,
      COUNT(*) as count
    FROM media_files
    GROUP BY label
  `).all();

  res.json({ ...totals, codecs, resolutions });
});

// Summary for audio & subtitle management page
router.get('/audio-subtitle-report', (req, res) => {
  const multiAudio = db.prepare(`
    SELECT id, filename, path, audio_tracks, subtitle_tracks, external_subtitles,
           audio_sync_ok, audio_sync_offset, size, library_id
    FROM media_files
    WHERE scanned_at IS NOT NULL
      AND (
        json_array_length(audio_tracks) > 1
        OR audio_sync_ok = 0
        OR json_array_length(subtitle_tracks) > 0
        OR json_array_length(external_subtitles) > 0
        OR (
          json_array_length(audio_tracks) > 0
          AND audio_tracks LIKE '%"language":"und"%'
        )
      )
    ORDER BY json_array_length(audio_tracks) DESC, filename
    LIMIT 500
  `).all();

  const noSubtitles = db.prepare(`
    SELECT COUNT(*) as count FROM media_files
    WHERE scanned_at IS NOT NULL
      AND json_array_length(subtitle_tracks) = 0
      AND json_array_length(external_subtitles) = 0
  `).get();

  const undLangCount = db.prepare(`
    SELECT COUNT(*) as count FROM media_files
    WHERE scanned_at IS NOT NULL
      AND json_array_length(audio_tracks) > 0
      AND audio_tracks LIKE '%"language":"und"%'
  `).get();

  const audioStats = db.prepare(`
    SELECT
      SUM(json_array_length(audio_tracks)) as total_tracks,
      COUNT(CASE WHEN json_array_length(audio_tracks) > 1 THEN 1 END) as multi_track_files,
      COUNT(CASE WHEN audio_sync_ok = 0 THEN 1 END) as sync_issues
    FROM media_files WHERE scanned_at IS NOT NULL
  `).get();

  const subtitleStats = db.prepare(`
    SELECT
      SUM(json_array_length(subtitle_tracks)) as embedded_count,
      SUM(json_array_length(external_subtitles)) as external_count
    FROM media_files WHERE scanned_at IS NOT NULL
  `).get();

  res.json({
    audioStats: { ...audioStats, und_language_count: undLangCount.count },
    subtitleStats,
    noSubtitlesCount: noSubtitles.count,
    files: multiAudio.map(r => ({
      ...r,
      audio_tracks: JSON.parse(r.audio_tracks || '[]'),
      subtitle_tracks: JSON.parse(r.subtitle_tracks || '[]'),
      external_subtitles: JSON.parse(r.external_subtitles || '[]')
    }))
  });
});

// One predicate for "is an encode candidate", used by the summary count and the list so the
// two can't drift — they had (the summary omitted hdr_h264, the list included it).
const CANDIDATE_WHERE = `(quality_notes LIKE '%h265_candidate%' OR quality_notes LIKE '%4k_h264%' OR quality_notes LIKE '%hdr_h264%')`;

router.get('/quality-report', (req, res) => {
  // The candidate list is capped: 3,000+ rows of table is no use to anyone, and the page
  // shows the real total separately. The client can ask for more, up to a ceiling.
  const candidateLimit = Math.min(500, Math.max(1, parseInt(req.query.candidateLimit, 10) || 100));

  // Summary metrics
  const summary = db.prepare(`
    SELECT
      COUNT(*) as total_scanned,
      COUNT(CASE WHEN audio_sync_ok = 0 THEN 1 END) as sync_issues,
      COUNT(CASE WHEN ${CANDIDATE_WHERE} THEN 1 END) as encode_candidates,
      COUNT(CASE WHEN quality_notes LIKE '%legacy_codec%' THEN 1 END) as legacy_codec_count,
      AVG(quality_score) as avg_quality_score,
      SUM(CASE WHEN ${CANDIDATE_WHERE} THEN size ELSE 0 END) as candidate_total_size
    FROM media_files
    WHERE scanned_at IS NOT NULL
  `).get();


  // Score distribution
  const scoreDistribution = db.prepare(`
    SELECT
      CASE
        WHEN quality_score >= 80 THEN 'Excellent'
        WHEN quality_score >= 60 THEN 'Good'
        WHEN quality_score >= 40 THEN 'Fair'
        WHEN quality_score IS NOT NULL THEN 'Poor'
        ELSE 'Unscanned'
      END as grade,
      COUNT(*) as count
    FROM media_files
    GROUP BY grade
    ORDER BY MIN(quality_score) DESC NULLS LAST
  `).all();

  // Top encode candidates (sorted by potential savings)
  // Every candidate gets an estimate from what encodes here actually produce (lib/savings.js),
  // so the list can be ordered by the space it would really free — the biggest file isn't
  // always the biggest win — and the headline total is the sum of real per-file estimates.
  const allCandidates = db.prepare(`
    SELECT id, filename, path, size, bitrate, width, height, duration, video_codec,
           quality_score, quality_notes, audio_sync_ok, audio_sync_offset,
           library_id
    FROM media_files
    WHERE ${CANDIDATE_WHERE}
      AND scanned_at IS NOT NULL
  `).all().map(r => {
    const est = estimateEncode(r);
    return { ...r, estimatedSavings: est.savings, estimatedSavingsPct: est.savingsPct, estimateBasis: est.basis };
  });
  allCandidates.sort((a, b) => b.estimatedSavings - a.estimatedSavings);
  const savingsEstimate = allCandidates.reduce((s, r) => s + r.estimatedSavings, 0);
  const candidates = allCandidates.slice(0, candidateLimit);

  // Audio metadata issues: tracks with undefined/und language
  const audioIssues = db.prepare(`
    SELECT id, filename, path, audio_tracks
    FROM media_files
    WHERE scanned_at IS NOT NULL
      AND json_array_length(audio_tracks) > 0
      AND audio_tracks LIKE '%"language":"und"%'
    ORDER BY filename
    LIMIT 200
  `).all();

  // Audio sync issues
  const syncIssues = db.prepare(`
    SELECT id, filename, path, audio_sync_offset, audio_tracks
    FROM media_files
    WHERE audio_sync_ok = 0 AND scanned_at IS NOT NULL
    ORDER BY audio_sync_offset DESC
    LIMIT 50
  `).all();

  // Codec breakdown with size
  const codecBreakdown = db.prepare(`
    SELECT
      video_codec as codec,
      COUNT(*) as count,
      SUM(size) as total_size,
      AVG(bitrate) as avg_bitrate,
      ROUND(AVG(quality_score)) as avg_score
    FROM media_files
    WHERE video_codec IS NOT NULL AND scanned_at IS NOT NULL
    GROUP BY video_codec
    ORDER BY total_size DESC
  `).all();

  res.json({
    summary: { ...summary, savingsEstimate, audio_issue_count: audioIssues.length },
    scoreDistribution,
    audioIssues: audioIssues.map(r => ({ ...r, audio_tracks: JSON.parse(r.audio_tracks || '[]') })),
    candidates: candidates.map(r => ({
      ...r,
      quality_notes: JSON.parse(r.quality_notes || '[]'),
      audio_tracks: JSON.parse(r.audio_tracks || '[]')
    })),
    savingsModel: modelSummary(),
    candidateTotal: summary.encode_candidates,
    candidateLimit,
    syncIssues: syncIssues.map(r => ({ ...r, audio_tracks: JSON.parse(r.audio_tracks || '[]') })),
    codecBreakdown
  });
});

router.get('/foreign-report', (req, res) => {
  const { page = 1, limit = 50, filter = 'flagged' } = req.query;

  const summary = db.prepare(`
    SELECT
      COUNT(*) as total,
      COUNT(CASE WHEN foreign_lang_scanned = 1 THEN 1 END) as total_scanned,
      COUNT(CASE WHEN foreign_lang_detected = 1 THEN 1 END) as flagged_count,
      COUNT(CASE WHEN foreign_lang_scanned = 0 OR foreign_lang_scanned IS NULL THEN 1 END) as unscanned_count
    FROM media_files
  `).get();

  const whereMap = {
    flagged:   'WHERE foreign_lang_detected = 1',
    unscanned: 'WHERE foreign_lang_scanned = 0 OR foreign_lang_scanned IS NULL',
    clean:     'WHERE foreign_lang_scanned = 1 AND foreign_lang_detected = 0',
    all:       ''
  };
  const where  = whereMap[filter] || whereMap.flagged;
  const offset = (parseInt(page) - 1) * parseInt(limit);
  const total  = db.prepare(`SELECT COUNT(*) as n FROM media_files ${where}`).get().n;

  const rows = db.prepare(`
    SELECT id, filename, path, size, width, height, video_codec,
           detected_language, foreign_lang_detected, foreign_lang_scanned,
           subtitle_tracks, external_subtitles
    FROM media_files
    ${where}
    ORDER BY foreign_lang_detected DESC, filename
    LIMIT ? OFFSET ?
  `).all(parseInt(limit), offset);

  res.json({
    summary,
    total,
    page: parseInt(page),
    pages: Math.ceil(total / parseInt(limit)),
    data: rows.map(r => ({
      ...r,
      subtitle_tracks:    JSON.parse(r.subtitle_tracks || '[]'),
      external_subtitles: JSON.parse(r.external_subtitles || '[]')
    }))
  });
});

router.get('/verify-report', (req, res) => {
  const { status, page = 1, limit = 50 } = req.query;

  const summary = db.prepare(`
    SELECT
      COUNT(*) as total,
      COUNT(CASE WHEN verified = 1 THEN 1 END) as total_verified,
      COUNT(CASE WHEN verify_status = 'ok' THEN 1 END) as ok_count,
      COUNT(CASE WHEN verify_status = 'warning' THEN 1 END) as warning_count,
      COUNT(CASE WHEN verify_status = 'corrupt' THEN 1 END) as corrupt_count,
      COUNT(CASE WHEN verified = 0 OR verified IS NULL THEN 1 END) as unverified_count,
      COUNT(CASE WHEN playback_issues IS NOT NULL AND playback_issues != '[]' THEN 1 END) as playback_count
    FROM media_files
  `).get();

  const whereMap = {
    ok:         "WHERE verify_status = 'ok'",
    warning:    "WHERE verify_status = 'warning'",
    corrupt:    "WHERE verify_status = 'corrupt'",
    unverified: 'WHERE verified = 0 OR verified IS NULL',
    playback:   "WHERE playback_issues IS NOT NULL AND playback_issues != '[]'"
  };
  const where = whereMap[status] || '';
  const offset = (parseInt(page) - 1) * parseInt(limit);
  const total = db.prepare(`SELECT COUNT(*) as n FROM media_files ${where}`).get().n;

  const rows = db.prepare(`
    SELECT id, filename, path, size, verify_status, verified, scanned_at, width, height, video_codec,
           verify_errors, playback_issues
    FROM media_files
    ${where}
    ORDER BY
      CASE verify_status WHEN 'corrupt' THEN 0 WHEN 'warning' THEN 1 WHEN 'ok' THEN 2 ELSE 3 END,
      filename
    LIMIT ? OFFSET ?
  `).all(parseInt(limit), offset);

  res.json({ summary, total, page: parseInt(page), pages: Math.ceil(total / parseInt(limit)), data: rows });
});

// Size estimate for the encode dialog: one file, or a whole batch (each file estimated on its
// own and summed — a batch used to take the first file's percentage and apply it to all).
function encodeEstimate(rows, { codec = 'h265', crf = 23 }) {
  let before = 0, after = 0, seconds = 0, measured = 0;
  for (const r of rows) {
    const e = estimateEncode(r, { codec, crf: parseInt(crf, 10) || 23 });
    before += e.sizeBefore; after += e.sizeAfter; seconds += r.duration || 0;
    if (e.basis === 'measured') measured++;
  }
  const MB = 1024 * 1024;
  // Rough time estimate: encoding speed factor vs realtime
  const speedFactor = codec === 'av1' ? 0.3 : codec === 'h265' ? 1.5 : 3.0; // with CUDA
  return {
    files: rows.length,
    currentSizeMB: Math.round(before / MB),
    estimatedSizeMB: Math.round(after / MB),
    savingsMB: Math.round((before - after) / MB),
    savingsPct: before ? Math.round(100 * (before - after) / before) : 0,
    estimatedMinutes: seconds > 0 ? Math.round((seconds / 60) / speedFactor) : null,
    basis: measured === rows.length ? 'measured' : measured ? 'mixed' : 'scaled',
    codec, crf: parseInt(crf, 10) || 23
  };
}

router.get('/:id/encode-estimate', (req, res) => {
  const row = db.prepare('SELECT * FROM media_files WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  res.json(encodeEstimate([row], req.query));
});

router.post('/encode-estimate', (req, res) => {
  const ids = (req.body?.mediaIds || []).map(Number).filter(Number.isInteger).slice(0, 5000);
  if (!ids.length) return res.status(400).json({ error: 'mediaIds required' });
  const rows = db.prepare(`SELECT id, size, duration, width, height FROM media_files WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  res.json(encodeEstimate(rows, req.body || {}));
});

// Stream ~30s of a specific audio track so the user can preview it in the browser.
// trackIndex is 0-based among audio streams (matches audio_tracks[].index in DB).
// Must be registered BEFORE the generic /:id route or Express will swallow it.
router.get('/:id/audio/:trackIndex/preview', (req, res) => {
  const row = db.prepare('SELECT path FROM media_files WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });

  const trackIndex = parseInt(req.params.trackIndex);
  if (isNaN(trackIndex)) return res.status(400).json({ error: 'Invalid track index' });

  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Transfer-Encoding', 'chunked');

  const proc = spawn(FFMPEG, [
    '-i', row.path,
    '-map', `0:a:${trackIndex}`,
    '-t', '30',          // 30 second preview
    '-ac', '2',          // stereo output for browser compat
    '-f', 'mp3',
    'pipe:1'
  ]);

  proc.stdout.pipe(res);
  proc.stderr.on('data', () => {});
  req.on('close', () => proc.kill());
});

router.get('/:id', (req, res) => {
  const row = db.prepare(`
    SELECT m.*, l.name as library_name, l.category
    FROM media_files m
    LEFT JOIN libraries l ON l.id = m.library_id
    WHERE m.id = ?
  `).get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  res.json(parseMediaRow(row));
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM media_files WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// POST /api/media/rescan-bad-metadata
// Re-probes every file whose duration or bitrate looks wrong.
// Responds immediately; runs re-probes in the background with 50ms spacing to
// avoid hammering the NAS. Progress can be tracked via the scan-bad-metadata
// status endpoint below.
let badMetaRescanState = null; // { total, done, errors, running }

router.get('/rescan-bad-metadata/status', (req, res) => {
  res.json(badMetaRescanState || { running: false });
});

router.post('/rescan-bad-metadata', async (req, res) => {
  if (badMetaRescanState?.running) {
    return res.status(409).json({ error: 'Already running', state: badMetaRescanState });
  }

  const rows = db.prepare(`
    SELECT id FROM media_files
    WHERE scanned_at IS NOT NULL
    AND (duration > 86400 OR (bitrate < 10 AND size > 1000000))
    ORDER BY filename
  `).all();

  if (rows.length === 0) return res.json({ queued: 0 });

  badMetaRescanState = { running: true, total: rows.length, done: 0, errors: 0 };
  res.json({ queued: rows.length });

  // Run in background — fire-and-forget
  (async () => {
    for (const row of rows) {
      try {
        await rescanMediaFile(row.id);
        badMetaRescanState.done++;
      } catch (_) {
        badMetaRescanState.errors++;
      }
      await new Promise(r => setTimeout(r, 50));
    }
    badMetaRescanState.running = false;
  })().catch(() => { if (badMetaRescanState) badMetaRescanState.running = false; });
});

// GET /api/media/:id/stream          — direct byte-range stream (MKV as-is)
// GET /api/media/:id/stream?transcode=1 — on-the-fly H.264/AAC fragmented MP4
router.get('/:id/stream', (req, res) => {
  const media = db.prepare('SELECT * FROM media_files WHERE id = ?').get(req.params.id);
  if (!media) return res.status(404).json({ error: 'Not found' });
  if (!existsSync(media.path)) return res.status(404).json({ error: 'File not found on disk' });

  if (req.query.transcode === '1') {
    // Stream via FFmpeg → H.264/AAC fragmented MP4 for browser compatibility
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Transfer-Encoding', 'chunked');
    res.setHeader('Cache-Control', 'no-cache');

    const startSec = parseFloat(req.query.t || '0') || 0;
    const ssArgs   = startSec > 0 ? ['-ss', String(startSec)] : [];

    const proc = spawn(FFMPEG, [
      ...ssArgs,
      '-i', media.path,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23',
      '-c:a', 'aac', '-b:a', '192k', '-ac', '2',
      '-movflags', 'frag_keyframe+empty_moov+faststart',
      '-f', 'mp4',
      'pipe:1'
    ]);

    proc.stdout.pipe(res);
    proc.stderr.on('data', () => {});
    req.on('close', () => proc.kill('SIGKILL'));
    proc.on('error', () => res.end());
    return;
  }

  // Direct streaming with byte-range support
  const stat     = statSync(media.path);
  const fileSize = stat.size;
  const ext      = media.path.split('.').pop().toLowerCase();
  const mime     = ext === 'mp4' ? 'video/mp4' : ext === 'webm' ? 'video/webm' : 'video/x-matroska';
  const range    = req.headers.range;

  if (range) {
    const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
    const start = parseInt(startStr, 10);
    const end   = endStr ? parseInt(endStr, 10) : fileSize - 1;
    res.writeHead(206, {
      'Content-Range':  `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges':  'bytes',
      'Content-Length': end - start + 1,
      'Content-Type':   mime
    });
    createReadStream(media.path, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type':   mime,
      'Accept-Ranges':  'bytes'
    });
    createReadStream(media.path).pipe(res);
  }
});

router.post('/:id/rescan', async (req, res) => {
  try {
    await rescanMediaFile(req.params.id);
    const row = db.prepare(`
      SELECT m.*, l.name as library_name, l.category
      FROM media_files m
      LEFT JOIN libraries l ON l.id = m.library_id
      WHERE m.id = ?
    `).get(req.params.id);
    res.json(parseMediaRow(row));
  } catch (err) {
    res.status(err.message.includes('not found') ? 404 : 500).json({ error: err.message });
  }
});

function parseMediaRow(row) {
  return {
    ...row,
    audio_tracks: JSON.parse(row.audio_tracks || '[]'),
    subtitle_tracks: JSON.parse(row.subtitle_tracks || '[]'),
    external_subtitles: JSON.parse(row.external_subtitles || '[]'),
    quality_notes: JSON.parse(row.quality_notes || '[]')
  };
}

export default router;

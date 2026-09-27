import db from '../db/index.js';
import { workerLabel } from './worker-label.js';

// Job types that rewrite the media file itself. Two of these targeting the same file at
// once is never valid: each encodes to its own temp file and then renames it over the
// original, so the slower one silently overwrites the faster one's work — and with two
// workers on different machines they can even swap the file out from under each other
// mid-read. Clicking Encode twice on the Analyse page used to queue two such jobs, which
// the server and the NAS worker then happily ran in parallel on the same movie.
export const FILE_MUTATING_JOBS = new Set([
  'encode', 'audio-remove', 'subtitle-remove', 'subtitle-burn',
  'track-remove', 'audio-patch', 'audio-sync'
]);

// A job already in flight for this file, or null. Matches on the file path *and* the
// media id: the path is what actually collides on disk, but a row can be re-pointed at a
// renamed file (an encode that changes container does exactly that), so the id catches a
// duplicate queued either side of that rename.
export function findConflictingJob(filePath, mediaId, { excludeJobId = null } = {}) {
  const rows = db.prepare(`
    SELECT id, type, status, created_at, worker_id,
           json_extract(data, '$.filePath') AS file_path,
           json_extract(data, '$.mediaId')  AS media_id
    FROM jobs
    WHERE status IN ('pending', 'active')
    ORDER BY created_at
  `).all();

  for (const row of rows) {
    if (!FILE_MUTATING_JOBS.has(row.type)) continue;
    if (excludeJobId && row.id === excludeJobId) continue;
    const samePath  = filePath && row.file_path && row.file_path === filePath;
    const sameMedia = mediaId != null && row.media_id != null && String(row.media_id) === String(mediaId);
    if (samePath || sameMedia) return row;
  }

  // An upgrade that's searching or downloading will replace this file with a better copy.
  // Encoding the old one meanwhile is wasted work — and if the encode finished just after the
  // new file landed, its swap would put the old video back over the upgrade. (Queried directly
  // rather than via upgrades.js, which imports this module.)
  if (mediaId != null) {
    try {
      const up = db.prepare(`SELECT id, created_at FROM upgrade_requests
        WHERE media_id = ? AND status IN ('searching', 'downloading') LIMIT 1`).get(mediaId);
      if (up) return { id: up.id, type: 'upgrade', status: 'active', created_at: up.created_at, worker_id: null };
    } catch { /* table not created yet */ }
  }
  return null;
}

// Express helper: responds 409 and returns true when the caller should stop. The existing
// job's id goes back in the body so the UI can point at the job already running rather
// than just refusing.
export function blockIfConflicting(req, res, { type, filePath, mediaId }) {
  if (!FILE_MUTATING_JOBS.has(type)) return false;
  if (req.body?.force === true) return false;  // deliberate override

  const existing = findConflictingJob(filePath, mediaId);
  if (!existing) return false;

  if (existing.type === 'upgrade') {
    res.status(409).json({
      error: 'An upgrade is downloading a better copy of this file. Wait for it to finish — encoding the old copy now would be wasted, and could overwrite the new one.',
      conflictingJobId: existing.id, conflictingJobType: 'upgrade', conflictingJobStatus: 'active'
    });
    return true;
  }

  const where = existing.status === 'active'
    ? `already being processed${existing.worker_id ? ` on ${workerLabel(existing.worker_id)}` : ''}`
    : 'already queued';
  res.status(409).json({
    error: `This file is ${where} by ${/^[aeiou]/.test(existing.type) ? 'an' : 'a'} ${existing.type} job. Wait for it to finish, or cancel it first.`,
    conflictingJobId: existing.id,
    conflictingJobType: existing.type,
    conflictingJobStatus: existing.status
  });
  return true;
}

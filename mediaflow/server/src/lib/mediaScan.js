import { existsSync, statSync } from 'fs';
import { probeFile } from './ffmpeg.js';
import db from '../db/index.js';

// Re-probe a single media file and update its row.
// Used after track-remove (or any operation that changes the file's streams)
// and by the per-file rescan endpoint.
// Returns the fresh probe result on success, throws on failure.
export async function rescanMediaFile(mediaId) {
  const row = db.prepare('SELECT id, path FROM media_files WHERE id = ?').get(mediaId);
  if (!row) throw new Error(`Media id ${mediaId} not found`);
  if (!existsSync(row.path)) throw new Error(`File not found on disk: ${row.path}`);

  const probe = await probeFile(row.path);
  const stat  = statSync(row.path);

  db.prepare(`
    UPDATE media_files SET
      size               = ?,
      duration           = ?,
      video_codec        = ?,
      width              = ?,
      height             = ?,
      bitrate            = ?,
      fps                = ?,
      hdr                = ?,
      audio_tracks       = ?,
      subtitle_tracks    = ?,
      external_subtitles = ?,
      scanned_at         = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(
    probe.size || stat.size,
    probe.duration,
    probe.video?.codec || null,
    probe.video?.width || null,
    probe.video?.height || null,
    probe.bitrate,
    probe.video?.fps || null,
    probe.video?.hdr ? 1 : 0,
    JSON.stringify(probe.audioTracks || []),
    JSON.stringify(probe.subtitleTracks || []),
    JSON.stringify(probe.externalSubtitles || []),
    mediaId
  );

  return probe;
}

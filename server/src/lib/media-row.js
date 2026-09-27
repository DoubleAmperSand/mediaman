import { basename } from 'path';
import { probeFile } from './ffmpeg.js';
import db from '../db/index.js';
import { calcQuality } from './resolution.js';

/**
 * Re-probe a file a job has just rewritten and refresh its library row.
 *
 * Jobs used to only null out `scanned_at` and leave the rest of the row alone, on the
 * assumption that a later rescan would correct it. Nothing schedules that rescan, so the
 * Library went on showing the file's *old* metadata indefinitely — a finished H265 encode
 * still listed as H264 at its original size, which reads as "the encode did nothing".
 *
 * Falls back to the old invalidate-only behaviour if the probe fails, so a transient
 * ffprobe error can never leave the row asserting values we no longer trust.
 */
export async function refreshMediaRow(mediaId, filePath) {
  if (!mediaId) return null;
  try {
    const info = await probeFile(filePath);
    const quality = calcQuality(info.video, info.bitrate);
    // The path can move when a job changes container (an .mp4 re-encoded to H265 becomes
    // .mkv), so the row follows the file. `path` is UNIQUE: clear any other row already
    // claiming it, which can only be a leftover from a file that no longer exists.
    db.prepare('DELETE FROM media_files WHERE path = ? AND id != ?').run(filePath, mediaId);
    db.prepare(`
      UPDATE media_files
      SET path = ?, filename = ?,
          size = ?, duration = ?, video_codec = ?, width = ?, height = ?,
          bitrate = ?, fps = ?, hdr = ?,
          audio_tracks = ?, subtitle_tracks = ?, external_subtitles = ?,
          scanned_at = CURRENT_TIMESTAMP,
          quality_score = ?, quality_notes = ?,
          verified = 0, verify_status = NULL
      WHERE id = ?
    `).run(
      filePath,
      basename(filePath),
      info.size,
      info.duration,
      info.video?.codec ?? null,
      info.video?.width ?? null,
      info.video?.height ?? null,
      info.bitrate,
      info.video?.fps ?? null,
      info.video?.hdr ? 1 : 0,
      JSON.stringify(info.audioTracks || []),
      JSON.stringify(info.subtitleTracks || []),
      JSON.stringify(info.externalSubtitles || []),
      quality.score,
      JSON.stringify(quality.notes),
      mediaId
    );
    return info;
  } catch (err) {
    console.warn(`[media-row] re-probe failed for ${filePath}: ${err.message} — marking for rescan`);
    try {
      db.prepare(`
        UPDATE media_files
        SET scanned_at = NULL, quality_score = NULL, quality_notes = '[]', verified = 0, verify_status = NULL
        WHERE id = ?
      `).run(mediaId);
    } catch (_) { /* no usable database (remote worker) — the server refreshes on completion */ }
    return null;
  }
}

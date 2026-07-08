import { rename, unlink } from 'fs/promises';
import { existsSync } from 'fs';
import { dirname, basename, extname, join } from 'path';
import { spawn } from 'child_process';
import { notifyPlex } from '../lib/plex.js';
import { rescanMediaFile } from '../lib/mediaScan.js';
import db from '../db/index.js';

const FFMPEG = existsSync('/workspace/bin/ffmpeg') ? '/workspace/bin/ffmpeg' : 'ffmpeg';

// Remove one or more audio and/or subtitle tracks from a file in a single
// stream-copy pass. Original is never deleted — the tmp is atomically renamed
// over it on success. On any failure the tmp is cleaned up.
export default async function trackRemoveProcessor(job) {
  const {
    mediaId,
    filePath,
    audioIndices = [],
    subtitleIndices = []
  } = job.data;

  if (audioIndices.length === 0 && subtitleIndices.length === 0) {
    throw new Error('No tracks specified for removal');
  }
  if (!existsSync(filePath)) {
    throw new Error(`Source file no longer exists: ${filePath}`);
  }

  const ext     = extname(filePath);
  const dir     = dirname(filePath);
  const name    = basename(filePath, ext);
  const tmpPath = join(dir, `${name}.track-remove-tmp${ext}`);

  // Clean up any leftover tmp from a prior failed run before starting
  await unlink(tmpPath).catch(() => {});

  await job.updateProgress(2);

  // -map 0 copies every stream, then each -map -0:a:N / -map -0:s:N drops one
  const mapArgs = ['-map', '0'];
  for (const i of audioIndices)    mapArgs.push('-map', `-0:a:${i}`);
  for (const i of subtitleIndices) mapArgs.push('-map', `-0:s:${i}`);

  const args = ['-i', filePath, ...mapArgs, '-c', 'copy', '-y', tmpPath];

  try {
    await new Promise((resolve, reject) => {
      const proc = spawn(FFMPEG, args);
      let stderr = '';
      proc.stderr.on('data', c => { if (stderr.length < 256 * 1024) stderr += c.toString(); });
      proc.on('error', reject);
      proc.on('close', code => {
        if (code === 0) return resolve();
        // Print the full tail so anything we miss below is still recoverable from the log
        console.error(`[track-remove] FFmpeg exited ${code} for ${filePath}\n--- stderr tail ---\n${stderr.split('\n').slice(-40).join('\n')}\n--- end ---`);
        // Pick the most informative line: prefer a specific error phrase over FFmpeg's
        // generic "Conversion failed!" trailer, and skip statistics lines.
        const lines = stderr.split('\n').map(l => l.trim()).filter(Boolean);
        const specific = lines.filter(l =>
          /error|invalid|no such|permission|denied|unable|unsupported|corrupt|does not|not found/i.test(l)
          && !/^conversion failed/i.test(l)
        );
        const message = specific.pop() || lines.pop() || `FFmpeg exited ${code}`;
        reject(new Error(message));
      });
    });

    await job.updateProgress(90);

    // Atomic swap: rename replaces the target in one syscall. Original stays
    // intact until this returns — no window where the file is missing.
    await rename(tmpPath, filePath);

    // Re-probe the new file so the UI sees the fresh track list immediately
    // (also refreshes size/bitrate). Clear verified — the file changed.
    await rescanMediaFile(mediaId).catch(err => {
      console.warn(`[track-remove] rescan after swap failed for ${filePath}:`, err.message);
    });
    db.prepare('UPDATE media_files SET verified = 0, verify_status = NULL WHERE id = ?').run(mediaId);

    await notifyPlex(filePath);
    await job.updateProgress(100);

    return {
      removedAudio: audioIndices,
      removedSubtitles: subtitleIndices,
      filePath
    };
  } catch (err) {
    // Any failure — encode error or swap error — leaves original untouched.
    // Clean up the orphan tmp so it doesn't accumulate on the NAS.
    await unlink(tmpPath).catch(() => {});
    throw err;
  }
}

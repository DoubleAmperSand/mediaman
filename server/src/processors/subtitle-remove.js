import { rename, unlink } from 'fs/promises';
import { dirname, basename, extname, join } from 'path';
import { spawn } from 'child_process';
import { existsSync } from 'fs';
import db from '../db/index.js';
import { refreshMediaRow } from '../lib/media-row.js';

const FFMPEG = existsSync('/workspace/bin/ffmpeg') ? '/workspace/bin/ffmpeg' : 'ffmpeg';

export default async function subtitleRemoveProcessor(job) {
  const { mediaId, filePath, trackIndex } = job.data;

  if (!existsSync(filePath)) throw new Error(`Source file not found: ${filePath}`);

  const ext     = extname(filePath);
  const dir     = dirname(filePath);
  const name    = basename(filePath, ext);
  const tmpPath = join(dir, `${name}.sub-remove-tmp${ext}`);

  await unlink(tmpPath).catch(() => {});
  await job.updateProgress(5);

  const args = [
    '-i', filePath,
    '-map', '0',
    '-map', `-0:s:${trackIndex}`,
    '-c', 'copy',
    '-y',
    tmpPath
  ];

  try {
    await new Promise((resolve, reject) => {
      const proc = spawn(FFMPEG, args);
      proc.on('error', reject);
      proc.on('close', code => code === 0 ? resolve() : reject(new Error(`FFmpeg exited ${code}`)));
      proc.stderr.on('data', () => {});
    });

    await job.updateProgress(85);
    // Atomic swap — rename replaces target in one syscall; original is never deleted first
    await rename(tmpPath, filePath);

    // Refresh from the rewritten file so the Library shows the remaining tracks and the
    // new size straight away rather than waiting for a rescan.
    await refreshMediaRow(mediaId, filePath);
    await job.updateProgress(100);
    return { removed: trackIndex, filePath };
  } catch (err) {
    await unlink(tmpPath).catch(() => {});
    throw err;
  }
}

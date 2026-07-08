import { rename, unlink } from 'fs/promises';
import { dirname, basename, extname, join } from 'path';
import { spawn } from 'child_process';
import { existsSync } from 'fs';
import db from '../db/index.js';

const FFMPEG = existsSync('/workspace/bin/ffmpeg') ? '/workspace/bin/ffmpeg' : 'ffmpeg';

export default async function subtitleRemoveProcessor(job) {
  const { mediaId, filePath, trackIndex } = job.data;
  await job.updateProgress(5);

  const ext     = extname(filePath);
  const dir     = dirname(filePath);
  const name    = basename(filePath, ext);
  const tmpPath = join(dir, `${name}.sub-remove-tmp${ext}`);

  // -map 0 copies all streams, -map -0:s:<N> removes the target subtitle track
  const args = [
    '-i', filePath,
    '-map', '0',
    '-map', `-0:s:${trackIndex}`,
    '-c', 'copy',
    '-y',
    tmpPath
  ];

  await new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, args);
    proc.on('close', code => code === 0 ? resolve() : reject(new Error(`FFmpeg exited ${code}`)));
    proc.stderr.on('data', () => {});
  });

  await job.updateProgress(85);

  await unlink(filePath);
  await rename(tmpPath, filePath);

  db.prepare('UPDATE media_files SET scanned_at = NULL WHERE id = ?').run(mediaId);

  await job.updateProgress(100);
  return { removed: trackIndex, filePath };
}

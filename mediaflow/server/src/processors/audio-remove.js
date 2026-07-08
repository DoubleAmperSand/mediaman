import { rename, unlink } from 'fs/promises';
import { dirname, basename, extname, join } from 'path';
import { spawn } from 'child_process';
import { existsSync } from 'fs';
import db from '../db/index.js';

const FFMPEG = existsSync('/workspace/bin/ffmpeg') ? '/workspace/bin/ffmpeg' : 'ffmpeg';

export default async function audioRemoveProcessor(job) {
  const { mediaId, filePath, trackIndex } = job.data;
  await job.updateProgress(5);

  const ext = extname(filePath);
  const dir = dirname(filePath);
  const name = basename(filePath, ext);
  const tmpPath = join(dir, `${name}.audio-remove-tmp${ext}`);

  // -map 0 copies all streams, then -map -0:a:<N> removes the target audio track
  const args = [
    '-i', filePath,
    '-map', '0',
    '-map', `-0:a:${trackIndex}`,
    '-c', 'copy',
    '-y',
    tmpPath
  ];

  await new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, args);
    proc.on('close', code => code === 0 ? resolve() : reject(new Error(`FFmpeg exited ${code}`)));
    proc.stderr.on('data', () => {}); // suppress output
  });

  await job.updateProgress(85);

  // Replace original
  await unlink(filePath);
  await rename(tmpPath, filePath);

  // Invalidate scan so next scan picks up new track list
  db.prepare('UPDATE media_files SET scanned_at = NULL WHERE id = ?').run(mediaId);

  await job.updateProgress(100);
  return { removed: trackIndex, filePath };
}

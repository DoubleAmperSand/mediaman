import { spawn } from 'child_process';
import { dirname, basename, extname, join } from 'path';
import { existsSync } from 'fs';

const FFMPEG = existsSync('/workspace/bin/ffmpeg') ? '/workspace/bin/ffmpeg' : 'ffmpeg';

export default async function subtitleExtractProcessor(job) {
  const { filePath, trackIndex, language } = job.data;
  await job.updateProgress(10);

  const dir = dirname(filePath);
  const name = basename(filePath, extname(filePath));
  const lang = language || `track${trackIndex}`;
  const outPath = join(dir, `${name}.${lang}.srt`);

  const args = [
    '-i', filePath,
    '-map', `0:s:${trackIndex}`,
    '-y',
    outPath
  ];

  await new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, args);
    proc.on('close', code => code === 0 ? resolve() : reject(new Error(`FFmpeg exited ${code}`)));
    proc.on('error', reject);
    proc.stderr.on('data', () => {});
  });

  await job.updateProgress(100);
  return { outPath, language: lang };
}

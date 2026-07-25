import { execFile, spawn } from 'child_process';
import { existsSync, writeFileSync, unlinkSync, renameSync, mkdirSync } from 'fs';
import { join, dirname, basename, extname } from 'path';
import { promisify } from 'util';
import { transcribeAudio } from '../lib/whisper.js';
import db from '../db/index.js';

const execFileAsync = promisify(execFile);
const FFMPEG  = existsSync('/workspace/bin/ffmpeg') ? '/workspace/bin/ffmpeg' : 'ffmpeg';
const TMP_DIR = '/tmp/mediaman-subs';

export default async function subtitleBurnProcessor(job) {
  const {
    mediaId, filePath,
    codec = 'h265', crf = 23, useCuda = false, replaceOriginal = false,
    existingSrtPath
  } = job.data;

  mkdirSync(TMP_DIR, { recursive: true });
  await job.updateProgress(5);

  let srtPath = existingSrtPath;

  if (!srtPath) {
    // Extract full audio, generate translated SRT via Whisper
    const tmpAudio = join(TMP_DIR, `${mediaId}-audio-${Date.now()}.mp3`);

    await execFileAsync(FFMPEG, [
      '-i', filePath,
      '-vn', '-ac', '1', '-ar', '16000', '-q:a', '5', '-y', tmpAudio
    ]);

    await job.updateProgress(15);

    let srtContent;
    try {
      // task=translate → Whisper produces English SRT from any source language
      srtContent = await transcribeAudio(tmpAudio, { format: 'srt', task: 'translate' });
    } finally {
      try { unlinkSync(tmpAudio); } catch (_) {}
    }

    await job.updateProgress(50);

    // Save SRT alongside the source file (keep it — reusable)
    const srtName = basename(filePath, extname(filePath)) + '.en.srt';
    srtPath = join(dirname(filePath), srtName);
    writeFileSync(srtPath, srtContent, 'utf8');
  }

  await job.updateProgress(52);

  // Build output path
  const ext = extname(filePath);
  const outPath = replaceOriginal
    ? filePath + '.tmp' + ext
    : join(dirname(filePath), basename(filePath, ext) + '.burned' + ext);

  const codecMap = {
    h264: useCuda ? 'h264_nvenc' : 'libx264',
    h265: useCuda ? 'hevc_nvenc' : 'libx265',
    av1:  useCuda ? 'av1_nvenc'  : 'libaom-av1'
  };

  const hwaccel     = useCuda ? ['-hwaccel', 'cuda'] : [];
  const encoderArgs = useCuda
    ? ['-c:v', codecMap[codec], '-preset', 'p4',     '-cq',  String(crf)]
    : ['-c:v', codecMap[codec], '-preset', 'medium', '-crf', String(crf)];

  // Escape path for FFmpeg's subtitles filter (libass):
  // backslash first, then colon (option separator), then single-quote (value delimiter)
  const escapedSrt = srtPath
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");

  await new Promise((resolve, reject) => {
    const args = [
      ...hwaccel,
      '-i', filePath,
      '-vf', `subtitles='${escapedSrt}'`,
      ...encoderArgs,
      '-c:a', 'copy',
      '-progress', 'pipe:1',
      '-y', outPath
    ];

    const proc = spawn(FFMPEG, args);
    let totalDur = 0;

    proc.stdout.on('data', chunk => {
      for (const line of chunk.toString().split('\n')) {
        const [k, v] = line.split('=');
        if (k?.trim() === 'out_time_us' && totalDur > 0) {
          const elapsed = parseInt(v) / 1e6;
          const pct = Math.min(99, Math.round(52 + (elapsed / totalDur) * 47));
          job.updateProgress(pct);
        }
      }
    });

    proc.stderr.on('data', chunk => {
      const m = chunk.toString().match(/Duration: (\d+):(\d+):([\d.]+)/);
      if (m) totalDur = parseInt(m[1]) * 3600 + parseInt(m[2]) * 60 + parseFloat(m[3]);
    });

    proc.on('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg subtitle-burn exited with code ${code}`));
    });
    proc.on('error', reject);
  });

  if (replaceOriginal && existsSync(outPath)) {
    renameSync(outPath, filePath);
  }

  // Update DB: mark as no longer needing subtitle burn
  db.prepare('UPDATE media_files SET foreign_lang_detected = 0 WHERE id = ?').run(mediaId);

  await job.updateProgress(100);
  return { srtPath, output: replaceOriginal ? filePath : outPath, codec };
}

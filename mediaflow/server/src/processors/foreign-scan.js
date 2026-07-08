import { execFile } from 'child_process';
import { existsSync, unlinkSync, writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { promisify } from 'util';
import { transcribeAudio } from '../lib/whisper.js';
import { analyzeForeignLanguage } from '../lib/ollama.js';
import db from '../db/index.js';

const execFileAsync = promisify(execFile);
const FFMPEG  = existsSync('/workspace/bin/ffmpeg') ? '/workspace/bin/ffmpeg' : 'ffmpeg';
const TMP_DIR = '/tmp/mediaflow-audio';

// Extract 6 × 30-second clips evenly spread across the file, stitch into one audio file
async function extractMultiSample(filePath, duration, prefix) {
  const CLIP_DURATION = 30;
  const SAMPLE_POINTS = [0.05, 0.20, 0.35, 0.50, 0.65, 0.80];

  const clips = [];
  for (let i = 0; i < SAMPLE_POINTS.length; i++) {
    const start = Math.floor(duration * SAMPLE_POINTS[i]);
    if (start + CLIP_DURATION > duration) continue; // skip if past end

    const clipPath = join(TMP_DIR, `${prefix}-clip${i}.mp3`);
    await execFileAsync(FFMPEG, [
      '-ss', String(start), '-i', filePath,
      '-t', String(CLIP_DURATION),
      '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-y', clipPath
    ]);
    clips.push(clipPath);
  }

  // Concatenate clips into a single file via the concat demuxer
  const listPath = join(TMP_DIR, `${prefix}-list.txt`);
  writeFileSync(listPath, clips.map(c => `file '${c}'`).join('\n'));

  const combined = join(TMP_DIR, `${prefix}-combined.mp3`);
  await execFileAsync(FFMPEG, [
    '-f', 'concat', '-safe', '0',
    '-i', listPath,
    '-c', 'copy', '-y', combined
  ]);

  // Clean up individual clips and list
  for (const c of clips) try { unlinkSync(c); } catch (_) {}
  try { unlinkSync(listPath); } catch (_) {}

  return combined;
}

// Extract the full audio track (compressed mono for Whisper)
async function extractFullAudio(filePath, prefix) {
  const outPath = join(TMP_DIR, `${prefix}-full.mp3`);
  await execFileAsync(FFMPEG, [
    '-i', filePath,
    '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-y', outPath
  ], { maxBuffer: 512 * 1024 * 1024 }); // 512 MB buffer for large files
  return outPath;
}

export default async function foreignScanProcessor(job) {
  const { mediaId, filePath, scanMode = 'multi-sample' } = job.data;
  const isFullScan = scanMode === 'full';

  mkdirSync(TMP_DIR, { recursive: true });
  await job.updateProgress(5);

  const row      = db.prepare('SELECT duration FROM media_files WHERE id = ?').get(mediaId);
  const duration = row?.duration || 0;
  const prefix   = `${mediaId}-${Date.now()}`;

  let audioPath;
  if (isFullScan) {
    await job.updateProgress(8);
    audioPath = await extractFullAudio(filePath, prefix);
    await job.updateProgress(30);
  } else {
    audioPath = await extractMultiSample(filePath, duration, prefix);
    await job.updateProgress(35);
  }

  // Send to Whisper
  let whisperResult;
  try {
    whisperResult = await transcribeAudio(audioPath);
  } finally {
    try { unlinkSync(audioPath); } catch (_) {}
  }

  await job.updateProgress(isFullScan ? 80 : 70);

  const primaryLanguage = whisperResult.language || 'en';
  const transcript      = whisperResult.text || '';
  let isForeign         = primaryLanguage !== 'en';

  // Ollama second-pass: catch mixed-language content Whisper labels as "en"
  let ollamaResult = null;
  if (transcript.length > 50) {
    try {
      ollamaResult = await analyzeForeignLanguage(transcript, primaryLanguage);
      if (ollamaResult.confidence !== 'low') {
        isForeign = isForeign || ollamaResult.hasForeignLanguage;
      }
    } catch (err) {
      console.warn('[foreign-scan] Ollama unavailable (non-fatal):', err.message);
    }
  }

  await job.updateProgress(95);

  db.prepare(`
    UPDATE media_files
    SET foreign_lang_detected = ?, detected_language = ?, foreign_lang_scanned = 1
    WHERE id = ?
  `).run(isForeign ? 1 : 0, primaryLanguage, mediaId);

  await job.updateProgress(100);

  return {
    language:   primaryLanguage,
    isForeign,
    scanMode,
    confidence: ollamaResult?.confidence || 'whisper-only',
    transcript: transcript.slice(0, 300)
  };
}

import { rename, unlink } from 'fs/promises';
import { existsSync } from 'fs';
import { dirname, basename, extname, join } from 'path';
import { spawn } from 'child_process';
import { notifyPlex } from '../lib/plex.js';
import { rescanMediaFile } from '../lib/mediaScan.js';
import { probeFile } from '../lib/ffmpeg.js';
import db from '../db/index.js';

const FFMPEG = existsSync('/workspace/bin/ffmpeg') ? '/workspace/bin/ffmpeg' : 'ffmpeg';

// Fix A/V sync by shifting audio stream timestamps to align with video.
// Uses the two-input itsoffset trick for stream-copy (no re-encode):
//   itsoffset = vStart - aStart
//   Input 0 (with offset): audio stream only
//   Input 1 (no offset):   video + subtitle streams
// When itsoffset < 0 (audio was late), new audio start = aStart + offset = vStart >= 0.
// When itsoffset > 0 (audio was early), new audio start = aStart + offset = vStart.
// Both directions are safe for stream copy.
export default async function audioSyncProcessor(job) {
  const { mediaId, filePath } = job.data;

  if (!existsSync(filePath)) throw new Error(`Source file no longer exists: ${filePath}`);

  await job.updateProgress(2);

  const info = await probeFile(filePath);
  const raw = info._rawStreams || [];
  const videoStream = raw.find(s => s.codec_type === 'video');
  const audioStream = raw.find(s => s.codec_type === 'audio');

  if (!videoStream || !audioStream) throw new Error('File has no video or audio stream');

  const vStart = parseFloat(videoStream.start_time || 0);
  const aStart = parseFloat(audioStream.start_time || 0);
  const signedOffsetMs = (aStart - vStart) * 1000; // positive = audio late

  if (Math.abs(signedOffsetMs) < 50) {
    db.prepare('UPDATE media_files SET audio_sync_ok = 1 WHERE id = ?').run(mediaId);
    await job.updateProgress(100);
    return { skipped: true, offsetMs: signedOffsetMs };
  }

  const ext     = extname(filePath);
  const dir     = dirname(filePath);
  const name    = basename(filePath, ext);
  const tmpPath = join(dir, `${name}.audio-sync-tmp${ext}`);

  await unlink(tmpPath).catch(() => {});

  const itsoffset   = vStart - aStart;
  const hasSubs     = raw.some(s => s.codec_type === 'subtitle');
  const maps        = ['-map', '0:a', '-map', '1:v'];
  if (hasSubs) maps.push('-map', '1:s');

  const args = [
    '-itsoffset', String(itsoffset),
    '-i', filePath,
    '-i', filePath,
    ...maps,
    '-c', 'copy',
    '-y', tmpPath
  ];

  await job.updateProgress(10);

  try {
    await new Promise((resolve, reject) => {
      const proc = spawn(FFMPEG, args);
      let stderr = '';
      proc.stderr.on('data', c => { if (stderr.length < 256 * 1024) stderr += c.toString(); });
      proc.on('error', reject);
      proc.on('close', code => {
        if (code === 0) return resolve();
        console.error(`[audio-sync] FFmpeg exited ${code} for ${filePath}\n${stderr.split('\n').slice(-20).join('\n')}`);
        const lines = stderr.split('\n').map(l => l.trim()).filter(Boolean);
        const specific = lines.filter(l =>
          /error|invalid|no such|permission|denied|unable|unsupported|corrupt|does not|not found/i.test(l)
          && !/^conversion failed/i.test(l)
        );
        reject(new Error(specific.pop() || lines.pop() || `FFmpeg exited ${code}`));
      });
    });

    await job.updateProgress(90);
    await rename(tmpPath, filePath);

    await rescanMediaFile(mediaId).catch(err => {
      console.warn(`[audio-sync] rescan failed for ${filePath}:`, err.message);
    });
    db.prepare('UPDATE media_files SET audio_sync_ok = 1, audio_sync_offset = 0 WHERE id = ?').run(mediaId);

    await notifyPlex(filePath);
    await job.updateProgress(100);

    return { fixed: true, offsetMs: signedOffsetMs, filePath };
  } catch (err) {
    await unlink(tmpPath).catch(() => {});
    throw err;
  }
}

import { execFile } from 'child_process';
import { existsSync, renameSync } from 'fs';
import { dirname, basename, extname, join } from 'path';
import { promisify } from 'util';
import { notifyPlex } from '../lib/plex.js';
import db from '../db/index.js';

const execFileAsync = promisify(execFile);
const FFMPEG = existsSync('/workspace/bin/ffmpeg') ? '/workspace/bin/ffmpeg' : 'ffmpeg';

const CODEC_MAP = { aac: 'aac', ac3: 'ac3', mp3: 'libmp3lame' };

export default async function audioPatchProcessor(job) {
  const { mediaId, filePath, tracks, replaceOriginal = false } = job.data;

  await job.updateProgress(5);

  const ext     = extname(filePath);
  const outPath = replaceOriginal
    ? filePath + '.tmp' + ext
    : join(dirname(filePath), basename(filePath, ext) + '.patched' + ext);

  // Build per-track FFmpeg args
  const trackArgs = [];
  for (const track of tracks) {
    const { audioIndex: i, codec, bitrate, stereoDownmix, language, title, clearHandler } = track;

    // Codec re-encode (only if not copy)
    if (codec && codec !== 'copy') {
      trackArgs.push('-c:a:' + i, CODEC_MAP[codec] || codec);
      if (bitrate && bitrate !== 'original') trackArgs.push('-b:a:' + i, bitrate);
    }

    // Stereo downmix
    if (stereoDownmix) trackArgs.push('-ac:a:' + i, '2');

    // Metadata — language tag
    if (language) trackArgs.push(`-metadata:s:a:${i}`, `language=${language}`);

    // Metadata — track title (empty string clears it)
    if (title !== null && title !== undefined) trackArgs.push(`-metadata:s:a:${i}`, `title=${title}`);

    // Metadata — clear handler_name
    if (clearHandler) trackArgs.push(`-metadata:s:a:${i}`, 'handler_name=');
  }

  const args = [
    '-i', filePath,
    '-map', '0',
    '-c', 'copy',
    ...trackArgs,
    '-ignore_unknown', '-dn', '-write_tmcd', '0',
    '-y', outPath
  ];

  await job.updateProgress(10);

  await execFileAsync(FFMPEG, args, { maxBuffer: 64 * 1024 * 1024 });

  await job.updateProgress(90);

  if (replaceOriginal && existsSync(outPath)) {
    renameSync(outPath, filePath);
  }

  // Refresh audio_tracks in DB by re-reading the patched file's metadata
  // We update the fields we know changed so the UI reflects them immediately
  const updatedAudioTracks = tracks.reduce((acc, track) => {
    acc[track.audioIndex] = track;
    return acc;
  }, {});

  const row = db.prepare('SELECT audio_tracks FROM media_files WHERE id = ?').get(mediaId);
  if (row) {
    const existing = JSON.parse(row.audio_tracks || '[]');
    const patched  = existing.map(t => {
      const patch = updatedAudioTracks[t.index];
      if (!patch) return t;
      return {
        ...t,
        language: patch.language  ?? t.language,
        title:    patch.title     ?? t.title,
        codec:    (patch.codec && patch.codec !== 'copy') ? patch.codec : t.codec,
        channels: patch.stereoDownmix ? 2 : t.channels,
        bitrate:  (patch.bitrate && patch.bitrate !== 'original') ? parseInt(patch.bitrate) : t.bitrate
      };
    });
    db.prepare('UPDATE media_files SET audio_tracks = ? WHERE id = ?')
      .run(JSON.stringify(patched), mediaId);
  }

  if (replaceOriginal) await notifyPlex(filePath);

  await job.updateProgress(100);

  return { patched: tracks.length, output: replaceOriginal ? filePath : outPath };
}

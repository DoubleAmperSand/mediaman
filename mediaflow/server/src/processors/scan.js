import { readdirSync, statSync } from 'fs';
import { join, extname, basename } from 'path';
import db from '../db/index.js';
import { probeFile, isVideoFile } from '../lib/ffmpeg.js';

// Benchmark bitrates (kbps) for "well-encoded" H.265 at each resolution tier
const H265_BENCHMARKS = { 2160: 8000, 1080: 4000, 720: 2000, 480: 800, 0: 500 };
// H.264 bloat multiplier — H.264 typically needs ~2x bitrate for same quality
const H264_FACTOR = 2.0;

function resolutionTier(height) {
  if (!height) return 0;
  if (height >= 2160) return 2160;
  if (height >= 1080) return 1080;
  if (height >= 720)  return 720;
  if (height >= 480)  return 480;
  return 0;
}

function calcQuality(video, bitrate) {
  if (!video || !bitrate) return { score: null, notes: [] };

  const tier = resolutionTier(video.height);
  const h265Bench = H265_BENCHMARKS[tier] || 500;
  const notes = [];

  // Codec efficiency: H.265/AV1 are ~50% more efficient than H.264
  const codec = video.codec?.toLowerCase() || '';
  const isModern = codec.includes('hevc') || codec === 'hevc' || codec.includes('av1') || codec.includes('vp9');
  const isLegacy = codec.includes('h264') || codec === 'h264' || codec.includes('mpeg') || codec.includes('xvid');

  // Expected bitrate for this resolution/codec
  const expectedBitrate = isModern ? h265Bench : h265Bench * H264_FACTOR;

  // Score: how bloated is this file? 100 = perfect, lower = more bloated
  // ratio > 1 means file is larger than benchmark
  const ratio = bitrate / expectedBitrate;
  let score = Math.round(Math.max(0, Math.min(100, 100 / Math.max(ratio, 0.1))));

  if (isLegacy) {
    notes.push('legacy_codec');
    if (ratio > 1.2) notes.push('oversized_for_codec');
  }
  if (ratio > 2.0) notes.push('very_high_bitrate');
  if (ratio > 1.5 && isLegacy) notes.push('h265_candidate');
  if (video.hdr && isLegacy) notes.push('hdr_h264');
  if (tier === 2160 && isLegacy) notes.push('4k_h264');

  return { score, notes };
}

function detectAudioSync(probeData) {
  if (!probeData.video || !probeData.audioTracks?.length) {
    return { ok: true, offset: null };
  }
  // Compare video and audio start times from raw ffprobe streams
  const raw = probeData._rawStreams || [];
  const videoStream = raw.find(s => s.codec_type === 'video');
  const audioStream = raw.find(s => s.codec_type === 'audio');

  if (!videoStream || !audioStream) return { ok: true, offset: null };

  const vStart = parseFloat(videoStream.start_time || 0);
  const aStart = parseFloat(audioStream.start_time || 0);
  const signedOffset = (aStart - vStart) * 1000; // ms, positive = audio late

  return {
    ok: Math.abs(signedOffset) < 250,
    offset: Math.round(signedOffset * 10) / 10
  };
}

function walkDir(dir, files = []) {
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walkDir(full, files);
      else if (isVideoFile(full)) files.push(full);
    }
  } catch (_) {}
  return files;
}

export default async function scanProcessor(job) {
  const { libraryId, path } = job.data;

  const files = walkDir(path);
  const total = files.length;
  let processed = 0;
  let syncIssues = 0;
  let h265Candidates = 0;

  const upsertMedia = db.prepare(`
    INSERT INTO media_files (
      library_id, path, filename, size, duration,
      video_codec, width, height, bitrate, fps, hdr,
      audio_tracks, subtitle_tracks, external_subtitles,
      audio_sync_ok, audio_sync_offset, quality_score, quality_notes,
      scanned_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(path) DO UPDATE SET
      library_id = excluded.library_id,
      filename = excluded.filename,
      size = excluded.size,
      duration = excluded.duration,
      video_codec = excluded.video_codec,
      width = excluded.width,
      height = excluded.height,
      bitrate = excluded.bitrate,
      fps = excluded.fps,
      hdr = excluded.hdr,
      audio_tracks = excluded.audio_tracks,
      subtitle_tracks = excluded.subtitle_tracks,
      external_subtitles = excluded.external_subtitles,
      audio_sync_ok = excluded.audio_sync_ok,
      audio_sync_offset = excluded.audio_sync_offset,
      quality_score = excluded.quality_score,
      quality_notes = excluded.quality_notes,
      scanned_at = CURRENT_TIMESTAMP
  `);

  for (const filePath of files) {
    try {
      const stat = statSync(filePath);
      let info = {
        duration: 0, size: stat.size, bitrate: 0,
        video: null, audioTracks: [], subtitleTracks: [], externalSubtitles: [],
        _rawStreams: []
      };

      try { info = await probeFile(filePath); } catch (_) {}

      const { score, notes } = calcQuality(info.video, info.bitrate);
      const sync = detectAudioSync(info);

      if (!sync.ok) syncIssues++;
      if (notes.includes('h265_candidate') || notes.includes('4k_h264')) h265Candidates++;

      upsertMedia.run(
        libraryId,
        filePath,
        basename(filePath),
        info.size || stat.size,
        info.duration,
        info.video?.codec || null,
        info.video?.width || null,
        info.video?.height || null,
        info.bitrate,
        info.video?.fps || null,
        info.video?.hdr ? 1 : 0,
        JSON.stringify(info.audioTracks),
        JSON.stringify(info.subtitleTracks),
        JSON.stringify(info.externalSubtitles),
        sync.ok ? 1 : 0,
        sync.offset,
        score,
        JSON.stringify(notes)
      );
    } catch (err) {
      console.error('Error scanning', filePath, err.message);
    }

    processed++;
    await job.updateProgress(Math.round((processed / total) * 100));
  }

  db.prepare('UPDATE libraries SET last_scan = CURRENT_TIMESTAMP WHERE id = ?').run(libraryId);

  return { scanned: processed, total, syncIssues, h265Candidates, libraryId };
}

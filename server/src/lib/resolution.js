// What resolution a file "is" — the single definition used for labels, filters, stats,
// quality scoring, naming and upgrades.
//
// Width decides as much as height. Films are letterboxed to their aspect ratio, so a 1080p
// Blu-ray is 1920 wide but often far less than 1080 tall: Alien³ is 1920×800, Ben-Hur
// (2.76:1) is 1920×696. Judged by height alone, 2,000+ 1080p files read as 720p or SD — and
// were then scored against SD bitrate expectations and flagged "oversized". Either dimension
// reaching a tier's threshold puts the file in that tier, which also keeps 4:3 content
// (1440×1080, 960×720) right.
//
// Keep resolutionClass and RES_CLASS_SQL in step; client/src/lib/utils.js mirrors them too.

export function resolutionClass(width, height) {
  const w = width || 0, h = height || 0;
  if (!w && !h) return null;
  if (w >= 3200 || h >= 1800) return 2160;
  if (w >= 1800 || h >= 1000) return 1080;
  if (w >= 1200 || h >= 700) return 720;
  if (w >= 640 || h >= 480) return 480;
  return 0;
}

export const RES_CLASS_SQL = `CASE
  WHEN IFNULL(width, 0) = 0 AND IFNULL(height, 0) = 0 THEN NULL
  WHEN IFNULL(width, 0) >= 3200 OR IFNULL(height, 0) >= 1800 THEN 2160
  WHEN IFNULL(width, 0) >= 1800 OR IFNULL(height, 0) >= 1000 THEN 1080
  WHEN IFNULL(width, 0) >= 1200 OR IFNULL(height, 0) >= 700 THEN 720
  WHEN IFNULL(width, 0) >= 640 OR IFNULL(height, 0) >= 480 THEN 480
  ELSE 0 END`;

export function resolutionLabel(width, height) {
  const c = resolutionClass(width, height);
  if (c == null) return '';
  return c >= 2160 ? '4K' : c >= 1080 ? '1080p' : c >= 720 ? '720p' : 'SD';
}

// ── Quality score ────────────────────────────────────────────────────────────

// Benchmark bitrates (kbps) for "well-encoded" H.265 at each resolution tier
const H265_BENCHMARKS = { 2160: 8000, 1080: 4000, 720: 2000, 480: 800, 0: 500 };
// H.264 bloat multiplier — H.264 typically needs ~2x bitrate for same quality
const H264_FACTOR = 2.0;

// video: { codec, width, height, hdr }; bitrate in kbps.
export function calcQuality(video, bitrate) {
  if (!video || !bitrate) return { score: null, notes: [] };

  const tier = resolutionClass(video.width, video.height) || 0;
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
  const score = Math.round(Math.max(0, Math.min(100, 100 / Math.max(ratio, 0.1))));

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

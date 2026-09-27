import db from '../db/index.js';
import { resolutionClass } from './resolution.js';

// How much space an encode will save, learned from encodes that have actually finished.
//
// The old estimate was a flat 45% of the file, whatever the file. Measured against real
// results (20 films with a trusted before-size) that was 30% out per file at the median,
// 3× out at worst, and under-stated the total by about a quarter: real savings ran from 31%
// to 86%, because a bloated rip shrinks far more than an efficient one. What *is* steady is
// the bitrate the encoder produces at a given resolution — so the estimate is
//   new size ≈ learned output bitrate for this resolution × running time  (never above the current size)
// which cut the per-file error to 18% and got the total to within 4%.
//
// Every completed encode is recorded (recordEncodeOutcome), so the estimate keeps improving.

db.exec(`
  CREATE TABLE IF NOT EXISTS encode_outcomes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT UNIQUE,
    media_id INTEGER,
    codec TEXT,
    crf INTEGER,
    use_cuda INTEGER,
    res_class INTEGER,
    duration REAL,
    size_before INTEGER,
    size_after INTEGER,
    output_kbps REAL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_encode_outcomes_res ON encode_outcomes(res_class);
`);

// Relative size of the output at other codec/quality settings, versus H.265 at quality 23 —
// the setting the learned figures come from. Only used to scale; not measured here.
const RELATIVE = {
  h264: { 18: 0.85, 20: 0.80, 23: 0.75, 28: 0.65 },
  h265: { 20: 0.55, 23: 0.45, 28: 0.35, 32: 0.28 },
  av1:  { 25: 0.40, 30: 0.35, 35: 0.28, 40: 0.22 }
};
function settingFactor(codec = 'h265', crf = 23) {
  const table = RELATIVE[codec] || RELATIVE.h265;
  const key = Object.keys(table).reduce((a, b) => Math.abs(b - crf) < Math.abs(a - crf) ? b : a);
  return table[key] / RELATIVE.h265[23];
}

// Until a resolution has enough encodes of its own, scale from the best-measured tier.
// Starting points are this library's own results (Sept 2026: 1080p median 7.4 Mbps, n=122).
const TIER_SCALE = { 0: 0.15, 480: 0.2, 720: 0.3, 1080: 1, 2160: 2.2 };
const DEFAULT_1080_KBPS = 7400;
const MIN_SAMPLES = 5;

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

let _model = null;
function model() {
  if (_model && Date.now() - _model.at < 10 * 60_000) return _model;
  const rows = db.prepare(`SELECT res_class, codec, crf, output_kbps FROM encode_outcomes
    WHERE output_kbps > 0 AND duration > 600`).all();
  const byTier = {};
  for (const r of rows) {
    // Normalise every outcome to H.265 @ 23 so different settings can pool together.
    (byTier[r.res_class] ||= []).push(r.output_kbps / settingFactor(r.codec, r.crf ?? 23));
  }
  const learned = Object.fromEntries(Object.entries(byTier)
    .filter(([, v]) => v.length >= MIN_SAMPLES)
    .map(([k, v]) => [k, { kbps: median(v), n: v.length }]));
  const base1080 = learned[1080]?.kbps ?? DEFAULT_1080_KBPS;
  _model = { at: Date.now(), learned, base1080, samples: rows.length };
  return _model;
}

export function outputKbps(tier) {
  const m = model();
  if (m.learned[tier]) return { kbps: m.learned[tier].kbps, basis: 'measured', samples: m.learned[tier].n };
  return { kbps: m.base1080 * (TIER_SCALE[tier] ?? 1), basis: 'scaled', samples: 0 };
}

// row: { size, duration, width, height }. Returns bytes.
export function estimateEncode(row, { codec = 'h265', crf = 23 } = {}) {
  const size = row.size || 0;
  const tier = resolutionClass(row.width, row.height) ?? 1080;
  const { kbps, basis } = outputKbps(tier);
  let after;
  if (row.duration > 0) {
    after = (kbps * settingFactor(codec, crf) * 1000 / 8) * row.duration;
  } else {
    // No running time to go on: fall back to the measured typical saving (~57%).
    after = size * 0.43 * settingFactor(codec, crf);
  }
  // An encode never grows the file: MediaMan keeps the smaller result.
  after = Math.min(size, Math.round(after));
  const savings = size - after;
  return { sizeBefore: size, sizeAfter: after, savings, savingsPct: size ? Math.round(100 * savings / size) : 0, basis };
}

export function modelSummary() {
  const m = model();
  return {
    samples: m.samples,
    tiers: Object.fromEntries([480, 720, 1080, 2160].map(t => [t, { ...outputKbps(t), kbps: Math.round(outputKbps(t).kbps) }]))
  };
}

// Called when an encode completes, with the library row as it was before the swap and the
// size of the new file.
export function recordEncodeOutcome({ jobId, mediaId, before, sizeAfter, duration, width, height, codec, crf, useCuda }) {
  if (!sizeAfter || !duration) return;
  db.prepare(`INSERT OR IGNORE INTO encode_outcomes
      (job_id, media_id, codec, crf, use_cuda, res_class, duration, size_before, size_after, output_kbps)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    jobId, mediaId, codec || 'h265', crf ?? 23, useCuda ? 1 : 0,
    resolutionClass(width, height), duration, before ?? null, sizeAfter, sizeAfter * 8 / duration / 1000);
  _model = null;
}

// One-time seed from encodes finished before outcomes were recorded. Only the output side is
// known for those (the file on disk now), which is all the model needs; size_before stays
// empty. Rows that have since been replaced by something else (an upgrade) are skipped.
(function seedFromHistory() {
  if (db.prepare('SELECT COUNT(*) n FROM encode_outcomes').get().n > 0) return;
  const rows = db.prepare(`
    SELECT j.id AS job_id, j.data, m.id AS media_id, m.size, m.duration, m.width, m.height, m.video_codec
    FROM jobs j JOIN media_files m ON m.id = json_extract(j.data, '$.mediaId')
    WHERE j.type = 'encode' AND j.status = 'completed'`).all();
  let n = 0;
  for (const r of rows) {
    const d = JSON.parse(r.data || '{}');
    const want = (d.codec || 'h265') === 'h265' ? 'hevc' : d.codec;
    if (r.video_codec !== want || !(r.duration > 0)) continue;
    recordEncodeOutcome({ jobId: r.job_id, mediaId: r.media_id, sizeAfter: r.size, duration: r.duration,
      width: r.width, height: r.height, codec: d.codec, crf: d.crf, useCuda: d.useCuda });
    n++;
  }
  if (n) console.log(`[savings] Seeded the estimate from ${n} finished encodes`);
})();

/**
 * Scheduler — runs every 60 s and handles:
 *   1. Quiet hours   — pause/resume all queues based on day + time window
 *   2. Scheduled scan — weekly full library scan at a configured day/time
 *   3. Arr polling   — poll Sonarr/Radarr for recent imports, probe + auto-encode
 */

import { basename, extname } from 'path';
import { findConflictingJob } from './job-guard.js';
import { statSync } from 'fs';
import db from '../db/index.js';
import { probeFile } from './ffmpeg.js';
import { getRecentImports, localPathFor } from './arr.js';
import { resolutionClass } from './resolution.js';
import {
  scanQueue, encodeQueue,
  scanEvents,
  audioRemoveQueue, subtitleExtQueue, foreignScanQueue,
  subtitleBurnQueue, audioPatchQueue, subtitleRemoveQueue,
  verifyQueue
} from '../jobs/queues.js';

// ── Helpers ────────────────────────────────────────────────────────────────

function getSetting(key, fallback = null) {
  return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? fallback;
}

const ALL_QUEUES = [
  scanQueue, encodeQueue, verifyQueue, audioRemoveQueue,
  subtitleExtQueue, foreignScanQueue, subtitleBurnQueue, audioPatchQueue, subtitleRemoveQueue
];

// ── Quiet Hours ────────────────────────────────────────────────────────────

function isInQuietHours() {
  if (getSetting('perf_quiet_enabled') !== 'true') return false;

  const now    = new Date();
  const dayStr = getSetting('perf_quiet_days', '0,1,2,3,4,5,6');
  const days   = dayStr.split(',').map(Number).filter(n => !isNaN(n));
  if (!days.includes(now.getDay())) return false;

  const start = getSetting('perf_quiet_start', '22:00');
  const end   = getSetting('perf_quiet_end',   '08:00');
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const nowMin   = now.getHours() * 60 + now.getMinutes();
  const startMin = sh * 60 + sm;
  const endMin   = eh * 60 + em;

  return startMin < endMin
    ? nowMin >= startMin && nowMin < endMin
    : nowMin >= startMin || nowMin < endMin;
}

let quietActive = false;

async function tickQuietHours() {
  try {
    const inQuiet = isInQuietHours();
    if (inQuiet && !quietActive) {
      await Promise.all(ALL_QUEUES.map(q => q.pause()));
      quietActive = true;
      console.log('[quiet-hours] Active — queues paused');
    } else if (!inQuiet && quietActive) {
      await Promise.all(ALL_QUEUES.map(q => q.resume()));
      quietActive = false;
      console.log('[quiet-hours] Ended — queues resumed');
    }
  } catch (err) {
    console.warn('[quiet-hours] tick failed:', err.message);
  }
}

// ── Scheduled Scan ─────────────────────────────────────────────────────────

let lastScheduledScan = null; // ISO string of when we last triggered a scan

async function tickScheduledScan() {
  try {
    if (getSetting('sched_scan_enabled') !== 'true') return;

    const day  = parseInt(getSetting('sched_scan_day',  '0')); // 0=Sun
    const time = getSetting('sched_scan_time', '03:00');
    const [sh, sm] = time.split(':').map(Number);

    const now = new Date();
    if (now.getDay() !== day) return;
    if (now.getHours() !== sh || now.getMinutes() !== sm) return;

    // Avoid running twice within the same minute
    const key = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${day}`;
    if (lastScheduledScan === key) return;
    lastScheduledScan = key;

    const libraries = db.prepare('SELECT id, name FROM libraries').all();
    for (const lib of libraries) {
      await scanQueue.add('scan', { libraryId: lib.id }, {
        jobId: `scheduled-scan-${lib.id}-${Date.now()}`
      });
    }
    console.log(`[scheduler] Triggered weekly scan for ${libraries.length} libraries`);
  } catch (err) {
    console.warn('[scheduler] scheduled scan failed:', err.message);
  }
}

// ── Auto-encode ────────────────────────────────────────────────────────────

function matchesAutoEncodeRules(probeData) {
  if (getSetting('auto_encode_enabled') !== 'true') return false;

  const codec  = (probeData.video?.codec || '').toLowerCase();
  const tier   = resolutionClass(probeData.video?.width, probeData.video?.height) || 0;

  // Codec condition — empty means "any"
  const allowedCodecs = getSetting('auto_encode_codecs', '');
  if (allowedCodecs) {
    const list = allowedCodecs.split(',').map(s => s.trim().toLowerCase());
    if (!list.some(c => codec.includes(c))) return false;
  }

  // Minimum resolution condition — 0 means "any"
  const minHeight = parseInt(getSetting('auto_encode_min_height', '0') || '0');
  if (minHeight > 0 && tier < minHeight) return false;

  return true;
}

async function probeAndProcess(filePath) {
  try {
    const stat = statSync(filePath);
    const probe = await probeFile(filePath);

    // Find the library this file belongs to
    const library = db.prepare(
      "SELECT id FROM libraries WHERE ? LIKE path || '%'"
    ).get(filePath);
    if (!library) {
      console.warn('[scheduler] No matching library for', filePath);
      return;
    }

    // Upsert into media_files (basic probe data, quality score computed on next scan)
    db.prepare(`
      INSERT INTO media_files (
        library_id, path, filename, size, duration,
        video_codec, width, height, bitrate, fps, hdr,
        audio_tracks, subtitle_tracks, external_subtitles, scanned_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(path) DO UPDATE SET
        library_id = excluded.library_id,
        filename   = excluded.filename,
        size       = excluded.size,
        duration   = excluded.duration,
        video_codec= excluded.video_codec,
        width      = excluded.width,
        height     = excluded.height,
        bitrate    = excluded.bitrate,
        fps        = excluded.fps,
        hdr        = excluded.hdr,
        audio_tracks      = excluded.audio_tracks,
        subtitle_tracks   = excluded.subtitle_tracks,
        external_subtitles= excluded.external_subtitles,
        scanned_at = CURRENT_TIMESTAMP
    `).run(
      library.id, filePath, basename(filePath),
      probe.size || stat.size, probe.duration,
      probe.video?.codec || null,
      probe.video?.width || null,
      probe.video?.height || null,
      probe.bitrate,
      probe.video?.fps || null,
      probe.video?.hdr ? 1 : 0,
      JSON.stringify(probe.audioTracks),
      JSON.stringify(probe.subtitleTracks),
      JSON.stringify(probe.externalSubtitles)
    );

    console.log(`[scheduler] Probed & stored: ${basename(filePath)}`);

    if (matchesAutoEncodeRules(probe)) {
      // Look up the file's new DB id and default encode settings
      const row = db.prepare('SELECT id FROM media_files WHERE path = ?').get(filePath);
      if (!row) return;

      const encodeDefaults = {
        codec:     getSetting('encode_codec',     'h265'),
        container: getSetting('encode_container', 'mkv'),
        crf:       23,
        useCuda:   getSetting('encode_cuda', 'true') === 'true',
        speed:     getSetting('encode_speed', 'medium'),
        gpu:       getSetting('encode_gpu',   'auto')
      };

      // The file may already be queued or encoding — from a manual click, an earlier
      // auto-encode, or a workflow. A second job would race the first over the same file.
      const clash = findConflictingJob(filePath, row.id);
      if (clash) {
        console.log(`[scheduler] Auto-encode skipped, ${clash.type} job ${clash.status}: ${basename(filePath)}`);
        return;
      }

      const jobId  = `auto-encode-${row.id}-${Date.now()}`;
      const jobData = { mediaId: row.id, filePath, ...encodeDefaults };
      await encodeQueue.add('encode', jobData, { jobId });
      db.prepare('INSERT OR REPLACE INTO jobs (id, type, status, data) VALUES (?, ?, ?, ?)')
        .run(jobId, 'encode', 'pending', JSON.stringify(jobData));
      console.log(`[scheduler] Auto-encode queued for: ${basename(filePath)}`);
    }
  } catch (err) {
    console.warn('[scheduler] probeAndProcess failed:', filePath, err.message);
  }
}

// ── Arr Polling ────────────────────────────────────────────────────────────

const arrLastCheck = {}; // keyed by service id

async function tickArr(type) {
  let instances = [];
  try {
    instances = db.prepare("SELECT * FROM services WHERE type=? AND enabled=1").all(type);
  } catch { return; } // services table may not exist yet on very first run

  for (const svc of instances) {
    try {
      const intervalMin = parseInt(svc.poll_interval || '15');
      const last = arrLastCheck[svc.id];
      if (last) {
        const elapsed = (Date.now() - new Date(last).getTime()) / 60_000;
        if (elapsed < intervalMin) continue;
      }

      const imports = await getRecentImports(svc.url, svc.api_key, last || null);
      arrLastCheck[svc.id] = new Date().toISOString();

      for (const reported of imports) {
        const filePath = await localPathFor(svc, reported);
        console.log(`[${type}] New import from ${svc.name}: ${basename(filePath)}`);
        await probeAndProcess(filePath);
      }
    } catch (err) {
      console.warn(`[${type}] poll failed for ${svc.name}:`, err.message);
    }
  }
}

// ── Init ───────────────────────────────────────────────────────────────────

export function initScheduler() {
  async function tick() {
    await tickQuietHours();
    await tickScheduledScan();
    await tickArr('sonarr');
    await tickArr('radarr');
  }

  tick(); // run immediately on startup
  setInterval(tick, 60_000);
  console.log('[scheduler] Initialised');
}

// Called from webhook handler — no polling interval check
export async function handleArrImport(filePath) {
  await probeAndProcess(filePath);
}

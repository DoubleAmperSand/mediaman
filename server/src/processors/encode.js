import { rename, unlink, copyFile, mkdir, rm, readdir, readlink, access, stat } from 'fs/promises';
import { constants, realpathSync } from 'fs';
import { dirname, basename, extname, join } from 'path';
import { encodeFile, verifyFile, checkNvencAvailable, getGpuCount } from '../lib/ffmpeg.js';
import { notifyPlex } from '../lib/plex.js';
import { acquireTransferSlot } from '../lib/transfer-lock.js';
import db from '../db/index.js';
import { isCancelled } from '../lib/job-cancel.js';

const CODEC_EXT = { h265: '.mkv', av1: '.mkv', h264: '.mp4' };

// ── GPU allocation across concurrent encodes ────────────────────────────────
// Without this, every CUDA encode targets GPU 0 and a second card sits idle. Each in-flight
// encode holds one slot on the least-loaded GPU and releases it when finished, so N parallel
// encodes fan out across all detected cards. Least-loaded (not plain round-robin) keeps the
// balance correct even when jobs finish at different times.
const _gpuLoad = [];
function acquireGpu() {
  const n = getGpuCount();
  if (n <= 0) return { index: null, release: () => {} };
  while (_gpuLoad.length < n) _gpuLoad.push(0);
  let best = 0;
  for (let i = 1; i < n; i++) if (_gpuLoad[i] < _gpuLoad[best]) best = i;
  _gpuLoad[best]++;
  let released = false;
  return { index: best, release: () => { if (!released) { released = true; _gpuLoad[best]--; } } };
}

// Remote workers set this env var to a fast local scratch path, e.g. /tmp/mediaman-work.
// When absent, the server checks the perf_encode_mode setting instead.
const WORKER_TEMP_DIR = process.env.WORKER_TEMP_DIR || null;
// The image points this at /app/data/work so encode copies land on the mounted app-data
// folder, not inside the container (where a 40 GB film fills the docker image).
const SERVER_TEMP_BASE = process.env.MEDIAMAN_WORK_DIR || '/tmp/mediaman-work';

// These processors are loaded by the worker too, which ships without a usable database.
// Reading a setting must therefore never throw — it just means "no opinion, use the default".
function readSetting(key) {
  try {
    return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null;
  } catch (_) {
    return null;
  }
}

// Resolve local-copy vs in-place. Read lazily rather than at import time: the worker updates
// WORKER_ENCODE_MODE in-process when its config changes and then restarts its queue workers,
// and a module-level const would keep the value captured at first import.
//
// 'auto' preserves the historical behaviour — a remote worker copies locally (its scratch is
// fast and local, and streaming over SMB for a whole encode seeks the array to death), while
// the server honours the perf_encode_mode setting. A worker running *on* the storage should be
// set to 'inplace': copying a file to a temp dir on the same box doubles its I/O for nothing.
export function resolveEncodeMode() {
  const mode = process.env.WORKER_ENCODE_MODE || 'auto';
  if (mode === 'inplace' || mode === 'localcopy') return mode;
  if (WORKER_TEMP_DIR) return 'localcopy';
  return readSetting('perf_encode_mode') === 'localcopy' ? 'localcopy' : 'inplace';
}

// Check /proc/*/fd to see if any process has filePath open.
async function isFileInUse(filePath) {
  let realPath;
  try { realPath = realpathSync(filePath); } catch { return false; }
  try {
    const pids = await readdir('/proc');
    for (const pid of pids) {
      if (!/^\d+$/.test(pid)) continue;
      try {
        const fds = await readdir(`/proc/${pid}/fd`);
        for (const fd of fds) {
          try {
            const link = await readlink(`/proc/${pid}/fd/${fd}`);
            if (link === realPath) return true;
          } catch { /* fd may have closed between readdir and readlink */ }
        }
      } catch { /* process may have exited */ }
    }
  } catch { /* /proc unavailable — non-Linux */ }
  return false;
}

// Wait up to maxWaitMs for the file to be closed by all readers.
// On Linux, rename() atomically replaces the target even if it's open,
// so this is a courtesy wait rather than a hard requirement.
async function waitForFileFree(filePath, job, { maxWaitMs = 300_000, pollMs = 15_000 } = {}) {
  const deadline = Date.now() + maxWaitMs;
  let warned = false;
  while (Date.now() < deadline) {
    if (!(await isFileInUse(filePath))) return;
    if (!warned) {
      console.warn(`[encode] ${basename(filePath)} is currently open (being watched?) — waiting up to 5 min before swap`);
      warned = true;
    }
    await new Promise(r => setTimeout(r, pollMs));
  }
  console.warn(`[encode] ${basename(filePath)} still in use after wait — proceeding with atomic rename anyway`);
}

/**
 * Move the finished encode to its final path and retire the original.
 *
 * The output container does not always match the source: re-encoding an .mp4 or .m2ts to H265
 * produces Matroska. Renaming that output onto the *original* path — which is what used to
 * happen — left a Matroska file called .mp4, which players tolerate by sniffing but Plex and
 * the *arrs misidentify, and which simply lies about what the file is.
 *
 * When the extension changes this is no longer a single atomic rename, so the order matters:
 * put the new file in place first and remove the original only once that has succeeded. An
 * interruption then leaves both files (recoverable) rather than neither.
 */
export async function placeEncodedFile(tempPath, originalPath, encodeExt, job) {
  const origExt = extname(originalPath);
  const sameContainer = origExt.toLowerCase() === encodeExt.toLowerCase();
  const targetPath = sameContainer
    ? originalPath
    : join(dirname(originalPath), `${basename(originalPath, origExt)}${encodeExt}`);

  await waitForFileFree(originalPath, job);

  if (sameContainer) {
    // rename() replaces the target in one syscall — no window where the file is absent.
    await rename(tempPath, targetPath);
    return targetPath;
  }

  // Never clobber an unrelated file that already occupies the target name.
  const existing = await stat(targetPath).catch(() => null);
  if (existing) {
    throw new Error(
      `Cannot save the encode as ${basename(targetPath)} — a different file already exists there. ` +
      `The encoded output is at ${basename(tempPath)}; move it manually to finish.`
    );
  }

  await rename(tempPath, targetPath);
  await unlink(originalPath).catch((err) => {
    // The encode is safely in place; a failure here only leaves the old file behind.
    console.warn(`[encode] saved ${basename(targetPath)} but could not remove the original ${basename(originalPath)}: ${err.message}`);
  });
  console.log(`[encode] container changed ${origExt} → ${encodeExt}: ${basename(targetPath)}`);
  return targetPath;
}

export default async function encodeProcessor(job) {
  let { mediaId, filePath, codec, crf, preset, useCuda, container, speed, gpu } = job.data;

  // Pre-flight: verify source file is readable before touching anything.
  // This catches two cases early: (a) file deleted/moved since the job was queued,
  // (b) server worker that can't access /Media — fail immediately with a clear message
  // rather than letting FFmpeg report a cryptic "no such file" after spawning.
  try {
    await access(filePath, constants.R_OK);
  } catch {
    throw new Error(
      `Source file not accessible: ${basename(filePath)}. ` +
      `The file may have been moved or deleted, or this worker cannot reach the media path. ` +
      `If your media is on a NAS, ensure a worker node with NAS access is running.`
    );
  }

  // Safety check: refuse to encode a file that looks like a previous temp output
  // (guards against double-encoding a partially-complete encode left on disk).
  if (basename(filePath).includes('.mediaman-')) {
    throw new Error(`Refusing to encode a mediaman temp file: ${basename(filePath)}`);
  }

  // Auto-fallback: if CUDA was requested but NVENC isn't available, switch to CPU
  let gpuFallback = false;
  if (useCuda) {
    const nvencOk = await checkNvencAvailable();
    if (!nvencOk) {
      console.warn(`[encode] NVENC not available — falling back to CPU for job ${job.id}`);
      useCuda = false;
      gpuFallback = true;
    }
  }

  // Pick which GPU this encode runs on. Default ('auto', unset, or empty) → least-loaded
  // card so parallel encodes spread across every GPU; an explicit numeric setting pins to
  // that specific card. The slot is released in the finally below, whatever the outcome.
  let releaseGpu = () => {};
  if (useCuda && (gpu == null || gpu === '' || gpu === 'auto')) {
    const alloc = acquireGpu();
    gpu = alloc.index;          // null when no GPU detected → let the driver choose
    releaseGpu = alloc.release;
    if (gpu != null) console.log(`[encode] job ${job.id} assigned to GPU ${gpu} (${getGpuCount()} detected)`);
  }

  const origExt   = extname(filePath);
  const name      = basename(filePath, origExt);
  const encodeExt = container ? `.${container}` : (CODEC_EXT[codec] || origExt);

  const useLocalCopy = resolveEncodeMode() === 'localcopy';
  const tempBase = WORKER_TEMP_DIR || SERVER_TEMP_BASE;

  // readrate only applies in in-place mode (in local-copy mode the heavy transfer is copyFile, not FFmpeg)
  const readrate = (useLocalCopy ? null : readSetting('perf_readrate')) || 'unlimited';

  try {
    if (useLocalCopy) {
      return await encodeWithLocalCopy(job, { mediaId, filePath, codec, crf, preset, speed, useCuda, gpu, name, encodeExt, tempBase, gpuFallback });
    } else {
      return await encodeInPlace(job, { mediaId, filePath, codec, crf, preset, speed, useCuda, gpu, readrate, name, encodeExt, gpuFallback });
    }
  } finally {
    releaseGpu();
  }
}


// Cancelling a job kills its FFmpeg process — but an encode spends long stretches outside
// FFmpeg, copying tens of gigabytes to and from the NAS, where there is no process to kill.
// Without these checks a cancelled job ran happily to completion and replaced the file
// anyway. The check immediately before the swap is the important one: it is the last moment
// at which the original is still intact.
async function abortIfCancelled(job, stage) {
  if (!job?.id) return;
  if (!(await isCancelled(job.id))) return;
  console.log(`[encode] job ${job.id} cancelled during ${stage} — original left untouched`);
  const err = new Error('Cancelled by user');
  err.cancelled = true;
  throw err;
}

// ── Mode 1: Local copy (remote worker nodes) ────────────────────────────────
// Copies file locally, encodes + verifies locally, copies result back, then swaps.
async function encodeWithLocalCopy(job, { mediaId, filePath, codec, crf, preset, speed, useCuda, gpu, name, encodeExt, tempBase, gpuFallback }) {
  const workDir     = join(tempBase, job.id);
  let swapped = false;
  const localInput  = join(workDir, basename(filePath));
  const localOutput = join(workDir, `${name}.encode${encodeExt}`);
  const nasTemp     = join(dirname(filePath), `${name}.mediaman-new${encodeExt}`);

  await mkdir(workDir, { recursive: true });

  try {
    // Stage 1: Copy source from NAS to local (0 → 4%)
    // Held only for the transfer itself — the encode below is local and must not occupy a slot.
    await job.updateProgress(1);
    const releaseIn = await acquireTransferSlot(`job ${job.id} copy-in`);
    try {
      await copyFile(filePath, localInput);
    } finally {
      await releaseIn();
    }
    await job.updateProgress(4);
    await abortIfCancelled(job, 'copy-in');

    // Stage 2: Encode locally (4 → 78%)
    await encodeFile({
      input: localInput,
      output: localOutput,
      codec, crf, preset, speed, useCuda, gpu, readrate: undefined,
      jobId: job.id,
      onProgress: async (pct) => {
        await job.updateProgress(4 + Math.round(pct * 0.74));
      }
    });
    await job.updateProgress(78);

    // Stage 3: Verify local encoded output (78 → 88%) — verify is shorter here vs in-place since output is small/local
    // Audio/subs are copied untouched; only the video we produced needs decoding.
    const verify = await verifyFile(localOutput, {
      videoOnly: true,
      onProgress: async (pct) => { await job.updateProgress(78 + Math.round(pct * 0.10)); }
    });

    if (verify.status === 'corrupt') {
      throw new Error(
        `Encoded file failed verification (${verify.errors.slice(0, 2).join('; ')}). ` +
        `Original on NAS is untouched.`
      );
    }
    await job.updateProgress(88);

    // Stage 4: Copy verified output back to NAS with a temp name (88 → 95%)
    const releaseOut = await acquireTransferSlot(`job ${job.id} copy-back`);
    let nasTempStat;
    try {
      await copyFile(localOutput, nasTemp);
      // Sanity check: ensure the NAS temp file was actually written and is non-zero
      nasTempStat = await stat(nasTemp);
    } finally {
      await releaseOut();
    }
    if (nasTempStat.size === 0) {
      throw new Error(`Encoded output was written to NAS but is empty — aborting swap. Original is untouched.`);
    }
    await job.updateProgress(95);

    await abortIfCancelled(job, 'pre-swap');

    // Stage 5: Wait for file to be free, then atomically replace original (95 → 100%)
    // rename() on Linux atomically replaces the target — no window where the file is absent.
    // Any process that already has the original open keeps its fd valid until it closes.
    // Verify the original still exists immediately before the swap — fail loudly if it's gone
    await access(filePath, constants.R_OK).catch(() => {
      throw new Error(`Original file disappeared before swap: ${basename(filePath)}. Encoded output saved as ${basename(nasTemp)} — rename it manually to recover.`);
    });
    const finalPath = await placeEncodedFile(nasTemp, filePath, encodeExt, job);
    swapped = true;

    await notifyPlex(finalPath);

    await job.updateProgress(100);
    return { codec, verifyStatus: verify.status, outputPath: finalPath, gpuFallback };

  } finally {
    // Always clean up local temp dir, even on failure
    await rm(workDir, { recursive: true, force: true }).catch(() => {});

    // If we failed before completing the swap, remove the NAS temp file if it exists.
    // After a successful swap nasTemp has already been renamed away, so skip it.
    if (!swapped) await unlink(nasTemp).catch(() => {});
  }
}

// ── Mode 2: In-place (server built-in worker, NAS files are local) ──────────
// Encodes to a sibling temp file, verifies, then atomically replaces original.
async function encodeInPlace(job, { mediaId, filePath, codec, crf, preset, speed, useCuda, gpu, readrate, name, encodeExt, gpuFallback }) {
  const tempPath = join(dirname(filePath), `${name}.mediaman-encode${encodeExt}`);
  let swapped = false;

  try {
    // Stage 1: Encode (0 → 70%)
    await encodeFile({
      input: filePath,
      output: tempPath,
      codec, crf, preset, speed, useCuda, gpu, readrate,
      jobId: job.id,
      onProgress: async (pct) => {
        await job.updateProgress(Math.round(pct * 0.70));
      }
    });
    await job.updateProgress(70);

    // Stage 2: Verify (70 → 95%)
    // Audio/subs are copied untouched; only the video we produced needs decoding.
    const verify = await verifyFile(tempPath, {
      videoOnly: true,
      onProgress: async (pct) => { await job.updateProgress(70 + Math.round(pct * 0.25)); }
    });

    if (verify.status === 'corrupt') {
      throw new Error(
        `Encoded file failed verification (${verify.errors.slice(0, 2).join('; ')}). ` +
        `Original untouched. Temp file: ${tempPath}`
      );
    }
    await job.updateProgress(95);

    await abortIfCancelled(job, 'pre-swap');

    // Stage 3: Atomically replace original (95 → 100%)
    // Verify temp output is non-empty before doing anything destructive
    const tempStat = await stat(tempPath);
    if (tempStat.size === 0) {
      throw new Error(`Encoded temp file is empty — aborting swap. Original is untouched at ${basename(filePath)}.`);
    }
    const finalPath = await placeEncodedFile(tempPath, filePath, encodeExt, job);
    swapped = true;

    await notifyPlex(finalPath);

    await job.updateProgress(100);
    return { codec, verifyStatus: verify.status, outputPath: finalPath, gpuFallback };

  } finally {
    // Clean up temp file if the swap didn't complete (corrupt check failure, rename error, etc.)
    if (!swapped) {
      await unlink(tempPath).catch(() => {});
    }
  }
}

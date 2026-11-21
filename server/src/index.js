import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { join, dirname, basename } from 'path';
import { fileURLToPath } from 'url';
import { existsSync } from 'fs';

import db from './db/index.js';
import { requireAuth, isAuthEnabled } from './lib/auth.js';
import jwt from 'jsonwebtoken';
import authRouter, { seedAdminUser } from './api/auth.js';
import librariesRouter from './api/libraries.js';
import mediaRouter from './api/media.js';
import jobsRouter from './api/jobs.js';
import workersRouter from './api/workers.js';
import namingRouter from './api/naming.js';
import settingsRouter from './api/settings.js';
import audiotoolsRouter from './api/audiotools.js';
import browseRouter from './api/browse.js';
import webhooksRouter from './api/webhooks.js';
import servicesRouter from './api/services.js';
import automationRouter from './api/automation.js';
import arrRouter from './api/arr.js';
import { startUpgradeTracker, setUpgradeNotifier } from './lib/upgrades.js';
import {
  scanEvents, encodeEvents, verifyEvents, audioRemoveEvents,
  subtitleExtEvents, foreignScanEvents, subtitleBurnEvents,
  audioPatchEvents, subtitleRemoveEvents, trackRemoveEvents, audioSyncEvents,
  scanQueue, encodeQueue, verifyQueue, audioRemoveQueue,
  subtitleExtQueue, foreignScanQueue, subtitleBurnQueue,
  audioPatchQueue, subtitleRemoveQueue, trackRemoveQueue, audioSyncQueue,
  createQueueWorker, checkRedisConnection, waitForRedis
} from './jobs/queues.js';
import { checkNvencAvailable, getGpuCount } from './lib/ffmpeg.js';
import { publishTransferLimit } from './lib/transfer-lock.js';
import { refreshMediaRow } from './lib/media-row.js';
import { notify } from './lib/notifications.js';
import { initScheduler } from './lib/scheduler.js';
import { setQueueStateNotifier } from './lib/queue-pause.js';
import { startDiscoveryBroadcast } from './lib/discovery.js';
import { advanceWorkflowOnJobComplete, failWorkflowOnJobFailed } from './lib/workflow-engine.js';
import { workerLabel } from './lib/worker-label.js';
// Job types that rewrite the media file itself, and so invalidate its library row.
import { FILE_MUTATING_JOBS } from './lib/job-guard.js';
import { recordEncodeOutcome } from './lib/savings.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3001;
const app = express();
const httpServer = createServer(app);

// Last-resort safety net. A single unhandled rejection or uncaught exception — most often a
// transient Redis/network error escaping some async path — would otherwise tear down the
// whole server, and on restart it could crash-loop against the same outage. For a
// long-running self-hosted service, staying up in a degraded state and recovering when the
// dependency returns beats dying. Log loudly; do not exit.
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason?.stack || reason?.message || reason);
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err?.stack || err?.message || err);
});

const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map(s => s.trim())
  : true; // default: allow all origins (self-hosted LAN, no fixed URL)

const io = new Server(httpServer, {
  cors: { origin: ALLOWED_ORIGINS, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 1e6,
});

// Socket.io auth middleware — validate JWT if auth is enabled
io.use((socket, next) => {
  if (!isAuthEnabled()) return next();
  const token = socket.handshake.auth?.token || socket.handshake.headers?.authorization?.replace('Bearer ', '');
  if (!token) return next(new Error('Authentication required'));
  try {
    jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    next(new Error('Invalid or expired token'));
  }
});

app.disable('x-powered-by');
app.use(cors({ origin: ALLOWED_ORIGINS }));
app.use(express.json({ limit: '2mb' }));

// Public routes — no auth required
app.use('/api/auth', authRouter);
app.use('/api/webhooks', webhooksRouter);

// Protected routes — JWT required (workers router handles its own auth per-endpoint)
app.use('/api/libraries',  requireAuth, librariesRouter);
app.use('/api/media',      requireAuth, mediaRouter);
app.use('/api/jobs',       requireAuth, jobsRouter);
app.use('/api/workers',    workersRouter);
app.use('/api/naming',     requireAuth, namingRouter);
app.use('/api/settings',   requireAuth, settingsRouter);
app.use('/api/audiotools', requireAuth, audiotoolsRouter);
app.use('/api/browse',     requireAuth, browseRouter);
app.use('/api/services',   requireAuth, servicesRouter);
app.use('/api/automation', requireAuth, automationRouter);
app.use('/api/arr',        requireAuth, arrRouter);

app.get('/api/health', async (req, res) => {
  const nvenc = await checkNvencAvailable();
  res.json({ ok: true, time: new Date().toISOString(), nvenc });
});

app.get('/api/health/detailed', requireAuth, async (req, res) => {
  const checks = {};

  // Redis
  try {
    const redis = await checkRedisConnection();
    checks.redis = { ok: redis.ok, detail: redis.ok ? redis.url : redis.error };
  } catch (e) {
    checks.redis = { ok: false, detail: e.message };
  }

  // Media mount — check each library path is reachable
  try {
    const libs = db.prepare('SELECT name, path FROM libraries').all();
    const mountChecks = libs.map(l => {
      try { existsSync(l.path); return { name: l.name, path: l.path, ok: existsSync(l.path) }; }
      catch (_) { return { name: l.name, path: l.path, ok: false }; }
    });
    checks.mounts = {
      ok: mountChecks.every(m => m.ok),
      detail: mountChecks
    };
  } catch (e) {
    checks.mounts = { ok: false, detail: e.message };
  }

  // GPU / NVENC
  try {
    const nvenc = await checkNvencAvailable();
    checks.gpu = { ok: nvenc, detail: nvenc ? 'NVENC available' : 'No GPU encode (CPU fallback)' };
  } catch (e) {
    checks.gpu = { ok: false, detail: e.message };
  }

  // FFmpeg binaries
  const ffmpegPath = existsSync('/workspace/bin/ffmpeg') ? '/workspace/bin/ffmpeg' : 'ffmpeg';
  checks.ffmpeg = { ok: existsSync(ffmpegPath) || ffmpegPath === 'ffmpeg', detail: ffmpegPath };

  // Database
  try {
    const row = db.prepare('SELECT COUNT(*) as n FROM media_files').get();
    checks.database = { ok: true, detail: `${row.n.toLocaleString()} files indexed` };
  } catch (e) {
    checks.database = { ok: false, detail: e.message };
  }

  // Disk space on each library path
  try {
    const { execFileSync } = await import('child_process');
    const libs = db.prepare('SELECT DISTINCT path FROM libraries').all();
    const seen = new Set();
    const disks = [];
    for (const { path } of libs) {
      if (!existsSync(path)) continue;
      try {
        const out = execFileSync('df', ['-B1', '--output=source,avail,size', path], { encoding: 'utf8' });
        const lines = out.trim().split('\n');
        const [src, avail, total] = lines[1].trim().split(/\s+/);
        if (seen.has(src)) continue;
        seen.add(src);
        disks.push({
          path,
          source: src,
          available: parseInt(avail),
          total: parseInt(total),
          usedPct: Math.round((1 - parseInt(avail) / parseInt(total)) * 100)
        });
      } catch (_) {}
    }
    checks.disk = { ok: disks.every(d => d.usedPct < 95), detail: disks };
  } catch (e) {
    checks.disk = { ok: false, detail: e.message };
  }

  const allOk = Object.values(checks).every(c => c.ok);
  res.json({ ok: allOk, time: new Date().toISOString(), checks });
});

// Serve built client in production
const publicDir = join(__dirname, '..', 'public');
if (existsSync(publicDir)) {
  app.use(express.static(publicDir));
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api')) {
      res.sendFile(join(publicDir, 'index.html'));
    }
  });
}

const QUEUE_BY_TYPE = {
  'scan': scanQueue, 'encode': encodeQueue, 'verify': verifyQueue,
  'audio-remove': audioRemoveQueue, 'subtitle-extract': subtitleExtQueue,
  'foreign-scan': foreignScanQueue, 'subtitle-burn': subtitleBurnQueue,
  'audio-patch': audioPatchQueue, 'subtitle-remove': subtitleRemoveQueue,
  'track-remove': trackRemoveQueue, 'audio-sync': audioSyncQueue,
};

// Which node picked the job up. BullMQ writes the processing Worker's opts.name to the
// job hash as `pb`; we read it straight from the hash rather than materialising the whole
// Job, since this runs on every job start. Returns null if the field is absent (a worker
// running an older image that doesn't set a name).
async function resolveProcessedBy(type, jobId) {
  const queue = QUEUE_BY_TYPE[type];
  if (!queue) return null;
  try {
    const client = await queue.client;
    return await client.hget(queue.toKey(jobId), 'pb');
  } catch {
    return null;
  }
}



// BullMQ → Socket.io bridge
function bridgeQueueEvents(events, type) {
  events.on('progress', ({ jobId, data }) => {
    const progress = typeof data === 'number' ? data : data?.progress ?? 0;
    db.prepare('UPDATE jobs SET progress = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(progress, jobId);
    io.emit('job:progress', { jobId, type, progress });
  });

  events.on('completed', ({ jobId, returnvalue }) => {
    db.prepare(`UPDATE jobs SET status = 'completed', progress = 100, result = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .run(JSON.stringify(returnvalue), jobId);
    io.emit('job:completed', { jobId, type, result: returnvalue });

    const jobRow = db.prepare('SELECT data FROM jobs WHERE id = ?').get(jobId);
    const jobData = jobRow ? JSON.parse(jobRow.data) : {};

    // A job that rewrites a file must leave the library describing the file that now exists.
    // This lives here rather than inside the processor because remote workers run the same
    // processor code against their own throwaway database, so a worker-run encode never
    // updated the real row at all. The worker reports its own mount path (/mnt/Media/...), so
    // rebuild the server-side path from the job's original filePath plus the basename the job
    // finished with — that carries a container change (.mp4 → .mkv) without needing to know
    // anything about the worker's mount layout.
    if (FILE_MUTATING_JOBS.has(type) && jobData.mediaId && jobData.filePath) {
      const finished = returnvalue?.outputPath || returnvalue?.filePath || jobData.filePath;
      const serverPath = join(dirname(jobData.filePath), basename(finished));
      // Snapshot the row before the refresh overwrites it: for an encode that's the only
      // record of the original size, which the savings estimate learns from.
      const before = type === 'encode'
        ? db.prepare('SELECT size, duration, width, height FROM media_files WHERE id = ?').get(jobData.mediaId)
        : null;
      refreshMediaRow(jobData.mediaId, serverPath)
        .then(info => {
          if (!before || !info?.size) return;
          recordEncodeOutcome({
            jobId, mediaId: jobData.mediaId, before: before.size, sizeAfter: info.size,
            duration: info.duration || before.duration, width: info.video?.width ?? before.width,
            height: info.video?.height ?? before.height, codec: jobData.codec, crf: jobData.crf, useCuda: jobData.useCuda
          });
        })
        .catch(e => console.warn(`[media-row] refresh after ${type} failed: ${e.message}`));
    }

    if (type === 'encode') notify('encode_done', { ...jobData, result: returnvalue });
    else if (type === 'scan') notify('scan_done', { ...jobData, result: returnvalue });

    advanceWorkflowOnJobComplete(jobId).catch(e => console.warn('[workflow-advance]', e.message));
  });

  events.on('failed', ({ jobId, failedReason }) => {
    // Cancelling kills FFmpeg, which makes the job fail moments later. That is the expected
    // path, not a fault: keep the 'cancelled' status and its message rather than overwriting
    // them with whatever FFmpeg printed as it died, and don't raise a failure alert for
    // something the user asked for.
    const prior = db.prepare('SELECT status, data FROM jobs WHERE id = ?').get(jobId);
    const wasCancelled = prior?.status === 'cancelled';

    if (!wasCancelled) {
      db.prepare(`UPDATE jobs SET status = 'failed', error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .run(failedReason, jobId);
    }
    io.emit('job:failed', { jobId, type, error: wasCancelled ? 'Cancelled by user' : failedReason });

    const jobData = prior?.data ? JSON.parse(prior.data) : {};

    if (wasCancelled) { failWorkflowOnJobFailed(jobId); return; }

    if (type === 'encode') notify('encode_fail', { ...jobData, error: failedReason });
    else if (type === 'verify') notify('verify_fail', { ...jobData, error: failedReason });
    else notify('job_fail', { ...jobData, type, error: failedReason });

    failWorkflowOnJobFailed(jobId);
  });

  events.on('active', ({ jobId }) => {
    db.prepare(`UPDATE jobs SET status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(jobId);
    io.emit('job:active', { jobId, type });

    resolveProcessedBy(type, jobId).then(workerId => {
      if (!workerId) return;
      db.prepare('UPDATE jobs SET worker_id = ? WHERE id = ?').run(workerId, jobId);
      io.emit('job:worker', { jobId, type, workerId, workerLabel: workerLabel(workerId) });
    }).catch(() => {});
  });
}

bridgeQueueEvents(scanEvents, 'scan');
bridgeQueueEvents(encodeEvents, 'encode');
bridgeQueueEvents(verifyEvents, 'verify');
bridgeQueueEvents(audioRemoveEvents, 'audio-remove');
bridgeQueueEvents(subtitleExtEvents, 'subtitle-extract');
bridgeQueueEvents(foreignScanEvents, 'foreign-scan');
bridgeQueueEvents(subtitleBurnEvents, 'subtitle-burn');
bridgeQueueEvents(audioPatchEvents, 'audio-patch');
bridgeQueueEvents(subtitleRemoveEvents, 'subtitle-remove');
bridgeQueueEvents(trackRemoveEvents, 'track-remove');
bridgeQueueEvents(audioSyncEvents, 'audio-sync');

// Built-in processors
try {
  const { default: scanProcessor }         = await import('./processors/scan.js');
  const { default: encodeProcessor }       = await import('./processors/encode.js');
  const { default: verifyProcessor }       = await import('./processors/verify.js');
  const { default: audioRemoveProcessor }  = await import('./processors/audio-remove.js');
  const { default: subtitleExtProcessor }  = await import('./processors/subtitle-extract.js');
  const { default: foreignScanProcessor }  = await import('./processors/foreign-scan.js');
  const { default: subtitleBurnProcessor } = await import('./processors/subtitle-burn.js');
  const { default: audioPatchProcessor }   = await import('./processors/audio-patch.js');
  const { default: subtitleRemoveProcessor } = await import('./processors/subtitle-remove.js');
  const { default: trackRemoveProcessor }    = await import('./processors/track-remove.js');
  const { default: audioSyncProcessor }      = await import('./processors/audio-sync.js');

  // Default encode concurrency to the number of GPUs (min 2) so parallel encodes can use
  // every card at once; an explicit perf_max_concurrent setting still overrides.
  const maxConcRow = db.prepare("SELECT value FROM settings WHERE key = 'perf_max_concurrent'").get();
  const encConcurrency = Math.max(1, parseInt(maxConcRow?.value || String(Math.max(2, getGpuCount()))));

  // Republish the NAS transfer limit on every boot so workers (which have no database) still
  // see it after a Redis flush, without waiting for someone to re-save settings.
  const xferRow = db.prepare("SELECT value FROM settings WHERE key = 'perf_transfer_concurrency'").get();
  await publishTransferLimit(xferRow?.value || 1);

  createQueueWorker('scan',             scanProcessor,          { concurrency: 1 });
  createQueueWorker('encode',           encodeProcessor,        { concurrency: encConcurrency });
  createQueueWorker('verify',           verifyProcessor,        { concurrency: 2 });
  createQueueWorker('audio-remove',     audioRemoveProcessor,   { concurrency: 2 });
  createQueueWorker('subtitle-extract', subtitleExtProcessor,   { concurrency: 2 });
  createQueueWorker('foreign-scan',     foreignScanProcessor,   { concurrency: 2 });
  createQueueWorker('subtitle-burn',    subtitleBurnProcessor,  { concurrency: 1 });
  createQueueWorker('audio-patch',      audioPatchProcessor,    { concurrency: 2 });
  createQueueWorker('subtitle-remove',  subtitleRemoveProcessor,{ concurrency: 2 });
  // Concurrency 1: track-remove and audio-sync both do atomic renames over the original file.
  createQueueWorker('track-remove',     trackRemoveProcessor,   { concurrency: 1 });
  createQueueWorker('audio-sync',       audioSyncProcessor,     { concurrency: 1 });
  console.log('Built-in job processors active');
} catch (err) {
  console.error('[FATAL] Processor load failed — no jobs will execute:', err.message);
  process.exit(1);
}

seedAdminUser();
initScheduler();
startDiscoveryBroadcast(PORT);

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);
  socket.on('disconnect', () => console.log('Client disconnected:', socket.id));
});

// Wait for Redis before accepting traffic. Redis is a hard dependency (the job queue),
// but a transient outage must NOT permanently kill the server: exiting here left the app
// dead until a manual restart even after Redis recovered. Retry indefinitely instead —
// the server binds its HTTP port the moment Redis is reachable, and self-heals with no
// human intervention if Redis flaps on the host.
const redis = await waitForRedis({
  intervalMs: 3000,
  onWait: ({ attempt, url, error }) => {
    if (attempt === 1) {
      console.error(`\n⏳  Redis at ${url} not reachable — waiting for it to come up.`);
      console.error(`   ${error}`);
      console.error(`   The server will start automatically once Redis responds.\n`);
    } else if (attempt % 10 === 0) {
      console.error(`⏳  Still waiting for Redis at ${url} (attempt ${attempt})…`);
    }
  }
});
console.log(`Redis connected: ${redis.url}`);

// A job marked 'active' in the DB only leaves that state via a completed/failed event.
// If the processing node dies mid-job — a server restart, a worker container update — no
// terminal event ever fires and the row stays 'active' forever, inflating the running
// count in the UI. Redis is the source of truth for what is genuinely in flight, so
// reconcile against it once at startup. Anything BullMQ still has queued goes back to
// pending (it will be retried); anything it has dropped entirely is marked failed.
async function reconcileStaleActiveJobs() {
  // Only consider rows that haven't been touched recently. A genuinely running job
  // refreshes updated_at on every progress event, so this window keeps the sweep from
  // racing a job that has just been picked up but hasn't reported progress yet.
  const stale = db.prepare(
    "SELECT id, type FROM jobs WHERE status = 'active' AND updated_at < datetime('now', '-2 minutes')"
  ).all();
  if (!stale.length) return;

  const live = new Set();
  for (const [type, queue] of Object.entries(QUEUE_BY_TYPE)) {
    try {
      const client = await queue.client;
      const ids = await client.lrange(queue.toKey('active'), 0, -1);
      ids.forEach(id => live.add(id));
    } catch (e) {
      // Can't read this queue — skip it rather than wrongly failing its jobs.
      console.warn(`[reconcile] could not read ${type} active list:`, e.message);
      stale.forEach(j => { if (j.type === type) live.add(j.id); });
    }
  }

  let requeued = 0, failed = 0;
  for (const job of stale) {
    if (live.has(job.id)) continue;
    const queue = QUEUE_BY_TYPE[job.type];
    let stillQueued = false;
    try {
      stillQueued = queue ? !!(await queue.getJob(job.id)) : false;
    } catch {}

    if (stillQueued) {
      db.prepare("UPDATE jobs SET status = 'pending', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(job.id);
      io.emit('job:requeued', { jobId: job.id, type: job.type });
      requeued++;
    } else {
      const error = 'Processing node stopped before the job finished';
      db.prepare(
        "UPDATE jobs SET status = 'failed', error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(error, job.id);
      io.emit('job:failed', { jobId: job.id, type: job.type, error });
      failed++;
    }
  }

  if (requeued || failed) {
    console.log(`[reconcile] stale active jobs cleaned up — ${requeued} back to pending, ${failed} marked failed`);
  }
}

await reconcileStaleActiveJobs().catch(e => console.warn('[reconcile]', e.message));
// Keep sweeping: a node can die at any point, not just while the server is down.
setInterval(() => {
  reconcileStaleActiveJobs().catch(e => console.warn('[reconcile]', e.message));
}, 60_000).unref();

httpServer.listen(PORT, () => {
  console.log(`MediaMan server running on http://localhost:${PORT}`);
  // Follow Radarr/Sonarr upgrade requests through search → download → import.
  setUpgradeNotifier((evt) => io.emit('upgrade:update', evt));
  setQueueStateNotifier((state) => io.emit('queue:state', state));
  startUpgradeTracker();
});

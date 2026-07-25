import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { join, dirname } from 'path';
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
import {
  scanEvents, encodeEvents, verifyEvents, audioRemoveEvents,
  subtitleExtEvents, foreignScanEvents, subtitleBurnEvents,
  audioPatchEvents, subtitleRemoveEvents, trackRemoveEvents, audioSyncEvents,
  createQueueWorker, checkRedisConnection
} from './jobs/queues.js';
import { checkNvencAvailable } from './lib/ffmpeg.js';
import { notify } from './lib/notifications.js';
import { initScheduler } from './lib/scheduler.js';
import { startDiscoveryBroadcast } from './lib/discovery.js';
import { advanceWorkflowOnJobComplete, failWorkflowOnJobFailed } from './lib/workflow-engine.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3001;
const app = express();
const httpServer = createServer(app);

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

    if (type === 'encode') notify('encode_done', { ...jobData, result: returnvalue });
    else if (type === 'scan') notify('scan_done', { ...jobData, result: returnvalue });

    advanceWorkflowOnJobComplete(jobId).catch(e => console.warn('[workflow-advance]', e.message));
  });

  events.on('failed', ({ jobId, failedReason }) => {
    db.prepare(`UPDATE jobs SET status = 'failed', error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .run(failedReason, jobId);
    io.emit('job:failed', { jobId, type, error: failedReason });

    const jobRow = db.prepare('SELECT data FROM jobs WHERE id = ?').get(jobId);
    const jobData = jobRow ? JSON.parse(jobRow.data) : {};

    if (type === 'encode') notify('encode_fail', { ...jobData, error: failedReason });
    else if (type === 'verify') notify('verify_fail', { ...jobData, error: failedReason });
    else notify('job_fail', { ...jobData, type, error: failedReason });

    failWorkflowOnJobFailed(jobId);
  });

  events.on('active', ({ jobId }) => {
    db.prepare(`UPDATE jobs SET status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(jobId);
    io.emit('job:active', { jobId, type });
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

  const maxConcRow = db.prepare("SELECT value FROM settings WHERE key = 'perf_max_concurrent'").get();
  const encConcurrency = Math.max(1, parseInt(maxConcRow?.value || '2'));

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

// Verify Redis is reachable before accepting traffic
const redis = await checkRedisConnection();
if (!redis.ok) {
  console.error(`\n❌  Cannot connect to Redis at ${redis.url}`);
  console.error(`   ${redis.error}`);
  console.error(`\n   If you have Redis running separately, set REDIS_URL in your environment.`);
  console.error(`   To start a bundled Redis: docker compose --profile with-redis up -d\n`);
  process.exit(1);
}
console.log(`Redis connected: ${redis.url}`);

httpServer.listen(PORT, () => {
  console.log(`MediaMan server running on http://localhost:${PORT}`);
});

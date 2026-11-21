import { Queue, Worker, QueueEvents } from 'bullmq';
import IORedis from 'ioredis';

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

// An ioredis client is an EventEmitter that emits 'error' on every failed (re)connect.
// With no 'error' listener, Node re-throws it as an uncaughtException and the whole
// process dies — so a brief Redis hiccup took the entire server down. Attaching a listener
// makes ioredis do what it's designed to do: log the blip and keep retrying in the
// background (maxRetriesPerRequest:null) until Redis returns. Rate-limit the logging so a
// prolonged outage doesn't flood the log with identical ECONNREFUSED lines.
function attachRedisErrorLogger(conn, label) {
  let lastLogged = 0, suppressed = 0;
  conn.on('error', (err) => {
    const now = conn.lastErrorAt = (conn.lastErrorAt || 0) + 1; // count, not wall-clock (Date.now unavailable in some contexts)
    if (now - lastLogged >= 30 || lastLogged === 0) {
      const extra = suppressed ? ` (+${suppressed} more suppressed)` : '';
      console.warn(`[redis:${label}] ${err.code || err.message}${extra} — reconnecting in background`);
      lastLogged = now; suppressed = 0;
    } else {
      suppressed++;
    }
  });
  return conn;
}

const connection = attachRedisErrorLogger(new IORedis(redisUrl, { maxRetriesPerRequest: null }), 'shared');

// PING the connection the app actually uses rather than dialling a fresh one. A per-check
// probe misreports in both directions: when Redis is at its client limit it answers new
// connections with "max number of clients reached" (surfacing as "Connection is closed.")
// while every established queue connection keeps working perfectly — so the dashboard cried
// outage during a healthy run — and it opened one more connection at exactly the moment
// Redis had none to spare. Pinging the shared connection reports on the thing that matters.
export async function checkRedisConnection({ timeoutMs = 5000 } = {}) {
  try {
    if (connection.status !== 'ready') {
      // Never ping a non-ready client: with ioredis's offline queue the command is buffered
      // rather than rejected, so this would hang instead of reporting a failure.
      const ready = await new Promise((resolve) => {
        const done = (v) => { clearTimeout(timer); connection.off('ready', onReady); resolve(v); };
        const onReady = () => done(true);
        const timer = setTimeout(() => done(false), timeoutMs);
        timer.unref?.();
        connection.once('ready', onReady);
      });
      if (!ready) {
        return { ok: false, url: redisUrl, error: `not connected (status: ${connection.status})` };
      }
    }
    await connection.ping();
    return { ok: true, url: redisUrl };
  } catch (err) {
    return { ok: false, url: redisUrl, error: err.message };
  }
}

// Block until Redis answers, retrying with backoff instead of exiting. A momentary Redis
// blip during startup used to hard-kill the process (process.exit) before the HTTP server
// ever bound, leaving the whole app dead until a manual restart — even after Redis came
// back. Waiting here means the server self-heals: it comes up on its own the instant Redis
// is reachable again. onWait is called with each failure so the caller can log progress.
export async function waitForRedis({ intervalMs = 3000, maxWaitMs = Infinity, onWait } = {}) {
  const start = Date.now();
  let attempt = 0;
  for (;;) {
    const res = await checkRedisConnection();
    if (res.ok) return res;
    attempt++;
    if (Date.now() - start >= maxWaitMs) return res; // give up after the cap, if any
    if (onWait) onWait({ attempt, url: res.url, error: res.error });
    await new Promise(r => setTimeout(r, intervalMs));
  }
}

export const scanQueue          = new Queue('scan',             { connection });
export const encodeQueue        = new Queue('encode',           { connection });
export const verifyQueue        = new Queue('verify',           { connection });
export const audioRemoveQueue   = new Queue('audio-remove',     { connection });
export const subtitleExtQueue   = new Queue('subtitle-extract', { connection });
export const foreignScanQueue   = new Queue('foreign-scan',     { connection });
export const subtitleBurnQueue  = new Queue('subtitle-burn',    { connection });
export const audioPatchQueue      = new Queue('audio-patch',       { connection });
export const subtitleRemoveQueue  = new Queue('subtitle-remove',   { connection });
export const trackRemoveQueue     = new Queue('track-remove',      { connection });
export const audioSyncQueue       = new Queue('audio-sync',          { connection });

// Every queue, for pausing and resuming the lot together.
export const ALL_JOB_QUEUES = [
  scanQueue, encodeQueue, verifyQueue, audioRemoveQueue, subtitleExtQueue, foreignScanQueue,
  subtitleBurnQueue, audioPatchQueue, subtitleRemoveQueue, trackRemoveQueue, audioSyncQueue
];

export const scanEvents         = new QueueEvents('scan',             { connection });
export const encodeEvents       = new QueueEvents('encode',           { connection });
export const verifyEvents       = new QueueEvents('verify',           { connection });
export const audioRemoveEvents  = new QueueEvents('audio-remove',     { connection });
export const subtitleExtEvents  = new QueueEvents('subtitle-extract', { connection });
export const foreignScanEvents  = new QueueEvents('foreign-scan',     { connection });
export const subtitleBurnEvents = new QueueEvents('subtitle-burn',    { connection });
export const audioPatchEvents        = new QueueEvents('audio-patch',      { connection });
export const subtitleRemoveEvents    = new QueueEvents('subtitle-remove', { connection });
export const trackRemoveEvents       = new QueueEvents('track-remove',    { connection });
export const audioSyncEvents         = new QueueEvents('audio-sync',       { connection });

// BullMQ records opts.name on the job hash as `processedBy`, which is how a job is
// attributed back to the node that ran it. Without a name the field is never written,
// so every job looks anonymous. 'server' marks the built-in processor; remote workers
// pass their own worker id.
export const SERVER_WORKER_NAME = 'server';

export function createQueueWorker(queueName, processor, options = {}) {
  return new Worker(queueName, processor, {
    connection: attachRedisErrorLogger(new IORedis(redisUrl, { maxRetriesPerRequest: null }), `worker:${queueName}`),
    concurrency: options.concurrency || 2,
    name: SERVER_WORKER_NAME,
    ...options
  });
}

export async function getQueueStats() {
  const [scanCounts, encodeCounts, verifyCounts] = await Promise.all([
    scanQueue.getJobCounts(),
    encodeQueue.getJobCounts(),
    verifyQueue.getJobCounts()
  ]);
  return { scan: scanCounts, encode: encodeCounts, verify: verifyCounts };
}

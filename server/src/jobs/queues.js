import { Queue, Worker, QueueEvents } from 'bullmq';
import IORedis from 'ioredis';

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });

export async function checkRedisConnection() {
  const probe = new IORedis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 5000, lazyConnect: true });
  try {
    await probe.connect();
    await probe.ping();
    return { ok: true, url: redisUrl };
  } catch (err) {
    return { ok: false, url: redisUrl, error: err.message };
  } finally {
    probe.disconnect();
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
    connection: new IORedis(redisUrl, { maxRetriesPerRequest: null }),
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

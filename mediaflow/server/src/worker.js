// Standalone worker entrypoint — runs on remote worker nodes.
// Connects to the shared Redis queue and processes jobs without
// starting Express or Socket.io.
import 'dotenv/config';
import { createQueueWorker, checkRedisConnection } from './jobs/queues.js';

const WORKER_NAME   = process.env.WORKER_NAME   || 'worker-' + Math.random().toString(36).slice(2, 6);
const HAS_GPU       = process.env.HAS_GPU === 'true';
const MAX_CONCURRENT = parseInt(process.env.MAX_CONCURRENT || '2');
const TEMP_DIR      = process.env.WORKER_TEMP_DIR;

console.log(`MediaFlow Worker starting`);
console.log(`  Name:        ${WORKER_NAME}`);
console.log(`  GPU:         ${HAS_GPU ? 'yes' : 'no'}`);
console.log(`  Concurrency: ${MAX_CONCURRENT}`);
console.log(`  Temp dir:    ${TEMP_DIR || '(in-place mode)'}`);
console.log(`  Redis:       ${process.env.REDIS_URL || 'redis://localhost:6379'}`);

const redis = await checkRedisConnection();
if (!redis.ok) {
  console.error(`\n❌  Cannot connect to Redis at ${redis.url}: ${redis.error}\n`);
  process.exit(1);
}
console.log(`Redis connected: ${redis.url}`);

try {
  const { default: encodeProcessor }       = await import('./processors/encode.js');
  const { default: verifyProcessor }       = await import('./processors/verify.js');
  const { default: audioRemoveProcessor }  = await import('./processors/audio-remove.js');
  const { default: subtitleExtProcessor }  = await import('./processors/subtitle-extract.js');
  const { default: foreignScanProcessor }  = await import('./processors/foreign-scan.js');
  const { default: subtitleBurnProcessor } = await import('./processors/subtitle-burn.js');
  const { default: audioPatchProcessor }   = await import('./processors/audio-patch.js');
  const { default: audioSyncProcessor }    = await import('./processors/audio-sync.js');

  // Encode gets its own concurrency slot — it's the most resource-intensive job
  createQueueWorker('encode',           encodeProcessor,       { concurrency: 1 });
  createQueueWorker('verify',           verifyProcessor,       { concurrency: MAX_CONCURRENT });
  createQueueWorker('audio-remove',     audioRemoveProcessor,  { concurrency: MAX_CONCURRENT });
  createQueueWorker('subtitle-extract', subtitleExtProcessor,  { concurrency: MAX_CONCURRENT });
  createQueueWorker('foreign-scan',     foreignScanProcessor,  { concurrency: 1 });
  createQueueWorker('subtitle-burn',    subtitleBurnProcessor, { concurrency: 1 });
  createQueueWorker('audio-patch',      audioPatchProcessor,   { concurrency: MAX_CONCURRENT });
  createQueueWorker('audio-sync',       audioSyncProcessor,    { concurrency: 1 });

  console.log('Worker processors active — waiting for jobs');
} catch (err) {
  console.error('Failed to start worker processors:', err.message);
  process.exit(1);
}

// Keep process alive
process.on('SIGTERM', () => { console.log('Worker shutting down'); process.exit(0); });
process.on('SIGINT',  () => { console.log('Worker shutting down'); process.exit(0); });

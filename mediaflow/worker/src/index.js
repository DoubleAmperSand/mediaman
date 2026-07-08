import 'dotenv/config';
import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { v4 as uuidv4 } from 'uuid';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const SERVER_URL = process.env.SERVER_URL || 'http://localhost:3001';
const WORKER_NAME = process.env.WORKER_NAME || `worker-${uuidv4().slice(0, 8)}`;
const HAS_GPU = process.env.HAS_GPU === 'true';
const MAX_CONCURRENT = parseInt(process.env.MAX_CONCURRENT || '2');
const WORKER_ID = uuidv4();

const connection = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });

// Register with server
async function register() {
  try {
    const res = await fetch(`${SERVER_URL}/api/workers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: WORKER_ID, name: WORKER_NAME, has_gpu: HAS_GPU, max_concurrent: MAX_CONCURRENT })
    });
    if (res.ok) console.log(`Registered as ${WORKER_NAME} (${WORKER_ID})`);
  } catch (err) {
    console.error('Registration failed:', err.message);
    setTimeout(register, 5000);
  }
}

// Heartbeat
async function heartbeat(currentJob = null) {
  try {
    await fetch(`${SERVER_URL}/api/workers/${WORKER_ID}/heartbeat`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ current_job: currentJob, status: currentJob ? 'busy' : 'online' })
    });
  } catch (_) {}
}

// Lazy-load processors from server (share same logic)
async function loadProcessors() {
  try {
    const [{ default: scanP }, { default: encodeP }, { default: verifyP }] = await Promise.all([
      import('../../server/src/processors/scan.js'),
      import('../../server/src/processors/encode.js'),
      import('../../server/src/processors/verify.js')
    ]);
    return { scan: scanP, encode: encodeP, verify: verifyP };
  } catch {
    console.error('Could not load processors — ensure server is available');
    process.exit(1);
  }
}

async function main() {
  await register();
  const processors = await loadProcessors();

  const opts = { connection: new IORedis(REDIS_URL, { maxRetriesPerRequest: null }), concurrency: MAX_CONCURRENT };

  const workers = [
    new Worker('scan', async (job) => { await heartbeat(job.id); return processors.scan(job); }, opts),
    new Worker('encode', async (job) => { await heartbeat(job.id); return processors.encode(job); }, opts),
    new Worker('verify', async (job) => { await heartbeat(job.id); return processors.verify(job); }, opts)
  ];

  for (const w of workers) {
    w.on('completed', () => heartbeat(null));
    w.on('failed', () => heartbeat(null));
  }

  setInterval(() => heartbeat(null), 10000);

  console.log(`Worker ${WORKER_NAME} ready (GPU: ${HAS_GPU}, concurrent: ${MAX_CONCURRENT})`);
}

main();

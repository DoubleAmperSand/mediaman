import IORedis from 'ioredis';

// Cancelling a job means killing the FFmpeg process running it — but that process lives in
// whichever box picked the job up. The server's `activeEncodes` map only holds pids it
// spawned itself, so pressing Cancel on a job running on the NAS worker had nothing to kill:
// the request fell through to BullMQ, threw, and came back as a 500 with the job still
// running. A tiny pub/sub channel closes that gap — the server publishes the job id, and
// whichever process owns that pid kills it.
const CHANNEL = 'mediaman:job-cancel';
const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

let _pub = null, _sub = null;

// One connection per process, created on first use and reused forever. Deliberately NOT
// created per call: building Redis clients on a hot path is what exhausted the server's
// connection limit once already.
function publisher() {
  if (!_pub) {
    _pub = new IORedis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
    _pub.on('error', (err) => console.warn('[job-cancel:pub]', err.code || err.message));
  }
  return _pub;
}

// With enableOfflineQueue off, a command issued before the socket finishes connecting is
// rejected outright ("Stream isn't writeable"), which is what swallowed the very first
// cancel broadcast. Wait — briefly, and bounded — for the connection to come up instead.
async function ready(conn, timeoutMs = 3000) {
  if (conn.status === 'ready') return true;
  return new Promise((resolve) => {
    const done = (v) => { clearTimeout(timer); conn.off('ready', onReady); resolve(v); };
    const onReady = () => done(true);
    const timer = setTimeout(() => done(false), timeoutMs);
    timer.unref?.();
    conn.once('ready', onReady);
  });
}

// Called by whichever process actually runs FFmpeg (server and remote worker alike, since
// both load this module). `resolvePid` maps a job id to a local pid, or undefined.
export function listenForCancellations(resolvePid, onKilled) {
  if (_sub) return _sub;
  _sub = new IORedis(redisUrl, { maxRetriesPerRequest: null });
  _sub.on('error', (err) => console.warn('[job-cancel:sub]', err.code || err.message));
  _sub.subscribe(CHANNEL, (err) => {
    if (err) console.warn('[job-cancel] subscribe failed:', err.message);
  });
  _sub.on('message', (_channel, jobId) => {
    const pid = resolvePid(jobId);
    if (!pid) return;   // not ours — another box owns this job
    try {
      process.kill(pid, 'SIGKILL');
      console.log(`[job-cancel] killed FFmpeg pid ${pid} for job ${jobId}`);
      onKilled?.(jobId);
    } catch (err) {
      if (err.code !== 'ESRCH') console.warn(`[job-cancel] could not kill pid ${pid}:`, err.message);
    }
  });
  return _sub;
}

// A pub/sub message only reaches whoever is listening at that instant — useless if the job
// is between stages, or is picked up by a worker moments later. So record the cancellation
// as a key the processor can check at any point, and publish as well for the fast kill.
// The TTL just stops these accumulating; it is far longer than any job.
const FLAG_PREFIX = 'mediaman:cancelled:';
const FLAG_TTL_S  = 24 * 60 * 60;

export async function requestCancel(jobId) {
  const conn = publisher();
  if (!(await ready(conn))) {
    console.warn(`[job-cancel] Redis not ready — cancel for ${jobId} applies locally only`);
    return false;
  }
  try {
    await conn.set(`${FLAG_PREFIX}${jobId}`, '1', 'EX', FLAG_TTL_S);
    await conn.publish(CHANNEL, String(jobId));
    return true;
  } catch (err) {
    console.warn(`[job-cancel] could not broadcast cancel for ${jobId}:`, err.message);
    return false;
  }
}

// Checked by processors at stage boundaries. Returns false when Redis is unreachable: a
// job that cannot confirm a cancellation should carry on rather than abort real work.
export async function isCancelled(jobId) {
  if (!jobId) return false;
  const conn = publisher();
  if (!(await ready(conn, 1500))) return false;
  try {
    return (await conn.get(`${FLAG_PREFIX}${jobId}`)) !== null;
  } catch {
    return false;
  }
}

// Clear the flag when a job is requeued, so a retry is not killed by a stale cancellation.
export async function clearCancel(jobId) {
  const conn = publisher();
  if (!(await ready(conn, 1500))) return;
  try { await conn.del(`${FLAG_PREFIX}${jobId}`); } catch { /* best effort */ }
}

// ── Global NAS transfer slots ────────────────────────────────────────────────
// Encoding fans out across GPUs, but every local-copy job also drags a whole file off the
// NAS and pushes a new one back. On a mechanical array those bulk transfers are the one
// thing that must NOT run in parallel: measured on a 7200rpm array, one sequential stream
// sustains ~207 MB/s while four concurrent streams collapse to ~37 MB/s each (~147 MB/s
// aggregate) as the heads start seeking between files. Serialising them costs almost
// nothing — a job spends ~2% of its life transferring and the rest encoding locally — so
// the GPUs stay fed either way.
//
// The limit lives in Redis rather than in-process because the server and every remote
// worker hit the same spindles; an in-process semaphore would not coordinate them.
//
// Slots are TTL'd leases, not a counter: if a holder dies mid-copy its slot expires on its
// own instead of leaking capacity forever.
import IORedis from 'ioredis';

const KEY_PREFIX  = 'mediaman:xfer:slot:';
const LIMIT_KEY   = 'mediaman:xfer:limit';
const LEASE_MS    = 60_000;   // a slot self-heals this long after its holder disappears
const RENEW_MS    = 20_000;   // heartbeat well inside the lease
const POLL_MS     = 250;      // how often to retry when every slot is taken
const MAX_WAIT_MS = 30 * 60_000;
const LIMIT_CACHE_MS = 5_000;

let _conn = null;
let _connUrl = null;
function conn() {
  const url = process.env.REDIS_URL || 'redis://localhost:6379';
  // A worker can be repointed at a different Redis from its config UI without restarting the
  // process, so drop a connection that no longer matches the configured URL.
  if (_conn && _connUrl !== url) {
    try { _conn.disconnect(); } catch (_) {}
    _conn = null;
  }
  if (_conn) return _conn;
  _connUrl = url;
  // enableOfflineQueue:false is the important one. With the queue on (the default) a command
  // issued while Redis is unreachable is buffered forever rather than rejected, so acquiring a
  // slot would hang the encode indefinitely instead of degrading — strictly worse than having
  // no lock at all. Failing fast lets the caller fall through to "proceed without a slot".
  _conn = new IORedis(url, {
    maxRetriesPerRequest: 1,
    enableReadyCheck: false,
    enableOfflineQueue: false,
    connectTimeout: 5000,
  });
  // An ioredis client with no 'error' listener re-throws as an uncaughtException and kills
  // the process. Transfers must degrade, never crash the encode. Throttled: a down Redis
  // re-emits on every reconnect attempt and would otherwise flood the log.
  let lastLog = 0;
  _conn.on('error', (err) => {
    const now = Date.now();
    if (now - lastLog > 30_000) {
      lastLog = now;
      console.warn(`[xfer-lock] redis ${err.code || err.message} — transfers proceed unthrottled until it returns`);
    }
  });
  return _conn;
}

// Commands reject instantly while the socket is down, which would also make a *healthy* Redis
// look unavailable during the first moments after boot. Give it a bounded chance to connect.
async function connected(timeoutMs = 5000) {
  const c = conn();
  if (c.status === 'ready') return true;
  return new Promise((resolve) => {
    const done = (v) => { clearTimeout(timer); c.off('ready', onReady); resolve(v); };
    const onReady = () => done(true);
    const timer = setTimeout(() => done(false), timeoutMs);
    timer.unref?.();
    c.once('ready', onReady);
  });
}

// Only delete a slot we still own — a lease that already expired may belong to someone else.
const RELEASE_LUA = `
if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end
return 0`;

let _limitCache = { value: null, at: 0 };

// Published by the server from the perf_transfer_concurrency setting so that workers, which
// have no database, still observe the same global limit.
export async function getTransferLimit() {
  const now = Date.now();
  if (_limitCache.value !== null && now - _limitCache.at < LIMIT_CACHE_MS) return _limitCache.value;
  let limit = parseInt(process.env.TRANSFER_CONCURRENCY || '', 10);
  try {
    const raw = await conn().get(LIMIT_KEY);
    if (raw != null) limit = parseInt(raw, 10);
  } catch (_) { /* fall through to env/default */ }
  if (!Number.isFinite(limit) || limit < 1) limit = 1;
  _limitCache = { value: limit, at: now };
  return limit;
}

export async function publishTransferLimit(limit) {
  const n = Math.max(1, parseInt(limit, 10) || 1);
  _limitCache = { value: n, at: Date.now() };
  // Must wait for the socket: with enableOfflineQueue off, a write issued during startup (before
  // the connection is ready) rejects instantly, and swallowing that would leave workers reading
  // a stale limit with nothing in the log to say why.
  if (!await connected()) {
    console.warn(`[xfer-lock] redis unavailable — transfer limit ${n} not published`);
    return false;
  }
  try {
    await conn().set(LIMIT_KEY, String(n));
    return true;
  } catch (err) {
    console.warn(`[xfer-lock] could not publish transfer limit: ${err.message}`);
    return false;
  }
}

/**
 * Wait for a free NAS transfer slot. Always resolves to a release function — if Redis is
 * unreachable or the wait runs long, it gives up the guarantee rather than stalling a job,
 * because a slow transfer beats a stuck queue.
 */
export async function acquireTransferSlot(label = '') {
  if (!await connected()) {
    console.warn(`[xfer-lock] redis unreachable, proceeding without a slot${label ? ` (${label})` : ''}`);
    return async () => {};
  }

  const limit = await getTransferLimit().catch(() => 1);
  const owner = `${process.pid}:${Math.random().toString(36).slice(2)}:${Date.now()}`;
  const started = Date.now();
  let waited = false;

  for (;;) {
    for (let i = 0; i < limit; i++) {
      const key = `${KEY_PREFIX}${i}`;
      let ok = null;
      try {
        ok = await conn().set(key, owner, 'PX', LEASE_MS, 'NX');
      } catch (_) {
        // Redis down — don't hold encoding hostage to the lock.
        console.warn(`[xfer-lock] redis unavailable, proceeding without a slot${label ? ` (${label})` : ''}`);
        return async () => {};
      }
      if (ok) {
        if (waited) console.log(`[xfer-lock] ${label} acquired slot ${i} after ${Math.round((Date.now() - started) / 1000)}s`);
        const renew = setInterval(() => {
          conn().set(key, owner, 'PX', LEASE_MS, 'XX').catch(() => {});
        }, RENEW_MS);
        renew.unref?.();
        let released = false;
        return async () => {
          if (released) return;
          released = true;
          clearInterval(renew);
          try { await conn().eval(RELEASE_LUA, 1, key, owner); } catch (_) {}
        };
      }
    }

    if (Date.now() - started > MAX_WAIT_MS) {
      console.warn(`[xfer-lock] waited ${Math.round(MAX_WAIT_MS / 60000)}min for a slot, proceeding anyway${label ? ` (${label})` : ''}`);
      return async () => {};
    }
    if (!waited) {
      waited = true;
      console.log(`[xfer-lock] ${label} waiting for a free NAS transfer slot (limit ${limit})`);
    }
    await new Promise(r => setTimeout(r, POLL_MS));
  }
}

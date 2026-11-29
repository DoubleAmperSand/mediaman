// The Redis address to hand to a remote worker.
//
// When MediaMan runs its bundled Redis (no REDIS_URL given), the server itself reaches it at
// 127.0.0.1 — useless to a worker on another machine. Swap in the address the worker used to
// reach this server, and the host port Redis is published on (REDIS_PUBLIC_PORT; by default
// the same port it listens on inside, 6390). An external Redis (REDIS_URL pointing at a real host) is handed over unchanged.
const LOCAL = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function publicRedisUrl(workerFacingHost) {
  const raw = process.env.REDIS_URL;
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (LOCAL.has(url.hostname)) {
    if (!workerFacingHost || LOCAL.has(workerFacingHost)) return null;
    url.hostname = workerFacingHost;
    url.port = process.env.REDIS_PUBLIC_PORT || url.port || '6379';
  }
  return url.toString().replace(/\/$/, '');
}

// The same, safe to broadcast on the LAN: never includes a password.
export function broadcastRedisUrl(host) {
  const u = publicRedisUrl(host);
  if (!u) return null;
  const url = new URL(u);
  return url.password ? null : u;
}

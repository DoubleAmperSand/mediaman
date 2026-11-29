import 'dotenv/config';
import { Worker, Queue } from 'bullmq';
import IORedis           from 'ioredis';
import { v4 as uuidv4 } from 'uuid';
import express           from 'express';
import { existsSync, readdirSync } from 'fs';
import { networkInterfaces } from 'os';
import { dirname, resolve }  from 'path';
import { fileURLToPath }     from 'url';
import { loadConfig, saveConfig } from './config.js';
import { startDiscoveryListener } from './discovery.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const startedAt = Date.now();

// ── Config ────────────────────────────────────────────────────────────────────

// Typing "http://192.168.1.36/:9050" (a stray slash before the port) is an easy slip in the
// config UI and produces two confusing failures rather than an obvious one:
//   - Server URL: fetch targets "http://host/:9050/api/..." → registration silently never succeeds.
//   - Redis URL:  ioredis reads the host as default-port and the "/:6379" path as the db index,
//                 so it issues SELECT :6379 and Redis answers
//                 "ERR value is not an integer or out of range" on every connect.
// Normalise on both save and load so an already-broken config repairs itself on restart.
function normalizeUrl(raw, defaultScheme) {
  if (typeof raw !== 'string') return raw;
  let s = raw.trim();
  if (!s) return '';
  // Repair a URL already broken by the old rule: "redis::<pw>@host" → "redis://:<pw>@host".
  s = s.replace(/^([a-z][a-z0-9+.-]*):(:[^/@]*@)/i, '$1://$2');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `${defaultScheme}://${s}`;
  // Only look after "scheme://": a password right after it ("redis://:8f3a…@host") starts
  // with ":<digit>" too, and stripping that "//" turned the URL into "redis::8f3a…" — which
  // then no longer parsed, so the worker could reach no queue at all.
  const at = s.indexOf('://') + 3;
  s = s.slice(0, at) + s.slice(at).replace(/\/+(?=:\d+(?:\/|$))/, '');   // host/:6379 → host:6379
  s = s.replace(/\/+$/, '');         // drop trailing slashes
  try { new URL(s); } catch { return raw.trim(); }  // keep the original if still unparseable
  return s;
}

let cfg = loadConfig();
{
  const server = normalizeUrl(cfg.serverUrl, 'http');
  const redis  = normalizeUrl(cfg.redisUrl,  'redis');
  if (server !== cfg.serverUrl || redis !== cfg.redisUrl) {
    console.warn(`[config] repaired malformed URL(s): serverUrl ${cfg.serverUrl} → ${server}, redisUrl ${cfg.redisUrl} → ${redis}`);
    cfg.serverUrl = server;
    cfg.redisUrl  = redis;
    saveConfig(cfg);
  }
}
applyConfigToEnv();

// The encode processor is shared code from the server and has no access to this worker's
// config file — it reads these from the environment. Re-applied on every config change,
// before the queue workers restart, and read lazily on the other side so changes take effect.
function applyConfigToEnv() {
  process.env.WORKER_ENCODE_MODE = cfg.encodeMode || 'auto';
  if (cfg.redisUrl) process.env.REDIS_URL = cfg.redisUrl;
}

// Persist the worker ID across restarts so the server doesn't accumulate stale entries
if (!cfg.workerId) {
  cfg.workerId = uuidv4();
  saveConfig(cfg);
}
const WORKER_ID = cfg.workerId;

if (!cfg.workerName) cfg.workerName = `worker-${WORKER_ID.slice(0, 8)}`;

function getLocalIp() {
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

// ── Processor resolution ──────────────────────────────────────────────────────
function findProcessorsPath() {
  if (process.env.PROCESSORS_PATH && existsSync(process.env.PROCESSORS_PATH)) {
    return process.env.PROCESSORS_PATH;
  }
  if (existsSync('/app/server/src/processors')) return '/app/server/src/processors';
  const rel = resolve(__dirname, '../../server/src/processors');
  if (existsSync(rel)) return rel;
  throw new Error('Cannot locate processors directory');
}

async function loadProcessors() {
  const base = findProcessorsPath();
  const names = [
    'scan', 'encode', 'verify', 'audio-remove', 'audio-sync',
    'audio-patch', 'subtitle-extract', 'subtitle-burn',
    'subtitle-remove', 'foreign-scan', 'track-remove'
  ];
  const processors = {};
  for (const name of names) {
    const path = `${base}/${name}.js`;
    if (existsSync(path)) {
      try {
        const mod = await import(path);
        processors[name] = mod.default;
      } catch (e) {
        console.warn(`Could not load processor ${name}:`, e.message);
      }
    } else {
      console.warn(`Processor file not found: ${path}`);
    }
  }
  return processors;
}

// ── Path translation ─────────────────────────────────────────────────────────
// When the server and worker mount media at different paths, translate job data
// paths automatically so processors find files without any manual reconfiguration.
function translatePath(p) {
  if (!cfg.serverMediaPath || !cfg.workerMediaPath || typeof p !== 'string') return p;
  if (p.startsWith(cfg.serverMediaPath)) return cfg.workerMediaPath + p.slice(cfg.serverMediaPath.length);
  return p;
}

function translateJobPaths(data) {
  if (!cfg.serverMediaPath || !cfg.workerMediaPath) return data;
  return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, translatePath(v)]));
}

// Surfaced in /api/status so a broken mount or a wrong SERVER_MEDIA_PATH shows up in the
// Config UI immediately, rather than only as a per-job "Source file not accessible" failure.
function checkMediaPath() {
  const { serverMediaPath: from, workerMediaPath: to } = cfg;
  if (!to) return { ok: false, reason: 'Worker media path not set' };
  if (!existsSync(to)) return { ok: false, reason: `${to} does not exist in this container` };

  let readable = true;
  try { readdirSync(to); } catch { readable = false; }
  if (!readable) return { ok: false, reason: `${to} exists but is not readable` };

  if (!from) return { ok: false, reason: 'Server media path not set — translation is disabled' };
  return { ok: true, reason: `${from} → ${to}` };
}

// ── State ────────────────────────────────────────────────────────────────────
let connection     = null;
let bullWorkers    = [];
let registered     = false;
let serverOnline   = false;
let activeJobs     = new Set();
let paused         = false;
let discoveredServers = [];

// ── Registration & heartbeat ─────────────────────────────────────────────────
function authHeaders() {
  const h = { 'Content-Type': 'application/json' };
  if (cfg.workerToken)  h['X-Worker-Token']  = cfg.workerToken;
  else if (cfg.workerSecret) h['Authorization'] = `Bearer ${cfg.workerSecret}`;
  return h;
}

async function register() {
  if (!cfg.serverUrl) return;
  try {
    const localIp = getLocalIp();
    const res = await fetch(`${cfg.serverUrl}/api/workers/register`, {
      method:  'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        id:            WORKER_ID,
        name:          cfg.workerName,
        host:          localIp,
        has_gpu:       cfg.hasGpu,
        max_concurrent:cfg.maxConcurrent,
        control_url:   `http://${localIp}:${cfg.controlPort}`
      })
    });
    if (res.ok) {
      registered   = true;
      serverOnline = true;
      console.log(`Registered as "${cfg.workerName}" (${WORKER_ID}) → ${cfg.serverUrl}`);
    }
  } catch (err) {
    serverOnline = false;
    console.warn('Registration failed:', err.message, '— retrying in 10s');
    setTimeout(register, 10000);
  }
}

async function heartbeat() {
  if (!cfg.serverUrl || !registered) return;
  const active = activeJobs.size > 0 ? [...activeJobs][0] : null;
  const status = paused ? 'paused' : (active ? 'busy' : 'online');
  try {
    await fetch(`${cfg.serverUrl}/api/workers/${WORKER_ID}/heartbeat`, {
      method:  'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ current_job: active, status })
    });
    serverOnline = true;
  } catch (_) {
    serverOnline = false;
  }
}

// ── BullMQ workers ────────────────────────────────────────────────────────────
const CONCURRENCY_MAP = {
  encode:           1,
  'subtitle-burn':  1,
  'foreign-scan':   1,
  'audio-sync':     1,
  'track-remove':   1,
};

// BullMQ treats a caller-supplied ioredis instance as "shared" and deliberately
// does NOT close it in Queue#close() / Worker#close() — closing is the caller's
// job. Nothing here did that, so every connection this function handed out
// leaked for the life of the process. Track them all so they can be closed.
const ownedConnections = new Set();

function makeConnection() {
  const conn = new IORedis(cfg.redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: false });
  // Without an 'error' listener, a failed (re)connect re-throws as an uncaughtException and
  // kills the whole worker process — which is exactly what makes the Config UI go
  // "failed to fetch" after a Redis or Server URL change. Log it and let ioredis reconnect
  // in the background (maxRetriesPerRequest:null) until Redis is reachable again.
  conn.on('error', (err) => console.warn(`[redis] ${err.code || err.message} — reconnecting in background`));
  ownedConnections.add(conn);
  return conn;
}

// One connection shared by every queue-stats read, opened once and reused. The
// heartbeat used to build `new Queue(name, { connection: makeConnection() })`
// per queue per tick and rely on `q.close()` to clean up — which it does not do
// for a supplied instance. That leaked five sockets every ten seconds, and in
// about five hours it exhausted Redis's 10,000-client limit and locked every
// other client on the LAN out with "ERR max number of clients reached".
let statsConnection = null;
const statsQueues = new Map();

function statsQueue(name) {
  if (!statsQueues.has(name)) {
    if (!statsConnection) statsConnection = makeConnection();
    statsQueues.set(name, new Queue(name, { connection: statsConnection }));
  }
  return statsQueues.get(name);
}

async function closeOwnedConnections() {
  statsQueues.clear();
  statsConnection = null;
  for (const conn of ownedConnections) {
    // quit() drains in-flight commands; disconnect() is the fallback for a
    // connection that is already down and would never ack the QUIT.
    try { await conn.quit(); } catch (_) { try { conn.disconnect(); } catch (_) {} }
  }
  ownedConnections.clear();
}

async function startWorkers(processors) {
  // Close any existing workers first
  for (const w of bullWorkers) { try { await w.close(); } catch (_) {} }
  bullWorkers = [];

  // …and the connections those workers were handed. Without this, every restart
  // (config save, re-pair, server rediscovery) stranded one socket per queue.
  await closeOwnedConnections();

  connection = makeConnection();

  const queues = Object.keys(processors);
  for (const name of queues) {
    const proc = processors[name];
    const concurrency = CONCURRENCY_MAP[name] ?? cfg.maxConcurrent;
    const opts = {
      connection: makeConnection(),
      concurrency,
      autorun: !paused,
      // BullMQ stores this as the job's `processedBy`, letting the server attribute
      // each job back to this node. Use the stable worker id, not the display name,
      // so renaming the worker doesn't orphan in-flight attribution.
      name: WORKER_ID
    };

    const w = new Worker(name, async (job) => {
      activeJobs.add(job.id);
      job.data = translateJobPaths(job.data);
      try {
        return await proc(job);
      } finally {
        activeJobs.delete(job.id);
      }
    }, opts);

    w.on('error', err => console.warn(`[${name}] worker error:`, err.message));
    bullWorkers.push(w);
  }

  console.log(`${bullWorkers.length} queue workers active (GPU: ${cfg.hasGpu}, max-concurrent: ${cfg.maxConcurrent})`);
}

// ── Commands from server ──────────────────────────────────────────────────────
async function handleCommand(cmd, value) {
  switch (cmd) {
    case 'pause':
      // Not awaited: pause() waits for the running jobs to finish, which can take an hour,
      // and the server gives up on this request after 8s ("Could not reach worker").
      paused = true;
      Promise.all(bullWorkers.map(w => w.pause()))
        .then(() => console.log('Workers paused — running jobs finished'))
        .catch(e => console.warn('Pause failed:', e.message));
      console.log('Pausing — running jobs will finish first');
      break;
    case 'resume':
      paused = false;
      for (const w of bullWorkers) await w.resume();
      console.log('Workers resumed');
      break;
    case 'stop':
      console.log('Graceful shutdown requested');
      for (const w of bullWorkers) await w.close();
      process.exit(0);
      break;
    case 'set-concurrency':
      cfg.maxConcurrent = parseInt(value) || cfg.maxConcurrent;
      saveConfig(cfg);
      await restartWorkers();
      break;
    default:
      throw new Error(`Unknown command: ${cmd}`);
  }
}

async function restartWorkers() {
  const processors = await loadProcessors();
  await startWorkers(processors);
  await register();
}

// ── Config HTTP server ────────────────────────────────────────────────────────
function buildConfigUi() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>MediaMan Worker</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg width='32' height='32' viewBox='0 0 512 512' xmlns='http://www.w3.org/2000/svg'%3E%3Crect width='512' height='512' rx='100' fill='%23111'/%3E%3Cpolygon points='120,160 260,90 400,160 400,210 260,140 120,210' fill='%23ff4500'/%3E%3Cpolygon points='120,230 260,160 400,230 400,280 260,210 120,280' fill='%23ff6a00'/%3E%3Cpolygon points='120,300 260,230 400,300 400,350 260,280 120,350' fill='%23ff8c00'/%3E%3C%2Fsvg%3E">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root {
      --bg: #0d1117; --surface: #161b22; --surface2: #21262d;
      --border: #30363d; --text: #e6edf3; --muted: #8b949e;
      --secondary: #c9d1d9; --indigo: #6366f1; --amber: #f59e0b;
      --green: #3fb950; --red: #f85149;
    }
    body { background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, sans-serif; min-height: 100vh; padding: 24px; }
    h1 { font-size: 1.25rem; font-weight: 700; }
    h2 { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); font-weight: 600; margin-bottom: 12px; }
    .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 24px; }
    .status-dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; margin-right: 6px; }
    .online  { background: var(--green); box-shadow: 0 0 8px var(--green); }
    .offline { background: var(--red); }
    .status-label { font-size: 0.8rem; color: var(--muted); display: flex; align-items: center; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 20px; margin-bottom: 16px; }
    .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }
    .field:last-child { margin-bottom: 0; }
    label { font-size: 0.75rem; color: var(--muted); font-weight: 500; }
    input[type=text], input[type=number], select {
      background: var(--surface2); border: 1px solid var(--border); border-radius: 8px;
      padding: 8px 12px; color: var(--text); font-size: 0.875rem; width: 100%;
      outline: none; transition: border-color 0.15s;
    }
    input:focus { border-color: var(--indigo); }
    .toggle-row { display: flex; align-items: center; justify-content: space-between; }
    .toggle { position: relative; width: 40px; height: 22px; }
    .toggle input { opacity: 0; width: 0; height: 0; }
    .slider { position: absolute; inset: 0; background: var(--surface2); border-radius: 22px; border: 1px solid var(--border); cursor: pointer; transition: 0.2s; }
    .slider::before { content: ''; position: absolute; width: 16px; height: 16px; left: 2px; bottom: 2px; background: var(--muted); border-radius: 50%; transition: 0.2s; }
    input:checked + .slider { background: var(--indigo); border-color: var(--indigo); }
    input:checked + .slider::before { transform: translateX(18px); background: #fff; }
    .btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 16px; border-radius: 8px; font-size: 0.8rem; font-weight: 500; border: none; cursor: pointer; transition: opacity 0.15s; }
    .btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .btn-primary { background: var(--indigo); color: #fff; }
    .btn-primary:hover:not(:disabled) { opacity: 0.85; }
    .btn-secondary { background: var(--surface2); border: 1px solid var(--border); color: var(--secondary); }
    .btn-secondary:hover:not(:disabled) { border-color: var(--indigo); color: var(--text); }
    .actions { display: flex; gap: 8px; margin-top: 16px; flex-wrap: wrap; }
    .stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; }
    .stat { background: var(--surface2); border-radius: 8px; padding: 12px; }
    .stat-val { font-size: 1.25rem; font-weight: 700; color: var(--text); }
    .stat-label { font-size: 0.7rem; color: var(--muted); margin-top: 2px; }
    .queue-row { display: flex; align-items: center; justify-content: space-between; padding: 6px 0; border-bottom: 1px solid var(--border); }
    .queue-row:last-child { border-bottom: none; }
    .queue-name { font-size: 0.8rem; font-mono; color: var(--text); }
    .queue-counts { font-size: 0.75rem; color: var(--muted); }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 99px; font-size: 0.7rem; font-weight: 600; }
    .badge-waiting { background: rgba(99,102,241,0.2); color: #818cf8; }
    .badge-active  { background: rgba(245,158,11,0.2); color: var(--amber); }
    .discovered-item { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; background: var(--surface2); border-radius: 8px; margin-bottom: 6px; }
    .discovered-url { font-size: 0.8rem; color: var(--text); font-family: monospace; }
    .toast { position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); background: var(--surface); border: 1px solid var(--border); color: var(--text); padding: 10px 18px; border-radius: 10px; font-size: 0.875rem; box-shadow: 0 8px 32px rgba(0,0,0,0.5); opacity: 0; transition: opacity 0.2s; pointer-events: none; }
    .toast.show { opacity: 1; }
    @media (max-width: 600px) { .grid2 { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <div class="header">
    <div style="display:flex;align-items:center;gap:10px">
      <img src="data:image/svg+xml,%3Csvg width='32' height='32' viewBox='0 0 512 512' xmlns='http://www.w3.org/2000/svg'%3E%3Crect width='512' height='512' rx='100' fill='%23111'/%3E%3Cpolygon points='120,160 260,90 400,160 400,210 260,140 120,210' fill='%23ff4500'/%3E%3Cpolygon points='120,230 260,160 400,230 400,280 260,210 120,280' fill='%23ff6a00'/%3E%3Cpolygon points='120,300 260,230 400,300 400,350 260,280 120,350' fill='%23ff8c00'/%3E%3C/svg%3E" width="32" height="32" style="border-radius:8px">
      <div>
        <h1>MediaMan Worker</h1>
        <div id="worker-id" style="font-size:0.7rem;color:var(--muted);font-family:monospace">loading…</div>
      </div>
    </div>
    <div class="status-label">
      <span class="status-dot" id="status-dot"></span>
      <span id="status-text">Checking…</span>
    </div>
  </div>

  <!-- Configuration -->
  <div class="card">
    <h2>Configuration</h2>
    <div class="grid2">
      <div class="field" style="grid-column: span 2">
        <label>Server URL</label>
        <input type="text" id="serverUrl" placeholder="http://192.168.1.116:3001">
      </div>
      <div class="field" style="grid-column: span 2">
        <label>Redis URL</label>
        <input type="text" id="redisUrl" placeholder="redis://192.168.1.116:6379">
      </div>
      <div class="field">
        <label>Worker Name</label>
        <input type="text" id="workerName" placeholder="worker-abc123">
      </div>
      <div class="field">
        <label>Max Concurrent Jobs</label>
        <input type="number" id="maxConcurrent" min="1" max="16">
      </div>
      <div class="field" style="grid-column: span 2">
        <label>Encode Mode</label>
        <select id="encodeMode">
          <option value="auto">Auto — copy to local scratch (default for remote workers)</option>
          <option value="localcopy">Local copy — always copy to scratch, then encode</option>
          <option value="inplace">In place — read/write storage directly</option>
        </select>
        <span style="font-size:0.7rem;color:var(--muted)">
          Choose <b>In place</b> if this worker runs on the same machine as the media storage —
          copying to scratch on that box doubles its disk I/O for no gain. Keep <b>Auto</b> for a
          worker that reaches the media over the network.
        </span>
      </div>
      <div class="field" style="grid-column: span 2">
        <label>Server Media Path <span style="color:var(--muted);font-weight:400">(path prefix used by the server — leave blank if paths match)</span></label>
        <input type="text" id="serverMediaPath" placeholder="/mnt/user/Media">
      </div>
      <div class="field" style="grid-column: span 2">
        <label>Worker Media Path <span style="color:var(--muted);font-weight:400">(how the same files are mounted on this worker)</span></label>
        <input type="text" id="workerMediaPath" placeholder="/mnt/Media">
      </div>
    </div>
    <div class="toggle-row" style="margin-top:14px">
      <div>
        <div style="font-size:0.875rem;font-weight:500">GPU / NVENC</div>
        <div style="font-size:0.75rem;color:var(--muted)">Enable CUDA-accelerated encoding</div>
      </div>
      <label class="toggle">
        <input type="checkbox" id="hasGpu">
        <span class="slider"></span>
      </label>
    </div>
    <div class="actions">
      <button class="btn btn-primary" onclick="saveConfig()">Save &amp; Apply</button>
      <button class="btn btn-secondary" onclick="discoverServers()">🔍 Discover Server</button>
    </div>
  </div>

  <!-- Pairing -->
  <div class="card">
    <h2>Server Pairing</h2>
    <div id="pair-status-row" style="display:none;align-items:center;justify-content:space-between;padding:10px 14px;background:rgba(63,185,80,0.1);border:1px solid rgba(63,185,80,0.3);border-radius:8px;margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:8px">
        <span style="color:var(--green);font-size:1rem">✓</span>
        <span style="font-size:0.875rem;color:var(--green);font-weight:500">Paired with server</span>
      </div>
      <button class="btn btn-secondary" style="padding:4px 10px;font-size:0.75rem" onclick="unpair()">Unpair</button>
    </div>
    <div id="pair-form">
      <p style="font-size:0.8rem;color:var(--muted);margin-bottom:10px">Generate a pairing code in the MediaMan server UI (Workers page → Pair Worker), then enter it below. Make sure the Server URL above is saved first.</p>
      <div id="pair-server-hint" style="font-size:0.75rem;color:var(--muted);margin-bottom:14px;padding:6px 10px;background:rgba(255,255,255,0.04);border-radius:6px;border:1px solid var(--border)">
        Pairing with: <span id="pair-server-url" style="color:var(--accent);font-family:monospace">—</span>
      </div>
      <div style="display:flex;gap:8px;align-items:flex-end">
        <div class="field" style="flex:1;margin-bottom:0">
          <label>6-Digit Pairing Code</label>
          <input type="text" id="pairCode" placeholder="123456" maxlength="9" inputmode="numeric" oninput="this.value=this.value.replace(/\D/g,'')" style="letter-spacing:0.3em;font-size:1.1rem;text-align:center">
        </div>
        <button class="btn btn-primary" onclick="doPair()" style="flex-shrink:0">Pair</button>
      </div>
    </div>
  </div>

  <!-- Discovery results -->
  <div class="card" id="discovery-card" style="display:none">
    <h2>Discovered Servers</h2>
    <div id="discovery-results"></div>
  </div>

  <!-- Status -->
  <div class="card">
    <h2>Status</h2>
    <div class="stat-grid" style="margin-bottom:16px">
      <div class="stat"><div class="stat-val" id="s-active">—</div><div class="stat-label">Active Jobs</div></div>
      <div class="stat"><div class="stat-val" id="s-uptime">—</div><div class="stat-label">Uptime</div></div>
      <div class="stat"><div class="stat-val" id="s-state">—</div><div class="stat-label">State</div></div>
      <div class="stat"><div class="stat-val" id="s-gpu">—</div><div class="stat-label">GPU</div></div>
    </div>
    <div id="media-path-row" style="display:none;align-items:center;gap:8px;padding:8px 12px;border-radius:6px;margin-bottom:16px;font-size:0.8rem">
      <span id="media-path-icon"></span><span id="media-path-text"></span>
    </div>
    <h2>Queue Stats</h2>
    <div id="queue-stats"><div style="color:var(--muted);font-size:0.8rem">Loading…</div></div>
  </div>

  <div class="toast" id="toast"></div>

  <script>
    // Track which fields the user has edited since the last save.
    // Polling will never overwrite a dirty field, so typing is always safe.
    const dirtyFields = new Set();
    const CONFIG_FIELD_IDS = ['serverUrl','redisUrl','workerName','maxConcurrent','encodeMode','serverMediaPath','workerMediaPath'];

    // Attach input listeners once the DOM is ready (script is at end of body).
    CONFIG_FIELD_IDS.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', () => dirtyFields.add(id));
    });

    function setField(id, val) {
      if (dirtyFields.has(id)) return;
      const el = document.getElementById(id);
      if (el) el.value = val;
    }

    async function load() {
      try {
        const [status, config] = await Promise.all([
          fetch('/api/status').then(r => r.json()),
          fetch('/api/config').then(r => r.json())
        ]);

        document.getElementById('worker-id').textContent = status.workerId;

        setField('serverUrl',       config.serverUrl       || '');
        setField('redisUrl',        config.redisUrl        || '');
        setField('workerName',      config.workerName      || '');
        setField('maxConcurrent',   config.maxConcurrent   || 2);
        setField('encodeMode',      config.encodeMode      || 'auto');
        setField('serverMediaPath', config.serverMediaPath || '');
        setField('workerMediaPath', config.workerMediaPath || '');

        if (!dirtyFields.has('hasGpu')) document.getElementById('hasGpu').checked = !!config.hasGpu;

        const paired = !!config.isPaired;
        document.getElementById('pair-status-row').style.display = paired ? 'flex' : 'none';
        document.getElementById('pair-form').style.display        = paired ? 'none' : 'block';
        const urlEl = document.getElementById('pair-server-url');
        if (urlEl) urlEl.textContent = config.serverUrl || '(not set — save Server URL first)';

        const mp = status.mediaPath;
        const mpRow = document.getElementById('media-path-row');
        if (mp && mpRow) {
          mpRow.style.display = 'flex';
          mpRow.style.background = mp.ok ? 'rgba(63,185,80,0.1)'  : 'rgba(248,81,73,0.1)';
          mpRow.style.border     = mp.ok ? '1px solid rgba(63,185,80,0.3)' : '1px solid rgba(248,81,73,0.3)';
          document.getElementById('media-path-icon').textContent = mp.ok ? '✓' : '⚠';
          document.getElementById('media-path-text').textContent =
            (mp.ok ? 'Media path OK — ' : 'Media path problem — ') + mp.reason;
        }

        const dot  = document.getElementById('status-dot');
        const text = document.getElementById('status-text');
        const connected = status.serverOnline && status.registered;
        dot.className    = 'status-dot ' + (connected ? 'online' : 'offline');
        text.textContent = connected ? 'Connected to server' : (status.serverUrl ? 'Server unreachable' : 'Not configured');

        document.getElementById('s-active').textContent = status.activeJobs;
        document.getElementById('s-state').textContent  = status.paused ? 'Paused' : 'Running';
        document.getElementById('s-gpu').textContent    = config.hasGpu ? 'Yes' : 'No';

        const upSec = Math.floor(status.uptimeMs / 1000);
        const h = Math.floor(upSec / 3600), m = Math.floor((upSec % 3600) / 60), s = upSec % 60;
        document.getElementById('s-uptime').textContent = h ? h + 'h ' + m + 'm' : m + 'm ' + s + 's';

        const qs = document.getElementById('queue-stats');
        if (status.queues && status.queues.length > 0) {
          qs.innerHTML = status.queues.map(q =>
            '<div class="queue-row"><span class="queue-name">' + q.name + '</span>' +
            '<span>' +
            '<span class="badge badge-waiting">' + q.waiting + ' waiting</span> ' +
            '<span class="badge badge-active">' + q.active + ' active</span>' +
            '</span></div>'
          ).join('');
        } else {
          qs.innerHTML = '<div style="color:var(--muted);font-size:0.8rem">No queue data</div>';
        }
      } catch (e) {
        document.getElementById('status-dot').className = 'status-dot offline';
        document.getElementById('status-text').textContent = 'Error loading status';
      }
    }

    async function saveConfig() {
      const body = {
        serverUrl:       document.getElementById('serverUrl').value.trim(),
        redisUrl:        document.getElementById('redisUrl').value.trim(),
        workerName:      document.getElementById('workerName').value.trim(),
        maxConcurrent:   parseInt(document.getElementById('maxConcurrent').value) || 2,
        encodeMode:      document.getElementById('encodeMode').value,
        hasGpu:          document.getElementById('hasGpu').checked,
        serverMediaPath: document.getElementById('serverMediaPath').value.trim(),
        workerMediaPath: document.getElementById('workerMediaPath').value.trim()
      };
      try {
        const r = await fetch('/api/config', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
        const d = await r.json();
        if (d.ok) {
          dirtyFields.clear();
          toast('Config saved — reconnecting…');
          setTimeout(load, 2000);
        } else {
          toast('Error: ' + (d.error || 'unknown'));
        }
      } catch (e) { toast('Save failed: ' + e.message); }
    }

    async function doPair() {
      const code = document.getElementById('pairCode').value.replace(/\D/g, '');
      if (code.length !== 6) { toast('Enter the 6-digit code shown in the server UI'); return; }
      const btn = document.querySelector('#pair-form .btn-primary');
      if (btn) { btn.disabled = true; btn.textContent = 'Pairing…'; }
      try {
        const r = await fetch('/api/pair', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ code }) });
        const d = await r.json();
        if (d.ok) {
          toast('Paired! Connecting to server…');
          document.getElementById('pairCode').value = '';
          setTimeout(load, 1500);
        } else {
          toast('Pairing failed: ' + (d.error || 'unknown'));
        }
      } catch (e) { toast('Pairing failed: ' + e.message); }
      finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Pair'; }
      }
    }

    async function unpair() {
      try {
        await fetch('/api/unpair', { method: 'POST' });
        toast('Unpaired — enter a new pairing code to reconnect');
        setTimeout(load, 500);
      } catch (e) { toast('Unpair failed: ' + e.message); }
    }

    async function discoverServers() {
      toast('Scanning local network…');
      try {
        const r = await fetch('/api/discovery');
        const d = await r.json();
        const card = document.getElementById('discovery-card');
        const el   = document.getElementById('discovery-results');
        const servers = d.servers || [];
        card.style.display = 'block';
        if (servers.length === 0) {
          el.innerHTML = '<div style="color:var(--muted);font-size:0.8rem">No servers found yet. Make sure the MediaMan server is running on the same network.</div>';
        } else {
          el.innerHTML = servers.map(s =>
            '<div class="discovered-item"><span class="discovered-url">' + s.serverUrl + '</span>' +
            '<button class="btn btn-secondary" onclick="useServer(\\'' + s.serverUrl + '\\', \\'' + (s.redisUrl||'') + '\\')" style="padding:4px 10px">Use</button></div>'
          ).join('');
        }
      } catch (e) { toast('Discovery failed: ' + e.message); }
    }

    function useServer(url, redisUrl) {
      document.getElementById('serverUrl').value = url;
      if (redisUrl) document.getElementById('redisUrl').value = redisUrl;
      dirtyFields.add('serverUrl');
      if (redisUrl) dirtyFields.add('redisUrl');
      toast('Server URL set — click Save & Apply to connect');
    }

    function toast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.classList.add('show');
      setTimeout(() => el.classList.remove('show'), 3500);
    }

    load();
    setInterval(load, 8000);
  </script>
</body>
</html>`;
}

function startConfigServer(state) {
  const app = express();
  app.use(express.json());

  app.get('/', (_req, res) => res.send(buildConfigUi()));

  app.get('/api/status', (_req, res) => {
    res.json({
      workerId:    WORKER_ID,
      workerName:  cfg.workerName,
      serverUrl:   cfg.serverUrl,
      registered:  state.registered,
      serverOnline:state.serverOnline,
      paused:      state.paused,
      activeJobs:  state.activeJobs.size,
      uptimeMs:    Date.now() - startedAt,
      queues:      state.queueStats || [],
      mediaPath:   checkMediaPath()
    });
  });

  app.get('/api/config', (_req, res) => {
    const { workerToken: _t, controlPort: _p, ...safe } = cfg;
    res.json({ ...safe, isPaired: !!cfg.workerToken });
  });

  app.post('/api/config', async (req, res) => {
    const { serverUrl, redisUrl, workerName, maxConcurrent, hasGpu, encodeMode, serverMediaPath, workerMediaPath } = req.body;
    if (['auto', 'localcopy', 'inplace'].includes(encodeMode)) cfg.encodeMode = encodeMode;
    if (typeof serverUrl       === 'string') cfg.serverUrl       = normalizeUrl(serverUrl, 'http');
    if (typeof redisUrl        === 'string') cfg.redisUrl        = normalizeUrl(redisUrl,  'redis');
    if (typeof workerName      === 'string') cfg.workerName      = workerName;
    if (typeof maxConcurrent   === 'number' && maxConcurrent > 0) cfg.maxConcurrent = maxConcurrent;
    if (typeof hasGpu          === 'boolean') cfg.hasGpu         = hasGpu;
    if (typeof serverMediaPath === 'string') cfg.serverMediaPath = serverMediaPath;
    if (typeof workerMediaPath === 'string') cfg.workerMediaPath = workerMediaPath;
    saveConfig(cfg);
    applyConfigToEnv();
    res.json({ ok: true });
    setTimeout(async () => {
      try { await restartWorkers(); } catch (_) {}
    }, 500);
  });

  app.post('/api/pair', async (req, res) => {
    const { code } = req.body;
    if (!code) return res.status(400).json({ error: 'code required' });
    if (!cfg.serverUrl) return res.status(400).json({ error: 'Server URL not configured — save it first' });
    try {
      const r = await fetch(`${cfg.serverUrl}/api/workers/pair`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ code, workerId: WORKER_ID, workerName: cfg.workerName }),
        signal:  AbortSignal.timeout(10000)
      });
      const data = await r.json();
      if (!r.ok) return res.status(400).json({ error: data.error || 'Pairing failed' });
      cfg.workerToken  = data.token;
      cfg.workerSecret = '';
      // The server knows the prefix it stores in its library paths; adopt it unless the
      // operator has already set one. Guessing this by hand is the usual cause of
      // "Source file not accessible" — translation silently no-ops on a wrong prefix.
      if (data.mediaRoot && !cfg.serverMediaPath) {
        cfg.serverMediaPath = data.mediaRoot;
        console.log(`[pair] adopted serverMediaPath=${data.mediaRoot} from server`);
      }
      // The server tells us where its job queue is (its bundled Redis, with the password, or
      // the external one it uses), so nobody has to type a Redis address into a worker.
      if (data.redisUrl && data.redisUrl !== cfg.redisUrl) {
        cfg.redisUrl = data.redisUrl;
        process.env.REDIS_URL = data.redisUrl;
        console.log(`[pair] adopted the server's Redis at ${data.redisUrl.replace(/\/\/[^@]*@/, '//***@')}`);
      }
      saveConfig(cfg);
      res.json({ ok: true });
      setTimeout(async () => {
        try { await restartWorkers(); } catch (_) {}
      }, 300);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/unpair', (req, res) => {
    cfg.workerToken = '';
    saveConfig(cfg);
    res.json({ ok: true });
  });

  app.get('/api/discovery', (_req, res) => {
    res.json({ servers: state.discoveredServers });
  });

  app.post('/api/command', async (req, res) => {
    const { command, value } = req.body;
    try {
      await handleCommand(command, value);
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  const port = cfg.controlPort || 4000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Config UI → http://${getLocalIp()}:${port}`);
  });
}

// Last-resort safety net. A stray unhandled Redis/network error must not tear down the
// worker process — if it does, the Config UI becomes unreachable ("failed to fetch") and
// the operator can no longer fix the very setting that caused it. Log loudly; do not exit.
// (Intentional process.exit calls for graceful shutdown are unaffected.)
process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason?.stack || reason?.message || reason));
process.on('uncaughtException',  (err)    => console.error('[uncaughtException]', err?.stack || err?.message || err));

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`MediaMan Worker v1.1.0 starting (ID: ${WORKER_ID})`);
  console.log(`  Name:    ${cfg.workerName || '(not set)'}`);
  console.log(`  Server:  ${cfg.serverUrl || '(not configured)'}`);
  console.log(`  Redis:   ${cfg.redisUrl}`);
  console.log(`  GPU:     ${cfg.hasGpu}`);
  console.log(`  MaxJobs: ${cfg.maxConcurrent}`);
  console.log(`  Encode:  ${cfg.encodeMode || 'auto'}${cfg.encodeMode === 'inplace' ? ' (reads/writes storage directly)' : ''}`);
  console.log(`  Secret:  ${cfg.workerSecret ? 'configured' : 'none'}`);

  // Shared mutable state passed to config server
  const state = {
    get registered()      { return registered; },
    get serverOnline()    { return serverOnline; },
    get paused()          { return paused; },
    get activeJobs()      { return activeJobs; },
    get discoveredServers(){ return discoveredServers; },
    queueStats: []
  };

  startConfigServer(state);

  // UDP auto-discovery
  startDiscoveryListener(found => {
    const existing = discoveredServers.find(s => s.serverUrl === found.serverUrl);
    if (!existing) {
      discoveredServers.push(found);
      console.log(`Discovered server: ${found.serverUrl}`);
      // Auto-configure only if we have no server URL yet
      if (!cfg.serverUrl) {
        cfg.serverUrl = found.serverUrl;
        if (found.redisUrl) cfg.redisUrl = found.redisUrl;
        saveConfig(cfg);
        console.log(`Auto-configured server URL: ${cfg.serverUrl}`);
        register().then(() => restartWorkers()).catch(() => {});
      }
    }
  });

  // Load and start processors
  const processors = await loadProcessors();
  if (Object.keys(processors).length === 0) {
    console.error('No processors loaded — check processor path');
    process.exit(1);
  }
  console.log(`Loaded processors: ${Object.keys(processors).join(', ')}`);

  await startWorkers(processors);
  await register();

  // Heartbeat + queue stats every 10s
  setInterval(async () => {
    await heartbeat();
    // Collect queue counts from Redis for each active worker queue
    const stats = [];
    for (const w of bullWorkers) {
      try {
        const counts = await statsQueue(w.name).getJobCounts('waiting', 'active');
        stats.push({ name: w.name, waiting: counts.waiting || 0, active: counts.active || 0 });
      } catch (_) {}
    }
    state.queueStats = stats;
  }, 10000);

  // Graceful shutdown
  process.on('SIGTERM', async () => {
    console.log('SIGTERM — shutting down gracefully');
    for (const w of bullWorkers) { try { await w.close(); } catch (_) {} }
    await closeOwnedConnections();
    process.exit(0);
  });
  process.on('SIGINT', async () => {
    for (const w of bullWorkers) { try { await w.close(); } catch (_) {} }
    await closeOwnedConnections();
    process.exit(0);
  });
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});

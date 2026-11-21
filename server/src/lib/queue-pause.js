// Pause / resume the whole job queue: running jobs finish, nothing new starts.
//
// BullMQ keeps "paused" on the queue itself in Redis, so a pause applies to every worker at
// once — the server's built-in processor and every remote worker (the NAS) — with no change
// to the worker image, and it survives restarts of either side.
//
// Two things pause the queue: the user (Pause button) and quiet hours. Each is recorded in
// settings so neither undoes the other: quiet hours ending won't resume a queue the user
// paused, and the record survives a server restart (the old in-memory flag meant a restart
// during quiet hours left the queue paused for good).
import db from '../db/index.js';
import { ALL_JOB_QUEUES, encodeQueue } from '../jobs/queues.js';

const MANUAL_KEY = 'queue_paused_manual';
const QUIET_KEY  = 'queue_paused_quiet';

const getFlag = (key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value === 'true';
function setFlag(key, on) {
  if (on) db.prepare("INSERT INTO settings (key, value) VALUES (?, 'true') ON CONFLICT(key) DO UPDATE SET value = 'true'").run(key);
  else db.prepare('DELETE FROM settings WHERE key = ?').run(key);
}

let notify = () => {};
export function setQueueStateNotifier(fn) { notify = fn; }

export async function queueState() {
  const paused = await encodeQueue.isPaused();
  const counts = db.prepare(`SELECT
      SUM(status = 'active')  AS running,
      SUM(status = 'pending') AS waiting
    FROM jobs WHERE status IN ('active', 'pending')`).get();
  const manual = getFlag(MANUAL_KEY), quiet = getFlag(QUIET_KEY);
  return {
    paused,
    reason: !paused ? null : manual ? 'manual' : quiet ? 'quiet-hours' : 'manual',
    running: counts.running || 0,
    waiting: counts.waiting || 0
  };
}

async function broadcast() {
  try { notify(await queueState()); } catch { /* the UI also polls */ }
}

async function pauseAll()  { await Promise.all(ALL_JOB_QUEUES.map(q => q.pause())); }
async function resumeAll() { await Promise.all(ALL_JOB_QUEUES.map(q => q.resume())); }

export async function pauseQueue() {
  setFlag(MANUAL_KEY, true);
  await pauseAll();
  console.log('[queue] Paused by user — running jobs will finish, nothing new starts');
  await broadcast();
  return queueState();
}

// Resume always means "run jobs now", including during quiet hours: the user pressed it.
// Quiet hours then stays out of the way until its next window starts.
export async function resumeQueue() {
  setFlag(MANUAL_KEY, false);
  setFlag(QUIET_KEY, false);
  await resumeAll();
  console.log('[queue] Resumed by user');
  await broadcast();
  return queueState();
}

// Called by the scheduler every minute with whether we're inside the window now. It pauses
// only when the window opens (or on the first tick after a start-up inside it), so a user
// Resume inside the window isn't overridden a minute later.
let lastInQuiet = null;
export async function applyQuietHours(inQuiet) {
  const wasQuiet = getFlag(QUIET_KEY);
  const opened = inQuiet && lastInQuiet !== true;
  lastInQuiet = inQuiet;

  if (opened) {
    setFlag(QUIET_KEY, true);
    await pauseAll();
    console.log('[quiet-hours] Active — queues paused');
    await broadcast();
  } else if (!inQuiet && wasQuiet) {
    setFlag(QUIET_KEY, false);
    if (getFlag(MANUAL_KEY)) {
      console.log('[quiet-hours] Ended — queue stays paused (paused by user)');
    } else {
      await resumeAll();
      console.log('[quiet-hours] Ended — queues resumed');
    }
    await broadcast();
  }
}

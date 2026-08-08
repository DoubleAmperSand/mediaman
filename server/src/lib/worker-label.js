import db from '../db/index.js';

// jobs.worker_id holds BullMQ's processedBy: either 'server' for the built-in processor
// or a remote worker's id. Map it to something displayable; an unknown id means the
// worker row was deleted, so fall back to a short form rather than showing nothing.
export function workerLabel(workerId) {
  if (!workerId) return null;
  if (workerId === 'server') return 'Server';
  const row = db.prepare('SELECT name FROM workers WHERE id = ?').get(workerId);
  return row?.name || `Worker ${String(workerId).slice(0, 8)}`;
}

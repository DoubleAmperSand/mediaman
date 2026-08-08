import jwt from 'jsonwebtoken';
import { randomBytes } from 'crypto';
import db from '../db/index.js';

if (!process.env.JWT_SECRET) {
  console.error('\n[FATAL] JWT_SECRET environment variable is not set.');
  console.error('        Add JWT_SECRET=<random-64-char-hex> to your .env file.\n');
  process.exit(1);
}

const JWT_SECRET = process.env.JWT_SECRET;

export function isAuthEnabled() {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'auth_enabled'").get();
    return row ? row.value !== '0' : true;
  } catch { return true; }
}

export function requireAuth(req, res, next) {
  if (!isAuthEnabled()) {
    req.user = { id: 1, username: 'admin' };
    return next();
  }
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required' });
  try {
    req.user = jwt.verify(auth.slice(7), JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function getWorkerSecret() {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'worker_secret'").get();
    return row?.value || null;
  } catch { return null; }
}

export function requireWorkerSecret(req, res, next) {
  const secret = getWorkerSecret();
  if (!secret) {
    // No secret configured — log a warning and allow (user explicitly hasn't set one)
    return next();
  }
  const auth = req.headers.authorization;
  if (auth === `Bearer ${secret}`) return next();
  res.status(401).json({ error: 'Worker authentication required' });
}

export function ensureWorkerSecret() {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'worker_secret'").get();
    if (!row?.value) {
      const secret = randomBytes(32).toString('hex');
      db.prepare("INSERT INTO settings (key, value) VALUES ('worker_secret', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(secret);
      console.log(`[auth] Worker secret auto-generated. Copy it from Settings → Security to configure workers.`);
    }
  } catch {}
}

export function generateToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });
}

export function generateWorkerToken() {
  return randomBytes(32).toString('hex');
}

export function requireWorkerAuth(req, res, next) {
  const workerToken = req.headers['x-worker-token'];
  if (workerToken) {
    try {
      const worker = db.prepare('SELECT id FROM workers WHERE token = ?').get(workerToken);
      if (worker) {
        req.workerId = worker.id;
        return next();
      }
    } catch {}
    return res.status(401).json({ error: 'Invalid worker token' });
  }
  // Fall back to legacy shared secret
  return requireWorkerSecret(req, res, next);
}

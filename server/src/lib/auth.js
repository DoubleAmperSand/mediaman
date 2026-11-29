import jwt from 'jsonwebtoken';
import { randomBytes } from 'crypto';
import db from '../db/index.js';

// The key that signs login sessions. JWT_SECRET from the environment wins (existing installs
// keep their sessions); otherwise one is generated on first start and kept in the database,
// so a fresh install needs no secret typed in anywhere.
function loadJwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const row = db.prepare("SELECT value FROM settings WHERE key = 'jwt_secret'").get();
  if (row?.value) return row.value;
  const secret = randomBytes(48).toString('hex');
  db.prepare("INSERT INTO settings (key, value) VALUES ('jwt_secret', ?)").run(secret);
  console.log('[auth] Generated a session signing key (kept in the database)');
  return secret;
}

const JWT_SECRET = loadJwtSecret();

export function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

// No accounts yet: the first visitor creates the admin account in the browser.
export function needsSetup() {
  try {
    return db.prepare('SELECT COUNT(*) n FROM users').get().n === 0;
  } catch { return false; }
}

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

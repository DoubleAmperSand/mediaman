import { Router } from 'express';
import { randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { requireAuth, generateToken, isAuthEnabled, ensureWorkerSecret } from '../lib/auth.js';
import db from '../db/index.js';

const router = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again in 15 minutes.' },
  skip: () => !isAuthEnabled(), // no point rate-limiting when auth is off
});

export function seedAdminUser() {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) {
    console.warn('[auth] ADMIN_USERNAME / ADMIN_PASSWORD not set — no default admin created');
    return;
  }
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (!existing) {
    const hash = bcrypt.hashSync(password, 12);
    db.prepare('INSERT INTO users (username, password_hash, must_change_password) VALUES (?, ?, 1)').run(username, hash);
    console.log(`[auth] Admin user "${username}" created — password change required on first login`);
  }

  // Seed worker secret from env var if DB has no value yet
  const envSecret = process.env.WORKER_SECRET;
  if (envSecret) {
    const existing = db.prepare("SELECT value FROM settings WHERE key = 'worker_secret'").get();
    if (!existing) {
      db.prepare("INSERT INTO settings (key, value) VALUES ('worker_secret', ?)").run(envSecret);
      console.log('[auth] Worker secret seeded from WORKER_SECRET env var');
    }
  } else {
    ensureWorkerSecret(); // auto-generate if none set
  }
}

router.post('/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

  const token = generateToken({ id: user.id, username: user.username });
  res.json({ token, user: { id: user.id, username: user.username, must_change_password: !!user.must_change_password } });
});

router.get('/me', requireAuth, (req, res) => {
  const row = db.prepare('SELECT must_change_password FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: { ...req.user, must_change_password: !!(row?.must_change_password) } });
});

router.get('/config', requireAuth, (req, res) => {
  res.json({ auth_enabled: isAuthEnabled() });
});

router.put('/config', requireAuth, (req, res) => {
  // Only the primary admin account (id=1) can toggle auth
  if (req.user.id !== 1) return res.status(403).json({ error: 'Only the admin account can change authentication settings' });
  const { auth_enabled } = req.body;
  if (typeof auth_enabled !== 'boolean') return res.status(400).json({ error: 'auth_enabled must be a boolean' });
  db.prepare("INSERT INTO settings (key, value) VALUES ('auth_enabled', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(auth_enabled ? '1' : '0');
  res.json({ ok: true, auth_enabled });
});

// Returns only whether a secret is configured — never the value itself
router.get('/worker-secret', requireAuth, (req, res) => {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'worker_secret'").get();
  res.json({ configured: !!(row?.value) });
});

router.post('/worker-secret/regenerate', requireAuth, (req, res) => {
  const secret = randomBytes(32).toString('hex');
  db.prepare("INSERT INTO settings (key, value) VALUES ('worker_secret', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(secret);
  // Return the new secret exactly once — this is the only time it's ever sent over the wire
  res.json({ secret });
});

router.delete('/worker-secret', requireAuth, (req, res) => {
  db.prepare("DELETE FROM settings WHERE key = 'worker_secret'").run();
  res.json({ ok: true });
});

router.post('/change-username', requireAuth, async (req, res) => {
  const { newUsername, password } = req.body;
  if (!newUsername || !password) return res.status(400).json({ error: 'newUsername and password required' });
  const trimmed = newUsername.trim();
  if (trimmed.length < 2) return res.status(400).json({ error: 'Username must be at least 2 characters' });
  if (!/^[a-zA-Z0-9_.-]+$/.test(trimmed)) return res.status(400).json({ error: 'Username may only contain letters, numbers, _ . -' });

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: 'Password is incorrect' });

  const conflict = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(trimmed, req.user.id);
  if (conflict) return res.status(409).json({ error: 'Username already taken' });

  db.prepare('UPDATE users SET username = ? WHERE id = ?').run(trimmed, req.user.id);
  const token = generateToken({ id: user.id, username: trimmed });
  res.json({ ok: true, token, username: trimmed });
});

router.post('/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'currentPassword and newPassword required' });
  if (newPassword.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters' });

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const ok = await bcrypt.compare(currentPassword, user.password_hash);
  if (!ok) return res.status(401).json({ error: 'Current password is incorrect' });

  const hash = await bcrypt.hash(newPassword, 12);
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hash, user.id);
  res.json({ ok: true });
});

export default router;

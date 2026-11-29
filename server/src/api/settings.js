import { Router } from 'express';
import { execFile } from 'child_process';
import { promisify } from 'util';
import db from '../db/index.js';
import { testConnection as testWhisper } from '../lib/whisper.js';
import { testConnection as testOllama, listModels } from '../lib/ollama.js';
import { testPlexConnection } from '../lib/plex.js';
import { testNotification } from '../lib/notifications.js';
import { testArrConnection } from '../lib/arr.js';
import { publishTransferLimit } from '../lib/transfer-lock.js';

const execFileAsync = promisify(execFile);
const router = Router();

const ALLOWED_KEYS = [
  'whisper_url', 'ollama_url', 'ollama_model', 'plex_url', 'plex_token',
  'encode_codec', 'encode_preset', 'encode_container', 'encode_cuda', 'encode_speed', 'encode_gpu',
  'notif_telegram_token', 'notif_telegram_chat_id',
  'notif_on_encode_done', 'notif_on_encode_fail', 'notif_on_scan_done', 'notif_on_verify_fail', 'notif_on_job_fail',
  'perf_max_concurrent', 'perf_readrate', 'perf_quiet_enabled', 'perf_quiet_start', 'perf_quiet_end',
  'perf_quiet_days', 'perf_encode_mode', 'perf_transfer_concurrency',
  'sched_scan_enabled', 'sched_scan_day', 'sched_scan_time',
  'sonarr_enabled', 'sonarr_url', 'sonarr_api_key', 'sonarr_poll_interval',
  'radarr_enabled', 'radarr_url', 'radarr_api_key', 'radarr_poll_interval',
  'auto_encode_enabled', 'auto_encode_codecs', 'auto_encode_min_height',
  'webhook_secret',
];

const SENSITIVE_KEYS = new Set([
  'plex_token', 'notif_telegram_token', 'sonarr_api_key', 'radarr_api_key', 'webhook_secret',
]);

// Never sent to the browser at all: the session signing key and the worker secret (which has
// its own endpoint that only says whether one is set).
const HIDDEN_KEYS = new Set(['jwt_secret', 'worker_secret']);

router.get('/', (req, res) => {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const row of rows) {
    if (HIDDEN_KEYS.has(row.key)) continue;
    out[row.key] = SENSITIVE_KEYS.has(row.key) && row.value
      ? `${row.value.slice(0, 4)}${'•'.repeat(Math.max(0, row.value.length - 4))}`
      : row.value;
  }
  res.json(out);
});

router.put('/', (req, res) => {
  const updates = req.body;
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  const tx = db.transaction(() => {
    for (const [k, v] of Object.entries(updates)) {
      if (ALLOWED_KEYS.includes(k)) stmt.run(k, String(v));
    }
  });
  tx();
  // Workers have no database, so the transfer limit is republished to Redis where the shared
  // lock reads it. Fire-and-forget: a Redis hiccup must not fail a settings save.
  if ('perf_transfer_concurrency' in updates) {
    publishTransferLimit(updates.perf_transfer_concurrency).catch(() => {});
  }
  res.json({ ok: true });
});

router.get('/plex-status', async (req, res) => {
  const { url, token } = req.query;
  if (!url || !token) return res.status(400).json({ error: 'url and token required' });
  try {
    const result = await testPlexConnection(url, token);
    res.json(result);
  } catch (err) {
    res.json({ ok: false, error: err.message });
  }
});

router.get('/gpus', async (req, res) => {
  try {
    const { stdout } = await execFileAsync('nvidia-smi', [
      '--query-gpu=index,name,memory.total,memory.free,utilization.gpu,temperature.gpu',
      '--format=csv,noheader,nounits'
    ], { timeout: 5000 });

    const gpus = stdout.trim().split('\n').filter(Boolean).map(line => {
      const [index, name, memTotal, memFree, utilGpu, temp] = line.split(',').map(s => s.trim());
      return {
        index: parseInt(index),
        name,
        vramTotal: parseInt(memTotal),
        vramFree: parseInt(memFree),
        utilization: parseInt(utilGpu),
        temperature: parseInt(temp)
      };
    });

    res.json({ gpus });
  } catch {
    res.json({ gpus: [] }); // nvidia-smi not available or no GPU
  }
});

router.post('/notifications/test', async (req, res) => {
  const { token, chatId } = req.body;
  if (!token || !chatId) return res.status(400).json({ error: 'token and chatId required' });
  try {
    await testNotification(token, chatId);
    res.json({ ok: true });
  } catch (err) {
    res.json({ ok: false, error: err.message });
  }
});

router.get('/arr-test', async (req, res) => {
  const { type } = req.query; // 'sonarr' | 'radarr'
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const s = Object.fromEntries(rows.map(r => [r.key, r.value]));
  const url    = s[`${type}_url`];
  const apiKey = s[`${type}_api_key`];
  if (!url || !apiKey) return res.status(400).json({ error: 'URL and API key required' });
  try {
    const result = await testArrConnection(url, apiKey);
    res.json(result);
  } catch (err) {
    res.json({ ok: false, error: err.message });
  }
});

router.get('/ai-status', async (req, res) => {
  const [whisperOk, ollamaOk] = await Promise.all([
    testWhisper().catch(() => false),
    testOllama().catch(() => false)
  ]);

  let models = [];
  if (ollamaOk) {
    try { models = await listModels(); } catch (_) {}
  }

  res.json({ whisper: whisperOk, ollama: ollamaOk, models });
});

export default router;

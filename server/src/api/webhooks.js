import { Router } from 'express';
import { handleArrImport } from '../lib/scheduler.js';
import { runWorkflowsForEvent } from '../lib/workflow-engine.js';
import db from '../db/index.js';
import { getArrService, localPathFor } from '../lib/arr.js';

const router = Router();

function getWebhookSecret() {
  try {
    return db.prepare("SELECT value FROM settings WHERE key = 'webhook_secret'").get()?.value || null;
  } catch { return null; }
}

function verifyWebhookSecret(req, res) {
  const secret = getWebhookSecret();
  if (!secret) return true; // no secret configured — open (user's choice)
  const provided = req.headers['x-webhook-secret'] || req.query.secret;
  if (provided === secret) return true;
  res.status(401).json({ error: 'Invalid webhook secret' });
  return false;
}

// Sonarr "On Import" webhook
router.post('/sonarr', async (req, res) => {
  if (!verifyWebhookSecret(req, res)) return;

  const { eventType, episodeFile, renamedEpisodeFiles } = req.body;
  if (!['Download', 'EpisodeFileRenamed'].includes(eventType)) {
    return res.json({ ok: true, skipped: true });
  }

  const reported = episodeFile?.path || renamedEpisodeFiles?.[0]?.path;
  if (!reported) return res.status(400).json({ error: 'No file path in payload' });
  // Sonarr sends its own mount path; the workflow lookup below needs MediaMan's.
  const svc = getArrService('sonarr');
  const filePath = svc ? await localPathFor(svc, reported) : reported;

  res.json({ ok: true });

  try { await handleArrImport(filePath); } catch (e) { console.warn('[webhook/sonarr] scan:', e.message); }

  const media = db.prepare('SELECT id FROM media_files WHERE path = ?').get(filePath);
  if (media) {
    runWorkflowsForEvent('sonarr', media.id).catch(e => console.warn('[webhook/sonarr] workflows:', e.message));
  }
});

// Radarr "On Import" webhook
router.post('/radarr', async (req, res) => {
  if (!verifyWebhookSecret(req, res)) return;

  const { eventType, movieFile } = req.body;
  if (eventType !== 'Download') {
    return res.json({ ok: true, skipped: true });
  }

  const reported = movieFile?.path;
  if (!reported) return res.status(400).json({ error: 'No file path in payload' });
  // Radarr sends its own mount path; the workflow lookup below needs MediaMan's.
  const svc = getArrService('radarr');
  const filePath = svc ? await localPathFor(svc, reported) : reported;

  res.json({ ok: true });

  try { await handleArrImport(filePath); } catch (e) { console.warn('[webhook/radarr] scan:', e.message); }

  const media = db.prepare('SELECT id FROM media_files WHERE path = ?').get(filePath);
  if (media) {
    runWorkflowsForEvent('radarr', media.id).catch(e => console.warn('[webhook/radarr] workflows:', e.message));
  }
});

export default router;

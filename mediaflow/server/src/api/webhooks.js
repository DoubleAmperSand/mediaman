import { Router } from 'express';
import { handleArrImport } from '../lib/scheduler.js';
import { runWorkflowsForEvent } from '../lib/workflow-engine.js';
import db from '../db/index.js';

const router = Router();

// Sonarr "On Import" webhook
router.post('/sonarr', async (req, res) => {
  const { eventType, episodeFile, movieFile, renamedEpisodeFiles } = req.body;
  if (!['Download', 'EpisodeFileRenamed'].includes(eventType)) {
    return res.json({ ok: true, skipped: true });
  }

  const filePath = episodeFile?.path || renamedEpisodeFiles?.[0]?.path;
  if (!filePath) return res.status(400).json({ error: 'No file path in payload' });

  res.json({ ok: true });

  try { await handleArrImport(filePath); } catch (e) { console.warn('[webhook/sonarr] scan:', e.message); }

  const media = db.prepare('SELECT id FROM media_files WHERE path = ?').get(filePath);
  if (media) {
    runWorkflowsForEvent('sonarr', media.id).catch(e => console.warn('[webhook/sonarr] workflows:', e.message));
  }
});

// Radarr "On Import" webhook
router.post('/radarr', async (req, res) => {
  const { eventType, movieFile } = req.body;
  if (eventType !== 'Download') {
    return res.json({ ok: true, skipped: true });
  }

  const filePath = movieFile?.path;
  if (!filePath) return res.status(400).json({ error: 'No file path in payload' });

  res.json({ ok: true });

  try { await handleArrImport(filePath); } catch (e) { console.warn('[webhook/radarr] scan:', e.message); }

  const media = db.prepare('SELECT id FROM media_files WHERE path = ?').get(filePath);
  if (media) {
    runWorkflowsForEvent('radarr', media.id).catch(e => console.warn('[webhook/radarr] workflows:', e.message));
  }
});

export default router;

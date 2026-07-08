import { Router } from 'express';
import { handleArrImport } from '../lib/scheduler.js';

const router = Router();

// Sonarr "On Import" webhook — configure in Sonarr: Settings → Connect → Webhook
router.post('/sonarr', async (req, res) => {
  try {
    const { eventType, episodeFile } = req.body;
    if (eventType !== 'Download' && eventType !== 'EpisodeFileRenamed') {
      return res.json({ ok: true, skipped: true });
    }
    const filePath = episodeFile?.path;
    if (!filePath) return res.status(400).json({ error: 'No file path in payload' });

    res.json({ ok: true }); // respond immediately; process async
    await handleArrImport(filePath);
  } catch (err) {
    console.warn('[webhook/sonarr]', err.message);
    res.json({ ok: false, error: err.message });
  }
});

// Radarr "On Import" webhook — configure in Radarr: Settings → Connect → Webhook
router.post('/radarr', async (req, res) => {
  try {
    const { eventType, movieFile } = req.body;
    if (eventType !== 'Download') {
      return res.json({ ok: true, skipped: true });
    }
    const filePath = movieFile?.path;
    if (!filePath) return res.status(400).json({ error: 'No file path in payload' });

    res.json({ ok: true });
    await handleArrImport(filePath);
  } catch (err) {
    console.warn('[webhook/radarr]', err.message);
    res.json({ ok: false, error: err.message });
  }
});

export default router;

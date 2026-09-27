import { Router } from 'express';
import db from '../db/index.js';
import { getArrService, arrLink, categoryFor, externalIds } from '../lib/arr.js';
import { plexLink } from '../lib/plex.js';
import { upgradeOptions, requestUpgrades, listUpgrades, dismissUpgrade } from '../lib/upgrades.js';

const router = Router();

// Which integrations are configured, and which kind of library each id is — enough for the
// UI to decide which logo buttons to show without asking about every row.
router.get('/status', (req, res) => {
  let plex = false;
  try { plex = !!db.prepare("SELECT 1 FROM services WHERE type='plex' AND enabled=1 AND token IS NOT NULL").get(); } catch {}
  const categories = Object.fromEntries(db.prepare('SELECT id, category FROM libraries').all().map(l => [l.id, l.category]));
  res.json({ radarr: !!getArrService('radarr'), sonarr: !!getArrService('sonarr'), plex, categories });
});

// Resolved on click rather than per row: the first lookup fetches the app's whole library
// (cached after that), which would be wasteful for rows nobody opens.
router.get('/links/:mediaId', async (req, res) => {
  const mediaId = parseInt(req.params.mediaId, 10);
  const service = req.query.service;
  const info = categoryFor(mediaId);
  if (!info) return res.status(404).json({ error: 'File not found in the library' });
  try {
    if (service === 'plex') return res.json({ url: await plexLink(info.path, await externalIds(mediaId)) });
    return res.json({ url: await arrLink(mediaId) });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

router.post('/upgrade-options', async (req, res) => {
  const ids = (req.body?.mediaIds || []).map(Number).filter(Number.isInteger).slice(0, 500);
  if (!ids.length) return res.status(400).json({ error: 'mediaIds required' });
  try { res.json(await upgradeOptions(ids)); }
  catch (err) { res.status(502).json({ error: err.message }); }
});

router.post('/upgrade', async (req, res) => {
  const { mediaIds = [], radarrProfileId, sonarrProfileId, applyToSeries = false } = req.body || {};
  const ids = mediaIds.map(Number).filter(Number.isInteger).slice(0, 500);
  if (!ids.length) return res.status(400).json({ error: 'mediaIds required' });
  const results = await requestUpgrades(ids, { radarrProfileId, sonarrProfileId, applyToSeries: !!applyToSeries });
  res.json({ results, requested: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length });
});

router.get('/upgrades', (req, res) => {
  res.json(listUpgrades());
});

router.delete('/upgrades/:id', (req, res) => {
  res.json({ ok: dismissUpgrade(req.params.id) });
});

export default router;

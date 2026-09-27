// Sonarr / Radarr API client ("arr" = community shorthand for both)
import { basename, dirname } from 'path';
import db from '../db/index.js';
import { makePathMapper, normalizePath } from './pathmap.js';
import { resolutionClass } from './resolution.js';
import { existsSync } from 'fs';
export { resolutionClass };

async function arrFetch(baseUrl, apiKey, path) {
  const url = `${baseUrl.replace(/\/$/, '')}${path}`;
  const resp = await fetch(url, {
    headers: { 'X-Api-Key': apiKey },
    signal: AbortSignal.timeout(8000)
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} from ${url}`);
  return resp.json();
}

export async function testArrConnection(baseUrl, apiKey) {
  const data = await arrFetch(baseUrl, apiKey, '/api/v3/system/status');
  return { ok: true, appName: data.appName, version: data.version };
}

// Returns array of absolute file paths imported since `sinceISO` (or all recent if null).
export async function getRecentImports(baseUrl, apiKey, sinceISO) {
  const data = await arrFetch(baseUrl, apiKey,
    '/api/v3/history?pageSize=50&sortKey=date&sortDirection=descending'
  );

  const since = sinceISO ? new Date(sinceISO) : new Date(0);

  return (data.records || [])
    .filter(r => r.eventType === 'downloadFolderImported' && new Date(r.date) > since)
    .map(r => r.data?.importedPath)
    .filter(Boolean);
}

// ── Library lookups, links and upgrades ──────────────────────────────────────

export const APP_NAME = { radarr: 'Radarr', sonarr: 'Sonarr' };

export function getArrService(type) {
  try {
    const svc = db.prepare('SELECT * FROM services WHERE type = ? AND enabled = 1 ORDER BY id LIMIT 1').get(type);
    return svc?.url && svc?.api_key ? svc : null;
  } catch {
    return null;
  }
}

export const baseUrl = (svc) => svc.url.replace(/\/+$/, '');

export async function arrRequest(svc, path, { method = 'GET', body, timeout = 20_000 } = {}) {
  const resp = await fetch(`${baseUrl(svc)}${path}`, {
    method,
    headers: { 'X-Api-Key': svc.api_key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout)
  });
  if (!resp.ok) {
    let detail = '';
    try {
      const j = await resp.json();
      detail = Array.isArray(j) ? j.map(e => e.errorMessage).filter(Boolean).join('; ') : (j.message || '');
    } catch { /* body wasn't JSON */ }
    throw new Error(`${APP_NAME[svc.type] || svc.type} returned ${resp.status}${detail ? `: ${detail}` : ''}`);
  }
  return resp.status === 204 ? null : resp.json();
}

// Small TTL cache. The full movie and series lists are several MB, so they're fetched once
// and reused; a lookup that misses forces one refresh (at most once a minute) in case the
// item was added since.
const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  cache.set(key, { value, at: Date.now() });
  return value;
}
function invalidate(key, minAgeMs = 60_000) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < minAgeMs) return false;
  cache.delete(key);
  return true;
}

async function mapperFor(svc) {
  const roots = await cached(`${svc.type}:${svc.id}:roots`, 10 * 60_000,
    () => arrRequest(svc, '/api/v3/rootfolder'));
  return makePathMapper(roots.map(r => r.path));
}

// Translate a path Radarr/Sonarr reported (their mount: /media/Movies/...) to the one MediaMan
// can open (/Media/Movies/...). Every import they reported used to fail with ENOENT for this
// reason. A path that already exists locally is returned untouched.
export async function localPathFor(svc, remotePath) {
  if (!remotePath || existsSync(remotePath)) return remotePath;
  try {
    return (await mapperFor(svc)).toLocal(remotePath) || remotePath;
  } catch {
    return remotePath;
  }
}

export async function findMovie(localPath) {
  const svc = getArrService('radarr');
  if (!svc) return null;
  const mapper = await mapperFor(svc);
  const remote = mapper.toRemote(localPath);
  if (!remote) return { svc, movie: null, reason: 'unmapped' };

  const key = `radarr:${svc.id}:movies`;
  const load = () => cached(key, 10 * 60_000, () => arrRequest(svc, '/api/v3/movie', { timeout: 60_000 }));
  // Match the folder, not just the file: an encode that changed the container renames the
  // file, and Radarr only notices on its next rescan.
  const folder = normalizePath(dirname(remote));
  const match = (list) => list.find(m => m.movieFile?.path === remote)
    || list.find(m => normalizePath(m.path) === folder);

  let movie = match(await load());
  if (!movie && invalidate(key)) movie = match(await load());
  return { svc, movie: movie || null };
}

export async function findEpisode(localPath) {
  const svc = getArrService('sonarr');
  if (!svc) return null;
  const mapper = await mapperFor(svc);
  const remote = mapper.toRemote(localPath);
  if (!remote) return { svc, series: null, episodes: [], reason: 'unmapped' };

  const key = `sonarr:${svc.id}:series`;
  const load = () => cached(key, 10 * 60_000, () => arrRequest(svc, '/api/v3/series', { timeout: 60_000 }));
  const match = (list) => list
    .filter(s => s.path && remote.startsWith(normalizePath(s.path) + '/'))
    .sort((a, b) => b.path.length - a.path.length)[0];

  let series = match(await load());
  if (!series && invalidate(key)) series = match(await load());
  if (!series) return { svc, series: null, episodes: [] };

  const [files, episodes] = await Promise.all([
    arrRequest(svc, `/api/v3/episodefile?seriesId=${series.id}`),
    arrRequest(svc, `/api/v3/episode?seriesId=${series.id}`)
  ]);
  const file = files.find(f => f.path === remote);
  let eps = file ? episodes.filter(e => e.episodeFileId === file.id) : [];
  if (!eps.length) {
    // Renamed since Sonarr last scanned — fall back to the SxxEyy in the filename.
    const m = basename(remote).match(/S(\d{1,2})E(\d{1,3})/i);
    if (m) eps = episodes.filter(e => e.seasonNumber === +m[1] && e.episodeNumber === +m[2]);
  }
  return { svc, series, episodes: eps, file: file || null };
}

// The library a file belongs to decides which app manages it.
export function categoryFor(mediaId) {
  const row = db.prepare(`
    SELECT m.path, m.width, m.height, m.filename, l.category
    FROM media_files m LEFT JOIN libraries l ON l.id = m.library_id
    WHERE m.id = ?`).get(mediaId);
  if (!row) return null;
  const service = row.category === 'tv' ? 'sonarr' : row.category === 'movies' ? 'radarr' : null;
  return { ...row, service };
}

// The TMDB/TVDB id for a file, via Radarr or Sonarr, so Plex can be matched exactly.
export async function externalIds(mediaId) {
  const info = categoryFor(mediaId);
  try {
    if (info?.service === 'radarr') { const r = await findMovie(info.path); return { tmdbId: r?.movie?.tmdbId }; }
    if (info?.service === 'sonarr') { const r = await findEpisode(info.path); return { tvdbId: r?.series?.tvdbId }; }
  } catch { /* Plex falls back to path and name matching */ }
  return {};
}

export async function arrLink(mediaId) {
  const info = categoryFor(mediaId);
  if (!info?.service) throw new Error('This file is not in a Movies or TV library');
  if (info.service === 'radarr') {
    const r = await findMovie(info.path);
    if (!r) throw new Error('Radarr is not set up in Settings → Services');
    if (!r.movie) throw new Error('Radarr does not know this movie');
    return `${baseUrl(r.svc)}/movie/${r.movie.titleSlug}`;
  }
  const r = await findEpisode(info.path);
  if (!r) throw new Error('Sonarr is not set up in Settings → Services');
  if (!r.series) throw new Error('Sonarr does not know this series');
  return `${baseUrl(r.svc)}/series/${r.series.titleSlug}`;
}

// Quality profiles, with the resolution each one aims for, so the UI can suggest the right
// "one step up" target instead of making the user decode profile names.
export async function qualityProfiles(svc) {
  const profiles = await cached(`${svc.type}:${svc.id}:profiles`, 10 * 60_000,
    () => arrRequest(svc, '/api/v3/qualityprofile'));
  return profiles.map(summariseProfile);
}

function summariseProfile(p) {
  let maxResolution = 0, cutoffResolution = null;
  for (const item of p.items || []) {
    const kids = item.items || [];
    const res = item.quality ? item.quality.resolution || 0 : Math.max(0, ...kids.map(k => k.quality?.resolution || 0));
    if (item.allowed) maxResolution = Math.max(maxResolution, res);
    if ((item.quality ? item.quality.id : item.id) === p.cutoff) cutoffResolution = res;
    for (const k of kids) if (k.quality?.id === p.cutoff) cutoffResolution = k.quality.resolution || 0;
  }
  return { id: p.id, name: p.name, maxResolution, cutoffResolution, upgradeAllowed: p.upgradeAllowed !== false };
}

// One step up from what the file is now: anything below 1080p aims for 1080p, 1080p aims for 4K.
export function targetResolution(width, height) {
  return resolutionClass(width, height) < 1080 ? 1080 : 2160;
}

// Prefer a profile that stops exactly at the target ("HD-1080p") over a broader one that
// merely allows it ("HD - 720p/1080p/2160p"), so an upgrade to 1080p doesn't drift to 4K.
export function pickProfile(profiles, target) {
  const aimsAt = profiles.filter(p => p.cutoffResolution === target);
  return aimsAt.find(p => p.maxResolution === target)
    || aimsAt[0]
    || profiles.filter(p => p.maxResolution >= target).sort((a, b) => a.maxResolution - b.maxResolution)[0]
    || null;
}

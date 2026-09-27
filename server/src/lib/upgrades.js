import { randomUUID } from 'crypto';
import { basename } from 'path';
import db from '../db/index.js';
import {
  APP_NAME, getArrService, arrRequest, findMovie, findEpisode, categoryFor,
  qualityProfiles, targetResolution, pickProfile, resolutionClass
} from './arr.js';
import { makePathMapper } from './pathmap.js';
import { refreshMediaRow } from './media-row.js';
import { findConflictingJob } from './job-guard.js';

// "Upgrade" asks Radarr/Sonarr for a better copy of a file. Searching alone isn't enough:
// they only grab what the item's quality profile allows, so a movie on "HD-720p" would search
// and silently find nothing. So an upgrade first moves the item to the target profile (and
// makes sure it's monitored), then triggers a search — and then tracks what actually happens,
// because a search can find nothing, and a download takes hours.
//
// Lifecycle: searching → downloading → completed
//                      ↘ waiting (nothing yet; the app keeps looking) → downloading …
//                      ↘ failed
// A waiting request is re-checked every 15 minutes for two weeks, since the app will grab a
// release on its own the moment one appears.

db.exec(`
  CREATE TABLE IF NOT EXISTS upgrade_requests (
    id TEXT PRIMARY KEY,
    media_id INTEGER NOT NULL,
    service TEXT NOT NULL,
    title TEXT,
    arr_movie_id INTEGER,
    arr_series_id INTEGER,
    arr_episode_ids TEXT,
    from_height INTEGER,
    target_profile_id INTEGER,
    target_profile_name TEXT,
    previous_profile_name TEXT,
    command_id INTEGER,
    status TEXT NOT NULL,
    progress REAL,
    message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    checked_at DATETIME
  );
  CREATE INDEX IF NOT EXISTS idx_upgrade_media ON upgrade_requests(media_id, status);
`);

export const ACTIVE_UPGRADE = ['searching', 'downloading'];
const OPEN_UPGRADE = [...ACTIVE_UPGRADE, 'waiting'];

let notify = () => {};
export function setUpgradeNotifier(fn) { notify = fn; }

export function activeUpgradeFor(mediaId) {
  return db.prepare(`SELECT * FROM upgrade_requests WHERE media_id = ? AND status IN (${OPEN_UPGRADE.map(() => '?').join(',')})
    ORDER BY created_at DESC LIMIT 1`).get(mediaId, ...OPEN_UPGRADE) || null;
}

export function listUpgrades({ days = 14 } = {}) {
  return db.prepare(`SELECT * FROM upgrade_requests
    WHERE status IN (${OPEN_UPGRADE.map(() => '?').join(',')}) OR updated_at > datetime('now', ?)
    ORDER BY created_at DESC LIMIT 500`).all(...OPEN_UPGRADE, `-${days} days`);
}

// Everything the upgrade dialog needs for a set of files: which app owns each, whether it was
// found there, its current profile, and a suggested target profile per app.
export async function upgradeOptions(mediaIds) {
  const items = [];
  for (const mediaId of mediaIds) {
    const info = categoryFor(mediaId);
    const base = { mediaId, filename: info?.filename, width: info?.width || null, height: info?.height || null,
      resolution: info ? resolutionClass(info.width, info.height) : null, service: info?.service || null };
    if (!info?.service) { items.push({ ...base, error: 'Not in a Movies or TV library' }); continue; }
    try {
      if (info.service === 'radarr') {
        const r = await findMovie(info.path);
        if (!r) { items.push({ ...base, error: 'Radarr is not set up' }); continue; }
        if (!r.movie) { items.push({ ...base, error: 'Radarr does not know this movie' }); continue; }
        items.push({ ...base, title: `${r.movie.title} (${r.movie.year})`, currentProfileId: r.movie.qualityProfileId });
      } else {
        const r = await findEpisode(info.path);
        if (!r) { items.push({ ...base, error: 'Sonarr is not set up' }); continue; }
        if (!r.series) { items.push({ ...base, error: 'Sonarr does not know this series' }); continue; }
        if (!r.episodes.length) { items.push({ ...base, error: `Sonarr knows ${r.series.title} but not this episode` }); continue; }
        const ep = r.episodes[0];
        items.push({
          ...base,
          title: `${r.series.title} S${String(ep.seasonNumber).padStart(2, '0')}E${String(ep.episodeNumber).padStart(2, '0')}`,
          seriesId: r.series.id, seriesTitle: r.series.title, currentProfileId: r.series.qualityProfileId
        });
      }
      const open = activeUpgradeFor(mediaId);
      if (open) items[items.length - 1].pending = { status: open.status, target: open.target_profile_name };
    } catch (err) {
      items.push({ ...base, error: err.message });
    }
  }

  const services = {};
  for (const type of ['radarr', 'sonarr']) {
    const mine = items.filter(i => i.service === type && !i.error);
    if (!mine.length) continue;
    const profiles = await qualityProfiles(getArrService(type));
    const target = Math.max(...mine.map(i => targetResolution(i.width, i.height)));
    services[type] = {
      name: APP_NAME[type],
      profiles,
      suggestedProfileId: pickProfile(profiles, target)?.id ?? null,
      targetResolution: target
    };
    const names = Object.fromEntries(profiles.map(p => [p.id, p.name]));
    for (const i of mine) i.currentProfileName = names[i.currentProfileId] || null;
  }
  return { items, services };
}

// Kick off upgrades. Sonarr sets quality per *series*, so moving an episode to a new profile
// moves the whole show; that only happens with applyToSeries, otherwise those episodes are
// refused with an explanation rather than silently changing a series-wide setting.
export async function requestUpgrades(mediaIds, { radarrProfileId, sonarrProfileId, applyToSeries = false } = {}) {
  const results = [];
  const seriesDone = new Map();   // seriesId → profile applied, so a series is only PUT once
  for (const mediaId of mediaIds) {
    try {
      results.push({ mediaId, ok: true, request: await requestOne(mediaId, { radarrProfileId, sonarrProfileId, applyToSeries, seriesDone }) });
    } catch (err) {
      results.push({ mediaId, ok: false, error: err.message });
    }
  }
  return results;
}

async function requestOne(mediaId, { radarrProfileId, sonarrProfileId, applyToSeries, seriesDone }) {
  const info = categoryFor(mediaId);
  if (!info?.service) throw new Error('Not in a Movies or TV library');

  const clash = findConflictingJob(info.path, mediaId);
  if (clash && clash.type !== 'upgrade') {
    throw new Error(`A ${clash.type} job is ${clash.status === 'active' ? 'running' : 'queued'} for this file — wait for it to finish first`);
  }
  if (activeUpgradeFor(mediaId)) throw new Error('An upgrade is already in progress for this file');

  const svc = getArrService(info.service);
  if (!svc) throw new Error(`${APP_NAME[info.service]} is not set up in Settings → Services`);
  const profiles = await qualityProfiles(svc);
  const profileId = Number(info.service === 'radarr' ? radarrProfileId : sonarrProfileId);
  const profile = profiles.find(p => p.id === profileId);
  if (!profile) throw new Error(`Choose a ${APP_NAME[info.service]} quality profile`);
  const nameOf = (id) => profiles.find(p => p.id === id)?.name || null;

  const row = {
    id: randomUUID(), media_id: mediaId, service: info.service, from_height: resolutionClass(info.width, info.height),
    target_profile_id: profile.id, target_profile_name: profile.name, status: 'searching', progress: null
  };

  if (info.service === 'radarr') {
    const r = await findMovie(info.path);
    if (!r?.movie) throw new Error('Radarr does not know this movie');
    // Re-read: the cached list may be minutes old, and PUT replaces the whole record.
    const movie = await arrRequest(svc, `/api/v3/movie/${r.movie.id}`);
    row.previous_profile_name = nameOf(movie.qualityProfileId);
    if (movie.qualityProfileId !== profile.id || !movie.monitored) {
      await arrRequest(svc, `/api/v3/movie/${movie.id}`, { method: 'PUT', body: { ...movie, qualityProfileId: profile.id, monitored: true } });
    }
    const cmd = await arrRequest(svc, '/api/v3/command', { method: 'POST', body: { name: 'MoviesSearch', movieIds: [movie.id] } });
    Object.assign(row, { title: `${movie.title} (${movie.year})`, arr_movie_id: movie.id, command_id: cmd.id,
      message: `Asked Radarr to search for ${profile.name}` });
  } else {
    const r = await findEpisode(info.path);
    if (!r?.series) throw new Error('Sonarr does not know this series');
    if (!r.episodes.length) throw new Error(`Sonarr knows ${r.series.title} but not this episode`);
    const series = await arrRequest(svc, `/api/v3/series/${r.series.id}`);
    row.previous_profile_name = nameOf(series.qualityProfileId);
    if (series.qualityProfileId !== profile.id && seriesDone.get(series.id) !== profile.id) {
      if (!applyToSeries) {
        throw new Error(`${series.title} is on "${nameOf(series.qualityProfileId)}". Sonarr sets quality per series, so upgrading needs the whole series moved to "${profile.name}"`);
      }
      await arrRequest(svc, `/api/v3/series/${series.id}`, { method: 'PUT', body: { ...series, qualityProfileId: profile.id } });
    }
    seriesDone.set(series.id, profile.id);
    const episodeIds = r.episodes.map(e => e.id);
    await arrRequest(svc, '/api/v3/episode/monitor', { method: 'PUT', body: { episodeIds, monitored: true } });
    const cmd = await arrRequest(svc, '/api/v3/command', { method: 'POST', body: { name: 'EpisodeSearch', episodeIds } });
    const ep = r.episodes[0];
    Object.assign(row, {
      title: `${series.title} S${String(ep.seasonNumber).padStart(2, '0')}E${String(ep.episodeNumber).padStart(2, '0')}`,
      arr_series_id: series.id, arr_episode_ids: JSON.stringify(episodeIds), command_id: cmd.id,
      message: `Asked Sonarr to search for ${profile.name}`
    });
  }

  db.prepare(`INSERT INTO upgrade_requests (id, media_id, service, title, arr_movie_id, arr_series_id, arr_episode_ids,
      from_height, target_profile_id, target_profile_name, previous_profile_name, command_id, status, progress, message)
    VALUES (@id, @media_id, @service, @title, @arr_movie_id, @arr_series_id, @arr_episode_ids,
      @from_height, @target_profile_id, @target_profile_name, @previous_profile_name, @command_id, @status, @progress, @message)`)
    .run({ arr_movie_id: null, arr_series_id: null, arr_episode_ids: null, ...row });
  notify({ mediaId, status: row.status });
  return db.prepare('SELECT * FROM upgrade_requests WHERE id = ?').get(row.id);
}

export function dismissUpgrade(id) {
  const r = db.prepare("UPDATE upgrade_requests SET status = 'dismissed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
  return r.changes > 0;
}

// ── Tracking ─────────────────────────────────────────────────────────────────

function update(req, fields) {
  const next = { ...req, ...fields };
  db.prepare(`UPDATE upgrade_requests SET status = ?, progress = ?, message = ?, checked_at = CURRENT_TIMESTAMP,
      updated_at = CASE WHEN status != ? OR IFNULL(message,'') != IFNULL(?,'') OR IFNULL(progress,-1) != IFNULL(?,-1)
                        THEN CURRENT_TIMESTAMP ELSE updated_at END
    WHERE id = ?`).run(next.status, next.progress ?? null, next.message ?? null,
      next.status, next.message ?? null, next.progress ?? null, req.id);
  if (next.status !== req.status || next.progress !== req.progress) notify({ mediaId: req.media_id, status: next.status });
}

const ageMinutes = (sqliteTs) => (Date.now() - new Date(sqliteTs.replace(' ', 'T') + 'Z').getTime()) / 60_000;

async function checkOne(req) {
  const svc = getArrService(req.service);
  if (!svc) return update(req, { status: 'failed', message: `${APP_NAME[req.service]} is no longer set up` });
  const app = APP_NAME[req.service];
  const since = new Date(req.created_at.replace(' ', 'T') + 'Z').getTime();

  // 1. Is the search still running?
  if (req.status === 'searching' && req.command_id) {
    const cmd = await arrRequest(svc, `/api/v3/command/${req.command_id}`).catch(() => null);
    if (cmd && ['queued', 'started'].includes(cmd.status)) {
      if (ageMinutes(req.created_at) > 30) return update(req, { status: 'failed', message: `${app}'s search didn't finish within 30 minutes` });
      return update(req, {});
    }
    if (cmd && ['failed', 'aborted', 'cancelled', 'orphaned'].includes(cmd.status)) {
      return update(req, { status: 'failed', message: `${app}'s search ${cmd.status}${cmd.message ? `: ${cmd.message}` : ''}` });
    }
  }

  // 2. Downloading right now?
  const queuePath = req.service === 'radarr'
    ? `/api/v3/queue/details?movieId=${req.arr_movie_id}`
    : `/api/v3/queue/details?${JSON.parse(req.arr_episode_ids || '[]').map(id => `episodeIds=${id}`).join('&')}`;
  const queue = await arrRequest(svc, queuePath).catch(() => []);
  const item = (queue || [])[0];
  if (item) {
    const size = item.size || 0, left = item.sizeleft ?? size;
    const progress = size ? Math.round(1000 * (1 - left / size)) / 10 : null;
    const quality = item.quality?.quality?.name;
    const blocked = item.trackedDownloadState === 'importBlocked' || item.trackedDownloadStatus === 'warning';
    const why = (item.statusMessages || []).flatMap(m => m.messages || []).join('; ');
    const message = blocked && why
      ? `${app} can't import it yet: ${why}`
      : item.trackedDownloadState === 'importPending' || item.trackedDownloadState === 'importing'
        ? `Downloaded${quality ? ` ${quality}` : ''} — ${app} is importing it`
        : `Downloading${quality ? ` ${quality}` : ''}${progress != null ? ` — ${progress}%` : ''}`;
    return update(req, { status: 'downloading', progress, message });
  }

  // 3. Not in the queue: look at what happened since the request.
  const events = req.service === 'radarr'
    ? await arrRequest(svc, `/api/v3/history/movie?movieId=${req.arr_movie_id}`).catch(() => [])
    : (await Promise.all(JSON.parse(req.arr_episode_ids || '[]').map(id =>
        arrRequest(svc, `/api/v3/history?episodeId=${id}&pageSize=30&sortKey=date&sortDirection=descending`)
          .then(r => r.records || []).catch(() => [])))).flat();
  const recent = (events || []).filter(e => new Date(e.date).getTime() >= since - 60_000)
    .sort((a, b) => new Date(b.date) - new Date(a.date));
  const latest = (type) => recent.find(e => e.eventType === type);

  const imported = latest('downloadFolderImported');
  if (imported) return finishImport(req, svc, imported);
  const failed = latest('downloadFailed');
  if (failed && (!latest('grabbed') || new Date(failed.date) >= new Date(latest('grabbed').date))) {
    return update(req, { status: 'waiting', progress: null,
      message: `The download failed${failed.data?.message ? ` (${failed.data.message})` : ''}. ${app} will try another release when one turns up.` });
  }
  if (latest('grabbed')) {
    return update(req, { status: 'downloading', progress: null, message: `${app} grabbed ${latest('grabbed').quality?.quality?.name || 'a release'} — waiting for the download to start` });
  }

  // 4. Search finished and nothing was grabbed.
  if (req.status === 'searching') {
    return update(req, { status: 'waiting', progress: null,
      message: `No ${req.target_profile_name} release found yet. ${app} will keep watching and grab one automatically when it appears.` });
  }
  if (req.status === 'waiting' && ageMinutes(req.created_at) > 14 * 24 * 60) {
    return update(req, { status: 'not_found', message: `Nothing matching ${req.target_profile_name} turned up in two weeks. ${app} is still watching; MediaMan has stopped tracking it.` });
  }
  return update(req, {});
}

// The new file is in place: point the library row at it and re-probe, so the library shows the
// new resolution straight away (Radarr/Sonarr's own import webhooks use their paths, which
// MediaMan can't open).
async function finishImport(req, svc, event) {
  let remotePath = event.data?.importedPath || null;
  try {
    if (req.service === 'radarr') {
      const movie = await arrRequest(svc, `/api/v3/movie/${req.arr_movie_id}`);
      remotePath = movie.movieFile?.path || remotePath;
    } else {
      const ep = await arrRequest(svc, `/api/v3/episode/${JSON.parse(req.arr_episode_ids)[0]}`);
      if (ep.episodeFileId) remotePath = (await arrRequest(svc, `/api/v3/episodefile/${ep.episodeFileId}`)).path || remotePath;
    }
  } catch { /* fall back to the history event's path */ }

  const roots = await arrRequest(svc, '/api/v3/rootfolder').catch(() => []);
  const local = remotePath && makePathMapper(roots.map(r => r.path)).toLocal(remotePath);
  const quality = event.quality?.quality?.name;
  if (!local) {
    return update(req, { status: 'completed', progress: 100, message: `Upgraded${quality ? ` to ${quality}` : ''}. Rescan the library to see the new file.` });
  }
  const probed = await refreshMediaRow(req.media_id, local);
  const res = probed?.height ? `${probed.height}p` : null;
  return update(req, { status: 'completed', progress: 100,
    message: `Upgraded${quality ? ` to ${quality}` : res ? ` to ${res}` : ''} — ${basename(local)}` });
}

let running = false;
export async function pollUpgrades() {
  if (running) return;
  running = true;
  try {
    const open = db.prepare(`SELECT * FROM upgrade_requests WHERE status IN (${OPEN_UPGRADE.map(() => '?').join(',')})`).all(...OPEN_UPGRADE);
    for (const req of open) {
      // Waiting requests only need an occasional look.
      if (req.status === 'waiting' && req.checked_at && ageMinutes(req.checked_at) < 15) continue;
      try { await checkOne(req); }
      catch (err) { console.warn(`[upgrade] check failed for ${req.title}:`, err.message); }
    }
  } finally {
    running = false;
  }
}

export function startUpgradeTracker(intervalMs = 30_000) {
  const timer = setInterval(() => pollUpgrades().catch(() => {}), intervalMs);
  timer.unref?.();
  pollUpgrades().catch(() => {});
  return timer;
}

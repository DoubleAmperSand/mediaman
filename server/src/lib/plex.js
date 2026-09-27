import { dirname } from 'path';
import db from '../db/index.js';

function getPlexInstances() {
  try {
    return db.prepare("SELECT url, token FROM services WHERE type='plex' AND enabled=1").all();
  } catch {
    return [];
  }
}

async function findSection(url, token, filePath) {
  const res = await fetch(`${url}/library/sections?X-Plex-Token=${token}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8_000)
  });
  if (!res.ok) throw new Error(`Plex sections returned ${res.status}`);
  const data = await res.json();
  const sections = data.MediaContainer?.Directory || [];
  for (const section of sections) {
    if ((section.Location || []).some(loc => filePath.startsWith(loc.path))) {
      return section.key;
    }
  }
  return null;
}

async function notifyOnePlex(rawUrl, token, filePath) {
  const url = rawUrl.replace(/\/$/, '');
  try {
    const sectionKey = await findSection(url, token, filePath);
    if (!sectionKey) {
      console.log(`Plex (${url}): no section found for ${filePath} — skipping`);
      return;
    }
    const dir = encodeURIComponent(dirname(filePath));
    await fetch(`${url}/library/sections/${sectionKey}/refresh?path=${dir}&X-Plex-Token=${token}`, {
      method: 'PUT', signal: AbortSignal.timeout(8_000)
    });
    console.log(`Plex (${url}): refreshed section ${sectionKey} for ${filePath}`);
  } catch (err) {
    console.warn(`Plex notify failed for ${url} (non-fatal):`, err.message);
  }
}

export async function notifyPlex(filePath) {
  const instances = getPlexInstances();
  if (!instances.length) return;
  await Promise.all(instances.map(({ url, token }) => notifyOnePlex(url, token, filePath)));
}

export async function testPlexConnection(url, token) {
  const cleanUrl = url?.replace(/\/$/, '');
  const res = await fetch(`${cleanUrl}/library/sections?X-Plex-Token=${token}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8_000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const sections = (data.MediaContainer?.Directory || []).map(s => ({
    key: s.key,
    title: s.title,
    type: s.type,
    locations: (s.Location || []).map(l => l.path)
  }));
  return { ok: true, serverName: data.MediaContainer?.title1, sections };
}

// ── "Open in Plex" ───────────────────────────────────────────────────────────
// Finds the Plex item for a library file and returns a link to it. Plex, like Radarr and
// Sonarr, sees the share under its own mount point, so paths are translated first. Movie
// sections are indexed in one request (a few MB, cached); TV sections are too large to fetch
// every episode, so the show is found by its folder name and only that show's episodes are
// fetched.

const plexCache = new Map();
async function plexCached(key, ttlMs, fn) {
  const hit = plexCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  plexCache.set(key, { value, at: Date.now() });
  return value;
}

async function plexGet(inst, path, timeout = 30_000) {
  const res = await fetch(`${inst.url.replace(/\/$/, '')}${path}`, {
    headers: { Accept: 'application/json', 'X-Plex-Token': inst.token },
    signal: AbortSignal.timeout(timeout)
  });
  if (!res.ok) throw new Error(`Plex returned ${res.status}`);
  return (await res.json()).MediaContainer || {};
}

const simplify = (s) => (s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');

// ids: { tmdbId, tvdbId } from Radarr/Sonarr when known. Matching on them is exact, and it
// is the only way to find shows whose folder name differs from Plex's title ("Mayday" is
// "Air Crash Investigation" in Plex).
const hasGuid = (item, scheme, id) => id != null && (item.Guid || []).some(g => g.id === `${scheme}://${id}`);

export async function plexLink(localPath, ids = {}) {
  const inst = getPlexInstances()[0];
  if (!inst) throw new Error('Plex is not set up in Settings → Services');
  const tag = inst.url;

  const [identity, sections] = await Promise.all([
    plexCached(`${tag}:identity`, 60 * 60_000, () => plexGet(inst, '/identity', 8_000)),
    plexCached(`${tag}:sections`, 10 * 60_000, () => plexGet(inst, '/library/sections', 8_000))
  ]);
  const dirs = sections.Directory || [];
  const { makePathMapper } = await import('./pathmap.js');

  for (const section of dirs.filter(s => s.type === 'movie' || s.type === 'show')) {
    const locations = (section.Location || []).map(l => l.path);
    const remote = makePathMapper(locations).toRemote(localPath);
    if (!remote) continue;

    let ratingKey = null;
    if (section.type === 'movie') {
      const index = await plexCached(`${tag}:movies:${section.key}`, 15 * 60_000, async () => {
        const c = await plexGet(inst, `/library/sections/${section.key}/all?type=1&includeGuids=1`, 60_000);
        const byFile = new Map(), byFolder = new Map();
        for (const m of c.Metadata || []) {
          for (const media of m.Media || []) for (const part of media.Part || []) {
            byFile.set(part.file, m.ratingKey);
            byFolder.set(dirname(part.file), m.ratingKey);
          }
        }
        return { byFile, byFolder, items: c.Metadata || [] };
      });
      // Folder fallback covers a file renamed since Plex last scanned (e.g. .mp4 → .mkv).
      ratingKey = index.byFile.get(remote) || index.byFolder.get(dirname(remote))
        || index.items.find(m => hasGuid(m, 'tmdb', ids.tmdbId))?.ratingKey || null;
    } else {
      const root = locations.map(l => l.replace(/\/+$/, '')).find(l => remote.startsWith(l + '/'));
      const showFolder = root && remote.slice(root.length + 1).split('/')[0];
      if (!showFolder) continue;
      const shows = await plexCached(`${tag}:shows:${section.key}`, 15 * 60_000,
        async () => (await plexGet(inst, `/library/sections/${section.key}/all?type=2&includeGuids=1`, 60_000)).Metadata || []);
      const want = simplify(showFolder);
      const byId = shows.filter(s => hasGuid(s, 'tvdb', ids.tvdbId));
      const candidates = byId.length ? byId : shows.filter(s =>
        [s.title, s.originalTitle, `${s.title} (${s.year})`, s.titleSort].some(t => t && simplify(t) === want));
      for (const show of candidates) {
        const leaves = await plexCached(`${tag}:leaves:${show.ratingKey}`, 15 * 60_000,
          async () => (await plexGet(inst, `/library/metadata/${show.ratingKey}/allLeaves`)).Metadata || []);
        const ep = leaves.find(e => (e.Media || []).some(m => (m.Part || []).some(p => p.file === remote)));
        ratingKey = ep?.ratingKey || null;
        if (ratingKey) break;
      }
      // Episode not in Plex yet (just imported, or renamed) — the show page is the next best thing.
      if (!ratingKey && candidates[0]) ratingKey = candidates[0].ratingKey;
    }

    if (ratingKey) {
      const key = encodeURIComponent(`/library/metadata/${ratingKey}`);
      return `https://app.plex.tv/desktop/#!/server/${identity.machineIdentifier}/details?key=${key}`;
    }
  }
  throw new Error('Plex does not have this file yet');
}

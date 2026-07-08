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

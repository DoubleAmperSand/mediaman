import { useCallback, useEffect, useState } from 'react';
import socket from '../lib/socket.js';
import { arr as arrApi } from '../lib/api.js';

// Which of Radarr / Sonarr / Plex are configured, and each library's kind. Fetched once per
// page load and shared by every row that renders a logo button.
let statusPromise = null;
export function useIntegrations() {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    if (!statusPromise) statusPromise = arrApi.status().catch(() => { statusPromise = null; return null; });
    let alive = true;
    statusPromise.then(s => { if (alive) setStatus(s); });
    return () => { alive = false; };
  }, []);
  return status;
}

// Radarr/Sonarr manage a file according to the library it lives in.
export function appFor(status, row) {
  const category = status?.categories?.[row?.library_id];
  if (category === 'movies' && status.radarr) return 'radarr';
  if (category === 'tv' && status.sonarr) return 'sonarr';
  return null;
}

// Upgrade requests keyed by media id — the most recent open one, else the most recent overall.
// Refreshed when the server reports a change and every minute as a fallback.
const OPEN = new Set(['searching', 'downloading', 'waiting']);
export function useUpgrades() {
  const [byMedia, setByMedia] = useState(() => new Map());

  const refresh = useCallback(async () => {
    try {
      const list = await arrApi.upgrades();
      const next = new Map();
      for (const u of list) {
        if (u.status === 'dismissed') continue;
        const have = next.get(u.media_id);
        if (!have || (OPEN.has(u.status) && !OPEN.has(have.status))) next.set(u.media_id, u);
      }
      setByMedia(next);
    } catch { /* keep what we have */ }
  }, []);

  useEffect(() => {
    let timer = null;
    const schedule = () => { if (!timer) timer = setTimeout(() => { timer = null; refresh(); }, 500); };
    refresh();
    socket.on('upgrade:update', schedule);
    socket.on('connect', schedule);
    const poll = setInterval(refresh, 60_000);
    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      socket.off('upgrade:update', schedule);
      socket.off('connect', schedule);
    };
  }, [refresh]);

  return { upgrades: byMedia, refresh };
}

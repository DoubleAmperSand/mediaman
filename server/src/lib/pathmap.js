import { basename } from 'path';
import db from '../db/index.js';

// Radarr, Sonarr and Plex each see the media share under their own mount point — here they all
// say /media/Movies while MediaMan's libraries are /Media/Movies. Pair each of their root
// folders with a MediaMan library so paths can be translated both ways without asking the user
// to configure a mapping: an exact match ignoring case wins, otherwise the same final folder
// name (/movies ↔ /Media/Movies).

const norm = (p) => (p || '').replace(/\/+$/, '');

export function makePathMapper(remoteRoots) {
  const libs = db.prepare('SELECT path FROM libraries').all().map(l => norm(l.path));
  const pairs = [];
  for (const raw of remoteRoots) {
    const remote = norm(raw);
    if (!remote) continue;
    const exact = libs.find(l => l.toLowerCase() === remote.toLowerCase());
    const byName = exact ? null : libs.find(l => basename(l).toLowerCase() === basename(remote).toLowerCase());
    const local = exact || byName;
    if (local) pairs.push({ local, remote, exact: !!exact });
  }
  // Exact pairs first, then longest prefix, so the most specific root always wins.
  pairs.sort((a, b) => (b.exact - a.exact) || (b.remote.length - a.remote.length));

  function swap(path, from, to) {
    const p = norm(path);
    for (const pair of pairs) {
      const f = pair[from];
      if (p === f || p.startsWith(f + '/')) return pair[to] + p.slice(f.length);
    }
    return null;
  }

  return {
    pairs,
    toRemote: (localPath) => swap(localPath, 'local', 'remote'),
    toLocal: (remotePath) => swap(remotePath, 'remote', 'local'),
  };
}

export { norm as normalizePath };

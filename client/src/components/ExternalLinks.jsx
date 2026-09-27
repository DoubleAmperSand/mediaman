import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { arr as arrApi } from '../lib/api.js';
import { appFor } from '../hooks/useIntegrations.js';
import { RadarrIcon, SonarrIcon, PlexIcon } from './ServiceIcons.jsx';
import { cn } from '../lib/utils.js';

const APPS = {
  radarr: { name: 'Radarr', Icon: RadarrIcon },
  sonarr: { name: 'Sonarr', Icon: SonarrIcon },
  plex:   { name: 'Plex',   Icon: PlexIcon },
};

// "Open in Radarr/Sonarr" (whichever manages this file's library) and "Open in Plex", as logo
// buttons. The target URL is looked up on click: the tab is opened synchronously inside the
// click so popup blockers allow it, then pointed at the page once the lookup returns.
export default function ExternalLinks({ row, status, size = 15 }) {
  const app = appFor(status, row);
  const services = [app, status?.plex ? 'plex' : null].filter(Boolean);
  if (!services.length) return null;
  return (
    <div className="flex items-center gap-0.5" onClick={e => e.stopPropagation()}>
      {services.map(s => <LinkButton key={s} service={s} mediaId={row.id} size={size} />)}
    </div>
  );
}

function LinkButton({ service, mediaId, size }) {
  const { name, Icon } = APPS[service];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function open() {
    if (busy) return;
    const tab = window.open('about:blank', '_blank');
    setBusy(true);
    setError('');
    try {
      const { url } = await arrApi.link(mediaId, service);
      if (tab && !tab.closed) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        window.open(url, '_blank', 'noopener');
      }
    } catch (err) {
      tab?.close();
      setError(err.response?.data?.error || `Couldn't reach ${name}`);
      setTimeout(() => setError(''), 5000);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="relative inline-flex">
      <button
        onClick={open}
        title={error || `Open in ${name}`}
        aria-label={`Open in ${name}`}
        className={cn(
          'p-1.5 rounded transition-all',
          error ? 'bg-red-500/15 ring-1 ring-red-500/40' : 'hover:bg-surface-700 opacity-80 hover:opacity-100'
        )}
      >
        {busy ? <Loader2 size={size} className="animate-spin text-text-muted" /> : <Icon size={size} />}
      </button>
      {error && (
        <span className="absolute right-0 top-full mt-1 z-30 w-56 rounded-md border border-red-500/30 bg-surface-900 px-2 py-1.5 text-[11px] leading-snug text-red-300 shadow-xl">
          {error}
        </span>
      )}
    </span>
  );
}

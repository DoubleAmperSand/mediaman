import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, Info, Rocket, X } from 'lucide-react';
import { libraries as librariesApi, services as servicesApi, workers as workersApi } from '../lib/api.js';
import { cn } from '../lib/utils.js';

const DISMISS_KEY = 'mm_getting_started_dismissed';

function readDismissed() {
  try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
}

// First-run checklist on the Dashboard. Every step ticks itself off from the server's real
// state, so it doubles as "what's left to set up" for anyone installing MediaMan fresh. It
// disappears once the required steps are done, or when dismissed.
export default function GettingStarted({ stats, health }) {
  const [state, setState] = useState(null);
  const [dismissed, setDismissed] = useState(readDismissed);

  useEffect(() => {
    if (dismissed) return;
    Promise.all([
      librariesApi.list().catch(() => []),
      servicesApi.list().catch(() => []),
      workersApi.list().catch(() => [])
    ]).then(([libs, svcs, wkrs]) => setState({
      libraries: Array.isArray(libs) ? libs : (libs?.data || []),
      services:  Array.isArray(svcs) ? svcs : (svcs?.data || []),
      workers:   Array.isArray(wkrs) ? wkrs : (wkrs?.data || [])
    }));
  }, [dismissed]);

  if (dismissed || !state) return null;

  const gpu = health?.checks?.gpu;
  const hasLibrary = state.libraries.length > 0;
  const scanned = (stats?.total_files || 0) > 0;
  const steps = [
    {
      done: hasLibrary,
      title: 'Add a library',
      body: 'Point MediaMan at a folder of movies or TV shows. Your media share is mounted at /Media inside the container: browse to it and pick a folder such as /Media/Movies.',
      to: '/settings/libraries', action: 'Add library', required: true
    },
    {
      done: scanned,
      title: 'Scan it',
      body: 'MediaMan reads every file (codec, size, audio and subtitle tracks). The first scan of a large library can take a while; you can use the app while it runs.',
      to: '/settings/libraries', action: 'Scan', required: true, disabled: !hasLibrary
    },
    {
      done: !!gpu?.ok, info: gpu && !gpu.ok,
      title: gpu?.ok ? 'NVIDIA GPU found: hardware encoding is on' : 'GPU encoding (optional)',
      body: gpu?.ok
        ? 'Encodes run on the GPU with NVENC.'
        : 'No NVIDIA GPU is visible, so encodes will use the CPU (works, but much slower). To use an NVIDIA card on Unraid, install the Nvidia Driver plugin, then edit this container and add --runtime=nvidia to Extra Parameters. With Docker elsewhere, start it with --gpus all.'
    },
    {
      done: state.services.length > 0,
      title: 'Connect Radarr, Sonarr or Plex (optional)',
      body: 'Lets MediaMan pick up new downloads, request better copies, and open items in those apps.',
      to: '/settings/services', action: 'Connect'
    },
    {
      done: state.workers.length > 0,
      title: 'Add a worker (optional)',
      body: 'Other machines can share the encoding. Install the MediaMan Worker on them and pair it from the Workers page; it picks up everything else from this server.',
      to: '/workers', action: 'Workers'
    }
  ];

  const required = steps.filter(s => s.required);
  if (required.every(s => s.done)) return null;

  function dismiss() {
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch { /* still hide for this visit */ }
    setDismissed(true);
  }

  return (
    <section className="rounded-2xl border border-indigo-500/30 bg-indigo-500/5 p-5">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-indigo-500/20 flex items-center justify-center flex-shrink-0">
          <Rocket size={17} className="text-indigo-300" />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-text-primary font-semibold">Getting started</h2>
          <p className="text-text-muted text-xs mt-0.5">
            {required.filter(s => s.done).length} of {required.length} required steps done. Each one ticks off by itself.
          </p>
        </div>
        <button onClick={dismiss} className="p-1 text-text-muted hover:text-text-primary" aria-label="Hide getting started">
          <X size={15} />
        </button>
      </div>

      <ol className="mt-4 space-y-3">
        {steps.map(step => {
          const Icon = step.done ? CheckCircle2 : step.info ? Info : Circle;
          return (
            <li key={step.title} className="flex items-start gap-3">
              <Icon size={16} className={cn('mt-0.5 flex-shrink-0', step.done ? 'text-green-400' : step.info ? 'text-amber-300' : 'text-text-muted')} />
              <div className="flex-1 min-w-0">
                <p className={cn('text-sm font-medium', step.done ? 'text-text-secondary' : 'text-text-primary')}>{step.title}</p>
                {!step.done && <p className="text-text-muted text-xs mt-0.5 leading-relaxed">{step.body}</p>}
              </div>
              {!step.done && step.to && (
                <Link
                  to={step.to}
                  className={cn(
                    'flex-shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
                    step.disabled ? 'pointer-events-none opacity-40 bg-surface-700 text-text-muted'
                      : step.required ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                      : 'bg-surface-700 hover:bg-surface-600 text-text-secondary'
                  )}
                >
                  {step.action}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

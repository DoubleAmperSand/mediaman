import { useState } from 'react';
import { AlertTriangle, XCircle, Info, ChevronRight, Loader2, CheckCircle2, RotateCcw } from 'lucide-react';
import { jobs as jobsApi } from '../lib/api.js';
import { cn } from '../lib/utils.js';

const TONE = {
  error:   { box: 'bg-red-500/10 border-red-500/25',     title: 'text-red-300',   icon: XCircle },
  warning: { box: 'bg-amber-500/10 border-amber-500/25', title: 'text-amber-300', icon: AlertTriangle },
  info:    { box: 'bg-surface-700/60 border-border',     title: 'text-text-secondary', icon: Info },
};

// What MediaMan can do for the user straight from the error. Each returns a short
// confirmation to show once the follow-up job is queued.
const ACTIONS = {
  'remove-audio': async (a) => {
    await jobsApi.trackRemove({ mediaId: a.mediaId, audioIndices: [a.audioIndex], subtitleIndices: [] });
    return 'Track removal queued — retry the encode once it finishes.';
  },
  rescan: async (a) => {
    await jobsApi.scan({ libraryId: a.libraryId });
    return 'Library scan queued.';
  },
};

// A failed job explained in plain English: what happened, what to do, an optional one-click
// fix, and the raw FFmpeg text tucked away under "Technical details" for when it's needed.
export default function JobErrorExplanation({ job, onRetry }) {
  const ex = job.explanation;
  const [showRaw, setShowRaw] = useState(false);
  const [actionState, setActionState] = useState({ busy: false, message: '', error: '' });

  if (!ex) {
    return (
      <p className="mt-1.5 text-red-400 text-xs bg-red-500/10 rounded px-2 py-1 border border-red-500/20 break-words">{job.error}</p>
    );
  }

  const tone = TONE[ex.severity] || TONE.error;
  const Icon = tone.icon;
  const run = ex.action && ACTIONS[ex.action.kind];

  async function doAction() {
    setActionState({ busy: true, message: '', error: '' });
    try {
      const message = await run(ex.action);
      setActionState({ busy: false, message, error: '' });
    } catch (err) {
      setActionState({ busy: false, message: '', error: err.response?.data?.error || err.message });
    }
  }

  return (
    <div className={cn('mt-1.5 rounded-lg border px-3 py-2.5 text-xs', tone.box)}>
      <div className="flex items-start gap-2">
        <Icon size={14} className={cn('mt-0.5 flex-shrink-0', tone.title)} />
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className={cn('font-semibold text-[13px]', tone.title)}>{ex.title}</p>
          <p className="text-text-secondary leading-relaxed">{ex.what}</p>
          {ex.fix && (
            <p className="text-text-primary leading-relaxed">
              <span className="font-medium">What to do: </span>{ex.fix}
            </p>
          )}

          {(run || onRetry) && job.status !== 'cancelled' && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {run && !actionState.message && (
                <button
                  onClick={doAction}
                  disabled={actionState.busy}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium transition-colors disabled:opacity-60"
                >
                  {actionState.busy && <Loader2 size={11} className="animate-spin" />}
                  {ex.action.label}
                </button>
              )}
              {onRetry && (
                <button
                  onClick={() => onRetry(job.id)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-surface-700 hover:bg-surface-800 text-text-primary font-medium transition-colors"
                >
                  <RotateCcw size={11} />
                  Retry
                </button>
              )}
              {actionState.message && (
                <span className="inline-flex items-center gap-1 text-green-400">
                  <CheckCircle2 size={12} /> {actionState.message}
                </span>
              )}
              {actionState.error && <span className="text-red-400">{actionState.error}</span>}
            </div>
          )}

          <button
            onClick={() => setShowRaw(v => !v)}
            className="inline-flex items-center gap-1 text-text-muted hover:text-text-secondary transition-colors"
          >
            <ChevronRight size={11} className={cn('transition-transform', showRaw && 'rotate-90')} />
            Technical details
          </button>
          {showRaw && (
            <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-text-muted bg-black/20 rounded px-2 py-1.5">{job.error}</pre>
          )}
        </div>
      </div>
    </div>
  );
}

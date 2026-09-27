import { ArrowUpCircle, CheckCircle2, Clock, Loader2, XCircle, X } from 'lucide-react';
import { arr as arrApi } from '../lib/api.js';
import { cn } from '../lib/utils.js';

const LOOK = {
  searching:   { label: () => 'Searching…',                              cls: 'bg-sky-500/15 text-sky-300',       Icon: Loader2, spin: true },
  downloading: { label: (u) => u.progress != null ? `Downloading ${Math.round(u.progress)}%` : 'Downloading', cls: 'bg-indigo-500/15 text-indigo-300', Icon: ArrowUpCircle },
  waiting:     { label: () => 'Waiting for a release',                   cls: 'bg-amber-500/15 text-amber-300',   Icon: Clock },
  completed:   { label: () => 'Upgraded',                                cls: 'bg-green-500/15 text-green-300',   Icon: CheckCircle2 },
  failed:      { label: () => 'Upgrade failed',                          cls: 'bg-red-500/15 text-red-300',       Icon: XCircle },
  not_found:   { label: () => 'No upgrade found',                        cls: 'bg-surface-700 text-text-secondary', Icon: XCircle },
};

const FINISHED = new Set(['completed', 'failed', 'not_found']);

// Where an upgrade request has got to; the full sentence from the tracker is the tooltip.
export default function UpgradeChip({ upgrade, onChange }) {
  const look = LOOK[upgrade?.status];
  if (!look) return null;
  const { Icon } = look;
  const title = [`Upgrade to ${upgrade.target_profile_name}`, upgrade.message].filter(Boolean).join(' — ');

  async function dismiss(e) {
    e.stopPropagation();
    try { await arrApi.dismiss(upgrade.id); onChange?.(); } catch { /* leave it */ }
  }

  return (
    <span className={cn('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums whitespace-nowrap', look.cls)} title={title}>
      <Icon size={11} className={look.spin ? 'animate-spin' : ''} />
      {look.label(upgrade)}
      {FINISHED.has(upgrade.status) && (
        <button onClick={dismiss} className="ml-0.5 opacity-60 hover:opacity-100" aria-label="Dismiss">
          <X size={10} />
        </button>
      )}
    </span>
  );
}

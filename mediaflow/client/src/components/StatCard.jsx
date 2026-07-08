import { cn } from '../lib/utils.js';

export default function StatCard({ label, value, sub, icon: Icon, color = 'indigo' }) {
  const colors = {
    indigo: 'bg-indigo-500/10 text-indigo-400',
    purple: 'bg-purple-500/10 text-purple-400',
    blue:   'bg-blue-500/10 text-blue-400',
    green:  'bg-green-500/10 text-green-400',
    amber:  'bg-amber-500/10 text-amber-400',
    red:    'bg-red-500/10 text-red-400'
  };

  return (
    <div className="bg-surface-800 border border-border rounded-xl p-5">
      <div className="flex items-start justify-between">
        <div className="flex-1 min-w-0">
          <p className="text-text-secondary text-xs uppercase tracking-wider font-medium mb-1">{label}</p>
          <p className="text-text-primary text-2xl font-bold leading-tight truncate">{value ?? '—'}</p>
          {sub && <p className="text-text-muted text-xs mt-1">{sub}</p>}
        </div>
        {Icon && (
          <div className={cn('w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 ml-3', colors[color])}>
            <Icon size={20} />
          </div>
        )}
      </div>
    </div>
  );
}

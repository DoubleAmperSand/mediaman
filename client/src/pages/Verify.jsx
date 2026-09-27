import { useEffect, useState, useCallback } from 'react';
import {
  ShieldCheck, ShieldAlert, ShieldX, Shield, RefreshCw, ScanLine,
  ChevronDown, ChevronUp, Activity, TrendingDown, Layers, AlertTriangle, Info
} from 'lucide-react';
import { media as mediaApi, jobs as jobsApi } from '../lib/api.js';
import { useJobComplete } from '../hooks/useJobEvents.js';
import { formatBytes, resolutionLabel, resolutionColor, cn } from '../lib/utils.js';
import StatCard from '../components/StatCard.jsx';
import Tooltip from '../components/Tooltip.jsx';

const STATUS_CONFIG = {
  ok:         { label: 'OK',         icon: ShieldCheck, bg: 'bg-green-500/20 text-green-300 border-green-500/30'  },
  warning:    { label: 'Warning',    icon: ShieldAlert, bg: 'bg-amber-500/20 text-amber-300 border-amber-500/30'  },
  corrupt:    { label: 'Corrupt',    icon: ShieldX,     bg: 'bg-red-500/20 text-red-300 border-red-500/30'        },
  unverified: { label: 'Unverified', icon: Shield,      bg: 'bg-surface-700 text-text-muted border-border'        }
};

const PLAYBACK_CONFIG = {
  framerate:    { label: 'FPS Issue',     icon: AlertTriangle, bg: 'bg-amber-500/20 text-amber-300 border-amber-500/30'   },
  stutter:      { label: 'Stutter',       icon: Activity,      bg: 'bg-orange-500/20 text-orange-300 border-orange-500/30' },
  bitrate_drop: { label: 'Bitrate Drop',  icon: TrendingDown,  bg: 'bg-red-500/20 text-red-300 border-red-500/30'         },
  artifacts:    { label: 'Artifacts',     icon: Layers,        bg: 'bg-purple-500/20 text-purple-300 border-purple-500/30' },
};

const TABS = [
  { key: '',           label: 'All'             },
  { key: 'corrupt',   label: 'Corrupt'          },
  { key: 'warning',   label: 'Warnings'         },
  { key: 'ok',        label: 'OK'               },
  { key: 'playback',  label: 'Playback Issues'  },
  { key: 'unverified',label: 'Unverified'       },
];

function formatTimestamp(seconds) {
  if (!seconds && seconds !== 0) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

export default function Verify() {
  const [report, setReport]           = useState(null);
  const [tab, setTab]                 = useState('');
  const [page, setPage]               = useState(1);
  const [loading, setLoading]         = useState(false);
  const [expanded, setExpanded]       = useState({});
  const [queuing, setQueuing]         = useState({});
  const [mode, setMode]               = useState('quick');        // 'quick' | 'deep'
  const [checkArtifacts, setCheckArtifacts] = useState(false);

  const fetchReport = useCallback(() => {
    setLoading(true);
    mediaApi.verifyReport({ status: tab || undefined, page })
      .then(setReport).catch(() => {}).finally(() => setLoading(false));
  }, [tab, page]);

  useEffect(() => { fetchReport(); }, [fetchReport]);
  useJobComplete('verify', fetchReport);

  function switchTab(key) { setTab(key); setPage(1); }

  async function queueVerify(row) {
    if (queuing[row.id]) return;
    setQueuing(q => ({ ...q, [row.id]: true }));
    try {
      await jobsApi.verify({
        mediaId: row.id,
        filePath: row.path,
        deep: mode === 'deep',
        checkArtifacts: mode === 'deep' && checkArtifacts
      });
    } catch (_) {}
    setTimeout(() => setQueuing(q => { const n = { ...q }; delete n[row.id]; return n; }), 2000);
  }

  async function queueVerifyAll() {
    const targets = (report?.data || []).filter(r => !r.verified);
    for (const row of targets) await queueVerify(row);
  }

  const summary = report?.summary || {};

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-text-primary">Verification</h1>
          <p className="text-text-secondary text-sm mt-0.5">File integrity and playback quality checks</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {/* Mode picker */}
          <div className="flex items-center gap-2 bg-surface-800 border border-border rounded-lg p-1">
            {['quick', 'deep'].map(m => (
              <button key={m} onClick={() => setMode(m)}
                className={cn('px-3 py-1.5 rounded text-xs font-medium transition-colors',
                  mode === m ? 'bg-indigo-600 text-white' : 'text-text-secondary hover:text-text-primary'
                )}
              >
                {m === 'quick' ? 'Quick' : 'Deep'}
              </button>
            ))}
          </div>
          {mode === 'deep' && (
            <label className="flex items-center gap-2 text-text-secondary text-xs cursor-pointer select-none">
              <input type="checkbox" checked={checkArtifacts} onChange={e => setCheckArtifacts(e.target.checked)}
                className="accent-indigo-500"
              />
              <span>Check artifacts</span>
              <Tooltip content="Runs FFmpeg's blockdetect filter on sampled frames to detect pixelation and compression artifacts. Slower — adds 1–3 minutes per file.">
                <Info size={12} className="text-text-muted cursor-help" />
              </Tooltip>
            </label>
          )}
          <button onClick={fetchReport}
            className="flex items-center gap-2 px-3 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {/* Mode description */}
      {mode === 'deep' && (
        <div className="bg-indigo-500/10 border border-indigo-500/20 rounded-lg px-4 py-2.5 text-xs text-indigo-300 flex items-start gap-2">
          <Info size={13} className="flex-shrink-0 mt-0.5" />
          <span>
            <strong>Deep mode</strong> — samples 5 evenly-spaced windows across the file. Checks for frame rate mismatches, frame timing irregularities (stutter), and bitrate collapses (pixelation).
            {checkArtifacts && ' Block artifact detection enabled — adds ~1–3 min per file.'}
            {' '}Typical time: {checkArtifacts ? '2–5 minutes' : '15–45 seconds'} per file.
          </span>
        </div>
      )}

      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <StatCard label="Total Files"      value={summary.total?.toLocaleString() ?? '—'}         sub={`${summary.total_verified?.toLocaleString() ?? 0} verified`}  icon={Shield}      color="indigo" />
        <StatCard label="OK"               value={summary.ok_count?.toLocaleString() ?? '—'}      sub="No issues found"      icon={ShieldCheck} color="green" />
        <StatCard label="Warnings"         value={summary.warning_count?.toLocaleString() ?? '—'} sub="Minor decode errors"  icon={ShieldAlert} color={summary.warning_count  > 0 ? 'amber' : 'green'} />
        <StatCard label="Corrupt"          value={summary.corrupt_count?.toLocaleString() ?? '—'} sub="Decode errors"        icon={ShieldX}     color={summary.corrupt_count  > 0 ? 'red'   : 'green'} />
        <StatCard label="Playback Issues"  value={summary.playback_count?.toLocaleString() ?? '—'} sub="FPS, stutter, drops" icon={Activity}    color={summary.playback_count > 0 ? 'amber' : 'green'} />
      </div>

      {/* Table */}
      <div className="bg-surface-800 border border-border rounded-xl overflow-hidden">
        {/* Tab bar */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-border flex-wrap gap-2">
          <div className="flex gap-1 flex-wrap">
            {TABS.map(t => (
              <button key={t.key} onClick={() => switchTab(t.key)}
                className={cn('px-3 py-1.5 rounded text-xs font-medium transition-colors',
                  tab === t.key ? 'bg-indigo-600 text-white' : 'text-text-secondary hover:text-text-primary'
                )}
              >
                {t.label}
                {t.key === 'corrupt'    && summary.corrupt_count    > 0 && <span className="ml-1.5 px-1.5 py-0.5 bg-red-500/30 text-red-300 rounded-full">{summary.corrupt_count}</span>}
                {t.key === 'warning'    && summary.warning_count    > 0 && <span className="ml-1.5 px-1.5 py-0.5 bg-amber-500/30 text-amber-300 rounded-full">{summary.warning_count}</span>}
                {t.key === 'playback'   && summary.playback_count   > 0 && <span className="ml-1.5 px-1.5 py-0.5 bg-orange-500/30 text-orange-300 rounded-full">{summary.playback_count}</span>}
                {t.key === 'unverified' && summary.unverified_count > 0 && <span className="ml-1.5 px-1.5 py-0.5 bg-surface-600 text-text-muted rounded-full">{summary.unverified_count}</span>}
              </button>
            ))}
          </div>
          {tab === 'unverified' && summary.unverified_count > 0 && (
            <button onClick={queueVerifyAll}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium rounded transition-colors"
            >
              <ScanLine size={12} />
              Verify All Unverified ({mode === 'deep' ? 'Deep' : 'Quick'})
            </button>
          )}
        </div>

        {/* File list */}
        <div className="overflow-x-auto">
          {loading && !report ? (
            <div className="p-12 text-center text-text-muted text-sm">Loading…</div>
          ) : report?.data?.length === 0 ? (
            <div className="p-12 text-center">
              <ShieldCheck className="mx-auto mb-3 text-green-400" size={36} />
              <p className="text-text-primary font-medium">No files in this category</p>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">File</th>
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Status</th>
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Resolution</th>
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Size</th>
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {(report?.data || []).map(row => {
                  const statusKey    = row.verified ? (row.verify_status || 'ok') : 'unverified';
                  const cfg          = STATUS_CONFIG[statusKey] || STATUS_CONFIG.unverified;
                  const Icon         = cfg.icon;
                  const isExpanded   = !!expanded[row.id];
                  const decodeErrors = JSON.parse(row.verify_errors  || '[]');
                  const pbIssues     = JSON.parse(row.playback_issues || '[]');
                  const hasDetails   = decodeErrors.length > 0 || pbIssues.length > 0;

                  return (
                    <>
                      <tr key={row.id} className="border-b border-border/50 hover:bg-surface-700/40 transition-colors">
                        <td className="px-4 py-3 max-w-xs">
                          <p className="text-text-primary font-medium truncate" title={row.filename}>{row.filename}</p>
                          <p className="text-text-muted text-xs truncate">{row.path}</p>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            <span className={cn('inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium border', cfg.bg)}>
                              <Icon size={11} /> {cfg.label}
                            </span>
                            {pbIssues.map((issue, i) => {
                              const pc = PLAYBACK_CONFIG[issue.type];
                              if (!pc) return null;
                              const PIco = pc.icon;
                              return (
                                <span key={i} className={cn('inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium border', pc.bg)}>
                                  <PIco size={11} /> {pc.label}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={cn('px-2 py-0.5 rounded text-xs font-medium', resolutionColor(row.height, row.width))}>
                            {resolutionLabel(row.height, row.width) || '—'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-text-secondary">{formatBytes(row.size)}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1">
                            <button onClick={() => queueVerify(row)} disabled={!!queuing[row.id]}
                              className="flex items-center gap-1 px-2.5 py-1.5 bg-green-500/10 hover:bg-green-500/20 text-green-400 rounded text-xs font-medium transition-colors disabled:opacity-50"
                            >
                              <ScanLine size={11} />
                              {queuing[row.id] ? 'Queued' : mode === 'deep' ? 'Deep' : 'Verify'}
                            </button>
                            {hasDetails && (
                              <button onClick={() => setExpanded(e => ({ ...e, [row.id]: !e[row.id] }))}
                                className="p-1.5 text-text-muted hover:text-text-primary rounded transition-colors"
                                title="Show details"
                              >
                                {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {isExpanded && hasDetails && (
                        <tr key={`${row.id}-detail`} className="border-b border-border/30 bg-surface-900/40">
                          <td colSpan={5} className="px-4 pb-4 pt-2 space-y-3">
                            {/* Decode errors */}
                            {decodeErrors.length > 0 && (
                              <div>
                                <p className="text-text-muted text-xs uppercase tracking-wider font-medium mb-1.5">Decode Errors</p>
                                <div className="bg-red-500/5 border border-red-500/20 rounded-lg p-3 font-mono text-xs text-red-300 space-y-0.5 max-h-28 overflow-y-auto">
                                  {decodeErrors.map((e, i) => <p key={i}>{e}</p>)}
                                </div>
                              </div>
                            )}

                            {/* Playback issues */}
                            {pbIssues.length > 0 && (
                              <div>
                                <p className="text-text-muted text-xs uppercase tracking-wider font-medium mb-1.5">Playback Analysis</p>
                                <div className="space-y-1.5">
                                  {pbIssues.map((issue, i) => {
                                    const pc  = PLAYBACK_CONFIG[issue.type] || {};
                                    const PIco = pc.icon || AlertTriangle;
                                    const ts  = formatTimestamp(issue.at);
                                    return (
                                      <div key={i} className={cn('flex items-start gap-2.5 px-3 py-2 rounded-lg border text-xs', pc.bg || 'bg-surface-700 border-border')}>
                                        <PIco size={13} className="flex-shrink-0 mt-0.5" />
                                        <div className="flex-1 min-w-0">
                                          <span className="font-medium">{pc.label || issue.type}</span>
                                          {issue.severity === 'warning'
                                            ? <span className="ml-1.5 opacity-60">(warning)</span>
                                            : <span className="ml-1.5 opacity-60">(error)</span>
                                          }
                                          <p className="opacity-80 mt-0.5">{issue.detail}</p>
                                        </div>
                                        {ts && (
                                          <span className="font-mono text-xs opacity-60 flex-shrink-0 mt-0.5">@ {ts}</span>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination */}
        {report?.pages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-border">
            <p className="text-text-muted text-xs">Page {page} of {report.pages} — {report.total.toLocaleString()} files</p>
            <div className="flex gap-2">
              <button onClick={() => setPage(p => p - 1)} disabled={page <= 1}
                className="px-3 py-1.5 bg-surface-700 hover:bg-surface-600 disabled:opacity-40 disabled:cursor-not-allowed rounded text-xs text-text-secondary">
                Previous
              </button>
              <button onClick={() => setPage(p => p + 1)} disabled={page >= report.pages}
                className="px-3 py-1.5 bg-surface-700 hover:bg-surface-600 disabled:opacity-40 disabled:cursor-not-allowed rounded text-xs text-text-secondary">
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

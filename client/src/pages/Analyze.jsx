import { useEffect, useRef, useState } from 'react';
import { Cpu, AlertTriangle, CheckCircle2, TrendingDown, Volume2, RefreshCw, Zap, Languages, X, Clock, Loader2 } from 'lucide-react';
import { PieChart, Pie, Cell, Tooltip as RechartsTooltip, ResponsiveContainer, Legend } from 'recharts';
import { media as mediaApi, jobs as jobsApi } from '../lib/api.js';
import { useJobComplete, useInFlightJobs } from '../hooks/useJobEvents.js';
import StatCard from '../components/StatCard.jsx';
import EncodeModal from '../components/EncodeModal.jsx';
import MediaDetail from '../components/MediaDetail.jsx';
import Tooltip from '../components/Tooltip.jsx';
import ExternalLinks from '../components/ExternalLinks.jsx';
import { useIntegrations } from '../hooks/useIntegrations.js';
import { formatBytes, resolutionLabel, resolutionColor, codecColor, cn } from '../lib/utils.js';

const NOTE_LABELS = {
  h265_candidate: {
    label: 'H.265 candidate',
    color: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30',
    tip: 'This file is in an older codec and would benefit from re-encoding to H.265/HEVC. Typical space savings are 40–50% with the same visual quality.'
  },
  '4k_h264': {
    label: '4K in H.264',
    color: 'bg-purple-500/20 text-purple-300 border-purple-500/30',
    tip: '4K content in H.264 is much larger than necessary. H.265 handles 4K far more efficiently — expect 50–60% size reduction.'
  },
  hdr_h264: {
    label: 'HDR in H.264',
    color: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
    tip: 'HDR content encoded in H.264 results in very large files. H.265 was built with HDR in mind and is the modern standard for HDR video.'
  },
  legacy_codec: {
    label: 'Legacy codec',
    color: 'bg-red-500/20 text-red-300 border-red-500/30',
    tip: 'Uses an outdated codec (MPEG-1, MPEG-2, DivX, XviD, etc.). Modern devices may struggle to play these. Re-encoding to H.265 improves compatibility and reduces file size significantly.'
  },
  oversized_for_codec: {
    label: 'Oversized',
    color: 'bg-orange-500/20 text-orange-300 border-orange-500/30',
    tip: 'File size is much larger than expected for its resolution and codec. This usually means it was encoded with an unnecessarily high bitrate.'
  },
  very_high_bitrate: {
    label: 'Very high bitrate',
    color: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/30',
    tip: 'Video bitrate is well above what\'s needed for this resolution. Re-encoding to H.265 will maintain the same visual quality at a fraction of the size.'
  },
};

const GRADE_COLORS = { Excellent: '#22c55e', Good: '#6366f1', Fair: '#f59e0b', Poor: '#f87171', Unscanned: '#374151' };

export default function Analyze() {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('candidates');
  const [encodeFiles, setEncodeFiles] = useState(null);
  const [detailMedia, setDetailMedia] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [candidateLimit, setCandidateLimit] = useState(100);
  const limitRef = useRef(100); // the socket handler below is registered once, so read the live value here
  // Files already queued or encoding: shown in the list with a status, but not actionable.
  const { inFlight, refresh: refreshInFlight } = useInFlightJobs('encode');
  const isBusy = (id) => inFlight.has(id);
  const integrations = useIntegrations();
  const lastClickedRef = useRef(null); // anchor for shift-click range selection

  // Only the first load shows the spinner; refreshes after an encode or a "Show more"
  // swap the data in place so the table and selection don't blink away.
  function fetchReport({ limit = limitRef.current, quiet = false } = {}) {
    if (!quiet) setLoading(true);
    mediaApi.qualityReport({ candidateLimit: limit })
      .then(setReport)
      .catch(() => {})
      .finally(() => setLoading(false));
  }

  useEffect(() => { fetchReport(); }, []);
  useJobComplete(['scan', 'encode'], () => fetchReport({ quiet: true }));

  function showMore() {
    const next = Math.min(500, candidateLimit + 100);
    limitRef.current = next;
    setCandidateLimit(next);
    fetchReport({ limit: next, quiet: true });
  }

  // The report refreshes after every scan and encode; drop any selected ids that no longer
  // appear so a stale selection can't queue a file that was just encoded.
  useEffect(() => {
    if (!report?.candidates) return;
    const live = new Set(report.candidates.map(c => c.id));
    setSelected(prev => {
      const next = new Set([...prev].filter(id => live.has(id) && !inFlight.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [report, inFlight]);

  function encodeFile(row) { if (!isBusy(row.id)) setEncodeFiles([row]); }
  function encodeAll() {
    const rows = (report?.candidates || []).filter(c => !isBusy(c.id));
    if (rows.length) setEncodeFiles(rows);
  }
  function encodeSelected() {
    const rows = (report?.candidates || []).filter(c => selected.has(c.id) && !isBusy(c.id));
    if (rows.length) setEncodeFiles(rows);
  }

  function toggleRow(row, index, shiftKey) {
    setSelected(prev => {
      const next = new Set(prev);
      const anchor = lastClickedRef.current;
      if (shiftKey && anchor != null && anchor !== index) {
        // Shift-click selects the whole range from the last clicked row.
        const [a, b] = anchor < index ? [anchor, index] : [index, anchor];
        const turnOn = !prev.has(row.id);
        for (let i = a; i <= b; i++) {
          const id = report.candidates[i]?.id;
          if (id == null || inFlight.has(id)) continue;
          if (turnOn) next.add(id); else next.delete(id);
        }
      } else if (next.has(row.id)) {
        next.delete(row.id);
      } else {
        next.add(row.id);
      }
      return next;
    });
    lastClickedRef.current = index;
  }

  function toggleAll() {
    const selectable = (report?.candidates || []).filter(c => !isBusy(c.id));
    setSelected(prev => prev.size === selectable.length ? new Set() : new Set(selectable.map(c => c.id)));
  }

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center h-64">
        <div className="text-text-muted text-sm">Loading quality report…</div>
      </div>
    );
  }

  if (!report || report.summary.total_scanned === 0) {
    return (
      <div className="p-6">
        <h1 className="text-xl font-bold text-text-primary mb-2">Quality Analysis</h1>
        <div className="bg-surface-800 border border-border rounded-xl p-12 text-center">
          <Zap className="mx-auto mb-3 text-text-muted" size={40} />
          <p className="text-text-primary font-medium mb-1">No scanned files yet</p>
          <p className="text-text-secondary text-sm">Go to Settings, add a library path, and click Scan to get started.</p>
        </div>
      </div>
    );
  }

  const { summary, scoreDistribution, candidates, syncIssues, codecBreakdown, audioIssues = [] } = report;
  // The list is capped server-side; the true count comes back separately.
  const candidateTotal = report.candidateTotal ?? candidates.length;
  const truncated = candidateTotal > candidates.length;
  const selectable = candidates.filter(c => !isBusy(c.id));
  const busyCount = candidates.length - selectable.length;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-text-primary">Quality Analysis</h1>
          <p className="text-text-secondary text-sm mt-0.5">
            {summary.total_scanned?.toLocaleString()} files scanned
          </p>
        </div>
        <button
          onClick={fetchReport}
          className="flex items-center gap-2 px-3 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors"
        >
          <RefreshCw size={14} />
          Refresh
        </button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Encode Candidates"
          value={summary.encode_candidates?.toLocaleString()}
          sub="Files that should be H.265"
          icon={Cpu}
          color="indigo"
        />
        <StatCard
          label="Est. Space Savings"
          value={formatBytes(summary.savingsEstimate)}
          sub={report.savingsModel?.samples ? `Based on ${report.savingsModel.samples} finished encodes` : 'After re-encoding to H.265'}
          icon={TrendingDown}
          color="green"
        />
        <StatCard
          label="Audio Sync Issues"
          value={summary.sync_issues?.toLocaleString()}
          sub="A/V offset > 250ms"
          icon={Volume2}
          color={summary.sync_issues > 0 ? 'amber' : 'green'}
        />
        <StatCard
          label="Undefined Language"
          value={summary.audio_issue_count?.toLocaleString() ?? '0'}
          sub="Audio tracks with 'und' tag"
          icon={Languages}
          color={summary.audio_issue_count > 0 ? 'amber' : 'green'}
        />
      </div>

      {/* Charts row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-surface-800 border border-border rounded-xl p-5">
          <h2 className="text-text-primary font-medium text-sm mb-4">Quality Grade Distribution</h2>
          {scoreDistribution.length > 0 ? (
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie data={scoreDistribution} dataKey="count" nameKey="grade" cx="50%" cy="50%" innerRadius={50} outerRadius={80} paddingAngle={3}>
                  {scoreDistribution.map(entry => (
                    <Cell key={entry.grade} fill={GRADE_COLORS[entry.grade] || '#6b7280'} />
                  ))}
                </Pie>
                <RechartsTooltip
                  contentStyle={{ background: '#21262d', border: '1px solid #30363d', borderRadius: 8 }}
                  formatter={(v, n) => [v, n]}
                />
                <Legend iconType="circle" iconSize={8} formatter={(v) => <span className="text-text-secondary text-xs">{v}</span>} />
              </PieChart>
            </ResponsiveContainer>
          ) : <EmptyChart />}
        </div>

        <div className="bg-surface-800 border border-border rounded-xl p-5">
          <h2 className="text-text-primary font-medium text-sm mb-4">Codec Breakdown by Size</h2>
          <div className="space-y-2.5">
            {codecBreakdown.slice(0, 6).map(row => {
              const total = codecBreakdown.reduce((s, r) => s + (r.total_size || 0), 0);
              const pct = total > 0 ? Math.round((row.total_size / total) * 100) : 0;
              return (
                <div key={row.codec}>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className={cn('px-1.5 py-0.5 rounded font-medium uppercase', codecColor(row.codec))}>{row.codec}</span>
                    <span className="text-text-muted">{row.count} files · {formatBytes(row.total_size)}</span>
                  </div>
                  <div className="w-full bg-surface-700 rounded-full h-1.5">
                    <div className="bg-indigo-500 h-1.5 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="bg-surface-800 border border-border rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-border">
          <div className="flex gap-1">
            {[
              { key: 'candidates',   label: `Encode Candidates (${candidateTotal.toLocaleString()})` },
              { key: 'sync',         label: `Sync Issues (${syncIssues.length})` },
              { key: 'audio-issues', label: `Undefined Language (${audioIssues.length})` }
            ].map(t => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={cn(
                  'px-3 py-1.5 rounded text-xs font-medium transition-colors',
                  tab === t.key ? 'bg-indigo-600 text-white' : 'text-text-secondary hover:text-text-primary'
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          {tab === 'candidates' && candidates.length > 0 && (
            selected.size > 0 ? (
              <div className="flex items-center gap-2">
                <span className="text-text-secondary text-xs">{selected.size} of {selectable.length} selected</span>
                <button
                  onClick={() => setSelected(new Set())}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-text-secondary hover:text-text-primary text-xs font-medium rounded transition-colors"
                  title="Clear selection"
                >
                  <X size={12} />
                  Clear
                </button>
                <button
                  onClick={encodeSelected}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium rounded transition-colors"
                >
                  <Cpu size={12} />
                  Encode Selected ({selected.size})
                </button>
              </div>
            ) : (
              <button
                onClick={encodeAll}
                disabled={selectable.length === 0}
                title={selectable.length === 0 ? 'Everything shown is already queued or encoding' : undefined}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Cpu size={12} />
                {truncated || busyCount > 0 ? `Encode All Shown (${selectable.length})` : 'Encode All'}
              </button>
            )
          )}
        </div>

        {tab === 'candidates' && (
          <div className="overflow-x-auto">
            {candidates.length === 0 ? (
              <div className="p-12 text-center">
                <CheckCircle2 className="mx-auto mb-3 text-green-400" size={32} />
                <p className="text-text-primary font-medium">No encode candidates found</p>
                <p className="text-text-muted text-sm">Your library is already well encoded.</p>
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className="w-10 px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label="Select all encode candidates"
                        className="accent-indigo-500 cursor-pointer"
                        checked={selected.size > 0 && selected.size === selectable.length}
                        ref={el => { if (el) el.indeterminate = selected.size > 0 && selected.size < selectable.length; }}
                        disabled={selectable.length === 0}
                        onChange={toggleAll}
                      />
                    </th>
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">File</th>
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Resolution</th>
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Codec</th>
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Current Size</th>
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Est. Savings</th>
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Flags</th>
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((row, index) => {
                    const job = inFlight.get(row.id);
                    const busy = !!job;
                    return (
                    <tr
                      key={row.id}
                      onClick={busy ? undefined : (e) => toggleRow(row, index, e.shiftKey)}
                      className={cn(
                        'border-b border-border/50 transition-colors select-none',
                        busy ? 'opacity-60' : 'cursor-pointer',
                        !busy && selected.has(row.id) ? 'bg-indigo-500/10 hover:bg-indigo-500/15' : !busy ? 'hover:bg-surface-700/40' : ''
                      )}
                    >
                      <td className="px-4 py-3" onClick={e => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${row.filename}`}
                          className="accent-indigo-500 cursor-pointer disabled:cursor-not-allowed"
                          checked={!busy && selected.has(row.id)}
                          disabled={busy}
                          onChange={() => {}}
                          onClick={(e) => toggleRow(row, index, e.shiftKey)}
                        />
                      </td>
                      <td className="px-4 py-3 max-w-xs">
                        <p className="text-text-primary text-sm font-medium truncate" title={row.filename}>{row.filename}</p>
                      </td>
                      <td className="px-4 py-3">
                        <span className={cn('px-2 py-0.5 rounded text-xs font-medium', resolutionColor(row.height, row.width))}>
                          {resolutionLabel(row.height, row.width)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={cn('px-2 py-0.5 rounded text-xs font-medium uppercase', codecColor(row.video_codec))}>
                          {row.video_codec || '—'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-text-secondary">{formatBytes(row.size)}</td>
                      <td className="px-4 py-3">
                        <span className="text-green-400 font-medium">{formatBytes(row.estimatedSavings)}</span>
                        <span className="text-text-muted text-xs ml-1" title={row.estimateBasis === 'measured' ? 'From what encodes at this resolution have actually produced' : 'Scaled from 1080p results — few encodes at this resolution yet'}>({row.estimatedSavingsPct}%{row.estimateBasis === 'measured' ? '' : '?'})</span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {row.quality_notes.map(n => (
                            NOTE_LABELS[n] ? (
                              <Tooltip key={n} content={NOTE_LABELS[n].tip}>
                                <span className={cn('px-1.5 py-0.5 rounded text-xs border cursor-default', NOTE_LABELS[n].color)}>
                                  {NOTE_LABELS[n].label}
                                </span>
                              </Tooltip>
                            ) : null
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center gap-1.5">
                        {job?.status === 'active' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-indigo-500/15 text-indigo-300 tabular-nums" title="Encoding now">
                            <Loader2 size={11} className="animate-spin" />
                            Encoding {Math.round(job.progress || 0)}%
                          </span>
                        ) : job ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-surface-700 text-text-secondary" title="Waiting in the queue">
                            <Clock size={11} />
                            Queued
                          </span>
                        ) : (
                          <button
                            onClick={() => encodeFile(row)}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-indigo-600/20 hover:bg-indigo-600/40 text-indigo-300 rounded text-xs font-medium transition-colors"
                          >
                            <Cpu size={11} />
                            Encode
                          </button>
                        )}
                        <ExternalLinks row={row} status={integrations} size={14} />
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {candidates.length > 0 && truncated && (
              <div className="flex items-center justify-between px-5 py-3 border-t border-border text-xs text-text-muted">
                <span>
                  Showing the {candidates.length.toLocaleString()} biggest savings of {candidateTotal.toLocaleString()} candidates.
                  {' '}The list refills as encodes complete.
                </span>
                {candidateLimit < 500 && (
                  <button
                    onClick={showMore}
                    className="px-2.5 py-1 rounded text-text-secondary hover:text-text-primary hover:bg-surface-700 transition-colors font-medium"
                  >
                    Show {Math.min(100, candidateTotal - candidates.length).toLocaleString()} more
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'sync' && (
          <div className="overflow-x-auto">
            {syncIssues.length === 0 ? (
              <div className="p-12 text-center">
                <CheckCircle2 className="mx-auto mb-3 text-green-400" size={32} />
                <p className="text-text-primary font-medium">No audio sync issues found</p>
                <p className="text-text-muted text-sm">All scanned files have A/V sync within 250ms.</p>
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">File</th>
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">A/V Offset</th>
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Audio Tracks</th>
                  </tr>
                </thead>
                <tbody>
                  {syncIssues.map(row => (
                    <tr key={row.id} className="border-b border-border/50 hover:bg-surface-700/40">
                      <td className="px-4 py-3 max-w-sm">
                        <p className="text-text-primary text-sm font-medium truncate">{row.filename}</p>
                        <p className="text-text-muted text-xs font-mono truncate">{row.path}</p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-amber-400 font-medium">{row.audio_sync_offset?.toFixed(1)} ms</span>
                      </td>
                      <td className="px-4 py-3 text-text-secondary text-xs">
                        {row.audio_tracks?.length} track{row.audio_tracks?.length !== 1 ? 's' : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'audio-issues' && (
          <div className="overflow-x-auto">
            {audioIssues.length === 0 ? (
              <div className="p-12 text-center">
                <CheckCircle2 className="mx-auto mb-3 text-green-400" size={32} />
                <p className="text-text-primary font-medium">No undefined language tracks found</p>
                <p className="text-text-muted text-sm">All audio tracks have recognised language tags.</p>
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">File</th>
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Audio Tracks</th>
                    <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {audioIssues.map(row => (
                    <tr key={row.id} className="border-b border-border/50 hover:bg-surface-700/40">
                      <td className="px-4 py-3 max-w-sm">
                        <p className="text-text-primary text-sm font-medium truncate">{row.filename}</p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {row.audio_tracks.map((t, i) => (
                            <span
                              key={i}
                              className={cn(
                                'px-2 py-0.5 rounded text-xs',
                                (!t.language || t.language === 'und')
                                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                  : 'bg-surface-700 text-text-secondary'
                              )}
                            >
                              {(t.language || 'und').toUpperCase()} · {t.codec?.toUpperCase()}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => setDetailMedia(row)}
                          className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 rounded text-xs font-medium transition-colors"
                        >
                          <Languages size={11} />
                          Fix Tags
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {encodeFiles && (
        <EncodeModal
          files={encodeFiles}
          onClose={() => setEncodeFiles(null)}
          onQueued={() => { setEncodeFiles(null); setSelected(new Set()); refreshInFlight(); }}
        />
      )}

      {detailMedia && (
        <MediaDetail
          media={detailMedia}
          initialTab="audio"
          onClose={() => setDetailMedia(null)}
          onJobQueued={() => setDetailMedia(null)}
        />
      )}
    </div>
  );
}

function EmptyChart() {
  return (
    <div className="h-[200px] flex items-center justify-center">
      <p className="text-text-muted text-sm">Scan files to see quality data</p>
    </div>
  );
}

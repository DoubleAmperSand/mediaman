import { useEffect, useState, useCallback } from 'react';
import { Globe, ScanLine, Flame, ShieldCheck, RefreshCw, Cpu, FileText, Zap, Clock } from 'lucide-react';
import { media as mediaApi, jobs as jobsApi } from '../lib/api.js';
import { useJobComplete } from '../hooks/useJobEvents.js';
import { formatBytes, resolutionLabel, resolutionColor, cn } from '../lib/utils.js';
import StatCard from '../components/StatCard.jsx';
import BurnModal from '../components/BurnModal.jsx';

const LANG_NAMES = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian',
  pt: 'Portuguese', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', ru: 'Russian',
  ar: 'Arabic', hi: 'Hindi', nl: 'Dutch', pl: 'Polish', sv: 'Swedish',
  tr: 'Turkish', uk: 'Ukrainian', vi: 'Vietnamese', th: 'Thai', id: 'Indonesian'
};

const FILTERS = [
  { key: 'flagged',    label: 'Flagged'   },
  { key: 'unscanned',  label: 'Unscanned' },
  { key: 'clean',      label: 'Clean'     },
  { key: 'all',        label: 'All'       }
];

const SCAN_MODES = [
  {
    key: 'multi-sample',
    label: 'Multi-Sample',
    icon: Zap,
    badge: 'Recommended',
    badgeColor: 'bg-indigo-500/20 text-indigo-300',
    desc: '6 × 30-second clips spread across the full runtime (5%, 20%, 35%, 50%, 65%, 80%). Catches late-film foreign dialogue. ~45 sec per file.'
  },
  {
    key: 'full',
    label: 'Full File',
    icon: Clock,
    badge: 'Most accurate',
    badgeColor: 'bg-purple-500/20 text-purple-300',
    desc: 'Transcribes the entire audio track. Best for subtitling or when multi-sample misses something. ~1–4 min per file.'
  }
];

export default function Foreign() {
  const [report, setReport]       = useState(null);
  const [filter, setFilter]       = useState('flagged');
  const [page, setPage]           = useState(1);
  const [loading, setLoading]     = useState(false);
  const [scanning, setScanning]   = useState({});
  const [burnFile, setBurnFile]   = useState(null);
  const [scanMode, setScanMode]   = useState('multi-sample');

  const fetchReport = useCallback(() => {
    setLoading(true);
    mediaApi.foreignReport({ filter, page })
      .then(setReport)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [filter, page]);

  useEffect(() => { fetchReport(); }, [fetchReport]);
  useJobComplete(['foreign-scan', 'subtitle-burn'], fetchReport);

  function switchFilter(f) { setFilter(f); setPage(1); }

  async function queueScan(row, mode) {
    const m = mode || scanMode;
    if (scanning[row.id]) return;
    setScanning(s => ({ ...s, [row.id]: m }));
    try { await jobsApi.foreignScan({ mediaId: row.id, scanMode: m }); }
    catch (_) {}
    setTimeout(() => setScanning(s => { const n = { ...s }; delete n[row.id]; return n; }), 2000);
  }

  async function queueScanAll() {
    const rows = (report?.data || []).filter(r => !r.foreign_lang_scanned);
    for (const row of rows) await queueScan(row, scanMode);
  }

  const summary = report?.summary || {};
  const selectedMode = SCAN_MODES.find(m => m.key === scanMode);

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-text-primary">Foreign Language Detection</h1>
          <p className="text-text-secondary text-sm mt-0.5">AI-powered scan using Whisper + Ollama</p>
        </div>
        <button
          onClick={fetchReport}
          className="flex items-center gap-2 px-3 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Total Files"  value={summary.total?.toLocaleString() ?? '—'}          sub={`${summary.total_scanned?.toLocaleString() ?? 0} AI-scanned`}  icon={Globe}       color="indigo" />
        <StatCard label="Flagged"      value={summary.flagged_count?.toLocaleString() ?? '—'}  sub="Foreign language detected"                                       icon={Flame}       color={summary.flagged_count > 0 ? 'amber' : 'green'} />
        <StatCard label="Unscanned"    value={summary.unscanned_count?.toLocaleString() ?? '—'} sub="Not yet analysed"                                              icon={ScanLine}    color="indigo" />
        <StatCard label="Clean"        value={((summary.total_scanned || 0) - (summary.flagged_count || 0))?.toLocaleString()} sub="English confirmed"              icon={ShieldCheck} color="green" />
      </div>

      {/* Scan mode picker */}
      <div className="bg-surface-800 border border-border rounded-xl p-5 space-y-3">
        <p className="text-text-secondary text-xs uppercase tracking-wider font-medium">Scan Mode</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {SCAN_MODES.map(mode => {
            const Icon = mode.icon;
            const active = scanMode === mode.key;
            return (
              <button
                key={mode.key}
                onClick={() => setScanMode(mode.key)}
                className={cn(
                  'flex items-start gap-3 p-4 rounded-xl border text-left transition-colors',
                  active ? 'border-indigo-500/50 bg-indigo-500/10' : 'border-border bg-surface-700/50 hover:bg-surface-700'
                )}
              >
                <div className={cn('w-4 h-4 rounded-full border-2 flex-shrink-0 mt-0.5 flex items-center justify-center', active ? 'border-indigo-400' : 'border-surface-500')}>
                  {active && <div className="w-1.5 h-1.5 rounded-full bg-indigo-400" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <Icon size={14} className={active ? 'text-indigo-400' : 'text-text-muted'} />
                    <span className={cn('text-sm font-medium', active ? 'text-text-primary' : 'text-text-secondary')}>{mode.label}</span>
                    <span className={cn('px-1.5 py-0.5 rounded text-xs', mode.badgeColor)}>{mode.badge}</span>
                  </div>
                  <p className="text-text-muted text-xs leading-relaxed">{mode.desc}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* How it works */}
      <div className="bg-indigo-500/10 border border-indigo-500/20 rounded-xl px-5 py-4">
        <p className="text-indigo-300 text-sm font-medium mb-1">Pipeline — {selectedMode?.label} mode</p>
        <ol className="text-indigo-200/80 text-xs space-y-1 list-decimal list-inside">
          {scanMode === 'multi-sample' ? (
            <>
              <li>FFmpeg extracts 6 × 30-second clips at 5%, 20%, 35%, 50%, 65%, 80% of the runtime and stitches them together (~3 min of coverage)</li>
              <li>Whisper large-v3-turbo transcribes the stitched audio and detects language</li>
              <li>Ollama analyses the transcript for mixed-language scenes Whisper may label as English</li>
            </>
          ) : (
            <>
              <li>FFmpeg extracts the entire audio track as compressed mono (32kbps)</li>
              <li>Whisper large-v3-turbo transcribes the full file — detects any language anywhere</li>
              <li>Ollama analyses the full transcript for mixed-language content</li>
            </>
          )}
          <li>Flagged files appear below — click <strong>Burn Subs</strong> to generate English subtitles and encode them in</li>
        </ol>
      </div>

      {/* Table */}
      <div className="bg-surface-800 border border-border rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-border flex-wrap gap-2">
          <div className="flex gap-1">
            {FILTERS.map(f => (
              <button
                key={f.key}
                onClick={() => switchFilter(f.key)}
                className={cn(
                  'px-3 py-1.5 rounded text-xs font-medium transition-colors',
                  filter === f.key ? 'bg-indigo-600 text-white' : 'text-text-secondary hover:text-text-primary'
                )}
              >
                {f.label}
                {f.key === 'flagged'   && summary.flagged_count   > 0 && <span className="ml-1.5 px-1.5 py-0.5 bg-amber-500/30 text-amber-300 rounded-full text-xs">{summary.flagged_count}</span>}
                {f.key === 'unscanned' && summary.unscanned_count > 0 && <span className="ml-1.5 px-1.5 py-0.5 bg-surface-600 text-text-muted rounded-full text-xs">{summary.unscanned_count}</span>}
              </button>
            ))}
          </div>
          {filter === 'unscanned' && (summary.unscanned_count > 0) && (
            <button
              onClick={queueScanAll}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium rounded transition-colors"
            >
              <Globe size={12} />
              {scanMode === 'full' ? 'Deep Scan All' : 'Multi-Sample Scan All'}
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          {!report || report.data?.length === 0 ? (
            <div className="p-12 text-center">
              <Globe className="mx-auto mb-3 text-text-muted" size={36} />
              <p className="text-text-primary font-medium">
                {filter === 'flagged' ? 'No foreign language files flagged' : 'No files in this category'}
              </p>
              {filter === 'flagged' && (
                <p className="text-text-muted text-sm mt-1">Switch to "Unscanned" to run AI detection on your library.</p>
              )}
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">File</th>
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Detected Language</th>
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Resolution</th>
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Size</th>
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Subtitles</th>
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(report.data || []).map(row => {
                  const langCode  = row.detected_language;
                  const langName  = LANG_NAMES[langCode] || langCode?.toUpperCase() || '—';
                  const hasSoftSubs = row.subtitle_tracks?.length > 0 || row.external_subtitles?.length > 0;
                  const isFlagged = row.foreign_lang_detected === 1;
                  const isScanning = scanning[row.id];

                  return (
                    <tr key={row.id} className="border-b border-border/50 hover:bg-surface-700/40 transition-colors">
                      <td className="px-4 py-3 max-w-xs">
                        <p className="text-text-primary font-medium truncate" title={row.filename}>{row.filename}</p>
                        <p className="text-text-muted text-xs truncate">{row.path}</p>
                      </td>
                      <td className="px-4 py-3">
                        {row.foreign_lang_scanned ? (
                          <div className="flex items-center gap-1.5">
                            <span className={cn(
                              'px-2 py-0.5 rounded text-xs font-medium',
                              isFlagged ? 'bg-amber-500/20 text-amber-300' : 'bg-green-500/20 text-green-300'
                            )}>
                              {langName}
                            </span>
                            {isFlagged && <Flame size={12} className="text-amber-400" />}
                          </div>
                        ) : (
                          <span className="text-text-muted text-xs">Not scanned</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className={cn('px-2 py-0.5 rounded text-xs font-medium', resolutionColor(row.height, row.width))}>
                          {resolutionLabel(row.height, row.width) || '—'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-text-secondary">{formatBytes(row.size)}</td>
                      <td className="px-4 py-3">
                        {hasSoftSubs ? (
                          <span className="flex items-center gap-1 text-green-400 text-xs">
                            <FileText size={11} />
                            {(row.subtitle_tracks?.length || 0) + (row.external_subtitles?.length || 0)} track{((row.subtitle_tracks?.length || 0) + (row.external_subtitles?.length || 0)) !== 1 ? 's' : ''}
                          </span>
                        ) : (
                          <span className="text-text-muted text-xs">None</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {/* Scan / Re-scan buttons */}
                          {!row.foreign_lang_scanned ? (
                            /* Unscanned — show current mode scan button */
                            <ScanButton
                              label={scanMode === 'full' ? 'Deep Scan' : 'Scan'}
                              icon={scanMode === 'full' ? Clock : Zap}
                              busy={!!isScanning}
                              onClick={() => queueScan(row)}
                            />
                          ) : (
                            /* Already scanned — show both re-scan options */
                            <>
                              <ScanButton
                                label="Quick"
                                icon={Zap}
                                busy={isScanning === 'multi-sample'}
                                title="Re-scan with multi-sample"
                                onClick={() => queueScan(row, 'multi-sample')}
                                variant="subtle"
                              />
                              <ScanButton
                                label="Deep"
                                icon={Clock}
                                busy={isScanning === 'full'}
                                title="Re-scan with full file"
                                onClick={() => queueScan(row, 'full')}
                                variant="subtle"
                              />
                            </>
                          )}
                          {isFlagged && (
                            <button
                              onClick={() => setBurnFile(row)}
                              className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 rounded text-xs font-medium transition-colors"
                            >
                              <Cpu size={11} />
                              Burn Subs
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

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

      {burnFile && (
        <BurnModal
          file={burnFile}
          onClose={() => setBurnFile(null)}
          onQueued={() => { setBurnFile(null); fetchReport(); }}
        />
      )}
    </div>
  );
}

function ScanButton({ label, icon: Icon, busy, onClick, title, variant = 'primary' }) {
  const base = 'flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium transition-colors disabled:opacity-50';
  const styles = {
    primary: 'bg-indigo-600/20 hover:bg-indigo-600/40 text-indigo-300',
    subtle:  'bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary'
  };
  return (
    <button onClick={onClick} disabled={busy} title={title} className={cn(base, styles[variant])}>
      <Icon size={11} className={busy ? 'animate-pulse' : ''} />
      {busy ? 'Queued' : label}
    </button>
  );
}

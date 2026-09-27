import { useEffect, useState, useCallback, useRef } from 'react';
import { Search, ScanLine, ChevronDown, ChevronUp, RefreshCw, Cpu, ExternalLink, X, CheckCircle2, Play, AlertTriangle, Workflow, Loader2, ArrowUpCircle } from 'lucide-react';
import { media as mediaApi, libraries as librariesApi, jobs as jobsApi, automation as autoApi } from '../lib/api.js';
import { useJobComplete } from '../hooks/useJobEvents.js';
import { formatBytes, formatDuration, formatBitrate, resolutionLabel, resolutionColor, codecColor, cn } from '../lib/utils.js';
import MediaDetail from '../components/MediaDetail.jsx';
import EncodeModal from '../components/EncodeModal.jsx';
import VideoPlayer from '../components/VideoPlayer.jsx';
import ExternalLinks from '../components/ExternalLinks.jsx';
import UpgradeModal from '../components/UpgradeModal.jsx';
import UpgradeChip from '../components/UpgradeChip.jsx';
import { useIntegrations, useUpgrades, appFor } from '../hooks/useIntegrations.js';
import socket from '../lib/socket.js';

const RESOLUTION_FILTERS = [
  { label: 'All',   min: null, max: null  },
  { label: '4K',    min: 2160, max: null  },
  { label: '1080p', min: 1080, max: 2159  },
  { label: '720p',  min: 720,  max: 1079  },
  { label: 'SD',    min: null, max: 719   }
];

export default function Library() {
  const [data, setData]         = useState({ data: [], total: 0, pages: 1 });
  const [libraries, setLibraries] = useState([]);
  const [filters, setFilters]   = useState({ search: '', resolution: 0, library_id: '', codec: '', bad_metadata: false, sort: 'filename', order: 'asc', page: 1 });
  const [loading, setLoading]   = useState(false);
  const [selected, setSelected] = useState(new Set()); // checked row IDs
  const [drawerItem, setDrawerItem] = useState(null);
  const [badMetaCount, setBadMetaCount] = useState(0);
  const [codecOptions, setCodecOptions] = useState([]); // [{ codec, count }] from /media/stats
  const [playerItem, setPlayerItem] = useState(null);
  const [encodeFiles, setEncodeFiles] = useState(null); // null = modal closed
  const [upgradeFiles, setUpgradeFiles] = useState(null); // null = modal closed
  const integrations = useIntegrations();
  const { upgrades, refresh: refreshUpgrades } = useUpgrades();
  const canUpgrade = !!(integrations?.radarr || integrations?.sonarr);
  const [toast, setToast] = useState(null); // { message } — auto-dismisses
  const [workflows, setWorkflows]           = useState([]);
  const [showWorkflowPicker, setShowWorkflowPicker] = useState(false); // for batch toolbar
  const [rowWorkflowPicker, setRowWorkflowPicker]   = useState(null);  // mediaId of row picker
  const [runningWorkflow, setRunningWorkflow]       = useState(false);
  const wfPickerRef = useRef(null);

  function showToast(message) {
    setToast({ message });
    setTimeout(() => setToast(t => t?.message === message ? null : t), 4000);
  }

  const fetchMedia = useCallback(async () => {
    setLoading(true);
    try {
      const resFilter = RESOLUTION_FILTERS[filters.resolution];
      const result = await mediaApi.list({
        search: filters.search || undefined,
        library_id: filters.library_id || undefined,
        codec: filters.codec || undefined,
        min_height: resFilter.min || undefined,
        max_height: resFilter.max || undefined,
        bad_metadata: filters.bad_metadata ? '1' : undefined,
        sort: filters.sort,
        order: filters.order,
        page: filters.page,
        limit: 50
      });
      setData(result);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => { fetchMedia(); }, [fetchMedia]);
  useEffect(() => { librariesApi.list().then(setLibraries).catch(() => {}); }, []);
  // Codec choices come from what is actually in the library, so the dropdown never offers
  // a codec with zero files or hides one that exists.
  useEffect(() => { mediaApi.stats().then(s => setCodecOptions(s.codecs || [])).catch(() => {}); }, []);
  useEffect(() => { mediaApi.badMetadataCount().then(r => setBadMetaCount(r.count)).catch(() => {}); }, []);
  useEffect(() => {
    autoApi.list().then(all => {
      setWorkflows(all.filter(wf =>
        wf.enabled && wf.flow_json?.nodes?.some(n => n.data?.triggerType === 'manual')
      ));
    }).catch(() => {});
  }, []);
  useEffect(() => {
    function handleClick(e) {
      if (wfPickerRef.current && !wfPickerRef.current.contains(e.target)) {
        setShowWorkflowPicker(false);
        setRowWorkflowPicker(null);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);
  useJobComplete('scan', fetchMedia);
  // A finished upgrade has replaced the file and re-probed its row — show the new details.
  useEffect(() => {
    const onUpgrade = (e) => { if (e.status === 'completed') fetchMedia(); };
    socket.on('upgrade:update', onUpgrade);
    return () => socket.off('upgrade:update', onUpgrade);
  }, [fetchMedia]);

  function toggleSort(col) {
    setFilters(f => ({ ...f, sort: col, order: f.sort === col && f.order === 'asc' ? 'desc' : 'asc', page: 1 }));
  }

  function toggleRow(id) {
    setSelected(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  function toggleAll() {
    if (selected.size === data.data.length) setSelected(new Set());
    else setSelected(new Set(data.data.map(r => r.id)));
  }

  const selectedRows = data.data.filter(r => selected.has(r.id));

  async function quickVerify(row) {
    await jobsApi.verify({ mediaId: row.id });
  }

  async function runWorkflowOnFiles(workflowId, mediaIds) {
    setRunningWorkflow(true);
    setShowWorkflowPicker(false);
    setRowWorkflowPicker(null);
    try {
      let totalJobs = 0;
      for (const id of mediaIds) {
        const r = await autoApi.run(workflowId, id);
        totalJobs += r.jobsQueued ?? 0;
      }
      const wf = workflows.find(w => w.id === workflowId);
      showToast(`"${wf?.name}" queued ${totalJobs} job${totalJobs !== 1 ? 's' : ''} for ${mediaIds.length} file${mediaIds.length !== 1 ? 's' : ''}`);
      setSelected(new Set());
    } catch {
      showToast('Failed to run workflow — check the Automation page');
    } finally {
      setRunningWorkflow(false);
    }
  }

  const SortIcon = ({ col }) => filters.sort === col
    ? (filters.order === 'asc' ? <ChevronUp size={12} /> : <ChevronDown size={12} />)
    : null;

  return (
    <div className="p-6 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-text-primary">Library</h1>
          <p className="text-text-secondary text-sm mt-0.5">{data.total.toLocaleString()} files</p>
        </div>
        <button onClick={fetchMedia} className="flex items-center gap-2 px-3 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors">
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            type="text"
            placeholder="Search filenames…"
            value={filters.search}
            onChange={e => setFilters(f => ({ ...f, search: e.target.value, page: 1 }))}
            className="w-full bg-surface-800 border border-border rounded-lg pl-9 pr-3 py-2 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:border-indigo-500"
          />
        </div>
        <select
          value={filters.library_id}
          onChange={e => setFilters(f => ({ ...f, library_id: e.target.value, page: 1 }))}
          className="bg-surface-800 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
        >
          <option value="">All Libraries</option>
          {libraries.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <select
          value={filters.codec}
          onChange={e => setFilters(f => ({ ...f, codec: e.target.value, page: 1 }))}
          className="bg-surface-800 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
        >
          <option value="">All Codecs</option>
          {codecOptions.map(c => (
            <option key={c.codec} value={c.codec}>
              {c.codec.toUpperCase()} ({c.count.toLocaleString()})
            </option>
          ))}
        </select>
        <div className="flex bg-surface-800 border border-border rounded-lg overflow-hidden">
          {RESOLUTION_FILTERS.map((r, i) => (
            <button
              key={r.label}
              onClick={() => setFilters(f => ({ ...f, resolution: i, page: 1 }))}
              className={cn('px-3 py-2 text-xs font-medium transition-colors', filters.resolution === i ? 'bg-indigo-600 text-white' : 'text-text-secondary hover:text-text-primary')}
            >
              {r.label}
            </button>
          ))}
        </div>
        {badMetaCount > 0 && (
          <button
            onClick={() => setFilters(f => ({ ...f, bad_metadata: !f.bad_metadata, page: 1 }))}
            className={cn('flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors', filters.bad_metadata ? 'bg-amber-500/20 border-amber-500/50 text-amber-300' : 'bg-surface-800 border-border text-amber-400 hover:border-amber-500/40')}
          >
            <AlertTriangle size={12} />
            Bad Metadata
            <span className={cn('px-1.5 py-0.5 rounded-full text-xs font-bold', filters.bad_metadata ? 'bg-amber-500/30 text-amber-200' : 'bg-amber-500/20 text-amber-400')}>
              {badMetaCount}
            </span>
          </button>
        )}
      </div>

      {/* Batch toolbar */}
      {selected.size > 0 && (
        <div className="flex items-center gap-3 bg-indigo-600/15 border border-indigo-500/30 rounded-xl px-4 py-3">
          <span className="text-indigo-300 text-sm font-medium">{selected.size} selected</span>
          <span className="text-indigo-500 text-sm">·</span>
          <span className="text-indigo-400 text-sm">{formatBytes(selectedRows.reduce((s, r) => s + (r.size || 0), 0))}</span>
          <div className="flex-1" />

          {/* Workflow picker */}
          {workflows.length > 0 && (
            <div className="relative" ref={wfPickerRef}>
              <button
                onClick={() => setShowWorkflowPicker(v => !v)}
                disabled={runningWorkflow}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-700 hover:bg-surface-600 border border-indigo-500/30 text-indigo-300 hover:text-indigo-200 rounded-lg text-xs font-medium transition-colors disabled:opacity-50"
              >
                {runningWorkflow ? <Loader2 size={13} className="animate-spin" /> : <Workflow size={13} />}
                Run Workflow
                <ChevronDown size={11} className={cn('transition-transform', showWorkflowPicker ? 'rotate-180' : '')} />
              </button>
              {showWorkflowPicker && (
                <div className="absolute right-0 top-full mt-1 w-64 bg-surface-800 border border-border rounded-xl shadow-2xl z-50 overflow-hidden">
                  <p className="text-text-muted text-[10px] font-semibold uppercase tracking-widest px-3 pt-3 pb-1.5">
                    Choose workflow — {selected.size} file{selected.size !== 1 ? 's' : ''}
                  </p>
                  {workflows.map(wf => (
                    <button key={wf.id}
                      onClick={() => runWorkflowOnFiles(wf.id, [...selected])}
                      className="w-full text-left px-3 py-2.5 hover:bg-surface-700 transition-colors border-t border-border/50 first:border-0">
                      <p className="text-text-primary text-sm font-medium">{wf.name}</p>
                      <p className="text-text-muted text-xs mt-0.5">
                        {wf.flow_json?.nodes?.filter(n => n.data?.type === 'action').length ?? 0} action{(wf.flow_json?.nodes?.filter(n => n.data?.type === 'action').length ?? 0) !== 1 ? 's' : ''}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {canUpgrade && (
            <button
              onClick={() => setUpgradeFiles(selectedRows)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-700 hover:bg-surface-600 border border-indigo-500/30 text-indigo-300 hover:text-indigo-200 rounded-lg text-xs font-medium transition-colors"
            >
              <ArrowUpCircle size={13} /> Upgrade {selected.size}
            </button>
          )}
          <button
            onClick={() => setEncodeFiles(selectedRows)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium transition-colors"
          >
            <Cpu size={13} /> Encode {selected.size} Files
          </button>
          <button onClick={() => setSelected(new Set())} className="p-1.5 text-indigo-400 hover:text-indigo-300">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Table */}
      <div className="bg-surface-800 border border-border rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="px-4 py-3 w-10">
                  <input
                    type="checkbox"
                    checked={selected.size === data.data.length && data.data.length > 0}
                    onChange={toggleAll}
                    className="w-3.5 h-3.5 accent-indigo-500"
                  />
                </th>
                {[
                  { key: 'filename',    label: 'Filename'   },
                  { key: 'height',      label: 'Resolution' },
                  { key: 'video_codec', label: 'Codec'      },
                  { key: 'size',        label: 'Size'       },
                  { key: 'duration',    label: 'Duration'   },
                  { key: 'bitrate',     label: 'Bitrate'    }
                ].map(col => (
                  <th
                    key={col.key}
                    onClick={() => toggleSort(col.key)}
                    className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium cursor-pointer hover:text-text-secondary select-none"
                  >
                    <span className="flex items-center gap-1">{col.label}<SortIcon col={col.key} /></span>
                  </th>
                ))}
                <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && data.data.length === 0 ? (
                <tr><td colSpan={8} className="text-center py-12 text-text-muted">Loading…</td></tr>
              ) : data.data.length === 0 ? (
                <tr><td colSpan={8} className="text-center py-12 text-text-muted">No files found. Add a library in Settings and run a scan.</td></tr>
              ) : data.data.map(row => (
                <tr
                  key={row.id}
                  className={cn('border-b border-border/50 transition-colors', selected.has(row.id) ? 'bg-indigo-500/5' : 'hover:bg-surface-700/50')}
                >
                  <td className="px-4 py-3" onClick={e => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selected.has(row.id)}
                      onChange={() => toggleRow(row.id)}
                      className="w-3.5 h-3.5 accent-indigo-500"
                    />
                  </td>
                  <td className="px-4 py-3 max-w-xs cursor-pointer" onClick={() => setDrawerItem(row)}>
                    <div className="flex items-center gap-1.5">
                      <p className="text-text-primary font-medium truncate" title={row.filename}>{row.filename}</p>
                      {row.duration > 86400 && <AlertTriangle size={12} className="text-amber-400 flex-shrink-0" title="Bad metadata — duration is corrupt, file may need re-download" />}
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className="text-text-muted text-xs truncate">{row.library_name}</p>
                      {upgrades.get(row.id) && <UpgradeChip upgrade={upgrades.get(row.id)} onChange={refreshUpgrades} />}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={cn('px-2 py-0.5 rounded text-xs font-medium', resolutionColor(row.height, row.width))}>
                      {resolutionLabel(row.height, row.width)}{row.width && row.height ? ` (${row.width}×${row.height})` : ''}
                    </span>
                    {row.hdr === 1 && <span className="ml-1 px-1.5 py-0.5 rounded text-xs bg-amber-500/20 text-amber-300 border border-amber-500/30">HDR</span>}
                  </td>
                  <td className="px-4 py-3">
                    <span className={cn('px-2 py-0.5 rounded text-xs font-medium uppercase', codecColor(row.video_codec))}>
                      {row.video_codec || '—'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-text-secondary">{formatBytes(row.size)}</td>
                  <td className="px-4 py-3 text-text-secondary">{formatDuration(row.duration)}</td>
                  <td className="px-4 py-3 text-text-secondary">{formatBitrate(row.bitrate)}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                      <button title="Open details" onClick={() => setDrawerItem(row)} className="p-1.5 rounded hover:bg-surface-600 text-text-muted hover:text-text-primary transition-colors">
                        <ExternalLink size={14} />
                      </button>
                      <button title="Encode" onClick={() => setEncodeFiles([row])} className="p-1.5 rounded hover:bg-indigo-500/20 text-text-muted hover:text-indigo-400 transition-colors">
                        <Cpu size={14} />
                      </button>
                      <button title="Verify integrity" onClick={() => quickVerify(row)} className="p-1.5 rounded hover:bg-green-500/20 text-text-muted hover:text-green-400 transition-colors">
                        <ScanLine size={14} />
                      </button>
                      <button title="Play" onClick={() => setPlayerItem(row)} className="p-1.5 rounded hover:bg-purple-500/20 text-text-muted hover:text-purple-400 transition-colors">
                        <Play size={14} />
                      </button>
                      {appFor(integrations, row) && (
                        <button title="Upgrade — ask Radarr/Sonarr for a better copy" onClick={() => setUpgradeFiles([row])} className="p-1.5 rounded hover:bg-sky-500/20 text-text-muted hover:text-sky-400 transition-colors">
                          <ArrowUpCircle size={14} />
                        </button>
                      )}
                      <ExternalLinks row={row} status={integrations} size={14} />
                      {workflows.length > 0 && (
                        <div className="relative">
                          <button title="Run workflow"
                            onClick={() => setRowWorkflowPicker(p => p === row.id ? null : row.id)}
                            className="p-1.5 rounded hover:bg-emerald-500/20 text-text-muted hover:text-emerald-400 transition-colors">
                            <Workflow size={14} />
                          </button>
                          {rowWorkflowPicker === row.id && (
                            <div ref={wfPickerRef} className="absolute right-0 top-full mt-1 w-56 bg-surface-800 border border-border rounded-xl shadow-2xl z-50 overflow-hidden">
                              <p className="text-text-muted text-[10px] font-semibold uppercase tracking-widest px-3 pt-2.5 pb-1">Run workflow</p>
                              {workflows.map(wf => (
                                <button key={wf.id}
                                  onClick={() => runWorkflowOnFiles(wf.id, [row.id])}
                                  className="w-full text-left px-3 py-2.5 hover:bg-surface-700 transition-colors border-t border-border/50 first:border-0">
                                  <p className="text-text-primary text-sm">{wf.name}</p>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {data.pages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-border">
            <p className="text-text-muted text-xs">Page {filters.page} of {data.pages} — {data.total.toLocaleString()} total</p>
            <div className="flex gap-2">
              <button onClick={() => setFilters(f => ({ ...f, page: f.page - 1 }))} disabled={filters.page <= 1}
                className="px-3 py-1.5 bg-surface-700 hover:bg-surface-600 disabled:opacity-40 disabled:cursor-not-allowed rounded text-xs text-text-secondary">
                Previous
              </button>
              <button onClick={() => setFilters(f => ({ ...f, page: f.page + 1 }))} disabled={filters.page >= data.pages}
                className="px-3 py-1.5 bg-surface-700 hover:bg-surface-600 disabled:opacity-40 disabled:cursor-not-allowed rounded text-xs text-text-secondary">
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Media detail drawer */}
      {drawerItem && (
        <MediaDetail
          media={drawerItem}
          onClose={() => setDrawerItem(null)}
          onJobQueued={(jobId, key) => showToast(labelForJobKey(key) + ' queued — track progress on the Jobs page')}
          onMediaUpdated={(fresh) => { setDrawerItem(fresh); showToast('File rescanned — metadata refreshed'); }}
        />
      )}

      {upgradeFiles && (
        <UpgradeModal
          files={upgradeFiles}
          onClose={() => setUpgradeFiles(null)}
          onDone={(res) => { refreshUpgrades(); if (res?.requested) setSelected(new Set()); }}
        />
      )}

      {/* Video player modal */}
      {playerItem && (
        <VideoPlayer media={playerItem} onClose={() => setPlayerItem(null)} />
      )}

      {/* Encode modal */}
      {encodeFiles && (
        <EncodeModal
          files={encodeFiles}
          onClose={() => setEncodeFiles(null)}
          onQueued={() => { setEncodeFiles(null); setSelected(new Set()); }}
        />
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-surface-800 border border-green-500/40 text-text-primary text-sm rounded-lg shadow-xl px-4 py-3 flex items-center gap-2.5 max-w-lg animate-in fade-in slide-in-from-bottom-2 duration-200">
          <CheckCircle2 size={16} className="text-green-400 flex-shrink-0" />
          <span>{toast.message}</span>
          <button
            onClick={() => setToast(null)}
            className="ml-2 text-text-muted hover:text-text-primary flex-shrink-0"
            aria-label="Dismiss"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

function labelForJobKey(key) {
  if (!key) return 'Job';
  if (key === 'track-remove') return 'Track removal';
  if (key === 'audio-patch') return 'Audio patch';
  if (key === 'encode' || key === 'encode-av1') return 'Encode';
  if (key === 'verify') return 'Verify';
  if (key === 'audio-sync') return 'Audio sync fix';
  if (key.startsWith('sub-rm-')) return 'Subtitle removal';
  if (key.startsWith('audio-rm-')) return 'Audio removal';
  if (key.startsWith('sub-')) return 'Subtitle extract';
  return 'Job';
}

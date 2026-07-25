import { useState, useRef, useCallback, useEffect } from 'react';
import { Tag, Eye, Check, RotateCcw, ChevronRight, Film, Tv, HelpCircle, RefreshCw } from 'lucide-react';
import { naming as namingApi, libraries as librariesApi } from '../lib/api.js';
import { timeAgo, cn } from '../lib/utils.js';

const TOKENS = [
  { token: '{Title}',      desc: 'Parsed title'        },
  { token: '{Year}',       desc: 'Year (movies)'       },
  { token: '{Season}',     desc: 'Season number (TV)'  },
  { token: '{Episode}',    desc: 'Episode number (TV)' },
  { token: '{Resolution}', desc: '4K / 1080p / etc.'   },
  { token: '{Codec}',      desc: 'H265 / H264 etc.'    }
];

const TYPE_ICON  = { tv: Tv, movie: Film, unknown: HelpCircle };
const TYPE_COLOR = { tv: 'bg-blue-500/20 text-blue-300', movie: 'bg-purple-500/20 text-purple-300', unknown: 'bg-surface-700 text-text-muted' };

export default function Naming() {
  const [pattern, setPattern]     = useState('{Title} ({Year})');
  const [previews, setPreviews]   = useState([]);
  const [selected, setSelected]   = useState(new Set());
  const [showAll, setShowAll]     = useState(false);
  const [loading, setLoading]     = useState(false);
  const [applying, setApplying]   = useState(false);
  const [lastResult, setLastResult] = useState(null);
  const [log, setLog]             = useState([]);
  const [libraries, setLibraries] = useState([]);
  const [libraryId, setLibraryId] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    librariesApi.list().then(setLibraries).catch(() => {});
    fetchLog();
  }, []);

  function fetchLog() {
    namingApi.log().then(setLog).catch(() => {});
  }

  const fetchPreview = useCallback(() => {
    if (!pattern.trim()) return;
    setLoading(true);
    namingApi.preview({ pattern, library_id: libraryId || undefined })
      .then(r => {
        setPreviews(r.previews);
        setSelected(new Set(r.previews.filter(p => p.changed).map(p => p.id)));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [pattern, libraryId]);

  function insertToken(token) {
    const el = inputRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end   = el.selectionEnd;
    const next  = pattern.slice(0, start) + token + pattern.slice(end);
    setPattern(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  function toggleRow(id) {
    setSelected(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  const visiblePreviews = showAll ? previews : previews.filter(p => p.changed);

  function toggleAll() {
    const visible = visiblePreviews.filter(p => p.changed).map(p => p.id);
    const allSelected = visible.every(id => selected.has(id));
    setSelected(allSelected ? new Set() : new Set(visible));
  }

  async function applyRenames() {
    const ids = [...selected].filter(id => previews.find(p => p.id === id)?.changed);
    if (ids.length === 0) return;
    setApplying(true);
    setLastResult(null);
    try {
      const r = await namingApi.apply({ pattern, fileIds: ids });
      setLastResult(r);
      fetchLog();
      fetchPreview(); // refresh preview after rename
    } catch (err) {
      setLastResult({ error: err.response?.data?.error || err.message });
    } finally {
      setApplying(false);
    }
  }

  async function undoBatch(batchId) {
    try {
      const r = await namingApi.undo(batchId);
      setLastResult({ restored: r.restored, errors: r.errors });
      fetchLog();
      fetchPreview();
    } catch (err) {
      setLastResult({ error: err.response?.data?.error || err.message });
    }
  }

  const changedCount = previews.filter(p => p.changed).length;
  const selectedChanged = [...selected].filter(id => previews.find(p => p.id === id)?.changed).length;

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-xl font-bold text-text-primary">Media Naming</h1>
        <p className="text-text-secondary text-sm mt-0.5">Rename files using a consistent pattern</p>
      </div>

      {/* Pattern builder */}
      <div className="bg-surface-800 border border-border rounded-xl p-5 space-y-4">
        <div>
          <label className="text-text-secondary text-xs uppercase tracking-wider font-medium block mb-2">Naming Pattern</label>
          <div className="flex gap-2">
            <input
              ref={inputRef}
              type="text"
              value={pattern}
              onChange={e => setPattern(e.target.value)}
              placeholder="{Title} ({Year})"
              className="flex-1 bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary font-mono placeholder-text-muted focus:outline-none focus:border-indigo-500"
            />
            {libraryId !== undefined && (
              <select
                value={libraryId}
                onChange={e => setLibraryId(e.target.value)}
                className="bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
              >
                <option value="">All Libraries</option>
                {libraries.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            )}
            <button
              onClick={fetchPreview}
              disabled={loading}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-60"
            >
              <Eye size={14} />
              Preview
            </button>
          </div>
        </div>

        {/* Token chips */}
        <div>
          <p className="text-text-muted text-xs mb-2">Click a token to insert it at cursor:</p>
          <div className="flex flex-wrap gap-2">
            {TOKENS.map(({ token, desc }) => (
              <button
                key={token}
                onClick={() => insertToken(token)}
                title={desc}
                className="px-2.5 py-1 bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/30 text-indigo-300 rounded text-xs font-mono transition-colors"
              >
                {token}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2">
            {TOKENS.map(({ token, desc }) => (
              <span key={token} className="text-text-muted text-xs"><span className="text-indigo-400 font-mono">{token}</span> = {desc}</span>
            ))}
          </div>
        </div>
      </div>

      {/* Last apply result */}
      {lastResult && (
        <div className={cn(
          'rounded-xl border px-4 py-3 text-sm',
          lastResult.error ? 'bg-red-500/10 border-red-500/30 text-red-300' : 'bg-green-500/10 border-green-500/30 text-green-300'
        )}>
          {lastResult.error
            ? `Error: ${lastResult.error}`
            : lastResult.restored !== undefined
              ? `Undone: ${lastResult.restored} files restored${lastResult.errors?.length ? `, ${lastResult.errors.length} errors` : ''}`
              : `Renamed ${lastResult.renamed} files${lastResult.skipped ? `, ${lastResult.skipped} unchanged` : ''}${lastResult.errors?.length ? `, ${lastResult.errors.length} errors` : ''}`
          }
        </div>
      )}

      {/* Preview table */}
      {previews.length > 0 && (
        <div className="bg-surface-800 border border-border rounded-xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3 border-b border-border">
            <div className="flex items-center gap-3">
              <p className="text-text-primary text-sm font-medium">
                {changedCount} files will be renamed
                {selectedChanged !== changedCount && ` (${selectedChanged} selected)`}
              </p>
              <button
                onClick={() => setShowAll(v => !v)}
                className="text-text-muted text-xs hover:text-text-secondary transition-colors"
              >
                {showAll ? 'Show changed only' : `Show all ${previews.length}`}
              </button>
            </div>
            <button
              onClick={applyRenames}
              disabled={applying || selectedChanged === 0}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
            >
              <Check size={14} />
              {applying ? 'Renaming…' : `Apply ${selectedChanged} Rename${selectedChanged !== 1 ? 's' : ''}`}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="px-4 py-3 w-10">
                    <input
                      type="checkbox"
                      checked={visiblePreviews.filter(p => p.changed).every(p => selected.has(p.id)) && visiblePreviews.some(p => p.changed)}
                      onChange={toggleAll}
                      className="w-3.5 h-3.5 accent-indigo-500"
                    />
                  </th>
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Type</th>
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Current Filename</th>
                  <th className="px-2 py-3 w-6" />
                  <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Proposed Filename</th>
                </tr>
              </thead>
              <tbody>
                {visiblePreviews.map(p => {
                  const TypeIcon = TYPE_ICON[p.type] || HelpCircle;
                  return (
                    <tr
                      key={p.id}
                      className={cn(
                        'border-b border-border/50 transition-colors',
                        p.changed
                          ? selected.has(p.id) ? 'bg-indigo-500/5' : 'hover:bg-surface-700/40'
                          : 'opacity-40'
                      )}
                    >
                      <td className="px-4 py-2.5">
                        {p.changed && (
                          <input
                            type="checkbox"
                            checked={selected.has(p.id)}
                            onChange={() => toggleRow(p.id)}
                            className="w-3.5 h-3.5 accent-indigo-500"
                          />
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={cn('inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium', TYPE_COLOR[p.type])}>
                          <TypeIcon size={10} />
                          {p.type}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 max-w-xs">
                        <p className="text-text-secondary text-xs truncate font-mono" title={p.currentFilename}>{p.currentFilename}</p>
                      </td>
                      <td className="px-2 py-2.5">
                        {p.changed && <ChevronRight size={12} className="text-indigo-400" />}
                      </td>
                      <td className="px-4 py-2.5 max-w-xs">
                        {p.changed
                          ? <p className="text-text-primary text-xs truncate font-mono font-medium" title={p.proposedFilename}>{p.proposedFilename}</p>
                          : <p className="text-text-muted text-xs">No change</p>
                        }
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Undo log */}
      {log.length > 0 && (
        <div className="bg-surface-800 border border-border rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-border flex items-center justify-between">
            <h2 className="text-text-primary text-sm font-medium">Rename History</h2>
            <button onClick={fetchLog} className="text-text-muted hover:text-text-secondary">
              <RefreshCw size={13} />
            </button>
          </div>
          <div className="divide-y divide-border/50">
            {log.map(entry => (
              <div key={entry.batch_id} className="flex items-center justify-between px-5 py-3">
                <div>
                  <p className="text-text-primary text-sm">{entry.count} files renamed</p>
                  <p className="text-text-muted text-xs">{timeAgo(entry.renamed_at)}</p>
                </div>
                <button
                  onClick={() => undoBatch(entry.batch_id)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-xs transition-colors"
                >
                  <RotateCcw size={12} />
                  Undo
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {previews.length === 0 && !loading && (
        <div className="bg-surface-800 border border-border rounded-xl p-12 text-center">
          <Tag className="mx-auto mb-3 text-text-muted" size={40} />
          <p className="text-text-primary font-medium mb-1">Build your pattern and click Preview</p>
          <p className="text-text-secondary text-sm">Choose tokens above, then preview how your files will be renamed before applying.</p>
        </div>
      )}
    </div>
  );
}

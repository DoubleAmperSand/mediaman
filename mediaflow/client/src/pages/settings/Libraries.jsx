import { useEffect, useState, useCallback } from 'react';
import {
  Plus, Trash2, Play, FolderOpen, Film, Tv, HelpCircle,
  Loader2, ChevronRight, ChevronUp, Folder
} from 'lucide-react';
import { libraries as librariesApi, browse as browseApi } from '../../lib/api.js';
import { formatBytes, timeAgo, cn } from '../../lib/utils.js';

const CATEGORY_ICONS = { movies: Film, tv: Tv, unknown: HelpCircle };

export default function Libraries() {
  const [libraries, setLibraries] = useState([]);
  const [form, setForm] = useState({ name: '', path: '', category: 'unknown' });
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState({});
  const [scanQueued, setScanQueued] = useState({});
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const [browseOpen, setBrowseOpen] = useState(false);
  const [browsePath, setBrowsePath] = useState('/');
  const [browseDirs, setBrowseDirs] = useState([]);
  const [browseParent, setBrowseParent] = useState(null);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseError, setBrowseError] = useState('');

  const navigateTo = useCallback(async (path) => {
    setBrowseLoading(true);
    setBrowseError('');
    try {
      const data = await browseApi.dirs(path);
      setBrowsePath(data.path);
      setBrowseParent(data.parent);
      setBrowseDirs(data.dirs);
    } catch (err) {
      setBrowseError(err.response?.data?.error || 'Cannot read directory');
    } finally {
      setBrowseLoading(false);
    }
  }, []);

  function openBrowser() {
    setBrowseOpen(true);
    navigateTo(form.path || '/mnt');
  }

  function selectDir(path) {
    setForm(f => ({ ...f, path }));
    setBrowseOpen(false);
  }

  function refresh() {
    librariesApi.list().then(setLibraries).catch(() => {});
  }

  useEffect(() => { refresh(); }, []);

  async function addLibrary(e) {
    e.preventDefault();
    setError('');
    try {
      await librariesApi.add(form);
      setForm({ name: '', path: '', category: 'unknown' });
      refresh();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to add library');
    }
  }

  async function removeLibrary(id) {
    await librariesApi.remove(id);
    setConfirmDeleteId(null);
    refresh();
  }

  async function scanLibrary(lib) {
    setScanning(s => ({ ...s, [lib.id]: true }));
    setScanQueued(s => ({ ...s, [lib.id]: false }));
    try {
      await librariesApi.scan(lib.id);
      setScanQueued(s => ({ ...s, [lib.id]: true }));
      setTimeout(() => setScanQueued(s => ({ ...s, [lib.id]: false })), 3000);
    } finally {
      setScanning(s => ({ ...s, [lib.id]: false }));
      refresh();
    }
  }

  return (
    <>
    <div className="p-6 max-w-4xl space-y-6">

      {/* Media Libraries */}
      <section className="bg-surface-800 border border-border rounded-xl p-5">
        <h2 className="text-text-primary font-semibold text-sm mb-4 flex items-center gap-2">
          <FolderOpen size={16} className="text-indigo-400" />
          Media Libraries
        </h2>

        <form onSubmit={addLibrary} className="space-y-3 mb-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-text-muted text-xs block mb-1">Library Name</label>
              <input
                required type="text" placeholder="e.g. Movies"
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="text-text-muted text-xs block mb-1">Category</label>
              <select
                value={form.category}
                onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
                className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
              >
                <option value="movies">Movies</option>
                <option value="tv">TV Shows</option>
                <option value="unknown">Other</option>
              </select>
            </div>
          </div>
          <div>
            <label className="text-text-muted text-xs block mb-1">Path on Server</label>
            <div className="flex gap-2">
              <input
                required type="text" placeholder="e.g. /mnt/user/Movies"
                value={form.path}
                onChange={e => setForm(f => ({ ...f, path: e.target.value }))}
                className="flex-1 bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:border-indigo-500 font-mono"
              />
              <button
                type="button" onClick={openBrowser}
                className="flex items-center gap-1.5 px-3 py-2 bg-surface-700 hover:bg-surface-600 border border-border rounded-lg text-sm text-text-secondary hover:text-text-primary transition-colors flex-shrink-0"
              >
                <FolderOpen size={15} /> Browse
              </button>
            </div>
            <p className="text-text-muted text-xs mt-1">Full path as it appears on the server (e.g. <code className="font-mono">/mnt/user/TV</code>)</p>
          </div>

          {error && <div className="bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2 text-red-400 text-sm">{error}</div>}

          <button type="submit" className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium transition-colors">
            <Plus size={15} /> Add Library
          </button>
        </form>

        {libraries.length === 0 ? (
          <p className="text-text-muted text-sm text-center py-6 border border-dashed border-border rounded-lg">
            No libraries configured yet. Add your first media folder above.
          </p>
        ) : (
          <div className="space-y-2">
            {libraries.map(lib => {
              const Icon = CATEGORY_ICONS[lib.category] || HelpCircle;
              return (
                <div key={lib.id} className="flex items-center gap-3 p-3 bg-surface-900 rounded-lg border border-border/60">
                  <div className="w-8 h-8 rounded-lg bg-surface-700 flex items-center justify-center flex-shrink-0">
                    <Icon size={16} className="text-text-secondary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-text-primary text-sm font-medium">{lib.name}</p>
                    <p className="text-text-muted text-xs font-mono truncate">{lib.path}</p>
                    <p className="text-text-muted text-xs mt-0.5">
                      {lib.file_count?.toLocaleString() || 0} files
                      {lib.total_size ? ` · ${formatBytes(lib.total_size)}` : ''}
                      {lib.last_scan ? ` · Scanned ${timeAgo(lib.last_scan)}` : ' · Never scanned'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    {confirmDeleteId === lib.id ? (
                      <>
                        <span className="text-text-muted text-xs mr-1">Delete?</span>
                        <button
                          onClick={() => removeLibrary(lib.id)}
                          className="px-2.5 py-1.5 bg-red-600/20 hover:bg-red-600/30 text-red-400 rounded text-xs font-medium transition-colors"
                        >
                          Delete
                        </button>
                        <button
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1.5 bg-surface-700 hover:bg-surface-600 text-text-secondary rounded text-xs font-medium transition-colors"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          onClick={() => scanLibrary(lib)} disabled={scanning[lib.id]}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-400 rounded text-xs font-medium transition-colors disabled:opacity-50"
                        >
                          <Play size={12} className={scanning[lib.id] ? 'animate-spin' : ''} />
                          {scanning[lib.id] ? 'Queuing…' : scanQueued[lib.id] ? 'Queued!' : 'Scan'}
                        </button>
                        <button
                          onClick={() => setConfirmDeleteId(lib.id)}
                          className="p-1.5 hover:bg-red-500/20 text-text-muted hover:text-red-400 rounded transition-colors"
                        >
                          <Trash2 size={14} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

    </div>

    {/* Directory Browser Modal */}
    {browseOpen && (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setBrowseOpen(false)} />
        <div className="relative bg-surface-800 border border-border rounded-xl shadow-2xl w-full max-w-lg flex flex-col" style={{ maxHeight: '70vh' }}>
          <div className="flex items-center gap-3 px-4 py-3 border-b border-border flex-shrink-0">
            <FolderOpen size={16} className="text-indigo-400 flex-shrink-0" />
            <span className="text-text-primary text-sm font-medium flex-1 font-mono truncate" title={browsePath}>{browsePath}</span>
            <button onClick={() => setBrowseOpen(false)} className="text-text-muted hover:text-text-primary text-lg leading-none ml-2">✕</button>
          </div>
          <div className="flex items-center gap-2 px-4 py-2 border-b border-border flex-shrink-0">
            <button disabled={!browseParent || browseLoading} onClick={() => navigateTo(browseParent)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 bg-surface-700 hover:bg-surface-600 rounded text-xs text-text-secondary hover:text-text-primary transition-colors disabled:opacity-40"
            >
              <ChevronUp size={13} /> Up
            </button>
            <button onClick={() => selectDir(browsePath)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 rounded text-xs text-white font-medium transition-colors ml-auto"
            >
              Select this folder
            </button>
          </div>
          <div className="overflow-y-auto flex-1 p-2">
            {browseLoading && <div className="flex items-center justify-center py-10 text-text-muted text-sm gap-2"><Loader2 size={16} className="animate-spin" /> Loading…</div>}
            {browseError && <div className="text-red-400 text-sm px-3 py-6 text-center">{browseError}</div>}
            {!browseLoading && !browseError && browseDirs.length === 0 && <div className="text-text-muted text-sm text-center py-8">No subdirectories</div>}
            {!browseLoading && browseDirs.map(d => (
              <button key={d.path} onClick={() => navigateTo(d.path)}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-surface-700 text-left group transition-colors"
              >
                <Folder size={15} className="text-amber-400 flex-shrink-0" />
                <span className="text-text-primary text-sm flex-1 truncate">{d.name}</span>
                <ChevronRight size={13} className="text-text-muted opacity-0 group-hover:opacity-100 flex-shrink-0" />
              </button>
            ))}
          </div>
        </div>
      </div>
    )}
    </>
  );
}

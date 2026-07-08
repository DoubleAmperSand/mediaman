import { useEffect, useState } from 'react';
import { Wrench, Languages, Mic2, Eraser, Eye, Play, CheckCircle2, ChevronRight, AlertTriangle, X } from 'lucide-react';
import { audiotools as audiotoolsApi, libraries as librariesApi } from '../lib/api.js';
import { cn } from '../lib/utils.js';

const CODECS   = ['copy', 'aac', 'ac3', 'mp3'];
const BITRATES = ['original', '128k', '192k', '256k', '320k', '640k'];

const LANG_OPTIONS = [
  { code: 'eng', label: 'English'        },
  { code: 'ger', label: 'German'         },
  { code: 'fra', label: 'French'         },
  { code: 'spa', label: 'Spanish'        },
  { code: 'ita', label: 'Italian'        },
  { code: 'jpn', label: 'Japanese'       },
  { code: 'kor', label: 'Korean'         },
  { code: 'chi', label: 'Chinese'        },
  { code: 'rus', label: 'Russian'        },
  { code: 'por', label: 'Portuguese'     },
  { code: 'dut', label: 'Dutch'          },
  { code: 'und', label: 'Unknown/Clear'  }
];

const COND_CODECS = ['any', 'aac', 'ac3', 'mp3', 'dts', 'truehd', 'eac3'];

// ─── default state ────────────────────────────────────────────────────────────
const DEFAULT_CONDITIONS = { library_id: '', language: 'any', codec: 'any' };
const DEFAULT_ACTIONS    = {
  language: '',       // '' = no change
  codec: '',          // '' = no change
  bitrate: 'original',
  stereoDownmix: false,
  title: null,        // null = no change, '' = clear, string = set
  clearHandler: false
};

export default function AudioTools() {
  const [libraries,    setLibraries]    = useState([]);
  const [conditions,   setConditions]   = useState(DEFAULT_CONDITIONS);
  const [actions,      setActions]      = useState(DEFAULT_ACTIONS);
  const [replaceOrig,  setReplaceOrig]  = useState(false);
  const [simResult,    setSimResult]    = useState(null);
  const [simLoading,   setSimLoading]   = useState(false);
  const [applying,     setApplying]     = useState(false);
  const [applyResult,  setApplyResult]  = useState(null);
  const [setTitleMode, setSetTitleMode] = useState(false); // toggle title action

  useEffect(() => { librariesApi.list().then(setLibraries).catch(() => {}); }, []);

  function setCond(k, v) { setConditions(c => ({ ...c, [k]: v })); setSimResult(null); }
  function setAct(k, v)  { setActions(a => ({ ...a, [k]: v }));    setSimResult(null); }

  const actionsEmpty = !actions.language && !actions.codec &&
    !actions.stereoDownmix && actions.title === null && !actions.clearHandler;

  async function simulate() {
    if (actionsEmpty) return;
    setSimLoading(true);
    setSimResult(null);
    setApplyResult(null);
    try {
      const r = await audiotoolsApi.preview({ conditions, actions });
      setSimResult(r);
    } catch (_) {}
    finally { setSimLoading(false); }
  }

  async function applyAll() {
    setApplying(true);
    setApplyResult(null);
    try {
      const r = await audiotoolsApi.applyBulk({ conditions, actions, replaceOriginal: replaceOrig });
      setApplyResult(r);
      setSimResult(null);
    } catch (err) {
      setApplyResult({ error: err.response?.data?.error || err.message });
    } finally { setApplying(false); }
  }

  return (
    <div className="p-6 space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-bold text-text-primary">Audio Tools</h1>
        <p className="text-text-secondary text-sm mt-0.5">Bulk patch codecs, fix language flags, and scrub metadata</p>
      </div>

      {/* ── STEP 1 — Conditions ─────────────────────────────────────────────── */}
      <Section icon={<span className="text-indigo-400 font-bold text-xs">1</span>} title="Target — Which files and tracks to affect">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Library">
            <Select value={conditions.library_id} onChange={v => setCond('library_id', v)}>
              <option value="">All Libraries</option>
              {libraries.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label="Track language is">
            <Select value={conditions.language} onChange={v => setCond('language', v)}>
              <option value="any">Any language</option>
              {LANG_OPTIONS.map(l => <option key={l.code} value={l.code}>{l.label} ({l.code})</option>)}
            </Select>
          </Field>
          <Field label="Track codec is">
            <Select value={conditions.codec} onChange={v => setCond('codec', v)}>
              {COND_CODECS.map(c => <option key={c} value={c}>{c === 'any' ? 'Any codec' : c.toUpperCase()}</option>)}
            </Select>
          </Field>
        </div>
        <p className="text-text-muted text-xs mt-2">
          Conditions are combined with AND — only tracks matching <em>all</em> conditions are patched.
          Leave a condition on "Any" to ignore it.
        </p>
      </Section>

      {/* ── STEP 2 — Actions ────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">

        {/* Language Fix */}
        <ActionCard
          icon={<Languages size={16} className="text-blue-400" />}
          title="Fix Language Flag"
          color="blue"
          active={!!actions.language}
        >
          <Field label="Set language to">
            <Select value={actions.language} onChange={v => setAct('language', v)}>
              <option value="">(no change)</option>
              {LANG_OPTIONS.map(l => <option key={l.code} value={l.code}>{l.label} ({l.code})</option>)}
            </Select>
          </Field>
        </ActionCard>

        {/* Codec Convert */}
        <ActionCard
          icon={<Mic2 size={16} className="text-purple-400" />}
          title="Convert Audio"
          color="purple"
          active={!!actions.codec || actions.stereoDownmix}
        >
          <Field label="Convert codec to">
            <Select value={actions.codec} onChange={v => setAct('codec', v)}>
              <option value="">(no change)</option>
              {CODECS.map(c => <option key={c} value={c}>{c === 'copy' ? 'Copy (no re-encode)' : c.toUpperCase()}</option>)}
            </Select>
          </Field>
          <Field label="Bitrate">
            <Select value={actions.bitrate} onChange={v => setAct('bitrate', v)} disabled={!actions.codec || actions.codec === 'copy'}>
              {BITRATES.map(b => <option key={b} value={b}>{b === 'original' ? 'Original' : b}</option>)}
            </Select>
          </Field>
          <Toggle
            label="Stereo downmix (2-channel)"
            checked={actions.stereoDownmix}
            onChange={v => setAct('stereoDownmix', v)}
          />
        </ActionCard>

        {/* Metadata Scrub */}
        <ActionCard
          icon={<Eraser size={16} className="text-amber-400" />}
          title="Scrub Metadata"
          color="amber"
          active={actions.title !== null || actions.clearHandler}
        >
          <Toggle
            label="Clear handler_name tags"
            checked={actions.clearHandler}
            onChange={v => setAct('clearHandler', v)}
          />
          <div className="mt-3">
            <Toggle
              label="Set track title"
              checked={setTitleMode}
              onChange={v => { setSetTitleMode(v); setAct('title', v ? '' : null); }}
            />
            {setTitleMode && (
              <input
                type="text"
                placeholder="Leave blank to clear title"
                value={actions.title || ''}
                onChange={e => setAct('title', e.target.value)}
                className="mt-2 w-full bg-surface-900 border border-border rounded-lg px-3 py-1.5 text-xs text-text-primary placeholder-text-muted focus:outline-none focus:border-indigo-500"
              />
            )}
          </div>
        </ActionCard>
      </div>

      {/* ── STEP 3 — Output & Actions ───────────────────────────────────────── */}
      <Section icon={<span className="text-indigo-400 font-bold text-xs">3</span>} title="Output">
        <div className="flex items-center gap-4 flex-wrap">
          <Toggle
            label="Replace original files (no backup)"
            checked={replaceOrig}
            onChange={setReplaceOrig}
            warn
          />
          <div className="flex-1" />
          <button
            onClick={simulate}
            disabled={simLoading || actionsEmpty}
            className="flex items-center gap-2 px-4 py-2 bg-surface-700 hover:bg-surface-600 text-text-primary rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
          >
            <Eye size={15} className={simLoading ? 'animate-pulse' : ''} />
            {simLoading ? 'Scanning…' : 'Simulate'}
          </button>
          <button
            onClick={applyAll}
            disabled={applying || actionsEmpty}
            className="flex items-center gap-2 px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
          >
            <Play size={15} />
            {applying ? 'Queueing…' : 'Apply to Library'}
          </button>
        </div>

        {actionsEmpty && (
          <p className="text-text-muted text-xs mt-2 flex items-center gap-1.5">
            <AlertTriangle size={12} /> Enable at least one action above before simulating or applying.
          </p>
        )}
      </Section>

      {/* ── Apply result ────────────────────────────────────────────────────── */}
      {applyResult && (
        <div className={cn(
          'rounded-xl border px-4 py-3 text-sm flex items-center gap-2',
          applyResult.error
            ? 'bg-red-500/10 border-red-500/30 text-red-300'
            : 'bg-green-500/10 border-green-500/30 text-green-300'
        )}>
          {applyResult.error
            ? <><AlertTriangle size={15} /> {applyResult.error}</>
            : <><CheckCircle2 size={15} /> {applyResult.queued} job{applyResult.queued !== 1 ? 's' : ''} queued. Track progress in Jobs.</>
          }
        </div>
      )}

      {/* ── Simulation preview ──────────────────────────────────────────────── */}
      {simResult && (
        <SimPreview
          result={simResult}
          replaceOrig={replaceOrig}
          onApply={applyAll}
          onDismiss={() => setSimResult(null)}
          applying={applying}
        />
      )}
    </div>
  );
}

// ─── Simulation preview panel ─────────────────────────────────────────────────
function SimPreview({ result, replaceOrig, onApply, onDismiss, applying }) {
  const { totalFiles, totalTrackChanges, files } = result;

  return (
    <div className="bg-surface-800 border border-indigo-500/30 rounded-xl overflow-hidden">
      <div className="flex items-center justify-between px-5 py-3 border-b border-border bg-indigo-500/5">
        <div>
          <p className="text-text-primary font-medium text-sm flex items-center gap-2">
            <Eye size={14} className="text-indigo-400" />
            Simulation Preview
          </p>
          <p className="text-text-muted text-xs mt-0.5">
            {totalFiles} file{totalFiles !== 1 ? 's' : ''} · {totalTrackChanges} track change{totalTrackChanges !== 1 ? 's' : ''} planned
            {replaceOrig ? ' · originals will be replaced' : ' · originals kept, patched copy saved alongside'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onApply}
            disabled={applying}
            className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium transition-colors disabled:opacity-60"
          >
            <Play size={13} />
            {applying ? 'Queueing…' : `Apply ${totalFiles} file${totalFiles !== 1 ? 's' : ''}`}
          </button>
          <button onClick={onDismiss} className="p-1.5 text-text-muted hover:text-text-primary rounded">
            <X size={15} />
          </button>
        </div>
      </div>

      {totalFiles === 0 ? (
        <div className="p-8 text-center">
          <CheckCircle2 className="mx-auto mb-2 text-green-400" size={28} />
          <p className="text-text-primary text-sm font-medium">No changes needed</p>
          <p className="text-text-muted text-xs mt-1">All matching tracks already have the target properties.</p>
        </div>
      ) : (
        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-surface-800 z-10">
              <tr className="border-b border-border">
                <th className="text-left px-4 py-2.5 text-text-muted uppercase tracking-wider font-medium">File</th>
                <th className="text-left px-4 py-2.5 text-text-muted uppercase tracking-wider font-medium">Track</th>
                <th className="text-left px-4 py-2.5 text-text-muted uppercase tracking-wider font-medium">Planned Changes</th>
              </tr>
            </thead>
            <tbody>
              {files.map(file => (
                file.tracks.map((track, ti) => (
                  <tr key={`${file.id}-${track.audioIndex}`} className={cn('border-b border-border/40', ti === 0 ? '' : 'border-t-0')}>
                    {ti === 0 && (
                      <td className="px-4 py-2.5 align-top" rowSpan={file.tracks.length}>
                        <p className="text-text-primary font-medium truncate max-w-xs" title={file.filename}>{file.filename}</p>
                        <p className="text-text-muted truncate max-w-xs" title={file.path}>{file.path}</p>
                      </td>
                    )}
                    <td className="px-4 py-2.5 whitespace-nowrap text-text-secondary">
                      Track #{track.audioIndex}
                      <span className="ml-1 text-text-muted">
                        {track.current.language} · {track.current.codec?.toUpperCase()} · {track.current.channels}ch
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {track.changes.map((c, ci) => (
                          <span key={ci} className="px-1.5 py-0.5 bg-indigo-500/20 text-indigo-300 rounded text-xs">
                            {c}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Small shared components ──────────────────────────────────────────────────
function Section({ icon, title, children }) {
  return (
    <div className="bg-surface-800 border border-border rounded-xl p-5 space-y-4">
      <h2 className="text-text-primary font-medium text-sm flex items-center gap-2">
        {icon}{title}
      </h2>
      {children}
    </div>
  );
}

function ActionCard({ icon, title, color, active, children }) {
  const colors = {
    blue:   { border: active ? 'border-blue-500/40'   : 'border-border', bg: active ? 'bg-blue-500/5'   : '' },
    purple: { border: active ? 'border-purple-500/40' : 'border-border', bg: active ? 'bg-purple-500/5' : '' },
    amber:  { border: active ? 'border-amber-500/40'  : 'border-border', bg: active ? 'bg-amber-500/5'  : '' }
  };
  const c = colors[color] || colors.blue;
  return (
    <div className={cn('rounded-xl border p-4 space-y-3 transition-colors', c.border, c.bg, 'bg-surface-800')}>
      <h3 className="text-text-primary text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5">
        {icon}{title}
        {active && <span className="ml-auto w-2 h-2 rounded-full bg-green-400" title="Active" />}
      </h3>
      {children}
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div>
      <label className="text-text-muted text-xs block mb-1">{label}</label>
      {children}
    </div>
  );
}

function Select({ value, onChange, disabled, children }) {
  return (
    <select
      value={value}
      onChange={e => onChange(e.target.value)}
      disabled={disabled}
      className="w-full bg-surface-900 border border-border rounded-lg px-3 py-1.5 text-xs text-text-primary focus:outline-none focus:border-indigo-500 disabled:opacity-40"
    >
      {children}
    </select>
  );
}

function Toggle({ label, checked, onChange, warn }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex items-center gap-2 text-xs text-left w-full group"
    >
      <div className={cn(
        'w-8 h-4 rounded-full transition-colors relative flex-shrink-0',
        checked ? (warn ? 'bg-red-600' : 'bg-indigo-600') : 'bg-surface-600'
      )}>
        <div className={cn('absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all', checked ? 'left-4' : 'left-0.5')} />
      </div>
      <span className={cn('transition-colors', checked ? (warn ? 'text-red-300' : 'text-text-primary') : 'text-text-secondary group-hover:text-text-primary')}>
        {label}
      </span>
    </button>
  );
}

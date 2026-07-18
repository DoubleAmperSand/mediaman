import { useEffect, useState, useCallback } from 'react';
import { Volume2, Subtitles, AlertTriangle, CheckCircle2, ChevronRight, RefreshCw, Languages, Wrench, Play, X } from 'lucide-react';
import { media as mediaApi, audiotools } from '../lib/api.js';
import { useJobComplete } from '../hooks/useJobEvents.js';
import StatCard from '../components/StatCard.jsx';
import MediaDetail from '../components/MediaDetail.jsx';
import VideoPlayer from '../components/VideoPlayer.jsx';
import { cn } from '../lib/utils.js';

const LANG_NAMES = {
  eng: 'English', jpn: 'Japanese', fre: 'French', ger: 'German',
  spa: 'Spanish', ita: 'Italian', por: 'Portuguese', rus: 'Russian',
  chi: 'Chinese', kor: 'Korean', ara: 'Arabic', und: 'Unknown'
};
function langName(code) { return LANG_NAMES[code?.toLowerCase()] || code?.toUpperCase() || 'Unknown'; }

const LANG_OPTIONS = [
  { code: 'eng', label: 'English' }, { code: 'jpn', label: 'Japanese' },
  { code: 'fre', label: 'French' },  { code: 'ger', label: 'German' },
  { code: 'spa', label: 'Spanish' }, { code: 'ita', label: 'Italian' },
  { code: 'por', label: 'Portuguese' }, { code: 'rus', label: 'Russian' },
  { code: 'chi', label: 'Chinese' }, { code: 'kor', label: 'Korean' },
];

export default function AudioSubs() {
  const [report, setReport]         = useState(null);
  const [loading, setLoading]       = useState(true);
  const [tab, setTab]               = useState('multi-audio');
  const [selected, setSelected]     = useState(null);
  const [playerItem, setPlayerItem] = useState(null);
  const [fixingSync, setFixingSync] = useState(false);
  const [toast, setToast]           = useState(null);

  // Language fix modal state
  const [langModal, setLangModal]   = useState(null); // { mode: 'single'|'all', file?: obj }
  const [langChoice, setLangChoice] = useState('eng');
  const [fixingLang, setFixingLang] = useState(false);

  function showToast(msg) {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }

  const fetchReport = useCallback(() => {
    setLoading(true);
    mediaApi.audioSubtitleReport()
      .then(setReport)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { fetchReport(); }, [fetchReport]);
  useJobComplete(['audio-remove', 'subtitle-extract', 'audio-patch', 'subtitle-remove', 'audio-sync'], fetchReport);

  async function handleFixSync(file) {
    try {
      await audiotools.fixSync(file.id);
      showToast(`Sync fix queued for ${file.filename}`);
    } catch (e) {
      showToast(`Error: ${e.response?.data?.error || e.message}`);
    }
  }

  async function handleFixSyncAll() {
    setFixingSync(true);
    try {
      const { queued } = await audiotools.fixSyncAll();
      showToast(`${queued} sync-fix job${queued !== 1 ? 's' : ''} queued — check the Jobs page`);
    } catch (e) {
      showToast(`Error: ${e.response?.data?.error || e.message}`);
    } finally {
      setFixingSync(false);
    }
  }

  async function applyLangFix() {
    setFixingLang(true);
    try {
      if (langModal.mode === 'single') {
        const file = langModal.file;
        const undTracks = file.audio_tracks
          .filter(t => !t.language || t.language === 'und')
          .map(t => ({ audioIndex: t.index, language: langChoice, codec: null, bitrate: null, stereoDownmix: false, title: null, clearHandler: false }));
        await audiotools.applySingle({ mediaId: file.id, tracks: undTracks, replaceOriginal: true });
        showToast(`Language set to ${langChoice.toUpperCase()} for ${file.filename}`);
      } else {
        const { queued } = await audiotools.applyBulk({
          conditions: { language: 'und' },
          actions: { language: langChoice },
          replaceOriginal: true
        });
        showToast(`${queued} language-fix job${queued !== 1 ? 's' : ''} queued — check the Jobs page`);
      }
      setLangModal(null);
    } catch (e) {
      showToast(`Error: ${e.response?.data?.error || e.message}`);
    } finally {
      setFixingLang(false);
    }
  }

  const files       = report?.files || [];
  const multiAudio  = files.filter(f => f.audio_tracks.length > 1);
  const syncIssues  = files.filter(f => f.audio_sync_ok === 0);
  const withSubs    = files.filter(f => f.subtitle_tracks.length > 0 || f.external_subtitles.length > 0);
  const undLanguage = files.filter(f => f.audio_tracks.some(t => !t.language || t.language === 'und'));

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-text-primary">Audio & Subtitles</h1>
          <p className="text-text-secondary text-sm mt-0.5">Manage tracks across your media library</p>
        </div>
        <button
          onClick={fetchReport}
          className="flex items-center gap-2 px-3 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Audio Tracks"
          value={report?.audioStats?.total_tracks ?? '—'}
          sub={`${report?.audioStats?.multi_track_files ?? 0} files with multiple tracks`}
          icon={Volume2}
          color="indigo"
        />
        <StatCard
          label="Sync Issues"
          value={report?.audioStats?.sync_issues ?? '—'}
          sub="A/V offset > 250ms"
          icon={AlertTriangle}
          color={report?.audioStats?.sync_issues > 0 ? 'amber' : 'green'}
        />
        <StatCard
          label="Undefined Language"
          value={report?.audioStats?.und_language_count ?? '—'}
          sub="Tracks missing a language tag"
          icon={Languages}
          color={report?.audioStats?.und_language_count > 0 ? 'amber' : 'green'}
        />
        <StatCard
          label="Embedded Subtitles"
          value={report?.subtitleStats?.embedded_count ?? '—'}
          sub="Tracks inside container"
          icon={Subtitles}
          color="blue"
        />
      </div>

      {/* Tabs */}
      <div className="bg-surface-800 border border-border rounded-xl overflow-hidden">
        <div className="flex items-center gap-1 px-5 py-3 border-b border-border flex-wrap">
          {[
            { key: 'multi-audio',  label: `Multiple Audio (${multiAudio.length})` },
            { key: 'und-language', label: `Undefined Language (${undLanguage.length})` },
            { key: 'sync',         label: `Sync Issues (${syncIssues.length})` },
            { key: 'subtitles',    label: `Has Subtitles (${withSubs.length})` }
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
          {tab === 'sync' && syncIssues.length > 0 && (
            <button
              onClick={handleFixSyncAll}
              disabled={fixingSync}
              className="ml-auto flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white rounded text-xs font-medium transition-colors"
            >
              <Wrench size={12} />
              {fixingSync ? 'Queuing…' : `Fix All (${syncIssues.length})`}
            </button>
          )}
          {tab === 'und-language' && undLanguage.length > 0 && (
            <button
              onClick={() => { setLangChoice('eng'); setLangModal({ mode: 'all' }); }}
              className="ml-auto flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white rounded text-xs font-medium transition-colors"
            >
              <Wrench size={12} />
              Fix All ({undLanguage.length})
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-12 text-center text-text-muted text-sm">Loading…</div>
          ) : (
            <>
              {tab === 'multi-audio'  && <FileTable files={multiAudio}  onSelect={f => setSelected({ file: f, tab: 'audio' })}     onPlay={setPlayerItem} renderSub={f => <AudioBadges tracks={f.audio_tracks} />} emptyMsg="No files with multiple audio tracks" />}
              {tab === 'und-language' && <FileTable files={undLanguage} onSelect={f => setSelected({ file: f, tab: 'audio' })}     onPlay={setPlayerItem} onFix={f => { setLangChoice('eng'); setLangModal({ mode: 'single', file: f }); }} renderSub={f => <UndBadges tracks={f.audio_tracks} />} emptyMsg="No audio tracks with undefined language" />}
              {tab === 'sync'         && <FileTable files={syncIssues}  onSelect={f => setSelected({ file: f, tab: 'audio' })}     onPlay={setPlayerItem} onFix={handleFixSync} renderSub={f => <SyncOffsetBadge offset={f.audio_sync_offset} />} emptyMsg="No audio sync issues detected" />}
              {tab === 'subtitles'    && <FileTable files={withSubs}    onSelect={f => setSelected({ file: f, tab: 'subtitles' })} onPlay={setPlayerItem} renderSub={f => <SubBadges tracks={f.subtitle_tracks} external={f.external_subtitles} />} emptyMsg="No files with subtitle tracks found" />}
            </>
          )}
        </div>
      </div>

      {selected && (
        <MediaDetail
          media={selected.file}
          initialTab={selected.tab}
          onClose={() => setSelected(null)}
          onJobQueued={() => setSelected(null)}
        />
      )}

      {playerItem && (
        <VideoPlayer media={playerItem} onClose={() => setPlayerItem(null)} />
      )}

      {/* Language fix modal */}
      {langModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={e => { if (e.target === e.currentTarget) setLangModal(null); }}
        >
          <div className="bg-surface-900 border border-border rounded-xl shadow-2xl w-full max-w-sm p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-text-primary font-semibold text-sm">
                {langModal.mode === 'all' ? `Set Language — All ${undLanguage.length} Files` : `Set Language — ${langModal.file?.filename}`}
              </h3>
              <button onClick={() => setLangModal(null)} className="p-1 text-text-muted hover:text-text-primary">
                <X size={14} />
              </button>
            </div>
            <p className="text-text-secondary text-xs mb-4">
              {langModal.mode === 'all'
                ? 'Apply this language to all undefined audio tracks across your library.'
                : 'Apply this language to all undefined audio tracks in this file.'}
            </p>
            <label className="block text-text-muted text-xs mb-1.5">Language</label>
            <select
              value={langChoice}
              onChange={e => setLangChoice(e.target.value)}
              className="w-full bg-surface-800 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500 mb-5"
            >
              {LANG_OPTIONS.map(l => (
                <option key={l.code} value={l.code}>{l.label} ({l.code})</option>
              ))}
            </select>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setLangModal(null)}
                className="px-3 py-1.5 text-text-secondary hover:text-text-primary text-sm"
              >
                Cancel
              </button>
              <button
                onClick={applyLangFix}
                disabled={fixingLang}
                className="flex items-center gap-1.5 px-4 py-1.5 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white rounded-lg text-sm font-medium transition-colors"
              >
                <Wrench size={13} />
                {fixingLang ? 'Queuing…' : 'Apply'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-surface-800 border border-amber-500/40 text-text-primary text-sm rounded-lg shadow-xl px-4 py-3 flex items-center gap-2.5 max-w-lg">
          <Wrench size={15} className="text-amber-400 flex-shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}

function SyncOffsetBadge({ offset }) {
  if (offset == null) return <span className="text-amber-400 text-xs font-medium">offset unknown</span>;
  const ms = Math.abs(offset).toFixed(1);
  const dir = offset > 0 ? 'late' : 'early';
  return <span className="text-amber-400 text-xs font-medium">{ms}ms {dir}</span>;
}

function FileTable({ files, onSelect, onPlay, onFix, renderSub, emptyMsg }) {
  if (files.length === 0) {
    return (
      <div className="p-12 text-center">
        <CheckCircle2 className="mx-auto mb-3 text-green-400" size={32} />
        <p className="text-text-muted text-sm">{emptyMsg}</p>
      </div>
    );
  }

  const hasActions = onPlay || onFix;

  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-border">
          <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">File</th>
          <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">Details</th>
          <th className="text-left px-4 py-3 text-text-muted text-xs uppercase tracking-wider font-medium">
            {hasActions ? 'Actions' : ''}
          </th>
        </tr>
      </thead>
      <tbody>
        {files.map(f => (
          <tr
            key={f.id}
            onClick={() => onSelect(f)}
            className="border-b border-border/50 hover:bg-surface-700/50 cursor-pointer transition-colors"
          >
            <td className="px-4 py-3 max-w-xs">
              <p className="text-text-primary font-medium text-sm truncate">{f.filename}</p>
              <p className="text-text-muted text-xs font-mono truncate">{f.path}</p>
            </td>
            <td className="px-4 py-3">{renderSub(f)}</td>
            <td className="px-4 py-3">
              <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                {onPlay && (
                  <button
                    onClick={() => onPlay(f)}
                    title="Play"
                    className="flex items-center gap-1 px-2 py-1 bg-purple-500/20 hover:bg-purple-500/30 text-purple-400 hover:text-purple-300 rounded text-xs font-medium transition-colors"
                  >
                    <Play size={11} /> Play
                  </button>
                )}
                {onFix && (
                  <button
                    onClick={() => onFix(f)}
                    title="Fix"
                    className="flex items-center gap-1 px-2 py-1 bg-amber-600/20 hover:bg-amber-500/30 text-amber-400 hover:text-amber-300 rounded text-xs font-medium transition-colors"
                  >
                    <Wrench size={11} /> Fix
                  </button>
                )}
                {!hasActions && <ChevronRight size={14} className="text-text-muted" />}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AudioBadges({ tracks }) {
  return (
    <div className="flex flex-wrap gap-1">
      {tracks.map((t, i) => (
        <span key={i} className="px-2 py-0.5 bg-surface-700 rounded text-xs text-text-secondary">
          {t.codec?.toUpperCase()} · {t.channels}ch · {(t.language || 'und').toUpperCase()}
        </span>
      ))}
    </div>
  );
}

function UndBadges({ tracks }) {
  return (
    <div className="flex flex-wrap gap-1">
      {tracks.map((t, i) => (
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
  );
}

function SubBadges({ tracks, external }) {
  return (
    <div className="flex flex-wrap gap-1">
      {tracks.map((t, i) => (
        <span key={`e-${i}`} className="px-2 py-0.5 bg-blue-500/20 text-blue-300 rounded text-xs border border-blue-500/20">
          {(t.language || 'und').toUpperCase()}
        </span>
      ))}
      {external.map((f, i) => (
        <span key={`x-${i}`} className="px-2 py-0.5 bg-surface-700 text-text-secondary rounded text-xs">
          {f}
        </span>
      ))}
    </div>
  );
}

import { useState } from 'react';
import {
  X, Film, Volume2, Subtitles, ShieldCheck, Cpu,
  Trash2, Download, AlertTriangle, CheckCircle2, Info, Eye, Play, Square, RefreshCw
} from 'lucide-react';
import { jobs as jobsApi, audiotools as audiotoolsApi, media as mediaApi } from '../lib/api.js';
import { formatBytes, formatDuration, formatBitrate, resolutionLabel, resolutionColor, codecColor, cn } from '../lib/utils.js';

const LANG_NAMES = {
  eng: 'English', jpn: 'Japanese', fra: 'French', ger: 'German',
  spa: 'Spanish', ita: 'Italian', por: 'Portuguese', rus: 'Russian',
  chi: 'Chinese', kor: 'Korean', ara: 'Arabic', und: 'Unknown',
  dut: 'Dutch', swe: 'Swedish', pol: 'Polish', tur: 'Turkish'
};
const LANGUAGES = Object.entries(LANG_NAMES);
function langName(code) { return LANG_NAMES[code?.toLowerCase()] || code?.toUpperCase() || '—'; }

export default function MediaDetail({ media, initialTab = 'overview', onClose, onJobQueued, onMediaUpdated }) {
  const [tab, setTab] = useState(initialTab);
  const [busy, setBusy] = useState({});
  const [actionError, setActionError] = useState('');

  // Audio editing state
  const [trackEdits, setTrackEdits] = useState({});
  const [replaceOriginal, setReplaceOriginal] = useState(false);
  const [simPreview, setSimPreview] = useState(null);

  // Pending track removals (indices staged for one batched job)
  const [pendingAudioRemove, setPendingAudioRemove] = useState(() => new Set());
  const [pendingSubtitleRemove, setPendingSubtitleRemove] = useState(() => new Set());

  // Audio preview player state
  const [previewTrack, setPreviewTrack] = useState(null); // trackIndex being previewed

  if (!media) return null;

  function toggleAudioRemove(index) {
    setPendingAudioRemove(prev => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index); else next.add(index);
      return next;
    });
  }

  function toggleSubtitleRemove(index) {
    setPendingSubtitleRemove(prev => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index); else next.add(index);
      return next;
    });
  }

  async function handleRescan() {
    setBusy(b => ({ ...b, rescan: true }));
    setActionError('');
    try {
      const fresh = await mediaApi.rescan(media.id);
      onMediaUpdated?.(fresh);
    } catch (err) {
      setActionError('Rescan failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setBusy(b => ({ ...b, rescan: false }));
    }
  }

  async function applyPendingRemovals() {
    const audioIndices = [...pendingAudioRemove];
    const subtitleIndices = [...pendingSubtitleRemove];
    if (audioIndices.length === 0 && subtitleIndices.length === 0) return;
    await doJob('track-remove', () =>
      jobsApi.trackRemove({ mediaId: media.id, audioIndices, subtitleIndices })
    );
    setPendingAudioRemove(new Set());
    setPendingSubtitleRemove(new Set());
  }

  const pendingCount = pendingAudioRemove.size + pendingSubtitleRemove.size;

  async function doJob(key, fn) {
    setBusy(b => ({ ...b, [key]: true }));
    setActionError('');
    try {
      const res = await fn();
      onJobQueued?.(res.jobId, key);
    } catch (err) {
      setActionError(err.response?.data?.error || err.message);
    } finally {
      setBusy(b => ({ ...b, [key]: false }));
    }
  }

  const audioTracks = media.audio_tracks || [];
  const subtitleTracks = media.subtitle_tracks || [];
  const externalSubs = media.external_subtitles || [];

  // --- Audio edit helpers ---
  function getEdit(idx) { return trackEdits[idx] || {}; }

  function setTrackEdit(idx, key, value) {
    setTrackEdits(e => ({ ...e, [idx]: { ...e[idx], [key]: value } }));
    setSimPreview(null);
  }

  function buildPatches() {
    return audioTracks.map(track => {
      const edit = getEdit(track.index);
      const curLang = track.language || 'und';
      const newLang = edit.language !== undefined ? edit.language : curLang;
      const newCodec = edit.codec || 'copy';
      const newStereo = !!edit.stereoDownmix;
      const newClearHandler = !!edit.clearHandler;
      const titleChanged = edit.title !== undefined && edit.title !== (track.title || '');

      const hasChanges =
        newLang !== curLang ||
        newCodec !== 'copy' ||
        (newStereo && track.channels !== 2) ||
        titleChanged ||
        newClearHandler;

      if (!hasChanges) return null;

      return {
        audioIndex: track.index,
        language: newLang !== curLang ? newLang : null,
        codec: newCodec,
        bitrate: edit.bitrate || null,
        stereoDownmix: newStereo,
        title: edit.title !== undefined ? edit.title : null,
        clearHandler: newClearHandler
      };
    }).filter(Boolean);
  }

  function computePreview() {
    const patches = buildPatches();
    return patches.map(patch => {
      const track = audioTracks.find(t => t.index === patch.audioIndex);
      const changes = [];
      if (patch.language) changes.push(`language: ${track.language || 'und'} → ${patch.language}`);
      if (patch.codec !== 'copy') changes.push(`codec: ${track.codec?.toUpperCase()} → ${patch.codec.toUpperCase()}`);
      if (patch.stereoDownmix && track.channels !== 2) changes.push(`channels: ${track.channels} → 2 (stereo)`);
      if (patch.title !== null && patch.title !== (track.title || '')) changes.push(`title: "${track.title || ''}" → "${patch.title}"`);
      if (patch.clearHandler) changes.push('clear handler_name');
      return { trackIndex: patch.audioIndex, changes };
    }).filter(p => p.changes.length > 0);
  }

  function handleSimulate() {
    setSimPreview(computePreview());
  }

  async function handleApply() {
    const patches = buildPatches();
    if (patches.length === 0) return;
    await doJob('audio-patch', () =>
      audiotoolsApi.applySingle({ mediaId: media.id, tracks: patches, replaceOriginal })
    );
    setSimPreview(null);
    setTrackEdits({});
  }

  const patches = buildPatches();

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-30 backdrop-blur-sm" onClick={onClose} />

      <div className="fixed right-0 top-0 h-screen w-full max-w-2xl bg-surface-900 border-l border-border z-40 flex flex-col shadow-2xl">
        {/* Header */}
        <div className="flex items-start gap-3 px-5 py-4 border-b border-border flex-shrink-0">
          <div className="w-9 h-9 rounded-lg bg-indigo-500/20 flex items-center justify-center flex-shrink-0 mt-0.5">
            <Film size={17} className="text-indigo-400" />
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-text-primary font-semibold text-sm leading-snug break-all line-clamp-2">{media.filename}</h2>
            <p className="text-text-muted text-xs font-mono mt-0.5 truncate">{media.path}</p>
          </div>
          <button onClick={onClose} className="text-text-muted hover:text-text-primary p-1 flex-shrink-0 mt-0.5">
            <X size={18} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 px-5 py-3 border-b border-border flex-shrink-0">
          {[
            { key: 'overview',  icon: Info,      label: 'Overview' },
            { key: 'audio',     icon: Volume2,   label: `Audio (${audioTracks.length})` },
            { key: 'subtitles', icon: Subtitles, label: `Subtitles (${subtitleTracks.length + externalSubs.length})` },
            { key: 'actions',   icon: Cpu,       label: 'Actions' }
          ].map(t => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors',
                tab === t.key ? 'bg-indigo-600 text-white' : 'text-text-secondary hover:text-text-primary hover:bg-surface-800'
              )}
            >
              <t.icon size={13} />
              {t.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5">
          {actionError && (
            <div className="flex items-center gap-2 mb-4 px-3 py-2 bg-red-500/10 border border-red-500/20 rounded-lg text-red-400 text-xs">
              <AlertTriangle size={13} className="flex-shrink-0" />
              {actionError}
              <button onClick={() => setActionError('')} className="ml-auto text-red-400/60 hover:text-red-400">✕</button>
            </div>
          )}

          {/* OVERVIEW TAB */}
          {tab === 'overview' && (
            <div className="space-y-5">
              {media.quality_notes?.length > 0 && (
                <div className="bg-amber-500/10 border border-amber-500/20 rounded-lg p-3 flex gap-2">
                  <AlertTriangle size={15} className="text-amber-400 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="text-amber-300 text-xs font-medium mb-1">Quality flags detected</p>
                    <div className="flex flex-wrap gap-1">
                      {media.quality_notes.map(n => (
                        <span key={n} className="px-1.5 py-0.5 bg-amber-500/20 text-amber-300 rounded text-xs border border-amber-500/30">{n.replace(/_/g,' ')}</span>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <Field label="Size" value={formatBytes(media.size)} />
                <Field label="Duration" value={formatDuration(media.duration)} />
                <Field label="Resolution">
                  <span className={cn('px-2 py-0.5 rounded text-xs font-medium', resolutionColor(media.height, media.width))}>
                    {resolutionLabel(media.height, media.width)}
                    {media.width && media.height ? ` (${media.width}×${media.height})` : ''}
                  </span>
                  {media.hdr === 1 && <span className="ml-1 px-1.5 py-0.5 rounded text-xs bg-amber-500/20 text-amber-300 border border-amber-500/30">HDR</span>}
                </Field>
                <Field label="Video Codec">
                  <span className={cn('px-2 py-0.5 rounded text-xs font-medium uppercase', codecColor(media.video_codec))}>{media.video_codec || '—'}</span>
                </Field>
                <Field label="Bitrate" value={formatBitrate(media.bitrate)} />
                <Field label="Frame Rate" value={media.fps ? `${media.fps} fps` : '—'} />
                <Field label="Quality Score" value={media.quality_score != null ? `${Math.round(media.quality_score)} / 100` : 'Not scored'} />
                <Field label="Verified">
                  {media.verified
                    ? <span className={cn('flex items-center gap-1 text-xs', media.verify_status === 'ok' ? 'text-green-400' : media.verify_status === 'corrupt' ? 'text-red-400' : 'text-amber-400')}>
                        <CheckCircle2 size={12} /> {media.verify_status}
                      </span>
                    : <span className="text-text-muted text-xs">Not verified</span>
                  }
                </Field>
              </div>

              <div>
                <p className="text-text-muted text-xs mb-1">Full Path</p>
                <p className="text-text-secondary text-xs font-mono break-all bg-surface-800 rounded px-2.5 py-2">{media.path}</p>
              </div>
            </div>
          )}

          {/* AUDIO TAB */}
          {tab === 'audio' && (
            <div className="space-y-4">
              {/* Sync status */}
              <div className={cn('flex items-center gap-2 p-3 rounded-lg border text-sm',
                media.audio_sync_ok === 0
                  ? 'bg-amber-500/10 border-amber-500/20 text-amber-300'
                  : 'bg-green-500/10 border-green-500/20 text-green-400')}>
                {media.audio_sync_ok === 0
                  ? <><AlertTriangle size={14} /> A/V sync offset: <strong>{media.audio_sync_offset?.toFixed(1)} ms</strong></>
                  : <><CheckCircle2 size={14} /> Audio sync is within tolerance</>
                }
              </div>

              {audioTracks.length === 0 ? (
                <p className="text-text-muted text-sm text-center py-8">No audio tracks detected</p>
              ) : (
                <>
                  <div className="space-y-3">
                    {audioTracks.map((track, i) => {
                      const edit = getEdit(track.index);
                      const isUnd = !track.language || track.language === 'und';
                      const curLang = edit.language !== undefined ? edit.language : (track.language || 'und');
                      const curCodec = edit.codec || 'copy';
                      const curTitle = edit.title !== undefined ? edit.title : (track.title || '');
                      const curStereo = !!edit.stereoDownmix;
                      const curClearHandler = !!edit.clearHandler;

                      const markedForRemoval = pendingAudioRemove.has(i);
                      return (
                        <div key={i} className={cn('border rounded-lg p-4 space-y-3 transition-colors',
                          markedForRemoval
                            ? 'bg-red-500/10 border-red-500/40'
                            : isUnd
                              ? 'bg-amber-500/5 border-amber-500/20'
                              : 'bg-surface-800 border-border'
                        )}>
                          {/* Track header */}
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className={cn('text-sm font-medium', markedForRemoval ? 'text-red-300 line-through' : 'text-text-primary')}>Track {i + 1}</span>
                              {markedForRemoval && (
                                <span className="px-1.5 py-0.5 bg-red-500/25 text-red-200 border border-red-500/40 rounded text-xs font-medium">
                                  Marked for removal
                                </span>
                              )}
                              {isUnd && !markedForRemoval && (
                                <span className="px-1.5 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded text-xs">
                                  Undefined language
                                </span>
                              )}
                              {track.title && <span className="text-text-muted text-xs italic">{track.title}</span>}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => setPreviewTrack(previewTrack === track.index ? null : track.index)}
                                title="Preview this audio track (30s)"
                                className={cn(
                                  'flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium transition-colors border',
                                  previewTrack === track.index
                                    ? 'bg-green-500/20 text-green-300 border-green-500/30'
                                    : 'bg-surface-700 hover:bg-surface-600 text-text-secondary border-border'
                                )}
                              >
                                {previewTrack === track.index ? <Square size={11} /> : <Play size={11} />}
                                {previewTrack === track.index ? 'Stop' : 'Preview'}
                              </button>
                              {audioTracks.length - pendingAudioRemove.size > 1 || pendingAudioRemove.has(i) ? (
                                <button
                                  onClick={() => toggleAudioRemove(i)}
                                  className={cn(
                                    'flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium transition-colors border',
                                    pendingAudioRemove.has(i)
                                      ? 'bg-red-500/25 hover:bg-red-500/35 text-red-200 border-red-500/40'
                                      : 'bg-red-500/10 hover:bg-red-500/20 text-red-400 border-red-500/20'
                                  )}
                                >
                                  <Trash2 size={11} />
                                  {pendingAudioRemove.has(i) ? 'Undo' : 'Remove'}
                                </button>
                              ) : null}
                            </div>
                          </div>

                          {/* Audio preview player */}
                          {previewTrack === track.index && (
                            <div className="pt-1">
                              <audio
                                key={track.index}
                                autoPlay
                                controls
                                className="w-full h-8"
                                src={`/api/media/${media.id}/audio/${track.index}/preview`}
                                onEnded={() => setPreviewTrack(null)}
                              />
                              <p className="text-text-muted text-xs mt-1">30-second preview · streaming from server</p>
                            </div>
                          )}

                          {/* Current info */}
                          <div className="grid grid-cols-3 gap-2 text-xs">
                            <div>
                              <p className="text-text-muted mb-0.5">Codec</p>
                              <p className="text-text-secondary uppercase">{track.codec}</p>
                            </div>
                            <div>
                              <p className="text-text-muted mb-0.5">Channels</p>
                              <p className="text-text-secondary">
                                {track.channels} ch
                                {track.channels === 6 ? ' (5.1)' : track.channels === 8 ? ' (7.1)' : track.channels === 2 ? ' (Stereo)' : ''}
                              </p>
                            </div>
                            {track.bitrate > 0 && (
                              <div>
                                <p className="text-text-muted mb-0.5">Bitrate</p>
                                <p className="text-text-secondary">{formatBitrate(track.bitrate)}</p>
                              </div>
                            )}
                          </div>

                          {/* Edit controls */}
                          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-border/40">
                            <div>
                              <label className="text-text-muted text-xs mb-1 block">Language</label>
                              <select
                                value={curLang}
                                onChange={e => setTrackEdit(track.index, 'language', e.target.value)}
                                className="w-full bg-surface-700 border border-border rounded px-2 py-1.5 text-xs text-text-primary focus:outline-none focus:border-indigo-500"
                              >
                                {LANGUAGES.map(([code, name]) => (
                                  <option key={code} value={code}>{name} ({code})</option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <label className="text-text-muted text-xs mb-1 block">Convert Codec</label>
                              <select
                                value={curCodec}
                                onChange={e => setTrackEdit(track.index, 'codec', e.target.value)}
                                className="w-full bg-surface-700 border border-border rounded px-2 py-1.5 text-xs text-text-primary focus:outline-none focus:border-indigo-500"
                              >
                                <option value="copy">Keep original ({track.codec?.toUpperCase()})</option>
                                <option value="aac">Convert to AAC</option>
                                <option value="ac3">Convert to AC3 (Dolby)</option>
                                <option value="mp3">Convert to MP3</option>
                              </select>
                            </div>

                            <div>
                              <label className="text-text-muted text-xs mb-1 block">Track Title</label>
                              <input
                                type="text"
                                value={curTitle}
                                onChange={e => setTrackEdit(track.index, 'title', e.target.value)}
                                placeholder="Leave empty to clear"
                                className="w-full bg-surface-700 border border-border rounded px-2 py-1.5 text-xs text-text-primary placeholder-text-muted focus:outline-none focus:border-indigo-500"
                              />
                            </div>

                            <div className="flex flex-col justify-end gap-2">
                              {track.channels > 2 && (
                                <label className="flex items-center gap-2 text-xs text-text-secondary cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={curStereo}
                                    onChange={e => setTrackEdit(track.index, 'stereoDownmix', e.target.checked)}
                                    className="rounded accent-indigo-500"
                                  />
                                  Downmix to stereo
                                </label>
                              )}
                              <label className="flex items-center gap-2 text-xs text-text-secondary cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={curClearHandler}
                                  onChange={e => setTrackEdit(track.index, 'clearHandler', e.target.checked)}
                                  className="rounded accent-indigo-500"
                                />
                                Clear handler_name
                              </label>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Apply panel */}
                  <div className="bg-surface-800 border border-border rounded-lg p-4 space-y-3">
                    <label className="flex items-center gap-2 text-xs text-text-secondary cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={replaceOriginal}
                        onChange={e => setReplaceOriginal(e.target.checked)}
                        className="rounded accent-indigo-500"
                      />
                      Replace original file (instead of creating a <code className="font-mono">.patched</code> copy)
                    </label>

                    {simPreview !== null && (
                      <div className="bg-surface-900 border border-border rounded-lg p-3 space-y-1.5">
                        <p className="text-text-muted text-xs font-medium uppercase tracking-wider mb-2">Preview</p>
                        {simPreview.length === 0 ? (
                          <p className="text-text-muted text-xs">No changes detected — edit at least one field above.</p>
                        ) : (
                          simPreview.map(p => (
                            <div key={p.trackIndex} className="text-xs">
                              <span className="text-indigo-400 font-medium">Track {p.trackIndex + 1}:</span>
                              <span className="text-text-secondary ml-2">{p.changes.join(' · ')}</span>
                            </div>
                          ))
                        )}
                      </div>
                    )}

                    <div className="flex gap-2">
                      <button
                        onClick={handleSimulate}
                        className="flex items-center justify-center gap-1.5 flex-1 px-3 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded text-xs font-medium transition-colors"
                      >
                        <Eye size={12} />
                        Preview Changes
                      </button>
                      <button
                        onClick={handleApply}
                        disabled={busy['audio-patch'] || patches.length === 0}
                        className="flex items-center justify-center gap-1.5 flex-1 px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-medium transition-colors disabled:opacity-40"
                      >
                        <Play size={12} />
                        {busy['audio-patch'] ? 'Queuing…' : `Apply Changes${patches.length > 0 ? ` (${patches.length} track${patches.length > 1 ? 's' : ''})` : ''}`}
                      </button>
                    </div>
                  </div>

                  {audioTracks.length <= 1 && (
                    <p className="text-text-muted text-xs text-center bg-surface-800 rounded-lg p-3 border border-border">
                      Only one audio track — removal disabled. A file needs at least one audio stream.
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {/* SUBTITLES TAB */}
          {tab === 'subtitles' && (
            <div className="space-y-4">
              {subtitleTracks.length > 0 && (
                <div>
                  <h3 className="text-text-secondary text-xs uppercase tracking-wider font-medium mb-2">Embedded Subtitles</h3>
                  <div className="space-y-2">
                    {subtitleTracks.map((track, i) => {
                      const markedForRemoval = pendingSubtitleRemove.has(i);
                      return (
                      <div key={i} className={cn('border rounded-lg p-3 flex items-center justify-between transition-colors',
                        markedForRemoval ? 'bg-red-500/10 border-red-500/40' : 'bg-surface-800 border-border'
                      )}>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className={cn('text-sm', markedForRemoval ? 'text-red-300 line-through' : 'text-text-primary')}>Track {i + 1}</span>
                            <span className="px-2 py-0.5 bg-surface-700 rounded text-xs text-text-secondary uppercase">{track.language || 'und'}</span>
                            {markedForRemoval && (
                              <span className="px-1.5 py-0.5 bg-red-500/25 text-red-200 border border-red-500/40 rounded text-xs font-medium">
                                Marked for removal
                              </span>
                            )}
                            {track.title && <span className="text-text-muted text-xs">{track.title}</span>}
                          </div>
                          <p className="text-text-muted text-xs mt-1">
                            {langName(track.language)} · {track.codec?.toUpperCase()}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => doJob(`sub-${i}`, () => jobsApi.subtitleExtract({ mediaId: media.id, trackIndex: i, language: track.language }))}
                            disabled={busy[`sub-${i}`]}
                            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-surface-700 hover:bg-surface-600 text-text-secondary rounded text-xs font-medium transition-colors disabled:opacity-50"
                          >
                            <Download size={12} />
                            {busy[`sub-${i}`] ? 'Queuing…' : 'Extract'}
                          </button>
                          <button
                            onClick={() => toggleSubtitleRemove(i)}
                            className={cn(
                              'flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium transition-colors border',
                              markedForRemoval
                                ? 'bg-red-500/25 hover:bg-red-500/35 text-red-200 border-red-500/40'
                                : 'bg-red-500/10 hover:bg-red-500/20 text-red-400 border-red-500/20'
                            )}
                          >
                            <Trash2 size={12} />
                            {markedForRemoval ? 'Undo' : 'Remove'}
                          </button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {externalSubs.length > 0 && (
                <div>
                  <h3 className="text-text-secondary text-xs uppercase tracking-wider font-medium mb-2">External Subtitle Files</h3>
                  <div className="space-y-1.5">
                    {externalSubs.map((f, i) => (
                      <div key={i} className="bg-surface-800 border border-border rounded-lg px-3 py-2.5 flex items-center gap-2">
                        <Download size={13} className="text-text-muted flex-shrink-0" />
                        <span className="text-text-secondary text-sm font-mono">{f}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {subtitleTracks.length === 0 && externalSubs.length === 0 && (
                <div className="text-center py-10">
                  <Subtitles className="mx-auto mb-3 text-text-muted" size={32} />
                  <p className="text-text-primary font-medium mb-1">No subtitles found</p>
                  <p className="text-text-muted text-sm">No embedded or external subtitle files detected for this title.</p>
                </div>
              )}
            </div>
          )}

          {/* ACTIONS TAB */}
          {tab === 'actions' && (
            <div className="space-y-3">
              <ActionRow
                icon={Cpu}
                label="Encode to H.265"
                description="Re-encode using HEVC (CUDA if available). Typically saves around half the space of H.264."
                color="indigo"
                loading={busy['encode']}
                onClick={() => doJob('encode', () => jobsApi.encode({ mediaId: media.id, codec: 'h265', useCuda: true }))}
              />
              <ActionRow
                icon={Cpu}
                label="Encode to AV1"
                description="Most efficient codec. Slower to encode, smallest output file."
                color="purple"
                loading={busy['encode-av1']}
                onClick={() => doJob('encode-av1', () => jobsApi.encode({ mediaId: media.id, codec: 'av1', useCuda: true }))}
              />
              <ActionRow
                icon={ShieldCheck}
                label="Verify Integrity"
                description="Run FFmpeg error scan to detect corrupt frames or container issues."
                color="green"
                loading={busy['verify']}
                onClick={() => doJob('verify', () => jobsApi.verify({ mediaId: media.id }))}
              />
              <ActionRow
                icon={RefreshCw}
                label="Rescan file"
                description="Re-probe track list, size, and metadata. Use when the file was changed outside MediaMan."
                color="blue"
                loading={busy['rescan']}
                onClick={handleRescan}
              />
            </div>
          )}
        </div>

        {/* Sticky footer — pending removals summary + Apply button */}
        {pendingCount > 0 && (
          <div className="border-t border-red-500/30 bg-red-500/10 px-5 py-3 flex items-center gap-3 flex-shrink-0">
            <Trash2 size={16} className="text-red-400 flex-shrink-0" />
            <div className="flex-1 min-w-0 text-xs">
              <p className="text-red-200 font-medium">
                {pendingCount} track{pendingCount === 1 ? '' : 's'} marked for removal
              </p>
              <p className="text-red-300/70 mt-0.5 truncate">
                {pendingAudioRemove.size > 0 && `${pendingAudioRemove.size} audio`}
                {pendingAudioRemove.size > 0 && pendingSubtitleRemove.size > 0 && ' · '}
                {pendingSubtitleRemove.size > 0 && `${pendingSubtitleRemove.size} subtitle`}
                {' · one FFmpeg stream-copy pass, no re-encode'}
              </p>
            </div>
            <button
              onClick={() => { setPendingAudioRemove(new Set()); setPendingSubtitleRemove(new Set()); }}
              className="px-3 py-1.5 text-xs text-text-secondary hover:text-text-primary rounded transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={applyPendingRemovals}
              disabled={busy['track-remove']}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded text-xs font-medium transition-colors disabled:opacity-50"
            >
              <Play size={12} />
              {busy['track-remove'] ? 'Queuing…' : 'Apply Changes'}
            </button>
          </div>
        )}
      </div>
    </>
  );
}

function Field({ label, value, children }) {
  return (
    <div>
      <p className="text-text-muted text-xs mb-1">{label}</p>
      {children || <p className="text-text-primary text-sm">{value ?? '—'}</p>}
    </div>
  );
}

function ActionRow({ icon: Icon, label, description, color, loading, onClick }) {
  const colors = {
    indigo: 'bg-indigo-500/10 border-indigo-500/20 hover:bg-indigo-500/20',
    purple: 'bg-purple-500/10 border-purple-500/20 hover:bg-purple-500/20',
    green:  'bg-green-500/10 border-green-500/20 hover:bg-green-500/20',
    red:    'bg-red-500/10 border-red-500/20 hover:bg-red-500/20',
    blue:   'bg-blue-500/10 border-blue-500/20 hover:bg-blue-500/20'
  };
  const iconColors = { indigo: 'text-indigo-400', purple: 'text-purple-400', green: 'text-green-400', red: 'text-red-400', blue: 'text-blue-400' };

  return (
    <button
      onClick={onClick}
      disabled={loading}
      className={cn('w-full flex items-center gap-3 p-4 border rounded-xl transition-colors text-left disabled:opacity-50', colors[color])}
    >
      <div className={cn('w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0', colors[color].split(' ')[0])}>
        <Icon size={18} className={iconColors[color]} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-text-primary text-sm font-medium">{loading ? 'Queuing…' : label}</p>
        <p className="text-text-muted text-xs mt-0.5">{description}</p>
      </div>
    </button>
  );
}

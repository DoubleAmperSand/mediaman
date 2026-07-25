import { useState } from 'react';
import { X, Cpu, Flame, CheckCircle2, Clock, FileText, AlertTriangle } from 'lucide-react';
import { jobs as jobsApi } from '../lib/api.js';
import { formatBytes, cn } from '../lib/utils.js';

const CODECS = [
  { id: 'h265', label: 'H.265 / HEVC', badge: 'Recommended', badgeColor: 'bg-indigo-500/20 text-indigo-300' },
  { id: 'h264', label: 'H.264 / AVC',  badge: 'Most compatible', badgeColor: 'bg-cyan-500/20 text-cyan-300' }
];

export default function BurnModal({ file, onClose, onQueued }) {
  const [codec, setCodec]                   = useState('h265');
  const [useCuda, setUseCuda]               = useState(true);
  const [replaceOriginal, setReplaceOriginal] = useState(false);
  const [queuing, setQueuing]               = useState(false);
  const [done, setDone]                     = useState(false);
  const [error, setError]                   = useState('');

  async function handleQueue() {
    setQueuing(true);
    setError('');
    try {
      await jobsApi.subtitleBurn({ mediaId: file.id, codec, crf: 23, useCuda, replaceOriginal });
      setDone(true);
      setTimeout(() => { onQueued?.(); onClose(); }, 1500);
    } catch (err) {
      setError(err.response?.data?.error || err.message);
      setQueuing(false);
    }
  }

  return (
    <>
      <div className="fixed inset-0 bg-black/70 z-40 backdrop-blur-sm" onClick={onClose} />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="bg-surface-900 border border-border rounded-2xl w-full max-w-lg shadow-2xl">

          {/* Header */}
          <div className="flex items-start gap-3 px-6 pt-5 pb-4 border-b border-border">
            <div className="w-9 h-9 rounded-lg bg-amber-500/20 flex items-center justify-center flex-shrink-0">
              <Flame size={17} className="text-amber-400" />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-text-primary font-semibold">Burn Subtitles</h2>
              <p className="text-text-muted text-xs mt-0.5 truncate">{file.filename}</p>
            </div>
            <button onClick={onClose} className="text-text-muted hover:text-text-primary"><X size={18} /></button>
          </div>

          <div className="p-6 space-y-5">

            {/* What will happen */}
            <div className="bg-surface-800 border border-border rounded-xl p-4 space-y-2 text-xs text-text-secondary">
              <div className="flex items-start gap-2">
                <FileText size={13} className="text-indigo-400 mt-0.5 flex-shrink-0" />
                <span><span className="text-text-primary font-medium">Step 1:</span> Whisper large-v3-turbo generates English subtitles from the foreign audio and saves an <code className="font-mono text-indigo-300">.en.srt</code> file alongside the video.</span>
              </div>
              <div className="flex items-start gap-2">
                <Cpu size={13} className="text-indigo-400 mt-0.5 flex-shrink-0" />
                <span><span className="text-text-primary font-medium">Step 2:</span> FFmpeg re-encodes the video with the subtitles burned into the picture{useCuda ? ' using your GPU' : ''}.</span>
              </div>
              <div className="flex items-start gap-2">
                <Clock size={13} className="text-amber-400 mt-0.5 flex-shrink-0" />
                <span className="text-text-muted">Whisper time depends on file length. Encoding time depends on codec and GPU availability.</span>
              </div>
            </div>

            {/* Codec */}
            <div>
              <label className="text-text-secondary text-xs uppercase tracking-wider font-medium block mb-2">Output Codec</label>
              <div className="flex gap-2">
                {CODECS.map(c => (
                  <button
                    key={c.id}
                    onClick={() => setCodec(c.id)}
                    className={cn(
                      'flex-1 flex items-center gap-2 p-3 rounded-xl border text-left transition-colors',
                      codec === c.id ? 'border-indigo-500/50 bg-indigo-500/10' : 'border-border bg-surface-800 hover:bg-surface-700/50'
                    )}
                  >
                    <div className={cn('w-3.5 h-3.5 rounded-full border-2 flex-shrink-0', codec === c.id ? 'border-indigo-400' : 'border-surface-600')}>
                      {codec === c.id && <div className="w-1.5 h-1.5 rounded-full bg-indigo-400 m-0.5" />}
                    </div>
                    <div>
                      <p className="text-text-primary text-xs font-medium">{c.label}</p>
                      <span className={cn('text-xs', c.badgeColor)}>{c.badge}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Options */}
            <div className="flex gap-3">
              <ToggleOption
                label="CUDA / GPU"
                sub="Nvidia hardware encode"
                enabled={useCuda}
                onChange={setUseCuda}
                color="indigo"
              />
              <ToggleOption
                label="Replace Original"
                sub="Overwrites source file"
                enabled={replaceOriginal}
                onChange={setReplaceOriginal}
                color="red"
              />
            </div>

            {!replaceOriginal && (
              <p className="text-text-muted text-xs bg-surface-800 border border-border rounded-lg px-3 py-2">
                Output will be saved as <code className="font-mono text-indigo-300">{file.filename.replace(/(\.[^.]+)$/, '.burned$1')}</code> in the same folder.
              </p>
            )}
          </div>

          {/* Footer */}
          <div className="px-6 pb-5 space-y-3">
            {error && (
              <div className="flex items-center gap-2 px-3 py-2 bg-red-500/10 border border-red-500/20 rounded-lg text-red-400 text-xs">
                <AlertTriangle size={13} className="flex-shrink-0" />{error}
              </div>
            )}
          <div className="flex items-center justify-between gap-3">
            <button onClick={onClose} className="px-4 py-2 text-text-secondary hover:text-text-primary text-sm transition-colors">
              Cancel
            </button>
            <button
              onClick={handleQueue}
              disabled={queuing || done}
              className={cn(
                'flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium transition-colors',
                done ? 'bg-green-600 text-white' : 'bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-60'
              )}
            >
              {done
                ? <><CheckCircle2 size={15} /> Queued!</>
                : queuing
                  ? 'Queuing…'
                  : <><Flame size={15} /> Generate &amp; Burn Subtitles</>
              }
            </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function ToggleOption({ label, sub, enabled, onChange, color }) {
  const cls = { indigo: { on: 'bg-indigo-600', ring: 'border-indigo-500/30 bg-indigo-500/10' }, red: { on: 'bg-red-600', ring: 'border-red-500/30 bg-red-500/10' } };
  const c = cls[color] || cls.indigo;
  return (
    <button onClick={() => onChange(!enabled)} className={cn('flex-1 p-3 rounded-xl border text-left transition-colors', enabled ? c.ring : 'border-border bg-surface-800')}>
      <div className="flex items-center justify-between mb-1">
        <span className="text-text-primary text-xs font-medium">{label}</span>
        <div className={cn('w-8 h-4 rounded-full transition-colors relative', enabled ? c.on : 'bg-surface-600')}>
          <div className={cn('absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all', enabled ? 'left-4' : 'left-0.5')} />
        </div>
      </div>
      <p className="text-text-muted text-xs">{sub}</p>
    </button>
  );
}

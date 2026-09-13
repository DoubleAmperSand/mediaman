import { useState, useEffect, useCallback } from 'react';
import { X, Cpu, Zap, HardDrive, Clock, CheckCircle2, ShieldCheck, AlertTriangle } from 'lucide-react';
import { media as mediaApi, jobs as jobsApi, settings as settingsApi, health as healthApi } from '../lib/api.js';
import { formatBytes, resolutionLabel, cn } from '../lib/utils.js';

const CODECS = [
  {
    id: 'h265',
    label: 'H.265 / HEVC',
    badge: 'Recommended',
    badgeColor: 'bg-indigo-500/20 text-indigo-300',
    desc: '~45% smaller than H.264. Best balance of speed, compatibility, and quality.'
  },
  {
    id: 'av1',
    label: 'AV1',
    badge: 'Best compression',
    badgeColor: 'bg-purple-500/20 text-purple-300',
    desc: '~55% smaller than H.264. Slower to encode. Future-proof, great for archiving.'
  },
  {
    id: 'h264',
    label: 'H.264 / AVC',
    badge: 'Most compatible',
    badgeColor: 'bg-cyan-500/20 text-cyan-300',
    desc: 'Works on every device. Use when H.265 compatibility is a concern.'
  }
];

const PRESETS = [
  { id: 'high',       label: 'High Quality',  desc: 'Near-lossless. Larger file.',  crfMap: { h265: 20, av1: 25, h264: 18 } },
  { id: 'balanced',   label: 'Balanced',       desc: 'Best all-round choice.',        crfMap: { h265: 23, av1: 30, h264: 20 }, default: true },
  { id: 'compressed', label: 'Compressed',     desc: 'Smallest file. Some quality loss.', crfMap: { h265: 28, av1: 35, h264: 26 } }
];

export default function EncodeModal({ files, onClose, onQueued }) {
  // files: array of media objects (single or batch)
  const isBatch = files.length > 1;
  const sample = files[0]; // use first file for estimate

  const [codec, setCodec] = useState('h265');
  const [preset, setPreset] = useState('balanced');
  const [useCuda, setUseCuda] = useState(true);
  const [container, setContainer] = useState('mkv');
  const [speed, setSpeed] = useState('medium');
  const [gpu, setGpu] = useState('0');
  const [estimate, setEstimate] = useState(null);
  const [loadingEst, setLoadingEst] = useState(false);
  const [skipped, setSkipped] = useState(0);
  const [queuing, setQueuing] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [nvencAvailable, setNvencAvailable] = useState(null); // null = loading

  const crf = PRESETS.find(p => p.id === preset)?.crfMap[codec] ?? 23;

  // Load saved defaults from settings and check GPU availability on open
  useEffect(() => {
    settingsApi.get().then(s => {
      if (s.encode_codec)      setCodec(s.encode_codec);
      if (s.encode_preset)     setPreset(s.encode_preset);
      if (s.encode_cuda)       setUseCuda(s.encode_cuda === 'true');
      if (s.encode_container)  setContainer(s.encode_container);
      if (s.encode_speed)      setSpeed(s.encode_speed);
      if (s.encode_gpu)        setGpu(s.encode_gpu);
    }).catch(() => {});
    healthApi().then(h => setNvencAvailable(!!h.nvenc)).catch(() => setNvencAvailable(false));
  }, []);

  const fetchEstimate = useCallback(async () => {
    if (!sample?.id) return;
    setLoadingEst(true);
    try {
      const est = await mediaApi.encodeEstimate(sample.id, { codec, crf });
      setEstimate(est);
    } catch (_) {}
    finally { setLoadingEst(false); }
  }, [sample?.id, codec, crf]);

  useEffect(() => { fetchEstimate(); }, [fetchEstimate]);

  async function handleQueue() {
    setQueuing(true);
    setError('');
    try {
      const conflicts = [];
      let queued = 0;
      for (const file of files) {
        try {
          await jobsApi.encode({ mediaId: file.id, codec, crf, useCuda, container, speed, gpu: useCuda ? gpu : undefined });
          queued++;
        } catch (err) {
          // 409 = this file is already queued or encoding. Skip it and carry on: one
          // already-running file should not abandon the rest of the selection.
          if (err.response?.status === 409) conflicts.push(file.filename || file.path);
          else throw err;
        }
      }
      if (conflicts.length && queued === 0) {
        setError(files.length === 1
          ? 'This file is already queued or encoding — check the Jobs page.'
          : `All ${conflicts.length} selected files are already queued or encoding.`);
        setQueuing(false);
        return;
      }
      if (conflicts.length) {
        setSkipped(conflicts.length);
      }
      setDone(true);
      setTimeout(() => { onQueued?.(); onClose(); }, conflicts.length ? 2600 : 1500);
    } catch (err) {
      setError(err.response?.data?.error || err.message);
      setQueuing(false);
    }
  }

  const totalCurrentSize = files.reduce((s, f) => s + (f.size || 0), 0);
  const totalSavings = estimate
    ? Math.round(totalCurrentSize * (estimate.savingsPct / 100))
    : null;

  return (
    <>
      <div className="fixed inset-0 bg-black/70 z-40 backdrop-blur-sm" onClick={onClose} />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="bg-surface-900 border border-border rounded-2xl w-full max-w-xl shadow-2xl flex flex-col max-h-[90vh] overflow-y-auto">

          {/* Header */}
          <div className="flex items-start gap-3 px-6 pt-5 pb-4 border-b border-border flex-shrink-0">
            <div className="w-9 h-9 rounded-lg bg-indigo-500/20 flex items-center justify-center flex-shrink-0">
              <Cpu size={17} className="text-indigo-400" />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-text-primary font-semibold">
                {isBatch ? `Encode ${files.length} Files` : 'Encode File'}
              </h2>
              <p className="text-text-muted text-xs mt-0.5 truncate">
                {isBatch ? `${formatBytes(totalCurrentSize)} total` : sample?.filename}
              </p>
            </div>
            <button onClick={onClose} className="text-text-muted hover:text-text-primary"><X size={18} /></button>
          </div>

          <div className="p-6 space-y-5">

            {/* Codec picker */}
            <div>
              <label className="text-text-secondary text-xs uppercase tracking-wider font-medium block mb-2">Output Codec</label>
              <div className="space-y-2">
                {CODECS.map(c => (
                  <button
                    key={c.id}
                    onClick={() => setCodec(c.id)}
                    className={cn(
                      'w-full flex items-start gap-3 p-3.5 rounded-xl border transition-colors text-left',
                      codec === c.id
                        ? 'border-indigo-500/50 bg-indigo-500/10'
                        : 'border-border bg-surface-800 hover:border-border/80 hover:bg-surface-700/50'
                    )}
                  >
                    <div className={cn(
                      'w-4 h-4 rounded-full border-2 flex items-center justify-center flex-shrink-0 mt-0.5',
                      codec === c.id ? 'border-indigo-400' : 'border-surface-600'
                    )}>
                      {codec === c.id && <div className="w-1.5 h-1.5 rounded-full bg-indigo-400" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className="text-text-primary text-sm font-medium">{c.label}</span>
                        <span className={cn('px-1.5 py-0.5 rounded text-xs', c.badgeColor)}>{c.badge}</span>
                      </div>
                      <p className="text-text-muted text-xs">{c.desc}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Quality preset */}
            <div>
              <label className="text-text-secondary text-xs uppercase tracking-wider font-medium block mb-2">Quality Preset <span className="text-text-muted normal-case">(CRF {crf})</span></label>
              <div className="flex gap-2">
                {PRESETS.map(p => (
                  <button
                    key={p.id}
                    onClick={() => setPreset(p.id)}
                    className={cn(
                      'flex-1 p-3 rounded-xl border text-left transition-colors',
                      preset === p.id
                        ? 'border-indigo-500/50 bg-indigo-500/10'
                        : 'border-border bg-surface-800 hover:bg-surface-700/50'
                    )}
                  >
                    <p className={cn('text-xs font-medium', preset === p.id ? 'text-indigo-300' : 'text-text-primary')}>{p.label}</p>
                    <p className="text-text-muted text-xs mt-0.5">{p.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Options row */}
            <div className="flex gap-3">
              <Toggle
                label="CUDA / GPU"
                sub="Nvidia hardware encode"
                enabled={useCuda}
                onChange={setUseCuda}
                color="indigo"
              />
            </div>

            {/* GPU unavailable warning */}
            {useCuda && nvencAvailable === false && (
              <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs">
                <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />
                <span>NVENC is not available on this server — the job will automatically fall back to CPU encoding. You can disable CUDA above to see the correct time estimate.</span>
              </div>
            )}

            {/* Safe-encode flow explanation */}
            <div className="bg-green-500/5 border border-green-500/20 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-2.5">
                <ShieldCheck size={14} className="text-green-400 flex-shrink-0" />
                <p className="text-green-300 text-xs font-medium">Safe encode — originals are never deleted until the new file is verified</p>
              </div>
              <ol className="space-y-1 text-xs text-text-muted list-none">
                <li className="flex gap-2"><span className="text-green-500 font-bold flex-shrink-0">1.</span> Encodes to a temporary copy alongside the original</li>
                <li className="flex gap-2"><span className="text-green-500 font-bold flex-shrink-0">2.</span> Runs an FFmpeg integrity check on the new file</li>
                <li className="flex gap-2"><span className="text-green-500 font-bold flex-shrink-0">3.</span> Only if the check passes: deletes the original and renames the new file in its place</li>
              </ol>
              <p className="text-text-muted text-xs mt-2 pt-2 border-t border-green-500/10">If verification fails, the job is marked as failed and your original file is untouched.</p>
            </div>

            {/* Size estimate */}
            <div className={cn(
              'rounded-xl border p-4 transition-opacity',
              loadingEst ? 'opacity-50' : 'opacity-100',
              'bg-surface-800 border-border'
            )}>
              <p className="text-text-secondary text-xs uppercase tracking-wider font-medium mb-3">Size Estimate</p>
              {estimate ? (
                <>
                  <div className="grid grid-cols-3 gap-3 mb-3">
                    <EstStat icon={HardDrive} label="Current" value={formatBytes(isBatch ? totalCurrentSize : estimate.currentSizeMB * 1024 * 1024)} color="text-text-secondary" />
                    <EstStat icon={HardDrive} label="After Encode" value={formatBytes(isBatch ? (totalCurrentSize * (1 - estimate.savingsPct / 100)) : estimate.estimatedSizeMB * 1024 * 1024)} color="text-indigo-300" />
                    <EstStat icon={Zap} label="Savings" value={`~${estimate.savingsPct}%`} sub={formatBytes(isBatch ? totalSavings : estimate.savingsMB * 1024 * 1024)} color="text-green-400" />
                  </div>
                  <div className="w-full bg-surface-700 rounded-full h-2 overflow-hidden">
                    <div className="h-2 bg-green-500 rounded-full transition-all duration-500" style={{ width: `${estimate.savingsPct}%` }} />
                  </div>
                  {estimate.estimatedMinutes && (
                    <p className="text-text-muted text-xs mt-2 flex items-center gap-1">
                      <Clock size={11} />
                      {useCuda ? 'GPU' : 'CPU'} estimate: ~{isBatch ? estimate.estimatedMinutes * files.length : estimate.estimatedMinutes} min
                      {!useCuda && codec === 'av1' && ' (AV1 CPU encoding is very slow)'}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-text-muted text-sm">Calculating…</p>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="px-6 pb-5 flex-shrink-0 space-y-3">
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
                done
                  ? 'bg-green-600 text-white'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-60'
              )}
            >
              {done
                ? <><CheckCircle2 size={15} /> {skipped ? `Queued — ${skipped} already running` : 'Queued!'}</>
                : queuing
                  ? 'Queuing…'
                  : <><Cpu size={15} /> Queue {isBatch ? `${files.length} Encodes` : 'Encode'}</>
              }
            </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function Toggle({ label, sub, enabled, onChange, color }) {
  const colors = {
    indigo: { on: 'bg-indigo-600', ring: 'border-indigo-500/30 bg-indigo-500/10' },
    red:    { on: 'bg-red-600',    ring: 'border-red-500/30 bg-red-500/10' }
  };
  const c = colors[color] || colors.indigo;
  return (
    <button
      onClick={() => onChange(!enabled)}
      className={cn('flex-1 p-3 rounded-xl border text-left transition-colors', enabled ? c.ring : 'border-border bg-surface-800')}
    >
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

function EstStat({ icon: Icon, label, value, sub, color }) {
  return (
    <div>
      <p className="text-text-muted text-xs mb-1">{label}</p>
      <p className={cn('text-sm font-semibold', color)}>{value}</p>
      {sub && <p className="text-text-muted text-xs">{sub}</p>}
    </div>
  );
}

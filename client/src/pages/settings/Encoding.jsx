import { useEffect, useState } from 'react';
import { Cpu, CheckCircle2, Loader2, Info } from 'lucide-react';
import { settings as settingsApi } from '../../lib/api.js';
import { cn } from '../../lib/utils.js';
import Tooltip from '../../components/Tooltip.jsx';

export default function Encoding() {
  const [encodeSettings, setEncodeSettings] = useState({
    encode_codec: 'h265', encode_preset: 'balanced',
    encode_container: 'mkv', encode_cuda: 'true', encode_speed: 'medium', encode_gpu: '0'
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [gpus, setGpus] = useState(null);

  useEffect(() => {
    settingsApi.get().then(s => {
      if (Object.keys(s).length) setEncodeSettings(prev => ({ ...prev, ...s }));
    }).catch(() => {});
    settingsApi.gpus().then(({ gpus }) => setGpus(gpus)).catch(() => setGpus([]));
  }, []);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await settingsApi.save(encodeSettings);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (_) {}
    finally { setSaving(false); }
  }

  return (
    <div className="p-6 max-w-3xl">
      <section className="bg-surface-800 border border-border rounded-xl p-5">
        <h2 className="text-text-primary font-semibold text-sm mb-1 flex items-center gap-2">
          <Cpu size={16} className="text-indigo-400" />
          Encoding Defaults
        </h2>
        <p className="text-text-muted text-xs mb-5">Pre-selected options every time you open the encode dialog. You can still override them per-job.</p>

        <form onSubmit={save} className="space-y-5">

          {/* Codec */}
          <div>
            <label className="text-text-secondary text-xs uppercase tracking-wider font-medium block mb-2 flex items-center gap-1.5">
              Codec
              <Tooltip content="The codec determines how video is compressed. H.265 is the best choice for most people — AV1 is smaller but much slower to encode.">
                <Info size={12} className="text-text-muted cursor-help" />
              </Tooltip>
            </label>
            <div className="flex gap-2">
              {[
                { id: 'h265', label: 'H.265', sub: 'Recommended · typically ~50% smaller than H.264' },
                { id: 'av1',  label: 'AV1',   sub: 'Best compression · very slow CPU encode' },
                { id: 'h264', label: 'H.264',  sub: 'Most compatible · largest file size' }
              ].map(c => (
                <button key={c.id} type="button"
                  onClick={() => setEncodeSettings(s => ({ ...s, encode_codec: c.id }))}
                  className={cn('flex-1 p-3 rounded-xl border text-left transition-colors',
                    encodeSettings.encode_codec === c.id
                      ? 'border-indigo-500/50 bg-indigo-500/10'
                      : 'border-border bg-surface-900 hover:bg-surface-700/50'
                  )}
                >
                  <p className={cn('text-xs font-semibold', encodeSettings.encode_codec === c.id ? 'text-indigo-300' : 'text-text-primary')}>{c.label}</p>
                  <p className="text-text-muted text-xs mt-0.5">{c.sub}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Container + Quality */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-text-secondary text-xs uppercase tracking-wider font-medium block mb-2 flex items-center gap-1.5">
                Container Format
                <Tooltip content="MKV supports more features (multiple audio/subtitle tracks, chapters) and is better for archiving. MP4 has slightly wider device compatibility but fewer features.">
                  <Info size={12} className="text-text-muted cursor-help" />
                </Tooltip>
              </label>
              <div className="flex gap-2">
                {[
                  { id: 'mkv', label: 'MKV', sub: 'More features, better for archiving' },
                  { id: 'mp4', label: 'MP4', sub: 'Wider device compatibility' }
                ].map(c => (
                  <button key={c.id} type="button"
                    onClick={() => setEncodeSettings(s => ({ ...s, encode_container: c.id }))}
                    className={cn('flex-1 p-3 rounded-xl border text-left transition-colors',
                      encodeSettings.encode_container === c.id
                        ? 'border-indigo-500/50 bg-indigo-500/10'
                        : 'border-border bg-surface-900 hover:bg-surface-700/50'
                    )}
                  >
                    <p className={cn('text-xs font-semibold', encodeSettings.encode_container === c.id ? 'text-indigo-300' : 'text-text-primary')}>{c.label}</p>
                    <p className="text-text-muted text-xs mt-0.5">{c.sub}</p>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-text-secondary text-xs uppercase tracking-wider font-medium block mb-2 flex items-center gap-1.5">
                Quality
                <Tooltip content="Controls the CRF (Constant Rate Factor). Lower = better quality, larger files. High=CRF 20, Balanced=CRF 23, Compressed=CRF 28 (for H.265).">
                  <Info size={12} className="text-text-muted cursor-help" />
                </Tooltip>
              </label>
              <div className="flex gap-2">
                {[
                  { id: 'high',       label: 'High',       sub: 'Near-lossless, larger file' },
                  { id: 'balanced',   label: 'Balanced',   sub: 'Best all-round choice' },
                  { id: 'compressed', label: 'Compressed', sub: 'Smallest file, some loss' }
                ].map(p => (
                  <button key={p.id} type="button"
                    onClick={() => setEncodeSettings(s => ({ ...s, encode_preset: p.id }))}
                    className={cn('flex-1 p-3 rounded-xl border text-left transition-colors',
                      encodeSettings.encode_preset === p.id
                        ? 'border-indigo-500/50 bg-indigo-500/10'
                        : 'border-border bg-surface-900 hover:bg-surface-700/50'
                    )}
                  >
                    <p className={cn('text-xs font-semibold', encodeSettings.encode_preset === p.id ? 'text-indigo-300' : 'text-text-primary')}>{p.label}</p>
                    <p className="text-text-muted text-xs mt-0.5">{p.sub}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Speed + CUDA */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-text-secondary text-xs uppercase tracking-wider font-medium block mb-2 flex items-center gap-1.5">
                Encode Speed
                <Tooltip content="Slower presets give slightly better compression at the same quality. 'Medium' is a sensible default for most libraries.">
                  <Info size={12} className="text-text-muted cursor-help" />
                </Tooltip>
              </label>
              <select
                value={encodeSettings.encode_speed}
                onChange={e => setEncodeSettings(s => ({ ...s, encode_speed: e.target.value }))}
                className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
              >
                <option value="ultrafast">Ultra Fast (largest file)</option>
                <option value="fast">Fast</option>
                <option value="medium">Medium (recommended)</option>
                <option value="slow">Slow</option>
                <option value="slower">Slower (smallest file)</option>
              </select>
            </div>

            <div>
              <label className="text-text-secondary text-xs uppercase tracking-wider font-medium block mb-2 flex items-center gap-1.5">
                GPU Acceleration
                <Tooltip content="Uses your Nvidia GPU (NVENC) to encode much faster than CPU. Speed gain is enormous — minutes vs hours for large files.">
                  <Info size={12} className="text-text-muted cursor-help" />
                </Tooltip>
              </label>
              <button type="button"
                onClick={() => setEncodeSettings(s => ({ ...s, encode_cuda: s.encode_cuda === 'true' ? 'false' : 'true' }))}
                className={cn('w-full p-3 rounded-xl border text-left transition-colors',
                  encodeSettings.encode_cuda === 'true'
                    ? 'border-indigo-500/50 bg-indigo-500/10'
                    : 'border-border bg-surface-900 hover:bg-surface-700/50'
                )}
              >
                <div className="flex items-center justify-between">
                  <span className={cn('text-xs font-semibold', encodeSettings.encode_cuda === 'true' ? 'text-indigo-300' : 'text-text-primary')}>
                    {encodeSettings.encode_cuda === 'true' ? 'GPU Enabled' : 'GPU Disabled'}
                  </span>
                  <div className={cn('w-8 h-4 rounded-full transition-colors relative', encodeSettings.encode_cuda === 'true' ? 'bg-indigo-600' : 'bg-surface-600')}>
                    <div className={cn('absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all', encodeSettings.encode_cuda === 'true' ? 'left-4' : 'left-0.5')} />
                  </div>
                </div>
                <p className="text-text-muted text-xs mt-0.5">Nvidia NVENC — much faster than CPU</p>
              </button>
            </div>
          </div>

          {/* GPU selector */}
          {encodeSettings.encode_cuda === 'true' && (
            <div>
              <label className="text-text-secondary text-xs uppercase tracking-wider font-medium block mb-2 flex items-center gap-1.5">
                GPU
                <Tooltip content="Select which GPU to use for hardware-accelerated encoding. If you only have one GPU it will be used automatically.">
                  <Info size={12} className="text-text-muted cursor-help" />
                </Tooltip>
              </label>

              {gpus === null && (
                <div className="flex items-center gap-2 text-text-muted text-sm p-3 bg-surface-900 rounded-lg border border-border">
                  <Loader2 size={14} className="animate-spin" /> Detecting GPUs…
                </div>
              )}
              {gpus !== null && gpus.length === 0 && (
                <div className="p-3 bg-surface-900 rounded-lg border border-border text-text-muted text-sm">
                  No Nvidia GPU detected. Install the Nvidia drivers or pass the GPU through to this container.
                </div>
              )}
              {gpus !== null && gpus.length === 1 && (
                <div className="p-3 bg-surface-900 rounded-lg border border-indigo-500/30 flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-indigo-500/20 flex items-center justify-center flex-shrink-0">
                    <Cpu size={15} className="text-indigo-400" />
                  </div>
                  <div>
                    <p className="text-text-primary text-sm font-medium">{gpus[0].name}</p>
                    <p className="text-text-muted text-xs">
                      {gpus[0].vramTotal} MB VRAM
                      {!isNaN(gpus[0].utilization) ? ` · ${gpus[0].utilization}% utilization` : ''}
                      {!isNaN(gpus[0].temperature) ? ` · ${gpus[0].temperature}°C` : ''}
                    </p>
                  </div>
                </div>
              )}
              {gpus !== null && gpus.length > 1 && (
                <div className="space-y-2">
                  <select
                    value={encodeSettings.encode_gpu}
                    onChange={e => setEncodeSettings(s => ({ ...s, encode_gpu: e.target.value }))}
                    className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
                  >
                    {gpus.map(g => (
                      <option key={g.index} value={String(g.index)}>GPU {g.index} — {g.name} ({g.vramTotal} MB)</option>
                    ))}
                  </select>
                  {(() => {
                    const sel = gpus.find(g => String(g.index) === encodeSettings.encode_gpu) || gpus[0];
                    return sel ? (
                      <div className="flex items-center gap-3 px-3 py-2 bg-surface-900 rounded-lg border border-border text-xs text-text-muted">
                        <span>{sel.vramTotal} MB VRAM</span>
                        {!isNaN(sel.utilization) && <span>{sel.utilization}% utilization</span>}
                        {!isNaN(sel.temperature) && <span>{sel.temperature}°C</span>}
                      </div>
                    ) : null;
                  })()}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end">
            <button type="submit" disabled={saving}
              className={cn('flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors',
                saved ? 'bg-green-600 text-white' : 'bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-60'
              )}
            >
              {saved ? <><CheckCircle2 size={14} /> Saved!</> : saving ? 'Saving…' : 'Save Defaults'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

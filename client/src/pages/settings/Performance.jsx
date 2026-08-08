import { useEffect, useState } from 'react';
import { Gauge, CheckCircle2, Info } from 'lucide-react';
import { settings as settingsApi } from '../../lib/api.js';
import { cn } from '../../lib/utils.js';
import Tooltip from '../../components/Tooltip.jsx';

export default function Performance() {
  const [perfSettings, setPerfSettings] = useState({
    perf_max_concurrent: '2',
    perf_encode_mode: 'inplace',
    perf_readrate: 'unlimited',
    perf_transfer_concurrency: '1',
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    settingsApi.get().then(s => {
      if (Object.keys(s).length) setPerfSettings(prev => ({ ...prev, ...s }));
    }).catch(() => {});
  }, []);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await settingsApi.save(perfSettings);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (_) {}
    finally { setSaving(false); }
  }

  const isLocalCopy = perfSettings.perf_encode_mode === 'localcopy';

  return (
    <div className="p-6 max-w-3xl">
      <section className="bg-surface-800 border border-border rounded-xl p-5">
        <h2 className="text-text-primary font-semibold text-sm mb-1 flex items-center gap-2">
          <Gauge size={16} className="text-indigo-400" />
          Performance &amp; Bandwidth
        </h2>
        <p className="text-text-muted text-xs mb-5">Control how aggressively the server uses disk and network resources during encoding.</p>

        <form onSubmit={save} className="space-y-5">

          {/* Encode mode */}
          <div>
            <label className="text-text-secondary text-xs uppercase tracking-wider font-medium flex items-center gap-1.5 mb-2">
              Server Encode Mode
              <Tooltip content="In-Place: FFmpeg reads and writes directly on unRAID — use read rate limit to control disk impact. Local Copy: copies the file to /tmp first (same as remote workers) — heavier LAN transfer but keeps NAS disk stress off during the encode itself.">
                <Info size={11} className="text-text-muted cursor-help" />
              </Tooltip>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { value: 'inplace',   label: 'In-Place',   desc: 'FFmpeg works directly on unRAID files. Read rate limit applies here.' },
                { value: 'localcopy', label: 'Local Copy', desc: 'File copied to /tmp, encoded there, result copied back. Same as remote workers.' }
              ].map(mode => (
                <button key={mode.value} type="button"
                  onClick={() => setPerfSettings(s => ({ ...s, perf_encode_mode: mode.value }))}
                  className={cn('p-3 rounded-xl border text-left transition-colors',
                    perfSettings.perf_encode_mode === mode.value
                      ? 'border-indigo-500/50 bg-indigo-500/10'
                      : 'border-border bg-surface-900 hover:bg-surface-700/50'
                  )}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <div className={cn('w-3 h-3 rounded-full border-2 flex-shrink-0',
                      perfSettings.perf_encode_mode === mode.value ? 'border-indigo-400 bg-indigo-400' : 'border-surface-500'
                    )} />
                    <span className={cn('text-sm font-medium',
                      perfSettings.perf_encode_mode === mode.value ? 'text-indigo-300' : 'text-text-primary'
                    )}>{mode.label}</span>
                  </div>
                  <p className="text-text-muted text-xs pl-5">{mode.desc}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">

            {/* Max concurrent */}
            <div className="bg-surface-900 rounded-xl border border-border p-4 space-y-3">
              <div>
                <label className="text-text-secondary text-xs uppercase tracking-wider font-medium flex items-center gap-1.5">
                  Max Concurrent Encodes
                  <Tooltip content="How many encode jobs can run simultaneously. Lower = less disk and network load on unRAID. Takes effect after restarting the server.">
                    <Info size={11} className="text-text-muted cursor-help" />
                  </Tooltip>
                </label>
                <p className="text-text-muted text-xs mt-0.5">Takes effect on server restart</p>
              </div>
              <div className="flex items-center gap-3">
                <input type="range" min="1" max="8"
                  value={perfSettings.perf_max_concurrent}
                  onChange={e => setPerfSettings(s => ({ ...s, perf_max_concurrent: e.target.value }))}
                  className="flex-1 accent-indigo-500"
                />
                <span className="text-text-primary font-semibold text-sm w-6 text-center">
                  {perfSettings.perf_max_concurrent}
                </span>
              </div>
              <div className="flex justify-between text-text-muted text-xs">
                <span>1 — gentlest</span>
                <span>8 — fastest</span>
              </div>
            </div>

            {/* NAS transfer concurrency */}
            <div className={cn(
              'bg-surface-900 rounded-xl border border-border p-4 space-y-3 transition-opacity',
              isLocalCopy ? '' : 'opacity-40 pointer-events-none select-none'
            )}>
              <div>
                <label className="text-text-secondary text-xs uppercase tracking-wider font-medium flex items-center gap-1.5">
                  Concurrent NAS Transfers
                  <Tooltip content="How many jobs may copy to or from storage at the same time. On a mechanical array, parallel transfers make the drive heads seek and total throughput drops — one stream at a time is usually fastest. Raise this only if your media lives on SSD/NVMe or a striped array. Encoding still runs at full concurrency; this limits only the copy phases.">
                    <Info size={11} className="text-text-muted cursor-help" />
                  </Tooltip>
                </label>
                <p className="text-text-muted text-xs mt-0.5">
                  {isLocalCopy ? 'Applied immediately to new jobs — shared across all workers' : 'Only applies in Local Copy mode'}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <input type="range" min="1" max="8"
                  value={perfSettings.perf_transfer_concurrency}
                  onChange={e => setPerfSettings(s => ({ ...s, perf_transfer_concurrency: e.target.value }))}
                  disabled={!isLocalCopy}
                  className="flex-1 accent-indigo-500"
                />
                <span className="text-text-primary font-semibold text-sm w-6 text-center">
                  {perfSettings.perf_transfer_concurrency}
                </span>
              </div>
              <div className="flex justify-between text-text-muted text-xs">
                <span>1 — best for spinning disks</span>
                <span>8 — SSD / NVMe</span>
              </div>
            </div>

            {/* Disk read rate */}
            <div className={cn(
              'bg-surface-900 rounded-xl border border-border p-4 space-y-3 transition-opacity',
              isLocalCopy ? 'opacity-40 pointer-events-none select-none' : ''
            )}>
              <div>
                <label className="text-text-secondary text-xs uppercase tracking-wider font-medium flex items-center gap-1.5">
                  Disk Read Rate Limit
                  <Tooltip content="Caps how fast FFmpeg reads the source file. Only applies in In-Place mode — in Local Copy mode the transfer is handled by the OS copy, not FFmpeg.">
                    <Info size={11} className="text-text-muted cursor-help" />
                  </Tooltip>
                </label>
                <p className="text-text-muted text-xs mt-0.5">
                  {isLocalCopy ? 'Not applicable in Local Copy mode' : 'Applied immediately to new jobs'}
                </p>
              </div>
              <select
                value={perfSettings.perf_readrate}
                onChange={e => setPerfSettings(s => ({ ...s, perf_readrate: e.target.value }))}
                disabled={isLocalCopy}
                className="w-full bg-surface-800 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500 disabled:cursor-not-allowed"
              >
                <option value="unlimited">Unlimited</option>
                <option value="16">16× realtime — fast, light impact</option>
                <option value="8">8× realtime — balanced</option>
                <option value="4">4× realtime — gentle</option>
                <option value="2">2× realtime — minimal impact</option>
              </select>
              <p className="text-text-muted text-xs">
                A 1080p file at 8 Mbps with 4× cap reads at ~32 Mbps.
              </p>
            </div>

          </div>

          <div className="flex justify-end">
            <button type="submit" disabled={saving}
              className={cn('flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors',
                saved ? 'bg-green-600 text-white' : 'bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-60'
              )}
            >
              {saved ? <><CheckCircle2 size={14} /> Saved!</> : saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

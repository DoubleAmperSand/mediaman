import { Clock, CalendarDays, Zap, CheckCircle2, Info } from 'lucide-react';
import { settings as settingsApi } from '../../lib/api.js';
import { cn } from '../../lib/utils.js';
import Tooltip from '../../components/Tooltip.jsx';
import { useState, useEffect } from 'react';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NUMS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [1, 2, 3, 4, 5];
const WEEKENDS = [0, 6];

const CODECS = [
  { id: 'h264',        label: 'H.264'    },
  { id: 'mpeg2video',  label: 'MPEG-2'   },
  { id: 'mpeg4',       label: 'MPEG-4'   },
  { id: 'xvid',        label: 'Xvid'     },
  { id: 'divx',        label: 'DivX'     },
  { id: 'wmv',         label: 'WMV'      },
];

const SCAN_DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

function parseDays(str) {
  if (!str) return DAY_NUMS;
  return str.split(',').map(Number).filter(n => !isNaN(n));
}

function Toggle({ enabled, onChange }) {
  return (
    <button type="button" onClick={() => onChange(!enabled)}
      className={cn('w-9 h-5 rounded-full transition-colors relative flex-shrink-0', enabled ? 'bg-indigo-600' : 'bg-surface-600')}
    >
      <div className={cn('absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all', enabled ? 'left-4' : 'left-0.5')} />
    </button>
  );
}

export default function Automation() {
  const [s, setS] = useState({
    // Quiet hours
    perf_quiet_enabled: 'false',
    perf_quiet_days:    '0,1,2,3,4,5,6',
    perf_quiet_start:   '22:00',
    perf_quiet_end:     '08:00',
    // Scheduled scan
    sched_scan_enabled: 'false',
    sched_scan_day:     '0',
    sched_scan_time:    '03:00',
    // Auto-encode rules
    auto_encode_enabled:    'false',
    auto_encode_codecs:     'h264,mpeg2video,mpeg4,xvid,divx',
    auto_encode_min_height: '720',
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved]   = useState(false);

  useEffect(() => {
    settingsApi.get().then(data => {
      if (Object.keys(data).length) setS(prev => ({ ...prev, ...data }));
    }).catch(() => {});
  }, []);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await settingsApi.save(s);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (_) {}
    finally { setSaving(false); }
  }

  const quietDays  = parseDays(s.perf_quiet_days);
  const quietOn    = s.perf_quiet_enabled === 'true';
  const scanOn     = s.sched_scan_enabled === 'true';
  const encodeOn   = s.auto_encode_enabled === 'true';

  function toggleDay(d) {
    const current = parseDays(s.perf_quiet_days);
    const next = current.includes(d) ? current.filter(x => x !== d) : [...current, d].sort((a,b)=>a-b);
    setS(p => ({ ...p, perf_quiet_days: next.join(',') }));
  }

  function setDayPreset(days) {
    setS(p => ({ ...p, perf_quiet_days: [...days].sort((a,b)=>a-b).join(',') }));
  }

  const selectedCodecs = (s.auto_encode_codecs || '').split(',').map(c => c.trim()).filter(Boolean);

  function toggleCodec(id) {
    const current = selectedCodecs;
    const next = current.includes(id) ? current.filter(c => c !== id) : [...current, id];
    setS(p => ({ ...p, auto_encode_codecs: next.join(',') }));
  }

  return (
    <form onSubmit={save} className="p-6 max-w-3xl space-y-6">

      {/* ── Quiet Hours ─────────────────────────────────────────────────── */}
      <section className="bg-surface-800 border border-border rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-text-primary font-semibold text-sm flex items-center gap-2">
              <Clock size={16} className="text-indigo-400" /> Quiet Hours
            </h2>
            <p className="text-text-muted text-xs mt-0.5">Pause all jobs during peak viewing times. In-progress jobs finish; no new ones start until the window ends.</p>
          </div>
          <Toggle enabled={quietOn} onChange={v => setS(p => ({ ...p, perf_quiet_enabled: v ? 'true' : 'false' }))} />
        </div>

        {quietOn && (
          <div className="space-y-4 pt-1">
            {/* Day picker */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-text-secondary text-xs uppercase tracking-wider font-medium">Active on</label>
                <div className="flex items-center gap-1">
                  {[['All', DAY_NUMS], ['Weekdays', WEEKDAYS], ['Weekends', WEEKENDS]].map(([label, days]) => (
                    <button key={label} type="button"
                      onClick={() => setDayPreset(days)}
                      className="px-2 py-0.5 rounded text-xs bg-surface-700 hover:bg-surface-600 text-text-muted hover:text-text-primary transition-colors"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex gap-1.5">
                {DAYS.map((day, i) => (
                  <button key={day} type="button" onClick={() => toggleDay(i)}
                    className={cn('flex-1 py-2 rounded-lg text-xs font-medium transition-colors',
                      quietDays.includes(i)
                        ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                        : 'bg-surface-900 text-text-muted border border-border hover:text-text-primary'
                    )}
                  >
                    {day}
                  </button>
                ))}
              </div>
            </div>

            {/* Time range */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-text-muted text-xs block mb-1">From</label>
                <input type="time" value={s.perf_quiet_start}
                  onChange={e => setS(p => ({ ...p, perf_quiet_start: e.target.value }))}
                  className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="text-text-muted text-xs block mb-1">To</label>
                <input type="time" value={s.perf_quiet_end}
                  onChange={e => setS(p => ({ ...p, perf_quiet_end: e.target.value }))}
                  className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
            <p className="text-text-muted text-xs">
              Windows that span midnight work correctly (e.g. 22:00 → 08:00).
            </p>
          </div>
        )}
      </section>

      {/* ── Scheduled Scan ──────────────────────────────────────────────── */}
      <section className="bg-surface-800 border border-border rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-text-primary font-semibold text-sm flex items-center gap-2">
              <CalendarDays size={16} className="text-indigo-400" /> Scheduled Scan
            </h2>
            <p className="text-text-muted text-xs mt-0.5">Weekly full scan of all libraries — catches anything not picked up by Sonarr/Radarr webhooks.</p>
          </div>
          <Toggle enabled={scanOn} onChange={v => setS(p => ({ ...p, sched_scan_enabled: v ? 'true' : 'false' }))} />
        </div>

        {scanOn && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-text-muted text-xs block mb-1">Day</label>
              <select value={s.sched_scan_day}
                onChange={e => setS(p => ({ ...p, sched_scan_day: e.target.value }))}
                className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
              >
                {SCAN_DAYS.map((d, i) => <option key={i} value={String(i)}>{d}</option>)}
              </select>
            </div>
            <div>
              <label className="text-text-muted text-xs block mb-1">Time</label>
              <input type="time" value={s.sched_scan_time}
                onChange={e => setS(p => ({ ...p, sched_scan_time: e.target.value }))}
                className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>
        )}
      </section>

      {/* ── Automation Rules ─────────────────────────────────────────────── */}
      <section className="bg-surface-800 border border-border rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-text-primary font-semibold text-sm flex items-center gap-2">
              <Zap size={16} className="text-indigo-400" /> Auto-Encode New Downloads
            </h2>
            <p className="text-text-muted text-xs mt-0.5">
              When Sonarr or Radarr imports a new file, MediaFlow will probe it and queue an encode job if it matches the rules below.
              Uses your defaults from the Encoding settings tab.
            </p>
          </div>
          <Toggle enabled={encodeOn} onChange={v => setS(p => ({ ...p, auto_encode_enabled: v ? 'true' : 'false' }))} />
        </div>

        {encodeOn && (
          <div className="space-y-4 pt-1">
            {/* Codec condition */}
            <div>
              <label className="text-text-secondary text-xs uppercase tracking-wider font-medium block mb-2 flex items-center gap-1.5">
                Encode if current codec is
                <Tooltip content="Only files using one of these codecs will be queued for encoding. Leave all unchecked to encode everything regardless of codec.">
                  <Info size={11} className="text-text-muted cursor-help" />
                </Tooltip>
              </label>
              <div className="flex flex-wrap gap-2">
                {CODECS.map(c => {
                  const active = selectedCodecs.includes(c.id);
                  return (
                    <button key={c.id} type="button" onClick={() => toggleCodec(c.id)}
                      className={cn(
                        'px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors',
                        active
                          ? 'bg-indigo-600/20 border-indigo-500/40 text-indigo-300'
                          : 'bg-surface-900 border-border text-text-muted hover:text-text-primary'
                      )}
                    >
                      {c.label}
                    </button>
                  );
                })}
                <button type="button"
                  onClick={() => setS(p => ({ ...p, auto_encode_codecs: selectedCodecs.length === CODECS.length ? '' : CODECS.map(c=>c.id).join(',') }))}
                  className="px-3 py-1.5 rounded-lg border border-dashed border-border text-xs text-text-muted hover:text-text-primary transition-colors"
                >
                  {selectedCodecs.length === CODECS.length ? 'Clear all' : 'Select all'}
                </button>
              </div>
              {selectedCodecs.length === 0 && (
                <p className="text-amber-400 text-xs mt-2">No codecs selected — all new downloads will be encoded.</p>
              )}
            </div>

            {/* Resolution condition */}
            <div>
              <label className="text-text-secondary text-xs uppercase tracking-wider font-medium block mb-2 flex items-center gap-1.5">
                Minimum resolution
                <Tooltip content="Skip encoding files below this resolution. Useful to avoid re-encoding old SD content you don't care about.">
                  <Info size={11} className="text-text-muted cursor-help" />
                </Tooltip>
              </label>
              <select value={s.auto_encode_min_height}
                onChange={e => setS(p => ({ ...p, auto_encode_min_height: e.target.value }))}
                className="bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
              >
                <option value="0">Any resolution</option>
                <option value="480">480p and above</option>
                <option value="720">720p and above</option>
                <option value="1080">1080p and above</option>
                <option value="2160">4K only</option>
              </select>
            </div>
          </div>
        )}
      </section>

      <div className="flex justify-end">
        <button type="submit" disabled={saving}
          className={cn('flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors',
            saved ? 'bg-green-600 text-white' : 'bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-60'
          )}
        >
          {saved ? <><CheckCircle2 size={14} /> Saved!</> : saving ? 'Saving…' : 'Save Automation Settings'}
        </button>
      </div>
    </form>
  );
}

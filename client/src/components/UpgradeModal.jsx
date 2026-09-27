import { useEffect, useMemo, useState } from 'react';
import { ArrowUpCircle, AlertTriangle, CheckCircle2, Loader2, X, XCircle } from 'lucide-react';
import { arr as arrApi } from '../lib/api.js';
import { RadarrIcon, SonarrIcon } from './ServiceIcons.jsx';
import { cn } from '../lib/utils.js';

const ICON = { radarr: RadarrIcon, sonarr: SonarrIcon };
const resLabel = (r) => (r >= 2160 ? '4K' : r ? `${r}p` : '?');

// Ask Radarr/Sonarr for better copies of one or more files. Shows what each app will be
// asked for, what will change there (quality profile, monitoring), and which files can't be
// upgraded and why — then reports per-file results.
export default function UpgradeModal({ files, onClose, onDone }) {
  const [opts, setOpts] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [profile, setProfile] = useState({});         // service → profile id
  const [applyToSeries, setApplyToSeries] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [results, setResults] = useState(null);

  useEffect(() => {
    arrApi.upgradeOptions(files.map(f => f.id))
      .then(o => {
        setOpts(o);
        setProfile(Object.fromEntries(Object.entries(o.services).map(([k, v]) => [k, v.suggestedProfileId])));
      })
      .catch(err => setLoadError(err.response?.data?.error || err.message));
  }, []);

  const profileById = (service, id) => opts?.services[service]?.profiles.find(p => p.id === Number(id));

  // Decide, per file, whether it will be sent and why not.
  const plan = useMemo(() => {
    if (!opts) return [];
    return opts.items.map(item => {
      if (item.error) return { ...item, skip: item.error };
      if (item.pending) return { ...item, skip: `Upgrade already ${item.pending.status}` };
      const target = profileById(item.service, profile[item.service]);
      if (!target) return { ...item, skip: 'Choose a quality profile' };
      if (target.maxResolution && item.resolution && target.maxResolution <= item.resolution) {
        return { ...item, skip: `Already ${resLabel(item.resolution)} — "${target.name}" can't go higher` };
      }
      const changesSeries = item.service === 'sonarr' && item.currentProfileId !== target.id;
      if (changesSeries && !applyToSeries) return { ...item, skip: 'Needs the whole series moved to the new profile', seriesBlocked: true };
      return { ...item, target, changesSeries };
    });
  }, [opts, profile, applyToSeries]);

  const ready = plan.filter(p => !p.skip);
  const skipped = plan.filter(p => p.skip);
  const seriesToChange = [...new Map(plan
    .filter(p => p.service === 'sonarr' && !p.error && !p.pending && p.currentProfileId !== Number(profile.sonarr))
    .map(p => [p.seriesId, p])).values()];

  async function submit() {
    setSubmitting(true);
    try {
      const res = await arrApi.upgrade({
        mediaIds: ready.map(r => r.mediaId),
        radarrProfileId: profile.radarr, sonarrProfileId: profile.sonarr, applyToSeries
      });
      setResults(res);
      onDone?.(res);
    } catch (err) {
      setResults({ error: err.response?.data?.error || err.message });
    } finally {
      setSubmitting(false);
    }
  }

  const titleOf = (id) => plan.find(p => p.mediaId === id)?.title || files.find(f => f.id === id)?.filename;

  return (
    <>
      <div className="fixed inset-0 bg-black/70 z-40 backdrop-blur-sm" onClick={onClose} />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="bg-surface-900 border border-border rounded-2xl w-full max-w-2xl shadow-2xl flex flex-col max-h-[90vh]">
          <div className="flex items-start gap-3 px-6 pt-5 pb-4 border-b border-border">
            <div className="w-9 h-9 rounded-lg bg-indigo-500/20 flex items-center justify-center flex-shrink-0">
              <ArrowUpCircle size={18} className="text-indigo-400" />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-text-primary font-semibold">Upgrade {files.length === 1 ? 'file' : `${files.length} files`}</h2>
              <p className="text-text-muted text-xs mt-0.5">
                Radarr and Sonarr search for a better copy and replace the file when it downloads. MediaMan tracks it and updates the library.
              </p>
            </div>
            <button onClick={onClose} className="p-1 text-text-muted hover:text-text-primary"><X size={16} /></button>
          </div>

          <div className="px-6 py-4 overflow-y-auto space-y-4 text-sm">
            {loadError && <p className="text-red-400">{loadError}</p>}
            {!opts && !loadError && (
              <p className="flex items-center gap-2 text-text-muted"><Loader2 size={14} className="animate-spin" /> Looking these up in Radarr and Sonarr…</p>
            )}

            {opts && !results && (
              <>
                {Object.entries(opts.services).map(([service, s]) => {
                  const Icon = ICON[service];
                  const chosen = profileById(service, profile[service]);
                  return (
                    <div key={service} className="rounded-xl border border-border bg-surface-800 p-4 space-y-2">
                      <div className="flex items-center gap-2">
                        <Icon size={18} />
                        <span className="text-text-primary font-medium">{s.name} quality profile</span>
                      </div>
                      <select
                        value={profile[service] ?? ''}
                        onChange={e => setProfile(p => ({ ...p, [service]: Number(e.target.value) }))}
                        className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-text-primary"
                      >
                        {s.profiles.map(p => (
                          <option key={p.id} value={p.id}>
                            {p.name}{p.cutoffResolution ? ` — aims for ${resLabel(p.cutoffResolution)}` : ''}{p.id === s.suggestedProfileId ? ' (suggested)' : ''}
                          </option>
                        ))}
                      </select>
                      <p className="text-text-muted text-xs">
                        {service === 'radarr'
                          ? <>Each movie is moved to <b className="text-text-secondary">{chosen?.name}</b>, set to monitored, and searched. Radarr keeps looking if nothing is out yet.</>
                          : <>Each episode is set to monitored and searched. Sonarr keeps looking if nothing is out yet.</>}
                        {chosen && !chosen.upgradeAllowed && <span className="text-amber-300"> This profile has upgrades switched off in {s.name}, so it won't replace a file it already considers good enough.</span>}
                      </p>
                    </div>
                  );
                })}

                {seriesToChange.length > 0 && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-2">
                    <p className="flex items-center gap-2 text-amber-300 font-medium"><AlertTriangle size={14} /> Sonarr sets quality per series, not per episode</p>
                    <p className="text-text-secondary text-xs leading-relaxed">
                      To upgrade {seriesToChange.length === 1 ? 'this episode' : 'these episodes'}, {seriesToChange.length === 1 ? 'the series' : 'these series'} must move to
                      {' '}<b>{profileById('sonarr', profile.sonarr)?.name}</b>. That applies to every episode Sonarr grabs for {seriesToChange.length === 1 ? 'it' : 'them'} from now on:
                    </p>
                    <ul className="text-xs text-text-secondary list-disc pl-5">
                      {seriesToChange.slice(0, 8).map(s => <li key={s.seriesId}>{s.seriesTitle} <span className="text-text-muted">(now {s.currentProfileName})</span></li>)}
                      {seriesToChange.length > 8 && <li>…and {seriesToChange.length - 8} more</li>}
                    </ul>
                    <label className="flex items-center gap-2 text-text-primary text-xs cursor-pointer">
                      <input type="checkbox" className="accent-indigo-500" checked={applyToSeries} onChange={e => setApplyToSeries(e.target.checked)} />
                      Yes, change the quality profile for {seriesToChange.length === 1 ? 'this series' : `these ${seriesToChange.length} series`}
                    </label>
                  </div>
                )}

                <div className="space-y-1">
                  {ready.map(item => (
                    <div key={item.mediaId} className="flex items-center gap-2 text-xs">
                      <CheckCircle2 size={12} className="text-green-400 flex-shrink-0" />
                      <span className="text-text-primary truncate">{item.title}</span>
                      <span className="text-text-muted whitespace-nowrap">{resLabel(item.resolution)} → {resLabel(item.target.cutoffResolution || item.target.maxResolution)}</span>
                    </div>
                  ))}
                  {skipped.map(item => (
                    <div key={item.mediaId} className="flex items-center gap-2 text-xs">
                      <XCircle size={12} className="text-text-muted flex-shrink-0" />
                      <span className="text-text-secondary truncate">{item.title || item.filename}</span>
                      <span className={cn('whitespace-nowrap', item.seriesBlocked ? 'text-amber-300' : 'text-text-muted')}>{item.skip}</span>
                    </div>
                  ))}
                </div>
              </>
            )}

            {results && (
              results.error ? <p className="text-red-400">{results.error}</p> : (
                <div className="space-y-2">
                  <p className="text-text-primary">
                    {results.requested > 0 && <><CheckCircle2 size={14} className="inline text-green-400 mr-1" />Asked for {results.requested} upgrade{results.requested === 1 ? '' : 's'}. Progress shows next to each file.</>}
                  </p>
                  {results.results.filter(r => !r.ok).map(r => (
                    <p key={r.mediaId} className="text-xs text-red-300"><XCircle size={11} className="inline mr-1" />{titleOf(r.mediaId)}: {r.error}</p>
                  ))}
                </div>
              )
            )}
          </div>

          <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-border">
            {results ? (
              <button onClick={onClose} className="px-4 py-2 rounded-lg bg-surface-700 hover:bg-surface-800 text-text-primary text-sm font-medium">Close</button>
            ) : (
              <>
                <button onClick={onClose} className="px-4 py-2 rounded-lg text-text-secondary hover:text-text-primary text-sm">Cancel</button>
                <button
                  onClick={submit}
                  disabled={!opts || ready.length === 0 || submitting}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {submitting ? <Loader2 size={14} className="animate-spin" /> : <ArrowUpCircle size={14} />}
                  {ready.length === 0 ? 'Nothing to upgrade' : `Upgrade ${ready.length} file${ready.length === 1 ? '' : 's'}`}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

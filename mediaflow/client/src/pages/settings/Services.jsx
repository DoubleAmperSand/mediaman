import { useEffect, useState } from 'react';
import { Plus, Trash2, CheckCircle2, XCircle, Loader2, Copy, Check, Pencil, X, Info, Cpu } from 'lucide-react';
import { services as servicesApi, settings as settingsApi } from '../../lib/api.js';
import { cn } from '../../lib/utils.js';
import Tooltip from '../../components/Tooltip.jsx';

function PlexIcon({ size = 16, className }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" className={className} aria-hidden="true">
      <path d="M3.987 8.409c-.96 0-1.587.28-2.12.933v-.72H0v8.88s.038.018.127.037c.138.03.821.187 1.331-.249.441-.377.542-.814.542-1.318v-1.283c.533.573 1.147.813 2 .813 1.84 0 3.253-1.493 3.253-3.48 0-2.12-1.36-3.613-3.266-3.613Zm16.748 5.595.406.591c.391.614.894.906 1.492.908.621-.012 1.064-.562 1.226-.755 0 0-.307-.27-.686-.72-.517-.614-1.214-1.755-1.24-1.803l-1.198 1.779Zm-3.205-1.955c0-2.08-1.52-3.64-3.52-3.64s-3.467 1.587-3.467 3.573a3.48 3.48 0 0 0 3.507 3.52c1.413 0 2.626-.84 3.253-2.293h-2.04l-.093.093c-.427.4-.72.533-1.227.533-.787 0-1.373-.506-1.453-1.266h4.986c.04-.214.054-.307.054-.52Zm-7.671-.219c0 .769.11 1.701.868 2.722l.056.069c-.306.526-.742.88-1.248.88-.399 0-.814-.211-1.138-.579a2.177 2.177 0 0 1-.538-1.441V6.409H9.86l-.001 5.421Zm9.283 3.46h-2.39l2.247-3.332-2.247-3.335h2.39l2.248 3.335-2.248 3.332Zm1.593-1.286Zm-17.162-.342c-.933 0-1.68-.773-1.68-1.72s.76-1.666 1.68-1.666c.92 0 1.68.733 1.68 1.68 0 .946-.733 1.706-1.68 1.706Zm18.361-1.974L24 8.622h-2.391l-.87 1.293 1.195 1.773Zm-9.404-.466c.16-.706.72-1.133 1.493-1.133.773 0 1.373.467 1.507 1.133h-3Z" />
    </svg>
  );
}

function SonarrIcon({ size = 16, className }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" className={className} aria-hidden="true">
      <path d="M21.212 4.282c1.851 2.204 2.777 4.776 2.777 7.718 0 2.848-.867 5.344-2.602 7.489a934.355 934.355 0 0 1-2.101-2.095c-1.477-1.477-1.792-3.293-1.792-5.278 0-2.224.127-3.486 1.577-4.935l2.478-2.478a13.209 13.209 0 0 0-.337-.421Zm-17.7 16.193C1.708 18.678.6 16.59.188 14.213A11.84 11.84 0 0 1 .011 12c0-.28.006-.548.017-.802 0-.026.007-.052.022-.078.153-2.601 1.076-4.889 2.767-6.865-.108.127-.214.256-.316.387 0 0 1.351 1.346 2.329 2.323 1.408 1.409 1.726 3.215 1.726 5.151 0 1.985-.249 3.762-1.781 5.295-1.035 1.035-2.119 2.124-2.119 2.124.112.136.229.271.349.404.029-.027 1.297-1.348 2.123-2.175 1.638-1.637 1.928-3.528 1.928-5.648 0-2.072-.365-3.997-1.873-5.504a620.045 620.045 0 0 0-2.366-2.357c.168-.196.342-.388.523-.576l3.117 3.106-.194.195 1.903 1.898.547-.549L6.81 6.432l-.196.196L3.495 3.52c.01-.009.436-.416.643-.597.009.011 2.28 2.283 2.28 2.283 1.538 1.537 3.5 1.955 5.621 1.955 2.18 0 4.134-.442 5.731-2.038.907-.908 2.153-2.149 2.162-2.16.17.151.491.461.56.528l.013.013-3.111 3.028-.001.002-.197-.194-1.876 1.903.552.543 1.875-1.903-.197-.194 3.109-3.026c.193.203.377.41.553.619-.03.025-2.495 2.546-2.495 2.546-1.556 1.556-1.723 2.9-1.723 5.288 0 2.121.361 4.054 1.939 5.632a576.91 576.91 0 0 0 2.133 2.124c-.183.208-.599.645-.613.66l-3.066-3.174.195-.196-1.995-1.986-.546.549 1.995 1.986.195-.196 3.065 3.172c-.021.019-.385.362-.552.506-.01-.013-1.974-1.978-1.974-1.978-1.842-1.842-3.299-2.039-5.731-2.039-2.338 0-3.92.239-5.632 1.95-.944.944-2.078 2.085-2.089 2.099-.275-.23-.649-.594-.649-.594l3.019-3.024.199.192 1.854-1.925-.558-.538-1.854 1.926.199.191-3.016 3.022ZM12 8.672A3.33 3.33 0 0 0 8.672 12 3.33 3.33 0 0 0 12 15.328 3.33 3.33 0 0 0 15.328 12 3.33 3.33 0 0 0 12 8.672ZM4.52 2.6C6.665.867 9.162 0 12.011 0c2.88 0 5.394.88 7.541 2.639 0 0-1.215 1.209-2.136 2.13-1.496 1.496-3.334 1.892-5.377 1.892-1.985 0-3.829-.37-5.267-1.809L4.52 2.6Zm14.837 18.909a9.507 9.507 0 0 1-.342.256C16.994 23.255 14.659 24 12.011 24c-2.652 0-4.983-.745-6.993-2.235-.104-.074-.208-.15-.31-.227 0 0 1.096-1.101 2.053-2.058 1.602-1.602 3.09-1.804 5.278-1.804 2.28 0 3.651.166 5.377 1.892l1.941 1.941Z" />
    </svg>
  );
}

function RadarrIcon({ size = 16, className }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" className={className} aria-hidden="true">
      <path d="M5.274 0C3.189.039 1.19 1.547 1.19 4.705l.184 14.518c0 1.47 1.103 2.205 2.573 2.021L3.764 3.786c0-1.654.919-1.838 2.022-1.103l14.7 8.27c1.103.734 1.655 1.47 1.838 2.756.92-1.654.552-4.043-1.286-5.33L7.991.846A4.559 4.559 0 0 0 5.274.001zm1.982 6.91-.184 10.107 9.004-5.146Zm13.598 6.064-15.068 8.82c-.92.552-2.022.736-3.124.368.918 1.47 3.307 2.389 5.145 1.47l12.68-7.35c1.102-.736 1.286-2.022.367-3.308z" />
    </svg>
  );
}

const POLL_OPTIONS = [
  { value: '5',  label: 'Every 5 minutes'  },
  { value: '15', label: 'Every 15 minutes' },
  { value: '30', label: 'Every 30 minutes' },
  { value: '60', label: 'Every hour'        },
];

const DEFS = {
  plex: {
    label: 'Plex Media Server',
    icon: PlexIcon,
    color: 'text-[#EBAF00]',
    desc: 'Notified after each encode or audio patch — triggers an immediate library refresh on the affected section.',
    placeholder: 'http://192.168.1.116:32400',
    addLabel: 'Add Server',
    authField: 'token',
    authLabel: 'Plex Token',
    authPlaceholder: 'xxxxxxxxxxxxxxxxxxxx',
  },
  sonarr: {
    label: 'Sonarr',
    icon: SonarrIcon,
    color: 'text-[#2596BE]',
    desc: 'Polls for new TV episode imports and receives webhooks for real-time detection. Add one instance per Sonarr installation.',
    placeholder: 'http://192.168.1.116:8989',
    addLabel: 'Add Instance',
    authField: 'api_key',
    authLabel: 'API Key',
    authPlaceholder: 'Paste your API key',
    authHint: 'Settings → General → Security in Sonarr',
    hasPoll: true,
    hasWebhook: true,
  },
  radarr: {
    label: 'Radarr',
    icon: RadarrIcon,
    color: 'text-[#FFCB3D]',
    desc: 'Polls for new movie imports and receives webhooks for real-time detection. Add one instance per Radarr installation.',
    placeholder: 'http://192.168.1.116:7878',
    addLabel: 'Add Instance',
    authField: 'api_key',
    authLabel: 'API Key',
    authPlaceholder: 'Paste your API key',
    authHint: 'Settings → General → Security in Radarr',
    hasPoll: true,
    hasWebhook: true,
  },
};

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button"
      onClick={() => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
      className="flex items-center gap-1 px-2 py-1 rounded bg-surface-700 hover:bg-surface-600 text-text-muted hover:text-text-primary transition-colors text-xs flex-shrink-0"
    >
      {copied ? <><Check size={11} /> Copied</> : <><Copy size={11} /> Copy</>}
    </button>
  );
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

function StatusDot({ result }) {
  if (!result) return <div className="w-2 h-2 rounded-full bg-surface-500 flex-shrink-0" />;
  return <div className={cn('w-2 h-2 rounded-full flex-shrink-0', result.ok ? 'bg-green-400' : 'bg-red-400')} />;
}

function InstanceRow({ svc, testResult, testing, onTest, onEdit, onDelete, onToggle }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-3 p-3 bg-surface-900 rounded-lg border border-border/60">
        <StatusDot result={testResult} />
        <div className="flex-1 min-w-0">
          <p className="text-text-primary text-sm font-medium">{svc.name}</p>
          <p className="text-text-muted text-xs font-mono truncate">{svc.url}</p>
        </div>
        <Toggle enabled={!!svc.enabled} onChange={onToggle} />
        <button onClick={onTest} disabled={testing}
          className="flex items-center gap-1.5 px-2.5 py-1.5 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded text-xs transition-colors disabled:opacity-50 flex-shrink-0"
        >
          {testing ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
          Test
        </button>
        <button onClick={onEdit} className="p-1.5 hover:bg-surface-700 text-text-muted hover:text-text-primary rounded transition-colors">
          <Pencil size={13} />
        </button>
        <button onClick={onDelete} className="p-1.5 hover:bg-red-500/20 text-text-muted hover:text-red-400 rounded transition-colors">
          <Trash2 size={13} />
        </button>
      </div>
      {testResult && (
        <div className={cn('flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs',
          testResult.ok
            ? 'bg-green-500/10 border-green-500/20 text-green-300'
            : 'bg-red-500/10 border-red-500/20 text-red-300'
        )}>
          {testResult.ok
            ? <><CheckCircle2 size={12} />
                Connected
                {testResult.serverName ? ` — ${testResult.serverName}` : ''}
                {testResult.appName ? ` — ${testResult.appName} v${testResult.version}` : ''}
              </>
            : <><XCircle size={12} /> {testResult.error || 'Connection failed'}</>
          }
        </div>
      )}
    </div>
  );
}

function EditRow({ type, initial, onSave, onCancel }) {
  const def = DEFS[type];
  const [form, setForm] = useState({
    name:          initial?.name          || '',
    url:           initial?.url           || '',
    api_key:       initial?.api_key       || '',
    token:         initial?.token         || '',
    poll_interval: String(initial?.poll_interval ?? 15),
    enabled:       initial ? !!initial.enabled : true,
  });
  const [saving, setSaving] = useState(false);

  async function submit() {
    if (!form.name.trim() || !form.url.trim()) return;
    setSaving(true);
    try { await onSave({ type, ...form, enabled: form.enabled ? 1 : 0 }); }
    finally { setSaving(false); }
  }

  return (
    <div className="p-4 bg-surface-900 rounded-xl border border-indigo-500/30 space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-text-muted text-xs block mb-1">Name</label>
          <input type="text" value={form.name}
            placeholder={type === 'plex' ? 'e.g. Main Plex' : `e.g. ${def.label}`}
            onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            className="w-full bg-surface-800 border border-border rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:border-indigo-500"
          />
        </div>
        <div>
          <label className="text-text-muted text-xs block mb-1">Server URL</label>
          <input type="text" value={form.url} placeholder={def.placeholder}
            onChange={e => setForm(f => ({ ...f, url: e.target.value }))}
            className="w-full bg-surface-800 border border-border rounded-lg px-3 py-2 text-sm text-text-primary font-mono placeholder-text-muted focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <div className={cn('grid gap-3', def.hasPoll ? 'grid-cols-2' : 'grid-cols-1')}>
        <div>
          <label className="text-text-muted text-xs block mb-1">{def.authLabel}</label>
          <input type="password"
            value={def.authField === 'token' ? form.token : form.api_key}
            placeholder={def.authPlaceholder}
            onChange={e => setForm(f => ({ ...f, [def.authField]: e.target.value }))}
            className="w-full bg-surface-800 border border-border rounded-lg px-3 py-2 text-sm text-text-primary font-mono placeholder-text-muted focus:outline-none focus:border-indigo-500"
          />
          {def.authHint && <p className="text-text-muted text-xs mt-1">{def.authHint}</p>}
          {type === 'plex' && (
            <p className="text-text-muted text-xs mt-1">
              <a href="https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/"
                target="_blank" rel="noreferrer" className="text-indigo-400 hover:text-indigo-300">
                How to find your Plex token ↗
              </a>
            </p>
          )}
        </div>
        {def.hasPoll && (
          <div>
            <label className="text-text-muted text-xs block mb-1">Poll Interval</label>
            <select value={form.poll_interval}
              onChange={e => setForm(f => ({ ...f, poll_interval: e.target.value }))}
              className="w-full bg-surface-800 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
            >
              {POLL_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <p className="text-text-muted text-xs mt-1">Fallback if webhook is missed</p>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between pt-1">
        <label className="flex items-center gap-2 text-text-secondary text-sm cursor-pointer select-none">
          <Toggle enabled={form.enabled} onChange={v => setForm(f => ({ ...f, enabled: v }))} />
          Enabled
        </label>
        <div className="flex gap-2">
          <button type="button" onClick={onCancel}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-700 hover:bg-surface-600 text-text-secondary rounded-lg text-sm transition-colors"
          >
            <X size={13} /> Cancel
          </button>
          <button type="button" onClick={submit}
            disabled={saving || !form.name.trim() || !form.url.trim()}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-60"
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Services() {
  const [list, setList] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [testing, setTesting] = useState({});
  const [testResults, setTestResults] = useState({});

  const [aiSettings, setAiSettings] = useState({ whisper_url: 'http://192.168.1.39:9000', ollama_url: 'http://192.168.1.39:11434', ollama_model: 'llama3.1:8b' });
  const [aiStatus, setAiStatus] = useState(null);
  const [testingAi, setTestingAi] = useState(false);
  const [savingAi, setSavingAi] = useState(false);

  async function load() {
    try { setList(await servicesApi.list()); } catch (_) {}
  }

  useEffect(() => {
    load();
    settingsApi.get().then(s => {
      if (Object.keys(s).length) setAiSettings(prev => ({ ...prev, ...s }));
    }).catch(() => {});
  }, []);

  async function handleSave(data) {
    if (typeof editingId === 'number') {
      await servicesApi.update(editingId, data);
    } else {
      await servicesApi.add(data);
    }
    setEditingId(null);
    load();
  }

  async function handleDelete(svc) {
    if (!confirm(`Remove "${svc.name}"?`)) return;
    await servicesApi.remove(svc.id);
    setTestResults(r => { const c = { ...r }; delete c[svc.id]; return c; });
    load();
  }

  async function handleToggle(svc) {
    await servicesApi.update(svc.id, { ...svc, enabled: svc.enabled ? 0 : 1 });
    load();
  }

  async function handleTest(svc) {
    setTesting(t => ({ ...t, [svc.id]: true }));
    try {
      const result = await servicesApi.test(svc.id);
      setTestResults(r => ({ ...r, [svc.id]: result }));
    } catch {
      setTestResults(r => ({ ...r, [svc.id]: { ok: false, error: 'Request failed' } }));
    } finally {
      setTesting(t => ({ ...t, [svc.id]: false }));
    }
  }

  async function saveAiSettings(e) {
    e.preventDefault();
    setSavingAi(true);
    try { await settingsApi.save(aiSettings); }
    catch (_) {}
    finally { setSavingAi(false); }
  }

  async function testAi() {
    setTestingAi(true);
    setAiStatus(null);
    try {
      await settingsApi.save(aiSettings);
      const status = await settingsApi.aiStatus();
      setAiStatus(status);
    } catch (_) { setAiStatus({ whisper: false, ollama: false, models: [] }); }
    finally { setTestingAi(false); }
  }

  const webhookBase = window.location.origin;

  function Section({ type }) {
    const def = DEFS[type];
    const Icon = def.icon;
    const instances = list.filter(s => s.type === type);
    const newKey = `new-${type}`;

    return (
      <section className="bg-surface-800 border border-border rounded-xl p-5">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-text-primary font-semibold text-sm flex items-center gap-2">
            <Icon size={16} className={def.color} />
            {def.label}
          </h2>
          {editingId !== newKey && (
            <button onClick={() => setEditingId(newKey)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-xs transition-colors"
            >
              <Plus size={13} /> {def.addLabel}
            </button>
          )}
        </div>
        <p className="text-text-muted text-xs mb-4">{def.desc}</p>

        {def.hasWebhook && instances.length > 0 && (
          <div className="mb-4">
            <label className="text-text-muted text-xs block mb-1 flex items-center gap-1">
              Webhook URL
              <Tooltip content={`In ${def.label}: Settings → Connect → Webhook. Set this URL and trigger on "On Import". One URL handles all ${def.label} instances.`}>
                <Info size={11} className="text-text-muted cursor-help" />
              </Tooltip>
            </label>
            <div className="flex items-center gap-2 bg-surface-900 border border-border rounded-lg px-3 py-2">
              <span className="text-text-muted text-xs font-mono flex-1 truncate">
                {webhookBase}/api/webhooks/{type}
              </span>
              <CopyButton text={`${webhookBase}/api/webhooks/${type}`} />
            </div>
          </div>
        )}

        <div className="space-y-2">
          {instances.map(svc =>
            editingId === svc.id
              ? <EditRow key={svc.id} type={type} initial={svc}
                  onSave={handleSave} onCancel={() => setEditingId(null)} />
              : <InstanceRow key={svc.id} svc={svc}
                  testResult={testResults[svc.id]}
                  testing={!!testing[svc.id]}
                  onTest={() => handleTest(svc)}
                  onEdit={() => setEditingId(svc.id)}
                  onDelete={() => handleDelete(svc)}
                  onToggle={() => handleToggle(svc)}
                />
          )}
          {editingId === newKey && (
            <EditRow type={type} initial={null}
              onSave={handleSave} onCancel={() => setEditingId(null)} />
          )}
        </div>

        {instances.length === 0 && editingId !== newKey && (
          <p className="text-text-muted text-sm text-center py-6 border border-dashed border-border rounded-lg">
            No {def.label} instances configured
          </p>
        )}
      </section>
    );
  }

  return (
    <div className="p-6 max-w-3xl space-y-6">
      <Section type="plex" />
      <Section type="sonarr" />
      <Section type="radarr" />

      {/* AI Services */}
      <section className="bg-surface-800 border border-border rounded-xl p-5">
        <h2 className="text-text-primary font-semibold text-sm mb-4 flex items-center gap-2">
          <Cpu size={16} className="text-indigo-400" />
          AI Services
        </h2>
        <form onSubmit={saveAiSettings} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-text-muted text-xs block mb-1">Whisper URL</label>
              <input type="text" value={aiSettings.whisper_url}
                onChange={e => setAiSettings(s => ({ ...s, whisper_url: e.target.value }))}
                className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary font-mono placeholder-text-muted focus:outline-none focus:border-indigo-500"
              />
              <p className="text-text-muted text-xs mt-1">Audio transcription &amp; language detection</p>
            </div>
            <div>
              <label className="text-text-muted text-xs block mb-1">Ollama URL</label>
              <input type="text" value={aiSettings.ollama_url}
                onChange={e => setAiSettings(s => ({ ...s, ollama_url: e.target.value }))}
                className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary font-mono placeholder-text-muted focus:outline-none focus:border-indigo-500"
              />
              <p className="text-text-muted text-xs mt-1">LLM for transcript analysis</p>
            </div>
          </div>
          <div>
            <label className="text-text-muted text-xs block mb-1">Ollama Model</label>
            <input type="text" value={aiSettings.ollama_model} placeholder="llama3.1:8b"
              onChange={e => setAiSettings(s => ({ ...s, ollama_model: e.target.value }))}
              className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary font-mono placeholder-text-muted focus:outline-none focus:border-indigo-500"
            />
            {aiStatus?.models?.length > 0 && (
              <p className="text-text-muted text-xs mt-1">Available: {aiStatus.models.join(', ')}</p>
            )}
          </div>

          {aiStatus && (
            <div className="grid grid-cols-2 gap-3">
              {[{ key: 'whisper', label: 'Whisper' }, { key: 'ollama', label: 'Ollama' }].map(s => (
                <div key={s.key} className={cn('flex items-center gap-2 px-3 py-2 rounded-lg border text-sm',
                  aiStatus[s.key] ? 'border-green-500/30 bg-green-500/10 text-green-300' : 'border-red-500/30 bg-red-500/10 text-red-300'
                )}>
                  {aiStatus[s.key] ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                  {s.label}: {aiStatus[s.key] ? 'Connected' : 'Unreachable'}
                </div>
              ))}
            </div>
          )}

          <div className="flex gap-2">
            <button type="button" onClick={testAi} disabled={testingAi}
              className="flex items-center gap-2 px-4 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors disabled:opacity-60"
            >
              {testingAi ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              Test Connection
            </button>
            <button type="submit" disabled={savingAi}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-60"
            >
              {savingAi ? <Loader2 size={14} className="animate-spin" /> : null}
              Save
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

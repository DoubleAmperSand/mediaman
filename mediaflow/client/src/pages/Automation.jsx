import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ReactFlow, Background, Controls, MiniMap,
  addEdge, useNodesState, useEdgesState,
  Handle, Position, Panel, useReactFlow, ReactFlowProvider,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Plus, Save, Trash2, Zap, Settings2, X,
  Radio, Clapperboard, Wand2, Volume2, Globe, ShieldCheck,
  GitBranch, ChevronDown, ToggleLeft, ToggleRight, Copy, Play,
  Tag, Loader2, AlertTriangle,
} from 'lucide-react';

const SonarrIcon = SonarrBrand;
const RadarrIcon = RadarrBrand;
const PlexIcon   = PlexBrand;
import { automation as autoApi, services as servicesApi } from '../lib/api.js';
import { SonarrIcon as SonarrBrand, RadarrIcon as RadarrBrand, PlexIcon as PlexBrand } from '../components/ServiceIcons.jsx';
import { cn } from '../lib/utils.js';

// ── Node & condition definitions ──────────────────────────────────────────────

const TRIGGERS = [
  {
    type: 'trigger', triggerType: 'sonarr',
    label: 'Sonarr',
    description: 'TV download / import event',
    icon: SonarrIcon, color: 'emerald',
    webhookPath: '/api/webhooks/sonarr',
    config: [
      { key: 'events', label: 'Fire on', type: 'multicheck',
        options: ['Download', 'EpisodeFileRenamed', 'SeriesAdd'],
        default: ['Download'] },
    ],
  },
  {
    type: 'trigger', triggerType: 'radarr',
    label: 'Radarr',
    description: 'Movie download / import event',
    icon: RadarrIcon, color: 'emerald',
    webhookPath: '/api/webhooks/radarr',
    config: [
      { key: 'events', label: 'Fire on', type: 'multicheck',
        options: ['Download', 'MovieAdded', 'Rename'],
        default: ['Download'] },
    ],
  },
  {
    type: 'trigger', triggerType: 'file-added',
    label: 'File Added to Library',
    description: 'Fires when a library scan finds a new file',
    icon: Radio, color: 'emerald',
    config: [],
  },
  {
    type: 'trigger', triggerType: 'manual',
    label: 'Manual / API',
    description: 'Use the Run button on this page or POST to /api/automation/workflows/:id/run',
    icon: Play, color: 'emerald',
    config: [],
  },
];

const ACTIONS = [
  {
    type: 'action', actionType: 'analyze',
    label: 'Analyze File',
    description: 'Re-probe codec, tracks, duration, and quality',
    icon: Wand2, color: 'indigo',
    populates: 'Codec, resolution, duration, audio tracks',
    config: [],
  },
  {
    type: 'action', actionType: 'encode',
    label: 'Encode',
    description: 'Transcode to target codec and quality',
    icon: Clapperboard, color: 'indigo',
    config: [
      { key: 'codec',       label: 'Codec',        type: 'select',  options: ['h265', 'h264', 'av1'], default: 'h265' },
      { key: 'crf',         label: 'Quality (CRF)', type: 'slider',  default: 22, min: 0, max: 51,
        hint: 'Lower = better quality, larger file. 18–28 is typical.' },
      { key: 'preset',      label: 'Speed Preset',  type: 'select',  options: ['ultrafast','superfast','veryfast','faster','fast','medium','slow','slower','veryslow'], default: 'medium' },
      { key: 'useCuda',     label: 'Use GPU (NVENC)', type: 'toggle', default: true },
      { key: 'copyAudio',   label: 'Copy audio (no re-encode)', type: 'toggle', default: true },
      { key: 'outputMode',  label: 'Output',        type: 'select',  options: ['replace', 'alongside'], default: 'replace',
        hint: '"Replace" overwrites the original. "Alongside" saves next to it.' },
      { key: 'bitrateCapMbps', label: 'Bitrate cap (Mbps)', type: 'slider', default: 0, min: 0, max: 50,
        hint: '0 = no cap (CRF only). Set to limit file size.' },
    ],
  },
  {
    type: 'action', actionType: 'fix-audio-sync',
    label: 'Fix Audio Sync',
    description: 'Detect and correct audio/video sync offset',
    icon: Volume2, color: 'indigo',
    populates: 'audio_sync_ok, audio_sync_offset',
    config: [
      { key: 'maxOffsetMs',  label: 'Max offset to fix (ms)', type: 'slider', default: 500, min: 50, max: 2000,
        hint: 'Offsets larger than this will be flagged but not auto-fixed.' },
      { key: 'autoFix',      label: 'Auto-fix detected issues', type: 'toggle', default: true },
    ],
  },
  {
    type: 'action', actionType: 'remove-tracks',
    label: 'Remove Tracks',
    description: 'Strip unwanted audio or subtitle tracks',
    icon: X, color: 'indigo',
    config: [
      { key: 'keepLanguages',       label: 'Keep audio languages', type: 'tags', default: ['eng'], placeholder: 'Type language code + Enter (e.g. eng, jpn)' },
      { key: 'removeCommentary',    label: 'Remove commentary tracks', type: 'toggle', default: true },
      { key: 'removeDescriptive',   label: 'Remove descriptive audio', type: 'toggle', default: true },
      { key: 'keepSubtitleLangs',   label: 'Keep subtitle languages', type: 'tags', default: ['eng'], placeholder: 'Type language code + Enter' },
      { key: 'keepForcedSubsOnly',  label: 'Keep forced subtitles only', type: 'toggle', default: false },
      { key: 'removeAllSubs',       label: 'Remove all subtitles', type: 'toggle', default: false },
    ],
  },
  {
    type: 'action', actionType: 'foreign-scan',
    label: 'Foreign Language Scan',
    description: 'Detect if dialogue is in a foreign language',
    icon: Globe, color: 'indigo',
    populates: 'foreign_lang_detected, detected_language',
    config: [
      { key: 'referenceLanguage', label: 'Expected language', type: 'select',
        options: ['eng','jpn','fre','ger','spa','ita','por','rus','chi','kor'], default: 'eng' },
      { key: 'confidenceThreshold', label: 'Detection confidence (%)', type: 'slider', default: 70, min: 30, max: 99 },
    ],
  },
  {
    type: 'action', actionType: 'verify',
    label: 'Verify File',
    description: 'Check for decoding errors and corruption',
    icon: ShieldCheck, color: 'indigo',
    config: [
      { key: 'timeoutSec',  label: 'Timeout (seconds)', type: 'slider', default: 120, min: 30, max: 600 },
      { key: 'strictMode',  label: 'Strict mode (fail on warnings)', type: 'toggle', default: false },
    ],
  },
  {
    type: 'action', actionType: 'rename',
    label: 'Rename File',
    description: 'Apply a naming pattern to the file using the Naming tool',
    icon: Tag, color: 'indigo',
    config: [
      { key: 'pattern', label: 'Pattern', type: 'text',
        default: '{Title} ({Year})',
        placeholder: '{Title} ({Year}) [{Resolution}]',
        hint: 'Tokens: {Title} {Year} {Resolution} {Codec} {Season} {Episode}' },
    ],
  },
  {
    type: 'action', actionType: 'plex-refresh',
    label: 'Refresh Plex',
    description: 'Trigger a Plex library section refresh using the configured Plex service',
    icon: PlexIcon, color: 'indigo',
    usesService: 'plex',
    config: [
      { key: 'sectionId',   label: 'Library section ID', type: 'text',   default: '1', placeholder: '1',
        hint: 'Leave blank to refresh all sections.' },
      { key: 'refreshMode', label: 'Refresh type',        type: 'select', options: ['partial', 'full'], default: 'partial',
        hint: '"Partial" scans only new files. "Full" rescans everything.' },
    ],
  },
];

const CONDITIONS = [
  {
    type: 'condition', conditionType: 'if-codec',
    label: 'If Codec Is',
    description: 'Branch based on the video codec',
    icon: GitBranch, color: 'amber',
    requires: 'Analyze File',
    requiresNote: 'Reads the codec stored by Analyze File. Run that node first.',
    config: [
      { key: 'codec', label: 'Codec to match', type: 'select',
        options: ['h264', 'h265', 'av1', 'mpeg2video', 'vc1', 'vp9'], default: 'h264' },
    ],
  },
  {
    type: 'condition', conditionType: 'if-resolution',
    label: 'If Resolution Is',
    description: 'Branch based on video resolution',
    icon: GitBranch, color: 'amber',
    requires: 'Analyze File',
    requiresNote: 'Reads the resolution stored by Analyze File. Run that node first.',
    config: [
      { key: 'resolution', label: 'Resolution to match', type: 'select',
        options: ['4K (2160p)', '1080p', '720p', 'SD (< 720p)'], default: '1080p' },
    ],
  },
  {
    type: 'condition', conditionType: 'if-sync-issues',
    label: 'If Has Sync Issues',
    description: 'Branch if audio sync problems were detected',
    icon: GitBranch, color: 'amber',
    requires: 'Fix Audio Sync',
    requiresNote: 'Reads the sync status set by Fix Audio Sync. Run that node first.',
    config: [
      { key: 'minOffsetMs', label: 'Min offset to trigger (ms)', type: 'slider', default: 50, min: 10, max: 500 },
    ],
  },
  {
    type: 'condition', conditionType: 'if-foreign',
    label: 'If Foreign Audio',
    description: 'Branch if foreign language was detected',
    icon: GitBranch, color: 'amber',
    requires: 'Foreign Language Scan',
    requiresNote: 'Reads the detection result set by Foreign Language Scan. Run that node first.',
    config: [],
  },
];

const ALL_DEFS = [...TRIGGERS, ...ACTIONS, ...CONDITIONS];

const COLOR_MAP = {
  emerald: { bg: 'bg-emerald-500/15', border: 'border-emerald-500/35', header: 'bg-emerald-700', icon: 'text-emerald-400', handle: '#10b981', handleNo: '#ef4444' },
  indigo:  { bg: 'bg-indigo-500/15',  border: 'border-indigo-500/35',  header: 'bg-indigo-700',  icon: 'text-indigo-400',  handle: '#6366f1', handleNo: '#ef4444' },
  amber:   { bg: 'bg-amber-500/15',   border: 'border-amber-500/35',   header: 'bg-amber-700',   icon: 'text-amber-400',   handle: '#f59e0b', handleNo: '#ef4444' },
};

function getDef(data) {
  return ALL_DEFS.find(d =>
    (d.triggerType    && d.triggerType    === data.triggerType)    ||
    (d.actionType     && d.actionType     === data.actionType)     ||
    (d.conditionType  && d.conditionType  === data.conditionType)
  ) || {};
}

// ── Custom node ───────────────────────────────────────────────────────────────

function FlowNode({ id, data, selected }) {
  const { deleteElements } = useReactFlow();
  const def  = getDef(data);
  const Icon = def.icon || Zap;
  const c    = COLOR_MAP[def.color || 'indigo'];
  const isTrigger   = data.type === 'trigger';
  const isCondition = data.type === 'condition';
  const summary     = buildSummary(data, def);

  function onDelete(e) {
    e.stopPropagation();
    deleteElements({ nodes: [{ id }] });
  }

  return (
    <div className={cn(
      'rounded-xl border shadow-xl min-w-[210px] max-w-[250px] relative group',
      c.bg, c.border,
      selected ? 'ring-2 ring-white/25 shadow-indigo-900/40' : ''
    )}>
      {/* Delete button — shows on hover or select */}
      <button
        onClick={onDelete}
        className="absolute -top-2.5 -right-2.5 w-5 h-5 bg-red-600 hover:bg-red-500 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-10 shadow-lg"
      >
        <X size={10} className="text-white" />
      </button>

      {/* Header */}
      <div className={cn('flex items-center gap-2 px-3 py-2 rounded-t-xl', c.header)}>
        <Icon size={13} className="text-white flex-shrink-0" />
        <span className="text-white text-xs font-semibold truncate flex-1">{data.label || def.label}</span>
        {isCondition && <span className="text-white/50 text-[10px]">Y/N</span>}
      </div>

      {/* Body */}
      <div className="px-3 py-2 space-y-1">
        {summary
          ? <p className="text-xs text-gray-300 leading-snug">{summary}</p>
          : <p className="text-xs text-gray-500 italic leading-snug">{def.description}</p>
        }
        {def.webhookPath && (
          <p className="text-[10px] text-emerald-400/70 font-mono truncate">{def.webhookPath}</p>
        )}
      </div>

      {/* Condition branch labels */}
      {isCondition && (
        <div className="flex justify-between px-3 pb-2 text-[10px]">
          <span className="text-emerald-400">Yes ↓</span>
          <span className="text-red-400">No ↓</span>
        </div>
      )}

      {/* Handles */}
      {!isTrigger && (
        <Handle type="target" position={Position.Left}
          style={{ background: c.handle, width: 11, height: 11, border: '2px solid #0d1117' }} />
      )}

      {isCondition ? (
        <>
          <Handle type="source" id="yes" position={Position.Bottom}
            style={{ background: '#10b981', width: 11, height: 11, border: '2px solid #0d1117', left: '30%' }} />
          <Handle type="source" id="no" position={Position.Bottom}
            style={{ background: '#ef4444', width: 11, height: 11, border: '2px solid #0d1117', left: '70%' }} />
        </>
      ) : (
        <Handle type="source" id="out" position={Position.Right}
          style={{ background: c.handle, width: 11, height: 11, border: '2px solid #0d1117' }} />
      )}
    </div>
  );
}

function buildSummary(data, def) {
  const cfg = data.config || {};
  if (data.actionType === 'encode') {
    const parts = [];
    if (cfg.codec)   parts.push(cfg.codec.toUpperCase());
    if (cfg.crf !== undefined) parts.push(`CRF ${cfg.crf}`);
    if (cfg.preset)  parts.push(cfg.preset);
    if (cfg.useCuda) parts.push('GPU');
    return parts.join(' · ') || null;
  }
  if (data.actionType === 'remove-tracks') {
    const langs = cfg.keepLanguages;
    return langs?.length ? `Keep audio: ${langs.join(', ')}` : null;
  }
  if (data.actionType === 'fix-audio-sync') {
    return cfg.autoFix ? `Auto-fix up to ${cfg.maxOffsetMs || 500}ms` : 'Detect only';
  }
  if (data.actionType === 'plex-refresh') {
    return cfg.plexUrl ? `${cfg.plexUrl} · Section ${cfg.sectionId || '?'}` : null;
  }
  if (data.conditionType === 'if-codec') {
    return cfg.codec ? `Codec = ${cfg.codec}` : null;
  }
  if (data.conditionType === 'if-resolution') {
    return cfg.resolution || null;
  }
  if (data.conditionType === 'if-sync-issues') {
    return `Offset > ${cfg.minOffsetMs || 50}ms`;
  }
  if (data.triggerType === 'sonarr' || data.triggerType === 'radarr') {
    const events = cfg.events;
    return events?.length ? events.join(', ') : null;
  }
  return null;
}

const nodeTypes = { flowNode: FlowNode };

// ── Config panel ──────────────────────────────────────────────────────────────

function RegisterWebhookRow({ svc, webhookUrl }) {
  const [state, setState] = useState('idle'); // idle | loading | ok | err
  const [errMsg, setErrMsg] = useState('');

  async function register() {
    setState('loading');
    try {
      await autoApi.registerWebhook({ type: svc.type, serviceId: svc.id, webhookUrl });
      setState('ok');
    } catch (e) {
      setErrMsg(e?.response?.data?.error || 'Failed');
      setState('err');
    }
  }

  return (
    <div className="flex items-center gap-2 py-1.5">
      <div className="flex-1 min-w-0">
        <p className="text-text-primary text-xs font-medium truncate">{svc.name}</p>
        <p className="text-text-muted text-[10px] font-mono truncate">{svc.url}</p>
      </div>
      {state === 'ok'
        ? <span className="text-emerald-400 text-xs flex items-center gap-1">✓ Registered</span>
        : state === 'err'
        ? <span className="text-red-400 text-[10px]">{errMsg}</span>
        : (
          <button onClick={register} disabled={state === 'loading'}
            className="flex-shrink-0 text-xs px-2 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded transition-colors disabled:opacity-50">
            {state === 'loading' ? '…' : 'Register'}
          </button>
        )
      }
    </div>
  );
}

function ConfigPanel({ node, onChange, onClose, services = [] }) {
  const def = getDef(node.data);
  const Icon = def.icon || Zap;
  const c    = COLOR_MAP[def.color || 'indigo'];
  const cfg  = node.data.config || {};

  const triggerType   = node.data.triggerType;
  const matchedSvcs   = services.filter(s => s.type === triggerType && s.enabled);
  const plexSvcs      = services.filter(s => s.type === 'plex' && s.enabled);
  const webhookUrl    = def.webhookPath ? `${window.location.origin}${def.webhookPath}` : null;

  function set(key, val) {
    onChange({ ...node.data, config: { ...cfg, [key]: val } });
  }

  return (
    <div className="w-80 bg-surface-900 border-l border-border flex flex-col h-full flex-shrink-0">
      <div className={cn('flex items-center justify-between px-4 py-3', c.header)}>
        <div className="flex items-center gap-2">
          <Icon size={15} className="text-white" />
          <span className="text-white text-sm font-semibold">{def.label}</span>
        </div>
        <button onClick={onClose} className="text-white/60 hover:text-white"><X size={16} /></button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Condition "requires" banner */}
        {def.requiresNote && (
          <div className="bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2.5 text-xs text-amber-200">
            <p className="font-semibold text-amber-300 mb-0.5">Requires: {def.requires}</p>
            <p>{def.requiresNote}</p>
            <p className="mt-1.5 text-amber-200/70">
              The <span className="font-mono">Yes</span> branch fires when the condition matches.
              The <span className="font-mono">No</span> branch fires when it does not.
            </p>
          </div>
        )}

        {/* Sonarr / Radarr trigger — service-aware webhook */}
        {def.webhookPath && (
          matchedSvcs.length === 0 ? (
            <div className="bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2.5 text-xs text-amber-200">
              <p className="font-semibold text-amber-300 mb-1">No {def.label} configured</p>
              <p>Go to <span className="font-medium">Settings → Services</span> to add a {def.label} instance first.</p>
            </div>
          ) : (
            <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2.5 text-xs">
              <p className="font-semibold text-emerald-300 mb-2">Register webhook with {def.label}</p>
              <div className="divide-y divide-border/40">
                {matchedSvcs.map(svc => (
                  <RegisterWebhookRow key={svc.id} svc={svc} webhookUrl={webhookUrl} />
                ))}
              </div>
              <p className="text-emerald-200/60 mt-2 leading-snug">
                MediaMan registers itself as a notification in {def.label} so it fires automatically on every import.
              </p>
            </div>
          )
        )}

        {/* Plex action — show configured services */}
        {node.data.actionType === 'plex-refresh' && (
          plexSvcs.length === 0 ? (
            <div className="bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2.5 text-xs text-amber-200">
              <p className="font-semibold text-amber-300 mb-1">No Plex server configured</p>
              <p>Go to <span className="font-medium">Settings → Services</span> to add a Plex instance first.</p>
            </div>
          ) : (
            <div className="bg-surface-700/50 border border-border rounded-lg px-3 py-2.5 text-xs text-text-muted">
              <p className="text-text-secondary font-medium mb-1.5">Uses configured Plex server</p>
              {plexSvcs.map(s => (
                <p key={s.id} className="font-mono truncate text-text-muted">{s.name} — {s.url}</p>
              ))}
            </div>
          )
        )}

        {/* Populates note for actions */}
        {def.populates && (
          <div className="bg-surface-700/50 border border-border rounded-lg px-3 py-2 text-xs text-text-muted">
            <span className="text-text-secondary font-medium">Populates: </span>{def.populates}
          </div>
        )}

        {/* Label */}
        <div>
          <label className="text-text-muted text-xs mb-1 block">Label</label>
          <input
            className="w-full bg-surface-700 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
            value={node.data.label || def.label || ''}
            onChange={e => onChange({ ...node.data, label: e.target.value })}
          />
        </div>

        {/* Dynamic config fields */}
        {(def.config || []).map(field => (
          <ConfigField key={field.key} field={field}
            value={cfg[field.key] !== undefined ? cfg[field.key] : field.default}
            onChange={val => set(field.key, val)} />
        ))}

        {(!def.config || def.config.length === 0) && !def.requiresNote && !def.webhookPath && !def.usesService && (
          <p className="text-text-muted text-xs italic">{def.description}</p>
        )}
      </div>
    </div>
  );
}

function ConfigField({ field, value, onChange }) {
  if (field.type === 'select') return (
    <div>
      <label className="text-text-muted text-xs mb-1 block">{field.label}</label>
      <select className="w-full bg-surface-700 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
        value={value} onChange={e => onChange(e.target.value)}>
        {field.options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
      {field.hint && <p className="text-text-muted text-xs mt-1">{field.hint}</p>}
    </div>
  );

  if (field.type === 'text') return (
    <div>
      <label className="text-text-muted text-xs mb-1 block">{field.label}</label>
      <input type="text"
        className="w-full bg-surface-700 border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-indigo-500"
        value={value} placeholder={field.placeholder}
        onChange={e => onChange(e.target.value)} />
      {field.hint && <p className="text-text-muted text-xs mt-1">{field.hint}</p>}
    </div>
  );

  if (field.type === 'slider') return (
    <div>
      <label className="text-text-muted text-xs mb-1 flex items-center justify-between">
        {field.label}
        <span className="text-text-primary font-mono text-sm">{value}{value === 0 && field.key === 'bitrateCapMbps' ? ' (off)' : ''}</span>
      </label>
      <input type="range" min={field.min ?? 0} max={field.max ?? 100} value={value}
        onChange={e => onChange(Number(e.target.value))} className="w-full accent-indigo-500" />
      {field.hint && <p className="text-text-muted text-xs mt-1">{field.hint}</p>}
    </div>
  );

  if (field.type === 'toggle') return (
    <div className="flex items-center justify-between">
      <label className="text-text-muted text-xs">{field.label}</label>
      <button onClick={() => onChange(!value)} className="text-text-secondary">
        {value ? <ToggleRight size={22} className="text-indigo-400" /> : <ToggleLeft size={22} />}
      </button>
    </div>
  );

  if (field.type === 'tags') {
    const tags = Array.isArray(value) ? value : [];
    return (
      <div>
        <label className="text-text-muted text-xs mb-1 block">{field.label}</label>
        <div className="flex flex-wrap gap-1 mb-2 min-h-[24px]">
          {tags.map(t => (
            <span key={t} className="flex items-center gap-1 bg-surface-600 text-text-secondary text-xs px-2 py-0.5 rounded-full">
              {t}
              <button onClick={() => onChange(tags.filter(x => x !== t))} className="hover:text-red-400"><X size={10} /></button>
            </span>
          ))}
        </div>
        <input className="w-full bg-surface-700 border border-border rounded-lg px-3 py-1.5 text-xs text-text-primary focus:outline-none focus:border-indigo-500"
          placeholder={field.placeholder || 'Type and press Enter'}
          onKeyDown={e => {
            if (e.key === 'Enter' && e.target.value.trim()) {
              const v = e.target.value.trim().toLowerCase();
              if (!tags.includes(v)) onChange([...tags, v]);
              e.target.value = '';
            }
          }} />
      </div>
    );
  }

  if (field.type === 'multicheck') {
    const selected = Array.isArray(value) ? value : [];
    return (
      <div>
        <label className="text-text-muted text-xs mb-2 block">{field.label}</label>
        <div className="space-y-1.5">
          {field.options.map(opt => (
            <label key={opt} className="flex items-center gap-2 cursor-pointer group">
              <input type="checkbox" checked={selected.includes(opt)}
                onChange={() => onChange(selected.includes(opt) ? selected.filter(x => x !== opt) : [...selected, opt])}
                className="accent-indigo-500" />
              <span className="text-text-secondary text-xs group-hover:text-text-primary transition-colors">{opt}</span>
            </label>
          ))}
        </div>
      </div>
    );
  }

  return null;
}

// ── Node palette ──────────────────────────────────────────────────────────────

function PaletteItem({ def, onDragStart }) {
  const Icon = def.icon || Zap;
  const c    = COLOR_MAP[def.color || 'indigo'];
  return (
    <div draggable onDragStart={e => onDragStart(e, def)}
      className={cn('flex items-center gap-2.5 px-3 py-2.5 rounded-lg border cursor-grab active:cursor-grabbing transition-all hover:brightness-125 hover:scale-[1.02]', c.bg, c.border)}>
      <Icon size={13} className={c.icon} />
      <div className="min-w-0">
        <p className="text-text-primary text-xs font-medium leading-tight">{def.label}</p>
        <p className="text-text-muted text-[10px] truncate leading-tight mt-0.5">{def.description}</p>
      </div>
    </div>
  );
}

// ── Presets ───────────────────────────────────────────────────────────────────

const PRESETS = [
  {
    name: 'New Media Pipeline',
    description: 'Sonarr/Radarr → Analyze → Fix Sync → Encode',
    flow: {
      nodes: [
        { id: '1', type: 'flowNode', position: { x: 60,  y: 80  }, data: { type: 'trigger', triggerType: 'sonarr', label: 'Sonarr', config: { events: ['Download'] } } },
        { id: '2', type: 'flowNode', position: { x: 60,  y: 240 }, data: { type: 'trigger', triggerType: 'radarr', label: 'Radarr', config: { events: ['Download'] } } },
        { id: '3', type: 'flowNode', position: { x: 340, y: 160 }, data: { type: 'action', actionType: 'analyze', label: 'Analyze File' } },
        { id: '4', type: 'flowNode', position: { x: 600, y: 80  }, data: { type: 'action', actionType: 'fix-audio-sync', label: 'Fix Audio Sync', config: { maxOffsetMs: 500, autoFix: true } } },
        { id: '5', type: 'flowNode', position: { x: 600, y: 240 }, data: { type: 'action', actionType: 'encode', label: 'Encode', config: { codec: 'h265', crf: 22, preset: 'medium', useCuda: true, copyAudio: true, outputMode: 'replace' } } },
      ],
      edges: [
        { id: 'e1-3', source: '1', sourceHandle: 'out', target: '3', animated: true },
        { id: 'e2-3', source: '2', sourceHandle: 'out', target: '3', animated: true },
        { id: 'e3-4', source: '3', sourceHandle: 'out', target: '4', animated: true },
        { id: 'e3-5', source: '3', sourceHandle: 'out', target: '5', animated: true },
      ],
    },
  },
  {
    name: 'Smart Encode (Skip If Already H265)',
    description: 'Only encode files that are not already H265',
    flow: {
      nodes: [
        { id: '1', type: 'flowNode', position: { x: 60,  y: 160 }, data: { type: 'trigger', triggerType: 'sonarr', label: 'Sonarr', config: { events: ['Download'] } } },
        { id: '2', type: 'flowNode', position: { x: 320, y: 160 }, data: { type: 'action', actionType: 'analyze', label: 'Analyze File' } },
        { id: '3', type: 'flowNode', position: { x: 580, y: 160 }, data: { type: 'condition', conditionType: 'if-codec', label: 'If Codec Is', config: { codec: 'h265' } } },
        { id: '4', type: 'flowNode', position: { x: 840, y: 280 }, data: { type: 'action', actionType: 'encode', label: 'Encode to H265', config: { codec: 'h265', crf: 22, preset: 'medium', useCuda: true, copyAudio: true, outputMode: 'replace' } } },
      ],
      edges: [
        { id: 'e1-2', source: '1', sourceHandle: 'out', target: '2', animated: true },
        { id: 'e2-3', source: '2', sourceHandle: 'out', target: '3', animated: true },
        { id: 'e3-4', source: '3', sourceHandle: 'no',  target: '4', animated: true },
      ],
    },
  },
  {
    name: 'Full Quality Pipeline',
    description: 'Analyze → Fix Sync → Clean Tracks → Encode → Verify → Plex refresh',
    flow: {
      nodes: [
        { id: '1', type: 'flowNode', position: { x: 60,  y: 80  }, data: { type: 'trigger', triggerType: 'sonarr', label: 'Sonarr', config: { events: ['Download'] } } },
        { id: '2', type: 'flowNode', position: { x: 60,  y: 240 }, data: { type: 'trigger', triggerType: 'radarr', label: 'Radarr', config: { events: ['Download'] } } },
        { id: '3', type: 'flowNode', position: { x: 320, y: 160 }, data: { type: 'action', actionType: 'analyze', label: 'Analyze File' } },
        { id: '4', type: 'flowNode', position: { x: 580, y: 60  }, data: { type: 'action', actionType: 'fix-audio-sync', label: 'Fix Audio Sync', config: { maxOffsetMs: 500, autoFix: true } } },
        { id: '5', type: 'flowNode', position: { x: 580, y: 240 }, data: { type: 'action', actionType: 'remove-tracks', label: 'Remove Tracks', config: { keepLanguages: ['eng'], removeCommentary: true, removeDescriptive: true, keepSubtitleLangs: ['eng'], keepForcedSubsOnly: false, removeAllSubs: false } } },
        { id: '6', type: 'flowNode', position: { x: 840, y: 160 }, data: { type: 'action', actionType: 'encode', label: 'Encode', config: { codec: 'h265', crf: 22, preset: 'medium', useCuda: true, copyAudio: true, outputMode: 'replace' } } },
        { id: '7', type: 'flowNode', position: { x: 1100, y: 60  }, data: { type: 'action', actionType: 'verify', label: 'Verify File', config: { timeoutSec: 120, strictMode: false } } },
        { id: '8', type: 'flowNode', position: { x: 1100, y: 240 }, data: { type: 'action', actionType: 'plex-refresh', label: 'Refresh Plex', config: { plexUrl: '', plexToken: '', sectionId: '', refreshMode: 'partial' } } },
      ],
      edges: [
        { id: 'e1-3', source: '1', sourceHandle: 'out', target: '3', animated: true },
        { id: 'e2-3', source: '2', sourceHandle: 'out', target: '3', animated: true },
        { id: 'e3-4', source: '3', sourceHandle: 'out', target: '4', animated: true },
        { id: 'e3-5', source: '3', sourceHandle: 'out', target: '5', animated: true },
        { id: 'e4-6', source: '4', sourceHandle: 'out', target: '6', animated: true },
        { id: 'e5-6', source: '5', sourceHandle: 'out', target: '6', animated: true },
        { id: 'e6-7', source: '6', sourceHandle: 'out', target: '7', animated: true },
        { id: 'e6-8', source: '6', sourceHandle: 'out', target: '8', animated: true },
      ],
    },
  },
];

// ── Canvas inner (needs ReactFlowProvider context) ────────────────────────────

function AutomationCanvas({
  nodes, edges, onNodesChange, onEdgesChange,
  onConnect, onInit, onDrop, onDragOver, onNodeClick, onPaneClick,
}) {
  return (
    <ReactFlow
      nodes={nodes} edges={edges}
      onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
      onConnect={onConnect} onInit={onInit}
      onDrop={onDrop} onDragOver={onDragOver}
      onNodeClick={onNodeClick} onPaneClick={onPaneClick}
      nodeTypes={nodeTypes}
      fitView
      colorMode="dark"
      deleteKeyCode={['Backspace', 'Delete']}
      defaultEdgeOptions={{ animated: true, style: { stroke: '#6366f1', strokeWidth: 2 } }}
    >
      <Background color="#1e2130" gap={24} size={1} />
      <Controls className="!bg-surface-800 !border-border !rounded-xl !shadow-xl" />
      <MiniMap className="!bg-surface-800 !border-border !rounded-xl"
        nodeColor={n => {
          const d = getDef(n.data || {});
          return d.color === 'emerald' ? '#10b981' : d.color === 'amber' ? '#f59e0b' : '#6366f1';
        }}
      />
      <Panel position="top-right"
        className="text-text-muted text-xs bg-surface-800/80 px-3 py-1.5 rounded-lg border border-border">
        Drag from palette · Click to configure · Hover node for delete · Select edge + Delete to remove
      </Panel>
    </ReactFlow>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

function AutomationInner() {
  const [workflows, setWorkflows]         = useState([]);
  const [services, setServices]           = useState([]);
  const [activeId, setActiveId]           = useState(null);
  const [activeName, setActiveName]       = useState('');
  const [activeEnabled, setActiveEnabled] = useState(true);
  const [saving, setSaving]               = useState(false);
  const [saved, setSaved]                 = useState(false);
  const [selectedNode, setSelectedNode]   = useState(null);
  const [showPresets, setShowPresets]     = useState(false);
  const [showRunDialog, setShowRunDialog] = useState(false);
  const [runMediaId, setRunMediaId]       = useState('');
  const [running, setRunning]             = useState(false);
  const [runResult, setRunResult]         = useState(null);
  const [autoError, setAutoError]         = useState('');

  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);

  const reactFlowWrapper = useRef(null);
  const [rfInstance, setRfInstance]       = useState(null);

  useEffect(() => {
    autoApi.list().then(wfs => {
      setWorkflows(wfs);
      if (wfs.length > 0) loadWorkflow(wfs[0]);
    }).catch(() => {});
    servicesApi.list().then(setServices).catch(() => {});
  }, []);

  function loadWorkflow(wf) {
    setActiveId(wf.id);
    setActiveName(wf.name);
    setActiveEnabled(wf.enabled ?? true);
    setNodes(wf.flow_json?.nodes || []);
    setEdges(wf.flow_json?.edges || []);
    setSelectedNode(null);
  }

  async function newWorkflow() {
    try {
      const wf = await autoApi.create({ name: 'New Workflow', flow_json: { nodes: [], edges: [] } });
      setWorkflows(prev => [wf, ...prev]);
      loadWorkflow(wf);
    } catch (err) {
      setAutoError(err.response?.data?.error || 'Failed to create workflow');
    }
  }

  async function loadPreset(preset) {
    try {
      const wf = await autoApi.create({ name: preset.name, flow_json: preset.flow });
      setWorkflows(prev => [wf, ...prev]);
      loadWorkflow(wf);
      setShowPresets(false);
    } catch (err) {
      setAutoError(err.response?.data?.error || 'Failed to load preset');
    }
  }

  async function save() {
    if (!activeId || saving) return;
    setSaving(true);
    try {
      await autoApi.update(activeId, { name: activeName, enabled: activeEnabled, flow_json: { nodes, edges } });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      setWorkflows(prev => prev.map(w => w.id === activeId
        ? { ...w, name: activeName, enabled: activeEnabled, flow_json: { nodes, edges } } : w));
    } catch (err) {
      setAutoError(err.response?.data?.error || 'Failed to save workflow');
    } finally {
      setSaving(false);
    }
  }

  async function deleteWorkflow() {
    if (!activeId) return;
    try {
      await autoApi.remove(activeId);
      const rest = workflows.filter(w => w.id !== activeId);
      setWorkflows(rest);
      if (rest.length > 0) loadWorkflow(rest[0]);
      else { setActiveId(null); setNodes([]); setEdges([]); setActiveName(''); }
    } catch (err) {
      setAutoError(err.response?.data?.error || 'Failed to delete workflow');
    }
  }

  const onConnect = useCallback(params =>
    setEdges(eds => addEdge({ ...params, animated: true, style: { stroke: '#6366f1', strokeWidth: 2 } }, eds)),
    [setEdges]);

  function onDragStart(e, def) {
    e.dataTransfer.setData('application/reactflow', JSON.stringify(def));
    e.dataTransfer.effectAllowed = 'move';
  }

  const onDrop = useCallback(e => {
    e.preventDefault();
    const raw = e.dataTransfer.getData('application/reactflow');
    if (!raw || !rfInstance) return;
    const def = JSON.parse(raw);
    const bounds = reactFlowWrapper.current.getBoundingClientRect();
    const pos = rfInstance.screenToFlowPosition({ x: e.clientX - bounds.left, y: e.clientY - bounds.top });
    setNodes(nds => [...nds, {
      id: `node_${Date.now()}`,
      type: 'flowNode',
      position: pos,
      data: {
        type: def.type,
        triggerType:   def.triggerType,
        actionType:    def.actionType,
        conditionType: def.conditionType,
        label: def.label,
        config: Object.fromEntries((def.config || []).map(f => [f.key, f.default])),
      },
    }]);
  }, [rfInstance, setNodes]);

  const onDragOver = useCallback(e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }, []);
  const onNodeClick = useCallback((_, node) => setSelectedNode(node), []);
  const onPaneClick = useCallback(() => setSelectedNode(null), []);

  function updateNodeData(newData) {
    setNodes(nds => nds.map(n => n.id === selectedNode.id ? { ...n, data: newData } : n));
    setSelectedNode(prev => ({ ...prev, data: newData }));
  }

  // Sync selectedNode when nodes change (e.g. after delete button)
  useEffect(() => {
    if (selectedNode && !nodes.find(n => n.id === selectedNode.id)) {
      setSelectedNode(null);
    }
  }, [nodes]);

  const hasManualTrigger = nodes.some(n => n.data?.triggerType === 'manual');

  async function runWorkflow() {
    if (!activeId || !runMediaId.trim()) return;
    setRunning(true);
    setRunResult(null);
    try {
      const r = await autoApi.run(activeId, runMediaId.trim());
      setRunResult({ ok: true, msg: `Queued ${r.jobsQueued} job${r.jobsQueued !== 1 ? 's' : ''}` });
    } catch (e) {
      setRunResult({ ok: false, msg: e?.response?.data?.error || 'Failed' });
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="flex flex-col flex-1 overflow-hidden bg-surface-950">
      {/* Top bar */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-border bg-surface-900 flex-shrink-0">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <select
            className="bg-surface-700 border border-border rounded-lg px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:border-indigo-500 max-w-[200px]"
            value={activeId || ''}
            onChange={e => { const wf = workflows.find(w => w.id === e.target.value); if (wf) loadWorkflow(wf); }}
          >
            {workflows.length === 0 && <option value="">No workflows</option>}
            {workflows.map(wf => <option key={wf.id} value={wf.id}>{wf.name}</option>)}
          </select>

          {activeId && (
            <input
              className="bg-surface-700 border border-border rounded-lg px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:border-indigo-500 w-44"
              value={activeName} onChange={e => setActiveName(e.target.value)} placeholder="Workflow name" />
          )}

          {activeId && (
            <button onClick={() => setActiveEnabled(v => !v)}
              className={cn('flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border transition-colors',
                activeEnabled ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400' : 'bg-surface-700 border-border text-text-muted')}>
              {activeEnabled ? <ToggleRight size={14} /> : <ToggleLeft size={14} />}
              {activeEnabled ? 'Enabled' : 'Disabled'}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <button onClick={() => setShowPresets(v => !v)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-700 hover:bg-surface-600 border border-border text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors">
              <Copy size={14} /> Templates
              <ChevronDown size={12} className={cn('transition-transform', showPresets ? 'rotate-180' : '')} />
            </button>
            {showPresets && (
              <div className="absolute right-0 top-full mt-1 w-80 bg-surface-800 border border-border rounded-xl shadow-2xl z-50 overflow-hidden">
                {PRESETS.map(p => (
                  <button key={p.name} onClick={() => loadPreset(p)}
                    className="w-full text-left px-4 py-3 hover:bg-surface-700 transition-colors border-b border-border last:border-0">
                    <p className="text-text-primary text-sm font-medium">{p.name}</p>
                    <p className="text-text-muted text-xs mt-0.5">{p.description}</p>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button onClick={newWorkflow}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-700 hover:bg-surface-600 border border-border text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors">
            <Plus size={14} /> New
          </button>

          {activeId && (
            <>
              {hasManualTrigger && (
                <div className="relative">
                  <button onClick={() => { setShowRunDialog(v => !v); setRunResult(null); }}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-700 hover:bg-surface-600 border border-border text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors">
                    <Play size={14} /> Run
                  </button>
                  {showRunDialog && (
                    <div className="absolute right-0 top-full mt-2 w-72 bg-surface-800 border border-border rounded-xl shadow-2xl z-50 p-4 space-y-3">
                      <p className="text-text-primary text-sm font-medium">Manual Run</p>
                      <div>
                        <label className="text-text-muted text-xs block mb-1">Media ID</label>
                        <input
                          className="w-full bg-surface-700 border border-border rounded-lg px-3 py-2 text-sm text-text-primary font-mono focus:outline-none focus:border-indigo-500"
                          placeholder="e.g. 42"
                          value={runMediaId}
                          onChange={e => setRunMediaId(e.target.value)}
                          onKeyDown={e => e.key === 'Enter' && runWorkflow()}
                          autoFocus
                        />
                        <p className="text-text-muted text-xs mt-1">Find the ID in Library → click a file</p>
                      </div>
                      {runResult && (
                        <p className={cn('text-xs', runResult.ok ? 'text-emerald-400' : 'text-red-400')}>
                          {runResult.ok ? '✓ ' : '✗ '}{runResult.msg}
                        </p>
                      )}
                      <button onClick={runWorkflow} disabled={running || !runMediaId.trim()}
                        className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm transition-colors disabled:opacity-50">
                        {running ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                        {running ? 'Running…' : 'Run Workflow'}
                      </button>
                    </div>
                  )}
                </div>
              )}
              <button onClick={save} disabled={saving}
                className={cn('flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm transition-colors',
                  saved ? 'bg-emerald-600/20 border border-emerald-500/30 text-emerald-400'
                        : 'bg-indigo-600 hover:bg-indigo-500 text-white')}>
                <Save size={14} />
                {saved ? 'Saved' : saving ? 'Saving…' : 'Save'}
              </button>
              <button onClick={deleteWorkflow}
                className="flex items-center gap-1.5 px-2.5 py-1.5 bg-surface-700 hover:bg-red-500/10 border border-border hover:border-red-500/30 text-text-muted hover:text-red-400 rounded-lg text-sm transition-colors">
                <Trash2 size={14} />
              </button>
            </>
          )}
        </div>
      </div>

      {autoError && (
        <div className="flex items-center gap-2 px-4 py-2 bg-red-500/10 border-b border-red-500/20 text-red-400 text-xs flex-shrink-0">
          <AlertTriangle size={13} className="flex-shrink-0" />
          {autoError}
          <button onClick={() => setAutoError('')} className="ml-auto text-red-400/60 hover:text-red-400">✕</button>
        </div>
      )}

      {/* Body */}
      <div className="flex flex-1 overflow-hidden">
        {/* Palette */}
        <div className="w-56 flex-shrink-0 bg-surface-900 border-r border-border overflow-y-auto p-3 space-y-4">
          <div>
            <p className="text-text-muted text-[10px] font-semibold uppercase tracking-widest mb-2 px-1">Triggers</p>
            <div className="space-y-1.5">{TRIGGERS.map(d => <PaletteItem key={d.triggerType} def={d} onDragStart={onDragStart} />)}</div>
          </div>
          <div>
            <p className="text-text-muted text-[10px] font-semibold uppercase tracking-widest mb-2 px-1">Actions</p>
            <div className="space-y-1.5">{ACTIONS.map(d => <PaletteItem key={d.actionType} def={d} onDragStart={onDragStart} />)}</div>
          </div>
          <div>
            <p className="text-text-muted text-[10px] font-semibold uppercase tracking-widest mb-2 px-1">Conditions</p>
            <div className="space-y-1.5">{CONDITIONS.map(d => <PaletteItem key={d.conditionType} def={d} onDragStart={onDragStart} />)}</div>
          </div>
        </div>

        {/* Canvas */}
        <div className="flex-1 relative" ref={reactFlowWrapper}>
          {!activeId ? (
            <div className="flex flex-col items-center justify-center h-full text-center gap-4">
              <Settings2 size={48} className="text-text-muted/30" />
              <div>
                <p className="text-text-primary font-semibold text-lg">No workflow selected</p>
                <p className="text-text-muted text-sm mt-1">Create a new workflow or load a template to get started</p>
              </div>
              <div className="flex gap-3">
                <button onClick={newWorkflow}
                  className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm">
                  <Plus size={15} /> New Workflow
                </button>
                <button onClick={() => setShowPresets(true)}
                  className="flex items-center gap-2 px-4 py-2 bg-surface-700 hover:bg-surface-600 border border-border text-text-secondary rounded-lg text-sm">
                  <Copy size={15} /> Load Template
                </button>
              </div>
            </div>
          ) : (
            <AutomationCanvas
              nodes={nodes} edges={edges}
              onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
              onConnect={onConnect} onInit={setRfInstance}
              onDrop={onDrop} onDragOver={onDragOver}
              onNodeClick={onNodeClick} onPaneClick={onPaneClick}
            />
          )}
        </div>

        {/* Config panel */}
        {selectedNode && (
          <ConfigPanel node={selectedNode} onChange={updateNodeData} onClose={() => setSelectedNode(null)} services={services} />
        )}
      </div>
    </div>
  );
}

export default function AutomationPage() {
  return (
    <ReactFlowProvider>
      <AutomationInner />
    </ReactFlowProvider>
  );
}

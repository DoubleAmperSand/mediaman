import { useEffect, useState, useRef } from 'react';
import { Server, Cpu, Activity, Zap, Pause, Play, Square, Trash2, Minus, Plus, ExternalLink, RefreshCw, CheckCircle2, X } from 'lucide-react';
import { workers as workersApi } from '../lib/api.js';
import { timeAgo, cn } from '../lib/utils.js';

export default function Workers() {
  const [workerList, setWorkerList] = useState([]);
  const [loading, setLoading]       = useState(false);
  const [toast, setToast]           = useState(null);
  const intervalRef = useRef(null);

  function showToast(msg, error = false) {
    setToast({ msg, error });
    setTimeout(() => setToast(null), 4000);
  }

  function fetchWorkers() {
    setLoading(true);
    workersApi.list().then(setWorkerList).catch(() => {}).finally(() => setLoading(false));
  }

  useEffect(() => {
    fetchWorkers();
    intervalRef.current = setInterval(fetchWorkers, 10000);
    return () => clearInterval(intervalRef.current);
  }, []);

  async function sendCommand(id, command, value) {
    try {
      await workersApi.command(id, command, value);
      fetchWorkers();
      showToast(command === 'pause' ? 'Worker paused' : command === 'resume' ? 'Worker resumed' : command === 'stop' ? 'Worker stopping…' : 'Command sent');
    } catch (e) {
      showToast(e.response?.data?.error || e.message, true);
    }
  }

  async function removeWorker(id) {
    try {
      await workersApi.remove(id);
      setWorkerList(list => list.filter(w => w.id !== id));
    } catch (e) {
      showToast(e.response?.data?.error || e.message, true);
    }
  }

  const online  = workerList.filter(w => w.status !== 'offline').length;
  const paused  = workerList.filter(w => w.status === 'paused').length;
  const busy    = workerList.filter(w => w.status === 'busy').length;

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-text-primary">Worker Nodes</h1>
          <p className="text-text-secondary text-sm mt-0.5">
            {online} online · {busy} busy · {paused} paused · {workerList.length} registered
          </p>
        </div>
        <button
          onClick={fetchWorkers}
          className="flex items-center gap-2 px-3 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {workerList.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {workerList.map(worker => (
            <WorkerCard
              key={worker.id}
              worker={worker}
              onCommand={(cmd, val) => sendCommand(worker.id, cmd, val)}
              onRemove={() => removeWorker(worker.id)}
            />
          ))}
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className={cn(
          'fixed bottom-6 left-1/2 -translate-x-1/2 z-50 border text-text-primary text-sm rounded-lg shadow-xl px-4 py-3 flex items-center gap-2.5 max-w-lg',
          toast.error
            ? 'bg-surface-800 border-red-500/40'
            : 'bg-surface-800 border-green-500/40'
        )}>
          {toast.error
            ? <X size={15} className="text-red-400 flex-shrink-0" />
            : <CheckCircle2 size={15} className="text-green-400 flex-shrink-0" />}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}

function WorkerCard({ worker, onCommand, onRemove }) {
  const [confirmStop, setConfirmStop] = useState(false);
  const [concurrency, setConcurrency] = useState(worker.max_concurrent);

  const isOffline = worker.status === 'offline';
  const isPaused  = worker.status === 'paused';
  const isBusy    = worker.status === 'busy';
  const isOnline  = !isOffline;

  function adjustConcurrency(delta) {
    const next = Math.max(1, Math.min(16, concurrency + delta));
    setConcurrency(next);
    onCommand('set-concurrency', next);
  }

  return (
    <div className={cn(
      'bg-surface-800 border rounded-xl p-5 flex flex-col gap-4 transition-colors',
      isOffline ? 'border-border/40 opacity-60' : isPaused ? 'border-amber-500/30' : 'border-border'
    )}>
      {/* Header */}
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-2.5">
          <div className={cn(
            'w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0',
            isPaused ? 'bg-amber-500/20' : isOnline ? 'bg-indigo-500/20' : 'bg-surface-700'
          )}>
            <Server size={18} className={isPaused ? 'text-amber-400' : isOnline ? 'text-indigo-400' : 'text-text-muted'} />
          </div>
          <div className="min-w-0">
            <p className="text-text-primary font-medium text-sm truncate">{worker.name || worker.id.slice(0, 8)}</p>
            <p className="text-text-muted text-xs truncate">{worker.host || 'Unknown host'}</p>
          </div>
        </div>
        <StatusBadge status={worker.status} />
      </div>

      {/* Info pills */}
      <div className="grid grid-cols-2 gap-2 text-xs">
        <InfoPill icon={<Cpu size={12} />} label={worker.has_gpu ? 'GPU + CUDA' : 'CPU Only'} highlight={worker.has_gpu} />
        <InfoPill icon={<Activity size={12} />} label={`${worker.max_concurrent} concurrent`} />
      </div>

      {/* Active job */}
      {isBusy && worker.current_job && (
        <div className="bg-indigo-500/10 border border-indigo-500/20 rounded-lg px-3 py-2">
          <p className="text-indigo-300 text-xs">
            <span className="font-medium">Active: </span>
            <span className="font-mono">{worker.current_job.slice(0, 24)}…</span>
          </p>
        </div>
      )}

      {/* Concurrency control */}
      {isOnline && (
        <div className="flex items-center justify-between bg-surface-700/50 rounded-lg px-3 py-2">
          <span className="text-text-muted text-xs">Max jobs</span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => adjustConcurrency(-1)}
              disabled={concurrency <= 1}
              className="w-6 h-6 rounded flex items-center justify-center bg-surface-600 hover:bg-surface-500 disabled:opacity-30 text-text-secondary transition-colors"
            >
              <Minus size={11} />
            </button>
            <span className="text-text-primary text-sm font-mono w-4 text-center">{concurrency}</span>
            <button
              onClick={() => adjustConcurrency(1)}
              disabled={concurrency >= 16}
              className="w-6 h-6 rounded flex items-center justify-center bg-surface-600 hover:bg-surface-500 disabled:opacity-30 text-text-secondary transition-colors"
            >
              <Plus size={11} />
            </button>
          </div>
        </div>
      )}

      {/* Controls */}
      <div className="flex items-center gap-2 flex-wrap">
        {isOnline && !isPaused && (
          <button
            onClick={() => onCommand('pause')}
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 rounded-lg text-xs font-medium transition-colors"
          >
            <Pause size={11} /> Pause
          </button>
        )}
        {isPaused && (
          <button
            onClick={() => onCommand('resume')}
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-green-500/15 hover:bg-green-500/25 text-green-400 rounded-lg text-xs font-medium transition-colors"
          >
            <Play size={11} /> Resume
          </button>
        )}
        {isOnline && (
          confirmStop ? (
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-text-muted">Stop?</span>
              <button
                onClick={() => { onCommand('stop'); setConfirmStop(false); }}
                className="px-2 py-1 bg-red-600 hover:bg-red-500 text-white rounded text-xs font-medium"
              >
                Yes
              </button>
              <button onClick={() => setConfirmStop(false)} className="px-2 py-1 text-text-muted hover:text-text-primary rounded text-xs">No</button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmStop(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 bg-red-500/15 hover:bg-red-500/25 text-red-400 rounded-lg text-xs font-medium transition-colors"
            >
              <Square size={11} /> Stop
            </button>
          )
        )}
        {worker.control_url && (
          <a
            href={worker.control_url}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-surface-700 hover:bg-surface-600 text-text-secondary rounded-lg text-xs font-medium transition-colors"
          >
            <ExternalLink size={11} /> Config
          </a>
        )}
        {isOffline && (
          <button
            onClick={onRemove}
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-surface-700 hover:bg-red-500/15 text-text-muted hover:text-red-400 rounded-lg text-xs font-medium transition-colors ml-auto"
          >
            <Trash2 size={11} /> Remove
          </button>
        )}
      </div>

      <p className="text-text-muted text-xs">Last seen: {timeAgo(worker.last_heartbeat)}</p>
    </div>
  );
}

function StatusBadge({ status }) {
  const configs = {
    online:  { label: 'Online',  cls: 'bg-green-500/20 text-green-300 border-green-500/30' },
    busy:    { label: 'Busy',    cls: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30' },
    paused:  { label: 'Paused',  cls: 'bg-amber-500/20 text-amber-300 border-amber-500/30' },
    offline: { label: 'Offline', cls: 'bg-surface-700 text-text-muted border-border' }
  };
  const { label, cls } = configs[status] || configs.offline;
  return (
    <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium border flex-shrink-0', cls)}>
      {label}
    </span>
  );
}

function InfoPill({ icon, label, highlight }) {
  return (
    <div className={cn(
      'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg',
      highlight ? 'bg-amber-500/10 text-amber-400' : 'bg-surface-700 text-text-secondary'
    )}>
      {icon}
      <span>{label}</span>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="bg-surface-800 border border-border rounded-xl p-10 text-center space-y-6">
      <div>
        <Server className="mx-auto mb-3 text-text-muted" size={40} />
        <p className="text-text-primary font-medium mb-1">No workers registered</p>
        <p className="text-text-secondary text-sm max-w-sm mx-auto">
          The server's built-in processor is active. Deploy the worker container on other machines for distributed encoding.
        </p>
      </div>

      <div className="bg-surface-900 rounded-xl border border-border p-5 text-left max-w-lg mx-auto space-y-4">
        <p className="text-text-primary text-sm font-medium">Quick Start</p>
        <div>
          <p className="text-text-muted text-xs mb-1.5">1. Build the worker image (from repo root):</p>
          <code className="block bg-black/40 rounded-lg px-3 py-2 text-xs font-mono text-indigo-300">
            docker build -f worker/Dockerfile -t mediaflow-worker .
          </code>
        </div>
        <div>
          <p className="text-text-muted text-xs mb-1.5">2. Run on any machine on your LAN:</p>
          <code className="block bg-black/40 rounded-lg px-3 py-2 text-xs font-mono text-indigo-300">
            docker run -d --restart unless-stopped \<br />
            &nbsp;&nbsp;-p 4000:4000 \<br />
            &nbsp;&nbsp;-e HAS_GPU=true \<br />
            &nbsp;&nbsp;--gpus all \<br />
            &nbsp;&nbsp;mediaflow-worker
          </code>
        </div>
        <p className="text-text-muted text-xs">
          The worker auto-discovers this server via multicast — no manual URL needed. Open <strong className="text-text-secondary">http://worker-ip:4000</strong> to configure manually if needed.
        </p>
      </div>
    </div>
  );
}

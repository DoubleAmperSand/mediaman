import { useEffect, useState, useRef } from 'react';
import { io } from 'socket.io-client';
import { Server, Cpu, Activity, WifiOff, Zap } from 'lucide-react';
import { workers as workersApi } from '../lib/api.js';
import { timeAgo, cn } from '../lib/utils.js';

export default function Workers() {
  const [workerList, setWorkerList] = useState([]);
  const intervalRef = useRef(null);

  function fetchWorkers() {
    workersApi.list().then(setWorkerList).catch(() => {});
  }

  useEffect(() => {
    fetchWorkers();
    intervalRef.current = setInterval(fetchWorkers, 10000);
    return () => clearInterval(intervalRef.current);
  }, []);

  const online = workerList.filter(w => w.status !== 'offline').length;

  return (
    <div className="p-6 space-y-4">
      <div>
        <h1 className="text-xl font-bold text-text-primary">Worker Nodes</h1>
        <p className="text-text-secondary text-sm mt-0.5">
          {online} online · {workerList.length} registered
        </p>
      </div>

      {workerList.length === 0 ? (
        <div className="bg-surface-800 border border-border rounded-xl p-12 text-center">
          <Server className="mx-auto mb-3 text-text-muted" size={40} />
          <p className="text-text-primary font-medium mb-1">No workers registered</p>
          <p className="text-text-secondary text-sm max-w-sm mx-auto">
            The built-in server processor is active. Deploy the worker container on other machines to distribute jobs.
          </p>
          <div className="mt-6 bg-surface-900 rounded-lg p-4 text-left max-w-md mx-auto">
            <p className="text-text-muted text-xs font-mono mb-1"># On another PC (Docker):</p>
            <code className="text-indigo-300 text-xs font-mono block">
              docker run --rm \<br />
              &nbsp;&nbsp;-e SERVER_URL=http://192.168.1.116:3001 \<br />
              &nbsp;&nbsp;-e REDIS_URL=redis://192.168.1.116:6379 \<br />
              &nbsp;&nbsp;-e HAS_GPU=true \<br />
              &nbsp;&nbsp;mediaflow-worker
            </code>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {workerList.map(worker => (
            <WorkerCard key={worker.id} worker={worker} />
          ))}
        </div>
      )}
    </div>
  );
}

function WorkerCard({ worker }) {
  const isOnline = worker.status !== 'offline';
  const isBusy = worker.status === 'busy';

  return (
    <div className={cn(
      'bg-surface-800 border rounded-xl p-5 transition-colors',
      isOnline ? 'border-border' : 'border-border/40 opacity-60'
    )}>
      <div className="flex items-start justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className={cn(
            'w-9 h-9 rounded-lg flex items-center justify-center',
            isOnline ? 'bg-indigo-500/20' : 'bg-surface-700'
          )}>
            <Server size={18} className={isOnline ? 'text-indigo-400' : 'text-text-muted'} />
          </div>
          <div>
            <p className="text-text-primary font-medium text-sm">{worker.name || worker.id.slice(0, 8)}</p>
            <p className="text-text-muted text-xs">{worker.host || 'Unknown host'}</p>
          </div>
        </div>
        <StatusBadge status={worker.status} />
      </div>

      <div className="grid grid-cols-2 gap-3 text-xs">
        <InfoPill
          icon={<Cpu size={12} />}
          label={worker.has_gpu ? 'GPU + CUDA' : 'CPU Only'}
          highlight={worker.has_gpu}
        />
        <InfoPill
          icon={<Activity size={12} />}
          label={`${worker.max_concurrent} concurrent`}
        />
      </div>

      {isBusy && worker.current_job && (
        <div className="mt-3 bg-indigo-500/10 border border-indigo-500/20 rounded-lg px-3 py-2">
          <p className="text-indigo-300 text-xs">
            <span className="font-medium">Active: </span>{worker.current_job.slice(0, 20)}...
          </p>
        </div>
      )}

      <p className="mt-3 text-text-muted text-xs">
        Last seen: {timeAgo(worker.last_heartbeat)}
      </p>
    </div>
  );
}

function StatusBadge({ status }) {
  const configs = {
    online: { label: 'Online', cls: 'bg-green-500/20 text-green-300 border-green-500/30' },
    busy: { label: 'Busy', cls: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30' },
    offline: { label: 'Offline', cls: 'bg-surface-700 text-text-muted border-border' }
  };
  const { label, cls } = configs[status] || configs.offline;
  return (
    <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium border', cls)}>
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

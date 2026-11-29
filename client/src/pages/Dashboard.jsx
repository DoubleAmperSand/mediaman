import { useEffect, useState, useCallback } from 'react';
import { Film, HardDrive, Tv, Activity, CheckCircle2, XCircle, AlertTriangle, RefreshCw, Database, Cpu, FolderOpen, Zap, Server } from 'lucide-react';
import { PieChart, Pie, Cell, Tooltip, BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Legend } from 'recharts';
import StatCard from '../components/StatCard.jsx';
import GettingStarted from '../components/GettingStarted.jsx';
import { media as mediaApi, jobs as jobsApi, healthDetailed } from '../lib/api.js';
import { useJobComplete } from '../hooks/useJobEvents.js';
import { formatBytes, timeAgo } from '../lib/utils.js';
import socket from '../lib/socket.js';

const CODEC_COLORS = ['#6366f1', '#22d3ee', '#f59e0b', '#34d399', '#f87171', '#a78bfa'];
const RES_COLORS = { '4K': '#a855f7', '1080p': '#3b82f6', '720p': '#22c55e', 'SD': '#6b7280', 'Unknown': '#374151' };

export default function Dashboard() {
  const [stats, setStats] = useState(null);
  const [recentJobs, setRecentJobs] = useState([]);
  const [sysHealth, setSysHealth] = useState(null);
  const [healthLoading, setHealthLoading] = useState(false);

  function fetchStats() {
    mediaApi.stats().then(setStats).catch(() => {});
    jobsApi.list({ limit: 8 }).then(r => setRecentJobs(r.data)).catch(() => {});
  }

  const fetchHealth = useCallback(() => {
    setHealthLoading(true);
    healthDetailed().then(setSysHealth).catch(() => setSysHealth(null)).finally(() => setHealthLoading(false));
  }, []);

  useEffect(() => { fetchStats(); fetchHealth(); }, []);
  useJobComplete('scan', fetchStats);

  useEffect(() => {
    const refresh = () => jobsApi.list({ limit: 8 }).then(r => setRecentJobs(r.data)).catch(() => {});
    socket.on('job:active',    refresh);
    socket.on('job:completed', refresh);
    socket.on('job:failed',    refresh);
    return () => {
      socket.off('job:active',    refresh);
      socket.off('job:completed', refresh);
      socket.off('job:failed',    refresh);
    };
  }, []);

  const resData = stats?.resolutions?.map(r => ({ name: r.label, value: r.count })) || [];
  const codecData = stats?.codecs?.map(c => ({ name: c.codec?.toUpperCase() || 'Unknown', value: c.count })) || [];

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-xl font-bold text-text-primary">Dashboard</h1>
        <p className="text-text-secondary text-sm mt-0.5">Overview of your media library</p>
      </div>

      <GettingStarted stats={stats} health={sysHealth} />

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Files"
          value={stats?.total_files?.toLocaleString() ?? '—'}
          sub={`${stats?.scanned_count?.toLocaleString() ?? 0} scanned`}
          icon={Film}
          color="indigo"
        />
        <StatCard
          label="Total Size"
          value={stats?.total_size ? formatBytes(stats.total_size) : '—'}
          icon={HardDrive}
          color="blue"
        />
        <StatCard
          label="4K Content"
          value={stats?.uhd_count?.toLocaleString() ?? '—'}
          sub={`${stats?.fhd_count?.toLocaleString() ?? 0} in 1080p`}
          icon={Tv}
          color="purple"
        />
        <StatCard
          label="HD Content"
          value={stats?.hd_count?.toLocaleString() ?? '—'}
          sub={`${stats?.sd_count?.toLocaleString() ?? 0} in SD`}
          icon={Activity}
          color="green"
        />
      </div>

      {/* System Health */}
      <SystemHealth health={sysHealth} loading={healthLoading} onRefresh={fetchHealth} />

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-surface-800 border border-border rounded-xl p-5">
          <h2 className="text-text-primary font-medium text-sm mb-4">Resolution Breakdown</h2>
          {resData.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={resData} cx="50%" cy="50%" innerRadius={55} outerRadius={85} paddingAngle={3} dataKey="value">
                  {resData.map((entry) => (
                    <Cell key={entry.name} fill={RES_COLORS[entry.name] || '#6b7280'} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ background: '#21262d', border: '1px solid #30363d', borderRadius: 8 }} labelStyle={{ color: '#e6edf3' }} itemStyle={{ color: '#8b949e' }} />
                <Legend iconType="circle" iconSize={8} formatter={(v) => <span className="text-text-secondary text-xs">{v}</span>} />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <EmptyChart text="No media scanned yet" />
          )}
        </div>

        <div className="bg-surface-800 border border-border rounded-xl p-5">
          <h2 className="text-text-primary font-medium text-sm mb-4">Codec Distribution</h2>
          {codecData.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={codecData} barSize={32}>
                <XAxis dataKey="name" tick={{ fill: '#8b949e', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#8b949e', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ background: '#21262d', border: '1px solid #30363d', borderRadius: 8 }} labelStyle={{ color: '#e6edf3' }} cursor={{ fill: 'rgba(99,102,241,0.1)' }} />
                <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                  {codecData.map((_, i) => <Cell key={i} fill={CODEC_COLORS[i % CODEC_COLORS.length]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <EmptyChart text="No codec data available" />
          )}
        </div>
      </div>

      {/* Recent Jobs */}
      <div className="bg-surface-800 border border-border rounded-xl p-5">
        <h2 className="text-text-primary font-medium text-sm mb-4">Recent Jobs</h2>
        {recentJobs.length > 0 ? (
          <div className="space-y-2">
            {recentJobs.map(job => (
              <div key={job.id} className="flex items-center gap-3 py-2 border-b border-border last:border-0">
                <StatusDot status={job.status} />
                <div className="flex-1 min-w-0">
                  <p className="text-text-primary text-sm font-medium capitalize">{job.type}</p>
                  <p className="text-text-secondary text-xs truncate">{job.data?.path || job.data?.filePath || job.id}</p>
                </div>
                {job.status === 'active' && (
                  <div className="w-20 bg-surface-700 rounded-full h-1.5">
                    <div className="progress-animated h-1.5 rounded-full" style={{ width: `${job.progress}%` }} />
                  </div>
                )}
                <span className="text-text-muted text-xs whitespace-nowrap">{timeAgo(job.created_at)}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-text-muted text-sm text-center py-6">No jobs yet. Add a library and run a scan.</p>
        )}
      </div>
    </div>
  );
}

function SystemHealth({ health, loading, onRefresh }) {
  const allOk = health?.ok;

  return (
    <div className="bg-surface-800 border border-border rounded-xl p-5">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <h2 className="text-text-primary font-medium text-sm">System Health</h2>
          {health && (
            <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${allOk ? 'bg-green-500/15 text-green-400' : 'bg-red-500/15 text-red-400'}`}>
              {allOk ? 'All systems go' : 'Issues detected'}
            </span>
          )}
        </div>
        <button onClick={onRefresh} className="p-1.5 text-text-muted hover:text-text-primary transition-colors" title="Refresh">
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {!health && !loading && (
        <p className="text-text-muted text-sm text-center py-4">Unable to load health status</p>
      )}
      {loading && !health && (
        <p className="text-text-muted text-sm text-center py-4">Checking…</p>
      )}

      {health && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <HealthRow icon={Server} label="Redis / Job Queue" ok={health.checks.redis?.ok} detail={health.checks.redis?.detail} />
          <HealthRow icon={Database} label="Database" ok={health.checks.database?.ok} detail={health.checks.database?.detail} />
          <HealthRow icon={Zap} label="FFmpeg" ok={health.checks.ffmpeg?.ok} detail={health.checks.ffmpeg?.detail} />
          <HealthRow icon={Cpu} label="GPU / NVENC" ok={health.checks.gpu?.ok} detail={health.checks.gpu?.detail} warn={!health.checks.gpu?.ok} />
          <MountHealth mounts={health.checks.mounts} />
          <DiskHealth disks={health.checks.disk} />
        </div>
      )}
    </div>
  );
}

function HealthRow({ icon: Icon, label, ok, detail, warn }) {
  const isWarn = warn && !ok;
  return (
    <div className={`flex items-start gap-3 p-3 rounded-lg border ${ok ? 'border-green-500/20 bg-green-500/5' : isWarn ? 'border-amber-500/20 bg-amber-500/5' : 'border-red-500/20 bg-red-500/5'}`}>
      <Icon size={15} className={`mt-0.5 flex-shrink-0 ${ok ? 'text-green-400' : isWarn ? 'text-amber-400' : 'text-red-400'}`} />
      <div className="min-w-0">
        <p className="text-text-primary text-xs font-medium">{label}</p>
        <p className="text-text-muted text-xs truncate mt-0.5">{detail || (ok ? 'OK' : 'Unavailable')}</p>
      </div>
      <div className="ml-auto flex-shrink-0">
        {ok
          ? <CheckCircle2 size={14} className="text-green-400" />
          : isWarn
            ? <AlertTriangle size={14} className="text-amber-400" />
            : <XCircle size={14} className="text-red-400" />}
      </div>
    </div>
  );
}

function MountHealth({ mounts }) {
  if (!mounts) return null;
  const detail = Array.isArray(mounts.detail)
    ? mounts.detail.map(m => `${m.name}: ${m.ok ? '✓' : '✗'}`).join(' · ')
    : String(mounts.detail || '');
  return <HealthRow icon={FolderOpen} label="Media Mounts" ok={mounts.ok} detail={detail} />;
}

function DiskHealth({ disks }) {
  if (!disks) return null;
  const detail = Array.isArray(disks.detail) && disks.detail.length > 0
    ? disks.detail.map(d => `${formatBytes(d.available)} free (${d.usedPct}% used)`).join(' · ')
    : 'No mounts accessible';
  const warn = Array.isArray(disks.detail) && disks.detail.some(d => d.usedPct >= 85 && d.usedPct < 95);
  return <HealthRow icon={HardDrive} label="Disk Space" ok={disks.ok} detail={detail} warn={warn} />;
}

function StatusDot({ status }) {
  const colors = { completed: 'bg-green-400', active: 'bg-indigo-400 animate-pulse', failed: 'bg-red-400', pending: 'bg-amber-400' };
  return <span className={`w-2 h-2 rounded-full flex-shrink-0 ${colors[status] || 'bg-surface-600'}`} />;
}

function EmptyChart({ text }) {
  return (
    <div className="h-[220px] flex items-center justify-center">
      <p className="text-text-muted text-sm">{text}</p>
    </div>
  );
}

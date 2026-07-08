import { useEffect, useState } from 'react';
import { Film, HardDrive, Tv, Activity } from 'lucide-react';
import { PieChart, Pie, Cell, Tooltip, BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Legend } from 'recharts';
import StatCard from '../components/StatCard.jsx';
import { media as mediaApi, jobs as jobsApi } from '../lib/api.js';
import { useJobComplete } from '../hooks/useJobEvents.js';
import { formatBytes, timeAgo } from '../lib/utils.js';

const CODEC_COLORS = ['#6366f1', '#22d3ee', '#f59e0b', '#34d399', '#f87171', '#a78bfa'];
const RES_COLORS = { '4K': '#a855f7', '1080p': '#3b82f6', '720p': '#22c55e', 'SD': '#6b7280', 'Unknown': '#374151' };

export default function Dashboard() {
  const [stats, setStats] = useState(null);
  const [recentJobs, setRecentJobs] = useState([]);

  function fetchStats() {
    mediaApi.stats().then(setStats).catch(() => {});
    jobsApi.list({ limit: 8 }).then(r => setRecentJobs(r.data)).catch(() => {});
  }

  useEffect(() => { fetchStats(); }, []);
  useJobComplete('scan', fetchStats);

  const resData = stats?.resolutions?.map(r => ({ name: r.label, value: r.count })) || [];
  const codecData = stats?.codecs?.map(c => ({ name: c.codec?.toUpperCase() || 'Unknown', value: c.count })) || [];

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-xl font-bold text-text-primary">Dashboard</h1>
        <p className="text-text-secondary text-sm mt-0.5">Overview of your media library</p>
      </div>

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

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Resolution breakdown */}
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
                <Tooltip
                  contentStyle={{ background: '#21262d', border: '1px solid #30363d', borderRadius: 8 }}
                  labelStyle={{ color: '#e6edf3' }}
                  itemStyle={{ color: '#8b949e' }}
                />
                <Legend iconType="circle" iconSize={8} formatter={(v) => <span className="text-text-secondary text-xs">{v}</span>} />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <EmptyChart text="No media scanned yet" />
          )}
        </div>

        {/* Codec distribution */}
        <div className="bg-surface-800 border border-border rounded-xl p-5">
          <h2 className="text-text-primary font-medium text-sm mb-4">Codec Distribution</h2>
          {codecData.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={codecData} barSize={32}>
                <XAxis dataKey="name" tick={{ fill: '#8b949e', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#8b949e', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{ background: '#21262d', border: '1px solid #30363d', borderRadius: 8 }}
                  labelStyle={{ color: '#e6edf3' }}
                  cursor={{ fill: 'rgba(99,102,241,0.1)' }}
                />
                <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                  {codecData.map((_, i) => (
                    <Cell key={i} fill={CODEC_COLORS[i % CODEC_COLORS.length]} />
                  ))}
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

function StatusDot({ status }) {
  const colors = {
    completed: 'bg-green-400',
    active: 'bg-indigo-400 animate-pulse',
    failed: 'bg-red-400',
    pending: 'bg-amber-400'
  };
  return <span className={`w-2 h-2 rounded-full flex-shrink-0 ${colors[status] || 'bg-surface-600'}`} />;
}

function EmptyChart({ text }) {
  return (
    <div className="h-[220px] flex items-center justify-center">
      <p className="text-text-muted text-sm">{text}</p>
    </div>
  );
}

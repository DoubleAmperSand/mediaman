import { useEffect, useState, useRef, useCallback } from 'react';
import {
  Clock, CheckCircle2, XCircle, Loader2, ListOrdered,
  Cpu, ScanLine, Volume2, Subtitles, Film, Trash2, RefreshCw, Globe, Wrench, Flame, RotateCcw,
  GitMerge, ChevronDown, ChevronRight, Server, Pause, Play
} from 'lucide-react';
import { jobs as jobsApi, automation as automationApi } from '../lib/api.js';
import { formatBytes, timeAgo, cn } from '../lib/utils.js';
import socket from '../lib/socket.js';
import JobErrorExplanation from '../components/JobErrorExplanation.jsx';
import { useQueueState } from '../hooks/useJobEvents.js';

const TYPE_META = {
  scan:               { label: 'Scan',           icon: Film,      color: 'bg-blue-500/20 text-blue-300'    },
  encode:             { label: 'Encode',          icon: Cpu,       color: 'bg-indigo-500/20 text-indigo-300'},
  verify:             { label: 'Verify',          icon: ScanLine,  color: 'bg-green-500/20 text-green-300'  },
  'audio-remove':     { label: 'Audio Remove',    icon: Volume2,   color: 'bg-amber-500/20 text-amber-300'  },
  'audio-sync':       { label: 'Audio Sync',      icon: Volume2,   color: 'bg-teal-500/20 text-teal-300'    },
  'subtitle-extract': { label: 'Extract Sub',     icon: Subtitles, color: 'bg-cyan-500/20 text-cyan-300'    },
  'subtitle-burn':    { label: 'Burn Subtitles',  icon: Flame,     color: 'bg-orange-500/20 text-orange-300'},
  'foreign-scan':     { label: 'Foreign Scan',    icon: Globe,     color: 'bg-purple-500/20 text-purple-300'},
  'audio-patch':      { label: 'Audio Patch',     icon: Wrench,    color: 'bg-teal-500/20 text-teal-300'    },
  'subtitle-remove':  { label: 'Subtitle Remove', icon: Subtitles, color: 'bg-red-500/20 text-red-300'      },
  'track-remove':     { label: 'Remove Tracks',   icon: Trash2,    color: 'bg-red-500/20 text-red-300'      },
};

function formatEta(seconds) {
  if (!seconds || seconds <= 0) return null;
  if (seconds < 60) return `${Math.round(seconds)}s left`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m left`;
  return `${Math.round(seconds / 3600)}h left`;
}

// Stage labels derived from progress %; boundaries match server/src/processors/encode.js
function stageLabel(job) {
  const p = job.progress ?? 0;
  if (job.type === 'encode') {
    if (p < 70) return 'Encoding';
    if (p < 95) return 'Verifying';
    return 'Finalizing';
  }
  if (job.type === 'subtitle-burn') {
    if (p < 80) return 'Burning subtitles';
    if (p < 95) return 'Verifying';
    return 'Finalizing';
  }
  if (job.type === 'track-remove') {
    if (p < 90) return 'Removing tracks';
    return 'Finalizing';
  }
  return TYPE_META[job.type]?.label || 'Working';
}

export default function Jobs() {
  const [jobs, setJobs] = useState([]);
  const [total, setTotal] = useState(0);
  const [tab, setTab] = useState('active');
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [workflowRuns, setWorkflowRuns] = useState([]);
  const startTimesRef = useRef({});
  const queue = useQueueState();
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueError, setQueueError] = useState('');

  async function toggleQueue() {
    setQueueBusy(true);
    setQueueError('');
    try {
      const s = queue.paused ? await jobsApi.resumeQueue() : await jobsApi.pauseQueue();
      queue.setState({ available: true, ...s });
    } catch (err) {
      setQueueError(err.response?.data?.error || err.message);
    } finally {
      setQueueBusy(false);
    }
  }

  const fetchJobs = useCallback(() => {
    setLoading(true);
    jobsApi.list({ limit: 100 })
      .then(r => { setJobs(r.data); setTotal(r.total); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const fetchWorkflowRuns = useCallback(() => {
    automationApi.workflowRuns({ limit: 50 })
      .then(r => setWorkflowRuns(r.data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetchJobs();
    fetchWorkflowRuns();

    function onActive({ jobId }) {
      startTimesRef.current[jobId] = Date.now();
      setJobs(prev => prev.map(j => j.id === jobId ? { ...j, status: 'active' } : j));
    }
    function onProgress({ jobId, progress }) {
      setJobs(prev => prev.map(j => {
        if (j.id !== jobId) return j;
        const startMs = startTimesRef.current[jobId];
        let eta = null;
        if (startMs && progress > 0 && progress < 100) {
          const elapsed = (Date.now() - startMs) / 1000;
          eta = (elapsed / progress) * (100 - progress);
        }
        return { ...j, progress, status: 'active', _eta: eta };
      }));
    }
    function onCompleted({ jobId }) {
      setJobs(prev => prev.map(j => j.id === jobId ? { ...j, status: 'completed', progress: 100, _eta: null } : j));
      // Refresh workflow runs so the grouped history updates
      fetchWorkflowRuns();
    }
    function onFailed({ jobId, error }) {
      setJobs(prev => prev.map(j => j.id === jobId ? { ...j, status: 'failed', error, _eta: null } : j));
      fetchWorkflowRuns();
    }
    // Arrives just after job:active — attribution needs a Redis read, so it lands separately.
    function onWorker({ jobId, workerLabel }) {
      setJobs(prev => prev.map(j => j.id === jobId ? { ...j, worker_label: workerLabel } : j));
    }
    // The server found this job's processing node had died and put it back in the queue.
    function onRequeued({ jobId }) {
      setJobs(prev => prev.map(j =>
        j.id === jobId ? { ...j, status: 'pending', progress: 0, _eta: null, worker_label: null } : j
      ));
    }

    socket.on('job:active',    onActive);
    socket.on('job:progress',  onProgress);
    socket.on('job:completed', onCompleted);
    socket.on('job:failed',    onFailed);
    socket.on('job:worker',    onWorker);
    socket.on('job:requeued',  onRequeued);

    return () => {
      socket.off('job:active',    onActive);
      socket.off('job:progress',  onProgress);
      socket.off('job:completed', onCompleted);
      socket.off('job:failed',    onFailed);
      socket.off('job:worker',    onWorker);
      socket.off('job:requeued',  onRequeued);
    };
  }, [tab, fetchJobs, fetchWorkflowRuns]);

  async function cancelJob(id) {
    try {
      await jobsApi.cancel(id);
      setJobs(prev => prev.map(j => j.id === id ? { ...j, status: 'cancelled', error: 'Cancelled by user' } : j));
    } catch (err) {
      setJobs(prev => prev.map(j => j.id === id ? { ...j, error: err.response?.data?.error || 'Cancel failed' } : j));
    }
  }

  async function retryJob(id) {
    try {
      await jobsApi.retry(id);
      setJobs(prev => prev.map(j => j.id === id ? { ...j, status: 'pending', error: null, progress: 0 } : j));
    } catch (err) {
      setJobs(prev => prev.map(j => j.id === id ? { ...j, error: err.response?.data?.error || 'Retry failed' } : j));
    }
  }

  // IDs of jobs that belong to a workflow run (shown grouped in history)
  const workflowJobIds = new Set(workflowRuns.flatMap(r => (r.jobs || []).map(j => j.id)));

  const active   = jobs.filter(j => j.status === 'active');
  const pending  = jobs.filter(j => j.status === 'pending');
  const done     = jobs.filter(j => ['completed', 'failed', 'cancelled'].includes(j.status) && !workflowJobIds.has(j.id));

  const TAB_COUNTS = {
    active:  active.length + pending.length,
    history: done.length + workflowRuns.length,
    all:     jobs.length
  };

  // Workflow runs and standalone jobs used to render as two concatenated lists, so every
  // workflow run sat above every job regardless of age — a 15-day-old run pinned above an
  // encode from an hour ago. Interleave them into one timeline instead. The sort is stable,
  // so jobs sharing a created_at keep the order the API already resolved for them.
  const historyItems = [
    ...workflowRuns.map(run => ({ kind: 'run', key: `run-${run.id}`, at: run.created_at || '', run })),
    ...done.map(job => ({ kind: 'job', key: `job-${job.id}`, at: job.created_at || '', job }))
  ].sort((a, b) => b.at.localeCompare(a.at));

  async function clearHistory() {
    // Running and queued jobs are deliberately out of scope server-side; say so plainly here
    // so nobody expects this to cancel work in flight.
    const runningNote = active.length + pending.length > 0
      ? `\n\n${active.length + pending.length} running/queued job(s) will be kept.`
      : '';
    if (!confirm(`Delete ${done.length} finished job(s) from the history? This cannot be undone.${runningNote}`)) return;
    setClearing(true);
    try {
      await jobsApi.clearHistory();
      fetchJobs();
      fetchWorkflowRuns();
    } catch (_) {
      /* leave the list as-is; the refresh below will show the real state */
    } finally {
      setClearing(false);
    }
  }

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-text-primary">Jobs</h1>
          <p className="text-text-secondary text-sm mt-0.5">{total.toLocaleString()} total jobs</p>
        </div>
        <div className="flex items-center gap-2">
          {queue.available && (
            <button
              onClick={toggleQueue}
              disabled={queueBusy}
              title={queue.paused
                ? 'Start taking jobs from the queue again'
                : 'Let running jobs finish, but start nothing new until you resume'}
              className={cn(
                'flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50',
                queue.paused
                  ? 'bg-green-600 hover:bg-green-500 text-white'
                  : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300'
              )}
            >
              {queueBusy ? <Loader2 size={14} className="animate-spin" /> : queue.paused ? <Play size={14} /> : <Pause size={14} />}
              {queue.paused ? 'Resume queue' : 'Pause queue'}
            </button>
          )}
          <button
            onClick={clearHistory}
            disabled={clearing || done.length === 0}
            title={done.length === 0 ? 'No finished jobs to clear' : 'Remove all completed, failed and cancelled jobs'}
            className="flex items-center gap-2 px-3 py-2 bg-surface-700 hover:bg-red-600/80 disabled:opacity-40 disabled:hover:bg-surface-700 disabled:cursor-not-allowed text-text-secondary hover:text-white rounded-lg text-sm transition-colors"
          >
            <Trash2 size={14} />
            {clearing ? 'Clearing…' : 'Clear History'}
          </button>
          <button
            onClick={() => { fetchJobs(); fetchWorkflowRuns(); }}
            className="flex items-center gap-2 px-3 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {queueError && <p className="text-red-400 text-sm">{queueError}</p>}
      {queue.paused && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <Pause size={16} className="text-amber-300 mt-0.5 flex-shrink-0" />
          <div className="text-sm">
            <p className="text-amber-200 font-medium">
              Queue paused{queue.reason === 'quiet-hours' ? ' for quiet hours' : ''}
            </p>
            <p className="text-text-secondary text-xs mt-0.5">
              {queue.running > 0
                ? `${queue.running} running job${queue.running === 1 ? '' : 's'} will finish normally. `
                : 'Everything that was running has finished. '}
              {queue.waiting > 0
                ? `${queue.waiting} waiting job${queue.waiting === 1 ? '' : 's'} won't start until you resume.`
                : 'Nothing is waiting.'}
              {queue.reason === 'quiet-hours' && ' It resumes by itself when quiet hours end.'}
            </p>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 bg-surface-800 border border-border rounded-lg p-1 w-fit">
        {[
          { key: 'active',  label: 'Active & Queued' },
          { key: 'history', label: 'History' },
          { key: 'all',     label: 'All' }
        ].map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              'flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors',
              tab === t.key ? 'bg-indigo-600 text-white' : 'text-text-secondary hover:text-text-primary'
            )}
          >
            {t.label}
            {TAB_COUNTS[t.key] > 0 && (
              <span className={cn('px-1.5 py-0.5 rounded-full text-xs', tab === t.key ? 'bg-white/20' : 'bg-surface-700')}>{TAB_COUNTS[t.key]}</span>
            )}
          </button>
        ))}
      </div>

      {jobs.length === 0 && workflowRuns.length === 0 && !loading ? (
        <div className="bg-surface-800 border border-border rounded-xl p-12 text-center">
          <ListOrdered className="mx-auto mb-3 text-text-muted" size={36} />
          <p className="text-text-muted text-sm">No jobs yet. Encode or scan a file to get started.</p>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Active jobs */}
          {(tab === 'active' || tab === 'all') && active.length > 0 && (
            <Section title="Running" count={active.length}>
              {active.map(job => <JobCard key={job.id} job={job} onCancel={cancelJob} />)}
            </Section>
          )}

          {/* Queued jobs */}
          {(tab === 'active' || tab === 'all') && pending.length > 0 && (
            <Section title="Queued" count={pending.length}>
              {pending.map(job => <JobCard key={job.id} job={job} onCancel={cancelJob} />)}
            </Section>
          )}

          {/* History — workflow runs grouped, then standalone jobs */}
          {(tab === 'history' || tab === 'all') && (workflowRuns.length > 0 || done.length > 0) && (
            <Section title="History" count={workflowRuns.length + done.length}>
              {historyItems.map(item => item.kind === 'run'
                ? <WorkflowRunCard key={item.key} run={item.run} />
                : <JobCard key={item.key} job={item.job} onCancel={cancelJob} onRetry={retryJob} compact />
              )}
            </Section>
          )}
        </div>
      )}
    </div>
  );
}

function Section({ title, count, children }) {
  return (
    <div>
      <h2 className="text-text-secondary text-xs uppercase tracking-wider font-medium mb-2 flex items-center gap-2">
        {title}
        <span className="px-1.5 py-0.5 bg-surface-700 rounded text-text-muted">{count}</span>
      </h2>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function WorkflowRunCard({ run }) {
  const [expanded, setExpanded] = useState(false);

  const fileName = run.media_filename || run.media_path?.split('/').pop() || 'Unknown file';
  const jobs = run.jobs || [];

  const overallFailed    = run.status === 'failed' || jobs.some(j => j.status === 'failed');
  const overallRunning   = run.status === 'running';
  const overallCompleted = run.status === 'completed';

  const statusIcon = overallFailed
    ? <XCircle size={15} className="text-red-400 flex-shrink-0" />
    : overallRunning
      ? <Loader2 size={15} className="text-indigo-400 animate-spin flex-shrink-0" />
      : <CheckCircle2 size={15} className="text-green-400 flex-shrink-0" />;

  const stepSummary = jobs.length
    ? `${jobs.filter(j => j.status === 'completed').length}/${jobs.length} steps`
    : run.status;

  return (
    <div className="bg-surface-800 border border-border rounded-xl overflow-hidden">
      <button
        onClick={() => setExpanded(v => !v)}
        className="w-full flex items-center gap-3 p-3 text-left hover:bg-surface-700/50 transition-colors"
      >
        {statusIcon}
        <GitMerge size={13} className="text-text-muted flex-shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-text-primary text-sm font-medium truncate">{fileName}</span>
            <span className="text-text-muted text-xs px-1.5 py-0.5 bg-surface-700 rounded">
              {run.workflow_name || 'Workflow'}
            </span>
            <span className="text-text-muted text-xs">{stepSummary}</span>
            <span className="text-text-muted text-xs ml-auto whitespace-nowrap">{timeAgo(run.created_at)}</span>
          </div>
        </div>
        {expanded ? <ChevronDown size={14} className="text-text-muted flex-shrink-0" /> : <ChevronRight size={14} className="text-text-muted flex-shrink-0" />}
      </button>

      {expanded && (
        <div className="border-t border-border divide-y divide-border/50">
          {jobs.length === 0 ? (
            <p className="px-4 py-3 text-text-muted text-xs">No step details available.</p>
          ) : (
            jobs.map((job, i) => {
              const meta = TYPE_META[job.type] || { label: job.type, icon: ListOrdered, color: 'bg-surface-700 text-text-secondary' };
              const Icon = meta.icon;
              const stepStatus =
                job.status === 'completed' ? <CheckCircle2 size={13} className="text-green-400" /> :
                job.status === 'failed'    ? <XCircle size={13} className="text-red-400" /> :
                job.status === 'cancelled' ? <XCircle size={13} className="text-slate-400" /> :
                job.status === 'active'    ? <Loader2 size={13} className="text-indigo-400 animate-spin" /> :
                                             <Clock size={13} className="text-amber-400" />;

              return (
                <div key={job.id} className="flex items-start gap-3 px-4 py-2.5">
                  <span className="text-text-muted text-xs w-4 text-center mt-0.5 flex-shrink-0">{i + 1}</span>
                  {stepStatus}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={cn('flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium', meta.color)}>
                        <Icon size={9} />{meta.label}
                      </span>
                      <span className="text-text-muted text-xs capitalize">{job.status}</span>
                    </div>
                    {['failed', 'cancelled'].includes(job.status) && job.error && (
                      <p className="mt-1 text-red-400 text-xs truncate" title={job.error}>{job.explanation?.title || job.error}</p>
                    )}
                  </div>
                </div>
              );
            })
          )}
          {overallRunning && (
            <div className="px-4 py-2 text-text-muted text-xs italic">
              Workflow in progress…
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function JobCard({ job, onCancel, onRetry, compact }) {
  const meta = TYPE_META[job.type] || { label: job.type, icon: ListOrdered, color: 'bg-surface-700 text-text-secondary' };
  const Icon = meta.icon;

  const statusIcons = {
    completed: <CheckCircle2 size={15} className="text-green-400" />,
    active:    <Loader2 size={15} className="text-indigo-400 animate-spin" />,
    failed:    <XCircle size={15} className="text-red-400" />,
    pending:   <Clock size={15} className="text-amber-400" />
  };

  const filePath  = job.data?.filePath || job.data?.path || '';
  const fileName  = filePath.split('/').pop() || job.id.slice(0, 16);
  const canCancel = ['pending', 'active', 'failed'].includes(job.status) && job.status !== 'completed';

  // Only meaningful once a node has picked the job up; pending jobs aren't assigned yet.
  const workerBadge = job.worker_label ? (
    <span
      className={cn(
        'flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium',
        job.worker_label === 'Server'
          ? 'bg-surface-700 text-text-muted'
          : 'bg-cyan-500/20 text-cyan-300'
      )}
      title={`Processed by ${job.worker_label}`}
    >
      {job.worker_label === 'Server' ? <Server size={10} /> : <Cpu size={10} />}
      {job.worker_label}
    </span>
  ) : null;

  const gpuBadge = job.type === 'encode' ? (
    job.result?.gpuFallback
      ? <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-amber-500/20 text-amber-300">CPU Fallback</span>
      : job.data?.useCuda
        ? <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-indigo-500/20 text-indigo-300">GPU</span>
        : <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-surface-700 text-text-muted">CPU</span>
  ) : null;

  return (
    <div className={cn('bg-surface-800 border border-border rounded-xl transition-colors', compact ? 'p-3' : 'p-4')}>
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex-shrink-0">{statusIcons[job.status] || statusIcons.pending}</div>

        <div className="flex-1 min-w-0">
          {/* Top row: type badge + status + time */}
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className={cn('flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium', meta.color)}>
              <Icon size={10} />{meta.label}
            </span>
            <span className="text-text-muted text-xs capitalize">{job.status}</span>
            {job.data?.codec && (
              <span className="text-text-muted text-xs">→ {job.data.codec.toUpperCase()}</span>
            )}
            {gpuBadge}
            {workerBadge}
            <span className="text-text-muted text-xs ml-auto whitespace-nowrap">{timeAgo(job.created_at)}</span>
          </div>

          {/* Filename */}
          <p className="text-text-primary text-sm font-medium truncate" title={filePath}>{fileName}</p>

          {/* Progress bar for active jobs */}
          {job.status === 'active' && (
            <div className="mt-3">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-indigo-300 font-medium">{stageLabel(job)}</span>
                <span className="text-text-muted">
                  {job.progress}%{job._eta && <span className="text-indigo-400 ml-2">{formatEta(job._eta)}</span>}
                </span>
              </div>
              <div className="w-full bg-surface-700 rounded-full h-2">
                <div className="progress-animated h-2 rounded-full transition-all duration-300" style={{ width: `${job.progress}%` }} />
              </div>
            </div>
          )}

          {/* Completed encode: show result */}
          {job.status === 'completed' && job.result && !compact && (
            <div className="mt-2 flex items-center gap-2 text-xs text-text-muted">
              {job.result.codec && <span>Encoded to {job.result.codec.toUpperCase()}</span>}
              {job.result.scanned && <span>Scanned {job.result.scanned}/{job.result.total} files</span>}
              {job.result.language && <span>Extracted {job.result.language.toUpperCase()} subtitle</span>}
            </div>
          )}

          {/* Error */}
          {['failed', 'cancelled'].includes(job.status) && job.error && (
            <JobErrorExplanation job={job} onRetry={job.status === 'failed' ? onRetry : undefined} />
          )}

          {/* Worker */}
          {job.worker_id && !compact && (
            <p className="mt-1 text-text-muted text-xs">Worker: {job.worker_id.slice(0, 12)}…</p>
          )}
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-1 flex-shrink-0">
          {['failed', 'cancelled'].includes(job.status) && onRetry && (
            <button
              onClick={() => onRetry(job.id)}
              title="Retry job"
              className="p-1.5 text-text-muted hover:text-indigo-400 hover:bg-indigo-500/10 rounded transition-colors"
            >
              <RotateCcw size={13} />
            </button>
          )}
          {canCancel && (
            <button
              onClick={() => onCancel(job.id)}
              title="Cancel job"
              className="p-1.5 text-text-muted hover:text-red-400 hover:bg-red-500/10 rounded transition-colors"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

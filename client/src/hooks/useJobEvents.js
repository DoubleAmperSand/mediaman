import { useCallback, useEffect, useState } from 'react';
import socket from '../lib/socket.js';
import { jobs as jobsApi } from '../lib/api.js';

// Calls onComplete(event) whenever a job of a matching type completes.
// types: string or string[]
export function useJobComplete(types, onComplete) {
  useEffect(() => {
    const typeSet = new Set(Array.isArray(types) ? types : [types]);
    function handler(event) {
      if (typeSet.has(event.type)) onComplete(event);
    }
    socket.on('job:completed', handler);
    return () => socket.off('job:completed', handler);
  }, []);
}

// Calls onFailed(event) whenever a job of a matching type fails.
export function useJobFailed(types, onFailed) {
  useEffect(() => {
    const typeSet = new Set(Array.isArray(types) ? types : [types]);
    function handler(event) {
      if (typeSet.has(event.type)) onFailed(event);
    }
    socket.on('job:failed', handler);
    return () => socket.off('job:failed', handler);
  }, []);
}

// Number of jobs currently running, kept live for the sidebar badge. Counted from the
// server rather than tallied from events, so a missed socket message (tab asleep, reconnect)
// can't leave the badge stuck; events just trigger a re-count, coalesced so a burst of
// completions costs one request. A slow poll covers anything the socket misses entirely.
export function useActiveJobCount() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let timer = null, cancelled = false;

    async function refresh() {
      timer = null;
      try {
        const res = await jobsApi.list({ status: 'active', limit: 1 });
        if (!cancelled) setCount(res.total || 0);
      } catch { /* leave the last known count in place */ }
    }
    function schedule() {
      if (!timer) timer = setTimeout(refresh, 300);
    }

    refresh();
    const events = ['job:active', 'job:completed', 'job:failed', 'job:requeued'];
    events.forEach(e => socket.on(e, schedule));
    socket.on('connect', schedule);
    const poll = setInterval(refresh, 30_000);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      events.forEach(e => socket.off(e, schedule));
      socket.off('connect', schedule);
    };
  }, []);

  return count;
}

// Map of mediaId → { jobId, status, progress } for every pending or active job of `type`,
// so a page can mark files that are already queued or being worked on. Membership comes
// from the server on every lifecycle event (a job starting, finishing, failing, being
// requeued) and on reconnect; progress ticks are applied locally since they arrive many
// times a second and only touch one number. Call `refresh()` after queueing something so
// the new rows show up without waiting for the next event.
export function useInFlightJobs(type) {
  const [byMedia, setByMedia] = useState(() => new Map());

  const refresh = useCallback(async () => {
    try {
      const [pending, active] = await Promise.all([
        jobsApi.list({ type, status: 'pending', limit: 1000 }),
        jobsApi.list({ type, status: 'active',  limit: 1000 })
      ]);
      const next = new Map();
      for (const j of [...(pending.data || []), ...(active.data || [])]) {
        const mediaId = j.data?.mediaId;
        if (mediaId == null) continue;
        // An active job wins over a pending one for the same file (shouldn't co-exist, but
        // the guard has a force override).
        if (j.status === 'active' || !next.has(mediaId)) {
          next.set(mediaId, { jobId: j.id, status: j.status, progress: j.progress || 0 });
        }
      }
      setByMedia(next);
    } catch { /* keep what we have */ }
  }, [type]);

  useEffect(() => {
    let timer = null;
    const schedule = () => { if (!timer) timer = setTimeout(() => { timer = null; refresh(); }, 300); };

    function onProgress({ jobId, type: t, progress }) {
      if (t !== type) return;
      setByMedia(prev => {
        for (const [mediaId, entry] of prev) {
          if (entry.jobId !== jobId) continue;
          if (entry.progress === progress && entry.status === 'active') return prev;
          const next = new Map(prev);
          next.set(mediaId, { ...entry, status: 'active', progress });
          return next;
        }
        return prev;
      });
    }

    refresh();
    const events = ['job:active', 'job:completed', 'job:failed', 'job:requeued'];
    events.forEach(e => socket.on(e, schedule));
    socket.on('job:progress', onProgress);
    socket.on('connect', schedule);
    return () => {
      if (timer) clearTimeout(timer);
      events.forEach(e => socket.off(e, schedule));
      socket.off('job:progress', onProgress);
      socket.off('connect', schedule);
    };
  }, [type, refresh]);

  return { inFlight: byMedia, refresh };
}

// Whether the queue is paused, plus running/waiting counts. Live via 'queue:state' (sent when
// someone pauses/resumes or quiet hours flips) and re-read on job lifecycle events so the
// counts stay right. `available` is false against a server without the endpoint.
export function useQueueState() {
  const [state, setState] = useState({ available: false, paused: false, running: 0, waiting: 0 });

  const refresh = useCallback(async () => {
    try {
      const s = await jobsApi.queueState();
      setState({ available: true, ...s });
    } catch { /* keep the last known state */ }
  }, []);

  useEffect(() => {
    let timer = null;
    const schedule = () => { if (!timer) timer = setTimeout(() => { timer = null; refresh(); }, 300); };
    const onState = (s) => setState({ available: true, ...s });

    refresh();
    const events = ['job:active', 'job:completed', 'job:failed', 'job:requeued'];
    events.forEach(e => socket.on(e, schedule));
    socket.on('queue:state', onState);
    socket.on('connect', schedule);
    const poll = setInterval(refresh, 30_000);
    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      events.forEach(e => socket.off(e, schedule));
      socket.off('queue:state', onState);
      socket.off('connect', schedule);
    };
  }, [refresh]);

  return { ...state, refresh, setState };
}

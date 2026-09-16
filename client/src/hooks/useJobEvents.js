import { useEffect, useState } from 'react';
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

import { useEffect } from 'react';
import socket from '../lib/socket.js';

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

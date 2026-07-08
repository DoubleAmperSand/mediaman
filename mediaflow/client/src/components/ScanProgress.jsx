import { useEffect, useState, useRef } from 'react';
import { ScanLine, X, CheckCircle2 } from 'lucide-react';
import socket from '../lib/socket.js';

export default function ScanProgress() {
  const [activeScan, setActiveScan] = useState(null);
  const timerRef = useRef(null);

  useEffect(() => {
    function onActive({ jobId, type }) {
      if (type === 'scan') setActiveScan(s => s?.jobId === jobId ? s : { jobId, progress: 0, done: false });
    }
    function onProgress({ jobId, type, progress }) {
      if (type === 'scan') setActiveScan(s => s?.jobId === jobId ? { ...s, progress } : s);
    }
    function onCompleted({ jobId, type }) {
      if (type === 'scan') {
        setActiveScan(s => s?.jobId === jobId ? { ...s, progress: 100, done: true } : s);
        timerRef.current = setTimeout(() => setActiveScan(null), 4000);
      }
    }
    function onFailed({ jobId, type }) {
      if (type === 'scan') setActiveScan(null);
    }

    socket.on('job:active',    onActive);
    socket.on('job:progress',  onProgress);
    socket.on('job:completed', onCompleted);
    socket.on('job:failed',    onFailed);

    return () => {
      socket.off('job:active',    onActive);
      socket.off('job:progress',  onProgress);
      socket.off('job:completed', onCompleted);
      socket.off('job:failed',    onFailed);
      clearTimeout(timerRef.current);
    };
  }, []);

  if (!activeScan) return null;

  return (
    <div className="fixed bottom-5 right-5 z-50 w-80 bg-surface-800 border border-border rounded-xl shadow-xl p-4 animate-in slide-in-from-bottom-3">
      <div className="flex items-center gap-2.5 mb-3">
        {activeScan.done
          ? <CheckCircle2 size={16} className="text-green-400 flex-shrink-0" />
          : <ScanLine size={16} className="text-indigo-400 flex-shrink-0 animate-pulse" />
        }
        <div className="flex-1 min-w-0">
          <p className="text-text-primary text-sm font-medium">
            {activeScan.done ? 'Scan complete' : 'Scanning library…'}
          </p>
          <p className="text-text-muted text-xs">{activeScan.progress}% processed</p>
        </div>
        <button onClick={() => setActiveScan(null)} className="text-text-muted hover:text-text-secondary">
          <X size={14} />
        </button>
      </div>
      <div className="w-full bg-surface-700 rounded-full h-1.5">
        <div
          className={`h-1.5 rounded-full transition-all duration-300 ${activeScan.done ? 'bg-green-500' : 'progress-animated'}`}
          style={{ width: `${activeScan.progress}%` }}
        />
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { X, AlertTriangle, RefreshCw } from 'lucide-react';
import { cn, resolutionLabel } from '../lib/utils.js';

// Codecs Chrome can play natively without transcoding
const NATIVE_CODECS = new Set(['h264', 'avc1', 'vp8', 'vp9', 'av1']);

export default function VideoPlayer({ media, onClose }) {
  const videoRef  = useRef(null);
  const [transcode, setTranscode] = useState(() => !NATIVE_CODECS.has(media.video_codec?.toLowerCase()));
  const [error, setError]         = useState(null);
  const [loading, setLoading]     = useState(true);

  const needsTranscode = !NATIVE_CODECS.has(media.video_codec?.toLowerCase());

  function buildSrc(tc) {
    return `/api/media/${media.id}/stream${tc ? '?transcode=1' : ''}`;
  }

  // Reload video when transcode mode toggles
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    setError(null);
    setLoading(true);
    v.src = buildSrc(transcode);
    v.load();
  }, [transcode]);

  function handleError() {
    setLoading(false);
    if (!transcode) {
      setError('Direct playback failed — try Transcode mode.');
    } else {
      setError('Playback failed. The file may be corrupt or unsupported.');
    }
  }

  // Close on Escape
  useEffect(() => {
    const handler = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-4xl bg-surface-900 rounded-xl overflow-hidden shadow-2xl border border-border flex flex-col">
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
          <div className="flex-1 min-w-0">
            <p className="text-text-primary text-sm font-medium truncate">{media.filename}</p>
            <p className="text-text-muted text-xs mt-0.5">
              {media.video_codec?.toUpperCase() || '?'} · {media.height ? resolutionLabel(media.height, media.width) : '?'} · {media.library_name || ''}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 text-text-muted hover:text-text-primary flex-shrink-0">
            <X size={16} />
          </button>
        </div>

        {/* Video */}
        <div className="relative bg-black aspect-video">
          {loading && !error && (
            <div className="absolute inset-0 flex items-center justify-center">
              <RefreshCw size={24} className="text-text-muted animate-spin" />
            </div>
          )}
          {error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
              <AlertTriangle size={28} className="text-amber-400" />
              <p className="text-text-secondary text-sm">{error}</p>
              {!transcode && (
                <button
                  onClick={() => { setTranscode(true); setError(null); }}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs"
                >
                  Switch to Transcode
                </button>
              )}
            </div>
          )}
          <video
            ref={videoRef}
            className={cn('w-full h-full', error ? 'invisible' : 'visible')}
            controls
            autoPlay
            src={buildSrc(transcode)}
            onCanPlay={() => setLoading(false)}
            onWaiting={() => setLoading(true)}
            onPlaying={() => setLoading(false)}
            onError={handleError}
          />
        </div>

        {/* Footer */}
        <div className="flex items-center gap-4 px-4 py-3 border-t border-border">
          {needsTranscode && (
            <p className="text-amber-400 text-xs flex items-center gap-1.5">
              <AlertTriangle size={12} />
              {media.video_codec?.toUpperCase()} isn't natively supported in Chrome — transcode recommended
            </p>
          )}
          <div className="ml-auto flex items-center gap-2">
            <span className="text-text-muted text-xs">Mode:</span>
            <button
              onClick={() => setTranscode(false)}
              className={cn('px-2.5 py-1 rounded text-xs font-medium transition-colors', !transcode ? 'bg-indigo-600 text-white' : 'text-text-secondary hover:text-text-primary')}
            >
              Direct
            </button>
            <button
              onClick={() => setTranscode(true)}
              className={cn('px-2.5 py-1 rounded text-xs font-medium transition-colors', transcode ? 'bg-indigo-600 text-white' : 'text-text-secondary hover:text-text-primary')}
            >
              Transcode
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

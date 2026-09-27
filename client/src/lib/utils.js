import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

export function formatBytes(bytes, decimals = 1) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(decimals))} ${sizes[i]}`;
}

export function formatDuration(seconds) {
  if (!seconds) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s}s`;
}

export function formatBitrate(kbps) {
  if (!kbps) return '—';
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(1)} Mbps`;
  return `${kbps} Kbps`;
}

// Resolution tier from width *and* height. Letterboxed films are 1920 wide but well under 1080
// tall (Ben-Hur is 1920×696), so height alone called 1080p Blu-rays "SD". Mirrors
// server/src/lib/resolution.js — keep the two in step.
export function resolutionClass(height, width) {
  const w = width || 0, h = height || 0;
  if (!w && !h) return null;
  if (w >= 3200 || h >= 1800) return 2160;
  if (w >= 1800 || h >= 1000) return 1080;
  if (w >= 1200 || h >= 700) return 720;
  if (w >= 640 || h >= 480) return 480;
  return 0;
}

export function resolutionLabel(height, width) {
  const c = resolutionClass(height, width);
  if (c == null) return 'Unknown';
  return c >= 2160 ? '4K' : c >= 1080 ? '1080p' : c >= 720 ? '720p' : 'SD';
}

export function resolutionColor(height, width) {
  const c = resolutionClass(height, width);
  if (c >= 2160) return 'bg-purple-500/20 text-purple-300 border border-purple-500/30';
  if (c >= 1080) return 'bg-blue-500/20 text-blue-300 border border-blue-500/30';
  if (c >= 720) return 'bg-green-500/20 text-green-300 border border-green-500/30';
  return 'bg-surface-700 text-text-secondary';
}

export function codecColor(codec) {
  if (!codec) return 'bg-surface-700 text-text-secondary';
  const c = codec.toLowerCase();
  if (c.includes('av1')) return 'bg-amber-500/20 text-amber-300 border border-amber-500/30';
  if (c.includes('hevc') || c.includes('h265') || c === 'hevc') return 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30';
  if (c.includes('h264') || c === 'h264' || c.includes('avc')) return 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30';
  return 'bg-surface-700 text-text-secondary';
}

export function timeAgo(dateStr) {
  if (!dateStr) return 'Never';
  // SQLite CURRENT_TIMESTAMP returns UTC as "YYYY-MM-DD HH:MM:SS" with no timezone marker;
  // Date() parses that as local time. Force UTC parsing by appending Z when missing.
  const iso = /Z|[+-]\d{2}:?\d{2}$/.test(dateStr) ? dateStr : dateStr.replace(' ', 'T') + 'Z';
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

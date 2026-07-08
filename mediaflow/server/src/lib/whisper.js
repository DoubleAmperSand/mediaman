import { readFileSync } from 'fs';
import db from '../db/index.js';

function getWhisperUrl() {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'whisper_url'").get();
    return (row?.value || 'http://192.168.1.39:9000').replace(/\/$/, '');
  } catch (_) {
    return 'http://192.168.1.39:9000';
  }
}

export async function transcribeAudio(audioPath, options = {}) {
  const url = getWhisperUrl();
  const { format, task, language } = options;

  const params = new URLSearchParams();
  if (format)   params.set('format', format);
  if (task)     params.set('task', task);
  if (language) params.set('language', language);

  const qs = params.toString();
  const endpoint = `${url}/transcribe${qs ? '?' + qs : ''}`;

  const buf  = readFileSync(audioPath);
  const blob = new Blob([buf], { type: 'audio/mpeg' });
  const form = new FormData();
  form.append('file', blob, 'audio.mp3');

  const res = await fetch(endpoint, { method: 'POST', body: form, signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`Whisper error ${res.status}: ${await res.text()}`);

  return format === 'srt' ? res.text() : res.json();
}

export async function testConnection() {
  const url = getWhisperUrl();
  try {
    const res = await fetch(`${url}/`, { signal: AbortSignal.timeout(5000) });
    return res.ok || res.status === 404; // 404 = server up but no root route
  } catch (_) {
    return false;
  }
}

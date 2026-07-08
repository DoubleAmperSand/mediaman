import db from '../db/index.js';

function getSetting(key, fallback) {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row?.value || fallback;
  } catch (_) { return fallback; }
}

export async function analyzeForeignLanguage(transcript, primaryLanguage) {
  const url = getSetting('ollama_url', 'http://192.168.1.39:11434').replace(/\/$/, '');
  const model = getSetting('ollama_model', 'llama3.1:8b');

  const prompt = `You are analyzing a media subtitle/transcript for foreign language content.
Primary language detected by Whisper: ${primaryLanguage}

Transcript sample:
"""
${transcript.slice(0, 2000)}
"""

Task: Determine if this transcript contains significant non-English foreign language dialogue (more than isolated words or names).

Reply with ONLY a JSON object, no explanation:
{"hasForeignLanguage": boolean, "languages": ["array of detected language codes"], "confidence": "low|medium|high", "reason": "one sentence"}`;

  const res = await fetch(`${url}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, prompt, stream: false }),
    signal: AbortSignal.timeout(60_000)
  });

  if (!res.ok) throw new Error(`Ollama error ${res.status}`);
  const data = await res.json();

  const jsonMatch = (data.response || '').match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try { return JSON.parse(jsonMatch[0]); } catch (_) {}
  }
  return { hasForeignLanguage: primaryLanguage !== 'en', languages: [primaryLanguage], confidence: 'low', reason: 'Whisper language code only' };
}

export async function testConnection() {
  const url = getSetting('ollama_url', 'http://192.168.1.39:11434').replace(/\/$/, '');
  try {
    const res = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch (_) { return false; }
}

export async function listModels() {
  const url = getSetting('ollama_url', 'http://192.168.1.39:11434').replace(/\/$/, '');
  const res = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error('Cannot reach Ollama');
  const data = await res.json();
  return (data.models || []).map(m => m.name);
}

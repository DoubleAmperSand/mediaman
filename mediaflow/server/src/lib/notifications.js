import db from '../db/index.js';

function getConfig() {
  const rows = db.prepare("SELECT key, value FROM settings WHERE key LIKE 'notif_%'").all();
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}

async function sendTelegram(token, chatId, text) {
  const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' })
  });
  const body = await resp.json();
  if (!body.ok) throw new Error(body.description || 'Telegram API error');
  return body;
}

function formatMessage(type, data) {
  const file = data.filePath?.split('/').pop() || data.filename || '';
  switch (type) {
    case 'encode_done':
      return `✅ <b>Encode Complete</b>\n📁 ${file}\n🎬 Codec: ${(data.codec || 'h265').toUpperCase()}${data.result?.verifyStatus ? ` · Verify: ${data.result.verifyStatus}` : ''}`;
    case 'encode_fail':
      return `❌ <b>Encode Failed</b>\n📁 ${file}\n⚠️ ${(data.error || 'Unknown error').slice(0, 200)}`;
    case 'scan_done':
      return `🔍 <b>Scan Complete</b>\n📚 Library scanned\n📁 ${data.result?.scanned ?? '?'} files indexed`;
    case 'verify_fail':
      return `⚠️ <b>Verification Failed</b>\n📁 ${file}\n❌ ${(data.error || 'Corruption detected').slice(0, 200)}`;
    case 'job_fail':
      return `❌ <b>Job Failed</b>\n🔧 Type: ${data.type || 'unknown'}\n📁 ${file}\n⚠️ ${(data.error || 'Unknown error').slice(0, 200)}`;
    default:
      return `MediaFlow: ${type}`;
  }
}

// Call this from BullMQ bridge events.
// type: 'encode_done' | 'encode_fail' | 'scan_done' | 'verify_fail' | 'job_fail'
export async function notify(type, data) {
  try {
    const cfg = getConfig();
    if (cfg[`notif_on_${type}`] !== 'true') return;

    const token  = cfg.notif_telegram_token;
    const chatId = cfg.notif_telegram_chat_id;
    if (!token || !chatId) return;

    await sendTelegram(token, chatId, formatMessage(type, data));
  } catch (err) {
    console.warn('[notifications] send failed:', err.message);
  }
}

export async function testNotification(token, chatId) {
  return sendTelegram(token, chatId,
    '🎬 <b>MediaFlow</b>\n\nTest notification — everything is working!'
  );
}

import { useEffect, useState } from 'react';
import { Bell, Send, CheckCircle2, XCircle, Loader2, ExternalLink, Info } from 'lucide-react';
import { settings as settingsApi } from '../lib/api.js';
import { cn } from '../lib/utils.js';
import Tooltip from '../components/Tooltip.jsx';

const EVENTS = [
  {
    key: 'notif_on_encode_done',
    label: 'Encode complete',
    desc: 'Sent when an encode job finishes successfully.',
    default: true
  },
  {
    key: 'notif_on_encode_fail',
    label: 'Encode failed',
    desc: 'Sent when an encode job errors — includes the error message.',
    default: true
  },
  {
    key: 'notif_on_scan_done',
    label: 'Scan complete',
    desc: 'Sent when a library scan finishes.',
    default: false
  },
  {
    key: 'notif_on_verify_fail',
    label: 'Verification failed',
    desc: 'Sent when an integrity check finds a corrupt or problematic file.',
    default: true
  },
  {
    key: 'notif_on_job_fail',
    label: 'Any other job failure',
    desc: 'Catch-all for failures in audio, subtitle, foreign scan, and other jobs.',
    default: false
  }
];

export default function Notifications() {
  const [telegram, setTelegram] = useState({ notif_telegram_token: '', notif_telegram_chat_id: '' });
  const [events, setEvents] = useState(
    Object.fromEntries(EVENTS.map(e => [e.key, e.default ? 'true' : 'false']))
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  useEffect(() => {
    settingsApi.get().then(s => {
      setTelegram(prev => ({ ...prev, ...s }));
      setEvents(prev => {
        const next = { ...prev };
        for (const e of EVENTS) {
          if (s[e.key] !== undefined) next[e.key] = s[e.key];
        }
        return next;
      });
    }).catch(() => {});
  }, []);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await settingsApi.save({ ...telegram, ...events });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (_) {}
    finally { setSaving(false); }
  }

  async function sendTest() {
    setTesting(true);
    setTestResult(null);
    try {
      await settingsApi.save({ ...telegram, ...events });
      const r = await fetch('/api/settings/notifications/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: telegram.notif_telegram_token,
          chatId: telegram.notif_telegram_chat_id
        })
      });
      const data = await r.json();
      setTestResult(data.ok ? { ok: true } : { ok: false, error: data.error });
    } catch (err) {
      setTestResult({ ok: false, error: err.message });
    } finally {
      setTesting(false);
    }
  }

  const canTest = telegram.notif_telegram_token && telegram.notif_telegram_chat_id;

  return (
    <div className="p-6 max-w-2xl">
      <div className="mb-6">
        <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
          <Bell size={20} className="text-indigo-400" />
          Notifications
        </h1>
        <p className="text-text-secondary text-sm mt-0.5">Get notified when jobs complete or fail.</p>
      </div>

      <form onSubmit={save} className="space-y-5">

        {/* Telegram */}
        <section className="bg-surface-800 border border-border rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-text-primary font-semibold text-sm flex items-center gap-2">
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="18" height="18" style={{flexShrink:0}}>
                <defs>
                  <linearGradient id="tg_grad" x1="256" x2="256" y1="790" y2="278" gradientTransform="translate(0 -278)" gradientUnits="userSpaceOnUse">
                    <stop offset="0" style={{stopColor:'#1d93d2'}}/>
                    <stop offset="1" style={{stopColor:'#38b0e3'}}/>
                  </linearGradient>
                </defs>
                <circle cx="256" cy="256" r="256" style={{fill:'url(#tg_grad)'}}/>
                <path d="m173.3 274.7 30.4 84.1s3.8 7.9 7.9 7.9 64.5-62.9 64.5-62.9l67.3-129.9-169 79.1z" style={{fill:'#c8daea'}}/>
                <path d="m213.6 296.3-5.8 62s-2.4 19 16.5 0c19-19 37.2-33.6 37.2-33.6" style={{fill:'#a9c6d8'}}/>
                <path d="m173.8 277.7-62.5-20.4s-7.5-3-5.1-9.9c.5-1.4 1.5-2.6 4.5-4.7C124.6 233.1 367 146 367 146s6.8-2.3 10.9-.8c2 .6 3.6 2.3 4 4.4.4 1.8.6 3.7.5 5.5 0 1.6-.2 3.1-.4 5.4-1.5 23.8-45.7 201.6-45.7 201.6s-2.6 10.4-12.1 10.8c-4.7.2-9.3-1.6-12.6-4.9-18.6-16-82.8-59.2-97-68.6-.6-.4-1.1-1.1-1.2-1.9-.2-1 .9-2.2.9-2.2s111.8-99.4 114.8-109.8c.2-.8-.6-1.2-1.8-.9-7.4 2.7-136.2 84.1-150.4 93-.9.2-2 .3-3.1.1" style={{fill:'#fff'}}/>
              </svg>
              Telegram
            </h2>
            <a
              href="https://core.telegram.org/bots#how-do-i-create-a-bot"
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 text-indigo-400 hover:text-indigo-300 text-xs transition-colors"
            >
              How to create a bot <ExternalLink size={11} />
            </a>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-text-muted text-xs block mb-1 flex items-center gap-1">
                Bot Token
                <Tooltip content="The token you receive from @BotFather when you create a new bot. Format: 123456789:ABCdef...">
                  <Info size={11} className="text-text-muted cursor-help" />
                </Tooltip>
              </label>
              <input
                type="password"
                value={telegram.notif_telegram_token}
                onChange={e => setTelegram(t => ({ ...t, notif_telegram_token: e.target.value }))}
                placeholder="123456789:ABCdef..."
                className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary font-mono placeholder-text-muted focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="text-text-muted text-xs block mb-1 flex items-center gap-1">
                Chat ID
                <Tooltip content="Your personal chat ID or a group/channel ID. Send a message to your bot then visit api.telegram.org/bot{token}/getUpdates to find it.">
                  <Info size={11} className="text-text-muted cursor-help" />
                </Tooltip>
              </label>
              <input
                type="text"
                value={telegram.notif_telegram_chat_id}
                onChange={e => setTelegram(t => ({ ...t, notif_telegram_chat_id: e.target.value }))}
                placeholder="e.g. 123456789 or -100123456789"
                className="w-full bg-surface-900 border border-border rounded-lg px-3 py-2 text-sm text-text-primary font-mono placeholder-text-muted focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {testResult && (
            <div className={cn(
              'flex items-center gap-2 px-3 py-2 rounded-lg border text-sm',
              testResult.ok
                ? 'bg-green-500/10 border-green-500/20 text-green-300'
                : 'bg-red-500/10 border-red-500/20 text-red-300'
            )}>
              {testResult.ok
                ? <><CheckCircle2 size={14} /> Test message sent successfully</>
                : <><XCircle size={14} /> {testResult.error}</>
              }
            </div>
          )}

          <button
            type="button"
            onClick={sendTest}
            disabled={testing || !canTest}
            className="flex items-center gap-2 px-3 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors disabled:opacity-50"
          >
            {testing ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            Send Test Message
          </button>
        </section>

        {/* Notification events */}
        <section className="bg-surface-800 border border-border rounded-xl p-5 space-y-3">
          <h2 className="text-text-primary font-semibold text-sm mb-4">Notify me when…</h2>
          {EVENTS.map(ev => (
            <label
              key={ev.key}
              className="flex items-center justify-between gap-4 p-3 rounded-lg bg-surface-900 hover:bg-surface-700/60 cursor-pointer transition-colors"
            >
              <div>
                <p className="text-text-primary text-sm font-medium">{ev.label}</p>
                <p className="text-text-muted text-xs mt-0.5">{ev.desc}</p>
              </div>
              <div
                onClick={() => setEvents(e => ({ ...e, [ev.key]: e[ev.key] === 'true' ? 'false' : 'true' }))}
                className={cn(
                  'w-10 h-5 rounded-full transition-colors relative flex-shrink-0',
                  events[ev.key] === 'true' ? 'bg-indigo-600' : 'bg-surface-600'
                )}
              >
                <div className={cn(
                  'absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all',
                  events[ev.key] === 'true' ? 'left-5' : 'left-0.5'
                )} />
              </div>
            </label>
          ))}
        </section>

        {/* Save */}
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className={cn(
              'flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors',
              saved ? 'bg-green-600 text-white' : 'bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-60'
            )}
          >
            {saved ? <><CheckCircle2 size={14} /> Saved!</> : saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}

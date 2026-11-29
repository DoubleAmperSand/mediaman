import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import { auth as authApi } from '../lib/api.js';
import { Loader2 } from 'lucide-react';

const inputCls = 'w-full bg-surface-700 border border-border rounded-lg px-3 py-2.5 text-text-primary text-sm focus:outline-none focus:border-indigo-500 transition-colors';

// Sign in, or — on a brand-new install with no accounts yet — create the admin account.
export default function Login() {
  const { login, setup } = useAuth();
  const navigate  = useNavigate();
  const location  = useLocation();
  const from      = location.state?.from?.pathname || '/';

  const [mode, setMode]         = useState(null); // null = checking, 'login' | 'setup'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm]   = useState('');
  const [error, setError]       = useState('');
  const [loading, setLoading]   = useState(false);

  useEffect(() => {
    authApi.status()
      .then(s => setMode(s.setupRequired ? 'setup' : 'login'))
      .catch(() => setMode('login')); // older server without /status
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (mode === 'setup') {
      if (password.length < 8) return setError('Password must be at least 8 characters');
      if (password !== confirm) return setError('Passwords do not match');
    }
    setLoading(true);
    try {
      if (mode === 'setup') {
        await setup(username, password);
        navigate('/', { replace: true });
      } else {
        await login(username, password);
        navigate(from, { replace: true });
      }
    } catch (err) {
      // Someone else finished setup first — fall back to signing in.
      if (mode === 'setup' && err.response?.status === 409) setMode('login');
      setError(err.response?.data?.error || (mode === 'setup' ? 'Could not create the account' : 'Login failed'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-surface-900 flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="flex items-center gap-3 mb-8 justify-center">
          <img src="/icon.svg" alt="MediaMan" className="w-10 h-10 rounded-xl" />
          <div>
            <div className="text-text-primary font-semibold text-lg leading-tight">MediaMan</div>
            <div className="text-text-muted text-sm">Media Manager</div>
          </div>
        </div>

        <div className="bg-surface-800 border border-border rounded-2xl p-8">
          {mode === null ? (
            <p className="flex items-center justify-center gap-2 text-text-muted text-sm"><Loader2 size={14} className="animate-spin" /> Loading…</p>
          ) : (
            <>
              <h1 className="text-text-primary font-semibold text-lg">{mode === 'setup' ? 'Welcome to MediaMan' : 'Sign in'}</h1>
              {mode === 'setup' && (
                <p className="text-text-muted text-sm mt-1.5 leading-relaxed">
                  Create the admin account for this server. You'll use it to sign in from now on.
                </p>
              )}

              <form onSubmit={handleSubmit} className="space-y-4 mt-6">
                <div>
                  <label className="block text-text-secondary text-sm mb-1.5">Username</label>
                  <input type="text" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} className={inputCls} required autoFocus />
                </div>

                <div>
                  <label className="block text-text-secondary text-sm mb-1.5">Password</label>
                  <input
                    type="password"
                    autoComplete={mode === 'setup' ? 'new-password' : 'current-password'}
                    value={password} onChange={e => setPassword(e.target.value)} className={inputCls} required
                    minLength={mode === 'setup' ? 8 : undefined}
                  />
                  {mode === 'setup' && <p className="text-text-muted text-xs mt-1">At least 8 characters</p>}
                </div>

                {mode === 'setup' && (
                  <div>
                    <label className="block text-text-secondary text-sm mb-1.5">Confirm password</label>
                    <input type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} className={inputCls} required />
                  </div>
                )}

                {error && (
                  <p className="text-red-400 text-sm bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">{error}</p>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors"
                >
                  {loading && <Loader2 size={15} className="animate-spin" />}
                  {mode === 'setup' ? 'Create account' : 'Sign in'}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

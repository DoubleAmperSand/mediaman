import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useState, useEffect } from 'react';
import { AlertTriangle, KeyRound, Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext.jsx';
import { auth as authApi } from './lib/api.js';
import Sidebar from './components/Sidebar.jsx';
import ScanProgress from './components/ScanProgress.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Library from './pages/Library.jsx';
import Analyze from './pages/Analyze.jsx';
import AudioSubs from './pages/AudioSubs.jsx';
import Jobs from './pages/Jobs.jsx';
import Workers from './pages/Workers.jsx';
import Settings from './pages/Settings.jsx';
import Verify from './pages/Verify.jsx';
import Naming from './pages/Naming.jsx';
import Foreign from './pages/Foreign.jsx';
import Notifications from './pages/Notifications.jsx';
import Libraries from './pages/settings/Libraries.jsx';
import Encoding from './pages/settings/Encoding.jsx';
import Performance from './pages/settings/Performance.jsx';
import Schedule from './pages/settings/Schedule.jsx';
import AutomationPage from './pages/Automation.jsx';
import Services from './pages/settings/Services.jsx';
import Security from './pages/settings/Security.jsx';

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="flex h-screen bg-surface-900 items-center justify-center"><div className="text-text-muted text-sm">Loading…</div></div>;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  return children;
}

function AuthDisabledBanner() {
  const [authDisabled, setAuthDisabled] = useState(false);
  useEffect(() => {
    authApi.config().then(({ auth_enabled }) => setAuthDisabled(!auth_enabled)).catch(() => {});
  }, []);
  if (!authDisabled) return null;
  return (
    <div className="flex items-center gap-2 px-4 py-2 bg-amber-500/10 border-b border-amber-500/25 text-amber-300 text-xs flex-shrink-0">
      <AlertTriangle size={13} className="flex-shrink-0" />
      Authentication is disabled — anyone on your network can access this app. Enable it in <a href="/settings/security" className="underline ml-1">Settings → Security</a>.
    </div>
  );
}

function ForcePasswordChange() {
  const { clearMustChange } = useAuth();
  const [current, setCurrent]   = useState('');
  const [next, setNext]         = useState('');
  const [confirm, setConfirm]   = useState('');
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    if (next !== confirm) { setError('Passwords do not match'); return; }
    if (next.length < 8) { setError('Must be at least 8 characters'); return; }
    setLoading(true);
    setError('');
    try {
      await authApi.changePassword(current, next);
      clearMustChange();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to change password');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-surface-900/95 backdrop-blur-sm flex items-center justify-center px-4">
      <div className="bg-surface-800 border border-border rounded-2xl p-8 w-full max-w-sm shadow-2xl">
        <div className="flex items-center gap-2.5 mb-2">
          <KeyRound size={18} className="text-amber-400 flex-shrink-0" />
          <h2 className="text-text-primary font-semibold">Set a new password</h2>
        </div>
        <p className="text-text-muted text-xs mb-6 leading-relaxed">
          Your account was set up with a temporary password. Choose a new password before continuing.
        </p>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-text-secondary text-xs mb-1.5">Current password</label>
            <input
              type="password" autoComplete="current-password"
              value={current} onChange={e => setCurrent(e.target.value)} required
              className="w-full bg-surface-700 border border-border rounded-lg px-3 py-2.5 text-text-primary text-sm focus:outline-none focus:border-indigo-500 transition-colors"
            />
          </div>
          <div>
            <label className="block text-text-secondary text-xs mb-1.5">New password</label>
            <input
              type="password" autoComplete="new-password"
              value={next} onChange={e => setNext(e.target.value)} required minLength={8}
              className="w-full bg-surface-700 border border-border rounded-lg px-3 py-2.5 text-text-primary text-sm focus:outline-none focus:border-indigo-500 transition-colors"
            />
            <p className="text-text-muted text-xs mt-1">Minimum 8 characters</p>
          </div>
          <div>
            <label className="block text-text-secondary text-xs mb-1.5">Confirm new password</label>
            <input
              type="password" autoComplete="new-password"
              value={confirm} onChange={e => setConfirm(e.target.value)} required
              className="w-full bg-surface-700 border border-border rounded-lg px-3 py-2.5 text-text-primary text-sm focus:outline-none focus:border-indigo-500 transition-colors"
            />
          </div>
          {error && (
            <p className="text-red-400 text-xs bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">{error}</p>
          )}
          <button
            type="submit" disabled={loading}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
            Set new password
          </button>
        </form>
      </div>
    </div>
  );
}

function AppShell() {
  const { mustChangePassword } = useAuth();
  return (
    <div className="flex h-screen bg-surface-900 overflow-hidden">
      <Sidebar />
      <main className="flex-1 ml-56 overflow-y-auto flex flex-col">
        <AuthDisabledBanner />
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/library" element={<Library />} />
          <Route path="/analyze" element={<Analyze />} />
          <Route path="/audio" element={<AudioSubs />} />
          <Route path="/jobs" element={<Jobs />} />
          <Route path="/workers" element={<Workers />} />
          <Route path="/automation" element={<AutomationPage />} />
          <Route path="/verify" element={<Verify />} />
          <Route path="/naming" element={<Naming />} />
          <Route path="/foreign" element={<Foreign />} />
          <Route path="/settings" element={<Settings />}>
            <Route index element={<Navigate to="/settings/libraries" replace />} />
            <Route path="libraries"   element={<Libraries />} />
            <Route path="encoding"    element={<Encoding />} />
            <Route path="performance" element={<Performance />} />
            <Route path="schedule"    element={<Schedule />} />
            <Route path="automation"  element={<Navigate to="/settings/schedule" replace />} />
            <Route path="services"    element={<Services />} />
            <Route path="alerts"      element={<Notifications />} />
            <Route path="notifications" element={<Navigate to="/settings/alerts" replace />} />
            <Route path="security"    element={<Security />} />
          </Route>
        </Routes>
      </main>
      <ScanProgress />
      {mustChangePassword && <ForcePasswordChange />}
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/*" element={
            <ProtectedRoute>
              <AppShell />
            </ProtectedRoute>
          } />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

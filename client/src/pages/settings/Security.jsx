import { useState, useEffect, useCallback } from 'react';
import { Shield, KeyRound, Loader2, CheckCircle2, AlertTriangle, Copy, RefreshCw, Trash2 } from 'lucide-react';
import { auth as authApi } from '../../lib/api.js';
import { useAuth } from '../../contexts/AuthContext.jsx';

function Section({ title, description, children }) {
  return (
    <div className="bg-surface-800 border border-border rounded-xl p-6">
      <h2 className="text-text-primary font-medium text-sm mb-0.5">{title}</h2>
      {description && <p className="text-text-muted text-xs mb-4">{description}</p>}
      <div className="mt-4">{children}</div>
    </div>
  );
}

function Toast({ message, type }) {
  if (!message) return null;
  const styles = { success: 'bg-green-500/10 border-green-500/30 text-green-400', error: 'bg-red-500/10 border-red-500/30 text-red-400' };
  const Icon = type === 'success' ? CheckCircle2 : AlertTriangle;
  return (
    <div className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-sm ${styles[type]}`}>
      <Icon size={14} className="flex-shrink-0" />
      {message}
    </div>
  );
}

export default function Security() {
  const { user, updateUser } = useAuth();

  // Auth toggle
  const [authEnabled, setAuthEnabled]       = useState(null);
  const [toggleLoading, setToggleLoading]   = useState(false);
  const [toggleMsg, setToggleMsg]           = useState(null);
  const [confirmDisable, setConfirmDisable] = useState(false);

  // Username change
  const [newUsername, setNewUsername]         = useState('');
  const [unPassword, setUnPassword]           = useState('');
  const [unLoading, setUnLoading]             = useState(false);
  const [unMsg, setUnMsg]                     = useState(null);

  // Password change
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword]         = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwLoading, setPwLoading]             = useState(false);
  const [pwMsg, setPwMsg]                     = useState(null);

  // Worker secret — server only tells us if one is configured, never the value
  const [secretConfigured, setSecretConfigured]   = useState(false);
  const [newlyGenerated, setNewlyGenerated]       = useState(null); // shown once after regenerate
  const [secretLoading, setSecretLoading]         = useState(false);
  const [secretMsg, setSecretMsg]                 = useState(null);
  const [confirmClear, setConfirmClear]           = useState(false);

  const fetchStatus = useCallback(() => {
    authApi.config().then(({ auth_enabled }) => setAuthEnabled(auth_enabled)).catch(() => {});
    authApi.workerSecret().then(({ configured }) => setSecretConfigured(configured)).catch(() => {});
  }, []);

  useEffect(() => { fetchStatus(); }, [fetchStatus]);

  async function handleToggleAuth(enabled) {
    if (!enabled && !confirmDisable) {
      setConfirmDisable(true);
      return;
    }
    setConfirmDisable(false);
    setToggleLoading(true);
    setToggleMsg(null);
    try {
      await authApi.setConfig({ auth_enabled: enabled });
      setAuthEnabled(enabled);
      setToggleMsg({ type: 'success', text: enabled ? 'Authentication enabled.' : 'Authentication disabled.' });
    } catch (err) {
      setToggleMsg({ type: 'error', text: err.response?.data?.error || 'Failed to update setting' });
    } finally {
      setToggleLoading(false);
    }
  }

  async function handleChangeUsername(e) {
    e.preventDefault();
    setUnMsg(null);
    setUnLoading(true);
    try {
      const { token, username } = await authApi.changeUsername(newUsername.trim(), unPassword);
      localStorage.setItem('mm_token', token);
      updateUser({ username });
      setNewUsername('');
      setUnPassword('');
      setUnMsg({ type: 'success', text: `Username changed to "${username}".` });
    } catch (err) {
      setUnMsg({ type: 'error', text: err.response?.data?.error || 'Failed to change username' });
    } finally {
      setUnLoading(false);
    }
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    setPwMsg(null);
    if (newPassword !== confirmPassword) { setPwMsg({ type: 'error', text: 'New passwords do not match' }); return; }
    if (newPassword.length < 8) { setPwMsg({ type: 'error', text: 'New password must be at least 8 characters' }); return; }
    setPwLoading(true);
    try {
      await authApi.changePassword(currentPassword, newPassword);
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      setPwMsg({ type: 'success', text: 'Password updated successfully.' });
    } catch (err) {
      setPwMsg({ type: 'error', text: err.response?.data?.error || 'Failed to change password' });
    } finally {
      setPwLoading(false);
    }
  }

  async function handleRegenerateSecret() {
    setSecretLoading(true);
    setSecretMsg(null);
    setNewlyGenerated(null);
    try {
      const { secret } = await authApi.regenerateWorkerSecret();
      setSecretConfigured(true);
      setNewlyGenerated(secret);
      setSecretMsg({ type: 'success', text: 'New secret generated. Copy it now — it will not be shown again.' });
    } catch (err) {
      setSecretMsg({ type: 'error', text: err.response?.data?.error || 'Failed to generate secret' });
    } finally {
      setSecretLoading(false);
    }
  }

  async function handleClearSecret() {
    setSecretLoading(true);
    setSecretMsg(null);
    try {
      await authApi.deleteWorkerSecret();
      setSecretConfigured(false);
      setNewlyGenerated(null);
      setConfirmClear(false);
      setSecretMsg({ type: 'success', text: 'Worker secret removed. Workers can now register without a secret.' });
    } catch (err) {
      setSecretMsg({ type: 'error', text: err.response?.data?.error || 'Failed to remove secret' });
    } finally {
      setSecretLoading(false);
    }
  }

  function copySecret() {
    if (!newlyGenerated) return;
    navigator.clipboard.writeText(newlyGenerated).then(() => {
      setSecretMsg({ type: 'success', text: 'Copied to clipboard.' });
      setTimeout(() => setSecretMsg(null), 2000);
    });
  }

  if (authEnabled === null) return <div className="p-6"><p className="text-text-muted text-sm">Loading…</p></div>;

  return (
    <div className="p-6 max-w-2xl space-y-5">
      <div>
        <h1 className="text-xl font-bold text-text-primary">Security</h1>
        <p className="text-text-secondary text-sm mt-0.5">Manage authentication and access controls</p>
      </div>

      {/* Auth toggle */}
      <Section
        title="Require Authentication"
        description="When enabled, a username and password are required to access the app. Disable only on trusted private networks."
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Shield size={18} className={authEnabled ? 'text-green-400' : 'text-text-muted'} />
            <div>
              <p className="text-text-primary text-sm font-medium">
                Authentication is <span className={authEnabled ? 'text-green-400' : 'text-amber-400'}>{authEnabled ? 'enabled' : 'disabled'}</span>
              </p>
              <p className="text-text-muted text-xs mt-0.5">
                {authEnabled ? 'Login is required to access the app.' : 'Anyone with network access can use the app without logging in.'}
              </p>
            </div>
          </div>
          <button
            onClick={() => handleToggleAuth(!authEnabled)}
            disabled={toggleLoading}
            className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none disabled:opacity-60 ${authEnabled ? 'bg-indigo-600' : 'bg-surface-600'}`}
          >
            <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${authEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
          </button>
        </div>

        {/* Confirmation step before disabling */}
        {confirmDisable && (
          <div className="mt-4 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
            <p className="text-amber-300 text-sm font-medium mb-2">Disable authentication?</p>
            <p className="text-amber-200/70 text-xs mb-3">Anyone who can reach this server on your network will be able to access and control your media library without logging in.</p>
            <div className="flex gap-2">
              <button
                onClick={() => handleToggleAuth(false)}
                disabled={toggleLoading}
                className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-medium rounded-lg transition-colors"
              >
                Yes, disable authentication
              </button>
              <button
                onClick={() => setConfirmDisable(false)}
                className="px-3 py-1.5 bg-surface-700 text-text-muted text-xs rounded-lg transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {!authEnabled && !confirmDisable && (
          <div className="mt-4 flex items-start gap-2 px-3 py-2.5 bg-amber-500/10 border border-amber-500/25 rounded-lg">
            <AlertTriangle size={14} className="text-amber-400 flex-shrink-0 mt-0.5" />
            <p className="text-amber-300 text-xs">Authentication is off. Do not expose this app to the internet without enabling it.</p>
          </div>
        )}
        {toggleMsg && <div className="mt-3"><Toast message={toggleMsg.text} type={toggleMsg.type} /></div>}
      </Section>

      {/* Worker secret */}
      <Section
        title="Worker Secret"
        description="A shared secret that remote worker nodes must present when registering. Once generated it is shown exactly once — store it securely."
      >
        {newlyGenerated ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="flex-1 bg-surface-700 border border-amber-500/40 rounded-lg px-3 py-2.5 font-mono text-sm text-text-primary overflow-hidden break-all">
                {newlyGenerated}
              </div>
              <button onClick={copySecret} title="Copy" className="p-2.5 bg-surface-700 border border-border rounded-lg text-text-muted hover:text-text-primary transition-colors">
                <Copy size={15} />
              </button>
            </div>
            <p className="text-amber-400 text-xs flex items-center gap-1.5">
              <AlertTriangle size={12} /> Copy this now — it will not be shown again.
            </p>
            <p className="text-text-muted text-xs">Paste it into <strong className="text-text-secondary">Worker Secret</strong> in the worker's config UI, then save.</p>
          </div>
        ) : secretConfigured ? (
          <div className="flex items-center gap-2 px-3 py-2.5 bg-green-500/10 border border-green-500/25 rounded-lg">
            <CheckCircle2 size={14} className="text-green-400 flex-shrink-0" />
            <p className="text-text-muted text-xs">A worker secret is configured. Regenerate to get a new one.</p>
          </div>
        ) : (
          <div className="flex items-center gap-2 px-3 py-2.5 bg-surface-700 border border-border rounded-lg">
            <AlertTriangle size={14} className="text-amber-400 flex-shrink-0" />
            <p className="text-text-muted text-xs">No worker secret set — any device on the network can register as a worker.</p>
          </div>
        )}

        <div className="flex items-center gap-2 mt-4">
          <button
            onClick={handleRegenerateSecret}
            disabled={secretLoading}
            className="flex items-center gap-2 px-3 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-medium rounded-lg transition-colors"
          >
            {secretLoading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            {secretConfigured ? 'Regenerate' : 'Generate secret'}
          </button>

          {secretConfigured && !confirmClear && (
            <button onClick={() => setConfirmClear(true)} className="flex items-center gap-2 px-3 py-2 bg-surface-700 hover:bg-red-500/10 border border-border hover:border-red-500/30 text-text-muted hover:text-red-400 text-xs font-medium rounded-lg transition-colors">
              <Trash2 size={13} />
              Remove secret
            </button>
          )}
          {confirmClear && (
            <div className="flex items-center gap-2">
              <span className="text-amber-400 text-xs">Workers will be able to connect without auth. Confirm?</span>
              <button onClick={handleClearSecret} disabled={secretLoading} className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white text-xs rounded-lg transition-colors">Yes, remove</button>
              <button onClick={() => setConfirmClear(false)} className="px-3 py-1.5 bg-surface-700 text-text-muted text-xs rounded-lg transition-colors">Cancel</button>
            </div>
          )}
        </div>

        {secretMsg && <div className="mt-3"><Toast message={secretMsg.text} type={secretMsg.type} /></div>}
      </Section>

      {/* Change username */}
      <Section
        title="Change Username"
        description={`Currently signed in as "${user?.username || 'admin'}".`}
      >
        <form onSubmit={handleChangeUsername} className="space-y-4">
          <div>
            <label className="block text-text-secondary text-xs mb-1.5">New username</label>
            <input
              type="text" autoComplete="username" value={newUsername}
              onChange={e => setNewUsername(e.target.value)}
              placeholder={user?.username || 'admin'}
              className="w-full bg-surface-700 border border-border rounded-lg px-3 py-2.5 text-text-primary text-sm focus:outline-none focus:border-indigo-500 transition-colors"
              required minLength={2}
            />
            <p className="text-text-muted text-xs mt-1">Letters, numbers, _ . - only</p>
          </div>
          <div>
            <label className="block text-text-secondary text-xs mb-1.5">Confirm with your password</label>
            <input
              type="password" autoComplete="current-password" value={unPassword}
              onChange={e => setUnPassword(e.target.value)}
              className="w-full bg-surface-700 border border-border rounded-lg px-3 py-2.5 text-text-primary text-sm focus:outline-none focus:border-indigo-500 transition-colors"
              required
            />
          </div>
          {unMsg && <Toast message={unMsg.text} type={unMsg.type} />}
          <button type="submit" disabled={unLoading}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors">
            {unLoading ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
            Update username
          </button>
        </form>
      </Section>

      {/* Change password */}
      <Section
        title="Change Password"
        description={`Change the password for the "${user?.username || 'admin'}" account.`}
      >
        <form onSubmit={handleChangePassword} className="space-y-4">
          <div>
            <label className="block text-text-secondary text-xs mb-1.5">Current password</label>
            <input type="password" autoComplete="current-password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)}
              className="w-full bg-surface-700 border border-border rounded-lg px-3 py-2.5 text-text-primary text-sm focus:outline-none focus:border-indigo-500 transition-colors" required />
          </div>
          <div>
            <label className="block text-text-secondary text-xs mb-1.5">New password</label>
            <input type="password" autoComplete="new-password" value={newPassword} onChange={e => setNewPassword(e.target.value)}
              className="w-full bg-surface-700 border border-border rounded-lg px-3 py-2.5 text-text-primary text-sm focus:outline-none focus:border-indigo-500 transition-colors" required minLength={8} />
            <p className="text-text-muted text-xs mt-1">Minimum 8 characters</p>
          </div>
          <div>
            <label className="block text-text-secondary text-xs mb-1.5">Confirm new password</label>
            <input type="password" autoComplete="new-password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)}
              className="w-full bg-surface-700 border border-border rounded-lg px-3 py-2.5 text-text-primary text-sm focus:outline-none focus:border-indigo-500 transition-colors" required />
          </div>
          {pwMsg && <Toast message={pwMsg.text} type={pwMsg.type} />}
          <button type="submit" disabled={pwLoading}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors">
            {pwLoading ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
            Update password
          </button>
        </form>
      </Section>
    </div>
  );
}

import { createContext, useContext, useState, useEffect } from 'react';
import { auth as authApi } from '../lib/api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser]                       = useState(null);
  const [loading, setLoading]                 = useState(true);
  const [mustChangePassword, setMustChange]   = useState(false);

  useEffect(() => {
    // Always call /auth/me — if auth is disabled server returns a user without a token.
    // If auth is enabled and token is missing/invalid, this returns 401 and we clear state.
    authApi.me()
      .then(({ user }) => {
        setUser(user);
        setMustChange(!!user.must_change_password);
      })
      .catch(() => {
        localStorage.removeItem('mm_token');
        setUser(null);
        setMustChange(false);
      })
      .finally(() => setLoading(false));
  }, []);

  const login = async (username, password) => {
    const { token, user } = await authApi.login(username, password);
    localStorage.setItem('mm_token', token);
    setUser(user);
    setMustChange(!!user.must_change_password);
    return user;
  };

  // First run: create the admin account and sign straight in.
  const setup = async (username, password) => {
    const { token, user } = await authApi.setup(username, password);
    localStorage.setItem('mm_token', token);
    setUser(user);
    setMustChange(false);
    return user;
  };

  const logout = () => {
    localStorage.removeItem('mm_token');
    setUser(null);
    setMustChange(false);
  };

  const clearMustChange = () => setMustChange(false);

  const updateUser = (partial) => setUser(u => ({ ...u, ...partial }));

  return (
    <AuthContext.Provider value={{ user, loading, login, setup, logout, mustChangePassword, clearMustChange, updateUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

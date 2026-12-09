import React, { createContext, useContext, useEffect, useState } from 'react';
import type { User } from '@shared/types';
import {
  apiRequest,
  detectPlatform,
  loadStoredAuthToken,
  setAuthToken,
  setUnauthorizedHandler,
} from '../api/client.ts';
import { idbGet, idbSet } from '../offline/db.ts';

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<string | null>;
  register: (email: string, password: string, displayName: string, isYouthAccount?: boolean) => Promise<string | null>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

function currentDeviceLabel(): string {
  const plat = detectPlatform();
  const label = plat === 'windows' ? 'Windows Desktop' : plat === 'android' ? 'Android App' : 'Web / PWA';
  return `${label} (${navigator.userAgent.slice(0, 60)})`;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = async () => {
    try {
      await loadStoredAuthToken();
      const res = await apiRequest<{ user: User }>('/api/auth/me');
      if (res.success && res.data?.user) {
        setUser(res.data.user);
        await idbSet('cachedUser', res.data.user);
      } else {
        setUser(null);
      }
    } catch {
      if (!navigator.onLine) {
        const cached = await idbGet<User>('cachedUser');
        if (cached) setUser(cached);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
    });
    void refreshUser();
  }, []);

  const login = async (email: string, password: string): Promise<string | null> => {
    const res = await apiRequest<{ user: User; token?: string }>('/api/auth/login', {
      method: 'POST',
      body: { email, password, deviceLabel: currentDeviceLabel() },
    });
    if (res.success && res.data?.user) {
      if (res.data.token) await setAuthToken(res.data.token);
      setUser(res.data.user);
      await idbSet('cachedUser', res.data.user);
      return null;
    }
    return res.message || 'Sign in failed.';
  };

  const register = async (
    email: string,
    password: string,
    displayName: string,
    isYouthAccount = false
  ): Promise<string | null> => {
    const res = await apiRequest<{ user: User; token?: string }>('/api/auth/register', {
      method: 'POST',
      body: { email, password, displayName, isYouthAccount, deviceLabel: currentDeviceLabel() },
    });
    if (res.success && res.data?.user) {
      if (res.data.token) await setAuthToken(res.data.token);
      setUser(res.data.user);
      await idbSet('cachedUser', res.data.user);
      return null;
    }
    return res.message || 'Registration failed.';
  };

  const logout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore offline logout error
    }
    await setAuthToken(null);
    await idbSet('cachedUser', null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

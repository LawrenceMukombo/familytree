import React, { useEffect, useState } from 'react';
import { en } from '@shared/i18n/en';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest, getServerUrl, setServerUrl } from '../api/client.ts';

export function AuthScreen() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [isYouth, setIsYouth] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showServerCfg, setShowServerCfg] = useState(false);
  const [serverUrl, setServerUrlState] = useState(() => getServerUrl());

  // Pre-join invitation preview if URL contains ?invite=<token>
  const [invitePreview, setInvitePreview] = useState<{ treeName: string; role: string; expiresAt: string } | null>(null);
  const inviteToken = new URLSearchParams(window.location.search).get('invite');

  useEffect(() => {
    if (!inviteToken) return;
    void apiRequest<{ treeName: string; role: string; expiresAt: string }>(
      `/api/trees/invitations/preview/${encodeURIComponent(inviteToken)}`
    ).then((res) => {
      if (res.success && res.data) setInvitePreview(res.data);
    });
  }, [inviteToken]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const err =
        mode === 'login'
          ? await login(email, password)
          : await register(email, password, displayName, isYouth);
      if (err) {
        setError(err);
      } else if (inviteToken) {
        await apiRequest(`/api/trees/invitations/accept/${encodeURIComponent(inviteToken)}`, { method: 'POST' });
        window.history.replaceState({}, '', '/');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="auth-page" id="main-content">
      <section className="card auth-card" aria-labelledby="auth-heading">
        <div className="brand-header" style={{ marginBottom: 16 }}>
          <div className="brand-mark" aria-hidden="true">KW</div>
          <div>
            <div className="brand-title">{en.appName}</div>
            <div className="brand-sub">{en.appTagline}</div>
          </div>
        </div>

        {invitePreview && (
          <div className="banner banner-success" role="status">
            <strong>Family Tree Invitation</strong>
            <div>
              You were invited to join <strong>{invitePreview.treeName}</strong> with{' '}
              <strong>{invitePreview.role}</strong> access. Sign in or create an account below to accept.
            </div>
          </div>
        )}

        <h1 id="auth-heading" style={{ fontSize: '1.25rem', margin: '0 0 12px 0' }}>
          {mode === 'login' ? 'Sign in to your family tree' : 'Create your private account'}
        </h1>

        {error && (
          <div className="banner banner-error" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {mode === 'register' && (
            <div className="field-group">
              <label htmlFor="auth-name">Your display name</label>
              <input
                id="auth-name"
                className="input"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Amara Okafor"
                autoComplete="name"
              />
            </div>
          )}

          <div className="field-group">
            <label htmlFor="auth-email">Email address</label>
            <input
              id="auth-email"
              className="input"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@family.example"
              autoComplete="email"
            />
          </div>

          <div className="field-group">
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              className="input"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </div>

          {mode === 'register' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, fontSize: '0.9rem' }}>
              <input type="checkbox" checked={isYouth} onChange={(e) => setIsYouth(e.target.checked)} />
              This is a Child / Youth account (age-appropriate view, guardian-controlled visibility)
            </label>
          )}

          <button className="btn btn-primary" type="submit" disabled={submitting} style={{ width: '100%' }}>
            {submitting ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        <div style={{ marginTop: 14, textAlign: 'center', fontSize: '0.9rem' }}>
          {mode === 'login' ? (
            <button type="button" className="btn btn-sm" onClick={() => { setMode('register'); setError(null); }}>
              New here? Create an account
            </button>
          ) : (
            <button type="button" className="btn btn-sm" onClick={() => { setMode('login'); setError(null); }}>
              Already have an account? Sign in
            </button>
          )}
        </div>

        <p className="help-text" style={{ marginTop: 16, marginBottom: 0 }}>
          Private by default: family trees are never indexed by search engines, and living relatives remain private to invited members.
        </p>

        <div style={{ marginTop: 12, textAlign: 'center' }}>
          <button type="button" className="btn btn-sm" onClick={() => setShowServerCfg((v) => !v)}>
            {showServerCfg ? 'Hide Sync Server Settings' : 'Link Windows / Android to Sync Server'}
          </button>
        </div>
        {showServerCfg && (
          <div className="field-group" style={{ marginTop: 10 }}>
            <label htmlFor="auth-srv">Sync Server URL</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                id="auth-srv"
                className="input"
                value={serverUrl}
                onChange={(e) => setServerUrlState(e.target.value)}
                placeholder="http://192.168.x.x:3000 or https://your-server"
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  setServerUrl(serverUrl);
                  setShowServerCfg(false);
                }}
              >
                Save
              </button>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}

'use client';

import { useState } from 'react';

/** Owner key form for /fitting-insights. On success the page reloads with the
 *  owner cookie set. */
export default function OwnerSignIn() {
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/owner/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      });
      if (res.ok) {
        window.location.reload();
        return;
      }
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? 'Sign-in failed.');
    } catch {
      setError('Sign-in failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ maxWidth: 420 }}>
      <label className="form-label" htmlFor="owner-key">Owner key</label>
      <input
        id="owner-key"
        className="form-input"
        type="password"
        autoComplete="current-password"
        value={key}
        onChange={(e) => setKey(e.target.value)}
      />
      {error && <div className="contrib-error" role="alert">{error}</div>}
      <button type="submit" className="btn btn-primary" disabled={busy || key.length === 0} style={{ marginTop: 10 }}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}

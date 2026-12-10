'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useState } from 'react';
import { signInWithHandle } from '../lib/client-api';

/**
 * Handle + password sign-in. An unknown handle creates the account with that
 * password; a known handle must match it.
 */
export default function LoginScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next') || '/';
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const ok = await signInWithHandle(handle, password);
      if (!ok) {
        setError('That handle and password do not match. New here? Signing in creates the account.');
        return;
      }
      router.push(next);
      router.refresh();
    } catch {
      setError('Could not sign in. Is the server running?');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main
      style={{
        minHeight: '100dvh',
        backgroundColor: 'var(--fb-bg)',
        backgroundImage: [
          'radial-gradient(60% 45% at 15% 10%, rgba(216, 246, 90, 0.12) 0%, transparent 65%)',
          'radial-gradient(55% 45% at 88% 14%, rgba(255, 194, 0, 0.10) 0%, transparent 65%)',
          'radial-gradient(60% 45% at 50% 95%, rgba(218, 149, 255, 0.10) 0%, transparent 65%)',
          'var(--fb-grid)',
        ].join(', '),
        backgroundSize: '100% 100%, 100% 100%, 100% 100%, 32px 32px',
        color: 'var(--fb-ink-pure)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        padding: '24px 16px',
        boxSizing: 'border-box',
      }}
    >
      <div className="fb-auth-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            aria-hidden="true"
            style={{
              display: 'grid',
              placeItems: 'center',
              width: 34,
              height: 34,
              borderRadius: '7px 7px 13px 7px',
              background: 'linear-gradient(135deg, var(--fb-accent), var(--fb-amber))',
              color: 'var(--fb-dark)',
              font: '900 20px/1 var(--fb-mono)',
            }}
          >
            F
          </span>
          <span style={{ fontSize: 26, fontWeight: 850, letterSpacing: '-0.05em', color: 'var(--fb-ink)' }}>
            FlickBit
          </span>
        </div>

        <p style={{ color: 'var(--fb-muted)', marginTop: 10, marginBottom: 0, fontSize: 14, lineHeight: '21px' }}>
          Scroll. Play. Remix. Pick a handle to like, comment, follow creators and publish your own games.
        </p>

        <form onSubmit={submit} style={{ marginTop: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label htmlFor="handle" style={{ fontSize: 12, fontWeight: 650, color: 'var(--fb-muted)' }}>
            Your handle
          </label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ color: 'var(--fb-amber)', fontSize: 18, fontWeight: 700, fontFamily: 'var(--fb-mono)' }}>@</span>
            <input
              id="handle"
              name="handle"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="pixelpanda"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              style={{
                flex: 1,
                minHeight: 46,
                borderRadius: 10,
                border: '1px solid var(--fb-line)',
                background: 'var(--fb-bg)',
                color: 'var(--fb-ink-pure)',
                fontSize: 16,
                padding: '0 14px',
                outline: 'none',
              }}
            />
          </div>

          <label htmlFor="password" style={{ fontSize: 12, fontWeight: 650, color: 'var(--fb-muted)', marginTop: 4 }}>
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            placeholder="at least 6 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={{
              minHeight: 46,
              borderRadius: 10,
              border: '1px solid var(--fb-line)',
              background: 'var(--fb-bg)',
              color: 'var(--fb-ink-pure)',
              fontSize: 16,
              padding: '0 14px',
              outline: 'none',
            }}
          />

          <p style={{ fontSize: 12, color: 'var(--fb-muted)', lineHeight: '18px', margin: 0 }}>
            A new handle creates an account with this password. Handles are public, passwords are not.
          </p>

          <button
            type="submit"
            disabled={busy || handle.trim().length < 3 || password.length < 6}
            className="fb-primary"
            style={{ marginTop: 4, borderRadius: 10, fontSize: 16 }}
          >
            {busy ? 'Signing in…' : 'Continue'}
          </button>

          {error ? <div style={{ color: 'var(--fb-danger)', fontSize: 13 }}>{error}</div> : null}
        </form>

        <Link
          href="/"
          style={{
            display: 'inline-block',
            marginTop: 18,
            color: 'var(--fb-cream)',
            fontSize: 13,
            textDecoration: 'none',
          }}
        >
          Browse without an account →
        </Link>
      </div>
    </main>
  );
}

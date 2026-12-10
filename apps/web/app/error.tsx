'use client';

import { useEffect } from 'react';

/**
 * Route error boundary. A crash must always leave a way out.
 */
export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[app] render error:', error.message, error.digest ?? '');
  }, [error]);

  return (
    <main
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
        backgroundColor: 'var(--fb-bg)',
        backgroundImage: 'radial-gradient(65% 50% at 50% 0%, rgba(255, 194, 0, 0.10) 0%, transparent 65%), var(--fb-grid)',
        backgroundSize: '100% 100%, 32px 32px',
        color: 'var(--fb-ink-pure)',
        textAlign: 'center',
      }}
    >
      <div className="fb-auth-card" style={{ maxWidth: 420 }}>
        <div style={{ fontSize: 38, marginBottom: 10 }}>🛠️</div>
        <h1 style={{ fontSize: 21, fontWeight: 800, margin: 0, color: 'var(--fb-ink)' }}>Something broke on our side</h1>
        <p style={{ color: 'var(--fb-muted)', fontSize: 14, marginTop: 8, lineHeight: '20px' }}>
          This screen hit an unexpected error. Reloading usually fixes it.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center', marginTop: 20 }}>
          <button type="button" onClick={reset} className="fb-primary" style={{ padding: '0 22px', fontSize: 14 }}>
            Try again
          </button>
          <a href="/" className="fb-quiet-button" style={{ minHeight: 44, padding: '0 18px', fontSize: 14 }}>
            Back to the feed
          </a>
        </div>
      </div>
    </main>
  );
}

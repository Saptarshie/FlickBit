'use client';

/**
 * Last-resort boundary: React only reaches this when the ROOT layout throws,
 * which the regular `error.tsx` cannot catch (it renders inside that layout).
 * It must therefore supply its own <html> and <body>.
 *
 * Kept dependency-free on purpose — no theme provider, no fonts, no store.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#10120f',
          color: '#fbf9ce',
          fontFamily: "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
          padding: '24px',
        }}
      >
        <div style={{ maxWidth: 380, textAlign: 'center' }}>
          <p style={{ fontSize: 15, fontWeight: 700, margin: '0 0 6px' }}>FlickBit could not start</p>
          <p style={{ fontSize: 13, color: '#9eb08d', margin: '0 0 16px', lineHeight: 1.5 }}>
            Something failed while loading the app itself. Reloading usually fixes it.
          </p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
            <button
              type="button"
              onClick={reset}
              style={{
                background: '#d8f65a',
                color: '#14170c',
                border: 0,
                borderRadius: 10,
                padding: '10px 16px',
                fontSize: 13,
                fontWeight: 700,
              }}
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => {
                window.location.href = '/';
              }}
              style={{
                background: '#20241b',
                color: '#f7f5e8',
                border: '1px solid #33392b',
                borderRadius: 10,
                padding: '10px 16px',
                fontSize: 13,
              }}
            >
              Reload the feed
            </button>
          </div>
          {error.digest ? (
            <p style={{ marginTop: 14, fontSize: 11, color: '#525252' }}>Reference: {error.digest}</p>
          ) : null}
        </div>
      </body>
    </html>
  );
}

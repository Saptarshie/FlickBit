import Link from 'next/link';

/** App-wide 404: never leave the user on Next's unstyled stock page. */
export default function NotFound() {
  return (
    <main
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
        backgroundColor: 'var(--fb-bg)',
        backgroundImage: 'radial-gradient(65% 50% at 50% 0%, rgba(216, 246, 90, 0.10) 0%, transparent 65%), var(--fb-grid)',
        backgroundSize: '100% 100%, 32px 32px',
        color: 'var(--fb-ink-pure)',
        textAlign: 'center',
      }}
    >
      <div className="fb-auth-card" style={{ maxWidth: 420 }}>
        <div style={{ fontSize: 38, marginBottom: 10 }}>🎮</div>
        <h1 style={{ fontSize: 21, fontWeight: 800, margin: 0, color: 'var(--fb-ink)' }}>This page slid away</h1>
        <p style={{ color: 'var(--fb-muted)', fontSize: 14, marginTop: 8, lineHeight: '20px' }}>
          The game or profile you were looking for does not exist any more.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center', marginTop: 20 }}>
          <Link href="/" className="fb-primary" style={{ padding: '0 20px', fontSize: 14 }}>
            Back to the feed
          </Link>
          <Link href="/explore" className="fb-quiet-button" style={{ minHeight: 44, padding: '0 18px', fontSize: 14 }}>
            Explore games
          </Link>
        </div>
      </div>
    </main>
  );
}

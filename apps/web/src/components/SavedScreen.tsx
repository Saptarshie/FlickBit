'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { api, RequestError, type MiniGame } from '../lib/client-api';
import GameGrid from './GameGrid';

/** "Saved" tab: the viewer's bookmarked games. */
export default function SavedScreen() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['saved'],
    queryFn: () => api.get<{ games: MiniGame[] }>('/api/me/saved'),
    retry: false,
  });

  if (isLoading) {
    return <div className="fb-page-wrap" style={{ color: 'var(--fb-muted)', fontSize: 14 }}>Loading saved games…</div>;
  }

  if (isError && error instanceof RequestError && error.status === 401) {
    return (
      <div className="fb-narrow-wrap" style={{ paddingTop: 40, textAlign: 'center' }}>
        <div style={{ padding: 28, borderRadius: 16, background: 'var(--fb-surface)', border: '1px solid var(--fb-line)' }}>
          <div style={{ fontSize: 17, fontWeight: 750, color: 'var(--fb-ink-pure)' }}>Sign in to save games</div>
          <div style={{ color: 'var(--fb-muted)', fontSize: 14, marginTop: 6 }}>Your saves live with your account.</div>
          <Link
            href="/login?next=/saved"
            className="fb-primary"
            style={{ marginTop: 16, padding: '0 22px', fontSize: 14 }}
          >
            Sign in
          </Link>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="fb-page-wrap">
        <button type="button" onClick={() => refetch()} className="fb-quiet-button">
          Could not load saves — retry
        </button>
      </div>
    );
  }

  return (
    <div className="fb-page-wrap">
      <GameGrid games={data?.games ?? []} emptyMessage="Nothing saved yet. Tap the bookmark on a game." />
    </div>
  );
}

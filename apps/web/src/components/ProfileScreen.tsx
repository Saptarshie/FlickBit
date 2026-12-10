'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { BottomNav, TopBar, chromeBottom, chromeTop } from './AppNav';
import { PosterArt } from './GameGrid';
import { paletteFor } from '../lib/palette';

type ProfileGame = {
  id: string;
  title: string;
  description: string;
  tags: string[];
  counts: { likes: number; saves: number; comments: number; plays: number; remixes: number };
  artifactUrl: string | null;
  posterUrl: string | null;
  forkedFrom: { id: string; title: string } | null;
};

type ProfileData = {
  user: { id: string; handle: string; displayName: string | null; avatarUrl: string | null; bio: string | null };
  counts: { followers: number; following: number; games: number };
  viewer: { following: boolean; isSelf: boolean };
  games: ProfileGame[];
};

async function fetchProfile(handle: string): Promise<ProfileData> {
  const res = await fetch(`/api/users/${encodeURIComponent(handle)}`);
  // Parse only after the status is known: a proxy error page is HTML, and
  // `res.json()` on it threw "Unexpected token '<'" at the user.
  if (res.status === 404) throw new ProfileError('not_found', 'No such creator.');
  if (!res.ok) throw new ProfileError('unavailable', 'Couldn’t load this profile.');
  const body = (await res.json()) as { data?: ProfileData; error?: { message?: string } };
  if (!body.data) throw new ProfileError('unavailable', body.error?.message ?? 'Couldn’t load this profile.');
  return body.data;
}

class ProfileError extends Error {
  constructor(public code: 'not_found' | 'unavailable', message: string) {
    super(message);
  }
}

/** Responsive creator profile: cabinet hero header, follow/studio CTAs, multi-column game grid. */
export function ProfileScreen({ handle }: { handle: string }) {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['profile', handle],
    queryFn: () => fetchProfile(handle),
    retry: (count, err) => !(err instanceof ProfileError && err.code === 'not_found') && count < 2,
  });
  const [following, setFollowing] = useState<boolean | null>(null);
  const [followBusy, setFollowBusy] = useState(false);
  const [deletingGame, setDeletingGame] = useState<string | null>(null);
  const [deletionError, setDeletionError] = useState<string | null>(null);

  const isFollowing = following ?? data?.viewer.following ?? false;

  async function removeGame(game: ProfileGame) {
    if (!data?.viewer.isSelf || deletingGame || !window.confirm(`Delete the post “${game.title}”? Its Studio chat will be kept.`)) return;
    setDeletingGame(game.id);
    setDeletionError(null);
    try {
      const res = await fetch(`/api/games/${game.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('delete failed');
      queryClient.setQueryData<ProfileData>(['profile', handle], (prev) => prev ? ({ ...prev,
        games: prev.games.filter((item) => item.id !== game.id), counts: { ...prev.counts, games: Math.max(0, prev.counts.games - 1) } }) : prev);
      void queryClient.invalidateQueries({ queryKey: ['profile', handle] });
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      void queryClient.invalidateQueries({ queryKey: ['saved'] });
    } catch {
      setDeletionError('Could not delete that game. Try again.');
    } finally { setDeletingGame(null); }
  }

  const toggleFollow = async () => {
    if (!data || followBusy) return;
    setFollowBusy(true);
    const next = !isFollowing;
    setFollowing(next);
    try {
      const res = await fetch(`/api/users/${data.user.id}/follow`, { method: next ? 'POST' : 'DELETE' });
      if (!res.ok) throw new Error('follow failed');
    } catch {
      setFollowing(!next);
    } finally {
      setFollowBusy(false);
    }
  };

  const shellStyle: CSSProperties = {
    minHeight: '100dvh',
    background: 'var(--fb-bg)',
    color: 'var(--fb-ink-pure)',
    paddingTop: `calc(${chromeTop}px + env(safe-area-inset-top, 0px) + 12px)`,
    paddingBottom: `calc(${chromeBottom}px + env(safe-area-inset-bottom, 0px) + 16px)`,
    boxSizing: 'border-box',
  };

  if (isLoading) {
    return (
      <div className="fb-content-shell" style={shellStyle}>
        <TopBar title={`@${handle}`} />
        <div className="fb-page-wrap">
          <div style={{ width: 240, height: 22, borderRadius: 6, background: 'var(--fb-raised)' }} />
          <div style={{ width: 320, height: 16, borderRadius: 6, background: 'var(--fb-surface)', marginTop: 10 }} />
        </div>
        <BottomNav />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="fb-content-shell" style={shellStyle}>
        <TopBar title={`@${handle}`} />
        <main style={{ minHeight: '70dvh', display: 'grid', placeItems: 'center', padding: 24 }}>
          <div style={{ textAlign: 'center', maxWidth: 360 }}>
            <div style={{ fontSize: 18, fontWeight: 750 }}>
              {(error as ProfileError | null)?.code === 'not_found' ? 'Profile not found' : 'Couldn’t load this profile'}
            </div>
            <p style={{ marginTop: 6, fontSize: 14, color: 'var(--fb-muted)' }}>
              {(error as ProfileError | null)?.code === 'not_found'
                ? 'That creator does not exist — the link may be old.'
                : 'Check your connection and try again.'}
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              className="fb-primary"
              style={{ marginTop: 16, minWidth: 120, padding: '0 22px', fontSize: 15 }}
            >
              Retry
            </button>
          </div>
        </main>
        <BottomNav />
      </div>
    );
  }

  const avatarTheme = paletteFor(data.user.handle);

  return (
    <div className="fb-content-shell" style={shellStyle}>
      <TopBar title={`@${data.user.handle}`} />
      <main className="fb-page-wrap">
        <header className="fb-profile-hero">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <div
                style={{
                  width: 68,
                  height: 68,
                  borderRadius: 18,
                  background: avatarTheme.avatarBg,
                  color: avatarTheme.avatarInk,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 26,
                  fontWeight: 850,
                  flexShrink: 0,
                  boxShadow: `0 8px 24px -10px ${avatarTheme.glow}`,
                }}
                aria-hidden
              >
                {data.user.handle.slice(0, 1).toUpperCase()}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--fb-ink-pure)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {data.user.displayName ?? data.user.handle}
                </div>
                <div style={{ fontSize: 14, color: 'var(--fb-muted)' }}>@{data.user.handle}</div>
              </div>
            </div>

            {data.user.bio ? <p style={{ fontSize: 14, color: 'var(--fb-ink)', opacity: 0.9, margin: 0, lineHeight: 1.5, maxWidth: 560 }}>{data.user.bio}</p> : null}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {[
                ['games', data.counts.games],
                ['followers', data.counts.followers],
                ['following', data.counts.following],
              ].map(([label, n]) => (
                <div
                  key={String(label)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'baseline',
                    gap: 6,
                    padding: '6px 12px',
                    borderRadius: 10,
                    background: 'var(--fb-bg)',
                    border: '1px solid var(--fb-line)',
                  }}
                >
                  <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--fb-ink)', fontVariantNumeric: 'tabular-nums' }}>{n}</span>
                  <span style={{ fontSize: 12, color: 'var(--fb-muted)' }}>{label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="fb-profile-actions">
            {data.viewer.isSelf ? (
              <>
                <Link
                  href="/studio"
                  className="fb-primary"
                  style={{ padding: '0 20px', fontSize: 14, gap: 8 }}
                >
                  + Create a game
                </Link>
                <Link
                  href="/saved"
                  aria-label="Saved games"
                  className="fb-quiet-button"
                  style={{ minHeight: 44, padding: '0 14px', fontSize: 13 }}
                >
                  Saved
                </Link>
                <button
                  type="button"
                  onClick={async () => {
                    const { signOut } = await import('next-auth/react');
                    await signOut({ redirect: false });
                    window.location.href = '/';
                  }}
                  className="fb-quiet-button"
                  style={{ minHeight: 44, padding: '0 14px', fontSize: 13, color: 'var(--fb-muted)' }}
                >
                  Sign out
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={toggleFollow}
                disabled={followBusy}
                className={isFollowing ? 'fb-quiet-button' : 'fb-primary'}
                style={{ minHeight: 44, minWidth: 132, padding: '0 20px', fontSize: 14, opacity: followBusy ? 0.6 : 1 }}
              >
                {isFollowing ? '✓ Following' : '+ Follow'}
              </button>
            )}
          </div>
        </header>

        <div className="fb-kicker" style={{ marginBottom: 10 }}>
          Published games ({data.games.length})
        </div>

        {deletionError ? <p role="alert" style={{ color: 'var(--fb-danger)', fontSize: 13, marginBottom: 10 }}>{deletionError}</p> : null}

        {data.games.length === 0 ? (
          <div
            style={{
              textAlign: 'center',
              padding: '36px 16px',
              borderRadius: 14,
              border: '1px dashed var(--fb-line)',
              background: 'var(--fb-surface)',
              color: 'var(--fb-muted)',
              fontSize: 14,
            }}
          >
            No published games yet.
          </div>
        ) : (
          <section className="fb-game-grid">
            {data.games.map((game) => {
              const theme = paletteFor(game.id || game.title);
              return (
                <div
                  key={game.id}
                  className="fb-poster-card"
                  style={{ '--fb-card-accent': theme.borderHover } as CSSProperties}
                >
                  <Link
                    href={`/g/${game.id}`}
                    style={{ color: 'inherit', textDecoration: 'none', display: 'flex', flexDirection: 'column', flex: 1 }}
                  >
                    <PosterArt title={game.title} primaryTag={game.tags[0]} theme={theme} />

                    <div style={{ padding: '10px 12px 10px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div style={{ fontSize: 14, fontWeight: 750, color: 'var(--fb-ink-pure)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {game.title}
                      </div>
                      {game.forkedFrom ? (
                        <div style={{ fontSize: 11, color: 'var(--fb-orchid)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          ↻ remix of {game.forkedFrom.title}
                        </div>
                      ) : null}
                      <div style={{ display: 'flex', gap: 10, fontSize: 11, color: 'var(--fb-muted)', fontVariantNumeric: 'tabular-nums' }}>
                        <span><span style={{ color: 'var(--fb-pink)' }}>♥</span> {game.counts.likes}</span>
                        <span><span style={{ color: 'var(--fb-amber)' }}>▶</span> {game.counts.plays}</span>
                        <span><span style={{ color: 'var(--fb-orchid)' }}>↻</span> {game.counts.remixes}</span>
                      </div>
                    </div>
                  </Link>

                  {data.viewer.isSelf ? (
                    <div style={{ padding: '0 10px 10px' }}>
                      <button
                        type="button"
                        aria-label={`Delete game: ${game.title}`}
                        disabled={deletingGame !== null}
                        onClick={() => void removeGame(game)}
                        style={{
                          width: '100%',
                          minHeight: 38,
                          borderRadius: 8,
                          border: '1px solid rgba(255, 123, 138, 0.28)',
                          background: 'rgba(255, 123, 138, 0.08)',
                          color: '#ffb3bc',
                          fontSize: 12,
                          fontWeight: 650,
                          cursor: deletingGame ? 'default' : 'pointer',
                          opacity: deletingGame !== null ? 0.45 : 1,
                        }}
                      >
                        {deletingGame === game.id ? 'Deleting…' : 'Delete game'}
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </section>
        )}
      </main>
      <BottomNav />
    </div>
  );
}

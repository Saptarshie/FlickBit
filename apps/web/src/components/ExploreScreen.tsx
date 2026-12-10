'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { api, type MiniGame } from '../lib/client-api';
import { paletteFor } from '../lib/palette';
import GameGrid from './GameGrid';

type SearchResponse = {
  games: MiniGame[];
  creators: Array<{ id: string; handle: string; displayName: string | null }>;
  tags: Array<{ tag: string; count: number }>;
  q: string;
  tag: string;
};

type Props = {
  /** Fixed tag (from /t/[tag]); hides the search box hero copy. */
  initialTag?: string;
  initialQuery?: string;
};

/** Discovery: search games and creators, browse tags. */
export default function ExploreScreen({ initialTag = '', initialQuery = '' }: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [debounced, setDebounced] = useState(initialQuery);
  const [tag, setTag] = useState(initialTag);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(id);
  }, [query]);

  const { data, isLoading, isError, refetch } = useQuery<SearchResponse>({
    queryKey: ['search', debounced, tag],
    queryFn: () => {
      const params = new URLSearchParams();
      if (debounced) params.set('q', debounced);
      if (tag) params.set('tag', tag);
      return api.get<SearchResponse>(`/api/search?${params.toString()}`);
    },
    staleTime: 20_000,
  });

  const games = data?.games ?? [];
  const creators = data?.creators ?? [];
  const tags = data?.tags ?? [];

  return (
    <div className="fb-page-wrap">
      <div style={{ marginBottom: 18 }}>
        <div style={{ position: 'relative', maxWidth: 640 }}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--fb-muted)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search games, tags, creators"
            aria-label="Search"
            style={{
              width: '100%',
              minHeight: 46,
              borderRadius: 12,
              border: '1px solid var(--fb-line)',
              background: 'var(--fb-surface)',
              color: 'var(--fb-ink-pure)',
              fontSize: 15,
              padding: '0 16px 0 40px',
              boxSizing: 'border-box',
              outline: 'none',
            }}
          />
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, paddingTop: 12 }}>
          <button
            type="button"
            onClick={() => setTag('')}
            style={{
              flexShrink: 0,
              minHeight: 34,
              padding: '0 14px',
              borderRadius: 999,
              border: `1px solid ${tag === '' ? 'var(--fb-accent)' : 'var(--fb-line)'}`,
              background: tag === '' ? 'var(--fb-accent)' : 'var(--fb-surface)',
              color: tag === '' ? 'var(--fb-dark)' : 'var(--fb-ink-pure)',
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            All
          </button>
          {tags.map((t) => {
            const active = t.tag === tag;
            return (
              <button
                key={t.tag}
                type="button"
                onClick={() => setTag(active ? '' : t.tag)}
                style={{
                  flexShrink: 0,
                  minHeight: 34,
                  padding: '0 14px',
                  borderRadius: 999,
                  border: `1px solid ${active ? 'var(--fb-amber)' : 'var(--fb-line)'}`,
                  background: active ? 'var(--fb-amber)' : 'var(--fb-surface)',
                  color: active ? 'var(--fb-dark)' : 'var(--fb-ink-pure)',
                  fontSize: 13,
                  fontWeight: active ? 700 : 600,
                  cursor: 'pointer',
                }}
              >
                #{t.tag}
              </button>
            );
          })}
        </div>
      </div>

      {isLoading ? (
        <div style={{ color: 'var(--fb-muted)', fontSize: 14, padding: '8px 0' }}>Searching…</div>
      ) : isError ? (
        <div style={{ padding: '8px 0' }}>
          <button
            type="button"
            onClick={() => refetch()}
            className="fb-quiet-button"
          >
            Search failed — retry
          </button>
        </div>
      ) : (
        <>
          {creators.length > 0 ? (
            <section style={{ marginBottom: 22 }}>
              <div className="fb-kicker" style={{ marginBottom: 10 }}>Creators</div>
              <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 4, scrollbarWidth: 'none' }}>
                {creators.map((creator) => {
                  const theme = paletteFor(creator.handle);
                  return (
                    <Link
                      key={creator.id}
                      href={`/u/${creator.handle}`}
                      className="fb-creator-chip"
                      style={{ '--fb-card-accent': theme.borderHover } as CSSProperties}
                    >
                      <div
                        style={{
                          width: 44,
                          height: 44,
                          borderRadius: 999,
                          background: theme.avatarBg,
                          color: theme.avatarInk,
                          display: 'grid',
                          placeItems: 'center',
                          fontWeight: 800,
                          fontSize: 16,
                        }}
                      >
                        {creator.handle.slice(0, 1).toUpperCase()}
                      </div>
                      <div style={{ width: '100%', minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--fb-ink-pure)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {creator.displayName ?? `@${creator.handle}`}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--fb-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          @{creator.handle}
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          ) : null}

          <section>
            <div className="fb-kicker" style={{ marginBottom: 10 }}>
              {tag ? `#${tag}` : debounced ? `Results for “${debounced}”` : 'New games'}
            </div>
            <GameGrid games={games} emptyMessage="No games match yet. Try another tag." />
          </section>
        </>
      )}
    </div>
  );
}

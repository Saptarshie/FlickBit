'use client';

import type { CSSProperties } from 'react';
import Link from 'next/link';
import type { MiniGame } from '../lib/client-api';
import { paletteFor, type CardPalette } from '../lib/palette';

type Props = {
  games: MiniGame[];
  emptyMessage?: string;
};

function initials(text: string): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0]![0] ?? ''}${words[1]![0] ?? ''}`.toUpperCase();
  return text.slice(0, 2).toUpperCase();
}

/** Shared poster cover artwork using the unified four-palette arcade cabinet themes. */
export function PosterArt({ title, primaryTag, theme }: { title: string; primaryTag?: string; theme: CardPalette }) {
  return (
    <div
      style={{
        position: 'relative',
        aspectRatio: '4 / 5',
        display: 'grid',
        placeItems: 'center',
        backgroundImage: `${theme.posterBg}, var(--fb-grid)`,
        backgroundSize: '100% 100%, 24px 24px',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          position: 'absolute',
          top: 10,
          left: 10,
          right: 10,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
        }}
      >
        {primaryTag ? (
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              fontFamily: 'var(--fb-mono)',
              letterSpacing: '0.04em',
              padding: '3px 7px',
              borderRadius: 6,
              background: theme.badgeBg,
              color: theme.badgeInk,
              border: `1px solid ${theme.glow}`,
              maxWidth: '72%',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            #{primaryTag}
          </span>
        ) : <span />}
        <span
          aria-hidden="true"
          style={{
            width: 24,
            height: 24,
            borderRadius: 999,
            display: 'grid',
            placeItems: 'center',
            background: 'rgba(16, 18, 15, 0.72)',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            color: theme.accent,
            fontSize: 10,
          }}
        >
          ▶
        </span>
      </div>

      <div
        style={{
          width: 64,
          height: 64,
          borderRadius: 18,
          display: 'grid',
          placeItems: 'center',
          background: 'rgba(16, 18, 15, 0.55)',
          border: `1px solid ${theme.glow}`,
          boxShadow: `0 0 36px -6px ${theme.glow}`,
          fontSize: 22,
          fontWeight: 850,
          letterSpacing: 1,
          color: theme.accent,
        }}
      >
        {initials(title)}
      </div>
    </div>
  );
}

/** Responsive poster grid used by explore, saved and tag pages. */
export default function GameGrid({ games, emptyMessage = 'Nothing here yet.' }: Props) {
  if (games.length === 0) {
    return (
      <div
        style={{
          padding: '28px 16px',
          textAlign: 'center',
          borderRadius: 14,
          border: '1px dashed var(--fb-line)',
          background: 'var(--fb-surface)',
          color: 'var(--fb-muted)',
          fontSize: 14,
        }}
      >
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="fb-game-grid">
      {games.map((game) => {
        const theme = paletteFor(game.id || game.title);
        return (
          <Link
            key={game.id}
            href={`/g/${game.id}`}
            className="fb-poster-card"
            style={{ '--fb-card-accent': theme.borderHover } as CSSProperties}
          >
            <PosterArt title={game.title} primaryTag={game.tags[0]} theme={theme} />

            <div style={{ padding: '10px 12px 12px', display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div
                style={{
                  fontSize: 14,
                  fontWeight: 750,
                  color: 'var(--fb-ink-pure)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {game.title}
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: 'var(--fb-muted)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                @{game.creatorHandle}
              </div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  marginTop: 4,
                  fontSize: 11,
                  color: 'var(--fb-muted)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <span>
                  <span style={{ color: 'var(--fb-pink)' }}>♥</span> {game.counts.likes}
                </span>
                <span>
                  <span style={{ color: 'var(--fb-amber)' }}>▶</span> {game.counts.plays}
                </span>
              </div>
            </div>
          </Link>
        );
      })}
    </div>
  );
}

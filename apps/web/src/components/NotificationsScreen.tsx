'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { api, RequestError } from '../lib/client-api';
import { paletteFor } from '../lib/palette';

type NotificationRow = {
  id: string;
  type: string;
  actorId: string | null;
  gameId: string | null;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
};

const COPY: Record<string, string> = {
  like: 'liked your game',
  comment: 'commented on your game',
  follow: 'started following you',
  remix: 'remixed your game',
  system: 'sent you a message',
};

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

export default function NotificationsScreen() {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<{ items: NotificationRow[]; unread: number }>('/api/notifications'),
    retry: false,
  });

  const unread = data?.unread ?? 0;
  const marking = useRef(false);
  useEffect(() => {
    if (unread === 0 || marking.current) return;
    marking.current = true;
    void api
      .post('/api/notifications/read', { all: true })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ['notifications'] });
        void queryClient.invalidateQueries({ queryKey: ['me'] });
      })
      .catch(() => {
        void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      })
      .finally(() => {
        marking.current = false;
      });
  }, [unread, queryClient]);

  if (isLoading) return <div className="fb-narrow-wrap" style={{ color: 'var(--fb-muted)', fontSize: 14 }}>Loading…</div>;

  if (isError && error instanceof RequestError && error.status === 401) {
    return (
      <div className="fb-narrow-wrap" style={{ paddingTop: 40, textAlign: 'center' }}>
        <div style={{ padding: 28, borderRadius: 16, background: 'var(--fb-surface)', border: '1px solid var(--fb-line)' }}>
          <div style={{ fontSize: 17, fontWeight: 750, color: 'var(--fb-ink-pure)' }}>Sign in to see activity</div>
          <Link href="/login?next=/notifications" className="fb-primary" style={{ marginTop: 16, padding: '0 22px', fontSize: 14 }}>
            Sign in
          </Link>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="fb-narrow-wrap">
        <button type="button" onClick={() => refetch()} className="fb-quiet-button">
          Could not load notifications — retry
        </button>
      </div>
    );
  }

  const items = data?.items ?? [];

  if (items.length === 0) {
    return (
      <div className="fb-narrow-wrap">
        <div style={{ padding: '28px 16px', textAlign: 'center', borderRadius: 14, border: '1px dashed var(--fb-line)', background: 'var(--fb-surface)', color: 'var(--fb-muted)', fontSize: 14 }}>
          No activity yet. Likes, comments and new followers show up here.
        </div>
      </div>
    );
  }

  return (
    <div className="fb-narrow-wrap">
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, borderRadius: 14, overflow: 'hidden', border: '1px solid var(--fb-line)', background: 'var(--fb-surface)' }}>
        {items.map((n, index) => {
          const actor = typeof n.data?.actorHandle === 'string' ? n.data.actorHandle : null;
          const title = typeof n.data?.gameTitle === 'string' ? n.data.gameTitle : null;
          const theme = paletteFor(actor ?? 'FlickBit');
          return (
            <li
              key={n.id}
              style={{
                display: 'flex',
                gap: 12,
                alignItems: 'center',
                padding: '13px 16px',
                borderTop: index === 0 ? 'none' : '1px solid var(--fb-line)',
                background: n.readAt ? 'transparent' : 'rgba(216, 246, 90, 0.06)',
              }}
            >
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 999,
                  background: theme.avatarBg,
                  color: theme.avatarInk,
                  display: 'grid',
                  placeItems: 'center',
                  fontWeight: 800,
                  fontSize: 13,
                  flexShrink: 0,
                }}
              >
                {(actor ?? 'F').slice(0, 1).toUpperCase()}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 14, lineHeight: '19px', color: 'var(--fb-ink-pure)' }}>
                  {actor ? (
                    <Link href={`/u/${actor}`} style={{ color: 'var(--fb-ink)', fontWeight: 700, textDecoration: 'none' }}>
                      @{actor}
                    </Link>
                  ) : (
                    <span style={{ fontWeight: 700, color: 'var(--fb-accent)' }}>FlickBit</span>
                  )}{' '}
                  {COPY[n.type] ?? n.type}
                  {title ? <span style={{ color: 'var(--fb-muted)' }}> · {title}</span> : null}
                </div>
                <div style={{ fontSize: 11, color: 'var(--fb-muted)', marginTop: 2 }}>{timeAgo(n.createdAt)}</div>
              </div>
              {n.gameId ? (
                <Link href={`/g/${n.gameId}`} className="fb-quiet-button" style={{ flexShrink: 0 }}>
                  Open
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

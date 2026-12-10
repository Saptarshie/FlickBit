'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, RequestError } from '../lib/client-api';
import { paletteFor } from '../lib/palette';

type CommentJson = {
  id: string;
  body: string;
  likeCount: number;
  createdAt: string;
  user: { id: string; handle: string | null; avatarUrl: string | null };
  replies: CommentJson[];
};

type Props = {
  gameId: string;
  open: boolean;
  onClose: () => void;
  onCountChange?: (count: number) => void;
};

/** Bottom sheet with the comment thread for one game. */
export default function CommentsSheet({ gameId, open, onClose, onCountChange }: Props) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const [needsAuth, setNeedsAuth] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['comments', gameId],
    queryFn: () => api.get<{ comments: CommentJson[] }>(`/api/games/${gameId}/comments`),
    enabled: open,
  });

  const comments = data?.comments ?? [];
  const total = comments.reduce((n, c) => n + 1 + c.replies.length, 0);

  const focusTimer = useRef<number | null>(null);
  const [postError, setPostError] = useState<string | null>(null);

  useEffect(() => {
    // Only report a count once it is known: firing 0 while the query is in
    // flight overwrote the real badge, and a failed request left it at 0.
    if (open && data) onCountChange?.(total);
  }, [open, total, data, onCountChange]);

  useEffect(() => {
    if (!open) return;
    focusTimer.current = window.setTimeout(() => {
      // Closed again within the delay: focusing now would pop the keyboard over
      // the feed for an input nobody can see.
      if (inputRef.current?.isConnected) inputRef.current.focus();
    }, 250);
    return () => {
      if (focusTimer.current) window.clearTimeout(focusTimer.current);
      focusTimer.current = null;
    };
  }, [open]);

  // Escape closes the sheet (it used to exit play mode instead).
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const post = useMutation({
    mutationFn: (body: string) => api.post(`/api/games/${gameId}/comments`, { body }),
    onSuccess: () => {
      setDraft('');
      setNeedsAuth(false);
      queryClient.invalidateQueries({ queryKey: ['comments', gameId] });
    },
    onError: (err) => {
      if (err instanceof RequestError && err.status === 401) {
        setNeedsAuth(true);
        return;
      }
      // Everything else used to fail silently while the button re-enabled.
      setPostError(
        err instanceof RequestError && err.status === 429
          ? 'Slow down a moment, then try again.'
          : 'Could not post that comment. Check your connection and retry.',
      );
    },
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body || post.isPending) return;
    setPostError(null);
    post.mutate(body);
  };

  return (
    <div
      aria-hidden={!open}
      // `inert` keeps the offscreen input, Post button and close button out of
      // the tab order while the sheet is closed.
      {...(!open ? { inert: '' as unknown as boolean } : {})}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        pointerEvents: open ? 'auto' : 'none',
      }}
    >
      <div
        onClick={onClose}
        style={{
          position: 'absolute',
          inset: 0,
          background: 'rgba(0,0,0,0.5)',
          opacity: open ? 1 : 0,
          transition: 'opacity 180ms ease',
        }}
      />
      <div
        role="dialog"
        aria-modal={open ? 'true' : undefined}
        aria-label="Comments"
        className="fb-comments-sheet"
        style={{
          transform: open ? 'translateY(0)' : 'translateY(100%)',
        }}
      >
        <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--fb-line)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ fontSize: 16, fontWeight: 750, color: 'var(--fb-ink-pure)' }}>{total} comments</div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comments"
            style={{ background: 'none', border: 'none', color: 'var(--fb-muted)', fontSize: 22, lineHeight: '22px', cursor: 'pointer' }}
          >
            ×
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '10px 16px', WebkitOverflowScrolling: 'touch' }}>
          {isLoading ? <div style={{ color: 'var(--fb-muted)', fontSize: 14 }}>Loading…</div> : null}
          {isError ? (
            <button type="button" onClick={() => refetch()} style={{ background: 'none', border: 'none', color: 'var(--fb-accent)', fontSize: 15, padding: 0, cursor: 'pointer' }}>
              Could not load comments — retry
            </button>
          ) : null}
          {!isLoading && !isError && comments.length === 0 ? (
            <div style={{ color: 'var(--fb-muted)', fontSize: 14 }}>No comments yet. Be the first to hype this game.</div>
          ) : null}

          {comments.map((comment) => {
            const theme = paletteFor(comment.user.handle ?? 'creator');
            return (
              <div key={comment.id} style={{ padding: '8px 0', display: 'flex', gap: 10 }}>
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 16,
                    background: theme.avatarBg,
                    color: theme.avatarInk,
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: 13,
                    fontWeight: 800,
                    flexShrink: 0,
                  }}
                >
                  {(comment.user.handle ?? '?').slice(0, 1).toUpperCase()}
                </div>
                <div style={{ minWidth: 0 }}>
                  <Link href={`/u/${comment.user.handle ?? ''}`} style={{ color: 'var(--fb-cream)', fontSize: 12, fontWeight: 650, textDecoration: 'none' }}>
                    @{comment.user.handle ?? 'creator'}
                  </Link>
                  <div style={{ fontSize: 15, lineHeight: '20px', wordBreak: 'break-word', color: 'var(--fb-ink-pure)' }}>{comment.body}</div>
                  {comment.replies.map((reply) => (
                    <div key={reply.id} style={{ marginTop: 8, paddingLeft: 10, borderLeft: '2px solid var(--fb-line)' }}>
                      <span style={{ color: 'var(--fb-muted)', fontSize: 12 }}>@{reply.user.handle ?? 'creator'} </span>
                      <span style={{ fontSize: 13 }}>{reply.body}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <form onSubmit={submit} style={{ display: 'flex', gap: 8, padding: '10px 16px', borderTop: '1px solid var(--fb-line)' }}>
          {postError ? (
            <p role="alert" style={{ position: 'absolute', left: 16, right: 16, bottom: 66, margin: 0, fontSize: 13, color: 'var(--fb-danger)' }}>
              {postError}
            </p>
          ) : null}
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={500}
            placeholder={needsAuth ? 'Sign in to comment' : 'Add a comment…'}
            aria-label="Add a comment"
            style={{
              flex: 1,
              minHeight: 44,
              borderRadius: 10,
              border: '1px solid var(--fb-line)',
              background: 'var(--fb-bg)',
              color: 'var(--fb-ink-pure)',
              fontSize: 15,
              padding: '0 14px',
              outline: 'none',
            }}
          />
          {needsAuth ? (
            <Link
              href="/login?next=/"
              className="fb-primary"
              style={{
                padding: '0 16px',
                borderRadius: 10,
                fontSize: 14,
              }}
            >
              Sign in
            </Link>
          ) : (
            <button
              type="submit"
              disabled={post.isPending || draft.trim().length === 0}
              className="fb-primary"
              style={{
                minWidth: 68,
                padding: '0 14px',
                borderRadius: 10,
                fontSize: 14,
              }}
            >
              {post.isPending ? '…' : 'Post'}
            </button>
          )}
        </form>
      </div>
    </div>
  );
}

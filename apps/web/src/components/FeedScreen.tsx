'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { fetchFeedGames, type GameCard } from '../lib/feed';
import { useFeedStore } from '../lib/feed-store';
import { FocusBall } from './FocusBall';
import { prefetchRuntimes } from '../lib/runtime-prefetch';
import GameCardView from './GameCardView';
import { BottomNav } from './AppNav';

/** Hard memory rule (docs 08/12): at most 3 iframes — active ±1. */
const MOUNT_RADIUS = 1;
/** Fetch the next page when the viewer is this close to the end. */
const PREFETCH_WITHIN = 3;

/**
 * Reels-style vertical feed: snap scrolling in both directions, active card by
 * IntersectionObserver, cursor pagination, and at most 3 live iframes.
 */
export default function FeedScreen() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Array<HTMLElement | null>>([]);
  const ratioByIndex = useRef<Map<number, number>>(new Map());
  const [focusCard, setFocusCard] = useState<string | null>(null);

  const activeIndex = useFeedStore((s) => s.activeIndex);
  const muted = useFeedStore((s) => s.muted);

  const {
    data,
    isLoading,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useInfiniteQuery({
    queryKey: ['feed'],
    queryFn: ({ pageParam }) => fetchFeedGames(pageParam as string | undefined),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.cursor ?? undefined,
    staleTime: 30_000,
  });

  const items: GameCard[] = data?.pages.flatMap((p) => p.items) ?? [];
  const nextPageFailed = isFetchNextPageError;
  const itemCount = items.length;
  const activeId = items[activeIndex]?.id;
  const focused = Boolean(activeId && focusCard === activeId);

  useEffect(() => {
    useFeedStore.getState().setItemCount(itemCount);
  }, [itemCount]);

  useEffect(() => {
    useFeedStore.getState().registerScrollToIndex((index) => {
      const el = cardRefs.current[index];
      if (el && containerRef.current) {
        // scrollIntoView is layout-agnostic; offsetTop was only right while the
        // snap container sat at the top of the document.
        el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    });
    return () => useFeedStore.getState().registerScrollToIndex(null);
  }, []);

  // Prefetch more cards as the viewer approaches the end.
  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage) return;
    if (itemCount > 0 && activeIndex >= itemCount - PREFETCH_WITHIN) void fetchNextPage();
  }, [activeIndex, itemCount, hasNextPage, isFetchingNextPage, fetchNextPage]);

  // Tell the splash the feed can paint — it leaves on this, not on a timer.
  const markFeedReady = useFeedStore((s) => s.markFeedReady);
  useEffect(() => {
    if (itemCount > 0) markFeedReady();
  }, [itemCount, markFeedReady]);

  // Prefetch the engines the next few cards will need.
  //
  // Announced 3–4 cards early, on an idle callback, at low priority: by the
  // time a card is on screen its engine is already in the HTTP cache. The
  // module dedupes across renders and checks saveData/2G itself.
  useEffect(() => {
    const ahead = items.slice(activeIndex + 1, activeIndex + PREFETCH_WITHIN + 2);
    if (ahead.length === 0) return;
    void prefetchRuntimes(ahead.map((card) => (card as GameCard).runtime));
  }, [activeIndex, items]);

  // IntersectionObserver decides the active card.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || itemCount === 0) return;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = cardRefs.current.indexOf(entry.target as HTMLElement);
          if (index >= 0) ratioByIndex.current.set(index, entry.intersectionRatio);
        }
        let best = -1;
        let bestRatio = 0;
        for (const [index, ratio] of ratioByIndex.current) {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            best = index;
          }
        }
        if (best >= 0 && bestRatio >= 0.55 && useFeedStore.getState().activeIndex !== best) {
          useFeedStore.getState().setActiveIndex(best);
        }
      },
      { root: container, threshold: [0, 0.55, 1] },
    );

    for (const el of cardRefs.current) {
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [itemCount]);

  const goTo = useCallback(
    (index: number) => {
      const state = useFeedStore.getState();
      const clamped = Math.max(0, Math.min(index, Math.max(itemCount - 1, 0)));
      if (clamped !== state.activeIndex) state.setActiveIndex(clamped);
      const el = cardRefs.current[clamped];
      if (el && containerRef.current) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    },
    [itemCount],
  );

  const goNext = useCallback(() => goTo(useFeedStore.getState().activeIndex + 1), [goTo]);
  const goPrev = useCallback(() => goTo(useFeedStore.getState().activeIndex - 1), [goTo]);

  // Desktop keys: arrows / PageUp / PageDown / Home / End navigate, Space
  // pauses, M mutes. Ignored while typing in a field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      // A sheet that is actually OPEN owns the keyboard. Closed sheets stay
      // mounted inside an aria-hidden container, so "does a dialog exist?" is
      // the wrong question — it disabled every shortcut in the feed.
      const sheetOpen = [...document.querySelectorAll('[role="dialog"]')].some(
        (el) => !el.closest('[aria-hidden="true"]'),
      );
      if (sheetOpen) return;
      if (event.key === 'Escape' && focused) {
        event.preventDefault();
        setFocusCard(null);
        return;
      }
      if (event.key !== 'Escape' && (focused || event.defaultPrevented || target?.closest('a, button') || useFeedStore.getState().engagedGameId)) return;
      switch (event.key) {
        case 'ArrowDown':
        case 'PageDown':
          event.preventDefault();
          goNext();
          break;
        case 'ArrowUp':
        case 'PageUp':
          event.preventDefault();
          goPrev();
          break;
        case 'Home':
          event.preventDefault();
          goTo(0);
          break;
        case 'End':
          event.preventDefault();
          goTo(itemCount - 1);
          break;
        case ' ':
        case 'Spacebar': {
          event.preventDefault();
          const state = useFeedStore.getState();
          state.setPlaying(!state.isPlaying);
          break;
        }
        case 'm':
        case 'M':
          useFeedStore.getState().toggleMuted();
          break;
        case 'Escape':
          if (useFeedStore.getState().engagedGameId) {
            event.preventDefault();
            useFeedStore.getState().setEngaged(null);
          }
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focused, goNext, goPrev, goTo, itemCount]);

  const toggleMute = () => useFeedStore.getState().toggleMuted();

  if (isLoading) {
    return (
      <div style={{ height: '100dvh', display: 'flex', alignItems: 'flex-end', background: 'var(--fb-bg)' }}>
        <div style={{ padding: '0 16px calc(env(safe-area-inset-bottom, 0px) + 96px)', width: '100%' }}>
          <div style={{ width: 240, height: 22, borderRadius: 6, background: 'var(--fb-raised)' }} />
          <div style={{ width: '80%', height: 16, borderRadius: 6, background: 'var(--fb-surface)', marginTop: 10 }} />
          <div style={{ width: 180, height: 16, borderRadius: 6, background: 'var(--fb-surface)', marginTop: 10 }} />
        </div>
      </div>
    );
  }

  if (isError || itemCount === 0) {
    return (
      <div style={{ height: '100dvh', display: 'grid', placeItems: 'center', background: 'var(--fb-bg)', color: 'var(--fb-ink-pure)' }}>
        <div style={{ textAlign: 'center', padding: 24 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{isError ? 'Could not load the feed' : 'No games yet'}</div>
          <div style={{ color: 'var(--fb-muted)', fontSize: 14, marginTop: 6 }}>
            {isError ? 'Check the server and try again.' : 'Be the first: create a game in the studio.'}
          </div>
          {isError ? (
            <button
              type="button"
              onClick={() => refetch()}
              className="fb-primary"
              style={{ marginTop: 16, minWidth: 120, padding: '0 22px', fontSize: 15 }}
            >
              Retry
            </button>
          ) : null}
          <div style={{ marginTop: 12 }}>
            <Link href="/studio" style={{ color: 'var(--fb-accent)', fontSize: 14, textDecoration: 'none' }}>
              Open the studio →
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <main className="fb-feed" data-focus={focused}>
      {/* Platform chrome is removed, rather than made transparent, in focus mode. */}
      {!focused ? (
        <header className="fb-feed-top">
          <Link href="/" className="fb-feed-brand">FlickBit</Link>
          <span className="fb-kicker fb-feed-label">Arcade / Feed</span>
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="fb-mute"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 9h4l5-4v14l-5-4H4z" />
              {muted ? <path d="m17 9 5 6m0-6-5 6" /> : <path d="M17 9a5 5 0 0 1 0 6m2.5-8a8 8 0 0 1 0 10" />}
            </svg>
          </button>
        </header>
      ) : null}

      <FocusBall focused={focused} onToggle={() => setFocusCard(focused ? null : activeId ?? null)} />

      <div
        ref={containerRef}
        data-testid="feed-scroll"
        className="fb-feed-scroll"
        style={{
          overflowY: focused ? 'hidden' : 'scroll',
          scrollSnapType: 'y mandatory',
          overscrollBehavior: 'none',
          WebkitOverflowScrolling: 'touch',
          scrollbarWidth: 'none',
        }}
      >
        {items.map((card, index) => (
          <section
            key={card.id}
            ref={(el) => {
              cardRefs.current[index] = el;
            }}
            aria-label={card.title}
            className="fb-feed-card"
            style={{
              scrollSnapAlign: 'start',
              scrollSnapStop: 'always',
              position: 'relative',
              overflow: 'hidden',
            }}
          >
            <GameCardView
              card={card}
              live={Math.abs(index - activeIndex) <= MOUNT_RADIUS}
              isActive={index === activeIndex}
              focused={focused && index === activeIndex}
              onNext={goNext}
              onPrev={goPrev}
            />
          </section>
        ))}

        {/* End-of-feed sentinel: fetches the next page, or says you're done. */}
        <section
          aria-label="End of feed"
          className="fb-feed-card"
          style={{ display: 'grid', placeItems: 'center', color: 'var(--fb-muted)' }}
        >
          <div style={{ textAlign: 'center' }}>
            {hasNextPage ? (
              <>
                <button
                  type="button"
                  onClick={() => void fetchNextPage()}
                  disabled={isFetchingNextPage}
                  className="fb-primary"
                  style={{ minHeight: 48, padding: '0 22px', borderRadius: 12, fontSize: 15 }}
                >
                  {isFetchingNextPage ? 'Loading…' : nextPageFailed ? 'Retry' : 'Load more'}
                </button>
                {nextPageFailed ? (
                  <p style={{ marginTop: 8, fontSize: 13, color: 'var(--fb-danger)' }}>Couldn’t load more games. Check your connection.</p>
                ) : null}
              </>
            ) : (
              <>
                <div style={{ fontSize: 16, fontWeight: 700 }}>You’re all caught up</div>
                <Link href="/studio" style={{ display: 'inline-block', marginTop: 12, color: 'var(--fb-accent)', fontSize: 14, textDecoration: 'none' }}>
                  Create the next one →
                </Link>
              </>
            )}
          </div>
        </section>
      </div>

      {!focused ? <BottomNav transparent /> : null}
    </main>
  );
}

'use client';

import { controlsLegend } from '../lib/controls-legend';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { GameHost, SHIM_VERSION, type GameHostError } from '@playloop/sdk';
import type { GameCard } from '../lib/feed';
import { useFeedStore } from '../lib/feed-store';
import { track } from '../lib/analytics';
import { api, RequestError } from '../lib/client-api';
import CommentsSheet from './CommentsSheet';
import { chromeBottom } from './AppNav';
import { artifactSrc } from '../lib/artifact-url';
import { useFittedViewport } from './useFittedViewport';

type Props = {
  card: GameCard;
  /** True for the active card and its immediate neighbours (iframe allowed). */
  live: boolean;
  isActive: boolean;
  focused?: boolean;
  onNext: () => void;
  onPrev: () => void;
};

const RAIL_BUTTON: CSSProperties = {
  width: 48,
  height: 48,
  minWidth: 48,
  minHeight: 48,
  borderRadius: 12,
  border: '1px solid var(--fb-game-control-line, #ffffff22)',
  padding: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'var(--fb-game-control-bg, #151614d9)',
  color: '#fff',
  cursor: 'pointer',
  backdropFilter: 'blur(6px)',
  WebkitTapHighlightColor: 'transparent',
};

const RAIL_LABEL: CSSProperties = {
  fontSize: 11,
  lineHeight: '14px',
  color: '#fff',
  textAlign: 'center',
  marginTop: 2,
  textShadow: '0 1px 2px rgba(0,0,0,0.7)',
};

function Icon({ path, filled }: { path: string; filled?: boolean }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={path} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={filled ? 0 : 1.8} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

const ICONS = {
  heart: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
  comment: 'M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z',
  bookmark: 'M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2z',
  remix: 'M12 4V1L8 5l4 4V6a6 6 0 0 1 5.6 8.1l2.2.9A8 8 0 0 0 12 4zm0 14a6 6 0 0 1-5.6-8.1l-2.2-.9A8 8 0 0 0 12 20v3l4-4-4-4v3z',
  share: 'M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81a3 3 0 1 0-3-3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9a3 3 0 1 0 0 6c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65a2.92 2.92 0 1 0 2.92-2.92z',
  chevronUp: 'M7.41 15.41 12 10.83l4.59 4.58L18 14l-6-6-6 6z',
  chevronDown: 'M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z',
  play: 'M8 5v14l11-7z',
  pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
  replay: 'M12 5V1L7 6l5 5V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z',
} as const;

/** Vertical travel (px) before a drag is treated as a feed scroll, not a game gesture. */
const SCROLL_THRESHOLD = 34;
/** Ignore wheel bursts for this long after one card change. */
const WHEEL_COOLDOWN_MS = 380;

/** Height of the app's own top chrome (profile row + status pill), in CSS px. */
const CHROME_TOP = 72;
/** Width of the right-hand engagement rail, in CSS px. */
const CHROME_RIGHT = 64;

export default function GameCardView({ card, live, isActive, focused = false, onNext, onPrev }: Props) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<GameHost | null>(null);
  const isActiveRef = useRef(isActive);
  const cardRef = useRef(card.id);
  const gameOverRef = useRef(false);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const fitted = useFittedViewport(stageRef, card.orientation ?? 'portrait', live);
  const scaleRef = useRef(fitted.scale);
  scaleRef.current = fitted.scale;

  const [gameOver, setGameOver] = useState(false);
  /** Score reported by the guest's gameOver() — the overlay used to hide it. */
  const [finalScore, setFinalScore] = useState<number | null>(null);
  const [liked, setLiked] = useState(card.viewer.liked);
  const [likeCount, setLikeCount] = useState(card.counts.likes);
  const [saved, setSaved] = useState(card.viewer.saved);
  const [follows, setFollows] = useState(card.viewer.followsCreator);
  const [commentCount, setCommentCount] = useState(card.counts.comments);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [loadIssue, setLoadIssue] = useState<string | null>(null);
  /**
   * A short notice ("Link copied") is NOT a frame failure: writing it into
   * `loadIssue` rendered the Retry chip, and that Retry destroys the iframe and
   * aborts the run in progress.
   */
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const flash = (message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 1800);
  };
  const [frameKey, setFrameKey] = useState(0);

  const isPlaying = useFeedStore((s) => s.isPlaying);
  /** True when this card owns touch input (play mode). */
  const engaged = useFeedStore((s) => s.engagedGameId === card.id);
  const muted = useFeedStore((s) => s.muted);
  const audioUnlocked = useFeedStore((s) => s.audioUnlocked);

  isActiveRef.current = isActive;
  gameOverRef.current = gameOver;

  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const handleAuthError = useCallback((err: unknown, action = 'do that') => {
    if (err instanceof RequestError && err.status === 401) {
      // Never navigate away: a tap on Like used to tear the user out of the
      // feed and lose their place. Offer sign-in inline instead.
      setAuthNotice('Sign in to like, save and comment');
      window.setTimeout(() => setAuthNotice(null), 3200);
      return true;
    }
    if (err instanceof RequestError && err.status === 429) {
      flash('Too many taps — try again in a moment');
      return true;
    }
    // Anything else (offline, 5xx) used to revert the icon in silence.
    flash(`Could not ${action} — check your connection`);
    return true;
  }, []);

  const likeMutation = useMutation({
    mutationFn: (next: boolean) => (next ? api.post(`/api/games/${card.id}/like`) : api.del(`/api/games/${card.id}/like`)),
    onError: (err, next) => {
      setLiked(!next);
      setLikeCount((c) => Math.max(0, c + (next ? -1 : 1)));
      handleAuthError(err, 'like this');
    },
  });

  const saveMutation = useMutation({
    mutationFn: (next: boolean) => (next ? api.post(`/api/games/${card.id}/save`) : api.del(`/api/games/${card.id}/save`)),
    onError: (err, next) => {
      setSaved(!next);
      handleAuthError(err, 'save this');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['saved'] }),
  });

  const followMutation = useMutation({
    mutationFn: (next: boolean) =>
      next ? api.post(`/api/users/${card.creator.id}/follow`) : api.del(`/api/users/${card.creator.id}/follow`),
    onError: (err, next) => {
      setFollows(!next);
      handleAuthError(err, 'follow');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['profile', card.creator.handle] }),
  });

  const toggleLike = () => {
    const next = !liked;
    setLiked(next);
    setLikeCount((c) => Math.max(0, c + (next ? 1 : -1)));
    likeMutation.mutate(next);
  };

  const toggleSave = () => {
    const next = !saved;
    setSaved(next);
    saveMutation.mutate(next);
  };

  const toggleFollow = () => {
    const next = !follows;
    setFollows(next);
    followMutation.mutate(next);
  };

  const share = async () => {
    const url = `${window.location.origin}/g/${card.id}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: card.title, text: card.description, url });
      } catch (err) {
        // Cancelling is a decision, not a failure: do not copy anyway.
        if ((err as { name?: string })?.name === 'AbortError') return;
        flash('Could not share');
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      flash('Link copied');
    } catch {
      router.push(`/g/${card.id}`);
    }
  };

  /** Single source of truth for pause/resume. A card only runs while it is
   *  the active card AND the viewer has entered play mode — so games never burn
   *  a life (or a battery) while someone is still browsing. Audio stays locked
   *  until the first gesture (browser policy). */
  const syncPlayback = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    const state = useFeedStore.getState();
    const hidden = typeof document !== 'undefined' && document.hidden;
    const shouldPlay =
      isActiveRef.current &&
      state.isPlaying &&
      state.engagedGameId === cardRef.current &&
      !gameOverRef.current &&
      !hidden;
    if (shouldPlay) host.resume();
    else host.pause();
  }, []);

  const syncInsets = useCallback(() => {
    const frame = iframeRef.current;
    if (!frame) return;
    // Desktop chrome is beside the game. The mobile focus ball is the only
    // overlapping control when focused. Neither mode remounts the iframe.
    const wide = Number.parseFloat(getComputedStyle(frame).getPropertyValue('--fb-nav-width')) > 0;
    const s = scaleRef.current > 0 ? scaleRef.current : 1;
    const scaleInset = (px: number) => Math.round(px / s);
    hostRef.current?.configure({ safeArea: wide ? { top: 0, right: 0, bottom: 0 }
      : focusedRef.current ? { top: scaleInset(56), right: 0, bottom: 0 }
      : { top: scaleInset(CHROME_TOP + 8), right: scaleInset(CHROME_RIGHT + 8), bottom: scaleInset(chromeBottom + 12) } });
  }, []);

  // Create/destroy the GameHost with the iframe (only while the card is live).
  useEffect(() => {
    if (!live) return;
    const iframe = iframeRef.current;
    if (!iframe) return;

    const host = new GameHost(iframe, {
      onReady: () => {
        setLoadIssue(null);
        syncInsets();
        host.configure({ muted: useFeedStore.getState().muted });
        syncPlayback();
      },
      onGameOver: (payload: unknown) => {
        const score = (payload as { score?: unknown } | null)?.score;
        gameOverRef.current = true;
        setFinalScore(typeof score === 'number' ? score : null);
        setGameOver(true);
        hostRef.current?.pause();
      },
      onError: (error: GameHostError) => {
        // A handshake timeout is NOT fatal: games can take seconds to boot.
        // Never auto-skip a game the viewer is watching — offer Retry instead.
        // Surface the actual message so a broken artifact is debuggable from
        // the card itself (and in devtools).
        console.error('[playloop] game frame error', error);
        if (error.code === 'timeout') setLoadIssue('Still loading…');
        else setLoadIssue(error.message?.slice(0, 90) || 'Game error');
      },
    });
    hostRef.current = host;
    syncPlayback();

    return () => {
      host.destroy();
      hostRef.current = null;
    };
  }, [live, card.artifactUrl, frameKey, syncPlayback, syncInsets]);

  useEffect(() => {
    if (!live) return;
    syncInsets();
    window.addEventListener('resize', syncInsets);
    return () => window.removeEventListener('resize', syncInsets);
  }, [live, focused, fitted.scale, syncInsets]);

  // Analytics: an impression when the card becomes the active one, a play when
  // the player actually stays in the game for 15 s, and game-over/replay below.
  useEffect(() => {
    if (!isActive) return;
    track('impression', card.id, { once: true, versionId: card.versionId });
  }, [isActive, card.id, card.versionId]);

  useEffect(() => {
    if (!engaged) return;
    const timer = window.setTimeout(() => {
      track('play_15s', card.id, { once: true, versionId: card.versionId });
    }, 15_000);
    return () => window.clearTimeout(timer);
  }, [engaged, card.id, card.versionId]);

  /**
   * Desktop keys, forwarded to the game that owns this card.
   *
   * Only while engaged, and never when the keystroke is aimed at an input or a modifier
   * combo the browser owns: typing in the comment box with a game running should not make
   * the character jump. The game gets the same KeyboardEvent it would get natively, so a
   * card written for a keyboard needs no changes to be playable on a laptop.
   */
  useEffect(() => {
    if (!engaged) return;
    const isTyping = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el || !el.tagName) return false;
      return /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable === true;
    };
    const send = (event: KeyboardEvent, down: boolean) => {
      if (event.defaultPrevented || event.key === 'Escape' || event.key === 'Tab' || isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.key === 'Enter' || event.code === 'Space') && (event.target as HTMLElement | null)?.closest?.('button, a')) return;
      // Arrows and space scroll the page behind the card; a game that uses them wins.
      if (/^(Arrow|Space|Page|Home|End)/.test(event.code ?? '')) event.preventDefault();
      hostRef.current?.key({
        key: event.key,
        code: event.code,
        keyCode: event.keyCode,
        down,
        repeat: event.repeat,
      });
    };
    const onKeyDown = (event: KeyboardEvent) => send(event, true);
    const onKeyUp = (event: KeyboardEvent) => send(event, false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [engaged]);

  // A finished game must not follow the user back: when the card leaves the
  // live window its iframe unmounts, but state survives, so returning showed a
  // paused "Game over" overlay over a brand-new frame.
  useEffect(() => {
    if (live) return;
    setGameOver(false);
    gameOverRef.current = false;
    setLoadIssue(null);
  }, [live]);

  // Re-drive playback whenever the view state changes.
  useEffect(() => {
    syncPlayback();
  }, [live, isActive, isPlaying, audioUnlocked, gameOver, engaged, syncPlayback]);

  // Mute follows the global toggle.
  useEffect(() => {
    if (!live) return;
    hostRef.current?.configure({ muted });
  }, [live, muted]);

  useEffect(() => {
    const onVisibility = () => syncPlayback();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [syncPlayback]);

  // Leaving the card (or the feed scrolling) ends play mode.
  useEffect(() => {
    if (!isActive && useFeedStore.getState().engagedGameId === card.id) {
      useFeedStore.getState().setEngaged(null);
    }
  }, [isActive, card.id]);

  // Keep the refs the pause/resume callback reads in sync with the new id.
  useEffect(() => {
    cardRef.current = card.id;
    syncPlayback();
  }, [card.id, syncPlayback]);

  /* ------------------------------------------------------------------ */
  /*                                                                      */
  /* Browse mode (default): vertical drags move the feed, a tap enters   */
  /* play mode. Play mode (engaged): EVERY pointer event is replayed      */
  /* inside the game with iframe-local coordinates, so swipe/drag/hold    */
  /* controls work exactly as they do natively. Leaving play mode (✕,     */
  /* Esc, wheel, rail arrows, or scrolling away) restores feed scrolling. */
  /* ------------------------------------------------------------------ */


  /**
   * One entry per pointer that is down, keyed by pointerId.
   *
   * The first pointer owns the gesture that decides scroll-vs-play; every pointer, once
   * we are playing, is forwarded independently. Nothing here may assume a single finger:
   * a twin-stick card holds two at once, and lifting one must not disarm the other.
   */
  const pointers = useRef(
    new Map<
      number,
      {
        startX: number;
        startY: number;
        box: { left: number; top: number; scaleX: number; scaleY: number; width: number; height: number };
        pointerType: 'touch' | 'mouse' | 'pen';
        moved: boolean;
        mode: 'undecided' | 'scroll' | 'game';
      }
    >(),
  );
  const primaryId = useRef<number | null>(null);
  const lastWheel = useRef(0);

  const measureBox = () => {
    const frame = iframeRef.current;
    if (!frame) return { left: 0, top: 0, scaleX: 1, scaleY: 1, width: 0, height: 0 };
    const rect = frame.getBoundingClientRect();
    const scaleX = rect.width > 0 && frame.clientWidth > 0 ? frame.clientWidth / rect.width : 1;
    const scaleY = rect.height > 0 && frame.clientHeight > 0 ? frame.clientHeight / rect.height : 1;
    return { left: rect.left, top: rect.top, scaleX, scaleY, width: frame.clientWidth, height: frame.clientHeight };
  };

  /** Host viewport -> guest CSS pixels (pinned per pointer from pointerdown). */
  const toGuest = (
    box: { left: number; top: number; scaleX: number; scaleY: number; width: number; height: number },
    clientX: number,
    clientY: number,
  ) => {
    const rawX = (clientX - box.left) * box.scaleX;
    const rawY = (clientY - box.top) * box.scaleY;
    return {
      x: box.width > 1 ? Math.max(0, Math.min(box.width - 1, rawX)) : rawX,
      y: box.height > 1 ? Math.max(0, Math.min(box.height - 1, rawY)) : rawY,
    };
  };

  const enterPlay = () => {
    const state = useFeedStore.getState();
    if (!state.audioUnlocked) state.unlockAudio();
    if (!state.isPlaying) state.setPlaying(true);
    if (state.engagedGameId !== card.id) state.setEngaged(card.id);
    syncPlayback();
  };

  const forward = (
    kind: 'down' | 'move' | 'up' | 'cancel' | 'tap',
    box: { left: number; top: number; scaleX: number; scaleY: number; width: number; height: number },
    clientX: number,
    clientY: number,
    pointerId: number,
    pointerType: 'touch' | 'mouse' | 'pen' = 'touch',
  ) => {
    const { x, y } = toGuest(box, clientX, clientY);
    const host = hostRef.current;
    host?.input({ kind, x, y, pointerId, pointerType });
    // Dev-only trace: `window.__PLAYLOOP_DEBUG__ = true` keeps a short log of every
    // forwarded pointer, which is how a two-finger bug is told apart from a game bug.
    if (typeof window !== 'undefined' && (window as unknown as { __PLAYLOOP_DEBUG__?: boolean }).__PLAYLOOP_DEBUG__) {
      const w = window as unknown as { __plInputLog?: unknown[] };
      const log = w.__plInputLog ?? (w.__plInputLog = []);
      log.push({ gameId: card.id, kind, x, y, pointerId, pointerType, at: Date.now() });
      if (log.length > 200) log.splice(0, log.length - 200);
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isActive) return;
    const box = measureBox();
    const id = event.pointerId ?? 1;
    const pointerType = event.pointerType === 'mouse' || event.pointerType === 'pen' ? event.pointerType : 'touch';
    const isEngaged = useFeedStore.getState().engagedGameId === card.id;
    const isMultiTouch = pointers.current.size >= 1;
    const gameOwnsPointer = isEngaged || focusedRef.current || isMultiTouch;

    if (gameOwnsPointer && !isEngaged) enterPlay();
    if (gameOwnsPointer) {
      // Promote any first finger still waiting on browse-vs-play once a second finger lands.
      for (const [pid, pending] of pointers.current) {
        if (pending.mode === 'undecided') {
          pending.mode = 'game';
          forward('down', pending.box, pending.startX, pending.startY, pid, pending.pointerType);
        }
      }
    }

    pointers.current.set(id, {
      startX: event.clientX,
      startY: event.clientY,
      box,
      pointerType,
      moved: false,
      mode: gameOwnsPointer ? 'game' : 'undecided',
    });
    if (primaryId.current === null || !isEngaged) primaryId.current = primaryId.current ?? id;
    try {
      event.currentTarget.setPointerCapture(id);
    } catch {
      /* not critical: pointerup still fires on the element */
    }
    if (gameOwnsPointer) forward('down', box, event.clientX, event.clientY, id, pointerType);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const id = event.pointerId ?? 1;
    const g = pointers.current.get(id);
    if (!g) return;
    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) g.moved = true;

    // Only the pointer that owns the browse decision may turn a drag into a scroll or
    // into the first press of a game; the others are play input from the moment we play.
    if (g.mode === 'undecided') {
      if (id !== primaryId.current || useFeedStore.getState().engagedGameId === card.id) {
        g.mode = 'game';
        enterPlay();
        forward('down', g.box, g.startX, g.startY, id, g.pointerType);
        forward('move', g.box, event.clientX, event.clientY, id, g.pointerType);
        return;
      }
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx) * 1.15) {
        g.mode = 'scroll';
        return;
      }
      if (Math.abs(dx) < 6 && Math.abs(dy) < 12) return;
      g.mode = 'game';
      enterPlay();
      forward('down', g.box, g.startX, g.startY, id, g.pointerType);
    }
    if (g.mode === 'game') forward('move', g.box, event.clientX, event.clientY, id, g.pointerType);
  };

  const endGesture = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const id = event.pointerId ?? 1;
    const g = pointers.current.get(id);
    if (!g) return;
    pointers.current.delete(id);

    try {
      event.currentTarget.releasePointerCapture?.(id);
    } catch {
      /* ignore */
    }

    if (g.mode === 'game') {
      forward(cancelled ? 'cancel' : 'up', g.box, event.clientX, event.clientY, id, g.pointerType);
      if (pointers.current.size === 0) primaryId.current = null;
      return;
    }

    const dy = event.clientY - g.startY;
    if (g.mode === 'scroll') {
      if (id === primaryId.current) {
        if (dy <= -SCROLL_THRESHOLD) onNext();
        else if (dy >= SCROLL_THRESHOLD) onPrev();
      }
      if (pointers.current.size === 0) primaryId.current = null;
      return;
    }

    if (!g.moved && !cancelled) {
      // A tap is a real game input: enter play mode and replay it.
      enterPlay();
      forward('tap', g.box, event.clientX, event.clientY, id, g.pointerType);
    }
    if (pointers.current.size === 0) primaryId.current = null;
  };

  const onWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (focused) return;
    const now = Date.now();
    if (now - lastWheel.current < WHEEL_COOLDOWN_MS) return;
    if (Math.abs(event.deltaY) < 18) return;
    lastWheel.current = now;
    // Wheeling is a browse gesture: leave play mode so the rail and cards stay
    // reachable, then move one card.
    if (useFeedStore.getState().engagedGameId) useFeedStore.getState().setEngaged(null);
    if (event.deltaY > 0) onNext();
    else onPrev();
  };

  const retryFrame = () => {
    setLoadIssue(null);
    setGameOver(false);
    gameOverRef.current = false;
    setFrameKey((k) => k + 1);
  };

  if (!live) {
    return (
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: 'var(--fb-surface)',
          display: 'flex',
          alignItems: 'flex-end',
          padding: '16px 16px calc(env(safe-area-inset-bottom, 0px) + 16px)',
          boxSizing: 'border-box',
        }}
      >
        <div>
          <div style={{ fontSize: 22, fontWeight: 700 }}>{card.title}</div>
          <div style={{ fontSize: 14, opacity: 0.7, marginTop: 4 }}>@{card.creator.handle}</div>
        </div>
      </div>
    );
  }

  const stage = (
    <>
      {/* Backdrop behind the iframe: until the game paints you see its cover,
          never a black void. */}
      <div
        aria-hidden
        style={{
          position: 'absolute',
          inset: 0,
          background: 'var(--fb-surface)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          opacity: loadIssue ? 1 : 0.9,
          zIndex: 0,
        }}
      >
        <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.3 }}>{card.title}</div>
        <div style={{ fontSize: 12, opacity: 0.6 }}>@{card.creator.handle}</div>
      </div>

      <iframe
        key={frameKey}
        ref={iframeRef}
        src={artifactSrc(card.artifactUrl, SHIM_VERSION)}
        title={card.title}
        sandbox="allow-scripts"
        allow="autoplay; fullscreen; gamepad; accelerometer; gyroscope"
        referrerPolicy="no-referrer"
        style={{ ...fitted.style, border: 'none', pointerEvents: 'none' }}
      />

      {/* Gesture layer sits above the poster so scroll works immediately; taps
          enter play mode and are replayed inside the sandboxed game. */}
      <div
        data-testid="game-input"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endGesture(e)}
        onPointerCancel={(e) => endGesture(e, true)}
        onWheel={onWheel}
        style={{ position: 'absolute', inset: 0, zIndex: 2, touchAction: 'none' }}
      />
    </>
  );

  const info = !focused && (
    <>
      {/* Play state chip: while browsing a game is loaded but paused, so it
          cannot burn a life before the viewer engages; in play mode it shows
          that the game owns touch and how to get back to browsing. */}
      {isActive && !gameOver ? (
        <div
          className="fb-game-state" data-playing={engaged}
          style={{
            position: 'absolute',
            top: 'calc(env(safe-area-inset-top, 0px) + 12px)',
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: engaged ? '6px 8px 6px 12px' : '6px 12px',
            borderRadius: 999,
            background: 'rgba(0,0,0,0.6)',
            border: '1px solid rgba(255,255,255,0.14)',
            backdropFilter: 'blur(8px)',
            zIndex: 6,
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          {engaged ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 6, height: 6, borderRadius: 3, background: '#4ade80' }} />
              Playing
            </span>
          ) : (
            /* It says "Tap to play", so it has to be tappable: on a desktop there is no
               other obvious target, and a chip that looks like a button but is a span is
               the reason a mouse user concluded the game would not start. */
            <button
              type="button"
              onClick={enterPlay}
              aria-label={`Play ${card.title}`}
              className="fb-play-button"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: 'transparent',
                border: 'none',
                color: 'inherit',
                font: 'inherit',
                fontWeight: 600,
                padding: '8px 4px',
                margin: '-8px -4px',
                cursor: 'pointer',
              }}
            >
              <span style={{ width: 6, height: 6, borderRadius: 3, background: '#a3a3a3' }} />
              Tap to play
            </button>
          )}
          {engaged ? (
            <button
              type="button"
              aria-label="Stop playing and browse the feed"
              onClick={() => useFeedStore.getState().setEngaged(null)}
              style={{
                minWidth: 44,
                minHeight: 44,
                borderRadius: 22,
                border: 'none',
                background: 'rgba(255,255,255,0.16)',
                color: '#fff',
                fontSize: 13,
                lineHeight: 1,
                cursor: 'pointer',
              }}
            >
              ✕
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Inline sign-in prompt (instead of navigating away on a 401). */}
      {authNotice ? (
        <div
          role="status"
          style={{
            position: 'absolute',
            left: '50%',
            bottom: 'calc(var(--nav-h, 56px) + 96px)',
            transform: 'translateX(-50%)',
            zIndex: 8,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 10px 8px 14px',
            borderRadius: 999,
            background: 'rgba(10,10,16,0.92)',
            border: '1px solid rgba(255,255,255,0.16)',
            fontSize: 12,
            whiteSpace: 'nowrap',
          }}
        >
          <span>{authNotice}</span>
          <button
            type="button"
            onClick={() => router.push(`/login?next=${encodeURIComponent('/')}`)}
            style={{
              border: 'none',
              borderRadius: 999,
              padding: '4px 10px',
              background: 'var(--fb-accent)',
              color: 'var(--fb-dark)',
              fontSize: 12,
              fontWeight: 750,
              cursor: 'pointer',
            }}
          >
            Sign in
          </button>
        </div>
      ) : null}

      {/* Creator row + follow, top of the card. */}
      <div
        className="fb-game-creator"
        style={{
          position: 'absolute',
          top: 'calc(env(safe-area-inset-top, 0px) + 54px)',
          left: 12,
          right: 12,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          zIndex: 4,
          pointerEvents: 'none',
        }}
      >
        <div
          className="fb-game-avatar"
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            background: 'var(--fb-accent)', color: '#171a10',
            display: 'grid',
            placeItems: 'center',
            fontWeight: 700,
            fontSize: 13,
            flexShrink: 0,
          }}
        >
          {card.creator.handle.slice(0, 1).toUpperCase()}
        </div>
        <Link
          href={`/u/${card.creator.handle}`}
          style={{ color: '#fff', textDecoration: 'none', fontWeight: 600, fontSize: 14, pointerEvents: 'auto', textShadow: '0 1px 3px rgba(0,0,0,0.8)' }}
        >
          @{card.creator.handle}
        </Link>
        <button
          type="button"
          onClick={toggleFollow}
          aria-pressed={follows}
          style={{
            pointerEvents: 'auto',
            border: '1px solid rgba(255,255,255,0.5)',
            background: follows ? 'rgba(255,255,255,0.18)' : 'transparent',
            color: '#fff',
            borderRadius: 999,
            fontSize: 12,
            fontWeight: 700,
            padding: '5px 12px',
            cursor: 'pointer',
          }}
        >
          {follows ? 'Following' : 'Follow'}
        </button>
      </div>

      {/* Title / description / tags — clear of the bottom nav. */}
      <div
        className="fb-game-meta"
        style={{
          position: 'absolute',
          left: 'calc(env(safe-area-inset-left, 0px) + 12px)',
          right: 74,
          bottom: `calc(${chromeBottom}px + env(safe-area-inset-bottom, 0px) + 10px)`,
          color: '#fff',
          textShadow: '0 1px 3px rgba(0,0,0,0.85)',
          pointerEvents: 'none',
          zIndex: 3,
        }}
      >
      {/* First-frame legend.
          A card that only says "tap to play" leaves the player to discover that a
          runner changes lane by swiping — and a swipe that the game ignores reads as
          a broken card, not a missing control. The overlay is semi-transparent and
          does not take pointer events, so the same tap that dismisses it is the tap
          that starts the game. */}
      {isActive && !engaged && !gameOver ? (
        <div
          className="fb-game-legend"
          aria-live="polite"
          style={{
            pointerEvents: 'none',
            marginBottom: 10,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 8,
            padding: '14px 18px',
            borderRadius: 16,
            background: 'rgba(10,10,14,0.62)',
            border: '1px solid rgba(255,255,255,0.12)',
            backdropFilter: 'blur(6px)',
            WebkitBackdropFilter: 'blur(6px)',
            textAlign: 'center',
            transition: 'opacity 180ms ease',
          }}
        >
          <div style={{ fontSize: 10, letterSpacing: 1.6, opacity: 0.55, fontWeight: 700 }}>HOW TO PLAY</div>
          <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.35 }}>{card.hint ?? controlsLegend(card.controls)}</div>
          <div style={{ fontSize: 11, opacity: 0.62 }}>Tap anywhere to start</div>
        </div>
      ) : null}


        <h2 className="fb-game-title">{card.title}</h2>
        <div
          className="fb-game-desc"
          style={{
            fontSize: 13,
            opacity: 0.9,
            marginTop: 3,
            lineHeight: '18px',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
          }}
        >
          {card.description}
        </div>
        {card.forkedFrom ? <div className="fb-game-fork" style={{ fontSize: 11, opacity: 0.75, marginTop: 4 }}>🔁 remix of {card.forkedFrom.title}</div> : null}
        <div className="fb-game-tags" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          {card.tags.slice(0, 3).map((tag) => (
            <Link
              key={tag}
              className="fb-game-tag"
              href={`/t/${encodeURIComponent(tag)}`}
              style={{ fontSize: 11, background: 'rgba(255,255,255,0.18)', borderRadius: 999, padding: '3px 9px', color: '#fff', textDecoration: 'none', pointerEvents: 'auto' }}
            >
              #{tag}
            </Link>
          ))}
        </div>
      </div>

      {/* Right rail: thumb zone. */}
      <div
        className="fb-game-rail"
        style={{
          position: 'absolute',
          right: 'calc(env(safe-area-inset-right, 0px) + 8px)',
          bottom: `calc(${chromeBottom}px + env(safe-area-inset-bottom, 0px) + 16px)`,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 10,
          zIndex: 4,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
          <button type="button" aria-label="Like" aria-pressed={liked} onClick={toggleLike} style={{ ...RAIL_BUTTON, color: liked ? 'var(--fb-pink)' : '#fff' }}>
            <Icon path={ICONS.heart} filled={liked} />
          </button>
          <div style={RAIL_LABEL}>{likeCount}</div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
          <button type="button" aria-label="Comments" onClick={() => setCommentsOpen(true)} style={RAIL_BUTTON}>
            <Icon path={ICONS.comment} />
          </button>
          <div style={RAIL_LABEL}>{commentCount}</div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
          <button type="button" aria-label="Save" aria-pressed={saved} onClick={toggleSave} style={{ ...RAIL_BUTTON, color: saved ? 'var(--fb-amber)' : '#fff' }}>
            <Icon path={ICONS.bookmark} filled={saved} />
          </button>
          <div style={RAIL_LABEL}>{card.counts.saves + (saved && !card.viewer.saved ? 1 : 0)}</div>
        </div>

        <button type="button" aria-label="Share" onClick={share} style={RAIL_BUTTON}>
          <Icon path={ICONS.share} />
        </button>

        <button type="button" aria-label="Remix this game" onClick={() => router.push(`/studio?remix=${card.id}`)} style={RAIL_BUTTON}>
          <Icon path={ICONS.remix} />
        </button>

        <button type="button" aria-label="Previous game" onClick={onPrev} style={RAIL_BUTTON}>
          <Icon path={ICONS.chevronUp} />
        </button>

        <button type="button" aria-label="Next game" onClick={onNext} style={RAIL_BUTTON}>
          <Icon path={ICONS.chevronDown} />
        </button>
      </div>

      {/* Transient notice (copy/share) — never carries a destructive action. */}
      {toast ? (
        <div
          role="status"
          style={{
            position: 'absolute',
            bottom: 'calc(env(safe-area-inset-bottom, 0px) + 120px)',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 7,
            background: 'rgba(0,0,0,0.78)',
            color: '#fff',
            fontSize: 12,
            borderRadius: 999,
            padding: '8px 14px',
            pointerEvents: 'none',
          }}
        >
          {toast}
        </div>
      ) : null}
    </>
  );

  return (
    <div className="fb-game-card" data-orientation={card.orientation ?? 'portrait'} style={{ position: 'absolute', inset: 0, userSelect: 'none', WebkitTouchCallout: 'none' }}>
      <div className="fb-game-well">
        <div ref={stageRef} className="fb-game-stage">
          {stage}
      {/* Non-blocking status chip with Retry — never auto-skips. */}
      {loadIssue ? (
        <div
          style={{
            position: 'absolute',
            top: 'calc(env(safe-area-inset-top, 0px) + 100px)',
            left: 12,
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            zIndex: 5,
          }}
        >
          <span style={{ background: 'rgba(0,0,0,0.66)', color: '#fff', fontSize: 12, borderRadius: 8, padding: '6px 10px' }}>
            {loadIssue}
          </span>
          <button
            type="button"
            onClick={retryFrame}
            style={{ border: 'none', borderRadius: 8, padding: '6px 12px', fontSize: 12, fontWeight: 750, background: 'var(--fb-accent)', color: 'var(--fb-dark)', cursor: 'pointer' }}
          >
            Retry
          </button>
        </div>
      ) : null}

      {/* Game over: Replay + Next. */}
      {gameOver ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'rgba(0,0,0,0.55)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 14,
            zIndex: 6,
          }}
        >
          <div style={{ fontSize: 22, fontWeight: 700 }}>Game over</div>
          {finalScore !== null ? (
            <div style={{ fontSize: 15, opacity: 0.85, fontVariantNumeric: 'tabular-nums' }}>
              Score <span style={{ fontWeight: 800, fontSize: 20 }}>{finalScore.toLocaleString()}</span>
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => {
              gameOverRef.current = false;
              setGameOver(false);
              setFinalScore(null);
              useFeedStore.getState().setPlaying(true);
              setFrameKey((k) => k + 1);
            }}
            style={{ ...RAIL_BUTTON, width: 150, height: 48, borderRadius: 12, border: 'none', fontSize: 16, fontWeight: 750, background: 'var(--fb-accent)', color: 'var(--fb-dark)', gap: 8 }}
          >
            <Icon path={ICONS.replay} filled /> Replay
          </button>
          {!focused ? <button
            type="button"
            onClick={onNext}
            style={{ ...RAIL_BUTTON, width: 150, height: 48, borderRadius: 24, fontSize: 16, fontWeight: 700, background: 'rgba(255,255,255,0.2)', color: '#fff', gap: 8 }}
          >
            Next <Icon path={ICONS.chevronDown} />
          </button> : null}
        </div>
      ) : !isPlaying ? (
        <button
          type="button"
          onClick={() => {
            useFeedStore.getState().setPlaying(true);
            syncPlayback();
          }}
          aria-label={`Resume ${card.title}`}
          style={{ position: 'absolute', inset: 0, border: 'none', background: 'rgba(0,0,0,0.3)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', zIndex: 1, pointerEvents: 'none' }}
        >
          <div style={{ ...RAIL_BUTTON, width: 68, height: 68, borderRadius: 34, background: 'rgba(255,255,255,0.22)' }}>
            <Icon path={ICONS.play} filled />
          </div>
        </button>
      ) : null}
        </div>
      </div>
      <div className="fb-game-info">{info}</div>

      <CommentsSheet gameId={card.id} open={!focused && commentsOpen} onClose={() => setCommentsOpen(false)} onCountChange={setCommentCount} />
    </div>
  );
}

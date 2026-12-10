# 08 — Frontend & PWA

> MOBILE-FIRST: design for 390×844 touch first. Desktop (1024px+) and wide landscape (768px+) use a left navigation rail, a fitted playfield and a separate game-info panel.

## Routes (App Router)
`/` feed · `/g/[id]` game page (SSR, OG tags, plays embedded) · `/create` studio (new) · `/create/[gameId]` studio (edit) · `/u/[handle]` profile · `/saved` · `/search` · `/notifications` · `/settings` · `/login` · `/admin/*`

## Feed implementation (most critical UI)
- Container: `height:100dvh; overflow-y:scroll; scroll-snap-type:y mandatory`; each card `100dvh; scroll-snap-align:start; scroll-snap-stop:always`.
- Virtualise: keep only active ±2 cards mounted (React key by gameId). Others render poster only.
- `IntersectionObserver` (threshold 0.6) decides active card. Active: iframe live; previous: paused then destroyed after 5s; next 1: iframe loaded and paused behind poster (preload); next 2: `<link rel=prefetch>` of artifact URL.
- iframe pool: reuse at most 3 iframes (memory!). Destroy on eviction (`src='about:blank'` then remove).
- Poster overlay with "Tap to play"; first tap triggers `host.resume()` and unlocks audio. Subsequent cards auto-play (gesture already granted in session; fallback: show tap overlay if autoplay blocked).
- Gesture conflict: browsing allows vertical card swipes; engaged play forwards fingers to the game. Focus mode hides app navigation and social controls, keeps the guest mounted and routes touches in the former rail to the game. Use the floating restore button or Escape on the feed to bring app controls back. Retry and Replay remain available when needed.
- Optimistic like/save with rollback. Double-tap heart only in non-playing state.
- Comments in bottom sheet (vaul), lazy loaded.
- Impression/event batching via `navigator.sendBeacon` on visibilitychange + every 5s.
- Error card: if handshake fails in 3s or `error` messages > 3 -> skip and log `game_error`.

## Studio
- Layout: one sandboxed iframe, fitted to both dimensions of its playtest stage. Mobile shows a collapsible preview between conversation and composer; wide layouts put it beside chat. Restart reloads deliberately; Hide/Show and rotation do not replace the iframe. The declared orientation is read from the build or restored version manifest. Small stages scale a full logical guest viewport instead of making the game lay out at thumbnail width. Feed input is converted back to guest coordinates; sandbox, origin and messaging rules are unchanged.
- Chat: Vercel AI SDK `useChat`-style custom hook over SSE `/api/gen`. Show stage stepper, cancel button, credit cost estimate, version chips (v1,v2…) restore/compare.
- Publish sheet with AI suggested metadata; cover picker from captured frames.
- Autosave drafts server-side (every message is persisted).
- "Code" tab (read-only in MVP, editable Phase 4 with CodeMirror).

## PWA
- Serwist service worker: precache app shell; runtime cache: `StaleWhileRevalidate` for API GET feed (short), `CacheFirst` for artifacts (immutable) and posters with LRU cap 60 entries; offline page lists cached recent games (play works offline since artifacts cached and no network needed).
- Manifest: name FlickBit, standalone, rotation allowed, matching shell colors. Install icon and shortcut work is separate.
- Install prompt: custom `beforeinstallprompt` UI after 3rd game played; iOS instructions sheet.
- Push (Phase 4): web push for remix/comment notifications.
- Note: cross-origin play iframe from `play.<domain>` must also be cached by SW — SW only intercepts same-origin scope; therefore fetch artifacts via a SW-controlled same-origin path `/play-proxy/<sha>`? NO — that breaks isolation. Alternative: the play Worker origin registers its own SW (scope `/`) that caches artifacts. Implement the SW on play origin (serve `/sw.js` with `Service-Worker-Allowed`). Verify in Phase 1 spike.

## Performance budgets
- App JS first load < 150 KB gz on feed route; LCP (poster) < 1.5s; INP < 200ms.
- Poster images WebP/AVIF ~ 20-40KB, with blurhash placeholder.
- Artifact avg 30-80KB gz → preload cheaply.
- Lighthouse PWA/perf >= 90 mobile.

## UI kit & style
Tailwind plus `apps/web/app/arcade.css`: graphite surfaces, warm text, a single acid-lime accent, and visible keyboard focus. Main navigation sits at the bottom on phones and on the left in wide layouts. Game artwork keeps its own palette. In the feed, navigation shortcuts are for browsing; engaged play gets the game keys instead.

## State & data
TanStack Query for server state, Zustand for feed/session UI state. Server Components for static pages; feed is client component.

## Testing
Vitest for hooks/utils, Playwright e2e: feed swipe, play, like, create-with-mocked-LLM, remix, PWA offline.

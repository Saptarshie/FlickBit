# Verifying the app (every corner)

PlayLoop has four layers of verification. Run them in this order; each one is
cheap to run on its own and none of them needs Docker.

## 1. Static checks (seconds)

```bash
pnpm typecheck      # 8 packages, tsc --noEmit
pnpm lint
pnpm test           # sdk 36, gamekit 71, ai 21, db 12, recsys 16, worker 9, web 73
pnpm build          # root turbo build — STOP `pnpm dev` first (shared .next)
```

`pnpm build` and `pnpm dev` share `apps/web/.next`; running a build against a
live dev server corrupts the dev server's React Client Manifest and every route
starts 500ing with "module not found in Client Manifest".

## 2. Artifact audit — static (seconds)

```bash
pnpm exec tsx scripts/audit-artifacts.ts        # every artifact: exists, sha, validator
pnpm exec tsx scripts/audit-artifacts.ts --fix  # unlist the ones that fail
```

## 3. Artifact audit — runtime (minutes)

```bash
node scripts/audit-runtime.mjs        # needs the dev stack up
```

Posts every HTML artifact (published store + `.artifacts/seeds`) to the
play-worker's smoke service, which plays each one in Chromium at 390×844 with
taps, a hold-and-release, a resize and random input. Writes
`docs/reviews/runtime-audit.json` with fps, uncaught errors, blank-frame and
interactivity verdicts.

Last run: **26/27 pass** — the only failure is a retired 4 KB draft from Nov 8
that is not in the feed.

## 4. Studio E2E — stateful generation (15–25 min)

```bash
node scripts/e2e-studio.mjs                  # real LLM, real HTTP, real DB
E2E_HANDLE=someone E2E_PASSWORD=… node scripts/e2e-studio.mjs
```

Signs in through Auth.js, then:

1. turn 1 — creates a game (planner → art director → coder → static gate →
   runtime gate → QA → metadata);
2. turn 2 — sends a follow-up with `gameId` and asserts the result is **v2 of
   the same game**, not a new one;
3. reads `GET /api/studio/thread?gameId=` and asserts 2 user turns, 2 assistant
   replies and ≥2 versions.

Expected output ends with `[e2e] PASS — sessions are stateful and versioned`.

Last run (2026-11-11): turn 1 **694 s** ("Neon Corridor" v1, runtime gate pass, 0
repairs), turn 2 **287 s** (v2 of the same game, gate pass, 0 repairs), thread
returned 4 messages and 2 versions. The edit is more than twice as fast as the
create because it reuses the stored spec and the art-direction brief.

## 5. Input path (seconds, per artifact)

```bash
pnpm probe:input                       # every artifact in the store + seeds
pnpm probe:live --title "Memory"       # a real card in the running app
```

The host never lets a finger reach the game: the frame is `pointer-events: none`,
the gesture layer captures the touch and replays it as
`{ v: 1, src: 'playloop', type: 'input', payload: { kind, x, y } }`. A game that
only listens to real DOM events therefore renders fine and still ignores every
tap on a phone. `probe:input` posts that exact envelope and compares the canvas;
`probe:live` does the same through the real feed, engaging the card first.

Both poll for up to 2 s per tap instead of sampling once — a loaded machine can
miss a frame and report a healthy game as dead.

`packages/gamekit/src/templates.input.test.ts` runs the same check for all 8
templates in CI, and the runtime gate runs it for every generated game before it
publishes.

**Caching rule:** `/v/<sha>.html` is keyed by the game hash but the body inlines
the shim, so it must revalidate (`max-age=0, must-revalidate`, ETag) and every
artifact URL carries `?v=<shim version>`. An `immutable, max-age=1y` header
pinned players to an old shim for a year and made "fixed" input look broken.

## 6. Load / latency (seconds)

```bash
node scripts/load-smoke.mjs http://localhost:3000 24
```

24 concurrent feed requests against the single-connection PGlite server. The
only correct result is `non-200=0`; p50 is dominated by the serialised socket,
not by the query.

Warm timings on this machine (dev, Turbopack, PGlite):

| Route | Time |
| --- | --- |
| `/` | ~210 ms |
| `/api/feed` | ~390 ms |
| `/g/<id>` | ~120 ms |
| `/u/<handle>` | ~180 ms |

## 7. Resilience checks (seconds)

These prove the failure paths, not the happy path.

```bash
# a session from a database that no longer exists must not reach a write
curl -s -o /dev/null -w '%{http_code}
' -X POST localhost:3000/api/studio/publish   -H 'content-type: application/json' -d '{"sha":"'$(printf 'a%.0s' {1..64})'"}'
# -> 401

# a beacon naming an unknown game must not fail the batch (nor the FK)
curl -s -o /dev/null -w '%{http_code}
' -X POST localhost:3000/api/events   -H 'content-type: application/json'   -d '{"events":[{"type":"play_15s","gameId":"00000000-0000-4000-8000-000000000000"}]}'
# -> 204

# deletion works (it could not before migration 0003: every studio game has a
# generation_jobs row, and that FK was ON DELETE no action)
```

Automated: `apps/web/test/resilience.test.ts` covers the stale session, the
publish retry (401/404/403/200, idempotency) and the "no raw SQL in a message"
rule; `apps/web/test/api.test.ts` covers drafts staying private.

## 8. Manual smoke (2 minutes)

```bash
pnpm dev     # DB :5432, web :3000, play-worker :3001
```

- `/` — feed renders, swipe/wheel/↑↓ moves exactly one card, the game starts on
  tap and the in-game controls respond (the overlay is `pointer-events:none`
  until you tap the play chip).
- `/studio` — 307 to `/login` when signed out; after sign-in, prompt → live
  stage progress → preview → publish.
- `/login` — wrong password is rejected; unknown handle signs up.
- `/g/<id>` — like/save/comment/follow work and survive a reload.
- `/saved`, `/notifications`, `/activity` — never dead ends.

## Recovering the dev database

PGlite is one WASM process: a hard kill (`Stop-Process -Force`, a crash, a shut
laptop) can leave the data directory unreadable, and the next open aborts with
`RuntimeError: Aborted()`.

`scripts/dev-db.ts` handles this:

- it snapshots `.data/pglite` to `.data/backups/pglite-<ts>` at most every 12 h
  and keeps the last three;
- if the directory will not open, it moves it to `.data/pglite.broken-<ts>`
  and starts a **fresh** database instead of killing the dev stack — migrations,
  the 8 templates and the AI seed games are re-published automatically.

A reset loses user accounts, likes and generated games. If the rename itself
fails (Windows keeps a handle briefly), stop anything holding the directory and
retry — the rename is what fails, not the recovery logic.

## 6. Playtest gate (does it actually play?)

The static gate proves a file is safe; the smoke gate proves it renders and
reacts. Neither can tell a game from a video of a game: a Phaser scene whose
`update()` is never called renders one frame, reports 60 fps and sits there.

`packages/gamekit/src/playtest.ts` plays the artifact the way a player does —
host `postMessage` input envelopes, sandboxed iframe, real engine injected via
the worker — and reads the game's own `submitScore` / `gameOver` messages.

Hard gates (these fail the build):

| signal | means |
|---|---|
| `changes === 0` | the picture never changed after input — frozen |
| `errors` / `httpErrors` | it threw, or asked for a file that is not there |
| `restartWorked === false` | game over is a dead end — no way back in |

Reported, not enforced: whether a point or an end screen appeared inside the
window. A snake may legitimately not eat in six seconds, and a gate that fails
it is a gate people learn to ignore.

```bash
pnpm probe:playtest                    # every published game, through the feed
npx tsx scripts/quarantine-unplayable.ts --scan    # find dead cards (app up)
npx tsx scripts/quarantine-unplayable.ts --apply   # unlist them (app down)
```

The playtest runs inside the pipeline (after smoke) and feeds its defects into
the repair loop; the route calls the worker's `/internal/playtest`, because the
Next app cannot own Playwright.

Engine note: the harness proxies `/r/*` to the play origin. Without it, an
artifact that pins Phaser 404s its engine, silently tests a fallback path, and
reports "pass" for a game that never booted.


## 7. Visual review (does it look like anything?)

The playtest asks whether the game *responds*. The visual review asks whether a
stranger can tell what is happening.

`packages/gamekit/src/capture.ts` drives the same sandboxed harness as the
playtest, sends the same `init` the feed sends (so the layout is the shipping
layout), and captures three compositor screenshots: the opening screen, a
mid-run frame, and the end state. `packages/ai/src/visual.ts` sends them to the
multimodal model with a fixed rubric:

| dimension | what a failure looks like |
|---|---|
| player | cannot be found in half a second at phone size, or blends into the floor |
| hud | score/timer under the top 72px profile row or inside the 64px right rail |
| playfield | action in a thin strip with most of the card empty |
| match | description promises zombies, screen shows an empty road |
| affordance | no hint, or the hint says "drag" on a tap-only card |
| palette | insufficient contrast between player and background |

Severity `critical` (unplayable-looking / contradicts the description) triggers
one repair pass inside the pipeline. Missing review never blocks a build.

```bash
npx tsx scripts/probe-visual.ts              # whole feed, one line per game
npx tsx scripts/probe-visual.ts --title "Neon Dead Highway"
```

Exit code is non-zero when any game has a critical finding.

**First sweep of the live feed (15 games):** 5 clean, 10 with a critical
finding. The dominant defect was the HUD under the app chrome (10 games) — a
platform bug, not fifteen game bugs — plus "screen contradicts description"
(Neon Dead Highway's missing zombies) and "dead space" (Tap Runner's action
confined to the bottom fifth).


## 8. Serving the engine and the catalogue to the gates

Every gate opens an artifact from its own local http server, not from the worker.
The worker injects the pinned engine and resolves `/a/…`; the gates did not, so a
Phaser or Babylon template was tested with a 404 where its engine should be, and a
generated game that used a sprite 404'd inside the smoke gate.

`packages/gamekit/src/runtime-inject.ts` closes that gap for all four harnesses:

| helper | job |
|---|---|
| `injectRuntime(html)` | reads the manifest's `runtime`, finds the newest published file for it, inserts `<script src="/r/…">` after `<head>` (no-op for `micro`, no double injection) |
| `readRuntimeFile(file)` | `/r/:file` from disk, validated against the `id@version-hash.js` shape |
| `readAssetFile(file)` | `/a/:file` from disk, validated against `<sha16>.(webp|png|ogg|mp3)` |
| `defaultRuntimesDir()` / `defaultAssetsDir()` | walk up from cwd — tests run in `packages/gamekit`, the worker in `apps/play-worker`, the CLI at the root |

Two related rules learned the hard way:

- **Bytes, not text.** Proxying an asset with `await upstream.text()` corrupts a
  WebP and the frame reports "image failed" with no hint that the proxy was the
  fault. `sendBytes()` writes the buffer verbatim.
- **WebGL needs screenshots.** `canvas.toDataURL()` is blank unless the game asked
  for `preserveDrawingBuffer`, so the input probe screenshots WebGL canvases
  through the compositor instead (with an iframe fallback and explicit timeout).

## Input, end to end: `pnpm verify:input`

The playtest gate (packages/gamekit/src/playtest.ts) drives an artifact directly, so it can
prove a *game* handles fingers — including two at once — but it never touches the card that
hosts it. Everything between the glass and the frame is the platform's, and it needs its own
check:

    pnpm start              # in one shell
    pnpm verify:input       # in another
    PROBE_URL=http://192.168.0.189:3000 pnpm verify:input   # from a LAN address

It asserts, through the real feed card:

  - "Tap to play" is a button and starts the game (a desktop has no other obvious target);
  - a key press reaches the game exactly once, as one down and one up;
  - two touches reach the game as two distinct pointer ids, and the finger still held keeps
    using its own id after the other one lifts.

That last assertion is the one that would have caught the Neon Hero report: the host used a
single gesture slot, so the joystick was re-tagged as the fire finger and went dead when it
was lifted.

## Responsive shell, focus and Studio preview: `pnpm verify:ui`

Point the probe at an isolated web build with a seeded feed and the local play worker:

    UI_VERIFY_ORIGIN=http://127.0.0.1:3121 pnpm verify:ui

Optionally set `UI_VERIFY_SCREENSHOTS` to collect screenshots. For the old Studio layout,
`UI_VERIFY_READ_ONLY=1 UI_VERIFY_ORIGIN=http://127.0.0.1:3000` runs only the layout regression;
the unfixed 1920×941 layout fails at 150px of visible iframe height. The fixed portrait
preview on that viewport is approximately 384×832px.

The suite checks desktop and landscape rails, portrait bottom navigation, scaled guest
pointer coordinates, Focus hide/restore with no iframe reload, rotation, and click targets
at both edges of portrait and landscape Studio previews. Studio traffic is fixture-backed;
no model call or publication is made. The feed uses real artifacts; the test alone adds
its isolated origin to `frame-ancestors` in browser interception so it can use the unchanged
local worker. This does not change production CSP.

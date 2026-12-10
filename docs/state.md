# FlickBit — state of the system

Living document. Update it when a decision changes, a gate is added, or a number
moves. Everything here is measured on this machine unless marked *estimate*.

Studio recovery and responsive UI updated: 2026-12-03. Engine, catalogue and feed figures below are historical unless a newer measurement is cited.

The responsive release is running on the local stack (web build `SrbnhCQg1st4KIwMSzJOD`). Chromium verified the live LAN feed, real game loading, left rail, and Focus hide/restore. Studio preview geometry was verified on an isolated instance of the same build.

---

## 1. What this is

A mobile-first, Reels-style feed of tiny HTML5 games, all written by an AI
studio from a one-line prompt. Players scroll vertically, tap to engage, like /
comment / save / follow, remix each other's games, and share cards with OG
images.

The product promise is **instant**: a card must be playable the moment it is
engaged, on a mid-range phone, with no spinner.

## 2. Architecture at a glance

```
apps/web          Next 15 (App Router) — feed, studio, profiles, share, API
apps/play-worker  Express :3001 — serves artifacts + engines, runs the gates
packages/ai       generation pipeline (planner → art dir → coder → gates → QA)
packages/gamekit  artifact contract: validate, inject, smoke, playtest, capture
packages/sdk      guest shim + host bridge (postMessage protocol v1)
packages/db       Drizzle schema, migrations, rollups (PGlite or Postgres)
packages/recsys   candidates → ranker → MMR diversify
scripts/          dev, start, stop, probes, benches, seed/repair tooling
```

Runtime topology (production): `scripts/start.mjs` boots the embedded database,
the play-worker and `next start`. `pnpm stop` kills every process whose command
line points into the repo and waits until 3000/3001/5432 are actually free.

## 3. The game runtime model

Games are **gameplay only**. The engine is a separate, content-addressed file on
the play origin:

```html
<script>/* protocol shim, ~6 KB, inlined */</script>
<script src="/r/phaser4@4.2.1-932510e7e73173af.js"></script>
<script>/* 6 KB the model actually wrote */</script>
```

| decision | why |
|---|---|
| Engine served from `/r/<id>@<ver>-<hash>.js`, `immutable` | The URL is the digest, so a year-long cache is honest; the second game on that engine costs zero bytes and zero parse. |
| The manifest pins `runtime` + `runtimeVersion` | An engine upgrade can never silently change an old game. |
| The platform **stamps** the runtime; the model only proposes it | A model that omits, misspells or invents an engine would ship a game that never loads (or points at foreign code). `stampRuntime()` rewrites the manifest after generation. |
| `micro` is implicit (no `runtime` key) | Engine-less artifacts stay byte-comparable with everything published before engines existed. |
| CSP is `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:` | The frame's own origin is allowed for `/r/*`; `connect-src 'none'` still forbids every network call from game code. |
| Missing engine → `503 runtime_unavailable` | A loud failure the card can offer Retry for, instead of a blank frame with a silent ReferenceError. |

Prefetch: the feed knows each card's runtime from its manifest and fetches
engines 3–4 cards early on `requestIdleCallback` at `priority: 'low'`, skipping
`saveData`/2G/3G and a 700 KB session budget. The boot animation does the first
one during its 0.7–2.4 s.

Three engines ship, and the planner picks one per game:

| id | served file | raw / gzip | chosen for |
|---|---|---|---|
| `micro` | inlined shim, no engine | ~2 KB gz | grid puzzles, memory, sudoku, tap-timing |
| `phaser4` | `phaser4@4.2.1-…js` | 1,344 / 346 KB | the 2D default: physics, cameras, tweens, particles |
| `babylon` | `babylon@9.36.0-…js` | 1,735 / 411 KB | genuinely 3D mechanics only |

Babylon is not a `dist` file: `runtimes/babylon/entry.js` curates 24 exports and
`scripts/install-runtime.mjs` bundles it with esbuild. Adding a module there is a
byte-cost decision, which is why the list is short and documented (see
`docs/development_docs/runtimes.md`).

## 4. Generation pipeline

```
prompt → plan (runtime chosen here) → art direction → code → static gate
       → smoke gate → playtest gate → visual review → QA critic → metadata
```

Studio saves the plan, design, candidate, checks and delivery data at completed
milestones. Resume reuses those outputs and the same request; it does not resume
tokens inside an interrupted model call. A single attempt has at most three
automatic repairs across its gates. Repairs use exact local replacements in HTML
or Ludra scene JSON; verified work is not replaced by a failed patch. See
[Studio build reliability](development_docs/studio-reliability.md) for the GRIDLOCK
incident, recovery behavior and what has actually been verified.

| gate | proves | cannot see |
|---|---|---|
| static (`validateGame`) | safe, complete, self-contained, manifest valid, ≤500 KB | whether anything runs |
| smoke (`runSmokeTest`) | boots, paints, no uncaught errors, FPS, reacts to a tap | whether the run goes anywhere |
| playtest (`playtest`) | taps move the world, score/end appears, restart works after game over | whether it *looks* like anything |
| visual (`reviewVisual`) | a multimodal model looks at 3 screenshots: player legibility, HUD vs app chrome, dead space, description↔screen match, affordance | whether the mechanic is *fun* |
| QA critic (`reviewGame`) | code-level design review against the playbook | anything visual |

## 5. Algorithms

**Candidates** (`packages/recsys`): content-based, social, trending, fresh,
explore. Trending is computed over a 72-hour window with a rollup-awareness
trick — rolled buckets up to hour `b.t`, raw events from `b.t` on — so a lagging
rollup never reads as zero engagement.

**Trending score**: `(plays15 + 3·likes + 5·remixes) / (impressions + 20)`.

**Ranking**: weighted blend of engagement, recency, social proximity, and
personal affinity; then **MMR** diversity over tags so a feed page is not eight
synthwave runners.

**Feed page size** 10; live iframes limited to `MOUNT_RADIUS = 1` (three at
most); browse-vs-play mode via `engagedGameId` so a tap engages the game and the
rail/✕/Esc release it.

## 6. Performance (measured)

| what | number | how |
|---|---|---|
| micro card: ready, 1× / 4× CPU | 41 ms / 355 ms cold, 55 / 214 ms warm | `pnpm bench:runtimes` |
| Phaser card: ready, 1× / 4× CPU | 718 ms / 3,319 ms cold, 233 / 998 ms warm | same |
| Babylon card (3D runner) | 320 ms / 1,245 ms cold, 265 / 1,157 ms warm | same |
| 3D frame rate | 60 fps on GPU (ANGLE D3D11), 24 fps on SwiftShader | `.artifacts/fps-gpu.ts` |
| micro card size | 3.5–5.2 KB | artifact bytes |
| Phaser engine | 1,344 KB raw / 346 KB gzip | measured, 4.2.1 |
| Feed API | 27–40 ms (production, 16 games) | curl |
| `/` first byte | 6–18 ms (production) | curl |
| Boot animation | appears 300 ms, leaves 1.34 s, once per session | Playwright |
| Test suite | 319 tests, ~9 min serial | `pnpm test` |
| Generation | 5–12 min per game (LLM-bound) | E2E runs |

## 7. Decision log

| # | decision | alternative rejected | cost we accepted |
|---|---|---|---|
| D1 | PGlite over the Postgres wire, not Docker Postgres | real Postgres in dev | one connection, `prepare: false`, no concurrent test+app DB access |
| D2 | Separate `.next` / `.next-dev` build dirs | one dir | two builds on disk |
| D3 | Publishing is its own idempotent step keyed by `(game, sha256)` | publish inside generation | an extra endpoint + pending markers |
| D4 | Stale sessions are a first-class state (`401 session_stale`) | letting the FK fail | every route resolves the viewer first |
| D5 | Artifacts revalidate (`max-age=0`) even though the URL is a hash | immutable artifacts | one 304 per card (the shim changes under a fixed hash) |
| D6 | Engine files are content-addressed and immutable | version-only URLs | must keep old runtime builds forever |
| D7 | Phaser 4 as the default engine, micro as an escape hatch | micro everywhere | +0.3–1.0 s warm start per card |
| D8 | Runtime chosen by the planner, stamped by the platform | free choice / keyword rules | one extra decision in the planner prompt |
| D9 | Playtest asserts "responds + can restart", not "scores in N seconds" | strict score assertions | a slow game can pass while being dull |
| D10 | Visual review is advisory except for *critical* findings | blocking on score | taste never blocks a build |
| D11 | Dead games are `unlisted`, never deleted | delete | hidden-but-reachable content lingers |
| D12 | Chrome insets are the **shim's default** (top 80, right 72, bottom 70), not zero | waiting for the host's `init` | a game that reads `safeArea` once in its constructor still draws in a visible place |
| D13 | Visual review runs on **compositor screenshots** of three moments | one screenshot / DOM read | ~3 s and one model call per build |
| D14 | Babylon ships as a **curated esbuild bundle**, not the UMD build | shipping `babylon.max.js` (8.7 MB) | every 3D byte is paid by every 3D game; the export list is a reviewed surface |
| D15 | 3D games declare HUD in **DOM**, not in the scene | drawing HUD on a plane | a DOM element can use `PlayLoop.safeArea`; a 3D text plane cannot |
| D16 | Audio is content-addressed Opus, never base64 in the artifact | inline base64 WAV | +33 % bytes, and no cache sharing between games |
| D17 | The runtime is **re-stamped after the final repair** | stamping once, right after generation | a QA repair that rewrites the manifest could otherwise ship an artifact that loads no engine |
| D18 | A build that still fails the smoke gate is **not published** | shipping it with a warning | the studio shows an error and Retry instead of the feed showing a dead card |
| D54 | A build writes a **full trace to disk**, not to the database | trusting console output and the DB columns that already existed | `model_runs` and `gen_events` were defined in the schema and written by nothing: no prompt, no response, no latency, no gate verdict survived a build. A trace is megabytes of prompt text — it belongs in a JSONL file read by a person or a script, written as the build runs so a cancelled or crashed build still leaves one |
| D55 | Token counts come from the **gateway**, not from character estimates | counting words and multiplying | `stream_options.include_usage` gives exact prompt/completion tokens per call; an estimate is off by a third, which is the difference between a budget and a guess |
| D56 | Keep the last candidate that passed mandatory gates | replacing it with an unchecked QA rewrite | An optional repair is accepted only when static validation, smoke and gameplay checks pass for its own bytes. A known critical brief mismatch still blocks the build. Parsed HTML can be improved with exact, non-overlapping edits rather than a full rewrite. |
| D57 | Generation has a 360-second end-to-end budget, outside delivery | relying on an idle timeout that resets as tokens stream | Provider stages and worker calls have their own deadlines; optional checks and a single quality repair run only with time left. Mandatory repairs share a capped budget. Small, clearly scoped games skip the separate design call; missing plans fail explicitly rather than building a generic template. |
| D58 | A failed Studio build retains its brief | interpreting “continue” as an isolated prompt | The original brief goes to the coder and reviewer. This originally saved inputs only; D60 adds execution checkpoints. |
| D59 | Studio chats are private records separate from posts | storing all chat state on the game row | A chat survives clarification, first-build failure, reload, and removal of its post. Deleting a conversation does not delete a game. The job ID matches the trace reference; history and operator logs have different deletion lifetimes. See `development_docs/studio-reliability.md`. |
| D60 | Recover the latest unfinished attempt, not a new plan | feeding retry/“continue” back through planning | Resume takes an owner-scoped job ID and copies its private checkpoint into a new attempt. A brief-only rebuild is an explicit action, never the implicit fallback. Migration `0005_studio_checkpoints` and web build `4d1b7ee` verified on the local stack. |
| D61 | Bound browser playtest independently, with cheap frame samples for 2D | treating a 45-second response timeout as a dead worker | The reported draft exceeded 120 seconds on the old worker and passed all 20 taps in about 21 seconds on the isolated fixed worker. Timeout is resumable and not a game defect. See `development_docs/studio-reliability.md`. |
| D62 | Fit a single Studio preview to its actual stage; separate desktop play from app controls | two CSS-hidden/shown iframes, an intrinsically 150px-tall preview, and a wide mobile overlay | Wide screens use a left rail and separate details. Focus removes platform controls without reloading the guest. The old 1920×941 layout measured 150px of preview height in the failing browser probe. See `08-frontend-pwa.md`. |
| D51 | The studio takes a **32k-character brief** | 600 characters | the cap was a text-input guard, not a model limit: it refused a real spec (canvas, WebAudio, phase timings, scoring). The planner, coder and source reviewer all receive the original brief so exact requirements survive planning. |
| D52 | **64k output tokens** per call, every call | 128k | what was asked for, and enough for a ~200 KB artifact in one completion; the continuation loop still splices a second window on when a file runs longer, so the smaller ceiling costs a round-trip only for the biggest builds |
| D53 | **Thinking level** is a per-request choice (default/low/medium/high) | one fixed reasoning budget | `reasoning_effort` is accepted by both studio models on this gateway (verified: low/medium/high all 200). "default" sends nothing, so a model that has no such knob is never sent an unknown field |
| D46 | The studio **asks before it builds**, with a model | sending whatever was typed straight into an eight-minute build | "g" is a keypress that reached send. A front-desk completion decides whether the line is a brief and, if not, returns up to three tap-able questions; the answers are folded into the brief. It degrades open: an unreachable front desk lets the build proceed |
| D47 | **Enter writes a line**; ⌘/Ctrl+Enter sends | Enter submitting the form | a generation takes minutes, so a stray Enter after half an idea must not launch it |
| D48 | **Stop aborts the request**, not just the UI | letting the client walk away | a client-side abort closes the SSE, which fires the request signal, which cancels the in-flight completion and every later one. An orphaned build used to keep a generation slot for eight more minutes |
| D49 | The model is a **request parameter, validated against a config list** | trusting the picker, or hard-coding one model | apps/web/src/lib/studio-models.ts is the list; the route refuses anything off it and falls back to the default. Both ids were checked against the gateway's /models |
| D50 | On a desktop the build lives in a **side panel** | one narrow column on every screen | a phone cannot show chat and game at once; a laptop can, and a 38dvh strip above the composer is not something you can actually play |
| D43 | The playtest gate now sends **two fingers at once** | one finger, one gesture at a time | a twin-stick card holds a joystick and taps fire; every gesture the gate sent before was single-pointer, so a game that evicts the held finger on any lift passed. The probe samples *after* the second finger lifts, because that is where a single-slot implementation dies |
| D44 | Keyboard is forwarded from the host, **one event per press** | nothing, then a shim that dispatched on three targets | desktop players have keys and generated games usually listen for them; dispatching on element+document+window delivered every press three times, so the canvas is the single target and bubbling does the rest |
| D45 | Host input is verified by a **browser script**, not by the playtest | trusting the artifact gate for platform behaviour | the gate posts events into the frame and never touches the card, so a host that delivers one finger looks perfect to it. `pnpm verify:input` drives the real card and asserts the delivered stream |
| D39 | The feed forwards **one pointer per finger**, never one pointer at a time | a single `gesture` ref for the whole card | a twin-stick card holds two fingers: moving left half while firing on the right. The single slot re-tagged every move with the second finger's id and cleared itself when either finger lifted, so the joystick died the moment you touched fire — and stayed dead after you let go |
| D40 | The shim keeps **per-pointer capture and full touch lists** | one `activeTarget` and a one-element `touches` array | a game that reads `e.touches` must see every finger that is down; with one entry it sees fingers appear and vanish instead of being held together |
| D41 | "Tap to play" is a **button** | a status chip that only reported state | it says tap, so it must be tappable: on a desktop there is no other obvious target, and a chip that looks like a control but is a span is why a mouse user concluded the game would not start |
| D42 | Input bugs on the **host** are invisible to the playtest gate | the gate drives the artifact directly | the harness posts pointer events into the frame, so it can prove a game handles two fingers but never that the platform delivers them. Host-level input needs a browser test through the real card, which is what `.artifacts/probe-inframe.ts` is |
| D35 | A Ludra game is **authored as scene JSON**, and every repair is another scene | the model writing free-form HTML | a scene is a few hundred bytes of data the engine validates with paths and fixes; a 60 KB HTML rewrite per repair is how a player ends up with a stranger's game. Measured: 9.7 KB artifact, 321 s end to end, playtest pass first try after one scene repair |
| D36 | Ludra scripts are emitted as an **object literal**, not compiled with `new Function` | a tiny eval shim | the source is already a JS expression, so the browser parses it once; the artifact validator's ban on dynamic code stays true for every engine, and a syntax error is loud at load |
| D37 | A critic reviewing an **engine build reads the scene**, not the wrapper | handing the HTML to QA | QA judged the bootstrap and demanded a requestAnimationFrame loop, an AudioContext and a title screen the engine already owns, then blocked a working game six times. Pointed at the scene, the same critic produced the useful review: no fail state, a 44px gap under a 71px jump, a goal that could soft-lock |
| D38 | **Buttons are tap targets, not a drag surface** | counting "buttons" as wanting a horizontal drag | the drag probe exists to catch a swipe game that ignores swipes; a button game answers to taps, which the tap loop already sends, so the probe was a false positive for every on-screen-button build |
| D32 | Ludra ships as a **shared runtime** (136 KB / 46 KB gzip), not an inlined engine | bundling the engine into every artifact | the engine is identical for every game; the artifact around it measured 4 KB, so inlining would re-download 46 KB per card for nothing |
| D33 | Ludra scripts are **parenthesised object expressions**, compiled at boot | ES modules with imports | the artifact has no bundler and no import map; an expression is one `new Function` call, and a declaration (or an `export`) is rejected at validation instead of failing silently at play time |
| D34 | A Google font reference is a **validation error** in a Ludra scene | trusting the engine's font list | our CSP has no remote `style-src`/`font-src`, so the font silently falls back — a visual defect with no error to catch |
| D29 | Every artifact declares a **`hint`** — one line saying what the input *does* — and the feed shows it over the first frame | showing `controls` alone, or nothing | "mixed" is accurate and useless; the player has to discover that a runner changes lane by swiping, and an ignored swipe reads as a broken card |
| D30 | The playtest sends a **paced horizontal drag** and fails a game that declares swipe/drag/mixed/joystick/buttons without responding to it | the tap loop alone | every gesture in the gate was a tap, so a game that ignored left/right passed the gate and shipped — this is the exact bug the feed reported |
| D31 | The 3D runner template ships **three lanes** (swipe to change, tap to jump) | a jump-only archetype | the coder copies the template; a jump-only reference produced jump-only runners, and the road makes the omission obvious |
| D25 | Models are **rewritten to be self-contained** at ingest (external textures inlined into the binary chunk) | publishing the pack's `Textures/` folder beside `/a/` | every Kenney kit references `Textures/colormap.png`; the path collides across kits and does not exist on the play origin, so the model 404s inside the frame |
| D26 | `/a/` and `/r/` send `Access-Control-Allow-Origin: *` | relying on same-origin | a `sandbox="allow-scripts"` frame has an opaque origin, so its own asset requests are cross-origin: `<img>` renders but the glTF loader's XHR is blocked |
| D27 | The smoke fps floor is **15 for a 3D document**, 30 otherwise | one floor for everything | the gate runs on SwiftShader where a good Babylon scene measures ~19 fps (60 on hardware); holding 3D to 30 is an unconvergeable repair loop |
| D28 | The coder prompt lists the **exact** `window.BABYLON` surface and names what is absent | letting the model discover it | `SolidParticleSystem is not a constructor` cost a full repair pass |
| D22 | The artifact carries its own **`pl-plan` block** and section markers | relying on the message history | six repair passes rewrite a 60 KB file; anything the model decided four turns ago is only recoverable if it is inside the artifact |
| D23 | Repairs receive a **journal** of what earlier passes fixed | one prompt per defect | without it a repair reverts the previous fix (this is how the assets and the runtime stamp disappeared) |
| D24 | Rules are repeated **immediately before the document** | only at the top of the system prompt | after 40 KB of code, the top of the window is a long way away |
| D20 | Models are **published as-is** (`<sha16>.glb`, `model/gltf-binary`) | re-encoding meshes at ingest | a GLB is already a packed container; re-exporting is a modelling decision, and `@gltf-transform` DRACO would need a decoder shipped to every client |
| D21 | The Babylon runtime now **includes the glTF loader** (944 KB gzip vs 413 KB) | two runtime ids | without it the 108 catalogue models are unreachable; the cost is paid once per browser and shared by every 3D card. Split into `babylon` / `babylon-gltf` ids if 3D cards ever need the cheap variant |
| D19 | The version's stored manifest is the **artifact's** pl-manifest | storing `{metadata, spec}` | generated games were invisible to runtime prefetch until a backfill read the artifacts |

## 8. Findings (bugs the gates caught, in order of how much they taught)

1. **Phaser 4 never calls `update()` on a plain object scene.** It renders one
   frame, reports 60 fps and freezes. Must be `class extends Phaser.Scene`.
2. **A `ReferenceError` inside `update()` freezes the world one frame after it
   throws** — the game looks loaded, and every pixel is the same.
3. **Four of eight template games had no way back after game over** in the live
   feed (stale artifacts). Republished as v2.
4. **Two generated games were completely frozen** (0 frame changes on input).
   Unlisted by `quarantine-unplayable.ts`.
5. **Most generated games never reported their score during play**, so the host
   HUD and the playtest could not see progress. Templates now report at 2 Hz and
   the coder prompt requires it.
6. **A QA repair could strip the stamped runtime.** The artifact then loads no
   engine and paints nothing; the manifest said `babylon` while the page had no
   `BABYLON`. Stamping is now the last write before metadata, and a build that
   fails the smoke gate after all repairs throws instead of publishing.
7. **The coder prompt forbade the thing we were asking for**: "no external images,
   use Canvas 2D" sat above the asset catalogue. Fixed — `/a/` is the one allowed
   network reference, and the rendering instruction defers to the RUNTIME block.
8. **`canvas.toDataURL()` is blank on WebGL canvases** — the old interactivity
   check was a false pass for every engine game. Capture and playtest now use
   compositor screenshots.
7. **The playtest harness 404'd the engine** when replaying a worker-served
   artifact on its own port, and silently tested the fallback. Fixed by proxying
   `/r/*` to the play origin.
8. **Visual review of "Neon Dead Highway" (the game in the user's screenshot)**
   scored 4/10: no zombies or traffic on screen despite the description, score
   and distance under the app's 72px profile row, nitro meter inside the right
   icon rail, and the opening screen saying "DRAG" while the card says "tap".

### What the visual gate has already fixed

| game | finding | fix |
|---|---|---|
| all 15 | HUD/timer under the 72px profile row (10 games) | host sends real insets; shim defaults to them; prompt requires entities to respect them |
| Flappy | no game-over screen, no restart, loop stopped on death | overlay + tap-to-restart; loop keeps running |
| Flappy | bird could fly into the chrome band, pipes hung from y=0 | playfield ceiling = `safeArea.top + 8` |
| Flappy | died during the opening second | physics starts on the first tap |
| Shooter | enemies spawn under the right rail | prompt: entity bounds inside `width - safeArea.right` (regen pending) |
| Neon Dead Highway | screen shows no zombies or traffic, contradicts its card | queued for regeneration |

The reviewer is a model, not a measurement: on one Flappy frame it claimed the
bird was "half off the left edge" when pixel inspection put it at x≈117/390.
Mitigations now in place — numbered screenshots, explicit canvas dimensions, and
`scripts/probe-visual.ts` dumps every frame to `.artifacts/shots/` so any claim
can be checked against the actual PNG.

## 9. Assets

Built, not planned. See `docs/development_docs/assets.md` for the contract.

| piece | where | status |
|---|---|---|
| registry (licence, tags, hashes, search, budgets) | `packages/assets/src/registry.ts` | done, 11 tests |
| compressor (sharp: WebP, pixel-art detection, resize) | `packages/assets/src/optimize.ts` | done |
| idempotent ingest + index | `packages/assets/src/ingest.ts` | done |
| starter pack (12 items, CC0, ours) | `packages/assets/src/starter.ts` | ingested |
| serving `/a/<sha16>.webp` immutable | `apps/play-worker/src/app.ts` | done, CSP `img-src 'self'` |
| catalogue handed to the coder | `packages/ai/src/generator.ts` | done |
| nearest-neighbour sprite drawing | `packages/sdk` `loadImage` / `drawSprite` | done, verified visually |

Catalogue: **18 assets — 12 images + 6 synthesised sound effects — 34.7 KB total;
inlining the same bytes would be 46.2 KB** (+33 %, and no cross-game caching).
Largest image: `neon_grid`, 9.2 KB at 541×1170. Largest sound: `sfx_explode`,
2.8 KB of Opus.

Audio goes through the same pipeline: a 16-bit WAV synthesised in
`packages/assets/src/sounds.ts` → FFmpeg → Ogg/Opus at 48 kbps mono → 1–3 KB per
effect. Determinism matters here: the Ogg muxer randomises the stream serial, so
`steadyOggSerial()` zeroes it and recomputes the page CRC — otherwise every
ingest would mint a new URL for an identical sound. Ingestion is verified
idempotent by a test that runs twice and asserts zero writes the second time.

Not done: 3D assets (KTX2/Meshopt wait for a 3D game that needs models), the
Kenney import (the `--dir` flag exists; kenney.nl gates downloads behind a
donation interstitial, so that is a manual download once), and budget
enforcement in the publish path.

### Engine ablation: Phaser vs Babylon vs micro

| | bytes raw | bytes gzip | boot (cold 1× / 4×) | boot (warm 1× / 4×) |
|---|---|---|---|---|
| micro (inlined shim, no engine) | ~6 KB per game | ~2 KB | 119 / 654 ms | 56 / 329 ms |
| Phaser 4.2.1 + game | 1,344 KB engine | 346 KB | 828 / 4,542 ms | 226 / 1,017 ms |
| Babylon core, minimal 3D scene | 1,732 KB | 401 KB | 175 / 308 ms* | 140 / 321 ms* |

\* Babylon's figure covers engine construction plus one rendered frame of a box
with one light and one camera — not a game. It is **not** comparable to the Phaser
row (which boots a whole game), and it was served from localhost with no network
throttle, so the 1.7 MB is effectively free in that measurement.

What the sizes do tell us, and what matters for the decision: Babylon, imported
per module (`@babylonjs/core/Engines/engine`, `.../scene`, ...), tree-shakes to
**401 KB gzip for a usable 3D scene** — not the 1.9 MB often quoted. That is +55 KB
over Phaser and buys a second dimension. A real Babylon ablation still needs a
template + published runtime + the same game-driven benchmark; that is the next
step, not something this table settles.

## 9b. Verified end to end (2026-11-14)

A real prompt — "a 3D low-poly runner: a glowing cube sprints down a neon highway,
tap to jump the blocks, collect coins" — through the whole pipeline:

| step | result |
|---|---|
| planner | `babylon` 9.36.0, reason: genuinely three-dimensional chase camera |
| generation | 783 s, 1 repair (smoke gate caught a bad first build) |
| smoke | pass |
| playtest | 12/12 taps changed the world, score 0 → 75, no errors |
| visual | coherent neon runner: road, dashed centre line, player cube, distance HUD, coin counter |
| manifest | `runtime:"babylon"`, `assets:[coin, sfx_coin, sfx_jump, sfx_explode, sfx_click]` |
| served | `/r/babylon@9.36.0-99b6faf96fee42ba.js` injected, `/a/df22c812ddd664fa.webp` drawn |

That single game exercises every layer added in this pass: engine choice, engine
pinning, sprite catalogue, sound catalogue, the four gates and the serve path.

## 10. Known gaps

- Studio is still a staged server pipeline, not the browser ReAct agent. Checkpoints do not reconnect an open SSE stream or recover partial model output from old attempts. Live-provider success/latency at scale is not yet measured.
- 3D cards run at 14 fps under the headless software rasteriser at 4× CPU (58–61
  fps for 2D). Not a phone measurement, but a real signal: a 3D card is the only
  class that can miss frame budget, so it should stay out of the default feed mix.
- Visual sweep of the live feed: 8 of 16 games have a critical finding (was 5 of
  15 before the safe-area fix). The remaining ones are content problems — empty
  playfields, missing entities — not layout bugs, and they need regeneration.
- Fun/balance is unmeasured. No playtest agent that plays to a goal, no
  difficulty telemetry.
- The visual reviewer sees three stills, not motion — it cannot judge game feel.
- The splash prefetches `phaser4` unconditionally instead of reading the first
  page's manifests.
- `pickTemplateFromPrompt` is still a keyword matcher (violates the
  no-keyword-whitelist rule it should follow).
- No moderation queue; reports go to a table, nothing triages them.
- Everything runs on PGlite: no vector index at scale, one connection.
- CI has no `pnpm build` step; the gates run on the worker, so CI exercises
  logic, not playability.

## 11. Next

1. Run the visual gate on the whole feed and re-generate the worst cards.
2. Measure live checkpoint recovery and patch quality across real briefs and both Studio models.
3. Asset registry + Kenney subset + inline budget check (Section 9).
4. A playtest agent that tries to reach the goal, not just to touch the screen.
5. Replace the keyword template matcher with a model call, cached to disk.

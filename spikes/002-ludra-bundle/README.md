# Spike 002 — can we ship a Ludra game as one self-contained HTML?

**Question.** Given a Ludra scene, when we bundle `@ludra/core`'s browser entry ourselves,
then we get a single HTML artifact that boots, renders, responds to input and makes no
network requests — without Ludra's Node CLI and without waiting for its single-file export.

**Why it matters.** Ludra is the engine in the plan whose value is *provable* gameplay
(deterministic simulation, scripted inputs, assertions). Its CLI needs Node 22+, and its
single-file web build is still a roadmap item. If the browser entry can be packaged by us,
Ludra becomes a fourth real engine instead of an aspiration; if not, it stays a checkbox.

| | |
|---|---|
| Engine | `@ludra/core` 0.97.0 (`./browser` entry, zero dependencies) |
| Packager | esbuild → one IIFE, inlined into HTML by `build.mjs` |
| Scene | 4 entities, hand-written from `COMPONENTS` (player, ground, coin, goal) |
| Driver | Playwright, `file://` load with every non-file request aborted |

## What it did

```
html:            138 KB raw / 47.0 KB gzip   (engine + scene, everything inline)
started:         true
movedWhenHoldingRight: true                  (frames differ after a 600 ms key hold)
blockedNetworkRequests: []                   (nothing tried to fetch)
pageErrors:      []
```

The validator also worked exactly as advertised, which matters more than the screenshot:

```
entities[2].components.body.sensor
  Entity "coin" has "collectible" but a solid body, so players would bump into it
  instead of picking it up.
  fix: Set "sensor": true on its body.
```

Every diagnostic carried a JSON path and a concrete fix. That is a repair prompt the model
can act on without our gate having to translate it.

## Verdict: VALIDATED (packaging), with one contract finding

### What worked

- **138 KB / 47 KB gzip for the entire engine plus the game.** For comparison: Phaser is
  344 KB gzip as a shared runtime, Babylon 944 KB. A Ludra game is *cheaper than a Phaser
  game* even though it carries its engine, because there is no engine to download at all.
- **`startGame(canvas, scene, options)` takes our loaders**: `assetUrl`, `loadScript`,
  `loadScene` are all overridable, so inline data replaces URLs. That is the hook a
  single-file build needs, and it exists in 0.97.0 today.
- **`validateScene` is a free gate**: machine-readable diagnostics with fixes, no browser.
- **No network at runtime.** With every non-`file://` request aborted, the game still
  booted and played.

### The finding that changes our contract

The engine ships a Google Fonts loader: `https://fonts.googleapis.com/css2` appears in the
bundle. Our artifact CSP has no remote `style-src` or `font-src`, so a scene declaring
`fonts: { pixel: "google" }` would silently lose its font — a visual defect with no error.

**Rule for the adapter:** reject `"google"` in `scene.fonts` at validation time and tell
the model to use a system font or ship a `.woff2`. Do not let a gate discover it in a
screenshot.

### What didn't (yet)

- **Scripts.** This scene has no TypeScript scripts. The `loadScript` hook is untested, and
  scripts are where Ludra games keep their real logic — top of the queue for the adapter.
- **Assets.** No images or audio. They must arrive as data URLs through `assetUrl`, and
  that needs a size budget check.
- **Deterministic tests in the browser.** The engine's `simulate()` is exported and needs no
  DOM, so a Worker test runner looks feasible — unproven.
- **3D.** `@ludra/three` + `@ludra/physics` were not touched.

### Recommendation for the real build

1. `packages/engines/ludra`: `bundleLudraGame(scene, scripts, assets) → html`, replacing
   the spike's hand-written entry with a template that wires `loadScript` and `assetUrl`.
2. Validation first: `validateScene` + the google-fonts rule + our manifest checks, all
   before any browser opens.
3. Only then flip `RUNTIMES.ludra.available` to true and let `selectRuntime` choose it for
   `deterministicTests` briefs — with the measured 47 KB recorded as `approxGzipBytes`.

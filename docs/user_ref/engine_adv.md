Since I am planning to load it only once and use it for all games , is there any better gameengine within the 5-7 MB limit (also let me know if we chould use hybrid / ensemble of multiple game engines ...)...?

Yes. With a 5–7 MB budget and a shared runtime, you have considerably better options than LittleJS. In fact, I'd reconsider your original choice of a custom micro-runtime.

My recommendation is to evaluate Phaser 4, PixiJS 8, Excalibur, and Babylon.js, then potentially use a modular, multi-engine architecture.

There is also an important correction to the earlier size estimates: Phaser is considerably smaller after production minification and compression than the previous comparison suggested.

For example, the Phaser package currently reports approximately:

- Full production build: 1.29 MB minified
- Full production build: 345 KB gzip-compressed

So Phaser is nowhere near a 5–7 MB limit when measured as a production network download.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://www.npmjs.com\&sz=32)

npm+1



# 1. The strongest candidates

## Engine comparison for your platform

The following sizes refer to different measurements, so don't compare raw, minified, and gzip sizes as if they were equivalent.

| Engine     | Type                | Published size reference                    | Best use                     |
| ---------- | ------------------- | ------------------------------------------- | ---------------------------- |
| Phaser 4   | Complete 2D engine  | 1.29 MB min / 345 KB gzip                   | General casual games         |
| PixiJS 8   | 2D renderer         | 913 KB minified standalone                  | Graphics-heavy 2D            |
| Excalibur  | Complete 2D engine  | 148 KB min + gzip                           | Lightweight 2D               |
| LittleJS   | 2D + 3D engine      | 135 KB gzip full build (project-reported)   | Tiny games, 2D and modest 3D |
| Babylon.js | Complete 3D engine  | 1.5–3 MB minified with typical tree-shaking | 3D games                     |
| Three.js   | 3D renderer/library | Build-dependent                             | Custom 3D experiences        |

Sources: Phaser's package documentation, PixiJS's v8.23.0 distribution, Excalibur's bundle analysis, LittleJS's repository, and Babylon's tree-shaking guide.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://www.npmjs.com\&sz=32)

npm+5



### 1. Phaser 4 — my strongest general-purpose choice

[Phaser 4 released with major rendering improvements](https://images.openai.com/static-rsc-4/VnmWPNy-gRVdec_9LhKKDyDc60vX5wmSNTdX2iuavKcRwByVEg67K9TKyztpZneJGuELF4rjDkLnakv_hhtdzGpQKgYew5oQdhpiTciVUXplqgYEVXlFIPrIhHRPzDEmtaeZhct3mCcy-Iv-8r6r5iGYysD9NU4S6MVpA4CT2No?purpose=inline)

Phaser 4

Best general-purpose 2D

[Documentation](https://phaser.io/oss/docs/?utm_source=chatgpt.com)

Phaser 4 launched in April 2026 and introduced a rebuilt WebGL renderer, render nodes, unified filters, and GPU-powered rendering features.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://phaser.io\&sz=32)

Phaser+1



Its main advantage for your application is that you get a complete system:

- Arcade Physics and Matter Physics.
- Sprite animation and asset management.
- Scene management.
- Input and touch controls.
- Camera systems.
- Particle effects and filters.
- Tilemaps and tweens.

It also has an established ecosystem, large collection of examples, and API documentation that makes it a strong candidate for AI-generated code.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://www.phaser.io\&sz=32)

Phaser+2



My recommendation: Use Phaser 4 for the majority of 2D games: platformers, runners, puzzle games, arcade games, tower defense, etc.

Its limitation is important: Phaser 4 is a 2D engine, not a complete 3D engine.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://phaser.io\&sz=32)

Phaser



### 2. PixiJS 8 — when rendering quality matters

[Poki for Developers - Reach the world on web](https://images.openai.com/static-rsc-4/9ArPFsUcy3bX0SEi89rhCBuFe9WkB3Vho5r3CJc4DGEgwJ-MdPiC9tt8d3xkv7UG0LDhe9Ow1hlZKVOHTLMIXAUoB1Qj60LDZpndPLYsHuSnZr3M_wU1_Bb2rWit8fUAqlQHyycz_khgDjCjPAz3sPSvhS86Dngdlub9DL9T9SE?purpose=inline)

PixiJS

Best graphics foundation

[Documentation](https://pixijs.com/?utm_source=chatgpt.com)

PixiJS 8.23.0 has a standalone minified distribution of approximately 913 KB.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://sourceforge.net\&sz=32)

Browse /v8.23.0 at SourceForge.net+1



It provides a powerful rendering layer, including:

- Sprites and textures.
- Scene graph.
- Filters and shaders.
- Particle rendering.
- WebGL and WebGPU rendering.
- Asset loading and event handling.

But there's a distinction: PixiJS explicitly describes itself as a rendering or creation engine rather than a complete game engine.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://pixijs.com\&sz=32)

pixijs.com



You would need to add your own systems for physics, gameplay architecture, game state and other features.

My recommendation: Don't use PixiJS alongside Phaser just because both fit your budget. They overlap significantly. Consider PixiJS instead of Phaser when you want to own more of the gameplay architecture.

### 3. Excalibur — a very interesting lightweight alternative

[NPC AI planning with GOAP | Excalibur.js](https://images.openai.com/static-rsc-4/jxUMdFEAaLEqHkgBnnd2HR3URLhthtPssplQeRFFd8vhc7KyyjvGGt5KD1hXvL1DtMlLC5goACfjPdU03uDmtHV_pnYt4W90YXC1k4NtVyUr9YYBwvii3RnPmurm0fNvaJpbwO42JsA8ghHJ_JPbMPtH_ETHUulkSl3EOWpZuRk?purpose=inline)

Excalibur.js

Lightweight 2D engine

[Documentation](https://excaliburjs.com/?utm_source=chatgpt.com)

Excalibur is a complete 2D engine with actors, scenes, physics, input, loaders and an action system.

Its published bundle estimate is approximately 148 KB minified and gzipped. It uses Canvas for drawing.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://bestofjs.org\&sz=32)

Excalibur+1



Advantages:

- Small bundle.
- Clean game-object model.
- Built-in physics and scene handling.
- Active project with a good architecture.

Disadvantages:

- TypeScript-first ecosystem.
- Smaller pool of examples than Phaser.
- Less suitable if you want a GPU-first rendering pipeline.

My recommendation: Worth benchmarking against Phaser for simple 2D games, especially if startup size is an important metric.

### 4. LittleJS — more capable than its size suggests

[LittleJS Documentation](https://images.openai.com/static-rsc-4/Yshl_fZGG2wpDa5rU-0MEbVkL0fmNvEHN32TWDrWRvdrmwC97KuS9rQKofAv64-5lmrNJ8ND8aJM8v7XAy5mXBH8lPV9RMjy0YvKvYGiOfo5OUcfMxw6k4SnPV0jYR3dYIM9LU7OC6rp2zqWmtjMjYxfIGYEV_WJPCrEiCn2oSM?purpose=inline)

LittleJS

Best lightweight versatility

[GitHub](https://github.com/KilledByAPixel/LittleJS?utm_source=chatgpt.com)

I would not discard LittleJS.

Its current repository describes a hybrid WebGL2/Canvas2D renderer and built-in 2D and 3D facilities, including physics, audio, lighting, particles and level editing. It also has AI-oriented documentation and examples.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

GitHub+1



There is even an optional Three.js rendering plugin.

The project reports approximately 135 KB gzip for its full minified build, while Vite tree-shaking can reduce a small 2D game to about 26 KB gzip. These are project-reported figures, not a guarantee for every game or build.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

GitHub+1



My recommendation: If you want a common lightweight runtime for casual 2D games and relatively simple 3D mini-games, this deserves to stay on your shortlist.

### 5. Babylon.js — for the 3D side

[Babylon JS Viewer](https://images.openai.com/static-rsc-4/2d7nbyI33IFONF-wlTPWELbhqMWRoxkkKLWk7m6wq5cRpYQul2D-fzsMn1B5Dxl7ZT-_QtzveT9BcZ2Rb0BqwIishSbddg6of9nK5BvA9oOXvvELhcTX7kR-4-w01fpcjKF9r9sIVuexiBPhta1iIzUVRVh0qy00mvKytDYK7s8?purpose=inline)

Babylon.js

Best full 3D candidate

[Website](https://www.babylonjs.com/?utm_source=chatgpt.com)

Babylon is a much more complete 3D development environment.

It offers:

- 3D scenes and cameras.
- Materials and lighting.
- Physics integrations.
- Animation.
- Particle systems.
- WebGL and WebGPU.
- Asset and model loading.

Its official documentation estimates approximately 1.5–3 MB minified for typical tree-shaken applications, versus 6+ MB for the entire core package.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://doc.babylonjs.com\&sz=32)

Babylon.js Documentation



My recommendation: Use it selectively for creators who generate 3D games: 3D racing, physics toys, obstacle courses, miniature worlds and similar experiences.

Don't load it for every 2D game.

# 2. Should you use a hybrid / ensemble of engines?

Yes, but I'd use a modular multi-engine architecture rather than running multiple engines together.

There are two different concepts here.

### A. Multiple engines downloaded into one runtime

For example:

```
Shared Game Runtime
│
├── Phaser 4
├── PixiJS
├── LittleJS
├── Babylon.js
└── Three.js
```

This sounds attractive because every creator can make anything.

But there are problems:

- Multiple rendering systems.
- Multiple asset loaders.
- Separate game loops.
- Duplicate input handling.
- Different scene-management models.
- Larger code and memory footprint.
- More complex AI generation and testing.

You would be maintaining several separate ecosystems.

I wouldn't use this as your initial architecture.

### B. Multiple engines behind one common SDK

This is what I recommend.

```
                  PLAY PLATFORM
                        │
                 GAME RUNTIME HOST
                        │
                  ENGINE SELECTOR
                        │
           ┌────────────┼────────────┐
           │            │            │
       2D GAMES     LIGHT 3D      FULL 3D
           │            │            │
        Phaser 4      LittleJS    Babylon.js
           │            │            │
           └────────────┼────────────┘
                        │
                 PLATFORM SDK
                        │
          ┌─────────────┼────────────┐
          │             │            │
       Leaderboard    Progress    Analytics
```

The key idea is that all engines implement the same platform contract.

For example:

```
const engineAdapter = {
    mount,
    pause,
    resume,
    restart,
    resize,
    dispose,
    submitScore
};
```

Internally, Phaser, LittleJS and Babylon can implement these methods differently.

The rest of your platform doesn't need to care.

# 3. The architecture I would actually implement

For your specific product, I'd start with this:

# Recommended engine lineup

Phaser 4

Default

Most 2D games: platformers, runners, shooters, puzzle games, arcade games.

Babylon.js

On demand

Complex 3D games: racing, 3D physics, miniature worlds and interactive environments.

LittleJS

Alternative

A lightweight alternative for creators making simple 2D and modest 3D games. Evaluate it against Phaser before committing.

I'd use Phaser 4 and Babylon.js as the initial two engine adapters. I would not include PixiJS or Excalibur in the production runtime initially.

Why?

Phaser already provides most of what you'll need for 2D games. PixiJS duplicates much of its rendering responsibility, and Excalibur duplicates much of its gameplay responsibility.

You gain relatively little from downloading all three.

## 4. How to load the engines only when needed

Your game manifest can determine which engine gets loaded.

For example:

Game A: Flappy Bird

```
{
  "engine": "phaser4",
  "version": "4.2.1",
  "genre": "arcade",
  "features": ["sprites", "arcade-physics"]
}
```

Game B: 3D racing

```
{
  "engine": "babylon",
  "version": "pinned-version",
  "genre": "racing",
  "features": ["3d", "physics", "camera"]
}
```

Game C: Lightweight pixel game

```
{
  "engine": "littlejs",
  "version": "pinned-version",
  "genre": "arcade",
  "features": ["sprites", "input"]
}
```

Then implement an engine registry:

```
const engineRegistry = {
    phaser4: () => import("./engines/phaser4.js"),

    littlejs: () => import("./engines/littlejs.js"),

    babylon: () => import("./engines/babylon.js")
};

async function loadGameEngine(manifest) {
    const loadEngine = engineRegistry[manifest.engine];

    if (!loadEngine) {
        throw new Error("Unsupported game engine");
    }

    return loadEngine();
}
```

The important part is that the game manifest can only select engines and versions you've explicitly approved. Never allow creator code to supply arbitrary executable engine URLs.

### How this interacts with your scrolling feed

## Example: scrolling through games

1. Game A appears

   Phaser is loaded from your CDN and cached.
2. User scrolls to Game B

   Another Phaser game uses the same cached runtime. Only its game code and assets need loading.
3. User scrolls to Game C

   LittleJS is fetched only now, and subsequently cached.
4. User scrolls to Game D

   A Babylon.js module is loaded only when a 3D game is encountered.

Use versioned runtime URLs and long-lived immutable caching. You can reuse the downloaded engine files between games, even when you create a fresh execution context for each game.

One security distinction matters here: reuse the cached engine files, not necessarily the same JavaScript execution context. A fresh sandboxed game iframe prevents one creator's code from leaving global variables, event handlers or other unwanted state behind for the next game.

# 5. There's one more engine you should know about: Phaser AE

[Phaser — Describe a game. Play it today. | Phaser](https://images.openai.com/static-rsc-4/DFWf3UYtbvymz-pfICePMI0MHPFFTMJLDX1kX6XG6bP6mbaOa9Z4CdLWeoA0LJVeYF4jCT3b5BSMHqHr7RtMd6sxoNeD3zwB10wgDiP358mT7fhxmLwcVgu-kvmLuVLuqcqSoRRm3GUpI7T3rJBcT9FXLMCCSByMBC4RApG4U-4?purpose=inline)

Phaser AE

Designed for AI agents

[Engine architecture](https://phaser.io/kernel?utm_source=chatgpt.com)

This is particularly interesting because it was designed around the exact problem you're solving.

Its architecture has:

- A small core kernel.
- Modular expansion packs.
- Separate 2D, 3D and vector rendering systems.
- WebGPU with WebGL2 fallback.
- Deterministic simulation for repeatable gameplay.
- Documentation specifically designed for coding agents.

The current published kernel describes 53 files, 26 modules and 358 expansion packs.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://phaser.io\&sz=32)

Phaser+1



However, there's a licensing issue you must not overlook.

Phaser AE uses the PolyForm Shield license. Its additional permission allows people to create and commercially sell games, but excludes products whose purpose is to let other people create games or interactive software, unless Phaser Studio provides a commercial licence. Your platform falls directly into that category.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://www.phaser.io\&sz=32)

Phaser+1



So I'd investigate this with Phaser Studio, but wouldn't build your business around Phaser AE without an explicit commercial licence.

Standard Phaser 4 is MIT-licensed and does not have that restriction.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://phaser.io\&sz=32)

Phaser



# 6. What about the 5–7 MB budget?

I'd separate your budget into three independent categories.

| Resource                             | Recommended initial target |
| ------------------------------------ | -------------------------- |
| Shared engine JS, compressed         | Under 1 MB                 |
| Game-specific JavaScript, compressed | Under 100 KB               |
| Initial playable game assets         | 1–3 MB                     |
| Total first-play transfer            | Ideally 2–4 MB             |

These are my proposed product performance targets, not engine requirements.

Why not use all 7 MB for the engine?

Because your users are going to scroll through games. They shouldn't be downloading several megabytes of JavaScript every time they open a new game.

Also, images, audio and 3D models can consume more bandwidth than the engine itself.

For assets, I'd implement:

- Texture atlases to combine sprites.
- WebP/AVIF images where appropriate.
- Audio loaded on demand.
- Compressed glTF for 3D models.
- Preloading only the next game in the feed.

# 7. How I'd benchmark before committing

I'd build the same five games in Phaser 4 and LittleJS:

| Test game           | What it tests                        |
| ------------------- | ------------------------------------ |
| Flappy Bird         | Basic physics and input              |
| Subway-style runner | Collision, animation and camera      |
| Tower defense       | Thousands of objects and pathfinding |
| Match-3             | Grid operations and animations       |
| Simple 3D racing    | 3D rendering and asset loading       |

Measure:

1. Compressed JavaScript bundle size.
2. Time to first playable frame.
3. Average FPS on a low-end Android phone.
4. Memory consumption after five games.
5. AI generation success rate on the same prompts.
6. Time and effort required to fix generated games.

This last measurement is particularly important. An engine that is 100 KB smaller but produces significantly more AI-generated bugs may be a worse choice.

# My final verdict

# What I'd build for your platform

## Phaser 4 + Babylon.js

Primary architecture

- Phaser 4 for 2D.
- Babylon.js for advanced 3D.
- One common Game SDK.
- Lazy-loaded, versioned engine adapters.
- Cached engine bundles.
- Isolated iframe per game execution.

## LittleJS

Alternative worth benchmarking

Try using LittleJS alone if your games are predominantly casual, lightweight and relatively simple. It may eliminate the need for a second engine entirely.

One final architectural recommendation: Don't expose Phaser, Babylon or LittleJS directly to creators as your public API. Build your own `Play SDK` on top of them. The AI should generate games against your stable SDK, while your platform chooses the underlying engine.

This gives you the freedom to replace Phaser with something better in the future without breaking thousands of published games.

Useful starting points:

- [Phaser 4 repository](https://github.com/phaserjs/phaser?utm_source=chatgpt.com)
- [LittleJS repository and AI tools](https://github.com/KilledByAPixel/LittleJS?utm_source=chatgpt.com)
- [Babylon.js documentation](https://doc.babylonjs.com/?utm_source=chatgpt.com)
- [PixiJS documentation](https://pixijs.com/?utm_source=chatgpt.com)
- [Phaser AE architecture](https://phaser.io/kernel?utm_source=chatgpt.com)

My preference is to build a small proof of concept with Phaser 4 and LittleJS before committing to either. Your real differentiator will be how reliably AI can generate games that run instantly in your feed, not how many engine features you can bundle.
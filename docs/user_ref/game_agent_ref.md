now, build me the complete vibe-gameagent / harness architectures (it support Phaser4 , Babylon , Ludra , direct-html (for very simple games) , ..and asset-libs too). ...

# **VibeGameAgent — complete system architecture**

I'd build this as a **multi-engine, multimodal coding-agent platform with a deterministic game-development harness**.

The objective is to let a creator say:

> Make a cute 2D platformer using this reference image. Use the character in my uploaded sprite sheet, make the levels progressively difficult, add sound effects, and make it playable on mobile.

The system should independently figure out:

- Which game engine to use.
- Which assets to retrieve or generate.
- How to structure the project.
- How to implement the mechanics.
- How to execute and playtest it.
- How to identify visual and functional problems.
- How to fix the problems.
- How to produce a small, publishable HTML game.

I'd give the system the name **VibeGameAgent**, and organize it into five major subsystems:

# **VibeGameAgent**

MULTIMODAL GAME CREATION & VERIFICATION SYSTEM

**Agent Core**

Planning, reasoning, coding, editing, sessions

**Engine Runtime**

Phaser 4, Babylon.js, Ludra, Direct HTML

**Asset Intelligence**

Kenney, Quaternius, generated assets, optimization

**Verification Harness**

Builds, gameplay tests, screenshots, visual QA

**Publishing & Artifact System**

HTML builds, dependency manifests, versioning, CDN publishing and size enforcement

## **1. Top-level architecture**

I recommend keeping the creator-facing application, the agent runtime, and the game execution runtime separate.

\#chatgpt-mermaid-\_r_a51\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_a51\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_a51\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_a51\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_a51\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a51\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_a51\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_a51\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_a51\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_a51\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_a51\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_a51\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_a51\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_a51\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_a51\_ p{margin:0;}#chatgpt-mermaid-\_r_a51\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a51\_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a51\_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a51\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_a51\_ .label text,#chatgpt-mermaid-\_r_a51\_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a51\_ .node rect,#chatgpt-mermaid-\_r_a51\_ .node circle,#chatgpt-mermaid-\_r_a51\_ .node ellipse,#chatgpt-mermaid-\_r_a51\_ .node polygon,#chatgpt-mermaid-\_r_a51\_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-\_r_a51\_ .rough-node .label text,#chatgpt-mermaid-\_r_a51\_ .node .label text,#chatgpt-mermaid-\_r_a51\_ .image-shape .label,#chatgpt-mermaid-\_r_a51\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_a51\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_a51\_ .rough-node .label,#chatgpt-mermaid-\_r_a51\_ .node .label,#chatgpt-mermaid-\_r_a51\_ .image-shape .label,#chatgpt-mermaid-\_r_a51\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_a51\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_a51\_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_a51\_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_a51\_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-\_r_a51\_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-\_r_a51\_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_a51\_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_a51\_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_a51\_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-\_r_a51\_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_a51\_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a51\_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a51\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_a51\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a51\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_a51\_ .icon-shape,#chatgpt-mermaid-\_r_a51\_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_a51\_ .icon-shape p,#chatgpt-mermaid-\_r_a51\_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-\_r_a51\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_a51\_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_a51\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_a51\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_a51\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_a51\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_a51\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_a51\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_a51\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_a51\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_a51\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_a51\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_a51\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_a51\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_a51\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_a51\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_a51\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_a51\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_a51\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_a51\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_a51\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_a51\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_a51\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_a51\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_a51\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_a51\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-\_r_a51\_ .node rect,#chatgpt-mermaid-\_r_a51\_ .node circle,#chatgpt-mermaid-\_r_a51\_ .node ellipse,#chatgpt-mermaid-\_r_a51\_ .node polygon,#chatgpt-mermaid-\_r_a51\_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_a51\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_a51\_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_a51\_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_a51\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_a51\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Creator - Next.js UIAPI Gateway - Node.jsPostgreSQLRedis / BullMQVibeGameAgent - Pi SDKGame PlannerAsset IntelligenceEngine SelectorIsolated Workspace / BuildWorkerPhaser 4 AdapterBabylon.js AdapterLudra AdapterDirect HTML AdapterVerification HarnessPlaywright BrowserVisual QAGameplay TestsArtifact BuilderObject Storage / R2Game CDNPublic Game Feed

**Important architecture decision:** Don't execute the coding agent inside a Next.js API request. The API should create a job and stream its progress; a separate worker manages the persistent Pi session and workspace.

Pi's current SDK supports persistent sessions, custom tools, model configuration, streaming events and resource loaders, making it a suitable in-process coding-agent foundation.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://docs.pi.dev\&sz=32)

Pi+1



# **2. Repository architecture**

I'd use a monorepo so the engine adapters, SDK, agent tools, asset pipeline and verification harness can evolve together.

I'd recommend JavaScript-first development, with JSDoc and JSON Schema for contracts. The third-party engines can retain their own TypeScript implementations internally.

```
vibe-gameagent/
│
├── apps/
│   ├── creator-web/                # Next.js 16 creator studio
│   ├── api/                        # Node.js APIs
│   ├── agent-worker/               # Pi SDK sessions and tools
│   ├── build-worker/               # Isolated production builds
│   └── browser-worker/             # Playwright and gameplay tests
│
├── packages/
│   │
│   ├── agent-core/
│   │   ├── agent-session.js
│   │   ├── agent-controller.js
│   │   ├── model-router.js
│   │   ├── image-input.js
│   │   ├── context-manager.js
│   │   ├── cost-manager.js
│   │   └── event-stream.js
│   │
│   ├── agent-tools/
│   │   ├── project-tools.js
│   │   ├── asset-tools.js
│   │   ├── image-tools.js
│   │   ├── build-tools.js
│   │   ├── preview-tools.js
│   │   ├── playtest-tools.js
│   │   └── publishing-tools.js
│   │
│   ├── game-planner/
│   │   ├── analyze-prompt.js
│   │   ├── analyze-reference.js
│   │   ├── game-brief.js
│   │   ├── genre-classifier.js
│   │   └── engine-selector.js
│   │
│   ├── play-sdk/
│   │   ├── index.js
│   │   ├── bridge-client.js
│   │   ├── score.js
│   │   ├── save.js
│   │   ├── analytics.js
│   │   └── test-contract.js
│   │
│   ├── engine-adapters/
│   │   ├── phaser4/
│   │   ├── babylon/
│   │   ├── ludra/
│   │   └── direct-html/
│   │
│   ├── game-templates/
│   │   ├── phaser4/
│   │   │   ├── platformer/
│   │   │   ├── topdown/
│   │   │   ├── shooter/
│   │   │   ├── runner/
│   │   │   └── puzzle/
│   │   ├── babylon/
│   │   │   ├── racing/
│   │   │   ├── obstacle-course/
│   │   │   └── physics-toy/
│   │   ├── ludra/
│   │   └── direct-html/
│   │
│   ├── asset-system/
│   │   ├── registry/
│   │   ├── search/
│   │   ├── importers/
│   │   │   ├── kenney/
│   │   │   ├── quaternius/
│   │   │   ├── polyhaven/
│   │   │   └── ambientcg/
│   │   ├── optimizer/
│   │   ├── license-validator/
│   │   ├── thumbnails/
│   │   └── provenance/
│   │
│   ├── verification/
│   │   ├── static-checks/
│   │   ├── engine-checks/
│   │   ├── gameplay-tests/
│   │   ├── visual-tests/
│   │   ├── performance-tests/
│   │   └── budget-checks/
│   │
│   ├── artifact-builder/
│   ├── publisher/
│   └── shared-schemas/
│
├── agent-resources/
│   ├── skills/
│   ├── engine-docs/
│   ├── asset-guide/
│   ├── game-design/
│   ├── QA-policies/
│   └── templates-guide/
│
├── infra/
│   ├── docker/
│   ├── worker-policies/
│   └── deployment/
│
└── package.json
```

The main architectural rule: **the game creator should never need to know how the backend chooses or starts an engine.** It communicates with your unified platform tools.

# **3. Agent Core — the brain**

## **Recommended agent: Pi SDK**

I'd use Pi as the first coding-agent implementation.

The current SDK package is:

```
npm install @earendil-works/pi-coding-agent
```

The SDK gives you access to agent sessions, models, tools, resources, extensions, and streaming events.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://docs.pi.dev\&sz=32)

Pi+1



I wouldn't make Pi responsible for the entire application workflow, however.

Separate the system into two layers:

**Agent Controller — deterministic**

Owns workflow states, permissions, job scheduling, retry budgets, build deadlines and publishing approval.

**Pi Coding Agent — autonomous within limits**

Understands the request, designs the game, edits files, chooses assets, runs tools and repairs failures.

The controller decides what the agent is allowed to do. The agent decides how to solve the game-development problem within those permissions.

### **Agent session lifecycle**

Each creator should have a persistent game session.

```
import { createAgentSession } from
  "@earendil-works/pi-coding-agent";

export async function createGameAgent(workspace, config) {
  const { session } = await createAgentSession({
    cwd: workspace,
    customTools: config.tools,
  });

  const unsubscribe = session.subscribe((event) => {
    // Forward sanitized progress events to your API.
    config.onEvent?.(event);
  });

  return {
    session,

    async prompt(message) {
      await session.prompt(message);
      return session.getLastAssistantText();
    },

    async close() {
      unsubscribe();
      session.dispose();
    }
  };
}
```

This is an illustrative integration skeleton; the exact `createAgentSession` configuration should be aligned with the installed SDK version, especially resource loading, custom tool registration and workspace isolation.

### **Model routing**

I'd support multiple model roles rather than forcing one model to perform everything.

| Role                  | What it does                                      |
| --------------------- | ------------------------------------------------- |
| Vision model          | Understands reference images, layouts and sprites |
| Planner model         | Produces the game brief and technical plan        |
| Coding model          | Writes and modifies the project                   |
| Visual critic         | Reviews screenshots against intended design       |
| Optional repair model | Handles focused code fixes                        |

Initially, the coding model can also handle planning and screenshot review, so you don't pay for unnecessary model calls.

Use a model-router abstraction so Pi isn't permanently tied to one provider.

### **Image-reference handling**

The agent should receive:

- The original uploaded image.
- A compressed preview.
- A reference description.
- The image's dimensions and content type.
- Optional crops of important regions.
- Any selected asset IDs.

Pi supports text-plus-image messages through its extension/session interfaces.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://docs.pi.dev\&sz=32)

Pi+1



Keep original reference images in R2. Do not make the model rely solely on textual image descriptions.

# **4. Game Planner and Engine Selector**

Before the coding agent starts editing files, generate a structured `GameBrief`.

This is important because otherwise a vague prompt can cause the agent to start coding before it has made essential decisions.

### **Example GameBrief**

```
{
  "title": "Neon Dash",
  "genre": "endless-runner",
  "perspective": "2d-side-view",
  "orientation": "portrait",
  "controls": ["touch", "keyboard"],
  "visualStyle": "neon-pixel-art",
  "mechanics": [
    "jump",
    "double-jump",
    "obstacles",
    "collectibles",
    "increasing-speed"
  ],
  "references": [
    "ref_123"
  ],
  "assetRequirements": [
    "player-character",
    "obstacle",
    "background",
    "collectibles",
    "particle-effects"
  ],
  "capabilities": [
    "score",
    "save",
    "leaderboard",
    "sound"
  ],
  "enginePreference": "auto"
}
```

### **Engine-selection policy**

I would implement an actual scoring system rather than asking the LLM to make an unrestricted selection.

| Criterion                 | Direct HTML | Ludra | Phaser 4 | Babylon.js |
| ------------------------- | ----------- | ----- | -------- | ---------- |
| Simple 2D interaction     | 5           | 5     | 4        | 2          |
| Complex 2D mechanics      | 1           | 3     | 5        | 2          |
| Tilemaps/platformers      | 1           | 4     | 5        | 2          |
| Agent-native verification | 2           | 5     | 3        | 3          |
| Full 3D                   | 0           | 3     | 0        | 5          |
| Advanced 3D materials     | 0           | 1     | 0        | 5          |
| Single HTML output        | 5           | 5     | 3        | 3          |

These scores are initial policy weights, not benchmark results.

Recommended selection:

```
IF simple interaction / puzzle / reaction game:
    DIRECT_HTML

ELSE IF simple deterministic platformer / breakout / arcade:
    LUDRA

ELSE IF complex 2D game:
    PHASER4

ELSE IF actual 3D game:
    BABYLON

ELSE:
    PHASER4
```

One caveat: Ludra is still an evolving engine, so the selector should also check which features your pinned Ludra version supports.

The planner should produce the brief and candidate engine; the controller validates the choice against your capabilities registry.

# **5. Asset Intelligence — your AI asset department**

This subsystem should be independent of the coding agent.

The coding agent shouldn't need to know how the Kenney importer works, how KTX2 is generated or how R2 stores assets.

It should call a simple tool:

```
searchGameAssets({
  query: "cute pixel-art fox character",
  engine: "phaser4",
  style: "pixel-art",
  animated: true,
  license: ["CC0"],
  limit: 10
});
```

The Asset Intelligence subsystem handles the rest.

## **Asset source architecture**

**External asset sources**

**Kenney**

2D, 3D, audio, UI

**Quaternius**

Low-poly 3D

**Poly Haven**

3D models, textures, HDRI

**ambientCG**

PBR materials, textures

**Import and provenance validation**

Asset importer → Format detector → Licence checker → Metadata extractor → Thumbnail generator

**Optimization pipeline**

Sharp → Atlas packing → glTF Transform → KTX2 → FFmpeg

**PostgreSQL**

Metadata + vectors

**Cloudflare R2**

Original + optimized files

### **Asset search needs three retrieval modes**

**1. Text search**

"Find a red sports car."

Uses tags, titles, descriptions and asset metadata.

**2. Semantic search**

"Find a cute character suitable for a children's platformer."

Uses embeddings and metadata filters.

**3. Visual reference search**

Upload a character image and find similar assets based on appearance, color, shape and style.

For visual retrieval, use image embeddings such as CLIP-compatible embeddings, but always preserve exact asset IDs and licence data.

### **The asset registry schema**

```
{
  "assetId": "kenney-platformer-hero-001",
  "source": "kenney",
  "category": "character",
  "engineCompatibility": [
    "phaser4"
  ],
  "formats": ["png", "webp"],
  "style": "pixel-art",
  "animations": [
    "idle",
    "run",
    "jump"
  ],
  "license": {
    "type": "CC0-1.0",
    "commercialUse": true,
    "redistributionAllowed": true,
    "attributionRequired": false
  },
  "optimizedVariants": {
    "webp": {
      "url": "asset-url",
      "bytes": 18300
    }
  }
}
```

The example asset ID and file size are illustrative. Actual records should retain the original source URL, exact licence, licence version and file hash.

**Important:** Build a licence allowlist. An asset must not be automatically published simply because it was found through a search result. Quaternius has different licensing terms for older CC0 packs versus newer QAL packs, for example.

## **6. Asset optimization workers**

For this platform, I'd use a separate, asynchronous optimizer.

| Asset category    | Processing tools            |
| ----------------- | --------------------------- |
| PNG/JPEG images   | Sharp                       |
| Pixel-art sprites | pngquant / indexed PNG      |
| Sprite atlases    | Free Texture Packer         |
| 3D geometry       | glTF Transform + Meshopt    |
| 3D textures       | KTX-Software / Basis        |
| Audio             | FFmpeg / Opus               |
| Fonts             | WOFF2 conversion            |
| SVG               | Sanitization + minification |

The worker produces:

```
optimized-assets/
  sprites/
  atlases/
  backgrounds/
  audio/
  models/
  textures/
  fonts/
  manifest.json
```

Run mandatory size, format, visual-quality and licence checks before making an asset bundle available to the game builder.

# **7. Unified Play SDK — the most important integration layer**

This is where I would invest a lot of development effort.

Your games can use four different engines, but the platform should offer the same services to every game.

For example, whether a game uses Phaser or Babylon, this should work:

```
await Play.ready;

Play.game.setTitle("Neon Dash");

Play.score.set(120);

const highScore = await Play.save.get(
  "highScore",
  0
);

await Play.save.set("highScore", 120);

await Play.leaderboard.submit(120);

Play.game.complete({
  score: 120
});
```

## **SDK architecture**

| Module             | Responsibility                      |
| ------------------ | ----------------------------------- |
| `Play.game`        | Lifecycle, pause, resume, restart   |
| `Play.score`       | Score reporting                     |
| `Play.save`        | Game progress and settings          |
| `Play.leaderboard` | Score submission                    |
| `Play.analytics`   | Gameplay events                     |
| `Play.assets`      | Asset helper / loading information  |
| `Play.test`        | Test-only game state and controls   |
| `Play.creator`     | Creator information and attribution |

You should make this a versioned contract, such as `play-sdk-v1`.

### **How it works internally**

```
       Phaser Game
       Babylon Game
       Ludra Game
       HTML Game
           |
           v
    Engine-specific Adapter
           |
           v
      Play SDK Client
           |
           v
     MessageChannel Bridge
           |
           v
     Parent Game Host
           |
           v
       Platform APIs
```

Use a `MessageChannel` bridge rather than exposing API credentials or cookies to game code.

Only allow approved operations. The server must independently validate submitted scores, save sizes, event frequency and user ownership.

### **Example engine adapter**

```
export function createPhaserAdapter(game) {
  return {
    engine: "phaser4",

    pause() {
      game.scene.pause();
    },

    resume() {
      game.scene.resume();
    },

    restart() {
      game.scene.restart();
    },

    destroy() {
      game.destroy(true);
    }
  };
}
```

Babylon would pause/resume its rendering loop, and Ludra would use its own lifecycle controls. Direct HTML would use the platform's minimal Canvas/DOM runtime.

Do not try to abstract all game mechanics into one shared engine API. A Phaser sprite, a Babylon mesh and a Ludra entity have different models. Standardize platform services and lifecycle operations, not the underlying engines.

# **8. Verification Harness — your BIGGI-inspired system**

This is the subsystem that will make your agent substantially better than a simple prompt-to-code generator.

I'd build your own **Game Verification Harness (GVH)**, with Playwright as the browser execution foundation.

Playwright provides browser automation, screenshots, tracing and browser-context isolation. It is a good foundation for your own game-testing layer.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://learn.chatgpt.com\&sz=32)

ChatGPT Learn+1



## **Four verification layers**

**1. Static verification**

Fast

- JavaScript syntax and module resolution.
- Missing asset detection.
- Engine API validation.
- Manifest validation.
- License verification.
- File-size validation.

**2. Runtime verification**

Fast

- Game initializes.
- No uncaught errors.
- Assets load correctly.
- Canvas or WebGL initializes.
- No failed network requests.
- Game reaches the playable state.

**3. Gameplay verification**

Critical

- Simulate touch and keyboard inputs.
- Check collision and movement.
- Check scoring.
- Check win/loss conditions.
- Detect crashes and softlocks.

**4. Visual verification**

Multimodal

- Capture reference-sized screenshots.
- Compare with the creator's reference.
- Detect missing sprites, clipping and unreadable text.
- Evaluate visual consistency and responsive layouts.

## **Engine-specific verification adapters**

| Engine      | Verification approach                                                                |
| ----------- | ------------------------------------------------------------------------------------ |
| Phaser 4    | Playwright + test contract + seeded randomness                                       |
| Babylon.js  | Playwright + scene inspection + GPU/browser diagnostics                              |
| Ludra       | Native `check`, `play`, `test`, `solve`, `fuzz`, `review`, plus browser verification |
| Direct HTML | Playwright + DOM/Canvas checks + game-specific assertions                            |

The Ludra adapter is particularly interesting because its CLI exposes deterministic gameplay tests, winning-path search and random gameplay fuzzing. These are features I'd preserve rather than reimplement inside the common test runner.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

GitHub+1



### **Standard test contract**

Every engine should implement the same high-level testing interface:

```
const testContract = {
  async initialize() {},
  async startGame() {},
  async performAction(action) {},
  async advanceFrames(count) {},
  async getGameState() {},
  async captureScreenshot() {},
  async getRuntimeErrors() {},
  async destroy() {}
};
```

An example game exposes a test-only state:

```
const gameState = {
  score: 0,
  lives: 3,
  started: false,
  gameOver: false
};
```

And the test:

```
{
  "name": "player collects a coin",
  "actions": [
    {
      "type": "press",
      "key": "right",
      "durationMs": 500
    }
  ],
  "assertions": [
    "score >= 1",
    "gameOver == false"
  ]
}
```

The test contract must never expose sensitive platform state. It's a test interface, not an alternative way to access backend APIs.

## **Visual QA workflow**

I would capture at least:

- 390 × 844 mobile portrait.
- 844 × 390 landscape.
- 1365 × 768 desktop.

For reference-based games, the visual critic receives the original image, generated game screenshot and `GameBrief`, and produces structured defects.

Example:

```
{
  "visualScore": 0.83,
  "issues": [
    {
      "severity": "high",
      "category": "layout",
      "description": "The player sprite is partially clipped."
    },
    {
      "severity": "medium",
      "category": "style",
      "description": "Background colors differ from the supplied reference."
    }
  ],
  "suggestedFixes": [
    "Adjust the camera bounds.",
    "Restore the original color palette."
  ]
}
```

Don't use AI visual assessment as the sole pass/fail criterion. Combine it with deterministic assertions and screenshot comparisons.

# **9. Game Development Workspace and Agent Tools**

Each game should have its own isolated project workspace.

For example:

```
workspace/
│
├── game.json
├── GAME.md
├── AGENTS.md
│
├── references/
│   ├── original.png
│   └── design-brief.json
│
├── assets/
│   ├── sprites/
│   ├── backgrounds/
│   ├── audio/
│   └── models/
│
├── src/
│   ├── main.js
│   ├── scenes/
│   ├── entities/
│   └── systems/
│
├── tests/
│   ├── gameplay.json
│   └── scenarios/
│
├── build/
└── reports/
    ├── build-report.json
    ├── gameplay-report.json
    └── visual-report.json
```

For simple HTML games, this can be much smaller. For Ludra, use its native scene and project structure.

## **Agent tool catalogue**

I'd expose the following tools to the Pi agent.

| Tool                    | Description                                |
| ----------------------- | ------------------------------------------ |
| `get_game_brief`        | Retrieve the structured design brief       |
| `search_engine_docs`    | Search Phaser/Babylon/Ludra/SDK references |
| `search_game_templates` | Find suitable starter projects             |
| `search_assets`         | Search the asset library                   |
| `preview_asset`         | Inspect an asset before importing          |
| `import_asset`          | Copy a licensed asset into the workspace   |
| `generate_asset`        | Generate a new image or asset              |
| `edit_project_file`     | Create or patch code                       |
| `run_build`             | Execute the engine build                   |
| `run_game`              | Start preview                              |
| `capture_screenshot`    | Inspect actual game rendering              |
| `get_console_errors`    | Read runtime diagnostics                   |
| `run_playtest`          | Execute a gameplay scenario                |
| `inspect_game_state`    | Read permitted test state                  |
| `compare_screenshots`   | Visual-difference analysis                 |
| `check_budget`          | Calculate game bundle size                 |
| `restore_checkpoint`    | Roll back changes                          |
| `publish_preview`       | Publish a private preview                  |

These tools should be discoverable by the agent through their descriptions and JSON schemas.

### **Avoid exposing unlimited shell access**

The agent needs commands like:

```
npm run build
npm run test
npx ludra check
npx ludra play
```

But don't let it freely run arbitrary scripts on your production server.

Give it a restricted command runner inside its own worker container.

For example:

```
const allowedCommands = {
  build: ["npm", "run", "build"],
  test: ["npm", "run", "test"],
  ludraCheck: ["npx", "@ludra/cli", "check"],
  ludraPlay: ["npx", "@ludra/cli", "play"]
};
```

The worker should validate command arguments, resource consumption, working directory and execution time. Never concatenate arbitrary agent-provided strings into a shell command.

# **10. Complete agent workflow**

This is the workflow I'd implement, from the initial prompt to publishing.

\#chatgpt-mermaid-\_r_a9a\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_a9a\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_a9a\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_a9a\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_a9a\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a9a\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_a9a\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_a9a\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_a9a\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_a9a\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_a9a\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_a9a\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_a9a\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_a9a\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_a9a\_ p{margin:0;}#chatgpt-mermaid-\_r_a9a\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a9a\_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a9a\_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a9a\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_a9a\_ .label text,#chatgpt-mermaid-\_r_a9a\_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a9a\_ .node rect,#chatgpt-mermaid-\_r_a9a\_ .node circle,#chatgpt-mermaid-\_r_a9a\_ .node ellipse,#chatgpt-mermaid-\_r_a9a\_ .node polygon,#chatgpt-mermaid-\_r_a9a\_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-\_r_a9a\_ .rough-node .label text,#chatgpt-mermaid-\_r_a9a\_ .node .label text,#chatgpt-mermaid-\_r_a9a\_ .image-shape .label,#chatgpt-mermaid-\_r_a9a\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_a9a\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_a9a\_ .rough-node .label,#chatgpt-mermaid-\_r_a9a\_ .node .label,#chatgpt-mermaid-\_r_a9a\_ .image-shape .label,#chatgpt-mermaid-\_r_a9a\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_a9a\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_a9a\_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_a9a\_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_a9a\_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-\_r_a9a\_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-\_r_a9a\_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_a9a\_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_a9a\_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_a9a\_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-\_r_a9a\_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_a9a\_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a9a\_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a9a\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_a9a\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_a9a\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_a9a\_ .icon-shape,#chatgpt-mermaid-\_r_a9a\_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_a9a\_ .icon-shape p,#chatgpt-mermaid-\_r_a9a\_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-\_r_a9a\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_a9a\_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_a9a\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_a9a\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_a9a\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_a9a\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_a9a\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_a9a\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_a9a\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_a9a\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_a9a\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_a9a\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_a9a\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_a9a\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_a9a\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_a9a\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_a9a\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_a9a\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_a9a\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_a9a\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_a9a\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_a9a\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_a9a\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_a9a\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_a9a\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_a9a\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-\_r_a9a\_ .node rect,#chatgpt-mermaid-\_r_a9a\_ .node circle,#chatgpt-mermaid-\_r_a9a\_ .node ellipse,#chatgpt-mermaid-\_r_a9a\_ .node polygon,#chatgpt-mermaid-\_r_a9a\_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_a9a\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_a9a\_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_a9a\_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_a9a\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_a9a\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Creator prompt + referenceimagesCreate GameBriefSelect engineRetrieve templatesSearch and select assetsCreate isolated workspacePi coding agent generatesgameBuild and static checksBuild passes?Inspect diagnostics and repairStart isolated browser previewGameplay testsVisual screenshot reviewQuality gates pass?Repair loopCreator approvalBuild final artifactSize, security and licencevalidationPublish checks pass?Publish immutable gameversionPrivate preview / return errorsNoYesNoYesNoYes

## **Workflow state machine**

I would make this state machine persistent in PostgreSQL:

| State               | Meaning                     |
| ------------------- | --------------------------- |
| `created`           | Project created             |
| `planning`          | Game brief generation       |
| `asset_selection`   | Asset discovery/import      |
| `coding`            | Agent editing code          |
| `building`          | Production build            |
| `runtime_testing`   | Browser execution           |
| `gameplay_testing`  | Automated playtesting       |
| `visual_review`     | Screenshot analysis         |
| `repairing`         | Agent is fixing problems    |
| `ready_for_preview` | Creator can play            |
| `ready_to_publish`  | All gates pass              |
| `publishing`        | Artifact upload             |
| `published`         | Immutable version available |
| `failed`            | Unrecoverable error         |

Every transition should have a timestamp, event record, retry count and failure reason.

### **The repair loop**

I'd limit automatic correction to a maximum of three substantial cycles initially.

For each cycle:

1. Collect exact failures.
2. Classify them as code, runtime, gameplay, visual, asset or performance issues.
3. Give the agent only the relevant evidence and files.
4. Let it perform a focused correction.
5. Rebuild and rerun the failed tests.
6. Recheck previously passing critical tests.

This is much more efficient than asking the agent to inspect the entire project and rewrite everything.

# **11. Artifact builder and publishing system**

Every engine adapter should produce the same final publishing contract.

```
artifact/
│
├── index.html
├── game.js
├── assets/
├── manifest.json
├── license-manifest.json
└── build-report.json
```

The format can differ internally, but the publishing interface remains constant.

## **Engine packaging**

| Target      | Packaging strategy                                   |
| ----------- | ---------------------------------------------------- |
| Phaser 4    | Vite production build + shared Phaser runtime        |
| Babylon.js  | Optimized ES modules + shared Babylon runtime        |
| Ludra       | `ludra build` single HTML / ZIP                      |
| Direct HTML | Minified standalone HTML or tiny shared runtime + JS |

A critical decision for your earlier 2.5 MB cap:

**Separate the game-specific asset budget from shared-engine runtime delivery.**

For example:

```
Game-specific package:
  Code              80 KB
  Images           900 KB
  Audio             250 KB
  Other assets      200 KB
  -----------------------
  Game payload     1.43 MB

Shared engine:
  Phaser runtime   Separately cached, pinned version
```

The initial visit will still need the engine download. Browser caching is an optimization, not a guarantee that it is never downloaded again. Use immutable, versioned CDN URLs and long-lived cache headers.

For runtime assets, load only the selected engine adapter. Don't load Phaser, Babylon and Ludra into every game.

Phaser has its own asset loader and scene-level loading queues; Babylon supports modular scene-loader plugins and glTF-based asset loading. These are good foundations for engine-specific bundling.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://docs.phaser.io\&sz=32)

Phaser Help+1



## **Versioning**

Every publication should be immutable:

```
games/{gameId}/
  versions/
    1/
      artifact.zip
      manifest.json
    2/
      artifact.zip
      manifest.json
  latest.json
```

When the creator edits the game, produce version 3. Don't overwrite version 2.

This makes remixing, rollback, moderation and debugging much easier.

# **12. Security architecture — absolutely essential**

Your biggest security risk is executing arbitrary code generated by AI or supplied by creators.

There are two separate untrusted environments.

## **A. Build-time isolation**

The coding agent writes files and runs builds.

Use a dedicated isolated worker container for each active job.

- Rootless containers.
- Read-only base image.
- Separate temporary workspace.
- CPU, RAM, disk, PID and execution-time limits.
- Restricted network access.
- No production credentials.
- No access to other creators' workspaces.
- Dependency allowlist or controlled package proxy.

Don't allow arbitrary package-install commands unrestricted internet access.

## **B. Play-time isolation**

Serve games on a separate user-content origin, preferably a different registrable domain from your primary application.

Example:

```
app.example.com
games.exampleusercontent.net
cdn.example.net
```

Use sandboxed iframes:

```
<iframe
  src={gameUrl}
  sandbox="allow-scripts"
  allow="autoplay"
  referrerPolicy="no-referrer"
/>
```

Do not add `allow-same-origin` casually, and especially do not combine it with unrestricted same-origin game execution.

Use a restricted `MessageChannel` bridge for platform operations.

The bridge should allow:

- Score submission.
- Game saves.
- Basic analytics.
- Pause/resume.
- Gameplay completion.

It should not allow:

- Database queries.
- Raw API access.
- Authentication token retrieval.
- Arbitrary file access.
- Access to another game's session.

The game should never receive your production secret keys or user authentication cookies.

# **13. Database architecture**

I'd use PostgreSQL as the source of truth, Redis for transient queues and caching, and R2 for files.

| Table                 | Responsibility                     |
| --------------------- | ---------------------------------- |
| `users`               | Creator accounts                   |
| `projects`            | Game projects                      |
| `game_briefs`         | Structured design specifications   |
| `agent_sessions`      | Pi session references and metadata |
| `agent_events`        | Tool calls, progress and failures  |
| `game_versions`       | Immutable game source versions     |
| `engine_registry`     | Engine and adapter versions        |
| `asset_registry`      | All searchable assets              |
| `asset_licenses`      | Licence and provenance             |
| `asset_usages`        | Assets included in each game       |
| `builds`              | Build logs and generated artifacts |
| `qa_reports`          | Gameplay and visual test results   |
| `publications`        | Public game releases               |
| `project_checkpoints` | Rollback and branching             |
| `game_test_runs`      | Test execution history             |

For each game version, preserve the engine version, SDK version, asset hashes, dependency lockfile, tests and final artifact hash.

## **Useful APIs**

```
POST   /api/projects
GET    /api/projects/:id

POST   /api/projects/:id/references
POST   /api/projects/:id/chat

GET    /api/projects/:id/events
POST   /api/projects/:id/preview

POST   /api/projects/:id/checkpoints
POST   /api/projects/:id/restore

POST   /api/projects/:id/build
GET    /api/builds/:buildId

GET    /api/projects/:id/qa-report

POST   /api/projects/:id/publish
GET    /api/games/:gameId/versions
```

Use SSE or WebSockets to stream:

- Agent messages.
- Tool calls.
- Build progress.
- Preview status.
- Test results.
- Visual QA feedback.

The actual long-running process remains in the worker, not in the Next.js request lifecycle.

# **14. Deployment architecture**

For the MVP, don't introduce Kubernetes, Kafka or a microservice for every feature.

A modular monolith for the API, with separate background workers, is sufficient.

\#chatgpt-mermaid-\_r_aae\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_aae\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_aae\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_aae\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_aae\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_aae\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_aae\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_aae\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_aae\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_aae\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_aae\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_aae\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_aae\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_aae\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_aae\_ p{margin:0;}#chatgpt-mermaid-\_r_aae\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_aae\_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_aae\_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_aae\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_aae\_ .label text,#chatgpt-mermaid-\_r_aae\_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_aae\_ .node rect,#chatgpt-mermaid-\_r_aae\_ .node circle,#chatgpt-mermaid-\_r_aae\_ .node ellipse,#chatgpt-mermaid-\_r_aae\_ .node polygon,#chatgpt-mermaid-\_r_aae\_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-\_r_aae\_ .rough-node .label text,#chatgpt-mermaid-\_r_aae\_ .node .label text,#chatgpt-mermaid-\_r_aae\_ .image-shape .label,#chatgpt-mermaid-\_r_aae\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_aae\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_aae\_ .rough-node .label,#chatgpt-mermaid-\_r_aae\_ .node .label,#chatgpt-mermaid-\_r_aae\_ .image-shape .label,#chatgpt-mermaid-\_r_aae\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_aae\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_aae\_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_aae\_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_aae\_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-\_r_aae\_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-\_r_aae\_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_aae\_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_aae\_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_aae\_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-\_r_aae\_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_aae\_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_aae\_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_aae\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_aae\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_aae\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_aae\_ .icon-shape,#chatgpt-mermaid-\_r_aae\_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_aae\_ .icon-shape p,#chatgpt-mermaid-\_r_aae\_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-\_r_aae\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_aae\_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_aae\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_aae\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_aae\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_aae\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_aae\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_aae\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_aae\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_aae\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_aae\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_aae\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_aae\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_aae\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_aae\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_aae\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_aae\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_aae\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_aae\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_aae\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_aae\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_aae\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_aae\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_aae\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_aae\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_aae\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-\_r_aae\_ .node rect,#chatgpt-mermaid-\_r_aae\_ .node circle,#chatgpt-mermaid-\_r_aae\_ .node ellipse,#chatgpt-mermaid-\_r_aae\_ .node polygon,#chatgpt-mermaid-\_r_aae\_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_aae\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_aae\_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_aae\_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_aae\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_aae\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Isolated Worker InfrastructureAgent WorkerBuild WorkerBrowser / QA WorkerOptimizer WorkerCreator / PlayerNext.js Creator AppNode.js APIPostgreSQLRedisBullMQ QueuesCloudflare R2Cloudflare CDNGame Content Origin

## **Recommended infrastructure**

| Component          | Technology                                   |
| ------------------ | -------------------------------------------- |
| Creator interface  | Next.js 16                                   |
| API                | Node.js + Fastify                            |
| Coding agent       | Pi SDK                                       |
| Job management     | BullMQ + Redis                               |
| Database           | PostgreSQL                                   |
| Vector search      | pgvector                                     |
| Workspace storage  | Object storage / versioned project snapshots |
| Asset storage      | Cloudflare R2                                |
| Game hosting       | Cloudflare CDN                               |
| Build isolation    | Rootless Docker containers                   |
| Browser automation | Playwright + Chromium                        |
| Monitoring         | Sentry + OpenTelemetry                       |

I'd use a dedicated worker process for each resource-intensive operation.

For example, don't run a Babylon.js build, an image-optimization job and a Playwright browser test on the same worker at the same time.

Separate worker pools let you control their memory and CPU consumption independently.

### **How to preserve sessions**

Persist:

- Pi session history.
- Workspace snapshots.
- Current project version.
- Pending tool calls and operation status.
- Build and QA reports.

The Pi SDK provides persistent session management and branching, but your application should also persist its workspace and recovery metadata.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://docs.pi.dev\&sz=32)

Pi



If a worker crashes, another worker should be able to resume from a saved checkpoint instead of generating the entire game again.

# **15. Agent skills and reference library**

I'd make the agent's knowledge modular.

Don't dump all engine documentation and every game-development trick into the system prompt.

Use on-demand skills and documentation retrieval.

```
agent-resources/
│
├── core/
│   ├── game-design.md
│   ├── game-feel.md
│   ├── mobile-first.md
│   └── publishing-rules.md
│
├── engines/
│   ├── phaser4/
│   │   ├── SKILL.md
│   │   ├── scenes.md
│   │   ├── physics.md
│   │   ├── animations.md
│   │   └── asset-loading.md
│   │
│   ├── babylon/
│   │   ├── SKILL.md
│   │   ├── scenes.md
│   │   ├── physics.md
│   │   ├── materials.md
│   │   └── gltf.md
│   │
│   ├── ludra/
│   │   ├── SKILL.md
│   │   ├── scenes.md
│   │   ├── components.md
│   │   └── deterministic-tests.md
│   │
│   └── direct-html/
│       ├── SKILL.md
│       ├── canvas.md
│       ├── animation-loop.md
│       └── web-audio.md
│
├── assets/
│   ├── search-assets.md
│   ├── import-assets.md
│   ├── license-rules.md
│   └── optimization.md
│
└── verification/
    ├── gameplay-tests.md
    ├── visual-review.md
    ├── performance.md
    └── security.md
```

### **Dynamic skill loading**

The agent should have a tool like:

```
loadSkill("phaser4/platformer-physics");
loadSkill("assets/kenney-import");
loadSkill("verification/gameplay-tests");
```

It receives the detailed documentation only when required.

This is especially helpful for long games and multi-turn editing sessions. Pi supports resource loaders, skills, extensions and dynamically managed agent tools, which fit this approach.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://docs.pi.dev\&sz=32)

Pi+1



# **16. How I'd reuse the existing open-source projects**

You don't need to write everything from scratch, but I'd reuse their components selectively.

| Project                                                                                           | What I'd borrow                                                                           |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [Game Forge](https://github.com/npmiaman/game-forge?utm_source=chatgpt.com)                       | Phaser 4 templates, Kenney importer, catalogue, game-feel utilities and headless testing  |
| [OhMyGame](https://github.com/PythonOtakus/OhMyGame?utm_source=chatgpt.com)                       | Pi integration, visual asset canvas, agent-driven studio workflow and plugin architecture |
| [Ludra](https://github.com/ersingvn/ludra?utm_source=chatgpt.com)                                 | Deterministic gameplay testing, fuzzing, game review, single-HTML export                  |
| [GameSmith](https://github.com/AbdulHannan031/gamesmith-ai-game-generator?utm_source=chatgpt.com) | Tool-calling game agent, skill loading, screenshot feedback, sandbox design               |
| [Playwright](https://playwright.dev/?utm_source=chatgpt.com)                                      | Browser automation, screenshots, repeatable tests                                         |

These are architectural references, not a claim that their projects can simply be plugged into your multi-tenant backend.

A few implementation considerations:

- Game Forge currently uses TypeScript and Three.js for 3D, so I'd adapt its reusable logic to your preferred JavaScript and Babylon.js stack.&#x20;

  [image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

  GitHub+1

- OhMyGame is in beta and has evolved into a plugin-based, bring-your-own-agent studio; study its current architecture rather than copying an older integration example.&#x20;

  [image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

  GitHub

- GameSmith's deliberately code-only Canvas architecture is useful for your Direct HTML adapter, but you'll need to add file uploads and external asset handling.&#x20;

  [image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

  GitHub

- Ludra's native validation and build commands should be called through a process adapter, rather than reimplemented in your own test runner.&#x20;

  [image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

  GitHub



# **17. Contracts that connect everything**

There are two contracts I'd define before implementing the worker system.

## **A. Engine adapter contract**

Every engine gets a standardized adapter.

```
export class GameEngineAdapter {
  id = "engine-name";

  async createWorkspace(config) {}
  async generateProject(brief) {}
  async buildProject() {}
  async startPreview() {}
  async captureScreenshot(options) {}
  async runTests(scenarios) {}
  async getDiagnostics() {}
  async getPerformanceMetrics() {}
  async packageArtifact() {}
  async destroy() {}
}
```

Implementations:

```
PhaserAdapter
BabylonAdapter
LudraAdapter
DirectHtmlAdapter
```

These classes don't need identical internals. They just need to fulfill the public contract.

For Ludra, `buildProject()` and `runTests()` can call the CLI. For Phaser, the implementation will run Vite. For Babylon, it will execute the production build and browser rendering pipeline.

## **B. Game manifest contract**

Every game should have a machine-readable manifest.

```
{
  "schemaVersion": 1,
  "gameId": "game_123",
  "runtime": {
    "engine": "phaser4",
    "engineVersion": "4.1.0",
    "adapterVersion": "1.0.0",
    "playSdkVersion": "1.0.0"
  },
  "entry": "index.html",
  "viewport": {
    "orientation": "portrait",
    "width": 390,
    "height": 844
  },
  "capabilities": [
    "touch",
    "keyboard",
    "audio",
    "save",
    "score"
  ],
  "dependencies": [
    {
      "id": "asset_001",
      "sha256": "example-hash",
      "license": "CC0-1.0",
      "bytes": 18300
    }
  ],
  "limits": {
    "maxCompressedGameBytes": 2621440
  }
}
```

This is illustrative. Your actual schema should make the engine ID, version, asset list, content hashes and security policy mandatory.

The manifest also enables:

- Compatibility checks.
- Remix attribution.
- Runtime migration.
- Asset provenance.
- Dependency audits.
- Reproducible builds.

# **18. What should the creator interface look like?**

I would avoid making it resemble a traditional code editor.

Think of a combination of ChatGPT, an interactive game preview, and a lightweight design canvas.

**VibeGameAgent Studio**

Concept layout

**Neon Dash**

Draft · v3

[Neon Chase: Shadow Runner - Rhythm Platformer by Jabali AI](https://images.openai.com/static-rsc-4/vXo--vQwjFU2xUu0KGqtywM98uqid-J7tYqQf5WDMWhjhil5qnioIOlQmwE8ErvYifu9qaEg9FjdQKtYgJMY2RxaGvbiHLPlHMXfpFKSJ6RhlwJhVAGNf4pZrkTL09quhj0BcMfZEAhf3NtN8TuQpVA78OVFhpsS9Hny-0l-Lko?purpose=inline)

Phaser 4

Portrait

2D Runner

**Agent activity**

Game mechanics generated

Assets imported from library

Testing player collisions

Tell the agent what to change...

"Make the obstacles move faster and add a double jump."

Illustrative product layout, not a functioning application mockup.

I'd have five main studio areas:

| Area     | Purpose                                 |
| -------- | --------------------------------------- |
| Chat     | Conversational game creation            |
| Preview  | Play the game immediately               |
| Assets   | Browse, replace and inspect assets      |
| Versions | See previous iterations and restore     |
| Quality  | Build, gameplay and visual test reports |

The code view should be optional, not the primary experience.

# **19. Recommended implementation roadmap**

I would not implement all the subsystems simultaneously. Build the architecture with the four engine contracts from day one, but activate the engines progressively.

Phase 1 — Core foundation

**Agent + Direct HTML + Phaser 4**

- Next.js creator interface.
- Pi SDK integration.
- Persistent project workspaces.
- GameBrief and engine selector.
- Direct HTML and Phaser adapters.
- Play SDK and MessageChannel bridge.
- Playwright browser runner.

Phase 2 — Asset intelligence

**Kenney and asset pipeline**

- Kenney importer.
- Asset registry and search.
- Image references.
- Sprite optimization and atlas generation.
- Asset licensing and provenance.
- R2 and CDN integration.

Phase 3 — 3D support

**Babylon.js adapter**

- GLB model loading.
- Meshopt and KTX2.
- Physics and scene templates.
- Performance checks.
- 3D screenshot QA.

Phase 4 — Agent-native game development

**Ludra adapter**

- CLI integration.
- Native deterministic tests.
- Fuzzing and level solving.
- Single-HTML export.
- Platform SDK bridge.

Phase 5 — Advanced intelligence

**Professional game-generation experience**

- Reference-based visual comparison.
- Automatic asset suggestions.
- Creator-directed visual editing.
- Automated repair loops.
- Version branching and remixing.
- Model routing and cost optimization.

# **20. Final technology decisions**

This is the stack I'd settle on for the initial implementation.

| Layer                 | Final choice                                |
| --------------------- | ------------------------------------------- |
| Frontend              | Next.js + React + Tailwind                  |
| Backend               | Node.js + Fastify                           |
| Agent                 | Pi Coding Agent SDK                         |
| Workflow              | Custom state machine + BullMQ               |
| Database              | PostgreSQL                                  |
| Vector search         | pgvector                                    |
| Queue/cache           | Redis                                       |
| 2D engine             | Phaser 4                                    |
| 3D engine             | Babylon.js                                  |
| Agent-oriented engine | Ludra                                       |
| Simple games          | Direct HTML + Canvas2D                      |
| Platform API          | Custom Play SDK                             |
| Game testing          | Playwright                                  |
| Asset sources         | Kenney + Quaternius + Poly Haven            |
| Asset optimization    | AssetPack + Sharp + glTF Transform + FFmpeg |
| Asset storage         | Cloudflare R2                               |
| CDN                   | Cloudflare                                  |
| Build isolation       | Docker workers                              |
| Monitoring            | Sentry + OpenTelemetry                      |

I'd keep the main application and tooling JavaScript-first, with JSDoc and JSON Schema for the contracts. Ludra and some third-party tooling may require TypeScript internally, but that doesn't force your entire platform to use it.

## **21. The most important architectural decisions**

Before you start coding, I'd lock these eight decisions:

1. **One main coding agent:** Pi SDK, with your own controller.
2. **Four engine adapters:** Phaser 4, Babylon.js, Ludra and Direct HTML.
3. **One common platform SDK:** Don't expose different score/save APIs for different engines.
4. **One asset intelligence subsystem:** Shared catalogue, licensing, retrieval and optimization.
5. **One verification contract:** Engine-specific testing behind a unified interface.
6. **One publishing format:** Immutable, versioned HTML game artifacts with dependency manifests.
7. **Strict isolation:** Separate build containers and sandboxed game execution.
8. **Deterministic orchestration:** BullMQ and database-backed workflow first; introduce LangGraph only when branching workflows genuinely require it.

## **22. Reference repositories to study**

**The four repositories I'd actually start with**

**1. [Game Forge](https://github.com/npmiaman/game-forge?utm_source=chatgpt.com)**

Phaser 4 templates, Kenney assets, game toolkit and headless testing.

**2. [OhMyGame](https://github.com/PythonOtakus/OhMyGame?utm_source=chatgpt.com)**

Pi-based agent architecture, visual asset workspace and plugin design.

**3. [Ludra](https://github.com/ersingvn/ludra?utm_source=chatgpt.com)**

Deterministic game testing, autonomous gameplay and single-file export.

**4. [GameSmith](https://github.com/AbdulHannan031/gamesmith-ai-game-generator?utm_source=chatgpt.com)**

Next.js game-creation workflow, coding tools, self-playtesting and screenshot feedback.

One more point: you don't need to adopt all their code. Game Forge is a particularly useful reference for your Phaser and asset pipeline, OhMyGame for the studio interaction model, and Ludra for verification. GameSmith gives you a useful reference for a smaller Next.js implementation.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

GitHub+3



**My overall recommendation:** Build VibeGameAgent as an independent, reusable game-development harness rather than embedding game-generation logic directly into your social platform.

Your social app should only know how to request a game project, display progress, preview a build and publish a version. The harness should own everything from natural-language prompting to the final tested HTML artifact.

That separation will let you eventually use the same VibeGameAgent through your website, a developer API, an MCP server or even a standalone CLI without rebuilding the game-generation system.

I want to keep the ai-game harness completely client side , ...keeping the server cost low [with BYOK or server routed llm-api calls] (but, since its a PWA app , ...I think mobile's optimizations system might turn it off in the middle ...probably should we make the creator-feature to desktop only?)

1. Can the entire harness run in the browser?
Yes, with one important adjustment: use a browser-native agent runtime rather than trying to run a normal desktop coding agent unchanged.

There are three different levels of browser-side execution:
Approach	What runs locally	Suitability
Browser-native agent	Agent loop, tools, workspace, preview	Best starting point
WebContainer	Node.js, npm, Vite, CLI tools	Best for full coding experience
Server workers	Agent, code execution, builds, browser automation	Not your preferred architecture

WebContainers are particularly interesting: they execute Node.js applications and operating-system-style commands inside the browser tab. They are specifically designed for coding experiences and AI applications. 

WebContainers

However, there is an important catch: their current browser-support documentation lists desktop Chromium as supported out of the box, while Firefox and Safari are in beta. They also require cross-origin isolation and SharedArrayBuffer. 

WebContainers+1

Also, WebContainer API production usage for a commercial, for-profit product requires a commercial licence. Factor that into your decision before building your product around it. 

WebContainers+1

2. Which agent runtime should you use?
I'd actually modify my earlier Pi recommendation.

Instead of embedding the entire Pi Coding Agent SDK, I'd investigate:
Pi Agent Core
Browser-first choice

The lower-level Pi agent runtime supports custom tool execution and a configurable model transport.

Its documentation specifically provides streamProxy() for browser applications that route LLM requests through a backend.

Pi Agent Core npm

Pi Coding Agent SDK

This is the fuller coding-agent environment. Its SDK documentation describes embedding it in the same Node.js process. I would not assume it can simply be bundled into a normal browser PWA. 

GitHub+1

Pi Mono

Codex SDK is even less attractive for a browser-native implementation because it wraps and spawns the Codex CLI, requiring Node.js 18+. It is more naturally suited to a Node-hosted or desktop environment. 

GitHub

My choice would be:
- Pi Agent Core for the client-side agent loop.
- Your own browser-native file tools.
- Your own controller/state machine.
- WebContainers only when you need Node/npm tooling.
You can still reproduce the useful coding-agent features: tool calling, streaming, persistent conversations, image references, editing and iterative repair.
3. Proposed completely client-side architecture
This is how I'd redesign VibeGameAgent.
#chatgpt-mermaid-_r_agg_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-_r_agg_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_agg_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_agg_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-_r_agg_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-_r_agg_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-_r_agg_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-_r_agg_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-_r_agg_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-_r_agg_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-_r_agg_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-_r_agg_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_agg_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_agg_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-_r_agg_ p{margin:0;}#chatgpt-mermaid-_r_agg_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_agg_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_agg_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_agg_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-_r_agg_ .label text,#chatgpt-mermaid-_r_agg_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_agg_ .node rect,#chatgpt-mermaid-_r_agg_ .node circle,#chatgpt-mermaid-_r_agg_ .node ellipse,#chatgpt-mermaid-_r_agg_ .node polygon,#chatgpt-mermaid-_r_agg_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-_r_agg_ .rough-node .label text,#chatgpt-mermaid-_r_agg_ .node .label text,#chatgpt-mermaid-_r_agg_ .image-shape .label,#chatgpt-mermaid-_r_agg_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-_r_agg_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-_r_agg_ .rough-node .label,#chatgpt-mermaid-_r_agg_ .node .label,#chatgpt-mermaid-_r_agg_ .image-shape .label,#chatgpt-mermaid-_r_agg_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-_r_agg_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-_r_agg_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_agg_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-_r_agg_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-_r_agg_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-_r_agg_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_agg_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-_r_agg_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_agg_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-_r_agg_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_agg_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_agg_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_agg_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-_r_agg_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_agg_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-_r_agg_ .icon-shape,#chatgpt-mermaid-_r_agg_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_agg_ .icon-shape p,#chatgpt-mermaid-_r_agg_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-_r_agg_ .icon-shape .label rect,#chatgpt-mermaid-_r_agg_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_agg_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-_r_agg_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-_r_agg_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-_r_agg_ [data-look="neo"].node rect,#chatgpt-mermaid-_r_agg_ [data-look="neo"].cluster rect,#chatgpt-mermaid-_r_agg_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-_r_agg_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_agg_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-_r_agg_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-_r_agg_-gradient);stroke-width:1px;}#chatgpt-mermaid-_r_agg_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_agg_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-_r_agg_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-_r_agg_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_agg_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-_r_agg_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-_r_agg_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_agg_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-_r_agg_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_agg_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_agg_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_agg_ .node tspan[font-weight="normal"],#chatgpt-mermaid-_r_agg_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-_r_agg_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-_r_agg_ .node rect,#chatgpt-mermaid-_r_agg_ .node circle,#chatgpt-mermaid-_r_agg_ .node ellipse,#chatgpt-mermaid-_r_agg_ .node polygon,#chatgpt-mermaid-_r_agg_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_agg_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-_r_agg_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-_r_agg_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-_r_agg_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_agg_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Optional External ServicesBrowser / Installed PWALocal Build and ExecutionLLM Provider / Optional ProxyAsset CDNCloud Backup / PublishStorageOptional WebContainerDirect HTML RuntimePhaser 4Babylon.jsLudraNext.js Creator StudioAgent ControllerPi Agent CoreOPFS + IndexedDBBrowser-native toolsAsset Search / OptimizerWorkersSandboxed Preview iframeLocal Game Test HarnessLLM callsAsset downloadsOptional sync





Notice what is missing:
- No agent worker hosted on your server.
- No Docker build worker.
- No hosted Playwright worker.
- No cloud-based game execution.
- No server-side project filesystem.
The creator's browser handles all the development work.
Client-side components
Component	Implementation
UI	Next.js + React
Agent	Pi Agent Core
Agent execution	Web Worker
File system	OPFS
Project metadata	IndexedDB
Node/npm environment	Optional WebContainer
Game engines	Browser-loaded engine modules
Asset compression	Web Workers + WASM
Preview	Sandboxed iframe
Testing	Custom browser-native test harness
Persistence	IndexedDB + OPFS
Model connection	BYOK or LLM proxy

A useful detail: OPFS supports efficient file access, including synchronous access handles in workers. That makes it a good foundation for the virtual project workspace. 

MDN

Should you still use Playwright?
Not as your primary client-side testing solution.

Playwright is excellent when you control a Node.js process that can launch browsers. But that is not the same as testing entirely inside the user's existing browser.

Instead, expose a testing bridge from each game iframe:
const GameTesting = {
  async getState() {},
  async pressKey(key, duration) {},
  async tap(x, y) {},
  async advanceFrames(count) {},
  async captureCanvas() {},
  async getErrors() {}
};


Run these commands through MessageChannel.

This gives you:
- Gameplay testing.
- State inspection.
- Screenshot capture.
- Runtime error monitoring.
- Repeatable input scenarios.
For visual QA, capture the actual game canvas as a Blob and send it to the vision model.

You won't get every capability of full Playwright, but you avoid running a separate browser infrastructure.
4. The most important issue: PWA lifecycle and mobile suspension
Your concern is absolutely valid.

But this problem is not exclusive to installed PWAs.

Browsers generally treat hidden pages as something they can suspend to conserve resources.

On desktop Chrome, pages may be frozen or discarded. When frozen, JavaScript tasks stop executing. 

Chrome for Developers+1

On iOS, things are even more restrictive.

An installed Home Screen web app does not get a general-purpose background execution facility. The documented background triggers are limited, and the recommended synchronization strategy is to resume when the app becomes visible again. 

Progressive Web Apps

On Android, background browser pages can also be frozen or discarded when resources are constrained.

There is one API worth knowing:

Screen Wake Lock API
let wakeLock;

async function enableWakeLock() {
  if ("wakeLock" in navigator) {
    wakeLock = await navigator.wakeLock.request("screen");
  }
}


This can prevent the screen from dimming while the user is actively working. But it is not a way to keep your application running after the user switches apps. The browser can release the lock when the document becomes inactive or invisible. 

MDN

Therefore, don't depend on an uninterrupted five-minute or ten-minute agent session.
5. Make the agent interruption-resilient
This is much more important than attempting to keep the PWA alive.

I'd implement a checkpoint after every significant tool operation.

For example:
Project: Neon Dash
  |
  |-- Checkpoint 001
  |     Game brief created
  |
  |-- Checkpoint 002
  |     Assets imported
  |
  |-- Checkpoint 003
  |     Player implemented
  |
  |-- Checkpoint 004
  |     Collision system implemented
  |
  |-- Checkpoint 005
  |     Build verified


The browser should save:
- Agent conversation and tool results.
- Current task and pending action.
- Project files.
- Current engine and version.
- Selected assets.
- Build state.
- Last successful tests.
- Current repair iteration.
I would use:
Storage	What to store
OPFS	Actual project files and asset workspace
IndexedDB	Agent history, task journal, checkpoints
Cache Storage	Engine modules and static assets
R2, optional	Cross-device backup and published games

Request persistent browser storage through navigator.storage.persist() when appropriate, but don't assume the browser will always grant it. Origin storage can otherwise be evicted under certain conditions. 

MDN+1

Lifecycle handling
document.addEventListener(
  "visibilitychange",
  async () => {
    if (document.visibilityState === "hidden") {
      await persistCurrentProject();
      await persistAgentState();

      stopPreviewRendering();
      markTaskInterrupted();
    }

    if (document.visibilityState === "visible") {
      await restoreAgentState();
      await restoreProjectFiles();

      showResumeOption();
    }
  }
);


The real implementation should already be autosaving continuously, rather than relying on this final event. Mobile termination may happen without a reliable cleanup event. 

Chrome for Developers+1

A key detail: don't automatically repeat a tool call that might already have completed. Give each tool operation a unique ID and persist its result before continuing the agent loop.

When the app resumes, reconcile the last agent event, workspace snapshot and operation journal.

6. Should the creator feature be desktop-only?
My recommendation: Yes for the full studio initially
But I wouldn't make every creation feature desktop-only.

I'd create three creator experiences.
Desktop Creator Studio
Full experience









rosebud.ai


Full coding agent, all four engines, asset management, visual reference canvas, local compilation, automated playtesting, editing and publishing.

Mobile Quick Creator
Limited experience









astrocade.com


Prompt-to-simple-game, image references, small edits, limited direct HTML and Phaser templates, quick preview and saved drafts.

Mobile Game Feed
Core product









iphonesoft.fr


Scroll, play, like, comment, save, remix and share.

Why desktop first?
Factor	Desktop	Mobile
Available memory	Generally higher	More constrained
WebContainers	Chromium fully supported	Not a dependable full-studio target
Multi-panel editing	Comfortable	Difficult
Long agent sessions	More practical	Easier to interrupt
3D development	More practical	More restrictive
Keyboard shortcuts	Natural	Limited
File management	Better	More constrained

The current WebContainers support matrix lists desktop Chromium as supported, with Safari and Firefox still in beta. 

WebContainers

I would initially support the full editor on Chrome and Edge desktop. Your Windows/Edge environment is a good first development target.

For mobile, detect actual capabilities rather than just blocking users by user-agent string.

An entry-level Android phone might support simple direct HTML game creation even though it cannot comfortably run a full Node/npm toolchain.

So make full Creator Studio desktop-first, not the entire platform desktop-only.

7. BYOK vs server-routed models
This is the other major architectural decision.
Mode A: BYOK — direct browser-to-provider calls
Browser Agent
     |
     | API key
     v
LLM Provider
     |
     v
Browser Agent


Advantages:
- No LLM proxy infrastructure.
- User pays their own provider bill.
- Agent remains local.
- No need to store provider credentials on your server.
However, an API key used in the browser is not truly secret. Users and malicious scripts running in the same origin can potentially access it.

OpenAI explicitly warns against deploying API keys in browsers or mobile applications. 

OpenAI Help Center+1

Anthropic has an explicit dangerouslyAllowBrowser option for browser requests, but that does not make the key secure; it simply allows the direct request. 

Claude Platform Docs+1

My suggested BYOK rules:
- Keep keys in memory by default.
- Never write them into the project or agent transcripts.
- Never expose them to the game iframe.
- Don't send them to analytics.
- Use a strict Content Security Policy.
- Warn users that direct browser BYOK exposes their key to the application environment.
- Allow explicit deletion and key rotation.
Don't treat encryption in IndexedDB as sufficient protection against malicious JavaScript running on the same origin.
Mode B: Server-routed API calls
Recommended default for mainstream creators
Browser Agent
     |
     | Tool calls / context
     v
Minimal LLM Proxy
     |
     v
Model Provider
     |
     v
Streamed response
     |
     v
Browser Agent executes tools locally



You don't need a hosted coding-agent process here.

Your server simply:
- Authenticates the user.
- Checks quotas.
- Routes the model request.
- Keeps your provider key secret.
- Streams the response.
The agent loop, tool execution, project file editing, build, tests and preview still happen entirely in the browser.

Pi Agent Core has a documented streamProxy() utility specifically for this browser-to-server arrangement. 

npm

One clarification: model inference still costs money. The proxy reduces your infrastructure needs, not the model provider's token charges. You can either charge users for your own AI credits or route their own credentials without taking on token costs.

8. My final recommended architecture
VibeGameAgent — Client Edition
Recommended architecture
Client-side
- Next.js PWA.
- Pi Agent Core.
- Browser-native tools.
- OPFS + IndexedDB workspace.
- Web Workers for optimization.
- Optional WebContainer for Node/npm.
- Phaser 4 / Babylon.js / Ludra / Direct HTML.
- Sandboxed preview iframe.
- Browser-native game test harness.


Minimal network services
- Optional serverless LLM proxy.
- Authentication and usage quotas.
- Asset CDN.
- R2 object storage.
- Presigned uploads for publishing.
- Optional cross-device project sync.


Creator availability
- Full advanced studio: Desktop.
- Lightweight creator: Mobile.
- Feed and game playing: All supported devices.


9. What I'd prototype first
Before building the complete product, I'd make a small technical proof of concept with these six requirements:
Test	Success criterion
Pi agent in browser	Complete a multi-turn tool-calling session
Local file system	Create, modify and restore a project using OPFS
Phaser preview	Generate and execute a game without a server build
Babylon preview	Generate a simple scene locally
PWA suspension	Resume after freezing/reloading without losing edits
LLM proxy	Stream model output without uploading the project workspace

The most important test is the fifth one. Manually freeze the page in Chrome using chrome://discards, then restore it. Verify that the agent can continue from the last completed operation. 

Chrome for Developers

My ultimate recommendation: Build a desktop-first, browser-native coding environment using Pi Agent Core, OPFS, Web Workers and prebundled engine runtimes. Add WebContainers only if you genuinely need Node/npm inside the browser and its commercial licensing works for your business.

This gives you the biggest advantage you're looking for: your users provide the compute, your platform provides the intelligence and tools, and your server doesn't need to run a coding agent or game-build farm.

Mobile creators can still participate, but their workflow should be short, resumable and deliberately less ambitious than the full desktop studio.
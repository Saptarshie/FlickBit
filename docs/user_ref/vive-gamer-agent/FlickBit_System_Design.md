# FlickBit — Client-Side VibeGameAgent Architecture & System Design

**Repository:** `https://github.com/Saptarshie/FlickBit`  
**Target:** Browser-first, resumable game-creation harness inside the existing FlickBit PWA  
**Prepared:** 16 November 2026  
**Status:** Proposed architecture; implementation must begin with a repository audit and small browser-compatibility spikes.

---

## 0. Executive decision

Move the **game-creation harness** into the creator's browser. Keep FlickBit's social product and artifact-delivery backend, but do not make the server run the coding agent, edit creator files, install project dependencies, build games, or run the mandatory creator QA loop.

The browser owns:

- Game planning and engine selection.
- Multimodal reference-image understanding.
- Asset retrieval and selection.
- Project files and version checkpoints.
- Agent orchestration and tool execution.
- Local preview, build, gameplay checks, screenshots and visual QA.
- Repair iterations and final artifact assembly.

The server remains responsible for:

- Authentication, accounts and social features.
- Feed, recommendation, comments, likes, saves, follows, notifications and event ingestion.
- Asset catalogue delivery and immutable asset CDN delivery.
- An optional **thin LLM proxy** that forwards model requests but never executes agent tools or creator code.
- Publishing: artifact upload, SHA-256 verification, manifest/schema/security checks, metadata persistence and immutable artifact delivery.
- Optional project backup/sync, only when the creator enables it.

The public feed stays mobile-first. The **advanced creator studio becomes desktop-first** because browser Node environments, large asset workspaces and sustained build/preview sessions are not reliable on mobile. Mobile retains a lightweight, resumable prompt-to-game flow for Direct HTML/simple templates.

### Recommended technical choices

| Concern | Proposed choice |
|---|---|
| Agent loop | `@earendil-works/pi-agent-core`, browser-bundle spike first |
| Agent orchestration | Small deterministic client controller + Pi Agent Core; no LangGraph initially |
| Client tool execution | Dedicated Web Worker + typed tool bridge |
| Local project files | OPFS for files; IndexedDB for metadata, transcript and operation journal |
| Full Node/npm environment | Optional WebContainer on supported desktop Chromium only; not a required dependency |
| Simple runtime | Existing `micro`, exposed as canonical `direct-html` for new projects |
| 2D | Existing Phaser 4.2.1 shared runtime |
| 3D | Babylon.js 9.36 adapter, disabled until its runtime bundle is built and tested |
| Agent-native alternative | Ludra adapter, experimental until build/preview/security/size gates pass |
| Assets | Preserve existing `@playloop/assets` registry concepts; split browser-safe logic from Node ingestion/optimization |
| Browser QA | Local preview iframe + deterministic Play SDK test contract + browser-native test runner |
| Server browser testing | Not required in the creator loop; retain optional CI/admin artifact audit separately |
| Publishing | Existing immutable, content-addressed artifact model and separate play origin |
| App stack | Keep the existing pnpm/Turborepo + Next.js/React/Drizzle conventions; do not rewrite the whole app |

**Do not start by replacing the current generation pipeline.** First preserve its behavior and contracts, then move execution into a browser runtime behind feature flags.

---

## 1. Current repository audit — facts to preserve

This design is based on the public `main` branch inspected on 16 November 2026. Re-audit the checked-out commit before changing files.

### 1.1 Existing application

- The repository is named **FlickBit**, while the root README and package names currently use **PlayLoop**. Do not silently rename the product or package namespace during this migration.
- The current app is a pnpm/Turborepo monorepo.
- `apps/web` is a Next.js 15 App Router application with React 19, Auth.js, Zustand and TanStack Query.
- Development uses PGlite over the Postgres wire protocol; production is documented around Postgres + pgvector.
- `apps/play-worker` is a separate Express process that serves immutable HTML artifacts, injects the guest SDK shim, serves runtime/assets, applies the play-origin CSP and exposes an internal smoke-test endpoint.
- The feed is a vertical, mobile-first Reels-style feed. It uses a separate game origin and sandboxed iframe; that isolation is a core product/security property and must remain.

### 1.2 Existing packages

| Existing package/app | Current role | Migration instruction |
|---|---|---|
| `packages/ai` | Node-oriented planner, art director, coder, repair, visual review, metadata and multi-stage generation pipeline | Keep as legacy/server/seed tooling initially. Do not import it into a browser bundle. Extract browser-safe prompts, schemas and logic into new or clearly separated modules. |
| `packages/sdk` | Host/guest `PlayLoop` protocol, shim, game host and runtime registry | Preserve its protocol and compatibility. Extend it for client preview/testing without weakening the feed sandbox. |
| `packages/gamekit` | Single-HTML artifact validation, templates, smoke/playtest utilities | Split pure browser-safe validation from Node-only smoke tooling where necessary. Keep old artifact validation working. |
| `packages/assets` | Asset registry, licence metadata, image/audio optimization, ingestion, browse and GLTF support | Preserve its registry/provenance design. It currently contains Node-specific code (`node:crypto`, filesystem access, Sharp, FFmpeg-oriented processing); do not import the existing package wholesale into the browser. Split core/browser/node entry points. |
| `packages/db` | Drizzle schema, migrations, queries and event rollups | Keep server-owned. Add only the metadata needed for published client-created versions and optional sync. |
| `packages/recsys` | Candidate generation, ranking, reranking and diversity | Keep unchanged for this project unless a separate feed issue requires changes. |
| `apps/play-worker` | Artifact/static delivery, runtime injection, CSP and server smoke route | Keep as local/dev and/or static artifact delivery. Remove it from the **mandatory creator QA loop**; it must not execute the agent. |
| `apps/web` | Social app, creator UI and API routes | Keep social backend; make the advanced Studio's agent/workspace/preview flow client-owned. |

### 1.3 Existing generation behavior worth preserving

The current pipeline already has a valuable sequence:

1. Intent/safety check.
2. Game specification/planner.
3. Art direction.
4. Code generation.
5. Static artifact validation.
6. Browser smoke/runtime gate.
7. Asset-use validation.
8. Score/SDK contract checks.
9. Gameplay playtest.
10. Visual screenshot review.
11. Bounded repair loop.
12. Metadata and version creation.

Follow-up edits reuse the prior spec and current artifact rather than replanning the whole game. Remixes fork a parent version and can receive a fresh art direction. Keep these behaviors.

### 1.4 Existing runtime state (important)

The current `packages/sdk/src/runtimes.ts` has:

- `micro` — available; no separate runtime file; the small inline host/game shim. This should become the public-facing **Direct HTML** option while remaining backward-compatible with old `micro` manifests.
- `phaser4` — available at Phaser `4.2.1`; the registry records a measured full runtime around 344 KiB gzip.
- `babylon` — present in the registry at Babylon `9.36.0`, but currently marked `available: false`; the full UMD build is recorded around 1,881 KiB gzip. The comments mention smaller tree-shaken bundles, but the current registry does not enable it.
- **Ludra is not currently registered in `RUNTIMES`** and must be treated as a new experimental adapter, not as an already-working runtime.

The root manifest currently includes Phaser `4.2.1` and Babylon.js `9.36.0` dependencies. There is also a `runtimes/babylon` directory and runtime benchmark/install scripts. Inspect these before creating duplicates.

### 1.5 Existing asset state

`packages/assets` already contains a content-addressed asset registry with categories, tags, SHA-256, licences, attribution, pixel-art metadata and optimized file details. Its catalogue/ingestion concepts are useful and should be reused. The current pipeline selects a small ranked shortlist rather than sending the entire catalogue to the model. Preserve that approach.

### 1.6 Existing contracts and documentation to reconcile

- `docs/03-game-artifact-spec.md` describes a single HTML artifact with a 300 KB target and 500 KB hard limit.
- The current runtime registry separates game code from shared engine runtime files and serves runtimes/assets from the play origin.
- The conversation's proposed 2.5 MB/game cap is a **different budget** from the historical HTML-shell cap. Do not silently overwrite one number with the other. Define separate measured budgets (see section 8).
- `docs/12-mobile-first.md` currently says the full Studio should work on phones. This proposal changes that: feed remains mobile-first; advanced local authoring is desktop-first; mobile gets a constrained Quick Create experience.

---

## 2. Target product and non-goals

### 2.1 Target creator experience

A creator can:

1. Start a new game from text, one or more reference images, or a remix.
2. See a structured brief and the selected engine, with a reason.
3. Search/preview/import licensed assets from Kenney, Quaternius, Poly Haven, ambientCG and creator uploads.
4. Watch the agent edit a local project and see a live preview.
5. Ask follow-up changes in natural language.
6. Inspect diagnostics, screenshots, test results, asset usage and size budgets.
7. Roll back to a previous checkpoint.
8. Publish a verified immutable version.
9. Continue working if the tab reloads or is suspended, from the last completed checkpoint.

### 2.2 Explicit non-goals for the first client-side release

- No hosted coding-agent worker.
- No server-side game build farm.
- No server-side Playwright execution required for each creation turn.
- No arbitrary shell access on the creator device.
- No arbitrary npm package installs by default.
- No full mobile WebContainer support requirement.
- No real-time multiplayer runtime infrastructure.
- No simultaneous multi-agent swarm for every game. Use one coding agent with specialist prompt stages and tools first.

---

## 3. Architecture decisions (ADRs)

### ADR-001 — Local-first creator harness

The browser owns orchestration, tool execution, project files, preview, validation, playtesting and repair. The server never runs the creator's coding agent or executes the creator's generated game during the normal creation flow.

### ADR-002 — Keep the social backend

Do not turn the whole social application into a static client-only app. Auth, social graph, feed ranking, event ingestion, public metadata, publishing and artifact delivery remain server-backed.

### ADR-003 — Pi Agent Core, not the Pi CLI/Coding Agent SDK

Start with `@earendil-works/pi-agent-core` and explicitly test its browser bundle and Worker execution. Do not attempt to bundle the desktop Pi CLI, Node shell tools or filesystem implementation into the PWA. Provide browser-native tools.

Use a provider abstraction and custom `streamFn`. `streamProxy()` is suitable for a thin server proxy mode. In proxy mode, the server forwards model requests and streams responses; it does not execute tools or retain the workspace.

### ADR-004 — Deterministic controller around the agent

The LLM may plan and choose among approved operations. A deterministic client controller owns run state, permissions, quotas, operation IDs, checkpoints, timeouts, retry counts and publish gating. Do not let the agent self-authorize dangerous capabilities.

### ADR-005 — Browser storage is the source of truth for drafts

- OPFS: project files, source assets, generated assets and snapshots.
- IndexedDB: project metadata, chat transcript, tool-operation journal, settings, build/QA reports and references to OPFS files.
- Cache Storage: version-pinned engine bundles, templates and static assets.
- R2/DB: published artifacts and optional user-enabled backup/sync.

Request persistent storage where available, but never assume it will be granted or retained. The app must recover from a fresh page load and from storage eviction where possible (export/backup prompt).

### ADR-006 — No mandatory WebContainer

Provide a browser-native path for Direct HTML and prebundled Phaser/Babylon runtimes. Add WebContainer as an **optional desktop-only toolchain** for workflows that genuinely need Node/npm/CLI (especially Ludra CLI), only after a commercial licence and cross-origin-isolation compatibility review. Do not make it required for all creators.

If WebContainer is unavailable, direct HTML and template-based Phaser/Babylon projects must still work using pinned browser modules and the platform's own browser build adapters. Do not pretend a full Node environment exists in an ordinary browser Worker.

### ADR-007 — Desktop-first advanced Studio, mobile-first feed

The feed and game playback remain mobile-first. The advanced editor is optimized for desktop Chromium first. Mobile supports a smaller resumable creator flow: Direct HTML/simple templates, short prompts, reference upload, preview and save draft. Hide/disable only features that truly require desktop capability, not the entire Studio route.

### ADR-008 — Runtime selection is allowlisted and version-pinned

The model may recommend an engine; the client controller validates the choice against an engine registry. The manifest stores exact runtime ID and version. Never let a model specify an arbitrary script URL or npm dependency.

### ADR-009 — One stable artifact/host protocol

Keep the current content-addressed HTML artifact and `PlayLoop` host/guest protocol for backward compatibility. Extend the manifest and protocol version additively. Old `micro` artifacts continue to resolve. New engine adapters use the same host bridge for platform services.

### ADR-010 — Preserve the separate play origin

Published games remain untrusted code. Keep the separate play origin, sandboxed iframe, strict CSP and validated message protocol. The client-side preview must use equivalent isolation. Never use `allow-same-origin` casually; do not combine it with unrestricted script execution for untrusted games.

### ADR-011 — Asset ingestion is a build/admin task; asset consumption is client-side

The large public asset catalogue is imported, hashed, licensed, optimized and published ahead of time. The creator browser searches the static metadata, downloads selected content-addressed assets and may do lightweight local processing. Do not run Node Sharp/FFmpeg ingestion in the browser.

### ADR-012 — No silent runtime fallback

If a requested runtime is disabled or unsupported on the current device, explain the reason and offer a compatible alternative. Do not stamp a game as Babylon if it was actually generated with Phaser or Direct HTML.

---

## 4. Logical architecture

```text
┌──────────────────────────── FlickBit PWA ──────────────────────────────┐
│                                                                        │
│  Next.js UI                                                            │
│   ├─ Feed / social UI (existing)                                        │
│   └─ Studio UI (desktop advanced; mobile quick-create)                 │
│                                                                        │
│  Client VibeGameAgent                                                  │
│   ├─ Run controller / state machine                                    │
│   ├─ Pi Agent Core (inside dedicated Worker where compatible)         │
│   ├─ Provider adapter (BYOK direct or thin proxy)                      │
│   ├─ Browser tool registry                                             │
│   ├─ Context / transcript compaction                                   │
│   └─ Checkpoint + idempotent operation journal                         │
│                                                                        │
│  Local project environment                                             │
│   ├─ OPFS project workspace                                            │
│   ├─ IndexedDB metadata/transcript/journal                             │
│   ├─ Asset browser + local optimizer                                   │
│   ├─ Engine registry                                                   │
│   │    ├─ Direct HTML / micro                                           │
│   │    ├─ Phaser 4                                                     │
│   │    ├─ Babylon.js (feature-gated)                                   │
│   │    └─ Ludra (experimental)                                         │
│   ├─ Preview Host + sandboxed iframe                                   │
│   └─ Browser verification harness                                      │
│                                                                        │
└────────────────────────────────────────────────────────────────────────┘
                       │                         │
              LLM request only             Publish/sync only
                       │                         │
          ┌────────────▼─────────┐   ┌────────────▼─────────────────────┐
          │ Optional LLM Proxy   │   │ Existing FlickBit backend       │
          │ forwards stream only │   │ Auth / DB / feed / social       │
          │ no tools or workspace│   │ publish commit / R2 / CDN       │
          └────────────┬─────────┘   │ static asset/runtime delivery    │
                       │             └──────────────────────────────────┘
                 LLM provider
```

### 4.1 Runtime boundary

The agent Worker must not share an execution context with the game iframe. The preview iframe must not access:

- OPFS or IndexedDB project storage.
- Provider keys or LLM request credentials.
- App cookies or Auth.js sessions.
- Other projects or creator assets not intentionally attached to the game.
- Arbitrary platform API routes.

The only allowed communication between the game and host is the small, validated `PlayLoop`/`Play` message protocol.

---

## 5. Client-side application components

### 5.1 Studio UI

The Studio UI should be presentation and user interaction only. It talks to the client controller through a typed bridge.

Main panels:

- **Chat:** prompt, follow-up edits, model/provider selection, usage display.
- **Preview:** live game, restart, pause, mute, device aspect ratio and game controls.
- **Assets:** selected assets, licence/provenance, thumbnails, replace/remove.
- **Versions:** local checkpoints, compare, restore, fork/remix.
- **Quality:** build, runtime, gameplay, visual, performance and size reports.
- **References:** uploaded images, crops, text notes and source references.

For mobile Quick Create, collapse to a chat-first view with an expandable preview. Do not mount WebContainer or advanced multi-engine tooling on low-capability devices.

### 5.2 Agent Worker

Create a dedicated Worker for the long-running agent loop and browser tools. Do not run model loops or file processing on the UI thread.

Responsibilities:

- Create and manage a Pi Agent Core instance.
- Register only approved browser tools.
- Stream text, tool calls and progress to the UI.
- Persist the transcript and operation journal.
- Handle AbortSignal/cancel.
- Checkpoint after every completed tool operation and important generation stage.
- Resume by reconciling the journal with the last saved project revision.

A Web Worker may itself be suspended/terminated when the page is discarded. It is not a background-service guarantee. Treat every run as interruptible.

### 5.3 Browser-native project filesystem

Define an interface independent of OPFS:

```js
export const projectFs = {
  async list(projectId, path) {},
  async read(projectId, path) {},
  async write(projectId, path, bytes) {},
  async patch(projectId, path, patch) {},
  async remove(projectId, path) {},
  async stat(projectId, path) {},
  async snapshot(projectId) {},
  async restore(projectId, revisionId) {}
};
```

Implementation uses OPFS for large files and IndexedDB for metadata. Validate every path, reject `..`, absolute paths and symlink-like traversal. Enforce project and file size limits. Keep original assets immutable; create optimized derivatives as separate files.

### 5.4 Optional WebContainer environment

Make this a pluggable `ExecutionEnvironment`:

```js
export const executionEnvironment = {
  id: "browser-native", // or "webcontainer"
  async createProject() {},
  async runAllowedTask(taskId, args) {},
  async readFile(path) {},
  async writeFile(path, bytes) {},
  async startPreview() {},
  async stop() {},
  async dispose() {}
};
```

`browser-native` is the default and supports Direct HTML plus template-based Phaser/Babylon previews/builds.

`webcontainer` is optional and gated by:

- Desktop Chromium feature detection.
- Cross-origin isolation headers and resource compatibility.
- Explicit commercial WebContainer API licence confirmation before production use.
- Memory/CPU monitoring and project dependency allowlists.
- User-visible fallback when unsupported.

Do not use arbitrary shell input from the model. Expose named, allowlisted tasks such as `install-approved-template-deps`, `build-phaser-template`, and `ludra-build`.

---

## 6. Agent orchestration and model connectivity

### 6.1 Agent shape

Use one primary coding agent with specialist *turns* rather than multiple independent agents by default:

1. Planner turn.
2. Art-direction/asset-selection turn.
3. Coding turn.
4. Repair turns.
5. QA critic turn.
6. Metadata turn.

This preserves the current specialist pipeline while avoiding coordination overhead and multiple simultaneous model bills. A separate visual critic model can be enabled for difficult image-reference tasks.

### 6.2 Pi integration

Use `@earendil-works/pi-agent-core`, not the Pi terminal CLI. Before integrating the whole Studio, create a small Vite/browser proof that confirms:

- It bundles without Node-only imports in the client graph.
- It runs in a dedicated Worker.
- A custom tool can read/write a browser project file.
- It can accept image content.
- It can stream through both direct provider transport and `streamProxy()`.
- A session can be serialized and restored from IndexedDB.

Do not assume the entire Pi package family is browser-safe merely because `streamProxy()` exists. Pin the exact package version tested by the app.

### 6.3 Provider modes

**Mode A: BYOK direct**

- Provider calls originate from the browser.
- Keys remain in memory by default and are not written to IndexedDB, OPFS, URL, logs, analytics or game files.
- Explain clearly that a key used in browser JavaScript is visible to the browser environment and can be exposed by XSS or malicious extensions.
- Support only providers/models whose browser/CORS setup works.
- The game iframe must never receive the key.

**Mode B: FlickBit thin proxy**

- Browser agent calls `/api/llm/stream` (or equivalent).
- The route authenticates/limits the request, forwards the model request and streams the provider response.
- The proxy does not run tool calls, does not read/write projects, does not build games, does not run tests and does not persist prompt/code/image payloads by default.
- If platform-paid keys are used, enforce quota, rate limit, concurrency and model allowlist server-side.
- If users bring their own key through a proxy, don't persist it; use a short-lived, explicit credential flow and review provider terms.

**Mode C: local endpoint (optional)**

- Desktop users may connect to Ollama or another localhost OpenAI-compatible endpoint.
- This is an advanced configuration and must account for browser mixed-content/CORS/private-network restrictions.

### 6.4 LLM context discipline

Do not send the entire repo or asset catalogue on every turn. Send:

- GameBrief and selected engine docs.
- Current project tree summary.
- Relevant files/symbols/ranges only, retrieved through Section 6.5.
- A compact summary of old chat turns plus recent turns.
- Selected assets (IDs, metadata, preview images when useful).
- QA report and relevant screenshots.
- Accepted requirements, assumptions and rejected/accepted suggestions.

Use patches for follow-up edits. Full rewrite is a fallback when a patch fails or the file structure needs substantial change. The context resolver, not the model prompt alone, enforces read budgets and records source ranges.


### 6.5 Recursive context retrieval and programmatic project inspection

The coding agent must not receive the complete project repository by default. Implement an **RLM-inspired context retrieval layer** that lets the agent explore the project through bounded, recursive tool calls. This is an architectural pattern inspired by recursive environment inspection; it is **not** a claim that the application implements the published Recursive Language Model algorithm or recursively trains/runs a model inside the browser.

The retrieval layer should build and maintain a compact, local project index:

- File tree: normalized path, file type, byte size, revision/hash, generated/vendor/asset classification.
- Text index: searchable content for source, JSON, Markdown, CSS, HTML and supported text formats.
- Symbol index: exported functions/classes, declarations, component names and line ranges when a browser-safe parser is available.
- Dependency map: imports/references between project files and known engine/SDK modules.
- Asset index: asset IDs, paths, dimensions, animation/frame information, format and licence provenance.
- Project map: package/module summaries, entry points, test files, runtime adapter and build commands.

Use progressive retrieval levels rather than a full-repository dump:

1. **L0 — project map:** directory summary, entry points, engine descriptor, manifest and latest checkpoint.
2. **L1 — module map:** relevant package/module summaries, imports and exports.
3. **L2 — symbol map:** matching classes/functions/components and their exact file/line locations.
4. **L3 — bounded slices:** only the required line ranges, call sites, tests and nearby context.
5. **L4 — full file:** retrieve the complete file only when it is small or when surrounding structure is necessary to make a safe change.

The agent can recursively ask the environment to expand a result. For example: search `player.jump`, inspect the matching symbol, inspect its imported physics helper, inspect the relevant test and then read only the involved source ranges. Each expansion returns stable references such as `{path, revisionHash, startLine, endLine, symbol}` so the next model turn can request more detail without repeating previous retrieval.

Required browser-safe tools:

| Tool | Contract |
|---|---|
| `list_project_files` | List a bounded directory tree with ignore rules |
| `search_project_text` | Search indexed text and return capped snippets with line numbers |
| `inspect_project_symbols` | Return symbols and source ranges using an available browser-safe parser |
| `read_file_range` | Read a specified line/byte range with a hard output limit |
| `read_symbol` | Read one symbol plus limited surrounding context |
| `inspect_import_graph` | Expand incoming/outgoing dependencies to a bounded depth |
| `get_project_map` | Return compact architecture and entry-point summary |
| `get_file_history` | Return checkpoint/diff metadata for a file |
| `get_diagnostics` | Return current build/runtime/test errors with file references |

Parser implementation rules:

- Prefer a browser-safe parser or WASM parser that is lazy-loaded in a Worker. Do not pull Node-only TypeScript compiler services into the browser bundle.
- A fast text-search fallback is mandatory when a parser does not support a file type.
- Treat generated bundles, lockfiles, binary assets, vendored dependencies and ignored folders as non-readable by default; require an explicit tool request to inspect them.
- Never recursively read the entire project simply because a search result references many files. Rank and expand only relevant results.
- Tool outputs must be capped by bytes/tokens, number of matches, recursion depth and total retrieval budget. Initial defaults can be tuned from telemetry; a reasonable starting policy is depth 4, 20 file references and a configurable context-token budget per turn.
- Record which paths/ranges were inspected so the agent can avoid repeated reads and can explain the evidence behind a proposed edit.

Context assembly should produce a compact **Context Pack** containing the current GameBrief, accepted decisions, relevant project map, selected source ranges, applicable engine/SDK docs, relevant assets and latest diagnostic evidence. Old conversation turns should be summarized into durable project decisions rather than replayed wholesale.

### 6.6 Surgical editing and transactional patch operations

Reading and editing must be separate capabilities. The model proposes a patch; the deterministic file-operation layer validates and applies it.

Preferred edit operations, in order:

1. `apply_unified_diff(path, diff, expectedRevisionHash)` for ordinary focused code edits.
2. `replace_range(path, startLine, endLine, replacement, expectedRevisionHash)` for bounded edits with known line anchors.
3. `insert_at_symbol(path, symbolId, position, content, expectedRevisionHash)` for insertion around a known symbol.
4. `replace_symbol(path, symbolId, replacement, expectedRevisionHash)` when a parser can unambiguously identify the symbol.
5. `rename_symbol(symbolId, newName, projectRevision)` only when the symbol index can enumerate and update all supported references; otherwise return a warning and require a focused manual plan.
6. `write_new_file(path, content)` for new files.
7. `write_full_file(path, content, reason, expectedRevisionHash)` only for new files, small files, or explicitly justified structural rewrites.

Do not use unconstrained repository-wide regex replacement as the default edit mechanism. Do not replace a complete file for a one-function change. Do not apply a patch against a stale file revision.

Every mutation must be transactional at the project-revision level:

- The agent first creates an `EditPlan` listing files, symbols/ranges, intended changes, dependencies and risk.
- The editor stages all changed files in a new revision/snapshot.
- Validate path safety, expected file hashes, patch applicability and diff size.
- Show the diff in the Studio for user-visible changes; auto-apply low-risk edits only after the creator has approved the implementation plan or has explicitly enabled trusted auto-apply.
- Run formatter/parser checks and focused tests before committing the staged revision as the new working checkpoint.
- If any staged operation fails, roll back the whole edit transaction to the last passing revision.
- Preserve untouched files byte-for-byte and preserve asset hashes/provenance.
- Store patch ID, base revision, resulting revision, changed paths, diff summary, tool result and validation report in the operation journal.

A stale-hash conflict must trigger re-read and patch regeneration, not forced overwrite. A failed patch may fall back to a larger rewrite only after the agent explains why and the controller checks the expanded diff.

### 6.7 Bounded ReAct-style multi-turn tool loop

The agent must support a real, multi-turn **reason → act/tool call → observe → continue** loop. The controller, not an unbounded model-generated loop, owns execution, permissions, persistence and stopping conditions.

Conceptual loop:

```text
receive user turn
  -> load project state + compact Context Pack
  -> ask model for response and/or structured tool calls
  -> validate each proposed tool call against schemas and permissions
  -> execute approved read-only calls (parallel only when independent)
  -> execute mutations through the transactional editor
  -> append tool observations and diagnostics
  -> checkpoint workspace + transcript + operation journal
  -> ask model to continue with the new observations
  -> repeat until done, clarification required, approval required,
     cancelled, budget exhausted or fatal error
```

The loop must support:

- Multiple consecutive model turns and multiple tool calls per user request.
- Tool results as first-class observations in the next model turn.
- Sequential dependency-aware tool execution; parallelize only independent read-only calls or explicitly safe tasks.
- Streaming progress to the UI without exposing hidden chain-of-thought. Show concise plan/status, tool names, changed files, findings and decisions—not private internal reasoning traces.
- Pause, cancel, resume, timeout, retry and recovery after tab reload/discard.
- Durable operation IDs and idempotency for file mutations, asset imports, builds and publishing.
- Per-turn and per-task limits for model turns, tool calls, recursion depth, context tokens, wall time, build time, repair cycles and estimated cost.
- Explicit stop reasons: `completed`, `awaiting_clarification`, `awaiting_approval`, `cancelled`, `budget_exhausted`, `failed`.

Initial configurable limits should be conservative (for example: 12 model/tool cycles per task, 40 total tool calls, 4 context-expansion levels and 3 automatic repair cycles). These are product defaults, not universal model limits. Exceeding a limit must pause and summarize remaining work; never spin indefinitely.

The controller stores a `TurnRecord` with user request, current phase, context references, assistant message, proposed tool calls, tool results, checkpoint ID, budget counters and stop reason. On resume, reconcile operations already marked `started` before invoking the model again; never blindly duplicate a completed or uncertain mutation.

Use specialist prompts/turns (planner, art director, asset selector, coder, QA critic and repair) within the same project/session by default. Do not spawn independent agents for each role unless a benchmark demonstrates a clear quality benefit.

### 6.8 Discovery, clarification and improvement-proposal gate

Before implementation, the agent must perform a short discovery pass. This is inspired by structured product-discovery and Superpowers-style brainstorming/planning workflows, but it should remain lightweight and appropriate for quick game creation.

The discovery pass must:

1. Understand the creator's desired outcome and distinguish explicit requirements from inferred preferences.
2. Inspect an existing game/project before suggesting edits; do not ask the creator to repeat information already present in the project or conversation.
3. Identify blocking ambiguities, missing assets, device/orientation constraints, multiplayer/backend expectations, scope conflicts, performance limits and licensing concerns.
4. Separate **must-clarify questions**, **safe assumptions** and **optional improvement suggestions**.
5. Produce a concise GameBrief/ChangeBrief, engine recommendation, asset plan, acceptance criteria and estimated complexity/cost tier.
6. Ask for creator approval before making code changes when a material product/design decision remains unresolved or when the proposed work materially expands scope.

Clarification policy:

- Ask only questions whose answers materially change implementation, asset selection, safety, platform capability or acceptance criteria.
- Batch at most three genuinely independent blocking questions in one clarification step; prefer one concise question when one answer unlocks the work.
- Offer sensible defaults and allow the creator to accept them without answering every optional detail.
- Do not block a clear, low-risk request just to collect preferences. State the safe assumptions and proceed when the creator's request clearly authorizes implementation.
- If the user explicitly asks to brainstorm, plan or review first, do not write project files until the plan is approved.
- If an existing feature conflicts with a new request, explain the conflict and ask which requirement wins. Never silently remove working behavior.

Improvement-suggestion policy:

- Suggest up to three high-value improvements, not a long wishlist.
- Label every suggestion as optional and explain player benefit, implementation impact, asset/runtime implications and whether it affects the download budget.
- Keep user requirements separate from agent suggestions in the persisted brief.
- Never silently implement an optional suggestion. The creator must accept it explicitly; rejected suggestions are recorded so they are not repeatedly proposed in the same project.
- Do not upsell complexity. Prefer the smallest complete playable game, then offer polish as optional follow-up work.

Suggested Studio modes:

| Mode | Behavior |
|---|---|
| `quick_build` | Minimal discovery; apply safe defaults and start promptly |
| `plan_first` | Analyze, clarify, suggest improvements and wait for plan approval |
| `improve_existing` | Inspect current game, report strengths/issues, propose a change plan and wait where scope is material |
| `edit_existing` | Interpret a follow-up request, inspect only affected context and perform a focused patch |

Persist the selected mode and approval decisions in the project record. A creator's approval applies only to the exact plan revision shown; a materially changed plan requires renewed approval.

### 6.9 Discovery and edit state machine

Extend the workflow states to include:

```text
idle
  -> discovering
  -> retrieving_context
  -> clarifying (only when a blocking question exists)
  -> proposing_plan
  -> awaiting_plan_approval (when required by mode/policy)
  -> editing
  -> building
  -> verifying
  -> repairing (bounded)
  -> ready_for_preview
  -> publishing
  -> completed
```

Any state may transition to `paused`, `cancelled` or `failed` with a persisted reason. `awaiting_clarification` and `awaiting_plan_approval` are resumable states, not failures.

For follow-up edits, start from `retrieving_context`, not a fresh full discovery process. Load the accepted GameBrief, decisions and last passing revision; retrieve only impacted symbols/files; generate an `EditPlan`; then patch.

The UI must show a human-readable preflight card before a material implementation:

- What the agent understood.
- What will be built/changed.
- Engine choice and why.
- Assets to use and licence status.
- Existing features preserved.
- Optional improvements with accept/reject controls.
- Blocking questions, if any.
- Estimated complexity and budget tier.
- Acceptance criteria and test plan.

---

## 7. Game planner and engine registry

### 7.1 Structured GameBrief

Every new project starts with a validated JSON brief:

```json
{
  "schemaVersion": 1,
  "title": "Neon Dash",
  "concept": "A one-finger portrait endless runner through a neon city.",
  "genre": "endless-runner",
  "perspective": "2d-side-view",
  "orientation": "portrait",
  "controls": ["tap", "swipe"],
  "coreLoop": ["avoid obstacles", "collect shards", "increase speed"],
  "winCondition": null,
  "loseCondition": "collision",
  "scoring": "higher",
  "visualStyle": "neon-pixel-art",
  "palette": ["#111827", "#7C3AED", "#22D3EE", "#F472B6"],
  "audioDirection": "short synthesized electronic effects",
  "enginePreference": "auto",
  "engineDecision": null,
  "assetNeeds": ["player", "obstacles", "background", "collectibles"],
  "platformCapabilities": ["score", "save", "leaderboard"],
  "performanceTier": "mobile-light"
}
```

Validate with Zod or JSON Schema before allowing the coder to proceed.

### 7.2 Engine capability registry

Create one registry used by planner, Studio, validator, preview host and publisher. The model must not hardcode runtime URLs.

| Public engine ID | Underlying/current state | Proposed status | Use |
|---|---|---|---|
| `direct-html` | Legacy `micro` runtime | `stable` | Tiny one-screen games, memory, trivia, reaction, grid puzzles, small Canvas/DOM games |
| `phaser4` | Phaser 4.2.1 already registered | `stable` | Most 2D games, physics, tilemaps, scenes, particles, complex animation |
| `babylon` | Babylon 9.36.0 registry entry currently disabled | `preview` until tested | Genuine 3D games only |
| `ludra` | Not registered yet | `experimental` | Agent-native, deterministic 2D games and selected simple 3D games |

Legacy `micro` artifacts must still load. New manifests may use `direct-html`; `resolveRuntime("micro")` must continue to return the legacy-compatible Direct HTML descriptor.

### 7.3 Selection policy

Use deterministic rules first, then permit an LLM recommendation within the allowlist:

- Direct HTML: no complex scene graph, few objects, no sophisticated physics; lowest startup and simplest artifact.
- Ludra: only when its current version supports the requested components and the project benefits from its native validation/test workflow.
- Phaser 4: default for non-trivial 2D games, tilemaps, physics, complex scenes, camera systems, large object counts.
- Babylon.js: only for genuine 3D; never choose it for a 2D game with a fake 3D camera.

The selector must consider device capability, runtime availability, artifact budget and browser support. If a runtime is unavailable, propose an alternative before coding.

### 7.4 Runtime descriptor

Extend the existing runtime registry with fields such as:

```js
{
  id: "phaser4",
  version: "4.2.1",
  status: "stable",
  available: true,
  runtimeUrl: "/r/phaser4@4.2.1-<hash>.js",
  integrity: "sha384-...",
  capabilities: ["2d", "physics", "tilemaps", "particles"],
  approxGzipBytes: 0,
  cspProfile: "engine-phaser-v1",
  artifactFormat: "single-html-with-shared-runtime"
}
```

The numeric size above is deliberately a placeholder in the schema. Populate `approxGzipBytes` from the actual built artifact in CI, not model estimates.

### 7.5 Ludra packaging caveat

Ludra can build a single standalone HTML including the engine and only the modules used. That is attractive for easy publication but is not automatically the same as a shared cached runtime. Initially keep its adapter experimental and record the actual generated bytes. Do not claim a separate reusable Ludra runtime until a tested split/shared-runtime build exists. Its 3D path can pull in Three.js and Rapier; enforce budget and feature checks.

---

## 8. Artifact, runtime and size contracts

### 8.1 Preserve v1 artifacts

Continue to support existing `.html` artifacts and the `pl-manifest`/`PlayLoop` shim. Do not invalidate old SHA-256 hashes or reserialize old artifacts.

### 8.2 New manifest fields

Add fields compatibly:

```json
{
  "manifestVersion": 2,
  "title": "Neon Dash",
  "description": "A one-finger endless runner.",
  "runtime": "phaser4",
  "runtimeVersion": "4.2.1",
  "sdkVersion": 1,
  "orientation": "portrait",
  "controls": ["tap", "swipe"],
  "scoring": "higher",
  "tags": ["arcade", "runner"],
  "assets": [
    {
      "id": "asset_123",
      "sha256": "...",
      "path": "/a/<content-hash>.webp",
      "licenseId": "CC0-1.0"
    }
  ],
  "testContract": "play-test-v1",
  "minHostVersion": 1
}
```

Only the platform stamps the authoritative runtime/version/SDK fields after validating the agent output. The model cannot supply arbitrary runtime URLs, import maps, remote scripts or dependency URLs.

### 8.3 Size budgets — define two metrics

There are currently two different requirements in the project history: the old single-HTML contract (300 KB target / 500 KB hard limit) and the newer 2.5 MB per-game target discussed for game-specific assets.

Keep separate, measured metrics:

1. **HTML/source shell budget:** preserve the current historical policy initially (300 KB target, 500 KB hard ceiling) unless a deliberate ADR changes it.
2. **Unique game payload budget:** target <= 2.5 MiB compressed for game code + per-game unique assets (not shared runtime files). Count actual transferred asset bytes, not uncompressed source sizes.
3. **Cold first-play transfer:** runtime bundle + game code + initial assets. Report separately for each engine and device tier.
4. **Incremental transfer:** only bytes not already cached on the device.

If the business requirement means **2.5 MiB total including the engine**, Babylon's current full runtime entry (~1,881 KiB gzip) leaves very little room for unique game content. It must use a smaller measured runtime build or a separate higher 3D cold-start budget. Never hide runtime bytes by excluding them from the cold-start report.

Assets loaded only after the player enters a level should be measured as deferred payload and still count toward the game's total unique payload cap.

### 8.4 Artifact compatibility

- Engine runtime versions are pinned and content-addressed.
- Shared engine JS is cached immutably.
- Game artifact SHA is computed from exact published bytes.
- Asset URLs use immutable content hashes.
- A new engine version never changes an old published game.
- Runtime migrations require an explicit migration/rebuild and a new game version.

---

## 9. Asset intelligence and optimizer

### 9.1 Reuse current registry

Retain the current asset vocabulary, SHA-256 filenames, categories, tags, licence records, source URL, attribution and pixel-art metadata. Retain the ranked shortlist approach: present a small, relevant selection to the model, not thousands of raw records.

### 9.2 Split package boundaries

The current `packages/assets` contains Node-only imports and should not be bundled into the browser as-is. Split conceptually into:

- `packages/assets-core`: schemas, tags/categories, licence rules, hashes through Web Crypto abstraction, asset ranking, manifest validation and path policy. No Node built-ins.
- `packages/assets-browser`: browser upload processing with Canvas/OffscreenCanvas/Web Workers and browser/WASM codecs where available; image preview and metadata inspection.
- `packages/assets-node`: current Sharp/FFmpeg/glTF ingestion and administrator/build-time ingestion. Keep Node imports here.
- Static asset catalogue and contact sheets served from CDN/R2/play origin.

Do not duplicate the same registry schema in four places. Move the source-of-truth types and validators into the shared core package.

### 9.3 Asset sources

Initial curated providers:

- Kenney for 2D sprites, UI, audio and selected 3D assets.
- Quaternius for low-poly 3D packs.
- Poly Haven and ambientCG for CC0 PBR materials, HDRI and environment assets.
- Creator uploads and generated artwork.

The asset importer runs ahead of time (CI/admin), records exact per-pack/per-file terms, computes hashes, creates optimized variants and publishes the catalogue. Do not assume every asset on a source site has the same licence; every asset needs a verified record.

### 9.4 Search tools

Expose tools:

- `search_assets(query, engine, category, style, licenseFilter, animated, limit)`
- `get_asset_details(assetId)`
- `preview_asset(assetId)`
- `import_asset(assetId, projectId)`
- `replace_asset(projectId, oldAssetId, newAssetId)`
- `get_asset_attribution(projectId)`

Search modes: lexical/tag search, semantic text search, optional image embedding similarity. Licence and engine-compatibility filters are mandatory, not post-hoc UI hints.

### 9.5 Optimization

- 2D raster: Sharp on ingestion server; browser Canvas/OffscreenCanvas/pica only for local uploads and preview.
- Pixel art: nearest-neighbour scaling; indexed palette/PNG where appropriate; avoid lossy WebP artifacts.
- General art/backgrounds: WebP/AVIF with measured visual quality.
- 3D geometry: glTF Transform + Meshopt/Draco where tested.
- 3D textures: KTX2/Basis with ETC1S for color where acceptable and UASTC for higher-quality/data textures; benchmark device compatibility.
- Audio: FFmpeg/Opus at ingestion; browser decode test.
- Fonts: WOFF2 or bitmap/SDF as appropriate.

Do not load a neural upscaler into the game player. Optional local sprite enhancement belongs in the creator's asset editor and should be an explicit action.

---

## 10. Local verification harness

### 10.1 Do not require server Playwright in the creation loop

The creator's browser is already running the game. Build a browser-native harness around a Preview Host and a `PlayTest` contract. Use Playwright in repository CI and optional admin audits, not as a server dependency for every creator turn.

### 10.2 Preview architecture

- Create a fresh sandboxed iframe for each preview/revision.
- Use `sandbox="allow-scripts"` without `allow-same-origin` for untrusted game code.
- Pass a `MessagePort` to the iframe at initialization; use a strict versioned protocol.
- Validate message source, schema, payload size, message rate, project ID and session nonce.
- Keep the platform's auth and provider credentials in the parent app/agent Worker, never in the game frame.
- Restrict external network access. The game may load only pinned engine runtime and content-addressed asset URLs explicitly allowed by the artifact host/CSP.
- Tear down previous iframes, timers, audio and object URLs when changing previews.

Local preview can use a generated `srcdoc`/Blob document with the runtime and guest shim assembled by a shared, pure `buildPreviewDocument()` function. Published games continue to be served from the separate play origin.

### 10.3 PlayTest contract

All engines expose the same high-level interface, even though their internals differ:

```js
{
  async initialize(),
  async start(),
  async action(input),
  async advanceFrames(count),
  async getPublicTestState(),
  async captureScreenshot(),
  async getErrors(),
  async getPerformance(),
  async dispose()
}
```

Use seeded randomness and deterministic clocks where possible. A test scenario should be an explicit data record, not arbitrary code from a creator.

### 10.4 Gates

1. **Static:** parse HTML/JS, validate manifest, reject unsupported tags/APIs/external URL patterns, check engine/runtime compatibility and asset licences.
2. **Build:** run engine-specific build/check adapter.
3. **Startup:** first frame appears, `PlayLoop.ready()` handshake completes, no uncaught errors or missing assets.
4. **Interactivity:** test tap/drag/keyboard and verify state changes.
5. **Gameplay:** score/win/lose/restart behavior and key mechanics.
6. **Visual:** capture defined viewports; compare against references and ask a multimodal critic for structured findings.
7. **Performance:** frame time, long tasks, memory where available, game payload, engine payload and first-play transfer.
8. **Security:** sandbox and host-bridge tests; no unapproved network access or host data access.

A visual model score is advisory. Deterministic correctness/security gates are not advisory.

### 10.5 Repair policy

- Keep the last passing revision.
- Feed the agent only the failing diagnostics, relevant source files and screenshots.
- Prefer patch/diff edits for follow-ups.
- Re-run every previously passing critical gate after a repair.
- Use a global bounded repair budget (initial default: up to 6 targeted repairs across gates; tune after benchmark).
- If still failing, show the best preview plus an honest failure report; never silently publish.

### 10.6 Engine-specific QA

- Direct HTML: DOM/Canvas startup, game-state contract, deterministic input and no network.
- Phaser 4: scene start, renderer ready, pointer/keyboard controls, scene lifecycle and physics/gameplay tests.
- Babylon.js: engine/scene ready, WebGL/WebGPU fallback, model/texture load, render diagnostics, physics/input tests. Keep disabled until bundle and CSP are tested.
- Ludra: call native `check`, `play`, `test`, `solve`/`fuzz`/`review` where supported; also load the built artifact in the normal preview iframe and run the common host tests.

---

## 11. Local-first persistence and interruption recovery

### 11.1 IndexedDB records

Suggested stores:

- `projects`
- `projectRevisions`
- `agentSessions`
- `agentMessages`
- `toolOperations`
- `buildReports`
- `qaReports`
- `referenceImages`
- `assetSelections`
- `providerPreferences` (provider IDs and non-secret preferences only; no raw keys by default)

Large files live in OPFS; IndexedDB stores paths and hashes.

### 11.2 Tool operation journal

Every tool call receives:

```json
{
  "operationId": "uuid",
  "projectId": "project-id",
  "tool": "write_file",
  "inputHash": "sha256-of-normalized-input",
  "status": "started",
  "startedAt": "timestamp",
  "resultRef": null
}
```

After success, persist `status: completed`, the result reference and the checkpoint/revision ID. A restarted app must reconcile `started` operations before retrying them. Use deterministic operation IDs/idempotency keys for publish and upload operations.

### 11.3 Page lifecycle

- Autosave after every file mutation and completed tool operation.
- On `visibilitychange`, pause preview and persist the current run state immediately.
- On `pagehide`, make a best-effort final flush; do not depend on it.
- On resume, reopen project storage, restore the transcript, reconcile tool journal and offer Resume/Review/Discard.
- Do not claim background agent execution. The page may be frozen or discarded.
- Wake Lock is only a screen-dimming aid during active work; it is not a background execution guarantee.

---

## 12. Server/API responsibilities after migration

### 12.1 Keep existing APIs

Keep the current social APIs, feed, search, profiles, event ingestion, comments, likes, saves, follow, notifications, leaderboard and public game pages.

Keep the existing publish model: immutable `game_versions`, `artifact_sha256`, content-addressed object key, manifest and reports.

### 12.2 New/adjusted APIs

Proposed routes (match current route conventions and audit for existing equivalents before adding):

| Route | Responsibility |
|---|---|
| `POST /api/llm/stream` | Optional thin provider proxy; no tool execution or project filesystem |
| `GET /api/assets/catalog` | Static/filtered catalogue metadata, or serve it from CDN |
| `POST /api/uploads/presign` | Optional presigned R2 upload for publish artifact/asset backup |
| `POST /api/games/:id/versions/commit` | Verify uploaded artifact hash/size/manifest/asset provenance and write immutable version metadata |
| `POST /api/games/:id/publish` | Publish already-built version, run policy/moderation checks and update feed eligibility |
| `POST /api/projects/:id/sync` | Optional user-enabled draft/session sync; never required to create locally |
| Existing `/api/gen` or `/api/studio/generate` | Keep behind a temporary legacy feature flag until browser path parity passes; then deprecate deliberately |

### 12.3 Thin LLM proxy contract

The proxy accepts a validated model/provider request and streams provider events. It must not accept tool execution requests as server-side tasks. Tool calls returned by the model are executed by the browser agent.

Do not log raw prompt contents, API keys, images or generated source by default. Log request ID, provider/model, latency, usage metadata and error class. Apply user and global rate limits.

### 12.4 Publishing path

1. Client finishes local build and all required local QA gates.
2. Client assembles exact final HTML and manifest.
3. Client computes SHA-256 and compressed size metrics.
4. Client asks for an upload URL or uploads artifact bytes.
5. Server verifies hash, size, manifest schema, runtime allowlist, SDK version, asset hashes/licences and static policy.
6. Server writes artifact to content-addressed R2/storage.
7. Server inserts immutable `game_versions` row and points `games.published_version_id` to it transactionally, preserving current FK ordering.
8. Server performs moderation/visibility state update.
9. Public play origin serves the artifact with strict CSP and the same guest shim contract.

The server does not execute the artifact as part of this flow. Optional later server audits can run in a separate restricted system, but they are not part of the client-side harness claim.

---

## 13. Security model

### 13.1 Threats

- Malicious generated code tries to read app cookies/session.
- Game attempts to access parent frame, OPFS, IndexedDB, DOM or project files.
- Game exfiltrates creator data via fetch, image, WebSocket or navigation.
- Agent prompt injection is hidden inside uploaded images, assets, comments or remixed code.
- Asset archive path traversal or decompression bomb.
- Model outputs malicious HTML, scripts or dependency URLs.
- BYOK keys leak through logs, tool output, project files or game iframe.
- A game loops CPU/GPU or allocates excessive memory.
- A malicious asset uses scriptable SVG or polyglot content.

### 13.2 Controls

- Treat all generated/source game code, comments, asset metadata and reference-image text as untrusted data, never system instructions.
- Separate game preview iframe and app origin. Use opaque origin sandbox; no `allow-same-origin` by default.
- Strict CSP per engine. Keep only the engine/runtime and asset sources needed. Do not permit arbitrary `connect-src`.
- Do not give game code arbitrary network access.
- Validate every host message with schema, origin/source/port, nonce, size and rate limit.
- Keep keys outside the agent-visible project filesystem and game iframe.
- Use a provider proxy only as a request forwarder; no workspace mounting.
- Validate archive entry paths, file counts, decompressed bytes and MIME by content sniffing.
- Reject or sanitize active SVG/HTML uploads before game use.
- Limit image dimensions, audio duration, model triangles, texture sizes, particle counts and runtime bundle sizes.
- Watch long tasks, frame stalls and visibility; destroy stuck previews.
- Keep game APIs capability-scoped; no database/auth APIs from the iframe.

### 13.3 CSP note

The current play-worker CSP allows some broad sources including `'unsafe-eval'` because existing generated games/runtimes may need them. Do not blindly copy that policy into every new runtime. Create per-runtime CSP profiles and test Phaser, Babylon, Ludra and Direct HTML separately. Remove `'unsafe-eval'` where possible, but don't claim it can be removed until the exact runtime bundles are verified.

---

## 14. Observability and cost control

Track locally and optionally sync minimal telemetry:

- Model/provider/model ID and latency.
- Input/output tokens or provider usage data where exposed.
- Tool call count and duration.
- Build duration and bytes.
- Engine startup duration.
- First playable frame time.
- QA pass/fail by gate.
- Repair count.
- Asset bytes and unique-cache hit/miss.

Do not upload raw project source or user reference images for analytics. If a model proxy is used, prompt/code/image data necessarily transits the proxy; document its retention behavior clearly and default to no payload logging.

Cost controls:

- BYOK mode has no platform model spend, but must disclose key exposure and provider charges.
- Proxy mode has strict token and concurrency quotas.
- Cache static engine/docs/template content, never cache personalized provider outputs without a clear policy.
- Compress context and use patches.
- Use one primary agent by default; call specialist/vision models only when the task needs them.
- Stop runaway loops and require user approval before unusually expensive model or image-generation steps.

---

## 15. Migration plan

Do not do a rewrite in one PR. Migrate behind `NEXT_PUBLIC_CLIENT_STUDIO` or an equivalent feature flag.

### Phase 0 — Audit and contracts

- Verify exact checked-out commit and real route/package structure.
- Map existing studio UI, pipeline entrypoints, provider adapters, runtime bundles, asset loaders, storage and version flow.
- Write ADRs and current-vs-target matrix.
- Add no code changes in the audit task.

### Phase 1 — Browser compatibility spike

- Create a minimal Vite or existing app route proof for Pi Agent Core in a Worker.
- Test direct model transport and thin proxy transport.
- Test image input.
- Test a browser tool that reads/writes a small OPFS project.
- Test stream cancellation and reload/resume.
- Prove no Node-only modules enter the browser bundle.

Gate: working browser agent with tool calling and persistent local transcript.

### Phase 2 — Local project store

- OPFS project files.
- IndexedDB metadata/transcript/journal.
- Version/checkpoint restore.
- Export/import project archive for backup.

Gate: create/edit/reload/restore project without server-side code execution.

### Phase 3 — Direct HTML + Phaser client preview

- Browser-native Direct HTML adapter (legacy micro compatibility).
- Phaser 4.2.1 runtime loader using existing version/hash metadata.
- Preview host with fresh sandbox iframe and MessageChannel.
- Basic lifecycle, score, storage, restart and input bridge.

Gate: generate, preview, edit, test and locally package a Direct HTML and Phaser game with server generation disabled.

### Phase 4 — Browser-safe assets

- Extract `assets-core` schemas/licence/ranking logic.
- Keep existing Node ingestion/optimization.
- Add browser asset search, preview, import and selected-upload optimization.
- Reuse current content-addressed asset index and Kenney import.

Gate: agent selects and actually renders licensed catalogue assets; unused asset detection works.

### Phase 5 — Browser verification harness

- Static checks.
- Runtime startup/error monitoring.
- PlayTest contract.
- Screenshot capture and visual review.
- Bounded repair journal.

Gate: common test suite passes for Direct HTML and Phaser.

### Phase 6 — Babylon adapter

- Inspect current `runtimes/babylon` and runtime install/benchmark scripts.
- Produce the smallest supported runtime build.
- Record actual raw/gzip/brotli sizes and API surface.
- Implement browser preview and common SDK bridge.
- Keep `available:false` until build, CSP, mobile/desktop and QA tests pass.

Gate: real Babylon scene loads, renders, handles input and passes artifact/security tests.

### Phase 7 — Ludra adapter (experimental)

- Pin a version and inspect its CLI/API and licence.
- Test browser preview and `ludra check/play/test/review/build` path.
- Determine whether the production artifact includes its own engine or can use a shared runtime.
- Test Phaser-style `PlayLoop` bridge, local asset references and 2.5 MiB budget.
- Keep feature-gated until proven.

Gate: Ludra game can be built, previewed, tested, resumed and published without unsupported host dependencies.

### Phase 8 — Studio UI and publishing migration

- Add desktop advanced Studio mode.
- Add mobile Quick Create mode.
- Publish client-built artifact through existing version model.
- Keep old `/api/gen` path temporarily for fallback and seed/eval scripts.
- Compare quality and pass rates against existing server generation.

Gate: client-side creation reaches feature parity for target use cases; existing feed still plays old and new artifacts.

### Phase 9 — Decommission only after parity

- Stop routing normal creator jobs to server `packages/ai` pipeline.
- Keep legacy pipeline only if still needed for seed generation, admin tooling or fallback; otherwise remove in a separate measured change.
- Remove `apps/play-worker` smoke endpoint from mandatory flow, but keep static serving/CSP/injection or migrate to R2/Cloudflare static delivery.
- Update all docs, tests and environment variables.

---

## 16. Acceptance criteria

### Client-side harness

- [ ] Agent code and file tools run in the browser, not the server.
- [ ] Browser bundle has no `node:fs`, `node:path`, `node:crypto`, `sharp`, FFmpeg child process or Node-only Pi CLI dependencies.
- [ ] BYOK and proxy modes both work; API keys never enter project files, logs or game iframe.
- [ ] Agent state and project files recover after reload/discard from the latest completed checkpoint.
- [ ] Tool operations are idempotent and safe to resume.
- [ ] UI remains responsive during model/tool operations.
- [ ] Agent can recursively retrieve only relevant project files/symbols/ranges under a configurable context budget; whole-repository reads are not the default.
- [ ] File tools support revision-checked patches and staged multi-file transactions; stale hashes reject safely and failed transactions restore the last good revision.
- [ ] ReAct-style multi-turn tool execution is controller-managed, bounded, cancellable, checkpointed and resumable.
- [ ] Discovery distinguishes requirements, safe assumptions, blocking questions and optional suggestions before implementation.
- [ ] `plan_first` and `improve_existing` wait for approval when required; `quick_build` can proceed with safe defaults for clear low-risk requests.
- [ ] Optional improvements are never silently implemented and accepted/rejected decisions persist across turns.

### Engines

- [ ] Direct HTML loads through legacy `micro` compatibility.
- [ ] Phaser 4.2.1 runtime is pinned and passes the common PlayTest suite.
- [ ] Babylon remains disabled until its actual runtime is built, measured and passes tests.
- [ ] Ludra remains experimental until its CLI/runtime/asset/host integration passes.
- [ ] Unsupported runtime never silently falls back.

### Assets

- [ ] Browser code imports only browser-safe asset modules.
- [ ] Licence record and source provenance follow each asset into each game version/remix.
- [ ] Agent never invents asset paths; only registry IDs can be imported.
- [ ] Pixel art remains crisp; image/3D/audio compression is measured.
- [ ] Unique asset byte budget and cold-start runtime bytes are reported separately.

### Verification and publishing

- [ ] Static, runtime, gameplay, visual, security and size reports are attached to local revision.
- [ ] Last passing revision is preserved through failed repairs.
- [ ] Publish verifies SHA-256, manifest, runtime allowlist, asset provenance and size.
- [ ] Published versions are immutable and content-addressed.
- [ ] Existing games and feed remain backward-compatible.

### PWA and product

- [ ] Mobile feed stays fully functional.
- [ ] Desktop advanced Studio is the supported full authoring environment.
- [ ] Mobile Quick Create is resumable and avoids WebContainer/large builds.
- [ ] Offline access works for local drafts/templates; model calls clearly require network unless a local provider is configured.

---

## 17. Key risks and mitigations

| Risk | Mitigation |
|---|---|
| Pi Agent Core not fully browser-bundleable with selected provider adapters | Prove Worker bundle before adopting; use custom browser stream function or fallback minimal agent loop |
| BYOK keys exposed in browser | In-memory only by default, CSP/XSS hardening, explicit warning, never pass to game frame |
| WebContainer licensing/compatibility | Optional desktop-only, commercial licence gate, no dependency for Direct HTML/Phaser templates |
| PWA suspended mid-run | OPFS/IDB checkpoint journal; no background execution promise |
| Browser bundle accidentally imports Node asset/AI code | Package export conditions and CI bundle audit |
| Runtime mismatch or stale engine | Version-pinned registry and content-addressed runtime URLs |
| Babylon cold-start exceeds budget | Smaller measured build, lazy load, 3D-specific budget or keep disabled |
| Ludra standalone build duplicates engine | Measure the full artifact; do not claim shared caching until split runtime exists |
| Browser QA weaker than Playwright | Deterministic engine test contracts + CI Playwright on representative artifacts |
| Client-built code security | Opaque sandbox, CSP, static scan, restricted bridge, server manifest validation |
| Local storage eviction | Persistent storage request, checkpointing, downloadable project export, optional sync |

---

## 18. Recommended first implementation milestone

The first implementation should **not** add all four engines. It should prove this narrow vertical slice:

1. Open `/studio` on desktop Chromium.
2. Create a local project in OPFS.
3. Start Pi Agent Core in a Worker.
4. Send a prompt through BYOK or thin LLM proxy.
5. Agent creates a Direct HTML game using the existing PlayLoop SDK.
6. Browser previews it in an opaque-origin sandboxed iframe.
7. Browser test harness sends input, captures screenshots and checks game state.
8. Agent fixes one injected runtime defect using a patch.
9. Project survives page reload.
10. Creator publishes an immutable version through the existing version model.
11. The mobile feed loads that version exactly like an existing game.

When this vertical slice works, add Phaser 4, then assets, then Babylon, then Ludra.

**The key product principle:** FlickBit's existing feed/player remains the product surface. VibeGameAgent becomes a local-first authoring tool that produces the same safe, versioned game artifact contract the feed already knows how to play.

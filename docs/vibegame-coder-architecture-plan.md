# VibeGame Coder Agent v2 — Architecture & Implementation Plan

> **Status**: Tentative Architecture Plan (pre-implementation)  
> **Scope**: `@playloop/ai`, `@playloop/gamekit`, `@playloop/sdk`, `apps/web` Studio APIs, `apps/play-worker`  
> **Non-Negotiable Invariant**: Every published game artifact remains a **single self-contained `<sha256>.html` file** served by `play-worker` (`/v/<sha>.html`) with shared immutable engines at `/r/` (`phaser4`, `babylon`, `ludra`) and assets at `/a/`.

---

## 1. Why Upgrade v1? (Observed Bottlenecks)

1. **Single-Shot Monolithic Authoring**: `generateCode()` currently plans `<script id="pl-plan">` and writes 50–100 KB of systems (`CONFIG`, map, AI, combat, HUD, audio, UI) in a single completion. Complex briefs drop requirements or stub interactions on pass 1, pushing real feature work into the repair loop.
2. **Stateless Repair Amnesia & Huge-File Diffs**: Every repair turn re-sends the whole 60 KB HTML document to a fresh stateless completion (`applyExactEdits()`), spending 150–350s per turn and failing when surgical edits exceed string limits or break cross-section references.
3. **Expensive Syntax/Scope Feedback**: Typos and undeclared variables (e.g. `ReferenceError: line is not defined`) are only caught after launching headless Chromium (`~20–60s` SwiftShader run) instead of in `<100ms`.
4. **Disconnected Conversation vs. Generation**: `/api/studio/clarify` (`checkBrief`) and `/api/studio/generate` (`history` + `baseCode` rewrite) are separate stateless hops. Users cannot inspect code, discuss design/bugs, clarify incrementally, or apply modular follow-up changes inside one continuous workspace session.
5. **Shallow Trace Observability on Failures**: Current `.traces/*.jsonl` captures high-level `llm`, `gate`, and `repair` events, but lacks per-tool execution records, thinking/reasoning diagnostics, file diffs, LSP diagnostics, compaction snapshots, checklist transitions, and source-mapped runtime stack traces needed for systematic failure analysis.

---

## 2. Core Design Pillars

1. **Elephant–Goldfish Model (EGM)** *(adapted from [`google/elephant-goldfish-model`](https://github.com/google/elephant-goldfish-model))*:
   - **Elephant (Stateful Long-Horizon Builder)**: Owns the persistent Studio session, conversation history, `.agent/*` scratchpad modules, and virtual codebase (`VFS`).
   - **Goldfish (Zero-Context Adversarial Reviewers)**: Fresh, isolated LLM passes that read *only* the creator's raw brief + target artifacts (spec blueprint, VFS + checklist, or 390x844 screenshots) with **zero builder reasoning history**, preventing confirmation bias and catching drift early.
2. **Virtual Multi-Module Workspace (`VFS`) -> Single `.html` Output**:
   - The agent reads, edits, searches, and type-checks modular virtual files (`src/config.js`, `src/world.js`, `src/entities.js`, `src/hud.js`, etc.) and `.agent/*` memory files.
   - An in-memory bundler (`esbuild`) compiles `src/main.js` into **one inline `<script>`** inside the final `<sha256>.html` artifact, preserving PlayLoop's CSP sandbox and single-file serving intact.
3. **In-Process JS/TS LanguageService ("Virtual LSP")**:
   - Uses `typescript`'s `ts.createLanguageService` directly in-process over the VFS (`allowJs: true`, `checkJs: true`, plus a virtual `playloop.d.ts` ambient declaration) to deliver `<150ms` diagnostics, goto-definition, find-references, and symbol outlines before Chromium ever boots.
4. **Stateful Multi-Turn ReAct Loop + Preserved Thinking + Auto-Compaction (`250k` tokens)**:
   - Extends `OpenAiCompatProvider` for native tool calls (`tools`, `tool_calls`, `role: 'tool'`) and multi-turn history.
   - Preserves `reasoning_content` inside active multi-turn tool loops (required by thinking models across tool observations), then auto-compacts older tool outputs and stale thinking at `250,000` estimated tokens while pinning `.agent/*` memory files.
5. **On-Demand Domain Skills**:
   - Loads targeted instruction skills (`canvas-2d-perf`, `mobile-multitouch-hud`, `phaser4-runtime`, `babylon-3d-runtime`, `ludra-engine`, `webaudio-synth`, `egm-architect`, `egm-goldfish-audit`) only when relevant instead of stuffing everything into one giant prompt.
6. **Dense End-to-End Trace Logging (`Trace` v2)**:
   - Logs every agent decision, tool input/output, LSP diagnostic, VFS diff, compaction event, checklist update, Goldfish audit, browser trace, and mapped runtime stack frame into real-time JSONL.

---

## 3. System Architecture Overview

```mermaid
flowchart TD
    User["Creator Studio Chat (New Brief / Clarify / Q&A / Follow-Up Edit)"] --> Router["Elephant Thread Router"]
    Router -->|Ambiguous brief| Clarify["Clarifying Turn (1-3 Tap Chips + Free Text)"]
    Router -->|Question / Debug| ReadQA["Read-Only VFS + Trace Inspection Reply"]
    Router -->|Build / Modify| FastCheck{"buildScope == small?"}

    FastCheck -->|Yes, tiny arcade| Lean["Fast Single-Pass Path + AST Check"]
    FastCheck -->|No, standard / multi-system| Arch["1. Elephant Spec Architect (.agent/spec.md + checklist.json)"]

    Arch --> SpecGoldfish["2. Goldfish Spec Auditor (Fresh Zero-Context Check vs Brief)"]
    SpecGoldfish -->|Gaps found| Arch
    SpecGoldfish -->|Spec approved| CoderLoop

    subgraph CoderLoop["3. Stateful Elephant ReAct Builder (VFS + In-Process TS LSP + <=250k Compaction)"]
        Tools["Tools: read_file, write_file, patch_file, search_files, diagnostics, find_refs, update_checklist, bundle_and_validate"]
        Skills["On-Demand Skills: canvas-2d-perf | mobile-multitouch-hud | phaser4 | babylon | webaudio"]
    end

    CoderLoop --> PreGate["4. Fast Pre-Browser Gate (<200ms): Bundle + SourceMap + TS LSP + Static Validate"]
    PreGate -->|Errors| CoderLoop
    PreGate -->|Pass| BrowserGates["5. Play-Worker Chromium Gates: Smoke + Playtest + Frame Capture"]
    BrowserGates -->|Runtime error / mapped stack| CoderLoop
    BrowserGates -->|Pass| GoldfishQA

    subgraph GoldfishQA["6. Goldfish Final Audit (Zero Builder Bias)"]
        CodeGoldfish["Goldfish Code + Checklist Drift Reviewer"]
        VisGoldfish["Goldfish Multimodal Visual Reviewer (390x844 Shots + Brief)"]
    end

    GoldfishQA -->|Blocking defects| CoderLoop
    GoldfishQA -->|Ship| Publish["7. Assemble <sha256>.html + Metadata + Checkpoint -> Publish"]
```

---

## 4. Detailed Subsystem Design

### 4.1 Virtual Filesystem (`VFS`) & `.agent/*` Shared Scratchpad

Every `standard` build (and every Studio thread follow-up) operates over an in-memory map `Record<string, string>` persisted in `BuildCheckpoint`:

```text
virtual-workspace/
├── manifest.json             # Canonical pl-manifest fields
├── index.html                # HTML shell, <style>, root canvas/UI mount
├── src/
│   ├── config.js             # Tunables (CFG), palette constants, gameplay balance
│   ├── state.js              # Seeded PRNG (PlayLoop.rng), state machine, score/save helpers
│   ├── world.js              # Map/rooms/level generation, LOS/collision geometry
│   ├── entities.js           # Player, NPCs, AI behaviors, combat/status mechanics
│   ├── render.js             # Offscreen sprite/light caches, camera, world rendering
│   ├── hud.js                # safeArea-compliant HUD, virtual joystick, ability buttons, screens
│   ├── audio.js              # WebAudio synthesizer, buffers, pause/mute lifecycle
│   └── main.js               # Init, resize handler, PlayLoop SDK hooks, clamped dt loop
├── tests/
│   └── invariants.mjs        # Optional pure-JS headless tests when brief asks for balance/rules
└── .agent/                   # Compaction-proof virtual scratchpad & shared subagent memory
    ├── spec.md               # Architecture blueprint, state transitions, control coords
    ├── checklist.json        # [{ id: "R1", requirement, targetModule, status, evidence }]
    ├── progress.md           # Current milestone, completed modules, active blockers
    ├── notes.md              # Non-obvious constraints & fixes that must never be reverted
    └── qa-findings.md        # Latest LSP/browser/Goldfish findings with exact module:line refs
```

**Why `.agent/*` as virtual modules?**
- **Uniform interface**: The Elephant, subsystem helpers, and Goldfish auditors read/write structured project state using the same file tools rather than brittle prompt concatenation.
- **Compaction immunity**: When message history compresses at 250k tokens, `.agent/spec.md`, `.agent/checklist.json`, `.agent/notes.md`, and `.agent/qa-findings.md` remain verbatim in the VFS.
- **Ludra compatibility**: When `spec.runtime === 'ludra'`, the VFS holds `manifest.json`, `scene.json`, `scripts/*.js`, and `.agent/*` instead of `src/*.js`, running `@playloop/engines-ludra` diagnostics synchronously inside the same tool loop.

---

### 4.2 Single-HTML Bundler & Source-Map Stack Resolution

To convert the VFS into PlayLoop's mandatory single-file artifact (`packages/ai/src/vfs/bundle.ts`):
1. Validate `manifest.json` and `index.html`.
2. Bundle `src/main.js` via **`esbuild`** (`bundle: true`, `write: false`, `format: 'iife'`, `platform: 'browser'`, `sourcemap: 'inline'` or sidecar source-map in memory).
3. Strip/keep the source map out of the final published HTML (kept in build memory + trace only) so artifact byte size stays clean against `WARN_LIMIT_BYTES` (`300 KB`) / `HARD_LIMIT_BYTES` (`500 KB`).
4. Emit `<script type="application/json" id="pl-manifest">...</script>`, `<script type="application/json" id="pl-plan">...</script>` (auto-generated cleanly from `.agent/checklist.json` + VFS module list), and the single bundled `<script>...</script>`.
5. Stamp `"runtime"` / `"runtimeVersion"` via `stampRuntime()`, preserving exact `/r/` and `/a/` injection behavior in `play-worker`.
6. **Stack-trace mapper**: Whenever `smoke` or `playtest` reports `line:col` in `/game`, translate the offset through the in-memory source map back to `src/<module>.js:<line>:<col>` before feeding errors back to the agent and trace log.

---

### 4.3 In-Process JS/TS LanguageService ("Virtual LSP")

Wrap `typescript` (`ts.createLanguageService`, already in repo dependencies) inside `packages/ai/src/vfs/lsp.ts`:
- **Virtual ambient typings (`types/playloop.d.ts`)**: Declares exact `window.PlayLoop` API (`ready`, `submitScore`, `gameOver`, `haptic`, `safeArea`, `onPause`, `onResume`, `onRestart`, `storage`, `rng`, `playSfx`, `loadModel`, `log`), plus optional `Phaser` / `BABYLON` declarations when matching `spec.runtime`.
- **`CompilerOptions`**: `allowJs: true`, `checkJs: true`, `noEmit: true`, `target: ES2022`, `module: ESNext`, `moduleResolution: Bundler`, `strict: false`, `noImplicitAny: false` (catches `Cannot find name '...'`, undefined imports, bad method signatures, and syntax errors without forcing strict TypeScript annotations in vanilla JS files).
- **Agent LSP tools**:
  - `lsp_diagnostics({ path? })` -> syntactic + semantic diagnostics formatted with `file:line:col`, error code, and offending line snippet.
  - `lsp_symbols({ path })` -> functions/classes/exports outline so the agent can navigate large files cleanly.
  - `lsp_definition({ path, line, column })` & `lsp_references({ path, line, column })` -> cross-module symbol lookup.
  - Auto-attach `lsp_diagnostics` on every edited file inside `write_file` / `patch_file` responses so broken edits are caught in ~80ms.

---

### 4.4 Elephant–Goldfish Model (EGM) Pipeline Flow

1. **Elephant Architect (`spec` + `design`)**:
   - Reads raw prompt + chat history -> produces `GameSpec`, `GameDesign`, `.agent/spec.md`, and `.agent/checklist.json` (each brief requirement given an ID `R1..Rn`, target module, and concrete acceptance check).
2. **Goldfish Spec Reviewer (`egm_spec_audit`)**:
   - **Fresh isolated prompt** (no architect reasoning): inspects *only* `[creatorBrief, .agent/spec.md, .agent/checklist.json]`.
   - Checks: missing systems, contradictory controls/HUD coordinates vs `safeArea`, runtime choice errors, unaddressed edge cases.
   - Emits JSON findings (`critical | major`). Up to 2 fast spec revision rounds before any code is written.
3. **Elephant ReAct Coder**:
   - Builds module by module (`config.js` -> `state.js` -> `world.js` -> `entities.js` -> `render.js` -> `hud.js` -> `audio.js` -> `main.js`), checking `lsp_diagnostics` after edits, updating `.agent/checklist.json` (`implemented`), and running `tests/invariants.mjs` (if present) + `validate_bundle`.
   - Calls `run_browser_gate` (`smoke` / `playtest` / `capture`) only after `LSP diagnostics == 0` and static validation passes.
4. **Goldfish QA & Visual Auditors (`reviewGame` + `reviewVisual`)**:
   - **Zero builder context**: receive `[creatorBrief, .agent/checklist.json, VFS source files (or assembled source), smoke, playtest, 390x844 screenshots]`.
   - Explicitly audit **drift** between `.agent/checklist.json` and the actual code (each finding cites `[R#]`, `module:line`, defect, and concrete fix).
   - Findings write to `.agent/qa-findings.md` and pass back into the persistent **Elephant** session — which patches only the broken modules instead of re-deriving context from scratch.

---

### 4.5 Stateful Multi-Turn Provider, Thinking Preservation & 250k Compaction

Extend `AiProvider` (`packages/ai/src/types.ts`) and `OpenAiCompatProvider` (`packages/ai/src/openai-provider.ts`):

- **New `generateChat(messages, options)` method** (preserving backward compatibility with `generateText`):
  - Supports `role: 'system' | 'user' | 'assistant' | 'tool'`, OpenAI `tools` + `tool_calls`, and optional `reasoning_content` on `assistant` messages.
  - Streams SSE deltas cleanly for `content`, `reasoning_content`, and chunked `tool_calls` arguments.
  - Emits full usage stats, finish reasons, latency, and raw `reasoning_content` to `Trace` v2.
- **Thinking Preservation Rule**:
  - Within an active ReAct loop turn sequence (`assistant(reasoning + tool_calls)` -> `tool(result)` -> `assistant(...)`), keep `reasoning_content` attached verbatim on `assistant` messages so reasoning models maintain chain continuity across tool observations.
- **Auto-Compaction (`COMPACT_THRESHOLD_TOKENS = 250_000`, target after compact `<= 140_000`)**:
  Triggered automatically before a provider call whenever `estimateChatTokens(messages) > 250_000`:
  1. **Flush Guard**: Ask/ensure `.agent/progress.md` and `.agent/notes.md` reflect current uncommitted decisions before trimming.
  2. **Stage 1 (Zero-Loss Trim)**: Strip `reasoning_content` from *completed* earlier user turns and replace bulky old `tool` payloads (old `read_file` dumps, old Chromium logs, superseded `lsp_diagnostics`) with one-line markers (`[compacted: read_file(src/world.js) 180 lines -> use read_file for latest]`).
  3. **Stage 2 (LLM Turn Summarization)**: If still above `250k`, summarize the oldest turn slice (keeping system prompt + pinned `.agent/*` state + the newest 6–8 messages intact) into a compact `<compaction_summary>` block, logging exact token/message deltas to `Trace`.

---

### 4.6 Unified Multi-Turn Studio Chat & Intent Routing

Unify Studio chat (`/api/studio/clarify` + `/api/studio/generate` + `/api/studio/thread`) around the thread-owned **Elephant Session**:

| User Intent | Pipeline Behavior |
| :--- | :--- |
| **Ambiguous / incomplete brief** | Elephant responds with 1–3 concrete clarifying questions (optional quick-tap chips + free-text reply) stored in the thread; prior requirements stay pinned in `.agent/spec.md`. |
| **Question / inspection** (*"How does suspicion decay?"*, *"Why did QA fail?"*) | Runs read-only VFS + trace inspection tools and replies immediately in chat (`<10s`), **without** starting a full build or incrementing `versionNo`. |
| **New game brief** | Runs full EGM flow (`Spec Architect -> Goldfish Spec Review -> ReAct Builder -> Browser Gates -> Goldfish QA -> Publish`). |
| **Follow-up modification** (*"Make the dash cooldown 2s and shrink guard cones"*) | Loads existing thread VFS + `.agent/*` memory into the Elephant session, updates `.agent/checklist.json`, patches targeted virtual modules, verifies LSP + affected runtime gates, and publishes `versionNo + 1`. |
| **Resume failed/interrupted build** | Restores persisted `{ checkpoint, vfs, chatMessages, traceId }` from Postgres (`generationJobs.studioCheckpoint`) and resumes at the exact ReAct step or gate. |

*(Also align `STUDIO_MAX_DURATION_SECONDS` in `apps/web/src/lib/studio-checkpoints.ts` with `route.ts` `maxDuration = 7200` so long multi-hour builds are accurately treated as active instead of stale after 900s.)*

---

### 4.7 On-Demand Domain Skills Registry

Create a lightweight skill loader (`packages/ai/src/skills/`) injected dynamically by `GameSpec` and agent state:
- **`playloop-core`** *(always)*: SDK APIs, CSP rules, `<sha256>.html` constraints, `safeArea` box rules.
- **`egm-architect`** *(Stage 1)*: Checklist extraction (`R1..Rn`), module partitioning, deterministic tests.
- **`egm-goldfish-audit`** *(Spec & QA Reviewers)*: Zero-bias checklist drift audit + SwiftShader FPS rules.
- **`canvas-2d-perf`** *(`micro` / Canvas 2D)*: Offscreen surface caching, pooled particles, no per-frame gradients/string allocations, clamped `dt`, DPR cap.
- **`mobile-multitouch-hud`** *(joystick/buttons/mixed)*: Multi-pointer tracking (`pointerId`), `touch` fallback, >=48px touch targets, smallest-first hit testing inside `safeArea`.
- **`phaser4-runtime`** / **`babylon-3d-runtime`** / **`ludra-engine`** *(only for matching `spec.runtime`)*: Engine-specific lifecycle & `/r/` + `/a/` patterns.
- **`webaudio-synth`** *(procedural SFX/music)*: Gesture-unlocked `AudioContext`, pre-baked noise buffers, `onPause`/`muted` compliance.

---

### 4.8 Parallel Subagents & Conflict-Free VFS Orchestration

Yes — v2 explicitly supports parallel subagent execution wherever tasks are independent, with strict isolation rules so concurrent writes never corrupt the virtual workspace:

1. **Parallel Read-Only Goldfish Reviews (Always Safe)**:
   - Run **Goldfish Code + Checklist Drift Reviewer** (`reviewGame`), **Goldfish Visual Reviewer** (`reviewVisual` on captured 390x844 frames), and **Browser Playtest/Smoke** verification pipelines concurrently whenever artifacts are ready.
   - Each Goldfish writes only its own finding report (or returns structured JSON that the Coordinator merges into `.agent/qa-findings.md`), preventing shared-file races.
2. **Parallel Subsystem Builder Subagents (For `standard` Multi-System Games)**:
   - After Stage 1 freezes shared contracts (`src/config.js`, `src/state.js` exports, and `.agent/spec.md`), the **Elephant Coordinator** can fan out independent modules in parallel (`Promise.allSettled` sharing the build `AbortSignal` and budget):
     - e.g. Worker A owns `src/world.js` + `src/entities.js`
     - Worker B owns `src/render.js` + `src/hud.js`
     - Worker C owns `src/audio.js` + `tests/invariants.mjs`
   - **Disjoint Write Scopes**: Each subagent receives read access to the frozen VFS + `.agent/spec.md`, write permission **only** to its assigned files plus its own note file (`.agent/subagents/<role>.md`), and returns `{ filesWritten, checklistUpdates, notes }`.
   - **Coordinator Reconciliation + Shared LSP Pass**: Once workers finish, the Elephant applies the disjoint writes to the main VFS, wires `src/main.js`, and runs `lsp_diagnostics` across the whole workspace to catch any cross-module mismatch cleanly.
3. **Subagent Observability & Failure Handling**:
   - All subagent calls share `buildBudget` time caps and cancellation `AbortSignal`s; a single timed-out worker logs `subagent_result { ok: false }` and falls back to the Coordinator completing that module directly without discarding sibling work.

---

### 4.9 Multi-Engine Support Matrix (`micro`, `phaser4`, `babylon`, `ludra`)

All 4 PlayLoop runtimes stay first-class citizens in v2 and continue producing a single `<sha256>.html` artifact:

| Engine (`spec.runtime`) | VFS Workspace Modules | Static / LSP Check | Bundling & Single-HTML Assembly | Serve-Time Injection (`/r/`) | Runtime / FPS Floor |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`micro`** (`direct-html`) | `manifest.json`, `index.html`, `src/*.js`, `.agent/*` | TS LanguageService (`checkJs` + `playloop.d.ts`) | `esbuild` -> single inline `<script>` inside HTML | `SHIM_SOURCE` only (`~6 KB`) | `fps >= 30` |
| **`phaser4`** (`4.2.1`) | `manifest.json`, `index.html`, `src/*.js`, `.agent/*` | TS LanguageService (`checkJs` + `playloop.d.ts` + `phaser4.d.ts`) | `esbuild` (`Phaser` kept external global) -> inline `<script>` + `stampRuntime` | `SHIM_SOURCE` + `/r/phaser4@4.2.1-...js` | `fps >= 30` |
| **`babylon`** (`9.36.0`) | `manifest.json`, `index.html`, `src/*.js`, `.agent/*` | TS LanguageService (`checkJs` + `playloop.d.ts` + `babylon.d.ts`) | `esbuild` (`BABYLON` kept external global) -> inline `<script>` + `stampRuntime` | `SHIM_SOURCE` + `/r/babylon@9.36.0-...js` | `fps >= 15` (SwiftShader 3D) |
| **`ludra`** (`0.97.0`) | `manifest.json`, `scene.json`, `scripts/*.js`, `.agent/*` | `validateLudraGame` + `@ludra/core` `validateScene` + JS syntax check | Compiled via `@playloop/engines-ludra` `buildLudraArtifact()` -> single HTML + `stampRuntime` | `SHIM_SOURCE` + `/r/ludra@0.97.0-...js` | `fps >= 30` |

---

### 4.10 Live Asset Library Integration (`@playloop/assets` + `/a/`)

Instead of v1's single frozen 24-item upfront shortlist (`rankCatalogue`), v2 integrates `@playloop/assets` directly into the ReAct toolset while preserving procedural-only builds:

1. **Asset Tools for Elephant & Design Subagents** (disabled automatically when `spec.assetMode === 'procedural'`):
   - `search_assets({ query?, category?, kind?, runtime?, limit? })` -> searches the full `apps/play-worker/assets/index.json` catalogue across all 17 categories (`2d/*`, `3d/*`, `ui/*`, `audio/*`) using `@playloop/assets` `searchAssets`, returning `/a/<file>`, dimensions, `pixelArt` flag, `selfContained` check (for `.glb` models), and licence/attribution info.
   - `list_asset_categories()` -> lets the agent discover available categories and contact-sheet paths (`/a/sheet-<folder>.webp`) on demand.
2. **Automatic Manifest & License Compliance inside Bundler/Validate**:
   - Scanning VFS code for `/a/<file>` references (including `PlayLoop.playSfx`, `PlayLoop.loadModel`, `new Image().src`) auto-populates/verifies `manifest.assets` and rejects invented paths *before* launching Chromium.
   - When `spec.assetMode === 'procedural'`, asset tools are omitted and any `/a/` or `assetUrl` reference fails fast during static validation (<50ms).

---

### 4.11 Controller & Input Adapter Layer (`@playloop/sdk` Guest Shim + Host–Guest Bridge)

Yes — PlayLoop's entire **host–guest controller/adapter architecture** stays intact and gets stricter compile-time & gate verification in v2:

1. **Unchanged Runtime Shim & Host Replay Pipeline**:
   - `apps/web` (`GameCardView`) captures touch, multi-touch (up to two simultaneous `pointerId`s for twin-stick / virtual joystick + action pads), PC mouse, and keyboard gestures, forwarding them across the sandbox boundary via `postMessage` (`type: 'input'`).
   - `apps/play-worker` (`/v/<sha>.html`) and the `smoke`/`playtest`/`capture` harnesses inject `SHIM_SOURCE` from `@playloop/sdk` as the first inline `<script>` in `<head>`, translating those envelopes into synthetic `PointerEvent`, `TouchEvent` (`pageX`/`pageY`), `MouseEvent`, and `KeyboardEvent` dispatches inside the game frame.
2. **Compile-Time & ReAct Enforcement in `src/hud.js`**:
   - **Typed Contract (`types/playloop.d.ts`) + `mobile-multitouch-hud` Skill**: Instructs `src/hud.js` to track dynamic `e.pointerId` values (never hardcoding single-pointer globals or assuming `e.isPrimary` when two thumbs touch joystick + fire/ability buttons), include keyboard/mouse fallbacks, and position all controls inside `window.PlayLoop.safeArea`.
   - **Manifest & Replay Parity**: `manifest.json` `"controls"` (`tap | drag | swipe | joystick | buttons | mixed | tilt | keys`) must match what `src/hud.js` wires, and both `probeReplayedInput` (`postMessage` parity check) and `/internal/playtest` continue verifying real synthetic replay works on both mobile touchscreens and desktop before publishing.

---

## 5. Dense Trace Logging Specification (`Trace` v2)

Upgrade `packages/ai/src/trace.ts` (`schemaVersion: 2`) to make every JSONL trace (`apps/web/.traces/<traceId>.jsonl`) completely forensic so any failure, regression, or wasted token turn can be pinpointed afterward.

### Required Trace Events

| Event `type` | When Emitted | Dense Fields Recorded |
| :--- | :--- | :--- |
| `trace_start` | Build/turn begins | `schemaVersion: 2`, `threadId`, `jobId`, `mode` (`new \| edit \| remix \| clarify \| qa_chat \| resume`), `model`, `effort`, `budgetsMs` |
| `skill_loaded` | Context assembly | `stage`, `skills: string[]`, `chars`, `tokensEst` |
| `llm_request` / `llm_response` | Every model call | `callId`, `stage`, `role` (`elephant \| goldfish_spec \| goldfish_code \| goldfish_visual \| metadata`), `model`, `effort`, `messagesCount`, `estimatedPromptTokens`, `tokensIn`, `tokensOut`, `reasoningTokensEst`, `latencyMs`, `ttftMs`, `finishReason`, `continuations`, `toolCallsCount`, `system`, `prompt`, `response`, `reasoning` (clipped up to `maxTextChars`), `error` |
| `tool_call` | Agent invokes tool | `callId`, `turn`, `step`, `tool`, `args` (with large strings hashed + length), `startedAt` |
| `tool_result` | Tool finishes | `callId`, `turn`, `step`, `tool`, `ok`, `durationMs`, `resultChars`, `resultPreview` / full text up to cap, `error`, `errorStack` |
| `vfs_mutation` | `write_file` / `patch_file` / `delete_file` | `path`, `op`, `bytesBefore`, `bytesAfter`, `linesBefore`, `linesAfter`, `shaBefore`, `shaAfter`, `unifiedDiff` (bounded), `patchErrors` |
| `lsp_diagnostics` | After edit or `diagnostics` call | `durationMs`, `filesChecked`, `errorCount`, `warningCount`, `diagnostics: [{ file, line, col, code, severity, message }]` |
| `bundle_build` | VFS -> HTML compile | `ok`, `durationMs`, `entry`, `bundleBytes`, `htmlBytes`, `sourceMapEntries`, `errors`, `warnings` |
| `checklist_update` | Requirement state changes | `id`, `fromStatus`, `toStatus`, `targetModule`, `evidence`, `by` (`elephant \| goldfish`) |
| `compaction` | Context exceeds `250k` | `tokensBefore`, `tokensAfter`, `messagesBefore`, `messagesAfter`, `strippedReasoningTurns`, `collapsedToolResults`, `summarizedTurns`, `summaryChars` |
| `egm_goldfish_audit` | Spec / Code / Visual Goldfish finishes | `kind` (`spec \| code \| visual`), `verdict`, `criticalCount`, `majorCount`, `minorCount`, `driftItems: string[]`, `issues` |
| `subagent_spawn` | Coordinator launches parallel subagent | `subagentId`, `role`, `ownedFiles: string[]`, `checklistIds: string[]`, `skills: string[]`, `isolatedContext: boolean` |
| `subagent_result` | Subagent finishes or times out | `subagentId`, `role`, `ok`, `durationMs`, `tokensIn`, `tokensOut`, `filesWritten: string[]`, `error` |
| `asset_query` | Agent searches `@playloop/assets` | `tool`, `query`, `category`, `resultsCount`, `selectedFiles: string[]` |
| `gate` | `validate` / `smoke` / `playtest` / `capture` / `invariants` | `name`, `pass`, `durationMs`, `attempt`, `fps`, `blankScreen`, `interactive`, `replayedInput`, `errors`, `mappedStackFrames` (`bundledLine -> vfsPath:line:col`), `screenshotStats` |
| `checkpoint` | Saved to Postgres | `nextStage`, `vfsFilesCount`, `vfsTotalBytes`, `chatMessagesCount`, `bytesSerialized` |
| `trace_summary` | End of run (even on error/cancel) | `outcome`, `totalElapsedMs`, `totalLlmCalls`, `totalToolCalls`, `totalTokensIn`, `totalTokensOut`, `failureCategory` (`lsp \| syntax \| timeout \| smoke \| playtest \| visual \| quality_drift \| provider \| cancelled`), `unresolvedChecklistIds`, `stageTimingsMs` |

**Safety & Performance Guardrails**:
- Keep streaming append-only JSONL (`createWriteStream`) so crashes during Chromium or provider stalls never lose preceding events.
- Truncate only oversized binary/shot blobs (store PNG byte lengths + dimensions/notes, not multi-MB base64 duplicates inside the JSONL unless opted in via `TRACE_INCLUDE_IMAGES=1`).
- Never silently swallow trace write errors into affecting build correctness (`trace` remains best-effort side-channel).

---

## 6. Phased Implementation Plan

### Milestone 1 — Dense `Trace` v2 + Pre-Browser JS Check (Immediate Quick Win)
- Upgrade `packages/ai/src/trace.ts` with `schemaVersion: 2` structured event helpers + end-of-run `trace_summary`.
- Instrument `build-budget.ts`, `openai-provider.ts` (latency, `ttftMs`, `finishReason`, `reasoning_content` length, continuation count), `repair.ts`, `review.ts`, `visual.ts`, and `route.ts` worker gates.
- Add synchronous JS parse/syntax check (`ts.transpileModule` / AST check) to `validateGame()` in `packages/gamekit/src/validate.ts` so `ReferenceError` syntax issues fail in `<100ms` instead of spawning Chromium.
- Fix `STUDIO_MAX_DURATION_SECONDS` in `apps/web/src/lib/studio-checkpoints.ts` to match `7200s`.

### Milestone 2 — Virtual Filesystem (`VFS`), Bundler (`esbuild`), & In-Process TS LSP
- Add `esbuild` (dependency in `@playloop/ai` / `@playloop/gamekit`) and promote `typescript` to runtime dependency in `@playloop/ai/package.json`.
- Build `packages/ai/src/vfs/`:
  - `workspace.ts` (in-memory VFS, patch/diff helpers, `.agent/*` templates, snapshot serialization, disjoint subagent write-scopes).
  - `bundle.ts` (`esbuild` bundle + inline source-map back-mapper + manifest/plan injector -> single `.html`, supporting `micro`, `phaser4`, `babylon`, plus `ludra` VFS -> `buildLudraArtifact` bridge and `/a/` asset manifest syncing).
  - `lsp.ts` (`ts.createLanguageService` wrapper + `types/playloop.d.ts` + optional `phaser4.d.ts` / `babylon.d.ts` + diagnostics/references/symbols).
- Unit tests: multi-module bundling into valid `<sha256>.html`, source-map stack translation (`bundleLine -> src/entities.js:line`), and LSP catching undeclared symbols across modules.

### Milestone 3 — Stateful Multi-Turn `OpenAiCompatProvider` & `250k` Compaction Engine
- Add `generateChat(messages, options)` with `tools`, `tool_calls`, `role: 'tool'`, and active-turn `reasoning_content` forwarding in `packages/ai/src/openai-provider.ts`.
- Build `packages/ai/src/compaction.ts` implementing the `250k` threshold policy (tool-result collapsing, stale thinking trimming, LLM turn summarization, and trace emission).
- Extend `BuildCheckpoint` (`version: 2` with backward-compatible `decodeCheckpoint()` fallback for `version: 1` jobs) to persist `vfs` and `chatMessages`.

### Milestone 4 — Elephant–Goldfish Pipeline, Parallel Subagents, ReAct Agent, & Skills
- Build `packages/ai/src/skills/` modular skill registry loaded on demand across all 4 engines (`micro`, `phaser4`, `babylon`, `ludra`).
- Build `Elephant` Spec Architect + `Goldfish` Spec Auditor (fresh zero-context check against `creatorBrief`).
- Build bounded ReAct Coder/Fixer agent (`read_file`, `write_file`, `patch_file`, `search_files`, `lsp_diagnostics`, `lsp_references`, `search_assets`, `update_checklist`, `bundle_validate`, `run_browser_gate`) writing `.agent/*` memory modules.
- Add parallel subagent coordinator (`subagent_spawn` / `subagent_result`, disjoint module ownership for subsystem builders + parallel Goldfish code/visual reviewers).
- Update `Goldfish` QA & Visual Reviewers to audit against `.agent/checklist.json` + mapped module locations and log drift back to `.agent/qa-findings.md`.
- Keep fast single-pass lane when `spec.buildScope === 'small'`.

### Milestone 5 — Unified Stateful Studio Thread (Clarify, Q&A, Follow-Ups)
- Unify `apps/web/app/api/studio/clarify/route.ts` and `generate/route.ts` so threads maintain persistent `vfs` + `chatMessages` across follow-up turns.
- Support read-only Q&A turns without full rebuilds, incremental module edits for follow-up modifications, and seamless Resume from persisted VFS checkpoints.
- Add trace viewer/CLI summary helper (`scripts/inspect-trace.mjs`) to summarize failures across `.traces/*.jsonl`.

---

## 7. Open Risks & Guardrails

1. **Gateway Compatibility for Tool Calls + Thinking**: Verify exact payload rules for every configured studio model (`deepseek-v4.1-flash`, OpenAI `gpt-*`, Anthropic `claude-*` via gateway) — especially `reasoning_content` handling on tool-call assistant messages — and keep a structured JSON-action fallback if a custom endpoint omits native `tools`.
2. **Token & Cost Bounds on Deep ReAct Loops**: Enforce hard caps per run (max tool steps per turn, `250k` compaction threshold, `900s` per call, `7200s` overall budget) and avoid reading whole files repeatedly when `patch_file` + `lsp_diagnostics` suffices.
3. **Checkpoint Backward Compatibility**: `decodeCheckpoint()` in `apps/web/src/lib/studio-checkpoints.ts` must continue accepting existing `version: 1` checkpoints seamlessly alongside `version: 2`.
4. **Chromium Gate Isolation**: Even when Playwright catches a runtime bug during the ReAct loop, `play-worker` must still enforce strict per-gate budgets (`180s`) and clean `AbortSignal` Chromium shutdowns.

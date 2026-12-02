/**
 * Game runtimes.
 *
 * A game is never shipped with its engine. The artifact carries gameplay, the
 * platform carries the engine, and the two meet at serve time:
 *
 *   <script src="/r/phaser4@4.2.1-<hash>.js"></script>   (cached forever)
 *   <script>/* the 8 KB the model actually wrote *\/</script>
 *
 * The URL is content-addressed, so it can be cached immutably, and an artifact
 * pins the exact runtime it was built against — a new engine version can never
 * silently change an old game.
 *
 * `micro` is special: it is the protocol shim that is inlined into every
 * artifact (it is ~6 KB and must exist before any game code). It has no file.
 */

export type RuntimeId = 'micro' | 'phaser4' | 'babylon' | 'ludra';

/**
 * Public names that are not the historical id.
 *
 * `direct-html` is the name creators and new manifests use for the inlined-shim
 * runtime; `micro` stays the canonical id so every artifact published before the
 * rename keeps loading. One direction only: a descriptor always reports `micro`.
 */
export const RUNTIME_ALIASES: Record<string, RuntimeId> = { 'direct-html': 'micro' };

/** 'stable' ships; 'preview' works but is not recommended; 'experimental' may change. */
export type RuntimeStatus = 'stable' | 'preview' | 'experimental';

/**
 * How the engine reaches the player.
 *  none    - no engine at all (the inlined shim is the platform's, not the game's)
 *  shared  - one content-addressed file, cached across every game that uses it
 *  bundled - the engine is inside the artifact, so its bytes count against the game
 */
export type EngineDelivery = 'none' | 'shared' | 'bundled';

export type RuntimeDescriptor = {
  id: RuntimeId;
  /** Exact engine version, pinned by the artifact's manifest. */
  version: string;
  /** File served from the play origin (`/r/<id>@<version>-<hash>.js`), if any. */
  file?: string;
  /** Subresource-integrity string, filled in by whoever serves the file. */
  integrity?: string;
  /** Emitted when a manifest asks for a runtime the platform cannot serve. */
  available: boolean;
  /** What the engine is good at; the planner uses this to choose. */
  capabilities: string[];
  /** Rough compressed size, for prefetch budgeting. */
  approxGzipBytes: number;
  status: RuntimeStatus;
  engineDelivery: EngineDelivery;
  /** False when the byte figure is an estimate rather than a measurement. */
  sizeMeasured: boolean;
};

/**
 * The allowlist. A manifest may only name an id from this table — never a URL.
 * Sizes are measured, not guessed (`gzip -9` of the published build).
 */
export const RUNTIMES: Record<RuntimeId, RuntimeDescriptor> = {
  micro: {
    id: 'micro',
    version: '1.0.0',
    available: true,
    capabilities: ['2d', 'canvas', 'dom', 'arcade', 'no-engine'],
    approxGzipBytes: 0,
    status: 'stable',
    engineDelivery: 'none',
    sizeMeasured: true,
  },
  phaser4: {
    id: 'phaser4',
    version: '4.2.1',
    file: 'phaser4',
    // Phaser 4.2.1 full build: 1,344 KB raw / 346 KB gzip (measured).
    //
    // Tree-shaking was measured, not assumed: bundling `phaser.esm.js` with
    // esbuild importing only { Game, Scene, Scale, AUTO } produced 1,361 KB
    // (360 KB gz) — no gain. Phaser 4 ships one module graph with side effects,
    // so 346 KB is the floor.
    available: true,
    capabilities: ['2d', 'physics', 'tilemaps', 'particles', 'tweens', 'many-entities'],
    approxGzipBytes: 344 * 1024,
    status: 'stable',
    engineDelivery: 'shared',
    sizeMeasured: true,
  },
  babylon: {
    id: 'babylon',
    version: '9.36.0',
    file: 'babylon',
    // The build we actually serve: 4,000 KB raw / 944 KB gzip including the glTF
    // loader (measured). The old 1,881 KB figure was the stock UMD bundle we never
    // shipped; keeping it made every 3D card look twice as expensive as it is, and
    // prefetch would have declined to warm it.
    available: true,
    capabilities: ['3d', 'webgl', 'gltf', 'physics3d', 'camera'],
    approxGzipBytes: 944 * 1024,
    status: 'preview',
    engineDelivery: 'shared',
    sizeMeasured: true,
  },
  ludra: {
    id: 'ludra',
    // Packaging is solved: our own esbuild wrapper turns a scene into one inline HTML at
    // 47 KB gzip for engine + game (spikes/002-ludra-bundle). It stays `available: false`
    // until the adapter can take a model-authored scene with scripts and assets - a
    // runtime we can serve but cannot author is not an option the planner may pick.
    version: '0.97.0',
    available: false,
    capabilities: ['2d', 'deterministic', 'tilemaps', 'physics', 'agent-native', 'headless-tests'],
    approxGzipBytes: 47 * 1024,
    status: 'experimental',
    engineDelivery: 'bundled',
    sizeMeasured: true,
  },
};

export const RUNTIME_IDS = Object.keys(RUNTIMES) as RuntimeId[];

export function isRuntimeId(value: unknown): value is RuntimeId {
  if (typeof value !== 'string') return false;
  return (RUNTIME_IDS as string[]).includes(value) || value in RUNTIME_ALIASES;
}

/** `direct-html` -> `micro`; everything else is already canonical. */
export function canonicalRuntimeId(id: string): RuntimeId | null {
  if ((RUNTIME_IDS as string[]).includes(id)) return id as RuntimeId;
  return RUNTIME_ALIASES[id] ?? null;
}

/** The runtime a manifest asks for, or `micro` when it names none. */
export function resolveRuntime(id?: string | null): RuntimeDescriptor {
  if (typeof id !== 'string') return RUNTIMES.micro;
  const canonical = canonicalRuntimeId(id);
  return canonical ? RUNTIMES[canonical] : RUNTIMES.micro;
}

export type RuntimeBrief = {
  /** The game genuinely needs a third dimension. */
  needs3d?: boolean;
  physics?: boolean;
  tilemap?: boolean;
  /** Rough object count on screen at once. */
  entityCount?: number;
  /** The engine's deterministic tests would be the main source of proof. */
  deterministicTests?: boolean;
  /** One screen, no scene graph, no physics. */
  offlineTiny?: boolean;
};

export type RuntimeChoice = {
  /** null when the brief cannot be served honestly - never a silent downgrade. */
  id: RuntimeId | null;
  reason: string;
  rejected: Array<{ id: RuntimeId; why: string }>;
};

/**
 * Deterministic engine choice, before any model opinion.
 *
 * The rules are policy, not a score, because the failures that matter are not
 * "picked the second-best engine" - they are "asked for 3D, got a fake 3D camera" and
 * "asked for a tiny puzzle, got 344 KB of engine". Both are gates here.
 */
export function selectRuntime(brief: RuntimeBrief): RuntimeChoice {
  const rejected: Array<{ id: RuntimeId; why: string }> = [];
  const usable = (id: RuntimeId): boolean => {
    const descriptor = RUNTIMES[id];
    if (!descriptor.available) {
      rejected.push({ id, why: 'not installed (status ' + descriptor.status + ')' });
      return false;
    }
    return true;
  };

  if (brief.needs3d) {
    if (usable('babylon')) {
      return { id: 'babylon', reason: '3D was requested and Babylon is the installed 3D engine', rejected };
    }
    return { id: null, reason: '3D was requested but no 3D engine is installed - do not fake it in 2D', rejected };
  }
  rejected.push({ id: 'babylon', why: '2D brief: a 3D engine costs 944 KB gzip for no benefit' });

  if (brief.offlineTiny && !brief.physics && !brief.tilemap && (brief.entityCount ?? 0) < 40) {
    if (usable('micro')) {
      return { id: 'micro', reason: 'one screen, no physics, few objects - the inlined shim is enough', rejected };
    }
  }

  if (brief.deterministicTests && usable('ludra')) {
    return { id: 'ludra', reason: 'the brief wants provable gameplay and Ludra is installed', rejected };
  }
  if (brief.deterministicTests) {
    rejected.push({ id: 'ludra', why: 'experimental: no bundled single-file build yet' });
  }

  if (usable('phaser4')) {
    const why = brief.physics || brief.tilemap ? 'physics or tilemaps are needed' : 'the default for a non-trivial 2D game';
    return { id: 'phaser4', reason: why, rejected };
  }
  return { id: null, reason: 'no 2D engine is installed', rejected };
}

/** Canonical descriptors for a Studio engine picker. */
export function listRuntimes(): RuntimeDescriptor[] {
  return RUNTIME_IDS.map((id) => RUNTIMES[id]);
}

/** One page of JS for a runtime; `micro` needs none. */
export function isInlinedRuntime(descriptor: RuntimeDescriptor): boolean {
  return descriptor.id === 'micro';
}

/**
 * `/r/<id>@<version>-<hash>.js`.
 *
 * The hash is the first 16 hex chars of the file's sha384 (the same digest the
 * SRI attribute uses), so "which bytes are these" is answerable from the URL.
 */
export function runtimeFileName(id: RuntimeId, version: string, integrity: string): string {
  const digest = integrity.replace(/^sha(256|384|512)-/, '').slice(0, 16);
  return `${id}@${version}-${digest}.js`;
}

export function runtimeUrl(base: string, id: RuntimeId, version: string, integrity: string): string {
  return `${base.replace(/\/$/, '')}/r/${runtimeFileName(id, version, integrity)}`;
}

/**
 * Prefetch order for a set of upcoming games: cheapest first, deduped, and
 * never more than `budgetBytes` of engine in flight.
 */
export function planPrefetch(
  runtimes: Array<string | null | undefined>,
  opts: { loaded?: Set<string>; budgetBytes?: number } = {},
): RuntimeDescriptor[] {
  const loaded = opts.loaded ?? new Set<string>();
  // 1,200 KB: room for Phaser (344 KB) or Babylon (944 KB) on its own. It cannot hold
  // both, which is correct - one card needs one engine, and a 944 KB prefetch that
  // competes with the card the player is already watching is a regression.
  const budget = opts.budgetBytes ?? 1200 * 1024;
  const chosen: RuntimeDescriptor[] = [];
  let spent = 0;
  const seen = new Set<string>();
  for (const id of runtimes) {
    if (!id || seen.has(id) || loaded.has(id)) continue;
    seen.add(id);
    const descriptor = RUNTIMES[id as RuntimeId];
    // A bundled engine has no file to fetch: its bytes are the artifact's, already
    // arriving with the card. Prefetching it would be downloading the game twice.
    if (!descriptor || !descriptor.available || isInlinedRuntime(descriptor)) continue;
    if (descriptor.engineDelivery === 'bundled') continue;
    if (spent + descriptor.approxGzipBytes > budget) continue;
    spent += descriptor.approxGzipBytes;
    chosen.push(descriptor);
  }
  return chosen;
}

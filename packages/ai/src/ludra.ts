/**
 * Authoring a Ludra game: JSON in, artifact out.
 *
 * Ludra's whole premise is that a game is data a model can write reliably — scenes are
 * JSON, components are a fixed vocabulary, and every mistake comes back with a fix. So
 * the coder turn here does not write 60 KB of HTML; it writes a few hundred bytes of
 * scene, and the platform builds the artifact around it.
 *
 * That inverts the usual failure mode. A generated HTML game can be subtly broken in a
 * thousand ways; a Ludra scene is either valid (the engine says so, with a path and a
 * fix) or it is not.
 */
import { validateScene } from '@ludra/core';
import { buildLudraArtifact } from '@playloop/engines-ludra';
import { validateLudraGame, type Diagnostic } from '@playloop/engines-ludra';
import { applyExactEdits, LocalRepairError } from './repair';
import type { AiProvider, GameSpec } from './types';

export type LudraGame = {
  manifest: {
    title: string;
    description: string;
    controls: string;
    orientation?: string;
    tags?: string[];
    scoring?: string;
    hint?: string;
  };
  scene: Record<string, unknown>;
  scripts: Record<string, string>;
};

export type LudraParseResult =
  | { ok: true; game: LudraGame }
  | { ok: false; error: string; raw: string };

/**
 * The component vocabulary, spelled out because a model that has to guess field names
 * spends its repair budget on typos instead of on the game.
 */
const COMPONENTS = `COMPONENTS (only these fields; anything else is ignored by the engine)
  transform: { x, y, rotation }            position in world pixels
  body:      { type: "static"|"dynamic"|"kinematic", width, height, sensor?, friction?, bounce? }
             a collectible or goal needs type "static" plus "sensor": true
  sprite:    { shape: "rect"|"circle", color: "#rrggbb", width?, height?, opacity? }
  platformer:{ speed, jumpSpeed, coyoteTime?, jumpBuffer? }   left/right + a jump
  topdown:   { speed }                                        eight-way movement
  collectible:{ score }
  goal:      { requireScore? }                                level complete when touched
  hazard:    { damage? }                                      kills or damages on contact
  patrol:    { distance, speed, axis: "x"|"y" }
  camera:    { zoom? }                                        follows the player
  script:    { src: "scripts/<name>.js" }                     logic from the scripts map
  tween:     { property, from, to, duration, loop? }`;

const SHAPE = `{
  "manifest": { "title": string, "description": string, "hint": string, "controls": "tap"|"swipe"|"mixed"|"buttons"|"joystick", "scoring": "higher"|"lower"|"none", "tags": string[] },
  "scene": { "name": string, "world": { "width": number, "height": number, "background": "#rrggbb", "gravity"?: number, "lives"?: number, "seed"?: number }, "entities": [ { "id": string, "components": { ... } } ] },
  "scripts": { "scripts/<name>.js": "({ update({ self, world, input, dt }) { ... } })" }
}`;

export const LUDRA_SYSTEM_PROMPT = `You design small 2D games for a vertical mobile feed, authored as Ludra scene data.

Reply with ONE JSON object, no prose and no markdown fence, matching exactly:
${SHAPE}

${COMPONENTS}

RULES THAT DECIDE WHETHER THE GAME RUNS
- An entity with "collectible" or "goal" must have body { "type": "static", "sensor": true }.
- The player is the entity with "platformer" or "topdown"; give it a body and a sprite.
- Every "script" component must have a matching key in the "scripts" map.
- A script's source is a parenthesised OBJECT EXPRESSION, e.g. ({ update({ self, world }) { world.emit("jump"); } }).
  Never write "export default" or "function foo() {}" — only the object.
- Use only the fields listed above. Unknown fields are ignored, which looks like a bug.
- No fonts, no external images or audio: the game must run from the scene alone.
- World: 480x270 portrait-cropped landscape (it is letterboxed into a phone), gravity ~1800.
- "hint" is one line (<=80 chars) saying what the input does, because the first frame shows it.
- Make the first second safe: never spawn a hazard on the player.

DESIGN
- One mechanic, taught by the level, then varied. Score for doing the thing.
- Give the game a look: a background colour that is not black, two or three entity colours that
  belong together, and a goal that is visible from the start.`;

/** Pull the first balanced JSON object out of a reply that may be fenced or padded. */
export function extractJsonObject(text: string): string | null {
  const cleaned = text.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '');
  const start = cleaned.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return cleaned.slice(start, i + 1);
    }
  }
  return null;
}

export function parseLudraGame(text: string): LudraParseResult {
  const json = extractJsonObject(text);
  if (!json) return { ok: false, error: 'reply contained no JSON object', raw: text.slice(0, 400) };

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    return { ok: false, error: `JSON did not parse: ${err instanceof Error ? err.message : String(err)}`, raw: json.slice(0, 400) };
  }

  const record = parsed as Partial<LudraGame>;
  const scene = record.scene;
  const manifest = record.manifest;
  if (!scene || typeof scene !== 'object') return { ok: false, error: 'missing "scene" object', raw: json.slice(0, 400) };
  if (!manifest || typeof manifest !== 'object') return { ok: false, error: 'missing "manifest" object', raw: json.slice(0, 400) };
  if (typeof manifest.title !== 'string' || manifest.title.trim().length === 0) {
    return { ok: false, error: 'manifest.title must be a non-empty string', raw: json.slice(0, 400) };
  }

  const scripts: Record<string, string> = {};
  for (const [path, source] of Object.entries(record.scripts ?? {})) {
    if (typeof source === 'string') scripts[path] = source;
  }

  return {
    ok: true,
    game: {
      manifest: {
        ...manifest,
        title: manifest.title.trim(),
        description: String(manifest.description ?? ''),
        controls: String(manifest.controls ?? 'tap'),
      },
      scene: scene as Record<string, unknown>,
      scripts,
    },
  };
}

/** The scene a built artifact carries, so a critic can read the game and not the wrapper. */
export function sceneFromArtifact(html: string): Record<string, unknown> | null {
  const match = /<script[^>]*id=["']pl-ludra-scene["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!match || !match[1]) return null;
  try {
    const parsed = JSON.parse(match[1]);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Validate against the engine *and* against our artifact contract. */
export function checkLudraGame(game: LudraGame): { ok: boolean; diagnostics: Diagnostic[] } {
  return validateLudraGame(
    { scene: game.scene, scripts: game.scripts },
    (scene) => validateScene(scene) as { ok?: boolean; diagnostics?: unknown[] },
  );
}

/** The repair prompt: engine diagnostics already read like instructions. */
export function ludraRepairPrompt(game: LudraGame, diagnostics: Diagnostic[]): string {
  const lines = diagnostics.map(
    (d) => `- [${d.code}] ${d.path}: ${d.message}${d.fix ? `\n  fix: ${d.fix}` : ''}`,
  );
  return [
    'This Ludra game was rejected before it could run. Fix every problem below and reply with the',
    'complete corrected JSON object (manifest, scene, scripts) — not a patch, not an explanation.',
    '',
    ...lines,
    '',
    'Current game:',
    JSON.stringify(game, null, 2),
  ].join('\n');
}

export type LudraBuildResult = {
  html: string;
  game: LudraGame;
  diagnostics: Diagnostic[];
  attempts: number;
};

/**
 * Generate, validate and build. One repair pass is enough in practice: the diagnostics
 * name the field and the fix, and the second failure is almost always a malformed reply
 * rather than a design problem.
 */
export async function generateLudraGame(
  prompt: string,
  spec: GameSpec,
  provider: AiProvider,
  options: { maxRepairs?: number; onProgress?: (message: string) => void } = {},
): Promise<LudraBuildResult> {
  const maxRepairs = options.maxRepairs ?? 2;
  let attempts = 0;
  let lastError = '';

  let raw = await provider.generateText(
    [
      `Brief: ${prompt}`,
      `Planned concept: ${spec.concept}`,
      `Genre: ${spec.genre}`,
      'Write the JSON object now.',
    ].join('\n'),
    { systemPrompt: LUDRA_SYSTEM_PROMPT, temperature: 0.7 },
  );

  for (;;) {
    attempts += 1;
    const parsed = parseLudraGame(raw);
    if (!parsed.ok) {
      lastError = parsed.error;
      if (attempts > maxRepairs) throw new Error(`Ludra authoring failed: ${parsed.error}`);
      options.onProgress?.(`Repairing malformed JSON (attempt ${attempts})...`);
      raw = await provider.generateText(
        `Your previous reply could not be used: ${parsed.error}. Reply with ONE JSON object only.\n\nPrevious reply:\n${parsed.raw}`,
        { systemPrompt: LUDRA_SYSTEM_PROMPT, temperature: 0.2 },
      );
      continue;
    }

    const check = checkLudraGame(parsed.game);
    if (check.ok) {
      return {
        html: buildLudraArtifact({ scene: parsed.game.scene, scripts: parsed.game.scripts, manifest: parsed.game.manifest }),
        game: parsed.game,
        diagnostics: check.diagnostics,
        attempts,
      };
    }

    lastError = check.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join('; ');
    if (attempts > maxRepairs) throw new Error(`Ludra game is invalid after ${attempts} attempts: ${lastError}`);
    options.onProgress?.(`Fixing ${check.diagnostics.filter((d) => d.severity === 'error').length} scene problem(s)...`);
    raw = await provider.generateText(ludraRepairPrompt(parsed.game, check.diagnostics), {
      systemPrompt: LUDRA_SYSTEM_PROMPT,
      temperature: 0.2,
    });
  }
}

/**
 * Repair a built Ludra game from defects found after it ran.
 *
 * Playtest and QA speak in sentences ("no fail state", "the gap is 44px while a jump covers
 * 71px", "five coins at the same height"), and every one of those is a fact about the
 * scene — so the fix is another scene, not a rewritten HTML file. This is the difference
 * between a gate that improves the game and a gate that replaces it with a stranger's code.
 */
export class LudraRepairError extends Error {}

export async function repairLudraGame(
  game: LudraGame,
  defects: string[],
  provider: AiProvider,
  options: { maxRepairs?: number; spec?: GameSpec } = {},
): Promise<{ game: LudraGame; html: string; diagnostics: Diagnostic[]; attempts: number }> {
  const maxRepairs = options.maxRepairs ?? 2;
  const source = JSON.stringify(game, null, 2);
  const issues = [
    'The game was built and played. Reviewers found these problems:',
    ...defects.map((d) => `- ${d}`),
    '',
    'Fix only those defects. Preserve the existing game, including its identity and unrelated entities and scripts.',
    'Return only a local patch: {"edits":[{"before":"small exact unique excerpt","after":"replacement"}]}.',
    'Use at most 12 non-overlapping excerpts. Do not return a replacement scene.',
    '',
    'Current game:',
    source,
  ].join('\n');

  let diagnostic = '';
  for (let attempt = 1; attempt <= maxRepairs; attempt += 1) {
    const raw = await provider.generateText(diagnostic ? `${issues}\n\nPrevious patch rejected: ${diagnostic}` : issues,
      { systemPrompt: 'You repair Ludra games using exact local patches on the existing JSON. Return patch JSON only.', temperature: 0.2 });
    try {
      const patched = applyExactEdits(source, raw);
      // A patched document must parse as a whole; do not extract a valid prefix.
      const parsed = parseLudraGame(JSON.stringify(JSON.parse(patched)));
      if (!parsed.ok) { diagnostic = parsed.error; continue; }
      const check = checkLudraGame(parsed.game);
      if (!check.ok) { diagnostic = check.diagnostics.map((d) => d.message).join('; ').slice(0, 480); continue; }
      return { game: parsed.game, html: buildLudraArtifact(parsed.game), diagnostics: check.diagnostics, attempts: attempt };
    } catch (err) {
      if (!(err instanceof LocalRepairError || err instanceof SyntaxError)) throw err;
      diagnostic = err.message;
    }
  }
  throw new LudraRepairError(`Ludra repair failed: ${diagnostic || 'no repair attempts allowed'}`);
}

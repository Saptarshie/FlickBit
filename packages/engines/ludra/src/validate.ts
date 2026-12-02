/**
 * What a Ludra game may and may not be, checked before a browser opens.
 *
 * Two layers. The engine's own `validateScene` answers "is this a scene" with JSON paths
 * and concrete fixes — we do not paraphrase it, because its fixes are better than ours.
 * The rules below answer "is this a scene *we can ship*": our artifact runs under a CSP
 * with no network at all, and it has no bundler, so a Google font or a TypeScript script
 * is not a style choice, it is a broken card.
 */

export type Diagnostic = {
  severity: 'error' | 'warning';
  code: string;
  /** JSON path or script path, so a repair prompt can be specific. */
  path: string;
  message: string;
  fix?: string;
};

export type LudraGameInput = {
  /** The scene JSON the model authored. */
  scene: Record<string, unknown>;
  /**
   * Script source by path, e.g. `{ "scripts/chase.js": "({ update({world}) {} })" }`.
   *
   * Plain JavaScript *expressions* rather than modules: the artifact ships with no
   * bundler and no import map, so a script is evaluated once with `new Function`. The
   * expression must evaluate to a Ludra `Script` object.
   */
  scripts?: Record<string, string>;
};

export type ValidateResult = { ok: boolean; diagnostics: Diagnostic[] };

export const MAX_ARTIFACT_BYTES = 500 * 1024;
export const SOFT_ARTIFACT_BYTES = 300 * 1024;

type SceneLike = {
  fonts?: Record<string, string>;
  entities?: Array<{ id?: string; components?: Record<string, { src?: string }> }>;
  world?: { dimensions?: number; physics?: string; gravity?: number };
};

/** Fields whose values are URLs the artifact would try to fetch. */
const REMOTE_SCHEMES = /^(https?:)?\/\//i;

/**
 * Validate a Ludra game for this platform.
 *
 * `engineValidate` is injected rather than imported so this module stays dependency-free
 * and testable without the engine present: the caller passes `validateScene` from
 * `@ludra/core`, and the tests pass a stub.
 */
export function validateLudraGame(
  input: LudraGameInput,
  engineValidate?: (scene: unknown) => { ok?: boolean; diagnostics?: unknown[] },
): ValidateResult {
  const diagnostics: Diagnostic[] = [];
  const scene = (input.scene ?? {}) as SceneLike;
  const scripts = input.scripts ?? {};

  // 1. The engine's own opinion, verbatim. Its fixes are machine-usable.
  if (engineValidate) {
    const result = engineValidate(input.scene);
    for (const raw of result.diagnostics ?? []) {
      const d = raw as { severity?: string; code?: string; path?: string; message?: string; fix?: string };
      diagnostics.push({
        severity: d.severity === 'warning' ? 'warning' : 'error',
        code: d.code ?? 'ENGINE',
        path: d.path ?? 'scene',
        message: d.message ?? 'invalid scene',
        fix: d.fix,
      });
    }
  }

  // 2. Google fonts cannot load: our CSP has no remote style-src or font-src, and the
  //    failure is silent — the text simply renders in a fallback face.
  for (const [name, source] of Object.entries(scene.fonts ?? {})) {
    if (String(source).toLowerCase() === 'google') {
      diagnostics.push({
        severity: 'error',
        code: 'L_REMOTE_FONT',
        path: `scene.fonts.${name}`,
        message: `font "${name}" is requested from Google Fonts, which the artifact CSP blocks; the game would silently render in a fallback font`,
        fix: 'Use a system font stack (e.g. "ui-monospace, monospace") or ship the font file as an inline data URL.',
      });
    } else if (REMOTE_SCHEMES.test(String(source))) {
      diagnostics.push({
        severity: 'error',
        code: 'L_REMOTE_ASSET',
        path: `scene.fonts.${name}`,
        message: `font "${name}" points at a URL; the artifact is single-file and offline`,
        fix: 'Inline the font as a data URL, or drop the custom font.',
      });
    }
  }

  // 3. Every script the scene references must be supplied, and must parse.
  const referenced = new Set<string>();
  for (const [index, entity] of (scene.entities ?? []).entries()) {
    const script = entity?.components?.['script'] as { src?: string } | undefined;
    if (script?.src) referenced.add(String(script.src));
  }
  for (const path of referenced) {
    if (!(path in scripts)) {
      diagnostics.push({
        severity: 'error',
        code: 'L_MISSING_SCRIPT',
        path,
        message: `entity references script "${path}" but no script was provided`,
        fix: `Add a script whose source evaluates to a Script object, under the key "${path}".`,
      });
    }
  }
  for (const [path, source] of Object.entries(scripts)) {
    const problem = scriptSyntaxError(source);
    if (problem) {
      diagnostics.push({
        severity: 'error',
        code: 'L_SCRIPT_SYNTAX',
        path,
        message: `script does not parse: ${problem}`,
        fix: 'Return a parenthesised object expression, e.g. ({ update({ self, world }) { /* ... */ } }).',
      });
    }
  }

  // 4. A 3D Ludra scene needs engines we do not bundle yet (@ludra/three, physics 3D).
  if (scene.world?.dimensions === 3) {
    diagnostics.push({
      severity: 'error',
      code: 'L_3D_UNSUPPORTED',
      path: 'scene.world.dimensions',
      message: 'Ludra 3D needs @ludra/three and a 3D physics engine, which this adapter does not bundle',
      fix: 'Build the 3D game on Babylon instead, or keep the scene 2D.',
    });
  }
  if (scene.world?.physics === 'rapier') {
    diagnostics.push({
      severity: 'warning',
      code: 'L_RAPIER',
      path: 'scene.world.physics',
      message: 'rapier physics needs a WASM engine that is not bundled; the game will fail to start',
      fix: 'Use the default arcade physics.',
    });
  }

  // 5. Size, measured on what we would actually ship.
  const estimate = new TextEncoder().encode(JSON.stringify(input.scene) + JSON.stringify(scripts)).length;
  if (estimate > MAX_ARTIFACT_BYTES) {
    diagnostics.push({
      severity: 'error',
      code: 'L_TOO_LARGE',
      path: 'scene',
      message: `scene + scripts are ${(estimate / 1024).toFixed(0)} KB, over the ${MAX_ARTIFACT_BYTES / 1024} KB hard limit`,
      fix: 'Remove unused entities or split the game into fewer, larger objects.',
    });
  } else if (estimate > SOFT_ARTIFACT_BYTES) {
    diagnostics.push({
      severity: 'warning',
      code: 'L_LARGE',
      path: 'scene',
      message: `scene + scripts are ${(estimate / 1024).toFixed(0)} KB, over the ${SOFT_ARTIFACT_BYTES / 1024} KB soft limit`,
    });
  }

  return { ok: !diagnostics.some((d) => d.severity === 'error'), diagnostics };
}

/**
 * Parse a script expression without running it.
 *
 * `new Function` compiles without executing, which is exactly the check we want: a
 * script that cannot parse is a defect now, not a black card later.
 */
export function scriptSyntaxError(source: string): string | null {
  const trimmed = source.trim();
  if (trimmed.length === 0) return 'empty script';

  // A declaration parses fine as an expression once parenthesised, but it evaluates to a
  // function — and the loader needs an object with hooks. Catch the shape here, because
  // the failure would otherwise be "script does nothing" at runtime.
  if (/^(export\s+)?(async\s+)?function\b/.test(trimmed) || /^export\s/.test(trimmed)) {
    return 'script is a declaration; expected an object expression like ({ update() {} })';
  }

  try {
    // eslint-disable-next-line no-new-func -- compilation only, never called
    new Function(`return (${trimmed});`);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

import { posix as pathPosix } from 'node:path';
import esbuild from 'esbuild';
import { buildLudraArtifact, validateLudraGame } from '@playloop/engines-ludra';
import { stampRuntime, validateGame, type ValidationResult } from '@playloop/gamekit';
import { RUNTIMES, SHIM_SOURCE, resolveRuntime } from '@playloop/sdk';
import type { Trace } from '../trace';
import { normalizeVfsPath, VirtualWorkspace } from './workspace';

type RawSourceMap = {
  sources: string[];
  mappings: string;
};

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeVlqSegment(segment: string): number[] {
  const out: number[] = [];
  let i = 0;
  while (i < segment.length) {
    let shift = 0;
    let value = 0;
    let cont = true;
    while (cont && i < segment.length) {
      const digit = B64.indexOf(segment[i++]!);
      if (digit < 0) return out;
      cont = (digit & 32) !== 0;
      value += (digit & 31) << shift;
      shift += 5;
    }
    const neg = (value & 1) === 1;
    value >>= 1;
    out.push(neg ? -value : value);
  }
  return out;
}

/** Map a 1-based line inside the inline `<script>` back to a VFS path and line. */
export type StackMapper = (scriptLine: number, scriptCol?: number) => { file: string; line: number; col: number } | null;

export function createStackMapper(rawMapJson: string | null): StackMapper {
  if (!rawMapJson) return () => null;
  let parsed: RawSourceMap;
  try {
    parsed = JSON.parse(rawMapJson) as RawSourceMap;
  } catch {
    return () => null;
  }
  const lineEntries: Array<Array<[number, number, number, number]>> = [];
  let srcIdx = 0;
  let srcLine = 0;
  let srcCol = 0;
  for (const row of parsed.mappings.split(';')) {
    const entries: Array<[number, number, number, number]> = [];
    let genCol = 0;
    if (row) {
      for (const seg of row.split(',')) {
        const nums = decodeVlqSegment(seg);
        if (nums.length === 0) continue;
        genCol += nums[0]!;
        if (nums.length >= 4) {
          srcIdx += nums[1]!;
          srcLine += nums[2]!;
          srcCol += nums[3]!;
          entries.push([genCol, srcIdx, srcLine, srcCol]);
        }
      }
    }
    lineEntries.push(entries);
  }
  return (scriptLine: number, scriptCol = 1) => {
    const entries = lineEntries[scriptLine - 1];
    if (!entries || entries.length === 0) return null;
    const targetCol = Math.max(0, scriptCol - 1);
    let best = entries[0]!;
    for (const e of entries) {
      if (e[0] <= targetCol) best = e;
      else break;
    }
    const source = parsed.sources[best[1]];
    if (!source) return null;
    return {
      file: source.replace(/^pl-vfs:/, '').replace(/^\/+/, ''),
      line: best[2] + 1,
      col: best[3] + 1,
    };
  };
}

export type BundleOutcome = {
  ok: boolean;
  html: string;
  bundleBytes: number;
  htmlBytes: number;
  scriptStartLine: number;
  errors: string[];
  warnings: string[];
  validation: ValidationResult | null;
  /** Map 1-based line numbers inside the un-shimmed `bundle.html` back to VFS files. */
  mapStack: StackMapper;
  /** Map 1-based line numbers reported by Playwright `/game` (after `injectShim`) back to VFS files. */
  mapServedStack: StackMapper;
};

const ASSET_REF_RE = /["']\/a\/([0-9a-f]{16}\.(?:webp|png|ogg|mp3|glb))["']/gi;

function defaultShellHtml(style = ''): string {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    style ? `<style>${style}</style>` : '<style>html,body{margin:0;height:100%;overflow:hidden;background:#090b10}canvas{display:block;width:100%;height:100%;touch-action:none}</style>',
    '</head>',
    '<body><canvas id="c"></canvas></body>',
    '</html>',
  ].join('\n');
}

function buildPlanBlock(vfs: VirtualWorkspace): string {
  const checklist = vfs.readChecklist();
  const sections = vfs
    .listFiles('src')
    .map((f) => f.path)
    .concat(vfs.listFiles('scripts').map((f) => f.path));
  const plan = {
    sections,
    todo: checklist.filter((c) => c.status === 'pending').map((c) => `${c.id}: ${c.requirement}`).slice(0, 6),
    verified: checklist.filter((c) => c.status === 'verified').length,
    totalRequirements: checklist.length,
  };
  return `<script type="application/json" id="pl-plan">${JSON.stringify(plan)}</script>`;
}

function syncAssetManifest(manifest: Record<string, unknown>, bundledCode: string): Record<string, unknown> {
  const found = new Set<string>();
  for (const m of bundledCode.matchAll(ASSET_REF_RE)) {
    if (m[1]) found.add(m[1]);
  }
  if (found.size === 0) return manifest;
  const existing = Array.isArray(manifest.assets) ? (manifest.assets as Array<{ id?: string; file?: string }>) : [];
  const byFile = new Map<string, { id: string; file: string }>();
  for (const item of existing) {
    if (item?.file) byFile.set(item.file, { id: item.id || item.file.split('.')[0]!, file: item.file });
  }
  for (const file of found) {
    if (!byFile.has(file)) byFile.set(file, { id: file.split('.')[0]!, file });
  }
  return { ...manifest, assets: [...byFile.values()] };
}

/**
 * Assemble a single self-contained HTML artifact from a modular VirtualWorkspace.
 * Keeps `micro`, `phaser4`, `babylon`, and `ludra` faithful to PlayLoop's `/r/` runtime architecture.
 */
export async function bundleWorkspace(
  vfs: VirtualWorkspace,
  opts: { runtime?: string; assetMode?: 'procedural' | 'catalogue'; trace?: Trace; strictPlayLoop?: boolean } = {},
): Promise<BundleOutcome> {
  const started = Date.now();
  const rawManifest = vfs.get('manifest.json');
  if (!rawManifest) {
    return {
      ok: false,
      html: '',
      bundleBytes: 0,
      htmlBytes: 0,
      scriptStartLine: 1,
      errors: ['Missing manifest.json in workspace'],
      warnings: [],
      validation: null,
      mapStack: () => null,
      mapServedStack: () => null,
    };
  }

  let manifestObj: Record<string, unknown>;
  try {
    manifestObj = JSON.parse(rawManifest) as Record<string, unknown>;
  } catch (err) {
    return {
      ok: false,
      html: '',
      bundleBytes: 0,
      htmlBytes: 0,
      scriptStartLine: 1,
      errors: [`Invalid manifest.json: ${err instanceof Error ? err.message : String(err)}`],
      warnings: [],
      validation: null,
      mapStack: () => null,
      mapServedStack: () => null,
    };
  }

  const runtimeDesc = resolveRuntime(opts.runtime ?? (typeof manifestObj.runtime === 'string' ? manifestObj.runtime : 'micro'));

  if (runtimeDesc.id === 'ludra') {
    const sceneRaw = vfs.get('scene.json');
    if (!sceneRaw) {
      return {
        ok: false,
        html: '',
        bundleBytes: 0,
        htmlBytes: 0,
        scriptStartLine: 1,
        errors: ['Missing scene.json for ludra runtime'],
        warnings: [],
        validation: null,
        mapStack: () => null,
        mapServedStack: () => null,
      };
    }
    try {
      const scene = JSON.parse(sceneRaw) as Record<string, unknown>;
      const scripts: Record<string, string> = {};
      for (const f of vfs.listFiles('scripts')) scripts[f.path] = vfs.get(f.path)!;
      const ludraGame = { manifest: manifestObj as never, scene, scripts };
      const check = validateLudraGame(ludraGame as never);
      const errDiags = check.diagnostics.filter((d) => d.severity === 'error');
      if (!check.ok || errDiags.length > 0) {
        const errs = errDiags.map((d) => `${d.path ?? 'scene'}: ${d.message}`);
        opts.trace?.bundleBuild({ ok: false, durationMs: Date.now() - started, entry: 'scene.json', bundleBytes: 0, htmlBytes: 0, sourceMapEntries: 0, errors: errs });
        return { ok: false, html: '', bundleBytes: 0, htmlBytes: 0, scriptStartLine: 1, errors: errs, warnings: [], validation: null, mapStack: () => null, mapServedStack: () => null };
      }
      const builtHtml = buildLudraArtifact(ludraGame as never);
      const html = stampRuntime(builtHtml, { runtime: 'ludra', runtimeVersion: RUNTIMES.ludra.version });
      const validation = validateGame(html);
      const htmlBytes = Buffer.byteLength(html, 'utf8');
      opts.trace?.bundleBuild({
        ok: validation.errors.length === 0,
        durationMs: Date.now() - started,
        entry: 'scene.json',
        bundleBytes: htmlBytes,
        htmlBytes,
        sourceMapEntries: 0,
        errors: validation.errors,
        warnings: validation.warnings,
      });
      return {
        ok: validation.errors.length === 0,
        html,
        bundleBytes: htmlBytes,
        htmlBytes,
        scriptStartLine: 1,
        errors: validation.errors,
        warnings: validation.warnings,
        validation,
        mapStack: () => null,
        mapServedStack: () => null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      opts.trace?.bundleBuild({ ok: false, durationMs: Date.now() - started, entry: 'scene.json', bundleBytes: 0, htmlBytes: 0, sourceMapEntries: 0, errors: [msg] });
      return { ok: false, html: '', bundleBytes: 0, htmlBytes: 0, scriptStartLine: 1, errors: [msg], warnings: [], validation: null, mapStack: () => null, mapServedStack: () => null };
    }
  }

  const entry = vfs.has('src/main.ts') ? 'src/main.ts' : 'src/main.js';
  if (!vfs.has(entry)) {
    return {
      ok: false,
      html: '',
      bundleBytes: 0,
      htmlBytes: 0,
      scriptStartLine: 1,
      errors: ['Missing src/main.js (or src/main.ts) entry file in workspace'],
      warnings: [],
      validation: null,
      mapStack: () => null,
      mapServedStack: () => null,
    };
  }

  const vfsPlugin: esbuild.Plugin = {
    name: 'playloop-vfs',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === 'entry-point') return { path: normalizeVfsPath(args.path), namespace: 'pl-vfs' };
        if (args.path.startsWith('/r/') || args.path.startsWith('/a/')) return { path: args.path, external: true };
        if (args.path.startsWith('./') || args.path.startsWith('../')) {
          const baseDir = args.importer ? pathPosix.dirname(normalizeVfsPath(args.importer)) : 'src';
          const joined = pathPosix.normalize(pathPosix.join(baseDir, args.path));
          const candidates = [joined, `${joined}.js`, `${joined}.ts`, `${joined}.mjs`, `${joined}/index.js`];
          for (const c of candidates) {
            if (vfs.has(c)) return { path: c, namespace: 'pl-vfs' };
          }
          return { errors: [{ text: `Module not found in VFS: ${args.path} (from ${args.importer})` }] };
        }
        return {
          errors: [
            {
              text: /^(?:phaser|babylon|@babylonjs|three|pixi)/i.test(args.path)
                ? `Bare import "${args.path}" is not supported inside PlayLoop sandbox artifacts. Engines are loaded as globals via <script src="/r/..."> — remove the import and use the global (Phaser / BABYLON) instead.`
                : `External/bare import "${args.path}" is forbidden inside PlayLoop sandbox artifacts`,
            },
          ],
        };
      });
      build.onLoad({ filter: /.*/, namespace: 'pl-vfs' }, (args) => {
        const contents = vfs.get(args.path);
        if (contents === undefined) return { errors: [{ text: `Missing VFS file: ${args.path}` }] };
        const loader: esbuild.Loader = args.path.endsWith('.ts') ? 'ts' : args.path.endsWith('.json') ? 'json' : 'js';
        return { contents, loader, resolveDir: pathPosix.dirname(args.path) };
      });
    },
  };

  let bundledJs = '';
  let rawSourceMap: string | null = null;
  const bundleWarnings: string[] = [];
  try {
    const res = await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: ['es2022'],
      sourcemap: 'external',
      outdir: 'out',
      plugins: [vfsPlugin],
      logLevel: 'silent',
    });
    for (const w of res.warnings) bundleWarnings.push(w.text);
    for (const file of res.outputFiles) {
      if (file.path.endsWith('.map')) rawSourceMap = file.text;
      else if (file.path.endsWith('.js')) bundledJs = file.text;
    }
    // Strip esbuild's trailing sourceMappingURL comment so no ungrounded .map reference leaks into HTML.
    bundledJs = bundledJs.replace(/\/\/# sourceMappingURL=.*$/m, '').trimEnd();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    opts.trace?.bundleBuild({ ok: false, durationMs: Date.now() - started, entry, bundleBytes: 0, htmlBytes: 0, sourceMapEntries: 0, errors: [msg] });
    return {
      ok: false,
      html: '',
      bundleBytes: 0,
      htmlBytes: 0,
      scriptStartLine: 1,
      errors: [msg],
      warnings: bundleWarnings,
      validation: null,
      mapStack: () => null,
      mapServedStack: () => null,
    };
  }

  const syncedManifest = opts.assetMode === 'procedural' ? manifestObj : syncAssetManifest(manifestObj, bundledJs);
  const manifestScript = `<script type="application/json" id="pl-manifest">${JSON.stringify(syncedManifest)}</script>`;
  const planScript = buildPlanBlock(vfs);

  let shell = vfs.get('index.html')?.trim() || defaultShellHtml();
  if (!/<head[\s>]/i.test(shell)) shell = defaultShellHtml();
  shell = shell.replace(/<head([^>]*)>/i, `<head$1>\n${manifestScript}\n${planScript}`);

  const scriptTagOpen = '<script>\n';
  const scriptBlock = `${scriptTagOpen}${bundledJs}\n</script>`;
  const bodyCloseIdx = shell.search(/<\/body\s*>/i);
  const assembled = bodyCloseIdx >= 0
    ? `${shell.slice(0, bodyCloseIdx)}${scriptBlock}\n${shell.slice(bodyCloseIdx)}`
    : `${shell}\n${scriptBlock}`;

  const html = stampRuntime(assembled, {
    runtime: runtimeDesc.id,
    ...(runtimeDesc.id === 'micro' ? {} : { runtimeVersion: RUNTIMES[runtimeDesc.id].version }),
  });

  const beforeScript = html.slice(0, html.indexOf(scriptBlock) + scriptTagOpen.length);
  const scriptStartLine = beforeScript.split('\n').length;

  const validation = validateGame(html);
  const errors = [...validation.errors];
  if (opts.assetMode === 'procedural' && (syncedManifest.assets || /\/a\/|\bassetUrl\b/i.test(bundledJs))) {
    errors.push('Procedural-only build cannot reference /a/ catalogue assets.');
  }

  // #6: Guard index.html against inline executable <script> duplication when VFS entry src/main.* is active.
  const rawIndexHtml = vfs.get('index.html');
  if (rawIndexHtml) {
    const hasExecutableScript = Array.from(
      rawIndexHtml.matchAll(/<script\b(?![^>]*\btype\s*=\s*["']application\/json["'])(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi),
    ).some((m) => (m[1]?.trim().length ?? 0) > 0);
    if (hasExecutableScript || Buffer.byteLength(rawIndexHtml, 'utf8') > 16_384) {
      errors.push('index.html must contain only the HTML/CSS shell (<canvas> + styles); move executable <script> game code into src/*.js modules.');
    }
  }

  // #4: Deterministic early PlayLoop structural check for real modular builds (> 2KB) before Chromium/QA.
  if (opts.strictPlayLoop !== false && Buffer.byteLength(bundledJs, 'utf8') > 2_000) {
    const combined = `${bundledJs}\n${rawIndexHtml ?? ''}`;
    if (!/PlayLoop\.ready\s*\(/.test(combined)) {
      errors.push('Structural gate: call PlayLoop.ready() on first rendered frame.');
    }
    if (!/PlayLoop\.gameOver\s*\(/.test(combined)) {
      errors.push('Structural gate: call PlayLoop.gameOver({ score }) when a run ends.');
    }
    if (!/PlayLoop\.submitScore\s*\(/.test(combined)) {
      errors.push('Structural gate: call PlayLoop.submitScore(score) when score changes.');
    }
    if (!/(?:\bMENU\b|\bTITLE\b|TAP TO START|TAP TO PLAY|CLICK TO START|PRESS START|START_SCREEN|['"](?:menu|title|start)['"])/i.test(combined)) {
      errors.push('Structural gate: include a start/MENU state with TAP TO START and a brief how-to line before gameplay.');
    }
    if (!/(?:GAME_OVER|GAME OVER|PLAY AGAIN|TRY AGAIN|TAP TO RESTART|\bRESTART\b)/i.test(combined)) {
      errors.push('Structural gate: include an in-canvas GAME_OVER overlay and restart without reloading the page.');
    }
    if (!/(?:bestScore|best_score|highScore|high_score|NEW BEST|\bBEST\b\s*:)/i.test(combined)) {
      errors.push('Structural gate: track and render bestScore / NEW BEST across restarts.');
    }
  }

  const bundleBytes = Buffer.byteLength(bundledJs, 'utf8');
  const htmlBytes = Buffer.byteLength(html, 'utf8');
  const mapStack = createStackMapper(rawSourceMap);
  const shimLineShift = SHIM_SOURCE.split('\n').length - 1;
  const rawMapper: StackMapper = (htmlLine, htmlCol = 1) => {
    const scriptLine = htmlLine - scriptStartLine + 1;
    if (scriptLine < 1) return null;
    return mapStack(scriptLine, htmlCol);
  };
  const servedMapper: StackMapper = (htmlLine, htmlCol = 1) => {
    // `/game` in smoke/playtest injects `<script>${SHIM_SOURCE}</script>` right after `<head>`.
    const scriptLine = htmlLine - shimLineShift - scriptStartLine + 1;
    if (scriptLine < 1) return null;
    return mapStack(scriptLine, htmlCol);
  };

  opts.trace?.bundleBuild({
    ok: errors.length === 0,
    durationMs: Date.now() - started,
    entry,
    bundleBytes,
    htmlBytes,
    sourceMapEntries: rawSourceMap ? vfs.listFiles('src').length : 0,
    errors,
    warnings: [...bundleWarnings, ...validation.warnings],
  });

  return {
    ok: errors.length === 0,
    html,
    bundleBytes,
    htmlBytes,
    scriptStartLine,
    errors,
    warnings: [...bundleWarnings, ...validation.warnings],
    validation,
    mapStack: rawMapper,
    mapServedStack: servedMapper,
  };
}

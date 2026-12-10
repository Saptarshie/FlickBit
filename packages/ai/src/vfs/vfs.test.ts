import { describe, expect, it } from 'vitest';
import { SHIM_SOURCE } from '@playloop/sdk';
import { Trace } from '../trace';
import { bundleWorkspace, createVfsLanguageService, VfsError, VirtualWorkspace } from './index';

const BASE_MANIFEST = JSON.stringify({
  title: 'Virtual Cavern',
  description: 'Explore a modular stealth dungeon.',
  controls: 'joystick',
  orientation: 'portrait',
  sdkVersion: 1,
  tags: ['arcade'],
  scoring: 'higher',
  hint: 'Drag to move, tap pad to dash',
});

describe('VirtualWorkspace & subagent scope isolation', () => {
  it('supports write, patch, search, checklist tracking, and disjoint subagent merge', () => {
    const trace = new Trace();
    const vfs = new VirtualWorkspace({ 'manifest.json': BASE_MANIFEST });
    vfs.writeChecklist([{ id: 'R1', requirement: 'Dash cooldown 2s', status: 'pending', targetModule: 'src/config.js' }]);

    vfs.writeFile('src/config.js', 'export const CFG = { dashCd: 1 };\n', { trace });
    vfs.patchFile('src/config.js', 'dashCd: 1', 'dashCd: 2', { trace });
    expect(vfs.get('src/config.js')).toContain('dashCd: 2');

    const hits = vfs.searchFiles('dashCd');
    expect(hits[0]).toMatchObject({ path: 'src/config.js', line: 1 });

    // Subagent write-scope enforcement prevents clobbering sibling files
    const subVfs = VirtualWorkspace.fromSnapshot(vfs.toSnapshot());
    const allowed = new Set(['src/audio.js', '.agent/subagents/audio.md']);
    expect(() => subVfs.writeFile('src/config.js', 'tampered', { allowedFiles: allowed })).toThrow(VfsError);
    subVfs.writeFile('src/audio.js', 'export function playDash() {}\n', { allowedFiles: allowed });

    const merged = vfs.mergeFrom(subVfs, allowed, trace, 'audio-builder');
    expect(merged).toEqual(['src/audio.js']);
    expect(vfs.get('src/audio.js')).toContain('playDash');

    const updated = vfs.updateChecklistItem('R1', { status: 'implemented', evidence: 'src/config.js:1' }, 'elephant', trace);
    expect(updated.status).toBe('implemented');
    expect(trace.events.some((e) => e.type === 'checklist_update')).toBe(true);
    expect(trace.events.some((e) => e.type === 'vfs_mutation')).toBe(true);
  });
});

describe('createVfsLanguageService (in-process JS/TS LSP)', () => {
  it('catches undeclared identifiers and broken PlayLoop usage before Chromium', () => {
    const trace = new Trace();
    const vfs = new VirtualWorkspace({
      'src/helper.js': 'export function addScore(x) { return x + 1; }\n',
      'src/main.js': [
        'import { addScore } from "./helper.js";',
        'const next = addScore(missingVar);',
        'PlayLoop.ready();',
        'console.log(next);',
      ].join('\n'),
    });
    const lsp = createVfsLanguageService(vfs, 'micro');
    const report = lsp.diagnostics(undefined, trace);
    expect(report.ok).toBe(false);
    expect(report.diagnostics.some((d) => d.file === 'src/main.js' && d.line === 2 && /missingVar/.test(d.message))).toBe(true);

    const refs = lsp.references('src/helper.js', 1, 17);
    expect(refs.some((r) => r.file === 'src/main.js')).toBe(true);
    const defs = lsp.definition('src/main.js', 2, 16);
    expect(defs.some((d) => d.file === 'src/helper.js')).toBe(true);
    const syms = lsp.symbols('src/helper.js');
    expect(syms.some((s) => s.name === 'addScore')).toBe(true);

    // Fix the missing variable and re-check cleanly
    vfs.patchFile('src/main.js', 'addScore(missingVar)', 'addScore(5)');
    const clean = lsp.diagnostics(undefined, trace);
    expect(clean.ok).toBe(true);
    lsp.dispose();
  });

  it('provides ambient Phaser and BABYLON globals for engine builds', () => {
    const vfs = new VirtualWorkspace({
      'src/main.js': 'class PlayScene extends Phaser.Scene { create() { PlayLoop.ready(); } }\nexport default PlayScene;\n',
    });
    const lsp = createVfsLanguageService(vfs, 'phaser4');
    const report = lsp.diagnostics();
    expect(report.ok, JSON.stringify(report.diagnostics)).toBe(true);
    lsp.dispose();
  });
});

describe('bundleWorkspace (single-HTML output + source-map stack translation)', () => {
  it('bundles modular ES JS into one valid HTML artifact and maps stack traces back to VFS', async () => {
    const trace = new Trace();
    const vfs = new VirtualWorkspace({
      'manifest.json': BASE_MANIFEST,
      'src/entities.js': [
        'export function tickEntities() {',
        '  const x = 42;',
        '  return x;',
        '}',
      ].join('\n'),
      'src/main.js': [
        'import { tickEntities } from "./entities.js";',
        'function boot() {',
        '  tickEntities();',
        '  if (window.PlayLoop) { PlayLoop.ready(); PlayLoop.submitScore(1); PlayLoop.gameOver({ score: 1 }); }',
        '}',
        'boot();',
      ].join('\n'),
    });
    vfs.writeChecklist([{ id: 'R1', requirement: 'Boot loop', status: 'verified' }]);

    const res = await bundleWorkspace(vfs, { runtime: 'micro', trace });
    expect(res.ok, JSON.stringify(res.errors)).toBe(true);
    expect(res.html).toContain('id="pl-manifest"');
    expect(res.html).toContain('id="pl-plan"');
    expect(res.html).toContain('tickEntities');
    expect(res.html).not.toContain('sourceMappingURL');
    expect(res.validation?.errors).toEqual([]);

    // Confirm stack-map resolution points back inside src/*.js
    const htmlLines = res.html.split('\n');
    const idx = htmlLines.findIndex((line) => line.includes('const x = 42'));
    expect(idx).toBeGreaterThan(-1);
    const mapped = res.mapStack(idx + 1, 5);
    expect(mapped?.file).toBe('src/entities.js');
    expect(mapped?.line).toBe(2);
  });

  it('supports asset manifest auto-sync in catalogue mode and rejects /a/ in procedural mode', async () => {
    const assetFile = '0123456789abcdef.webp';
    const vfs = new VirtualWorkspace({
      'manifest.json': BASE_MANIFEST,
      'src/main.js': `const i = new Image(); i.src = "/a/${assetFile}"; if (window.PlayLoop) { PlayLoop.ready(); PlayLoop.gameOver({ score: 0 }); }`,
    });

    const cat = await bundleWorkspace(vfs, { runtime: 'phaser4', assetMode: 'catalogue' });
    expect(cat.ok, JSON.stringify(cat.errors)).toBe(true);
    expect(cat.validation?.manifest?.assets).toEqual([{ id: '0123456789abcdef', file: assetFile }]);
    expect(cat.validation?.manifest?.runtime).toBe('phaser4');

    const proc = await bundleWorkspace(vfs, { runtime: 'micro', assetMode: 'procedural' });
    expect(proc.ok).toBe(false);
    expect(proc.errors.some((e) => /Procedural/i.test(e))).toBe(true);
  });

  it('supports ludra VFS compilation into a single HTML artifact', async () => {
    const vfs = new VirtualWorkspace({
      'manifest.json': JSON.stringify({
        title: 'Ludra Box',
        description: 'Hop to goal',
        controls: 'tap',
        scoring: 'higher',
        hint: 'Tap to jump',
        tags: ['arcade'],
      }),
      'scene.json': JSON.stringify({
        name: 'level1',
        world: { width: 480, height: 270, background: '#111827', gravity: 1800 },
        entities: [
          {
            id: 'player',
            components: {
              transform: { x: 80, y: 180, rotation: 0 },
              body: { type: 'dynamic', width: 24, height: 24 },
              sprite: { shape: 'rect', color: '#38bdf8', width: 24, height: 24 },
              platformer: { speed: 160, jumpSpeed: 420 },
            },
          },
          {
            id: 'goal',
            components: {
              transform: { x: 400, y: 180, rotation: 0 },
              body: { type: 'static', width: 24, height: 24, sensor: true },
              sprite: { shape: 'rect', color: '#22c55e', width: 24, height: 24 },
              goal: {},
            },
          },
        ],
      }),
    });

    const res = await bundleWorkspace(vfs, { runtime: 'ludra' });
    expect(res.ok, JSON.stringify(res.errors)).toBe(true);
    expect(res.validation?.manifest?.runtime).toBe('ludra');
  });

  it('translates Playwright /game stack lines accounting for injected SHIM_SOURCE offset', async () => {
    const vfs = new VirtualWorkspace({
      'manifest.json': JSON.stringify({
        title: 'Stack Map',
        description: 'Line mapping test',
        controls: 'tap',
        orientation: 'portrait',
        sdkVersion: 1,
        scoring: 'higher',
        hint: 'Tap',
        tags: ['arcade'],
      }),
      'src/sub.js': ['export function triggerBoom() {', '  throw new Error("boom");', '}'].join('\n'),
      'src/main.js': [
        'import { triggerBoom } from "./sub.js";',
        'triggerBoom();',
        'if (window.PlayLoop) { PlayLoop.ready(); PlayLoop.submitScore(0); PlayLoop.gameOver({ score: 0 }); }',
      ].join('\n'),
    });

    const bundled = await bundleWorkspace(vfs, { runtime: 'micro', assetMode: 'procedural' });
    expect(bundled.ok).toBe(true);
    const lines = bundled.html.split('\n');
    const throwIdx = lines.findIndex((l) => l.includes('throw new Error("boom")'));
    expect(throwIdx).toBeGreaterThan(-1);
    const shimLineShift = SHIM_SOURCE.split('\n').length - 1;
    const servedLine = throwIdx + 1 + shimLineShift;
    const mapped = bundled.mapServedStack(servedLine, 1);
    expect(mapped?.file).toBe('src/sub.js');
    expect(mapped?.line).toBe(2);
  });

  it('gives an engine global hint when a module uses bare phaser or babylonjs imports', async () => {
    const vfs = new VirtualWorkspace({
      'manifest.json': JSON.stringify({
        title: 'Engine Hint',
        description: 'Engine hint test',
        controls: 'tap',
        scoring: 'higher',
        hint: 'Tap',
        tags: ['arcade'],
      }),
      'src/main.js': `import Phaser from 'phaser';\nexport const cfg = { type: Phaser.AUTO };\n`,
    });

    const res = await bundleWorkspace(vfs, { runtime: 'phaser4', assetMode: 'procedural' });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => /globals via <script src="\/r\//i.test(e))).toBe(true);
  });

  it('supports root "." prefix, treeFiles, contextual searchFiles, atomic patchMulti, and findSymbol', () => {
    const vfs = new VirtualWorkspace({
      'manifest.json': BASE_MANIFEST,
      'src/entities.js': [
        'export class Planet {',
        '  constructor(x, y, mass) { this.x = x; this.y = y; this.mass = mass; }',
        '  gravityStrength() { return this.mass * 9.8; }',
        '}',
      ].join('\n'),
      'src/world.js': [
        'import { Planet } from "./entities.js";',
        'export const GravityEngine = {',
        '  /** @param {Planet} p */',
        '  apply(p) {',
        '    return p.gravityStrength * 2;',
        '  }',
        '};',
      ].join('\n'),
    });

    expect(vfs.listFiles('.').length).toBe(3);
    expect(vfs.listFiles('/').length).toBe(3);
    expect(vfs.treeFiles('.')).toContain('src/\n  entities.js');

    const hits = vfs.searchFiles('gravityStrength', { prefix: '.', contextLines: 1 });
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.some((h) => h.path === 'src/world.js' && (h.contextBefore?.length ?? 0) === 1)).toBe(true);

    // LSP catches calling-omitted method used in arithmetic + resolves dotted AST symbol span!
    const lsp = createVfsLanguageService(vfs, 'micro');
    const diags = lsp.diagnostics('src/world.js');
    expect(diags.errorCount).toBeGreaterThan(0);
    expect(diags.diagnostics.some((d) => d.code === 99001)).toBe(true);
    const sym = lsp.findSymbol('src/world.js', 'GravityEngine.apply');
    expect(sym?.startLine).toBe(4);
    expect(sym?.endLine).toBe(6);

    // Fix with atomic multi-hunk (mixed line range + string-coerced startLine)
    const patched = vfs.patchMulti('src/world.js', [
      { startLine: '5' as unknown as number, endLine: '5' as unknown as number, content: '    return p.gravityStrength() * 2;' },
    ]);
    expect(patched.hunksApplied).toBe(1);
    expect(lsp.diagnostics('src/world.js').errorCount).toBe(0);

    // JSDoc TS8032 formatting tags stay non-blocking warnings rather than failing LSP builds
    vfs.writeFile('src/input.js', '/** @param {string} [opts.id] */\nexport function init(opts) { return opts; }\n');
    const jsdocRep = lsp.diagnostics('src/input.js');
    expect(jsdocRep.ok).toBe(true);
    expect(jsdocRep.errorCount).toBe(0);
    lsp.dispose();
  });

  it('rejects executable <script> inside index.html and enforces structural MENU/GAME_OVER/bestScore on >2KB games', async () => {
    const filler = Array.from({ length: 120 }, (_, i) => `window.__c${i} = "item_${i}_value";`).join('\n');
    const vfs = new VirtualWorkspace({
      'manifest.json': BASE_MANIFEST,
      'index.html': '<!doctype html><html><head></head><body><canvas id="c"></canvas><script>eval("x")</script></body></html>',
      'src/main.js': `${filler}\nPlayLoop.ready();\n`,
    });

    const bad = await bundleWorkspace(vfs, { runtime: 'micro', assetMode: 'procedural' });
    expect(bad.ok).toBe(false);
    expect(bad.errors.some((e) => /HTML\/CSS shell/i.test(e))).toBe(true);
    expect(bad.errors.some((e) => /MENU/i.test(e))).toBe(true);
    expect(bad.errors.some((e) => /GAME_OVER/i.test(e))).toBe(true);
    expect(bad.errors.some((e) => /bestScore/i.test(e))).toBe(true);
  });
});

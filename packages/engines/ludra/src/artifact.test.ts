import { describe, expect, it } from 'vitest';
import { buildLudraArtifact } from './artifact';
import { scriptSyntaxError, validateLudraGame } from './validate';

const SCENE = {
  name: 'hop',
  world: { width: 480, height: 270, background: '#101820' },
  entities: [
    {
      id: 'player',
      components: {
        transform: { x: 40, y: 200 },
        body: { type: 'dynamic', width: 20, height: 28 },
        platformer: { speed: 160, jumpSpeed: 420 },
      },
    },
  ],
};

const MANIFEST = {
  title: 'Hop',
  description: 'A one-button hop.',
  controls: 'swipe',
  hint: 'Swipe left/right to move, tap to jump',
};

/** Stand-in for @ludra/core's validateScene, so this package needs no engine to test. */
const stubEngine = (scene: unknown) => {
  const s = scene as { entities?: unknown[] };
  if (!Array.isArray(s.entities) || s.entities.length === 0) {
    return {
      ok: false,
      diagnostics: [
        {
          severity: 'error',
          code: 'E_NO_ENTITIES',
          path: 'entities',
          message: 'the scene has no entities',
          fix: 'Add at least a player entity.',
        },
      ],
    };
  }
  return { ok: true, diagnostics: [] };
};

describe('validateLudraGame: what we can actually ship', () => {
  it('passes a clean 2D scene and keeps the engine diagnostics verbatim', () => {
    const result = validateLudraGame({ scene: SCENE }, stubEngine);
    expect(result.ok).toBe(true);
    expect(result.diagnostics).toEqual([]);
  });

  it('rejects a Google font, because the CSP would drop it silently', () => {
    const result = validateLudraGame({ scene: { ...SCENE, fonts: { pixel: 'google' } } }, stubEngine);
    const font = result.diagnostics.find((d) => d.code === 'L_REMOTE_FONT');
    expect(result.ok).toBe(false);
    expect(font?.path).toBe('scene.fonts.pixel');
    expect(font?.fix).toMatch(/system font/i);
  });

  it('rejects a font that points at a URL', () => {
    const result = validateLudraGame(
      { scene: { ...SCENE, fonts: { title: 'https://cdn.example/f.woff2' } } },
      stubEngine,
    );
    expect(result.diagnostics.some((d) => d.code === 'L_REMOTE_ASSET')).toBe(true);
  });

  it('requires a script the scene references', () => {
    const scene = {
      ...SCENE,
      entities: [
        { id: 'chaser', components: { script: { src: 'scripts/chase.js' } } },
      ],
    };
    const result = validateLudraGame({ scene }, stubEngine);
    const missing = result.diagnostics.find((d) => d.code === 'L_MISSING_SCRIPT');
    expect(result.ok).toBe(false);
    expect(missing?.path).toBe('scripts/chase.js');
  });

  it('accepts the script once supplied and rejects one that does not parse', () => {
    const scene = { ...SCENE, entities: [{ id: 'c', components: { script: { src: 'scripts/c.js' } } }] };
    const good = validateLudraGame({ scene, scripts: { 'scripts/c.js': '({ update() {} })' } }, stubEngine);
    expect(good.ok).toBe(true);

    const bad = validateLudraGame({ scene, scripts: { 'scripts/c.js': '({ update( })' } }, stubEngine);
    expect(bad.ok).toBe(false);
    expect(bad.diagnostics.some((d) => d.code === 'L_SCRIPT_SYNTAX')).toBe(true);
  });

  it('names the declaration-vs-expression mistake specifically', () => {
    // A function parses as an expression, but it is not a Script object — the loader
    // would start the game with a script that has no hooks.
    expect(scriptSyntaxError('function update() {}')).toMatch(/declaration/);
    expect(scriptSyntaxError('export default { update() {} }')).toMatch(/declaration/);
    expect(scriptSyntaxError('({ update() {} })')).toBeNull();
  });

  it('refuses 3D and warns about rapier rather than shipping a game that cannot start', () => {
    const three = validateLudraGame({ scene: { ...SCENE, world: { ...SCENE.world, dimensions: 3 } } }, stubEngine);
    expect(three.diagnostics.some((d) => d.code === 'L_3D_UNSUPPORTED')).toBe(true);

    const rapier = validateLudraGame({ scene: { ...SCENE, world: { ...SCENE.world, physics: 'rapier' } } }, stubEngine);
    expect(rapier.ok).toBe(true);
    expect(rapier.diagnostics.some((d) => d.code === 'L_RAPIER' && d.severity === 'warning')).toBe(true);
  });

  it('surfaces the engine’s own diagnostics as our errors', () => {
    const result = validateLudraGame({ scene: { world: {} } }, stubEngine);
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0]?.code).toBe('E_NO_ENTITIES');
    expect(result.diagnostics[0]?.fix).toContain('player entity');
  });
});

describe('buildLudraArtifact', () => {
  const html = buildLudraArtifact({
    scene: SCENE,
    scripts: { 'scripts/c.js': '({ update() {} })' },
    manifest: MANIFEST,
    runtimeUrl: '/r/ludra@0.97.0-abc123.js',
  });

  it('carries the manifest and the scene as inline JSON', () => {
    expect(html).toContain('id="pl-manifest"');
    expect(html).toContain('id="pl-ludra-scene"');
    expect(html).toContain('"runtime":"ludra"');
  });

  it('emits scripts as an object literal, so the artifact has no dynamic code', () => {
    // `new Function` is on the artifact validator's forbidden list — and it stays
    // forbidden for Ludra games: the source is already an expression, so a literal works.
    expect(html).toContain('window.__LUDRA_SCRIPTS__ = {');
    expect(html).toContain('({ update() {} })');
    expect(html).not.toContain('new Function');
    expect(html).not.toContain('eval(');
  });

  it('loads the engine from the pinned runtime URL and nothing else remote', () => {
    expect(html).toContain('src="/r/ludra@0.97.0-abc123.js"');
    const remotes = html.match(/https?:\/\//g) ?? [];
    expect(remotes).toEqual([]);
  });

  it('sizes the canvas from the world, and styles the page with its background', () => {
    expect(html).toContain('width="480"');
    expect(html).toContain('height="270"');
    expect(html).toContain('#101820');
  });

  it('cannot be broken by a </script> inside the scene', () => {
    const nasty = buildLudraArtifact({
      scene: { ...SCENE, name: '</script><img onerror=alert(1)>' },
      manifest: MANIFEST,
      runtimeUrl: '/r/x.js',
    });
    expect(nasty).not.toMatch(/<\/script><img/);
    expect(nasty).toContain('<\\/script>');
  });

  it('escapes the title so a quote cannot break the head', () => {
    const quoted = buildLudraArtifact({
      scene: SCENE,
      manifest: { ...MANIFEST, title: 'a "quoted" <title>' },
      runtimeUrl: '/r/x.js',
    });
    expect(quoted).toContain('&quot;quoted&quot;');
    expect(quoted).toContain('&lt;title&gt;');
  });

  it('stays far under the artifact budget for a small scene', () => {
    expect(new TextEncoder().encode(html).length).toBeLessThan(16 * 1024);
  });
});

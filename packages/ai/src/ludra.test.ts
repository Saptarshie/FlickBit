import { describe, expect, it } from 'vitest';
import {
  checkLudraGame,
  extractJsonObject,
  generateLudraGame,
  parseLudraGame,
  repairLudraGame,
  type LudraGame,
} from './ludra';
import type { AiProvider, GameSpec } from './types';
import { runGenerationPipeline } from './pipeline';

const SCENE = {
  name: 'hop',
  world: { width: 480, height: 270, background: '#101820', lives: 3 },
  entities: [
    {
      id: 'player',
      components: {
        transform: { x: 40, y: 200 },
        body: { type: 'dynamic', width: 20, height: 28 },
        sprite: { shape: 'rect', color: '#f2c14e' },
        platformer: { speed: 160, jumpSpeed: 420 },
      },
    },
    {
      id: 'coin',
      components: {
        transform: { x: 300, y: 180 },
        body: { type: 'static', sensor: true, width: 14, height: 14 },
        sprite: { shape: 'circle', color: '#ffd166' },
        collectible: { score: 1 },
      },
    },
  ],
};

const GOOD: LudraGame = {
  manifest: { title: 'Hop', description: 'A one-button hop.', controls: 'swipe', hint: 'Swipe to move, tap to jump' },
  scene: SCENE,
  scripts: {},
};

const SPEC = { title: 'Hop', concept: 'hop right and collect coins', genre: 'arcade', templateId: 'tap-runner' } as unknown as GameSpec;

function providerReturning(...replies: string[]): AiProvider & { calls: string[] } {
  const calls: string[] = [];
  let index = 0;
  return {
    calls,
    async generateText(prompt: string) {
      calls.push(prompt);
      const reply = replies[Math.min(index, replies.length - 1)] ?? '';
      index += 1;
      return reply;
    },
  };
}

describe('extractJsonObject', () => {
  it('finds the object inside fences and prose', () => {
    expect(extractJsonObject('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(extractJsonObject('Sure! Here it is: {"a":{"b":2}} hope that helps')).toBe('{"a":{"b":2}}');
  });

  it('does not stop at a brace inside a string', () => {
    expect(extractJsonObject('{"a":"}{"}')).toBe('{"a":"}{"}');
  });

  it('returns null when there is no object at all', () => {
    expect(extractJsonObject('no json here')).toBeNull();
    expect(extractJsonObject('{"unbalanced": true')).toBeNull();
  });
});

describe('parseLudraGame', () => {
  it('accepts a well-formed reply and normalises the manifest', () => {
    const parsed = parseLudraGame(JSON.stringify(GOOD));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.game.manifest.title).toBe('Hop');
      expect(parsed.game.manifest.controls).toBe('swipe');
    }
  });

  it('reports a missing scene instead of building an empty game', () => {
    const parsed = parseLudraGame('{"manifest":{"title":"x"}}');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('scene');
  });

  it('reports a title that is present but empty', () => {
    const parsed = parseLudraGame('{"manifest":{"title":"  "},"scene":{}}');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('title');
  });

  it('keeps only string scripts, so a nested object cannot crash the loader', () => {
    const parsed = parseLudraGame(JSON.stringify({ ...GOOD, scripts: { 'a.js': '({})', 'b.js': { nope: 1 } } }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(Object.keys(parsed.game.scripts)).toEqual(['a.js']);
  });
});

describe('checkLudraGame: the engine has the final word', () => {
  it('accepts a scene the engine accepts', () => {
    const check = checkLudraGame(GOOD);
    expect(check.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(check.ok).toBe(true);
  });

  it('rejects a scene the engine rejects, with its own fix text', () => {
    const broken: LudraGame = {
      ...GOOD,
      scene: {
        ...SCENE,
        entities: [
          {
            id: 'coin',
            components: {
              transform: { x: 10, y: 10 },
              body: { type: 'dynamic', width: 10, height: 10 },
              collectible: { score: 1 },
            },
          },
        ],
      },
    };
    const check = checkLudraGame(broken);
    expect(check.ok).toBe(false);
    expect(check.diagnostics.some((d) => /sensor/i.test(d.fix ?? d.message))).toBe(true);
  });

  it('rejects a Google font even when the engine is happy', () => {
    const check = checkLudraGame({ ...GOOD, scene: { ...SCENE, fonts: { pixel: 'google' } } });
    expect(check.ok).toBe(false);
    expect(check.diagnostics.some((d) => d.code === 'L_REMOTE_FONT')).toBe(true);
  });
});

describe('Ludra repair limits', () => {
  it('does not spend a second call after one failed repair exhausts the budget', async () => {
    const provider = providerReturning('not json', JSON.stringify(GOOD));
    await expect(repairLudraGame(GOOD, ['Input failed'], provider, { maxRepairs: 1 })).rejects.toThrow(/Ludra repair failed/);
    expect(provider.calls).toHaveLength(1);
  });

  it('rejects a valid whole-scene replacement as an automatic repair', async () => {
    const provider = providerReturning(JSON.stringify(GOOD));
    await expect(repairLudraGame(GOOD, ['Input failed'], provider, { maxRepairs: 1 })).rejects.toThrow(/local patch/i);
    expect(provider.calls).toHaveLength(1);
  });

  it('uses the next outer repair slot when a candidate is malformed', async () => {
    const local = JSON.stringify({ edits: [{ before: '"title": "Hop"', after: '"title": "Hop fixed"' }] });
    const provider = providerReturning(JSON.stringify(GOOD), 'not json', local);
    const result = await runGenerationPipeline({ prompt: 'Improve Hop', spec: { ...SPEC, runtime: 'ludra' }, skipDesign: true,
      skipReview: true, maxRepairs: 2, smoke: async (html) => ({ pass: html.includes('Hop fixed'), fps: 60,
        blankScreen: false, interactive: true, consoleErrors: [], uncaught: [] }),
    }, provider);
    expect(result.metadata.title).toBe('Hop fixed');
    expect(provider.calls).toHaveLength(3);
  });
});

describe('generateLudraGame', () => {
  it('builds an artifact on the first good reply', async () => {
    const provider = providerReturning(JSON.stringify(GOOD));
    const result = await generateLudraGame('make a hop game', SPEC, provider);
    expect(result.attempts).toBe(1);
    expect(result.html).toContain('id="pl-manifest"');
    expect(result.html).toContain('"runtime":"ludra"');
    // The runtime is injected at serve time, so the artifact carries no engine tag.
    expect(result.html).not.toMatch(/<script src="\/r\//);
  });

  it('repairs malformed JSON once and still ships', async () => {
    const provider = providerReturning('I will write a game!', JSON.stringify(GOOD));
    const result = await generateLudraGame('make a hop game', SPEC, provider);
    expect(result.attempts).toBe(2);
    expect(provider.calls[1]).toContain('could not be used');
  });

  it('repairs an invalid scene and tells the model exactly what to change', async () => {
    const brokenScene = {
      ...SCENE,
      entities: [
        {
          id: 'coin',
          components: { transform: { x: 1, y: 1 }, body: { type: 'dynamic', width: 8, height: 8 }, collectible: { score: 1 } },
        },
      ],
    };
    const provider = providerReturning(JSON.stringify({ ...GOOD, scene: brokenScene }), JSON.stringify(GOOD));
    const result = await generateLudraGame('make a hop game', SPEC, provider);
    expect(result.attempts).toBe(2);
    expect(provider.calls[1]).toContain('fix:');
    expect(result.html).toContain('Hop');
  });

  it('gives up loudly rather than shipping a broken scene', async () => {
    const provider = providerReturning('still not json');
    await expect(generateLudraGame('make a hop game', SPEC, provider, { maxRepairs: 1 })).rejects.toThrow(/Ludra authoring failed/);
  });
});

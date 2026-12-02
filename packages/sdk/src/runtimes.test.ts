import { describe, expect, it } from 'vitest';
import {
  RUNTIMES,
  canonicalRuntimeId,
  isRuntimeId,
  listRuntimes,
  planPrefetch,
  resolveRuntime,
  runtimeFileName,
  runtimeUrl,
  selectRuntime,
} from './runtimes';

const SRI = `sha384-${'A'.repeat(64)}`;

describe('runtime registry', () => {
  it('defaults an artifact with no runtime to the inlined micro shim', () => {
    expect(resolveRuntime(undefined).id).toBe('micro');
    expect(resolveRuntime(null).id).toBe('micro');
    expect(resolveRuntime('nope').id).toBe('micro');
  });

  it('only accepts ids from the allowlist — a manifest can never name a URL', () => {
    expect(isRuntimeId('phaser4')).toBe(true);
    expect(isRuntimeId('https://evil.example/x.js')).toBe(false);
    expect(isRuntimeId('Phaser4')).toBe(false);
  });

  it('builds a content-addressed file name from the SRI digest', () => {
    expect(runtimeFileName('phaser4', '4.2.1', SRI)).toBe('phaser4@4.2.1-AAAAAAAAAAAAAAAA.js');
    expect(runtimeUrl('http://localhost:3001/', 'phaser4', '4.2.1', SRI)).toBe(
      'http://localhost:3001/r/phaser4@4.2.1-AAAAAAAAAAAAAAAA.js',
    );
  });
});

describe('planPrefetch', () => {
  it('never fetches micro, and warms every engine that is actually installed', () => {
    // All three shared runtimes ship today; micro has no file at all.
    expect(planPrefetch(['micro'])).toEqual([]);
    expect(planPrefetch(['phaser4']).map((r) => r.id)).toEqual(['phaser4']);
    expect(planPrefetch(['babylon']).map((r) => r.id)).toEqual(['babylon']);
    expect(planPrefetch(['ludra']).map((r) => r.id)).toEqual(['ludra']);
  });

  it('dedupes, skips already-loaded engines, and keeps the byte budget', () => {
    // Pretend phaser4 is installed; babylon is far too big to ride along.
    const saved = { ...RUNTIMES };
    try {
      RUNTIMES.babylon = { ...RUNTIMES.babylon, available: true };

      // 500 KB of budget: phaser (344 KB) fits, babylon (944 KB) does not.
      const chosen = planPrefetch(['phaser4', 'phaser4', null, 'micro', 'babylon'], {
        budgetBytes: 500 * 1024,
      });
      expect(chosen.map((r) => r.id)).toEqual(['phaser4']);

      expect(planPrefetch(['phaser4'], { loaded: new Set(['phaser4']) })).toEqual([]);
    } finally {
      Object.assign(RUNTIMES, saved);
    }
  });
});

describe('direct-html alias', () => {
  it('resolves the public name to the historical micro descriptor', () => {
    expect(canonicalRuntimeId('direct-html')).toBe('micro');
    expect(resolveRuntime('direct-html').id).toBe('micro');
    expect(resolveRuntime('micro').id).toBe('micro');
  });

  it('accepts the alias in a manifest but still rejects anything else', () => {
    expect(isRuntimeId('direct-html')).toBe(true);
    expect(isRuntimeId('direct-html@1')).toBe(false);
    expect(resolveRuntime('php').id).toBe('micro');
  });
});

describe('registry reflects what is actually installed', () => {
  it('lists every runtime exactly once, with canonical ids', () => {
    const ids = listRuntimes().map((r) => r.id);
    expect(ids).toEqual(['micro', 'phaser4', 'babylon', 'ludra']);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('marks babylon available with the size we actually serve', () => {
    const babylon = RUNTIMES.babylon;
    expect(babylon.available).toBe(true);
    expect(babylon.status).toBe('preview');
    // 944 KB gzip, measured from the published build with the glTF loader.
    expect(babylon.approxGzipBytes).toBe(944 * 1024);
    expect(babylon.sizeMeasured).toBe(true);
  });

  it('publishes ludra as a measured shared runtime', () => {
    const ludra = RUNTIMES.ludra;
    // 136 KB raw / 46 KB gzip, published by scripts/install-runtime.mjs. The artifact
    // around it measured 4 KB, which is the whole point of not inlining the engine.
    expect(ludra.available).toBe(true);
    expect(ludra.status).toBe('experimental');
    expect(ludra.engineDelivery).toBe('shared');
    expect(ludra.sizeMeasured).toBe(true);
    expect(ludra.approxGzipBytes).toBe(46 * 1024);
  });
});

describe('selectRuntime: policy before opinion', () => {
  it('picks babylon for a real 3D brief', () => {
    const choice = selectRuntime({ needs3d: true });
    expect(choice.id).toBe('babylon');
    expect(choice.reason).toContain('3D');
  });

  it('never fakes 3D in 2D when the 3D engine is missing', () => {
    const saved = { ...RUNTIMES.babylon };
    try {
      RUNTIMES.babylon = { ...RUNTIMES.babylon, available: false };
      const choice = selectRuntime({ needs3d: true });
      expect(choice.id).toBeNull();
      expect(choice.reason).toContain('do not fake it in 2D');
    } finally {
      RUNTIMES.babylon = saved;
    }
  });

  it('keeps a tiny one-screen game on the inlined shim', () => {
    expect(selectRuntime({ offlineTiny: true, entityCount: 12 }).id).toBe('micro');
  });

  it('does not send a physics game to the shim even when it is tiny', () => {
    expect(selectRuntime({ offlineTiny: true, physics: true }).id).toBe('phaser4');
  });

  it('defaults non-trivial 2D to phaser4 and explains why', () => {
    expect(selectRuntime({ physics: true }).reason).toContain('physics');
    expect(selectRuntime({ tilemap: true }).id).toBe('phaser4');
    expect(selectRuntime({ entityCount: 200 }).id).toBe('phaser4');
  });

  it('chooses ludra only when the brief wants provable gameplay', () => {
    expect(selectRuntime({ deterministicTests: true }).id).toBe('ludra');
    // An ordinary 2D game still gets Phaser: Ludra's advantage is proof, not features.
    const plain = selectRuntime({ physics: true });
    expect(plain.id).toBe('phaser4');
    // Babylon is still rejected, with a reason — that is not a failure, it is the audit.
    expect(plain.rejected.map((r) => r.id)).toContain('babylon');
  });

  it('explains why babylon is rejected for a 2D brief', () => {
    const choice = selectRuntime({ physics: true });
    expect(choice.rejected.some((r) => r.id === 'babylon' && /2D brief/.test(r.why))).toBe(true);
  });
});

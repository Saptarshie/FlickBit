import { describe, expect, it, vi } from 'vitest';
import { runGenerationPipeline } from './pipeline';
import { checkBrief } from './brief';
import type { AiProvider, BuildCheckpoint, GameSpec, PlaytestSummary, SmokeSummary } from './types';

const stalledCatalogue = vi.hoisted(() => vi.fn(async () => new Promise<never>(() => {})));
vi.mock('node:fs/promises', async (load) => {
  const fs = await load<typeof import('node:fs/promises')>();
  return { ...fs, readFile: (file: Parameters<typeof fs.readFile>[0], options: Parameters<typeof fs.readFile>[1]) =>
    file === 'unresponsive-catalogue.fixture' ? stalledCatalogue() : fs.readFile(file, options) };
});

const spec: GameSpec = {
  title: 'Crossing', concept: 'Control two traffic lights to clear the intersection',
  coreMechanic: 'Switch lights without colliding', palette: ['#abc'], controls: 'Tap a light',
  loseCondition: 'Collision', genre: 'puzzle', templateId: 'memory', runtime: 'micro',
};
const original = '<!doctype html><html><head><script type="application/json" id="pl-manifest">{"title":"Crossing","description":"Shift the lights","controls":"tap","orientation":"portrait","sdkVersion":1,"tags":["puzzle"],"scoring":"none"}</script></head><body><canvas></canvas><script>PlayLoop.ready();</script></body></html>';
const badManifest = original.replace('"scoring":"none"', '"scoring":"none","assets":[{"id":"light","file":"light.png"}]');
const runtimeRegression = original.replace('Shift the lights', 'Broken runtime');
const localEdit = (before: string, after: string) => JSON.stringify({ edits: [{ before, after }] });
const smokePass: SmokeSummary = { pass: true, fps: 60, blankScreen: false, interactive: true, consoleErrors: [], uncaught: [] };
const playPass: PlaytestSummary = { pass: true, ready: true, changes: 2, taps: 2, scoreStart: 0, scoreEnd: 0, finalScore: null, scoreMoved: false, progress: true, gameOverSeen: false, restartWorked: null, errors: [], defects: [], durationMs: 20 };
const review = JSON.stringify({ verdict: 'revise', summary: 'Improve readability', issues: [
  { severity: 'major', issue: 'Labels are small', fix: 'Increase label size' },
  { severity: 'major', issue: 'Effects are subtle', fix: 'Increase contrast' },
] });

function scripted(...replies: string[]) {
  let index = 0;
  const generateText = vi.fn<AiProvider['generateText']>(async () => {
    if (index >= replies.length) throw new Error('Unexpected model call');
    return replies[index++]!;
  });
  return { generateText };
}

const options = { prompt: 'Traffic lights with procedural graphics only', spec, skipDesign: true };

describe('build reliability', () => {
  it('resumes a failed coding call from its saved plan and design without replanning', async () => {
    let saved: BuildCheckpoint | undefined;
    const saveCheckpoint = async (value: BuildCheckpoint) => { saved = JSON.parse(JSON.stringify(value)); };
    const design = JSON.stringify({ visualIdentity: 'Amber signals in rain' });
    const failing = scripted(JSON.stringify({ ...spec, assetMode: 'procedural' }), design);
    await expect(runGenerationPipeline({ prompt: options.prompt, saveCheckpoint }, failing)).rejects.toThrow('Unexpected model call');
    expect(saved).toMatchObject({ spec: { templateId: 'memory' }, design: { visualIdentity: 'Amber signals in rain' } });
    expect(saved?.code).toBeUndefined();
    const resume = scripted(original);
    const result = await runGenerationPipeline({ prompt: options.prompt, checkpoint: saved, skipReview: true }, resume);
    expect(resume.generateText.mock.calls.map((call) => call[1]?.stage)).toEqual(['generating']);
    expect(resume.generateText.mock.calls[0]?.[0]).toContain('Amber signals in rain');
    expect(result.code).toBe(original);
  });

  it('reuses a saved draft and failed gate, then fixes only the defective bytes', async () => {
    let saved: BuildCheckpoint | undefined;
    const saveCheckpoint = async (value: BuildCheckpoint) => { saved = JSON.parse(JSON.stringify(value)); };
    const bad = original.replace('Shift the lights', 'Broken runtime');
    const smoke = vi.fn(async (html: string) => html === bad
      ? { ...smokePass, pass: false, uncaught: ['Signal handler missing'] } : smokePass);
    await expect(runGenerationPipeline({ ...options, smoke, saveCheckpoint, skipReview: true }, scripted(bad))).rejects.toThrow('Unexpected model call');
    expect(saved).toMatchObject({ code: bad, required: { defects: expect.arrayContaining(['Signal handler missing']) } });
    const local = scripted(JSON.stringify({ edits: [{ before: 'Broken runtime', after: 'Shift the lights' }] }));
    const result = await runGenerationPipeline({ ...options, smoke, checkpoint: saved, skipReview: true }, local);
    expect(local.generateText.mock.calls.map((call) => call[1]?.stage)).toEqual(['repairing']);
    expect(smoke.mock.calls.map(([html]) => html)).toEqual([bad, original]);
    expect(result.code).toBe(original);
  });

  it('refuses a full rewrite for a local mandatory repair', async () => {
    const provider = scripted(runtimeRegression, original);
    const smoke = vi.fn(async (html: string) => ({ ...smokePass, pass: html === original }));
    await expect(runGenerationPipeline({ ...options, smoke, maxRepairs: 1 }, provider)).rejects.toThrow(/local patch/i);
    expect(smoke).toHaveBeenCalledTimes(1);
  });

  it('verifies a saved patch after an interrupted worker check without another repair call', async () => {
    let saved: BuildCheckpoint | undefined;
    const saveCheckpoint = async (value: BuildCheckpoint) => { saved = JSON.parse(JSON.stringify(value)); };
    const failed = await runGenerationPipeline({ ...options, skipReview: true, saveCheckpoint, smoke: async (html) => {
      if (html === original) throw new Error('Worker went away');
      return { ...smokePass, pass: false, uncaught: ['Missing signal handler'] };
    } }, scripted(runtimeRegression, localEdit('Broken runtime', 'Shift the lights'))).catch((err: Error) => err);
    expect(failed).toHaveProperty('message', 'Worker went away');
    expect(saved).toMatchObject({ code: runtimeRegression, candidate: { phase: 'required', code: original } });
    const smoke = vi.fn(async () => smokePass);
    const provider = scripted();
    expect((await runGenerationPipeline({ ...options, skipReview: true, checkpoint: saved, smoke }, provider)).code).toBe(original);
    expect(smoke).toHaveBeenCalledExactlyOnceWith(original, expect.any(AbortSignal));
    expect(provider.generateText).not.toHaveBeenCalled();
  });

  it('rechecks a delivered-ready draft if its gate policy changed, without paying the coder again', async () => {
    let saved: BuildCheckpoint | undefined;
    await runGenerationPipeline({ ...options, skipReview: true, verificationRevision: 'old',
      saveCheckpoint: async (value) => { saved = JSON.parse(JSON.stringify(value)); }, smoke: async () => smokePass }, scripted(original));
    expect(saved?.metadata?.title).toBe('Crossing');
    const smoke = vi.fn(async () => ({ ...smokePass, pass: false, uncaught: ['New mandatory check'] }));
    const provider = scripted();
    await expect(runGenerationPipeline({ ...options, checkpoint: saved, maxRepairs: 0, verificationRevision: 'new', smoke }, provider))
      .rejects.toThrow('New mandatory check');
    expect(smoke).toHaveBeenCalledTimes(1);
    expect(provider.generateText).not.toHaveBeenCalled();
  });

  it('keeps the verified version when a discretionary QA repair corrupts the manifest', async () => {
    const provider = scripted(original, review, localEdit('"scoring":"none"', '"scoring":"none","assets":[{"id":"light","file":"light.png"}]'));
    const smoke = vi.fn(async () => smokePass);
    const playtest = vi.fn(async () => playPass);
    const result = await runGenerationPipeline({ ...options, smoke, playtest }, provider);
    expect(result.code).not.toContain('light.png');
    expect(result.smoke?.pass).toBe(true);
    expect(result.playtest?.pass).toBe(true);
    expect(smoke).toHaveBeenCalledTimes(1);
    expect(provider.generateText).toHaveBeenCalledTimes(3);
  });

  it('rechecks playability after an optional repair and rejects stale success', async () => {
    const provider = scripted(original, review, localEdit('Shift the lights', 'Broken runtime'));
    const playtest = vi.fn(async (html: string) => html.includes('Broken runtime')
      ? { ...playPass, pass: false, defects: ['Tap does not work'] } : playPass);
    const result = await runGenerationPipeline({ ...options, playtest }, provider);
    expect(playtest).toHaveBeenCalledTimes(2);
    expect(result.code).not.toContain('Broken runtime');
    expect(result.playtest?.pass).toBe(true);
  });

  it('does not run another model call or publish when a mandatory gate fails with no repair budget', async () => {
    const provider = scripted(original);
    await expect(runGenerationPipeline({ ...options, maxRepairs: 0,
      playtest: async () => ({ ...playPass, pass: false, defects: ['Tap does not work'] }),
    }, provider)).rejects.toThrow(/Tap does not work/);
    expect(provider.generateText).toHaveBeenCalledTimes(1);
  });

  it('stops waiting on a continuously stalled model when the build deadline expires', async () => {
    const provider: AiProvider = { generateText: async () => new Promise(() => {}) };
    await expect(runGenerationPipeline({ ...options, timeBudgetMs: 20 }, provider)).rejects.toThrow(/time budget/i);
  }, 500);

  it('gives the coder the original detailed brief, not only the planner summary', async () => {
    const provider = scripted(original);
    await runGenerationPipeline({ ...options, prompt: 'Pedestrian clearance lasts exactly eleven seconds', skipReview: true }, provider);
    expect(provider.generateText.mock.calls[0]?.[0]).toContain('Pedestrian clearance lasts exactly eleven seconds');
  });

  it('includes a stalled catalogue read in the build deadline', async () => {
    vi.stubEnv('ASSETS_INDEX', 'unresponsive-catalogue.fixture');
    try {
      const provider = scripted(original);
      await expect(runGenerationPipeline({ ...options, timeBudgetMs: 30 }, provider)).rejects.toThrow(/time budget/i);
      expect(stalledCatalogue).toHaveBeenCalled();
      expect(provider.generateText).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  }, 500);

  it('keeps a procedural brief out of the catalogue repair path', async () => {
    const provider = scripted(JSON.stringify({ ...spec, assetMode: 'procedural' }), original);
    const result = await runGenerationPipeline({ prompt: options.prompt, skipDesign: true, skipReview: true }, provider);
    expect(result.spec.assetMode).toBe('procedural');
    expect(provider.generateText.mock.calls[1]?.[0]).toContain('Do not load catalogue assets');
    expect(provider.generateText.mock.calls[1]?.[0]).not.toContain('ASSETS —');
    expect(provider.generateText).toHaveBeenCalledTimes(2);
  });

  it('blocks catalogue dependencies even when their filenames are valid in a procedural-only build', async () => {
    const provider = scripted(badManifest.replace('light.png', '0123456789abcdef.png'));
    await expect(runGenerationPipeline({ ...options, spec: { ...spec, assetMode: 'procedural' }, maxRepairs: 0 }, provider))
      .rejects.toThrow(/procedural-only/i);
    expect(provider.generateText).toHaveBeenCalledTimes(1);
  });

  it('does not deliver a playable game when a critical brief mismatch cannot be cleared', async () => {
    const mismatch = JSON.stringify({ verdict: 'revise', summary: 'Wrong game', issues: [
      { severity: 'critical', issue: 'No traffic lights', fix: 'Implement the requested signal controls' },
    ] });
    const provider = scripted(original, mismatch, localEdit('Shift the lights', 'A different game'), 'invalid review');
    await expect(runGenerationPipeline({ ...options, smoke: async () => smokePass }, provider)).rejects.toThrow('No traffic lights');
    expect(provider.generateText).toHaveBeenCalledTimes(4);
  });

  it('cannot clear a critical finding with a malformed issue list', async () => {
    const critical = JSON.stringify({ verdict: 'revise', issues: [{ severity: 'critical', issue: 'Wrong light', fix: 'Fix it' }] });
    const invalid = JSON.stringify({ verdict: 'ship', issues: [{ severity: 'critical', issue: null }] });
    const provider = scripted(original, critical, localEdit('Shift the lights', 'Broken runtime'), invalid);
    await expect(runGenerationPipeline(options, provider)).rejects.toThrow('Wrong light');
  });

  it('does not drop a valid critical finding alongside a malformed issue', async () => {
    const mixed = JSON.stringify({ verdict: 'revise', issues: [{ severity: 'critical', issue: 'Wrong signal' }, null] });
    await expect(runGenerationPipeline({ ...options, maxRepairs: 0 }, scripted(original, mixed))).rejects.toThrow('Wrong signal');
  });

  it('rejects an undeclared catalogue image in a procedural-only build', async () => {
    const html = original.replace('<canvas>', '<img src="/a/0123456789abcdef.png"><canvas>');
    await expect(runGenerationPipeline({ ...options, spec: { ...spec, assetMode: 'procedural' }, maxRepairs: 0 }, scripted(html)))
      .rejects.toThrow(/procedural-only/i);
  });

  it('rejects a scored game with no score reporting', async () => {
    const html = original.replace('"scoring":"none"', '"scoring":"higher"');
    await expect(runGenerationPipeline({ ...options, maxRepairs: 0 }, scripted(html))).rejects.toThrow(/submitScore/);
  });

  it('does not mistake the manifest description for executable score reporting', async () => {
    const html = original.replace('"scoring":"none"', '"scoring":"higher"').replace('Shift the lights', 'PlayLoop.submitScore(1)');
    await expect(runGenerationPipeline({ ...options, maxRepairs: 0 }, scripted(html))).rejects.toThrow(/submitScore/);
  });

  it('delivers the verified repair once critical findings are cleared, even with polish feedback', async () => {
    const mismatch = JSON.stringify({ verdict: 'revise', summary: 'Missing action', issues: [
      { severity: 'critical', issue: 'Signal control is missing', fix: 'Wire the tap to the signal' },
    ] });
    const corrected = original.replace('Shift the lights', 'Switch the signals with a tap');
    const provider = scripted(original, mismatch, localEdit('Shift the lights', 'Switch the signals with a tap'), review);
    const result = await runGenerationPipeline({ ...options, smoke: async () => smokePass }, provider);
    expect(result.code).toBe(corrected);
    expect(result.review?.issues.every((issue) => issue.severity !== 'critical')).toBe(true);
  });

  it('applies an exact local repair without re-emitting the game', async () => {
    const edits = JSON.stringify({ edits: [{ before: 'Shift the lights', after: 'Switch the lights before the queue fills' }] });
    const provider = scripted(original, review, edits);
    const result = await runGenerationPipeline({ ...options, smoke: async () => smokePass }, provider);
    expect(result.code).toBe(original.replace('Shift the lights', 'Switch the lights before the queue fills'));
    expect(provider.generateText.mock.calls[2]?.[0]).toContain('exact source excerpts');
  });

  it('discards an ambiguous local repair rather than guessing which occurrence to replace', async () => {
    const provider = scripted(original, review, JSON.stringify({ edits: [{ before: 'canvas', after: 'div' }] }));
    const result = await runGenerationPipeline({ ...options, smoke: async () => smokePass }, provider);
    expect(result.code).toBe(original);
  });

  it('fails before coding when the planner cannot produce a usable plan', async () => {
    const provider = scripted('upstream returned a non-plan', original);
    await expect(runGenerationPipeline({ prompt: options.prompt, skipDesign: true }, provider)).rejects.toThrow(/plan/i);
    expect(provider.generateText).toHaveBeenCalledTimes(1);
  });

  it('skips a separate design call for a clearly scoped small game', async () => {
    const provider = scripted(JSON.stringify({ ...spec, assetMode: 'procedural', buildScope: 'small' }), original);
    await runGenerationPipeline({ prompt: options.prompt, skipReview: true }, provider);
    expect(provider.generateText).toHaveBeenCalledTimes(2);
  });

  it('passes the earlier failed brief and the latest message to the clarification model separately', async () => {
    const provider = scripted('{"ready":true,"readback":"Traffic simulation","questions":[]}');
    await checkBrief('continue', provider, ['Create a procedural intersection game with emergency vehicles']);
    const input = provider.generateText.mock.calls[0]?.[0];
    expect(input).toContain('Create a procedural intersection game');
    expect(input).toContain('continue');
  });

  it('iterates back and forth with the quality reviewer across multiple rounds until critical issues clear', async () => {
    const crit1 = JSON.stringify({ verdict: 'revise', issues: [{ severity: 'critical', issue: 'Missing signal controls', fix: 'Add signal controls' }] });
    const crit2 = JSON.stringify({ verdict: 'revise', issues: [{ severity: 'critical', issue: 'Missing cars on lanes', fix: 'Draw cars on lanes' }] });
    const ship = JSON.stringify({ verdict: 'ship', summary: 'All clear', issues: [] });
    const step1 = original.replace('Shift the lights', 'Signal controls ready');
    const step2 = step1.replace('Signal controls ready', 'Signal controls + cars ready');
    const provider = scripted(
      original,
      crit1,
      localEdit('Shift the lights', 'Signal controls ready'),
      crit2,
      localEdit('Signal controls ready', 'Signal controls + cars ready'),
      ship,
    );
    const result = await runGenerationPipeline({ ...options, smoke: async () => smokePass }, provider);
    expect(result.code).toBe(step2);
    expect(result.repairsCount).toBe(2);
    expect(result.review?.verdict).toBe('ship');
  });

  it('recovers from an over-limit local patch during quality review using a full-document fallback', async () => {
    const crit = JSON.stringify({ verdict: 'revise', issues: [{ severity: 'critical', issue: 'Missing cars', fix: 'Render cars' }] });
    const ship = JSON.stringify({ verdict: 'ship', summary: 'Cars visible', issues: [] });
    const fixedHtml = original.replace('Shift the lights', 'Cars streaming on four lanes');
    const tooManyEdits = JSON.stringify({ edits: Array.from({ length: 33 }, (_, i) => ({ before: `x${i}`, after: `y${i}` })) });
    const provider = scripted(original, crit, tooManyEdits, fixedHtml, ship);
    const result = await runGenerationPipeline({ ...options, smoke: async () => smokePass }, provider);
    expect(result.code).toBe(fixedHtml);
    expect(result.repairsCount).toBe(2);
  });

  it('retries quality repair when the first candidate breaks runtime verification', async () => {
    const crit = JSON.stringify({ verdict: 'revise', issues: [{ severity: 'critical', issue: 'Missing HUD', fix: 'Add HUD' }] });
    const ship = JSON.stringify({ verdict: 'ship', summary: 'Verified', issues: [] });
    const brokenDraft = original.replace('Shift the lights', 'Broken HUD');
    const fixedDraft = original.replace('Shift the lights', 'Working HUD');
    const smoke = vi.fn(async (html: string) => ({
      ...smokePass,
      pass: html !== brokenDraft,
      uncaught: html === brokenDraft ? ['HUD crashed'] : [],
    }));
    const provider = scripted(
      original,
      crit,
      localEdit('Shift the lights', 'Broken HUD'),
      localEdit('Shift the lights', 'Working HUD'),
      ship,
    );
    const result = await runGenerationPipeline({ ...options, smoke }, provider);
    expect(result.code).toBe(fixedDraft);
    expect(result.repairsCount).toBe(2);
  });

  it('preserves blocking quality candidate and surfaces worker unavailability instead of discarding it', async () => {
    const crit = JSON.stringify({ verdict: 'revise', issues: [{ severity: 'critical', issue: 'Win broken', fix: 'Track unique rooms' }] });
    const fixedDraft = original.replace('Shift the lights', 'Unique rooms tracked');
    let saved: BuildCheckpoint | undefined;
    const saveCheckpoint = async (value: BuildCheckpoint) => { saved = JSON.parse(JSON.stringify(value)); };
    const smoke = vi.fn(async (html: string) => {
      if (html === fixedDraft) throw new Error('The browser smoke timed out');
      return smokePass;
    });
    const provider = scripted(original, crit, localEdit('Shift the lights', 'Unique rooms tracked'));
    await expect(runGenerationPipeline({ ...options, smoke, saveCheckpoint }, provider))
      .rejects.toThrow('The browser smoke timed out');
    expect(saved?.candidate?.phase).toBe('quality');
    expect(saved?.candidate?.code).toBe(fixedDraft);
    expect(provider.generateText).toHaveBeenCalledTimes(3);
  });

  it('surfaces billing/key 403 errors from review instead of masking them behind stale review defects', async () => {
    const crit = JSON.stringify({ verdict: 'revise', issues: [{ severity: 'critical', issue: 'Win broken', fix: 'Fix win' }] });
    let call = 0;
    const provider = {
      generateText: vi.fn(async () => {
        call += 1;
        if (call === 1) return original;
        if (call === 2) return crit;
        if (call === 3) return localEdit('Shift the lights', 'Win fixed');
        throw new Error('LLM request failed (403): Key limit exceeded');
      }),
    };
    await expect(runGenerationPipeline({ ...options, smoke: async () => smokePass }, provider))
      .rejects.toThrow(/403.*Key limit exceeded/i);
  });
});

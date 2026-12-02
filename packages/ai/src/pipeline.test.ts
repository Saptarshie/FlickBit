import { describe, it, expect } from 'vitest';
import { MockAiProvider } from './mock-provider';
import { planGame } from './planner';
import { extractHtmlArtifact } from './generator';
import { extractOrGenerateMetadata } from './metadata';
import { runGenerationPipeline } from './pipeline';
import type { GenerationProgress } from './types';

describe('packages/ai pipeline', () => {
  const mockProvider = new MockAiProvider();

  it('plans a game concept and chooses appropriate archetype', async () => {
    const spec = await planGame('A bird flapping between pipes in a retro city', mockProvider);
    expect(spec.title).toBeDefined();
    expect(spec.templateId).toBe('flappy');
    expect(spec.controls).toBeDefined();
  });

  it('extracts clean HTML from code blocks or doctype tags', () => {
    const rawWithMarkdown = 'Here is your game:\n```html\n<!DOCTYPE html><html><body><h1>Test</h1></body></html>\n```\nEnjoy!';
    const extracted = extractHtmlArtifact(rawWithMarkdown);
    expect(extracted).toBe('<!DOCTYPE html><html><body><h1>Test</h1></body></html>');
  });

  it('extracts metadata from code or falls back to spec', async () => {
    const spec = {
      title: 'Neon Snake',
      concept: 'A glowing snake eating cyber orbs',
      genre: 'arcade',
      templateId: 'snake',
      coreMechanic: 'Swipe to turn',
      controls: 'Swipe gestures',
      palette: ['#000', '#fff'],
      loseCondition: 'Wall collision',
    };
    const codeWithManifest = `
      <!DOCTYPE html><html><head>
      <script type="application/json" id="pl-manifest">
      {"title":"Embedded Neon Snake","description":"A glowing snake eating cyber orbs","controls":"swipe","orientation":"portrait","sdkVersion":1,"tags":["cyber","arcade"],"scoring":"higher"}
      </script></head><body></body></html>
    `;
    const meta = await extractOrGenerateMetadata(codeWithManifest, spec, mockProvider);
    expect(meta.title).toBe('Embedded Neon Snake');
    expect(meta.tags).toContain('cyber');
  });

  it('runs the full generation pipeline and emits ordered progress events', async () => {
    const events: GenerationProgress[] = [];
    const result = await runGenerationPipeline(
      {
        prompt: 'Create a space shooter with asteroids and laser cannons',
        onProgress: (p) => events.push(p),
      },
      mockProvider
    );

    expect(result.code).toBeTruthy();
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.bytes).toBeGreaterThan(0);
    expect(result.validateReport.errors).toHaveLength(0);
    expect(result.metadata.title).toBeTruthy();

    // Check event stages sequence
    const stages = events.map((e) => e.stage);
    expect(stages).toContain('spec');
    expect(stages).toContain('generating');
    expect(stages).toContain('validating');
    expect(stages).toContain('metadata');
    expect(stages[stages.length - 1]).toBe('done');
  });

  it('records a trace of the build: stage, plan, every model call, every gate', async () => {
    const { Trace, tracedProvider } = await import('./trace');
    const trace = new Trace();
    const provider = tracedProvider(mockProvider, trace, { model: 'mock' });

    await runGenerationPipeline(
      { prompt: 'Create a space shooter with asteroids and laser cannons', trace },
      provider,
    );

    const types = trace.events.map((e) => e.type);
    expect(types[0]).toBe('start');
    expect(types).toContain('plan');
    expect(types.at(-1)).toBe('done');

    const calls = trace.events.filter((e) => e.type === 'llm');
    expect(calls.length).toBeGreaterThanOrEqual(2); // plan at minimum, then the code
    // The full prompt and response are kept: a trace you cannot read is just a metric.
    expect((calls[0]?.prompt as { text: string }).text.length).toBeGreaterThan(0);
    expect((calls[0]?.response as { text: string }).text.length).toBeGreaterThan(0);

    const gate = trace.events.find((e) => e.type === 'gate' && e.name === 'validate');
    expect(gate?.ok).toBe(true);
    const done = trace.events.at(-1) as { bytes?: number; sha256?: string };
    expect(done.bytes).toBeGreaterThan(0);
    expect(done.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('triggers repair loop when initial code fails validation and repairs it', async () => {
    const bad = '<script src="https://example.invalid/not-allowed.js"></script>';
    const buggyProvider = {
      generateText: async (prompt: string, options?: Parameters<MockAiProvider['generateText']>[1]) => {
        if (options?.stage === 'generating') return `<!DOCTYPE html><html><head>${bad}<script type="application/json" id="pl-manifest">{"title":"Repaired","description":"Fixed game","controls":"tap","orientation":"portrait","sdkVersion":1,"tags":["game"],"scoring":"none"}</script></head><body><canvas></canvas><script>PlayLoop.ready();</script></body></html>`;
        if (options?.stage === 'repairing') return JSON.stringify({ edits: [{ before: bad, after: '' }] });
        return mockProvider.generateText(prompt, options);
      },
    };

    const result = await runGenerationPipeline(
      {
        prompt: 'Fixable game idea',
        maxRepairs: 2,
        skipDesign: true,
        skipReview: true,
      },
      buggyProvider
    );

    expect(result.repairsCount).toBeGreaterThanOrEqual(1);
    expect(result.validateReport.errors).toHaveLength(0);
    expect(result.code).not.toContain('not-allowed.js');
  });
});

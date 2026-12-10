import { describe, expect, it } from 'vitest';
import { Trace, tracedProvider } from './trace';
import type { AiProvider } from './types';

describe('Trace', () => {
  it('keeps events in order with elapsed time', () => {
    const lines: string[] = [];
    const trace = new Trace({ id: 't1', sink: (line) => lines.push(line) });
    trace.add('start', { promptChars: 12 });
    trace.add('done', { bytes: 100 });
    expect(trace.events.map((e) => e.type)).toEqual(['start', 'done']);
    expect(trace.events[1]?.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!).promptChars).toBe(12);
  });

  it('records a full model call: prompt in, text out, tokens, latency', () => {
    const trace = new Trace();
    trace.llmCall({
      stage: 'generating',
      model: 'deepseek/deepseek-v4.1-flash',
      effort: 'high',
      systemPrompt: 'you are a coder',
      prompt: 'make a game',
      response: '<html></html>',
      latencyMs: 1234,
      usage: { prompt: 900, completion: 4000 },
    });
    const event = trace.events[0]!;
    expect(event.type).toBe('llm');
    expect(event).toMatchObject({ stage: 'generating', ok: true, latencyMs: 1234, tokensIn: 900, tokensOut: 4000 });
    // The text itself is kept, not a summary: a trace you cannot read is a metric.
    expect((event.prompt as { text: string }).text).toBe('make a game');
    expect((event.response as { text: string }).text).toBe('<html></html>');
  });

  it('clips a pathological payload but says so', () => {
    const trace = new Trace({ maxTextChars: 10 });
    trace.llmCall({ stage: 'generating', prompt: 'x'.repeat(50), response: 'y', latencyMs: 1 });
    const prompt = trace.events[0]!.prompt as { text: string; chars: number; truncated?: boolean };
    expect(prompt.text).toHaveLength(10);
    expect(prompt.chars).toBe(50);
    expect(prompt.truncated).toBe(true);
  });

  it('serialises to one JSON object per line', () => {
    const trace = new Trace();
    trace.add('a');
    trace.add('b');
    const lines = trace.toJSONL().trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1]!).type).toBe('b');
  });
});

describe('tracedProvider', () => {
  const base: AiProvider = {
    async generateText(prompt, options) {
      options?.onUsage?.({ prompt: 10, completion: 20 });
      return `echo:${prompt}`;
    },
  };

  it('records the call and reports the gateway usage', async () => {
    const trace = new Trace();
    const provider = tracedProvider(base, trace, { model: 'm', effort: 'medium' });
    await expect(provider.generateText('hi')).resolves.toBe('echo:hi');
    const event = trace.events[0]!;
    expect(event).toMatchObject({ type: 'llm', model: 'm', effort: 'medium', ok: true, tokensIn: 10, tokensOut: 20 });
    expect(provider.lastUsage).toEqual({ prompt: 10, completion: 20 });
  });

  it('records a failure and still throws it', async () => {
    const broken: AiProvider = {
      generateText: async () => {
        throw new Error('gateway 502');
      },
    };
    const trace = new Trace();
    await expect(tracedProvider(broken, trace).generateText('hi')).rejects.toThrow('gateway 502');
    expect(trace.events[0]).toMatchObject({ type: 'llm', ok: false });
    expect(String(trace.events[0]!.error)).toContain('502');
  });

  it('a broken sink cannot break the build', async () => {
    const trace = new Trace({
      sink: () => {
        throw new Error('disk full');
      },
    });
    const provider = tracedProvider(base, trace);
    await expect(provider.generateText('hi')).resolves.toBe('echo:hi');
    expect(trace.events).toHaveLength(1);
  });

  it('records dense v2 telemetry (reasoning, ttftMs, tools, vfs, lsp, compaction, summary)', async () => {
    const trace = new Trace({ id: 'dense-v2' });
    const mockProv: AiProvider = {
      async generateText(_prompt, opts) {
        opts?.onUsage?.({ prompt: 120, completion: 45 });
        opts?.onMeta?.({ ttftMs: 42, finishReason: 'stop', continuations: 1, reasoning: 'thinking step' });
        return 'ok';
      },
    };
    const wrapped = tracedProvider(mockProv, trace, { model: 'deepseek/test' });
    await wrapped.generateText('hello', { stage: 'coding', role: 'elephant' });

    trace.skillLoaded({ stage: 'coding', skills: ['playloop-core', 'canvas-2d-perf'], chars: 700 });
    trace.toolCall({ callId: 't1', turn: 1, step: 1, tool: 'write_file', argsSummary: { path: 'src/main.js' } });
    trace.toolResult({ callId: 't1', turn: 1, step: 1, tool: 'write_file', ok: true, durationMs: 5 });
    trace.vfsMutation({ path: 'src/main.js', op: 'write', bytesBefore: 0, bytesAfter: 120, linesBefore: 0, linesAfter: 5 });
    trace.lspDiagnostics({ durationMs: 40, filesChecked: 1, errorCount: 1, warningCount: 0, diagnostics: [] });
    trace.compaction({ tokensBefore: 260_000, tokensAfter: 110_000, messagesBefore: 24, messagesAfter: 10, strippedReasoningTurns: 4, collapsedToolResults: 8, summarizedTurns: 10 });
    trace.summary({ outcome: 'succeeded', stage: 'done' });

    const summary = trace.events.at(-1)!;
    expect(trace.events[0]).toMatchObject({ type: 'llm', role: 'elephant', ttftMs: 42, continuations: 1 });
    expect(summary).toMatchObject({
      type: 'trace_summary',
      schemaVersion: 2,
      outcome: 'succeeded',
      totalLlmCalls: 1,
      totalToolCalls: 1,
      totalTokensIn: 120,
      totalTokensOut: 45,
      compactionCount: 1,
      lspErrorsObserved: 1,
    });
  });
});

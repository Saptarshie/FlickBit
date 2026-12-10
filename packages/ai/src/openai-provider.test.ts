import { describe, expect, it } from 'vitest';
import { OpenAiCompatProvider, providerFromEnv } from './openai-provider';
import { extractHtmlArtifact } from './generator';

/** Build a fake fetch that replays the given chat-completion payloads. */
function fakeFetch(payloads: Array<{ content: string | null; finish_reason?: string }>) {
  let call = 0;
  const calls: unknown[] = [];
  const impl = (async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    const p = payloads[Math.min(call, payloads.length - 1)]!;
    call += 1;
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: p.content }, finish_reason: p.finish_reason ?? 'stop' }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as unknown as typeof fetch;
  return { impl, calls, get count() { return call; } };
}

const base = { baseUrl: 'https://llm.test/v1', apiKey: 'k', model: 'test-model' };

describe('OpenAiCompatProvider', () => {
  it('returns the assistant content', async () => {
    const f = fakeFetch([{ content: 'hello' }]);
    const p = new OpenAiCompatProvider({ ...base, fetchImpl: f.impl });
    await expect(p.generateText('hi')).resolves.toBe('hello');
    expect(f.count).toBe(1);
  });

  it('gives a reasoning model enough output budget and retries when content is null', async () => {
    const f = fakeFetch([{ content: null }, { content: 'second try' }]);
    const p = new OpenAiCompatProvider({ ...base, fetchImpl: f.impl });
    await expect(p.generateText('hi')).resolves.toBe('second try');
    expect(f.count).toBe(2);
    // deepseek-v4.1-flash accepts 384k; the default must not starve it (the old
    // 24k budget truncated a 60 KB game mid-file).
    // 64k per call, and the retry must not shrink it.
    const first = f.calls[0] as { max_tokens: number };
    const second = f.calls[1] as { max_tokens: number };
    expect(first.max_tokens).toBe(64_000);
    expect(second.max_tokens).toBe(64_000);
  });

  it('sends reasoning_effort only when a level was chosen', async () => {
    const f = fakeFetch([{ content: 'a' }, { content: 'b' }]);
    const p = new OpenAiCompatProvider({ ...base, fetchImpl: f.impl });
    await p.generateText('hi');
    await p.generateText('hi', { effort: 'high' });
    const plain = f.calls[0] as Record<string, unknown>;
    const tuned = f.calls[1] as Record<string, unknown>;
    // Unset means the model decides; a stray value is a 400 from the gateway.
    expect('reasoning_effort' in plain).toBe(false);
    expect(tuned.reasoning_effort).toBe('high');
  });

  it('assembles a streamed (SSE) completion', async () => {
    const chunks = [
      'data: {"choices":[{"delta":{"content":"<html>"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"<body>streamed"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"</body></html>"},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const impl = (async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const enc = new TextEncoder();
          for (const c of chunks) controller.enqueue(enc.encode(c));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }) as unknown as typeof fetch;

    const p = new OpenAiCompatProvider({ ...base, fetchImpl: impl });
    await expect(p.generateText('hi')).resolves.toBe('<html><body>streamed</body></html>');
  });

  it('splices continuation chunks when finish_reason is length', async () => {
    const f = fakeFetch([
      { content: '<html><body>part one', finish_reason: 'length' },
      { content: '</body></html>', finish_reason: 'stop' },
    ]);
    const p = new OpenAiCompatProvider({ ...base, fetchImpl: f.impl });
    await expect(p.generateText('make a game')).resolves.toBe('<html><body>part one</body></html>');
    expect(f.count).toBe(2);
    // The continuation request must carry the partial output as assistant turn.
    const msgs = (f.calls[1] as { messages: { role: string }[] }).messages;
    expect(msgs[msgs.length - 2]?.role).toBe('assistant');
  });

  it('throws instead of returning a truncated file', async () => {
    const truncated = { content: '<html><body>x', finish_reason: 'length' };
    const f = fakeFetch([truncated, truncated, truncated, truncated, truncated]);
    const p = new OpenAiCompatProvider({ ...base, fetchImpl: f.impl });
    await expect(p.generateText('make a game')).rejects.toThrow(/truncated/);
  });

  it('surfaces provider errors with status and body', async () => {
    const impl = (async () =>
      new Response('{"error":{"message":"quota exceeded"}}', { status: 429 })) as unknown as typeof fetch;
    const p = new OpenAiCompatProvider({ ...base, fetchImpl: impl });
    await expect(p.generateText('hi')).rejects.toThrow(/429/);
  });

  it('aborts stalled requests with a descriptive idle-timeout error', async () => {
    const impl = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      })) as unknown as typeof fetch;
    const p = new OpenAiCompatProvider({ ...base, timeoutMs: 25, fetchImpl: impl });
    await expect(p.generateText('hi')).rejects.toThrow(/LLM idle timeout after 0s/);
  });

  it('streams tool_calls and reasoning_content cleanly in generateChat and preserves them on assistant history', async () => {
    const calls: unknown[] = [];
    const chunks = [
      'data: {"choices":[{"delta":{"reasoning_content":"check hub "}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"tc1","type":"function","function":{"name":"read_","arguments":"{\\"path\\":"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"file","arguments":"\\"src/main.js\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":50,"completion_tokens":20}}\n\n',
      'data: [DONE]\n\n',
    ];
    const impl = (async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const enc = new TextEncoder();
          for (const c of chunks) controller.enqueue(enc.encode(c));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }) as unknown as typeof fetch;

    const p = new OpenAiCompatProvider({ ...base, fetchImpl: impl });
    const res = await p.generateChat([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'check src/main.js' },
      { role: 'assistant', content: null, reasoning_content: 'prior think', tool_calls: [{ id: 'tc0', type: 'function', function: { name: 'list_files', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'tc0', name: 'list_files', content: '["src/main.js"]' },
    ], {
      tools: [{ type: 'function', function: { name: 'read_file', description: 'Read', parameters: { type: 'object' } } }],
      toolChoice: 'auto',
    });

    expect(res.reasoningContent).toBe('check hub ');
    expect(res.finishReason).toBe('tool_calls');
    expect(res.toolCalls).toEqual([{ id: 'tc1', type: 'function', function: { name: 'read_file', arguments: '{"path":"src/main.js"}' } }]);
    const sent = calls[0] as { messages: Array<{ reasoning_content?: string }>; tools?: unknown[] };
    expect(sent.messages[2]?.reasoning_content).toBe('prior think');
    expect(sent.tools).toHaveLength(1);
  });

  it('reads OpenRouter delta.reasoning and retries generateChat once on empty reasoning-only reply', async () => {
    const reqs: Array<{ max_tokens?: number }> = [];
    let attempt = 0;
    const impl = (async (_url: string, init?: RequestInit) => {
      attempt += 1;
      reqs.push(JSON.parse(String(init?.body)));
      if (attempt === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: '', reasoning: 'exhausted budget thinking' },
                finish_reason: 'length',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: 'fixed',
                reasoning: 'quick check',
                tool_calls: [{ id: 't1', type: 'function', function: { name: 'list_files', arguments: '{}' } }],
              },
              finish_reason: 'tool_calls',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const p = new OpenAiCompatProvider({ ...base, maxTokens: 4096, fetchImpl: impl });
    const res = await p.generateChat([{ role: 'user', content: 'hi' }]);

    expect(attempt).toBe(2);
    expect(reqs[0]?.max_tokens).toBe(4096);
    expect(reqs[1]?.max_tokens).toBe(16384);
    expect(res.reasoningContent).toBe('quick check');
    expect(res.toolCalls).toHaveLength(1);
  });
});

describe('providerFromEnv', () => {
  it('returns null when LLM_* is not configured', () => {
    const saved = { ...process.env };
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_MODEL;
    expect(providerFromEnv()).toBeNull();
    Object.assign(process.env, saved);
  });
});

describe('extractHtmlArtifact', () => {
  it('unwraps a complete ```html fence', () => {
    expect(extractHtmlArtifact('chat\n```html\n<!doctype html><html></html>\n```')).toBe(
      '<!doctype html><html></html>'
    );
  });

  it('handles an unterminated fence (truncated completion)', () => {
    const out = extractHtmlArtifact("Here's the game:\n```html\n<!doctype html><html>");
    expect(out.startsWith('<!doctype html>')).toBe(true);
  });

  it('drops prose before a bare doctype', () => {
    expect(extractHtmlArtifact('Sure! Here you go:\n<!doctype html><html></html>')).toBe(
      '<!doctype html><html></html>'
    );
  });

  it('returns the raw string when no html is present (validation must reject it)', () => {
    expect(extractHtmlArtifact('  no html here  ')).toBe('no html here');
  });
});

import { describe, expect, it } from 'vitest';
import { compactConversation, estimateChatTokens } from './compaction';
import { Trace } from './trace';
import type { ChatTurnMessage } from './types';

describe('compactConversation (250k auto-compaction)', () => {
  it('leaves conversations under threshold untouched', async () => {
    const msgs: ChatTurnMessage[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'build a game' },
      { role: 'assistant', content: 'done' },
    ];
    const res = await compactConversation(msgs, { thresholdTokens: 1000 });
    expect(res.compacted).toBe(false);
    expect(res.messages).toHaveLength(3);
  });

  it('strips stale reasoning and bulky tool payloads first without splitting tool pairs', async () => {
    const trace = new Trace();
    const bigToolOutput = 'line\n'.repeat(800);
    const msgs: ChatTurnMessage[] = [
      { role: 'system', content: 'system prompt' },
      { role: 'user', content: 'create dungeon game' },
      {
        role: 'assistant',
        content: null,
        reasoning_content: 'huge reasoning '.repeat(300),
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"src/world.js"}' } }],
      },
      { role: 'tool', tool_call_id: 'c1', name: 'read_file', content: bigToolOutput },
      // Recent tail (keepRecent: 2 starts right inside this assistant+tool pair unless safeTailStart backs up!)
      {
        role: 'assistant',
        content: null,
        reasoning_content: 'recent thinking kept',
        tool_calls: [{ id: 'c2', type: 'function', function: { name: 'diagnostics', arguments: '{}' } }],
      },
      { role: 'tool', tool_call_id: 'c2', name: 'diagnostics', content: 'ok' },
    ];

    const before = estimateChatTokens(msgs);
    expect(before).toBeGreaterThan(2000);

    const res = await compactConversation(msgs, {
      thresholdTokens: 1500,
      targetTokens: 800,
      keepRecent: 1, // intentionally lands on tool message c2 to verify safeTailStart keeps pair intact
      trace,
    });

    expect(res.compacted).toBe(true);
    expect(res.strippedReasoningTurns).toBe(1);
    expect(res.collapsedToolResults).toBe(1);
    expect(res.tokensAfter).toBeLessThan(before);
    // Recent tail pair remains untouched and paired
    const lastAssistant = res.messages[res.messages.length - 2]!;
    expect(lastAssistant.role).toBe('assistant');
    if (lastAssistant.role === 'assistant') {
      expect(lastAssistant.reasoning_content).toBe('recent thinking kept');
    }
    expect(res.messages.at(-1)?.role).toBe('tool');
    expect(trace.events.some((e) => e.type === 'compaction')).toBe(true);
  });

  it('uses optional summarizer when pass 1 trimming is still above threshold', async () => {
    const msgs: ChatTurnMessage[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'x '.repeat(2000) },
      { role: 'assistant', content: 'y '.repeat(2000) },
      { role: 'user', content: 'z '.repeat(2000) },
      { role: 'assistant', content: 'latest reply' },
    ];
    const res = await compactConversation(msgs, {
      thresholdTokens: 500,
      targetTokens: 200,
      keepRecent: 1,
      summarize: async () => 'User asked for X; assistant implemented initial modules.',
    });
    expect(res.compacted).toBe(true);
    expect(res.summarizedTurns).toBe(3);
    expect(res.messages.some((m) => typeof m.content === 'string' && m.content.includes('initial modules'))).toBe(true);
  });
});

import { estimateTokens } from './context';
import type { Trace } from './trace';
import type { ChatTurnMessage } from './types';

export const DEFAULT_COMPACT_THRESHOLD_TOKENS = 250_000;
export const DEFAULT_COMPACT_TARGET_TOKENS = 140_000;

function messageChars(msg: ChatTurnMessage): number {
  let chars = typeof msg.content === 'string'
    ? msg.content.length
    : msg.content ? JSON.stringify(msg.content).length : 0;
  if (msg.role === 'assistant') {
    if (msg.reasoning_content) chars += msg.reasoning_content.length;
    if (msg.tool_calls?.length) chars += JSON.stringify(msg.tool_calls).length;
  }
  return chars;
}

/** Pessimistic token estimate across multi-turn text, reasoning, and tool calls. */
export function estimateChatTokens(messages: ChatTurnMessage[]): number {
  let totalChars = 0;
  for (const m of messages) totalChars += messageChars(m) + 16;
  return estimateTokens('x'.repeat(totalChars));
}

export type CompactionResult = {
  compacted: boolean;
  messages: ChatTurnMessage[];
  tokensBefore: number;
  tokensAfter: number;
  strippedReasoningTurns: number;
  collapsedToolResults: number;
  summarizedTurns: number;
};

/**
 * Find the earliest index in the tail `[tailStart..end]` such that keeping
 * `[tailStart..end]` never leaves an orphaned `role: 'tool'` message without
 * its preceding `assistant` `tool_calls` message.
 */
function safeTailStart(messages: ChatTurnMessage[], desiredStart: number): number {
  let idx = Math.max(0, Math.min(desiredStart, messages.length));
  while (idx > 0 && messages[idx]?.role === 'tool') idx -= 1;
  return idx;
}

/**
 * Auto-compact a stateful multi-turn thread when it crosses `thresholdTokens`
 * (default 250k). Keeps system instructions and the recent tool/chat tail intact,
 * strips stale `reasoning_content` and verbose tool outputs first, and only then
 * summarizes older turns while relying on `.agent/*` VFS modules for durable state.
 */
export async function compactConversation(
  messages: ChatTurnMessage[],
  opts: {
    thresholdTokens?: number;
    targetTokens?: number;
    keepRecent?: number;
    summarize?: (historyText: string) => Promise<string>;
    trace?: Trace;
  } = {},
): Promise<CompactionResult> {
  const threshold = opts.thresholdTokens ?? DEFAULT_COMPACT_THRESHOLD_TOKENS;
  const target = opts.targetTokens ?? DEFAULT_COMPACT_TARGET_TOKENS;
  const keepRecent = opts.keepRecent ?? 8;
  const tokensBefore = estimateChatTokens(messages);

  if (tokensBefore <= threshold || messages.length <= keepRecent + 1) {
    return {
      compacted: false,
      messages,
      tokensBefore,
      tokensAfter: tokensBefore,
      strippedReasoningTurns: 0,
      collapsedToolResults: 0,
      summarizedTurns: 0,
    };
  }

  const headCount = messages[0]?.role === 'system' ? 1 : 0;
  const tailStart = Math.max(headCount, safeTailStart(messages, messages.length - keepRecent));
  const next: ChatTurnMessage[] = messages.map((m) => ({ ...m }));

  let strippedReasoningTurns = 0;
  let collapsedToolResults = 0;
  let summarizedTurns = 0;

  // Pass 1: strip stale reasoning_content and collapse bulky earlier tool results
  for (let i = headCount; i < tailStart; i += 1) {
    const msg = next[i]!;
    if (msg.role === 'assistant' && msg.reasoning_content) {
      delete msg.reasoning_content;
      strippedReasoningTurns += 1;
    } else if (msg.role === 'tool' && msg.content.length > 350) {
      const label = msg.name ?? 'tool';
      msg.content = `[compacted ${label} output (${msg.content.length} chars); inspect VFS or .agent/* for current state]`;
      collapsedToolResults += 1;
    }
  }

  let tokensAfter = estimateChatTokens(next);

  // Pass 2: if still above target/threshold, collapse the middle slice into one recap turn
  if (tokensAfter > threshold && tailStart > headCount + 1) {
    const middle = next.slice(headCount, tailStart);
    summarizedTurns = middle.length;
    const digest = middle
      .map((m) => {
        const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '');
        if (m.role === 'assistant' && m.tool_calls?.length) {
          return `assistant: calls [${m.tool_calls.map((t) => t.function.name).join(', ')}] ${text.slice(0, 200)}`;
        }
        return `${m.role}${m.role === 'tool' && m.name ? `(${m.name})` : ''}: ${text.slice(0, 320)}`;
      })
      .join('\n')
      .slice(0, 30_000);

    let summaryText = digest;
    if (opts.summarize) {
      try {
        const generated = await opts.summarize(digest);
        if (generated.trim().length > 0) summaryText = generated.trim();
      } catch {
        /* fallback to truncated deterministic digest */
      }
    } else if (estimateTokens(digest) > Math.max(2_000, Math.floor(target / 4))) {
      summaryText = digest.slice(0, Math.max(4_000, target));
    }

    const summaryMsg: ChatTurnMessage = {
      role: 'user',
      content: `[Compacted summary of ${summarizedTurns} earlier turn(s) — active code & plans remain in VFS/.agent/*]:\n${summaryText}`,
    };
    const rebuilt = [...next.slice(0, headCount), summaryMsg, ...next.slice(tailStart)];
    tokensAfter = estimateChatTokens(rebuilt);
    opts.trace?.compaction({
      tokensBefore,
      tokensAfter,
      messagesBefore: messages.length,
      messagesAfter: rebuilt.length,
      strippedReasoningTurns,
      collapsedToolResults,
      summarizedTurns,
      summaryChars: summaryText.length,
    });
    return {
      compacted: true,
      messages: rebuilt,
      tokensBefore,
      tokensAfter,
      strippedReasoningTurns,
      collapsedToolResults,
      summarizedTurns,
    };
  }

  opts.trace?.compaction({
    tokensBefore,
    tokensAfter,
    messagesBefore: messages.length,
    messagesAfter: next.length,
    strippedReasoningTurns,
    collapsedToolResults,
    summarizedTurns,
  });

  return {
    compacted: true,
    messages: next,
    tokensBefore,
    tokensAfter,
    strippedReasoningTurns,
    collapsedToolResults,
    summarizedTurns,
  };
}

import type {
  AiCallMeta,
  AiProvider,
  ChatCompletionResult,
  ChatToolCall,
  ChatToolDefinition,
  ChatTurnMessage,
} from './types';

/**
 * OpenAI-compatible chat-completions provider.
 *
 * Works with any `/chat/completions` endpoint: Command Code (`LLM_BASE_URL`),
 * OpenAI, OpenRouter, vLLM, LM Studio, ... Configure with:
 *   LLM_BASE_URL   e.g. https://api.commandcode.ai/provider/v1  (no trailing /)
 *   LLM_API_KEY    bearer token
 *   LLM_MODEL      e.g. deepseek/deepseek-v4.1-flash
 *
 * Reasoning models (deepseek, qwen, o1-style) return their chain-of-thought in
 * `reasoning_content` and the answer in `content`; `content` can be null when
 * `max_tokens` is exhausted by reasoning, so we retry once with a bigger budget
 * and surface a clear error rather than returning an empty game.
 *
 * Long artifacts (a 20 KB game file) can hit the completion budget mid-file.
 * When that happens (`finish_reason: "length"`) we ask the model to continue
 * exactly where it stopped and splice the parts, instead of publishing a
 * half-written file.
 */

export type OpenAiCompatOptions = {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Default completion budget per call. */
  maxTokens?: number;
  timeoutMs?: number;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
};

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string | ContentPart[];
};

type ChatResponse = {
  choices?: {
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: Array<{
        id?: string;
        type?: 'function';
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; code?: string };
};

export class OpenAiCompatProvider implements AiProvider {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  readonly model: string;
  private readonly maxTokens: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: OpenAiCompatOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.apiKey = opts.apiKey;
    this.model = opts.model;
    // deepseek-v4.1-flash accepts up to 384k output tokens; a full game plus six
    // repairs needs far more than the old 24k, and truncation mid-file loses the
    // whole build. 128k leaves headroom without inviting a 10-minute completion on
    // every small repair (repairs pass their own, smaller budget).
    // 64k output per call. Large enough for a 200 KB artifact in one completion, and the
    // continuation loop below splices a second window on when a file runs longer.
    this.maxTokens = opts.maxTokens ?? 64_000;
    // Idle timeout between streamed chunks (and time-to-first-byte while a reasoning
    // model thinks). Aligned with the 900s per-call stage budget.
    this.timeoutMs = opts.timeoutMs ?? 900_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async generateText(
    prompt: string,
    options: {
      systemPrompt?: string;
      temperature?: number;
      images?: string[];
      signal?: AbortSignal;
      effort?: 'low' | 'medium' | 'high';
      onUsage?: (usage: { prompt: number; completion: number }) => void;
      onMeta?: (meta: AiCallMeta) => void;
    } = {}
  ): Promise<string> {
    const messages: ChatMessage[] = [];
    if (options.systemPrompt) messages.push({ role: 'system', content: options.systemPrompt });
    // Vision-capable endpoints accept the OpenAI content-parts shape; text-only
    // gateways reject it, so images are only sent when the caller enabled them.
    const images = options.images?.filter(Boolean) ?? [];
    if (images.length > 0) {
      messages.push({
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          ...images.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
        ],
      });
    } else {
      messages.push({ role: 'user', content: prompt });
    }

    let continuations = 0;
    let firstTtftMs: number | undefined;
    let combinedReasoning = '';
    const recordAttemptMeta = (res: { finishReason: string; reasoning?: string; ttftMs?: number }) => {
      if (firstTtftMs === undefined && res.ttftMs !== undefined) firstTtftMs = res.ttftMs;
      if (res.reasoning) combinedReasoning += (combinedReasoning ? '\n---\n' : '') + res.reasoning;
      options.onMeta?.({
        ...(firstTtftMs !== undefined ? { ttftMs: firstTtftMs } : {}),
        finishReason: res.finishReason,
        continuations,
        ...(combinedReasoning ? { reasoning: combinedReasoning } : {}),
      });
    };

    let result = await this.complete(messages, options.temperature, this.maxTokens, options.signal, options.effort, options.onUsage);
    recordAttemptMeta(result);
    if (result.content.trim().length === 0) {
      // Reasoning models can spend the whole budget thinking. Retry once bigger.
      result = await this.complete(messages, options.temperature, this.maxTokens, options.signal, options.effort, options.onUsage);
      recordAttemptMeta(result);
    }
    if (result.content.trim().length === 0) {
      throw new Error(
        `LLM returned empty content (model=${this.model}). ` +
          'The model may have spent the whole budget on reasoning output.'
      );
    }

    // Truncated mid-file: ask for the continuation and splice it on.
    let full = result.content;
    const looksComplete = () => /<\/html>\s*$/i.test(full.trim());
    for (let i = 0; i < 4 && result.finishReason === 'length' && !looksComplete(); i += 1) {
      continuations += 1;
      const continuation = await this.complete(
        [
          ...messages,
          { role: 'assistant', content: full },
          {
            role: 'user',
            content:
              'The file above was cut off. Continue EXACTLY where it stopped, from the next character on. ' +
              'Output only the remaining raw text (no fences, no commentary, do not repeat anything already written).',
          },
        ],
        options.temperature,
        this.maxTokens,
        options.signal,
        options.effort,
        options.onUsage
      );
      recordAttemptMeta(continuation);
      if (continuation.content.trim().length === 0) break;
      full += continuation.content;
      result = continuation;
      if (continuation.finishReason === 'stop') break;
    }

    // Accept a document that closes properly even if the model was still
    // nominally "writing" when the budget ran out. The validator has the final
    // say; only a genuinely unterminated artifact is fatal.
    if (result.finishReason === 'length' && !looksComplete()) {
      throw new Error(
        `LLM output still truncated after continuations (model=${this.model}). ` +
          'The requested artifact is too large for one completion; lower the scope or raise max_tokens.'
      );
    }
    return full;
  }

  async generateChat(
    messages: ChatTurnMessage[],
    options: {
      tools?: ChatToolDefinition[];
      toolChoice?: 'auto' | 'none';
      temperature?: number;
      maxTokens?: number;
      signal?: AbortSignal;
      effort?: 'low' | 'medium' | 'high';
      onUsage?: (usage: { prompt: number; completion: number }) => void;
      onMeta?: (meta: AiCallMeta) => void;
    } = {},
  ): Promise<ChatCompletionResult> {
    const payloadMessages = messages.map((m) => {
      if (m.role === 'assistant') {
        return {
          role: 'assistant' as const,
          content: m.content,
          ...(m.reasoning_content !== undefined ? { reasoning_content: m.reasoning_content } : {}),
          ...(m.tool_calls && m.tool_calls.length > 0 ? { tool_calls: m.tool_calls } : {}),
        };
      }
      if (m.role === 'tool') {
        return {
          role: 'tool' as const,
          tool_call_id: m.tool_call_id,
          ...(m.name ? { name: m.name } : {}),
          content: m.content,
        };
      }
      return { role: m.role, content: m.content };
    });

    const baseMaxTokens = options.maxTokens ?? this.maxTokens;
    let result!: { content: string; toolCalls: ChatToolCall[]; finishReason: string; reasoning?: string; ttftMs?: number };
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const budget =
        attempt === 1
          ? baseMaxTokens
          : result.finishReason === 'length'
            ? Math.max(baseMaxTokens, 16_384)
            : baseMaxTokens;
      result = await this.complete(
        payloadMessages as ChatMessage[],
        options.temperature,
        budget,
        options.signal,
        options.effort,
        options.onUsage,
        options.tools,
        options.toolChoice,
      );
      if (result.content.trim().length > 0 || result.toolCalls.length > 0) break;
      options.signal?.throwIfAborted();
    }

    const estPromptTokens = Math.ceil(JSON.stringify(payloadMessages).length / 3.5);
    options.onMeta?.({
      ...(result.ttftMs !== undefined ? { ttftMs: result.ttftMs } : {}),
      finishReason: result.finishReason,
      ...(result.reasoning ? { reasoning: result.reasoning } : {}),
      toolCallsCount: result.toolCalls.length,
      messagesCount: payloadMessages.length,
      estimatedPromptTokens: estPromptTokens,
    });

    return {
      content: result.content,
      ...(result.reasoning ? { reasoningContent: result.reasoning } : {}),
      toolCalls: result.toolCalls,
      finishReason: result.finishReason,
      ...(result.ttftMs !== undefined ? { ttftMs: result.ttftMs } : {}),
    };
  }

  private async complete(
    messages: ChatMessage[],
    temperature: number | undefined,
    maxTokens: number,
    signal?: AbortSignal,
    effort?: 'low' | 'medium' | 'high',
    onUsage?: (usage: { prompt: number; completion: number }) => void,
    tools?: ChatToolDefinition[],
    toolChoice?: 'auto' | 'none',
  ): Promise<{ content: string; toolCalls: ChatToolCall[]; finishReason: string; reasoning?: string; ttftMs?: number }> {
    const startedAt = Date.now();
    let ttftMs: number | undefined;
    const controller = new AbortController();
    // A caller's abort (the studio's Stop, or a browser that went away) ends the request
    // now instead of when the model finishes talking.
    const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    requestSignal.throwIfAborted();
    // Idle timeout: a long artifact or reasoning pause can take minutes, but a
    // genuinely stalled socket should still abort cleanly with a clear reason.
    const abortIdle = () =>
      controller.abort(new Error(`LLM idle timeout after ${Math.round(this.timeoutMs / 1000)}s (model=${this.model}).`));
    let timer = setTimeout(abortIdle, this.timeoutMs);
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(abortIdle, this.timeoutMs);
    };

    try {
      const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + this.apiKey,
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          max_tokens: maxTokens,
          stream: true,
          stream_options: { include_usage: true },
          ...(temperature === undefined ? {} : { temperature }),
          ...(tools && tools.length > 0 ? { tools } : {}),
          ...(tools && tools.length > 0 && toolChoice ? { tool_choice: toolChoice } : {}),
          // Verified against the gateway for both studio models: an unknown value is a
          // 400, so this is only ever sent when the caller chose a level.
          ...(effort === undefined ? {} : { reasoning_effort: effort }),
        }),
        signal: requestSignal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`LLM request failed (${res.status}): ${text.slice(0, 400)}`);
      }

      const contentType = res.headers?.get?.('content-type') ?? '';
      const isStream = Boolean(res.body) && /event-stream|octet-stream|text\/plain/i.test(contentType || 'event-stream');

      if (!isStream) {
        const text = await res.text();
        return parseChatResponse(text);
      }

      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let content = '';
      let reasoning = '';
      let finishReason = 'stop';
      let sawEvent = false;
      const toolMap = new Map<number, { id: string; name: string; arguments: string }>();

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (ttftMs === undefined) ttftMs = Date.now() - startedAt;
        bump();
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          sawEvent = true;
          let chunk: StreamChunk;
          try {
            chunk = JSON.parse(payload) as StreamChunk;
          } catch {
            continue;
          }
          if (chunk.error?.message) throw new Error(`LLM error: ${chunk.error.message}`);
          if (chunk.usage && onUsage) {
            onUsage({
              prompt: Number(chunk.usage.prompt_tokens ?? 0),
              completion: Number(chunk.usage.completion_tokens ?? 0),
            });
          }
          const choice = chunk.choices?.[0];
          const delta = choice?.delta?.content;
          const rDelta = choice?.delta?.reasoning_content ?? choice?.delta?.reasoning;
          if (delta) content += delta;
          if (rDelta) reasoning += rDelta;
          for (const tc of choice?.delta?.tool_calls ?? []) {
            const idx = tc.index ?? 0;
            const cur = toolMap.get(idx) ?? { id: tc.id || `call_${idx}`, name: '', arguments: '' };
            if (tc.id) cur.id = tc.id;
            if (tc.function?.name) cur.name += tc.function.name;
            if (tc.function?.arguments) cur.arguments += tc.function.arguments;
            toolMap.set(idx, cur);
          }
          if (choice?.finish_reason) finishReason = choice.finish_reason;
        }
      }

      // Some gateways answer a `stream: true` request with a single JSON body.
      if (!sawEvent) {
        const trimmed = buffer.trim() || content.trim();
        if (trimmed.startsWith('{')) {
          const parsed = parseChatResponse(trimmed, onUsage);
          return { ...parsed, ttftMs: ttftMs ?? Date.now() - startedAt };
        }
      }

      const toolCalls: ChatToolCall[] = [...toolMap.entries()]
        .sort((a, b) => a[0] - b[0])
        .filter(([, v]) => v.name.length > 0)
        .map(([, v]) => ({
          id: v.id,
          type: 'function' as const,
          function: { name: v.name, arguments: v.arguments || '{}' },
        }));

      return {
        content,
        toolCalls,
        finishReason,
        ...(reasoning ? { reasoning } : {}),
        ...(ttftMs !== undefined ? { ttftMs } : {}),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

type StreamChunk = {
  choices?: {
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        type?: 'function';
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
};

/** Parse a non-streamed chat-completions body. */
function parseChatResponse(
  text: string,
  onUsage?: (usage: { prompt: number; completion: number }) => void,
): { content: string; toolCalls: ChatToolCall[]; finishReason: string; reasoning?: string } {
  let json: ChatResponse;
  try {
    json = JSON.parse(text) as ChatResponse;
  } catch {
    throw new Error(`LLM returned non-JSON response: ${text.slice(0, 300)}`);
  }
  if (json.error?.message) throw new Error(`LLM error: ${json.error.message}`);
  if (json.usage && onUsage) {
    onUsage({
      prompt: Number(json.usage.prompt_tokens ?? 0),
      completion: Number(json.usage.completion_tokens ?? 0),
    });
  }
  const choice = json.choices?.[0];
  const reasoning = choice?.message?.reasoning_content ?? choice?.message?.reasoning ?? undefined;
  const toolCalls: ChatToolCall[] = (choice?.message?.tool_calls ?? [])
    .filter((tc) => Boolean(tc.function?.name))
    .map((tc, i) => ({
      id: tc.id || `call_${i}`,
      type: 'function' as const,
      function: {
        name: tc.function!.name!,
        arguments: tc.function?.arguments ?? '{}',
      },
    }));
  return {
    content: choice?.message?.content ?? '',
    toolCalls,
    finishReason: choice?.finish_reason ?? 'stop',
    ...(reasoning ? { reasoning } : {}),
  };
}

/** Build a provider from LLM_* env vars, or null when they are not configured. */
export function providerFromEnv(): AiProvider | null {
  const baseUrl = process.env.LLM_BASE_URL;
  const apiKey = process.env.LLM_API_KEY;
  const model = process.env.LLM_MODEL;
  if (!baseUrl || !apiKey || !model) return null;
  return new OpenAiCompatProvider({ baseUrl, apiKey, model });
}

/**
 * The same credentials, a different model.
 *
 * The studio lets the creator pick, so the model is a request parameter — but only from the
 * caller's allow-list. This function does not validate: the route does, against the config.
 */
export function providerForModel(model: string): AiProvider | null {
  const baseUrl = process.env.LLM_BASE_URL;
  const apiKey = process.env.LLM_API_KEY;
  if (!baseUrl || !apiKey || !model) return null;
  return new OpenAiCompatProvider({ baseUrl, apiKey, model });
}

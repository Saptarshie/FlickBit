/**
 * Traces: what actually happened, in order, for one build.
 *
 * Every stage, every model call (prompt in, text out, tokens, latency, model, effort), every
 * gate verdict and every repair reason. Written as JSONL while the build runs, so a crashed
 * or cancelled generation still leaves a readable record — which is exactly when you need
 * one. Kept out of the database on purpose: a trace is megabytes of prompt text, and it is
 * read by a person or a script, not joined against.
 */
import { createHash } from 'node:crypto';
import type { AiProvider } from './types';

export type TraceEvent = {
  at: string;
  type: string;
  elapsedMs: number;
  [key: string]: unknown;
};

export type TraceOptions = {
  id?: string;
  /** Receives one JSON line per event as it happens. */
  sink?: (line: string) => void;
  /** Full prompt/response text is kept by default; this bounds a pathological call. */
  maxTextChars?: number;
};

const sha = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

export class Trace {
  readonly id: string;
  readonly events: TraceEvent[] = [];
  private readonly startedAt = Date.now();
  private readonly sink?: (line: string) => void;
  private readonly maxTextChars: number;

  constructor(options: TraceOptions = {}) {
    this.id = options.id ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.sink = options.sink;
    this.maxTextChars = options.maxTextChars ?? 400_000;
  }

  add(type: string, data: Record<string, unknown> = {}): void {
    const event: TraceEvent = {
      at: new Date().toISOString(),
      type,
      elapsedMs: Date.now() - this.startedAt,
      ...data,
    };
    this.events.push(event);
    try {
      this.sink?.(JSON.stringify(event));
    } catch {
      /* a broken sink must never break a build */
    }
  }

  private clip(text: string): { text: string; chars: number; sha: string; truncated?: boolean } {
    const chars = text.length;
    const truncated = chars > this.maxTextChars;
    return {
      text: truncated ? text.slice(0, this.maxTextChars) : text,
      chars,
      sha: sha(text),
      ...(truncated ? { truncated } : {}),
    };
  }

  /** Record a model call with its full input and output. */
  llmCall(args: {
    stage: string;
    model?: string;
    effort?: string;
    systemPrompt?: string;
    prompt: string;
    response?: string;
    error?: string;
    latencyMs: number;
    usage?: { prompt: number; completion: number };
  }): void {
    this.add('llm', {
      stage: args.stage,
      model: args.model,
      effort: args.effort,
      latencyMs: args.latencyMs,
      ok: args.error === undefined,
      ...(args.error === undefined ? {} : { error: args.error.slice(0, 2000) }),
      ...(args.usage ? { tokensIn: args.usage.prompt, tokensOut: args.usage.completion } : {}),
      system: args.systemPrompt === undefined ? undefined : this.clip(args.systemPrompt),
      prompt: this.clip(args.prompt),
      response: args.response === undefined ? undefined : this.clip(args.response),
    });
  }

  toJSONL(): string {
    return this.events.map((e) => JSON.stringify(e)).join('\n') + '\n';
  }
}

/**
 * A provider that records itself.
 *
 * Total token counts come from the gateway (stream_options.include_usage): they are the only
 * honest measure of what a build cost, and guessing from characters is off by a third.
 */
export function tracedProvider(
  provider: AiProvider,
  trace: Trace,
  defaults: { model?: string; effort?: string } = {},
): AiProvider & { lastUsage?: { prompt: number; completion: number } } {
  const self = {
    lastUsage: undefined as { prompt: number; completion: number } | undefined,
    async generateText(prompt: string, options: Parameters<AiProvider['generateText']>[1] = {}) {
      const started = Date.now();
      let usage: { prompt: number; completion: number } | undefined;
      try {
        const response = await provider.generateText(prompt, {
          ...options,
          onUsage: (u) => {
            usage = u;
            self.lastUsage = u;
          },
        });
        trace.llmCall({
          stage: String((options as { stage?: string }).stage ?? 'call'),
          model: defaults.model,
          effort: options.effort ?? defaults.effort,
          systemPrompt: options.systemPrompt,
          prompt,
          response,
          latencyMs: Date.now() - started,
          usage,
        });
        return response;
      } catch (err) {
        trace.llmCall({
          stage: String((options as { stage?: string }).stage ?? 'call'),
          model: defaults.model,
          effort: options.effort ?? defaults.effort,
          systemPrompt: options.systemPrompt,
          prompt,
          error: err instanceof Error ? err.message : String(err),
          latencyMs: Date.now() - started,
          usage,
        });
        throw err;
      }
    },
  };
  return self;
}

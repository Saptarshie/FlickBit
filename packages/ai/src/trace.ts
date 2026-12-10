/**
 * Traces: what actually happened, in order, for one build.
 *
 * Schema v2 adds dense telemetry for reasoning traces, tool calls, virtual-workspace
 * diffs, TypeScript/JS LSP diagnostics, bundles, context compactions, subagents,
 * checklist state changes, and end-of-run summaries so any failure can be pinpointed.
 * Written as streaming JSONL while the build runs.
 */
import { createHash } from 'node:crypto';
import type { AiCallMeta, AiProvider, ChatTurnMessage } from './types';

export const TRACE_SCHEMA_VERSION = 2;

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
  readonly schemaVersion = TRACE_SCHEMA_VERSION;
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

  /** Record a model call with its full input, output, reasoning, and transport metrics. */
  llmCall(args: {
    callId?: string;
    stage: string;
    role?: string;
    model?: string;
    effort?: string;
    systemPrompt?: string;
    prompt: string;
    response?: string;
    error?: string;
    latencyMs: number;
    usage?: { prompt: number; completion: number };
    meta?: AiCallMeta;
  }): void {
    const meta = args.meta;
    const reasoning = meta?.reasoning;
    this.add('llm', {
      ...(args.callId ? { callId: args.callId } : {}),
      stage: args.stage,
      ...(args.role ? { role: args.role } : {}),
      model: args.model,
      effort: args.effort,
      latencyMs: args.latencyMs,
      ...(meta?.ttftMs !== undefined ? { ttftMs: meta.ttftMs } : {}),
      ...(meta?.finishReason ? { finishReason: meta.finishReason } : {}),
      ...(meta?.continuations ? { continuations: meta.continuations } : {}),
      ...(meta?.toolCallsCount !== undefined ? { toolCallsCount: meta.toolCallsCount } : {}),
      ...(meta?.messagesCount !== undefined ? { messagesCount: meta.messagesCount } : {}),
      ...(meta?.estimatedPromptTokens !== undefined ? { estimatedPromptTokens: meta.estimatedPromptTokens } : {}),
      ok: args.error === undefined,
      ...(args.error === undefined ? {} : { error: args.error.slice(0, 2000) }),
      ...(args.usage ? { tokensIn: args.usage.prompt, tokensOut: args.usage.completion } : {}),
      ...(reasoning ? { reasoning: this.clip(reasoning), reasoningTokensEst: Math.ceil(reasoning.length / 3.5) } : {}),
      system: args.systemPrompt === undefined ? undefined : this.clip(args.systemPrompt),
      prompt: this.clip(args.prompt),
      response: args.response === undefined ? undefined : this.clip(args.response),
    });
  }

  skillLoaded(args: { stage: string; skills: string[]; chars: number }): void {
    this.add('skill_loaded', { ...args, tokensEst: Math.ceil(args.chars / 3.5) });
  }

  toolCall(args: { callId: string; turn: number; step: number; tool: string; argsSummary?: Record<string, unknown> }): void {
    this.add('tool_call', args);
  }

  toolResult(args: {
    callId: string;
    turn: number;
    step: number;
    tool: string;
    ok: boolean;
    durationMs: number;
    resultChars?: number;
    resultPreview?: string;
    error?: string;
  }): void {
    this.add('tool_result', {
      ...args,
      ...(args.resultPreview ? { resultPreview: args.resultPreview.slice(0, 4000) } : {}),
      ...(args.error ? { error: args.error.slice(0, 2000) } : {}),
    });
  }

  vfsMutation(args: {
    path: string;
    op: 'write' | 'patch' | 'delete';
    bytesBefore: number;
    bytesAfter: number;
    linesBefore: number;
    linesAfter: number;
    shaBefore?: string;
    shaAfter?: string;
    note?: string;
  }): void {
    this.add('vfs_mutation', args);
  }

  lspDiagnostics(args: {
    durationMs: number;
    filesChecked: number;
    errorCount: number;
    warningCount: number;
    diagnostics: Array<{ file: string; line: number; col: number; code: number; severity: string; message: string }>;
  }): void {
    this.add('lsp_diagnostics', {
      ...args,
      diagnostics: args.diagnostics.slice(0, 50),
    });
  }

  bundleBuild(args: {
    ok: boolean;
    durationMs: number;
    entry: string;
    bundleBytes: number;
    htmlBytes: number;
    sourceMapEntries: number;
    errors: string[];
    warnings?: string[];
  }): void {
    this.add('bundle_build', args);
  }

  checklistUpdate(args: {
    id: string;
    fromStatus?: string;
    toStatus: string;
    targetModule?: string;
    evidence?: string;
    by: 'elephant' | 'goldfish' | 'system';
  }): void {
    this.add('checklist_update', args);
  }

  compaction(args: {
    tokensBefore: number;
    tokensAfter: number;
    messagesBefore: number;
    messagesAfter: number;
    strippedReasoningTurns: number;
    collapsedToolResults: number;
    summarizedTurns: number;
    summaryChars?: number;
  }): void {
    this.add('compaction', args);
  }

  goldfishAudit(args: {
    kind: 'spec' | 'code' | 'visual';
    verdict: string;
    criticalCount: number;
    majorCount: number;
    minorCount: number;
    driftItems?: string[];
    issues?: unknown[];
  }): void {
    this.add('egm_goldfish_audit', args);
  }

  subagentSpawn(args: {
    subagentId: string;
    role: string;
    ownedFiles: string[];
    checklistIds: string[];
    skills: string[];
    isolatedContext: boolean;
  }): void {
    this.add('subagent_spawn', args);
  }

  subagentResult(args: {
    subagentId: string;
    role: string;
    ok: boolean;
    durationMs: number;
    tokensIn?: number;
    tokensOut?: number;
    filesWritten: string[];
    error?: string;
  }): void {
    this.add('subagent_result', {
      ...args,
      ...(args.error ? { error: args.error.slice(0, 2000) } : {}),
    });
  }

  assetQuery(args: { tool: string; query?: string; category?: string; resultsCount: number; selectedFiles?: string[] }): void {
    this.add('asset_query', args);
  }

  /** Emit a dense rollup summary at the end of a session or build turn. */
  summary(args: {
    outcome: 'succeeded' | 'failed' | 'canceled';
    stage: string;
    failureCategory?: string;
    unresolvedChecklistIds?: string[];
    stageTimingsMs?: Record<string, number>;
    extra?: Record<string, unknown>;
  }): void {
    let totalLlmCalls = 0;
    let failedLlmCalls = 0;
    let totalToolCalls = 0;
    let failedToolCalls = 0;
    let totalTokensIn = 0;
    let totalTokensOut = 0;
    let totalLlmLatencyMs = 0;
    let compactionCount = 0;
    let lspErrors = 0;
    for (const e of this.events) {
      if (e.type === 'llm') {
        totalLlmCalls += 1;
        if (e.ok === false) failedLlmCalls += 1;
        if (typeof e.tokensIn === 'number') totalTokensIn += e.tokensIn;
        if (typeof e.tokensOut === 'number') totalTokensOut += e.tokensOut;
        if (typeof e.latencyMs === 'number') totalLlmLatencyMs += e.latencyMs;
      } else if (e.type === 'tool_result') {
        totalToolCalls += 1;
        if (e.ok === false) failedToolCalls += 1;
      } else if (e.type === 'compaction') {
        compactionCount += 1;
      } else if (e.type === 'lsp_diagnostics' && typeof e.errorCount === 'number') {
        lspErrors += e.errorCount;
      }
    }
    this.add('trace_summary', {
      schemaVersion: this.schemaVersion,
      outcome: args.outcome,
      finalStage: args.stage,
      totalElapsedMs: Date.now() - this.startedAt,
      totalEvents: this.events.length + 1,
      totalLlmCalls,
      failedLlmCalls,
      totalLlmLatencyMs,
      totalToolCalls,
      failedToolCalls,
      totalTokensIn,
      totalTokensOut,
      compactionCount,
      lspErrorsObserved: lspErrors,
      ...(args.failureCategory ? { failureCategory: args.failureCategory } : {}),
      ...(args.unresolvedChecklistIds?.length ? { unresolvedChecklistIds: args.unresolvedChecklistIds } : {}),
      ...(args.stageTimingsMs ? { stageTimingsMs: args.stageTimingsMs } : {}),
      ...(args.extra ?? {}),
    });
  }

  toJSONL(): string {
    return this.events.map((e) => JSON.stringify(e)).join('\n') + '\n';
  }
}

/** Infer a coarse failure bucket from an error message for trace_summary analytics. */
export function classifyFailureCategory(message: string): string {
  const m = message.toLowerCase();
  if (/aborted|cancelled|canceled/.test(m)) return 'cancelled';
  if (/timed out|timeout|unavailable/.test(m)) return 'timeout';
  if (/quality review/.test(m)) return 'quality_drift';
  if (/smoke|fps|blank screen|interactive|replayed input/.test(m)) return 'smoke';
  if (/playtest/.test(m)) return 'playtest';
  if (/local patch|syntax|referenceerror|typeerror/.test(m)) return 'syntax';
  if (/llm|gateway|empty content|truncated|400|401|429|502|503/.test(m)) return 'provider';
  return 'other';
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
  let seq = 0;
  const self = {
    lastUsage: undefined as { prompt: number; completion: number } | undefined,
    async generateText(prompt: string, options: Parameters<AiProvider['generateText']>[1] = {}) {
      seq += 1;
      const callId = `llm-${seq}`;
      const started = Date.now();
      let usage: { prompt: number; completion: number } | undefined;
      let meta: AiCallMeta | undefined;
      try {
        const response = await provider.generateText(prompt, {
          ...options,
          onUsage: (u) => {
            usage = u;
            self.lastUsage = u;
          },
          onMeta: (m) => {
            meta = { ...meta, ...m };
            options.onMeta?.(m);
          },
        });
        trace.llmCall({
          callId,
          stage: String(options.stage ?? 'call'),
          role: options.role,
          model: defaults.model,
          effort: options.effort ?? defaults.effort,
          systemPrompt: options.systemPrompt,
          prompt,
          response,
          latencyMs: Date.now() - started,
          usage,
          meta,
        });
        return response;
      } catch (err) {
        trace.llmCall({
          callId,
          stage: String(options.stage ?? 'call'),
          role: options.role,
          model: defaults.model,
          effort: options.effort ?? defaults.effort,
          systemPrompt: options.systemPrompt,
          prompt,
          error: err instanceof Error ? err.message : String(err),
          latencyMs: Date.now() - started,
          usage,
          meta,
        });
        throw err;
      }
    },
    ...(provider.generateChat
      ? {
          async generateChat(
            messages: ChatTurnMessage[],
            options: Parameters<NonNullable<AiProvider['generateChat']>>[1] = {},
          ) {
            seq += 1;
            const callId = `chat-${seq}`;
            const started = Date.now();
            let usage: { prompt: number; completion: number } | undefined;
            let meta: AiCallMeta | undefined;
            const sysMsg = messages.find((m) => m.role === 'system');
            const systemPrompt = typeof sysMsg?.content === 'string' ? sysMsg.content : undefined;
            const lastNonSys = [...messages].reverse().find((m) => m.role !== 'system');
            const promptPreview = lastNonSys
              ? typeof lastNonSys.content === 'string'
                ? lastNonSys.content
                : JSON.stringify(lastNonSys.content ?? '')
              : '';
            try {
              const res = await provider.generateChat!(messages, {
                ...options,
                onUsage: (u) => {
                  usage = u;
                  self.lastUsage = u;
                  options.onUsage?.(u);
                },
                onMeta: (m) => {
                  meta = { ...meta, ...m };
                  options.onMeta?.(m);
                },
              });
              trace.llmCall({
                callId,
                stage: String(options.stage ?? 'react'),
                role: options.role ?? 'elephant',
                model: defaults.model,
                effort: options.effort ?? defaults.effort,
                systemPrompt,
                prompt: promptPreview,
                response: res.toolCalls.length > 0
                  ? `${res.content}\n[toolCalls: ${res.toolCalls.map((t) => `${t.function.name}(${t.function.arguments})`).join(', ')}]`
                  : res.content,
                latencyMs: Date.now() - started,
                usage,
                meta: {
                  ...meta,
                  toolCallsCount: res.toolCalls.length,
                  messagesCount: messages.length,
                },
              });
              return res;
            } catch (err) {
              trace.llmCall({
                callId,
                stage: String(options.stage ?? 'react'),
                role: options.role ?? 'elephant',
                model: defaults.model,
                effort: options.effort ?? defaults.effort,
                systemPrompt,
                prompt: promptPreview,
                error: err instanceof Error ? err.message : String(err),
                latencyMs: Date.now() - started,
                usage,
                meta,
              });
              throw err;
            }
          },
        }
      : {}),
  };
  return self;
}

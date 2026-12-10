import type { ValidationResult } from '@playloop/gamekit';
import type { VisualReview } from './visual';

export type SmokeSummary = {
  pass: boolean;
  fps: number;
  blankScreen: boolean;
  interactive: boolean;
  consoleErrors: string[];
  uncaught: string[];
};

export type ReviewIssue = {
  severity: 'critical' | 'major' | 'minor';
  issue: string;
  fix: string;
};

export type ReviewReport = {
  available?: false;
  verdict: 'ship' | 'revise';
  issues: ReviewIssue[];
  summary: string;
};

/** Output of the art-director stage: the brief the coder builds to. */
export type GameDesign = {
  visualIdentity: string;
  palette: string[];
  hud: string[];
  assetPlan: string[];
  juice: { small: string; medium: string; large: string };
  difficulty: string;
  performanceNotes: string[];
  failureModes: string[];
};

export type PipelineStage =
  | 'idle'
  | 'spec'
  | 'design'
  | 'generating'
  | 'validating'
  | 'repairing'
  | 'testing'
  | 'playtesting'
  | 'visual'
  | 'reviewing'
  | 'metadata'
  | 'done'
  | 'failed';

export type GameSpec = {
  title: string;
  /**
   * Engine the planner asked for. Absent means `micro` (gameplay only, no
   * engine download); `phaser4` is for games that need real physics, tweens,
   * tilemaps or thousands of entities.
   */
  runtime?: string;
  /** One line from the planner explaining the choice (shown in the studio). */
  runtimeReason?: string;
  /** Procedural art/audio when explicitly required by the creator. */
  assetMode?: 'procedural' | 'catalogue';
  buildScope?: 'small' | 'standard';
  concept: string;
  genre: string;
  templateId: string;
  coreMechanic: string;
  controls: string;
  palette: string[];
  winCondition?: string;
  loseCondition: string;
  audioNotes?: string;
};

/**
 * Structural subset of gamekit's PlaytestReport, so this package stays free of
 * a Playwright dependency.
 */
export type PlaytestSummary = {
  pass: boolean;
  ready: boolean;
  changes: number;
  taps: number;
  scoreStart: number | null;
  scoreEnd: number | null;
  finalScore: number | null;
  scoreMoved: boolean;
  progress: boolean;
  gameOverSeen: boolean;
  restartWorked: boolean | null;
  errors: string[];
  defects: string[];
  durationMs: number;
};

export type GameMetadata = {
  title: string;
  description: string;
  tags: string[];
  controls: string;
  orientation: 'portrait' | 'landscape' | 'any';
};

export type GenerationProgress = {
  stage: PipelineStage;
  message: string;
  progressPercent: number;
  error?: string;
};

export type ProgressCallback = (progress: GenerationProgress) => void;

export type GeneratedGame = {
  code: string;
  sha256: string;
  bytes: number;
  spec: GameSpec;
  metadata: GameMetadata;
  validateReport: ValidationResult;
  repairsCount: number;
  /** Milliseconds spent per pipeline stage, keyed by stage name. */
  timingsMs?: Record<string, number>;
  /** Art-direction brief produced before coding (multi-agent pipeline). */
  design?: GameDesign;
  /** Runtime result, when a smoke runner was supplied by the caller. */
  smoke?: SmokeSummary | null;
  /** QA critique produced after the game runs. */
  review?: ReviewReport | null;
  /** Playtest result: did taps actually do something, and can the player restart? */
  playtest?: PlaytestSummary | null;
  /** What a multimodal reviewer saw in the screenshots (null when unreviewed). */
  visual?: VisualReview | null;
  /** Final modular workspace snapshot when built with V2 VFS agent. */
  vfs?: Record<string, string>;
};

export type BuildChecks = {
  sourceSha256: string;
  policy: string;
  report: ValidationResult;
  smoke: SmokeSummary | null;
  playtest: PlaytestSummary | null;
  defects: string[];
};

/** Private, versioned execution state; never sent to the browser. */
export type BuildCheckpoint = {
  version: 1 | 2;
  spec: GameSpec;
  design?: GameDesign | null;
  code?: string;
  ludra?: import('./ludra').LudraGame;
  required?: BuildChecks;
  visual?: VisualReview | null;
  review?: ReviewReport | null;
  candidate?: {
    phase: 'required' | 'quality';
    code: string;
    ludra?: import('./ludra').LudraGame;
    checks?: BuildChecks;
    vfs?: Record<string, string>;
    chatMessages?: ChatTurnMessage[];
  };
  journal?: import('./plan').RepairNote[];
  metadata?: GameMetadata;
  /** Optional v2 modular workspace snapshot & stateful ReAct conversation turns. */
  vfs?: Record<string, string>;
  chatMessages?: ChatTurnMessage[];
};

export function checkpointStage(saved: BuildCheckpoint): PipelineStage | 'delivery' {
  if (saved.metadata) return 'delivery';
  if (saved.design === undefined) return 'design';
  if (saved.code === undefined) return 'generating';
  if (saved.candidate?.checks) return 'reviewing';
  if (saved.candidate || !saved.required) return 'validating';
  if (saved.required.defects.length || saved.review?.issues.some((issue) => issue.severity === 'critical') ||
      saved.visual?.issues.some((issue) => issue.severity === 'critical')) return 'repairing';
  return saved.review === undefined ? 'reviewing' : 'metadata';
}

export type GenerationOptions = {
  prompt: string;
  checkpoint?: BuildCheckpoint;
  saveCheckpoint?: (state: BuildCheckpoint) => Promise<void>;
  /** Gate deployment identifier; change it when the external runner contract changes. */
  verificationRevision?: string;
  /** Records every stage, model call and gate verdict for this build. */
  trace?: import('./trace').Trace;
  /** Overall generation deadline, independent of transport idle timeouts. */
  timeBudgetMs?: number;
  signal?: AbortSignal;
  templateId?: string;
  /** Existing artifact to edit (follow-up turn or remix). */
  baseCode?: string;
  isRemix?: boolean;
  /** True when this is a follow-up turn in a session (edit, not remix). */
  isEdit?: boolean;
  /** Prior turns, oldest first: prompt text the player already asked for. */
  history?: string[];
  /** A user-supplied concept image as a data URL (theme/concept reference). */
  imageDataUrl?: string;
  onProgress?: ProgressCallback;
  maxRepairs?: number;
  /** Runtime gate owned by the caller (the app injects Playwright). */
  smoke?: (html: string, signal: AbortSignal) => Promise<SmokeSummary>;
  /**
   * Playtest gate owned by the caller: send real input envelopes and check the
   * game responds, scores and can be restarted. Runs after `smoke`.
   */
  playtest?: (html: string, signal: AbortSignal) => Promise<PlaytestSummary>;
  /**
   * Screenshot provider owned by the caller: captures the opening, mid-run and
   * end frames as PNG data URLs for the visual reviewer.
   */
  capture?: (html: string, signal: AbortSignal) => Promise<{
    start: string | null;
    play: string | null;
    over: string | null;
    notes?: string[];
  }>;
  /** Disable the QA critique pass (costs one extra completion). */
  skipReview?: boolean;
  /** Disable the art-director stage (tests and quick iterations). */
  skipDesign?: boolean;
  /** Reuse an existing spec instead of planning again. Follow-up turns pass the
   * spec the game was built from: re-planning from "add a shield" made the model
   * reinvent the genre, which then needed a QA repair. */
  spec?: GameSpec;
  /** Enable/disable the V2 Elephant-Goldfish VFS + LSP + ReAct pipeline (useful for A/B ablation). */
  enableV2Agent?: boolean;
  /** Prior thread VFS + conversation turns carried over into follow-up modifications. */
  priorVfs?: Record<string, string>;
  priorChatMessages?: ChatTurnMessage[];
};

export type ChatToolDefinition = {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type ChatToolCall = {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
};

export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export type ChatTurnMessage =
  | { role: 'system' | 'user'; content: string | ChatContentPart[] }
  | { role: 'assistant'; content: string | null; reasoning_content?: string; tool_calls?: ChatToolCall[] }
  | { role: 'tool'; tool_call_id: string; name?: string; content: string };

export type ChatCompletionResult = {
  content: string;
  reasoningContent?: string;
  toolCalls: ChatToolCall[];
  finishReason: string;
  ttftMs?: number;
};

export type AiCallMeta = {
  ttftMs?: number;
  finishReason?: string;
  continuations?: number;
  reasoning?: string;
  toolCallsCount?: number;
  messagesCount?: number;
  estimatedPromptTokens?: number;
};

export interface AiProvider {
  generateText(
    prompt: string,
    options?: {
      systemPrompt?: string;
      temperature?: number;
      images?: string[];
      /** Aborts the in-flight request: the studio's Stop button, and a closed SSE stream. */
      signal?: AbortSignal;
      /** How much the model may think before answering. Unset means the model's default. */
      effort?: 'low' | 'medium' | 'high';
      /** Reported when the gateway tells us what the call cost. */
      onUsage?: (usage: { prompt: number; completion: number }) => void;
      /** Dense transport/reasoning telemetry emitted by providers. */
      onMeta?: (meta: AiCallMeta) => void;
      stage?: string;
      role?: string;
    },
  ): Promise<string>;
  generateChat?(
    messages: ChatTurnMessage[],
    options?: {
      tools?: ChatToolDefinition[];
      toolChoice?: 'auto' | 'none';
      temperature?: number;
      maxTokens?: number;
      signal?: AbortSignal;
      effort?: 'low' | 'medium' | 'high';
      onUsage?: (usage: { prompt: number; completion: number }) => void;
      onMeta?: (meta: AiCallMeta) => void;
      stage?: string;
      role?: string;
    },
  ): Promise<ChatCompletionResult>;
}

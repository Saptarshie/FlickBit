/**
 * The controller: the part that decides when the agent stops.
 *
 * The model proposes; this decides. Budgets, phase legality and stop reasons live here
 * rather than in a prompt, because a prompt is a suggestion and a counter is not. Every
 * number below is a product default, not a law of physics — the point is that exceeding
 * one *ends the turn with a stated reason* instead of quietly looping.
 *
 * Phases mirror the design's state machine without pretending to be a general workflow
 * engine: discovering → editing → verifying → repairing, with publishing and the three
 * terminal states.
 */

export type AgentPhase =
  | 'idle'
  | 'discovering'
  | 'retrieving_context'
  | 'editing'
  | 'verifying'
  | 'repairing'
  | 'publishing'
  | 'completed'
  | 'paused'
  | 'cancelled'
  | 'failed';

export type StopReason =
  | 'completed'
  | 'awaiting_clarification'
  | 'awaiting_approval'
  | 'cancelled'
  | 'budget_exhausted'
  | 'failed';

export type Budget = {
  /** Model turns in one task. Each turn is one request/response. */
  maxModelTurns: number;
  /** Tool calls across the whole task, including reads. */
  maxToolCalls: number;
  /** Automatic repair cycles after a failed verification. */
  maxRepairCycles: number;
  /** Wall clock for the task; a tab left open is not progress. */
  maxWallMs: number;
};

export const DEFAULT_BUDGET: Budget = {
  maxModelTurns: 12,
  maxToolCalls: 40,
  maxRepairCycles: 3,
  maxWallMs: 15 * 60 * 1000,
};

/** Legal transitions. Anything else is a bug in the caller, so it throws. */
const TRANSITIONS: Record<AgentPhase, AgentPhase[]> = {
  idle: ['discovering', 'retrieving_context', 'editing', 'cancelled', 'failed'],
  discovering: ['retrieving_context', 'editing', 'paused', 'cancelled', 'failed'],
  retrieving_context: ['discovering', 'editing', 'paused', 'cancelled', 'failed'],
  editing: ['verifying', 'retrieving_context', 'paused', 'cancelled', 'failed'],
  verifying: ['repairing', 'publishing', 'completed', 'paused', 'cancelled', 'failed'],
  repairing: ['verifying', 'editing', 'failed', 'paused', 'cancelled'],
  publishing: ['completed', 'failed', 'cancelled'],
  completed: [],
  paused: ['discovering', 'retrieving_context', 'editing', 'verifying', 'cancelled'],
  cancelled: [],
  failed: ['paused', 'idle'],
};

export type ControllerSnapshot = {
  phase: AgentPhase;
  turns: number;
  toolCalls: number;
  repairs: number;
  elapsedMs: number;
  remaining: { turns: number; toolCalls: number; repairs: number; wallMs: number };
  stopReason: StopReason | null;
};

export class BudgetExceeded extends Error {
  constructor(
    readonly counter: 'model turns' | 'tool calls' | 'repair cycles' | 'wall time',
    readonly limit: number,
  ) {
    super(`budget exhausted: ${counter} (limit ${limit})`);
    this.name = 'BudgetExceeded';
  }
}

export class Controller {
  private phase: AgentPhase = 'idle';
  private turns = 0;
  private toolCalls = 0;
  private repairs = 0;
  private readonly startedAt = Date.now();
  private stopReason: StopReason | null = null;
  /** Injected clock so tests do not have to sleep. */
  private now: () => number = () => Date.now();

  constructor(readonly budget: Budget = DEFAULT_BUDGET) {}

  /** Tests only: pretend wall-clock time has passed. */
  withClock(now: () => number): this {
    this.now = now;
    return this;
  }

  get current(): AgentPhase {
    return this.phase;
  }

  get stop(): StopReason | null {
    return this.stopReason;
  }

  elapsed(): number {
    return this.now() - this.startedAt;
  }

  /** Move to a phase, or refuse. Refusal is loud: a silent no-op hides a broken loop. */
  enter(next: AgentPhase): AgentPhase {
    if (next === this.phase) return this.phase;
    const allowed = TRANSITIONS[this.phase];
    if (!allowed.includes(next)) {
      throw new Error(`illegal transition ${this.phase} → ${next} (allowed: ${allowed.join(', ') || 'none'})`);
    }
    this.phase = next;
    if (next === 'completed') this.stopReason = 'completed';
    if (next === 'cancelled') this.stopReason = this.stopReason ?? 'cancelled';
    if (next === 'failed') this.stopReason = this.stopReason ?? 'failed';
    return this.phase;
  }

  /** Count one model turn; throws when the turn budget is gone. */
  useTurn(): number {
    // Check before counting: a turn that never ran must not appear in the tally, or the
    // "turns 13/12" in the report looks like a bug in the budget rather than a stop.
    if (this.turns + 1 > this.budget.maxModelTurns) {
      this.stopReason = 'budget_exhausted';
      throw new BudgetExceeded('model turns', this.budget.maxModelTurns);
    }
    this.turns += 1;
    return this.turns;
  }

  /** Count one tool call; throws when the tool budget is gone. */
  useTool(): number {
    if (this.toolCalls + 1 > this.budget.maxToolCalls) {
      this.stopReason = 'budget_exhausted';
      throw new BudgetExceeded('tool calls', this.budget.maxToolCalls);
    }
    this.toolCalls += 1;
    return this.toolCalls;
  }

  /** Count one repair cycle; throws when the repair budget is gone. */
  useRepair(): number {
    if (this.repairs + 1 > this.budget.maxRepairCycles) {
      this.stopReason = 'budget_exhausted';
      throw new BudgetExceeded('repair cycles', this.budget.maxRepairCycles);
    }
    this.repairs += 1;
    return this.repairs;
  }

  /** Wall-clock guard. Called at the top of every turn by the loop. */
  assertAlive(): void {
    if (this.elapsed() > this.budget.maxWallMs) {
      this.stopReason = 'budget_exhausted';
      throw new BudgetExceeded('wall time', this.budget.maxWallMs);
    }
  }

  /** Stop for a reason the model asked for (clarification, approval) or the user did. */
  requestStop(reason: StopReason): void {
    this.stopReason = reason;
  }

  /** True when the loop must not start another turn. */
  get done(): boolean {
    return this.stopReason !== null || this.phase === 'completed' || this.phase === 'cancelled';
  }

  snapshot(): ControllerSnapshot {
    return {
      phase: this.phase,
      turns: this.turns,
      toolCalls: this.toolCalls,
      repairs: this.repairs,
      elapsedMs: this.elapsed(),
      remaining: {
        turns: Math.max(0, this.budget.maxModelTurns - this.turns),
        toolCalls: Math.max(0, this.budget.maxToolCalls - this.toolCalls),
        repairs: Math.max(0, this.budget.maxRepairCycles - this.repairs),
        wallMs: Math.max(0, this.budget.maxWallMs - this.elapsed()),
      },
      stopReason: this.stopReason,
    };
  }

  /**
   * What the loop should tell the creator when a budget stops it.
   *
   * Deliberately specific: "out of model turns at 12" invites a decision, "something
   * went wrong" invites a shrug.
   */
  explain(): string {
    const state = this.snapshot();
    if (state.stopReason === 'budget_exhausted') {
      const used = `turns ${state.turns}/${this.budget.maxModelTurns}, tool calls ${state.toolCalls}/${this.budget.maxToolCalls}, repairs ${state.repairs}/${this.budget.maxRepairCycles}`;
      return `Stopped on budget — ${used}. The project is saved at its last checkpoint and can be resumed.`;
    }
    if (state.stopReason === 'awaiting_clarification') return 'Waiting for an answer before continuing.';
    if (state.stopReason === 'awaiting_approval') return 'Waiting for plan approval before making changes.';
    if (state.stopReason === 'cancelled') return 'Cancelled.';
    if (state.stopReason === 'failed') return `Failed in phase "${state.phase}".`;
    return `Finished in phase "${state.phase}".`;
  }
}

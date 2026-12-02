import { describe, expect, it } from 'vitest';
import { BudgetExceeded, Controller, DEFAULT_BUDGET } from './controller';
import { IdbJournal, MemoryJournal, newId, type OperationRecord, type CheckpointRecord } from './journal';

describe('journal: the record of what was attempted', () => {
  it('reports operations that started and never finished', async () => {
    const journal = new MemoryJournal();
    const finished: OperationRecord = { id: 'a', kind: 'write', path: 'index.html', status: 'finished', startedAt: 1, finishedAt: 2 };
    const uncertain: OperationRecord = { id: 'b', kind: 'patch', path: 'src/game.js', status: 'started', startedAt: 3 };
    await journal.append(finished);
    await journal.append(uncertain);

    const result = await journal.uncertain();
    expect(result.map((op) => op.id)).toEqual(['b']);
  });

  it('updates an operation in place so a resume sees the outcome', async () => {
    const journal = new MemoryJournal();
    await journal.append({ id: 'c', kind: 'write', status: 'started', startedAt: 1 });
    await journal.update('c', { status: 'finished', finishedAt: 9, detail: { bytes: 120 } });

    const [record] = await journal.list();
    expect(record?.status).toBe('finished');
    expect(record?.detail).toEqual({ bytes: 120 });
    expect(await journal.uncertain()).toHaveLength(0);
  });

  it('keeps checkpoints in revision order and returns the newest', async () => {
    const journal = new MemoryJournal();
    const make = (rev: number): CheckpointRecord => ({
      id: `cp_${rev}`,
      rev,
      at: 100 + rev,
      label: `checkpoint ${rev}`,
      files: [{ path: 'index.html', hash: `hash${rev}` }],
    });
    await journal.saveCheckpoint(make(2));
    await journal.saveCheckpoint(make(1));

    expect((await journal.latestCheckpoint())?.rev).toBe(2);
  });

  it('generates ids that do not collide in a burst', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newId()));
    expect(ids.size).toBe(200);
  });

  it('exposes an IndexedDB implementation with the same contract', () => {
    // The browser path is exercised by the spike page; here we assert the class is
    // constructible without a DOM so a bundler cannot tree-shake it away by accident.
    expect(typeof IdbJournal).toBe('function');
    expect(new IdbJournal('test-db')).toBeInstanceOf(IdbJournal);
  });
});

describe('controller: budgets stop the loop with a reason', () => {
  it('throws when model turns are exhausted, and says so in the snapshot', () => {
    const controller = new Controller({ ...DEFAULT_BUDGET, maxModelTurns: 2 });
    controller.useTurn();
    controller.useTurn();
    expect(() => controller.useTurn()).toThrow(BudgetExceeded);
    expect(controller.snapshot().stopReason).toBe('budget_exhausted');
    expect(controller.done).toBe(true);
    expect(controller.explain()).toContain('turns 2/2');
  });

  it('throws when tool calls are exhausted', () => {
    const controller = new Controller({ ...DEFAULT_BUDGET, maxToolCalls: 1 });
    controller.useTool();
    expect(() => controller.useTool()).toThrow(/tool calls/);
  });

  it('throws when repair cycles are exhausted — a third repair is a symptom, not a fix', () => {
    const controller = new Controller({ ...DEFAULT_BUDGET, maxRepairCycles: 2 });
    controller.useRepair();
    controller.useRepair();
    expect(() => controller.useRepair()).toThrow(/repair cycles/);
  });

  it('stops on wall time without needing a real wait', () => {
    const controller = new Controller({ ...DEFAULT_BUDGET, maxWallMs: 1000 });
    let now = Date.now();
    controller.withClock(() => now);
    now += 5000;
    expect(() => controller.assertAlive()).toThrow(/wall time/);
  });
});

describe('controller: phases are a state machine, not a suggestion', () => {
  it('walks the happy path', () => {
    const controller = new Controller();
    expect(controller.enter('discovering')).toBe('discovering');
    controller.enter('editing');
    controller.enter('verifying');
    controller.enter('publishing');
    controller.enter('completed');
    expect(controller.stop).toBe('completed');
    expect(controller.done).toBe(true);
  });

  it('refuses an illegal jump instead of silently ignoring it', () => {
    const controller = new Controller();
    expect(() => controller.enter('completed')).toThrow(/illegal transition idle → completed/);
  });

  it('lets a failed verification repair, but not publish straight from editing', () => {
    const controller = new Controller();
    controller.enter('discovering');
    controller.enter('editing');
    expect(() => controller.enter('publishing')).toThrow(/illegal transition editing → publishing/);
    controller.enter('verifying');
    controller.enter('repairing');
    controller.enter('verifying');
    expect(controller.current).toBe('verifying');
  });

  it('keeps a paused task resumable from its phase', () => {
    const controller = new Controller();
    controller.enter('discovering');
    controller.enter('paused');
    expect(controller.done).toBe(false);
    controller.enter('discovering');
    expect(controller.current).toBe('discovering');
  });

  it('reports remaining budget rather than only what was used', () => {
    const controller = new Controller({ ...DEFAULT_BUDGET, maxModelTurns: 5, maxToolCalls: 10 });
    controller.useTurn();
    controller.useTool();
    controller.useTool();
    expect(controller.snapshot().remaining).toMatchObject({ turns: 4, toolCalls: 8 });
  });

  it('records a stop the model asked for without failing the task', () => {
    const controller = new Controller();
    controller.enter('discovering');
    controller.requestStop('awaiting_clarification');
    expect(controller.done).toBe(true);
    expect(controller.explain()).toContain('Waiting for an answer');
  });
});

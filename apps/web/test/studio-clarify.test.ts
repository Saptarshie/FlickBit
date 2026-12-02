import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { checkBrief, isResumeIntent, latestStudioJob, studioRecovery } = vi.hoisted(() => ({
  checkBrief: vi.fn(async () => ({ ready: true, questions: [] })),
  isResumeIntent: vi.fn(async () => true),
  latestStudioJob: vi.fn(),
  studioRecovery: vi.fn(),
}));
vi.mock('../auth', () => ({ auth: async () => ({ user: { id: 'creator' } }) }));
vi.mock('@/lib/api-helpers', async (load) => ({ ...await load<object>(), requireUser: async () => 'creator' }));
vi.mock('@/lib/db', () => ({ getDb: () => ({}) }));
vi.mock('@/lib/studio-threads', () => ({ resolveThread: async () => ({ id: 'fixture-thread' }), appendStudioTurn: async () => true }));
vi.mock('@/lib/studio-checkpoints', () => ({ latestStudioJob, studioRecovery }));
vi.mock('@playloop/ai', () => ({ checkBrief, isResumeIntent, providerForModel: () => ({ generateText: async () => '' }) }));

const send = async (body: unknown) => {
  const { POST } = await import('../app/api/studio/clarify/route');
  return POST(new NextRequest('http://localhost:3000/api/studio/clarify', { method: 'POST', body: JSON.stringify(body) }));
};

describe('Studio clarification context', () => {
  it('routes continuation to a saved job and never sends rejected intent to the brief checker', async () => {
    const recovery = { id: 'saved-job', status: 'failed', resumeStage: 'generating' };
    latestStudioJob.mockResolvedValueOnce(recovery).mockResolvedValueOnce(recovery);
    studioRecovery.mockReturnValue(recovery);
    isResumeIntent.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const sendInThread = (prompt: string) => send({ prompt, threadId: '22222222-2222-4222-8222-222222222222' });
    const briefCalls = checkBrief.mock.calls.length;
    expect(await (await sendInThread('pick up where you left off')).json()).toMatchObject({ ready: false, resumeJobId: 'saved-job' });
    const denied = await (await sendInThread('replace the game with something else')).json();
    expect(denied).toMatchObject({ ready: false, recovery });
    expect(denied).not.toHaveProperty('resumeJobId');
    expect(checkBrief.mock.calls).toHaveLength(briefCalls);
  });

  it('passes a previous failed brief alongside the latest creator message', async () => {
    const prior = 'Make a traffic intersection game with procedural art only';
    expect((await send({ prompt: 'continue', earlierBrief: prior })).status).toBe(200);
    expect(checkBrief).toHaveBeenLastCalledWith('continue', expect.anything(), [prior]);
  });

  it('rejects oversize earlier context before calling a model', async () => {
    const calls = checkBrief.mock.calls.length;
    expect((await send({ prompt: 'continue', earlierBrief: 'x'.repeat(32_001) })).status).toBe(400);
    expect(checkBrief.mock.calls).toHaveLength(calls);
  });
});

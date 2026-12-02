import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { checkBrief } = vi.hoisted(() => ({ checkBrief: vi.fn(async () => ({ ready: true, questions: [] })) }));
vi.mock('../auth', () => ({ auth: async () => ({ user: { id: 'creator' } }) }));
vi.mock('@/lib/api-helpers', async (load) => ({ ...await load<object>(), requireUser: async () => 'creator' }));
vi.mock('@/lib/db', () => ({ getDb: () => ({}) }));
vi.mock('@/lib/studio-threads', () => ({ resolveThread: async () => ({ id: 'fixture-thread' }), appendStudioTurn: async () => true }));
vi.mock('@playloop/ai', () => ({ checkBrief, providerForModel: () => ({ generateText: async () => '' }) }));

const send = async (body: unknown) => {
  const { POST } = await import('../app/api/studio/clarify/route');
  return POST(new NextRequest('http://localhost:3000/api/studio/clarify', { method: 'POST', body: JSON.stringify(body) }));
};

describe('Studio clarification context', () => {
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

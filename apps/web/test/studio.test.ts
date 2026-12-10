import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { fileURLToPath } from 'node:url';
import { NextRequest } from 'next/server';
import * as schema from '@playloop/db';
import { setTestDb } from '../src/lib/db';
import { eq } from 'drizzle-orm';

// Mutable mock so individual tests can simulate an anonymous caller.
const authState: { user: { id: string } | null } = { user: { id: '11111111-1111-4111-8111-111111111111' } };
vi.mock('../auth', () => ({
  auth: async () => (authState.user ? { user: authState.user } : null),
}));

describe('POST /api/studio/generate', () => {
  let client: PGlite;
  let db: any;

  beforeAll(async () => {
    client = new PGlite({ extensions: { vector } });
    db = drizzle(client, { schema });
    const migrationsFolder = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url));
    await migrate(db, { migrationsFolder });
    setTestDb(db);

    await db.insert(schema.users).values({
      id: '11111111-1111-4111-8111-111111111111',
      handle: 'testcreator',
      displayName: 'Test Creator',
      email: 'creator@test.local',
      role: 'user',
    });
  }, 60_000);

  afterAll(async () => {
    if (client) await client.close();
  });

  it('rejects missing or empty prompt with 400', async () => {
    const { POST } = await import('../app/api/studio/generate/route');
    const req = new NextRequest('http://localhost:3000/api/studio/generate', {
      method: 'POST',
      body: JSON.stringify({ prompt: '   ' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe('validation_error');
  });

  it('refuses to generate for an anonymous caller', async () => {
    const { POST } = await import('../app/api/studio/generate/route');
    const previous = authState.user;
    authState.user = null;
    try {
      const req = new NextRequest('http://localhost:3000/api/studio/generate', {
        method: 'POST',
        body: JSON.stringify({ prompt: 'anonymous game' }),
      });
      const res = await POST(req);
      expect(res.status).toBe(401);
      const json = await res.json();
      expect(json.error.code).toBe('unauthorized');
    } finally {
      authState.user = previous;
    }
  });

  it('rejects prompts over the 32k cap', async () => {
    const { POST } = await import('../app/api/studio/generate/route');
    const req = new NextRequest('http://localhost:3000/api/studio/generate', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'a'.repeat(32_001) }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.message).toContain('32000');
  });

  it('accepts a long, technical brief that the old 600 cap rejected', async () => {
    // The screenshot that raised this: a real spec (canvas, WebAudio, exact controls) was
    // refused for being 700 characters, which is a text-input guard nobody wanted.
    const { MAX_PROMPT_LENGTH } = await import('../src/lib/generation-quota');
    expect(MAX_PROMPT_LENGTH).toBe(32_000);
  });

  it('streams progress and completes game creation over SSE', { timeout: 120_000 }, async () => {
    const { POST } = await import('../app/api/studio/generate/route');
    const req = new NextRequest('http://localhost:3000/api/studio/generate', {
      method: 'POST',
      body: JSON.stringify({
        prompt: 'Neon arcade flappy bird',
        templateId: 'flappy',
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let streamedText = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      streamedText += decoder.decode(value);
    }

    expect(streamedText).toContain('event: progress');
    expect(streamedText).toContain('event: complete');
    expect(streamedText).toContain('artifactUrl');
    expect(streamedText).toContain('versionNo');

    // Verify game row created in database
    const games = await db.select().from(schema.games);
    expect(games.length).toBeGreaterThanOrEqual(1);
    expect(games[0].status).toBe('published');
    expect(games[0].publishedVersionId).not.toBeNull();
  });

  it('thread: 401 when signed out, 404 for someone else, full session for the creator', async () => {
    const mod = await import('../app/api/studio/thread/route');

    const previous = authState.user;
    authState.user = null;
    const unauth = await mod.GET(new NextRequest('http://localhost:3000/api/studio/thread?gameId=00000000-0000-4000-8000-000000000000'), undefined as never);
    authState.user = previous;
    expect(unauth.status).toBe(401);

    const [own] = await db.select({ id: schema.games.id }).from(schema.games).limit(1);
    expect(own).toBeTruthy();

    // A game created by another account must not leak through the thread API.
    const [stranger] = await db
      .insert(schema.users)
      .values({ handle: 'othercreator', displayName: 'Other', email: 'other@test.local', role: 'user' })
      .returning({ id: schema.users.id });
    const [strangerGame] = await db
      .insert(schema.games)
      .values({ creatorId: stranger!.id, title: 'Not yours', status: 'published', moderation: 'approved' })
      .returning({ id: schema.games.id });
    const forbidden = await mod.GET(
      new NextRequest(`http://localhost:3000/api/studio/thread?gameId=${strangerGame!.id}`),
      undefined as never,
    );
    expect(forbidden.status).toBe(404);

    const ok = await mod.GET(new NextRequest(`http://localhost:3000/api/studio/thread?gameId=${own!.id}`), undefined as never);
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.data.game.id).toBe(own!.id);
    expect(Array.isArray(body.data.messages)).toBe(true);
    expect(body.data.versions.length).toBeGreaterThanOrEqual(1);
    expect(body.data.versions[0].artifactUrl).toContain('/v/');
  });

  it('saves a private brief before a game exists and reopens it from the history list', async () => {
    const { POST } = await import('../app/api/studio/clarify/route');
    const thread = await import('../app/api/studio/thread/route');
    const brief = 'Keep a private traffic game brief';
    const response = await POST(new NextRequest('http://localhost:3000/api/studio/clarify', {
      method: 'POST', body: JSON.stringify({ prompt: brief }),
    }));
    expect(response.status).toBe(200);
    const { threadId } = await response.json();
    expect(threadId).toEqual(expect.any(String));
    const base = 'http://localhost:3000/api/studio/thread';
    const list = await thread.GET(new NextRequest(base), undefined as never);
    expect((await list.json()).data.threads).toContainEqual(expect.objectContaining({ id: threadId, gameId: null }));
    const saved = await thread.GET(new NextRequest(`${base}?threadId=${threadId}`), undefined as never);
    expect((await saved.json()).data.messages).toContainEqual(expect.objectContaining({ role: 'user', content: brief }));
  });

  it('retains a canceled first build with a matching on-disk trace and no posted game', async () => {
    const { readFile } = await import('node:fs/promises');
    const path = await import('node:path');
    const { POST } = await import('../app/api/studio/generate/route');
    const thread = await import('../app/api/studio/thread/route');
    const controller = new AbortController();
    const res = await POST(new NextRequest('http://localhost:3000/api/studio/generate', {
      method: 'POST', signal: controller.signal, body: JSON.stringify({ prompt: 'Canceled first build fixture', thinking: 'medium' }),
    }));
    expect(res.status).toBe(200);
    controller.abort();
    const stream = await res.text();
    const { threadId, traceId } = JSON.parse(stream.match(/event: session\ndata: ([^\n]+)/)?.[1] ?? '{}');
    expect(stream).not.toContain('event: complete');
    const saved = await thread.GET(new NextRequest(`http://localhost:3000/api/studio/thread?threadId=${threadId}`), undefined as never);
    expect((await saved.json()).data).toMatchObject({ game: null, lastBuild: {
      status: 'canceled', traceId, request: { prompt: 'Canceled first build fixture', thinking: 'medium' },
    } });
    const dir = process.env.TRACES_DIR ?? path.join(process.cwd(), '.traces');
    const trace = (await readFile(path.join(dir, `${traceId}.jsonl`), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    expect(trace.at(-1)).toMatchObject({ type: 'trace_end', outcome: 'canceled', threadId, jobId: traceId });
  });

  it('does not repopulate scrubbed job details when a deleted chat has a build in flight', async () => {
    const { POST } = await import('../app/api/studio/generate/route');
    const thread = await import('../app/api/studio/thread/route');
    const controller = new AbortController();
    const url = 'http://localhost:3000/api/studio';
    const res = await POST(new NextRequest(`${url}/generate`, { method: 'POST', signal: controller.signal,
      body: JSON.stringify({ prompt: 'Erase this in-flight request' }) }));
    const reader = res.body!.getReader();
    const first = await reader.read();
    const { threadId, traceId } = JSON.parse(new TextDecoder().decode(first.value).match(/event: session\ndata: ([^\n]+)/)?.[1] ?? '{}');
    expect((await thread.DELETE(new NextRequest(`${url}/thread?threadId=${threadId}`, { method: 'DELETE' }), undefined as never)).status).toBe(200);
    controller.abort();
    while (!(await reader.read()).done) { /* drain the canceled response */ }
    const [job] = await db.select().from(schema.generationJobs).where(eq(schema.generationJobs.id, traceId));
    expect(job).toMatchObject({ threadId: null, prompt: '', studioRequest: null, error: null });
  });

  it('resumes the saved plan of a failed first build without paying for planning again', async () => {
    const { MockAiProvider } = await import('@playloop/ai');
    const generate = MockAiProvider.prototype.generateText;
    const spy = vi.spyOn(MockAiProvider.prototype, 'generateText').mockImplementation(async function (this: InstanceType<typeof MockAiProvider>, prompt, opts) {
      if (opts?.stage === 'generating') throw new Error('Injected coder timeout');
      return generate.call(this, prompt, opts);
    });
    const { POST } = await import('../app/api/studio/generate/route');
    const thread = await import('../app/api/studio/thread/route');
    const url = 'http://localhost:3000/api/studio';
    const start = (body: unknown) => POST(new NextRequest(`${url}/generate`, { method: 'POST', body: JSON.stringify(body) }));
    const brief = 'Tap traffic signals to clear an intersection';
    try {
      const first = await (await start({ prompt: brief, templateId: 'tap-runner', thinking: 'medium' })).text();
      expect(first).toContain('Injected coder timeout');
      const { threadId, traceId } = JSON.parse(first.match(/event: session\ndata: ([^\n]+)/)?.[1] ?? '{}');
      const restored = await thread.GET(new NextRequest(`${url}/thread?threadId=${threadId}`), undefined as never);
      expect((await restored.json()).data.lastBuild).toMatchObject({ id: traceId, resumeStage: 'generating' });
      expect((await start({ prompt: 'continue', threadId })).status).toBe(409);
      spy.mockClear();
      const response = await start({ prompt: 'continue', threadId, resumeJobId: traceId, templateId: 'snake' });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('Resuming saved build');
      expect(spy.mock.calls.map(([, opts]) => opts?.stage)).toEqual(['generating']);
      expect(spy.mock.calls[0]?.[0]).toContain(brief);
      expect(spy.mock.calls[0]?.[0]).toContain('Archetype: tap-runner');
      expect((await start({ prompt: 'continue', threadId, resumeJobId: traceId })).status).toBe(409);
    } finally { spy.mockRestore(); }
  });

  it('rejects a late checkpoint from an attempt reclaimed by a newer build', async () => {
    const { MockAiProvider } = await import('@playloop/ai');
    const { resetGenerationQuota } = await import('../src/lib/generation-quota');
    resetGenerationQuota();
    const generate = MockAiProvider.prototype.generateText;
    let reachedCoder!: () => void;
    const paused = new Promise<void>((resolve) => { reachedCoder = resolve; });
    let releaseCoder!: () => void;
    const released = new Promise<void>((resolve) => { releaseCoder = resolve; });
    let coderCalls = 0;
    const spy = vi.spyOn(MockAiProvider.prototype, 'generateText').mockImplementation(async function (this: InstanceType<typeof MockAiProvider>, prompt, opts) {
      if (opts?.stage === 'generating' && ++coderCalls === 1) {
        reachedCoder();
        await released;
      }
      return generate.call(this, prompt, opts);
    });
    const { POST } = await import('../app/api/studio/generate/route');
    const url = 'http://localhost:3000/api/studio/generate';
    const start = (body: unknown) => POST(new NextRequest(url, { method: 'POST', body: JSON.stringify(body) }));
    const brief = 'Late writer fixture: tap the signal to release traffic';
    let oldResponse: Promise<string> | undefined;
    try {
      oldResponse = (await start({ prompt: brief })).text();
      await paused;
      const [old] = await db.select().from(schema.generationJobs).where(eq(schema.generationJobs.prompt, brief));
      expect(old.studioCheckpoint).toMatchObject({ spec: expect.any(Object) });
      const resume = { prompt: brief, threadId: old.threadId, resumeJobId: old.id };
      expect((await start(resume)).status).toBe(409);
      await db.update(schema.generationJobs).set({ createdAt: new Date(0) }).where(eq(schema.generationJobs.id, old.id));
      const [a, b] = await Promise.all([start(resume), start(resume)]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const result = await (a.ok ? a : b).text();
      expect(result).toContain('event: complete');
      releaseCoder();
      expect(await oldResponse).not.toContain('event: complete');
      const rows = await db.select().from(schema.generationJobs).where(eq(schema.generationJobs.threadId, old.threadId));
      expect(rows).toHaveLength(2);
      expect(rows).toContainEqual(expect.objectContaining({ id: old.id, stage: 'superseded', status: 'canceled', studioCheckpoint: null, resultVersionId: null }));
      expect(rows).toContainEqual(expect.objectContaining({ status: 'succeeded', resultVersionId: expect.any(String), studioCheckpoint: null }));
      expect(coderCalls).toBe(2);
    } finally {
      releaseCoder();
      await oldResponse;
      spy.mockRestore();
    }
  }, 15_000);

  it('deletes the chat without deleting the post', async () => {
    const thread = await import('../app/api/studio/thread/route');
    const api = await import('../app/api/games/[id]/route');
    const [game] = await db.select({ id: schema.games.id }).from(schema.games)
      .where(eq(schema.games.creatorId, authState.user!.id)).limit(1);
    const base = 'http://localhost:3000/api/studio/thread';
    const old = await thread.GET(new NextRequest(`${base}?gameId=${game.id}`), undefined as never);
    const { threadId } = (await old.json()).data;
    expect(threadId).toEqual(expect.any(String));
    const url = `${base}?threadId=${threadId}`;
    expect((await thread.DELETE(new NextRequest(url, { method: 'DELETE' }), undefined as never)).status).toBe(200);
    expect((await thread.GET(new NextRequest(url), undefined as never)).status).toBe(404);
    expect((await api.GET(new NextRequest(`http://localhost:3000/api/games/${game.id}`), { params: Promise.resolve({ id: game.id }) })).status).toBe(200);
  });

  it('only lets the owner remove a posted game and keeps its private chat', async () => {
    const gameApi = await import('../app/api/games/[id]/route');
    const threadApi = await import('../app/api/studio/thread/route');
    const owner = authState.user!;
    const [game] = await db.insert(schema.games).values({ creatorId: owner.id, title: 'Remove this post', status: 'published' }).returning();
    const [thread] = await db.insert(schema.studioThreads).values({ userId: owner.id, gameId: game.id, title: 'Keep this chat' }).returning();
    const [other] = await db.insert(schema.users).values({ handle: 'notpostowner', email: 'not_owner@example.test' }).returning();
    const url = `http://localhost:3000/api/games/${game.id}`;
    const ctx = { params: Promise.resolve({ id: game.id }) };
    const remove = () => gameApi.DELETE(new NextRequest(url, { method: 'DELETE' }), ctx);
    authState.user = { id: other.id };
    try {
      expect((await remove()).status).toBe(404);
    } finally { authState.user = owner; }
    expect((await remove()).status).toBe(200);
    expect((await gameApi.GET(new NextRequest(url), ctx)).status).toBe(404);
    const comments = await import('../app/api/games/[id]/comments/route');
    const leaderboard = await import('../app/api/games/[id]/leaderboard/route');
    const score = await import('../app/api/games/[id]/score/route');
    expect((await comments.GET(new NextRequest(`${url}/comments`), ctx)).status).toBe(404);
    expect((await leaderboard.GET(new NextRequest(`${url}/leaderboard`), ctx)).status).toBe(404);
    expect((await score.POST(new NextRequest(`${url}/score`, { method: 'POST', body: JSON.stringify({ score: 1 }) }), ctx)).status).toBe(404);
    const chat = await threadApi.GET(new NextRequest(`http://localhost:3000/api/studio/thread?threadId=${thread.id}`), undefined as never);
    expect((await chat.json()).data).toMatchObject({ threadId: thread.id, title: 'Keep this chat', game: null });
    const [saved] = await db.select().from(schema.studioThreads).where(eq(schema.studioThreads.id, thread.id));
    expect(saved.gameId).toBeNull();
  });

  it('remix: reads the source artifact and forks the new game from it', { timeout: 120_000 }, async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const path = await import('node:path');
    const { randomUUID } = await import('node:crypto');
    const { artifactsDir } = await import('../src/lib/artifacts');

    // A published source game with an artifact on disk.
    const sha = randomUUID().replace(/-/g, '');
    await mkdir(artifactsDir(), { recursive: true });
    await writeFile(
      path.join(artifactsDir(), `${sha}.html`),
      '<!doctype html><html><body>SOURCE-MARKER</body></html>',
      'utf8',
    );
    const [sourceGame] = await db
      .insert(schema.games)
      .values({ creatorId: authState.user!.id, title: 'Remix Source', status: 'published', moderation: 'approved' })
      .returning({ id: schema.games.id });
    const [sourceVersion] = await db
      .insert(schema.gameVersions)
      .values({
        gameId: sourceGame!.id,
        versionNo: 1,
        artifactSha256: sha,
        artifactBytes: 60,
        artifactKey: `artifacts/${sha}.html`,
        manifest: {},
        createdBy: 'user',
      })
      .returning({ id: schema.gameVersions.id });
    await db.update(schema.games).set({ publishedVersionId: sourceVersion!.id }).where(eq(schema.games.id, sourceGame!.id));

    const { POST } = await import('../app/api/studio/generate/route');
    const req = new NextRequest('http://localhost:3000/api/studio/generate', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'make it underwater', forkedFromId: sourceGame!.id }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);

    let text = '';
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value);
    }
    expect(text).toContain('event: complete');

    const remixes = await db.select().from(schema.games).where(eq(schema.games.forkedFromGameId, sourceGame!.id));
    expect(remixes).toHaveLength(1);
    expect(remixes[0].id).not.toBe(sourceGame!.id);
  });

  it('remix of a game with no published build is refused, not silently generated', async () => {
    const [bare] = await db
      .insert(schema.games)
      .values({ creatorId: authState.user!.id, title: 'No build', status: 'draft' })
      .returning({ id: schema.games.id });
    const { POST } = await import('../app/api/studio/generate/route');
    const res = await POST(
      new NextRequest('http://localhost:3000/api/studio/generate', {
        method: 'POST',
        body: JSON.stringify({ prompt: 'remix it', forkedFromId: bare!.id }),
      }),
    );
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.code).toBe('missing_source');
  });

  it('renames an owned studio chat and blocks stranger renames', async () => {
    const { POST } = await import('../app/api/studio/clarify/route');
    const thread = await import('../app/api/studio/thread/route');
    const clarify = await POST(new NextRequest('http://localhost:3000/api/studio/clarify', {
      method: 'POST', body: JSON.stringify({ prompt: 'Original chat title' }),
    }));
    const { threadId } = await clarify.json() as { threadId: string };

    const renamed = await thread.PATCH(new NextRequest('http://localhost:3000/api/studio/thread', {
      method: 'PATCH',
      body: JSON.stringify({ threadId, title: 'Renamed Orbit Golf' }),
    }), undefined as never);
    expect(renamed.status).toBe(200);
    expect((await renamed.json()).data).toEqual({ id: threadId, title: 'Renamed Orbit Golf' });

    const list = await thread.GET(new NextRequest('http://localhost:3000/api/studio/thread'), undefined as never);
    expect((await list.json()).data.threads).toContainEqual(expect.objectContaining({ id: threadId, title: 'Renamed Orbit Golf' }));

    const [stranger] = await db.insert(schema.users).values({ handle: 'stranger_rename', displayName: 'Stranger', email: 'stranger_rename@example.com' }).returning();
    authState.user = stranger!;
    const forbidden = await thread.PATCH(new NextRequest('http://localhost:3000/api/studio/thread', {
      method: 'PATCH',
      body: JSON.stringify({ threadId, title: 'Hijacked' }),
    }), undefined as never);
    expect(forbidden.status).toBe(404);
  });
});

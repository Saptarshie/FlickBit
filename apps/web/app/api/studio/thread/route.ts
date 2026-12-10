import { z } from 'zod';
import { and, desc, eq, isNull } from 'drizzle-orm';
import * as schema from '@playloop/db';
import { getDb } from '@/lib/db';
import { enforceRateLimit, jsonError, jsonOk, parseBody, parseValue, requireUser, wrap } from '@/lib/api-helpers';
import { playOriginFor } from '@/lib/play-origin';
import { ownedThread } from '@/lib/studio-threads';
import { latestStudioJob, studioRecovery } from '@/lib/studio-checkpoints';

export const dynamic = 'force-dynamic';

const querySchema = z.object({ threadId: z.uuid().optional(), gameId: z.uuid().optional(), page: z.coerce.number().int().min(0).max(1000).default(0) });
const renameSchema = z.object({ threadId: z.uuid(), title: z.string().trim().min(1).max(80) });

/** Private chat history and the linked game, if it has not been deleted. */
export const GET = wrap(async (req) => {
  const { threadId, gameId, page } = parseValue(Object.fromEntries(new URL(req.url).searchParams), querySchema);
  const userId = await requireUser(req);
  const db = getDb();
  if (!threadId && !gameId) {
    const rows = await db.select({ id: schema.studioThreads.id, title: schema.studioThreads.title,
      gameId: schema.games.id, updatedAt: schema.studioThreads.updatedAt })
      .from(schema.studioThreads).leftJoin(schema.games, and(eq(schema.games.id, schema.studioThreads.gameId), isNull(schema.games.deletedAt)))
      .where(eq(schema.studioThreads.userId, userId)).orderBy(desc(schema.studioThreads.updatedAt), desc(schema.studioThreads.id)).limit(31).offset(page * 30);
    return jsonOk({ threads: rows.slice(0, 30), nextPage: rows.length > 30 ? page + 1 : null });
  }
  const [thread] = await db.select().from(schema.studioThreads).where(threadId ? ownedThread(userId, threadId)
    : and(eq(schema.studioThreads.userId, userId), eq(schema.studioThreads.gameId, gameId!))).limit(1);
  if (!thread) return jsonError('not_found', 'Chat not found', 404);
  const [game] = thread.gameId ? await db.select({ id: schema.games.id, title: schema.games.title, tags: schema.games.tags,
    status: schema.games.status, publishedVersionId: schema.games.publishedVersionId }).from(schema.games)
    .where(and(eq(schema.games.id, thread.gameId), eq(schema.games.creatorId, userId), isNull(schema.games.deletedAt))).limit(1) : [];

  const messages = await db
    .select({
      id: schema.chatMessages.id,
      role: schema.chatMessages.role,
      content: schema.chatMessages.content,
      versionId: schema.chatMessages.versionId,
      details: schema.chatMessages.details,
      createdAt: schema.chatMessages.createdAt,
    })
    .from(schema.chatMessages)
    .where(eq(schema.chatMessages.threadId, thread.id))
    .orderBy(desc(schema.chatMessages.createdAt), desc(schema.chatMessages.id))
    .limit(101).offset(page * 100);

  const versions = game ? await db
    .select({
      id: schema.gameVersions.id,
      versionNo: schema.gameVersions.versionNo,
      sha: schema.gameVersions.artifactSha256,
      manifest: schema.gameVersions.manifest,
      createdAt: schema.gameVersions.createdAt,
    })
    .from(schema.gameVersions)
    .where(eq(schema.gameVersions.gameId, game.id))
    .orderBy(desc(schema.gameVersions.versionNo))
    .limit(20) : [];

  const playOrigin = playOriginFor(req.headers.get('host'));
  const lastBuild = await latestStudioJob(db, userId, thread.id);

  return jsonOk({
    threadId: thread.id,
    title: thread.title,
    game: game ?? null,
    lastBuild: lastBuild ? studioRecovery(lastBuild) : null,
    messages: messages.slice(0, 100).reverse(),
    nextPage: messages.length > 100 ? page + 1 : null,
    versions: versions.map(({ manifest, ...v }) => ({ ...v, artifactUrl: `${playOrigin}/v/${v.sha}.html`,
      orientation: (manifest as { orientation?: unknown } | null)?.orientation })),
  });
});

export const DELETE = wrap(async (req) => {
  const userId = await requireUser(req);
  const id = parseValue(new URL(req.url).searchParams.get('threadId'), z.uuid());
  enforceRateLimit(userId, 'studio-delete-chat', 30, 60_000, 'chat deletions');
  const db = getDb();
  const deleted = await db.transaction(async (tx: typeof db) => {
    const [thread] = await tx.select({ id: schema.studioThreads.id }).from(schema.studioThreads)
      .where(ownedThread(userId, id)).for('update').limit(1);
    if (!thread) return null;
    await tx.update(schema.generationJobs).set({ prompt: '', studioRequest: null, studioCheckpoint: null, error: null })
      .where(and(eq(schema.generationJobs.userId, userId), eq(schema.generationJobs.threadId, id)));
    await tx.delete(schema.studioThreads).where(ownedThread(userId, id));
    return thread;
  });
  return deleted ? jsonOk({ id: deleted.id }) : jsonError('not_found', 'Chat not found', 404);
});

export const PATCH = wrap(async (req) => {
  const userId = await requireUser(req);
  const { threadId, title } = await parseBody(req, renameSchema);
  enforceRateLimit(userId, 'studio-rename-chat', 60, 60_000, 'chat renames');
  const db = getDb();
  const [updated] = await db
    .update(schema.studioThreads)
    .set({ title })
    .where(ownedThread(userId, threadId))
    .returning({ id: schema.studioThreads.id, title: schema.studioThreads.title });
  return updated ? jsonOk(updated) : jsonError('not_found', 'Chat not found', 404);
});

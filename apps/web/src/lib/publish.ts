import { and, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import * as schema from '@playloop/db';
import { embedText, toVectorLiteral } from '@playloop/ai';
import type { getDb } from '@/lib/db';
import { ownedThread } from '@/lib/studio-threads';
import { latestStudioJob } from '@/lib/studio-checkpoints';

type Db = ReturnType<typeof getDb>;

export type PublishInput = {
  creatorId: string;
  sha256: string;
  bytes: number;
  /** The artifact's own pl-manifest — carries the runtime the platform stamped. */
  manifest?: Record<string, unknown>;
  metadata: { title: string; description: string; tags: string[] };
  spec?: unknown;
  /** Existing game for a follow-up turn; omitted for a new game. */
  gameId?: string | null;
  threadId?: string | null;
  delivery?: { jobId: string; reply: string };
  /** Explicit version number; computed from the game when omitted. */
  versionNo?: number;
  forkedFromId?: string | null;
};

export type PublishResult = { gameId: string; versionId: string; versionNo: number; reused: boolean };
export class PublishTargetGone extends Error {}

/**
 * Store a finished build: game row, version row, embedding.
 *
 * Split out of the generation route so a database failure no longer throws away
 * a ten-minute build: the artifact is already on disk, and the caller can retry
 * this step alone (`POST /api/studio/publish`) with the same bytes.
 *
 * Idempotent by `(game, sha256)`: publishing the same artifact twice returns the
 * existing version instead of tripping the `(game_id, version_no)` unique key.
 */
export async function publishArtifact(db: Db, input: PublishInput): Promise<PublishResult> {
  const { creatorId, sha256, bytes, metadata, spec, manifest = {} } = input;

  // One transaction: a game row must never exist without its version, or it
  // passes every candidate query and is then dropped by the hydration join
  // (the feed silently loses the card).
  const written = await db.transaction(async (tx: Db) => {
    let targetGameId = input.gameId ?? null;
    let versionNo = input.versionNo ?? 1;
    const threadId = input.threadId;
    const { delivery } = input;
    let currentVersionId: string | null = null;
    if (targetGameId) {
      const [current] = await tx.select({ versionId: schema.games.publishedVersionId }).from(schema.games)
        .where(and(eq(schema.games.id, targetGameId), eq(schema.games.creatorId, creatorId), isNull(schema.games.deletedAt))).for('update').limit(1);
      if (!current) throw new PublishTargetGone('This game is no longer available to edit.');
      currentVersionId = current.versionId;
    }
    if (threadId) {
      const [thread] = await tx.select({ gameId: schema.studioThreads.gameId }).from(schema.studioThreads)
        .where(ownedThread(creatorId, threadId)).for('update').limit(1);
      if (thread?.gameId && delivery) {
        // Concurrent retries may both have read the pending marker. The locked
        // thread serializes the receipt, including a first build with no gameId.
        const [completed] = await tx.select({ gameId: schema.gameVersions.gameId, versionId: schema.gameVersions.id,
          versionNo: schema.gameVersions.versionNo }).from(schema.generationJobs)
          .innerJoin(schema.gameVersions, eq(schema.gameVersions.id, schema.generationJobs.resultVersionId))
          .where(and(eq(schema.generationJobs.id, delivery.jobId), eq(schema.generationJobs.threadId, threadId),
            eq(schema.generationJobs.userId, creatorId), eq(schema.generationJobs.status, 'succeeded'),
            eq(schema.gameVersions.gameId, thread.gameId), eq(schema.gameVersions.artifactSha256, sha256))).limit(1);
        if (completed) return { ...completed, reused: true };
      }
      if (!thread || thread.gameId !== targetGameId) throw new PublishTargetGone('This chat or its game changed while building. Reopen the chat and try again.');
      if (delivery) {
        const job = await latestStudioJob(tx, creatorId, threadId, true);
        if (!job || job.id !== delivery.jobId || job.stage === 'superseded' || job.status === 'canceled' || job.status === 'succeeded') {
          throw new PublishTargetGone('The saved build is no longer available.');
        }
        if (targetGameId && job.baseVersionId && currentVersionId !== job.baseVersionId) {
          throw new PublishTargetGone('A newer game version exists. This older attempt cannot overwrite it.');
        }
      }
    }
    async function recordDelivery(result: PublishResult): Promise<PublishResult> {
      if (!delivery) return result;
      if (!threadId) throw new Error('A saved build must belong to a chat');
      const [job] = await tx.update(schema.generationJobs).set({ status: 'succeeded', stage: 'done', error: null, studioCheckpoint: null,
        gameId: result.gameId, resultVersionId: result.versionId, finishedAt: new Date() })
        .where(and(eq(schema.generationJobs.id, delivery.jobId), eq(schema.generationJobs.userId, creatorId),
          eq(schema.generationJobs.threadId, threadId), ne(schema.generationJobs.status, 'succeeded'),
          or(isNull(schema.generationJobs.stage), ne(schema.generationJobs.stage, 'superseded'))))
        .returning({ id: schema.generationJobs.id });
      if (!job) throw new PublishTargetGone('The saved build is no longer available.');
      await tx.insert(schema.chatMessages).values({ threadId, userId: creatorId, gameId: result.gameId,
        versionId: result.versionId, role: 'assistant', content: delivery.reply });
      return result;
    }

    if (targetGameId) {
      const [existing] = await tx.select({ id: schema.gameVersions.id, versionNo: schema.gameVersions.versionNo }).from(schema.gameVersions)
        .where(and(eq(schema.gameVersions.gameId, targetGameId), eq(schema.gameVersions.artifactSha256, sha256))).limit(1);
      if (existing) return recordDelivery({ gameId: targetGameId, versionId: existing.id, versionNo: existing.versionNo, reused: true });
      const [latest] = await tx.select({ versionNo: schema.gameVersions.versionNo }).from(schema.gameVersions)
        .where(eq(schema.gameVersions.gameId, targetGameId)).orderBy(desc(schema.gameVersions.versionNo)).limit(1);
      if (input.versionNo === undefined) versionNo = (latest?.versionNo ?? 0) + 1;
    }

    if (!targetGameId) {
      const [created] = await tx
        .insert(schema.games)
        .values({
          creatorId,
          title: metadata.title,
          description: metadata.description,
          tags: metadata.tags,
          status: 'published',
          moderation: 'approved',
          forkedFromGameId: input.forkedFromId ?? null,
          publishedAt: new Date(),
        })
        .returning({ id: schema.games.id });
      targetGameId = created!.id;
    } else {
      await tx
        .update(schema.games)
        .set({ title: metadata.title, description: metadata.description, tags: metadata.tags, updatedAt: new Date() })
        .where(eq(schema.games.id, targetGameId));
    }

    const [version] = await tx
      .insert(schema.gameVersions)
      .values({
        gameId: targetGameId,
        versionNo,
        artifactSha256: sha256,
        artifactBytes: bytes,
        artifactKey: `artifacts/${sha256}.html`,
        // The artifact's own manifest is the source of truth: it carries the
        // runtime the platform stamped, which the feed needs to prefetch the
        // right engine. `metadata` is only the human-facing title/description.
        manifest: { ...manifest, ...metadata, spec },
        createdBy: 'ai',
      })
      .returning({ id: schema.gameVersions.id });

    await tx.update(schema.games).set({ publishedVersionId: version!.id }).where(eq(schema.games.id, targetGameId));
    if (threadId) await tx.update(schema.studioThreads).set({ gameId: targetGameId, title: metadata.title, updatedAt: new Date() })
      .where(ownedThread(creatorId, threadId));

    return recordDelivery({ gameId: targetGameId!, versionId: version!.id, versionNo, reused: false });
  });
  if (written.reused) return written;

  // Embeddings are best-effort: the game is already playable without them.
  try {
    const text = `${metadata.title}. ${metadata.description} ${metadata.tags.join(' ')}`;
    const vec = await embedText(text);
    if (vec) {
      await db.execute(
        sql`INSERT INTO game_features (game_version_id, description_text, text_vec, content_vec, feed_eligible, embedded_at, model_versions)
            VALUES (${written.versionId}, ${text}, ${toVectorLiteral(vec)}::vector, ${toVectorLiteral(vec)}::vector, true, now(), ${JSON.stringify({ embed: process.env.EMBED_MODEL ?? 'embeddinggemma' })}::jsonb)
            ON CONFLICT (game_version_id) DO UPDATE SET text_vec = EXCLUDED.text_vec, content_vec = EXCLUDED.content_vec, feed_eligible = true, embedded_at = now()`,
      );
    }
  } catch (err) {
    console.warn('[publish] embedding skipped:', err instanceof Error ? err.message : err);
  }

  return written;
}

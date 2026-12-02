import { and, desc, eq, isNull } from 'drizzle-orm';
import { chatMessages, games, studioThreads } from '@playloop/db';
import type { getDb } from './db';

export type StudioDb = ReturnType<typeof getDb>;

export function ownedThread(userId: string, threadId: string) {
  return and(eq(studioThreads.id, threadId), eq(studioThreads.userId, userId));
}

export async function resolveThread(db: StudioDb, input: { userId: string; threadId?: string | null; gameId?: string | null; prompt: string }) {
  if (input.threadId) {
    const [thread] = await db.select().from(studioThreads).where(ownedThread(input.userId, input.threadId)).limit(1);
    return thread ?? null;
  }
  const title = input.prompt.trim().replace(/\s+/g, ' ').slice(0, 80) || 'Untitled chat';
  if (!input.gameId) {
    const [created] = await db.insert(studioThreads).values({ title, userId: input.userId }).returning();
    return created ?? null;
  }
  const gameId = input.gameId;
  return db.transaction(async (tx: StudioDb) => {
    const [game] = await tx.select({ id: games.id }).from(games)
      .where(and(eq(games.id, gameId), eq(games.creatorId, input.userId), isNull(games.deletedAt))).limit(1).for('update');
    if (!game) return null;
    const [created] = await tx.insert(studioThreads).values({ title, userId: input.userId, gameId })
      .onConflictDoNothing({ target: studioThreads.gameId }).returning();
    if (created) return created;
    const [existing] = await tx.select().from(studioThreads)
      .where(and(eq(studioThreads.gameId, gameId), eq(studioThreads.userId, input.userId))).limit(1);
    return existing ?? null;
  });
}

export async function recentCreatorTurns(db: StudioDb, threadId: string) {
  const rows = await db.select({ content: chatMessages.content }).from(chatMessages)
    .where(and(eq(chatMessages.threadId, threadId), eq(chatMessages.role, 'user')))
    .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id)).limit(8);
  return rows.map(({ content }) => content).reverse();
}

export async function appendStudioTurn(db: StudioDb, owner: string, threadId: string, turn: Omit<typeof chatMessages.$inferInsert, 'threadId' | 'userId'>) {
  return db.transaction(async (tx: StudioDb) => {
    const [thread] = await tx.update(studioThreads).set({ updatedAt: new Date() }).where(ownedThread(owner, threadId)).returning({ id: studioThreads.id });
    if (!thread) return false;
    await tx.insert(chatMessages).values({ ...turn, threadId, userId: owner });
    return true;
  });
}

import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import * as schema from '@playloop/db';
import { getDb } from '@/lib/db';
import { auth } from '../../../auth';
import { GameShareScreen } from '@/components/GameShareScreen';
import { playOriginFor } from '@/lib/play-origin';

export const dynamic = 'force-dynamic';

type PageProps = { params: Promise<{ id: string }> };

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadGame(id: string, viewerId?: string) {
  if (!uuidRe.test(id)) return null;
  const db = getDb();
  const rows = await db
    .select({
      game: schema.games,
      creatorHandle: schema.users.handle,
      creatorDisplayName: schema.users.displayName,
      artifactSha256: schema.gameVersions.artifactSha256,
      manifest: schema.gameVersions.manifest,
      posterKey: schema.gameVersions.posterKey,
    })
    .from(schema.games)
    .leftJoin(schema.users, eq(schema.users.id, schema.games.creatorId))
    .leftJoin(schema.gameVersions, eq(schema.gameVersions.id, schema.games.publishedVersionId))
    .where(eq(schema.games.id, id))
    .limit(1);
  const row = rows[0];
  if (!row || row.game.deletedAt) return null;

  const playOrigin = playOriginFor((await headers()).get('host'));

  let forkedFrom: { id: string; title: string } | null = null;
  if (row.game.forkedFromGameId) {
    const parents = await db
      .select({ id: schema.games.id, title: schema.games.title })
      .from(schema.games)
      .where(eq(schema.games.id, row.game.forkedFromGameId))
      .limit(1);
    const parent = parents[0];
    forkedFrom = parent
      ? { id: parent.id, title: parent.title }
      : { id: row.game.forkedFromGameId, title: 'a game' };
  }

  return {
    game: {
      id: row.game.id,
      title: row.game.title,
      description: row.game.description,
      tags: row.game.tags ?? [],
      orientation: (row.manifest as { orientation?: string } | null)?.orientation ?? row.game.orientation,
      counts: {
        likes: row.game.likeCount,
        saves: row.game.saveCount,
        comments: row.game.commentCount,
        plays: row.game.playCount,
        remixes: row.game.remixCount,
      },
      creator: {
        id: row.game.creatorId,
        handle: row.creatorHandle ?? 'unknown',
        displayName: row.creatorDisplayName,
      },
      artifactUrl: row.artifactSha256 ? `${playOrigin}/v/${row.artifactSha256}.html` : null,
      posterUrl: row.posterKey ?? null,
      forkedFrom,
      viewer: await loadViewerState(row.game.id, row.game.creatorId, viewerId),
    },
  };
}

/** Real like/save/follow state for the current visitor (was hardcoded false). */
async function loadViewerState(gameId: string, creatorId: string, viewerId?: string) {
  if (!viewerId) return { liked: false, saved: false, followsCreator: false };
  const db = getDb();
  const [like] = await db
    .select({ userId: schema.likes.userId })
    .from(schema.likes)
    .where(and(eq(schema.likes.gameId, gameId), eq(schema.likes.userId, viewerId)))
    .limit(1);
  const [save] = await db
    .select({ userId: schema.saves.userId })
    .from(schema.saves)
    .where(and(eq(schema.saves.gameId, gameId), eq(schema.saves.userId, viewerId)))
    .limit(1);
  const [follow] = await db
    .select({ followerId: schema.follows.followerId })
    .from(schema.follows)
    .where(and(eq(schema.follows.followeeId, creatorId), eq(schema.follows.followerId, viewerId)))
    .limit(1);
  return { liked: Boolean(like), saved: Boolean(save), followsCreator: Boolean(follow) };
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const loaded = await loadGame(id);
  if (!loaded) return { title: 'Game not found — FlickBit' };
  const { game } = loaded;
  return {
    title: `${game.title} — FlickBit`,
    description: game.description || `Play ${game.title} on FlickBit.`,
    openGraph: {
      title: `${game.title} — FlickBit`,
      description: game.description || `Play ${game.title} on FlickBit.`,
      type: 'website',
      images: game.posterUrl ? [{ url: game.posterUrl }] : undefined,
    },
    twitter: {
      card: game.posterUrl ? 'summary_large_image' : 'summary',
      title: `${game.title} — FlickBit`,
      description: game.description || `Play ${game.title} on FlickBit.`,
    },
  };
}

export default async function GameSharePage({ params }: PageProps) {
  const { id } = await params;
  const session = (await auth()) as { user?: { id?: string | null } | null } | null;
  const loaded = await loadGame(id, session?.user?.id ?? undefined);
  if (!loaded) notFound();
  return <GameShareScreen game={loaded.game} />;
}

'use server';

/**
 * Feed data access (server action).
 *
 * Real DB-backed feed: pulls candidates from `@playloop/recsys` (trending /
 * fresh / social / explore -> ranker -> MMR diversify) and hydrates the cards
 * from Postgres. Returns an empty page (never fake games) when nothing is
 * published or the DB is unreachable, so the UI shows an honest empty state.
 */

import { headers } from 'next/headers';
import { fetchFeedPage } from '@playloop/recsys';
import { auth } from '../../auth';
import { getDb } from './db';
import { playOriginFor } from './play-origin';

export type GameCard = {
  id: string;
  versionId: string;
  title: string;
  description: string;
  tags: string[];
  creator: { id: string; handle: string; avatar: string | null };
  artifactUrl: string;
  posterUrl: string | null;
  counts: { likes: number; saves: number; comments: number; plays: number };
  viewer: { liked: boolean; saved: boolean; followsCreator: boolean };
  forkedFrom?: { id: string; title: string } | null;
  /** Primary tag, used by the client for ambient theming/analytics. */
  primaryTag?: string;
  /** Declared input, so the first frame can explain itself. */
  controls?: string;
  orientation?: 'portrait' | 'landscape' | 'any';
  hint?: string;
  /** Engine the game pins, so the feed can prefetch it before the card arrives. */
  runtime?: string;
  runtimeVersion?: string;
};

export type FeedPage = {
  items: GameCard[];
  cursor: string | null;
};

const PAGE_SIZE = 10;

export async function fetchFeedGames(cursor?: string): Promise<FeedPage> {
  const session = await auth();
  // The artifact URL must be reachable from the device that asked. A phone on the same
  // wifi cannot resolve "localhost:3001" — it means the phone. Outside a request (a unit
  // test, a background job) there is no host to mirror, and localhost is the right guess.
  let host: string | null = null;
  try {
    host = (await headers()).get('host');
  } catch {
    host = null;
  }
  const playOrigin = playOriginFor(host);

  let page;
  try {
    page = await fetchFeedPage(getDb(), {
      userId: session?.user?.id,
      cursor,
      limit: PAGE_SIZE,
      playOrigin,
    });
  } catch (err) {
    // Swallowing this turned a backend outage into "No games yet — be the
    // first to create one". Let the client show a real error state — but log one
    // line, not the whole CTE and its stack.
    const e = err as { code?: string; cause?: { code?: string }; message?: string };
    const first = (e.message ?? '').split(String.fromCharCode(10))[0] ?? '';
    console.error(`[feed] query failed (${e.code ?? e.cause?.code ?? 'unknown'}): ${first.slice(0, 160)}`);
    throw err;
  }

  return {
    items: page.items.map((c) => ({ ...c, primaryTag: c.tags[0] })),
    cursor: page.cursor,
  };
}

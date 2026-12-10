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
  /** Engine this game was built against; absent means the inlined micro shim. */
  /** Declared input mechanism; the feed shows a first-frame legend from it. */
  controls?: string;
  orientation?: 'portrait' | 'landscape' | 'any';
  /** One line saying what the input does, shown before the first touch. */
  hint?: string;
  runtime?: string;
  runtimeVersion?: string;
};

export type FeedPage = {
  items: GameCard[];
  cursor: string | null;
};

export type Candidate = {
  gameId: string;
  source: 'content' | 'social' | 'trending' | 'fresh' | 'explore';
  score: number;
  tags?: string[];
  createdAt?: Date;
  qualityScore?: number;
  baseEngagement?: number;
};

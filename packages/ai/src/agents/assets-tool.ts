import { CATEGORIES, searchAssets, type AssetRecord } from '@playloop/assets';
import type { Trace } from '../trace';

export type CatalogueItem = {
  id: string;
  kind: string;
  width?: number;
  height?: number;
  file: string;
  tags: string[];
  category?: string;
  selfContained?: boolean;
};

/**
 * Live `@playloop/assets` search over the full on-disk catalogue (not just a
 * static 24-item shortlist). Logs every query cleanly into Trace v2.
 */
export function searchAssetCatalogue(
  catalogue: CatalogueItem[],
  args: { query?: string; category?: string; kind?: string; limit?: number },
  trace?: Trace,
): Array<{
  id: string;
  kind: string;
  category?: string;
  url: string;
  file: string;
  width?: number;
  height?: number;
  tags: string[];
  selfContained?: boolean;
}> {
  const limit = Math.max(1, Math.min(30, args.limit ?? 12));
  let pool = catalogue;
  if (args.category) {
    pool = pool.filter((a) => a.category?.toLowerCase() === args.category!.toLowerCase());
  }
  if (args.kind) {
    pool = pool.filter((a) => a.kind.toLowerCase() === args.kind!.toLowerCase());
  }

  const indexed = pool.map((a) => ({ name: a.id, ...a })) as unknown as AssetRecord[];
  const ranked = args.query?.trim()
    ? (searchAssets({ version: 1, assets: indexed }, { text: args.query, limit }) as unknown as CatalogueItem[])
    : pool.slice(0, limit);

  const results = ranked.slice(0, limit).map((a) => ({
    id: a.id,
    kind: a.kind,
    ...(a.category ? { category: a.category } : {}),
    url: `/a/${a.file}`,
    file: a.file,
    ...(a.width ? { width: a.width } : {}),
    ...(a.height ? { height: a.height } : {}),
    tags: a.tags.slice(0, 6),
    ...(a.selfContained !== undefined ? { selfContained: a.selfContained } : {}),
  }));

  trace?.assetQuery({
    tool: 'search_assets',
    ...(args.query ? { query: args.query } : {}),
    ...(args.category ? { category: args.category } : {}),
    resultsCount: results.length,
    selectedFiles: results.slice(0, 8).map((r) => r.file),
  });
  return results;
}

export function listAssetCategories(catalogue: CatalogueItem[], trace?: Trace): Array<{ category: string; count: number; contactSheet: string }> {
  const counts = new Map<string, number>();
  for (const cat of CATEGORIES) counts.set(cat, 0);
  for (const item of catalogue) {
    const key = item.category ?? item.kind ?? 'misc';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const out = [...counts.entries()]
    .filter(([, count]) => count > 0)
    .map(([category, count]) => ({
      category,
      count,
      contactSheet: `/a/sheet-${category.replace(/\//g, '-')}.webp`,
    }));

  trace?.assetQuery({ tool: 'list_asset_categories', resultsCount: out.length });
  return out;
}

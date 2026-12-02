import { createHash } from 'node:crypto';
import { classify } from './browse';
import { inlineGltfAssets } from './gltf';
import type { AssetCategory } from './registry';
/**
 * Ingest: raw file -> optimised, content-addressed, licence-tagged asset.
 *
 * Idempotent by construction: the output file name is the hash of the optimised
 * bytes, so re-running over an unchanged source writes nothing and a changed
 * source writes a new file instead of overwriting a cached one.
 */
import { mkdir, readdir, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { optimizeImage } from './optimize';
import { hasFfmpeg, optimizeAudio } from './audio';
import { CC0, parseIndex, type AssetIndex, type AssetKind, type AssetRecord, type Licence } from './registry';
import { renderStarter, starterPack } from './starter';
import { renderSound, starterSounds } from './sounds';

export type IngestEntry = {
  id: string;
  name: string;
  kind: AssetKind;
  tags: string[];
  buffer: Buffer;
  licence?: Licence;
  source?: string;
  sourceUrl?: string;
  /** Browse category. Defaults to one inferred from id/kind/tags. */
  category?: AssetCategory;
  /** Directory the source file came from, for resolving a model's external uris. */
  sourceDir?: string;
};

export type IngestResult = {
  index: AssetIndex;
  written: number;
  skipped: number;
  totalBytes: number;
  records: AssetRecord[];
};

async function readIndexFile(indexPath: string): Promise<AssetIndex> {
  if (!existsSync(indexPath)) return { version: 1, assets: [] };
  try {
    return parseIndex(JSON.parse(await readFile(indexPath, 'utf8')));
  } catch {
    return { version: 1, assets: [] };
  }
}

export async function ingest(
  entries: IngestEntry[],
  options: { outDir: string; indexFile?: string; prune?: boolean },
): Promise<IngestResult> {
  const outDir = options.outDir;
  const indexFile = options.indexFile ?? path.join(outDir, 'index.json');
  await mkdir(outDir, { recursive: true });

  const existing = await readIndexFile(indexFile);
  const byId = new Map(existing.assets.map((a) => [a.id, a]));
  const records: AssetRecord[] = [];
  let written = 0;
  let skipped = 0;
  const audioOk = entries.some((e) => e.kind === 'sfx' || e.kind === 'music') ? await hasFfmpeg() : false;

  for (let entry of entries) {
    const category =
      entry.category ??
      classify(
        { id: entry.id, name: entry.name, kind: entry.kind, tags: entry.tags, file: entry.id },
        entry.source ?? '',
      );
    if (entry.kind === 'sfx' || entry.kind === 'music') {
      if (!audioOk) {
        console.log(`[assets] ${entry.id}: no ffmpeg, audio skipped`);
        continue;
      }
      const encoded = await optimizeAudio(entry.buffer, {
        bitrateKbps: entry.kind === 'music' ? 64 : 48,
      });
      const audioTarget = path.join(outDir, encoded.file);
      if (!existsSync(audioTarget)) {
        await writeFile(audioTarget, encoded.data);
        written += 1;
      } else {
        skipped += 1;
      }
      records.push({
        id: entry.id,
        name: entry.name,
        kind: entry.kind,
        tags: entry.tags,
        sha256: encoded.sha256,
        file: encoded.file,
        bytes: encoded.bytes,
        pixelArt: false,
        category,
        runtime: ['micro', 'phaser4', 'babylon', 'ludra'],
        licence: entry.licence ?? CC0,
        source: entry.source ?? 'starter',
      });
      byId.set(entry.id, records[records.length - 1]!);
      continue;
    }

    // A GLB is already a packed binary container: re-encoding it would mean
    // re-exporting meshes, which is a modelling decision, not a compression one.
    // Publish it byte-for-byte under its content hash, exactly like a texture.
    const head = Buffer.from(entry.buffer.subarray(0, 4)).toString('latin1');
    if (entry.kind === 'model' || head === 'glTF') {
      // Kenney kits reference a shared colormap texture; inline it so the model is
      // one file that loads from /a/ alone.
      const inlinedModel = await inlineGltfAssets(entry.buffer, entry.sourceDir ?? outDir);
      if (inlinedModel.inlined.length > 0) {
        console.log(`[assets] ${entry.id}: inlined ${inlinedModel.inlined.length} texture(s)`);
      }
      if (inlinedModel.missing.length > 0) {
        console.log(`[assets] ${entry.id}: still references ${inlinedModel.missing.join(', ')} — skipping`);
        skipped += 1;
        continue;
      }
      entry = { ...entry, buffer: inlinedModel.data };
      const sha = createHash('sha256').update(entry.buffer).digest('hex');
      const file = `${sha.slice(0, 16)}.glb`;
      const modelTarget = path.join(outDir, file);
      if (!existsSync(modelTarget)) {
        await writeFile(modelTarget, entry.buffer);
        written += 1;
      } else {
        skipped += 1;
      }
      const modelRecord: AssetRecord = {
        id: entry.id,
        name: entry.name,
        kind: entry.kind,
        tags: entry.tags,
        sha256: sha,
        file,
        bytes: entry.buffer.byteLength,
        pixelArt: false,
        category,
        runtime: ['babylon'],
        licence: entry.licence ?? CC0,
        source: entry.source ?? 'starter',
      };
      records.push(modelRecord);
      byId.set(entry.id, modelRecord);
      continue;
    }

    const optimised = await optimizeImage(entry.buffer, { kind: entry.kind });
    const target = path.join(outDir, optimised.file);
    const already = byId.get(entry.id);

    if (!existsSync(target)) {
      await writeFile(target, optimised.data);
      written += 1;
    } else {
      skipped += 1;
    }

    const record: AssetRecord = {
      id: entry.id,
      name: entry.name,
      kind: entry.kind,
      tags: entry.tags,
      sha256: optimised.sha256,
      file: optimised.file,
      bytes: optimised.bytes,
      ...(optimised.width ? { width: optimised.width } : {}),
      ...(optimised.height ? { height: optimised.height } : {}),
      pixelArt: optimised.pixelArt,
      category,
      runtime: ['micro', 'phaser4', 'babylon', 'ludra'],
      licence: entry.licence ?? CC0,
      source: entry.source ?? 'starter',
      ...(entry.sourceUrl ? { sourceUrl: entry.sourceUrl } : {}),
    };
    records.push(record);
    byId.set(record.id, record);
    // Keep the old record's identity stable in the log; the hash is what matters.
    void already;
  }

  // Assets whose bytes changed under a new encoder leave the old file behind.
  // Prune only content-addressed names, never anything else in the directory.
  if (options.prune) {
    // Keep everything the *merged* index references, not just this batch — a
    // starter-pack run must not delete the Kenney files imported before it.
    const keep = new Set([...byId.values()].map((r) => r.file));
    for (const file of await readdir(outDir)) {
      if (!/^[0-9a-f]{16}\.(webp|png|ogg|mp3|glb)$/.test(file)) continue;
      if (keep.has(file)) continue;
      await rm(path.join(outDir, file), { force: true });
    }
  }

  const assets = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  const index: AssetIndex = { version: 1, assets };
  await writeFile(indexFile, `${JSON.stringify(index, null, 2)}\n`);

  return {
    index,
    written,
    skipped,
    totalBytes: assets.reduce((sum, a) => sum + a.bytes, 0),
    records,
  };
}

/** The bundled starter pack — the vocabulary every new install begins with. */
export async function ingestStarter(options: { outDir: string }): Promise<IngestResult> {
  const entries: IngestEntry[] = [];
  for (const item of starterPack()) {
    entries.push({
      id: item.id,
      name: item.name,
      kind: item.kind,
      tags: item.tags,
      buffer: await renderStarter(item),
      source: 'flickbit-starter',
      licence: CC0,
    });
  }
  for (const sound of starterSounds()) {
    entries.push({
      id: sound.id,
      name: sound.name,
      kind: 'sfx',
      tags: sound.tags,
      buffer: renderSound(sound),
      source: 'flickbit-starter',
      licence: CC0,
    });
  }
  return ingest(entries, options);
}

/** Walk a directory of files (a Kenney pack, creator uploads) into ingest entries. */
export async function entriesFromDirectory(
  dir: string,
  options: { kind: AssetKind; licence: Licence; source: string; tags?: string[] },
): Promise<IngestEntry[]> {
  const files = (await readdir(dir)).filter((f) => /\.(png|jpe?g|webp|svg)$/i.test(f));
  const entries: IngestEntry[] = [];
  for (const file of files) {
    const full = path.join(dir, file);
    const info = await stat(full);
    if (!info.isFile()) continue;
    const id = file.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    entries.push({
      id,
      name: id.replace(/_/g, ' '),
      kind: options.kind,
      tags: [...(options.tags ?? []), 'imported'],
      buffer: await readFile(full),
      licence: options.licence,
      source: options.source,
    });
  }
  return entries;
}

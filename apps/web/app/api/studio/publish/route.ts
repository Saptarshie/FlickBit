import { playOriginFor } from '@/lib/play-origin';
import { z } from 'zod';

import { extractManifest } from '@playloop/gamekit';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { artifactsDir } from '@/lib/artifacts';
import { getDb } from '@/lib/db';
import { humanizeDbError } from '@/lib/db-errors';
import { clearPendingBuild, readPendingBuild } from '@/lib/pending-builds';
import { PublishTargetGone, publishArtifact } from '@/lib/publish';

import { resolveViewer, SESSION_STALE } from '@/lib/session';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({ sha: z.string().regex(/^[0-9a-f]{64}$/), jobId: z.uuid().optional() });

/**
 * Finish publishing a build whose database write failed.
 *
 *   POST /api/studio/publish { sha }
 *
 * The artifact and its metadata are already on disk; this only re-runs the
 * database part, idempotently. It is what the studio's "Retry publishing"
 * button calls, so a transient database error never costs another generation.
 */
export async function POST(req: Request) {
  let input: z.infer<typeof bodySchema>;
  try {
    input = bodySchema.parse(await req.json());
  } catch {
    return Response.json({ error: { code: 'validation_error', message: 'Send { sha }' } }, { status: 400 });
  }
  const { sha, jobId } = input;

  const viewer = await resolveViewer();
  if (viewer.kind === 'anonymous') {
    return Response.json({ error: { code: 'unauthorized', message: 'Sign in to publish' } }, { status: 401 });
  }
  if (viewer.kind === 'stale') {
    return Response.json({ error: SESSION_STALE }, { status: 401 });
  }

  let markerJob = jobId;
  let pending = await readPendingBuild(sha, jobId);
  if (!pending && jobId) {
    // Compatibility with markers created by the preceding release.
    const legacy = await readPendingBuild(sha);
    if (legacy?.jobId === jobId) { pending = legacy; markerJob = undefined; }
  }
  if (!pending) {
    return Response.json(
      { error: { code: 'not_found', message: 'That build is no longer waiting to be published.' } },
      { status: 404 },
    );
  }
  if (pending.creatorId !== viewer.userId) {
    return Response.json({ error: { code: 'forbidden', message: 'That build belongs to someone else.' } }, { status: 403 });
  }

  // The HTML must still be on disk; it is written before the publish attempt.
  let html: string;
  try {
    html = await readFile(path.join(artifactsDir(), `${sha}.html`), 'utf8');
  } catch {
    await clearPendingBuild(sha, markerJob);
    return Response.json(
      { error: { code: 'missing_source', message: 'The build file is gone — generate it again.' } },
      { status: 409 },
    );
  }

  try {
    const db = getDb();
    const manifest = extractManifest(html);
    const result = await publishArtifact(db, {
      creatorId: viewer.userId,
      sha256: sha,
      bytes: pending.bytes,
      metadata: pending.metadata,
      spec: pending.spec,
      manifest: manifest ?? {},
      gameId: pending.gameId ?? null,
      threadId: pending.threadId ?? null,
      delivery: pending.jobId && pending.threadId ? { jobId: pending.jobId,
        reply: `Published “${pending.metadata.title}” after retrying delivery.` } : undefined,
      forkedFromId: pending.forkedFromId ?? null,
    });
    await clearPendingBuild(sha, markerJob).catch(() => console.warn('[publish] marker cleanup failed', jobId));
    const playOrigin = playOriginFor(req.headers.get('host'));
    return Response.json({
      data: {
        gameId: result.gameId,
        threadId: pending.threadId ?? null,
        versionId: result.versionId,
        versionNo: result.versionNo,
        artifactUrl: `${playOrigin}/v/${sha}.html`,
        orientation: manifest?.orientation,
      },
    });
  } catch (err) {
    if (err instanceof PublishTargetGone) {
      return Response.json({ error: { code: 'target_changed', message: err.message } }, { status: 409 });
    }
    const human = humanizeDbError(err);
    console.error('[publish] retry failed:', human.detail);
    return Response.json(
      { error: { code: human.code, message: human.message, retryable: human.retryable } },
      { status: 500 },
    );
  }
}

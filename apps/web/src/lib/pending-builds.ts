import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { artifactsDir } from '@/lib/artifacts';

/**
 * A finished build whose database write failed.
 *
 * Generation costs minutes and the artifact is already on disk, so a transient
 * database problem must not throw it away. The marker keeps exactly what the
 * publish step needs; `POST /api/studio/publish` reads it back and finishes the
 * job without regenerating anything.
 */
export type PendingBuild = {
  sha256: string;
  bytes: number;
  code?: string;
  metadata: { title: string; description: string; tags: string[] };
  spec?: unknown;
  gameId?: string | null;
  threadId?: string | null;
  jobId?: string | null;
  forkedFromId?: string | null;
  creatorId: string;
  createdAt: number;
};

const pendingDir = () => path.join(artifactsDir(), '..', 'pending');
function pendingPath(sha: string, jobId?: string | null) {
  if (!/^[0-9a-f]{64}$/.test(sha) || (jobId && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(jobId))) {
    throw new Error('Invalid pending build key');
  }
  return path.join(pendingDir(), `${sha}${jobId ? `.${jobId}` : ''}.json`);
}

/** Only the shape we need is persisted; the HTML stays in the artifact store. */
export async function savePendingBuild(
  build: { sha256: string; bytes: number; metadata: PendingBuild['metadata']; spec?: unknown },
  meta: Pick<PendingBuild, 'gameId' | 'threadId' | 'jobId' | 'forkedFromId' | 'creatorId'>,
): Promise<void> {
  const dir = pendingDir();
  await mkdir(dir, { recursive: true });
  const record: PendingBuild = {
    sha256: build.sha256,
    bytes: build.bytes,
    metadata: build.metadata,
    spec: build.spec,
    gameId: meta.gameId ?? null,
    threadId: meta.threadId ?? null,
    jobId: meta.jobId ?? null,
    forkedFromId: meta.forkedFromId ?? null,
    creatorId: meta.creatorId,
    createdAt: Date.now(),
  };
  await writeFile(pendingPath(build.sha256, meta.jobId), JSON.stringify(record), 'utf8');
}

export async function readPendingBuild(sha256: string, jobId?: string | null): Promise<PendingBuild | null> {
  try {
    const raw = await readFile(pendingPath(sha256, jobId), 'utf8');
    const record = JSON.parse(raw) as PendingBuild;
    return record.sha256 === sha256 && (!jobId || record.jobId === jobId) ? record : null;
  } catch {
    return null;
  }
}

export async function clearPendingBuild(sha256: string, jobId?: string | null): Promise<void> {
  await rm(pendingPath(sha256, jobId), { force: true });
}

import { and, desc, eq } from 'drizzle-orm';
import { generationJobs } from '@playloop/db';
import { checkpointStage, type BuildCheckpoint } from '@playloop/ai';
import type { StudioDb } from './studio-threads';

export const STUDIO_MAX_DURATION_SECONDS = 7200;

export async function latestStudioJob(db: StudioDb, userId: string, threadId: string, lock = false) {
  const query = db.select().from(generationJobs)
    .where(and(eq(generationJobs.threadId, threadId), eq(generationJobs.userId, userId)))
    .orderBy(desc(generationJobs.createdAt), desc(generationJobs.id)).limit(1);
  const [job] = await (lock ? query.for('update') : query);
  return job;
}

export function decodeCheckpoint(value: unknown): BuildCheckpoint | undefined {
  // Only the pipeline writes this private column. Never interpret a trace or client data as state.
  const checkpoint = value as Partial<BuildCheckpoint> | null;
  return (checkpoint?.version === 1 || checkpoint?.version === 2) && checkpoint.spec?.coreMechanic
    ? checkpoint as BuildCheckpoint
    : undefined;
}

export function isActiveStudioJob(job: { status: string; createdAt: Date }) {
  return job.status === 'running' && Date.now() - job.createdAt.getTime() < (STUDIO_MAX_DURATION_SECONDS + 30) * 1000;
}

export function studioRecovery(job: NonNullable<Awaited<ReturnType<typeof latestStudioJob>>>) {
  const checkpoint = decodeCheckpoint(job.studioCheckpoint);
  const error = job.error as { message?: string; pendingSha?: string } | null;
  const active = isActiveStudioJob(job);
  const recoverable = Boolean(job.studioRequest) && !active && job.status !== 'succeeded';
  return {
    id: job.id, status: job.status, traceId: job.traceId, request: job.studioRequest,
    error, createdAt: job.createdAt, active,
    resumeStage: recoverable && checkpoint ? checkpointStage(checkpoint) : null,
    canRestart: recoverable && job.studioCheckpoint === null && !error?.pendingSha,
  };
}

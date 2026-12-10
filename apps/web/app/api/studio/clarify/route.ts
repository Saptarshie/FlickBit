/**
 * The front desk, before the build.
 *
 * The studio used to send whatever was typed straight into an eight-minute generation, so
 * "g" became a stranger's guess. This answers first: is this a brief, and if not, what is
 * the smallest question that would make it one?
 *
 * It is deliberately cheap — one short completion, no tools — and it never blocks: if the
 * model is down or answers nonsense, the caller is told the brief is ready.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { MAX_PROMPT_LENGTH } from '@/lib/generation-quota';
import { checkBrief, isResumeIntent, providerForModel, resolveExistingThreadTurn } from '@playloop/ai';
import { enforceRateLimit, requireUser, wrap } from '@/lib/api-helpers';
import { getDb } from '@/lib/db';
import { appendStudioTurn, recentCreatorTurns, resolveThread } from '@/lib/studio-threads';
import { decodeCheckpoint, latestStudioJob, studioRecovery } from '@/lib/studio-checkpoints';
import { defaultModelId, resolveStudioModel, resolveThinking } from '@/lib/studio-models';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleClarification(req, undefined as never);
}

const handleClarification = wrap(async (req) => {
  const userId = await requireUser(req);
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: { code: 'bad_request', message: 'Expected JSON.' } }, { status: 400 });
  }
  const parsed = z.object({
    prompt: z.string().trim().min(1).max(MAX_PROMPT_LENGTH),
    threadId: z.uuid().optional(),
    earlierBrief: z.string().trim().max(MAX_PROMPT_LENGTH).optional(),
    model: z.string().max(120).optional(),
    thinking: z.string().max(16).optional(),
  }).safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'validation_error', message: 'Invalid Studio brief or settings.' } }, { status: 400 });
  }
  const body = parsed.data;
  enforceRateLimit(userId, 'studio-clarify', 30, 60_000, 'brief checks');
  const db = getDb();
  const thread = await resolveThread(db, { userId, threadId: body.threadId, prompt: body.prompt });
  if (!thread) return NextResponse.json({ error: { code: 'not_found', message: 'Chat not found.' } }, { status: 404 });
  const requested = typeof body.model === 'string' ? body.model : defaultModelId();
  const model = resolveStudioModel(requested) ?? resolveStudioModel(defaultModelId());
  const provider = model ? providerForModel(model.id) : null;

  const effort = resolveThinking(typeof body.thinking === 'string' ? body.thinking : null);
  // The front desk is one short completion: the cheapest level is the right default here
  // unless the creator picked something else.
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(60_000)]);
  const tuned = provider ? {
    generateText: (text: string, options: Parameters<typeof provider.generateText>[1] = {}) =>
      provider.generateText(text, { ...options, signal, ...(effort === 'default' ? {} : { effort }) }),
  } : null;
  const lastJob = body.threadId ? await latestStudioJob(db, userId, thread.id) : undefined;
  if (lastJob && lastJob.status !== 'succeeded') {
    const recovery = studioRecovery(lastJob);
    const resume = !recovery.error?.pendingSha && recovery.resumeStage && tuned && await isResumeIntent(body.prompt, tuned);
    req.signal.throwIfAborted();
    // A failed classifier must not fall through to a fresh generation.
    return NextResponse.json({ ready: false, questions: [], threadId: thread.id, recovery, resumeJobId: resume ? recovery.id : undefined });
  }
  const history = body.earlierBrief ? [body.earlierBrief] : await recentCreatorTurns(db, thread.id);
  if (!await appendStudioTurn(db, userId, thread.id, { role: 'user', content: body.prompt })) {
    return NextResponse.json({ error: { code: 'not_found', message: 'Chat not found.' } }, { status: 404 });
  }
  if (!tuned) return NextResponse.json({ ready: true, questions: [], threadId: thread.id });
  const priorCheckpoint = lastJob?.status === 'succeeded' ? decodeCheckpoint(lastJob.studioCheckpoint) : undefined;
  if (priorCheckpoint) {
    const resolved = await resolveExistingThreadTurn(body.prompt, tuned, {
      vfs: priorCheckpoint.vfs,
      codePreview: priorCheckpoint.code,
      history,
    });
    if (resolved.intent === 'question') {
      await appendStudioTurn(db, userId, thread.id, {
        role: 'assistant',
        content: resolved.answer,
        details: { directReply: true },
      });
      return NextResponse.json({ ready: false, questions: [], directReply: resolved.answer, threadId: thread.id });
    }
  }
  const check = await checkBrief(body.prompt, tuned, history);
  if (check.questions.length) {
    await appendStudioTurn(db, userId, thread.id, {
      role: 'assistant', content: 'Before I build: ' + check.questions.map((question) => question.question).join(' '),
      details: { prompt: body.prompt, earlierBrief: body.earlierBrief, questions: check.questions },
    });
  }
  return NextResponse.json({ ...check, threadId: thread.id });
});

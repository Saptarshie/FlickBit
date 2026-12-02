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
import { checkBrief, providerForModel } from '@playloop/ai';
import { auth } from '../../../../auth';
import { defaultModelId, resolveStudioModel } from '@/lib/studio-models';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: { code: 'unauthorized', message: 'Sign in to create.' } }, { status: 401 });
  }

  let body: { prompt?: unknown; model?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { code: 'bad_request', message: 'Expected JSON.' } }, { status: 400 });
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (prompt.length === 0) {
    return NextResponse.json({ ready: true, questions: [] });
  }

  const requested = typeof body.model === 'string' ? body.model : defaultModelId();
  const model = resolveStudioModel(requested) ?? resolveStudioModel(defaultModelId());
  const provider = model ? providerForModel(model.id) : null;
  if (!provider) {
    // No model configured: the studio still has to work, so it proceeds.
    return NextResponse.json({ ready: true, questions: [] });
  }

  const check = await checkBrief(prompt, provider);
  return NextResponse.json(check);
}

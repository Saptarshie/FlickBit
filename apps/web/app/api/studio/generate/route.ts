import { playOriginFor } from '@/lib/play-origin';
import { resolveStudioModel, resolveThinking } from '@/lib/studio-models';
import { z } from 'zod';
import { NextRequest } from 'next/server';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { finished } from 'node:stream/promises';
import path from 'node:path';
import { resolveViewer, SESSION_STALE } from '@/lib/session';
import { humanizeDbError } from '@/lib/db-errors';
import { extractManifest } from '@playloop/gamekit';
import { PublishTargetGone, publishArtifact } from '@/lib/publish';
import { savePendingBuild } from '@/lib/pending-builds';
import { getDb } from '@/lib/db';
import { appendStudioTurn, ownedThread, recentCreatorTurns, resolveThread, type StudioDb } from '@/lib/studio-threads';
import { artifactsDir } from '@/lib/artifacts';
import { MAX_PROMPT_LENGTH, takeGenerationSlot } from '@/lib/generation-quota';
import * as schema from '@playloop/db';
import { and, eq, isNull } from 'drizzle-orm';
import {
  MockAiProvider,
  type AiProvider,
  Trace,
  tracedProvider,
  embedText,
  providerFromEnv,
  providerForModel,
  runGenerationPipeline,
  toVectorLiteral,
  type PlaytestSummary,
  type VisualReview,
  type SmokeSummary,
} from '@playloop/ai';


export const dynamic = 'force-dynamic';
/**
 * A turn is: planner -> art director -> coder -> static gate -> runtime gate ->
 * QA -> metadata. On a large model that is several minutes, and the runtime gate
 * launches a browser. Node runtime + a generous max duration is required.
 */
export const maxDuration = 900;

const uploadsDir = () => path.join(artifactsDir(), '..', 'uploads');

const bodySchema = z.object({
  prompt: z.string(),
  earlierBrief: z.string().trim().max(MAX_PROMPT_LENGTH).optional(),
  threadId: z.uuid().nullish(),
  gameId: z.uuid().nullish(),
  templateId: z.string().max(64).nullish(),
  imageKey: z.string().max(128).nullish(),
  forkedFromId: z.uuid().nullish(),
  // Optional: the picker's model id. Validated against the studio list, not the gateway.
  model: z.string().max(120).nullish(),
  thinking: z.string().max(16).nullish(),
});

type Body = z.infer<typeof bodySchema>;

function bad(code: string, message: string, status: number) {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Runtime gate. Playwright lives in apps/play-worker (plain Node); Next cannot
 * bundle chromium-bidi, so the browser work happens over HTTP instead of being
 * imported here.
 */
async function runWorkerGate<T>(gate: 'smoke' | 'playtest' | 'capture', payload: Record<string, unknown>, signal: AbortSignal): Promise<T> {
  const playOrigin = process.env.PLAY_ORIGIN || 'http://localhost:3001';
  const token = process.env.PLAYLOOP_INTERNAL_TOKEN;
  try {
    const res = await fetch(`${playOrigin}/internal/${gate}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { 'x-internal-token': token } : {}) },
      body: JSON.stringify(payload),
      signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } catch (err) {
    signal.throwIfAborted();
    console.warn(`[studio] ${gate} unavailable:`, err instanceof Error ? err.message : err);
    throw new Error(`The ${gate} worker is unavailable. Retry once the play service is ready.`);
  }
}

type CapturedFrames = {
  start: string | null;
  play: string | null;
  over: string | null;
  width: number;
  height: number;
  notes: string[];
};

/** Read a concept image the visitor uploaded earlier into a data URL. */
async function conceptImageDataUrl(imageKey?: string): Promise<string | undefined> {
  if (!imageKey || !/^[a-z0-9-]{8,64}\.(png|jpe?g|webp|gif)$/i.test(imageKey)) return undefined;
  try {
    const bytes = await readFile(path.join(uploadsDir(), imageKey));
    const ext = path.extname(imageKey).toLowerCase().replace('.', '');
    const mime = ext === 'jpg' ? 'jpeg' : ext;
    return `data:image/${mime};base64,${bytes.toString('base64')}`;
  } catch {
    return undefined;
  }
}

export async function POST(req: NextRequest) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return bad('bad_request', 'Invalid JSON body', 400);
  }
  // Validate instead of trusting the cast: a non-uuid gameId reached the query
  // and Postgres answered 22P02, which the handler reported as a bare 500.
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return bad('validation_error', issue ? `${issue.path.join('.')}: ${issue.message}` : 'Invalid request', 400);
  }
  const body: Body = parsed.data;

  const latestPrompt = body.prompt.trim();
  if (!latestPrompt) return bad('validation_error', 'Prompt is required', 400);
  if (latestPrompt.length > MAX_PROMPT_LENGTH) {
    return bad('validation_error', `Prompt is limited to ${MAX_PROMPT_LENGTH} characters`, 400);
  }


  const viewer = await resolveViewer();
  if (viewer.kind === 'anonymous') return bad('unauthorized', 'Sign in to create a game', 401);
  if (viewer.kind === 'stale') return bad(SESSION_STALE.code, SESSION_STALE.message, 401);
  const creatorId = viewer.userId;

  const quota = takeGenerationSlot(creatorId);
  if (!quota.allowed) {
    return new Response(
      JSON.stringify({
        error: {
          code: 'rate_limited',
          message: `You have reached ${quota.limit} generations this hour. Try again later.`,
        },
      }),
      { status: 429, headers: { 'content-type': 'application/json', 'retry-after': String(quota.retryAfterSeconds) } },
    );
  }

  const db = getDb();

  // ---------------------------------------------------------------- session
  const existingThread = body.threadId ? await resolveThread(db, { userId: creatorId, threadId: body.threadId, prompt: latestPrompt }) : null;
  if (body.threadId && !existingThread) return bad('not_found', 'Chat not found', 404);
  if (body.threadId && body.gameId && existingThread?.gameId !== body.gameId) return bad('conflict', 'This chat is not linked to that game. Reopen the chat and try again.', 409);
  let gameId = body.threadId ? existingThread!.gameId : body.gameId ?? null;
  let baseCode: string | undefined;
  let versionNo = 1;
  let forkedFromId: string | null = body.forkedFromId ?? null;

  let priorSpec: unknown = null;

  if (gameId) {
    const rows = await db
      .select({
        id: schema.games.id,
        creatorId: schema.games.creatorId,
        deletedAt: schema.games.deletedAt,
        sha: schema.gameVersions.artifactSha256,
        versionNo: schema.gameVersions.versionNo,
        manifest: schema.gameVersions.manifest,
      })
      .from(schema.games)
      .leftJoin(schema.gameVersions, eq(schema.gameVersions.id, schema.games.publishedVersionId))
      .where(eq(schema.games.id, gameId))
      .limit(1);
    const row = rows[0];
    if (!row || row.deletedAt) return bad('not_found', 'Game not found', 404);
    if (row.creatorId !== creatorId) return bad('forbidden', 'You can only edit your own games', 403);
    if (row.sha) {
      try {
        baseCode = await readFile(path.join(artifactsDir(), `${row.sha}.html`), 'utf8');
        versionNo = (row.versionNo ?? 0) + 1;
        priorSpec = (row.manifest as { spec?: unknown } | null)?.spec ?? null;
      } catch {
        return bad('missing_source', 'The current build is not on disk, so it cannot be edited', 409);
      }
    }
  } else if (forkedFromId) {
    // Remix: the source game's artifact is the base the model rewrites. Without
    // this the coder only saw a title and invented an unrelated game.
    const [source] = await db
      .select({ sha: schema.gameVersions.artifactSha256, deletedAt: schema.games.deletedAt, status: schema.games.status,
        moderation: schema.games.moderation, creatorId: schema.games.creatorId })
      .from(schema.games)
      .leftJoin(schema.gameVersions, eq(schema.gameVersions.id, schema.games.publishedVersionId))
      .where(eq(schema.games.id, forkedFromId))
      .limit(1);
    if (!source || source.deletedAt || (source.creatorId !== creatorId &&
      ((source.status !== 'published' && source.status !== 'unlisted') || source.moderation === 'rejected'))) {
      return bad('not_found', 'The game you are remixing does not exist', 404);
    }
    if (!source.sha) return bad('missing_source', 'That game has no published build to remix', 409);
    try {
      baseCode = await readFile(path.join(artifactsDir(), `${source.sha}.html`), 'utf8');
    } catch {
      return bad('missing_source', 'The build to remix is not on disk', 409);
    }
  }

  const thread = existingThread ?? await resolveThread(db, { userId: creatorId, gameId, prompt: latestPrompt });
  if (!thread) return bad('not_found', 'Chat not found', 404);
  const threadId = thread.id;
  const history = await recentCreatorTurns(db, threadId);
  const alreadyRecorded = history.at(-1) === latestPrompt;
  if (alreadyRecorded) history.pop();
  const earlierBrief = !gameId ? body.earlierBrief ?? history.find((turn) => turn !== latestPrompt)?.slice(0, MAX_PROMPT_LENGTH) : undefined;
  const prompt = earlierBrief && earlierBrief !== latestPrompt
    ? `Earlier creator brief (retain its requirements unless the new message changes them):\n${earlierBrief}\n\nLatest creator message:\n${latestPrompt}`
    : latestPrompt;
  const traceId = randomUUID();
  const turnJobId = traceId;
  const ownRunningJob = and(eq(schema.generationJobs.id, turnJobId), eq(schema.generationJobs.threadId, threadId),
    eq(schema.generationJobs.status, 'running'));
  // Persist the attempt and its inputs before any paid model call.
  try {
    const persisted = await db.transaction(async (tx: StudioDb) => {
      // Use the same game → thread lock order as delivery and game removal.
      if (gameId) {
        const [current] = await tx.select({ id: schema.games.id }).from(schema.games)
          .where(and(eq(schema.games.id, gameId), eq(schema.games.creatorId, creatorId), isNull(schema.games.deletedAt)))
          .for('update').limit(1);
        if (!current) return false;
      }
      const [claimed] = await tx.update(schema.studioThreads).set({ updatedAt: new Date() })
        .where(and(ownedThread(creatorId, threadId), gameId ? eq(schema.studioThreads.gameId, gameId) : isNull(schema.studioThreads.gameId)))
        .returning({ id: schema.studioThreads.id });
      if (!claimed) return false;
      if (!alreadyRecorded) await tx.insert(schema.chatMessages).values({ threadId, gameId, userId: creatorId, role: 'user', content: latestPrompt });
      await tx.insert(schema.generationJobs).values({ id: turnJobId, threadId, traceId, userId: creatorId, gameId,
        kind: gameId ? 'edit' : forkedFromId ? 'remix_edit' : 'create', prompt, status: 'running', stage: 'starting',
        studioRequest: { prompt: latestPrompt, earlierBrief, model: body.model, thinking: body.thinking,
          templateId: body.templateId, imageKey: body.imageKey, forkedFromId } });
      return true;
    });
    if (!persisted) return bad('not_found', 'Chat not found', 404);
  } catch (err) {
    console.warn('[studio] could not record the turn:', humanizeDbError(err).code);
    return bad('studio_unavailable', 'Could not save your build request. Please retry.', 503);
  }

  // The picker sends an id; the list decides whether it is real. An unknown id falls back
  // to the default rather than being forwarded to the gateway.
  const chosenModel = resolveStudioModel(typeof body.model === 'string' ? body.model : null);
  const effort = resolveThinking(typeof body.thinking === 'string' ? body.thinking : null);
  const effortOption = effort === 'default' ? {} : { effort };

  const artifactDir = artifactsDir();
  const playOrigin = playOriginFor(req.headers.get('host'));
  const imageDataUrl = await conceptImageDataUrl(body.imageKey ?? undefined);

  const encoder = new TextEncoder();
  const stream = new TransformStream();
  const writer = stream.writable.getWriter();

  const sendEvent = async (event: string, data: unknown) => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    await writer.write(encoder.encode(payload));
  };
  let outcome: 'failed' | 'canceled' | 'succeeded' = 'failed';
  let lastStage = 'starting';

  /**
   * Stop means stop.
   *
   * The Stop button aborts the fetch, so the request signal fires; that cancels whatever
   * completion is in flight and every later one, instead of letting an orphaned build run
   * for another eight minutes and hold a generation slot.
   */
  /**
   * Every build leaves a trace: stages, model calls with their full prompt and response,
   * token counts from the gateway, gate verdicts, repair reasons. JSONL on disk, written as
   * it happens, so a cancelled or crashed build still leaves a readable record. Not in the
   * database: this is megabytes of prompt text, read by a person or a script.
   */

  const traceDir = process.env.TRACES_DIR ?? path.join(process.cwd(), '.traces');
  let traceStream: ReturnType<typeof createWriteStream> | null = null;
  try {
    await mkdir(traceDir, { recursive: true });
    traceStream = createWriteStream(path.join(traceDir, `${traceId}.jsonl`), { flags: 'ax', mode: 0o600 });
    traceStream.on('error', (err: NodeJS.ErrnoException) => console.warn('[studio] trace write failed:', traceId, err.code));
  } catch (err) {
    console.warn('[studio] tracing unavailable:', err instanceof Error ? err.message : err);
  }
  const trace = new Trace({
    id: traceId,
    sink: (line) => {
      try {
        traceStream?.write(line + '\n');
      } catch {
        /* a full disk must not fail a build */
      }
    },
  });

  trace.add('request', { threadId, jobId: turnJobId, enableSmoke: process.env.PLAYLOOP_SMOKE !== '0' && !process.env.VITEST,
    enablePlaytest: process.env.PLAYLOOP_PLAYTEST !== '0' && !process.env.VITEST });
  const cancel = new AbortController();
  if (req.signal.aborted) cancel.abort();
  else req.signal.addEventListener('abort', () => cancel.abort(), { once: true });

  (async () => {
    try {
      const live = chosenModel ? providerForModel(chosenModel.id) : providerFromEnv();
      const base = live ?? new MockAiProvider();
      const guarded: AiProvider = {
        generateText: async (prompt, options = {}) => {
          if (cancel.signal.aborted) throw new Error('cancelled by the creator');
          return base.generateText(prompt, { ...effortOption, ...options, signal: options.signal ? AbortSignal.any([options.signal, cancel.signal]) : cancel.signal });
        },
      };
      const provider = tracedProvider(guarded, trace, {
        model: chosenModel?.id ?? process.env.LLM_MODEL,
        effort,
      });
      await sendEvent('session', { threadId, traceId });
      await sendEvent('progress', {
        stage: 'spec',
        message: live
          ? `Planning with ${chosenModel?.label ?? process.env.LLM_MODEL}`
          : 'LLM not configured — using the offline template provider',
        progressPercent: 5,
      });

      const startedAt = Date.now();
      let lastProgress: { stage: string; message: string; progressPercent?: number } = {
        stage: 'generating',
        message: 'Generating…',
        progressPercent: 30,
      };
      const heartbeat = setInterval(() => {
        const elapsed = Math.round((Date.now() - startedAt) / 1000);
        void sendEvent('progress', {
          ...lastProgress,
          message: `${lastProgress.message.replace(/ \(\d+s\)$/, '')} (${elapsed}s)`,
        }).catch(() => undefined);
      }, 5000);

      let result;
      try {
        result = await runGenerationPipeline(
          {
            prompt,
            templateId: body.templateId ?? undefined,
            baseCode,
            isEdit: Boolean(baseCode),
            isRemix: Boolean(forkedFromId),
            history,
            imageDataUrl,
            trace,
            spec: (priorSpec as never) ?? undefined,
            signal: cancel.signal,
            smoke: process.env.PLAYLOOP_SMOKE === '0' || process.env.VITEST ? undefined
              : (html, signal) => runWorkerGate<SmokeSummary>('smoke', { html }, signal),
            playtest: process.env.PLAYLOOP_PLAYTEST === '0' || process.env.VITEST ? undefined
              : (html, signal) => runWorkerGate<PlaytestSummary>('playtest', { html, scoring: extractManifest(html)?.scoring }, signal),
            capture: process.env.VITEST ? undefined
              : (html, signal) => runWorkerGate<CapturedFrames>('capture', { html }, signal),
            onProgress: (progress) => {
              if (progress.stage !== lastStage) trace.add('stage', { stage: progress.stage });
              lastStage = progress.stage;
              lastProgress = progress;
              void sendEvent('progress', progress).catch(() => cancel.abort());
            },
          },
          provider,
        );
      } finally {
        clearInterval(heartbeat);
      }

      cancel.signal.throwIfAborted();
      await mkdir(artifactDir, { recursive: true });
      await writeFile(path.join(artifactDir, `${result.sha256}.html`), result.code, 'utf8');

      cancel.signal.throwIfAborted();
      lastStage = 'delivery';
      trace.add('stage', { stage: lastStage });
      const reply = [
        `Built “${result.metadata.title}”${result.repairsCount ? ` after ${result.repairsCount} repair(s)` : ''}.`,
        result.smoke ? `Runtime gate: ${result.smoke.pass ? 'passed' : 'FAILED'} at ${result.smoke.fps} fps.` : '',
        result.playtest ? `Playtest: ${result.playtest.pass ? 'passed' : 'FAILED'} — ${result.playtest.changes}/${result.playtest.taps} taps changed the picture${
          result.playtest.gameOverSeen ? ', restart ' + (result.playtest.restartWorked ? 'works' : 'BROKEN') : ''}.` : '',
        result.review?.summary ? `QA: ${result.review.summary}` : '',
      ].filter(Boolean).join(' ');
      let published: Awaited<ReturnType<typeof publishArtifact>>;
      try {
        published = await publishArtifact(db, {
          creatorId,
          sha256: result.sha256,
          bytes: result.bytes,
          metadata: result.metadata,
          spec: result.spec,
          // The artifact is the source of truth: the feed reads `runtime` from
          // here to prefetch the right engine.
          manifest: extractManifest(result.code) ?? {},
          gameId,
          threadId,
          delivery: { jobId: turnJobId, reply },
          versionNo: gameId ? undefined : versionNo,
          forkedFromId,
        });
      } catch (publishErr) {
        if (publishErr instanceof PublishTargetGone) throw publishErr;
        const human = humanizeDbError(publishErr);
        trace.add('delivery_error', { code: human.code, message: human.message });
        console.error('[studio] publish failed:', human.detail);
        // The build is finished and on disk. Keep everything needed to publish
        // it later instead of asking for another ten minutes of generation.
        const pending = { ...result, createdAt: Date.now() };
        await savePendingBuild(pending, { gameId, forkedFromId, creatorId, threadId, jobId: turnJobId }).catch((err) =>
          console.warn('[studio] could not save the pending build:', err instanceof Error ? err.message : err),
        );
        if (turnJobId) {
          await db
            .update(schema.generationJobs)
            .set({ status: 'failed', stage: lastStage, error: { message: human.message, pendingSha: result.sha256 }, finishedAt: new Date() })
            .where(ownRunningJob)
            .catch(() => undefined);
        }
        await sendEvent('error', {
          code: 'publish_failed',
          message: human.message,
          retryable: true,
          sha: result.sha256,
          traceId,
          threadId,
        }).catch(() => trace.add('client_disconnected_after_delivery_error'));
        return;
      }

      gameId = published.gameId;
      outcome = 'succeeded';
      trace.add('delivered', { gameId, versionId: published.versionId });


      await sendEvent('complete', {
        gameId,
        threadId,
        versionId: published.versionId,
        versionNo: published.versionNo,
        artifactUrl: `${playOrigin}/v/${result.sha256}.html`,
        metadata: result.metadata,
        spec: result.spec,
        design: result.design ?? null,
        smoke: result.smoke ?? null,
        playtest: result.playtest ?? null,
        visual: result.visual ?? null,
        review: result.review ?? null,
        timingsMs: result.timingsMs ?? {},
        repairs: result.repairsCount,
        traceId,
      });
    } catch (err) {
      if (outcome === 'succeeded') {
        trace.add('client_disconnected_after_delivery');
        return;
      }
      outcome = cancel.signal.aborted ? 'canceled' : 'failed';
      trace.add('error', { message: err instanceof Error ? err.message : String(err) });
      const raw = err instanceof Error ? err.message : 'Generation failed';
      const message = /Failed query:|violates |invalid input syntax/i.test(raw)
        ? humanizeDbError(err).message
        : raw;
      if (message !== raw) console.error('[studio] generation failed:', raw.slice(0, 2000));
      try {
        if (turnJobId) {
          await db
            .update(schema.generationJobs)
            .set({ status: outcome, stage: lastStage, error: { message }, finishedAt: new Date() })
            .where(ownRunningJob);
        }
        await appendStudioTurn(db, creatorId, threadId, {
          role: 'assistant', content: outcome === 'canceled' ? 'Build stopped. You can retry the saved brief.' : `Build failed: ${message}`,
        });
      } catch {
        /* the stream error below is what the user sees */
      }
      try {
        await sendEvent('error', { code: 'generation_failed', message, threadId, traceId });
      } catch {
        /* the client is gone; nothing left to tell */
      }
    } finally {
      trace.add('trace_end', { events: trace.events.length, outcome, stage: lastStage, threadId, jobId: turnJobId });
      try {
        if (traceStream) {
          const flushed = finished(traceStream, { cleanup: true });
          traceStream.end();
          await flushed;
        }
      } catch {
        /* nothing to do: the file is best-effort */
      }
      try {
        await writer.close();
      } catch {
        /* the stream was already closed by a disconnect */
      }
    }
  })().catch((err) => {
    // Nobody awaits this promise: an escaping rejection would crash the process.
    console.error('[studio] generation loop failed:', err instanceof Error ? err.message : err);
  });

  return new Response(stream.readable, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
}

'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SHIM_VERSION } from '@playloop/sdk';
import { artifactSrc } from '@/lib/artifact-url';
import { STUDIO_MODELS, THINKING_LEVELS, defaultModelId, resolveThinking, type ThinkingLevel } from '@/lib/studio-models';
import { StudioChatMenu } from './StudioChatMenu';

type Turn = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  versionId?: string | null;
  /** local only: the image attached to this ask */
  imagePreview?: string;
};

type Stage = { stage: string; message: string; progressPercent?: number };
type BuildBrief = { prompt: string; earlierBrief?: string; threadId?: string; model?: string | null; thinking?: string | null;
  templateId?: string | null; imageKey?: string | null; forkedFromId?: string | null; resumeJobId?: string; restartFromBrief?: boolean };
type Question = { id: string; question: string; options?: string[] };
type BuildRecovery = { id: string; status: string; request: BuildBrief | null; traceId: string | null;
  error: { message?: string; pendingSha?: string } | null; resumeStage: string | null; active: boolean; canRestart: boolean };
const STAGE_LABELS: Record<string, string> = {
  spec: 'planning', design: 'art direction', generating: 'coding', validating: 'verification',
  repairing: 'targeted repair', reviewing: 'quality review', metadata: 'metadata', delivery: 'publishing',
};
type RestoredThread = {
  threadId: string;
  game: { id: string; title: string; tags: string[]; publishedVersionId: string | null } | null;
  messages: Array<Turn & { details: (BuildBrief & { questions: Question[] }) | null }>;
  versions: Array<{ id: string; versionNo: number; artifactUrl: string }>;
  lastBuild: BuildRecovery | null;
  nextPage: number | null;
};

async function readStudioThread(id: string, page: number, signal?: AbortSignal): Promise<RestoredThread> {
  const res = await fetch(`/api/studio/thread?threadId=${encodeURIComponent(id)}&page=${page}`, { cache: 'no-store', signal });
  if (res.status === 404) throw new Error('This chat is no longer available. Open another chat or start a new one.');
  if (!res.ok) throw new Error('Could not load this chat. Reload or choose another chat.');
  return (await res.json() as { data: RestoredThread }).data;
}

type Design = {
  visualIdentity: string;
  palette: string[];
  hud: string[];
  juice: { small: string; medium: string; large: string };
};

type Smoke = { pass: boolean; fps: number; blankScreen: boolean; consoleErrors: string[]; uncaught: string[] };
type Review = { verdict: string; summary: string; issues: { severity: string; issue: string; fix: string }[] };

const EXAMPLES = [
  'Neon snake that speeds up and leaves a glow trail',
  'Cozy space miner: drag to sling a grappling hook',
  'One-button lava slime leaping between crumbling platforms',
  'Rhythm tapper with a combo multiplier',
];

const TEMPLATES = [
  { id: '', name: 'Auto' },
  { id: 'tap-runner', name: '🏃 Runner' },
  { id: 'flappy', name: '🪶 Flappy' },
  { id: 'snake', name: '🐍 Snake' },
  { id: 'brick-breaker', name: '🧱 Bricks' },
  { id: 'match-3', name: '💎 Match-3' },
  { id: 'shooter', name: '🚀 Shooter' },
  { id: 'physics-toss', name: '🎯 Toss' },
];

/**
 * Studio: private conversation, published versions, and unfinished build recovery.
 */
export function StudioScreen() {
  const searchParams = useSearchParams();
  const remixId = searchParams.get('remix');
  const initialThreadId = useRef(searchParams.get('thread')).current;
  const [threadId, setThreadId] = useState(initialThreadId);
  const [loadingThread, setLoadingThread] = useState(Boolean(initialThreadId));
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [olderTurns, setOlderTurns] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [traceId, setTraceId] = useState<string | null>(null);

  const [gameId, setGameId] = useState<string | null>(null);
  const [model, setModel] = useState<string>(defaultModelId());
  const [thinking, setThinking] = useState<ThinkingLevel>('default');
  /** Questions the front desk asked about the current brief, with the answers so far. */
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState(false);
  const [clarifying, setClarifying] = useState<BuildBrief | null>(null);
  const [failedBrief, setFailedBrief] = useState<BuildBrief | null>(null);
  const [recovery, setRecovery] = useState<BuildRecovery | null>(null);
  const [needsCheck, setNeedsCheck] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [prompt, setPrompt] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [imageKey, setImageKey] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);
  const [uploading, setUploading] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [stage, setStage] = useState<Stage | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  /** Set when a finished build could not be stored: publishing can be retried. */
  const [publishRetry, setPublishRetry] = useState<{ sha: string; jobId?: string } | null>(null);
  const [retrying, setRetrying] = useState(false);

  const [artifactUrl, setArtifactUrl] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [tags, setTags] = useState('');
  const [versionNo, setVersionNo] = useState(1);
  const [design, setDesign] = useState<Design | null>(null);
  const [smoke, setSmoke] = useState<Smoke | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [timings, setTimings] = useState<Record<string, number>>({});
  const [showDetails, setShowDetails] = useState(false);

  const [showPublish, setShowPublish] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const [remixIssue, setRemixIssue] = useState<string | null>(null);
  const [remixTitle, setRemixTitle] = useState<string | null>(null);

  const threadRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const rememberThread = (id: string) => {
    setThreadId(id);
    const url = new URL(window.location.href);
    if (url.searchParams.get('thread') !== id) {
      url.searchParams.set('thread', id);
      window.history.replaceState(null, '', url);
    }
  };

  const restoreRecovery = useCallback((last: BuildRecovery, ownerThread: string) => {
    setRecovery(last);
    setNeedsCheck(false);
    setFailedBrief(last.request ? { ...last.request, threadId: ownerThread } : null);
    setTraceId(last.traceId);
    setPublishRetry(last.error?.pendingSha ? { sha: last.error.pendingSha, jobId: last.id } : null);
    setErrorMsg(last.active ? 'The last attempt is still running or stopping. Check its status before sending another build.' : last.error?.message ?? null);
  }, []);

  useEffect(() => {
    if (!initialThreadId) return;
    const controller = new AbortController();
    void readStudioThread(initialThreadId, 0, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      setTurns(data.messages);
      setOlderTurns(data.nextPage);
      setGameId(data.game?.id ?? null);
      if (data.game) {
        const version = data.versions.find((v) => v.id === data.game?.publishedVersionId) ?? data.versions[0];
        setArtifactUrl(version?.artifactUrl ?? null);
        setVersionNo(version?.versionNo ?? 1);
        setTitle(data.game.title);
        setTags(data.game.tags.join(', '));
      }
      const question = data.messages.at(-1)?.details;
      if (data.lastBuild && data.lastBuild.status !== 'succeeded') {
        restoreRecovery(data.lastBuild, data.threadId);
      } else if (question?.questions?.length) {
        setClarifying({ ...question, threadId: data.threadId });
        setQuestions(question.questions);
      }
    }).catch((err) => {
      if (!controller.signal.aborted) setHistoryError(err instanceof Error ? err.message : 'Could not reopen this chat.');
    }).finally(() => { if (!controller.signal.aborted) setLoadingThread(false); });
    return () => controller.abort();
  }, [initialThreadId, restoreRecovery]);

  async function loadOlderTurns() {
    if (!threadId || olderTurns === null || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const data = await readStudioThread(threadId, olderTurns);
      setTurns((prev) => [...new Map([...data.messages, ...prev].map((turn) => [turn.id, turn])).values()]);
      setOlderTurns(data.nextPage);
    } catch {
      setErrorMsg('Could not load older messages.');
    } finally { setLoadingOlder(false); }
  }

  // Remix: seed the composer from an existing game (that becomes the base).
  useEffect(() => {
    if (!remixId || initialThreadId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/games/${remixId}/source`);
        if (!res.ok) {
          if (!cancelled) setRemixIssue('Remix source unavailable — this will be generated from scratch.');
          return;
        }
        const body = await res.json();
        if (cancelled) return;
        setRemixTitle(body.data.game.title as string);
        setPrompt((current) => (current.trim() ? current : `Remix “${body.data.game.title}”: `));
      } catch {
        if (!cancelled) setRemixIssue('Could not load the game to remix.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [remixId, initialThreadId]);

  useEffect(() => {
    const saved = window.localStorage.getItem('playloop.studio.model');
    if (saved && STUDIO_MODELS.some((m) => m.id === saved)) setModel(saved);
  }, []);

  useEffect(() => {
    window.localStorage.setItem('playloop.studio.model', model);
  }, [model]);

  useEffect(() => {
    setThinking(resolveThinking(window.localStorage.getItem('playloop.studio.thinking')));
  }, []);

  useEffect(() => {
    window.localStorage.setItem('playloop.studio.thinking', thinking);
  }, [thinking]);

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns.length, isGenerating, questions.length]);

  useEffect(() => {
    if (!isGenerating) return;
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [isGenerating]);

  const pickImage = useCallback(async (file: File) => {
    setUploading(true);
    setErrorMsg(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/studio/upload', { method: 'POST', body: form });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error?.message ?? 'Upload failed');
      setImageKey(body.data.key);
      setImagePreview((previous) => {
        if (previous?.startsWith('blob:')) URL.revokeObjectURL(previous);
        return URL.createObjectURL(file);
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }, []);

  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (abortRef.current || uploading || loadingThread || historyError || retrying) return;

    if (clarifying) {
      const answered = questions.map((q) => ({ question: q.question, answer: answers[q.id]?.trim() ?? '' }));
      if (answered.some((a) => !a.answer)) return;
      const detailed = [clarifying.prompt, '', 'Clarifications:', ...answered.map((a) => `${a.question}: ${a.answer}`)].join('\n');
      setQuestions([]);
      setAnswers({});
      setClarifying(null);
      void runGeneration({ ...clarifying, prompt: detailed });
      return;
    }

    const asked = prompt.trim();
    if (!asked) return;
    const attempt: BuildBrief = { prompt: asked, threadId: threadId ?? undefined,
      earlierBrief: !gameId ? failedBrief?.earlierBrief ?? failedBrief?.prompt : undefined };
    if ((gameId || remixId) && !recovery && !needsCheck) {
      void runGeneration(attempt);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setChecking(true);
    setErrorMsg(null);
    let ready = false;
    let resume: BuildBrief | null = null;
    try {
      const res = await fetch('/api/studio/clarify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ ...attempt, model, thinking }),
      });
      if (!res.ok) {
        const error = await res.json().catch(() => null);
        throw new Error(error?.error?.message ?? `Could not check the brief (${res.status}).`);
      }
      const body = (await res.json()) as { ready: boolean; questions: Question[]; threadId?: string;
        recovery?: BuildRecovery; resumeJobId?: string };
      if (controller.signal.aborted) return;
      if (body.threadId) {
        attempt.threadId = body.threadId;
        rememberThread(body.threadId);
      }
      if (body.recovery && body.threadId) {
        restoreRecovery(body.recovery, body.threadId);
        if (body.resumeJobId && body.recovery.request) {
          resume = { ...body.recovery.request, threadId: body.threadId, resumeJobId: body.resumeJobId };
        } else if (body.recovery.resumeStage && !body.recovery.error?.pendingSha) {
          setErrorMsg('Use Resume build to continue without changes. For a different brief, open a new chat.');
        }
      } else if (!body.ready && body.questions?.length > 0) {
        setClarifying(attempt);
        setQuestions(body.questions);
        setAnswers({});
        setTurns((prev) => [
          ...prev,
          { id: `ask-${Date.now()}`, role: 'user', content: asked },
          { id: `desk-${Date.now()}`, role: 'assistant', content: 'Before I build: ' + body.questions.map((q) => q.question).join(' ') },
        ]);
        setPrompt('');
      } else ready = body.ready;
    } catch (err) {
      if (!controller.signal.aborted) setErrorMsg(err instanceof Error ? err.message : 'Could not check the brief. Try again.');
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setChecking(false);
      }
    }
    if (!controller.signal.aborted && (resume || ready)) void runGeneration(resume ?? attempt);
  };

  const stop = () => abortRef.current?.abort();

  const runGeneration = async (attempt: BuildBrief) => {
    if (abortRef.current || retrying) return;
    const asked = attempt.prompt;
    const request: BuildBrief = { ...attempt, threadId: attempt.threadId ?? threadId ?? undefined,
      templateId: attempt.templateId === undefined ? templateId || null : attempt.templateId,
      imageKey: attempt.imageKey === undefined ? imageKey : attempt.imageKey,
      forkedFromId: gameId ? null : attempt.forkedFromId === undefined ? remixId : attempt.forkedFromId,
      model: attempt.model ?? model, thinking: attempt.thinking ?? thinking };
    const controller = new AbortController();
    abortRef.current = controller;
    setIsGenerating(true);
    setStage(attempt.resumeJobId && !attempt.restartFromBrief
      ? { stage: 'resuming', message: 'Opening the saved build…' }
      : { stage: 'spec', message: 'Waking the team…' });
    setElapsed(0);
    setErrorMsg(null);
    setPublishRetry(null);
    setTraceId(null);
    setNeedsCheck(false);

    const userTurn: Turn = {
      id: `local-${Date.now()}`,
      role: 'user',
      content: asked,
      imagePreview: imagePreview ?? undefined,
    };
    if (!attempt.resumeJobId) setTurns((prev) => [...prev, userTurn]);
    setPrompt('');
    let currentJobId: string | undefined;

    try {
      const res = await fetch('/api/studio/generate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ...request,
          gameId: gameId ?? undefined,
        }),
      });

      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';

        for (const block of blocks) {
          const eventName = block.match(/^event:\s*(.+)$/m)?.[1]?.trim() ?? 'message';
          const dataLine = block.match(/^data:\s*(.+)$/m)?.[1]?.trim();
          if (!dataLine) continue;
          const data = JSON.parse(dataLine);

          if (eventName === 'session') {
            rememberThread(data.threadId);
            request.threadId = data.threadId;
            setTraceId(data.traceId);
            currentJobId = data.jobId ?? data.traceId;
            setRecovery(null);
          } else if (eventName === 'progress') {
            setStage({ stage: data.stage, message: data.message, progressPercent: data.progressPercent });
          } else if (eventName === 'complete') {
            if (data.threadId) rememberThread(data.threadId);
            setGameId(data.gameId);
            setArtifactUrl(data.artifactUrl);
            setTitle(data.metadata.title);
            setTags(data.metadata.tags.join(', '));
            setVersionNo(data.versionNo ?? 1);
            setDesign(data.design ?? null);
            setSmoke(data.smoke ?? null);
            setReview(data.review ?? null);
            setTimings(data.timingsMs ?? {});
            setTurns((prev) => [
              ...prev,
              {
                id: `assistant-${data.versionId}`,
                role: 'assistant',
                content: [
                  `v${data.versionNo ?? 1} — “${data.metadata.title}”`,
                  data.repairs ? `(${data.repairs} repair${data.repairs > 1 ? 's' : ''})` : '',
                  data.smoke
                    ? `· runtime ${data.smoke.pass ? '✅' : '❌'} ${Math.round(data.smoke.fps)}fps`
                    : '',
                  data.review?.summary ? `· ${data.review.summary}` : '',
                ]
                  .filter(Boolean)
                  .join(' '),
              },
            ]);
            setImageKey(null);
            setImagePreview(null);
            setFailedBrief(null);
            setRecovery(null);
            return;
          } else if (eventName === 'error') {
            const failure = new Error(data.message ?? 'Generation failed') as Error & { payload?: unknown };
            failure.payload = data;
            throw failure;
          }
        }
      }
      throw new Error('The build stream ended before a result arrived. Check the saved attempt before retrying.');
    } catch (err) {
      setFailedBrief(request);
      if (controller.signal.aborted) {
        // Stopping is a normal outcome, not a failure: say so, and never leave the turn
        // list looking like the build simply vanished.
        setTurns((prev) => [
          ...prev,
          { id: `stop-${Date.now()}`, role: 'assistant', content: 'Stopped waiting. Check the saved attempt to see what can resume.' },
        ]);
        setNeedsCheck(true);
        return;
      }
      const message = err instanceof Error ? err.message : 'Generation failed';
      const payload = (err as { payload?: { code?: string; sha?: string; traceId?: string; jobId?: string; resumeStage?: string | null } }).payload;
      if (payload?.traceId) setTraceId(payload.traceId);
      setErrorMsg(message);
      const jobId = payload?.jobId ?? currentJobId;
      if (jobId && payload && 'resumeStage' in payload) {
        setRecovery({ id: jobId, status: 'failed', request, active: false, traceId: payload.traceId ?? null,
          resumeStage: payload.resumeStage ?? null, canRestart: !payload.resumeStage && !payload.sha,
          error: { message, pendingSha: payload.sha } });
        if (payload.code === 'publish_failed' && payload.sha) setPublishRetry({ sha: payload.sha, jobId });
      } else setNeedsCheck(Boolean(request.threadId));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsGenerating(false);
        setStage(null);
      }
    }
  };

  /**
   * Finish a build whose database write failed, without regenerating it.
   * The artifact and its metadata are on disk; this only re-runs publishing.
   */
  const retryPublish = async () => {
    if (!publishRetry || retrying) return;
    setRetrying(true);
    try {
      const res = await fetch('/api/studio/publish', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(publishRetry),
      });
      const body = (await res.json()) as
        | { data: { gameId: string; threadId?: string | null; versionNo: number; artifactUrl: string } }
        | { error: { message: string; retryable?: boolean } };
      if (!res.ok || !('data' in body)) {
        const failure = 'error' in body ? body.error : { message: 'Publishing failed again.' };
        setErrorMsg(failure.message);
        return;
      }
      setGameId(body.data.gameId);
      if (body.data.threadId) rememberThread(body.data.threadId);
      setVersionNo(body.data.versionNo);
      setArtifactUrl(body.data.artifactUrl);
      setFailedBrief(null);
      setRecovery(null);
      setPublishRetry(null);
      setErrorMsg(null);
      setTurns((prev) => [
        ...prev,
        {
          id: `ok-${Date.now()}`,
          role: 'assistant',
          content: `Published — v${body.data.versionNo} is live.`,
        },
      ]);
    } catch {
      setErrorMsg('Could not reach the server. Your build is still saved — retry in a moment.');
    } finally {
      setRetrying(false);
    }
  };

  const saveDetails = async () => {
    if (!gameId || saving) return;
    setSaving(true);
    setSaved(false);
    try {
      const res = await fetch(`/api/games/${gameId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: title.trim() || undefined,
          tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
        }),
      });
      setSaved(res.ok);
      if (!res.ok) setErrorMsg('Could not save those details — retry.');
    } catch {
      setErrorMsg('Could not reach the server — that edit was not saved.');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!showPublish) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPublish(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showPublish]);

  const canSend = !isGenerating && !checking && !uploading && !loadingThread && !historyError && (clarifying
    ? questions.every((q) => Boolean(answers[q.id]?.trim()))
    : prompt.trim().length > 0);

  return (
    <main className="flex h-[100dvh] flex-col bg-neutral-950 text-white lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(380px,44%)] lg:grid-rows-[auto_minmax(0,1fr)]">
      <div className="flex min-h-0 flex-col lg:row-span-2 lg:border-r lg:border-neutral-800">
      <header
        className="flex items-center justify-between border-b border-neutral-800 px-4"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)', minHeight: 'calc(env(safe-area-inset-top, 0px) + 52px)' }}
      >
        <Link href="/" className="text-sm text-neutral-400 hover:text-white">
          ←
        </Link>
        <div className="text-center">
          <div className="text-sm font-semibold">Vibecode Studio</div>
          <div className="text-[10px] text-neutral-500">
            {gameId ? `chat · v${versionNo}` : threadId ? 'saved chat' : 'new chat'}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <StudioChatMenu threadId={threadId} disabled={isGenerating || checking || retrying || uploading} />
          <button type="button" onClick={() => setShowDetails((v) => !v)} disabled={!design && !smoke && !review}
            className="text-xs text-neutral-400 hover:text-white disabled:opacity-30">team</button>
        </div>
      </header>

      {/* Conversation */}
      <div ref={threadRef} className="flex-1 overflow-y-auto px-4 py-3">
        {loadingThread ? <p role="status" className="py-4 text-sm text-neutral-400">Opening chat…</p> : historyError ? (
          <p role="alert" className="py-4 text-sm text-red-300">{historyError}</p>
        ) : turns.length === 0 ? (
          <div className="mx-auto max-w-sm py-8 text-center">
            <div className="mb-2 text-3xl">✨</div>
            <h1 className="text-base font-semibold">Describe a game</h1>
            <p className="mt-1 text-xs leading-relaxed text-neutral-400">
              A planner, an art director, a coder and a QA critic build it together. Then keep talking: every
              message is a follow-up on the same build.
            </p>
            <div className="mt-4 space-y-2">
              {EXAMPLES.map((idea) => (
                <button
                  key={idea}
                  type="button"
                  onClick={() => setPrompt(idea)}
                  className="w-full rounded-lg border border-neutral-800 bg-neutral-900/60 px-3 py-2 text-left text-[11px] text-neutral-300 hover:border-indigo-500/60 hover:text-white"
                >
                  {idea}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-lg space-y-2">
            {olderTurns !== null ? <button type="button" onClick={() => void loadOlderTurns()} disabled={loadingOlder}
              className="min-h-11 text-xs text-indigo-300">{loadingOlder ? 'Loading…' : 'Load older messages'}</button> : null}
            {turns.map((turn) => (
              <div
                key={turn.id}
                className={
                  turn.role === 'user'
                    ? 'ml-8 rounded-2xl rounded-br-sm bg-indigo-600/25 px-3 py-2 text-sm'
                    : 'mr-8 rounded-2xl rounded-bl-sm bg-neutral-800/70 px-3 py-2 text-sm text-neutral-200'
                }
              >
                {turn.imagePreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={turn.imagePreview}
                    alt="concept reference"
                    className="mb-2 h-20 w-20 rounded-lg object-cover"
                  />
                ) : null}
                {turn.content}
              </div>
            ))}
          </div>
        )}

        {isGenerating ? (
          <div className="mx-auto mt-3 max-w-lg rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-2">
            <div className="flex items-center gap-2 text-xs text-indigo-200">
              <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-400" />
              <span className="font-semibold capitalize">{stage?.stage ?? 'working'}</span>
              <span className="text-neutral-400">{elapsed}s</span>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-neutral-300">{stage?.message}</p>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-neutral-800">
              <div
                className="h-full bg-gradient-to-r from-indigo-500 to-pink-500 transition-all"
                style={{ width: `${stage?.progressPercent ?? 10}%` }}
              />
            </div>
          </div>
        ) : null}

        {(errorMsg || recovery || needsCheck) && !isGenerating ? (
          <div role="alert" className="mx-auto mt-3 max-w-lg rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
            <p className="font-semibold">{needsCheck || recovery?.active ? 'Check build status' : 'Build needs attention'}</p>
            {traceId ? <p className="break-all text-[11px] text-neutral-400">Build reference: {traceId}</p> : null}
            <p className="break-words">{errorMsg}</p>
            {recovery?.resumeStage && !publishRetry && !needsCheck ? <p>Saved progress. Next: {STAGE_LABELS[recovery.resumeStage] ?? recovery.resumeStage}.</p> : null}
            {recovery?.canRestart && !needsCheck ? <p>No build checkpoint exists. Rebuilding will start from the saved brief.</p> : null}
            <div className="mt-2 flex gap-2">
              {publishRetry ? (
                <button
                  type="button"
                  onClick={retryPublish}
                  disabled={retrying}
                  className="rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                >
                  {retrying ? 'Publishing…' : 'Retry publishing'}
                </button>
              ) : null}
              {!publishRetry && !needsCheck && failedBrief && recovery && (recovery.resumeStage || recovery.canRestart) ? (
                <button type="button" disabled={isGenerating || checking} onClick={() => void runGeneration({ ...failedBrief,
                  resumeJobId: recovery.id, restartFromBrief: recovery.canRestart })}
                  className="rounded-lg bg-indigo-600 px-2 py-1 text-[11px] font-semibold disabled:opacity-50">
                  {recovery.canRestart ? 'Rebuild from saved brief' : recovery.resumeStage === 'delivery' ? 'Retry publishing' : 'Resume build'}
                </button>
              ) : null}
              {(needsCheck || recovery?.active) && threadId ? (
                <button type="button" disabled={isGenerating || checking} onClick={() => window.location.reload()}
                  className="rounded-lg bg-indigo-600 px-2 py-1 text-[11px] font-semibold disabled:opacity-50">Check saved attempt</button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                }}
                className="rounded-lg bg-neutral-800 px-2 py-1 text-[11px] hover:bg-neutral-700"
              >
                Dismiss
              </button>
            </div>
          </div>
        ) : null}

        {showDetails ? (
          <div className="mx-auto mt-3 max-w-lg space-y-2 rounded-xl border border-neutral-800 bg-neutral-900/70 p-3 text-[11px] text-neutral-300">
            {design ? (
              <div>
                <div className="font-semibold text-neutral-200">Art direction</div>
                <p className="mt-1 leading-snug">{design.visualIdentity}</p>
                <div className="mt-1 flex gap-1">
                  {design.palette.map((colour) => (
                    <span key={colour} className="h-4 w-4 rounded" style={{ background: colour }} />
                  ))}
                </div>
                <p className="mt-1 text-neutral-400">
                  Juice: {design.juice.small} / {design.juice.medium} / {design.juice.large}
                </p>
              </div>
            ) : null}
            {smoke ? (
              <div>
                <div className="font-semibold text-neutral-200">
                  Runtime gate {smoke.pass ? '✅' : '❌'} · {Math.round(smoke.fps)} fps
                </div>
                {smoke.uncaught.length || smoke.consoleErrors.length ? (
                  <ul className="mt-1 list-disc pl-4 text-red-300">
                    {[...smoke.uncaught, ...smoke.consoleErrors].slice(0, 4).map((line) => (
                      <li key={line} className="break-words">{line}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-neutral-400">No console errors during a scripted play session.</p>
                )}
              </div>
            ) : null}
            {Object.keys(timings).length ? (
              <div>
                <div className="font-semibold text-neutral-200">Stage timings</div>
                <ul className="mt-1 text-neutral-400">
                  {Object.entries(timings)
                    .filter(([, ms]) => ms > 800)
                    .sort((a, b) => b[1] - a[1])
                    .map(([name, ms]) => (
                      <li key={name}>
                        {name}: {(ms / 1000).toFixed(0)}s
                      </li>
                    ))}
                </ul>
              </div>
            ) : null}
            {review ? (
              <div>
                <div className="font-semibold text-neutral-200">QA · {review.verdict}</div>
                <p className="mt-1 leading-snug">{review.summary}</p>
                {review.issues.length ? (
                  <ul className="mt-1 space-y-1">
                    {review.issues.slice(0, 5).map((issue) => (
                      <li key={issue.issue} className="text-neutral-400">
                        <span className="text-neutral-200">[{issue.severity}]</span> {issue.issue}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Preview */}
      {artifactUrl ? (
        <div
          className="relative mx-3 overflow-hidden rounded-2xl border border-neutral-800 lg:hidden"
          style={{ height: '38dvh' }}
        >
          <iframe
            ref={iframeRef}
            src={artifactSrc(artifactUrl, SHIM_VERSION)}
            sandbox="allow-scripts"
            title="Game preview"
            className="h-full w-full border-0"
          />
          <div className="absolute right-2 top-2 flex gap-2">
            <button
              type="button"
              onClick={() => {
                if (iframeRef.current) iframeRef.current.src = artifactSrc(artifactUrl, SHIM_VERSION);
              }}
              className="h-9 w-9 rounded-full border border-neutral-700 bg-neutral-900/80 text-xs"
              aria-label="Restart preview"
            >
              ↻
            </button>
            <button
              type="button"
              onClick={() => setShowPublish(true)}
              className="rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-3 text-xs font-semibold"
            >
              Publish
            </button>
          </div>
        </div>
      ) : null}

      {remixIssue ? (
        <div className="mx-3 mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          {remixIssue}
        </div>
      ) : null}

      {/* Composer */}
      <div className="border-t border-neutral-800 p-3" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)' }}>
        {remixTitle ? <div className="mb-2 text-[11px] text-neutral-500">Remixing “{remixTitle}”</div> : null}
        {(failedBrief && !gameId) || clarifying ? (
          <button type="button" disabled={isGenerating || checking || retrying || uploading} onClick={() => window.location.assign('/studio')}
            className="mb-2 text-xs text-neutral-400 underline disabled:opacity-50">Start a new brief</button>
        ) : null}
        <div className="mb-2 flex items-center gap-2 text-[11px]">
          <label className="text-neutral-500" htmlFor="studio-model">
            Model
          </label>
          <select
            id="studio-model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1 text-[11px] text-neutral-200 focus:border-indigo-500 focus:outline-none"
          >
            {STUDIO_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <span className="truncate text-neutral-500">{STUDIO_MODELS.find((m) => m.id === model)?.blurb}</span>
        </div>

        <div className="mb-2 flex items-center gap-2 text-[11px]">
          <span className="text-neutral-500">Thinking</span>
          <div role="group" aria-label="Thinking level" className="flex overflow-hidden rounded-lg border border-neutral-700">
            {THINKING_LEVELS.map((level) => (
              <button
                key={level.id}
                type="button"
                aria-pressed={thinking === level.id}
                title={level.blurb}
                onClick={() => setThinking(level.id)}
                className={`px-2 py-1 ${
                  thinking === level.id ? 'bg-indigo-600 text-white' : 'bg-neutral-900 text-neutral-300 hover:bg-neutral-800'
                }`}
              >
                {level.label}
              </button>
            ))}
          </div>
          <span className="truncate text-neutral-500">
            {THINKING_LEVELS.find((l) => l.id === thinking)?.blurb}
          </span>
        </div>

        <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1 text-[11px]">
          {TEMPLATES.map((t) => (
            <button
              key={t.id || 'auto'}
              type="button"
              onClick={() => setTemplateId(t.id)}
              className={`whitespace-nowrap rounded-full px-2.5 py-1 ${
                templateId === t.id ? 'bg-indigo-600 text-white' : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'
              }`}
            >
              {t.name}
            </button>
          ))}
        </div>

        {imagePreview ? (
          <div className="mb-2 flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imagePreview} alt="reference" className="h-10 w-10 rounded-lg object-cover" />
            <span className="text-[11px] text-neutral-400">concept reference</span>
            <button
              type="button"
              onClick={() => {
                setImageKey(null);
                setImagePreview(null);
              }}
              className="ml-auto text-[11px] text-neutral-500 hover:text-white"
            >
              remove
            </button>
          </div>
        ) : null}

        {/* The front desk asked something: answer it here, then the build starts. */}
        {questions.length > 0 ? (
          <div className="mb-2 space-y-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3">
            {questions.map((q) => (
              <div key={q.id}>
                <div className="mb-1 text-[11px] font-semibold text-indigo-200">{q.question}</div>
                <div className="flex flex-wrap gap-1.5">
                  {(q.options ?? []).map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: option }))}
                      className={`rounded-full px-2.5 py-1 text-[11px] ${
                        answers[q.id] === option ? 'bg-indigo-600 text-white' : 'bg-neutral-800 text-neutral-300'
                      }`}
                    >
                      {option}
                    </button>
                  ))}
                  <input
                    value={answers[q.id] ?? ''}
                    onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    placeholder="or type it"
                    className="min-w-24 flex-1 rounded-full border border-neutral-700 bg-neutral-900 px-2.5 py-1 text-[11px] placeholder-neutral-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            ))}
          </div>
        ) : null}

        <form onSubmit={submit} className="flex items-end gap-2">
          <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-neutral-700 bg-neutral-900 text-neutral-400 hover:text-white">
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void pickImage(file);
                e.target.value = '';
              }}
            />
            {uploading ? '…' : '🖼'}
          </label>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              // Enter writes a line; ⌘/Ctrl+Enter sends. A generation takes minutes, so a
              // stray Enter after a half-typed idea must not launch it.
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void submit();
              }
            }}
            rows={1}
            disabled={isGenerating || checking || loadingThread || Boolean(clarifying) || Boolean(historyError)}
            placeholder={
              questions.length > 0
                ? 'Answer above, then send'
                : gameId
                  ? 'Change something: “jump higher”, “add a shield”… (⌘↵ to send)'
                  : 'e.g. Cyberpunk flappy bird with lasers… (⌘↵ to send)'
            }
            className="max-h-32 min-w-0 flex-1 resize-none rounded-xl border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-sm placeholder-neutral-500 focus:border-indigo-500 focus:outline-none"
          />
          {isGenerating || checking ? (
            <button
              type="button"
              onClick={stop}
              className="shrink-0 rounded-xl border border-red-500/50 bg-red-500/15 px-4 py-2.5 text-sm font-semibold text-red-200 hover:bg-red-500/25"
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              className="shrink-0 rounded-xl bg-gradient-to-r from-indigo-500 to-pink-500 px-4 py-2.5 text-sm font-semibold disabled:opacity-40"
            >
              {checking ? '…' : questions.length > 0 ? 'Build' : gameId ? 'Refine' : '✨ Vibe'}
            </button>
          )}
        </form>
      </div>

      </div>

      {/* Desktop: the build lives beside the conversation, large enough to actually play.
          On a phone there is no room for both, so the same iframe stays inline above the
          composer and this column is hidden. */}
      <aside className="hidden min-h-0 flex-col border-l border-neutral-800 bg-neutral-900/40 lg:flex">
        <div className="flex items-center justify-between border-b border-neutral-800 px-3 py-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">Preview</div>
          <div className="flex items-center gap-1.5">
            {artifactUrl ? (
              <button
                type="button"
                onClick={() => {
                  if (iframeRef.current) iframeRef.current.src = artifactSrc(artifactUrl, SHIM_VERSION);
                }}
                className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1 text-[11px] hover:border-neutral-500"
              >
                ↻ Restart
              </button>
            ) : null}
            <Link
              href={gameId ? `/g/${gameId}` : '/'}
              className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1 text-[11px] hover:border-neutral-500"
            >
              Open
            </Link>
          </div>
        </div>
        <div className="relative min-h-0 flex-1 bg-black">
          {artifactUrl ? (
            <iframe
              src={artifactSrc(artifactUrl, SHIM_VERSION)}
              sandbox="allow-scripts"
              title="Game preview (desktop)"
              className="h-full w-full border-0"
            />
          ) : (
            <div className="flex h-full items-center justify-center px-6 text-center text-xs text-neutral-500">
              {isGenerating ? 'Building…' : 'The game appears here once the first build lands.'}
            </div>
          )}
        </div>
      </aside>

      {showPublish ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPublish(false);
          }}
        >
          <div role="dialog" aria-modal="true" aria-label="Game published" className="relative w-full max-w-sm rounded-2xl border border-neutral-800 bg-neutral-900 p-5">
            <button
              type="button"
              aria-label="Close"
              onClick={() => setShowPublish(false)}
              className="absolute right-3 top-3 h-8 w-8 rounded-full bg-neutral-800 text-neutral-300 hover:bg-neutral-700"
            >
              ✕
            </button>
            <h3 className="mb-1 pr-8 text-lg font-bold">It’s live in the feed</h3>
            <p className="mb-4 text-xs text-neutral-400">
              Version {versionNo} is published and ranked in the vertical feed.
            </p>
            <div className="space-y-3 text-sm">
              <label className="block">
                <span className="mb-1 block text-xs text-neutral-400">Title</span>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-neutral-400">Tags</span>
                <input
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  className="w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm"
                />
              </label>
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={saveDetails}
                disabled={saving}
                className="flex-1 rounded-xl bg-neutral-800 py-2 text-sm font-medium hover:bg-neutral-700 disabled:opacity-50"
              >
                {saving ? 'Saving…' : saved ? '✓ Saved' : 'Save details'}
              </button>
              <Link
                href="/"
                className="flex-1 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 py-2 text-center text-sm font-medium hover:opacity-95"
              >
                View in feed
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

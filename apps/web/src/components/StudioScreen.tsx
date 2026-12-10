'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SHIM_VERSION } from '@playloop/sdk';
import { artifactSrc } from '@/lib/artifact-url';
import { STUDIO_MODELS, THINKING_LEVELS, defaultModelId, resolveThinking, type ThinkingLevel } from '@/lib/studio-models';
import { StudioChatMenu } from './StudioChatMenu';
import { BottomNav } from './AppNav';
import { useFittedViewport } from './useFittedViewport';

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
  versions: Array<{ id: string; versionNo: number; artifactUrl: string; orientation?: string }>;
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
  { id: 'tap-runner', name: 'Runner' },
  { id: 'flappy', name: 'Flappy' },
  { id: 'snake', name: 'Snake' },
  { id: 'brick-breaker', name: 'Bricks' },
  { id: 'match-3', name: 'Match-3' },
  { id: 'shooter', name: 'Shooter' },
  { id: 'physics-toss', name: 'Toss' },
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
  const [previewOrientation, setPreviewOrientation] = useState('portrait');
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
  const previewFrameRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [previewCollapsed, setPreviewCollapsed] = useState(false);
  const fittedPreview = useFittedViewport(previewFrameRef, previewOrientation, Boolean(artifactUrl));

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
        setPreviewOrientation(version?.orientation ?? 'portrait');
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
        recovery?: BuildRecovery; resumeJobId?: string; directReply?: string };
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
      } else if (body.directReply) {
        setTurns((prev) => [
          ...prev,
          { id: `ask-${Date.now()}`, role: 'user', content: asked },
          { id: `ans-${Date.now()}`, role: 'assistant', content: body.directReply! },
        ]);
        setPrompt('');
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
      model: attempt.resumeJobId ? model : (attempt.model ?? model),
      thinking: attempt.resumeJobId ? thinking : (attempt.thinking ?? thinking) };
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
    let staleStream = false;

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

      const readWithWatchdog = async () => {
        // Server emits SSE progress/heartbeat every 5s; >45s of silence indicates a dropped/half-open socket.
        let timeoutId: number | undefined;
        try {
          return await Promise.race([
            reader.read(),
            new Promise<never>((_resolve, reject) => {
              timeoutId = window.setTimeout(() => {
                staleStream = true;
                reject(new Error('Build stream stalled without heartbeat for 45s.'));
              }, 45_000);
            }),
          ]);
        } finally {
          if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        }
      };

      while (true) {
        const { done, value } = await readWithWatchdog();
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
            setPreviewOrientation(data.metadata.orientation ?? 'portrait');
            setPreviewCollapsed(false);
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
      if (staleStream && request.threadId) {
        try {
          controller.abort();
        } catch { /* ignore */ }
        // Poll thread recovery status rather than freezing UI forever on a half-open socket.
        const pollThreadId = request.threadId;
        for (let poll = 0; poll < 90; poll += 1) {
          setStage({ stage: 'resuming', message: 'Connection dropped — checking saved build on server…' });
          try {
            const tRes = await fetch(`/api/studio/thread?threadId=${encodeURIComponent(pollThreadId)}`, { cache: 'no-store' });
            if (tRes.ok) {
              const { data } = await tRes.json() as { data: { game?: { id: string } | null; lastBuild?: BuildRecovery | null } };
              if (data.game && !data.lastBuild?.active) {
                window.location.assign(`/studio?thread=${encodeURIComponent(pollThreadId)}`);
                return;
              }
              if (data.lastBuild && !data.lastBuild.active) {
                restoreRecovery(data.lastBuild, pollThreadId);
                setErrorMsg(data.lastBuild.error?.message ?? 'Stream disconnected after saving progress. Click Resume build to continue.');
                return;
              }
            }
          } catch {
            /* retry poll */
          }
          await new Promise((r) => window.setTimeout(r, 4_000));
        }
        setNeedsCheck(true);
        setErrorMsg('Lost live connection to the build stream. Use Check saved attempt to refresh status.');
        return;
      }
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
        | { data: { gameId: string; threadId?: string | null; versionNo: number; artifactUrl: string; orientation?: string } }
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
      setPreviewOrientation(body.data.orientation ?? 'portrait');
      setPreviewCollapsed(false);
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
    <main className="fb-studio">
      <div className="fb-studio-chat">
      <header
        className="fb-studio-header flex items-center justify-between gap-2 px-3 sm:px-4"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)', minHeight: 'calc(env(safe-area-inset-top, 0px) + 52px)' }}
      >
        <Link href="/" aria-label="Back to feed" className="fb-quiet-button shrink-0 px-2.5 text-sm">
          ←
        </Link>
        <div className="min-w-0 flex-1">
          <div className="fb-studio-name truncate">Vibecode Studio</div>
          <div className="truncate text-[10px] text-[var(--fb-muted)]">
            {gameId ? `chat · v${versionNo}` : threadId ? 'saved chat' : 'new chat'}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <StudioChatMenu threadId={threadId} disabled={isGenerating || checking || retrying || uploading} />
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            disabled={!design && !smoke && !review}
            aria-expanded={showDetails}
            className="fb-quiet-button disabled:opacity-35"
          >
            Build report
          </button>
        </div>
      </header>

      {/* Conversation */}
      <div ref={threadRef} className="fb-studio-thread overflow-y-auto px-3 py-4 sm:px-4 sm:py-5">
        {loadingThread ? <p role="status" className="py-4 text-sm text-[var(--fb-muted)]">Opening chat…</p> : historyError ? (
          <p role="alert" className="py-4 text-sm text-red-300">{historyError}</p>
        ) : turns.length === 0 ? (
          <div className="fb-studio-empty mx-auto max-w-lg py-6 sm:py-8">
            <p className="fb-kicker">New project</p>
            <h1>What will players do?</h1>
            <p className="mt-2 text-sm leading-relaxed text-[var(--fb-muted)]">Start with a mechanic, a goal and the controls. Play the first build, then refine it here.</p>
            <div className="mt-4 space-y-2">
              {EXAMPLES.map((idea) => (
                <button
                  key={idea}
                  type="button"
                  onClick={() => setPrompt(idea)}
                  className="fb-studio-example w-full px-3 py-2 text-left text-xs"
                >
                  {idea}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-lg space-y-2">
            {olderTurns !== null ? <button type="button" onClick={() => void loadOlderTurns()} disabled={loadingOlder}
              className="min-h-11 text-xs font-medium text-[var(--fb-accent)] hover:underline">{loadingOlder ? 'Loading…' : 'Load older messages'}</button> : null}
            {turns.map((turn) => (
              <div
                key={turn.id}
                className={
                  turn.role === 'user'
                    ? 'fb-turn fb-turn-user ml-6 px-3.5 py-2.5 text-sm sm:ml-8 sm:px-4 sm:py-3'
                    : 'fb-turn mr-6 px-3.5 py-2.5 text-sm sm:mr-8 sm:px-4 sm:py-3'
                }
              >
                {turn.imagePreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={turn.imagePreview}
                    alt="concept reference"
                    className="mb-2 h-20 w-20 rounded-lg border border-[var(--fb-line)] object-cover"
                  />
                ) : null}
                {turn.content}
              </div>
            ))}
          </div>
        )}

        {isGenerating ? (
          <div className="mx-auto mt-3 max-w-lg rounded-lg border border-[var(--fb-line)] bg-[var(--fb-raised)] px-3 py-2.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--fb-accent)]" />
              <span className="font-semibold capitalize text-[var(--fb-accent)]">{stage?.stage ?? 'working'}</span>
              <span className="text-[var(--fb-muted)]">{elapsed}s</span>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-[var(--fb-muted)]">{stage?.message}</p>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-[var(--fb-bg)]">
              <div
                className="h-full bg-[var(--fb-accent)] transition-all"
                style={{ width: `${stage?.progressPercent ?? 10}%` }}
              />
            </div>
          </div>
        ) : null}

        {(errorMsg || recovery || needsCheck) && !isGenerating ? (
          <div role="alert" className="mx-auto mt-3 max-w-lg rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-[11px] text-red-200">
            <p className="font-semibold">{needsCheck || recovery?.active ? 'Check build status' : 'Build needs attention'}</p>
            {traceId ? <p className="break-all text-[11px] text-[var(--fb-muted)]">Build reference: {traceId}</p> : null}
            <p className="break-words">{errorMsg}</p>
            {recovery?.resumeStage && !publishRetry && !needsCheck ? <p>Saved progress. Next: {STAGE_LABELS[recovery.resumeStage] ?? recovery.resumeStage}.</p> : null}
            {recovery?.canRestart && !needsCheck ? <p>No build checkpoint exists. Rebuilding will start from the saved brief.</p> : null}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {publishRetry ? (
                <button
                  type="button"
                  onClick={retryPublish}
                  disabled={retrying}
                  className="fb-primary px-3 text-[11px] font-semibold disabled:opacity-60"
                >
                  {retrying ? 'Publishing…' : 'Retry publishing'}
                </button>
              ) : null}
              {!publishRetry && !needsCheck && failedBrief && recovery && (recovery.resumeStage || recovery.canRestart) ? (
                <button type="button" disabled={isGenerating || checking} onClick={() => void runGeneration({ ...failedBrief,
                  resumeJobId: recovery.id, restartFromBrief: recovery.canRestart })}
                  className="fb-primary px-3 text-[11px] font-semibold disabled:opacity-50">
                  {recovery.canRestart ? 'Rebuild from saved brief' : recovery.resumeStage === 'delivery' ? 'Retry publishing' : 'Resume build'}
                </button>
              ) : null}
              {(needsCheck || recovery?.active) && threadId ? (
                <button type="button" disabled={isGenerating || checking} onClick={() => window.location.reload()}
                  className="fb-primary px-3 text-[11px] font-semibold disabled:opacity-50">Check saved attempt</button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                }}
                className="fb-quiet-button"
              >
                Dismiss
              </button>
            </div>
          </div>
        ) : null}

        {showDetails ? (
          <div className="mx-auto mt-3 max-w-lg space-y-2 rounded-lg border border-[var(--fb-line)] bg-[var(--fb-surface)] p-3 text-[11px] text-[var(--fb-muted)]">
            {design ? (
              <div>
                <div className="font-semibold text-[var(--fb-ink)]">Art direction</div>
                <p className="mt-1 leading-snug">{design.visualIdentity}</p>
                <div className="mt-1 flex gap-1">
                  {design.palette.map((colour) => (
                    <span key={colour} className="h-4 w-4 rounded border border-[var(--fb-line)]" style={{ background: colour }} />
                  ))}
                </div>
                <p className="mt-1 text-[var(--fb-muted)]">
                  Juice: {design.juice.small} / {design.juice.medium} / {design.juice.large}
                </p>
              </div>
            ) : null}
            {smoke ? (
              <div>
                <div className="font-semibold text-[var(--fb-ink)]">
                  Runtime gate {smoke.pass ? '✅' : '❌'} · {Math.round(smoke.fps)} fps
                </div>
                {smoke.uncaught.length || smoke.consoleErrors.length ? (
                  <ul className="mt-1 list-disc pl-4 text-red-300">
                    {[...smoke.uncaught, ...smoke.consoleErrors].slice(0, 4).map((line) => (
                      <li key={line} className="break-words">{line}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[var(--fb-muted)]">No console errors during a scripted play session.</p>
                )}
              </div>
            ) : null}
            {Object.keys(timings).length ? (
              <div>
                <div className="font-semibold text-[var(--fb-ink)]">Stage timings</div>
                <ul className="mt-1 text-[var(--fb-muted)]">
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
                <div className="font-semibold text-[var(--fb-ink)]">QA · {review.verdict}</div>
                <p className="mt-1 leading-snug">{review.summary}</p>
                {review.issues.length ? (
                  <ul className="mt-1 space-y-1">
                    {review.issues.slice(0, 5).map((issue) => (
                      <li key={issue.issue} className="text-[var(--fb-muted)]">
                        <span className="text-[var(--fb-ink)]">[{issue.severity}]</span> {issue.issue}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="fb-studio-composer px-3 pt-2.5">
      {remixIssue ? (
        <div className="mb-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          {remixIssue}
        </div>
      ) : null}

      {/* Composer */}

        {remixTitle || (failedBrief && !gameId) || clarifying ? (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            {remixTitle ? <div className="text-[var(--fb-muted)]">Remixing “{remixTitle}”</div> : <span />}
            {(failedBrief && !gameId) || clarifying ? (
              <button type="button" disabled={isGenerating || checking || retrying || uploading} onClick={() => window.location.assign('/studio')}
                className="text-xs text-[var(--fb-muted)] underline hover:text-[var(--fb-ink)] disabled:opacity-50">Start a new brief</button>
            ) : null}
          </div>
        ) : null}
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-1.5">
            <label className="shrink-0 text-[var(--fb-muted)]" htmlFor="studio-model">
              Model
            </label>
            <select
              id="studio-model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              title={STUDIO_MODELS.find((m) => m.id === model)?.blurb}
              className="min-w-0 max-w-full rounded-[7px] border border-[var(--fb-line)] bg-[var(--fb-bg)] px-2 py-1 text-[11px] text-[var(--fb-ink)] focus:border-[var(--fb-accent)] focus:outline-none"
            >
              {STUDIO_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <span className="hidden truncate text-[var(--fb-muted)] sm:inline">{STUDIO_MODELS.find((m) => m.id === model)?.blurb}</span>
          </div>

          <div className="flex min-w-0 items-center gap-1.5">
            <span className="shrink-0 text-[var(--fb-muted)]">Thinking</span>
            <div role="group" aria-label="Thinking level" className="inline-flex overflow-hidden rounded-[7px] border border-[var(--fb-line)] bg-[var(--fb-bg)]">
              {THINKING_LEVELS.map((level) => (
                <button
                  key={level.id}
                  type="button"
                  aria-pressed={thinking === level.id}
                  title={level.blurb}
                  onClick={() => setThinking(level.id)}
                  className="fb-studio-choice px-2 py-1 text-[11px] font-medium text-[var(--fb-muted)] aria-[pressed=false]:hover:text-[var(--fb-ink)]"
                >
                  {level.label}
                </button>
              ))}
            </div>
            <span className="hidden truncate text-[var(--fb-muted)] sm:inline">
              {THINKING_LEVELS.find((l) => l.id === thinking)?.blurb}
            </span>
          </div>
        </div>

        <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1 text-[11px]">
          {TEMPLATES.map((t) => (
            <button
              key={t.id || 'auto'}
              type="button"
              aria-pressed={templateId === t.id}
              onClick={() => setTemplateId(t.id)}
              className="fb-studio-choice shrink-0 whitespace-nowrap rounded-full border border-[var(--fb-line)] bg-[var(--fb-raised)] px-2.5 py-1 font-medium text-[var(--fb-muted)] aria-[pressed=false]:hover:border-[var(--fb-accent)] aria-[pressed=false]:hover:text-[var(--fb-ink)]"
            >
              {t.name}
            </button>
          ))}
        </div>

        {imagePreview ? (
          <div className="mb-2 flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imagePreview} alt="reference" className="h-10 w-10 rounded-lg border border-[var(--fb-line)] object-cover" />
            <span className="text-[11px] text-[var(--fb-muted)]">concept reference</span>
            <button
              type="button"
              onClick={() => {
                setImageKey(null);
                setImagePreview(null);
              }}
              className="ml-auto text-[11px] text-[var(--fb-muted)] hover:text-[var(--fb-ink)]"
            >
              remove
            </button>
          </div>
        ) : null}

        {/* The front desk asked something: answer it here, then the build starts. */}
        {questions.length > 0 ? (
          <div className="mb-2 space-y-2 rounded-lg border border-[var(--fb-line)] bg-[var(--fb-raised)] p-3">
            {questions.map((q) => (
              <div key={q.id}>
                <div className="mb-1 text-[11px] font-semibold text-[var(--fb-ink)]">{q.question}</div>
                <div className="flex flex-wrap gap-1.5">
                  {(q.options ?? []).map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={answers[q.id] === option}
                      onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: option }))}
                      className="fb-studio-choice rounded-full border border-[var(--fb-line)] bg-[var(--fb-surface)] px-2.5 py-1 text-[11px] text-[var(--fb-muted)] aria-[pressed=false]:hover:border-[var(--fb-accent)] aria-[pressed=false]:hover:text-[var(--fb-ink)]"
                    >
                      {option}
                    </button>
                  ))}
                  <input
                    value={answers[q.id] ?? ''}
                    onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    placeholder="or type it"
                    className="min-w-28 flex-1 rounded-full border border-[var(--fb-line)] bg-[var(--fb-bg)] px-2.5 py-1 text-[11px] text-[var(--fb-ink)] placeholder-[var(--fb-muted)] focus:border-[var(--fb-accent)] focus:outline-none"
                  />
                </div>
              </div>
            ))}
          </div>
        ) : null}

        <form onSubmit={submit} className="flex items-end gap-2">
          <label
            title="Attach reference image"
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-[7px] border border-[var(--fb-line)] bg-[var(--fb-raised)] text-[var(--fb-muted)] hover:border-[var(--fb-accent)] hover:text-[var(--fb-ink)]"
          >
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              aria-label="Attach reference image"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void pickImage(file);
                e.target.value = '';
              }}
            />
            {uploading ? '…' : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <circle cx="8.5" cy="9.5" r="1.5" />
                <path d="m21 15-4.5-4.5L6 20" />
              </svg>
            )}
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
            className="min-h-[44px] max-h-32 min-w-0 flex-1 resize-none rounded-[7px] border border-[var(--fb-line)] bg-[var(--fb-bg)] px-3 py-2.5 text-sm leading-snug text-[var(--fb-ink)] placeholder-[var(--fb-muted)] focus:border-[var(--fb-accent)] focus:outline-none"
          />
          {isGenerating || checking ? (
            <button
              type="button"
              onClick={stop}
              className="min-h-[44px] shrink-0 rounded-[7px] border border-red-500/50 bg-red-500/15 px-3.5 py-2.5 text-sm font-semibold text-red-200 hover:bg-red-500/25"
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              className="fb-primary shrink-0 px-3.5 py-2.5 text-sm font-semibold disabled:opacity-40"
            >
              {checking ? '…' : questions.length > 0 ? 'Build' : gameId ? 'Refine' : 'Build game'}
            </button>
          )}
        </form>
      </div>

      </div>

      <aside className="fb-studio-preview" data-empty={!artifactUrl} data-orientation={previewOrientation} aria-label="Playtest preview">
        <div className="fb-preview-heading flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-3 py-2">
          <div className="min-w-0 flex-1 basis-[110px]"><div className="fb-kicker">Playtest</div><div className="truncate text-sm font-semibold">{artifactUrl ? title || 'Game preview' : 'Preview'}</div></div>
          <div className="flex max-w-full flex-wrap items-center">
            {artifactUrl ? (
              <button
                type="button"
                onClick={() => {
                  if (iframeRef.current) iframeRef.current.src = artifactSrc(artifactUrl, SHIM_VERSION);
                }}
                className="fb-quiet-button" aria-label="Restart preview"
              >
                ↻ Restart
              </button>
            ) : null}
            {gameId ? <Link href={`/g/${gameId}`} className="fb-quiet-button">Open game</Link> : null}
            {artifactUrl ? <button type="button" className="fb-quiet-button fb-preview-toggle" aria-expanded={!previewCollapsed}
              aria-controls="studio-preview-stage" onClick={() => setPreviewCollapsed((value) => !value)}>{previewCollapsed ? 'Show' : 'Hide'}</button> : null}
            {gameId ? <button type="button" className="fb-quiet-button" onClick={() => setShowPublish(true)}>Post</button> : null}
          </div>
        </div>
        <div id="studio-preview-stage" className="fb-preview-stage" data-collapsed={previewCollapsed}>
          {artifactUrl ? (
            <div ref={previewFrameRef} className="fb-preview-frame" style={{ position: 'relative', overflow: 'hidden' }}>
              <iframe
                ref={iframeRef}
                src={artifactSrc(artifactUrl, SHIM_VERSION)}
                sandbox="allow-scripts"
                title="Game preview"
                referrerPolicy="no-referrer"
                style={{ ...fittedPreview.style, border: 0 }}
              />
            </div>
          ) : (
            <div className="fb-preview-placeholder">
              <p>{isGenerating ? 'Building…' : 'Your playable build will appear here.'}</p>
            </div>
          )}
        </div>
      </aside>
      <BottomNav desktopOnly />

      {showPublish ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPublish(false);
          }}
        >
          <div role="dialog" aria-modal="true" aria-label="Game published" className="relative w-full max-w-sm rounded-xl border border-[var(--fb-line)] bg-[var(--fb-surface)] p-5 text-[var(--fb-ink)]">
            <button
              type="button"
              aria-label="Close"
              onClick={() => setShowPublish(false)}
              className="fb-quiet-button absolute right-3 top-3 w-9"
            >
              ✕
            </button>
            <h3 className="mb-1 pr-8 text-lg font-bold">It’s live in the feed</h3>
            <p className="mb-4 text-xs text-[var(--fb-muted)]">
              Version {versionNo} is published and ranked in the vertical feed.
            </p>
            <div className="space-y-3 text-sm">
              <label className="block">
                <span className="mb-1 block text-xs text-[var(--fb-muted)]">Title</span>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-[7px] border border-[var(--fb-line)] bg-[var(--fb-bg)] px-3 py-2 text-sm text-[var(--fb-ink)] focus:border-[var(--fb-accent)] focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-[var(--fb-muted)]">Tags</span>
                <input
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  className="w-full rounded-[7px] border border-[var(--fb-line)] bg-[var(--fb-bg)] px-3 py-2 text-sm text-[var(--fb-ink)] focus:border-[var(--fb-accent)] focus:outline-none"
                />
              </label>
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={saveDetails}
                disabled={saving}
                style={{ minHeight: 44, fontSize: 14 }}
                className="fb-quiet-button flex-1 disabled:opacity-50"
              >
                {saving ? 'Saving…' : saved ? '✓ Saved' : 'Save details'}
              </button>
              <Link
                href="/"
                className="fb-primary flex-1 px-3 text-sm font-semibold hover:opacity-95"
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

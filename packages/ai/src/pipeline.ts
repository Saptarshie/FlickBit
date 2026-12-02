import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { RUNTIMES, resolveRuntime } from '@playloop/sdk';
import { stampRuntime, stripHtmlComments, stripJsComments, validateGame } from '@playloop/gamekit';
import { designGame } from './design';
import { generateCode, type GenerateOptions } from './generator';
import { reviewVisual, visualDefects, type VisualReview } from './visual';
import { extractManifest } from '@playloop/gamekit';
import { extractOrGenerateMetadata } from './metadata';
import { planGame } from './planner';
import { generateLudraGame, LudraRepairError, repairLudraGame, sceneFromArtifact, type LudraGame } from './ludra';
import { repairCode } from './repair';
import { buildBudget, DEFAULT_BUILD_BUDGET_MS, withSignal } from './build-budget';
import { reviewGame } from './review';
import { extractPlan, sectionIndex, type RepairNote } from './plan';
import { searchAssets, type AssetRecord } from '@playloop/assets';
import type {
  AiProvider,
  GameSpec,
  GeneratedGame,
  GenerationOptions,
  GenerationProgress,
  ReviewReport,
  PlaytestSummary,
  SmokeSummary,
} from './types';

/**
 * The asset vocabulary, read from the play origin's index (or the local copy).
 * Deliberately small: the coder sees a list it can hold in its head, not a
 * catalogue of 50,000 files.
 */
/**
 * Pick the 24 assets a coder should see.
 *
 * The catalogue is real now (158 items after the Kenney import) but a prompt can
 * only carry a couple of dozen. Sending the 24 smallest files would send empty
 * tiles; sending the first 24 would send whatever the filesystem returns first.
 * Rank by what the game actually needs: kind, then tag overlap with the spec, then
 * smaller files (cheaper cards).
 */
function rankCatalogue<T extends { id: string; kind: string; tags: string[]; bytes?: number; category?: string }>(
  catalogue: T[],
  spec: GameSpec,
  limit = 24,
): T[] {
  // Ask the registry, not a hand-rolled sort: it scores name/tag/category matches
  // against the brief and returns the top-k instead of "the first 24 files".
  const query = [spec.title, spec.genre, spec.coreMechanic, spec.concept].filter(Boolean).join(' ');
  // The registry expects name + tags; a caller that only has ids still works.
  const indexed = catalogue.map((a) => ({ name: a.id, ...a })) as unknown as AssetRecord[];
  const ranked = searchAssets({ version: 1, assets: indexed }, { text: query, limit }) as unknown as T[];

  // A 3D brief that only ever sees sprites will draw boxes. Models reach the
  // shortlist by kind, not by matching words the author never wrote.
  if (spec.runtime === 'babylon') {
    // Only offer models that are one file: a .glb whose textures live beside it 404s
    // inside the frame, and the repair loop cannot fix a missing binary.
    const models = catalogue
      .filter((a) => a.kind === 'model' && !ranked.includes(a) && (a as { selfContained?: boolean }).selfContained !== false)
      .slice(0, Math.min(8, limit));
    if (models.length > 0) return [...models, ...ranked].slice(0, limit);
  }

  if (ranked.length >= Math.min(limit, catalogue.length)) return ranked;

  // Nothing matched the brief by text: fall back to what the game needs most.
  const weight: Record<string, number> = { sprite: 4, tileset: 3, ui: 2, icon: 2, background: 1, model: 3 };
  const rest = catalogue.filter((a) => !ranked.includes(a));
  rest.sort((a, b) => (weight[b.kind] ?? 0) - (weight[a.kind] ?? 0) || (a.bytes ?? 0) - (b.bytes ?? 0));
  return [...ranked, ...rest].slice(0, limit);
}

async function loadAssetCatalogue(signal: AbortSignal): Promise<
  Array<{ id: string; kind: string; width?: number; height?: number; file: string; tags: string[]; category?: string; selfContained?: boolean }>
> {
  // The Next server runs with its own cwd (apps/web), the worker with another,
  // and tests with a third. Walk up from wherever we are instead of guessing.
  const roots: string[] = [process.cwd()];
  for (let dir = process.cwd(), i = 0; i < 5; i += 1) {
    dir = path.resolve(dir, '..');
    roots.push(dir);
  }
  const candidates = [
    process.env.ASSETS_INDEX,
    ...roots.flatMap((root) => [path.join(root, 'apps', 'play-worker', 'assets', 'index.json'), path.join(root, 'assets', 'index.json')]),
  ].filter((p): p is string => Boolean(p));
  for (const candidate of candidates) {
    try {
      const raw = await readFile(candidate, { encoding: 'utf8', signal });
      const parsed = JSON.parse(raw) as { assets?: Array<Record<string, unknown>> };
      return (parsed.assets ?? [])
        .filter((a) => typeof a['file'] === 'string' && typeof a['id'] === 'string')
        .map((a) => ({
          id: String(a['id']),
          kind: String(a['kind'] ?? 'sprite'),
          category: typeof a['category'] === 'string' ? a['category'] : undefined,
          selfContained: a['selfContained'] === true ? true : a['selfContained'] === false ? false : undefined,
          ...(typeof a['width'] === 'number' ? { width: a['width'] } : {}),
          ...(typeof a['height'] === 'number' ? { height: a['height'] } : {}),
          file: String(a['file']),
          tags: Array.isArray(a['tags']) ? (a['tags'] as string[]) : [],
        }));
    } catch {
      signal.throwIfAborted();
      // try the next location
    }
  }
  return [];
}

export async function runGenerationPipeline(
  options: GenerationOptions,
  provider: AiProvider,
): Promise<GeneratedGame> {
  let stage = 'starting';
  const budget = buildBudget(options, provider, () => stage);
  const expiresAt = Date.now() + (options.timeBudgetMs ?? DEFAULT_BUILD_BUDGET_MS);
  try {
    return await generateWithinBudget({ ...options, onProgress: (progress) => {
      stage = progress.stage;
      return options.onProgress?.(progress);
    } }, budget.provider, budget.signal, () => expiresAt - Date.now());
  } finally {
    budget.dispose();
  }
}

async function generateWithinBudget(
  options: GenerationOptions, provider: AiProvider, signal: AbortSignal, timeRemaining: () => number,
): Promise<GeneratedGame> {
  signal.throwIfAborted();
  const {
    prompt,
    templateId,
    baseCode,
    isRemix,
    isEdit,
    history,
    imageDataUrl,
    onProgress,
    maxRepairs = 3,
  } = options;

  const startedAt = Date.now();
  const timings: Record<string, number> = {};
  let stageStart = startedAt;

  const reportProgress = (progress: GenerationProgress) => {
    const now = Date.now();
    const previous = (progress as GenerationProgress & { stage?: string }).stage;
    if (previous) {
      // Attribute the time since the last transition to the stage we just left.
      timings[lastStage] = (timings[lastStage] ?? 0) + (now - stageStart);
      stageStart = now;
      lastStage = previous;
    }
    onProgress?.(progress);
  };
  let lastStage = 'start';

  const trace = options.trace;
  trace?.add('start', {
    promptChars: prompt.length,
    templateId: templateId ?? null,
    isEdit: Boolean(baseCode),
    isRemix: Boolean(isRemix),
    hasImage: imageDataUrl !== null && imageDataUrl !== undefined,
  });

  // Stage 1: plan. A follow-up reuses the existing spec (see GenerationOptions.spec).
  let spec = options.spec;
  if (!spec) {
    reportProgress({ stage: 'spec', message: 'Planning mechanics and win/lose conditions...', progressPercent: 8 });
    spec = await planGame(prompt, provider, templateId);
  }
  trace?.add('plan', {
    title: spec.title,
    genre: spec.genre,
    templateId: spec.templateId,
    runtime: spec.runtime ?? null,
    controls: spec.controls ?? null,
    concept: spec.concept,
  });

  // The catalogue is read once per build: design brief and coder prompt share it.
  const catalogue = spec.assetMode === 'procedural' ? [] : await withSignal(signal, () => loadAssetCatalogue(signal));

  // Stage 2: art direction. Skipped for follow-up edits: the design exists.
  let design: GeneratedGame['design'];
  // A remix gets a fresh visual identity even though it starts from a build;
  // a plain follow-up keeps the brief it was made with.
  if ((!baseCode || isRemix) && !options.skipDesign && (spec.buildScope !== 'small' || imageDataUrl)) {
    reportProgress({
      stage: 'design',
      message: 'Art director is writing the visual and juice brief...',
      progressPercent: 18,
    });
    // The art director gets the same ranked shortlist the coder will, so its brief
    // can name a sprite instead of describing a shape to draw.
    design = await designGame(prompt, spec, provider, imageDataUrl, catalogue.length > 0 ? rankCatalogue(catalogue, spec, 16) : undefined);
    trace?.add('design', {
      visualIdentity: design.visualIdentity,
      palette: design.palette,
      hud: design.hud,
    });
  }

  // Stage 3: code
  reportProgress({
    stage: 'generating',
    message: baseCode ? 'Applying your change to the current build...' : `Synthesizing game (${spec.templateId})...`,
    progressPercent: 30,
  });

  const codeOptions: GenerateOptions = {
    baseCode,
    isRemix,
    isEdit,
    design,
    history,
    imageDataUrl,
    ...(catalogue.length > 0 ? { assetCatalogue: rankCatalogue(catalogue, spec) } : {}),
  };
  // A Ludra game is authored as scene JSON, not as an HTML file: the coder turn writes a
  // few hundred bytes of data and the platform builds the artifact around it. The rest of
  // the pipeline — static gate, smoke, playtest, visual, QA — is unchanged, because the
  // output is still one HTML artifact with a pl-manifest.
  const chosenRuntime = resolveRuntime(spec.runtime);
  /**
   * A Ludra artifact is built by us from scene JSON, not written as free-form HTML. That
   * means the HTML-repair path is wrong for it: asking the model to "return the complete
   * corrected document" would replace our generated artifact with a hand-written page and
   * throw the scene away. Ludra defects are fixed in the scene, before the artifact exists.
   */
  const isLudra = chosenRuntime.id === 'ludra';
  let ludraGame: LudraGame | null = null;
  let code: string;
  if (isLudra) {
    const built = await generateLudraGame(prompt, spec, provider, {
      onProgress: (message) => reportProgress({ stage: 'generating', message, progressPercent: 35 }),
    });
    ludraGame = built.game;
    code = built.html;
  } else {
    code = await generateCode(prompt, spec, provider, codeOptions);
  }

  const runtime = chosenRuntime;
  const stamp = (html: string) => stampRuntime(html, {
    runtime: runtime.id,
    ...(runtime.id === 'micro' ? {} : { runtimeVersion: RUNTIMES[runtime.id].version }),
  });
  let repairsCount = 0;
  const journal: RepairNote[] = [];
  const repairLimit = Math.min(3, Math.max(0, maxRepairs));
  const inspect = (html: string) => {
    const report = validateGame(html);
    const source = stripHtmlComments(html);
    if (spec.assetMode === 'procedural' && (report.manifest?.assets?.length || /\/a\/|\bassetUrl\b/i.test(source))) {
      report.errors.push('This is a procedural-only build: remove catalogue asset references and replace them with code-drawn art or synthesized sound.');
    }
    const hasScoreCall = () => [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].some((m) => {
      const type = /(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[1] ?? '');
      const mime = (type?.[1] ?? type?.[2] ?? type?.[3] ?? '').trim();
      return (!mime || /^(?:module|(?:text|application)\/(?:java|ecma)script)$/i.test(mime)) &&
        /\bPlayLoop\s*\.\s*submitScore\s*\(/.test(stripJsComments(m[2] ?? ''));
    });
    if (report.manifest?.scoring === 'higher' && !hasScoreCall()) {
      report.errors.push('This game declares scoring: higher but never calls PlayLoop.submitScore().');
    }
    trace?.add('gate', { name: 'validate', ok: report.errors.length === 0, errors: report.errors, warnings: report.warnings, bytes: Buffer.byteLength(html) });
    return report;
  };
  code = stamp(code);
  const verify = async (html: string, checkSignal = signal) => {
    const report = inspect(html);
    let smoke: SmokeSummary | null = null;
    let playtest: PlaytestSummary | null = null;
    const defects = [...report.errors];
    checkSignal.throwIfAborted();
    if (defects.length === 0 && options.smoke) {
      reportProgress({ stage: 'testing', message: 'Checking that the build boots in a browser…', progressPercent: 67 });
      smoke = await withSignal(checkSignal, () => options.smoke!(html, checkSignal));
      trace?.add('gate', { name: 'smoke', ...smoke });
      if (!smoke.pass) defects.push(...smoke.uncaught, ...smoke.consoleErrors, 'Runtime smoke test failed: check boot, rendering, input and frame rate.');
    }
    if (defects.length === 0 && options.playtest) {
      reportProgress({ stage: 'playtesting', message: 'Checking gameplay and controls…', progressPercent: 76 });
      playtest = await withSignal(checkSignal, () => options.playtest!(html, checkSignal));
      trace?.add('gate', { name: 'playtest', ...playtest });
      if (!playtest.pass) defects.push(...(playtest.defects.length ? playtest.defects : ['Gameplay test failed']));
    }
    return { report, smoke, playtest, defects };
  };
  const repair = async (defects: string[], stage: string, repairSignal = signal) => {
    const repairProvider: AiProvider = {
      generateText: (prompt, options) => provider.generateText(prompt, { ...options, signal: repairSignal }),
    };
    repairsCount += 1;
    reportProgress({ stage: 'repairing', message: `Repair ${repairsCount}/${repairLimit} (${stage}): ${defects[0] ?? ''}`.slice(0, 160), progressPercent: 84 });
    trace?.add('repair', { stage, attempt: repairsCount, defects });
    if (ludraGame) {
      const candidate = await repairLudraGame(ludraGame, defects, repairProvider, { spec, maxRepairs: 1 });
      return { html: stamp(candidate.html), game: candidate.game };
    }
    const html = await repairCode(code, { errors: defects }, repairProvider, [], {
      plan: extractPlan(code), journal, sections: sectionIndex(code), brief: prompt, preferEdits: stage === 'quality review',
    });
    return { html: stamp(html), game: null };
  };

  reportProgress({ stage: 'validating', message: 'Checking sandbox safety and completeness…', progressPercent: 55 });
  let verified = await verify(code);
  while (verified.defects.length > 0 && repairsCount < repairLimit) {
    const defects = verified.defects;
    let candidate: Awaited<ReturnType<typeof repair>>;
    try {
      candidate = await repair(defects, 'required checks');
    } catch (err) {
      signal.throwIfAborted();
      if (!(err instanceof LudraRepairError)) throw err;
      trace?.add('repair_rejected', { stage: 'required checks', message: err.message });
      verified = { ...verified, defects: [...defects, err.message] };
      continue;
    }
    if (candidate.html === code) break;
    const next = await verify(candidate.html);
    // Runtime-only failures must not replace a statically valid working baseline
    // with an invalid document. Feed the rejected candidate diagnostics to the next attempt.
    if (next.report.errors.length === 0 || verified.report.errors.length > 0) {
      code = candidate.html;
      ludraGame = candidate.game;
      if (!next.defects.length) journal.push({ attempt: repairsCount, stage: 'verification', issue: defects[0] ?? '' });
    }
    verified = next.report.errors.length === 0 || verified.report.errors.length > 0 ? next : { ...verified, defects: [...defects, ...next.defects] };
  }
  if (verified.defects.length > 0) throw new Error(`No playable build passed verification: ${verified.defects.join('; ')}`);

  let visual: VisualReview | null = null;
  let review: ReviewReport | null = null;
  if (options.capture && timeRemaining() >= 95_000) {
    reportProgress({ stage: 'visual', message: 'Reviewing the game’s rendered frames…', progressPercent: 85 });
    try {
      const captureSignal = AbortSignal.any([signal, AbortSignal.timeout(45_000)]);
      const shots = await withSignal(captureSignal, () => options.capture!(code, captureSignal));
      visual = await reviewVisual({ shots, spec, description: extractManifest(code)?.description, provider });
      if (visual) trace?.add('gate', { name: 'visual', ...visual });
    } catch (err) {
      signal.throwIfAborted();
      trace?.add('gate', { name: 'visual', unavailable: true, message: String(err) });
    }
  }
  const readReview = () => {
    const ludraScene = isLudra ? sceneFromArtifact(code) : null;
    return reviewGame({
      code: ludraScene ? JSON.stringify(ludraScene, null, 2) : code, spec, design, smoke: verified.smoke, provider, creatorBrief: prompt,
      engine: isLudra ? { id: 'ludra', language: 'json', note: 'The artifact is a bootstrap around this scene.' } : undefined,
    });
  };
  if (!options.skipReview && timeRemaining() >= 50_000) {
    reportProgress({ stage: 'reviewing', message: 'Reviewing the build against the creator’s brief…', progressPercent: 87 });
    review = await readReview();
    trace?.add('gate', { name: 'review', ...review });
  }
  signal.throwIfAborted();
  const critical = review?.issues.filter((issue) => issue.severity === 'critical') ?? [];
  const major = review?.issues.filter((issue) => issue.severity === 'major') ?? [];
  const visualFeedback = visual?.issues.some((issue) => issue.severity === 'critical') ? visualDefects(visual) : [];
  const feedback = [
    ...critical, ...(review?.verdict === 'revise' && major.length >= 2 ? major : []),
  ].slice(0, 6).map((issue) => `[${issue.severity}] ${issue.issue} → ${issue.fix}`).concat(visualFeedback);
  // One quality pass, not several full rewrites. Commit only after re-running the
  // mandatory checks on the candidate; otherwise retain the known playable version.
  if (feedback.length > 0 && repairsCount < repairLimit && timeRemaining() >= 90_000) {
    try {
      const qualitySignal = AbortSignal.any([signal, AbortSignal.timeout(Math.min(85_000, timeRemaining() - 50_000))]);
      const candidate = await repair(feedback, 'quality review', qualitySignal);
      if (candidate.html !== code) {
        const next = await verify(candidate.html, qualitySignal);
        if (next.defects.length === 0) {
          code = candidate.html;
          ludraGame = candidate.game;
          verified = next;
          visual = null; // the earlier screenshots were for different bytes
          if (critical.length > 0) {
            reportProgress({ stage: 'reviewing', message: 'Rechecking the blocking review findings…', progressPercent: 90 });
            review = await readReview();
            trace?.add('gate', { name: 'review', ...review });
          } else {
            review = null; // do not attach the earlier candidate’s review as current
          }
        } else {
          trace?.add('repair_rejected', { stage: 'quality review', defects: next.defects });
        }
      }
    } catch (err) {
      signal.throwIfAborted();
      trace?.add('repair_rejected', { stage: 'quality review', message: String(err) });
    }
  }
  // A critical source review must be cleared, not just replaced by stale gate reports.
  const unresolved = review?.issues.find((issue) => issue.severity === 'critical');
  if (unresolved || (critical.length > 0 && (!review || review.available === false))) {
    throw new Error(`Build blocked by quality review: ${unresolved?.issue ?? critical[0]?.issue}`);
  }
  const { report: validateReport, smoke, playtest } = verified;
  signal.throwIfAborted();

  // Stage 7: metadata
  reportProgress({ stage: 'metadata', message: 'Naming the game and extracting tags...', progressPercent: 92 });
  const metadata = await extractOrGenerateMetadata(code, spec, provider);

  const bytes = Buffer.from(code, 'utf8');
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  trace?.add('done', {
    bytes: bytes.byteLength,
    sha256,
    repairs: repairsCount,
    title: metadata.title,
    timingsMs: timings,
  });
  reportProgress({ stage: 'done', message: 'Game generated and ready to play!', progressPercent: 100 });

  return {
    code,
    sha256,
    bytes: bytes.byteLength,
    spec,
    metadata,
    validateReport,
    repairsCount,
    design,
    smoke,
    review,
    playtest,
    visual,
    timingsMs: timings,
  };
}

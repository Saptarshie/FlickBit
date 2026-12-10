import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { PLAYTEST_WORKER_BUDGET_MS, RUNTIMES, SHIM_VERSION, resolveRuntime } from '@playloop/sdk';
import { HARD_LIMIT_BYTES, stampRuntime, stripHtmlComments, stripJsComments, validateGame } from '@playloop/gamekit';
import { designGame } from './design';
import { generateCode, type GenerateOptions } from './generator';
import { reviewVisual, visualDefects, type VisualReview } from './visual';
import { extractManifest } from '@playloop/gamekit';
import { extractOrGenerateMetadata } from './metadata';
import { planGame } from './planner';
import { generateLudraGame, LudraRepairError, repairLudraGame, sceneFromArtifact } from './ludra';
import { LocalRepairError, repairCode } from './repair';
import { buildBudget, DEFAULT_BUILD_BUDGET_MS, withSignal } from './build-budget';
import { reviewGame } from './review';
import { extractPlan, sectionIndex, type RepairNote } from './plan';
import { architectBlueprint, goldfishAuditSpec, recordGoldfishFindingsToVfs } from './agents/egm';
import { runReactWorkspaceAgent } from './agents/react-coder';
import { bundleWorkspace, VirtualWorkspace } from './vfs';
import { searchAssets, type AssetRecord } from '@playloop/assets';
import { checkpointStage } from './types';
import type {
  AiProvider,
  BuildCheckpoint,
  GameSpec,
  GeneratedGame,
  GenerationOptions,
  GenerationProgress,
  ReviewReport,
  PlaytestSummary,
  SmokeSummary,
} from './types';

// Bump when a mandatory verification change invalidates cached results.
const REQUIRED_GATE_REVISION = 1;
const artifactHash = (source: string | Buffer) => createHash('sha256').update(source).digest('hex');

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
    maxRepairs = 12,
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
  let spec = options.checkpoint?.spec ?? options.spec;
  if (!spec) {
    reportProgress({ stage: 'spec', message: 'Planning mechanics and win/lose conditions...', progressPercent: 8 });
    spec = await planGame(prompt, provider, templateId);
  }
  let saved: BuildCheckpoint = options.checkpoint ?? { version: 1, spec };
  const commit = async (change: Partial<BuildCheckpoint>) => {
    signal.throwIfAborted();
    const next = { ...saved, ...change };
    await withSignal(signal, async () => options.saveCheckpoint?.(next));
    saved = next;
    if (options.saveCheckpoint) trace?.add('checkpoint', { nextStage: checkpointStage(saved), hasDraft: saved.code !== undefined });
  };
  if (!options.checkpoint) await commit({});
  else {
    const nextStage = checkpointStage(saved);
    trace?.add('resumed', { nextStage });
    reportProgress({ stage: nextStage === 'delivery' ? 'metadata' : nextStage, message: 'Resuming saved build…', progressPercent: 25 });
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
  const catalogue = saved.code !== undefined || spec.assetMode === 'procedural' ? [] : await withSignal(signal, () => loadAssetCatalogue(signal));

  // Stage 2: art direction. Skipped for follow-up edits: the design exists.
  let design = saved.design ?? undefined;
  // A remix gets a fresh visual identity even though it starts from a build;
  // a plain follow-up keeps the brief it was made with.
  if (saved.design === undefined && (!baseCode || isRemix) && !options.skipDesign && (spec.buildScope !== 'small' || imageDataUrl)) {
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

  if (saved.design === undefined) await commit({ design: design ?? null });
  // Stage 3: code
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
  const runtime = chosenRuntime;
  const stamp = (html: string) => stampRuntime(html, {
    runtime: runtime.id,
    ...(runtime.id === 'micro' ? {} : { runtimeVersion: RUNTIMES[runtime.id].version }),
  });
  const useV2 =
    Boolean(provider.generateChat) &&
    options.enableV2Agent !== false &&
    process.env.PLAYLOOP_V2_AGENT !== '0' &&
    !isLudra &&
    (spec.buildScope !== 'small' || Boolean(saved.vfs || options.priorVfs));

  let vfs: VirtualWorkspace | undefined = saved.vfs
    ? VirtualWorkspace.fromSnapshot(saved.vfs)
    : options.priorVfs
      ? VirtualWorkspace.fromSnapshot(options.priorVfs)
      : undefined;
  let chatMessages = saved.chatMessages ?? options.priorChatMessages;

  let code = saved.code;
  if (code === undefined) {
    reportProgress({ stage: 'generating', message: baseCode ? 'Applying your change to the current build…' : 'Writing the game from the plan…', progressPercent: 30 });
    if (useV2) {
      if (!vfs) {
        vfs = new VirtualWorkspace({
          'manifest.json': JSON.stringify({
            title: spec.title,
            description: spec.concept,
            controls: /joystick|button|mixed|drag|swipe/i.test(spec.controls) ? 'mixed' : 'tap',
            orientation: 'portrait',
            sdkVersion: 1,
            tags: [spec.genre || 'arcade'],
            scoring: 'higher',
            hint: spec.controls.slice(0, 80),
          }, null, 2),
        });
      }
      const resumingVfs = Boolean(saved.vfs && (vfs.has('.agent/spec.md') || vfs.listFiles('src').length > 0));
      if (!resumingVfs) {
        await architectBlueprint({ prompt, spec, design, provider, vfs, trace });
        const specAudit = await goldfishAuditSpec({ prompt, vfs, provider, trace });
        if (specAudit.verdict === 'revise' && specAudit.gaps.length > 0) {
          vfs.writeFile(
            '.agent/qa-findings.md',
            specAudit.gaps.map((g) => `[spec/${g.severity}] ${g.issue} -> ${g.fix}`).join('\n'),
            { trace, note: 'goldfish spec audit gaps' },
          );
        }
        await commit({ vfs: vfs.toSnapshot(), chatMessages });
      }
      const existingSrc = vfs.listFiles('src').map((f) => f.path);
      const reactPrompt = [
        options.priorVfs || baseCode
          ? `Apply this follow-up modification cleanly to the existing modular workspace:\n${prompt}`
          : resumingVfs
            ? `Resume building from your saved VFS workspace (${existingSrc.length} file(s) present: ${existingSrc.join(', ') || 'none yet'}). Keep working modules intact, check .agent/checklist.json & .agent/notes.md, finish any remaining implementation, run lsp_diagnostics + bundle_validate + run_browser_gate.`
            : `Build the modular HTML5 game workspace in VFS following .agent/spec.md and .agent/checklist.json.\nYou may scaffold src/config.js and src/state.js first and call fan_out_subagents for complex independent subsystems.\nCreator brief:\n${prompt}`,
        design ? `Art direction:\n${JSON.stringify(design, null, 2)}` : '',
        history?.length ? `Earlier turns:\n${history.join('\n')}` : '',
      ].filter(Boolean).join('\n\n');

      const v2Out = await runReactWorkspaceAgent({
        prompt: reactPrompt,
        spec,
        design,
        vfs,
        provider,
        trace,
        signal,
        stage: 'generating',
        catalogue,
        messages: chatMessages,
        smoke: options.smoke,
        playtest: options.playtest,
        onCheckpoint: async (snap, msgs) => {
          chatMessages = msgs;
          await commit({ vfs: snap, chatMessages: msgs });
        },
        onProgress: (message) => reportProgress({ stage: 'generating', message, progressPercent: 45 }),
      });
      chatMessages = v2Out.messages;
      let bundled = await bundleWorkspace(vfs, { runtime: runtime.id, assetMode: spec.assetMode, trace });
      let candidateHtml = bundled.html || v2Out.html;
      const hasModularSource = vfs.listFiles('src').length > 0 || vfs.has('scene.json');

      // If modular files were authored but bundling still failed (e.g., maxSteps reached or missing src/main.js),
      // feed exact bundle diagnostics back to V2 instead of throwing away modular work for one-shot HTML.
      if (!candidateHtml && hasModularSource && timeRemaining() >= 90_000) {
        const recoveryErrs = bundled.errors.length > 0 ? bundled.errors : ['Workspace did not produce runnable HTML'];
        vfs.writeFile('.agent/qa-findings.md', recoveryErrs.map((e) => `- ${e}`).join('\n'), { trace });
        const recOut = await runReactWorkspaceAgent({
          prompt: [
            'The modular workspace failed to bundle cleanly. Fix the build errors below without discarding existing modules, and run `bundle_validate` cleanly:',
            ...recoveryErrs.map((e, i) => `${i + 1}. ${e}`),
          ].join('\n'),
          spec,
          design,
          vfs,
          provider,
          trace,
          signal,
          stage: 'generating',
          catalogue,
          messages: chatMessages,
          maxSteps: 12,
          smoke: options.smoke,
          playtest: options.playtest,
          onCheckpoint: async (snap, msgs) => {
            chatMessages = msgs;
            await commit({ vfs: snap, chatMessages: msgs });
          },
          onProgress: (message) => reportProgress({ stage: 'generating', message, progressPercent: 48 }),
        });
        chatMessages = recOut.messages;
        bundled = await bundleWorkspace(vfs, { runtime: runtime.id, assetMode: spec.assetMode, trace });
        candidateHtml = bundled.html || recOut.html;
      }

      if (candidateHtml) {
        code = stamp(candidateHtml);
      } else if (!hasModularSource) {
        // Model emitted zero modular files (tool calling unsupported/refused) — fall back to v1 generator.
        vfs = undefined;
        chatMessages = undefined;
        code = stamp(await generateCode(prompt, spec, provider, codeOptions));
      } else {
        // Preserve modular VFS checkpoint for Resume rather than replacing partial modular work with 1-shot HTML.
        await commit({ vfs: vfs.toSnapshot(), chatMessages });
        throw new Error(`Modular workspace bundle incomplete: ${bundled.errors.join('; ') || 'missing runnable bundle'}`);
      }
      if (!code.trim() || Buffer.byteLength(code) > HARD_LIMIT_BYTES) {
        throw new Error('The coding call did not produce a draft within the artifact size limit.');
      }
      await commit({ code, vfs: vfs?.toSnapshot(), chatMessages });
    } else {
      const built = isLudra ? await generateLudraGame(prompt, spec, provider, {
        onProgress: (message) => reportProgress({ stage: 'generating', message, progressPercent: 35 }),
      }) : null;
      code = stamp(built?.html ?? await generateCode(prompt, spec, provider, codeOptions));
      if (!code.trim() || Buffer.byteLength(code) > HARD_LIMIT_BYTES) {
        throw new Error('The coding call did not produce a draft within the artifact size limit.');
      }
      await commit({ code, ludra: built?.game });
    }
  }
  let repairsCount = 0;
  const journal: RepairNote[] = [...(saved.journal ?? [])];
  const repairLimit = Math.min(12, Math.max(0, maxRepairs));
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
  const gatePolicy = JSON.stringify([REQUIRED_GATE_REVISION, SHIM_VERSION, options.verificationRevision ?? '', Boolean(options.smoke), Boolean(options.playtest)]);
  const verify = async (html: string, checkSignal = signal) => {
    const report = inspect(html);
    let smoke: SmokeSummary | null = null;
    let playtest: PlaytestSummary | null = null;
    const defects = [...report.errors];
    checkSignal.throwIfAborted();
    if (defects.length === 0 && options.smoke) {
      reportProgress({ stage: 'testing', message: 'Checking that the build boots in a browser…', progressPercent: 67 });
      const tSmoke = Date.now();
      smoke = await withSignal(checkSignal, () => options.smoke!(html, checkSignal));
      trace?.add('gate', { name: 'smoke', durationMs: Date.now() - tSmoke, ...smoke });
      if (!smoke.pass) defects.push(...smoke.uncaught, ...smoke.consoleErrors, 'Runtime smoke test failed: check boot, rendering, input and frame rate.');
    }
    if (defects.length === 0 && options.playtest) {
      reportProgress({ stage: 'playtesting', message: 'Checking gameplay and controls…', progressPercent: 76 });
      const tPlay = Date.now();
      playtest = await withSignal(checkSignal, () => options.playtest!(html, checkSignal));
      trace?.add('gate', { name: 'playtest', ...playtest, durationMs: playtest.durationMs ?? (Date.now() - tPlay) });
      if (!playtest.pass) defects.push(...(playtest.defects.length ? playtest.defects : ['Gameplay test failed']));
    }
    return { report, smoke, playtest, defects, policy: gatePolicy, sourceSha256: artifactHash(html) };
  };
  const repair = async (
    source: string,
    defects: string[],
    stage: string,
    repairSignal = signal,
    preferEdits = true,
  ) => {
    const repairProvider: AiProvider = {
      generateText: (p, opts) => provider.generateText(p, { ...opts, signal: repairSignal }),
      ...(provider.generateChat
        ? { generateChat: (msgs, opts) => provider.generateChat!(msgs, { ...opts, signal: repairSignal }) }
        : {}),
    };
    repairsCount += 1;
    reportProgress({ stage: 'repairing', message: `Repair ${repairsCount}/${repairLimit} (${stage}): ${defects[0] ?? ''}`.slice(0, 160), progressPercent: 84 });
    trace?.add('repair', { stage, attempt: repairsCount, defects });
    const ludraGame = saved.ludra;
    if (ludraGame) {
      const candidate = await repairLudraGame(ludraGame, defects, repairProvider, { spec, maxRepairs: 1 });
      return { code: stamp(candidate.html), ludra: candidate.game };
    }
    if (useV2 && vfs && repairProvider.generateChat) {
      const workVfs = VirtualWorkspace.fromSnapshot(vfs.toSnapshot());
      workVfs.writeFile('.agent/qa-findings.md', defects.map((d) => `- ${d}`).join('\n'), { trace });
      const res = await runReactWorkspaceAgent({
        prompt: `Fix all listed defects in the VFS workspace cleanly without regressing passing checks:\n${defects.map((d, i) => `${i + 1}. ${d}`).join('\n')}`,
        spec,
        design,
        vfs: workVfs,
        provider: repairProvider,
        trace,
        signal: repairSignal,
        stage: 'repairing',
        catalogue,
        messages: [...(chatMessages ?? [])],
        smoke: options.smoke,
        playtest: options.playtest,
        onProgress: (msg) => reportProgress({ stage: 'repairing', message: msg, progressPercent: 86 }),
      });
      const bundled = await bundleWorkspace(workVfs, { runtime: runtime.id, assetMode: spec.assetMode, trace });
      const repairedHtml = bundled.html || res.html;
      if (repairedHtml) {
        return {
          code: stamp(repairedHtml),
          ludra: undefined,
          vfs: workVfs.toSnapshot(),
          chatMessages: res.messages,
        };
      }
    }
    const html = await repairCode(source, { errors: defects }, repairProvider, [], {
      plan: extractPlan(source), journal, sections: sectionIndex(source), brief: prompt, preferEdits,
    });
    return { code: stamp(html), ludra: undefined };
  };

  const acceptCandidate = (cand: NonNullable<BuildCheckpoint['candidate']>) => {
    if (cand.vfs) vfs = VirtualWorkspace.fromSnapshot(cand.vfs);
    if (cand.chatMessages) chatMessages = cand.chatMessages;
  };

  const verifyDraft = (source: string) => {
    reportProgress({ stage: 'validating', message: 'Checking sandbox safety and completeness…', progressPercent: 55 });
    return verify(source);
  };
  const needsGates = (source: string, checks: NonNullable<BuildCheckpoint['required']>) =>
    checks.policy !== gatePolicy || checks.sourceSha256 !== artifactHash(source);
  let verified: NonNullable<BuildCheckpoint['required']>;
  const storedChecks = saved.required;
  if (!storedChecks || needsGates(code, storedChecks)) {
    verified = await verifyDraft(code);
    await commit({ required: verified });
  } else verified = storedChecks;
  while (verified.defects.length > 0 && (saved.candidate?.phase === 'required' || repairsCount < repairLimit)) {
    const defects = verified.defects;
    let candidate = saved.candidate?.phase === 'required' ? saved.candidate : undefined;
    if (!candidate) {
      try {
        candidate = { phase: 'required', ...await repair(code, defects, 'required checks') };
      } catch (err) {
        signal.throwIfAborted();
        if (!(err instanceof LudraRepairError || err instanceof LocalRepairError)) throw err;
        trace?.add('repair_rejected', { stage: 'required checks', message: err.message });
        verified = { ...verified, defects: [...new Set([...defects, err.message])] };
        await commit({ required: verified });
        continue;
      }
      if (candidate.code === code) break;
      await commit({ candidate });
    }
    const next = await verifyDraft(candidate.code);
    const accepted = next.defects.length === 0 || (verified.report.errors.length > 0
      ? next.report.errors.length < verified.report.errors.length && next.report.errors.every((error) => verified.report.errors.includes(error))
      : next.report.errors.length === 0 && next.defects.every((defect) => defects.includes(defect)) && next.defects.length < defects.length);
    if (accepted) {
      code = candidate.code;
      acceptCandidate(candidate);
      journal.push({ attempt: journal.length + 1, stage: 'verification', issue: defects[0] ?? '' });
    }
    verified = accepted ? next : { ...verified, defects: [...new Set([...defects, ...next.defects])] };
    await commit({ code, required: verified, candidate: undefined, ludra: accepted ? candidate.ludra : saved.ludra, journal: [...journal],
      ...(accepted && vfs ? { vfs: vfs.toSnapshot(), chatMessages } : {}),
      ...(accepted ? { visual: undefined, review: undefined, metadata: undefined } : {}) });
  }
  if (verified.defects.length > 0) throw new Error(`No playable build passed verification: ${verified.defects.join('; ')}`);

  const readyCode: string = code;
  let visual: VisualReview | null = saved.visual ?? null;
  let review: ReviewReport | null = saved.review ?? null;
  const readReview = (source: string, smoke: SmokeSummary | null) => {
    const ludraScene = isLudra ? sceneFromArtifact(source) : null;
    const checklistNote = vfs?.readChecklist().length
      ? `\n\nRequirement checklist (.agent/checklist.json):\n${JSON.stringify(vfs.readChecklist(), null, 2)}`
      : '';
    return reviewGame({
      code: ludraScene ? JSON.stringify(ludraScene, null, 2) : source, spec, design, smoke, provider,
      creatorBrief: checklistNote ? `${prompt}${checklistNote}` : prompt,
      engine: isLudra ? { id: 'ludra', language: 'json', note: 'The artifact is a bootstrap around this scene.' } : undefined,
    });
  };
  const runVisualStage = async () => {
    if (!(saved.visual === undefined && options.capture && timeRemaining() >= 95_000)) return;
    reportProgress({ stage: 'visual', message: 'Reviewing the game’s rendered frames…', progressPercent: 85 });
    try {
      const captureSignal = AbortSignal.any([signal, AbortSignal.timeout(PLAYTEST_WORKER_BUDGET_MS + 30_000)]);
      const shots = await withSignal(captureSignal, () => options.capture!(readyCode, captureSignal));
      visual = await reviewVisual({ shots, spec, description: extractManifest(readyCode)?.description, creatorBrief: prompt, provider });
      if (visual) trace?.add('gate', { name: 'visual', ...visual });
    } catch (err) {
      signal.throwIfAborted();
      trace?.add('gate', { name: 'visual', unavailable: true, message: String(err) });
    }
  };
  const assertReviewProviderHealthy = (rep: ReviewReport | null | undefined) => {
    if (rep?.available === false && /\b(?:401|402|403)\b|insufficient credits|key limit|unauthorized|forbidden|payment required/i.test(rep.summary)) {
      throw new Error(rep.summary.replace(/^review unavailable:\s*/i, ''));
    }
  };
  const runReviewStage = async () => {
    if (!(saved.review === undefined && !options.skipReview && timeRemaining() >= 50_000)) return;
    reportProgress({ stage: 'reviewing', message: 'Reviewing the build against the creator’s brief…', progressPercent: 87 });
    review = await readReview(readyCode, verified.smoke);
    trace?.add('gate', { name: 'review', ...review });
    assertReviewProviderHealthy(review);
  };
  await Promise.all([runVisualStage(), runReviewStage()]);
  if (vfs) recordGoldfishFindingsToVfs(vfs, review, visual?.issues ?? [], trace);
  if (saved.visual === undefined || saved.review === undefined) {
    await commit({
      ...(saved.visual === undefined ? { visual } : {}),
      ...(saved.review === undefined ? { review } : {}),
      ...(vfs ? { vfs: vfs.toSnapshot(), chatMessages } : {}),
    });
  }
  const buildQualityFeedback = (
    curReview: ReviewReport | null,
    curVisual: VisualReview | null,
    criticalOnly = false,
  ) => {
    const crit = curReview?.issues.filter((issue) => issue.severity === 'critical') ?? [];
    const maj = curReview?.issues.filter((issue) => issue.severity === 'major') ?? [];
    const visCrit = curVisual?.issues.some((issue) => issue.severity === 'critical') ?? false;
    const visList = visCrit
      ? (criticalOnly
          ? (curVisual?.issues.filter((issue) => issue.severity === 'critical') ?? []).map(
              (issue) => `[visual/${issue.area}] ${issue.issue} -> ${issue.fix}`,
            )
          : visualDefects(curVisual))
      : [];
    const includeMajor = !criticalOnly && curReview?.verdict === 'revise' && maj.length >= 2;
    const textIssues = [
      ...crit,
      ...(includeMajor ? (crit.length > 0 || visCrit ? maj.slice(0, 2) : maj) : []),
    ]
      .slice(0, 12)
      .map((issue) => `[${issue.severity}] ${issue.issue} → ${issue.fix}`);
    return {
      critical: crit,
      visualBlocking: visCrit,
      hasBlocking: crit.length > 0 || visCrit,
      feedback: textIssues.concat(visList),
    };
  };

  let qualityState = buildQualityFeedback(review, visual);
  // Multi-turn back-and-forth for blocking quality/visual issues; non-blocking polish gets 1 pass.
  let pending = saved.candidate?.phase === 'quality' ? saved.candidate : undefined;
  let qualityPreferEdits = true;
  let extraFeedback: string[] = [];
  while (!saved.metadata && (pending || (qualityState.feedback.length > 0 && repairsCount < repairLimit && timeRemaining() >= 90_000))) {
    const qualitySignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(1_200_000, timeRemaining() - 50_000)))]);
    const optional = async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
      try { return await work(); }
      catch (err) {
        signal.throwIfAborted();
        trace?.add('repair_rejected', { stage: 'quality review', message: String(err) });
      }
    };
    const source: string = code;
    const activePending = pending;
    pending = undefined;
    let fix: NonNullable<BuildCheckpoint['candidate']> | undefined = activePending;
    if (!fix) {
      const roundFeedback = [...extraFeedback, ...qualityState.feedback].slice(0, 12);
      extraFeedback = [];
      try {
        fix = { phase: 'quality' as const, ...await repair(source, roundFeedback, 'quality review', qualitySignal, qualityPreferEdits) };
      } catch (err) {
        signal.throwIfAborted();
        trace?.add('repair_rejected', { stage: 'quality review', message: String(err) });
        if (qualityState.hasBlocking && repairsCount < repairLimit) {
          if (err instanceof LocalRepairError) {
            // If surgical 1–32 edits couldn't fit the fix, allow a full-document repair next turn.
            qualityPreferEdits = false;
            qualityState = buildQualityFeedback(review, visual, true);
            extraFeedback = [`Previous patch could not be applied (${err.message}). Apply only the blocking fixes cleanly.`];
          }
          continue;
        }
        break;
      }
    }
    if (!fix || fix.code === code) break;

    const candidate: NonNullable<BuildCheckpoint['candidate']> = { ...fix, phase: 'quality' as const };
    if (!activePending) await commit({ candidate });
    const runVerify = () => verify(candidate.code, qualitySignal);
    const next = activePending?.checks && !needsGates(candidate.code, activePending.checks)
      ? activePending.checks
      : qualityState.hasBlocking
        ? await runVerify()
        : await optional(runVerify);
    if (next && next.defects.length === 0) {
      let rereview: ReviewReport | null | undefined = null;
      let revisual: VisualReview | null | undefined = null;
      const capture = options.capture;
      if (qualityState.critical.length > 0 || qualityState.visualBlocking) {
        await commit({ candidate: { ...candidate, checks: next } });
        reportProgress({ stage: 'reviewing', message: 'Rechecking the blocking review findings…', progressPercent: 90 });
        const [revOut, visOut] = await Promise.all([
          optional(() => readReview(candidate.code, next.smoke)),
          qualityState.visualBlocking && capture
            ? optional(async () =>
                reviewVisual({
                  shots: await withSignal(qualitySignal, () => capture(candidate.code, qualitySignal)),
                  spec,
                  description: extractManifest(candidate.code)?.description,
                  creatorBrief: prompt,
                  provider,
                }),
              )
            : Promise.resolve(null),
        ]);
        rereview = revOut;
        revisual = visOut;
        if (rereview) trace?.add('gate', { name: 'review', ...rereview });
        assertReviewProviderHealthy(rereview);
      }
      const reviewValid = rereview !== undefined && rereview?.available !== false;
      const visualValid = !qualityState.visualBlocking || (revisual !== undefined && revisual !== null);
      const nextReviewCrit = rereview?.issues.filter((issue) => issue.severity === 'critical') ?? [];
      const nextVisualCrit = revisual?.issues.filter((issue) => issue.severity === 'critical') ?? [];
      if (reviewValid && nextReviewCrit.length === 0 && (!qualityState.visualBlocking || (revisual && nextVisualCrit.length === 0))) {
        code = candidate.code;
        acceptCandidate(candidate);
        if (vfs) recordGoldfishFindingsToVfs(vfs, rereview ?? null, revisual?.issues ?? [], trace);
        verified = next;
        review = rereview ?? null;
        visual = revisual ?? null;
        journal.push({ attempt: journal.length + 1, stage: 'quality review', issue: qualityState.feedback[0] ?? '' });
        await commit({ code, required: verified, review, visual, candidate: undefined, ludra: candidate.ludra, journal: [...journal], ...(vfs ? { vfs: vfs.toSnapshot(), chatMessages } : {}) });
        break;
      }
      if (!reviewValid || !visualValid) {
        if (rereview?.available !== false && nextReviewCrit.length > 0) {
          await commit({ candidate: undefined });
        }
        break;
      }
      // Reviewer returned updated actionable critical findings: keep progress if not worse, and iterate.
      const prevBlockingCount = qualityState.critical.length + (visual?.issues.filter((i) => i.severity === 'critical').length ?? 0);
      const nextBlockingCount = nextReviewCrit.length + nextVisualCrit.length;
      if (nextBlockingCount <= prevBlockingCount) {
        code = candidate.code;
        acceptCandidate(candidate);
        if (vfs) recordGoldfishFindingsToVfs(vfs, rereview ?? null, revisual?.issues ?? [], trace);
        verified = next;
        review = rereview ?? null;
        visual = revisual ?? visual;
        journal.push({ attempt: journal.length + 1, stage: 'quality review', issue: qualityState.feedback[0] ?? '' });
        await commit({ code, required: verified, review, visual, candidate: undefined, ludra: candidate.ludra, journal: [...journal], ...(vfs ? { vfs: vfs.toSnapshot(), chatMessages } : {}) });
      } else {
        await commit({ candidate: undefined });
      }
      if (!qualityState.hasBlocking) break;
      qualityPreferEdits = true;
      qualityState = buildQualityFeedback(rereview ?? null, revisual ?? visual, true);
      continue;
    } else if (next) {
      trace?.add('repair_rejected', { stage: 'quality review', defects: next.defects });
      await commit({ candidate: undefined });
      if (!qualityState.hasBlocking) break;
      extraFeedback = [`Your previous patch broke verification (${next.defects.slice(0, 2).join('; ')}). Keep all checks passing while fixing the blocking issues.`];
      continue;
    } else {
      await commit({ candidate: undefined });
      if (!qualityState.hasBlocking) break;
      continue;
    }
  }
  // A critical source review must be cleared, not just replaced by stale gate reports.
  const unresolved = review?.issues.find((issue) => issue.severity === 'critical');
  const unresolvedVisual = visual?.issues.find((issue) => issue.severity === 'critical');
  if (unresolved || unresolvedVisual) {
    throw new Error(`Build blocked by quality review: ${unresolved?.issue ?? `[visual/${unresolvedVisual!.area}] ${unresolvedVisual!.issue} -> ${unresolvedVisual!.fix}`}`);
  }
  const { report: validateReport, smoke, playtest } = verified;
  signal.throwIfAborted();

  // Stage 7: metadata
  reportProgress({ stage: 'metadata', message: 'Naming the game and extracting tags...', progressPercent: 92 });
  const metadata = saved.metadata ?? await extractOrGenerateMetadata(code, spec, provider);
  if (!saved.metadata) await commit({ metadata, candidate: undefined });
  repairsCount = Math.max(repairsCount, journal.length);

  const bytes = Buffer.from(code, 'utf8');
  const sha256 = artifactHash(bytes);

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
    ...(vfs ? { vfs: vfs.toSnapshot() } : {}),
  };
}

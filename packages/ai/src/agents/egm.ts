import { extractJsonObject } from '../ludra';
import { renderSkills, selectSkills } from '../skills';
import type { Trace } from '../trace';
import type { AiProvider, GameDesign, GameSpec, ReviewReport } from '../types';
import { VirtualWorkspace, type ChecklistItem } from '../vfs/workspace';

export type SubsystemPlan = {
  role: string;
  ownedFiles: string[];
  checklistIds: string[];
  summary: string;
};

export type ArchitectBlueprint = {
  specMarkdown: string;
  checklist: ChecklistItem[];
  subsystems: SubsystemPlan[];
};

const DEFAULT_MODULES = [
  'src/config.js',
  'src/state.js',
  'src/world.js',
  'src/entities.js',
  'src/render.js',
  'src/hud.js',
  'src/audio.js',
  'src/main.js',
];

function fallbackChecklist(spec: GameSpec): ChecklistItem[] {
  return [
    { id: 'R1', requirement: `Core mechanic: ${spec.coreMechanic}`, targetModule: 'src/entities.js', status: 'pending' },
    { id: 'R2', requirement: `Controls inside PlayLoop.safeArea: ${spec.controls}`, targetModule: 'src/hud.js', status: 'pending' },
    { id: 'R3', requirement: `Loss/Win loop & restart without reload: ${spec.loseCondition}`, targetModule: 'src/state.js', status: 'pending' },
    { id: 'R4', requirement: 'Start screen, live HUD, audio, and PlayLoop SDK calls (ready/submitScore/gameOver)', targetModule: 'src/main.js', status: 'pending' },
  ];
}

function defaultSubsystems(checklist: ChecklistItem[]): SubsystemPlan[] {
  const idsFor = (files: string[]) =>
    checklist.filter((c) => c.targetModule && files.includes(c.targetModule)).map((c) => c.id);
  return [
    { role: 'world-and-entities', ownedFiles: ['src/world.js', 'src/entities.js'], checklistIds: idsFor(['src/world.js', 'src/entities.js']), summary: 'Map/world simulation, collision/LOS, player, AI, and core gameplay rules.' },
    { role: 'render-and-hud', ownedFiles: ['src/render.js', 'src/hud.js'], checklistIds: idsFor(['src/render.js', 'src/hud.js']), summary: 'Offscreen caches, layered canvas rendering, HUD, and touch/mouse/key controls inside safeArea.' },
    { role: 'audio-and-tests', ownedFiles: ['src/audio.js', 'tests/invariants.mjs'], checklistIds: idsFor(['src/audio.js']), summary: 'Procedural WebAudio synth + pause handling + optional pure-JS invariant assertions.' },
  ];
}

/**
 * Elephant Architect: expands the creator brief + GameSpec + GameDesign into a
 * structured `.agent/spec.md`, numbered requirement checklist (`R1..Rn`), and
 * parallel-safe subsystem module plan BEFORE code is written.
 */
export async function architectBlueprint(input: {
  prompt: string;
  spec: GameSpec;
  design?: GameDesign;
  provider: AiProvider;
  vfs: VirtualWorkspace;
  trace?: Trace;
}): Promise<ArchitectBlueprint> {
  const { prompt, spec, design, provider, vfs, trace } = input;
  const skills = renderSkills(selectSkills({ runtime: spec.runtime, controls: spec.controls, stage: 'architect' }), 'architect', trace);

  const systemPrompt = [
    'You are the Elephant Software Architect building a modular browser game before coding starts.',
    skills,
    'Extract EVERY explicit requirement from the creator brief into concrete checklist items R1..Rn mapped to virtual JS modules:',
    DEFAULT_MODULES.join(', '),
    'Return ONE JSON object only:',
    '{',
    '  "specMarkdown": "concise architecture spec: state machine (MENU/PLAYING/GAME_OVER), CONFIG keys, bestScore tracking, coordinates inside safeArea, exact module exports",',
    '  "contractsDts": "optional compact TypeScript .d.ts interface/class contracts (e.g. export interface Planet { gravityStrength: number; } or method signatures) shared across src/*.js modules",',
    '  "checklist": [ { "id": "R1", "requirement": "...", "targetModule": "src/...", "status": "pending" } ],',
    '  "subsystems": [ { "role": "world-and-entities", "ownedFiles": ["src/world.js", "src/entities.js"], "checklistIds": ["R1"], "summary": "..." } ]',
    '}',
    'Never bundle requirements under vague text: each key mechanic, win/lose rule, AI state, control layout, and mode toggle gets its own Rn entry (6 to 24 items).',
  ].join('\n\n');

  const userPrompt = [
    `Creator brief:\n${prompt}`,
    `GameSpec:\n${JSON.stringify(spec, null, 2)}`,
    design ? `Art Direction:\n${JSON.stringify(design, null, 2)}` : '',
  ].filter(Boolean).join('\n\n');

  let checklist = fallbackChecklist(spec);
  let specMarkdown = `# ${spec.title}\n\n${spec.concept}\n\nControls: ${spec.controls}\nLose: ${spec.loseCondition}\n${spec.winCondition ? `Win: ${spec.winCondition}\n` : ''}`;
  let subsystems = defaultSubsystems(checklist);
  let contractsDts = '';

  try {
    const raw = await provider.generateText(userPrompt, {
      systemPrompt,
      temperature: 0.3,
      stage: 'architect',
      role: 'elephant',
    });
    const json = extractJsonObject(raw);
    if (json) {
      const parsed = JSON.parse(json) as Partial<{
        specMarkdown: string;
        contractsDts: string;
        checklist: Array<Partial<ChecklistItem>>;
        subsystems: Array<Partial<SubsystemPlan>>;
      }>;
      if (typeof parsed.specMarkdown === 'string' && parsed.specMarkdown.trim()) {
        specMarkdown = parsed.specMarkdown.trim();
      }
      if (typeof parsed.contractsDts === 'string' && parsed.contractsDts.trim()) {
        contractsDts = parsed.contractsDts.trim();
      }
      if (Array.isArray(parsed.checklist) && parsed.checklist.length > 0) {
        const cleaned: ChecklistItem[] = parsed.checklist
          .filter((c) => typeof c?.requirement === 'string' && c.requirement.trim().length > 0)
          .slice(0, 32)
          .map((c, idx) => ({
            id: typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `R${idx + 1}`,
            requirement: c.requirement!.trim(),
            targetModule: typeof c.targetModule === 'string' && c.targetModule.startsWith('src/') ? c.targetModule : 'src/main.js',
            status: 'pending' as const,
          }));
        if (cleaned.length > 0) checklist = cleaned;
      }
      if (Array.isArray(parsed.subsystems) && parsed.subsystems.length > 0) {
        const cleanedSubs: SubsystemPlan[] = parsed.subsystems
          .filter((s) => typeof s?.role === 'string' && Array.isArray(s?.ownedFiles) && s.ownedFiles.length > 0)
          .map((s) => ({
            role: s.role!.trim(),
            ownedFiles: s.ownedFiles!.filter((f): f is string => typeof f === 'string' && f.startsWith('src/')),
            checklistIds: Array.isArray(s.checklistIds) ? s.checklistIds.map(String) : [],
            summary: String(s.summary ?? ''),
          }))
          .filter((s) => s.ownedFiles.length > 0);
        if (cleanedSubs.length > 0) subsystems = cleanedSubs;
      } else {
        subsystems = defaultSubsystems(checklist);
      }
    }
  } catch {
    /* keep structured fallback blueprint */
  }

  vfs.writeFile('.agent/spec.md', specMarkdown, { trace, note: 'elephant architect blueprint' });
  if (contractsDts) {
    vfs.writeFile('types/contracts.d.ts', contractsDts, { trace, note: 'shared module contracts' });
  }
  vfs.writeChecklist(checklist, { trace });
  vfs.writeFile('.agent/progress.md', `# Progress\n- Architect completed (${checklist.length} requirements)\n`, { trace });

  return { specMarkdown, checklist, subsystems };
}

export type GoldfishSpecVerdict = {
  verdict: 'approve' | 'revise';
  gaps: Array<{ severity: 'critical' | 'major'; issue: string; fix: string }>;
};

/**
 * Goldfish Spec Reviewer: runs in a completely fresh, zero-history call against
 * only the raw creator brief + drafted `.agent/spec.md` + `.agent/checklist.json`
 * to spot omitted mechanics, HUD/safeArea clashes, or contradictory rules BEFORE coding.
 */
export async function goldfishAuditSpec(input: {
  prompt: string;
  vfs: VirtualWorkspace;
  provider: AiProvider;
  trace?: Trace;
}): Promise<GoldfishSpecVerdict> {
  const { prompt, vfs, provider, trace } = input;
  const specMd = vfs.get('.agent/spec.md') ?? '';
  const checklist = vfs.readChecklist();
  const skills = renderSkills(selectSkills({ stage: 'goldfish' }), 'egm_spec_audit', trace);

  const systemPrompt = [
    'You are the Goldfish Spec Auditor (fresh zero-context reviewer).',
    skills,
    'Compare ONLY the drafted architecture spec and requirement checklist against the creator brief.',
    'Find critical gaps (missing mechanics, contradictory win/lose rules, controls colliding or outside PlayLoop.safeArea, wrong engine vs explicit brief constraint).',
    'Reply JSON only: {"verdict":"approve"|"revise","gaps":[{"severity":"critical"|"major","issue":"...","fix":"..."}]}',
  ].join('\n\n');

  const userPrompt = [
    `Creator brief:\n${prompt}`,
    `Drafted .agent/spec.md:\n${specMd}`,
    `Drafted .agent/checklist.json:\n${JSON.stringify(checklist, null, 2)}`,
  ].join('\n\n');

  try {
    const raw = await provider.generateText(userPrompt, {
      systemPrompt,
      temperature: 0.2,
      stage: 'spec_audit',
      role: 'goldfish_spec',
    });
    const json = extractJsonObject(raw);
    if (!json) return { verdict: 'approve', gaps: [] };
    const parsed = JSON.parse(json) as Partial<GoldfishSpecVerdict>;
    const gaps = Array.isArray(parsed.gaps)
      ? parsed.gaps
          .filter((g) => typeof g?.issue === 'string' && g.issue.trim())
          .map((g) => ({
            severity: (g.severity === 'critical' ? 'critical' : 'major') as 'critical' | 'major',
            issue: g.issue!.trim(),
            fix: String(g.fix ?? ''),
          }))
      : [];
    const critCount = gaps.filter((g) => g.severity === 'critical').length;
    const majCount = gaps.filter((g) => g.severity === 'major').length;
    const verdict = critCount > 0 || parsed.verdict === 'revise' ? 'revise' : 'approve';
    trace?.goldfishAudit({ kind: 'spec', verdict, criticalCount: critCount, majorCount: majCount, minorCount: 0, issues: gaps });
    return { verdict, gaps };
  } catch {
    return { verdict: 'approve', gaps: [] };
  }
}

/** Sync Goldfish review findings into `.agent/qa-findings.md` and `.agent/checklist.json`. */
export function recordGoldfishFindingsToVfs(
  vfs: VirtualWorkspace,
  report: ReviewReport | null,
  visualIssues: Array<{ severity: string; area: string; issue: string; fix: string }>,
  trace?: Trace,
): void {
  const checklist = vfs.readChecklist();
  const critText = [
    ...(report?.issues ?? []).map((i) => `[${i.severity}] ${i.issue} -> ${i.fix}`),
    ...visualIssues.map((v) => `[visual/${v.severity}/${v.area}] ${v.issue} -> ${v.fix}`),
  ];
  vfs.writeFile('.agent/qa-findings.md', critText.length ? critText.map((l) => `- ${l}`).join('\n') : 'All clear.', { trace });

  trace?.goldfishAudit({
    kind: 'code',
    verdict: report?.verdict ?? 'ship',
    criticalCount: (report?.issues.filter((i) => i.severity === 'critical').length ?? 0) +
      visualIssues.filter((i) => i.severity === 'critical').length,
    majorCount: (report?.issues.filter((i) => i.severity === 'major').length ?? 0) +
      visualIssues.filter((i) => i.severity === 'major').length,
    minorCount: (report?.issues.filter((i) => i.severity === 'minor').length ?? 0) +
      visualIssues.filter((i) => i.severity === 'minor').length,
    driftItems: checklist.filter((c) => c.status !== 'verified').map((c) => `${c.id}: ${c.status}`),
    issues: critText.slice(0, 20),
  });
}

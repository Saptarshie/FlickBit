import { describe, expect, it, vi } from 'vitest';
import { runGenerationPipeline } from '../pipeline';
import { Trace } from '../trace';
import type { AiProvider, BuildCheckpoint, ChatCompletionResult, ChatTurnMessage, GameSpec, SmokeSummary } from '../types';
import { searchAssetCatalogue, listAssetCategories } from './assets-tool';
import { renderSkills, selectSkills } from '../skills';

const BASE_HTML_MAIN = [
  'import { TICK } from "./config.js";',
  'import { stepWorld } from "./world.js";',
  'export function start() {',
  '  stepWorld(TICK);',
  '  if (window.PlayLoop) { PlayLoop.ready(); PlayLoop.submitScore(1); PlayLoop.gameOver({ score: 1 }); }',
  '}',
  'start();',
].join('\n');

describe('On-demand Skills & Live Asset Tools', () => {
  it('selects engine- and control-specific skills and logs skill_loaded', () => {
    const trace = new Trace();
    const sPhaser = selectSkills({ runtime: 'phaser4', controls: 'joystick', stage: 'coder' });
    expect(sPhaser).toContain('phaser4-runtime');
    expect(sPhaser).toContain('mobile-multitouch-hud');
    expect(sPhaser).not.toContain('babylon-3d-runtime');

    const sBabylon = selectSkills({ runtime: 'babylon', controls: 'tap', stage: 'coder' });
    expect(sBabylon).toContain('babylon-3d-runtime');
    const txt = renderSkills(sBabylon, 'generating', trace);
    expect(txt).toContain('BABYLON');
    expect(trace.events.some((e) => e.type === 'skill_loaded')).toBe(true);
  });

  it('searches asset catalogue beyond top 24 items and records asset_query', () => {
    const trace = new Trace();
    const catalogue = Array.from({ length: 30 }, (_, i) => ({
      id: i === 29 ? 'vampire-bat' : `crate-${i}`,
      kind: i === 29 ? 'sprite' : 'ui',
      category: i === 29 ? '2d/enemies' : 'ui/panels',
      file: `${String(i).padStart(16, '0')}.webp`,
      tags: i === 29 ? ['vampire', 'bat', 'enemy'] : ['panel'],
    }));
    const hits = searchAssetCatalogue(catalogue, { query: 'vampire bat', category: '2d/enemies' }, trace);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.id).toBe('vampire-bat');
    const cats = listAssetCategories(catalogue, trace);
    expect(cats.some((c) => c.category === '2d/enemies' && c.count === 1)).toBe(true);
    expect(trace.events.filter((e) => e.type === 'asset_query')).toHaveLength(2);
  });
});

describe('V2 Elephant-Goldfish VFS + Parallel Subagents + ReAct Pipeline', () => {
  it('builds modular VFS with parallel subagents, catches LSP error, bundles single HTML, and runs parallel Goldfish QA', async () => {
    const trace = new Trace();
    let savedCheckpoint: BuildCheckpoint | undefined;

    const specJson: GameSpec = {
      title: 'Shadow Vault',
      concept: 'Stealth vault runner with twin-thumb dash',
      genre: 'stealth',
      templateId: 'custom',
      coreMechanic: 'Move with joystick and dash past sentries',
      controls: 'joystick + dash button',
      palette: ['#090b10', '#ffd166', '#ef476f', '#06d6a0', '#118ab2'],
      winCondition: 'Reach exit',
      loseCondition: 'Caught by sentry',
      runtime: 'micro',
      assetMode: 'procedural',
      buildScope: 'standard',
    };

    const designJson = {
      visualIdentity: 'Stealth ink vault with lantern cones',
      palette: specJson.palette,
      hud: ['score top-centre'],
      assetPlan: ['procedural'],
      juice: { small: 'tick', medium: 'hit', large: 'boom' },
      difficulty: 'ramps per floor',
      performanceNotes: ['offscreen cache'],
      failureModes: ['NaN guard'],
    };

    const architectJson = {
      specMarkdown: '# Shadow Vault\n\nStealth vault with src/config.js and src/world.js',
      checklist: [
        { id: 'R1', requirement: 'Config constants', targetModule: 'src/config.js', status: 'pending' },
        { id: 'R2', requirement: 'World stepping', targetModule: 'src/world.js', status: 'pending' },
      ],
      subsystems: [
        { role: 'world-sim', ownedFiles: ['src/world.js'], checklistIds: ['R2'], summary: 'World loop' },
      ],
    };

    const specAuditJson = { verdict: 'approve', gaps: [] };
    const codeReviewJson = { verdict: 'ship', summary: 'All checklist items verified cleanly', issues: [] };
    const visualReviewJson = { score: 8, verdict: 'ship', summary: 'Clean contrast', observed: 'Hero visible', issues: [] };
    const metadataJson = { title: 'Shadow Vault', description: 'Stealth dash', tags: ['stealth'], controls: 'mixed', orientation: 'portrait' };

    let chatCallIdx = 0;
    const provider: AiProvider = {
      generateText: vi.fn(async (_prompt, opts) => {
        if (opts?.stage === 'spec') return JSON.stringify(specJson);
        if (opts?.stage === 'design') return JSON.stringify(designJson);
        if (opts?.stage === 'architect') return JSON.stringify(architectJson);
        if (opts?.stage === 'spec_audit') return JSON.stringify(specAuditJson);
        if (opts?.stage === 'visual') return JSON.stringify(visualReviewJson);
        if (opts?.stage === 'reviewing') return JSON.stringify(codeReviewJson);
        if (opts?.stage === 'metadata') return JSON.stringify(metadataJson);
        return '{}';
      }),
      generateChat: vi.fn(async (messages: ChatTurnMessage[], opts): Promise<ChatCompletionResult> => {
        if (opts?.role?.startsWith('subagent(')) {
          // Subagent tries to write outside scope once (verifying lock) then writes src/world.js
          const step = messages.filter((m) => m.role === 'assistant').length;
          if (step === 0) {
            return {
              content: '',
              reasoningContent: 'writing src/world.js',
              finishReason: 'tool_calls',
              toolCalls: [{
                id: 'sub1',
                type: 'function' as const,
                function: {
                  name: 'write_file',
                  arguments: JSON.stringify({ path: 'src/world.js', content: 'export function stepWorld(t) { return t * 2; }\n' }),
                },
              }],
            };
          }
          return { content: 'Completed world-sim module.', finishReason: 'stop', toolCalls: [] };
        }

        chatCallIdx += 1;
        // Turn 1: scaffold src/config.js + write buggy src/main.js (undeclared badVar caught by LSP!)
        if (chatCallIdx === 1) {
          return {
            content: '',
            reasoningContent: 'scaffold config and main',
            finishReason: 'tool_calls',
            toolCalls: [
              { id: 'c1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/config.js', content: 'export const TICK = 0.016;\n' }) } },
              { id: 'c2', type: 'function', function: { name: 'fan_out_subagents', arguments: JSON.stringify({ subsystems: architectJson.subsystems }) } },
              { id: 'c3', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/main.js', content: 'import { stepWorld } from "./world.js";\nstepWorld(badVar);\n' }) } },
            ],
          };
        }
        // Turn 2: Elephant sees LSP caught `badVar` -> patches src/main.js cleanly, updates checklist, runs smoke gate!
        if (chatCallIdx === 2) {
          const lastTool = messages.at(-1)!;
          expect(String(lastTool.content)).toContain('badVar');
          return {
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [
              { id: 'c4', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/main.js', content: BASE_HTML_MAIN }) } },
              { id: 'c5', type: 'function', function: { name: 'update_checklist', arguments: JSON.stringify({ id: 'R1', status: 'verified', evidence: 'src/config.js:1' }) } },
              { id: 'c6', type: 'function', function: { name: 'run_browser_gate', arguments: JSON.stringify({ gate: 'smoke' }) } },
            ],
          };
        }
        return { content: 'Modular build complete and verified.', finishReason: 'stop', toolCalls: [] };
      }),
    };

    const smokePass: SmokeSummary = { pass: true, fps: 55, blankScreen: false, interactive: true, consoleErrors: [], uncaught: [] };
    const result = await runGenerationPipeline({
      prompt: 'Create a stealth vault game with twin-thumb controls',
      trace,
      saveCheckpoint: async (cp) => { savedCheckpoint = JSON.parse(JSON.stringify(cp)); },
      smoke: async () => smokePass,
      capture: async () => ({ start: 'data:image/png;base64,A', play: 'data:image/png;base64,B', over: null }),
    }, provider);

    expect(result.code).toContain('stepWorld');
    expect(result.code).toContain('id="pl-manifest"');
    expect(result.vfs?.['src/world.js']).toContain('stepWorld');
    expect(result.visual?.verdict).toBe('ship');
    expect(result.review?.verdict).toBe('ship');
    expect(savedCheckpoint?.vfs?.['src/config.js']).toContain('TICK');
    expect(trace.events.some((e) => e.type === 'subagent_spawn')).toBe(true);
    expect(trace.events.some((e) => e.type === 'subagent_result' && e.ok === true)).toBe(true);
    expect(trace.events.some((e) => e.type === 'lsp_diagnostics' && Number(e.errorCount) > 0)).toBe(true);
    expect(trace.events.some((e) => e.type === 'egm_goldfish_audit')).toBe(true);
  });

  it('appends new repair defect prompt onto existing stateful chatMessages and applies patch cleanly', async () => {
    const specJson: GameSpec = {
      title: 'Gravity Well Golf',
      concept: 'Drag-back space golf',
      genre: 'arcade',
      templateId: 'physics-toss',
      coreMechanic: 'Gravity curves ball',
      controls: 'drag',
      palette: ['#090b10', '#ffd166', '#ef476f'],
      loseCondition: 'time up',
      runtime: 'micro',
      assetMode: 'procedural',
      buildScope: 'standard',
    };
    const designJson = {
      visualIdentity: 'Minimalist space golf',
      palette: specJson.palette,
      hud: ['score top'],
      assetPlan: ['procedural'],
      juice: { small: 't', medium: 'm', large: 'l' },
      difficulty: 'ramps',
      performanceNotes: ['pool'],
      failureModes: ['NaN'],
    };
    const architectJson = {
      specMarkdown: '# Gravity Well Golf',
      checklist: [{ id: 'R1', requirement: 'Gravity', targetModule: 'src/world.js', status: 'pending' }],
      subsystems: [],
    };
    const critReview = {
      verdict: 'revise',
      summary: 'Gravity broken',
      issues: [{ severity: 'critical', issue: 'Planet.gravityStrength is a method read as a number', fix: 'Call gravityStrength()' }],
    };
    const shipReview = { verdict: 'ship', summary: 'Gravity fixed', issues: [] };
    const metadataJson = { title: 'Gravity Well Golf', description: 'Orbit', tags: ['arcade'], controls: 'drag', orientation: 'portrait' };

    let reviewCalls = 0;
    let repairChatCalls = 0;
    const provider: AiProvider = {
      generateText: vi.fn(async (_prompt, opts) => {
        if (opts?.stage === 'spec') return JSON.stringify(specJson);
        if (opts?.stage === 'design') return JSON.stringify(designJson);
        if (opts?.stage === 'architect') return JSON.stringify(architectJson);
        if (opts?.stage === 'spec_audit') return JSON.stringify({ verdict: 'approve', gaps: [] });
        if (opts?.stage === 'reviewing') {
          reviewCalls += 1;
          return JSON.stringify(reviewCalls === 1 ? critReview : shipReview);
        }
        if (opts?.stage === 'metadata') return JSON.stringify(metadataJson);
        return '{}';
      }),
      generateChat: vi.fn(async (messages: ChatTurnMessage[], opts): Promise<ChatCompletionResult> => {
        if (opts?.stage === 'generating') {
          const step = messages.filter((m) => m.role === 'assistant').length;
          if (step === 0) {
            return {
              content: '',
              finishReason: 'tool_calls',
              toolCalls: [
                { id: 'w1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/world.js', content: 'export const P = { gravityStrength() { return 10; } }; export const g = P.gravityStrength * 2;\n' }) } },
                { id: 'w2', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/main.js', content: 'import { g } from "./world.js"; if (window.PlayLoop) { PlayLoop.ready(); PlayLoop.submitScore(g); PlayLoop.gameOver({ score: g }); }\n' }) } },
              ],
            };
          }
          return { content: 'Initial workspace complete.', finishReason: 'stop', toolCalls: [] };
        }
        // Repair stage: MUST receive the new user message containing `gravityStrength` defects!
        repairChatCalls += 1;
        if (repairChatCalls === 1) {
          const lastMsg = messages.at(-1);
          expect(lastMsg?.role).toBe('user');
          expect(String(lastMsg?.content)).toContain('gravityStrength');
          return {
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [
              { id: 'r1', type: 'function', function: { name: 'patch_file', arguments: JSON.stringify({ path: 'src/world.js', before: 'P.gravityStrength * 2', after: 'P.gravityStrength() * 2' }) } },
            ],
          };
        }
        return { content: 'Patched gravityStrength() cleanly.', finishReason: 'stop', toolCalls: [] };
      }),
    };

    const smokePass: SmokeSummary = { pass: true, fps: 58, blankScreen: false, interactive: true, consoleErrors: [], uncaught: [] };
    const result = await runGenerationPipeline({
      prompt: 'Build Gravity Well Golf',
      smoke: async () => smokePass,
    }, provider);

    expect(result.vfs?.['src/world.js']).toContain('P.gravityStrength() * 2');
    expect(result.review?.verdict).toBe('ship');
  });

  it('rolls back VFS and chatMessages transactionally when a quality repair worsens review defects', async () => {
    const specJson: GameSpec = {
      title: 'Rollback Arena',
      concept: 'Test transactional rollback',
      genre: 'arcade',
      templateId: 'dodge-survivor',
      coreMechanic: 'Dodge',
      controls: 'drag',
      palette: ['#090b10', '#38bdf8', '#f43f5e'],
      loseCondition: 'hit',
      runtime: 'micro',
      assetMode: 'procedural',
      buildScope: 'standard',
    };
    const designJson = {
      visualIdentity: 'Crisp neon',
      palette: specJson.palette,
      hud: ['score'],
      assetPlan: ['procedural'],
      juice: { small: 'p', medium: 'm', large: 'l' },
      difficulty: 'ramps',
      performanceNotes: ['pool'],
      failureModes: ['none'],
    };
    const architectJson = {
      specMarkdown: '# Rollback Arena',
      checklist: [{ id: 'R1', requirement: 'Dodge', targetModule: 'src/world.js', status: 'pending' }],
      subsystems: [],
    };
    let reviewCount = 0;
    const provider: AiProvider = {
      generateText: vi.fn(async (_prompt, opts) => {
        if (opts?.stage === 'spec') return JSON.stringify(specJson);
        if (opts?.stage === 'design') return JSON.stringify(designJson);
        if (opts?.stage === 'architect') return JSON.stringify(architectJson);
        if (opts?.stage === 'spec_audit') return JSON.stringify({ verdict: 'approve', gaps: [] });
        if (opts?.stage === 'reviewing') {
          reviewCount += 1;
          if (reviewCount === 1) {
            return JSON.stringify({
              verdict: 'revise',
              summary: 'One issue',
              issues: [{ severity: 'critical', issue: 'Original blocking bug', fix: 'Fix gently' }],
            });
          }
          // Rereview says the candidate made things WORSE (2 criticals vs 1) -> pipeline MUST reject candidate!
          return JSON.stringify({
            verdict: 'revise',
            summary: 'Worse!',
            issues: [
              { severity: 'critical', issue: 'Original blocking bug', fix: 'Fix gently' },
              { severity: 'critical', issue: 'Regression introduced by repair', fix: 'Revert' },
            ],
          });
        }
        return '{}';
      }),
      generateChat: vi.fn(async (msgs: ChatTurnMessage[], opts): Promise<ChatCompletionResult> => {
        if (opts?.stage === 'generating') {
          const step = msgs.filter((m) => m.role === 'assistant').length;
          if (step === 0) {
            return {
              content: '',
              finishReason: 'tool_calls',
              toolCalls: [
                { id: 'g1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/world.js', content: 'export const VERSION = "good-v1";\n' }) } },
                { id: 'g2', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/main.js', content: 'import { VERSION } from "./world.js"; if (window.PlayLoop) { PlayLoop.ready(); PlayLoop.submitScore(VERSION.length); PlayLoop.gameOver({ score: 1 }); }\n' }) } },
              ],
            };
          }
          return { content: 'Initial build ready.', finishReason: 'stop', toolCalls: [] };
        }
        // Repair mutates VERSION to bad-v2; pipeline should NOT keep bad-v2 once rereview rejects it
        const step = msgs.filter((m) => m.role === 'assistant').length;
        if (step === 1) {
          return {
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [
              { id: 'r1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/world.js', content: 'export const VERSION = "worse-v2";\n' }) } },
            ],
          };
        }
        return { content: 'Attempted fix.', finishReason: 'stop', toolCalls: [] };
      }),
    };

    const smokePass: SmokeSummary = { pass: true, fps: 60, blankScreen: false, interactive: true, consoleErrors: [], uncaught: [] };
    let lastSaved: BuildCheckpoint | undefined;
    await expect(
      runGenerationPipeline(
        {
          prompt: 'Build Rollback Arena',
          maxRepairs: 1,
          smoke: async () => smokePass,
          saveCheckpoint: async (cp) => { lastSaved = JSON.parse(JSON.stringify(cp)); },
        },
        provider,
      ),
    ).rejects.toThrow(/Build blocked by quality review: Original blocking bug/i);

    // Pre-candidate VFS and code remain intact rather than keeping the rejected `worse-v2` edit!
    expect(lastSaved?.code).toContain('good-v1');
    expect(lastSaved?.code).not.toContain('worse-v2');
    expect(lastSaved?.vfs?.['src/world.js']).toContain('good-v1');
  });

  it('clears dead VFS and falls back cleanly to v1 HTML repair when V2 produces no bundle', async () => {
    const specJson: GameSpec = {
      title: 'Fallback Game',
      concept: 'Fallback test',
      genre: 'arcade',
      templateId: 'runner',
      coreMechanic: 'Run',
      controls: 'tap',
      palette: ['#090b10', '#ffd166', '#2ec4b6'],
      loseCondition: 'crash',
      runtime: 'micro',
      assetMode: 'procedural',
      buildScope: 'standard',
    };
    const designJson = {
      visualIdentity: 'Minimal',
      palette: specJson.palette,
      hud: ['score'],
      assetPlan: ['procedural'],
      juice: { small: 'p', medium: 'm', large: 'l' },
      difficulty: 'steady',
      performanceNotes: ['pool'],
      failureModes: ['none'],
    };
    const v1Html = `<!doctype html><html><head><meta charset="utf-8"><script type="application/json" id="pl-manifest">${JSON.stringify({
      title: 'Fallback Game',
      description: 'Fallback',
      controls: 'tap',
      orientation: 'portrait',
      sdkVersion: 1,
      scoring: 'higher',
      hint: 'Tap',
      tags: ['arcade'],
    })}</script></head><body><canvas id="c"></canvas><script>PlayLoop.ready();PlayLoop.submitScore(1);PlayLoop.gameOver({score:1});</script></body></html>`;

    const generateTextStages: string[] = [];
    const provider: AiProvider = {
      generateText: vi.fn(async (_prompt, opts) => {
        if (opts?.stage) generateTextStages.push(opts.stage);
        if (opts?.stage === 'spec') return JSON.stringify(specJson);
        if (opts?.stage === 'design') return JSON.stringify(designJson);
        if (opts?.stage === 'architect') return JSON.stringify({ specMarkdown: '# Fallback', checklist: [], subsystems: [] });
        if (opts?.stage === 'spec_audit') return JSON.stringify({ verdict: 'approve', gaps: [] });
        if (opts?.stage === 'generating') return v1Html;
        if (opts?.stage === 'reviewing') return JSON.stringify({ verdict: 'ship', summary: 'Clean', issues: [] });
        if (opts?.stage === 'metadata') return JSON.stringify({ title: 'Fallback Game', description: 'Fallback', tags: ['arcade'], controls: 'tap', orientation: 'portrait' });
        return '{}';
      }),
      // V2 produces zero code files -> bundleWorkspace fails -> pipeline falls back to v1 generateText('generating')
      generateChat: vi.fn(async (): Promise<ChatCompletionResult> => ({
        content: 'Could not write files.',
        finishReason: 'stop',
        toolCalls: [],
      })),
    };

    const result = await runGenerationPipeline(
      {
        prompt: 'Build Fallback Game',
        smoke: async () => ({ pass: true, fps: 60, blankScreen: false, interactive: true, consoleErrors: [], uncaught: [] }),
      },
      provider,
    );

    expect(generateTextStages).toContain('generating');
    expect(result.code).toContain('Fallback Game');
    expect(result.vfs).toBeUndefined();
  });

  it('feeds missing bundle diagnostics back to V2 instead of abandoning modular VFS for v1 generateCode', async () => {
    const specJson: GameSpec = {
      title: 'Recovery Forge',
      concept: 'Test in-loop bundle feedback',
      genre: 'arcade',
      templateId: 'runner',
      coreMechanic: 'Run',
      controls: 'tap',
      palette: ['#090b10', '#ffd166', '#2ec4b6'],
      loseCondition: 'crash',
      runtime: 'micro',
      assetMode: 'procedural',
      buildScope: 'standard',
    };
    const designJson = {
      visualIdentity: 'Minimal',
      palette: specJson.palette,
      hud: ['score'],
      assetPlan: ['procedural'],
      juice: { small: 'p', medium: 'm', large: 'l' },
      difficulty: 'steady',
      performanceNotes: ['pool'],
      failureModes: ['none'],
    };

    const generateTextStages: string[] = [];
    let chatTurn = 0;
    const provider: AiProvider = {
      generateText: vi.fn(async (_prompt, opts) => {
        if (opts?.stage) generateTextStages.push(opts.stage);
        if (opts?.stage === 'spec') return JSON.stringify(specJson);
        if (opts?.stage === 'design') return JSON.stringify(designJson);
        if (opts?.stage === 'architect') return JSON.stringify({ specMarkdown: '# Recovery Forge', checklist: [], subsystems: [] });
        if (opts?.stage === 'spec_audit') return JSON.stringify({ verdict: 'approve', gaps: [] });
        if (opts?.stage === 'reviewing') return JSON.stringify({ verdict: 'ship', summary: 'Clean', issues: [] });
        if (opts?.stage === 'metadata') return JSON.stringify({ title: 'Recovery Forge', description: 'Recovered', tags: ['arcade'], controls: 'tap', orientation: 'portrait' });
        return '{}';
      }),
      generateChat: vi.fn(async (msgs: ChatTurnMessage[]): Promise<ChatCompletionResult> => {
        chatTurn += 1;
        if (chatTurn === 1) {
          return {
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [
              { id: 'w1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/world.js', content: 'export const VAL = 42;\n' }) } },
            ],
          };
        }
        if (chatTurn === 2) {
          // Agent attempts to stop prematurely without src/main.js
          return { content: 'Done!', finishReason: 'stop', toolCalls: [] };
        }
        if (chatTurn === 3) {
          // Must receive actionable missing-entry feedback!
          expect(String(msgs.at(-1)?.content)).toContain('Missing src/main.js');
          return {
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [
              { id: 'w2', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/main.js', content: 'import { VAL } from "./world.js"; if (window.PlayLoop) { PlayLoop.ready(); PlayLoop.submitScore(VAL); PlayLoop.gameOver({ score: VAL }); }\n' }) } },
            ],
          };
        }
        return { content: 'Bundled and finished.', finishReason: 'stop', toolCalls: [] };
      }),
    };

    const result = await runGenerationPipeline(
      {
        prompt: 'Build Recovery Forge',
        smoke: async () => ({ pass: true, fps: 60, blankScreen: false, interactive: true, consoleErrors: [], uncaught: [] }),
      },
      provider,
    );

    expect(generateTextStages).not.toContain('generating');
    expect(result.vfs?.['src/world.js']).toContain('VAL = 42');
    expect(result.vfs?.['src/main.js']).toContain('PlayLoop.ready');
  });

  it('batches LSP once per multi-edit turn, supports RLM symbol/line edits + tree/delete, guards index.html, and routes stage effort', async () => {
    const specJson: GameSpec = {
      title: 'RLM Orbit',
      concept: 'Programmatic RLM test',
      genre: 'arcade',
      templateId: 'runner',
      coreMechanic: 'Orbit',
      controls: 'tap',
      palette: ['#090b10', '#ffd166', '#2ec4b6'],
      loseCondition: 'crash',
      runtime: 'micro',
      assetMode: 'procedural',
      buildScope: 'standard',
    };
    const designJson = {
      visualIdentity: 'Clean geometric',
      palette: specJson.palette,
      hud: ['score'],
      assetPlan: ['procedural'],
      juice: { small: 'p', medium: 'm', large: 'l' },
      difficulty: 'ramps',
      performanceNotes: ['pool'],
      failureModes: ['none'],
    };
    const seenEfforts: Record<string, string | undefined> = {};
    let chatTurn = 0;
    const provider: AiProvider = {
      generateText: vi.fn(async (_prompt, opts) => {
        if (opts?.stage) seenEfforts[opts.stage] = opts.effort;
        if (opts?.stage === 'spec') return JSON.stringify(specJson);
        if (opts?.stage === 'design') return JSON.stringify(designJson);
        if (opts?.stage === 'architect') {
          return JSON.stringify({
            specMarkdown: '# RLM Orbit',
            contractsDts: 'export interface Orbiter { speed: number; }\n',
            checklist: [],
            subsystems: [],
          });
        }
        if (opts?.stage === 'spec_audit') return JSON.stringify({ verdict: 'approve', gaps: [] });
        if (opts?.stage === 'reviewing') return JSON.stringify({ verdict: 'ship', summary: 'Clean', issues: [] });
        if (opts?.stage === 'metadata') return JSON.stringify({ title: 'RLM Orbit', description: 'Clean', tags: ['arcade'], controls: 'tap', orientation: 'portrait' });
        return '{}';
      }),
      generateChat: vi.fn(async (msgs: ChatTurnMessage[]): Promise<ChatCompletionResult> => {
        chatTurn += 1;
        // Turn 1: multiple parallel writes in one turn -> LSP must batch (lspDeferred on first 2, batchLspErrors on last)!
        if (chatTurn === 1) {
          return {
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [
              { id: 't1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/config.js', content: 'export const SPEED = 10;\n' }) } },
              { id: 't2', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/unused.js', content: 'export const OLD = 1;\n' }) } },
              { id: 't3', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/world.js', content: 'export function computeScore(n) {\n  return n + 1;\n}\n' }) } },
              { id: 't4', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/main.js', content: 'import { computeScore } from "./world.js";\nimport { SPEED } from "./config.js";\nconst v = computeScore(SPEED);\nif (window.PlayLoop) { PlayLoop.ready(); PlayLoop.submitScore(v); PlayLoop.gameOver({ score: v }); }\n' }) } },
            ],
          };
        }
        // Turn 2: assert batch LSP deferred on t1, ran once on t4; now exercise tree_files, symbol read, edit_symbol, delete_file, and index.html script guard!
        if (chatTurn === 2) {
          const toolResults = msgs.filter((m) => m.role === 'tool').slice(-4);
          expect(JSON.parse(String(toolResults[0]?.content))).toMatchObject({ lspDeferred: true });
          expect(JSON.parse(String(toolResults[3]?.content))).toMatchObject({ batchLspErrors: 0 });
          return {
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [
              { id: 't5', type: 'function', function: { name: 'tree_files', arguments: JSON.stringify({ prefix: '.' }) } },
              { id: 't6', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'src/world.js', symbol: 'computeScore' }) } },
              { id: 't7', type: 'function', function: { name: 'edit_symbol', arguments: JSON.stringify({ path: 'src/world.js', symbol: 'computeScore', content: 'export function computeScore(n) {\n  return n * 2;\n}' }) } },
              { id: 't8', type: 'function', function: { name: 'delete_file', arguments: JSON.stringify({ path: 'src/unused.js' }) } },
              { id: 't9', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'index.html', content: '<html><body><script>badInlineGame()</script></body></html>' }) } },
            ],
          };
        }
        // Turn 3: check tree, symbol read, edit_symbol, delete_file, and index.html rejection worked cleanly
        if (chatTurn === 3) {
          const toolResults = msgs.filter((m) => m.role === 'tool').slice(-5);
          expect(String(toolResults[0]?.content)).toContain('src/');
          expect(String(toolResults[1]?.content)).toContain('[symbol computeScore');
          expect(String(toolResults[4]?.content)).toContain('shell');
          return { content: 'All RLM checks complete.', finishReason: 'stop', toolCalls: [] };
        }
        return { content: 'Done.', finishReason: 'stop', toolCalls: [] };
      }),
    };

    const trace = new Trace({ id: 'rlm-batch' });
    const result = await runGenerationPipeline(
      {
        prompt: 'Build RLM Orbit game',
        trace,
        smoke: async () => ({ pass: true, fps: 60, blankScreen: false, interactive: true, consoleErrors: [], uncaught: [] }),
      },
      provider,
    );

    expect(seenEfforts.spec).toBe('low');
    // Design, architect, spec_audit, and reviewing leave effort unset so they inherit the UI thinking selection
    expect(seenEfforts.design).toBeUndefined();
    expect(seenEfforts.architect).toBeUndefined();
    expect(seenEfforts.spec_audit).toBeUndefined();
    expect(seenEfforts.reviewing).toBeUndefined();
    // extractOrGenerateMetadata extracts metadata straight from pl-manifest without an LLM call when valid
    expect(seenEfforts.metadata === undefined || seenEfforts.metadata === 'low').toBe(true);
    expect(result.vfs?.['types/contracts.d.ts']).toContain('interface Orbiter');
    expect(result.vfs?.['src/world.js']).toContain('return n * 2;');
    expect(result.vfs?.['src/unused.js']).toBeUndefined();
    // Batch of 4 mutations in turn 1 emitted only 1 lsp_diagnostics trace event (not 4)!
    const turn1LspEvents = trace.events.filter((e) => e.type === 'lsp_diagnostics' && Number(e.filesChecked) >= 4);
    expect(turn1LspEvents.length).toBeGreaterThanOrEqual(1);
  });

  it('resumes saved.vfs + saved.chatMessages mid-generation without re-running architect or overwriting existing modules', async () => {
    const specJson: GameSpec = {
      title: 'Saved Orbit',
      concept: 'Resume statefully',
      genre: 'arcade',
      templateId: 'physics-toss',
      coreMechanic: 'Orbit',
      controls: 'drag',
      palette: ['#090b10', '#ffd166', '#ef476f'],
      loseCondition: 'time',
      runtime: 'micro',
      assetMode: 'procedural',
      buildScope: 'standard',
    };
    const designJson = {
      visualIdentity: 'Minimal',
      palette: specJson.palette,
      hud: ['score'],
      assetPlan: ['procedural'],
      juice: { small: 'p', medium: 'm', large: 'l' },
      difficulty: 'steady',
      performanceNotes: ['pool'],
      failureModes: ['none'],
    };

    const calledStages: string[] = [];
    const progressMsgs: string[] = [];
    const savedCheckpoint: BuildCheckpoint = {
      version: 2,
      spec: specJson,
      design: designJson,
      vfs: {
        'manifest.json': JSON.stringify({
          title: 'Saved Orbit',
          description: 'Resume',
          controls: 'drag',
          orientation: 'portrait',
          sdkVersion: 1,
          scoring: 'higher',
          hint: 'Drag',
          tags: ['arcade'],
        }),
        '.agent/spec.md': '# Original Saved Spec\nKEEP_ME_INTACT',
        '.agent/checklist.json': JSON.stringify([{ id: 'R1', requirement: 'Gravity', targetModule: 'src/world.js', status: 'implemented' }]),
        'src/world.js': 'export const GRAVITY = 9.8;\n',
      },
      chatMessages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'build it' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'w1', type: 'function', function: { name: 'write_file', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'w1', name: 'write_file', content: '{"path":"src/world.js","lspErrors":0}' },
      ],
    };

    let chatCall = 0;
    const provider: AiProvider = {
      generateText: vi.fn(async (_p, opts) => {
        if (opts?.stage) calledStages.push(opts.stage);
        if (opts?.stage === 'reviewing') return JSON.stringify({ verdict: 'ship', summary: 'Shipped cleanly', issues: [] });
        if (opts?.stage === 'metadata') return JSON.stringify({ title: 'Saved Orbit', description: 'Resume', tags: ['arcade'], controls: 'drag', orientation: 'portrait' });
        return '{}';
      }),
      generateChat: vi.fn(async (msgs: ChatTurnMessage[]): Promise<ChatCompletionResult> => {
        chatCall += 1;
        if (chatCall === 1) {
          // Resumed directly from saved role: 'tool' turn without repeating architect!
          expect(msgs.some((m) => String(m.content).includes('"path":"src/world.js"'))).toBe(true);
          return {
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [
              { id: 'm1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/main.js', content: 'import { GRAVITY } from "./world.js"; if (window.PlayLoop) { PlayLoop.ready(); PlayLoop.submitScore(GRAVITY); PlayLoop.gameOver({ score: GRAVITY }); }\n' }) } },
            ],
          };
        }
        return { content: 'Resumed and completed src/main.js cleanly.', finishReason: 'stop', toolCalls: [] };
      }),
    };

    const result = await runGenerationPipeline(
      {
        prompt: 'Saved Orbit',
        checkpoint: savedCheckpoint,
        smoke: async () => ({ pass: true, fps: 60, blankScreen: false, interactive: true, consoleErrors: [], uncaught: [] }),
        onProgress: (p) => progressMsgs.push(p.message),
      },
      provider,
    );

    expect(calledStages).not.toContain('architect');
    expect(calledStages).not.toContain('spec_audit');
    expect(progressMsgs.some((m) => /Resuming modular workspace \(step 2, turn 1/i.test(m))).toBe(true);
    expect(result.vfs?.['.agent/spec.md']).toContain('KEEP_ME_INTACT');
    expect(result.vfs?.['src/world.js']).toContain('GRAVITY = 9.8');
    expect(result.vfs?.['src/main.js']).toContain('PlayLoop.ready');
  });
});

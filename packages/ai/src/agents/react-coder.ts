import { compactConversation } from '../compaction';
import { renderSkills, selectSkills } from '../skills';
import type { Trace } from '../trace';
import type {
  AiProvider,
  ChatToolCall,
  ChatToolDefinition,
  ChatTurnMessage,
  GameDesign,
  GameSpec,
  PlaytestSummary,
  SmokeSummary,
} from '../types';
import { bundleWorkspace, createVfsLanguageService, normalizeVfsPath, type PatchHunk, VfsError, VirtualWorkspace } from '../vfs';
import { listAssetCategories, searchAssetCatalogue, type CatalogueItem } from './assets-tool';
import type { SubsystemPlan } from './egm';

const MAX_TOOL_STEPS = 42;
const SUBAGENT_MAX_STEPS = 16;

function translateStackText(raw: string, mapStack: (line: number, col?: number) => { file: string; line: number; col: number } | null): string {
  return raw.replace(/(?:\/game|game):(\d+)(?::(\d+))?/g, (match, lStr, cStr) => {
    const line = Number(lStr);
    const col = cStr ? Number(cStr) : 1;
    const mapped = mapStack(line, col);
    return mapped ? `${mapped.file}:${mapped.line}:${mapped.col}` : match;
  });
}

function buildToolDefinitions(includeAssets: boolean, includeBrowser: boolean, allowSubagents: boolean): ChatToolDefinition[] {
  const tools: ChatToolDefinition[] = [
    {
      type: 'function',
      function: {
        name: 'list_files',
        description: 'List virtual files in the workspace with byte and line counts (omit prefix or pass "." for root).',
        parameters: { type: 'object', properties: { prefix: { type: 'string' } } },
      },
    },
    {
      type: 'function',
      function: {
        name: 'tree_files',
        description: 'Show an indented directory tree of VFS files with line counts and byte sizes.',
        parameters: { type: 'object', properties: { prefix: { type: 'string' } } },
      },
    },
    {
      type: 'function',
      function: {
        name: 'read_file',
        description: 'Read 1-based line ranges from a virtual file, or read a specific AST symbol (e.g. symbol: "Planet" or "GravityEngine.apply").',
        parameters: {
          type: 'object',
          required: ['path'],
          properties: {
            path: { type: 'string' },
            startLine: { type: 'integer' },
            endLine: { type: 'integer' },
            symbol: { type: 'string' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'write_file',
        description: 'Create or overwrite a virtual file (index.html is shell-only; JS code goes in src/*.js). Runs TS/JS LSP diagnostics.',
        parameters: {
          type: 'object',
          required: ['path', 'content'],
          properties: { path: { type: 'string' }, content: { type: 'string' } },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'patch_file',
        description: 'Surgically edit a virtual file using either single {before, after} or atomic multi-hunk edits: [{before, after} | {startLine, endLine, content}].',
        parameters: {
          type: 'object',
          required: ['path'],
          properties: {
            path: { type: 'string' },
            before: { type: 'string' },
            after: { type: 'string' },
            edits: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  before: { type: 'string' },
                  after: { type: 'string' },
                  startLine: { type: 'integer' },
                  endLine: { type: 'integer' },
                  content: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'edit_symbol',
        description: 'Programmatically replace a function, class, method, or symbol body by AST name (e.g. "GravityEngine.apply") cleanly without whole-file rewrites.',
        parameters: {
          type: 'object',
          required: ['path', 'symbol', 'content'],
          properties: {
            path: { type: 'string' },
            symbol: { type: 'string' },
            content: { type: 'string' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_file',
        description: 'Delete an obsolete or duplicate virtual file.',
        parameters: { type: 'object', required: ['path'], properties: { path: { type: 'string' } } },
      },
    },
    {
      type: 'function',
      function: {
        name: 'search_files',
        description: 'Search regex or literal text across VFS files (or one path) with optional contextLines.',
        parameters: {
          type: 'object',
          required: ['pattern'],
          properties: {
            pattern: { type: 'string' },
            prefix: { type: 'string' },
            path: { type: 'string' },
            caseSensitive: { type: 'boolean' },
            literal: { type: 'boolean' },
            contextLines: { type: 'integer' },
            maxHits: { type: 'integer' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'lsp_diagnostics',
        description: 'Run in-process TypeScript/JS semantic and syntax checks across VFS modules.',
        parameters: { type: 'object', properties: { path: { type: 'string' } } },
      },
    },
    {
      type: 'function',
      function: {
        name: 'lsp_symbols',
        description: 'List functions, classes, and symbols with line spans for a virtual JS/TS module.',
        parameters: { type: 'object', required: ['path'], properties: { path: { type: 'string' } } },
      },
    },
    {
      type: 'function',
      function: {
        name: 'lsp_references',
        description: 'Find cross-module references to the symbol at 1-based line and column.',
        parameters: {
          type: 'object',
          required: ['path', 'line', 'column'],
          properties: { path: { type: 'string' }, line: { type: 'integer' }, column: { type: 'integer' } },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_checklist',
        description: 'Update requirement status (pending|implemented|verified|failed) and evidence in .agent/checklist.json.',
        parameters: {
          type: 'object',
          required: ['id', 'status'],
          properties: {
            id: { type: 'string' },
            status: { type: 'string', enum: ['pending', 'implemented', 'verified', 'failed'] },
            evidence: { type: 'string' },
            targetModule: { type: 'string' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'bundle_validate',
        description: 'Bundle VFS into a single HTML artifact and run static security + manifest validation.',
        parameters: { type: 'object', properties: {} },
      },
    },
  ];

  if (includeAssets) {
    tools.push(
      {
        type: 'function',
        function: {
          name: 'search_assets',
          description: 'Search platform catalogue assets (/a/<file>) by query, category, or kind.',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string' },
              category: { type: 'string' },
              kind: { type: 'string' },
              limit: { type: 'integer' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'list_asset_categories',
          description: 'List available catalogue asset categories and contact sheet URLs.',
          parameters: { type: 'object', properties: {} },
        },
      },
    );
  }

  if (includeBrowser) {
    tools.push({
      type: 'function',
      function: {
        name: 'run_browser_gate',
        description: 'Bundle HTML and run headless Chromium verification (smoke or playtest). Translates stack traces back to VFS lines.',
        parameters: {
          type: 'object',
          required: ['gate'],
          properties: { gate: { type: 'string', enum: ['smoke', 'playtest'] } },
        },
      },
    });
  }

  if (allowSubagents) {
    tools.push({
      type: 'function',
      function: {
        name: 'fan_out_subagents',
        description: 'Run parallel subsystem builder subagents with disjoint file write ownership after src/config.js and src/state.js are ready.',
        parameters: {
          type: 'object',
          required: ['subsystems'],
          properties: {
            subsystems: {
              type: 'array',
              items: {
                type: 'object',
                required: ['role', 'ownedFiles', 'summary'],
                properties: {
                  role: { type: 'string' },
                  ownedFiles: { type: 'array', items: { type: 'string' } },
                  checklistIds: { type: 'array', items: { type: 'string' } },
                  summary: { type: 'string' },
                },
              },
            },
          },
        },
      },
    });
  }

  return tools;
}

export type ReactAgentInput = {
  prompt: string;
  spec: GameSpec;
  design?: GameDesign;
  vfs: VirtualWorkspace;
  provider: AiProvider;
  trace?: Trace;
  signal: AbortSignal;
  stage: 'generating' | 'repairing';
  catalogue?: CatalogueItem[];
  messages?: ChatTurnMessage[];
  allowedFiles?: ReadonlySet<string>;
  subagentRole?: string;
  compactThresholdTokens?: number;
  maxSteps?: number;
  smoke?: (html: string, signal: AbortSignal) => Promise<SmokeSummary>;
  playtest?: (html: string, signal: AbortSignal) => Promise<PlaytestSummary>;
  onCheckpoint?: (vfsSnapshot: Record<string, string>, messages: ChatTurnMessage[]) => Promise<void>;
  onProgress?: (msg: string) => void;
};

export type ReactAgentResult = {
  vfs: VirtualWorkspace;
  messages: ChatTurnMessage[];
  html: string | null;
  summary: string;
  stepsUsed: number;
};

/**
 * Stateful multi-turn ReAct Coder/Fixer loop. Maintains full message + active
 * `reasoning_content` history across tool invocations, runs 250k auto-compaction,
 * executes in-process JS/TS LSP diagnostics on every file edit, and emits dense
 * Trace v2 events for every tool call and workspace change.
 */
export async function runReactWorkspaceAgent(input: ReactAgentInput): Promise<ReactAgentResult> {
  const { vfs, spec, provider, trace, signal, stage, catalogue = [] } = input;
  if (!provider.generateChat) {
    throw new Error('runReactWorkspaceAgent requires AiProvider.generateChat');
  }

  const lsp = createVfsLanguageService(vfs, spec.runtime);
  const roleLabel = input.subagentRole ? `subagent(${input.subagentRole})` : 'elephant';
  const includeAssets = spec.assetMode !== 'procedural' && catalogue.length > 0;
  const includeBrowser = !input.allowedFiles && Boolean(input.smoke || input.playtest);
  const tools = buildToolDefinitions(includeAssets, includeBrowser, !input.allowedFiles);
  const maxSteps = input.maxSteps ?? (input.allowedFiles ? SUBAGENT_MAX_STEPS : MAX_TOOL_STEPS);

  let latestHtml: string | null = null;
  let lastSummary = '';
  let mutatedCode = false;
  let nudgedEmptyRepair = false;
  let bundleNudges = 0;

  const initialMessages: ChatTurnMessage[] = input.messages?.length
    ? [...input.messages]
    : [
        {
          role: 'system',
          content: [
            input.allowedFiles
              ? `You are a focused subsystem builder (${input.subagentRole}). You may ONLY write: ${[...input.allowedFiles].join(', ')}. Inspect shared contracts first using read_file.`
              : 'You are the Elephant Game Engineer operating inside a modular Virtual Filesystem (VFS) that bundles into one HTML5 PlayLoop artifact.',
            renderSkills(selectSkills({ runtime: spec.runtime, controls: spec.controls, stage: 'coder' }), stage, trace),
            [
              'WORKSPACE WORKFLOW:',
              '1. Inspect `.agent/spec.md`, `.agent/checklist.json`, `types/contracts.d.ts` (if present), and `.agent/qa-findings.md` (if present).',
              '2. Scaffold `src/config.js`, `src/state.js`, and shared interfaces in `types/contracts.d.ts` (locking property vs method signatures) BEFORE spawning `fan_out_subagents` to build modular `src/*.js` files (`world.js`, `entities.js`, `render.js`, `hud.js`, `audio.js`, `main.js`) + `manifest.json` + shell `index.html`.',
              '3. Use programmatic `read_file` (with `symbol` or `startLine`/`endLine`), `edit_symbol`, and multi-hunk `patch_file` for surgical edits; keep `lsp_diagnostics` clean (0 errors), call `bundle_validate`, and run `run_browser_gate` (smoke/playtest).',
              '4. Never put executable `<script>` logic inside `index.html` — `index.html` is strictly the DOM/CSS shell; all game JS goes under `src/`.',
              '5. Save key architectural notes into `.agent/notes.md` and reply with a concise plain summary when everything is verified.',
            ].join('\n'),
          ].join('\n\n'),
        },
        {
          role: 'user',
          content: input.prompt,
        },
      ];

  // When continuing an existing stateful session (repair or follow-up turn), drop any
  // dangling unanswered assistant tool_call turn and always append the new user prompt.
  const messages: ChatTurnMessage[] = [...initialMessages];
  if (input.messages?.length) {
    const tail = messages.at(-1);
    if (tail?.role === 'assistant' && tail.tool_calls?.length) {
      messages.pop();
    }
    const lastAfterTrim = messages.at(-1);
    const sameUserPrompt =
      lastAfterTrim?.role === 'user' &&
      typeof lastAfterTrim.content === 'string' &&
      lastAfterTrim.content === input.prompt;
    if (!sameUserPrompt && lastAfterTrim?.role !== 'tool' && input.prompt.trim().length > 0) {
      messages.push({ role: 'user', content: input.prompt });
    }
  }

  const assertIndexHtmlShell = (normPath: string, content: string) => {
    if (normPath !== 'index.html' || input.allowedFiles) return;
    if (!(vfs.has('src/main.js') || vfs.has('src/main.ts') || vfs.has('src/config.js'))) return;
    const hasExecScript = Array.from(
      content.matchAll(/<script\b(?![^>]*\btype\s*=\s*["']application\/json["'])(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi),
    ).some((m) => (m[1]?.trim().length ?? 0) > 0);
    if (hasExecScript || Buffer.byteLength(content, 'utf8') > 16_384) {
      throw new VfsError(
        'invalid_path',
        'index.html must remain a lightweight HTML/CSS shell (<canvas> + styles). Executable <script> code is forbidden in index.html when src/*.js modules exist — put game code in src/*.js instead.',
      );
    }
  };

  const formatMutationResult = (
    res: { path: string; bytes: number; lines: number; hunksApplied?: number },
    lspMode: 'single' | 'defer' | 'batch_all',
  ): string => {
    const isCode = /\.(?:[cm]?js|[cm]?ts)$/.test(res.path);
    if (lspMode === 'defer') {
      return JSON.stringify({ ...res, ...(isCode ? { lspDeferred: true } : {}) });
    }
    if (lspMode === 'batch_all') {
      const diags = lsp.diagnostics(undefined, trace);
      return JSON.stringify({ ...res, batchLspErrors: diags.errorCount, diagnostics: diags.diagnostics.slice(0, 12) });
    }
    if (isCode) {
      const diags = lsp.diagnostics(res.path, trace);
      return JSON.stringify({ ...res, lspErrors: diags.errorCount, diagnostics: diags.diagnostics.slice(0, 12) });
    }
    return JSON.stringify(res);
  };

  const executeTool = async (
    tc: ChatToolCall,
    turn: number,
    step: number,
    lspMode: 'single' | 'defer' | 'batch_all' = 'single',
  ): Promise<string> => {
    const started = Date.now();
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(tc.function.arguments || '{}') as Record<string, unknown>;
    } catch {
      args = {};
    }
    const summarizedArgs = Object.fromEntries(
      Object.entries(args).map(([k, v]) => [k, typeof v === 'string' && v.length > 200 ? `<${v.length} chars>` : v]),
    );
    trace?.toolCall({ callId: tc.id, turn, step, tool: tc.function.name, argsSummary: summarizedArgs });

    const run = async (): Promise<string> => {
      switch (tc.function.name) {
        case 'list_files':
          return JSON.stringify(vfs.listFiles(typeof args.prefix === 'string' ? args.prefix : undefined));
        case 'tree_files':
          return vfs.treeFiles(typeof args.prefix === 'string' ? args.prefix : undefined);
        case 'read_file': {
          const target = String(args.path ?? '');
          if (typeof args.symbol === 'string' && args.symbol.trim()) {
            const sym = lsp.findSymbol(target, args.symbol);
            if (!sym) {
              const available = lsp.symbols(target).slice(0, 25).map((s) => (s.parent ? `${s.parent}.${s.name}` : s.name));
              throw new VfsError('not_found', `Symbol "${args.symbol}" not found in ${target}. Available: ${available.join(', ') || 'none'}`);
            }
            const res = vfs.readFile(target, sym.startLine, sym.endLine);
            return `${res.path} [symbol ${sym.name} lines ${sym.startLine}-${sym.endLine}/${res.totalLines}]:\n${res.content}`;
          }
          const startNum = args.startLine !== undefined ? Number(args.startLine) : NaN;
          const endNum = args.endLine !== undefined ? Number(args.endLine) : NaN;
          const res = vfs.readFile(
            target,
            Number.isFinite(startNum) ? startNum : 1,
            Number.isFinite(endNum) ? endNum : undefined,
          );
          return `${res.path} (${res.totalLines} lines):\n${res.content}`;
        }
        case 'write_file': {
          const rawPath = String(args.path ?? '');
          const norm = normalizeVfsPath(rawPath);
          const content = String(args.content ?? '');
          assertIndexHtmlShell(norm, content);
          const res = vfs.writeFile(norm, content, { allowedFiles: input.allowedFiles, trace });
          if (!res.path.startsWith('.agent/')) mutatedCode = true;
          return formatMutationResult(res, lspMode);
        }
        case 'patch_file': {
          const rawPath = String(args.path ?? '');
          const norm = normalizeVfsPath(rawPath);
          const prevText = vfs.get(norm);
          const topStartLine = args.startLine !== undefined ? Number(args.startLine) : NaN;
          const topEndLine = args.endLine !== undefined ? Number(args.endLine) : NaN;
          const hunks: PatchHunk[] = Array.isArray(args.edits) && args.edits.length > 0
            ? (args.edits as PatchHunk[])
            : Number.isFinite(topStartLine)
              ? [{
                  startLine: topStartLine,
                  ...(Number.isFinite(topEndLine) ? { endLine: topEndLine } : {}),
                  content: String(args.content ?? args.after ?? ''),
                }]
              : [{ before: String(args.before ?? ''), after: String(args.after ?? '') }];
          const res = vfs.patchMulti(norm, hunks, { allowedFiles: input.allowedFiles, trace });
          try {
            assertIndexHtmlShell(norm, vfs.get(norm) ?? '');
          } catch (err) {
            if (prevText !== undefined) vfs.writeFile(norm, prevText, { allowedFiles: input.allowedFiles });
            throw err;
          }
          if (!res.path.startsWith('.agent/')) mutatedCode = true;
          return formatMutationResult(res, lspMode);
        }
        case 'edit_symbol': {
          const rawPath = String(args.path ?? '');
          const norm = normalizeVfsPath(rawPath);
          const symName = String(args.symbol ?? '');
          const sym = lsp.findSymbol(norm, symName);
          if (!sym) {
            const available = lsp.symbols(norm).slice(0, 25).map((s) => (s.parent ? `${s.parent}.${s.name}` : s.name));
            throw new VfsError('not_found', `Symbol "${symName}" not found in ${norm}. Available: ${available.join(', ') || 'none'}`);
          }
          const res = vfs.patchMulti(
            norm,
            [{ startLine: sym.startLine, endLine: sym.endLine, content: String(args.content ?? '') }],
            { allowedFiles: input.allowedFiles, trace, note: `edit_symbol ${sym.name}` },
          );
          if (!res.path.startsWith('.agent/')) mutatedCode = true;
          return formatMutationResult(res, lspMode);
        }
        case 'delete_file': {
          const rawPath = String(args.path ?? '');
          const norm = normalizeVfsPath(rawPath);
          const deleted = vfs.deleteFile(norm, { allowedFiles: input.allowedFiles, trace });
          if (deleted && !norm.startsWith('.agent/')) mutatedCode = true;
          if (lspMode === 'batch_all') {
            const diags = lsp.diagnostics(undefined, trace);
            return JSON.stringify({ path: norm, deleted, batchLspErrors: diags.errorCount, diagnostics: diags.diagnostics.slice(0, 12) });
          }
          return JSON.stringify({ path: norm, deleted });
        }
        case 'search_files':
          return JSON.stringify(
            vfs.searchFiles(String(args.pattern ?? ''), {
              prefix: typeof args.prefix === 'string' ? args.prefix : undefined,
              path: typeof args.path === 'string' ? args.path : undefined,
              caseSensitive: Boolean(args.caseSensitive),
              literal: Boolean(args.literal),
              contextLines: typeof args.contextLines === 'number' ? args.contextLines : 0,
              maxHits: typeof args.maxHits === 'number' ? args.maxHits : 50,
            }),
          );
        case 'lsp_diagnostics':
          return JSON.stringify(lsp.diagnostics(typeof args.path === 'string' ? args.path : undefined, trace));
        case 'lsp_symbols':
          return JSON.stringify(lsp.symbols(String(args.path ?? '')));
        case 'lsp_references':
          return JSON.stringify(
            lsp.references(String(args.path ?? ''), Number(args.line ?? 1), Number(args.column ?? 1)),
          );
        case 'update_checklist': {
          const allowed = input.allowedFiles ? new Set([...input.allowedFiles, '.agent/checklist.json']) : undefined;
          if (allowed && input.allowedFiles) {
            // Subagents report checklist completions via coordinator rather than racing checklist.json
            return JSON.stringify({ noted: true, id: args.id, status: args.status, note: 'Recorded for coordinator merge.' });
          }
          const updated = vfs.updateChecklistItem(
            String(args.id ?? ''),
            {
              status: args.status as never,
              ...(typeof args.evidence === 'string' ? { evidence: args.evidence } : {}),
              ...(typeof args.targetModule === 'string' ? { targetModule: args.targetModule } : {}),
            },
            'elephant',
            trace,
          );
          return JSON.stringify(updated);
        }
        case 'search_assets':
          return JSON.stringify(searchAssetCatalogue(catalogue, args as never, trace));
        case 'list_asset_categories':
          return JSON.stringify(listAssetCategories(catalogue, trace));
        case 'bundle_validate': {
          const diags = lsp.diagnostics(undefined, trace);
          const bundled = await bundleWorkspace(vfs, { runtime: spec.runtime, assetMode: spec.assetMode, trace });
          if (bundled.ok) latestHtml = bundled.html;
          return JSON.stringify({
            ok: bundled.ok && diags.ok,
            lspErrors: diags.errorCount,
            lspDiagnostics: diags.diagnostics.slice(0, 8),
            bundleBytes: bundled.bundleBytes,
            htmlBytes: bundled.htmlBytes,
            errors: bundled.errors,
            warnings: bundled.warnings,
          });
        }
        case 'run_browser_gate': {
          const gate = args.gate === 'playtest' ? 'playtest' : 'smoke';
          const diags = lsp.diagnostics(undefined, trace);
          if (!diags.ok) {
            return JSON.stringify({ ok: false, blockedBy: 'lsp', errors: diags.diagnostics.slice(0, 10) });
          }
          const bundled = await bundleWorkspace(vfs, { runtime: spec.runtime, assetMode: spec.assetMode, trace });
          if (!bundled.ok) {
            return JSON.stringify({ ok: false, blockedBy: 'bundle_validate', errors: bundled.errors });
          }
          latestHtml = bundled.html;
          if (gate === 'smoke') {
            if (!input.smoke) return JSON.stringify({ ok: true, skipped: true });
            const t0 = Date.now();
            const rep = await input.smoke(bundled.html, signal);
            const mappedUncaught = rep.uncaught.map((u) => translateStackText(u, bundled.mapServedStack));
            const mappedConsole = rep.consoleErrors.map((u) => translateStackText(u, bundled.mapServedStack));
            trace?.add('gate', { name: 'smoke', durationMs: Date.now() - t0, ...rep, mappedUncaught });
            return JSON.stringify({ ...rep, uncaught: mappedUncaught, consoleErrors: mappedConsole });
          }
          if (!input.playtest) return JSON.stringify({ ok: true, skipped: true });
          const rep = await input.playtest(bundled.html, signal);
          const mappedErrors = rep.errors.map((u) => translateStackText(u, bundled.mapServedStack));
          trace?.add('gate', { name: 'playtest', ...rep, mappedErrors });
          return JSON.stringify({ ...rep, errors: mappedErrors });
        }
        case 'fan_out_subagents': {
          if (input.allowedFiles) {
            throw new Error('Subagents cannot spawn recursive subagents.');
          }
          const rawSubs = Array.isArray(args.subsystems) ? (args.subsystems as SubsystemPlan[]) : [];
          const cleanSubs = rawSubs
            .filter((s) => typeof s?.role === 'string' && Array.isArray(s?.ownedFiles) && s.ownedFiles.length > 0)
            .slice(0, 4);
          if (cleanSubs.length === 0) {
            return JSON.stringify({ ok: false, error: 'Provide 1-4 subsystems with role and ownedFiles.' });
          }
          const result = await buildSubsystemsInParallel({
            prompt: input.prompt,
            spec: input.spec,
            design: input.design,
            subsystems: cleanSubs,
            vfs,
            provider,
            trace,
            signal,
            catalogue,
            onProgress: input.onProgress,
          });
          const postLsp = lsp.diagnostics(undefined, trace);
          return JSON.stringify({ ok: true, ...result, lspErrors: postLsp.errorCount, lspDiagnostics: postLsp.diagnostics.slice(0, 12) });
        }
        default:
          throw new Error(`Unknown tool: ${tc.function.name}`);
      }
    };

    try {
      const output = await run();
      trace?.toolResult({
        callId: tc.id,
        turn,
        step,
        tool: tc.function.name,
        ok: true,
        durationMs: Date.now() - started,
        resultChars: output.length,
        resultPreview: output,
      });
      return output;
    } catch (err) {
      signal.throwIfAborted();
      const msg = err instanceof Error ? err.message : String(err);
      trace?.toolResult({
        callId: tc.id,
        turn,
        step,
        tool: tc.function.name,
        ok: false,
        durationMs: Date.now() - started,
        error: msg,
      });
      return JSON.stringify({ ok: false, error: msg });
    }
  };

  let stepsUsed = 0;
  const priorSteps = input.messages?.filter((m) => m.role === 'assistant').length ?? 0;
  try {
    for (let step = 1; step <= maxSteps; step += 1) {
      signal.throwIfAborted();
      stepsUsed = step;

      // Auto-compact cleanly when approaching 250k tokens
      const compacted = await compactConversation(messages, {
        thresholdTokens: input.compactThresholdTokens,
        trace,
      });
      if (compacted.compacted) {
        messages.splice(0, messages.length, ...compacted.messages);
      }

      input.onProgress?.(
        input.subagentRole
          ? `Building ${input.subagentRole} (step ${step}/${maxSteps})…`
          : priorSteps > 0
            ? `Resuming modular workspace (step ${priorSteps + step}, turn ${step}/${maxSteps})…`
            : `Building modular workspace (step ${step}/${maxSteps})…`,
      );

      const completion = await provider.generateChat(messages, {
        tools,
        toolChoice: step === maxSteps ? 'none' : 'auto',
        temperature: stage === 'repairing' ? 0.2 : 0.4,
        signal,
        stage,
        role: roleLabel,
      });

      messages.push({
        role: 'assistant',
        content: completion.content || null,
        ...(completion.reasoningContent ? { reasoning_content: completion.reasoningContent } : {}),
        ...(completion.toolCalls.length > 0 ? { tool_calls: completion.toolCalls } : {}),
      });

      if (completion.content) lastSummary = completion.content;

      if (completion.toolCalls.length === 0) {
        if (stage === 'repairing' && !mutatedCode && !nudgedEmptyRepair && step < maxSteps) {
          nudgedEmptyRepair = true;
          messages.push({
            role: 'user',
            content:
              'You have not modified any code files yet for this repair turn. Inspect the relevant `src/*.js` / `manifest.json` / `index.html` module, apply `patch_file` or `write_file` to fix every reported defect, and run `bundle_validate`.',
          });
          continue;
        }
        if (!input.allowedFiles && step < maxSteps) {
          const checkBundle = await bundleWorkspace(vfs, { runtime: spec.runtime, assetMode: spec.assetMode, trace });
          if (checkBundle.ok && checkBundle.html) {
            latestHtml = checkBundle.html;
          } else if (bundleNudges < 2 && (!checkBundle.html || !latestHtml)) {
            bundleNudges += 1;
            const diags = lsp.diagnostics(undefined, trace);
            const srcFiles = vfs.listFiles('src').map((f) => f.path);
            const errLines = [
              ...checkBundle.errors.slice(0, 6),
              ...diags.diagnostics.slice(0, 6).map((d) => `${d.file}:${d.line}:${d.col} ${d.message}`),
            ];
            messages.push({
              role: 'user',
              content: [
                'Your workspace does not build into a runnable single-HTML game yet.',
                srcFiles.length > 0 ? `Existing src files: ${srcFiles.join(', ')}` : 'No files exist under src/ yet.',
                errLines.length > 0 ? `Build/LSP errors:\n${errLines.map((e) => `- ${e}`).join('\n')}` : '',
                'Fix the entry (`src/main.js`), imports, manifest, or syntax errors in VFS using `write_file`/`patch_file`, then call `bundle_validate` until `ok: true`.',
              ]
                .filter(Boolean)
                .join('\n\n'),
            });
            continue;
          }
        }
        await input.onCheckpoint?.(vfs.toSnapshot(), messages);
        break;
      }

      const MUTATING_TOOLS = new Set(['write_file', 'patch_file', 'edit_symbol', 'delete_file']);
      const mutIndices = completion.toolCalls
        .map((tc, i) => (MUTATING_TOOLS.has(tc.function.name) ? i : -1))
        .filter((i) => i >= 0);
      const lastMutIdx = mutIndices.at(-1) ?? -1;
      const batchMode = mutIndices.length > 1;
      for (let i = 0; i < completion.toolCalls.length; i += 1) {
        const tc = completion.toolCalls[i]!;
        const isMut = MUTATING_TOOLS.has(tc.function.name);
        const lspMode = !batchMode ? 'single' : i === lastMutIdx ? 'batch_all' : isMut ? 'defer' : 'single';
        const result = await executeTool(tc, messages.length, step, lspMode);
        messages.push({ role: 'tool', tool_call_id: tc.id, name: tc.function.name, content: result });
      }

      if (!input.allowedFiles) {
        await input.onCheckpoint?.(vfs.toSnapshot(), messages);
      }
    }
  } finally {
    lsp.dispose();
  }

  return { vfs, messages, html: latestHtml, summary: lastSummary, stepsUsed };
}

/**
 * Run independent subsystem builders in parallel with disjoint VFS write scopes,
 * then merge clean outputs back into the coordinator workspace.
 */
export async function buildSubsystemsInParallel(input: {
  prompt: string;
  spec: GameSpec;
  design?: GameDesign;
  subsystems: SubsystemPlan[];
  vfs: VirtualWorkspace;
  provider: AiProvider;
  trace?: Trace;
  signal: AbortSignal;
  catalogue?: CatalogueItem[];
  onProgress?: (msg: string) => void;
}): Promise<{ mergedFiles: string[]; notes: string[] }> {
  const { subsystems, vfs, provider, trace, signal } = input;
  if (!provider.generateChat || subsystems.length === 0) return { mergedFiles: [], notes: [] };

  const baseSnapshot = vfs.toSnapshot();
  const tasks = subsystems.map(async (sub, idx) => {
    const subId = `sub-${idx + 1}-${sub.role}`;
    const notePath = `.agent/subagents/${sub.role}.md`;
    const allowedFiles = new Set([...sub.ownedFiles, notePath]);
    const workerVfs = VirtualWorkspace.fromSnapshot(baseSnapshot);
    const checklist = vfs.readChecklist().filter((c) => sub.checklistIds.includes(c.id));

    trace?.subagentSpawn({
      subagentId: subId,
      role: sub.role,
      ownedFiles: [...allowedFiles],
      checklistIds: sub.checklistIds,
      skills: selectSkills({ runtime: input.spec.runtime, controls: input.spec.controls, stage: 'coder' }),
      isolatedContext: true,
    });

    const t0 = Date.now();
    let tokensIn = 0;
    let tokensOut = 0;
    const metered: AiProvider = {
      generateText: provider.generateText.bind(provider),
      generateChat: (msgs, opts) =>
        provider.generateChat!(msgs, {
          ...opts,
          onUsage: (u) => {
            tokensIn += u.prompt;
            tokensOut += u.completion;
            opts?.onUsage?.(u);
          },
        }),
    };

    try {
      const contractPaths = ['types/contracts.d.ts', 'src/contracts.d.ts', 'src/config.js', 'src/state.js'].filter((p) =>
        workerVfs.has(p),
      );
      const subPrompt = [
        `Implement your assigned subsystem: **${sub.role}** — ${sub.summary}`,
        `Owned files (write ONLY these): ${sub.ownedFiles.join(', ')} (plus optional notes in ${notePath}).`,
        checklist.length > 0 ? `Assigned checklist requirements:\n${JSON.stringify(checklist, null, 2)}` : '',
        `Read .agent/spec.md${contractPaths.length > 0 ? ` and shared contract files (${contractPaths.join(', ')})` : ''} FIRST using read_file so all class properties, method signatures, and CFG keys match across modules.`,
        `Creator brief excerpt:\n${input.prompt.slice(0, 6000)}`,
      ].filter(Boolean).join('\n\n');

      const out = await runReactWorkspaceAgent({
        prompt: subPrompt,
        spec: input.spec,
        design: input.design,
        vfs: workerVfs,
        provider: metered,
        trace,
        signal,
        stage: 'generating',
        catalogue: input.catalogue,
        allowedFiles,
        subagentRole: sub.role,
        onProgress: input.onProgress,
      });

      const written = [...allowedFiles].filter((f) => workerVfs.has(f) && workerVfs.get(f) !== baseSnapshot[f]);
      trace?.subagentResult({
        subagentId: subId,
        role: sub.role,
        ok: true,
        durationMs: Date.now() - t0,
        tokensIn,
        tokensOut,
        filesWritten: written,
      });
      return { role: sub.role, workerVfs, allowedFiles, summary: out.summary, ok: true as const };
    } catch (err) {
      signal.throwIfAborted();
      trace?.subagentResult({
        subagentId: subId,
        role: sub.role,
        ok: false,
        durationMs: Date.now() - t0,
        filesWritten: [],
        error: err instanceof Error ? err.message : String(err),
      });
      return { role: sub.role, ok: false as const };
    }
  });

  const settled = await Promise.allSettled(tasks);
  const mergedFiles: string[] = [];
  const notes: string[] = [];
  for (const s of settled) {
    if (s.status === 'fulfilled' && s.value.ok) {
      mergedFiles.push(...vfs.mergeFrom(s.value.workerVfs, s.value.allowedFiles, trace, s.value.role));
      if (s.value.summary) notes.push(`[${s.value.role}]: ${s.value.summary.slice(0, 300)}`);
    }
  }
  return { mergedFiles, notes };
}

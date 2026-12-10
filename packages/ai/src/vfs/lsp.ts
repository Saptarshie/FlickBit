import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import type { Trace } from '../trace';
import { normalizeVfsPath, VirtualWorkspace } from './workspace';

export type LspDiagnostic = {
  file: string;
  line: number;
  col: number;
  code: number;
  severity: 'error' | 'warning';
  message: string;
  snippet?: string;
};

export type LspDiagnosticsReport = {
  ok: boolean;
  durationMs: number;
  filesChecked: number;
  errorCount: number;
  warningCount: number;
  diagnostics: LspDiagnostic[];
};

const PLAYLOOP_AMBIENT_PATH = 'types/playloop.d.ts';
const RUNTIME_AMBIENT_PATH = 'types/runtime-globals.d.ts';

export const PLAYLOOP_AMBIENT_DTS = `
declare namespace PlayLoop {
  export const safeArea: { readonly top: number; readonly right: number; readonly bottom: number; readonly left?: number };
  export function ready(): void;
  export function submitScore(score: number): void;
  export function gameOver(payload?: { score?: number }): void;
  export function haptic(kind?: 'light' | 'medium' | 'heavy'): void;
  export function onPause(fn: () => void): void;
  export function onResume(fn: () => void): void;
  export function onRestart(fn: () => void): void;
  export function rng(): number;
  export function playSfx(file: string): void;
  export function loadModel(scene: unknown, file: string): Promise<{ root: unknown; meshes: unknown[]; animationGroups: unknown[] }>;
  export function log(message: string): void;
  export const storage: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
  };
}
interface Window {
  PlayLoop: typeof PlayLoop;
  webkitAudioContext?: typeof AudioContext;
}
declare var PlayLoop: typeof PlayLoop;
`;

function ambientGlobalsForRuntime(runtime?: string): string {
  if (runtime === 'phaser4') {
    return `declare const Phaser: any;\ndeclare namespace Phaser { export type Scene = any; export type Game = any; }\n`;
  }
  if (runtime === 'babylon') {
    return `declare const BABYLON: any;\ndeclare namespace BABYLON { export type Scene = any; export type Engine = any; }\n`;
  }
  return '';
}

const libCache = new Map<string, ts.IScriptSnapshot>();
function loadLibSnapshot(fileName: string): ts.IScriptSnapshot | undefined {
  const cached = libCache.get(fileName);
  if (cached) return cached;
  if (!existsSync(fileName)) return undefined;
  const text = readFileSync(fileName, 'utf8');
  const snap = ts.ScriptSnapshot.fromString(text);
  libCache.set(fileName, snap);
  return snap;
}

const DEFAULT_LIB_PATH = ts.getDefaultLibFilePath({ target: ts.ScriptTarget.ES2022 });
const DEFAULT_LIB_DIR = path.dirname(DEFAULT_LIB_PATH);
const VFS_ROOT = '/__pl_vfs/';

const toAbs = (rel: string) => VFS_ROOT + normalizeVfsPath(rel);
const toRel = (abs: string) => (abs.startsWith(VFS_ROOT) ? abs.slice(VFS_ROOT.length) : abs);

/**
 * In-process TypeScript/JavaScript LanguageService operating directly on a
 * VirtualWorkspace. Uses `allowJs + checkJs` + ambient `playloop.d.ts` so
 * undeclared variables, broken imports, and syntax errors fail in <150ms.
 */
export function createVfsLanguageService(vfs: VirtualWorkspace, runtime?: string) {
  const ambientFiles = new Map<string, string>([
    [PLAYLOOP_AMBIENT_PATH, PLAYLOOP_AMBIENT_DTS],
    ...(runtime === 'phaser4' || runtime === 'babylon'
      ? [[RUNTIME_AMBIENT_PATH, ambientGlobalsForRuntime(runtime)] as const]
      : []),
  ]);

  const scriptFiles = (): string[] => [
    ...[...ambientFiles.keys()].map(toAbs),
    ...vfs
      .listFiles()
      .map((f) => f.path)
      .filter((p) => /\.(?:[cm]?js|[cm]?ts)$/.test(p))
      .map(toAbs),
  ];

  const readAbsText = (fileName: string): string | undefined => {
    if (!fileName.startsWith(VFS_ROOT)) return undefined;
    const rel = toRel(fileName);
    if (ambientFiles.has(rel)) return ambientFiles.get(rel);
    if (vfs.has(rel)) return vfs.get(rel);
    return undefined;
  };

  const options: ts.CompilerOptions = {
    allowJs: true,
    checkJs: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowNonTsExtensions: true,
    strict: false,
    noImplicitAny: false,
    strictFunctionTypes: true,
    strictBindCallApply: true,
    noImplicitThis: true,
    skipLibCheck: true,
  };

  const host: ts.LanguageServiceHost = {
    getScriptFileNames: scriptFiles,
    getScriptVersion: (fileName) => {
      if (!fileName.startsWith(VFS_ROOT)) return '1';
      const rel = toRel(fileName);
      if (ambientFiles.has(rel)) return '1';
      return String(vfs.version(rel));
    },
    getScriptSnapshot: (fileName) => {
      const local = readAbsText(fileName);
      if (local !== undefined) return ts.ScriptSnapshot.fromString(local);
      if (fileName === DEFAULT_LIB_PATH || path.dirname(fileName) === DEFAULT_LIB_DIR) {
        return loadLibSnapshot(fileName);
      }
      const inLibDir = path.join(DEFAULT_LIB_DIR, path.basename(fileName));
      return loadLibSnapshot(inLibDir);
    },
    getCurrentDirectory: () => VFS_ROOT.slice(0, -1),
    getCompilationSettings: () => options,
    getDefaultLibFileName: () => DEFAULT_LIB_PATH,
    fileExists: (fileName) => {
      if (readAbsText(fileName) !== undefined) return true;
      return existsSync(fileName) || existsSync(path.join(DEFAULT_LIB_DIR, path.basename(fileName)));
    },
    readFile: (fileName) => {
      const local = readAbsText(fileName);
      if (local !== undefined) return local;
      if (existsSync(fileName)) return readFileSync(fileName, 'utf8');
      const libCandidate = path.join(DEFAULT_LIB_DIR, path.basename(fileName));
      return existsSync(libCandidate) ? readFileSync(libCandidate, 'utf8') : undefined;
    },
  };

  const service = ts.createLanguageService(host, ts.createDocumentRegistry());

  const BUILTIN_AMBIENT_SET = new Set([PLAYLOOP_AMBIENT_PATH, RUNTIME_AMBIENT_PATH]);

  const checkCallableArithmetic = (sf: ts.SourceFile, checker: ts.TypeChecker, lines: string[]): LspDiagnostic[] => {
    const hits: LspDiagnostic[] = [];
    const rel = toRel(sf.fileName);
    const isCallableNotPrimitive = (expr: ts.Expression): boolean => {
      const t = checker.getTypeAtLocation(expr);
      if ((t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return false;
      return t.getCallSignatures().length > 0;
    };
    const record = (node: ts.Node, message: string) => {
      const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      hits.push({
        file: rel,
        line: pos.line + 1,
        col: pos.character + 1,
        code: 99001,
        severity: 'error',
        message,
        snippet: lines[pos.line]?.trim().slice(0, 140),
      });
    };
    const NUMERIC_BINARY_OPS = new Set([
      ts.SyntaxKind.AsteriskToken,
      ts.SyntaxKind.SlashToken,
      ts.SyntaxKind.PercentToken,
      ts.SyntaxKind.MinusToken,
      ts.SyntaxKind.AsteriskAsteriskToken,
      ts.SyntaxKind.LessThanToken,
      ts.SyntaxKind.LessThanEqualsToken,
      ts.SyntaxKind.GreaterThanToken,
      ts.SyntaxKind.GreaterThanEqualsToken,
      ts.SyntaxKind.MinusEqualsToken,
      ts.SyntaxKind.AsteriskEqualsToken,
      ts.SyntaxKind.SlashEqualsToken,
    ]);
    const visit = (node: ts.Node) => {
      if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken.kind;
        if (NUMERIC_BINARY_OPS.has(op)) {
          if (isCallableNotPrimitive(node.left)) {
            record(node.left, `Function/method "${node.left.getText(sf)}" used as a numeric operand without calling it ('()').`);
          }
          if (isCallableNotPrimitive(node.right)) {
            record(node.right, `Function/method "${node.right.getText(sf)}" used as a numeric operand without calling it ('()').`);
          }
        } else if (op === ts.SyntaxKind.PlusToken || op === ts.SyntaxKind.PlusEqualsToken) {
          const leftNum = (checker.getTypeAtLocation(node.left).flags & ts.TypeFlags.NumberLike) !== 0;
          const rightNum = (checker.getTypeAtLocation(node.right).flags & ts.TypeFlags.NumberLike) !== 0;
          if (leftNum && isCallableNotPrimitive(node.right)) {
            record(node.right, `Function/method "${node.right.getText(sf)}" added to number without calling it ('()').`);
          } else if (rightNum && isCallableNotPrimitive(node.left)) {
            record(node.left, `Function/method "${node.left.getText(sf)}" added to number without calling it ('()').`);
          }
        }
      } else if (ts.isPrefixUnaryExpression(node) && (node.operator === ts.SyntaxKind.MinusToken || node.operator === ts.SyntaxKind.PlusToken)) {
        if (isCallableNotPrimitive(node.operand)) {
          record(node.operand, `Function/method "${node.operand.getText(sf)}" used with unary +/- without calling it ('()').`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    return hits;
  };

  const diagnostics = (targetPath?: string, trace?: Trace): LspDiagnosticsReport => {
    const started = Date.now();
    const candidates = targetPath
      ? [toAbs(targetPath)]
      : scriptFiles().filter((f) => !BUILTIN_AMBIENT_SET.has(toRel(f)));

    const program = service.getProgram();
    const checker = program?.getTypeChecker();
    const all: LspDiagnostic[] = [];
    const JSDOC_COMMENT_NOISE = new Set([8024, 8026, 8032]);
    for (const abs of candidates) {
      const text = readAbsText(abs);
      if (text === undefined) continue;
      const lines = text.split('\n');
      const sf = program?.getSourceFile(abs);
      const rawDiags = [...service.getSyntacticDiagnostics(abs), ...service.getSemanticDiagnostics(abs)];
      for (const d of rawDiags) {
        if (d.category === ts.DiagnosticCategory.Suggestion || d.category === ts.DiagnosticCategory.Message) continue;
        const pos = sf && d.start !== undefined ? sf.getLineAndCharacterOfPosition(d.start) : { line: 0, character: 0 };
        all.push({
          file: toRel(abs),
          line: pos.line + 1,
          col: pos.character + 1,
          code: d.code,
          severity: !JSDOC_COMMENT_NOISE.has(d.code) && d.category === ts.DiagnosticCategory.Error ? 'error' : 'warning',
          message: ts.flattenDiagnosticMessageText(d.messageText, ' '),
          snippet: lines[pos.line]?.trim().slice(0, 140),
        });
      }
      if (sf && checker && !toRel(abs).endsWith('.d.ts')) {
        all.push(...checkCallableArithmetic(sf, checker, lines));
      }
    }

    const errorCount = all.filter((d) => d.severity === 'error').length;
    const warningCount = all.filter((d) => d.severity === 'warning').length;
    const durationMs = Date.now() - started;
    trace?.lspDiagnostics({
      durationMs,
      filesChecked: candidates.length,
      errorCount,
      warningCount,
      diagnostics: all.map(({ snippet: _s, ...rest }) => rest),
    });
    return { ok: errorCount === 0, durationMs, filesChecked: candidates.length, errorCount, warningCount, diagnostics: all };
  };

  const symbols = (relPath: string): Array<{ name: string; kind: string; startLine: number; endLine: number; parent?: string }> => {
    const abs = toAbs(relPath);
    const tree = service.getNavigationTree(abs);
    const sf = service.getProgram()?.getSourceFile(abs);
    if (!sf) return [];
    const out: Array<{ name: string; kind: string; startLine: number; endLine: number; parent?: string }> = [];
    const walk = (node: ts.NavigationTree, parentName?: string) => {
      let currentName = parentName;
      if (
        node.kind !== ts.ScriptElementKind.scriptElement &&
        node.kind !== ts.ScriptElementKind.moduleElement &&
        node.spans[0]
      ) {
        const span = node.spans[0];
        const s = sf.getLineAndCharacterOfPosition(span.start).line + 1;
        const e = sf.getLineAndCharacterOfPosition(span.start + span.length).line + 1;
        const cleanName = node.text.trim();
        if (cleanName && cleanName !== '<function>' && cleanName !== '<class>') {
          out.push({ name: cleanName, kind: node.kind, startLine: s, endLine: e, ...(parentName ? { parent: parentName } : {}) });
          currentName = parentName ? `${parentName}.${cleanName}` : cleanName;
        }
      }
      for (const child of node.childItems ?? []) walk(child, currentName);
    };
    walk(tree);
    return out;
  };

  const findSymbol = (relPath: string, query: string): { name: string; kind: string; startLine: number; endLine: number } | null => {
    const trimmed = query.trim();
    if (!trimmed) return null;
    const all = symbols(relPath);
    const exactScoped = all.find((s) => (s.parent ? `${s.parent}.${s.name}` : s.name) === trimmed);
    if (exactScoped) return exactScoped;
    const exactName = all.find((s) => s.name === trimmed);
    if (exactName) return exactName;
    const lower = trimmed.toLowerCase();
    return all.find((s) => (s.parent ? `${s.parent}.${s.name}` : s.name).toLowerCase() === lower || s.name.toLowerCase() === lower) ?? null;
  };

  const offsetAt = (relPath: string, line: number, column: number): { abs: string; offset: number } | null => {
    const abs = toAbs(relPath);
    const sf = service.getProgram()?.getSourceFile(abs);
    if (!sf) return null;
    try {
      const offset = sf.getPositionOfLineAndCharacter(Math.max(0, line - 1), Math.max(0, column - 1));
      return { abs, offset };
    } catch {
      return null;
    }
  };

  const definition = (relPath: string, line: number, column: number): Array<{ file: string; line: number; col: number }> => {
    const loc = offsetAt(relPath, line, column);
    if (!loc) return [];
    const defs = service.getDefinitionAtPosition(loc.abs, loc.offset) ?? [];
    const program = service.getProgram();
    return defs.flatMap((d) => {
      const sf = program?.getSourceFile(d.fileName);
      if (!sf || !d.fileName.startsWith(VFS_ROOT)) return [];
      const lc = sf.getLineAndCharacterOfPosition(d.textSpan.start);
      return [{ file: toRel(d.fileName), line: lc.line + 1, col: lc.character + 1 }];
    });
  };

  const references = (relPath: string, line: number, column: number): Array<{ file: string; line: number; col: number }> => {
    const loc = offsetAt(relPath, line, column);
    if (!loc) return [];
    const refs = service.getReferencesAtPosition(loc.abs, loc.offset) ?? [];
    const program = service.getProgram();
    return refs.flatMap((r) => {
      const sf = program?.getSourceFile(r.fileName);
      if (!sf || !r.fileName.startsWith(VFS_ROOT)) return [];
      const lc = sf.getLineAndCharacterOfPosition(r.textSpan.start);
      return [{ file: toRel(r.fileName), line: lc.line + 1, col: lc.character + 1 }];
    });
  };

  return { diagnostics, symbols, findSymbol, definition, references, dispose: () => service.dispose() };
}

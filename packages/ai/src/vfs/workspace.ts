import { createHash } from 'node:crypto';
import type { Trace } from '../trace';

export type ChecklistStatus = 'pending' | 'implemented' | 'verified' | 'failed';

export type ChecklistItem = {
  id: string;
  requirement: string;
  targetModule?: string;
  status: ChecklistStatus;
  evidence?: string;
};

export type VfsWriteErrorCode = 'invalid_path' | 'scope_violation' | 'not_found' | 'patch_mismatch' | 'patch_ambiguous';

export class VfsError extends Error {
  readonly code: VfsWriteErrorCode;
  constructor(code: VfsWriteErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const shaShort = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

/** Normalize an optional directory prefix, treating `.` / `./` / `/` as workspace root (`''`). */
function normalizeRootPrefix(prefix?: string): string {
  if (!prefix) return '';
  const trimmed = prefix.trim();
  if (!trimmed || /^(?:\.|\/|\.\/|\\)+$/.test(trimmed)) return '';
  return normalizeVfsPath(trimmed);
}

export type PatchHunk = {
  before?: string;
  after?: string;
  startLine?: number;
  endLine?: number;
  content?: string;
};

export type SearchMatch = {
  path: string;
  line: number;
  text: string;
  contextBefore?: Array<{ line: number; text: string }>;
  contextAfter?: Array<{ line: number; text: string }>;
};

/** Normalize a virtual workspace path and reject traversals or absolute paths. */
export function normalizeVfsPath(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!cleaned || cleaned.startsWith('/') || /^[a-zA-Z]:/.test(cleaned)) {
    throw new VfsError('invalid_path', `Invalid virtual file path: ${rawPath}`);
  }
  const parts: string[] = [];
  for (const part of cleaned.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') throw new VfsError('invalid_path', `Path traversal not allowed: ${rawPath}`);
    parts.push(part);
  }
  if (parts.length === 0) throw new VfsError('invalid_path', `Empty virtual file path: ${rawPath}`);
  return parts.join('/');
}

/**
 * In-memory modular workspace persisted per Studio build/thread.
 * Supports disjoint subagent write locks, bounded line-numbered reads,
 * exact surgical patching, and structured `.agent/*` memory modules.
 */
export class VirtualWorkspace {
  private readonly files = new Map<string, string>();
  private readonly versions = new Map<string, number>();

  constructor(initial: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(initial)) {
      const path = normalizeVfsPath(k);
      this.files.set(path, v);
      this.versions.set(path, 1);
    }
  }

  has(rawPath: string): boolean {
    try {
      return this.files.has(normalizeVfsPath(rawPath));
    } catch {
      return false;
    }
  }

  get(rawPath: string): string | undefined {
    return this.files.get(normalizeVfsPath(rawPath));
  }

  version(rawPath: string): number {
    return this.versions.get(normalizeVfsPath(rawPath)) ?? 0;
  }

  listFiles(prefix?: string): Array<{ path: string; bytes: number; lines: number }> {
    const normPrefix = normalizeRootPrefix(prefix);
    const out: Array<{ path: string; bytes: number; lines: number }> = [];
    for (const [path, text] of this.files.entries()) {
      if (normPrefix && path !== normPrefix && !path.startsWith(`${normPrefix}/`)) continue;
      out.push({
        path,
        bytes: Buffer.byteLength(text, 'utf8'),
        lines: text.length === 0 ? 0 : text.split('\n').length,
      });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  /** Render an indented directory tree of VFS files with line counts and byte sizes. */
  treeFiles(prefix?: string): string {
    const files = this.listFiles(prefix);
    if (files.length === 0) return '(empty workspace)';
    type TreeNode = { dirs: Map<string, TreeNode>; files: Array<{ name: string; bytes: number; lines: number }> };
    const mkNode = (): TreeNode => ({ dirs: new Map(), files: [] });
    const root = mkNode();
    for (const f of files) {
      const parts = f.path.split('/');
      let cur = root;
      for (let i = 0; i < parts.length - 1; i += 1) {
        const d = parts[i]!;
        if (!cur.dirs.has(d)) cur.dirs.set(d, mkNode());
        cur = cur.dirs.get(d)!;
      }
      cur.files.push({ name: parts.at(-1)!, bytes: f.bytes, lines: f.lines });
    }
    const lines: string[] = [];
    const render = (node: TreeNode, indent: string) => {
      for (const [dirName, child] of [...node.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        lines.push(`${indent}${dirName}/`);
        render(child, `${indent}  `);
      }
      for (const f of node.files) {
        lines.push(`${indent}${f.name} (${f.lines}L, ${f.bytes}B)`);
      }
    };
    render(root, '');
    return lines.join('\n');
  }

  readFile(rawPath: string, startLine = 1, endLine?: number): { path: string; totalLines: number; content: string } {
    const path = normalizeVfsPath(rawPath);
    const text = this.files.get(path);
    if (text === undefined) throw new VfsError('not_found', `Virtual file not found: ${path}`);
    const lines = text.split('\n');
    const start = Math.max(1, startLine);
    const end = Math.min(lines.length, endLine ?? Math.min(lines.length, start + 249));
    const slice = lines.slice(start - 1, end).map((line, i) => `${start + i}: ${line}`).join('\n');
    return { path, totalLines: lines.length, content: slice };
  }

  writeFile(
    rawPath: string,
    content: string,
    opts: { allowedFiles?: ReadonlySet<string>; trace?: Trace; note?: string } = {},
  ): { path: string; bytes: number; lines: number } {
    const path = normalizeVfsPath(rawPath);
    if (opts.allowedFiles && !opts.allowedFiles.has(path)) {
      throw new VfsError('scope_violation', `Write denied outside assigned subagent scope: ${path}`);
    }
    const prev = this.files.get(path);
    const bytesBefore = prev === undefined ? 0 : Buffer.byteLength(prev, 'utf8');
    const bytesAfter = Buffer.byteLength(content, 'utf8');
    const linesBefore = prev === undefined || prev.length === 0 ? 0 : prev.split('\n').length;
    const linesAfter = content.length === 0 ? 0 : content.split('\n').length;
    this.files.set(path, content);
    this.versions.set(path, (this.versions.get(path) ?? 0) + 1);
    opts.trace?.vfsMutation({
      path,
      op: 'write',
      bytesBefore,
      bytesAfter,
      linesBefore,
      linesAfter,
      ...(prev !== undefined ? { shaBefore: shaShort(prev) } : {}),
      shaAfter: shaShort(content),
      ...(opts.note ? { note: opts.note } : {}),
    });
    return { path, bytes: bytesAfter, lines: linesAfter };
  }

  patchFile(
    rawPath: string,
    before: string,
    after: string,
    opts: { allowedFiles?: ReadonlySet<string>; trace?: Trace; note?: string } = {},
  ): { path: string; bytes: number; lines: number } {
    const path = normalizeVfsPath(rawPath);
    if (opts.allowedFiles && !opts.allowedFiles.has(path)) {
      throw new VfsError('scope_violation', `Patch denied outside assigned subagent scope: ${path}`);
    }
    const prev = this.files.get(path);
    if (prev === undefined) throw new VfsError('not_found', `Virtual file not found: ${path}`);
    if (!before) throw new VfsError('patch_mismatch', `Patch "before" string must not be empty (${path})`);
    const first = prev.indexOf(before);
    if (first < 0) throw new VfsError('patch_mismatch', `Target excerpt not found in ${path}`);
    if (prev.indexOf(before, first + 1) >= 0) {
      throw new VfsError('patch_ambiguous', `Target excerpt matched multiple times in ${path}; include more surrounding context`);
    }
    const next = prev.slice(0, first) + after + prev.slice(first + before.length);
    this.files.set(path, next);
    this.versions.set(path, (this.versions.get(path) ?? 0) + 1);
    opts.trace?.vfsMutation({
      path,
      op: 'patch',
      bytesBefore: Buffer.byteLength(prev, 'utf8'),
      bytesAfter: Buffer.byteLength(next, 'utf8'),
      linesBefore: prev.length === 0 ? 0 : prev.split('\n').length,
      linesAfter: next.length === 0 ? 0 : next.split('\n').length,
      shaBefore: shaShort(prev),
      shaAfter: shaShort(next),
      ...(opts.note ? { note: opts.note } : {}),
    });
    return { path, bytes: Buffer.byteLength(next, 'utf8'), lines: next.split('\n').length };
  }

  /**
   * Apply multiple exact-string (`before`/`after`) and/or 1-based line-range
   * (`startLine`/`endLine`/`content`) hunks atomically against the original file text.
   */
  patchMulti(
    rawPath: string,
    hunks: PatchHunk[],
    opts: { allowedFiles?: ReadonlySet<string>; trace?: Trace; note?: string } = {},
  ): { path: string; bytes: number; lines: number; hunksApplied: number } {
    const path = normalizeVfsPath(rawPath);
    if (opts.allowedFiles && !opts.allowedFiles.has(path)) {
      throw new VfsError('scope_violation', `Patch denied outside assigned subagent scope: ${path}`);
    }
    const prev = this.files.get(path);
    if (prev === undefined) throw new VfsError('not_found', `Virtual file not found: ${path}`);
    if (!Array.isArray(hunks) || hunks.length === 0) {
      throw new VfsError('patch_mismatch', `At least one edit hunk is required (${path})`);
    }

    const lines = prev.split('\n');
    const lineStarts: number[] = [];
    let offset = 0;
    for (const line of lines) {
      lineStarts.push(offset);
      offset += line.length + 1;
    }

    type ResolvedSpan = { start: number; end: number; replacement: string };
    const resolved: ResolvedSpan[] = [];
    for (const hunk of hunks) {
      const startNum = hunk.startLine !== undefined ? Number(hunk.startLine) : NaN;
      const endNum = hunk.endLine !== undefined ? Number(hunk.endLine) : startNum;
      if (typeof hunk.before === 'string' && hunk.before.length > 0) {
        const first = prev.indexOf(hunk.before);
        if (first < 0) throw new VfsError('patch_mismatch', `Target excerpt not found in ${path}`);
        if (prev.indexOf(hunk.before, first + 1) >= 0) {
          throw new VfsError('patch_ambiguous', `Target excerpt matched multiple times in ${path}; include more surrounding context`);
        }
        resolved.push({ start: first, end: first + hunk.before.length, replacement: hunk.after ?? '' });
      } else if (Number.isFinite(startNum)) {
        const sLine = Math.trunc(startNum);
        const eLine = Math.trunc(Number.isFinite(endNum) ? endNum : startNum);
        if (sLine < 1 || eLine < sLine || eLine > lines.length) {
          throw new VfsError('patch_mismatch', `Line range ${sLine}-${eLine} out of bounds for ${path} (${lines.length} lines)`);
        }
        const start = lineStarts[sLine - 1]!;
        const end = lineStarts[eLine - 1]! + lines[eLine - 1]!.length;
        const replacement = String(hunk.content ?? '').replace(/\n$/, '');
        resolved.push({ start, end, replacement });
      } else if (typeof hunk.before === 'string' && hunk.before.length === 0) {
        throw new VfsError('patch_mismatch', `Patch "before" string must not be empty (${path})`);
      } else {
        throw new VfsError('patch_mismatch', `Each edit hunk needs either { before, after } or { startLine, endLine, content } (${path})`);
      }
    }

    resolved.sort((a, b) => a.start - b.start);
    for (let i = 1; i < resolved.length; i += 1) {
      if (resolved[i]!.start < resolved[i - 1]!.end) {
        throw new VfsError('patch_ambiguous', `Overlapping edit hunks in ${path}; combine them or keep ranges disjoint`);
      }
    }

    let next = prev;
    for (let i = resolved.length - 1; i >= 0; i -= 1) {
      const span = resolved[i]!;
      next = next.slice(0, span.start) + span.replacement + next.slice(span.end);
    }

    this.files.set(path, next);
    this.versions.set(path, (this.versions.get(path) ?? 0) + 1);
    opts.trace?.vfsMutation({
      path,
      op: 'patch',
      bytesBefore: Buffer.byteLength(prev, 'utf8'),
      bytesAfter: Buffer.byteLength(next, 'utf8'),
      linesBefore: prev.length === 0 ? 0 : prev.split('\n').length,
      linesAfter: next.length === 0 ? 0 : next.split('\n').length,
      shaBefore: shaShort(prev),
      shaAfter: shaShort(next),
      ...(opts.note ? { note: opts.note } : {}),
    });
    return { path, bytes: Buffer.byteLength(next, 'utf8'), lines: next.split('\n').length, hunksApplied: resolved.length };
  }

  deleteFile(rawPath: string, opts: { allowedFiles?: ReadonlySet<string>; trace?: Trace } = {}): boolean {
    const path = normalizeVfsPath(rawPath);
    if (opts.allowedFiles && !opts.allowedFiles.has(path)) {
      throw new VfsError('scope_violation', `Delete denied outside assigned subagent scope: ${path}`);
    }
    const prev = this.files.get(path);
    if (prev === undefined) return false;
    this.files.delete(path);
    this.versions.set(path, (this.versions.get(path) ?? 0) + 1);
    opts.trace?.vfsMutation({
      path,
      op: 'delete',
      bytesBefore: Buffer.byteLength(prev, 'utf8'),
      bytesAfter: 0,
      linesBefore: prev.length === 0 ? 0 : prev.split('\n').length,
      linesAfter: 0,
      shaBefore: shaShort(prev),
    });
    return true;
  }

  searchFiles(
    pattern: string,
    prefixOrOpts?: string | { prefix?: string; path?: string; caseSensitive?: boolean; literal?: boolean; contextLines?: number; maxHits?: number },
    maxHits = 50,
  ): SearchMatch[] {
    const opts = typeof prefixOrOpts === 'string' ? { prefix: prefixOrOpts, maxHits } : (prefixOrOpts ?? {});
    const limit = Math.max(1, Math.min(200, opts.maxHits ?? maxHits));
    const ctxLines = Math.max(0, Math.min(5, Math.trunc(opts.contextLines ?? 0)));
    const flags = opts.caseSensitive ? '' : 'i';
    const buildRaw = opts.literal ? pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : pattern;
    let re: RegExp;
    try {
      re = new RegExp(buildRaw, flags);
    } catch {
      re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
    }

    const fileEntries = opts.path
      ? (() => {
          const norm = normalizeVfsPath(opts.path);
          return this.files.has(norm) ? [{ path: norm }] : [];
        })()
      : this.listFiles(opts.prefix);

    const hits: SearchMatch[] = [];
    for (const { path } of fileEntries) {
      const content = this.files.get(path) ?? '';
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        if (re.test(lines[i]!)) {
          const hit: SearchMatch = { path, line: i + 1, text: lines[i]!.slice(0, 200) };
          if (ctxLines > 0) {
            hit.contextBefore = lines
              .slice(Math.max(0, i - ctxLines), i)
              .map((t, idx) => ({ line: Math.max(0, i - ctxLines) + idx + 1, text: t.slice(0, 200) }));
            hit.contextAfter = lines
              .slice(i + 1, Math.min(lines.length, i + 1 + ctxLines))
              .map((t, idx) => ({ line: i + 2 + idx, text: t.slice(0, 200) }));
          }
          hits.push(hit);
          if (hits.length >= limit) return hits;
        }
      }
    }
    return hits;
  }

  /** Read `.agent/checklist.json` safely, returning [] if absent or malformed. */
  readChecklist(): ChecklistItem[] {
    const raw = this.files.get('.agent/checklist.json');
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item): item is ChecklistItem =>
        Boolean(item) && typeof (item as ChecklistItem).id === 'string' && typeof (item as ChecklistItem).requirement === 'string',
      );
    } catch {
      return [];
    }
  }

  writeChecklist(items: ChecklistItem[], opts: { trace?: Trace } = {}): void {
    this.writeFile('.agent/checklist.json', JSON.stringify(items, null, 2), opts);
  }

  updateChecklistItem(
    id: string,
    patch: Partial<Pick<ChecklistItem, 'status' | 'evidence' | 'targetModule'>>,
    by: 'elephant' | 'goldfish' | 'system',
    trace?: Trace,
  ): ChecklistItem {
    const items = this.readChecklist();
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) throw new VfsError('not_found', `Checklist item not found: ${id}`);
    const prev = items[index]!;
    const next: ChecklistItem = {
      ...prev,
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.evidence !== undefined ? { evidence: patch.evidence } : {}),
      ...(patch.targetModule !== undefined ? { targetModule: patch.targetModule } : {}),
    };
    items[index] = next;
    this.writeChecklist(items);
    if (patch.status !== undefined && patch.status !== prev.status) {
      trace?.checklistUpdate({
        id,
        fromStatus: prev.status,
        toStatus: next.status,
        targetModule: next.targetModule,
        evidence: next.evidence,
        by,
      });
    }
    return next;
  }

  /** Apply validated writes from a disjoint subagent back into this workspace. */
  mergeFrom(other: VirtualWorkspace, allowedPaths: Iterable<string>, trace?: Trace, role?: string): string[] {
    const updated: string[] = [];
    for (const rawPath of allowedPaths) {
      const path = normalizeVfsPath(rawPath);
      const next = other.get(path);
      if (next !== undefined && next !== this.files.get(path)) {
        this.writeFile(path, next, { trace, note: role ? `merged from ${role}` : 'merged from subagent' });
        updated.push(path);
      }
    }
    return updated;
  }

  totalBytes(): number {
    let total = 0;
    for (const text of this.files.values()) total += Buffer.byteLength(text, 'utf8');
    return total;
  }

  toSnapshot(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const { path } of this.listFiles()) out[path] = this.files.get(path)!;
    return out;
  }

  static fromSnapshot(snapshot: Record<string, string>): VirtualWorkspace {
    return new VirtualWorkspace(snapshot);
  }
}

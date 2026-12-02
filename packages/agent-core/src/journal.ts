/**
 * The operation journal and project checkpoints.
 *
 * A browser tab is not a process. It gets frozen, discarded, reloaded by a phone that
 * ran out of memory, or closed by a creator who walked away mid-turn. Every mutation
 * therefore writes an intent *before* it happens and an outcome after, and the pair is
 * what makes "resume" honest: on load, anything still marked `started` is uncertain, so
 * the controller re-reads that path and reconciles instead of re-running a write it
 * cannot prove did not already land.
 *
 * Checkpoints are separate from the journal on purpose. The journal is narrative (what
 * was attempted); a checkpoint is state (which revision of which files, with which
 * hashes, is known good).
 */

export type OperationKind =
  | 'read'
  | 'write'
  | 'patch'
  | 'build'
  | 'preview'
  | 'test'
  | 'publish';

export type OperationRecord = {
  id: string;
  kind: OperationKind;
  /** File the operation touched, when it touched one. */
  path?: string;
  status: 'started' | 'finished' | 'failed';
  startedAt: number;
  finishedAt?: number;
  detail?: Record<string, unknown>;
  error?: string;
};

export type CheckpointFile = { path: string; hash: string; bytes?: number };

export type CheckpointRecord = {
  id: string;
  /** Monotonic project revision; a patch against rev N is only valid at rev N. */
  rev: number;
  at: number;
  label: string;
  files: CheckpointFile[];
  operationId?: string;
};

export interface JournalStore {
  append(record: OperationRecord): Promise<void>;
  update(id: string, patch: Partial<OperationRecord>): Promise<void>;
  list(limit?: number): Promise<OperationRecord[]>;
  /** Operations that were started and never finished. */
  uncertain(): Promise<OperationRecord[]>;
  saveCheckpoint(checkpoint: CheckpointRecord): Promise<void>;
  latestCheckpoint(): Promise<CheckpointRecord | null>;
  listCheckpoints(limit?: number): Promise<CheckpointRecord[]>;
}

/** Deterministic ids without a uuid dependency (crypto.randomUUID is not everywhere). */
export function newId(prefix = 'op'): string {
  const rand = globalThis.crypto?.getRandomValues?.(new Uint32Array(2)) ?? new Uint32Array([Date.now() & 0xffffffff, Math.random() * 0xffffffff]);
  return `${prefix}_${Date.now().toString(36)}_${Array.from(rand).map((n) => n.toString(36)).join('')}`;
}

export class MemoryJournal implements JournalStore {
  private ops: OperationRecord[] = [];
  private checkpoints: CheckpointRecord[] = [];

  async append(record: OperationRecord): Promise<void> {
    this.ops.push({ ...record });
  }

  async update(id: string, patch: Partial<OperationRecord>): Promise<void> {
    const at = this.ops.findIndex((op) => op.id === id);
    if (at === -1) return;
    this.ops[at] = { ...this.ops[at], ...patch } as OperationRecord;
  }

  async list(limit = 200): Promise<OperationRecord[]> {
    return this.ops.slice(-limit);
  }

  async uncertain(): Promise<OperationRecord[]> {
    return this.ops.filter((op) => op.status === 'started');
  }

  async saveCheckpoint(checkpoint: CheckpointRecord): Promise<void> {
    this.checkpoints.push({ ...checkpoint, files: checkpoint.files.map((f) => ({ ...f })) });
  }

  async latestCheckpoint(): Promise<CheckpointRecord | null> {
    // By revision, not by insertion order: a repair can save an older revision late.
    return [...this.checkpoints].sort((a, b) => b.rev - a.rev)[0] ?? null;
  }

  async listCheckpoints(limit = 50): Promise<CheckpointRecord[]> {
    return this.checkpoints.slice(-limit);
  }
}

/**
 * IndexedDB journal. Two stores, one connection, upgrades handled once.
 *
 * Deliberately not OPFS: metadata needs indexed queries (latest checkpoint, unfinished
 * operations) and OPFS has none. Files live in OPFS; the story about them lives here.
 */
export class IdbJournal implements JournalStore {
  private db: Promise<IDBDatabase> | null = null;

  constructor(private readonly name = 'flickbit-agent') {}

  private open(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    this.db = new Promise((resolve, reject) => {
      const request = indexedDB.open(this.name, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('operations')) db.createObjectStore('operations', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('checkpoints')) {
          const store = db.createObjectStore('checkpoints', { keyPath: 'id' });
          store.createIndex('rev', 'rev');
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('indexedDB open failed'));
    });
    return this.db;
  }

  private async tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(store, mode);
      const request = run(transaction.objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('indexedDB request failed'));
    });
  }

  async append(record: OperationRecord): Promise<void> {
    await this.tx('operations', 'readwrite', (s) => s.put(record) as IDBRequest<IDBValidKey>);
  }

  async update(id: string, patch: Partial<OperationRecord>): Promise<void> {
    const current = await this.tx<OperationRecord | undefined>('operations', 'readonly', (s) => s.get(id) as IDBRequest<OperationRecord | undefined>);
    if (!current) return;
    await this.append({ ...current, ...patch } as OperationRecord);
  }

  async list(limit = 200): Promise<OperationRecord[]> {
    const all = await this.tx<OperationRecord[]>('operations', 'readonly', (s) => s.getAll() as IDBRequest<OperationRecord[]>);
    return all.sort((a, b) => a.startedAt - b.startedAt).slice(-limit);
  }

  async uncertain(): Promise<OperationRecord[]> {
    return (await this.list(1000)).filter((op) => op.status === 'started');
  }

  async saveCheckpoint(checkpoint: CheckpointRecord): Promise<void> {
    await this.tx('checkpoints', 'readwrite', (s) => s.put(checkpoint) as IDBRequest<IDBValidKey>);
  }

  async latestCheckpoint(): Promise<CheckpointRecord | null> {
    const all = await this.tx<CheckpointRecord[]>('checkpoints', 'readonly', (s) => s.getAll() as IDBRequest<CheckpointRecord[]>);
    return all.sort((a, b) => b.rev - a.rev)[0] ?? null;
  }

  async listCheckpoints(limit = 50): Promise<CheckpointRecord[]> {
    const all = await this.tx<CheckpointRecord[]>('checkpoints', 'readonly', (s) => s.getAll() as IDBRequest<CheckpointRecord[]>);
    return all.sort((a, b) => a.rev - b.rev).slice(-limit);
  }
}

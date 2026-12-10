export * from './protocol';
export * from './host';
export * from './shim-source';
export * from './runtimes';

// Internal worker gets its own deadline; Studio leaves time for its response.
export const PLAYTEST_WORKER_BUDGET_MS = 180_000;

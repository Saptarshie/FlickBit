import type { AiProvider, GenerationOptions } from './types';

export const DEFAULT_BUILD_BUDGET_MS = 7_200_000;

export function withSignal<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(run).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export function buildBudget(options: GenerationOptions, provider: AiProvider, stage: () => string) {
  const deadline = new AbortController();
  const ms = options.timeBudgetMs ?? DEFAULT_BUILD_BUDGET_MS;
  const timer = setTimeout(() => deadline.abort(new Error(`Build time budget exceeded (${Math.ceil(ms / 1000)}s) during ${stage()}. Try again or reduce the scope.`)), ms);
  const signal = options.signal ? AbortSignal.any([deadline.signal, options.signal]) : deadline.signal;
  const boundedProvider: AiProvider = {
    generateText(prompt, opts) {
      const currentStage = stage();
      // const limit = currentStage === 'generating' ? 170_000 : currentStage === 'repairing' ? 70_000 : 45_000;
      const limit = 900_000;
      const deadline = new AbortController();
      const timeout = setTimeout(() => deadline.abort(new Error(`The model timed out during ${currentStage} after ${limit / 1000}s.`)), limit);
      const callSignal = AbortSignal.any([signal, deadline.signal, ...(opts?.signal ? [opts.signal] : [])]);
      return withSignal(callSignal, () => provider.generateText(prompt, { ...opts, stage: opts?.stage ?? currentStage, signal: callSignal }))
        .finally(() => clearTimeout(timeout));
    },
    ...(provider.generateChat
      ? {
          generateChat(messages, opts) {
            const currentStage = stage();
            const limit = 900_000;
            const deadline = new AbortController();
            const timeout = setTimeout(() => deadline.abort(new Error(`The model timed out during ${currentStage} after ${limit / 1000}s.`)), limit);
            const callSignal = AbortSignal.any([signal, deadline.signal, ...(opts?.signal ? [opts.signal] : [])]);
            return withSignal(callSignal, () => provider.generateChat!(messages, { ...opts, stage: opts?.stage ?? currentStage, signal: callSignal }))
              .finally(() => clearTimeout(timeout));
          },
        }
      : {}),
  };
  return { signal, provider: boundedProvider, dispose: () => clearTimeout(timer) };
}

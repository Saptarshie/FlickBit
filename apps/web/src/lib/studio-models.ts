/**
 * Which models the studio may use.
 *
 * One list, one place: the picker reads it, the API validates against it, and a model id
 * the gateway does not serve never reaches a request. (Both of these were checked against
 * the gateway's own /models — a picker full of ids that 404 is worse than no picker.)
 */
export type StudioModel = {
  id: string;
  label: string;
  blurb: string;
  /** Shown as the default selection. Exactly one entry should set this. */
  isDefault?: boolean;
};

export const STUDIO_MODELS: StudioModel[] = [
  {
    id: 'deepseek/deepseek-v4.1-flash',
    label: 'DeepSeek 4.1 Flash',
    blurb: 'Best code per second. The one that builds whole games.',
    isDefault: true,
  },
  {
    id: 'z-ai/glm-5.3-flash',
    label: 'GLM 5.3 Flash',
    blurb: 'Cheaper, quick to iterate; good for small mechanics.',
  },
];

export function defaultModelId(): string {
  return STUDIO_MODELS.find((m) => m.isDefault)?.id ?? STUDIO_MODELS[0]?.id ?? '';
}

/** Returns the model when it is on the list, null when it is not. */
export function resolveStudioModel(id: string | null | undefined): StudioModel | null {
  if (!id) return null;
  return STUDIO_MODELS.find((m) => m.id === id) ?? null;
}

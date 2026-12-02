import { describe, expect, it } from 'vitest';
import { STUDIO_MODELS, defaultModelId, resolveStudioModel } from '../src/lib/studio-models';

describe('studio model list', () => {
  it('offers exactly the models the gateway serves', () => {
    // Both ids were checked against the gateway's /models; a picker full of 404s is worse
    // than no picker at all.
    expect(STUDIO_MODELS.map((m) => m.id)).toEqual(['deepseek/deepseek-v4.1-flash', 'z-ai/glm-5.3-flash']);
  });

  it('has one default', () => {
    expect(STUDIO_MODELS.filter((m) => m.isDefault)).toHaveLength(1);
    expect(defaultModelId()).toBe('deepseek/deepseek-v4.1-flash');
  });

  it('refuses an id that is not on the list', () => {
    expect(resolveStudioModel('gpt-9-imaginary')).toBeNull();
    expect(resolveStudioModel(null)).toBeNull();
    expect(resolveStudioModel('z-ai/glm-5.3-flash')?.label).toBe('GLM 5.3 Flash');
  });
});

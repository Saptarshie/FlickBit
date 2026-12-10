import { PLANNER_SYSTEM_PROMPT } from './prompts';
import { canonicalRuntimeId } from '@playloop/sdk';
import type { AiProvider, GameSpec } from './types';

const KNOWN_TEMPLATES = [
  'tap-runner',
  'flappy',
  'snake',
  'brick-breaker',
  'match-3',
  'memory',
  'shooter',
  'physics-toss',
] as const;

export async function planGame(
  prompt: string,
  provider: AiProvider,
  preferredTemplateId?: string
): Promise<GameSpec> {
  try {
    const userPrompt = `Create a specification for this game idea:
"${prompt}"
${preferredTemplateId ? `Preferred base archetype: ${preferredTemplateId}` : ''}`;
    const responseText = await provider.generateText(userPrompt, {
      systemPrompt: PLANNER_SYSTEM_PROMPT,
      temperature: 0.7,
      effort: 'low',
      stage: 'spec',
    });

    const cleaned = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    if (typeof parsed?.coreMechanic !== 'string' || !parsed.coreMechanic.trim() ||
        typeof parsed.concept !== 'string' || !parsed.concept.trim()) {
      throw new Error('The planner did not describe a concept and playable mechanic.');
    }
    // The archetype is a code reference only, not a classifier or a substitute for the brief.
    const templateId = preferredTemplateId || (KNOWN_TEMPLATES.includes(parsed.templateId) ? parsed.templateId : 'custom');

    // Phaser is the default: its warm-started cost is paid once per session
    // and it lifts the ceiling on what a generated game can be. The planner may
    // wave it for games where an engine adds nothing (grid puzzles, memory,
    // turn-based, tap-timing), and invalid answers fall back to the default.
    // Ask the registry rather than a hand-written ternary: micro and babylon are
    // explicit choices, `direct-html` is an accepted alias, and a model that invents
    // an engine still falls back to the default. One place decides what exists.
    const runtime = canonicalRuntimeId(String(parsed.runtime ?? '')) ?? 'phaser4';
    const assetMode = parsed.assetMode === 'procedural' ? 'procedural' : 'catalogue';

    return {
      title: String(parsed.title || 'PlayLoop Game'),
      runtime,
      assetMode,
      buildScope: parsed.buildScope === 'small' ? 'small' : 'standard',
      runtimeReason: parsed.runtimeReason ? String(parsed.runtimeReason) : undefined,
      concept: String(parsed.concept || prompt),
      genre: String(parsed.genre || 'arcade'),
      templateId,
      coreMechanic: String(parsed.coreMechanic || 'Tap or drag to interact'),
      controls: String(parsed.controls || 'Tap to play'),
      palette: Array.isArray(parsed.palette) ? parsed.palette.map(String) : ['#6366f1', '#ec4899', '#3b82f6', '#10b981', '#f59e0b'],
      winCondition: parsed.winCondition ? String(parsed.winCondition) : undefined,
      loseCondition: String(parsed.loseCondition || 'Game over on collision'),
      audioNotes: parsed.audioNotes ? String(parsed.audioNotes) : undefined,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown provider failure';
    throw new Error(`Could not create a usable game plan: ${detail}`, { cause: error });
  }
}

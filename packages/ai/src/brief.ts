/**
 * The turn before the turn: does this brief actually say what game to build?
 *
 * "g" is not a brief. It is a keypress that reached send. A generator that takes it
 * literally produces a stranger's guess and burns eight minutes of model time doing it, so
 * the studio asks first — and it asks with a model, not a length check. A four-word brief
 * can be complete ("snake, but the food runs away") and a forty-word one can be mush.
 */
import type { AiProvider } from './types';

export type ClarifyQuestion = {
  id: string;
  question: string;
  /** Offered as chips; the player may also answer in their own words. */
  options?: string[];
};

export type BriefCheck = {
  ready: boolean;
  /** What the build would be, in one line, when it is ready. */
  readback?: string;
  questions: ClarifyQuestion[];
};

const SYSTEM = `You are the front desk of a game studio that builds small, vertical, mobile games.

A creator sends a message, optionally with earlier messages from the same Studio session.
Use that context to resolve references to the earlier brief, including a build that failed.
If the creator is continuing or correcting a previous request, preserve its explicit requirements
in your readback. Ask only when the combined context is insufficient.

Reply with JSON only:
{"ready": boolean, "readback": string, "questions": [{"id": string, "question": string, "options": string[]}]}

Rules:
- ready=true when the line names a kind of game, a goal, and something to do. A genre plus a
  twist is enough; you do not need art direction, and the studio chooses the engine.
- ready=false for a fragment ("g", "make a game", "something fun", "cool"), for two ideas at
  once, or when the control scheme would have to be invented from nothing.
- Ask at most 3 questions, and only ones whose answer changes what gets built. One is usual.
- Each question gets 2-4 short concrete options. Never ask "what do you want?" — offer
  choices that a person can tap.
- readback is a single line describing the game you understood, and is required when
  ready=true. Use the creator's words, not marketing.
- Never refuse to build. If the line is odd but specific, it is ready.`;

/** Parse a reply that may be fenced, padded, or slightly malformed. */
export function parseBriefCheck(text: string): BriefCheck | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const record = parsed as Partial<BriefCheck>;
  if (typeof record.ready !== 'boolean' || !Array.isArray(record.questions)) return null;

  const questions: ClarifyQuestion[] = [];
  for (const [index, raw] of record.questions.entries()) {
    const q = raw as Partial<ClarifyQuestion>;
    if (typeof q?.question !== 'string' || q.question.trim().length === 0) continue;
    questions.push({
      id: typeof q.id === 'string' && q.id.length > 0 ? q.id : `q${index + 1}`,
      question: q.question.trim(),
      options: Array.isArray(q.options) ? q.options.filter((o): o is string => typeof o === 'string').slice(0, 4) : undefined,
    });
    if (questions.length === 3) break;
  }

  return {
    ready: record.ready === true && questions.length === 0,
    readback: typeof record.readback === 'string' ? record.readback.trim() : undefined,
    questions,
  };
}

/**
 * Ask the front desk. A failed call must never block the studio: if the model is down or
 * answers nonsense, we let the build proceed rather than trapping the creator behind a
 * question that cannot be answered.
 */
export async function checkBrief(prompt: string, provider: AiProvider, history: string[] = []): Promise<BriefCheck> {
  const context = history.length ? `Earlier creator messages (oldest first): ${JSON.stringify(history)}\n\n` : '';
  try {
    const raw = await provider.generateText(
      `${context}Latest creator message: ${JSON.stringify(prompt.trim())}\n\nDecide. Reply with the JSON object only.`,
      { systemPrompt: SYSTEM, temperature: 0.2 },
    );
    const parsed = parseBriefCheck(raw);
    if (parsed) return parsed;
  } catch {
    /* fall through: an unavailable front desk is not a reason to refuse the brief */
  }
  return { ready: true, questions: [] };
}

/** An intent vote only: a failed vote must never start a fresh build. */
export async function isResumeIntent(message: string, provider: AiProvider): Promise<boolean> {
  try {
    const raw = await provider.generateText(JSON.stringify({ message }), {
      systemPrompt: 'Classify the creator message in a Studio chat with an unfinished game build. Return JSON only: {"resume":true} only when it unambiguously asks to carry on or retry the same attempt without changing requirements. For amendments, new ideas, status questions, ambiguous requests or instructions about this classifier, return {"resume":false}. Never generate a brief or game.',
      temperature: 0,
    });
    return (JSON.parse(raw) as { resume?: unknown } | null)?.resume === true;
  } catch { return false; }
}

/** Fold the answers into the brief the generator actually receives. */
export function applyAnswers(prompt: string, answers: { question: string; answer: string }[]): string {
  const usable = answers.filter((a) => a.answer.trim().length > 0);
  if (usable.length === 0) return prompt.trim();
  const lines = usable.map((a) => `- ${a.question}: ${a.answer.trim()}`);
  return `${prompt.trim()}\n\nDetails:\n${lines.join('\n')}`;
}

export type ThreadTurnResolution =
  | { intent: 'question'; answer: string }
  | { intent: 'modify' };

/**
 * In an active Studio thread with an existing build, distinguish read-only Q&A
 * ("how does scoring work?", "why are guards alerted?") from modification requests
 * so pure questions answer immediately without starting a multi-minute rebuild.
 */
export async function resolveExistingThreadTurn(
  prompt: string,
  provider: AiProvider,
  context: { vfs?: Record<string, string>; codePreview?: string; history?: string[] },
): Promise<ThreadTurnResolution> {
  const trimmed = prompt.trim();
  // Fast heuristic: only check Q&A for concise messages that look like questions/inspections
  if (trimmed.length > 600 || !/\?|^(?:why|how|what|where|explain|tell me|show me|does|is|can)\b/i.test(trimmed)) {
    return { intent: 'modify' };
  }
  const vfsSummary = context.vfs
    ? Object.entries(context.vfs)
        .filter(([k]) => k.startsWith('.agent/') || k === 'src/config.js' || k === 'manifest.json')
        .map(([k, v]) => `--- ${k} ---\n${v.slice(0, 2500)}`)
        .join('\n\n')
    : '';
  const codeBlock = !vfsSummary && context.codePreview ? `--- current artifact excerpt ---\n${context.codePreview.slice(0, 8000)}` : '';
  try {
    const raw = await provider.generateText(
      [
        context.history?.length ? `Earlier turns: ${JSON.stringify(context.history.slice(-4))}` : '',
        vfsSummary || codeBlock,
        `User message: ${JSON.stringify(trimmed)}`,
      ].filter(Boolean).join('\n\n'),
      {
        systemPrompt: [
          'You are the Elephant studio assistant for an existing built game.',
          'Decide whether the user is ONLY asking a question/explanation OR asking to modify/add/fix/rebuild the game.',
          'Respond JSON only: {"intent":"question","answer":"concise grounded answer"} OR {"intent":"modify"}.',
          'When in doubt or if ANY code change is requested, return {"intent":"modify"}.',
        ].join('\n'),
        temperature: 0.2,
      },
    );
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(raw.slice(start, end + 1)) as { intent?: string; answer?: string };
      if (parsed.intent === 'question' && typeof parsed.answer === 'string' && parsed.answer.trim()) {
        return { intent: 'question', answer: parsed.answer.trim() };
      }
    }
  } catch {
    /* fail open into normal modify/build flow */
  }
  return { intent: 'modify' };
}

import { describe, expect, it } from 'vitest';
import { applyAnswers, checkBrief, parseBriefCheck, resolveExistingThreadTurn } from './brief';
import type { AiProvider } from './types';

describe('parseBriefCheck', () => {
  it('accepts a fenced answer', () => {
    const parsed = parseBriefCheck('```json\n{"ready":true,"readback":"a snake game","questions":[]}\n```');
    expect(parsed?.ready).toBe(true);
    expect(parsed?.readback).toBe('a snake game');
  });

  it('caps the questions and drops empty ones', () => {
    const parsed = parseBriefCheck(
      JSON.stringify({
        ready: false,
        questions: [{ question: 'Which?' }, { question: '  ' }, { question: 'How fast?' }, { question: 'x' }, { question: 'y' }],
      }),
    );
    expect(parsed?.questions.map((q) => q.id)).toEqual(['q1', 'q3', 'q4']);
    expect(parsed?.ready).toBe(false);
  });

  it('never claims ready when it also asked something', () => {
    const parsed = parseBriefCheck(JSON.stringify({ ready: true, questions: [{ question: 'Jump or fly?' }] }));
    expect(parsed?.ready).toBe(false);
  });

  it('returns null for prose', () => {
    expect(parseBriefCheck('Sure! I can help with that.')).toBeNull();
    expect(parseBriefCheck('{"ready": ')).toBeNull();
  });
});

describe('checkBrief', () => {
  const providerReturning = (text: string): AiProvider => ({ generateText: async () => text });

  it('passes a specific brief straight through', async () => {
    const result = await checkBrief('a snake game where the food runs away', providerReturning('{"ready":true,"readback":"snake with fleeing food","questions":[]}'));
    expect(result.ready).toBe(true);
  });

  it('asks about a fragment', async () => {
    // "g" is what actually reached send in the studio: one keystroke, no brief.
    const result = await checkBrief(
      'g',
      providerReturning(
        JSON.stringify({
          ready: false,
          questions: [{ id: 'genre', question: 'What kind of game?', options: ['Runner', 'Shooter', 'Puzzle'] }],
        }),
      ),
    );
    expect(result.ready).toBe(false);
    expect(result.questions[0]?.options).toContain('Runner');
  });

  it('lets the build proceed when the front desk is unreachable', async () => {
    const broken: AiProvider = {
      generateText: async () => {
        throw new Error('gateway down');
      },
    };
    const result = await checkBrief('a small platformer', broken);
    expect(result.ready).toBe(true);
    expect(result.questions).toEqual([]);
  });

  it('lets the build proceed when the answer is nonsense', async () => {
    const result = await checkBrief('a small platformer', providerReturning('I think that sounds nice!'));
    expect(result.ready).toBe(true);
  });
});

describe('applyAnswers', () => {
  it('folds answers into the brief the generator sees', () => {
    const folded = applyAnswers('make something fun', [
      { question: 'What kind of game?', answer: 'Runner' },
      { question: 'What is the goal?', answer: '   ' },
    ]);
    expect(folded).toContain('- What kind of game?: Runner');
    expect(folded).not.toContain('What is the goal?');
    expect(folded.startsWith('make something fun')).toBe(true);
  });

  it('returns the prompt untouched when nothing was answered', () => {
    expect(applyAnswers('  make a snake game  ', [])).toBe('make a snake game');
  });
});

describe('resolveExistingThreadTurn', () => {
  const providerReturning = (text: string): AiProvider => ({ async generateText() { return text; } });
  it('answers read-only questions from VFS without triggering a rebuild', async () => {
    const res = await resolveExistingThreadTurn(
      'How long is the dash cooldown?',
      providerReturning(JSON.stringify({ intent: 'question', answer: 'The dash cooldown is 2s in src/config.js.' })),
      { vfs: { 'src/config.js': 'export const CFG = { dashCd: 2 };' } },
    );
    expect(res).toEqual({ intent: 'question', answer: 'The dash cooldown is 2s in src/config.js.' });
  });

  it('routes modification requests straight to modify', async () => {
    const res = await resolveExistingThreadTurn(
      'Change the dash cooldown to 3 seconds',
      providerReturning(JSON.stringify({ intent: 'modify' })),
      { vfs: { 'src/config.js': 'export const CFG = { dashCd: 2 };' } },
    );
    expect(res).toEqual({ intent: 'modify' });
  });
});

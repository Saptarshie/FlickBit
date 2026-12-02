/**
 * The Ludra runtime, published once from the play origin.
 *
 * An artifact carries the scene and its scripts; this file carries the engine. It is
 * ~47 KB gzip and identical for every Ludra game, so it belongs in the shared-runtime
 * pattern we already use for Phaser and Babylon — not inlined per card.
 *
 * Only what a game needs is exposed: `startGame`. Everything else stays out of the global
 * so a game cannot reach into engine internals by accident.
 */
import { startGame } from '@ludra/core/browser';

// Only what a game needs at play time. `validateScene` lives in the package root and is
// used host-side (Node) where auditing happens; shipping it here would pull the whole
// world model into every card for a check that never runs in the browser.
window.Ludra = { startGame };

import { validateScene } from '@ludra/core';

/**
 * A minimal scene written from the component specs, so the validator has nothing to
 * complain about. The point is a scene that is *valid*, not interesting.
 */
export const scene = {
  name: 'spike-ludra',
  world: { width: 480, height: 270, background: '#101820', lives: 3, seed: 7 },
  entities: [
    {
      id: 'player',
      components: {
        transform: { x: 60, y: 200 },
        body: { type: 'dynamic', width: 20, height: 28 },
        sprite: { shape: 'rect', color: '#f2c14e' },
        platformer: { speed: 160, jumpSpeed: 420 },
      },
    },
    {
      id: 'ground',
      components: {
        transform: { x: 0, y: 240 },
        body: { type: 'static', width: 480, height: 30 },
        sprite: { shape: 'rect', color: '#2b3a55' },
      },
    },
    {
      id: 'coin',
      components: {
        transform: { x: 300, y: 180 },
        body: { type: 'static', sensor: true, width: 14, height: 14 },
        sprite: { shape: 'circle', color: '#ffd166' },
        collectible: { score: 1 },
      },
    },
    {
      id: 'goal',
      components: {
        transform: { x: 438, y: 196 },
        body: { type: 'static', sensor: true, width: 18, height: 44 },
        sprite: { shape: 'rect', color: '#06d6a0' },
        goal: {},
      },
    },
  ],
};

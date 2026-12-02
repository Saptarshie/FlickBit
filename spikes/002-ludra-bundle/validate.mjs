import { validateScene } from '@ludra/core';

const scene = {
  name: 'spike-ludra',
  world: { width: 480, height: 270, background: '#101820', lives: 3 },
  entities: [
    {
      id: 'player',
      components: {
        body: { x: 60, y: 200, width: 20, height: 28, color: '#f2c14e' },
        platformer: { speed: 160, jump: 420 },
        sprite: { shape: 'rect' },
      },
    },
    { id: 'ground', components: { body: { x: 0, y: 240, width: 480, height: 30, static: true } } },
    { id: 'coin', components: { body: { x: 300, y: 180, width: 14, height: 14 }, collectible: {} } },
    { id: 'goal', components: { body: { x: 430, y: 200, width: 20, height: 40 }, goal: {} } },
  ],
};

const result = validateScene(scene);
console.log(JSON.stringify(result, null, 2).slice(0, 4000));

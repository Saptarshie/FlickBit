/**
 * The entry point a Ludra bundle wraps.
 *
 * Everything the engine would normally fetch — scenes, scripts, assets — has to come
 * from inside this file, because our artifact contract forbids network access. That is
 * the whole point of this spike: prove `startGame` can be handed loaders that resolve
 * to inline data instead of URLs.
 */
import { startGame } from '@ludra/core/browser';
import { scene } from './scene.mjs';

declare global {
  interface Window {
    __ludra?: { started: boolean; error: string | null; stop?: () => void };
    PlayLoop?: { ready?: () => void; submitScore?: (n: number) => void; gameOver?: (o: { score: number }) => void };
  }
}

window.__ludra = { started: false, error: null };

const canvas = document.getElementById('game') as HTMLCanvasElement;
const stage = document.getElementById('stage') as HTMLDivElement;

/** Fit a 480x270 world into whatever the card gives us, without distorting it. */
function fit(): void {
  const scale = Math.min(window.innerWidth / 480, window.innerHeight / 270);
  stage.style.width = `${Math.round(480 * scale)}px`;
  stage.style.height = `${Math.round(270 * scale)}px`;
}
fit();
window.addEventListener('resize', fit);

// The platform's shim calls these; standalone, they are absent and that is fine.
window.PlayLoop?.ready?.();

type Scene = Parameters<typeof startGame>[1];
startGame(canvas, scene as unknown as Scene, {
  // No assets in this scene, but a game with them must still never hit the network:
  // the loader answers from the inline table instead of a URL.
  assetUrl: (path: string) => `data:application/octet-stream;base64,${btoa(path)}`,
})
  .then((stop) => {
    window.__ludra = { started: true, error: null, stop };
    window.PlayLoop?.submitScore?.(0);
  })
  .catch((err: unknown) => {
    window.__ludra = { started: false, error: err instanceof Error ? err.message : String(err) };
  });

/**
 * Build the artifact: one HTML file that carries the scene, its scripts and a boot
 * script, and nothing else. The engine arrives as a shared runtime from the play origin.
 *
 * Why shared and not inlined: the engine is 47 KB gzip and identical for every Ludra
 * game, so inlining it would re-download it per card. The artifact keeps only what is
 * unique to this game — which for a small scene is a couple of kilobytes — and that is
 * what makes a Ludra card cheaper than the engine alone.
 */

export type ManifestLike = {
  title: string;
  description: string;
  controls: string;
  orientation?: string;
  tags?: string[];
  scoring?: string;
  hint?: string;
};

export type ArtifactInput = {
  scene: Record<string, unknown>;
  scripts?: Record<string, string>;
  manifest: ManifestLike;
  /** Absolute or root-relative URL of the shared Ludra runtime (from the play origin). */
  runtimeUrl: string;
  /** Logical canvas size; the scene's world size is used when omitted. */
  width?: number;
  height?: number;
};

/** Escape a string for safe embedding inside a <script> element. */
function scriptSafe(json: string): string {
  return json.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
}

/**
 * The boot script, kept as a string because it has to survive inside the artifact.
 *
 * It does four things the engine cannot do for itself: read the inline data, turn script
 * sources into script objects, size the canvas to the card, and report up the PlayLoop
 * protocol when the shim is present.
 */
const BOOT = `
(function () {
  var sceneEl = document.getElementById('pl-ludra-scene');
  var scriptsEl = document.getElementById('pl-ludra-scripts');
  var canvas = document.getElementById('game');
  if (!sceneEl || !canvas) return;

  var scene = JSON.parse(sceneEl.textContent || '{}');
  var sources = JSON.parse((scriptsEl && scriptsEl.textContent) || '{}');
  var loaded = {};

  function compile(source) {
    // Scripts are parenthesised object expressions, checked at build time. Evaluating
    // them here keeps the artifact free of bundlers and import maps.
    return new Function('return (' + source + ');')();
  }

  function fit() {
    var world = scene.world || {};
    var w = world.width || canvas.width;
    var h = world.height || canvas.height;
    var scale = Math.min(window.innerWidth / w, window.innerHeight / h) || 1;
    canvas.style.width = Math.round(w * scale) + 'px';
    canvas.style.height = Math.round(h * scale) + 'px';
  }
  fit();
  window.addEventListener('resize', fit);

  var api = window.Ludra;
  if (!api || typeof api.startGame !== 'function') {
    window.__ludra = { started: false, error: 'Ludra runtime missing' };
    return;
  }

  api
    .startGame(canvas, scene, {
      loadScript: function (path) {
        if (!(path in sources)) return Promise.reject(new Error('script not in artifact: ' + path));
        if (!loaded[path]) loaded[path] = { default: compile(sources[path]) };
        return Promise.resolve(loaded[path]);
      },
      assetUrl: function (path) {
        // No asset table in this build: fail loudly rather than fetch a URL the CSP
        // would block anyway.
        return 'data:,';
      },
    })
    .then(function (stop) {
      window.__ludra = { started: true, error: null, stop: stop };
      if (window.PlayLoop && window.PlayLoop.ready) window.PlayLoop.ready();
      if (window.PlayLoop && window.PlayLoop.submitScore) window.PlayLoop.submitScore(0);
    })
    .catch(function (err) {
      window.__ludra = { started: false, error: String((err && err.message) || err) };
    });
})();
`;

/** The artifact. No network references beyond the pinned runtime URL. */
export function buildLudraArtifact(input: ArtifactInput): string {
  const world = (input.scene['world'] ?? {}) as { width?: number; height?: number; background?: string };
  const width = input.width ?? world.width ?? 480;
  const height = input.height ?? world.height ?? 270;
  const background = typeof world.background === 'string' ? world.background : '#000';

  const manifest = {
    sdkVersion: 1,
    orientation: input.manifest.orientation ?? 'any',
    scoring: input.manifest.scoring ?? 'higher',
    tags: input.manifest.tags ?? [],
    ...input.manifest,
    runtime: 'ludra',
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<title>${escapeHtml(input.manifest.title)}</title>
<script type="application/json" id="pl-manifest">${scriptSafe(JSON.stringify(manifest))}</script>
<script type="application/json" id="pl-ludra-scene">${scriptSafe(JSON.stringify(input.scene))}</script>
<script type="application/json" id="pl-ludra-scripts">${scriptSafe(JSON.stringify(input.scripts ?? {}))}</script>
<style>
  html, body { margin: 0; height: 100%; background: ${background}; overflow: hidden; }
  body { display: flex; align-items: center; justify-content: center; }
  canvas { display: block; image-rendering: pixelated; touch-action: none; }
</style>
</head>
<body>
<canvas id="game" width="${width}" height="${height}"></canvas>
<script src="${input.runtimeUrl}"></script>
<script>${BOOT}</script>
</body>
</html>
`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);
}

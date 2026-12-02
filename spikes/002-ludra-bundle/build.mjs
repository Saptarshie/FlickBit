/**
 * The Ludra packager: scene JSON + scripts -> one self-contained HTML file.
 *
 * Ludra's own CLI can do this "eventually" (single-file export is on its roadmap), and
 * its CLI needs Node anyway. We bundle it ourselves so the artifact is ours: esbuild
 * produces one IIFE, and the HTML around it carries no network references at all.
 */
import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const OUT = path.resolve('dist');
await mkdir(OUT, { recursive: true });

const result = await build({
  entryPoints: ['entry.ts'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  minify: true,
  write: false,
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"' },
});

const js = result.outputFiles[0].text;
// A literal `</script>` anywhere in the bundle would close the tag early.
const safeJs = js.replace(/<\/script>/gi, '<\\/script>');

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<title>Ludra spike</title>
<style>
  html, body { margin: 0; height: 100%; background: #0b0b10; overflow: hidden; }
  body { display: flex; align-items: center; justify-content: center; }
  #stage { position: relative; }
  canvas { width: 100%; height: 100%; display: block; image-rendering: pixelated; touch-action: none; }
</style>
</head>
<body>
<div id="stage"><canvas id="game" width="480" height="270"></canvas></div>
<script>${safeJs}</script>
</body>
</html>
`;

await writeFile(path.join(OUT, 'game.html'), html, 'utf8');
const sceneJson = await readFile('scene.mjs', 'utf8');
console.log(
  JSON.stringify(
    {
      html: path.join(OUT, 'game.html'),
      bytes: html.length,
      kb: Math.round(html.length / 1024),
      // The scene is currently a JS module; a real adapter reads JSON + scripts.
      sceneSource: sceneJson.length,
      externals: (html.match(/https?:\/\//g) ?? []).length,
    },
    null,
    2,
  ),
);

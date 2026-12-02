/**
 * Does the bundled game actually run, and does input reach it?
 *
 * A canvas that paints is not a game. So: wait for startGame to resolve, screenshot,
 * hold Right for 600ms, screenshot again, and require the two frames to differ. If the
 * player never moves, the engine loaded and did nothing — which is the failure this
 * spike exists to catch.
 */
import { chromium } from 'playwright';
import path from 'node:path';

const file = 'file://' + path.resolve('dist/game.html').replace(/\\/g, '/');

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});

// Block everything that is not the document: a single-file artifact must not fetch.
const requests = [];
await page.route('**/*', (route) => {
  const url = route.request().url();
  if (url.startsWith('file://')) return route.continue();
  requests.push(url);
  return route.abort();
});

await page.goto(file, { waitUntil: 'load' });

let state = null;
for (let i = 0; i < 80; i += 1) {
  state = await page.evaluate('window.__ludra ?? null');
  if (state?.started || state?.error) break;
  await page.waitForTimeout(100);
}

const before = await page.locator('canvas').screenshot();
await page.keyboard.down('ArrowRight');
await page.waitForTimeout(600);
await page.keyboard.up('ArrowRight');
await page.waitForTimeout(150);
const after = await page.locator('canvas').screenshot();

const moved = !before.equals(after);
console.log(
  JSON.stringify(
    {
      started: state?.started ?? false,
      error: state?.error ?? null,
      movedWhenHoldingRight: moved,
      blockedNetworkRequests: requests,
      pageErrors: errors.slice(0, 5),
      canvasBytes: after.length,
    },
    null,
    2,
  ),
);

await page.screenshot({ path: 'dist/screenshot.png' });
await browser.close();
process.exit(state?.started && moved && requests.length === 0 ? 0 : 1);

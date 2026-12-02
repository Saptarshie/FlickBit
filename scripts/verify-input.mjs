/**
 * Does the platform deliver the input a card needs?
 *
 * The playtest gate drives an artifact directly, so it can only prove a *game* handles
 * fingers. Everything between the glass and the frame — one pointer slot, a shim that
 * forgets the held finger, a pill that is not a button, keys that never arrive — is
 * invisible to it. This script tests the platform, through the real card.
 *
 *   pnpm verify:input                 (expects `pnpm start` running)
 *   PROBE_URL=http://192.168.0.189:3000 pnpm verify:input
 *
 * Exits non-zero on the first failure, with the measured stream printed either way.
 */
import { chromium } from 'playwright';

const URL = process.env.PROBE_URL ?? 'http://localhost:3000/';

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

async function desktop() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  const play = page.getByRole('button', { name: /^Play / }).first();
  assert((await play.count()) > 0, 'no "Play <title>" button on the card: the chip is not a control');
  await play.click();
  await page.waitForTimeout(1000);
  const engaged = await page.evaluate(() => document.body.innerText.includes('Playing'));
  assert(engaged, 'clicking "Tap to play" did not start the game');

  const frame = page.frames().find((f) => f !== page.mainFrame());
  assert(frame, 'the game frame never appeared');
  await frame.evaluate(() => {
    window.__keys = [];
    window.addEventListener('keydown', (e) => window.__keys.push(`${e.code}:${e.key}`), true);
    window.addEventListener('keyup', (e) => window.__keys.push(`up:${e.code}`), true);
  });
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(250);
  const keys = await frame.evaluate(() => window.__keys);
  await browser.close();

  // Exactly one down and one up: the event bubbles from the canvas to document to window,
  // so a shim that also dispatches on each of those would deliver the same press three times.
  assert(keys.length === 2, `keyboard: expected one down/up pair, got ${JSON.stringify(keys)}`);
  assert(keys[0].startsWith('ArrowRight'), `keyboard: wrong key delivered (${keys[0]})`);
  return { pill: true, engaged, keys };
}

async function twoFingers() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  await page.touchscreen.tap(195, 420);
  await page.waitForTimeout(1500);

  const frame = page.frames().find((f) => f !== page.mainFrame());
  assert(frame, 'the game frame never appeared on tap');
  await frame.evaluate(() => {
    const w = window;
    w.__rec = [];
    for (const t of ['pointerdown', 'pointermove', 'pointerup']) {
      document.addEventListener(
        t,
        (e) => w.__rec.push(`${t}#${e.pointerId}@${Math.round(e.clientX)},${Math.round(e.clientY)}`),
        true,
      );
    }
  });

  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: pts.map((p) => ({ x: p.x, y: p.y, id: p.id, radiusX: 10, radiusY: 10, force: 1 })),
    });

  await touch('touchStart', [{ x: 110, y: 660, id: 1 }]);
  await touch('touchMove', [{ x: 130, y: 640, id: 1 }]);
  await touch('touchStart', [
    { x: 130, y: 640, id: 1 },
    { x: 300, y: 660, id: 2 },
  ]);
  await touch('touchMove', [
    { x: 150, y: 620, id: 1 },
    { x: 300, y: 660, id: 2 },
  ]);
  // CDP touchEnd takes the points being released, so this lifts finger 2 only.
  await touch('touchEnd', [{ x: 300, y: 660, id: 2 }]);
  await touch('touchMove', [{ x: 170, y: 600, id: 1 }]);
  await page.waitForTimeout(150);

  const rec = await frame.evaluate(() => window.__rec);
  await browser.close();

  const ids = rec.map((r) => Number(r.split('#')[1].split('@')[0]));
  const firstId = ids[0];
  const movesAfterLift = rec.slice(rec.findIndex((r) => r.startsWith('pointerup#')) + 1);
  assert(new Set(ids).size >= 2, `two fingers: only one pointer id reached the game (${JSON.stringify(rec)})`);
  assert(
    movesAfterLift.some((r) => r.startsWith(`pointermove#${firstId}`)),
    `two fingers: the held finger stopped moving after the other lifted (${JSON.stringify(rec)})`,
  );
  return { stream: rec };
}

const result = { url: URL, desktop: await desktop(), twoFingers: await twoFingers() };
console.log(JSON.stringify(result, null, 2));
console.log('PASS — the platform delivers what a card needs');

import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const ORIGIN = (process.env.UI_VERIFY_ORIGIN || 'http://127.0.0.1:3121').replace(/\/+$/, '');
const READ_ONLY = process.env.UI_VERIFY_READ_ONLY === '1';
const SHOT_DIR = process.env.UI_VERIFY_SCREENSHOTS || '';
const originUrl = new URL(ORIGIN);
const CANONICAL_ORIGIN = originUrl.origin;
assert(['127.0.0.1', 'localhost', '::1', '[::1]'].includes(originUrl.hostname), `Non-loopback origin blocked: ${ORIGIN}`);
assert(originUrl.port !== '3000' || READ_ONLY, 'Port 3000 requires UI_VERIFY_READ_ONLY=1');

const FEED_VPS = [
  { name: '1920x941', width: 1920, height: 941 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '844x390', width: 844, height: 390 },
  { name: '390x844', width: 390, height: 844 },
  { name: '320x640', width: 320, height: 640 },
];
const STUDIO_VPS = [FEED_VPS[0], FEED_VPS[2], FEED_VPS[3], FEED_VPS[4]];
const isWide = (vp) => vp.width >= 1024 || (vp.width >= 768 && vp.width > vp.height);

const THREAD_ID = '11111111-1111-4111-8111-111111111111';
const GAME_ID = '22222222-2222-4222-8222-222222222222';
const VERSION_ID = '33333333-3333-4333-8333-333333333333';
const ARTIFACT_SHA = '0123456789abcdef'.repeat(4);

const FIXTURE_HTML = `<!doctype html><html><body style="margin:0;width:100vw;height:100vh;overflow:hidden;position:relative;background:#111"><button id="top-btn" data-state="off" style="position:fixed;top:8px;left:8px" onclick="const s=this.dataset.state==='off'?'on':'off';this.dataset.state=s;this.textContent='Top '+s">Top off</button><button id="bot-btn" data-state="off" style="position:fixed;right:8px;bottom:8px" onclick="const s=this.dataset.state==='off'?'on':'off';this.dataset.state=s;this.textContent='Bottom '+s">Bottom off</button></body></html>`;

const fmtBox = (b) => (b ? `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}` : 'null');

async function withTimeout(promise, ms, msg = 'operation timeout') {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(msg)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function evalBounded(target, fn, arg, timeoutMs = 4000) {
  const p = arg === undefined ? target.evaluate(fn) : target.evaluate(fn, arg);
  return withTimeout(p, timeoutMs, `evaluate timeout (${timeoutMs}ms)`);
}

async function createBoundedContext(browser, options) {
  const ctx = await browser.newContext(options);
  ctx.setDefaultTimeout(10000);
  ctx.setDefaultNavigationTimeout(20000);
  return ctx;
}

async function saveShot(page, name) {
  if (!SHOT_DIR || !page) return;
  await fs.mkdir(SHOT_DIR, { recursive: true });
  const safe = name.replace(/[^a-z0-9_-]+/gi, '_').slice(0, 80);
  await page.screenshot({
    path: path.join(SHOT_DIR, `${safe}.png`),
    fullPage: false,
    animations: 'disabled',
    timeout: 5000,
  }).catch(() => {});
}

async function runCase(name, state, fn, failures) {
  try {
    await fn();
    await saveShot(state.page, `pass_${name}`);
  } catch (err) {
    await saveShot(state.page, `fail_${name}`);
    failures.push(`[${name}] ${err?.message || err}`);
  }
}

async function waitUntil(fn, msg, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const remaining = Math.max(200, end - Date.now());
    const ok = await withTimeout(Promise.resolve().then(fn), Math.min(4000, remaining), `Timeout: ${msg}`).catch(() => false);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timeout: ${msg}`);
}

async function waitRenderedFrame(loc, timeout = 15000) {
  await loc.first().waitFor({ state: 'visible', timeout });
  const el = await loc.first().elementHandle();
  let frame = null;
  await waitUntil(async () => {
    const box = await loc.first().boundingBox();
    frame = await el?.contentFrame();
    if (!box || box.width < 40 || box.height < 40 || !frame) return false;
    return evalBounded(frame, () => document.readyState === 'complete' && Boolean(document.body), undefined, 3000).catch(() => false);
  }, 'rendered iframe', timeout);
  return frame;
}

async function waitGuestSettled(frame, timeout = 10000) {
  await waitUntil(async () => evalBounded(frame, () => {
    if (document.readyState !== 'complete' || !document.body) return false;
    if (location.href.startsWith('chrome-error://')) return false;
    const r = document.body.getBoundingClientRect();
    if (r.width < 20 || r.height < 20) return false;
    return document.body.innerText.trim().length > 0
      || document.querySelectorAll('canvas, svg, button, input, [role="button"], main, div').length > 0;
  }, undefined, 3000).catch(() => false), 'real guest settled', timeout);
}

async function installFrameInputProbe(frame) {
  await evalBounded(frame, () => {
    window.__PLAYLOOP_DEBUG__ = true;
    window.__plInputLog = [];
    window.__probeFrameEvents = [];
    if (!window.__probeFrameListenersInstalled) {
      window.__probeFrameListenersInstalled = true;
      for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend']) {
        window.addEventListener(type, (ev) => {
          const pt = ev.touches?.[0] || ev.changedTouches?.[0] || ev;
          window.__probeFrameEvents.push({
            type,
            isTrusted: Boolean(ev.isTrusted),
            clientX: typeof pt.clientX === 'number' ? pt.clientX : null,
            clientY: typeof pt.clientY === 'number' ? pt.clientY : null,
          });
        }, { capture: true, passive: true });
      }
      for (const type of ['keydown', 'keyup']) {
        window.addEventListener(type, (ev) => {
          window.__probeFrameEvents.push({
            type,
            key: ev.key,
            code: ev.code,
            isTrusted: Boolean(ev.isTrusted),
          });
        }, { capture: true, passive: true });
      }
      window.addEventListener('message', (ev) => {
        try {
          const text = typeof ev.data === 'string' ? ev.data : JSON.stringify(ev.data || '');
          if (/down|up|pointer|touch|mouse|key|input/i.test(text)) {
            window.__probeFrameEvents.push({ type: 'message', data: text, raw: ev.data });
          }
        } catch {}
      }, { capture: true });
    }
  }, undefined, 4000);
}

function hasDownAndUp(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return false;
  let hasDown = false;
  let hasUp = false;
  for (const entry of entries) {
    const text = (typeof entry === 'string' ? entry : JSON.stringify(entry || '')).toLowerCase();
    if (/\b(down|pointerdown|mousedown|touchstart)\b|"type":"down"|"phase":"down"|_down|start/.test(text)) hasDown = true;
    if (/\b(up|pointerup|mouseup|touchend)\b|"type":"up"|"phase":"up"|_up|end/.test(text)) hasUp = true;
  }
  return hasDown && hasUp;
}

function hasKeyDownAndUp(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return false;
  let hasDown = false;
  let hasUp = false;
  for (const entry of entries) {
    const text = (typeof entry === 'string' ? entry : JSON.stringify(entry || '')).toLowerCase();
    if (/keydown|key_down/.test(text) || (/key|arrowright/.test(text) && /down|"pressed":true|"state":"down"/.test(text))) hasDown = true;
    if (/keyup|key_up/.test(text) || (/key|arrowright/.test(text) && /up|"pressed":false|"state":"up"/.test(text))) hasUp = true;
  }
  return hasDown && hasUp;
}

function extractGuestPointerPoint(events, logEntries) {
  for (const ev of events || []) {
    if (ev && ['pointerdown', 'mousedown', 'touchstart'].includes(ev.type) && typeof ev.clientX === 'number' && typeof ev.clientY === 'number') {
      return { x: ev.clientX, y: ev.clientY, source: ev.type };
    }
  }
  const readXY = (obj) => {
    if (!obj || typeof obj !== 'object') return null;
    for (const cand of [obj, obj.payload, obj.data, obj.detail, obj.point]) {
      if (!cand || typeof cand !== 'object') continue;
      const x = typeof cand.clientX === 'number' ? cand.clientX : (typeof cand.x === 'number' ? cand.x : null);
      const y = typeof cand.clientY === 'number' ? cand.clientY : (typeof cand.y === 'number' ? cand.y : null);
      if (x !== null && y !== null) return { x, y };
    }
    return null;
  };
  const candidates = [...(events || []), ...(logEntries || [])];
  for (const item of candidates) {
    const obj = item?.raw && typeof item.raw === 'object' ? item.raw : item;
    if (!obj || typeof obj !== 'object') continue;
    const text = JSON.stringify(obj).toLowerCase();
    if (!/down|pointer|touch|mouse/.test(text)) continue;
    const pt = readXY(obj);
    if (pt) return { x: pt.x, y: pt.y, source: obj.type || 'forwarded' };
  }
  return null;
}

async function engageFeedCardIfNeeded(page, stage, cx, cy) {
  const playBtn = stage.getByRole('button', { name: /play/i }).first();
  await waitUntil(async () => {
    const playVisible = await playBtn.isVisible().catch(() => false);
    if (playVisible) return true;
    return page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return Boolean(el && el.closest('[data-testid="game-input"]'));
    }, { x: cx, y: cy }).catch(() => false);
  }, 'SplashGate Play button or game-input ready', 8000);

  if (await playBtn.isVisible().catch(() => false)) {
    await playBtn.click();
  }

  await waitUntil(async () => page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return Boolean(el && el.closest('[data-testid="game-input"]'));
  }, { x: cx, y: cy }).catch(() => false), 'center of stage did not hit data-testid=game-input via elementFromPoint', 8000);
}

const intersects = (a, b) => a.x < b.x + b.width - 1 && a.x + a.width > b.x + 1 && a.y < b.y + b.height - 1 && a.y + a.height > b.y + 1;

async function isHiddenOrInert(loc) {
  if ((await loc.count()) === 0) return true;
  return loc.first().evaluate((el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0 || cs.pointerEvents === 'none' || r.width === 0 || r.height === 0;
  });
}

async function assertNotClipped(loc, vp, label) {
  const box = await loc.boundingBox();
  assert(box && box.width > 0 && box.height > 0, `${label} missing box`);
  assert(
    box.x >= -1 && box.y >= -1 && box.x + box.width <= vp.width + 1 && box.y + box.height <= vp.height + 1,
    `${label} clipped by viewport ${vp.width}x${vp.height}: ${JSON.stringify(box)}`,
  );
  const clip = await loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    for (let cur = el.parentElement; cur && cur !== document.documentElement; cur = cur.parentElement) {
      const cs = getComputedStyle(cur);
      if (/hidden|clip|auto|scroll/.test(cs.overflow + cs.overflowX + cs.overflowY)) {
        const cr = cur.getBoundingClientRect();
        if (r.left < cr.left - 1 || r.top < cr.top - 1 || r.right > cr.right + 1 || r.bottom > cr.bottom + 1) {
          return `${cur.tagName.toLowerCase()}.${cur.className}`;
        }
      }
    }
    return null;
  });
  assert(!clip, `${label} clipped by ancestor ${clip}`);
  return box;
}

function addOriginToFrameAncestors(csp, origin) {
  if (!csp) return csp;
  const directives = csp.split(';');
  let modified = false;
  const updated = directives.map((part) => {
    const trimmed = part.trim();
    if (!/^frame-ancestors(?:\s|$)/i.test(trimmed)) return part;
    const tokens = trimmed.split(/\s+/);
    const sources = tokens.slice(1);
    if (sources.includes(origin)) return part;
    modified = true;
    const leading = part.match(/^\s*/)?.[0] ?? '';
    return `${leading}${trimmed} ${origin}`;
  });
  return modified ? updated.join(';') : csp;
}

function isLoopbackArtifactWorker(u) {
  return u.port === '3001' && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(u.hostname);
}

async function installWriteGuard(context, allowActionRef) {
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    const u = new URL(url);

    if (method === 'GET' || method === 'HEAD') {
      if (!READ_ONLY && isLoopbackArtifactWorker(u) && u.origin !== CANONICAL_ORIGIN) {
        const reqHeaders = { ...req.headers(), 'accept-encoding': 'identity' };
        const res = await route.fetch({ headers: reqHeaders });
        const headers = { ...res.headers() };
        let cspTouched = false;
        for (const key of Object.keys(headers)) {
          const lower = key.toLowerCase();
          if (lower === 'content-security-policy' || lower === 'content-security-policy-report-only') {
            const nextCsp = addOriginToFrameAncestors(headers[key], CANONICAL_ORIGIN);
            if (nextCsp !== headers[key]) {
              headers[key] = nextCsp;
              cspTouched = true;
            }
          }
        }
        if (cspTouched) return route.fulfill({ response: res, headers });
        return route.fulfill({ response: res });
      }
      return route.continue();
    }

    const isFeedAction = method === 'POST'
      && allowActionRef?.allow === true
      && Boolean(req.headers()['next-action'])
      && u.origin === CANONICAL_ORIGIN
      && u.pathname === '/'
      && !/analytics|event|auth|like|comment|follow|create|update|delete|publish|save/i.test(url);

    if (isFeedAction) return route.continue();

    if (u.origin === CANONICAL_ORIGIN || isLoopbackArtifactWorker(u) || /analytics|event|telemetry/i.test(url)) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"data":null}' });
    }
    return route.abort();
  });
}

async function openActiveFeedCard(page) {
  await page.goto(`${CANONICAL_ORIGIN}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('.fb-feed').waitFor({ state: 'visible', timeout: 25000 });
  const sections = page.locator('[data-testid="feed-scroll"] section');
  await sections.first().waitFor({ state: 'visible', timeout: 25000 });
  const idx = await sections.evaluateAll((els) => {
    const mid = window.innerHeight / 2;
    let best = 0;
    let dist = Infinity;
    els.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      if (r.height > 50 && r.bottom > 0 && r.top < window.innerHeight) {
        const d = Math.abs((r.top + r.bottom) / 2 - mid);
        if (d < dist) {
          dist = d;
          best = i;
        }
      }
    });
    return best;
  });
  const card = sections.nth(idx);
  const iframeLoc = card.locator('.fb-game-stage iframe');
  const frame = await waitRenderedFrame(iframeLoc, 20000);
  await waitGuestSettled(frame, 10000);
  return { card, iframeLoc, frame };
}

async function verifyFeedViewport(browser, vp, failures, summary) {
  const ctx = await createBoundedContext(browser, { viewport: { width: vp.width, height: vp.height }, hasTouch: !isWide(vp) });
  const state = { page: await ctx.newPage() };
  const allowRef = { allow: true };
  await installWriteGuard(ctx, allowRef);
  try {
    await runCase(`feed-${vp.name}`, state, async () => {
      const page = state.page;
      const { card, iframeLoc, frame } = await openActiveFeedCard(page);
      allowRef.allow = false;

      const feed = page.locator('.fb-feed').first();
      const nav = page.locator('.fb-nav').first();
      await nav.waitFor({ state: 'visible' });
      const navPos = await nav.evaluate((el) => getComputedStyle(el).position);
      const navBox = await nav.boundingBox();
      assert.equal(navPos, 'fixed', `.fb-nav position=${navPos}`);

      const stage = card.locator('.fb-game-stage').first();
      const stageBox = await stage.boundingBox();
      const iframeBox = await assertNotClipped(iframeLoc.first(), vp, `feed stage iframe (${vp.name})`);
      const infoBox = await card.locator('.fb-game-info').first().boundingBox();
      const likeBtn = card.getByRole('button', { name: /like/i }).first();
      const commentBtn = card.getByRole('button', { name: /comment/i }).first();
      const focusBall = feed.getByRole('button', { name: /Focus mode: hide game controls|Show game controls/i }).first();

      await likeBtn.waitFor({ state: 'visible' });
      await commentBtn.waitFor({ state: 'visible' });
      await focusBall.waitFor({ state: 'visible' });

      const likeBox = await assertNotClipped(likeBtn, vp, `like button (${vp.name})`);
      const commentBox = await assertNotClipped(commentBtn, vp, `comment button (${vp.name})`);
      const focusBox = await assertNotClipped(focusBall, vp, `FocusBall (${vp.name})`);

      if (isWide(vp)) {
        assert(navBox.x <= 2 && navBox.height >= vp.height - 2 && navBox.width > 0 && navBox.width < vp.width / 2, `wide nav bad box ${JSON.stringify(navBox)}`);
        assert(infoBox && stageBox && !intersects(infoBox, stageBox), `info/stage intersect: ${JSON.stringify(infoBox)} vs ${JSON.stringify(stageBox)}`);
        assert(!intersects(navBox, stageBox), `nav/stage intersect: ${JSON.stringify(navBox)} vs ${JSON.stringify(stageBox)}`);
        assert(!intersects(navBox, infoBox), `nav/info intersect: ${JSON.stringify(navBox)} vs ${JSON.stringify(infoBox)}`);
        assert(!intersects(navBox, likeBox) && !intersects(navBox, commentBox) && !intersects(navBox, focusBox), 'nav intersects card/focus controls');
        const inInfo = (b) => b.x >= infoBox.x - 1 && b.y >= infoBox.y - 1 && b.x + b.width <= infoBox.x + infoBox.width + 1 && b.y + b.height <= infoBox.y + infoBox.height + 1;
        assert(inInfo(likeBox) && inInfo(commentBox), `wide card controls outside infoBox: info=${fmtBox(infoBox)} like=${fmtBox(likeBox)} comment=${fmtBox(commentBox)}`);
        assert(!intersects(stageBox, likeBox) && !intersects(stageBox, commentBox), 'wide card controls overlap stage');
        assert(stageBox.height <= vp.height + 1 && stageBox.width < vp.width - navBox.width - 2, `wide stage not aspect-fitted: ${JSON.stringify(stageBox)}`);
        assert(iframeBox.width <= stageBox.width + 2 && iframeBox.height <= stageBox.height + 2, 'iframe exceeds stage bounds');
        const ratio = iframeBox.width / iframeBox.height;
        assert(ratio >= 0.35 && ratio <= 1.9, `unexpected wide feed iframe aspect ratio ${ratio.toFixed(3)}`);
      } else {
        assert(navBox.y + navBox.height >= vp.height - 2 && navBox.x <= 2 && navBox.width >= vp.width - 2 && navBox.height < vp.height / 2 && navBox.height >= 40, `mobile nav bad box ${JSON.stringify(navBox)}`);
        assert(stageBox && stageBox.x <= 2 && stageBox.x + stageBox.width >= vp.width - 2 && stageBox.y <= 2, `mobile stage not edge-to-edge: ${JSON.stringify(stageBox)}`);
        assert(!intersects(navBox, likeBox) && !intersects(navBox, commentBox) && !intersects(navBox, focusBox), 'mobile nav overlaps controls');
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'mobile feed horizontal overflow');
      }

      assert.equal(await iframeLoc.count(), 1, 'expected single stage iframe');
      const title = await iframeLoc.getAttribute('title');
      assert(title && title.trim().length > 0, 'stage iframe missing game title');
      const sandbox = await iframeLoc.getAttribute('sandbox');
      if (sandbox !== null) {
        assert(!sandbox.split(/\s+/).includes('allow-same-origin'), `sandbox weakened with allow-same-origin: ${sandbox}`);
      }
      const frameReady = await evalBounded(frame, () => Boolean(document.body), undefined, 3000);
      assert(frameReady, 'Frame evaluation failed');

      let extraSummary = '';
      if (isWide(vp) && stageBox.width < 390 && iframeBox.height > iframeBox.width) {
        const guestMetrics = await evalBounded(frame, () => ({
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
        }), undefined, 3000);
        assert(
          guestMetrics.innerWidth >= 390,
          `shrunk portrait guest innerWidth=${guestMetrics.innerWidth} < 390 (stage=${fmtBox(stageBox)}, iframe=${fmtBox(iframeBox)})`,
        );

        const cx = stageBox.x + stageBox.width / 2;
        const cy = stageBox.y + stageBox.height / 2;
        await engageFeedCardIfNeeded(page, stage, cx, cy);
        await installFrameInputProbe(frame);

        const samples = [];
        for (const [nx, ny] of [[0.25, 0.3], [0.75, 0.7]]) {
          const domX = iframeBox.x + iframeBox.width * nx;
          const domY = iframeBox.y + iframeBox.height * ny;
          const expectedX = ((domX - iframeBox.x) / iframeBox.width) * guestMetrics.innerWidth;
          const expectedY = ((domY - iframeBox.y) / iframeBox.height) * guestMetrics.innerHeight;
          await page.evaluate(() => { window.__plInputLog = []; });
          await evalBounded(frame, () => {
            window.__plInputLog = [];
            window.__probeFrameEvents = [];
          }, undefined, 3000);
          await page.mouse.move(domX, domY);
          await page.mouse.down();
          await page.mouse.up();
          let sampled = null;
          await waitUntil(async () => {
            const fEvents = await evalBounded(frame, () => window.__probeFrameEvents || [], undefined, 2000);
            const fLog = await evalBounded(frame, () => window.__plInputLog || [], undefined, 2000);
            sampled = extractGuestPointerPoint(fEvents, fLog);
            return Boolean(sampled);
          }, `sampled guest pointer coords missing at (${nx},${ny})`);
          assert(
            Math.abs(sampled.x - expectedX) <= 12 && Math.abs(sampled.y - expectedY) <= 12,
            `guest pointer coord mismatch at (${nx},${ny}): got (${sampled.x.toFixed(1)},${sampled.y.toFixed(1)}) expected (${expectedX.toFixed(1)},${expectedY.toFixed(1)}) guest=${guestMetrics.innerWidth}x${guestMetrics.innerHeight} iframe=${fmtBox(iframeBox)}`,
          );
          samples.push(`${sampled.x.toFixed(0)},${sampled.y.toFixed(0)}~${expectedX.toFixed(0)},${expectedY.toFixed(0)}`);
        }
        extraSummary = ` guest=${guestMetrics.innerWidth}x${guestMetrics.innerHeight} ptr=[${samples.join('; ')}]`;
      }

      summary.push(`feed ${vp.name}: nav=${fmtBox(navBox)} stage=${fmtBox(stageBox)} iframe=${fmtBox(iframeBox)} ratio=${(iframeBox.width / iframeBox.height).toFixed(3)} info=${fmtBox(infoBox)} sandbox=${JSON.stringify(sandbox)}${extraSummary}`);
    }, failures);
  } finally {
    await ctx.close();
  }
}

async function verifyFeedFocusAndRotation(browser, failures, summary) {
  for (const mobile of [false, true]) {
    const vp = mobile ? FEED_VPS[3] : FEED_VPS[0];
    const ctx = await createBoundedContext(browser, { viewport: { width: vp.width, height: vp.height }, hasTouch: mobile });
    const state = { page: await ctx.newPage() };
    const allowRef = { allow: true };
    await installWriteGuard(ctx, allowRef);
    try {
      await runCase(`feed-focus-${mobile ? 'mobile' : 'desktop'}`, state, async () => {
        const page = state.page;
        const { card, iframeLoc, frame } = await openActiveFeedCard(page);
        allowRef.allow = false;

        const feed = page.locator('.fb-feed').first();
        const stage = card.locator('.fb-game-stage').first();
        const nav = page.locator('.fb-nav').first();
        const likeBtn = card.getByRole('button', { name: /like/i }).first();
        const commentBtn = card.getByRole('button', { name: /comment/i }).first();

        await likeBtn.waitFor({ state: 'visible' });
        await commentBtn.waitFor({ state: 'visible' });
        const railBox = await likeBtn.boundingBox();
        assert(railBox && railBox.width > 0 && railBox.height > 0, 'missing Like button boundingBox');
        const beforeStage = await stage.boundingBox();
        assert(beforeStage, 'missing stage boundingBox');

        // FocusBall must be global within .fb-feed, not per-card inside section
        const globalBalls = feed.getByRole('button', { name: /Focus mode: hide game controls|Show game controls/i });
        const cardBalls = page.locator('[data-testid="feed-scroll"] section').getByRole('button', { name: /Focus mode: hide game controls|Show game controls/i });
        assert.equal(await globalBalls.count(), 1, `expected single global FocusBall in .fb-feed, got ${await globalBalls.count()}`);
        assert.equal(await cardBalls.count(), 0, `FocusBall must not be per-card inside section, got ${await cardBalls.count()}`);

        await iframeLoc.first().evaluate((el) => { window.__probeIframe = el; });
        const token = `g_${Date.now()}_${mobile ? 'm' : 'd'}`;
        await installFrameInputProbe(frame);
        await evalBounded(frame, (t) => { window.__probeGuest = t; }, token, 3000);
        await page.evaluate(() => {
          window.__PLAYLOOP_DEBUG__ = true;
          window.__plInputLog = [];
        });

        // Verify settled real guest engages via Play button and accepts separate down/up and key pair on desktop
        if (!mobile) {
          const cx = beforeStage.x + beforeStage.width / 2;
          const cy = beforeStage.y + beforeStage.height / 2;
          await engageFeedCardIfNeeded(page, stage, cx, cy);

          await page.evaluate(() => { window.__plInputLog = []; });
          await evalBounded(frame, () => {
            window.__plInputLog = [];
            window.__probeFrameEvents = [];
          }, undefined, 3000);

          await page.mouse.move(cx, cy);
          await page.mouse.down();
          await page.mouse.up();
          await waitUntil(async () => {
            const pLog = await evalBounded(page, () => window.__plInputLog || [], undefined, 2000);
            const fLog = await evalBounded(frame, () => window.__plInputLog || [], undefined, 2000);
            const fEvents = await evalBounded(frame, () => window.__probeFrameEvents || [], undefined, 2000);
            return hasDownAndUp([...pLog, ...fLog, ...fEvents]);
          }, 'desktop settled real guest did not accept down/up input');

          await page.evaluate(() => { window.__plInputLog = []; });
          await evalBounded(frame, () => {
            window.__plInputLog = [];
            window.__probeFrameEvents = [];
          }, undefined, 3000);

          await page.keyboard.down('ArrowRight');
          await page.keyboard.up('ArrowRight');
          await waitUntil(async () => {
            const pLog = await evalBounded(page, () => window.__plInputLog || [], undefined, 2000);
            const fLog = await evalBounded(frame, () => window.__plInputLog || [], undefined, 2000);
            const fEvents = await evalBounded(frame, () => window.__probeFrameEvents || [], undefined, 2000);
            return hasKeyDownAndUp([...pLog, ...fLog, ...fEvents]);
          }, 'desktop settled real guest did not accept key down/up pair');
        }

        const enterBtn = feed.getByRole('button', { name: /Focus mode: hide game controls/i }).first();
        await enterBtn.waitFor({ state: 'visible' });
        await (mobile ? enterBtn.tap() : enterBtn.click());

        await page.locator('[data-focus="true"]').first().waitFor({ state: 'attached' });
        const focusCount = await page.locator('[data-focus="true"]').count();
        assert(focusCount >= 1 && focusCount <= 2, `unexpected [data-focus=true] node count: ${focusCount}`);
        await waitUntil(async () => (await isHiddenOrInert(nav)) && (await isHiddenOrInert(likeBtn)) && (await isHiddenOrInert(commentBtn)), 'nav/social hidden in focus');

        const afterStage = await stage.boundingBox();
        assert(
          Math.abs(beforeStage.x - afterStage.x) <= 2
            && Math.abs(beforeStage.y - afterStage.y) <= 2
            && Math.abs(beforeStage.width - afterStage.width) <= 2
            && Math.abs(beforeStage.height - afterStage.height) <= 2,
          `stage rect shifted on focus: ${fmtBox(beforeStage)} -> ${fmtBox(afterStage)}`,
        );
        assert(await iframeLoc.first().evaluate((el) => el === window.__probeIframe), 'iframe DOM replaced on focus');
        assert.equal(await evalBounded(frame, () => window.__probeGuest, undefined, 3000), token, 'guest state reloaded on focus');

        if (mobile) {
          const rx = railBox.x + railBox.width / 2;
          const ry = railBox.y + railBox.height / 2;
          const hitOk = await page.evaluate(({ x, y }) => {
            const el = document.elementFromPoint(x, y);
            return Boolean(el && (el.closest('[data-testid="game-input"]') || el.closest('.fb-game-stage') || el.tagName === 'IFRAME'));
          }, { x: rx, y: ry });
          assert(hitOk, `former Like button point (${Math.round(rx)},${Math.round(ry)}) did not reach game input/stage`);

          await page.evaluate(() => { window.__plInputLog = []; });
          await evalBounded(frame, () => {
            window.__plInputLog = [];
            window.__probeFrameEvents = [];
          }, undefined, 3000);

          await page.touchscreen.tap(rx, ry);
          await waitUntil(async () => {
            const pLog = await evalBounded(page, () => window.__plInputLog || [], undefined, 2000);
            const fLog = await evalBounded(frame, () => window.__plInputLog || [], undefined, 2000);
            const fEvents = await evalBounded(frame, () => window.__probeFrameEvents || [], undefined, 2000);
            return hasDownAndUp([...pLog, ...fLog]) && hasDownAndUp([...fLog, ...fEvents]);
          }, 'former Like button point tap did not forward actual down and up to guest');
        }

        const exitBtn = feed.getByRole('button', { name: /Show game controls/i }).first();
        await exitBtn.waitFor({ state: 'visible' });
        await (mobile ? exitBtn.tap() : exitBtn.click());
        await waitUntil(
          async () => (await page.locator('[data-focus="true"]').count()) === 0
            && !(await isHiddenOrInert(nav))
            && (await likeBtn.isVisible())
            && (await commentBtn.isVisible()),
          'controls restored after exiting focus',
        );
        assert(await iframeLoc.first().evaluate((el) => el === window.__probeIframe), 'iframe replaced on restore');
        assert.equal(await evalBounded(frame, () => window.__probeGuest, undefined, 3000), token, 'guest state lost on restore');

        if (!mobile) {
          await enterBtn.click();
          await page.locator('[data-focus="true"]').first().waitFor({ state: 'attached' });
          await page.keyboard.press('Escape');
          await waitUntil(async () => (await page.locator('[data-focus="true"]').count()) === 0, 'Escape exits focus');
          assert(await iframeLoc.first().evaluate((el) => el === window.__probeIframe), 'Escape replaced iframe');
          assert.equal(await evalBounded(frame, () => window.__probeGuest, undefined, 3000), token, 'Escape reloaded guest state');
          await page.keyboard.press('Escape');
          assert(!(await isHiddenOrInert(nav)), 'second Escape preserves browsing');
        } else {
          await page.setViewportSize({ width: 844, height: 390 });
          assert.equal(await card.locator('.fb-game-stage iframe').count(), 1, 'landscape rotation duplicated/dropped iframe');
          assert(await iframeLoc.first().evaluate((el) => el === window.__probeIframe), 'landscape rotation replaced iframe');
          assert.equal(await evalBounded(frame, () => window.__probeGuest, undefined, 3000), token, 'landscape rotation reloaded guest state');
          const rotBox = await card.locator('.fb-game-stage').first().boundingBox();

          await page.setViewportSize({ width: 390, height: 844 });
          assert.equal(await card.locator('.fb-game-stage iframe').count(), 1, 'portrait rotation duplicated/dropped iframe');
          assert(await iframeLoc.first().evaluate((el) => el === window.__probeIframe), 'portrait rotation replaced iframe');
          assert.equal(await evalBounded(frame, () => window.__probeGuest, undefined, 3000), token, 'portrait rotation reloaded guest state');
          summary.push(`feed-focus mobile rotation stage@844x390=${fmtBox(rotBox)}`);
        }

        summary.push(`feed-focus ${mobile ? 'mobile' : 'desktop'}: stage=${fmtBox(beforeStage)}->${fmtBox(afterStage)} likePoint=${Math.round(railBox.x + railBox.width / 2)},${Math.round(railBox.y + railBox.height / 2)}`);
      }, failures);
    } finally {
      await ctx.close();
    }
  }
}

async function setupStudioContext(browser, vp, orientation = 'portrait') {
  const ctx = await createBoundedContext(browser, { viewport: { width: vp.width, height: vp.height }, hasTouch: !isWide(vp) });
  await ctx.addCookies([{ name: 'authjs.session-token', value: 'ui-fixture', url: CANONICAL_ORIGIN }]);
  await installWriteGuard(ctx, { allow: false });
  await ctx.route('**/api/**', (r) => {
    if (r.request().method() !== 'GET' && r.request().method() !== 'HEAD') return r.fallback();
    return r.fulfill({ status: 200, contentType: 'application/json', body: '{"data":null}' });
  });
  await ctx.route('**/api/studio/thread*', (r) => {
    if (r.request().method() !== 'GET' && r.request().method() !== 'HEAD') return r.fallback();
    return r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          threadId: THREAD_ID,
          game: { id: GAME_ID, title: 'Boundary Playtest', tags: [], publishedVersionId: VERSION_ID },
          lastBuild: null,
          nextPage: null,
          versions: [
            {
              id: VERSION_ID,
              versionNo: 1,
              artifactUrl: `http://127.0.0.1:3001/v/${ARTIFACT_SHA}.html`,
              orientation,
            },
          ],
          messages: [{ id: '1', role: 'user', content: 'Boundary test', details: null }],
        },
      }),
    });
  });
  await ctx.route('http://127.0.0.1:3001/v/**', (r) => {
    if (r.request().method() !== 'GET' && r.request().method() !== 'HEAD') return r.fallback();
    return r.fulfill({ status: 200, contentType: 'text/html', body: FIXTURE_HTML });
  });
  return ctx;
}

async function verifyStudio(browser, failures, summary) {
  if (READ_ONLY) {
    const vp = STUDIO_VPS[0];
    const ctx = await setupStudioContext(browser, vp, 'portrait');
    const state = { page: await ctx.newPage() };
    try {
      await runCase(`studio-baseline-${vp.name}`, state, async () => {
        const page = state.page;
        await page.goto(`${CANONICAL_ORIGIN}/studio?thread=${THREAD_ID}`, { waitUntil: 'domcontentloaded' });
        const allPreviews = page.locator('iframe[title="Game preview"], iframe[title="Game preview (desktop)"]');
        await waitUntil(async () => (await allPreviews.count()) >= 1, 'baseline studio preview iframes', 20000);
        const totalCount = await allPreviews.count();
        let visibleIdx = -1;
        let visibleCount = 0;
        let hiddenCount = 0;
        for (let i = 0; i < totalCount; i += 1) {
          if (await allPreviews.nth(i).isVisible()) {
            if (visibleIdx === -1) visibleIdx = i;
            visibleCount += 1;
          } else {
            hiddenCount += 1;
          }
        }
        assert(totalCount >= 2, `expected baseline studio iframe count >= 2 (including hidden), got ${totalCount}`);
        assert(hiddenCount >= 1, `expected >= 1 hidden baseline studio iframe, got ${hiddenCount}`);
        assert(visibleCount >= 1 && visibleIdx >= 0, 'expected >= 1 visible baseline studio iframe');

        const visibleLoc = allPreviews.nth(visibleIdx);
        await waitRenderedFrame(visibleLoc, 20000);
        const visibleBox = await assertNotClipped(visibleLoc, vp, 'baseline visible studio iframe');
        assert(visibleBox.width >= 150 && visibleBox.height >= 200, `baseline visible preview too small: ${JSON.stringify(visibleBox)}`);
        const title = await visibleLoc.getAttribute('title');
        summary.push(`[BASELINE] studio ${vp.name}: totalCount=${totalCount} visibleCount=${visibleCount} hiddenCount=${hiddenCount} visibleTitle=${JSON.stringify(title)} box=${fmtBox(visibleBox)} ratio=${(visibleBox.width / visibleBox.height).toFixed(3)}`);
      }, failures);
    } finally {
      await ctx.close();
    }
    return;
  }

  const studioConfigs = [
    ...STUDIO_VPS.map((vp) => ({ vp, orientation: 'portrait' })),
    { vp: STUDIO_VPS[0], orientation: 'landscape' },
    { vp: STUDIO_VPS[1], orientation: 'landscape' },
    { vp: STUDIO_VPS[2], orientation: 'landscape' },
  ];

  for (const { vp, orientation } of studioConfigs) {
    const ctx = await setupStudioContext(browser, vp, orientation);
    const state = { page: await ctx.newPage() };
    try {
      await runCase(`studio-${orientation}-${vp.name}`, state, async () => {
        const page = state.page;
        await page.goto(`${CANONICAL_ORIGIN}/studio?thread=${THREAD_ID}`, { waitUntil: 'domcontentloaded' });
        const allPreviewIframes = page.locator('iframe[title^="Game preview"]');
        const iframeLoc = page.locator('iframe[title="Game preview"]');
        const frame = await waitRenderedFrame(iframeLoc);
        await waitGuestSettled(frame);

        assert.equal(await allPreviewIframes.count(), 1, `expected single preview iframe, got ${await allPreviewIframes.count()}`);
        assert.equal(await iframeLoc.count(), 1, `expected single Game preview iframe, got ${await iframeLoc.count()}`);
        assert(await iframeLoc.first().isVisible(), 'studio preview iframe not visible');

        const box = await assertNotClipped(iframeLoc.first(), vp, `studio ${orientation} preview iframe`);
        const stageBox = await page.locator('.fb-preview-stage').first().boundingBox();
        assert(
          stageBox
            && box.x >= stageBox.x - 2
            && box.y >= stageBox.y - 2
            && box.x + box.width <= stageBox.x + stageBox.width + 2
            && box.y + box.height <= stageBox.y + stageBox.height + 2,
          `iframe ${fmtBox(box)} outside .fb-preview-stage ${fmtBox(stageBox)}`,
        );

        const ratio = box.width / box.height;
        if (orientation === 'portrait') {
          assert(Math.abs(ratio - 390 / 844) <= 0.03, `bad portrait aspect ratio ${ratio.toFixed(3)}`);
          if (vp.width === 1920) assert(box.height >= 500, `desktop portrait preview height too small: ${box.height}`);
        } else {
          assert(box.width > box.height && ratio >= 1.5 && ratio <= 2.25, `bad landscape aspect ratio ${ratio.toFixed(3)} (${fmtBox(box)})`);
          if (vp.width === 1920) assert(box.width >= 500 && box.height >= 250, `desktop landscape preview too small: ${fmtBox(box)}`);
        }

        const topBtn = frame.locator('#top-btn');
        const botBtn = frame.locator('#bot-btn');
        await topBtn.waitFor({ state: 'visible' });
        await botBtn.waitFor({ state: 'visible' });
        await topBtn.click();
        assert.equal(await topBtn.getAttribute('data-state'), 'on', 'top-corner control failed to toggle');
        await botBtn.click();
        assert.equal(await botBtn.getAttribute('data-state'), 'on', 'bottom-corner control failed to toggle');

        const nav = page.locator('.fb-nav').first();
        if (isWide(vp)) {
          if ((await nav.count()) > 0) assert(await nav.isVisible(), 'studio desktop rail missing');
        } else {
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'mobile studio horizontal overflow');
          if ((await nav.count()) > 0) assert(await isHiddenOrInert(nav), 'desktop studio rail visible on mobile');
        }

        summary.push(`studio ${orientation} ${vp.name}: stage=${fmtBox(stageBox)} iframe=${fmtBox(box)} ratio=${ratio.toFixed(3)}`);
      }, failures);
    } finally {
      await ctx.close();
    }
  }

  const ctx = await setupStudioContext(browser, STUDIO_VPS[2], 'portrait');
  const state = { page: await ctx.newPage() };
  try {
    await runCase('studio-lifecycle-rotation', state, async () => {
      const page = state.page;
      const sel = 'iframe[title="Game preview"]';
      await page.goto(`${CANONICAL_ORIGIN}/studio?thread=${THREAD_ID}`, { waitUntil: 'domcontentloaded' });
      const iframeLoc = page.locator(sel);
      let frame = await waitRenderedFrame(iframeLoc);
      await waitGuestSettled(frame);

      await iframeLoc.first().evaluate((el) => { window.__studioIframe = el; });
      await evalBounded(frame, () => { window.__studioToken = 'alive'; }, undefined, 3000);
      await frame.locator('#top-btn').click();
      await frame.locator('#bot-btn').click();
      assert.equal(await frame.locator('#top-btn').getAttribute('data-state'), 'on');
      assert.equal(await frame.locator('#bot-btn').getAttribute('data-state'), 'on');

      await page.setViewportSize({ width: 1920, height: 941 });
      await page.setViewportSize({ width: 844, height: 390 });
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await iframeLoc.count(), 1, 'studio resize changed iframe count');
      assert(await iframeLoc.first().evaluate((el) => el === window.__studioIframe), 'studio resize replaced iframe DOM');
      assert.equal(await evalBounded(frame, () => window.__studioToken, undefined, 3000), 'alive', 'studio resize reloaded iframe');
      assert.equal(await frame.locator('#top-btn').getAttribute('data-state'), 'on', 'resize lost top control state');
      assert.equal(await frame.locator('#bot-btn').getAttribute('data-state'), 'on', 'resize lost bottom control state');

      const ta = page.locator('textarea').first();
      await ta.waitFor({ state: 'visible' });
      await ta.click();

      const hideBtn = page.getByRole('button', { name: /hide/i }).first();
      await hideBtn.waitFor({ state: 'visible' });
      await hideBtn.tap();
      await waitUntil(async () => isHiddenOrInert(iframeLoc), 'studio preview did not hide on Hide');

      const showBtn = page.getByRole('button', { name: /show/i }).first();
      await showBtn.waitFor({ state: 'visible' });
      await showBtn.tap();
      frame = await waitRenderedFrame(iframeLoc);
      assert(await iframeLoc.first().evaluate((el) => el === window.__studioIframe), 'mobile Hide/Show replaced iframe');
      assert.equal(await evalBounded(frame, () => window.__studioToken, undefined, 3000), 'alive', 'mobile Hide/Show reloaded iframe');
      assert.equal(await frame.locator('#top-btn').getAttribute('data-state'), 'on', 'Hide/Show lost top control state');
      assert.equal(await frame.locator('#bot-btn').getAttribute('data-state'), 'on', 'Hide/Show lost bottom control state');

      const afterShowBox = await iframeLoc.first().boundingBox();
      await page.getByRole('button', { name: /restart/i }).first().click();
      await waitUntil(async () => {
        const f = await (await iframeLoc.first().elementHandle())?.contentFrame();
        if (!f) return false;
        return evalBounded(f, () => (
          window.__studioToken === undefined
          && document.querySelector('#top-btn')?.getAttribute('data-state') === 'off'
          && document.querySelector('#bot-btn')?.getAttribute('data-state') === 'off'
        ), undefined, 3000).catch(() => false);
      }, 'Restart did not reload studio iframe');

      frame = await waitRenderedFrame(iframeLoc);
      assert.equal(await frame.locator('#top-btn').textContent(), 'Top off');
      assert.equal(await frame.locator('#bot-btn').textContent(), 'Bottom off');
      summary.push(`studio-lifecycle: restored=${fmtBox(afterShowBox)} restartReset=ok`);
    }, failures);
  } finally {
    await ctx.close();
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const failures = [];
  const summary = [];
  try {
    if (!READ_ONLY) {
      for (const vp of FEED_VPS) await verifyFeedViewport(browser, vp, failures, summary);
      await verifyFeedFocusAndRotation(browser, failures, summary);
    }
    await verifyStudio(browser, failures, summary);
    if (summary.length) {
      console.log('=== MEASURED GEOMETRY SUMMARY ===');
      for (const line of summary) console.log(line);
    }
    if (failures.length) throw new Error(`${failures.length} check(s) failed:\n- ${failures.join('\n- ')}`);
    console.log(`PASS (${READ_ONLY ? 'READ_ONLY baseline' : 'full suite'}) against ${CANONICAL_ORIGIN}`);
  } finally {
    await browser.close();
  }
}

await main();

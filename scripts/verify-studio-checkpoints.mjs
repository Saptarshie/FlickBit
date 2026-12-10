// Run against an isolated Next server. Studio API and preview responses are deterministic fixtures.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = new URL(process.env.STUDIO_VERIFY_ORIGIN ?? 'http://127.0.0.1:3117');
assert.equal(origin.hostname, '127.0.0.1', 'Use an isolated loopback instance');
assert.notEqual(origin.port, '3000', 'Do not use the live Studio listener');
const threadId = '22222222-2222-4222-8222-222222222222';
const jobId = '33333333-3333-4333-8333-333333333333';
const nextJobId = '44444444-4444-4444-8444-444444444444';
const gameId = '55555555-5555-4555-8555-555555555555';
const sha = '1'.repeat(64);
const previewUrl = `http://127.0.0.1:3001/v/${sha}.html`;
const brief = 'GRIDLOCK: tap to switch the intersection signals without causing a crash';
const request = { prompt: brief, model: 'z-ai/glm-5.3-flash', thinking: 'medium', templateId: null };
const frame = (type, data) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
const browser = await chromium.launch();
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport });
    await page.context().addCookies([{ name: 'authjs.session-token', value: 'ui-fixture', url: origin.origin }]);
    page.setDefaultTimeout(10_000);
    const builds = [], checks = [], errors = [];
    let legacy = false;
    const recovery = () => ({ id: jobId, traceId: jobId, status: 'failed', active: false, request,
      error: { message: 'Coding timed out' }, resumeStage: legacy ? null : 'generating', canRestart: legacy });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/**', (route) => route.fulfill({ json: { data: null } }));
    await page.route('**/api/studio/thread?*', (route) => route.fulfill({ json: { data: {
      threadId, game: null, lastBuild: recovery(), nextPage: null, versions: [],
      messages: [{ id: '1', role: 'user', content: brief, details: null }],
    } } }));
    await page.route('**/api/studio/clarify', async (route) => {
      const body = route.request().postDataJSON();
      checks.push(body);
      await route.fulfill({ json: { ready: false, questions: [], threadId, recovery: recovery(),
        ...(body.prompt === 'please pick up where you left off' && !legacy ? { resumeJobId: jobId } : {}) } });
    });
    await page.route('**/api/studio/generate', (route) => {
      builds.push(route.request().postDataJSON());
      const session = frame('session', { threadId, traceId: nextJobId, jobId: nextJobId });
      return route.fulfill({ contentType: 'text/event-stream', body: session + (builds.length === 1
        ? frame('progress', { stage: 'generating', message: 'Resuming…' })
        : frame('complete', { gameId, threadId, versionId: nextJobId, artifactUrl: previewUrl,
          metadata: { title: 'GRIDLOCK', tags: ['traffic'] } })) });
    });
    await page.route(`**/v/${sha}.html*`, (route) => route.fulfill({ contentType: 'text/html',
      body: '<button onclick="this.textContent=\'Green\'">Switch light</button>' }));
    await page.goto(new URL(`/studio?thread=${threadId}`, origin).href);
    await page.getByText(/Saved progress\. Next:/).waitFor();
    const resume = page.getByRole('button', { name: 'Resume build', exact: true });
    await resume.click();
    await page.getByText(/stream ended before a result/).waitFor();
    assert.equal(builds[0]?.resumeJobId, jobId);
    assert.equal(builds[0]?.prompt, brief);
    assert.equal(builds[0]?.thinking, 'medium');
    assert.equal(await resume.count(), 0, 'A dropped connection needs a status check, not an unverified retry');
    await page.getByRole('button', { name: 'Check saved attempt' }).click();
    await resume.waitFor();
    const input = page.locator('textarea');
    const send = page.getByRole('button', { name: 'Build game', exact: true });
    await input.fill('please pick up where you left off');
    await send.click();
    const preview = page.frameLocator(`iframe[src*="${sha}"]:visible`);
    await preview.getByRole('button', { name: 'Switch light' }).click();
    await preview.getByRole('button', { name: 'Green' }).waitFor();
    const normalize = (build) => ({ ...build, restartFromBrief: build.restartFromBrief ?? false });
    assert.deepEqual(normalize(builds[1]), normalize(builds[0]));
    assert.equal(checks[0]?.prompt, 'please pick up where you left off');

    legacy = true;
    await page.reload();
    const rebuild = page.getByRole('button', { name: 'Rebuild from saved brief', exact: true });
    await rebuild.waitFor();
    assert.equal(await resume.count(), 0);
    await input.fill('please pick up where you left off');
    await send.click();
    await page.getByText('No build checkpoint exists. Rebuilding will start from the saved brief.').waitFor();
    await rebuild.click();
    await page.getByText(/v1.*GRIDLOCK/).waitFor();
    assert.equal(builds.length, 3);
    assert.equal(builds[2]?.restartFromBrief, true);
    assert.equal(builds[2]?.prompt, brief);
    assert.deepEqual(errors, []);
    console.log(`${viewport.width}x${viewport.height}: resume, disconnect recovery, typed continuation, explicit legacy rebuild, interactive preview`);
    await page.close();
  }
} finally { await browser.close(); }

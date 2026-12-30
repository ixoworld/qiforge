// Build @ixo/qiforge-provisioning first. Resolve optional Playwright locally or via NODE_PATH.
// Run with node docs/studio/consent-browser.mjs. No providers or servers are contacted.
import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { browserFixture } from '../../packages/qiforge-provisioning/scripts/browser-fixture.mjs';
const { URL, Headers, Request, Response } = globalThis;
const { chromium } = createRequire(import.meta.url)('playwright');
const out = (name) => fileURLToPath(new URL(name, import.meta.url));
const studio = 'https://studio.example.test';
const hub = 'https://test.auth.ixo.earth';
const browser = await chromium.launch({
  args: [
    '--host-resolver-rules=MAP * ~NOTFOUND',
    '--disable-background-networking',
  ],
});
const results = [];
const receipt = {
  issue: 'IXO-7296',
  timeUTC: new Date().toISOString(),
  browser: 'Chromium ' + browser.version(),
  mode: 'Intercepted HTTPS navigation with a simulated Hub and synthetic owners. No deployed callback, real identity, signatures, or cloud actions.',
  results,
};
let blocked = 0;
async function isolated(fixture, mobile = false, cancelLogin = false) {
  const viewport = mobile
    ? { width: 390, height: 844 }
    : { width: 1280, height: 900 };
  const context = await browser.newContext({
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  });
  const logs = [];
  let callback;
  const page = await context.newPage();
  // Intercept every redirect hop. Playwright context.route handles just the first.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Fetch.enable');
  cdp.on(
    'Fetch.requestPaused',
    async ({ requestId, request: req, resourceType }) => {
      const u = new URL(req.url);
      if (resourceType !== 'Document' || ![studio, hub].includes(u.origin)) {
        if (u.pathname !== '/favicon.ico') blocked++;
        return cdp.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 204,
        });
      }
      const headers = new Headers(req.headers);
      if (req.method === 'POST')
        assert.equal(headers.get('origin'), studio, 'Browser Origin missing');
      if (u.pathname === '/consent/callback') callback = req.url;
      let response = await fixture.fetch(
        new Request(req.url, {
          method: req.method,
          headers,
          body: req.postData,
        }),
      );
      if (cancelLogin && u.origin === hub) {
        const cb = new URL(response.headers.get('location'));
        cb.searchParams.delete('code');
        cb.searchParams.set('error', 'access_denied');
        response = Response.redirect(cb, 303);
      }
      await cdp.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: response.status,
        responseHeaders: [...response.headers].map(([name, value]) => ({
          name,
          value,
        })),
        body: Buffer.from(await response.arrayBuffer()).toString('base64'),
      });
    },
  );
  page.setDefaultTimeout(6000);
  page.on('console', (msg) => logs.push(msg.text()));
  return { page, context, viewport, logs, callback: () => callback };
}
const forbidden =
  /secret:\/\/|review-only|sessionMnemonic|code_verifier|edSigningMnemonic|matrixMnemonic|fixture-[A-Za-z0-9_-]{43}|Bearer\s+/i;
async function safe(page, logs) {
  assert.equal(
    await page.evaluate(
      () =>
        globalThis.document.documentElement.scrollWidth <=
        globalThis.innerWidth,
    ),
    true,
    'Horizontal scrolling',
  );
  assert.equal(
    forbidden.test([await page.content(), ...logs].join(' ')),
    false,
    'Sensitive material exposed',
  );
  const cdp = await page.context().newCDPSession(page);
  const history = await cdp.send('Page.getNavigationHistory');
  await cdp.detach();
  assert.equal(
    history.entries.some(
      ({ url }) =>
        forbidden.test(url) || /\?(code|state)=|\/consent\/start\//.test(url),
    ),
    false,
    'Unclean history',
  );
}
async function run(mode) {
  const f = await browserFixture({ wrongOwner: mode === 'wrong-owner' });
  const mobile = mode === 'cancel';
  const cancelLogin = mode === 'cancel-login';
  const b = await isolated(f, mobile, cancelLogin);
  const { context, page, viewport, logs } = b;
  try {
    const res = await page.goto(f.url);
    const expected = mode === 'wrong-owner' ? 403 : 200;
    assert.equal(res.status(), expected);
    if (mode === 'wrong-owner' || cancelLogin) {
      assert.equal(
        (await f.status()).status,
        cancelLogin ? 'cancelled' : 'denied',
      );
      assert.equal((await context.cookies()).length, 0);
      assert.equal(await page.locator('form').count(), 0);
      assert.equal(
        (await page.innerText('body')).includes('Qi Cold Chain'),
        false,
      );
      await safe(page, logs);
      results.push({ mode, status: 'pass', http: expected });
      return;
    }
    assert.ok(
      page.url() === studio + '/consent/review/studio-test',
      'Review URL mismatch',
    );
    assert.equal((await f.status()).status, 'review');
    assert.equal(res.headers()['cache-control'].includes('no-store'), true);
    const jar = await context.cookies();
    assert.equal(jar.length, 1);
    assert.ok(jar[0].secure && jar[0].httpOnly && jar[0].sameSite === 'Lax');
    const text = await page.innerText('body');
    for (const label of [
      '0.37 test IXO',
      '0.25 funding',
      '0.12 in fees',
      'Qi Cold Chain',
      '0 PAY',
      '20 steps',
      'Pandora',
    ])
      assert.ok(text.includes(label), label);
    await safe(page, logs);
    if (mode === 'approve' || mobile) {
      const path = 'consent-' + (mobile ? 'mobile' : 'desktop') + '.png';
      await page.screenshot({ path: out(path), fullPage: true });
      const summary = page.locator('summary').first();
      await summary.focus();
      await page.keyboard.press('Enter');
      const steps = page.locator('details details');
      assert.equal(await steps.count(), 20);
      await steps.nth(1).locator('summary').click();
      assert.ok((await steps.nth(1).innerText()).includes('MsgSend'));
      await safe(page, logs);
      await summary.click();
    }
    if (mode === 'approve') {
      const other = await isolated(f);
      try {
        const foreign = await other.page.goto(page.url());
        assert.equal(foreign.status(), 403);
        assert.equal(await other.page.locator('form').count(), 0);
        await safe(other.page, other.logs);
        assert.equal((await f.status()).status, 'review');
        results.push({
          mode: 'separate browser without consent cookie',
          status: 'pass',
          http: 403,
        });
      } finally {
        await other.context.close();
      }
    }
    if (mode === 'stale') f.expire();
    const [decision] = await Promise.all([
      page.waitForNavigation(),
      page
        .getByRole('button', { name: mobile ? 'Cancel' : 'Approve plan' })
        .click(),
    ]);
    const state = await f.status();
    assert.equal(decision.status(), mode === 'stale' ? 403 : 200);
    assert.equal(
      state.status,
      mode === 'approve' ? 'approved' : mobile ? 'cancelled' : 'denied',
    );
    assert.equal(state.resumable, mode !== 'approve');
    assert.equal((await context.cookies()).length, 0);
    assert.deepEqual(Object.keys(state).sort(), [
      'resumable',
      'runId',
      'status',
    ]);
    await safe(page, logs);
    results.push({
      mode,
      status: 'pass',
      viewport,
      decision: state.status,
      resumable: state.resumable,
      reviewChecks:
        'Budget, service, cookie restrictions, history, layout, logs and agent status',
      ...(mode === 'stale'
        ? {}
        : {
            details: '20 steps, keyboard expansion, unsigned transfer preview',
          }),
    });
    if (mode === 'approve') {
      const replay = await page.goto(b.callback());
      assert.equal(replay.status(), 403);
      await safe(page, logs);
      assert.equal((await f.status()).status, 'approved');
      const reuse = await page.goto(f.url);
      assert.equal(reuse.status(), 403);
      await safe(page, logs);
      results.push({
        mode: 'callback replay and handoff reuse',
        status: 'pass',
        http: 403,
      });
    }
  } finally {
    await context.close();
  }
}
try {
  for (const mode of [
    'approve',
    'cancel',
    'stale',
    'wrong-owner',
    'cancel-login',
  ])
    await run(mode);
  assert.equal(blocked, 0);
  receipt.unexpectedRequests = blocked;
  await writeFile(
    out('consent-browser.json'),
    JSON.stringify(receipt, null, 2) + '\n',
  );
} finally {
  await browser.close();
}

import { createHash } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import raw from '../fixtures/cold-chain.json' with { type: 'json' };
import { planDigest } from '../src/canonical.js';
import { PlanSchema, type AuthorityRequest } from '../src/contracts.js';
import {
  createStudioConsent,
  createAuthHubConsentAuth,
  createMemoryConsentStore,
  durableConsentStore,
  type ConsentStore,
  type ConsentAuth,
  type ConsentEffect,
} from '../src/consent.js';

const origin = 'https://studio.example.test';
const time = 1_800_000_000;
const plan = PlanSchema.parse(raw);
const review = plan.actions.map(({ id }) => ({
  step: id,
  actionId: id,
  inputDigest: plan.artifacts.app,
}));
const session = {
  did: plan.ownerDid,
  sessionId: 'private-session-id',
  expiresAt: time + 200,
};
const getCookie = (res: Response) =>
  res.headers.get('set-cookie')!.split(';')[0]!;
async function fixture(
  store: ConsentStore = createMemoryConsentStore(),
  schedule: ConsentEffect[] = review,
) {
  const auth = {
    exchange: vi.fn<ConsentAuth['exchange']>(async () => session),
    active: vi.fn<ConsentAuth['active']>(async () => true),
  };
  const now = vi.fn(() => time);
  const app = createStudioConsent({ origin, store, auth, now });
  const request: AuthorityRequest = {
    version: 1,
    runId: 'qa-run',
    planDigest: await planDigest(plan),
    ownerDid: plan.ownerDid,
    chainId: 'pandora-8',
    agentDid: 'did:web:agent.example.test',
    audience: 'did:web:studio.example.test',
    actionIds: plan.actions.map((a) => a.id),
    maxSpendUixo: 370000,
    nonce: 'fresh-approval-000',
    expiresAt: time + 300,
  };
  const handoff = await app.start(plan, request, schedule);
  const get = async (url: string, cookie = '') => {
    const result = await app.fetch(new Request(url, { headers: { cookie } }));
    const location = result.headers.get('location');
    if (location?.startsWith(origin + '/consent/result/')) {
      expect(result.status).toBe(303);
      expect(result.headers.get('referrer-policy')).toBe('no-referrer');
      expect(new URL(location).search).toBe('');
      return app.fetch(new Request(location));
    }
    return result;
  };
  const res = await get(handoff.url);
  const first = getCookie(res);
  const login = new URL(res.headers.get('location')!);
  const q = login.searchParams;
  const url = q.get('redirect_uri') + '?code=test-once&state=' + q.get('state');
  const complete = async () => {
    const next = await get(url, first);
    expect(next.headers.get('referrer-policy')).toBe('no-referrer');
    const cookie = getCookie(next);
    const page = next.headers.get('location')!;
    const response = await get(page, cookie);
    const html = await response.text();
    const csrf = /name="csrf" value="([^"]+)"/.exec(html)?.[1];
    const submit = (decision = 'approve', from = origin, token = csrf) =>
      app.fetch(
        new Request(page, {
          method: 'POST',
          headers: {
            cookie,
            origin: from,
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: 'decision=' + decision + '&csrf=' + token,
        }),
      );
    return { page, response, html, submit, cookie };
  };
  return {
    auth,
    app,
    store,
    request,
    handoff,
    first,
    get,
    login,
    url,
    complete,
    now,
  };
}

describe('Owner handoff', () => {
  it('uses a remote, per-browser PKCE callback with cookie rotation and a one-use decision', async () => {
    const {
      app,
      store,
      request,
      handoff,
      get,
      auth,
      login,
      url,
      first,
      complete,
    } = await fixture();
    expect(login.origin + login.pathname).toBe(
      'https://test.auth.ixo.earth/api/auth/login',
    );
    const q = login.searchParams;
    expect(q.get('redirect_uri')).toBe(origin + '/consent/callback');
    expect(q.get('scope')).toBe('email');
    expect(q.get('code_challenge_method')).toBe('S256');
    for (const bad of [
      handoff.url,
      url + 'x',
      url + '&code=other',
      url + '&state=other',
    ]) {
      expect((await get(bad, first)).status).toBe(403);
    }
    expect((await get(url)).status).toBe(403);
    expect(auth.exchange).not.toHaveBeenCalled();
    const { html, submit, response, page, cookie } = await complete();
    expect(cookie).not.toBe(first);
    expect((await get(url, first)).status).toBe(403);
    expect((await get(page, first)).status).toBe(403);
    expect((await get(page)).status).toBe(403);
    expect(auth.exchange).toHaveBeenCalledOnce();
    const payload = auth.exchange.mock.calls[0]![0];
    expect(
      createHash('sha256').update(payload.verifier).digest('base64url'),
    ).toBe(q.get('code_challenge'));
    expect(payload.redirectUri).toBe(q.get('redirect_uri'));
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('referrer-policy')).toBe('same-origin');
    expect((await submit('approve', 'null')).status).toBe(403);
    expect(response.headers.get('content-security-policy')).toContain(
      "frame-ancestors 'none'",
    );
    expect(page).toBe(origin + '/consent/review/qa-run');
    for (const field of [
      plan.ownerDid,
      plan.oracleDid,
      request.agentDid,
      request.audience,
      request.planDigest,
      '0.37 test IXO',
      plan.services[0]!.name,
      ...review.map((e) => e.inputDigest),
    ])
      expect(html).toContain(field);
    for (const field of [
      payload.code,
      payload.verifier,
      session.sessionId,
      request.nonce,
      ...Object.values(plan.secretRefs),
    ])
      expect(html).not.toContain(field);
    expect((await submit('approve', 'https://elsewhere.example')).status).toBe(
      403,
    );
    expect((await submit('approve', origin, 'wrong')).status).toBe(403);
    expect(await app.approved(plan, request, review)).toBe(false);
    const answers = await Promise.all([submit(), submit()]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(await app.approved(plan, request, review)).toBe(true);
    expect(await app.status(request.runId)).toEqual({
      runId: 'qa-run',
      status: 'approved',
      resumable: false,
    });
    const remaining = await store.read(request.runId);
    for (const key of ['csrf', 'cookie', 'verifier', 'ticket', 'state'])
      expect(remaining).not.toHaveProperty(key);
    expect(
      await app.approved(
        { ...plan, profile: { ...plan.profile, name: 'edited' } },
        request,
        review,
      ),
    ).toBe(false);
    expect(
      await app.approved(
        plan,
        { ...request, audience: 'did:web:other.test' },
        review,
      ),
    ).toBe(false);
    expect(await app.approved(plan, request, [...review].reverse())).toBe(
      false,
    );
    expect(await app.approved(plan, request)).toBe(false);
    auth.active.mockResolvedValue(false);
    expect(await app.approved(plan, request, review)).toBe(false);
  });
  it('fails closed on an exchanged wallet mismatch, stale broker, and a provider returning an error', async () => {
    for (const exchange of [
      async () => ({ ...session, did: plan.oracleDid }),
      async () => ({ ...session, expiresAt: time }),
      async () => {
        throw Error('no-sensitive-echo');
      },
    ]) {
      const { get, app, url, auth, first } = await fixture();
      auth.exchange.mockImplementation(exchange);
      const res = await get(url, first);
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain('no-sensitive-echo');
      expect((await app.status('qa-run')).resumable).toBe(true);
    }
  });
  it('binds the exact interleaved schedule and escapes user-controlled details', async () => {
    const steps: ConsentEffect[] = [
      ...review,
      {
        ...review[0]!,
        step: 'confirm',
        publicDetails: '<script>alert(1)</script>',
      },
    ];
    const { app, complete, request } = await fixture(
      createMemoryConsentStore(),
      steps,
    );
    const { html, submit } = await complete();
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect((await submit()).status).toBe(200);
    expect(await app.approved(plan, request, steps)).toBe(true);
    steps[steps.length - 1]!.publicDetails = 'changed';
    expect(await app.approved(plan, request, steps)).toBe(false);
    steps[steps.length - 1]!.publicDetails = 'secret://test/account';
    await expect(
      app.start(plan, { ...request, runId: 'other' }, steps),
    ).rejects.toThrow();
  });
  it('rejects a revoked browser session between review and decision', async () => {
    const { complete, app, auth, request } = await fixture();
    const { submit } = await complete();
    auth.active.mockResolvedValue(false);
    expect((await submit()).status).toBe(403);
    expect(await app.status(request.runId)).toEqual({
      runId: request.runId,
      status: 'denied',
      resumable: true,
    });
  });
  it('rejects callbacks racing to claim one exchange', async () => {
    const { get, url, first, auth } = await fixture();
    const responses = await Promise.all([get(url, first), get(url, first)]);
    expect(responses.map((r) => r.status).sort()).toEqual([303, 403]);
    expect(auth.exchange).toHaveBeenCalledOnce();
  });
  it('cancels at Auth Hub or at review, and resumes only the immutable run', async () => {
    for (const atHub of [true, false]) {
      const { app, get, first, url, request, complete } = await fixture();
      const result = atHub
        ? await get(url.replace('code=test-once', 'error=access_denied'), first)
        : await (await complete()).submit('cancel');
      expect(result.status).toBe(200);
      expect(await app.status(request.runId)).toEqual({
        runId: 'qa-run',
        status: 'cancelled',
        resumable: true,
      });
      const changed = { ...request, nonce: 'fresh-approval-001' };
      await expect(app.start(plan, request, review)).rejects.toThrow();
      await expect(
        app.start(plan, { ...changed, agentDid: 'did:web:other.test' }, review),
      ).rejects.toThrow();
      await expect(app.start(plan, changed, review.slice(1))).rejects.toThrow();
      await expect(app.start(plan, changed, review)).resolves.toHaveProperty(
        'url',
      );
      expect((await get(url, first)).status).toBe(403);
    }
  });
  it('rejects localhost callbacks, mismatched caps and handoffs over ten minutes', async () => {
    const { app, auth, store, request } = await fixture();
    for (const address of [
      'http://app.test',
      'https://localhost',
      'https://127.0.0.1',
      'https://app.example/path',
    ])
      expect(() =>
        createStudioConsent({ origin: address, auth, store }),
      ).toThrow();
    for (const patch of [
      { maxSpendUixo: 0 },
      { expiresAt: time + 601 },
      { expiresAt: time },
      { ownerDid: plan.oracleDid },
    ])
      await expect(
        app.start(plan, { ...request, runId: 'run2', ...patch }, review),
      ).rejects.toThrow();
  });
  it('expires and scrubs pending exchanges in transactional storage', async () => {
    const state = new Map<string, unknown>();
    const alarm = vi.fn(async (_time: number) => {});
    const tx = {
      get: async <T>(id: string) => state.get(id) as T | undefined,
      put: async (id: string, v: unknown) => {
        state.set(id, v);
      },
      setAlarm: alarm,
    };
    const store = durableConsentStore({
      ...tx,
      transaction: (body) => body(tx),
    });
    const { app, request, now, first, url, get } = await fixture(store);
    expect(alarm).toHaveBeenCalledWith(request.expiresAt * 1000);
    now.mockReturnValue(request.expiresAt);
    expect((await get(url, first)).status).toBe(403);
    expect((await app.status(request.runId)).status).toBe('expired');
    expect(await store.read(request.runId)).not.toHaveProperty('verifier');
  });
  it('requests the narrowest non-key scope and rejects a widened response', async () => {
    const { app, request } = await fixture();
    expect(await app.approved(plan, request, review)).toBe(false);
    const data = {
      code: 'abc',
      verifier: 'local-only',
      redirectUri: origin + '/consent/callback',
    };
    const response = {
      address: plan.ownerDid.slice(8),
      did: plan.ownerDid,
      scope: 'email',
      email: 'discard@example.test',
      sessionMnemonic: null,
      edSigningMnemonic: null,
      sessionAuthenticatorId: null,
      matrixMnemonic: null,
    };
    const transport = vi.fn<typeof fetch>(async () => Response.json(response));
    const auth = createAuthHubConsentAuth({
      allowEmailScope: true,
      sessionFor: async () => ({
        sessionId: session.sessionId,
        expiresAt: session.expiresAt,
      }),
      active: async () => true,
      transport,
    });
    expect(await auth.exchange(data)).toEqual(session);
    const [input, init] = transport.mock.calls[0]!;
    const target = new URL(String(input));
    expect(target.origin + target.pathname).toBe(
      'https://test.auth.ixo.earth/api/auth/exchange',
    );
    expect(target.searchParams.get('redirect_uri')).toBe(data.redirectUri);
    expect(init?.redirect).toBe('error');
    for (const patch of [
      { scope: 'session email' },
      { edSigningMnemonic: 'sensitive' },
      { address: plan.oracleDid.slice(8) },
    ]) {
      transport.mockResolvedValueOnce(Response.json({ ...response, ...patch }));
      await expect(auth.exchange(data)).rejects.toThrow(
        'Auth Hub identity check failed',
      );
    }
  });
});

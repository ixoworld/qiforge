import { it, expect, vi, afterEach } from 'vitest';
import { QueryIidDocumentResponse } from '@ixo/impactxclient-sdk/module/codegen/ixo/iid/v1beta1/query.js';
import { base64 } from '@scure/base';
import worker, { ConsentRun } from './worker.mjs';
import fixture from '../fixtures/cold-chain.json' with { type: 'json' };
const { Request, Response, URL, structuredClone } = globalThis;
const origin = 'https://qiforge-studio-testnet.ixo-api.workers.dev';
const token = '3'.repeat(64);
const owner = fixture.ownerDid;
const auth = { authorization: 'Bearer ' + token };
afterEach(() => vi.unstubAllGlobals());
function harness() {
  const objects = new Map();
  const env = {
    STUDIO_ORIGIN: origin,
    STUDIO_TOKEN: token,
    STUDIO_OWNER_DID: owner,
    ALLOW_EMAIL_SCOPE: 'approved',
    RUNS: {
      idFromName: (id) => id,
      get(id) {
        if (!objects.has(id)) {
          const records = new Map();
          const storage = {
            async transaction(fn) {
              return fn(this);
            },
            async get(key) {
              return structuredClone(records.get(key));
            },
            async put(key, value) {
              records.set(key, structuredClone(value));
            },
            async setAlarm(time) {
              this.time = time;
            },
            async deleteAll() {
              records.clear();
            },
          };
          objects.set(id, new ConsentRun({ storage }, env));
        }
        return objects.get(id);
      },
    },
  };
  const state = { owner, active: true, rpc: 0 };
  vi.stubGlobal('fetch', async (target, init) => {
    expect(init.redirect).toBe('error');
    if (
      String(target).startsWith(
        'https://test.auth.ixo.earth/api/auth/exchange?',
      )
    ) {
      return Response.json({
        did: state.owner,
        address: state.owner.slice(8),
        scope: 'email',
        email: 'unused@example.test',
        sessionMnemonic: null,
        matrixMnemonic: null,
        sessionAuthenticatorId: null,
        edSigningMnemonic: null,
      });
    }
    expect(target).toBe('https://testnet.ixo.earth/rpc/');
    state.rpc++;
    const body = JSON.parse(init.body);
    if (body.method === 'status')
      return Response.json({
        result: {
          node_info: { network: 'pandora-8' },
          sync_info: { catching_up: false },
        },
      });
    expect(body.params.path).toBe('/ixo.iid.v1beta1.Query/IidDocument');
    const doc = QueryIidDocumentResponse.fromPartial({
      iidDocument: {
        id: owner,
        metadata: { deactivated: !state.active },
        verificationMethod: [
          { type: 'CosmosAccountAddress' },
          { type: 'Ed25519VerificationKey2018' },
        ],
      },
    });
    return Response.json({
      result: {
        response: {
          code: 0,
          value: base64.encode(QueryIidDocumentResponse.encode(doc).finish()),
        },
      },
    });
  });
  const call = (path, method = 'GET', headers = {}, body) =>
    worker.fetch(
      new Request(new URL(path, origin), { method, headers, body }),
      env,
    );
  async function begin() {
    const { runId, url } = await (await call('/runs', 'POST', auth)).json();
    const login = await call(url);
    const provider = new URL(login.headers.get('location'));
    expect(provider.searchParams.get('scope')).toBe('email');
    const cb = new URL(provider.searchParams.get('redirect_uri'));
    cb.searchParams.set('state', provider.searchParams.get('state'));
    cb.searchParams.set('code', 'fixture');
    const callback = await call(cb, 'GET', {
      cookie: login.headers.get('set-cookie').split(';')[0],
    });
    return { runId, callback };
  }
  return { env, objects, call, begin, state };
}
it('allows only the pinned operator on the exact origin with explicit email opt-in', async () => {
  const { call, env, objects } = harness();
  expect((await call('/runs', 'POST')).status).toBe(404);
  expect(
    (await call('/runs', 'POST', { authorization: 'Bearer ' + '4'.repeat(64) }))
      .status,
  ).toBe(404);
  expect((await call('https://other.example/runs', 'POST', auth)).status).toBe(
    404,
  );
  expect((await call('/create/' + '1'.repeat(36), 'POST', auth)).status).toBe(
    404,
  );
  env.ALLOW_EMAIL_SCOPE = '';
  expect((await call('/runs', 'POST', auth)).status).toBe(503);
  expect(objects.size).toBe(0);
});
it('rejects another wallet before any Pandora query and permits a fresh handoff', async () => {
  const { state, begin, call } = harness();
  state.owner = fixture.oracleDid;
  const { runId, callback } = await begin();
  expect(callback.headers.get('location')).toBe(
    origin + '/consent/result/denied',
  );
  expect(state.rpc).toBe(0);
  expect((await call('/runs/' + runId, 'POST', auth)).status).toBe(200);
});
it('binds a zero-cost review and exposes only private redacted status, then removes it', async () => {
  const { begin, call, state } = harness();
  const { runId, callback } = await begin();
  const path = '/consent/review/' + runId;
  expect(callback.headers.get('location')).toBe(origin + path);
  const cookie = callback.headers.get('set-cookie').split(';')[0];
  expect((await call(path)).status).toBe(403);
  const html = await (await call(path, 'GET', { cookie })).text();
  expect(html).toContain('Nothing will be published');
  expect(html).toContain('0 test IXO');
  expect(html).not.toContain('unused@example.test');
  const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
  expect(
    (
      await call(
        path,
        'POST',
        { cookie, origin, 'Content-Type': 'application/x-www-form-urlencoded' },
        'csrf=' + csrf + '&decision=approve',
      )
    ).status,
  ).toBe(200);
  const api = '/runs/' + runId;
  expect((await call(api)).status).toBe(404);
  expect(await (await call(api, 'GET', auth)).json()).toEqual({
    runId,
    status: 'approved',
    resumable: false,
  });
  state.active = false;
  expect((await (await call(api, 'GET', auth)).json()).status).toBe('denied');
  expect((await call(api, 'DELETE', auth)).status).toBe(204);
  expect((await call(api, 'GET', auth)).status).toBe(404);
});
it('forgets the entire private record at alarm expiry', async () => {
  const { call, objects } = harness();
  const { runId, url } = await (await call('/runs', 'POST', auth)).json();
  const run = objects.get(runId);
  expect(run.storage.time).toBeGreaterThan(Date.now());
  await run.alarm();
  expect((await call(url)).headers.get('location')).toBe(
    origin + '/consent/result/unavailable',
  );
});

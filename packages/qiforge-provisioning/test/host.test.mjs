import { afterEach, expect, it, vi } from 'vitest';
import { makeHost } from './host-fixture.mjs';
import { verifyManifest } from '../host/commands.mjs';
import { verifyJournalTrace } from '../src/journal.ts';
import { planDigest } from '../src/canonical.ts';

const { Request } = globalThis;
afterEach(() => vi.restoreAllMocks());
const runId = 'test-oracle';
const endpoint = 'https://studio.example.test/mcp';
const payload = (name, args) => ({
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: { name: 'oracle_' + name, arguments: args },
});
async function rpc(host, body, token = host.token, headers = {}) {
  return host.fetch(
    new Request(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        authorization: 'Bearer ' + token,
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
}
async function call(host, name, args, token) {
  const reply = await rpc(host, payload(name, args), token);
  expect(reply.status).toBe(200);
  const result = (await reply.json()).result;
  expect(result.isError).toBe(Boolean(result.structuredContent.error));
  return result.structuredContent;
}
it('authenticates before discovery, advertises typed tools and handles malformed envelopes', async () => {
  const h = await makeHost();
  expect((await rpc(h, {}, '0'.repeat(64))).status).toBe(401);
  expect(
    (await rpc(h, {}, h.token, { Origin: 'https://other.example' })).status,
  ).toBe(403);
  expect((await rpc(h, 'a'.repeat(140000))).status).toBe(413);
  expect((await (await rpc(h, {})).json()).error.code).toBe(-32600);
  const init = await rpc(h, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18' },
  });
  expect((await init.json()).result.protocolVersion).toBe('2025-06-18');
  expect(
    (await rpc(h, { jsonrpc: '2.0', method: 'notifications/initialized' }))
      .status,
  ).toBe(202);
  const list = await (
    await rpc(h, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
  ).json();
  expect(
    list.result.tools.find((t) => t.name === 'oracle_apply').inputSchema
      .required,
  ).toEqual(expect.arrayContaining(['plan', 'runId']));
  expect((await (await rpc(h, payload('absent', {}))).json()).error.code).toBe(
    -32602,
  );
  expect(
    (await call(h, 'apply', { plan: h.plan, runId, tenant: 'spoof' })).error
      .code,
  ).toBe('INVALID_INPUT');
  expect((await call(h, 'validate', { plan: h.plan })).planDigest).toBe(
    await planDigest(h.plan),
  );
});
it('isolates principals and tenants, rejects changed plans and verifies a redacted manifest', async () => {
  const h = await makeHost();
  const other = 'b'.repeat(64),
    another = 'c'.repeat(64);
  await h.grant(other, 'other');
  await h.grant(another, 'demo', 'did:web:other.example.test');
  const apply = { runId, plan: h.plan };
  const started = await call(h, 'apply', apply);
  expect(started.state).toBe('planned');
  expect(await call(h, 'apply', apply)).toEqual(started);
  for (const token of [other, another]) {
    expect((await call(h, 'status', { runId }, token)).error.code).toBe(
      'NOT_FOUND',
    );
    expect(
      (await call(h, 'resume', { runId, revision: 0 }, token)).error.code,
    ).toBe('NOT_FOUND');
    expect((await call(h, 'manifest', { runId }, token)).error.code).toBe(
      'NOT_FOUND',
    );
  }
  const changed = {
    ...h.plan,
    profile: { ...h.plan.profile, name: 'Updated name' },
  };
  expect((await call(h, 'apply', { runId, plan: changed })).error.code).toBe(
    'RUN_CONFLICT',
  );
  expect(
    (await call(h, 'apply', { runId, plan: changed }, other)).review.name,
  ).toBe('Updated name');
  const manifest = await call(h, 'manifest', { runId });
  expect(await verifyManifest(manifest, h.keys.publicKey)).toBe(true);
  expect(
    (
      await verifyJournalTrace(
        manifest.trace,
        manifest.checkpoint,
        h.keys.publicKey,
      )
    ).state,
  ).toBe('planned');
  expect(JSON.stringify(manifest)).not.toContain('secret://');
  expect(JSON.stringify(manifest)).not.toContain(h.token);
  expect(
    await verifyManifest({ ...manifest, revision: 42 }, h.keys.publicKey),
  ).toBe(false);
  const storage = [...h.stores.values()][0];
  expect(JSON.stringify([...storage.data])).not.toContain('secret://');
  storage.data.get('review:' + runId).name = 'Injected';
  expect((await call(h, 'status', { runId })).error.code).toBe('INTERNAL');
});
it('pauses without simulated rights, keeps cancellation terminal and allows it during a stop', async () => {
  const h = await makeHost({ simulate: false });
  const start = await call(h, 'apply', { runId, plan: h.plan });
  expect(start).toMatchObject({
    state: 'awaiting-consent',
    handoffRef: 'studio:review:' + runId,
  });
  const next = await call(h, 'resume', { runId, revision: start.revision });
  expect(next.receiptDigests).toEqual([]);
  h.env.STUDIO_STOP = 'true';
  expect(
    (await call(h, 'resume', { runId, revision: next.revision })).error.code,
  ).toBe('STOPPED');
  expect((await call(h, 'apply', { runId, plan: h.plan })).error.code).toBe(
    'STOPPED',
  );
  const cancel = await call(h, 'cancel', { runId, revision: next.revision });
  expect(cancel.state).toBe('cancelled');
  h.restart();
  h.env.STUDIO_STOP = 'false';
  expect(
    (await call(h, 'resume', { runId, revision: cancel.revision })).error.code,
  ).toBe('TERMINAL');
  expect((await call(h, 'manifest', { runId })).trace.run.state).toBe(
    'cancelled',
  );
});
it('reconciles a lost write acknowledgement after restart and fences competing resumes', async () => {
  const h = await makeHost();
  await call(h, 'apply', { runId, plan: h.plan });
  const storage = [...h.stores.values()][0];
  const put = storage.put.bind(storage);
  let dispatches = 0;
  storage.put = async (k, v) => {
    await put(k, v);
    if (k.startsWith('sim:') && ++dispatches === 1) throw Error('interrupted');
  };
  const race = await Promise.all(
    [0, 1].map(() => call(h, 'resume', { runId, revision: 0 })),
  );
  expect(race.filter((r) => r.error?.code === 'STALE_REVISION')).toHaveLength(
    1,
  );
  const pending = race.find((r) => r.state === 'reconciling');
  expect(pending.nextAction).toBe('reconcile');
  expect(
    (await call(h, 'cancel', { runId, revision: pending.revision })).error.code,
  ).toBe('RUN_BUSY');
  h.restart();
  let latest = await call(h, 'status', { runId });
  expect(latest).toEqual(pending);
  for (let i = 0; i < h.plan.actions.length; i++) {
    latest = await call(h, 'resume', { runId, revision: latest.revision });
    expect(latest.receiptDigests).toHaveLength(i + 1);
    expect(dispatches).toBe(i + 1);
  }
  const signed = await call(h, 'manifest', { runId });
  expect(await verifyManifest(signed, h.keys.publicKey)).toBe(true);
  expect(
    (
      await verifyJournalTrace(
        signed.trace,
        signed.checkpoint,
        h.keys.publicKey,
      )
    ).state,
  ).toBe('completed');
});
it('keeps rate counters across object restarts', async () => {
  const h = await makeHost();
  vi.spyOn(Date, 'now').mockReturnValue(1800000000000);
  h.env.RPM_LIMIT = '1';
  expect((await rpc(h, payload('status', { runId }))).status).toBe(200);
  h.restart();
  expect((await rpc(h, payload('status', { runId }))).status).toBe(429);
});

it('recovers an interrupted checkpoint without another dispatch, even after simulation permission is removed', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1800000000000);
  const h = await makeHost();
  await call(h, 'apply', { runId, plan: h.plan });
  const storage = [...h.stores.values()][0];
  const put = storage.put.bind(storage);
  let writes = 0;
  // Lose the worker after its simulated provider write and before the next
  // journal revision is committed. The reservation and effect both survive.
  storage.put = async (k, v) => {
    if (k.startsWith('studio:') && v.receipts.length) throw Error('terminated');
    if (k.startsWith('sim:')) writes++;
    await put(k, v);
  };
  expect((await call(h, 'resume', { runId, revision: 0 })).error.code).toBe(
    'INTERNAL',
  );
  storage.put = put;
  h.restart();
  h.env.STUDIO_CREDENTIALS = JSON.stringify(
    JSON.parse(h.env.STUDIO_CREDENTIALS).map((a) => ({
      ...a,
      simulate: false,
    })),
  );
  const lease = await call(h, 'status', { runId });
  expect(lease.nextAction).toBe('wait-for-writer');
  const input = { runId, revision: lease.revision };
  expect((await call(h, 'resume', input)).error.code).toBe('RUN_BUSY');
  clock.mockReturnValue(1000 * lease.retryAt);
  expect((await call(h, 'status', { runId })).nextAction).toBe('reconcile');
  const recovered = await call(h, 'resume', input);
  expect(recovered.receiptDigests).toHaveLength(1);
  const revoked = await call(h, 'resume', {
    runId,
    revision: recovered.revision,
  });
  expect(revoked.state).toBe('awaiting-consent');
  expect(writes).toBe(1);
  h.env.STUDIO_CREDENTIALS = JSON.stringify([
    {
      ...JSON.parse(h.env.STUDIO_CREDENTIALS)[0],
      tokenHash: 'sha256:' + '0'.repeat(64),
    },
  ]);
  expect((await rpc(h, payload('status', { runId }))).status).toBe(401);
});

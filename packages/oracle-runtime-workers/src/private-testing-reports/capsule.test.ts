import { env, runInDurableObject } from 'cloudflare:test';
import { canonicalizeIxoJson } from '@ixo/ixo-transaction/action-proposals';
import skill from '../../test/fixtures/unsigned-testing-capsule/SKILL.md?raw';
import runtime from '../../test/fixtures/unsigned-testing-capsule/prepare-testing-report.js?raw';
import { reportText } from './formatter';
import { expect, it, vi } from 'vitest';
import {
  createPrivateReportCapsuleWorker,
  reportCapsulePolicyDigest,
} from './capsule';
import { PrivateTestingReportRequestSchema } from './contract';
import { hash } from './digest';
import vectors from './fixtures/testing-report-v1.json';
import { PrivateTestingReportWorker } from './worker';
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- augmenting the ambient Cloudflare.Env
  namespace Cloudflare {
    interface Env {
      TESTING_REPORT_LOADER: WorkerLoader;
    }
  }
}
const loader = env.TESTING_REPORT_LOADER;
const fixture = vectors.fixtures.clean;
const encode = (text: string) => new TextEncoder().encode(text);
const cid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3uudhyiej6cx2olqnplgluwhu';
const input = () => ({
  executionId: 'opaque',
  observations: PrivateTestingReportRequestSchema.shape.observations.parse(
    fixture.observations,
  ),
  signal: new AbortController().signal,
});

// Synthetic program runs in a real isolate. Fail if another attempt left state
// or if the host passed private credentials, a file service or a browser.
const isolationProbe = `
${runtime.replace('export default {', 'const draft = {')}
let used = false;
export default {async fetch(request, env){
  if (used || Object.keys(env).length || request.headers.has('authorization') ||
    globalThis.document || globalThis.process || globalThis.previousFile) throw Error('inherited state');
  used = true;
  globalThis.previousFile = 'marker';
  let outbound = false;
  try { await fetch('https://report.invalid/'); outbound = true; } catch {}
  if (outbound) throw Error('unexpected outbound');
  const notes = await request.clone().json();
  if(notes.trace !== ${JSON.stringify(fixture.observations.trace)} || notes.grant) throw Error('wrong input');
  return draft.fetch(request);
}}`;

async function deployment(source = runtime) {
  const method = {
    capsuleCid: cid,
    entryPoint: 'prepare-testing-report' as const,
    skillDigest: await hash(encode(skill)),
    runtimeDigest: await hash(encode(source)),
    policyDigest: await reportCapsulePolicyDigest(),
  };
  const files = {
    network: 'devnet',
    method,
    'SKILL.md': skill,
    'prepare-testing-report.js': source,
  };
  const options = {
    method,
    loader,
    authorize: async () => true,
    readVerifiedRelease: vi.fn(async (): Promise<unknown> => files),
  };
  return { options, files };
}

it('loads a fresh isolate per attempt without the parent bindings and verifies the durable result', async () => {
  const { options } = await deployment(isolationProbe);
  const spy = vi.fn((code: WorkerLoaderWorkerCode) => loader.load(code));
  const adapter = createPrivateReportCapsuleWorker({
    ...options,
    loader: { load: spy, get: vi.fn() },
  });
  const request = PrivateTestingReportRequestSchema.parse({
    kind: 'ixo/testing.report.request/1',
    assignmentDigest: 'sha256:' + 'a'.repeat(64),
    inputDigest: fixture.inputDigest,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    method: options.method,
    observations: fixture.observations,
  });
  const stub = env.TASKS_TEST.get(env.TASKS_TEST.idFromName('private-capsule'));
  await runInDurableObject(stub, async (_, state) => {
    for (const op of ['one', 'two']) {
      const worker = new PrivateTestingReportWorker(state.storage, adapter);
      expect(
        await worker.command(
          'tester',
          op,
          { action: 'start', request },
          'credential-marker',
          true,
        ),
      ).toEqual({ ok: true, snapshot: { operationId: op, status: 'ready' } });
      const restarted = new PrivateTestingReportWorker(state.storage, adapter);
      expect(
        await restarted.command(
          'tester',
          op,
          { action: 'read-result' },
          'credential-marker',
          false,
        ),
      ).toMatchObject({
        receipt: { report: fixture.report, evidence: fixture.evidence },
      });
    }
  });
  expect(spy).toHaveBeenCalledTimes(2);
  expect(spy.mock.calls[0]?.[0]).toMatchObject({
    env: {},
    globalOutbound: null,
    limits: { cpuMs: 250, subRequests: 0 },
  });
});
it('refuses unverified, substituted and extended releases before mounting inputs', async () => {
  const { options, files } = await deployment();
  const load = vi.fn();
  const adapter = createPrivateReportCapsuleWorker({
    ...options,
    loader: { load, get: vi.fn() },
  });
  for (const change of [
    { network: 'mainnet' },
    { 'SKILL.md': 'changed' },
    { 'prepare-testing-report.js': 'changed' },
    { '../file': 'other' },
    { tools: ['browser'] },
    { method: { ...files.method, capsuleCid: 'other' } },
    { method: { ...files.method, entryPoint: 'other' } },
  ]) {
    options.readVerifiedRelease.mockResolvedValueOnce({ ...files, ...change });
    await expect(adapter.execute(input())).rejects.toThrow(
      'Private report capsule unavailable',
    );
  }
  options.readVerifiedRelease.mockRejectedValueOnce(Error('PRIVATE'));
  await expect(adapter.execute(input())).rejects.toThrow(
    'Private report capsule unavailable',
  );
  await expect(
    adapter.execute({ ...input(), signal: AbortSignal.abort() }),
  ).rejects.toThrow();
  expect(load).not.toHaveBeenCalled();
});
it('rejects mismatched loader policy even on a self-consistent release', async () => {
  const { options } = await deployment();
  options.method.policyDigest = 'sha256:' + '0'.repeat(64);
  await expect(
    createPrivateReportCapsuleWorker(options).execute(input()),
  ).rejects.toThrow();
});
it('rejects excessive output from the isolate', async () => {
  const { options } = await deployment(
    "export default {fetch(){return Response.json('x'.repeat(500000))}}",
  );
  await expect(
    createPrivateReportCapsuleWorker(options).execute(input()),
  ).rejects.toThrow('Private report capsule unavailable');
});

it('cancels during release verification before sending any observations', async () => {
  const { options, files } = await deployment();
  const load = vi.fn();
  const cancellation = new AbortController();
  options.readVerifiedRelease.mockImplementationOnce(async () => {
    cancellation.abort();
    return files;
  });
  const worker = createPrivateReportCapsuleWorker({
    ...options,
    loader: { load, get: vi.fn() },
  });
  await expect(
    worker.execute({ ...input(), signal: cancellation.signal }),
  ).rejects.toThrow('Private report capsule unavailable');
  expect(load).not.toHaveBeenCalled();
});

for (const [name, vector] of Object.entries(vectors.fixtures)) {
  it(
    'executes the unsigned draft source and restores the exact ' +
      name +
      ' response',
    async () => {
      const { options } = await deployment();
      const adapter = createPrivateReportCapsuleWorker(options);
      const request = PrivateTestingReportRequestSchema.parse({
        kind: 'ixo/testing.report.request/1',
        assignmentDigest: 'sha256:' + 'a'.repeat(64),
        inputDigest: vector.inputDigest,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        method: options.method,
        observations: vector.observations,
      });
      const stub = env.TASKS_TEST.get(
        env.TASKS_TEST.idFromName('draft-report-' + name),
      );
      await runInDurableObject(stub, async (_, state) => {
        const worker = new PrivateTestingReportWorker(state.storage, adapter);
        expect(
          await worker.command(
            'tester',
            name,
            { action: 'start', request },
            'grant',
            true,
          ),
        ).toMatchObject({ snapshot: { status: 'ready' } });
        const restarted = new PrivateTestingReportWorker(
          state.storage,
          adapter,
        );
        const result = await restarted.command(
          'tester',
          name,
          { action: 'read-result' },
          'grant',
          false,
        );
        expect(result).toMatchObject({
          receipt: { report: vector.report, evidence: vector.evidence },
        });
        expect(options.readVerifiedRelease).toHaveBeenCalledOnce();
      });
    },
  );
}

it('generates new report and evidence bytes for changed observations in a fresh isolate', async () => {
  const { options } = await deployment();
  const adapter = createPrivateReportCapsuleWorker(options);
  const updated = input().observations;
  updated.steps[2] = {
    status: 'failed',
    observed: 'Reopened Café 202 instead of Café 203 🌍',
  };
  updated.trace = 'Open → Save Café 203 → Reload';
  const request = PrivateTestingReportRequestSchema.parse({
    kind: 'ixo/testing.report.request/1',
    assignmentDigest: 'sha256:' + 'a'.repeat(64),
    inputDigest: await hash(encode(canonicalizeIxoJson(updated))),
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    method: options.method,
    observations: updated,
  });
  const stub = env.TASKS_TEST.get(
    env.TASKS_TEST.idFromName('draft-report-change'),
  );
  await runInDurableObject(stub, async (_, state) => {
    const worker = new PrivateTestingReportWorker(state.storage, adapter);
    expect(
      await worker.command(
        'tester',
        'change',
        { action: 'start', request },
        'grant',
        true,
      ),
    ).toMatchObject({ snapshot: { status: 'ready' } });
    const result = await worker.command(
      'tester',
      'change',
      { action: 'read-result' },
      'grant',
      false,
    );
    if (!result.ok || !('receipt' in result)) throw Error('Missing report');
    const { report, evidence } = result.receipt;
    expect(report.bytes).toBe(reportText(updated));
    expect(report.sha256).not.toBe(fixture.report.sha256);
    expect(evidence.sha256).not.toBe(fixture.evidence.sha256);
    expect(JSON.parse(report.bytes).findings[0].observed).toBe(
      updated.steps[2].observed,
    );
    expect(JSON.parse(evidence.bytes).trace).toBe(updated.trace);
    expect(evidence.size).toEqual(encode(evidence.bytes).length);
  });
});

it('rejects an unjustified skip in the unsigned entrypoint', async () => {
  const { options } = await deployment();
  const adapter = createPrivateReportCapsuleWorker(options);
  await expect(
    adapter.execute({
      ...input(),
      observations: PrivateTestingReportRequestSchema.shape.observations.parse(
        vectors.invalidSkip,
      ),
    }),
  ).rejects.toThrow('Private report capsule unavailable');
});

it('accepts the pinned publisher approval and refuses revoked, stale and cross-oracle releases', async () => {
  const { options, files } = await deployment();
  const { signJws, signerFromEd25519Seed } =
    await import('@ixo/credentials-kit/jose');
  const { createSignedReportReleaseReader } = await import('./capsule');
  const publisherDid = 'did:ixo:synthetic-publisher';
  const keyId = publisherDid + '#test';
  const oracleDid = 'did:ixo:synthetic-companion';
  const signer = signerFromEd25519Seed(
    crypto.getRandomValues(new Uint8Array(32)),
    keyId,
  );
  const now = Math.floor(Date.now() / 1000);
  const header = {
    alg: 'EdDSA',
    typ: 'ixo-testing-report-release+jwt',
    kid: keyId,
  } as const;
  const payload = {
    iss: publisherDid,
    aud: oracleDid,
    network: 'devnet',
    method: options.method,
    nbf: now - 60,
    exp: now + 60,
  };
  const attestation = await signJws(header, payload, signer);
  const data = {
    attestation,
    'SKILL.md': skill,
    'prepare-testing-report.js': runtime,
  };
  const readBundle = vi.fn(async () => data);
  const currentKey = vi.fn(
    async (): Promise<Uint8Array | null> => signer.publicKey,
  );
  const read = createSignedReportReleaseReader({
    publisherDid,
    keyId,
    oracleDid,
    readBundle,
    currentKey,
  });
  const signal = new AbortController().signal;
  expect(await read(cid, signal)).toEqual(files);
  const adapter = createPrivateReportCapsuleWorker({
    ...options,
    readVerifiedRelease: read,
  });
  expect((await adapter.execute(input())).report).toEqual(fixture.report);
  currentKey
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(new Uint8Array(32));
  for (let i = 0; i < 2; i++)
    await expect(read(cid, signal)).rejects.toThrow(
      'Private report release unavailable',
    );
  for (const change of [
    { aud: publisherDid },
    { iss: oracleDid },
    { exp: now },
    { nbf: now + 30 },
    { network: 'testnet' },
  ]) {
    readBundle.mockResolvedValueOnce({
      ...data,
      attestation: await signJws(header, { ...payload, ...change }, signer),
    });
    await expect(read(cid, signal)).rejects.toThrow(
      'Private report release unavailable',
    );
  }
  await expect(read('wrong', signal)).rejects.toThrow(
    'Private report release unavailable',
  );
});

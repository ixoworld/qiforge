import { expect, it } from 'vitest';
import fixture from '../fixtures/cold-chain.json' with { type: 'json' };
import material from '../fixtures/effects-material.json' with { type: 'json' };
import { createStudioRun } from '../src/studio.js';
import {
  createStudioConsent,
  createMemoryConsentStore,
} from '../src/consent.js';
import { AuthorityRequestSchema, PlanSchema } from '../src/contracts.js';
import { planDigest } from '../src/canonical.js';
import {
  createRunJournal,
  journalCheckpoint,
  verifyJournalTrace,
  type JournalSnapshot,
} from '../src/journal.js';
import type { EffectPorts, EffectReadback } from '../src/effects.js';

const plan = PlanSchema.parse(fixture);
const origin = 'https://studio.example.test';

async function scenario() {
  const now = () => 1800000000;
  const request = AuthorityRequestSchema.parse({
    version: 1,
    ownerDid: plan.ownerDid,
    chainId: plan.chainId,
    agentDid: 'did:web:agent.example.test',
    runId: 'studio-test',
    audience: 'did:web:studio.example.test',
    actionIds: plan.actions.map((a) => a.id),
    expiresAt: now() + 300,
    maxSpendUixo: 370000,
    nonce: 'fixture-nonce-for-review',
    planDigest: await planDigest(plan),
  });
  const keys = await crypto.subtle.generateKey('Ed25519', false, [
    'sign',
    'verify',
  ]);
  let snapshot: JournalSnapshot | undefined;
  const journal = createRunJournal({
    signingKey: keys.privateKey,
    verificationKey: keys.publicKey,
    now,
    store: {
      async read() {
        return structuredClone(snapshot);
      },
      async compareAndSet(_id, expected, next) {
        if ((snapshot?.run.revision ?? null) !== expected) return false;
        snapshot = structuredClone(next);
        return true;
      },
    },
  });
  const consent = createStudioConsent({
    origin,
    store: createMemoryConsentStore(),
    now,
    auth: {
      async exchange() {
        return {
          did: plan.ownerDid,
          sessionId: 'test',
          expiresAt: now() + 600,
        };
      },
      async active() {
        return true;
      },
    },
  });
  const seen = new Map<string, EffectReadback>();
  const calls: string[] = [];
  const perform: EffectPorts['transport'] = async ({ effect, effectId }) => {
    calls.push(effect.id);
    seen.set(effectId, {
      status: 'confirmed',
      inputDigest: effect.inputDigest,
      effectId,
      outputDigest: plan.artifacts.app,
      providerReceiptDigest: plan.artifacts.oracle,
      costUixo: effect.id === 'fund' ? 250000 : 0,
    });
  };
  const ports: EffectPorts = {
    custody: perform,
    transport: perform,
    async signer() {
      return 'signature://fixture/approved';
    },
    async readback({ effectId }) {
      return seen.get(effectId) ?? { status: 'absent' };
    },
  };
  const options = {
    plan,
    request,
    material,
    journal,
    consent,
    ports,
    authority: async (): Promise<string | null> => plan.artifacts.skill,
  };
  const run = await createStudioRun(options);
  const initial = await run.start();
  async function approve() {
    const { url } = await run.handoff();
    const start = await consent.fetch(new Request(url));
    const login = new URL(start.headers.get('location')!);
    const callback = new URL(login.searchParams.get('redirect_uri')!);
    callback.searchParams.set('state', login.searchParams.get('state')!);
    callback.searchParams.set('code', 'fixture-code');
    const cookie = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]!;
    const auth = await consent.fetch(
      new Request(callback, { headers: { cookie: cookie(start) } }),
    );
    const review = auth.headers.get('location')!;
    const page = await consent.fetch(
      new Request(review, { headers: { cookie: cookie(auth) } }),
    );
    const html = await page.text();
    for (const e of initial.effects) expect(html).toContain(e.inputDigest);
    expect(html).toContain('/cosmos.bank.v1beta1.MsgSend');
    expect(html).toContain('/ixo.entity.v1beta1.MsgCreateEntity');
    expect(html).not.toContain('secret://');
    const csrf = html.match(/name="csrf" value="([^"]+)"/)![1]!;
    const response = await consent.fetch(
      new Request(review, {
        method: 'POST',
        headers: { origin, cookie: cookie(auth) },
        body: new URLSearchParams({ csrf, decision: 'approve' }),
      }),
    );
    expect(response.status).toBe(200);
  }
  return { initial, options, run, calls, approve, keys };
}
it('binds browser approval and provider evidence to the signed effect schedule across restarts', async () => {
  const { initial, options, run, calls, approve, keys } = await scenario();
  await expect(run.advance(0)).rejects.toThrow('Fresh owner consent required');
  expect(calls).toEqual([]);
  await approve();
  const changed = await createStudioRun({
    ...options,
    material: { ...material, location: 'Elsewhere' },
  });
  await expect(changed.advance(0)).rejects.toThrow(
    'Studio run binding mismatch',
  );
  const unprivileged = await createStudioRun({
    ...options,
    authority: async () => null,
  });
  let state = await unprivileged.advance(0);
  expect(state.run.state).toBe('awaiting-consent');
  expect(calls).toEqual([]);
  for (const expected of initial.effects) {
    const resumed = await createStudioRun(options);
    state = await resumed.advance(state.run.revision);
    expect(calls.at(-1)).toBe(expected.step);
  }
  expect(state.run.state).toBe('completed');
  expect(calls).toEqual(initial.effects.map((e) => e.step));
  const checkpoint = await journalCheckpoint(state);
  expect(await verifyJournalTrace(state, checkpoint, keys.publicKey)).toEqual(
    state.run,
  );
  expect(JSON.stringify(state)).not.toContain('signature://');
}, 30000);

it('halts without dispatch when the verified grant changes during intent persistence', async () => {
  const { options, calls, approve } = await scenario();
  await approve();
  let lookups = 0;
  const revoked = await createStudioRun({
    ...options,
    authority: async () => (++lookups === 1 ? plan.artifacts.skill : null),
  });
  const state = await revoked.advance(0);
  expect(state.run.state).toBe('reconciling');
  expect(calls).toEqual([]);
});

it('checks the grant again after a wallet handoff before broadcasting', async () => {
  const { options, calls, approve } = await scenario();
  await approve();
  let live = true;
  const revoked = await createStudioRun({
    ...options,
    ports: {
      ...options.ports,
      async signer() {
        live = false;
        return 'signature://fixture/pending';
      },
    },
    authority: async () => (live ? plan.artifacts.skill : null),
  });
  const custody = await revoked.advance(0);
  const state = await revoked.advance(custody.run.revision);
  expect(state.run.state).toBe('reconciling');
  expect(calls).toEqual(['prepare-custody']);
});

it('rejects a readback exceeding the remaining action cap', async () => {
  const { options, calls, approve } = await scenario();
  await approve();
  const conflict = await createStudioRun({
    ...options,
    ports: {
      ...options.ports,
      async readback({ effect, effectId }) {
        return {
          status: 'confirmed',
          inputDigest: effect.inputDigest,
          effectId,
          outputDigest: plan.artifacts.app,
          providerReceiptDigest: plan.artifacts.oracle,
          costUixo: 30001,
        };
      },
    },
  });
  const state = await conflict.advance(0);
  expect(state.run.state).toBe('disputed');
  expect(calls).toEqual([]);
});

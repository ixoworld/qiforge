import { it, expect } from 'vitest';
import fixture from '../fixtures/cold-chain.json' with { type: 'json' };
import material from '../fixtures/effects-material.json' with { type: 'json' };
import {
  createScopedProvider,
  createScopedEnforcement,
  createScopedStudioRun,
  createRunJournal,
  prepareEffects,
  PlanSchema,
  AuthorityRequestSchema,
  scopedGrantBytes,
  type ScopedProviderOptions,
  type EffectReadback,
  type EnforcementStore,
  type EnforcementScope,
  type JournalSnapshot,
  type EffectPorts,
} from '../src/index.js';
import { commitment } from '../src/effects-content.js';

function serialized(): EnforcementStore {
  let tail = Promise.resolve();
  let values = new Map<string, unknown>();
  return {
    transaction(fn) {
      const result = tail.then(async () => {
        const copy = structuredClone(values);
        const value = await fn({
          get: async (key) => structuredClone(copy.get(key)),
          put: async (key, item) => {
            copy.set(key, structuredClone(item));
          },
        });
        values = copy;
        return value;
      });
      tail = result.then(
        () => {},
        () => {},
      );
      return result;
    },
  };
}
const keys = () =>
  crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']);
async function setup() {
  const owner = await keys();
  const plan = PlanSchema.parse(fixture);
  const { planDigest, effects } = await prepareEffects(plan, material);
  let clock = 1800000000;
  const request = AuthorityRequestSchema.parse({
    version: 1,
    runId: 'run-provider',
    agentDid: 'did:web:agent.example.test',
    audience: 'did:web:studio.example.test',
    ownerDid: plan.ownerDid,
    planDigest,
    chainId: plan.chainId,
    actionIds: plan.actions.map((a) => a.id),
    maxSpendUixo: 370000,
    expiresAt: clock + 300,
    nonce: 'scoped-provider-test',
  });
  const seen = new Map<string, EffectReadback>();
  const calls: string[] = [];
  const dispatch: EffectPorts['transport'] = async ({ effect, effectId }) => {
    calls.push(effect.id);
    seen.set(effect.id, {
      status: 'confirmed',
      effectId,
      inputDigest: effect.inputDigest,
      providerReceiptDigest: await commitment(effectId),
      outputDigest: plan.artifacts.app,
      costUixo: effect.id === 'fund' ? 250001 : 0,
    });
  };
  let permitted = true;
  const options: ScopedProviderOptions = {
    plan,
    request,
    material,
    tenant: 'demo',
    store: serialized(),
    ownerKey: owner.publicKey,
    now: () => clock,
    quotes: Object.fromEntries(
      effects.map((e) => [e.id, e.id === 'fund' ? 1 : 0]),
    ),
    active: async () => permitted,
    supports: async () => true,
    resolve: async (expected) => {
      const receipt = seen.get(expected.producer);
      if (
        receipt?.status !== 'confirmed' ||
        receipt.inputDigest !== expected.producerInput
      )
        return null;
      return {
        ...expected,
        providerReceiptDigest: receipt.providerReceiptDigest,
        ...(expected.producer === 'prepare-custody'
          ? { rotationVerified: true, recoveryVerified: true }
          : {}),
      };
    },
    ports: {
      custody: dispatch,
      transport: dispatch,
      signer: async () => 'signature://test/opaque',
      readback: async ({ effect }) =>
        seen.get(effect.id) ?? { status: 'absent' },
    },
  };
  const gate = await createScopedEnforcement(options);
  const grant = await gate.challenge('identity');
  const sign = async (g: typeof grant) =>
    new Uint8Array(
      await crypto.subtle.sign(
        'Ed25519',
        owner.privateKey,
        scopedGrantBytes(g),
      ),
    );
  const bytes = await sign(grant);
  const first = grant.effects[0];
  const scope: EnforcementScope = {
    request,
    step: first.step,
    effectId: first.effectId,
    right: first.right,
    inputDigest: first.inputDigest,
    bindings: [],
  };
  const input = { effect: effects[0], effectId: scope.effectId };
  const receiver = (extra: Partial<ScopedProviderOptions> = {}) =>
    createScopedProvider({ ...options, ...extra });
  return {
    receiver,
    grant,
    bytes,
    scope,
    input,
    calls,
    options,
    effects,
    gate,
    sign,
    seen,
    deny: () => {
      permitted = false;
    },
    expire: () => {
      clock = request.expiresAt;
    },
  };
}
it('independently verifies both grants and all 20 effects across receiver restarts', async () => {
  const f = await setup();
  const journalKey = await keys();
  let saved: JournalSnapshot | undefined;
  const journal = createRunJournal({
    signingKey: journalKey.privateKey,
    verificationKey: journalKey.publicKey,
    now: f.options.now,
    store: {
      read: async () => structuredClone(saved),
      async compareAndSet(_, rev, next) {
        if ((saved?.run.revision ?? null) !== rev) return false;
        saved = structuredClone(next);
        return true;
      },
    },
  });
  let reviewed = false;
  const open = async () => {
    const provider = await f.receiver();
    await provider.preflight();
    return createScopedStudioRun({
      ...f.options,
      journal,
      active: provider.active,
      ports: provider.ports,
      consent: {
        approved: async () => reviewed,
        start: async () => {
          throw Error();
        },
        status: async () => {
          throw Error();
        },
      },
    });
  };
  await (await open()).start();
  expect(await (await open()).next()).toBe('review');
  reviewed = true;
  for (const count of [6, 20]) {
    const grant = await (await open()).challenge();
    await (await open()).accept(grant, await f.sign(grant));
    const trace = await (await open()).advanceBatch();
    expect(trace.receipts).toHaveLength(count);
  }
  expect(f.calls).toEqual(f.effects.map((e) => e.id));
  expect(await (await open()).next()).toBe('completed');
});
it('coordinator acceptance, forged or substituted authority and direct port calls confer no provider rights', async () => {
  const { gate, receiver, grant, bytes, input, scope, calls, options } =
    await setup();
  await gate.accept(grant, bytes);
  const p = await receiver();
  await expect(p.ports.custody(input)).rejects.toThrow();
  expect(await p.active(grant, scope, new Uint8Array(64))).toBe(false);
  for (const other of [
    { ownerKey: (await keys()).publicKey },
    { tenant: 'other' },
    { request: { ...options.request, agentDid: 'did:web:other.example.test' } },
    { quotes: { ...options.quotes, fund: 2 } },
    { supports: async (right: string) => right !== 'vfs' },
  ]) {
    expect(await (await receiver(other)).active(grant, scope, bytes)).toBe(
      false,
    );
  }
  expect(await p.active(grant, { ...scope, right: 'matrix' }, bytes)).toBe(
    false,
  );
  expect(await p.active(grant, scope, bytes)).toBe(true);
  expect(await p.active(grant, scope, new Uint8Array(64))).toBe(false);
  expect(await p.active({ ...grant, tenant: 'changed' }, scope, bytes)).toBe(
    false,
  );
  await expect(
    p.ports.custody({ ...input, effectId: 'other' }),
  ).rejects.toThrow();
  await expect(
    p.ports.custody({ ...input, effect: { ...input.effect, payload: {} } }),
  ).rejects.toThrow();
  expect((await p.ports.readback({ ...input, effectId: 'other' })).status).toBe(
    'conflict',
  );
  expect(calls).toEqual([]);
});
it('fences racing provider deliveries and rejects replaced or over-budget receipts', async () => {
  const { receiver, grant, bytes, input, scope, calls, seen } = await setup();
  const p = await receiver();
  expect(await p.active(grant, scope, bytes)).toBe(true);
  const q = await receiver();
  const race = await Promise.allSettled([
    p.ports.custody(input),
    q.ports.custody(input),
  ]);
  expect(race.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  expect(calls).toEqual(['prepare-custody']);
  expect(await q.active(grant, scope, bytes)).toBe(false);
  const receipt = await q.ports.readback(input);
  if (receipt.status !== 'confirmed') throw Error();
  for (const patch of [
    { providerReceiptDigest: await commitment('other') },
    { costUixo: 1 },
  ]) {
    seen.set(scope.step, { ...receipt, ...patch });
    expect((await q.ports.readback(input)).status).toBe('conflict');
  }
});
it('rechecks provider role, expiry and independent revocation after reservation', async () => {
  for (const reason of ['role', 'expiry', 'revoke']) {
    const f = await setup();
    const p = await f.receiver();
    expect(await p.active(f.grant, f.scope, f.bytes)).toBe(true);
    if (reason === 'role') f.deny();
    if (reason === 'expiry') f.expire();
    if (reason === 'revoke') await (await f.receiver()).revoke('identity');
    await expect(p.ports.custody(f.input)).rejects.toThrow();
    expect(f.calls).toEqual([]);
  }
});

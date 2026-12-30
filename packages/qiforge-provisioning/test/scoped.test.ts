import { it, expect } from 'vitest';
import fixture from '../fixtures/cold-chain.json' with { type: 'json' };
import material from '../fixtures/effects-material.json' with { type: 'json' };
import {
  createScopedEnforcement,
  scopedGrantBytes,
  createScopedStudioRun,
  createRunJournal,
  prepareEffects,
  PlanSchema,
  AuthorityRequestSchema,
  type EnforcementStore,
  type JournalSnapshot,
  type ScopedGrant,
  type ScopedOptions,
  type EffectPorts,
  type EffectReadback,
} from '../src/index.js';
import { commitment } from '../src/effects-content.js';

function storage(): EnforcementStore {
  let data = new Map<string, unknown>();
  let tail = Promise.resolve();
  return {
    transaction(body) {
      const result = tail.then(async () => {
        const next = structuredClone(data);
        const value = await body({
          get: async (key) => structuredClone(next.get(key)),
          put: async (key, value) => {
            next.set(key, structuredClone(value));
          },
        });
        data = next;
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
async function scenario() {
  const owner = await keys();
  const service = await keys();
  const plan = PlanSchema.parse(fixture);
  const bundle = await prepareEffects(plan, material);
  let now = 1800000000;
  const request = AuthorityRequestSchema.parse({
    version: 1,
    runId: 'run-a',
    ownerDid: plan.ownerDid,
    agentDid: 'did:web:agent.example.test',
    audience: 'did:web:studio.example.test',
    chainId: plan.chainId,
    planDigest: bundle.planDigest,
    actionIds: plan.actions.map((a) => a.id),
    maxSpendUixo: 370000,
    expiresAt: now + 300,
    nonce: 'test-scoped-mandate',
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
      costUixo: effect.id === 'fund' ? 250100 : 0,
    });
  };
  const ports: EffectPorts = {
    custody: dispatch,
    transport: dispatch,
    signer: async () => 'signature://synthetic',
    readback: async ({ effect }) => seen.get(effect.id) ?? { status: 'absent' },
  };
  const options: ScopedOptions = {
    plan,
    request,
    material,
    store: storage(),
    now: () => now,
    tenant: 'pilot',
    ownerKey: owner.publicKey,
    supports: async () => true,
    active: async (grant, _scope, signature) =>
      crypto.subtle.verify(
        'Ed25519',
        owner.publicKey,
        new Uint8Array(signature),
        scopedGrantBytes(grant),
      ),
    quotes: Object.fromEntries(
      bundle.effects.map((e) => [e.id, e.id === 'fund' ? 100 : 0]),
    ),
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
  };
  let saved: JournalSnapshot | undefined;
  const journal = createRunJournal({
    signingKey: service.privateKey,
    verificationKey: service.publicKey,
    now: options.now,
    store: {
      read: async () => structuredClone(saved),
      async compareAndSet(_, rev, next) {
        if ((saved?.run.revision ?? null) !== rev) return false;
        saved = structuredClone(next);
        return true;
      },
    },
  });
  let decisions = 0;
  const review = () => {
    decisions++;
  };
  const sign = (grant: ScopedGrant) => {
    decisions++;
    return crypto.subtle.sign(
      'Ed25519',
      owner.privateKey,
      scopedGrantBytes(grant),
    );
  };
  const open = () =>
    createScopedStudioRun({
      ...options,
      ports,
      journal,
      consent: {
        approved: async () => decisions > 0,
        start: async () => {
          throw Error();
        },
        status: async () => {
          throw Error();
        },
      },
    });
  const gate = () => createScopedEnforcement(options);
  async function identity() {
    const run = await open();
    await run.start();
    expect(await run.next()).toBe('review');
    await expect(run.challenge()).rejects.toThrow();
    review();
    const grant = await run.challenge();
    expect(grant.phase).toBe('identity');
    expect(grant.effects).toHaveLength(6);
    expect(grant.identity).toBeNull();
    await run.accept(grant, await sign(grant));
    return grant;
  }
  return {
    options,
    ports,
    open,
    gate,
    calls,
    identity,
    sign,
    decisions: () => decisions,
    expire: () => {
      now = request.expiresAt;
    },
  };
}

it('completes 20 ordered effects across restarts with one review and two owner signatures', async () => {
  const f = await scenario();
  const first = await f.identity();
  await expect((await f.gate()).challenge('publication')).rejects.toThrow();
  const one = await (await f.open()).advanceBatch();
  expect(one.receipts).toHaveLength(6);
  expect(await (await f.open()).next()).toBe('publication');
  const second = await (await f.open()).challenge();
  expect(second.previousGrantDigest).toBe(await commitment(first));
  expect(second.identity?.providerReceiptDigest).toBe(
    one.receipts[5].receipt.providerReceiptDigest,
  );
  expect(second.effects).toHaveLength(14);
  await (await f.open()).accept(second, await f.sign(second));
  const trace = await (await f.open()).advanceBatch();
  expect(trace.run.state).toBe('completed');
  expect(trace.receipts).toHaveLength(20);
  expect(trace.receipts.reduce((n, r) => n + r.receipt.costUixo, 0)).toBe(
    250100,
  );
  expect(f.decisions()).toBe(3);
  expect(f.calls).toEqual(
    [...first.effects, ...second.effects].map((e) => e.step),
  );
  expect(
    new Set(trace.receipts.map((r) => r.receipt.authorityDigest)).size,
  ).toBe(20);
  await expect((await f.open()).advanceBatch()).rejects.toThrow();
  expect(f.calls).toHaveLength(20);
});

it('rejects wrong keys and even correctly signed widened or retargeted schedules', async () => {
  const f = await scenario();
  const gate = await f.gate();
  const grant = await gate.challenge('identity');
  const other = await keys();
  await expect(
    gate.accept(
      grant,
      await crypto.subtle.sign(
        'Ed25519',
        other.privateKey,
        scopedGrantBytes(grant),
      ),
    ),
  ).rejects.toThrow();
  for (const change of [
    (g: ScopedGrant) => (g.tenant = 'other'),
    (g: ScopedGrant) => (g.request.agentDid = 'did:web:other.example.test'),
    (g: ScopedGrant) => (g.request.audience = 'did:web:other.example.test'),
    (g: ScopedGrant) => (g.request.runId = 'other'),
    (g: ScopedGrant) => g.request.maxSpendUixo++,
    (g: ScopedGrant) => g.request.expiresAt++,
    (g: ScopedGrant) => g.effects.push(g.effects[0]),
    (g: ScopedGrant) => g.effects.reverse(),
    (g: ScopedGrant) => (g.effects[0].right = 'chain'),
    (g: ScopedGrant) => g.effects[1].amountUixo++,
    (g: ScopedGrant) => (g.effects[0].effectId = 'foreign'),
    (g: ScopedGrant) => (g.effects[0].inputDigest = g.effects[1].inputDigest),
  ]) {
    const altered = structuredClone(grant);
    change(altered);
    await expect(gate.accept(altered, await f.sign(altered))).rejects.toThrow();
  }
  expect(await gate.accepted('identity')).toBe(false);
  const signature = await f.sign(grant);
  const result = await Promise.allSettled([
    gate.accept(grant, signature),
    gate.accept(grant, signature),
  ]);
  expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(await (await f.gate()).accepted('identity')).toBe(true);
  await expect(gate.accept(grant, signature)).rejects.toThrow();
  f.expire();
  await expect(gate.accepted('identity')).rejects.toThrow();
  expect(f.calls).toEqual([]);
});

it('refuses a missing provider or stale or excessive quotes before the first effect', async () => {
  const f = await scenario();
  f.options.supports = async (right) => right !== 'deployment';
  await expect((await f.open()).start()).rejects.toThrow();
  f.options.supports = async () => true;
  f.options.quotes.fund = 30001;
  await expect(f.open()).rejects.toThrow();
  f.options.quotes.fund = 100;
  await f.identity();
  f.options.quotes.fund = 101;
  await expect((await f.open()).advanceBatch()).rejects.toThrow();
  delete f.options.quotes.fund;
  await expect(f.open()).rejects.toThrow();
  expect(f.calls).toEqual([]);
});

it('blocks revocation racing a signature without exposing the funding transaction', async () => {
  const f = await scenario();
  await f.identity();
  const gate = await f.gate();
  f.ports.signer = async () => {
    await gate.revoke('identity');
    return 'signature://synthetic';
  };
  await (await f.open()).advanceBatch();
  expect(f.calls).toEqual(['prepare-custody']);
  await expect((await f.gate()).accepted('identity')).rejects.toThrow();
  await expect((await f.gate()).challenge('publication')).rejects.toThrow();
});

it('invalidates the signed publication scope if the verified identity receipt changes', async () => {
  const f = await scenario();
  await f.identity();
  await (await f.open()).advanceBatch();
  const run = await f.open();
  const grant = await run.challenge();
  await run.accept(grant, await f.sign(grant));
  const original = f.options.resolve;
  f.options.resolve = async (expected, request) => {
    const seen = await original(expected, request);
    if (seen && seen.producer === 'create-entity')
      seen.providerReceiptDigest = f.options.plan.artifacts.app;
    return seen;
  };
  await expect((await f.open()).advanceBatch()).rejects.toThrow();
  expect(f.calls).toHaveLength(6);
});

it('denies out-of-order and substituted effect IDs even with a valid batch signature', async () => {
  const f = await scenario();
  const grant = await f.identity();
  const gate = await f.gate();
  const input = {
    request: grant.request,
    remainingUixo: grant.request.maxSpendUixo,
  };
  const effect = (i: number) => {
    const { step, actionId, inputDigest, effectId } = grant.effects[i];
    return { step, actionId, inputDigest, effectId };
  };
  expect(await gate.authorize({ ...input, effect: effect(3) })).toBeNull();
  expect(
    await gate.authorize({
      ...input,
      effect: { ...effect(0), effectId: 'wrong' },
    }),
  ).toBeNull();
  f.options.active = async () => false;
  expect(
    await (await f.gate()).authorize({ ...input, effect: effect(0) }),
  ).toBeNull();
  expect(f.calls).toEqual([]);
});

it('requires an entity-producing schedule and every negotiated provider right', async () => {
  const f = await scenario();
  const { describeAuthority } = await import('../src/enforcement.js');
  expect(describeAuthority(f.options.plan).scoped).toEqual({
    maxOwnerDecisions: 3,
    includesPlanReview: true,
    requiresProviderPreflight: true,
  });
  f.options.plan.actions = f.options.plan.actions.filter(
    (a) => a.kind !== 'register',
  );
  expect(describeAuthority(f.options.plan).scoped).toBeUndefined();
  const bundle = await prepareEffects(f.options.plan, material);
  f.options.request.planDigest = bundle.planDigest;
  f.options.request.maxSpendUixo -= 30000;
  f.options.request.actionIds = f.options.plan.actions.map((a) => a.id);
  f.options.quotes = Object.fromEntries(bundle.effects.map((e) => [e.id, 0]));
  await expect(f.gate()).rejects.toThrow();
});

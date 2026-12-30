import { it, expect } from 'vitest';
import fixture from '../fixtures/cold-chain.json' with { type: 'json' };
import material from '../fixtures/effects-material.json' with { type: 'json' };
import { PlanSchema, AuthorityRequestSchema } from '../src/contracts.js';
import {
  prepareEffects,
  type EffectPorts,
  type EffectReadback,
} from '../src/effects.js';
import { commitment } from '../src/effects-content.js';
import {
  createEnforcement,
  describeAuthority,
  durableEnforcementStore,
  type EnforcementOptions,
  type EnforcementScope,
  type EnforcementStore,
} from '../src/enforcement.js';
import { createStudioRun } from '../src/studio.js';
import { createRunJournal, type JournalSnapshot } from '../src/journal.js';

function serialized() {
  let data = new Map<string, unknown>();
  let pending = Promise.resolve();
  const store: EnforcementStore = {
    async transaction(body) {
      const previous = pending;
      let release!: () => void;
      pending = new Promise<void>((done) => {
        release = done;
      });
      await previous;
      const next = structuredClone(data);
      try {
        const result = await body({
          async get(key) {
            return structuredClone(next.get(key));
          },
          async put(key, value) {
            next.set(key, structuredClone(value));
          },
        });
        data = next;
        return result;
      } finally {
        release();
      }
    },
  };
  return {
    store: durableEnforcementStore(store),
    dump: () => JSON.stringify([...data]),
  };
}
const plan = PlanSchema.parse(fixture);
const t = 1800000000;

async function fixtureGate() {
  const bundle = await prepareEffects(plan, material);
  const { store, dump } = serialized();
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
    expiresAt: t + 300,
    nonce: 'test-authority-nonce',
  });
  async function approval(scope: EnforcementScope) {
    return {
      status: 'verified' as const,
      mode: scope.invocation
        ? ('vfs.read' as const)
        : ('owner-signature' as const),
      scopeDigest: await commitment(scope),
      evidenceDigest: await commitment({ scope, issuer: 'synthetic' }),
      issuedAt: t,
      expiresAt: t + 60,
      feeUixo: 0,
      maxSpendUixo: scope.invocation ? 0 : request.maxSpendUixo,
    };
  }
  const resolve: EnforcementOptions['resolve'] = async (expected) => ({
    ...expected,
    providerReceiptDigest: await commitment(expected),
    ...(expected.producer === 'prepare-custody'
      ? { recoveryVerified: true as const, rotationVerified: true as const }
      : {}),
  });
  const options = {
    plan,
    material,
    request,
    store,
    now: () => t,
    resolve,
    verify: approval,
  };
  const create = (extra: Partial<EnforcementOptions> = {}) =>
    createEnforcement({ ...options, ...extra });
  function input(step: string) {
    const prepared = bundle.effects.find((e) => e.id === step)!;
    const effect = {
      actionId: prepared.actionId,
      inputDigest: prepared.inputDigest,
      effectId: 'effect-' + step,
      step,
    };
    return { effect, request, remainingUixo: request.maxSpendUixo };
  }
  function send(step: string) {
    return {
      effect: bundle.effects.find((e) => e.id === step)!,
      effectId: input(step).effect.effectId,
    };
  }
  const seen = new Map<string, EffectReadback>();
  const calls: string[] = [];
  const dispatch: EffectPorts['transport'] = async ({ effect, effectId }) => {
    calls.push(effect.id);
    seen.set(effectId, {
      status: 'confirmed',
      effectId,
      inputDigest: effect.inputDigest,
      providerReceiptDigest: await commitment(effectId),
      outputDigest: plan.artifacts.app,
      costUixo: effect.id === 'fund' ? 250000 : 0,
    });
  };
  const ports: EffectPorts = {
    signer: async () => 'signature://synthetic/opaque',
    custody: dispatch,
    transport: dispatch,
    readback: async ({ effectId }) =>
      seen.get(effectId) ?? { status: 'absent' },
  };
  return {
    bundle,
    options,
    create,
    input,
    send,
    approval,
    resolve,
    calls,
    ports,
    dump,
  };
}

it('checks each right in a full Studio run across restarts with fake owner and provider decisions', async () => {
  const f = await fixtureGate();
  const keys = await crypto.subtle.generateKey('Ed25519', false, [
    'sign',
    'verify',
  ]);
  let saved: JournalSnapshot | undefined;
  const journal = createRunJournal({
    signingKey: keys.privateKey,
    verificationKey: keys.publicKey,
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
  const grants = new Set<string>();
  const open = async () => {
    const gate = await f.create({
      verify: async (scope) => {
        const authorization = await f.approval(scope);
        grants.add(authorization.evidenceDigest);
        return authorization;
      },
    });
    return createStudioRun({
      ...f.options,
      journal,
      authority: gate.authorize,
      ports: gate.protect(f.ports),
      consent: {
        approved: async () => true,
        start: async () => {
          throw Error();
        },
        status: async () => {
          throw Error();
        },
      },
    });
  };
  let trace = await (await open()).start();
  for (const item of f.bundle.effects) {
    trace = await (await open()).advance(trace.run.revision);
    expect(f.calls.at(-1)).toBe(item.id);
  }
  expect(trace.run.state).toBe('completed');
  expect(describeAuthority(plan)).toMatchObject({
    ownerDecisions: grants.size,
    aboveTarget: true,
    byRight: {
      custody: 2,
      chain: 7,
      matrix: 5,
      index: 1,
      vfs: 3,
      deployment: 2,
    },
  });
  expect(grants.size).toBe(20);
  expect(f.dump()).not.toMatch(
    /signature:|secret:|recoveryVerified|rotationVerified|did:ixo:|test-authority-nonce/,
  );
});

it('requires verified recovery and rotation before funding, and checks new identifiers and originating inputs', async () => {
  const f = await fixtureGate();
  for (const field of ['rotationVerified', 'recoveryVerified']) {
    const g = await f.create({
      resolve: async (expected) => ({
        ...expected,
        providerReceiptDigest: plan.artifacts.app,
        ...(field === 'rotationVerified'
          ? { recoveryVerified: true as const }
          : { rotationVerified: true as const }),
      }),
    });
    expect(await g.authorize(f.input('fund'))).toBeNull();
  }
  for (const step of [
    'link-domain',
    'deploy-oracle',
    'link-domain-card',
    'fund',
  ]) {
    for (const replace of [
      { identifier: 'substitution' },
      { producerInput: null },
      { providerReceiptDigest: 'invalid' },
    ]) {
      const g = await f.create({
        resolve: async (expected) => ({
          ...expected,
          providerReceiptDigest: plan.artifacts.app,
          ...replace,
        }),
      });
      expect(await g.authorize(f.input(step))).toBeNull();
    }
  }
  const g = await f.create();
  expect(await g.authorize(f.input('fund'))).toMatch(/^sha256:/);
});

it('fails closed on widened rights, expired or unavailable evidence and invalid contexts', async () => {
  const f = await fixtureGate();
  for (const verify of [
    async () => ({ status: 'revoked' as const }),
    async () => null,
    async () => {
      throw Error('private provider failure');
    },
    async (scope: EnforcementScope) =>
      f.approval({ ...scope, right: 'deployment' }),
    async (scope: EnforcementScope) => ({
      ...(await f.approval(scope)),
      mode: 'vfs.read' as const,
    }),
    async (scope: EnforcementScope) => ({
      ...(await f.approval(scope)),
      maxSpendUixo: 370001,
    }),
    async (scope: EnforcementScope) => ({
      ...(await f.approval(scope)),
      feeUixo: 30001,
    }),
    async (scope: EnforcementScope) => ({
      ...(await f.approval(scope)),
      issuedAt: t + 1,
    }),
    async (scope: EnforcementScope) => ({
      ...(await f.approval(scope)),
      expiresAt: t,
    }),
    async (scope: EnforcementScope) => ({
      ...(await f.approval(scope)),
      extraCapability: true,
    }),
  ]) {
    const gate = await f.create({ verify });
    expect(await gate.authorize(f.input('fund'))).toBeNull();
  }
  const gate = await f.create();
  const ctx = f.input('fund');
  expect(await gate.authorize({ ...ctx, remainingUixo: 249999 })).toBeNull();
  expect(
    await gate.authorize({
      ...ctx,
      request: { ...ctx.request, agentDid: plan.oracleDid },
    }),
  ).toBeNull();
  expect(
    await gate.authorize({
      ...ctx,
      effect: { ...ctx.effect, inputDigest: plan.artifacts.skill },
    }),
  ).toBeNull();
  expect(f.dump()).toBe('[]');
});

it('serializes separate isolates against aggregate and action caps, retaining outstanding reservations', async () => {
  for (const perAction of [true, false]) {
    const f = await fixtureGate();
    const group = perAction
      ? ['create-entity', 'key-agreement']
      : ['create-entity', 'link-domain-card'];
    const verify: EnforcementOptions['verify'] = async (scope) => ({
      ...(await f.approval(scope)),
      feeUixo: 20000,
      maxSpendUixo: perAction ? 370000 : 30000,
    });
    const results = await Promise.all(
      group.map(async (step) =>
        (await f.create({ verify })).authorize(f.input(step)),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const loser = f.input(group[results.indexOf(null)]!);
    expect(await (await f.create({ verify })).authorize(loser)).toBeNull();
    const renewed = await f.create({
      verify: async (scope) => ({
        ...(await f.approval(scope)),
        feeUixo: 20000,
      }),
    });
    expect(await renewed.authorize(loser)).toBeNull();
  }
});

it('persists revocation across instances and blocks replays even with changed IDs or a fresh mandate', async () => {
  const f = await fixtureGate();
  let evidence = '';
  const g = await f.create({
    verify: async (scope) => {
      const result = await f.approval(scope);
      evidence = result.evidenceDigest;
      return result;
    },
  });
  expect(await g.authorize(f.input('fund'))).toBeTruthy();
  const guarded = g.protect(f.ports);
  const signatureRef = await guarded.signer(f.send('fund'));
  await expect(
    guarded.transport({ ...f.send('fund'), signatureRef: 'substituted' }),
  ).rejects.toThrow();
  await (await f.create()).revoke(evidence);
  await expect(
    guarded.transport({ ...f.send('fund'), signatureRef }),
  ).rejects.toThrow();
  expect(f.calls).toEqual([]);
  const ctx = f.input('deploy-mcp');
  expect(await g.authorize(ctx)).toBeTruthy();
  const results = await Promise.allSettled(
    Array.from({ length: 12 }, async () =>
      (await f.create()).protect(f.ports).transport(f.send('deploy-mcp')),
    ),
  );
  expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  expect(f.calls).toEqual(['deploy-mcp']);
  expect(await g.authorize(ctx)).toBeNull();
  expect(
    await g.authorize({ ...ctx, effect: { ...ctx.effect, effectId: 'other' } }),
  ).toBeNull();
  const renewal = { ...ctx.request, nonce: 'new-test-authority-nonce' };
  expect(
    await (
      await f.create({ request: renewal })
    ).authorize({ ...ctx, request: renewal }),
  ).toBeNull();
  const reused = { ...ctx.request, runId: 'different' };
  expect(
    await (
      await f.create({ request: reused })
    ).authorize({ ...ctx, request: reused }),
  ).toBeNull();
});

it('limits VFS REST invocations to one approved private CID for at most sixty seconds', async () => {
  const f = await fixtureGate();
  let reads = 0;
  const read = async (scope: EnforcementScope) => {
    expect(scope.invocation).toMatchObject({
      audience: 'did:web:testnet.vfs.ixo.earth',
      can: 'fs/read',
      with: 'ixo:filesystem/' + material.entityDid,
      nb: { cids: [f.send('vfs-domain').effect.payload.cid] },
    });
    reads++;
  };
  for (const verify of [
    async (scope: EnforcementScope) => ({
      ...(await f.approval(scope)),
      expiresAt: t + 61,
    }),
    async (scope: EnforcementScope) =>
      f.approval({
        ...scope,
        invocation: { ...scope.invocation!, can: 'fs/write' as never },
      }),
  ]) {
    const gate = await f.create({ verify });
    await expect(gate.readPrivate('vfs-domain', read)).rejects.toThrow(
      'Private read unavailable',
    );
  }
  const gate = await f.create();
  await expect(gate.readPrivate('deploy-mcp', read)).rejects.toThrow();
  await gate.readPrivate('vfs-domain', read);
  await expect(
    (await f.create()).readPrivate('vfs-domain', read),
  ).rejects.toThrow();
  expect(reads).toBe(1);
});

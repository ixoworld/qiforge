import { z } from 'zod';
import { canonicalJson } from './canonical.js';
import {
  AuthorityRequestSchema,
  PlanSchema,
  type Plan,
  type AuthorityRequest,
} from './contracts.js';
import {
  prepareEffects,
  EffectMaterialSchema,
  type EffectMaterial,
  type EffectPorts,
  type EffectRequest,
} from './effects.js';
import { commitment } from './effects-content.js';
import type { StudioRunOptions } from './studio.js';

export const rightByStep = Object.freeze({
  'prepare-custody': 'custody',
  'create-account': 'custody',
  fund: 'chain',
  'create-entity': 'chain',
  'key-agreement': 'chain',
  'link-domain-card': 'chain',
  'link-agent-card': 'chain',
  'link-authz': 'chain',
  'link-domain': 'chain',
  'setup-matrix': 'matrix',
  'upload-profile': 'matrix',
  'upload-domain-card': 'matrix',
  'upload-agent-card': 'matrix',
  'upload-authz': 'matrix',
  'vfs-description': 'vfs',
  'vfs-changelog': 'vfs',
  'vfs-domain': 'vfs',
  'deploy-mcp': 'deployment',
  'deploy-oracle': 'deployment',
  'publish-index': 'index',
} as const);
type Step = keyof typeof rightByStep;
type Right = (typeof rightByStep)[Step];
const steps: Record<Plan['actions'][number]['kind'], Step[]> = {
  fund: ['fund'],
  register: [
    'prepare-custody',
    'create-account',
    'upload-profile',
    'create-entity',
    'key-agreement',
  ],
  matrix: ['setup-matrix'],
  'publish-service': [
    'upload-domain-card',
    'link-domain-card',
    'upload-agent-card',
    'link-agent-card',
    'upload-authz',
    'link-authz',
    'publish-index',
  ],
  'publish-domain': [
    'vfs-description',
    'vfs-changelog',
    'vfs-domain',
    'link-domain',
  ],
  deploy: ['deploy-mcp', 'deploy-oracle'],
};

/** Count provider decisions separately from the single Studio plan review. */
export function describeAuthority(input: Plan) {
  const plan = PlanSchema.parse(input);
  const byRight = {
    chain: 0,
    custody: 0,
    matrix: 0,
    vfs: 0,
    deployment: 0,
    index: 0,
  };
  for (const action of plan.actions)
    for (const step of steps[action.kind]) byRight[rightByStep[step]]++;
  const ownerDecisions = Object.values(byRight).reduce((a, b) => a + b, 0);
  return {
    ownerDecisions,
    byRight,
    ...(plan.actions.some((a) => a.kind === 'register')
      ? {
          scoped: {
            maxOwnerDecisions: 3,
            includesPlanReview: true,
            requiresProviderPreflight: true,
          },
        }
      : {}),
    aboveTarget: ownerDecisions > 3,
    reason:
      'Pandora supports scoped reads of individual VFS files. Each provisioning write still requires a separate owner decision.',
  };
}

const {
  planDigest: digest,
  runId: id,
  maxSpendUixo: amount,
  expiresAt: timestamp,
} = AuthorityRequestSchema.shape;
const proof = z.strictObject({
  status: z.literal('verified'),
  mode: z.enum(['owner-signature', 'vfs.read', 'scoped-write']),
  grantDigest: digest.optional(),
  scopeDigest: digest,
  // Stable digest of the verified one-use invocation or signature approval.
  evidenceDigest: digest,
  issuedAt: timestamp,
  expiresAt: timestamp,
  feeUixo: amount,
  maxSpendUixo: amount,
});
type Proof = z.infer<typeof proof>;
const evidence = z.strictObject({
  producer: id,
  producerInput: digest.nullable(),
  identifier: z.string().min(1),
  providerReceiptDigest: digest,
  recoveryVerified: z.literal(true).optional(),
  rotationVerified: z.literal(true).optional(),
});
type Evidence = z.infer<typeof evidence>;
const reservation = z.strictObject({
  actionId: id,
  step: id,
  effectId: id,
  proofDigest: digest,
  grantDigest: digest.optional(),
  confirmedReceipt: digest.optional(),
  cost: amount,
  signed: z.boolean(),
  dispatched: z.boolean(),
});
const ledger = z.strictObject({
  binding: digest,
  ceiling: amount,
  reservations: z.array(reservation).max(32),
});
const channel = z.enum([
  'chain',
  'custody',
  'matrix',
  'vfs',
  'deployment',
  'index',
]);
export type EnforcementScope = {
  request: AuthorityRequest;
  right: Right;
  step: string;
  inputDigest: string;
  effectId: string;
  bindings: Evidence[];
  invocation?: {
    audience: 'did:web:testnet.vfs.ixo.earth';
    can: 'fs/read';
    with: string;
    nb: { cids: [string] };
  };
};
/** Equality precondition for a provider attestation, never proof of authority itself. */
export function enforcementDigest(scope: EnforcementScope) {
  return commitment(scope);
}
interface Transaction {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
}
export interface EnforcementStore {
  transaction<T>(body: (tx: Transaction) => Promise<T>): Promise<T>;
}
/** One private, non-rollback transaction namespace per authenticated tenant. */
export function durableEnforcementStore(
  storage: EnforcementStore,
): EnforcementStore {
  return { transaction: (body) => storage.transaction(body) };
}
export interface EnforcementOptions {
  plan: Plan;
  request: AuthorityRequest;
  material: EffectMaterial;
  store: EnforcementStore;
  now: () => number;
  /** Independently verify the exact provider approval, issuer, session, current role and revocation. Never echo the challenge as evidence. */
  verify: (
    scope: EnforcementScope,
  ) => Promise<Proof | { status: 'revoked' | 'unsupported' } | null>;
  /** Authenticate provider receipts or explicit pre-existing resource readback. */
  resolve: (
    expected: Pick<Evidence, 'producer' | 'producerInput' | 'identifier'>,
    request: AuthorityRequest,
  ) => Promise<Evidence | null>;
}
function guard(ok: unknown): asserts ok {
  if (!ok) throw Error('Authority unavailable');
}
const prefix = 'studio:policy:v1:';
const spentKey = (value: string) => prefix + 'used:' + value;
export const enforcementRevocationKey = (value: string) =>
  prefix + 'revoked:' + value;
const copy = <T>(x: T): T => JSON.parse(canonicalJson(x));

/** Trusted server only. No invocation, wallet material or provider grant is persisted here. */
export async function createEnforcement(options: EnforcementOptions) {
  const { store, verify, resolve, now } = options;
  const plan = PlanSchema.parse(copy(options.plan));
  const request = AuthorityRequestSchema.parse(copy(options.request));
  const material = EffectMaterialSchema.parse(copy(options.material));
  const bundle = await prepareEffects(plan, material);
  guard(
    request.ownerDid === plan.ownerDid &&
      request.chainId === plan.chainId &&
      request.planDigest === bundle.planDigest &&
      canonicalJson(request.actionIds) ===
        canonicalJson(plan.actions.map((a) => a.id)) &&
      request.maxSpendUixo <=
        plan.actions.reduce(
          (s, a) => s + a.maxFeeUixo + (a.amountUixo ?? 0),
          0,
        ),
  );
  const { runId, ownerDid, chainId, agentDid, audience } = request;
  const binding = await commitment({
    runId,
    ownerDid,
    chainId,
    agentDid,
    audience,
    effects: bundle.effectsDigest,
  });
  const runKey = prefix + 'run:' + runId;
  const nonceKey = prefix + 'nonce:' + (await commitment(request.nonce));
  const mandate = await commitment(request);

  async function resolveBinding(producer: Step, identifier: string) {
    const producerInput =
      bundle.effects.find((e) => e.id === producer)?.inputDigest ?? null;
    const expected = { producer, producerInput, identifier };
    const seen = evidence.parse(await resolve(copy(expected), copy(request)));
    guard(
      seen.producer === producer &&
        seen.producerInput === producerInput &&
        seen.identifier === identifier,
    );
    if (producer === 'prepare-custody')
      guard(seen.recoveryVerified && seen.rotationVerified);
    return seen;
  }
  async function scopeFor(
    step: string,
    effectId: string,
    read = false,
  ): Promise<EnforcementScope> {
    const effect = bundle.effects.find((x) => x.id === step);
    guard(effect && Object.hasOwn(rightByStep, step));
    const right = channel.parse(rightByStep[step as Step]);
    const bindings: Evidence[] = [];
    if (step === 'fund' || step === 'create-account')
      bindings.push(await resolveBinding('prepare-custody', plan.oracleDid));
    if (step === 'create-entity') {
      bindings.push(await resolveBinding('create-account', plan.oracleDid));
      bindings.push(
        await resolveBinding('upload-profile', material.media.profile),
      );
    }
    if (
      step.startsWith('link-') ||
      right === 'vfs' ||
      step === 'publish-index' ||
      step === 'key-agreement' ||
      step === 'deploy-oracle'
    )
      bindings.push(await resolveBinding('create-entity', material.entityDid));
    if (step === 'link-authz')
      bindings.push(await resolveBinding('upload-authz', material.media.authz));
    if (step === 'link-domain-card')
      bindings.push(
        await resolveBinding('upload-domain-card', material.media.domainCard),
      );
    if (step === 'link-agent-card')
      bindings.push(
        await resolveBinding('upload-agent-card', material.media.agentCard),
      );
    if (step === 'link-domain') {
      guard(material.domainFileId);
      bindings.push(await resolveBinding('vfs-domain', material.domainFileId));
    }
    if (step === 'deploy-oracle')
      bindings.push(
        await resolveBinding('deploy-mcp', plan.deployment.mcpWorker),
      );
    const scope: EnforcementScope = {
      request: copy(request),
      step,
      effectId: id.parse(effectId),
      inputDigest: effect.inputDigest,
      right,
      bindings,
    };
    if (read) {
      guard(right === 'vfs' && typeof effect.payload.cid === 'string');
      scope.invocation = {
        audience: 'did:web:testnet.vfs.ixo.earth',
        can: 'fs/read',
        with: 'ixo:filesystem/' + material.entityDid,
        nb: { cids: [effect.payload.cid] },
      };
    }
    return scope;
  }

  function fresh(p: Proof) {
    const t = now();
    guard(
      Number.isSafeInteger(t) &&
        p.issuedAt <= t &&
        t < p.expiresAt &&
        p.expiresAt <= request.expiresAt,
    );
  }
  async function check(scope: EnforcementScope) {
    const p = proof.parse(copy(await verify(copy(scope))));
    guard(
      p.scopeDigest === (await enforcementDigest(scope)) &&
        p.maxSpendUixo <= request.maxSpendUixo,
    );
    if (scope.invocation)
      guard(
        p.mode === 'vfs.read' &&
          p.expiresAt - p.issuedAt <= 60 &&
          p.feeUixo === 0 &&
          p.maxSpendUixo === 0,
      );
    else
      guard(
        p.mode === 'owner-signature' ||
          (p.mode === 'scoped-write' && p.grantDigest),
      );
    fresh(p);
    return p;
  }
  async function current(tx: Transaction, p: Proof) {
    const prior = await tx.get(nonceKey);
    guard(prior === undefined || prior === mandate);
    guard(
      (await tx.get(enforcementRevocationKey(p.evidenceDigest))) === undefined,
    );
    if (p.grantDigest)
      guard(
        (await tx.get(enforcementRevocationKey(p.grantDigest))) === undefined,
      );
    fresh(p);
  }
  async function confirmed(grantDigest: string) {
    const raw = await store.transaction((tx) => tx.get(runKey));
    if (raw === undefined) return new Map<string, string>();
    const state = ledger.parse(raw);
    guard(state.binding === binding);
    const receipts = new Map<string, string>();
    for (const item of state.reservations)
      if (
        item.grantDigest === grantDigest &&
        item.dispatched &&
        item.confirmedReceipt
      )
        receipts.set(item.effectId, item.confirmedReceipt);
    return receipts;
  }
  async function revoke(evidenceDigest: string) {
    const key = enforcementRevocationKey(digest.parse(evidenceDigest));
    await store.transaction((tx) => tx.put(key, true));
  }
  async function readPrivate(
    step: string,
    invoke: (scope: EnforcementScope) => Promise<void>,
  ) {
    try {
      const scope = await scopeFor(step, 'read-' + step, true);
      const p = await check(scope);
      await store.transaction(async (tx) => {
        await current(tx, p);
        guard((await tx.get(spentKey(p.evidenceDigest))) === undefined);
        await tx.put(nonceKey, mandate);
        await tx.put(spentKey(p.evidenceDigest), true);
      });
      const latest = await check(scope);
      guard(canonicalJson(p) === canonicalJson(latest));
      await store.transaction((tx) => current(tx, p));
      fresh(p);
      await invoke(scope);
    } catch {
      throw Error('Private read unavailable');
    }
  }

  async function reserve(
    step: string,
    effectId: string,
    phase: 'authorize' | 'sign' | 'dispatch',
    remaining?: number,
  ) {
    const scope = await scopeFor(step, effectId);
    const effect = bundle.effects.find((x) => x.id === step);
    const action = plan.actions.find((x) => x.id === effect?.actionId);
    guard(effect && action);
    const p = await check(scope);
    const proofDigest = await commitment(p);
    const cost = (action.amountUixo ?? 0) + p.feeUixo;
    guard(
      p.feeUixo <= action.maxFeeUixo &&
        (remaining === undefined || cost <= remaining),
    );
    await store.transaction(async (tx) => {
      await current(tx, p);
      const raw = await tx.get(runKey);
      const state =
        raw === undefined
          ? {
              binding,
              ceiling: request.maxSpendUixo,
              reservations: [] as z.infer<typeof reservation>[],
            }
          : ledger.parse(raw);
      guard(state.binding === binding && p.maxSpendUixo <= state.ceiling);
      const prior = state.reservations.find(
        (item) => item.step === step || item.effectId === effectId,
      );
      if (prior) {
        guard(
          prior.step === step &&
            prior.effectId === effectId &&
            prior.proofDigest === proofDigest &&
            !prior.dispatched,
        );
        if (phase === 'sign') {
          guard(!prior.signed && effect.port === 'signer');
          prior.signed = true;
        }
        if (phase === 'dispatch') {
          guard(effect.port !== 'signer' || prior.signed);
          prior.dispatched = true;
        }
      } else {
        guard(
          phase === 'authorize' &&
            (await tx.get(spentKey(p.evidenceDigest))) === undefined,
        );
        let total = cost,
          actionTotal = cost;
        for (const item of state.reservations) {
          total += item.cost;
          if (item.actionId === action.id) actionTotal += item.cost;
        }
        guard(
          total <= p.maxSpendUixo &&
            actionTotal <= action.maxFeeUixo + (action.amountUixo ?? 0),
        );
        state.ceiling = p.maxSpendUixo;
        state.reservations.push({
          step,
          actionId: action.id,
          effectId,
          cost,
          proofDigest,
          ...(p.grantDigest ? { grantDigest: p.grantDigest } : {}),
          signed: false,
          dispatched: false,
        });
        await tx.put(nonceKey, mandate);
        await tx.put(spentKey(p.evidenceDigest), true);
      }
      fresh(p);
      await tx.put(runKey, state);
    });
    fresh(p);
    return proofDigest;
  }
  const authorize: StudioRunOptions['authority'] = async (context) => {
    try {
      const { effect, request: submitted, remainingUixo } = copy(context);
      guard(canonicalJson(request) === canonicalJson(submitted));
      const expected = bundle.effects.find((e) => e.id === effect.step);
      guard(
        expected &&
          effect.inputDigest === expected.inputDigest &&
          effect.actionId === expected.actionId,
      );
      return await reserve(
        effect.step,
        effect.effectId,
        'authorize',
        amount.parse(remainingUixo),
      );
    } catch {
      return null;
    }
  };
  function protect(ports: EffectPorts): EffectPorts {
    // A wallet result stays local to the current handoff. A crash here is
    // ambiguous and requires reconciliation, never a replacement signature.
    const signatures = new Map<string, string>();
    function pinned(input: EffectRequest) {
      const { effect, effectId } = copy(input);
      const expected = bundle.effects.find((e) => e.id === effect.id);
      guard(expected && canonicalJson(expected) === canonicalJson(effect));
      return Object.freeze({ effect: expected, effectId: id.parse(effectId) });
    }
    async function claim(
      input: EffectRequest,
      phase: 'sign' | 'dispatch',
      port: 'signer' | 'custody' | 'transport',
    ) {
      const { effect, effectId } = input;
      guard(
        effect.port === port ||
          (effect.port === 'signer' && port === 'transport'),
      );
      await reserve(effect.id, effectId, phase);
    }
    return {
      async custody(raw) {
        const input = pinned(raw);
        await claim(input, 'dispatch', 'custody');
        return ports.custody(input);
      },
      async signer(raw) {
        const input = pinned(raw);
        await claim(input, 'sign', 'signer');
        const ref = await ports.signer(input);
        guard(typeof ref === 'string' && ref.trim());
        signatures.set(input.effectId, ref);
        return ref;
      },
      async transport(raw) {
        const { signatureRef } = raw;
        const input = pinned(raw);
        if (input.effect.port === 'signer') {
          guard(
            signatureRef && signatures.get(input.effectId) === signatureRef,
          );
          signatures.delete(input.effectId);
        } else guard(signatureRef === undefined);
        await claim(input, 'dispatch', 'transport');
        return ports.transport(
          signatureRef ? { ...input, signatureRef } : input,
        );
      },
      async readback(rawInput) {
        const input = pinned(rawInput);
        const seen = await ports.readback(input);
        if (seen.status !== 'confirmed') return seen;
        return store.transaction(async (tx) => {
          const raw = await tx.get(runKey);
          if (raw === undefined) return { status: 'conflict' } as const;
          const state = ledger.parse(raw);
          const item = state.reservations.find(
            (i) => i.effectId === input.effectId && i.step === input.effect.id,
          );
          if (
            state.binding !== binding ||
            !item?.dispatched ||
            seen.effectId !== input.effectId ||
            seen.inputDigest !== input.effect.inputDigest ||
            !amount.safeParse(seen.costUixo).success ||
            seen.costUixo > item.cost ||
            (item.confirmedReceipt &&
              item.confirmedReceipt !== seen.providerReceiptDigest)
          )
            return { status: 'conflict' } as const;
          if (item.grantDigest && !item.confirmedReceipt) {
            item.confirmedReceipt = digest.parse(seen.providerReceiptDigest);
            await tx.put(runKey, state);
          }
          return seen;
        });
      },
    };
  }
  return { authorize, protect, readPrivate, revoke, confirmed };
}

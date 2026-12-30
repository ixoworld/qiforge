import { z } from 'zod';
import { canonicalJson } from './canonical.js';
import {
  AuthorityRequestSchema,
  PlanSchema,
  type AuthorityRequest,
} from './contracts.js';
import { prepareEffects, EffectMaterialSchema } from './effects.js';
import { commitment } from './effects-content.js';
import { journalEffectId } from './journal.js';
import {
  createEnforcement,
  enforcementDigest,
  enforcementRevocationKey,
  rightByStep,
  type EnforcementOptions,
  type EnforcementScope,
} from './enforcement.js';

export type ScopePhase = 'identity' | 'publication';
type Right = EnforcementScope['right'];
const identitySteps = new Set([
  'prepare-custody',
  'fund',
  'create-account',
  'setup-matrix',
  'upload-profile',
  'create-entity',
]);
function requireScope(value: unknown): asserts value {
  if (!value) throw Error('Scoped authorisation unavailable');
}
export function scopePhase(step: string): ScopePhase {
  requireScope(Object.hasOwn(rightByStep, step));
  return identitySteps.has(step) ? 'identity' : 'publication';
}
const {
  runId: id,
  planDigest: digest,
  maxSpendUixo: amount,
  expiresAt: timestamp,
} = AuthorityRequestSchema.shape;
const identitySchema = z.strictObject({
  producer: z.literal('create-entity'),
  producerInput: digest,
  identifier: z.string(),
  providerReceiptDigest: digest,
});
export type ScopedGrant = {
  version: 1;
  phase: ScopePhase;
  tenant: string;
  request: AuthorityRequest;
  issuedAt: number;
  effectsDigest: string;
  previousGrantDigest: string | null;
  identity: z.infer<typeof identitySchema> | null;
  effects: {
    step: string;
    actionId: string;
    effectId: string;
    inputDigest: string;
    right: Right;
    feeUixo: number;
    amountUixo: number;
  }[];
};

export interface ScopedOptions extends Omit<EnforcementOptions, 'verify'> {
  tenant: string;
  /** Resolve from the authenticated owner's current verification relationship, never from the client. */
  ownerKey: CryptoKey;
  quotes: Record<string, number>;
  /** True only if all active adapters within this right can enforce the exact signed schedule. */
  supports: (right: Right, effects: ScopedGrant['effects']) => Promise<boolean>;
  /** Revalidate the provider role, live quote and revocation at each check, including immediately before dispatch. */
  active: (
    grant: ScopedGrant,
    scope: EnforcementScope,
    signature: Uint8Array,
  ) => Promise<boolean>;
}
export function scopedGrantBytes(grant: ScopedGrant) {
  return new TextEncoder().encode(
    'qiforge-studio/v1/scoped-write\n' + canonicalJson(grant),
  );
}
const saved = z.strictObject({
  issuedAt: timestamp,
  signature: z.array(z.int().min(0).max(255)).length(64),
});
const copy = <T>(value: T): T => JSON.parse(canonicalJson(value));

/** Server-only gate. Pair with createStudioRun for review and ordered, verified readback.
 * A batch grants no VFS read, wildcard operation, extra signature or unquoted fee.
 */
export async function createScopedEnforcement(options: ScopedOptions) {
  const { ownerKey, now, store, resolve, supports, active } = options;
  const plan = PlanSchema.parse(copy(options.plan));
  const request = AuthorityRequestSchema.parse(copy(options.request));
  const material = EffectMaterialSchema.parse(copy(options.material));
  const tenant = id.parse(options.tenant);
  const quotes = copy(options.quotes);
  const bundle = await prepareEffects(plan, material);
  requireScope(
    ownerKey.type === 'public' && ownerKey.algorithm.name === 'Ed25519',
  );
  requireScope(Object.keys(quotes).length === bundle.effects.length);
  const effects = await Promise.all(
    bundle.effects.map(async (effect) => {
      const { id: step, actionId, inputDigest } = effect;
      requireScope(
        Object.hasOwn(rightByStep, step) && Object.hasOwn(quotes, step),
      );
      const right = rightByStep[step as keyof typeof rightByStep];
      const effectId = await journalEffectId(request, {
        step,
        actionId,
        inputDigest,
      });
      const action = plan.actions.find((a) => a.id === actionId)!;
      return {
        step,
        actionId,
        effectId,
        inputDigest,
        right,
        feeUixo: amount.parse(quotes[step]),
        amountUixo: action.amountUixo ?? 0,
      };
    }),
  );
  const entity = effects.find((e) => e.step === 'create-entity');
  requireScope(entity);
  for (const action of plan.actions) {
    const fees = effects
      .filter((e) => e.actionId === action.id)
      .reduce((n, e) => n + e.feeUixo, 0);
    requireScope(fees <= action.maxFeeUixo);
  }
  requireScope(
    effects.reduce((n, e) => n + e.feeUixo + e.amountUixo, 0) <=
      request.maxSpendUixo,
  );
  const rights = [...new Set(effects.map((e) => e.right))];
  const prefix = 'studio:batch:v1:' + tenant + ':' + request.runId + ':';
  const phases = {
    identity: await commitment(prefix + 'identity'),
    publication: await commitment(prefix + 'publication'),
  };
  const revoked = (phase: ScopePhase) =>
    enforcementRevocationKey(phases[phase]);
  function fresh(issuedAt: number) {
    const t = timestamp.parse(now());
    requireScope(timestamp.parse(issuedAt) <= t && t < request.expiresAt);
  }
  async function preflight() {
    for (const right of rights)
      requireScope(
        (await supports(
          right,
          copy(effects.filter((e) => e.right === right)),
        )) === true,
      );
    fresh(now());
  }
  async function verifySignature(grant: ScopedGrant, signature: Uint8Array) {
    requireScope(
      await crypto.subtle.verify(
        'Ed25519',
        ownerKey,
        new Uint8Array(signature),
        scopedGrantBytes(grant),
      ),
    );
    fresh(grant.issuedAt);
  }
  async function expected(
    phase: ScopePhase,
    issuedAt: number,
  ): Promise<ScopedGrant> {
    requireScope(phase === 'identity' || phase === 'publication');
    fresh(issuedAt);
    let identity = null;
    let previousGrantDigest = null;
    if (phase === 'publication') {
      const previous = (await read('identity'))?.grant;
      requireScope(previous && entity);
      previousGrantDigest = await commitment(previous);
      const receipts = await gate.confirmed(phases.identity);
      for (const e of previous.effects) requireScope(receipts.has(e.effectId));
      const producer = 'create-entity';
      const identifier = material.entityDid;
      const producerInput = entity.inputDigest;
      identity = identitySchema.parse(
        await resolve({ producer, identifier, producerInput }, copy(request)),
      );
      requireScope(
        identity.providerReceiptDigest === receipts.get(entity.effectId) &&
          identity.identifier === identifier &&
          identity.producerInput === producerInput,
      );
    }
    return {
      version: 1,
      tenant,
      request: copy(request),
      phase,
      issuedAt,
      previousGrantDigest,
      identity,
      effectsDigest: bundle.effectsDigest,
      effects: copy(effects.filter((e) => scopePhase(e.step) === phase)),
    };
  }
  async function read(
    phase: ScopePhase,
  ): Promise<{ grant: ScopedGrant; signature: Uint8Array } | null> {
    requireScope(phase === 'identity' || phase === 'publication');
    const value = await store.transaction(async (tx) => {
      requireScope((await tx.get(revoked(phase))) === undefined);
      return tx.get(prefix + phase);
    });
    if (value === undefined) return null;
    const record = saved.parse(value);
    const grant = await expected(phase, record.issuedAt);
    const signature = new Uint8Array(record.signature);
    await verifySignature(grant, signature);
    return { grant, signature };
  }
  async function challenge(phase: ScopePhase) {
    await preflight();
    requireScope(!(await read(phase)));
    return expected(phase, now());
  }
  async function accept(
    input: ScopedGrant,
    signature: Uint8Array | ArrayBuffer,
  ) {
    const grant = copy(input);
    const bytes = new Uint8Array(new Uint8Array(signature));
    const { phase, issuedAt } = grant;
    await preflight();
    requireScope(
      canonicalJson(grant) === canonicalJson(await expected(phase, issuedAt)),
    );
    await verifySignature(grant, bytes);
    await store.transaction(async (tx) => {
      requireScope(
        (await tx.get(revoked(phase))) === undefined &&
          (await tx.get(revoked('identity'))) === undefined &&
          (await tx.get(prefix + phase)) === undefined,
      );
      fresh(issuedAt);
      await tx.put(prefix + phase, { issuedAt, signature: [...bytes] });
    });
  }
  async function revoke(phase: ScopePhase) {
    requireScope(phase === 'identity' || phase === 'publication');
    await store.transaction(async (tx) => {
      await tx.put(revoked(phase), true);
      if (phase === 'identity') await tx.put(revoked('publication'), true);
    });
  }

  const gate = await createEnforcement({
    plan,
    material,
    request,
    resolve,
    store,
    now,
    async verify(scope) {
      requireScope(!scope.invocation);
      await preflight();
      const phase = scopePhase(scope.step);
      const accepted = await read(phase);
      requireScope(accepted);
      const { grant, signature } = accepted;
      const leaf = grant.effects.find((e) => e.step === scope.step);
      requireScope(
        leaf &&
          leaf.effectId === scope.effectId &&
          leaf.right === scope.right &&
          leaf.inputDigest === scope.inputDigest,
      );
      // Enforce signed order even when the caller bypasses the run coordinator.
      const confirmed = await gate.confirmed(phases[phase]);
      for (const predecessor of grant.effects) {
        if (predecessor === leaf) break;
        requireScope(confirmed.has(predecessor.effectId));
      }
      for (const binding of scope.bindings) {
        if (grant.identity && binding.producer === 'create-entity')
          requireScope(
            canonicalJson(binding) === canonicalJson(grant.identity),
          );
        const predecessor = grant.effects.find(
          (e) => e.step === binding.producer,
        );
        if (predecessor)
          requireScope(
            confirmed.get(predecessor.effectId) ===
              binding.providerReceiptDigest,
          );
      }
      requireScope(
        (await active(copy(grant), copy(scope), signature)) === true,
      );
      return {
        status: 'verified',
        mode: 'scoped-write',
        grantDigest: phases[phase],
        evidenceDigest: await commitment({ grant, leaf }),
        scopeDigest: await enforcementDigest(scope),
        issuedAt: grant.issuedAt,
        expiresAt: request.expiresAt,
        feeUixo: leaf.feeUixo,
        maxSpendUixo: request.maxSpendUixo,
      };
    },
  });
  return {
    authorize: gate.authorize,
    protect: gate.protect,
    preflight,
    challenge,
    accept,
    revoke,
    accepted: async (phase: ScopePhase) => Boolean(await read(phase)),
  };
}

import { canonicalJson } from './canonical.js';
import { AuthorityRequestSchema, PlanSchema } from './contracts.js';
import {
  EffectMaterialSchema,
  prepareEffects,
  type EffectPorts,
} from './effects.js';
import { type EnforcementStore } from './enforcement.js';
import { journalEffectId } from './journal.js';
import {
  createScopedEnforcement,
  scopePhase,
  type ScopedOptions,
} from './scoped.js';

/** Trusted receiving gateway configuration. Authenticate the caller and resolve
 * the owner, schedule, quotes and policy independently of the incoming grant. */
export interface ScopedProviderOptions extends ScopedOptions {
  ports: EffectPorts;
}
const copy = <T>(value: T): T => JSON.parse(canonicalJson(value));

// Never share coordinator reservations, revocations or stored signatures.
// The receiver's transaction namespace must also be isolated by tenant.
function receiverStore(store: EnforcementStore): EnforcementStore {
  const prefix = 'studio:provider:v1:';
  return {
    transaction: (fn) =>
      store.transaction((tx) =>
        fn({
          get: (key) => tx.get(prefix + key),
          put: (key, value) => tx.put(prefix + key, value),
        }),
      ),
  };
}

/** One receiving enforcement point across all six adapter families. Its raw
 * signer, storage, custody and transport must be inaccessible to Studio. */
export async function createScopedProvider(input: ScopedProviderOptions) {
  const { ports: raw, active: current } = input;
  const options: ScopedOptions = {
    ...input,
    plan: PlanSchema.parse(copy(input.plan)),
    material: EffectMaterialSchema.parse(copy(input.material)),
    request: AuthorityRequestSchema.parse(copy(input.request)),
    quotes: copy(input.quotes),
    store: receiverStore(input.store),
  };
  const { request, plan, material } = options;
  const bundle = await prepareEffects(plan, material);
  const ids = new Map(
    await Promise.all(
      bundle.effects.map(
        async (e) =>
          [
            e.id,
            await journalEffectId(request, {
              step: e.id,
              actionId: e.actionId,
              inputDigest: e.inputDigest,
            }),
          ] as const,
      ),
    ),
  );
  const gate = await createScopedEnforcement(options);
  const protectedPorts = gate.protect(raw);

  // Observe only the expected operation. Readback can precede consent or
  // follow expiry, but is restricted to receipt reconciliation for this run.
  const ports: EffectPorts = {
    ...protectedPorts,
    async readback(submitted) {
      const item = copy(submitted);
      if (!ids.has(item.effect.id) || ids.get(item.effect.id) !== item.effectId)
        return { status: 'conflict' };
      return protectedPorts.readback(item);
    },
  };

  const active: ScopedOptions['active'] = async (submitted, target, bytes) => {
    try {
      const grant = copy(submitted);
      const scope = copy(target);
      if (
        !(bytes instanceof Uint8Array) ||
        bytes.length !== 64 ||
        scope.invocation ||
        scopePhase(scope.step) !== grant.phase ||
        ids.get(scope.step) !== scope.effectId
      )
        return false;
      const signature = new Uint8Array(bytes);
      const effect = bundle.effects.find((e) => e.id === scope.step);
      if (!effect) return false;
      // Request-local verifier. Rebuild the signed challenge from trusted
      // inputs and independent provider receipts. Even on replay the submitted
      // bytes must match the verified signature for that exact challenge.
      const receiver = await createScopedEnforcement({
        ...options,
        async active(expected, observed, verified) {
          if (
            canonicalJson(expected) !== canonicalJson(grant) ||
            canonicalJson(observed) !== canonicalJson(scope) ||
            !signature.every((byte, i) => byte === verified[i])
          )
            return false;
          return current(expected, observed, verified);
        },
      });
      if (!(await receiver.accepted(grant.phase)))
        await receiver.accept(grant, signature);
      const proof = await receiver.authorize({
        effect: {
          step: effect.id,
          actionId: effect.actionId,
          inputDigest: effect.inputDigest,
          effectId: scope.effectId,
        },
        request: scope.request,
        remainingUixo: request.maxSpendUixo,
      });
      return proof !== null;
    } catch {
      return false;
    }
  };
  return { active, ports, preflight: gate.preflight, revoke: gate.revoke };
}

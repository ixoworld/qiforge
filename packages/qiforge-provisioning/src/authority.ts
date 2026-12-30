import { z } from 'zod';
import { canonicalJson, planDigest } from './canonical.js';
import {
  ActionSchema,
  AuthorityRequestSchema,
  PlanSchema,
  type Action,
} from './contracts.js';

const claims = AuthorityRequestSchema.shape;
const Attempt = z.strictObject({
  plan: PlanSchema,
  action: ActionSchema,
  feeUixo: z.number().int().nonnegative(),
  grantId: z.string().regex(/^[a-z0-9-]{1,64}$/),
  runId: claims.runId,
  ownerDid: claims.ownerDid,
  agentDid: claims.agentDid,
  audience: claims.audience,
  chainId: z.string().min(1).max(64),
});

const Verification = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('verified'),
    request: AuthorityRequestSchema,
  }),
  z.strictObject({ status: z.enum(['revoked', 'unsupported']) }),
]);

export type AuthorityAttempt = z.infer<typeof Attempt>;
export type GrantVerification = z.infer<typeof Verification>;

type Denial =
  | 'invalid-attempt'
  | 'unverified-grant'
  | 'revoked'
  | 'unsupported'
  | 'invalid-clock'
  | 'expired'
  | 'wrong-owner'
  | 'wrong-chain'
  | 'wrong-run'
  | 'wrong-agent'
  | 'wrong-audience'
  | 'changed-plan'
  | 'outside-scope'
  | 'changed-action'
  | 'fee-limit'
  | 'spend-limit'
  | 'replay';

type Verdict =
  | { decision: 'eligible' }
  | { decision: 'denied'; reason: Denial };

/** A redacted simulation result. Never pass this as a grant or a signed execution receipt. */
export type AuthorityProbeReceipt = Verdict & {
  version: 1;
  source: 'local-policy';
  effect: Action['kind'] | null;
  dispatched: false;
};

interface RunState {
  binding: string;
  ceiling: bigint;
  spent: bigint;
  actions: Set<string>;
}

/**
 * Offline feasibility probe. Use one instance per scenario with synthetic fixtures.
 * The trusted verifier supplies the current grant status independently of the
 * attempt. No provider is contacted, no signature is verified and no effect runs.
 * Replay and spend state live only in this instance. A hosted implementation
 * requires durable, atomic reservation and revocation checks at dispatch.
 */
export function createAuthorityProbe(options: {
  verifyGrant: (grantId: string) => GrantVerification | undefined;
  /** Trusted Unix time in seconds. */
  now: () => number;
}) {
  const runs = new Map<string, RunState>();
  const mandates = new Map<string, string>();

  async function evaluate(input: unknown): Promise<AuthorityProbeReceipt> {
    let effect: Action['kind'] | null = null;
    const receipt = (verdict: Verdict): AuthorityProbeReceipt => ({
      version: 1,
      source: 'local-policy',
      effect,
      dispatched: false,
      ...verdict,
    });
    const deny = (reason: Denial) => receipt({ decision: 'denied', reason });

    // Parse a private snapshot before yielding. Never echo the input, the grant,
    // provider errors or Zod issues through the result.
    let attempt: AuthorityAttempt;
    let digest: string;
    try {
      attempt = Attempt.parse(JSON.parse(canonicalJson(input)));
      effect = attempt.action.kind;
      digest = await planDigest(attempt.plan);
    } catch {
      return deny('invalid-attempt');
    }

    const {
      plan,
      action,
      runId,
      ownerDid,
      agentDid,
      audience,
      chainId,
      feeUixo,
    } = attempt;
    // From the fresh verifier lookup through reservation there is no await.
    let verification: GrantVerification;
    try {
      verification = Verification.parse(
        JSON.parse(canonicalJson(options.verifyGrant(attempt.grantId))),
      );
    } catch {
      return deny('unverified-grant');
    }
    if (verification.status !== 'verified') return deny(verification.status);
    const grant = verification.request;
    let now: number;
    try {
      now = options.now();
    } catch {
      return deny('invalid-clock');
    }
    if (!Number.isSafeInteger(now) || now < 0) return deny('invalid-clock');
    if (now >= grant.expiresAt) return deny('expired');
    if (ownerDid !== grant.ownerDid || ownerDid !== plan.ownerDid)
      return deny('wrong-owner');
    if (chainId !== grant.chainId || chainId !== plan.chainId)
      return deny('wrong-chain');
    if (runId !== grant.runId) return deny('wrong-run');
    if (agentDid !== grant.agentDid) return deny('wrong-agent');
    if (audience !== grant.audience) return deny('wrong-audience');
    if (digest !== grant.planDigest) return deny('changed-plan');

    const planned = plan.actions.find((item) => item.id === action.id);
    if (
      !planned ||
      !grant.actionIds.includes(action.id) ||
      grant.actionIds.some((id) => !plan.actions.some((item) => item.id === id))
    ) {
      return deny('outside-scope');
    }
    if (canonicalJson(action) !== canonicalJson(planned))
      return deny('changed-action');
    if (feeUixo > planned.maxFeeUixo) return deny('fee-limit');

    // A nonce identifies one immutable multi-action mandate. Each action can
    // reserve once per run, even after the owner issues a fresh grant.
    const mandate = canonicalJson(grant);
    const previous = mandates.get(grant.nonce);
    if (previous !== undefined && previous !== mandate) return deny('replay');
    const binding = canonicalJson({
      ownerDid,
      agentDid,
      audience,
      chainId,
      digest,
    });
    const budget = BigInt(grant.maxSpendUixo);
    const run = runs.get(runId) ?? {
      binding,
      ceiling: budget,
      spent: 0n,
      actions: new Set<string>(),
    };
    if (run.binding !== binding) return deny('wrong-run');
    if (run.actions.has(action.id)) return deny('replay');
    const total = run.spent + BigInt(planned.amountUixo ?? 0) + BigInt(feeUixo);
    if (total > budget || total > run.ceiling) return deny('spend-limit');

    // Once accepted, a tighter replacement limit cannot be reset by an older grant.
    if (budget < run.ceiling) run.ceiling = budget;
    run.spent = total;
    run.actions.add(action.id);
    runs.set(runId, run);
    mandates.set(grant.nonce, mandate);
    return receipt({ decision: 'eligible' });
  }

  return { evaluate };
}

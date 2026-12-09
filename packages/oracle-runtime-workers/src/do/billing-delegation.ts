/**
 * A Portal turn's billing delegation on its way through the user object.
 * The shell validated the `x-ucan-billing-delegation` header
 * (`shell/auth.ts`, `validateBillingDelegation`) and forwards the result to
 * `POST /turn/:sessionId` as JSON in `TURN_BILLING_DELEGATION_HEADER`; the
 * object puts it on that turn's `TurnRequest` only, as JSON text (facts are
 * arbitrary JSON, which a Workers RPC type cannot describe). The run row
 * stores the request (so a resumed attempt keeps it) until the run ends,
 * when `requestWithoutBillingDelegation` takes it out. Hooks read it through
 * `billingDelegationOf`.
 */
import { z } from 'zod';
import type { BillingDelegation } from '../plugin-api/types';
import type { JsonString } from './contracts';
import type { StoredRunRequest } from './run-request';

/** Shell → user object: the validated billing delegation of one Portal turn (JSON). */
export const TURN_BILLING_DELEGATION_HEADER = 'x-turn-billing-delegation';

const BillingDelegationSchema = z.object({
  raw: z.string().min(1),
  issuer: z.string().min(1),
  audience: z.string().min(1),
  expiration: z.number().int().optional(),
  facts: z.array(z.record(z.string(), z.unknown())),
});

function parseBillingDelegation(json: string): BillingDelegation | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = BillingDelegationSchema.safeParse(value);
  if (!parsed.success) return null;
  // The facts must come through the schema exactly: the record schema drops
  // a `__proto__` key, and a payer read from facts that changed on the way
  // is not the one the person signed. (The shell never forwards such facts:
  // the validator refuses a token whose facts hold one.)
  const raw: unknown =
    typeof value === 'object' && value !== null
      ? Reflect.get(value, 'facts')
      : undefined;
  if (JSON.stringify(parsed.data.facts) !== JSON.stringify(raw)) return null;
  return parsed.data;
}

export type ForwardedBillingDelegationResult =
  | { ok: true; json?: JsonString }
  | { ok: false };

/**
 * The billing delegation the shell forwarded for a turn of `userDid`, as the
 * JSON the turn request carries: none when the header is absent; refused
 * when it does not parse or names another issuer (the shell never sends
 * either).
 */
export function forwardedBillingDelegation(
  header: string | null,
  userDid: string,
): ForwardedBillingDelegationResult {
  if (header === null) return { ok: true };
  const delegation = parseBillingDelegation(header);
  if (!delegation || delegation.issuer !== userDid) return { ok: false };
  return { ok: true, json: JSON.stringify(delegation) };
}

/**
 * `ctx.user.billingDelegation` of a turn: the delegation its request
 * carries, or undefined. Throws on a value that does not parse (only this
 * module writes it): a turn that named a payer must never run as one that
 * did not.
 */
export function billingDelegationOf(
  json: JsonString | undefined,
): BillingDelegation | undefined {
  if (json === undefined) return undefined;
  const delegation = parseBillingDelegation(json);
  if (!delegation)
    throw new Error("the turn's billing delegation could not be read");
  return delegation;
}

/** The `user` fields a turn's contexts spread in: `{ billingDelegation }` or nothing. */
export function billingUserFields(json: JsonString | undefined): {
  billingDelegation?: BillingDelegation;
} {
  const billingDelegation = billingDelegationOf(json);
  return billingDelegation ? { billingDelegation } : {};
}

/**
 * The run row's request without the turn's billing delegation, for the
 * terminal write of a run; null when it carries none (the row is left as
 * it is).
 */
export function requestWithoutBillingDelegation(
  request: string,
): string | null {
  // The key is written literally by JSON.stringify: a request without it
  // carries none, and most runs end without parsing their request.
  if (!request.includes('"billingDelegation"')) return null;
  let stored: StoredRunRequest;
  try {
    stored = JSON.parse(request) as StoredRunRequest;
  } catch {
    return null;
  }
  if (stored.turn?.billingDelegation === undefined) return null;
  const turn = { ...stored.turn };
  delete turn.billingDelegation;
  return JSON.stringify({ ...stored, turn });
}

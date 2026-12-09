/**
 * UCAN authentication for the Workers shell — a port of the Node runtime's
 * `AuthHeaderMiddleware` (`modules/auth/*`), same headers, same semantics:
 *
 *  - Primary:  `Authorization: Bearer <invocation>` + `X-Auth-Type: ucan` — a
 *    user-self-signed root invocation for `{ can: '*', with: 'ixo:oracle' }`
 *    addressed to this oracle's DID. Proves WHO is calling; short TTL.
 *  - `x-ucan-delegation: <base64 CAR>` — authorization material for the
 *    runtime's downstream calls, used when present. It does NOT
 *    authenticate on its own: a delegation is a grant the user hands to
 *    this oracle and it travels on as proof in the invocations the runtime
 *    mints for other services, so anyone who has seen one could otherwise
 *    present it and act as the user. `UCAN_ALLOW_BARE_DELEGATION_AUTH=true`
 *    restores the old fallback for clients that do not send an invocation
 *    yet (the shell logs a deprecation warning per request). A delegation
 *    is only trusted when its issuer equals the authenticated DID and it
 *    expires: a delegation with no expiry anywhere in its chain is refused,
 *    since the runtime stores it and mints on it long after the request,
 *    and nothing else would ever end it.
 *  - `x-ucan-billing-delegation` (Portal turns only, `validateBillingDelegation`):
 *    who pays for that one turn. Checked like `x-ucan-delegation` and more
 *    strictly (issuer = the invocation signer, an expiry on every UCAN of
 *    the chain, at least `MIN_BILLING_DELEGATION_LIFETIME_SECONDS` left); a
 *    bad one refuses the request instead of being ignored, and one whose
 *    DIDs cannot be resolved right now answers 503 (try again).
 *
 * The returned `userDid` is always the cryptographically recovered signer,
 * never a client-claimed value. `did:ixo` keys resolve through Blocksync.
 * Verdicts are cached per isolate keyed by a hash of the token, bounded by
 * the token's own expiry.
 */
import {
  createIxoDIDResolver,
  createUCANValidator,
  defineCapability,
  parseDelegation,
  type DIDKeyResolver,
  type InvocationStore,
} from '@ixo/ucan';
import type { BillingDelegation } from '../plugin-api/types';

/**
 * The shell keeps no replay marks. An auth invocation is a bearer token the
 * client reuses for its whole (short, `UCAN_AUTH_MAX_TTL_SECONDS`-bounded)
 * lifetime, often on several requests at once, so a single-use mark would
 * refuse legitimate repeats. A no-op store also keeps the library from
 * creating its default store, whose hourly `setInterval` would keep a Durable
 * Object resident (this code also runs inside the user object for socket
 * CONNECT auth) and block WebSocket hibernation.
 */
const reusableInvocations: InvocationStore = {
  has: async () => false,
  add: async () => undefined,
  addIfAbsent: async () => true,
};

/**
 * did:ixo key lookups are cached per isolate for this long. A key rotated out
 * of, or removed from, a DID document on-chain is still trusted for up to
 * this long after the change. Failed lookups are never cached.
 */
export const IXO_DID_RESOLUTION_CACHE_TTL_MS = 60_000;
/** Distinct Blocksync URLs that keep a resolver; a deployment uses one. */
const MAX_IXO_RESOLVERS = 8;
const ixoResolvers = new Map<string, DIDKeyResolver>();

/**
 * The isolate's did:ixo resolver for one Blocksync GraphQL URL, built once and
 * reused so its resolution cache and in-flight de-duplication span requests.
 * Each lookup keeps the library's default timeout.
 */
export function sharedIxoDIDResolver(indexerUrl: string): DIDKeyResolver {
  const existing = ixoResolvers.get(indexerUrl);
  if (existing) return existing;
  if (ixoResolvers.size >= MAX_IXO_RESOLVERS) {
    const oldest = ixoResolvers.keys().next().value;
    if (oldest !== undefined) ixoResolvers.delete(oldest);
  }
  const resolver = createIxoDIDResolver({
    indexerUrl,
    cacheTtlMs: IXO_DID_RESOLUTION_CACHE_TTL_MS,
  });
  ixoResolvers.set(indexerUrl, resolver);
  return resolver;
}

export const DEFAULT_UCAN_AUTH_MAX_TTL_SECONDS = 900;
const THREE_MINUTES_MS = 3 * 60 * 1000;
const ORACLE_AUTH_RESOURCE = 'ixo:oracle';
const OracleAuthCapability = defineCapability({ can: '*', protocol: 'ixo:' });

export interface AuthConfig {
  oracleDid: string;
  blocksyncUri: string;
  maxTtlSeconds?: number;
  /**
   * Accept a bare `x-ucan-delegation` (no invocation) as authentication, the
   * legacy fallback. Off unless `UCAN_ALLOW_BARE_DELEGATION_AUTH=true`.
   */
  allowBareDelegation?: boolean;
}

/** The auth config of a deployment, from its raw Worker env (shell and user object alike). */
export function authConfigFromEnv(env: {
  ORACLE_DID: string;
  BLOCKSYNC_GRAPHQL_URL: string;
  UCAN_AUTH_MAX_TTL_SECONDS?: string;
  UCAN_ALLOW_BARE_DELEGATION_AUTH?: string;
}): AuthConfig {
  return {
    oracleDid: env.ORACLE_DID,
    blocksyncUri: env.BLOCKSYNC_GRAPHQL_URL,
    ...(env.UCAN_AUTH_MAX_TTL_SECONDS
      ? { maxTtlSeconds: Number(env.UCAN_AUTH_MAX_TTL_SECONDS) }
      : {}),
    allowBareDelegation: env.UCAN_ALLOW_BARE_DELEGATION_AUTH === 'true',
  };
}

/** The 401 a bare delegation gets while the fallback is off. */
export const INVOCATION_REQUIRED_ERROR =
  'UCAN invocation required: send Authorization: Bearer <invocation> with X-Auth-Type: ucan. An x-ucan-delegation alone no longer authenticates; send it beside the invocation.';

export interface AuthResult {
  userDid: string;
  /** Raw delegation CAR when the client supplied a valid one for this user. */
  delegation?: string;
  delegationExpiration?: number;
  /** Which artifact authenticated the request. */
  via: 'invocation' | 'delegation';
}

export type AuthOutcome =
  | { ok: true; auth: AuthResult }
  | { ok: false; status: number; error: string };

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/** Tiny bounded TTL cache — per isolate, lost on eviction (that's fine). */
class TtlCache<T> {
  private readonly map = new Map<string, CacheEntry<T>>();
  constructor(private readonly max = 5000) {}
  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }
  set(key: string, value: T, expiresAt: number): void {
    if (this.map.size >= this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, { value, expiresAt });
  }
}

/** A delegation the validator accepted for this oracle. */
interface DelegationVerdict {
  /** The delegation's issuer. */
  userDid: string;
  /** Effective expiry (Unix seconds; the earliest across the chain). */
  expiration: number;
  /** The top-level delegation's facts as the validator decoded them. */
  facts: readonly Record<string, unknown>[];
  /**
   * The first UCAN of the chain without an expiry of its own
   * (`issuer → audience`), or null when every one has one. The validator
   * only requires that SOME UCAN of the chain expires.
   */
  unboundedUcan: string | null;
}

/**
 * A delegation the validator did not accept. `unavailable`: it was neither
 * accepted nor found bad, because a DID of its chain could not be resolved
 * right now (`DID_RESOLUTION_UNAVAILABLE`); the same token may pass later.
 */
type DelegationRefusal = { ok: false; error: string; unavailable?: true };

const invocationCache = new TtlCache<{ userDid: string; expiration: number }>();
const delegationCache = new TtlCache<DelegationVerdict>();

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

type InvocationVerdict =
  | { ok: true; userDid: string; expiration: number }
  | { ok: false; error: string };

/**
 * Verifications in progress, by token hash. Concurrent requests carrying one
 * invocation (a page load firing several queries with the same token) share
 * one verification; the entry is dropped as soon as it settles, so a failure
 * reaches only the callers that were already waiting on it.
 */
const pendingInvocations = new Map<string, Promise<InvocationVerdict>>();

async function validateInvocation(
  invocation: string,
  cfg: AuthConfig,
): Promise<InvocationVerdict> {
  const key = JSON.stringify([
    cfg.oracleDid,
    cfg.blocksyncUri,
    cfg.maxTtlSeconds ?? DEFAULT_UCAN_AUTH_MAX_TTL_SECONDS,
    await sha256(invocation),
  ]);
  const cached = invocationCache.get(key);
  if (cached) return { ok: true, ...cached };

  const pending = pendingInvocations.get(key);
  if (pending) return pending;
  const verification = verifyInvocation(invocation, key, cfg).finally(() => {
    pendingInvocations.delete(key);
  });
  pendingInvocations.set(key, verification);
  return verification;
}

async function verifyInvocation(
  invocation: string,
  key: string,
  cfg: AuthConfig,
): Promise<InvocationVerdict> {
  const validator = await createUCANValidator({
    serverDid: cfg.oracleDid,
    rootIssuers: ['*'],
    didResolver: sharedIxoDIDResolver(cfg.blocksyncUri),
    invocationStore: reusableInvocations,
  });
  const result = await validator.validate(
    invocation,
    OracleAuthCapability,
    ORACLE_AUTH_RESOURCE,
  );
  if (!result.ok)
    return {
      ok: false,
      error: `[${result.error?.code}] ${result.error?.message}`,
    };
  if (!result.invoker)
    return { ok: false, error: 'Invocation validated without an invoker DID' };
  if (typeof result.expiration !== 'number' || !isFinite(result.expiration)) {
    return { ok: false, error: 'Auth invocation must declare an expiration' };
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  const maxTtl = cfg.maxTtlSeconds ?? DEFAULT_UCAN_AUTH_MAX_TTL_SECONDS;
  if (result.expiration <= nowSeconds)
    return { ok: false, error: 'Auth invocation has expired' };
  if (result.expiration > nowSeconds + maxTtl) {
    return {
      ok: false,
      error: `Auth invocation TTL exceeds maximum of ${maxTtl}s`,
    };
  }
  const verdict = { userDid: result.invoker, expiration: result.expiration };
  invocationCache.set(key, verdict, result.expiration * 1000);
  return { ok: true, ...verdict };
}

/**
 * Validate a delegation for this oracle: signatures, audience, proof chain,
 * not expired, and a bounded expiry (the earliest across the chain).
 * `userDid` is the delegation's issuer.
 */
export async function validateDelegation(
  header: string,
  cfg: AuthConfig,
): Promise<
  | { ok: true; userDid: string; expiration: number }
  | { ok: false; error: string }
> {
  const verdict = await verifyDelegation(header, cfg);
  if (!verdict.ok) return { ok: false, error: verdict.error };
  return { ok: true, userDid: verdict.userDid, expiration: verdict.expiration };
}

type DelegationCheck = ({ ok: true } & DelegationVerdict) | DelegationRefusal;

/**
 * Delegation verifications in progress, by cache key: concurrent requests
 * with one token on a cold cache share one chain verification (as
 * `pendingInvocations` does for invocations). Dropped once it settles.
 */
const pendingDelegations = new Map<string, Promise<DelegationCheck>>();

/**
 * `validateDelegation`'s checks, with the top-level facts kept and the
 * chain's UCANs without an expiry found. Cached per token; a failure is
 * never cached.
 */
async function verifyDelegation(
  header: string,
  cfg: AuthConfig,
): Promise<DelegationCheck> {
  const key = JSON.stringify([
    cfg.oracleDid,
    cfg.blocksyncUri,
    await sha256(header),
  ]);
  const cached = delegationCache.get(key);
  if (cached) return { ok: true, ...cached };

  const pending = pendingDelegations.get(key);
  if (pending) return pending;
  const verification = verifyDelegationOnce(header, key, cfg).finally(() => {
    pendingDelegations.delete(key);
  });
  pendingDelegations.set(key, verification);
  return verification;
}

/**
 * The first UCAN of `token`'s chain without a finite expiry of its own
 * (`issuer → audience`), or null. A proof that is a bare CID link is not a
 * UCAN here (the validator refuses a chain with one anyway).
 */
async function unboundedUcanIn(token: string): Promise<string | null> {
  type Ucan = Awaited<ReturnType<typeof parseDelegation>>;
  const seen = new Set<Ucan>();
  const visit = (ucan: Ucan): string | null => {
    if (seen.has(ucan)) return null;
    seen.add(ucan);
    // ucanto reads a UCAN without `exp` as Infinity.
    if (!Number.isFinite(ucan.expiration))
      return `${ucan.issuer.did()} → ${ucan.audience.did()}`;
    for (const proof of ucan.proofs) {
      if (!('issuer' in proof)) continue; // a CID link, not a UCAN
      const found = visit(proof);
      if (found) return found;
    }
    return null;
  };
  return visit(await parseDelegation(token));
}

async function verifyDelegationOnce(
  header: string,
  key: string,
  cfg: AuthConfig,
): Promise<DelegationCheck> {
  const validator = await createUCANValidator({
    serverDid: cfg.oracleDid,
    rootIssuers: [],
    didResolver: sharedIxoDIDResolver(cfg.blocksyncUri),
    invocationStore: reusableInvocations,
    requireExpiration: true,
  });
  const result = await validator.validateDelegation(header);
  if (!result.ok)
    return {
      ok: false,
      error: `[${result.error?.code}] ${result.error?.message}`,
      ...(result.error?.code === 'DID_RESOLUTION_UNAVAILABLE'
        ? { unavailable: true as const }
        : {}),
    };
  if (!result.invoker)
    return { ok: false, error: 'Delegation validated without an invoker DID' };
  // The validator refuses an unbounded chain; this also covers a validator
  // that reported success without the effective expiry.
  if (typeof result.expiration !== 'number' || !isFinite(result.expiration)) {
    return { ok: false, error: 'Delegation must declare an expiration' };
  }
  let unboundedUcan: string | null;
  try {
    unboundedUcan = await unboundedUcanIn(header);
  } catch (err) {
    // The validator decoded this token a moment ago; a token it accepted
    // but this walk cannot read is refused, never assumed bounded.
    return {
      ok: false,
      error: `Delegation could not be read: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const verdict: DelegationVerdict = {
    userDid: result.invoker,
    expiration: result.expiration,
    facts: result.facts ?? [],
    unboundedUcan,
  };
  const now = Date.now();
  const expiresAt = result.expiration * 1000;
  if (expiresAt <= now) return { ok: false, error: 'Delegation has expired' };
  delegationCache.set(
    key,
    verdict,
    Math.min(expiresAt, now + THREE_MINUTES_MS),
  );
  return { ok: true, ...verdict };
}

/**
 * The header a Portal turn names its billing delegation in: a UCAN
 * delegation (base64 CAR, the `x-ucan-delegation` encoding) the person
 * issued to this oracle, whose facts say who pays for the turn. The runtime
 * validates it and hands it to the plugins of that turn only
 * (`RuntimeContext.user.billingDelegation`); it never reads the facts.
 */
export const BILLING_DELEGATION_HEADER = 'x-ucan-billing-delegation';
/** The stable code of a refused billing delegation (HTTP 400). */
export const BILLING_DELEGATION_INVALID = 'billing_delegation_invalid';
/**
 * The stable code of a billing delegation that could not be checked right
 * now (HTTP 503, `retryable: true`): a DID of its chain could not be
 * resolved. Never "absent", never the token's fault.
 */
export const BILLING_DELEGATION_UNAVAILABLE = 'billing_delegation_unavailable';
/** `Retry-After` / `details.retryAfterSeconds` of `BILLING_DELEGATION_UNAVAILABLE`. */
export const BILLING_DELEGATION_RETRY_AFTER_SECONDS = 5;
/**
 * Least remaining life a billing delegation must have when a turn is
 * admitted (30 minutes). Nothing re-checks it later, and the billing engine
 * refuses an expired source token, so a turn admitted on a nearly dead token
 * could never be billed. The Companion billing plugin enforces the same 30
 * minutes. Portal: mint it for days, renew it when under an hour is left.
 */
export const MIN_BILLING_DELEGATION_LIFETIME_SECONDS = 30 * 60;
/**
 * Longest billing delegation accepted, in characters. A delegation with a
 * short proof chain is 1 to 3 KiB; the bound keeps the token (forwarded to
 * the user object and stored with the run) small.
 */
export const MAX_BILLING_DELEGATION_CHARS = 16 * 1024;

/**
 * `unavailable`: not checked, because a DID of its chain could not be
 * resolved right now (answer 503 `BILLING_DELEGATION_UNAVAILABLE`); without
 * it the token is bad (400 `BILLING_DELEGATION_INVALID`).
 */
export type BillingDelegationOutcome =
  | { ok: true; delegation: BillingDelegation }
  | { ok: false; error: string; unavailable?: true };

function isFactList(value: unknown): value is Record<string, unknown>[] {
  return (
    Array.isArray(value) &&
    value.every(
      (fact) =>
        typeof fact === 'object' && fact !== null && !Array.isArray(fact),
    )
  );
}

/**
 * Validate a billing delegation for the request `auth` authenticated: the
 * checks of `x-ucan-delegation` (signatures of the whole chain, audience
 * this oracle, proof-chain bounds, an effective expiry that is required and
 * not passed), and on top of them: the request was authenticated by a
 * signed invocation (never the bare-delegation fallback), the token's issuer
 * is that invocation's signer (also compared, unverified, BEFORE the chain is
 * verified, so a token issued by someone else is refused without DID
 * lookups), EVERY UCAN of its chain carries an expiry
 * (as the billing engine requires of a source token), at least
 * `MIN_BILLING_DELEGATION_LIFETIME_SECONDS` of it are left, and it fits
 * `MAX_BILLING_DELEGATION_CHARS`. Revocation is NOT checked: no revocation
 * checker is configured (as for `x-ucan-delegation`); the expiry bounds the
 * token instead. Any failure is the caller's refusal, never "no billing
 * delegation"; a chain whose DIDs cannot be resolved right now is
 * `unavailable` (retry), never refused as bad.
 */
export async function validateBillingDelegation(
  header: string,
  auth: AuthResult,
  cfg: AuthConfig,
): Promise<BillingDelegationOutcome> {
  if (auth.via !== 'invocation')
    return {
      ok: false,
      error: 'a billing delegation is accepted only beside a signed invocation',
    };
  if (header.length === 0) return { ok: false, error: 'the header is empty' };
  if (header.length > MAX_BILLING_DELEGATION_CHARS)
    return {
      ok: false,
      error: `the token is longer than ${MAX_BILLING_DELEGATION_CHARS} characters`,
    };
  // Early refusal on the UNVERIFIED issuer: a token someone else issued is
  // refused before its chain is verified, so it never costs DID lookups and
  // an indexer outage cannot turn it into a 503. A token that does not parse
  // goes on to the verifier, which refuses it (as malformed) without a
  // lookup. This is not the issuer check: the one after verification is.
  let claimedIssuer: string | null;
  try {
    claimedIssuer = (await parseDelegation(header)).issuer.did();
  } catch {
    claimedIssuer = null;
  }
  if (claimedIssuer !== null && claimedIssuer !== auth.userDid)
    return {
      ok: false,
      error: 'it was not issued by the authenticated user',
    };
  const verdict = await verifyDelegation(header, cfg);
  if (!verdict.ok) return verdict;
  if (verdict.userDid !== auth.userDid)
    return {
      ok: false,
      error: 'it was not issued by the authenticated user',
    };
  if (verdict.unboundedUcan !== null)
    return {
      ok: false,
      error: `every UCAN in its chain must expire; ${verdict.unboundedUcan} has no expiry`,
    };
  const remaining = verdict.expiration - Math.floor(Date.now() / 1000);
  if (remaining <= 0) return { ok: false, error: 'it has expired' };
  if (remaining < MIN_BILLING_DELEGATION_LIFETIME_SECONDS)
    return {
      ok: false,
      error: `it expires too soon (in ${remaining} s); it must be valid for at least ${MIN_BILLING_DELEGATION_LIFETIME_SECONDS} s more when the turn starts`,
    };
  // The facts as JSON, the form they are stored with the run in: a resumed
  // attempt reads exactly what the first one read.
  let facts: unknown;
  try {
    facts = JSON.parse(JSON.stringify(verdict.facts));
  } catch {
    return { ok: false, error: 'its facts cannot be represented as JSON' };
  }
  if (!isFactList(facts))
    return { ok: false, error: 'its facts are not a list of objects' };
  return {
    ok: true,
    delegation: {
      raw: header,
      issuer: verdict.userDid,
      audience: cfg.oracleDid,
      expiration: verdict.expiration,
      facts,
    },
  };
}

function extractInvocation(headers: Headers): string | null {
  const authType = headers.get('x-auth-type');
  const authorization = headers.get('authorization');
  if (!authorization || authType?.toLowerCase() !== 'ucan') return null;
  const [scheme, token] = authorization.split(' ', 2);
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token.trim();
}

/** Authenticate one request. Never throws. */
export async function authenticate(
  headers: Headers,
  cfg: AuthConfig,
): Promise<AuthOutcome> {
  const invocation = extractInvocation(headers);
  const delegationHeader = headers.get('x-ucan-delegation')?.trim() || null;

  if (!invocation && !delegationHeader) {
    return {
      ok: false,
      status: 401,
      error:
        'Missing Authorization (UCAN invocation) or x-ucan-delegation header',
    };
  }
  // A delegation proves what the user granted this oracle, not who is
  // calling; it authenticates only through the opt-in legacy fallback.
  if (!invocation && !cfg.allowBareDelegation) {
    return { ok: false, status: 401, error: INVOCATION_REQUIRED_ERROR };
  }

  let userDid: string | null = null;
  let via: AuthResult['via'] = 'delegation';

  if (invocation) {
    const inv = await validateInvocation(invocation, cfg);
    if (!inv.ok)
      return {
        ok: false,
        status: 401,
        error: `Invalid UCAN invocation: ${inv.error}`,
      };
    userDid = inv.userDid;
    via = 'invocation';
  }

  let delegation: string | undefined;
  let delegationExpiration: number | undefined;
  if (delegationHeader) {
    const del = await validateDelegation(delegationHeader, cfg);
    if (!del.ok) {
      // With a valid invocation the delegation is only authorization material;
      // a bad one is ignored so the caller can still chat. Alone, it's fatal.
      if (!userDid)
        return {
          ok: false,
          status: 401,
          error: `Invalid UCAN delegation: ${del.error}`,
        };
    } else if (userDid && del.userDid !== userDid) {
      // Never pair one user's invocation with another user's delegation.
      if (!invocation) userDid = del.userDid;
    } else {
      userDid ??= del.userDid;
      delegation = delegationHeader;
      delegationExpiration = del.expiration;
    }
  }

  if (!userDid)
    return { ok: false, status: 401, error: 'Unable to authenticate request' };
  return { ok: true, auth: { userDid, delegation, delegationExpiration, via } };
}

/** Normalise a route exclusion into a matcher over (method, path). */
export interface RouteExclusion {
  path: string;
  method?: string;
}

export function isExcluded(
  method: string,
  path: string,
  exclusions: readonly RouteExclusion[],
): boolean {
  const norm = (p: string) => '/' + p.replace(/^\/+/, '').replace(/\/+$/, '');
  const target = norm(path);
  return exclusions.some((ex) => {
    const m = (ex.method ?? 'ALL').toUpperCase();
    if (m !== 'ALL' && m !== method.toUpperCase()) return false;
    const pattern = norm(ex.path);
    if (pattern.endsWith('/*') || pattern.endsWith('/{*path}')) {
      const base = pattern.replace(/\/(\*|\{\*path\})$/, '');
      return target === base || target.startsWith(base + '/');
    }
    // `:param` segments match one path segment.
    const pSeg = pattern.split('/');
    const tSeg = target.split('/');
    if (pSeg.length !== tSeg.length) return false;
    return pSeg.every((s, i) => s.startsWith(':') || s === tSeg[i]);
  });
}

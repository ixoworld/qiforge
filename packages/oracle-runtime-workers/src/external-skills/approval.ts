import {
  ProtocolError,
  ProtocolErrorCode,
  SdkError,
  SdkErrorCode,
} from '@modelcontextprotocol/client';
import {
  SKILL_LIMITS,
  type Skill,
  type SkillsClient,
} from '@modelcontextprotocol/client/ext/skills';
import { z } from 'zod';
import { operationKey } from '../core/middlewares/tool-execution';
import { errorSummary } from '../core/utils';
import type { Logger, UserKvSurface } from '../plugin-api/types';
import { supplierLimitOf, type ExternalSkillConnection } from './connection';

export interface Owner {
  did: string;
  network: string;
  oracle: string;
  kv: UserKvSurface;
  /** Never given the owner's DID, a task, an answer or a file's content. */
  logger: Logger;
}

const namespace = 'external-mcp-skill-approvals';
/**
 * Idle lifetime of a review the owner has not approved. A granted row is written without one and never
 * expires. No `maxEntries` on this namespace: the store trims least recently used rows of the whole
 * namespace, granted ones included, so a flood of reviews would silently evict approvals.
 */
export const REVIEW_IDLE_TTL_MS = 24 * 3_600_000;
export class SkillPolicyError extends Error {}
/** The supplier could not answer (transport failure, timeout, abort, 5xx). Approvals stay as they were. */
export class SkillUnavailableError extends SkillPolicyError {}

const internalError: number = ProtocolErrorCode.InternalError;
/**
 * Whether a failed `skills/get` is the supplier's own answer about the skill: a JSON-RPC error response
 * (except an internal error, the in-band 5xx), or a result the SDK refused as invalid metadata. Anything
 * else (HTTP status, network, timeout, abort) says nothing about the skill.
 */
export function definiteAnswer(error: unknown) {
  return (
    (error instanceof ProtocolError && error.code !== internalError) ||
    (error instanceof SdkError && error.code === SdkErrorCode.InvalidResult)
  );
}

/**
 * The error a failed supplier request ends with. The host's own errors pass through. A definite answer is
 * a refusal; anything else (network, HTTP status, timeout, a transport limit) leaves every approval as it
 * was. The message is the host's, never the supplier's.
 */
export function supplierFailure(error: unknown): SkillPolicyError {
  if (error instanceof SkillPolicyError) return error;
  if (
    error instanceof SdkError &&
    error.code === SdkErrorCode.CapabilityNotSupported
  )
    return new SkillPolicyError(
      'The configured server does not support MCP Skills and Resources.',
      { cause: error },
    );
  if (definiteAnswer(error))
    return new SkillPolicyError('The skill server refused the request.', {
      cause: error,
    });
  return new SkillUnavailableError(
    `${supplierLimitOf(error)?.message ?? 'The skill supplier could not be reached.'} The owner approval is unchanged; try again later.`,
    { cause: error },
  );
}

/** What a log line may say about the supplier's error: its class, code and first line. */
export function causeOf(error: unknown) {
  const cause = error instanceof SkillPolicyError ? error.cause : error;
  if (cause === undefined) return '';
  const code =
    cause instanceof ProtocolError || cause instanceof SdkError
      ? ` ${String(cause.code)}`
      : '';
  const name = cause instanceof Error ? cause.name : typeof cause;
  return ` (cause: ${name}${code}: ${errorSummary(cause)})`;
}

export async function approvalKey(
  owner: Owner,
  source: ExternalSkillConnection,
  uri: string,
) {
  return operationKey(namespace, [
    owner.oracle,
    owner.network,
    owner.did,
    source.id,
    source.endpoint,
    new URL(uri).href,
  ]);
}

const reviewState = z.object({
  revision: z.string(),
  reviewId: z.string(),
  grant: z.string().optional(),
});
function approvalState(value: unknown) {
  return reviewState.safeParse(value).data;
}
class ConcurrentChange extends Error {}

/**
 * `update` takes its options before `fn` runs, and they replace the row's idle lifetime. They are chosen
 * from a first read (a throw there is the answer at that read), and the write retried if a concurrent
 * write changed whether the new row is a grant.
 */
async function updateState(
  owner: Owner,
  key: string,
  fn: (current: unknown) => unknown,
) {
  for (let attempt = 1; ; attempt++) {
    const granted = !!approvalState(fn(await owner.kv.get(namespace, key)))
      ?.grant;
    try {
      return await owner.kv.update(
        namespace,
        key,
        (current) => {
          const next = fn(current);
          if (next !== undefined && !!approvalState(next)?.grant !== granted)
            throw new ConcurrentChange();
          return next;
        },
        granted ? {} : { idleTtlMs: REVIEW_IDLE_TTL_MS },
      );
    } catch (error) {
      if (!(error instanceof ConcurrentChange) || attempt === 3) throw error;
    }
  }
}

/** A changed entry invalidates a grant even if the provider later rolls back. */
export async function observe(
  owner: Owner,
  source: ExternalSkillConnection,
  skill: Skill,
) {
  const key = await approvalKey(owner, source, skill.uri);
  const resources = skill.resources;
  let revision: string | undefined;
  if (
    Array.isArray(resources) &&
    resources.length <= SKILL_LIMITS.files &&
    resources.reduce((n, file) => n + file.size, 0) <= SKILL_LIMITS.bytes
  ) {
    const files = [...resources].sort((a, b) =>
      a.uri < b.uri ? -1 : a.uri > b.uri ? 1 : 0,
    );
    revision = await operationKey('external-skill-review', [
      key,
      skill.frontmatter,
      files,
      source.readTools ?? [],
    ]);
  }
  const previous = approvalState(await owner.kv.get(namespace, key));
  if (previous && previous.revision !== revision) {
    await updateState(owner, key, (current) =>
      approvalState(current)?.reviewId === previous.reviewId
        ? undefined
        : current,
    );
    if (previous.grant)
      owner.logger.warn(
        `[external-skills] server=${source.id} approval invalidated: the manifest changed (${revision ? 'new revision' : 'no longer a bounded static manifest'}) uri=${skill.uri}`,
      );
  }
  return { key, revision };
}

export async function revoke(
  owner: Owner,
  source: ExternalSkillConnection,
  uri: string,
) {
  await owner.kv.delete(namespace, await approvalKey(owner, source, uri));
}

export async function resolveEntry(
  owner: Owner,
  source: ExternalSkillConnection,
  client: SkillsClient,
  uri: string,
) {
  let skill: Skill;
  try {
    skill = (await client.get(uri)).skill;
  } catch (error) {
    if (!definiteAnswer(error)) throw supplierFailure(error);
    // The provider withdrew the skill or access to it, or returned malformed metadata.
    await revoke(owner, source, uri);
    owner.logger.warn(
      `[external-skills] server=${source.id} the supplier refused skills/get, any approval is revoked: uri=${uri}${causeOf(error)}`,
    );
    throw new SkillPolicyError(
      'The skill is unavailable. Review it again when access is restored.',
      { cause: error },
    );
  }
  const { key, revision } = await observe(owner, source, skill);
  if (!revision)
    throw new SkillPolicyError(
      'Dynamic or oversized skill. Only bounded static manifests can be approved.',
    );
  return { key, revision, skill };
}
export type HeldEntry = Awaited<ReturnType<typeof resolveEntry>>;

// A review ticket prevents an in-flight or replayed approval from undoing a revocation.
export async function review(owner: Owner, held: HeldEntry) {
  const fresh = { revision: held.revision, reviewId: crypto.randomUUID() };
  const saved = await updateState(owner, held.key, (current) =>
    approvalState(current)?.revision === held.revision ? current : fresh,
  );
  return reviewState.parse(saved).reviewId;
}

export async function approve(
  owner: Owner,
  held: HeldEntry,
  expected: string,
  reviewId: string,
) {
  const newGrant = crypto.randomUUID();
  await updateState(owner, held.key, (current) => {
    const state = approvalState(current);
    if (
      !state ||
      held.revision !== expected ||
      state.revision !== expected ||
      state.reviewId !== reviewId
    )
      throw new SkillPolicyError(
        'The review expired or the skill changed. Request a fresh review.',
      );
    return state.grant ? state : { ...state, grant: newGrant };
  });
}

/** Local state only: no supplier call. */
export async function authorized(
  owner: Owner,
  held: Pick<HeldEntry, 'key' | 'revision'>,
  expectedGrant?: string,
) {
  const current = approvalState(await owner.kv.get(namespace, held.key));
  if (
    !current?.grant ||
    current.revision !== held.revision ||
    (expectedGrant && current.grant !== expectedGrant)
  )
    throw new SkillPolicyError(
      'Owner approval required for this skill revision.',
    );
  return current.grant;
}

export async function invalidateGrant(
  owner: Owner,
  held: HeldEntry,
  token: string,
) {
  await updateState(owner, held.key, (current) =>
    approvalState(current)?.grant === token ? undefined : current,
  );
}

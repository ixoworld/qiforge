import {
  SKILL_LIMITS,
  type Skill,
  type SkillsClient,
} from '@modelcontextprotocol/client/ext/skills';
import { z } from 'zod';
import { operationKey } from '../core/middlewares/tool-execution';
import type { UserKvSurface } from '../plugin-api/types';
import type { ExternalSkillConnection } from './connection';

export interface Owner {
  did: string;
  network: string;
  oracle: string;
  kv: UserKvSurface;
}

const namespace = 'external-mcp-skill-approvals';
export class SkillPolicyError extends Error {}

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
  if (previous && previous.revision !== revision)
    await owner.kv.update(namespace, key, (current) =>
      approvalState(current)?.reviewId === previous.reviewId
        ? undefined
        : current,
    );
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
  } catch {
    // The provider may have withdrawn access, or returned malformed metadata.
    await revoke(owner, source, uri);
    throw new SkillPolicyError(
      'The skill is unavailable. Review it again when access is restored.',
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
  const saved = await owner.kv.update(namespace, held.key, (current) =>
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
  await owner.kv.update(namespace, held.key, (current) => {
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

export async function authorized(
  owner: Owner,
  held: HeldEntry,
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
  await owner.kv.update(namespace, held.key, (current) =>
    approvalState(current)?.grant === token ? undefined : current,
  );
}

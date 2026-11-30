import { z } from 'zod';
import { shownEntry } from '../../../external-skills/shown-uri';
import { tool } from '../../../plugin-api/tool-helper';
import type { PluginTool, RuntimeContext } from '../../../plugin-api/types';
import { UcanMintUnavailableError } from '../../../plugin-api/ucan-errors';

/**
 * Raw capsule shape returned by ai-skills. Validated via Zod at the network
 * boundary so a malformed registry response surfaces as a clean parse error
 * rather than a downstream type-confusion bug.
 */
const capsuleSchema = z.object({
  cid: z.string(),
  name: z.string(),
  description: z.string().default(''),
  license: z.string().nullable().optional(),
  compatibility: z.string().nullable().optional(),
  allowedTools: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.string()).nullable().optional(),
  archiveSize: z.number().optional(),
  createdAt: z.string().optional(),
  // Set by ai-skills when the response row is private (i.e. owned by the
  // caller). Absent for public rows.
  visibility: z.enum(['public', 'private']).optional(),
  ownerDid: z.string().nullable().optional(),
  oracleDid: z.string().nullable().optional(),
});
type Capsule = z.infer<typeof capsuleSchema>;

const paginationSchema = z.object({
  total: z.number(),
  limit: z.number(),
  offset: z.number(),
  hasMore: z.boolean(),
});

const listResponseSchema = z.object({
  capsules: z.array(capsuleSchema),
  pagination: paginationSchema,
});

const searchResponseSchema = z.object({
  query: z.string(),
  count: z.number(),
  capsules: z.array(capsuleSchema),
});

/** Normalised skill record exposed to the agent. */
export interface MergedSkill {
  title: string;
  description: string;
  path: string;
  /** `public` — registry skill visible to everyone; `private` — owned by the current (oracle, user) pair. */
  source: 'public' | 'private';
  cid?: string;
  skillUri?: string;
  createdAt?: string;
}

const LIST_DESCRIPTION = `List skills: the caller's published private skills first, then the public IXO registry. Each entry has title, description, path (absolute sandbox path of the skill folder), source ("private" | "public") and cid. load_skill and sandbox_run take the cid; never use it as a file path.`;

const SEARCH_DESCRIPTION = `Search the caller's published skills, then the public IXO registry. Entries as in list_skills. Running a skill takes load_skill and sandbox_run, from the sandbox capability.`;

const listSchema = z.object({
  limit: z.number().min(1).max(100).optional().describe('Default 20.'),
  offset: z.number().min(0).optional(),
});

const searchSchema = z.object({
  q: z
    .string()
    .min(1, 'Search query is required')
    .describe('E.g. "pptx", "invoice".'),
  limit: z.number().min(1).max(50).optional().describe('Default 10.'),
});

export function normalizeRegistryCapsule(
  capsule: Capsule,
  network: string,
): MergedSkill {
  // Only a URI the external skills plugin would show; otherwise no skillUri.
  const skillUri = shownEntry(
    `skill://capsules/${network}/${capsule.visibility ?? 'public'}/${capsule.cid}/${capsule.name}/SKILL.md`,
    capsule.name,
  )?.uri;
  return {
    title: capsule.name,
    description: capsule.description ?? '',
    path: `/workspace/skills/${capsule.name}`,
    source: capsule.visibility === 'private' ? 'private' : 'public',
    cid: capsule.cid,
    ...(skillUri ? { skillUri } : {}),
    createdAt: capsule.createdAt
      ? new Date(capsule.createdAt).toISOString()
      : undefined,
  };
}

interface RegistryFetcherOptions {
  baseUrl: string;
  network: string;
  skillsUcan: string | undefined;
  signal?: AbortSignal;
}

/**
 * Build the auth/network header set for outbound ai-skills requests. When a
 * UCAN invocation is available, ai-skills returns the caller's private
 * skills alongside the public ones; without it, only public rows come back.
 */
function buildRegistryHeaders(opts: RegistryFetcherOptions): HeadersInit {
  const headers: Record<string, string> = {
    'X-IXO-Network': opts.network,
  };
  if (opts.skillsUcan) {
    headers['Authorization'] = `Bearer ${opts.skillsUcan}`;
    headers['X-Auth-Type'] = 'ucan';
  }
  return headers;
}

type RegistryListResponse = z.infer<typeof listResponseSchema>;

async function fetchRegistryCapsules(
  opts: RegistryFetcherOptions,
  limit: number,
  offset: number,
): Promise<RegistryListResponse> {
  const url = new URL('/capsules', opts.baseUrl);
  url.searchParams.set('limit', limit.toString());
  url.searchParams.set('offset', offset.toString());

  const response = await fetch(url.toString(), {
    headers: buildRegistryHeaders(opts),
    signal: opts.signal,
  });
  if (!response.ok) {
    throw new Error(`List skills failed: ${response.statusText}`);
  }
  return listResponseSchema.parse(await response.json());
}

async function searchRegistryCapsules(
  opts: RegistryFetcherOptions,
  q: string,
  limit: number,
): Promise<Capsule[]> {
  const url = new URL('/capsules/search', opts.baseUrl);
  url.searchParams.set('q', q);
  url.searchParams.set('limit', limit.toString());

  const response = await fetch(url.toString(), {
    headers: buildRegistryHeaders(opts),
    signal: opts.signal,
  });
  if (!response.ok) {
    throw new Error(`Search skills failed: ${response.statusText}`);
  }

  const data = searchResponseSchema.parse(await response.json());

  // Dedup by name. When a private (caller-owned) and a public row share a
  // name, prefer the private one — the user's own skill always wins. Among
  // entries of the same source, keep the newest by createdAt.
  const skillsMap = new Map<string, Capsule>();
  for (const capsule of data.capsules) {
    const existing = skillsMap.get(capsule.name);
    if (!existing) {
      skillsMap.set(capsule.name, capsule);
      continue;
    }
    const incomingPrivate = capsule.visibility === 'private';
    const existingPrivate = existing.visibility === 'private';
    if (incomingPrivate && !existingPrivate) {
      skillsMap.set(capsule.name, capsule);
      continue;
    }
    if (!incomingPrivate && existingPrivate) {
      continue;
    }
    const isNewer =
      capsule.createdAt && existing.createdAt
        ? new Date(capsule.createdAt).getTime() >
          new Date(existing.createdAt).getTime()
        : false;
    if (isNewer) skillsMap.set(capsule.name, capsule);
  }
  return Array.from(skillsMap.values());
}

/**
 * Mints an `ixo:skills` UCAN invocation for outbound calls to the skills
 * registry, or resolves `undefined` when the tools should run public-only.
 * Implementations must never throw — auth trouble degrades, it does not fail
 * the tool.
 */
export type SkillsUcanBuilder = (
  skillsServiceUrl: string,
  runCtx: RuntimeContext,
) => Promise<string | undefined>;

/**
 * Default {@link SkillsUcanBuilder}. Public-only when the oracle has no
 * signing key (`ctx.ucan.hasSigningKey()` is `false`) or the registry's
 * did:web document cannot be resolved; otherwise mints via
 * `ctx.ucan.mintInvocation`. An expected mint failure
 * (`UcanMintUnavailableError` — no delegation for this user) logs at debug;
 * any other failure logs at warn. Both fall back to public-only.
 */
export function createDefaultSkillsUcanBuilder(): SkillsUcanBuilder {
  return async (skillsServiceUrl, runCtx) => {
    if (!runCtx.ucan.hasSigningKey()) {
      runCtx.logger.debug?.(
        '[skills] no signing key — calling the registry public-only',
      );
      return undefined;
    }
    let skillsDid: string | null;
    try {
      skillsDid = await runCtx.ucan.resolveServiceDid(skillsServiceUrl);
    } catch (err) {
      runCtx.logger.warn(
        `[skills] could not resolve the registry did:web (${skillsServiceUrl}); calling public-only: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return undefined;
    }
    if (!skillsDid) return undefined;
    try {
      return await runCtx.ucan.mintInvocation(
        { did: skillsDid, capability: 'ixo:skills' },
        // Claim the ability the user's delegation actually grants. A `'*'`
        // claim is satisfiable only by a `'*'` grant.
        { can: 'skills/*' },
      );
    } catch (err) {
      if (err instanceof UcanMintUnavailableError) {
        runCtx.logger.debug?.(`[skills] ${err.message}; calling public-only`);
      } else {
        runCtx.logger.warn(
          `[skills] minting the ixo:skills invocation failed; calling public-only: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
      return undefined;
    }
  };
}

export interface SkillsToolsOptions {
  /** Resolved at boot from the plugin's `configSchema`. */
  baseUrl: string;
  /** Routing hint forwarded to ai-skills as `X-IXO-Network`. */
  network: string;
  /** Mints the optional `ixo:skills` UCAN per call. */
  ucanBuilder: SkillsUcanBuilder;
}

/**
 * Build the two read-only skills tools — `list_skills` and `search_skills`.
 * Both close over the registry base URL but defer UCAN minting to the handler
 * so each call resolves the freshest invocation for the current user.
 */
export function createSkillsTools(opts: SkillsToolsOptions): PluginTool[] {
  const list = tool(
    async (rawArgs, runCtx) => {
      const params = listSchema.parse(rawArgs);
      const limit = params.limit ?? 20;
      const offset = params.offset ?? 0;

      const skillsUcan = await opts.ucanBuilder(opts.baseUrl, runCtx);

      const registryResult = await fetchRegistryCapsules(
        {
          baseUrl: opts.baseUrl,
          network: opts.network,
          skillsUcan,
          signal: runCtx.abortSignal,
        },
        limit,
        offset,
      );

      const registry = registryResult.capsules.map((capsule) =>
        normalizeRegistryCapsule(capsule, opts.network),
      );
      const privateRegistry = registry.filter((s) => s.source === 'private');
      const publicRegistry = registry.filter((s) => s.source === 'public');
      const skills: MergedSkill[] = [...privateRegistry, ...publicRegistry];

      return {
        skills,
        pagination: registryResult.pagination,
        privateSkillCount: privateRegistry.length,
      };
    },
    {
      name: 'list_skills',
      description: LIST_DESCRIPTION,
      schema: listSchema,
    },
  );

  const search = tool(
    async (rawArgs, runCtx) => {
      const params = searchSchema.parse(rawArgs);
      const limit = params.limit ?? 10;

      const skillsUcan = await opts.ucanBuilder(opts.baseUrl, runCtx);

      const capsules = await searchRegistryCapsules(
        {
          baseUrl: opts.baseUrl,
          network: opts.network,
          skillsUcan,
          signal: runCtx.abortSignal,
        },
        params.q,
        limit,
      );

      const registry = capsules.map((capsule) =>
        normalizeRegistryCapsule(capsule, opts.network),
      );
      const privateRegistry = registry.filter((s) => s.source === 'private');
      const publicRegistry = registry.filter((s) => s.source === 'public');
      const skills: MergedSkill[] = [...privateRegistry, ...publicRegistry];

      return {
        query: params.q,
        count: skills.length,
        privateSkillCount: privateRegistry.length,
        skills,
      };
    },
    {
      name: 'search_skills',
      description: SEARCH_DESCRIPTION,
      schema: searchSchema,
    },
  );

  return [list, search];
}

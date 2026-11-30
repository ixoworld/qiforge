import { z } from 'zod';
import { OraclePlugin, type PluginRoute } from '../plugin-api/oracle-plugin';
import { tool } from '../plugin-api/tool-helper';
import type {
  OwnerCallback,
  OwnerCallbackContext,
  OwnerCallbackResult,
  PluginManifest,
  RuntimeContext,
  UserKvSurface,
  MergedConfig,
} from '../plugin-api/types';
import { userStub } from '../shell/app';
import {
  connectionsById,
  withConnection,
  type ExternalSkillConnection,
} from './connection';
import {
  approvalKey,
  approve,
  review,
  authorized,
  observe,
  resolveEntry,
  revoke,
  SkillPolicyError,
  SkillUnavailableError,
  type Owner,
} from './approval';
import { useSkill } from './use';

export type { ExternalSkillConnection } from './connection';
/** Longest skill URI accepted from the parent or shown to it. */
export const MAX_SKILL_URI_LENGTH = 512;
/** Catalogue entries checked against the store and returned to the parent per discovery call. */
export const MAX_DISCOVERED_SKILLS = 50;
/**
 * Longest stored answer, in UTF-16 code units. JSON escapes at most 6 bytes per unit, so the stored
 * result stays far below the store's 256 KiB value limit.
 */
export const MAX_ANSWER_CHARS = 32_768;
const target = z.object({
  server: z.string().min(1),
  uri: z.string().min(1).max(MAX_SKILL_URI_LENGTH),
});
const invoke = target.extend({ task: z.string().min(1).max(16000) });
const output = target.extend({
  answer: z.string(),
  truncated: z.boolean().default(false),
  revision: z.string(),
  grant: z.uuid(),
});
const resultNamespace = 'external-mcp-skill-results';
// The Agent Skills name rule the SDK validates; checked again so the parent only ever sees a slug.
const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// A canonical SKILL.md URI without percent-escapes, query, fragment or user info: no room for prose.
const plainSkillUri =
  /^[a-z][a-z0-9+.-]*:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[A-Za-z0-9._~-]+)*\/SKILL\.md$/;

/** The supplier-written fields the parent may see, or undefined when either could carry text. */
function shownEntry(uri: string, name: string) {
  if (name.length > 64 || !skillName.test(name) || !URL.canParse(uri))
    return undefined;
  const href = new URL(uri).href;
  return href.length <= MAX_SKILL_URI_LENGTH && plainSkillUri.test(href)
    ? { uri: href, name }
    : undefined;
}

function boundAnswer(answer: string) {
  if (answer.length <= MAX_ANSWER_CHARS) return { answer, truncated: false };
  // Do not end on half a surrogate pair.
  const cut = answer.slice(0, MAX_ANSWER_CHARS).replace(/[\uD800-\uDBFF]$/, '');
  return { answer: cut, truncated: true };
}

function ownerScope(
  did: string,
  config: MergedConfig,
  kv: UserKvSurface,
): Owner {
  return {
    did,
    network: z.string().parse(config.NETWORK),
    oracle: z.string().parse(config.ORACLE_DID),
    kv,
  };
}
async function privateTurn(ctx: RuntimeContext) {
  if (ctx.session.client === 'portal') return true;
  if (
    ctx.session.client !== 'matrix' ||
    !ctx.session.roomId ||
    !ctx.matrix.roomInfo
  )
    return false;
  const room = await ctx.matrix
    .roomInfo(ctx.session.roomId)
    .catch(() => undefined);
  return (
    room?.isDirect === true &&
    room.memberCount <= 2 &&
    room.joinedMemberIds.includes(ctx.user.matrixUserId)
  );
}
async function turnOwner(ctx: RuntimeContext) {
  if (!ctx.kv || !(await privateTurn(ctx)))
    throw new SkillPolicyError('A private owner turn is required.');
  return ownerScope(ctx.user.did, ctx.config, ctx.kv);
}
function failure(err: unknown) {
  return err instanceof SkillPolicyError
    ? err.message
    : 'External skill request failed. Check the connection and access.';
}

export class ExternalSkillsPlugin extends OraclePlugin {
  readonly name = 'external-skills';
  readonly version = '1.0.0';
  readonly manifest: PluginManifest = {
    title: 'External MCP skills',
    summary:
      'Discover skills on configured MCP servers and use an owner-approved skill for a task.',
    whenToUse: [
      'The user asks for a skill or workflow from a connected MCP server.',
    ],
    visibility: 'on-demand',
  };
  private readonly servers: Map<string, ExternalSkillConnection>;
  constructor(connections: readonly ExternalSkillConnection[]) {
    super();
    this.servers = connectionsById(connections);
  }

  private source(id: string) {
    const server = this.servers.get(id);
    if (!server)
      throw new SkillPolicyError('Unknown external skill connection');
    return server;
  }

  override async getRequestTools(ctx: RuntimeContext) {
    if (!ctx.kv || !(await privateTurn(ctx))) return [];

    const catalogSchema = z.object({
      server: z.string().optional(),
      uri: z.string().max(MAX_SKILL_URI_LENGTH).optional(),
    });
    return [
      tool(
        async (args, run) => {
          try {
            const owner = await turnOwner(run);
            const { server, uri } = catalogSchema.parse(args);
            if (!server) return { servers: [...this.servers.keys()] };
            const source = this.source(server);
            return await withConnection(
              source,
              owner.did,
              run.abortSignal,
              async (_, skills) => {
                if (uri) {
                  const { skill, revision } = await resolveEntry(
                    owner,
                    source,
                    skills,
                    uri,
                  );
                  const shown = shownEntry(skill.uri, skill.frontmatter.name);
                  return { server, uri, name: shown?.name, revision };
                }
                // A listing's invalid entries are not definite about the skill (a page boundary that
                // moved repeats a URI): the approval is checked against skills/get when it is used.
                const { skills: entries, invalid } = await skills.list();
                const catalog = [];
                let hidden = 0;
                for (const skill of entries.slice(0, MAX_DISCOVERED_SKILLS)) {
                  const { revision } = await observe(owner, source, skill);
                  const shown = shownEntry(skill.uri, skill.frontmatter.name);
                  if (shown)
                    catalog.push({ server, ...shown, loadable: !!revision });
                  else hidden++;
                }
                return {
                  skills: catalog,
                  invalid: invalid.length,
                  hidden,
                  ...(entries.length > MAX_DISCOVERED_SKILLS && {
                    truncated: `Only the first ${MAX_DISCOVERED_SKILLS} of ${entries.length} skills were checked. Resolve an exact skill URI to check another.`,
                  }),
                };
              },
            );
          } catch (error) {
            return { error: failure(error) };
          }
        },
        {
          name: 'discover_external_skills',
          schema: catalogSchema,
          description: `List configured servers, discover skills on one server, or resolve an exact skill URI there. Returns only each skill's name and URI, never what it does: to learn that, ask the owner to review the skill through /mcp-skills/review, which shows them its full manifest. Skills whose name or URI cannot be shown safely are only counted ("hidden"). At most ${MAX_DISCOVERED_SKILLS} skills are checked per call; "truncated" says when the list was cut, and an exact URI can still be resolved.`,
          effect: 'read',
        },
      ),
      tool(
        async (args, run) => {
          try {
            const owner = await turnOwner(run);
            const { server, uri, task } = invoke.parse(args);
            const source = this.source(server);
            const result = await withConnection(
              source,
              owner.did,
              run.abortSignal,
              (client, skills) =>
                useSkill(owner, source, client, skills, uri, task, run),
            );
            // Only the owner reads the answer. Raw instructions, tool traces and model-authored output
            // never re-enter the parent agent, which may have signing, shell and delegation tools.
            const id = crypto.randomUUID();
            await owner.kv.set(
              resultNamespace,
              id,
              { ...result, ...boundAnswer(result.answer), server, uri },
              { idleTtlMs: 3_600_000, maxEntries: 32 },
            );
            return {
              server,
              uri,
              resultId: id,
              ownerResultPath: '/mcp-skills/results/' + id,
            };
          } catch (error) {
            return { error: failure(error) };
          }
        },
        {
          name: 'use_external_skill',
          schema: invoke,
          description:
            'Run one owner-approved external skill in isolation. Give the owner its authenticated result path. To approve, the owner reviews then approves the revision through /mcp-skills/review and /mcp-skills/approve.',
        },
      ),
    ];
  }

  override getRoutes(): PluginRoute[] {
    return (['review', 'approve', 'revoke', 'result'] as const).map(
      (action) => ({
        method: action === 'result' ? 'GET' : 'POST',
        path:
          action === 'result'
            ? '/mcp-skills/results/:id'
            : '/mcp-skills/' + action,
        handler: async (request, env, { auth }) => {
          if (auth?.via !== 'invocation')
            return new Response('Signed owner invocation required', {
              status: 401,
            });
          const body =
            action === 'result'
              ? new URL(request.url).pathname.split('/').at(-1)!
              : await request.text();
          if (body.length > 8192)
            return new Response('Request too large', { status: 413 });
          const reply = await userStub(env, auth.userDid).ownerCallback(
            auth.userDid,
            this.name,
            { key: action, body },
          );
          const data = reply.body ?? {};
          const responseBody =
            reply.status !== 200
              ? data
              : action === 'review'
                ? {
                    ...data,
                    manifest: JSON.parse(data.manifest!),
                    readTools: JSON.parse(data.readTools!),
                  }
                : action === 'result'
                  ? { ...data, truncated: data.truncated === 'true' }
                  : data;
          return Response.json(responseBody, {
            status: reply.status,
            headers: { 'Cache-Control': 'no-store' },
          });
        },
      }),
    );
  }

  override async handleOwnerCallback(
    call: OwnerCallback,
    ctx: OwnerCallbackContext,
  ): Promise<OwnerCallbackResult> {
    try {
      const owner = ownerScope(ctx.ownerDid, ctx.config, ctx.kv);
      if (call.key === 'result') {
        const id = z.uuid().parse(call.body);
        const stored = output.safeParse(
          await owner.kv.get(resultNamespace, id),
        );
        if (!stored.success) return { status: 404 };
        const result = stored.data;
        const source = this.source(result.server);
        // The stored answer is served while the grant it was produced under stands; no supplier call.
        await authorized(
          owner,
          {
            key: await approvalKey(owner, source, result.uri),
            revision: result.revision,
          },
          result.grant,
        );
        return {
          status: 200,
          body: {
            server: source.id,
            uri: result.uri,
            answer: result.answer,
            truncated: String(result.truncated),
          },
        };
      }
      const body: unknown = JSON.parse(call.body);
      const { server, uri } = target.parse(body);
      const source = this.source(server);
      if (call.key === 'revoke') {
        await revoke(owner, source, uri);
        return { status: 200, body: { status: 'revoked' } };
      }
      if (call.key !== 'review' && call.key !== 'approve')
        return { status: 404 };
      return await withConnection(
        source,
        owner.did,
        undefined,
        async (_, skills): Promise<OwnerCallbackResult> => {
          const held = await resolveEntry(owner, source, skills, uri);
          if (call.key === 'review')
            return {
              status: 200,
              body: {
                server,
                endpoint: source.endpoint,
                uri,
                revision: held.revision,
                reviewId: await review(owner, held),
                manifest: JSON.stringify(held.skill),
                readTools: JSON.stringify(source.readTools ?? []),
              },
            };
          const decision = target
            .extend({ revision: z.string().length(64), reviewId: z.uuid() })
            .parse(body);
          await approve(owner, held, decision.revision, decision.reviewId);
          return { status: 200, body: { status: 'approved' } };
        },
      );
    } catch (error) {
      return {
        status:
          !(error instanceof SkillUnavailableError) &&
          (error instanceof SkillPolicyError ||
            error instanceof z.ZodError ||
            error instanceof SyntaxError)
            ? 400
            : 503,
        body: { error: failure(error) },
      };
    }
  }
}

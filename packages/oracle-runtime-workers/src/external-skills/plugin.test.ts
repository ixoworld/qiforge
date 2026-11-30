import { env, evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { FakeToolCallingModel } from 'langchain';
import { describe, expect, it } from 'vitest';
import { HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { createRuntimeCore } from '../core';
import { createMainAgent } from '../core/main-agent';
import { contextBudgetFor } from '../core/context-budget';
import { createNoopAmbient } from '../core/runtime-context';
import { makeEnv, makeRuntimeContext } from '../core/test-fixtures';
import { createMemoryUserKv } from '../core/user-kv';
import { DoSqliteDatabase } from '../sqlite/database';
import { SqliteUserKv } from '../sqlite/user-kv-store';
import type { OracleWorkerEnv } from '../do/contracts';
import type { UserKvSurface } from '../plugin-api/types';
import { ExternalSkillsPlugin, type ExternalSkillConnection } from './plugin';

const uri = 'skill://guide/SKILL.md';
const child = 'skill://guide/nested/SKILL.md';
const config = { NETWORK: 'devnet', ORACLE_DID: 'did:ixo:oracle' };

function harness(
  kv: UserKvSurface = createMemoryUserKv(),
  owner = 'did:ixo:alice',
  refs = ['references/format.txt', 'sample.bin', 'nested/SKILL.md'],
) {
  const traffic: {
    server: string;
    method: string;
    name: string | null;
    owner: string;
  }[] = [];
  let mode = 'normal';
  const connections = ['alpha', 'beta'].map(
    (server): ExternalSkillConnection => ({
      id: server,
      endpoint: 'https://' + server + '.example/mcp',
      readTools: ['lookup'],
      fetch: async (req, ownerDid) => {
        const method = req.headers.get('mcp-method')!;
        traffic.push({
          server,
          method,
          name: req.headers.get('mcp-name'),
          owner: ownerDid,
        });
        const headers = new Headers(req.headers);
        headers.set('x-fixture-mode', mode);
        return (
          env as unknown as { SKILLS_SUPPLIER: Fetcher }
        ).SKILLS_SUPPLIER.fetch(new Request(req, { headers }));
      },
    }),
  );
  const plugin = new ExternalSkillsPlugin(connections);
  const ctx = makeRuntimeContext({
    config,
    kv,
    llm: {
      get: () =>
        new FakeToolCallingModel({
          toolCalls: [
            ...refs.map((ref, i) => [
              {
                name: 'read_skill_file',
                args: { ref, offset: 0 },
                id: 'ref' + i,
              },
            ]),
            [
              {
                name: 'call_server_read_tool',
                args: { name: 'lookup', args: {} },
                id: 'lookup',
              },
            ],
            [],
          ],
        }),
    },
  });
  ctx.user.did = owner;
  const tools = plugin.getRequestTools(ctx);
  const callback = (action: string, body: unknown) =>
    plugin.handleOwnerCallback(
      {
        key: action,
        body: action === 'result' ? String(body) : JSON.stringify(body),
      },
      { ownerDid: owner, kv, config, logger: console },
    );
  const approve = async (server = 'alpha', skillUri = uri) => {
    const target = { server, uri: skillUri };
    const review = await callback('review', target);
    expect(review).toMatchObject({ status: 200 });
    expect(
      await callback('approve', {
        ...target,
        reviewId: review.body!.reviewId,
        revision: review.body!.revision,
      }),
    ).toMatchObject({ status: 200 });
  };
  return {
    traffic,
    callback,
    approve,
    plugin,
    ctx,
    mode: (v: string) => {
      mode = v;
    },
    list: async (server = 'alpha', skill?: string) =>
      (await tools)[0]!.handler({ server, uri: skill }, ctx),
    run: async (server = 'alpha', skill = uri) =>
      (await tools)[1]!.handler(
        { server, uri: skill, task: 'Report the temperature' },
        ctx,
      ) as Promise<{ error?: string; resultId?: string }>,
  };
}

describe('external MCP skills over a separate workerd service binding', () => {
  it('walks both pages, resolves an unlisted URI, explicitly scopes identical names and does zero content reads at approval', async () => {
    const h = harness();
    for (const server of ['alpha', 'beta']) {
      expect(await h.list(server)).toMatchObject({
        skills: [
          { server, uri },
          { server, uri: child },
        ],
      });
    }
    expect(h.traffic.filter((x) => x.method === 'skills/list')).toHaveLength(4);
    h.mode('empty');
    expect(await h.list()).toMatchObject({ skills: [] });
    expect(await h.list('alpha', uri)).toMatchObject({ server: 'alpha', uri });
    await h.approve();
    expect((await h.run('beta')).error).toMatch(/approval/i);
    expect((await h.run('alpha', child)).error).toMatch(/approval/i);
    expect(h.traffic.some((x) => x.method === 'resources/read')).toBe(false);
  });

  it('reads verified references and binary and calls only the configured server; the owner gets the answer', async () => {
    const h = harness();
    await h.approve();
    const result = await h.run();
    expect(result).toMatchObject({
      server: 'alpha',
      uri,
      resultId: expect.any(String),
    });
    expect(result).not.toHaveProperty('answer');
    const answer = await h.callback('result', result.resultId);
    expect(answer.status).toBe(200);
    for (const value of ['Celsius', 'AP8C', '18 C', 'Nested instructions'])
      expect(answer.body!.answer).toContain(value);
    expect(
      h.traffic.filter((x) => x.method === 'resources/read').map((x) => x.name),
    ).toEqual([
      uri,
      'skill://guide/references/format.txt',
      'skill://guide/sample.bin',
      child,
    ]);
    expect(
      h.traffic.filter((x) => x.method === 'tools/call').map((x) => x.name),
    ).toEqual(['lookup']);
    expect(
      h.traffic.every(
        (x) => x.server === 'alpha' && x.owner === h.ctx.user.did,
      ),
    ).toBe(true);
    await h.callback('revoke', { server: 'alpha', uri });
    expect((await h.callback('result', result.resultId)).status).toBe(400);
  });

  it.each(['frontmatter', 'digest'])(
    'refuses %s mismatches without loading the skill',
    async (mode) => {
      const h = harness();
      h.mode(mode);
      await h.approve();
      expect((await h.run()).error).toMatch(/verification/);
      expect((await h.run()).error).toMatch(/approval/i);
      expect(h.traffic.some((x) => x.method === 'tools/call')).toBe(false);
    },
  );

  it('refuses an unlisted read before fetching from either server, and the run continues', async () => {
    const h = harness(undefined, undefined, ['https://beta.example/private']);
    await h.approve();
    // The model gets a tool error for the unlisted path; the grant stands and the run goes on.
    const run = await h.run();
    expect(run.error).toBeUndefined();
    expect(
      h.traffic.filter((x) => x.method === 'resources/read').map((x) => x.name),
    ).toEqual([uri]);
    expect(h.traffic.some((x) => x.server === 'beta')).toBe(false);
    expect(
      h.traffic.filter((x) => x.method === 'tools/call').map((x) => x.name),
    ).toEqual(['lookup']);
    expect((await h.callback('result', run.resultId)).status).toBe(200);
  });

  it('invalidates a grant observed to change even after rollback, refuses withdrawn access and rejects stale reviews', async () => {
    const h = harness();
    const target = { server: 'alpha', uri };
    const old = await h.callback('review', target);
    await h.approve();
    h.mode('changed');
    await h.list();
    expect(
      (
        await h.callback('approve', {
          ...target,
          reviewId: old.body!.reviewId,
          revision: old.body!.revision,
        })
      ).status,
    ).toBe(400);
    h.mode('normal');
    expect((await h.run()).error).toMatch(/approval/i);
    await h.approve();
    h.mode('denied');
    expect((await h.run()).error).toMatch(/unavailable/i);
    expect(h.traffic.some((x) => x.method === 'resources/read')).toBe(false);
  });

  it('accepts a 512-file, 16 MiB manifest and declines either excess and dynamic manifests', async () => {
    const h = harness();
    h.mode('limit');
    await h.approve();
    for (const mode of ['too-large', 'too-many', 'dynamic']) {
      h.mode(mode);
      expect(
        (await h.callback('review', { server: 'alpha', uri })).status,
      ).toBe(400);
      expect((await h.run()).error).toBeTruthy();
    }
    expect(h.traffic.some((x) => x.method === 'resources/read')).toBe(false);
  });

  it('rejects replay of the same reviewed revision after explicit revocation', async () => {
    const h = harness();
    const target = { server: 'alpha', uri };
    const reviewed = await h.callback('review', target);
    const decision = {
      ...target,
      revision: reviewed.body!.revision,
      reviewId: reviewed.body!.reviewId,
    };
    expect((await h.callback('approve', decision)).status).toBe(200);
    expect((await h.callback('approve', decision)).status).toBe(200);
    await h.callback('revoke', target);
    expect((await h.callback('approve', decision)).status).toBe(400);
    expect(h.traffic.some((x) => x.method === 'resources/read')).toBe(false);
  });

  it('reads a real supporting file up to the 16 MiB aggregate boundary', async () => {
    const h = harness(undefined, undefined, ['payload.txt']);
    h.mode('max-file');
    await h.approve();
    const run = await h.run();
    expect(run.error).toBeUndefined();
    const answer = await h.callback('result', run.resultId);
    expect(answer.body!.answer).toContain('x'.repeat(8192));
    expect(
      h.traffic.filter((x) => x.name === 'skill://guide/payload.txt'),
    ).toHaveLength(1);
  });

  it('loads the plugin in a normal oracle turn and returns an owner result without importing the skill into parent history', async () => {
    const kv = createMemoryUserKv();
    const h = harness(kv);
    await h.approve();
    const core = createRuntimeCore({
      config: { name: 'External consumer' },
      env: makeEnv(config),
      plugins: [h.plugin],
    });
    const main = new FakeToolCallingModel({
      toolCalls: [
        [
          {
            id: 'load',
            name: 'load_capability',
            args: { names: ['external-skills'] },
          },
        ],
        [
          {
            id: 'discover',
            name: 'discover_external_skills',
            args: { server: 'alpha' },
          },
        ],
        [
          {
            id: 'use',
            name: 'use_external_skill',
            args: { server: 'alpha', uri, task: 'Report the temperature' },
          },
        ],
        [],
      ],
    });
    const ambient = createNoopAmbient({
      config: core.validatedEnv,
      identity: core.identity,
      availablePlugins: core.availablePlugins,
      kv,
      llm: {
        get: (role) => (role === 'subagent' ? h.ctx.llm.get(role) : main),
      },
    });
    const { agent } = await createMainAgent({
      registries: core.registries,
      identity: core.identity,
      config: core.validatedEnv,
      availablePlugins: core.availablePlugins,
      ambient,
      requestCtx: {
        user: h.ctx.user,
        session: { id: 'external-test', client: 'portal', requestId: 'run' },
      },
      state: {},
      contextBudget: contextBudgetFor({
        model: 'test',
        tokens: 200000,
        origin: 'override',
      }),
    });
    const result = await agent.invoke({
      messages: [new HumanMessage('Use the approved guide from alpha.')],
    });
    const history = (result.messages as BaseMessage[])
      .map((m) => m.text)
      .join(' ');
    expect(history).toContain('/mcp-skills/results/');
    expect(history).not.toContain('Nested instructions.');
    expect(h.traffic.filter((x) => x.method === 'tools/call')).toHaveLength(1);
  });

  it('requires signed owner requests for approval and keeps results private', async () => {
    const h = harness();
    const route = h.plugin
      .getRoutes()
      .find((r) => r.path === '/mcp-skills/approve')!;
    const req = new Request('https://oracle.example/mcp-skills/approve', {
      method: 'POST',
      body: '{}',
    });
    for (const auth of [
      null,
      { userDid: 'did:ixo:alice', via: 'delegation' as const },
    ]) {
      expect((await route.handler(req, {} as never, { auth })).status).toBe(
        401,
      );
    }
    h.mode('unsupported');
    expect(await h.list()).toHaveProperty('error');
    expect(h.traffic.some((x) => x.method === 'resources/read')).toBe(false);
  });

  it('serves a review, accepts the owner decision, and delivers the result through the HTTP routes', async () => {
    const h = harness();
    const workerEnv = makeEnv({
      USER_ORACLE: {
        idFromName: () => 'owner-object',
        get: () => ({
          ownerCallback: (
            did: string,
            plugin: string,
            call: { key: string; body: string },
          ) => {
            expect(did).toBe(h.ctx.user.did);
            expect(plugin).toBe(h.plugin.name);
            return h.callback(
              call.key,
              call.key === 'result' ? call.body : JSON.parse(call.body),
            );
          },
        }),
      },
    }) as unknown as OracleWorkerEnv;
    const request = async (action: string, body?: unknown) => {
      const route = h.plugin
        .getRoutes()
        .find((r) =>
          action.startsWith('results/')
            ? r.method === 'GET'
            : r.path === '/mcp-skills/' + action,
        )!;
      return route.handler(
        new Request('https://oracle.example/mcp-skills/' + action, {
          method: route.method,
          body: body ? JSON.stringify(body) : undefined,
        }),
        workerEnv,
        { auth: { via: 'invocation', userDid: h.ctx.user.did } },
      );
    };
    const target = { server: 'alpha', uri };
    const review = await (
      await request('review', target)
    ).json<{ reviewId: string; revision: string; manifest: { uri: string } }>();
    expect(review.manifest.uri).toBe(uri);
    expect(
      (
        await request('approve', {
          ...target,
          reviewId: review.reviewId,
          revision: review.revision,
        })
      ).status,
    ).toBe(200);
    const result = await h.run();
    const reply = await request('results/' + result.resultId);
    expect(reply.headers.get('cache-control')).toBe('no-store');
    expect(await reply.json()).toMatchObject({
      server: 'alpha',
      uri,
      answer: expect.stringContaining('18 C'),
    });
    expect((await request('revoke', target)).status).toBe(200);
    expect((await request('results/' + result.resultId)).status).toBe(400);
  });

  it('allows private Matrix turns and rechecks the room before discovery', async () => {
    const { ctx, plugin, traffic } = harness();
    ctx.session = { ...ctx.session, client: 'matrix', roomId: '!owner:test' };
    let memberCount = 2;
    ctx.matrix.roomInfo = async () => ({
      isDirect: true,
      memberCount,
      groupLane: false,
      joinedMemberIds: [ctx.user.matrixUserId],
    });
    const [discover] = await plugin.getRequestTools(ctx);
    expect(discover).toBeDefined();
    memberCount = 3;
    expect(await plugin.getRequestTools(ctx)).toEqual([]);
    expect(await discover!.handler({ server: 'alpha' }, ctx)).toHaveProperty(
      'error',
    );
    expect(traffic).toHaveLength(0);
  });

  it('uses owner-bound SQLite approval after Durable Object eviction', async () => {
    const stub = env.SQLITE_TEST.getByName('external-skill-restart');
    await runInDurableObject(stub, async (_, state) => {
      const db = await DoSqliteDatabase.open(state, 'user.db');
      try {
        await harness(new SqliteUserKv(db)).approve();
      } finally {
        await db.close();
      }
    });
    await evictDurableObject(stub);
    await runInDurableObject(stub, async (_, state) => {
      const db = await DoSqliteDatabase.open(state, 'user.db');
      try {
        const kv = new SqliteUserKv(db);
        expect((await harness(kv, 'did:ixo:bob').run()).error).toMatch(
          /approval/i,
        );
        expect((await harness(kv).run()).resultId).toEqual(expect.any(String));
      } finally {
        await db.close();
      }
    });
  });
});

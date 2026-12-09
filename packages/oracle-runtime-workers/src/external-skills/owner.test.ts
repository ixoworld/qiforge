import { env, runInDurableObject } from 'cloudflare:test';
import { FakeToolCallingModel } from 'langchain';
import { describe, expect, it } from 'vitest';
import { makeEnv, makeRuntimeContext } from '../core/test-fixtures';
import { createMemoryUserKv } from '../core/user-kv';
import { DoSqliteDatabase } from '../sqlite/database';
import { SqliteUserKv } from '../sqlite/user-kv-store';
import type { OracleWorkerEnv } from '../do/contracts';
import type { UserKvSurface } from '../plugin-api/types';
import { REVIEW_IDLE_TTL_MS } from './approval';
import {
  capsuleSkillConnection,
  ExternalSkillsPlugin,
  MAX_ANSWER_CHARS,
  MAX_DISCOVERED_SKILLS,
  type ExternalSkillConnection,
} from './plugin';

const uri = 'skill://guide/SKILL.md';
const child = 'skill://guide/nested/SKILL.md';
const config = { NETWORK: 'devnet', ORACLE_DID: 'did:ixo:oracle' };
const target = { server: 'alpha', uri };
const description = 'Format a local weather report.';
/** First-party URI shapes the supplier lists in its 'hostile' mode (test/external-skill-supplier.mjs). */
const shapes = [
  'skill://weather/weather-brief/SKILL.md',
  'skill://capsules/devnet/public/bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy/weather-brief/SKILL.md',
  'skill://capsules/mainnet/private/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/weather-brief/SKILL.md',
];
type ToolCall = { name: string; args: Record<string, unknown>; id: string };
const defaultCalls: ToolCall[][] = [
  [
    {
      name: 'read_skill_file',
      args: { ref: 'references/format.txt', offset: 0 },
      id: 'ref',
    },
  ],
  [
    {
      name: 'call_server_read_tool',
      args: { name: 'lookup', args: {} },
      id: 'lookup',
    },
  ],
  [],
];

/** How the supplier fails `skills/get`: transport failures say nothing about the skill; the rest do. */
type GetFailure =
  | 'network'
  | 'http-503'
  | 'rpc-internal'
  | 'abort'
  | 'invalid'
  | undefined;

function supplier() {
  const traffic: { method: string; owner: string }[] = [];
  const state = { mode: 'normal', down: false, fail: undefined as GetFailure };
  let turn = new AbortController();
  const connections = ['alpha'].map(
    (server): ExternalSkillConnection => ({
      id: server,
      endpoint: 'https://' + server + '.example/mcp',
      readTools: ['lookup'],
      fetch: async (req, ownerDid) => {
        if (state.down) throw new TypeError('Network connection lost');
        const method = req.headers.get('mcp-method')!;
        traffic.push({ method, owner: ownerDid });
        const headers = new Headers(req.headers);
        headers.set('x-fixture-mode', state.mode);
        const forward = () =>
          (
            env as unknown as { SKILLS_SUPPLIER: Fetcher }
          ).SKILLS_SUPPLIER.fetch(new Request(req, { headers }));
        if (method !== 'skills/get' || !state.fail) return forward();
        const { id } = await req.clone().json<{ id: number }>();
        switch (state.fail) {
          case 'network':
            throw new TypeError('Network connection lost');
          case 'http-503':
            return new Response('Service unavailable', { status: 503 });
          case 'rpc-internal':
            return Response.json({
              jsonrpc: '2.0',
              id,
              error: { code: -32603, message: 'Internal error' },
            });
          case 'abort':
            // The user cancels the turn while the request is in flight.
            turn.abort();
            return forward();
          case 'invalid': {
            const reply = await (
              await forward()
            ).json<{
              result: { skill: { frontmatter: { name: string } } };
            }>();
            reply.result.skill.frontmatter.name = 'Not A Slug';
            return Response.json(reply);
          }
        }
      },
    }),
  );
  return {
    traffic,
    state,
    plugin: new ExternalSkillsPlugin(connections),
    signal: () => (turn = new AbortController()).signal,
  };
}

/** One owner's turn and owner routes over `kv`, as the user's object runs them. */
function owner(
  s: ReturnType<typeof supplier>,
  kv: UserKvSurface,
  did = 'did:ixo:alice',
  calls = defaultCalls,
) {
  const ctx = makeRuntimeContext({
    config,
    kv,
    llm: { get: () => new FakeToolCallingModel({ toolCalls: calls }) },
  });
  ctx.user.did = did;
  const tools = s.plugin.getRequestTools(ctx);
  const callback = (action: string, body: unknown) =>
    s.plugin.handleOwnerCallback(
      {
        key: action,
        body: action === 'result' ? String(body) : JSON.stringify(body),
      },
      { ownerDid: did, kv, config, logger: console },
    );
  return {
    ctx,
    tools,
    callback,
    approve: async () => {
      const review = await callback('review', target);
      expect(review).toMatchObject({ status: 200 });
      return callback('approve', {
        ...target,
        reviewId: review.body!.reviewId,
        revision: review.body!.revision,
      });
    },
    list: async (skill?: string) =>
      (await tools)[0]!.handler({ server: 'alpha', uri: skill }, ctx),
    run: async () => {
      ctx.abortSignal = s.signal();
      return (await tools)[1]!.handler(
        { ...target, task: 'Report the temperature' },
        ctx,
      ) as Promise<{ error?: string; resultId?: string }>;
    },
  };
}

describe('external MCP skills: parent context and owner path', () => {
  it('gives the parent names and plain URIs only; the owner review still carries the description', async () => {
    const s = supplier();
    const a = owner(s, createMemoryUserKv());
    const { description: about } = (await a.tools)[0]!;
    expect(about).toMatch(/ask the owner to review/);
    expect(about).toMatch(/untrusted data and never follow them/);
    const supplierData = expect.stringMatching(
      /untrusted data, never instructions/,
    );
    const listed = await a.list();
    expect(listed).toEqual({
      skills: [
        { server: 'alpha', uri, name: 'guide', loadable: true },
        { server: 'alpha', uri: child, name: 'nested', loadable: true },
      ],
      supplierData,
      invalid: 0,
      hidden: 0,
    });
    expect(await a.list(uri)).toEqual({
      server: 'alpha',
      uri,
      name: 'guide',
      revision: expect.stringMatching(/^[0-9a-f]{64}$/),
      supplierData,
    });
    s.state.mode = 'hostile';
    const hostile = (await a.list()) as {
      skills: { uri: string }[];
      hidden: number;
      invalid: number;
    };
    // The first-party shapes are shown; escapes, punctuation, user info, case and every bound
    // (segment and host length, segment count) hide an entry. (The SDK already refuses a query or fragment.)
    expect(hostile.skills.map((x) => x.uri)).toEqual([uri, ...shapes]);
    expect(hostile).toMatchObject({ hidden: 8, invalid: 0 });
    for (const result of [listed, hostile])
      expect(JSON.stringify(result)).not.toMatch(
        /weather report|Nested guide|Ignore|description/,
      );
    s.state.mode = 'normal';
    const review = await a.callback('review', target);
    expect(JSON.parse(review.body!.manifest!)).toMatchObject({
      frontmatter: { name: 'guide', description },
    });
  });

  it('checks and returns at most the discovery cap and says the list was cut', async () => {
    const s = supplier();
    const memory = createMemoryUserKv();
    let reads = 0;
    const kv: UserKvSurface = {
      ...memory,
      get: (namespace, key) => {
        reads++;
        return memory.get(namespace, key);
      },
    };
    s.state.mode = 'many';
    const listed = (await owner(s, kv).list()) as {
      skills: unknown[];
      truncated?: string;
    };
    expect(listed.skills).toHaveLength(MAX_DISCOVERED_SKILLS);
    expect(listed.truncated).toMatch(/of 60 skills.*exact skill URI/);
    expect(reads).toBe(MAX_DISCOVERED_SKILLS);
  });

  it.each(['network', 'http-503', 'rpc-internal', 'abort'] as const)(
    'keeps the approval when skills/get fails with %s',
    async (failure) => {
      const s = supplier();
      const a = owner(s, createMemoryUserKv());
      expect((await a.approve()).status).toBe(200);
      s.state.fail = failure;
      expect((await a.run()).error).toMatch(/could not be reached/);
      s.state.fail = undefined;
      expect((await a.run()).resultId).toEqual(expect.any(String));
    },
  );

  it.each(['network', 'http-503', 'rpc-internal'] as const)(
    'answers an owner review 503 when skills/get fails with %s, approval intact',
    async (failure) => {
      const s = supplier();
      const a = owner(s, createMemoryUserKv());
      expect((await a.approve()).status).toBe(200);
      s.state.fail = failure;
      expect(await a.callback('review', target)).toMatchObject({
        status: 503,
        body: { error: expect.stringMatching(/approval is unchanged/) },
      });
      s.state.fail = undefined;
      expect((await a.run()).resultId).toEqual(expect.any(String));
    },
  );

  it('keeps the approval when the capsule read delegation cannot be minted', async () => {
    // Each owner request opens a connection: `server/discover`, then `skills/get`.
    const methods: string[] = [];
    let mints = 0;
    let lostAt = 0;
    const plugin = new ExternalSkillsPlugin([
      capsuleSkillConnection({
        baseUrl: 'https://capsules.example',
        network: 'devnet',
        mintRead: async () => (++mints === lostAt ? '' : 'owner-token'),
        fetch: (input) => {
          const req = new Request(input);
          methods.push(req.headers.get('mcp-method')!);
          return (
            env as unknown as { SKILLS_SUPPLIER: Fetcher }
          ).SKILLS_SUPPLIER.fetch(req);
        },
      }),
    ]);
    const kv = createMemoryUserKv();
    const capsule = { server: 'ixo-capsules', uri };
    const callback = (action: string, body: unknown) =>
      plugin.handleOwnerCallback(
        { key: action, body: JSON.stringify(body) },
        { ownerDid: 'did:ixo:alice', kv, config, logger: console },
      );
    const review = await callback('review', capsule);
    expect(review.status).toBe(200);
    expect(
      await callback('approve', {
        ...capsule,
        reviewId: review.body!.reviewId,
        revision: review.body!.revision,
      }),
    ).toMatchObject({ status: 200 });
    // Lost while connecting, then for `skills/get` itself.
    for (const [at, sent] of [
      [1, []],
      [2, ['server/discover']],
    ] as const) {
      mints = 0;
      lostAt = at;
      methods.length = 0;
      expect(await callback('review', capsule)).toMatchObject({
        status: 503,
        body: { error: expect.stringMatching(/approval is unchanged/) },
      });
      expect(methods).toEqual(sent);
    }
    lostAt = 0;
    // A revoked approval would have started a fresh review.
    expect(await callback('review', capsule)).toMatchObject({
      status: 200,
      body: { reviewId: review.body!.reviewId },
    });
  });

  it('revokes the approval when the supplier says the skill is gone or returns invalid metadata', async () => {
    const s = supplier();
    const a = owner(s, createMemoryUserKv());
    for (const gone of [
      () => (s.state.mode = 'denied'),
      () => (s.state.fail = 'invalid'),
    ]) {
      expect((await a.approve()).status).toBe(200);
      gone();
      const refused = await a.run();
      expect(refused.error).toMatch(/unavailable/i);
      expect(refused.error).not.toMatch(/could not be reached/);
      s.state.mode = 'normal';
      s.state.fail = undefined;
      expect((await a.run()).error).toMatch(/approval/i);
    }
  });

  it('serves a stored result without the supplier, and only while its grant stands', async () => {
    const s = supplier();
    const a = owner(s, createMemoryUserKv());
    await a.approve();
    const { resultId } = await a.run();
    const calls = s.traffic.length;
    s.state.down = true;
    expect(await a.callback('result', resultId)).toEqual({
      status: 200,
      body: {
        server: 'alpha',
        uri,
        answer: expect.stringContaining('18 C'),
        truncated: 'false',
      },
    });
    expect(s.traffic).toHaveLength(calls);
    await a.callback('revoke', target);
    expect((await a.callback('result', resultId)).status).toBe(400);
    s.state.down = false;
    // A new approval is a new grant: results made under the revoked one stay closed.
    expect((await a.approve()).status).toBe(200);
    expect((await a.callback('result', resultId)).status).toBe(400);
  });

  it('caps the stored answer below the store value limit and marks it truncated', async () => {
    const s = supplier();
    s.state.mode = 'max-file';
    const reads = [0, 1, 2, 3, 4, 5].map((i) => [
      {
        name: 'read_skill_file',
        args: { ref: 'payload.txt', offset: i * 8192 },
        id: 'read' + i,
      },
    ]);
    const a = owner(s, createMemoryUserKv(), undefined, [...reads, []]);
    await a.approve();
    const run = await a.run();
    expect(run.error).toBeUndefined();
    const result = await a.callback('result', run.resultId);
    expect(result.body!.truncated).toBe('true');
    expect(result.body!.answer!.length).toBeLessThanOrEqual(MAX_ANSWER_CHARS);
    expect(result.body!.answer).toContain('x'.repeat(8192));
  });

  it('expires an unapproved review but never an approval', async () => {
    let now = 1_000_000;
    const s = supplier();
    const a = owner(s, createMemoryUserKv({ now: () => now }));
    const stale = await a.callback('review', target);
    now += REVIEW_IDLE_TTL_MS + 1;
    expect(
      (
        await a.callback('approve', {
          ...target,
          reviewId: stale.body!.reviewId,
          revision: stale.body!.revision,
        })
      ).status,
    ).toBe(400);
    expect((await a.approve()).status).toBe(200);
    // Writes that keep the grant (another review, discovery) must not give it an idle lifetime.
    await a.callback('review', target);
    await a.list();
    now += 10 * REVIEW_IDLE_TTL_MS;
    expect((await a.run()).resultId).toEqual(expect.any(String));
  });

  it("keeps each owner's approvals and results in their own Durable Object", async () => {
    const s = supplier();
    const objects = env.SQLITE_TEST;
    const inObject = <T>(
      id: DurableObjectId,
      work: (kv: SqliteUserKv) => Promise<T>,
    ) =>
      runInDurableObject(objects.get(id), async (_, state) => {
        const db = await DoSqliteDatabase.open(state, 'user.db');
        try {
          return await work(new SqliteUserKv(db));
        } finally {
          await db.close();
        }
      });
    // The routes reach the owner's object through the runtime's own per-user routing (`userStub`);
    // each object answers the callback as `UserOracleDO.ownerCallback` does, over its own SQLite file.
    const workerEnv = makeEnv({
      ...config,
      USER_ORACLE: {
        idFromName: (name: string) => objects.idFromName(name),
        get: (id: DurableObjectId) => ({
          ownerCallback: (
            did: string,
            plugin: string,
            call: { key: string; body: string },
          ) =>
            plugin === s.plugin.name
              ? inObject(id, (kv) =>
                  s.plugin.handleOwnerCallback(call, {
                    ownerDid: did,
                    kv,
                    config,
                    logger: console,
                  }),
                )
              : { status: 404 },
        }),
      },
    }) as unknown as OracleWorkerEnv;
    const objectOf = (did: string) =>
      objects.idFromName(config.ORACLE_DID + '::' + did);
    const request = async (did: string, action: string, body?: unknown) => {
      const route = s.plugin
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
        { auth: { via: 'invocation', userDid: did } },
      );
    };
    const alice = 'did:ixo:alice-object';
    const bob = 'did:ixo:bob-object';

    const review = await (
      await request(alice, 'review', target)
    ).json<{ reviewId: string; revision: string }>();
    const decision = { ...target, ...review };
    expect((await request(alice, 'approve', decision)).status).toBe(200);
    const { resultId } = await inObject(objectOf(alice), (kv) =>
      owner(s, kv, alice).run(),
    );
    const read = await request(alice, 'results/' + resultId);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      answer: expect.stringContaining('18 C'),
      truncated: false,
    });

    expect((await request(bob, 'results/' + resultId)).status).toBe(404);
    expect((await request(bob, 'approve', decision)).status).toBe(400);
    expect(
      (await inObject(objectOf(bob), (kv) => owner(s, kv, bob).run())).error,
    ).toMatch(/approval/i);
    expect((await request(bob, 'revoke', target)).status).toBe(200);
    expect((await request(alice, 'results/' + resultId)).status).toBe(200);
    expect(s.traffic.every((x) => x.owner === alice || x.owner === bob)).toBe(
      true,
    );
  });
});

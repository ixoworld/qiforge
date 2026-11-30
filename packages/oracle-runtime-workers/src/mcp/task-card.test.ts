import { createExecutionContext } from 'cloudflare:test';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import {
  createDelegation,
  createInvocation,
  generateKeypair,
  serializeDelegation,
  serializeInvocation,
  type Signer,
} from '@ixo/ucan';
import { expect, it, vi } from 'vitest';
import { createOracleWorker } from '../index';
import { makeEnv } from '../core/test-fixtures';
import {
  userObjectName,
  type OracleWorkerEnv,
  type TurnIdentity,
} from '../do/contracts';
import {
  OwnerCopyUnavailableError,
  toRpcError,
} from '../owner-store/owner-copy-errors';
import { publishTaskCardMcp } from './task-card';

const origin = 'https://oracle.example';
const url = new URL('/action-interactions/mcp', origin);
const taskId = 'task_morning-brief_aabbccdd';
const args = { sessionId: '$session', taskId };
const now = () => Math.floor(Date.now() / 1000);

async function credentials(
  signer: Signer,
  audience: string,
  expiration = now() + 300,
) {
  const token = await serializeInvocation(
    await createInvocation({
      issuer: signer,
      audience,
      capability: { can: '*', with: 'ixo:oracle' },
      expiration,
    }),
  );
  return { 'x-auth-type': 'ucan', authorization: 'Bearer ' + token };
}

async function harness() {
  const [oracle, alice, bob] = await Promise.all([
    generateKeypair(),
    generateKeypair(),
    generateKeypair(),
  ]);
  const read = vi.fn(
    async (
      owner: string,
      identity: TurnIdentity,
      session: string,
      id: string,
    ) => {
      if (
        owner !== userObjectName(identity.userDid, oracle.did) ||
        identity.userDid !== alice.did ||
        session !== args.sessionId ||
        id !== taskId
      )
        return { ok: false, code: 'not_found', message: 'Task not found' };
      return {
        ok: true,
        value: JSON.stringify({
          task: { ok: true, taskId: id, title: 'Morning brief' },
        }),
      };
    },
  );
  const limit = vi.fn(async (_: { key: string }) => ({ success: true }));
  const bindings = makeEnv({
    ORACLE_DID: oracle.did,
    ACTION_INTERACTIONS_ENABLED: 'true',
    UCAN_ALLOW_BARE_DELEGATION_AUTH: 'true',
    RATE_LIMIT: { limit },
    USER_ORACLE: {
      idFromName: (key: string) => key,
      get: (owner: string) => ({
        readActionInteractionTask: (
          identity: TurnIdentity,
          session: string,
          id: string,
        ) => read(owner, identity, session, id),
      }),
    },
    MATRIX_GATEWAY: {
      idFromName: () => '',
      get: () => ({ ensureStarted: async () => {} }),
    },
  }) as unknown as OracleWorkerEnv;
  const worker = createOracleWorker({
    config: { name: 'test' },
    taskCardMcp: publishTaskCardMcp({ origins: [origin] }),
  });
  const send = (request: Request) =>
    worker.fetch(request, bindings, createExecutionContext());
  const headers = new Headers(await credentials(alice.signer, oracle.did));
  const client = new Client(
    { name: 'card-test', version: '1' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } },
  );
  const responses: Response[] = [];
  const connect = () =>
    client.connect(
      new StreamableHTTPClientTransport(url, {
        fetch: async (input, init) => {
          const req = new Request(input, init);
          headers.forEach((v, k) => req.headers.set(k, v));
          const res = await send(req);
          responses.push(res);
          return res;
        },
      }),
    );
  return {
    oracle,
    alice,
    bob,
    read,
    limit,
    bindings,
    send,
    client,
    connect,
    headers,
    responses,
  };
}

it('runs the native owner task-card read and consumes the same per-owner read budget', async () => {
  const h = await harness();
  try {
    await h.connect();
    const list = await h.client.listTools();
    expect(list.tools.map((t) => t.name)).toEqual(['get_task_card']);
    expect(h.read).not.toHaveBeenCalled();
    const native = await h.send(
      new Request(
        origin +
          '/action-interactions/tasks/' +
          taskId +
          '?sessionId=%24session',
        { headers: h.headers },
      ),
    );
    expect(native.status).toBe(200);
    const call = await h.client.callTool({
      name: 'get_task_card',
      arguments: args,
    });
    expect(call.isError).toBe(false);
    expect(call.content).toEqual([{ type: 'text', text: await native.text() }]);
    expect(h.read.mock.calls[1]).toEqual(h.read.mock.calls[0]);
    expect(
      h.limit.mock.calls.every(
        ([input]) =>
          input.key === [h.oracle.did, 'card-read', h.alice.did].join('|'),
      ),
    ).toBe(true);
    expect(h.responses.at(-1)?.headers.get('cache-control')).toContain(
      'no-store',
    );
    const bobHeaders = await credentials(h.bob.signer, h.oracle.did);
    h.headers.set('authorization', bobHeaders.authorization);
    h.headers.set('x-did', h.alice.did);
    expect(
      (await h.client.callTool({ name: 'get_task_card', arguments: args }))
        .isError,
    ).toBe(true);
    expect(h.read.mock.lastCall?.[1].userDid).toBe(h.bob.did);
    h.limit.mockResolvedValue({ success: false });
    await expect(
      h.client.callTool({ name: 'get_task_card', arguments: args }),
    ).rejects.toThrow();
    expect(h.responses.at(-1)?.status).toBe(429);
    expect(h.read).toHaveBeenCalledTimes(3);
  } finally {
    await h.client.close();
  }
});

it('answers a failed owner read with a logged, fixed tool error that carries the request id', async () => {
  const h = await harness();
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const text = (result: Awaited<ReturnType<typeof h.client.callTool>>) => {
    expect(result.isError).toBe(true);
    expect(result.content).toHaveLength(1);
    const [content] = result.content as [{ type: string; text: string }];
    expect(content.type).toBe('text');
    return content.text;
  };
  try {
    await h.connect();
    h.headers.set('x-request-id', 'req-card-1');
    const crash = new Error('SQLITE_IOERR: SELECT intent FROM tasks');
    h.read.mockRejectedValueOnce(crash);
    const crashed = text(
      await h.client.callTool({ name: 'get_task_card', arguments: args }),
    );
    expect(JSON.parse(crashed)).toEqual({
      code: 'internal_error',
      message: 'Internal server error',
      requestId: 'req-card-1',
    });
    expect(crashed).not.toContain('SQLITE');
    expect(logged).toHaveBeenCalledWith(
      '[shell] POST /action-interactions/mcp failed (request req-card-1):',
      crash,
    );

    // A cold boot that could not load the owner copy: retryable, as on the native route.
    h.read.mockRejectedValueOnce(
      toRpcError(
        new OwnerCopyUnavailableError(
          h.alice.did,
          new Error('vfs.example timed out'),
          3,
        ),
      ),
    );
    const cold = text(
      await h.client.callTool({ name: 'get_task_card', arguments: args }),
    );
    expect(JSON.parse(cold)).toEqual({
      code: 'OWNER_COPY_UNAVAILABLE',
      message:
        'Your oracle data could not be loaded from your file storage. Nothing was changed; please try again in a moment.',
      retryable: true,
      requestId: 'req-card-1',
    });
    expect(cold).not.toContain('vfs.example');

    const noGrant = new Error('no ixo:filesystem grant for /.oracles');
    noGrant.name = 'VfsNoDelegationError';
    h.read.mockRejectedValueOnce(noGrant);
    const refused = text(
      await h.client.callTool({ name: 'get_task_card', arguments: args }),
    );
    expect(JSON.parse(refused)).toMatchObject({
      code: 'NO_VFS_DELEGATION',
      retryable: false,
      requestId: 'req-card-1',
    });
    expect(refused).not.toContain('/.oracles');
    expect(logged).toHaveBeenCalledTimes(3);
    expect(h.read).toHaveBeenCalledTimes(3);
  } finally {
    logged.mockRestore();
    await h.client.close();
  }
});

it("logs the MCP SDK's own rejections with the request id", async () => {
  const h = await harness();
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const headers = new Headers(h.headers);
    headers.set('content-type', 'text/plain');
    headers.set('accept', 'application/json, text/event-stream');
    headers.set('x-request-id', 'req-card-2');
    const res = await h.send(
      new Request(url, { method: 'POST', headers, body: '{}' }),
    );
    expect(res.status).toBe(415);
    expect(warned).toHaveBeenCalledWith(
      '[shell] POST /action-interactions/mcp: MCP request refused or failed (request req-card-2): Unsupported Media Type: Content-Type must be application/json',
    );
    expect(h.read).not.toHaveBeenCalled();
  } finally {
    warned.mockRestore();
  }
});

it('checks invocation and any supplied delegation again after discovery', async () => {
  const h = await harness();
  const expires = now() + 30;
  const grant = await serializeDelegation(
    await createDelegation({
      issuer: h.alice.signer,
      audience: h.oracle.did,
      capabilities: [{ can: '*', with: 'ixo:oracle' }],
      expiration: expires,
    }),
  );
  h.headers.set('x-ucan-delegation', grant);
  const clock = vi.spyOn(Date, 'now');
  try {
    await h.connect();
    expect((await h.client.listTools()).tools).toHaveLength(1);
    clock.mockReturnValue(expires * 1000 + 1);
    await expect(
      h.client.callTool({ name: 'get_task_card', arguments: args }),
    ).rejects.toThrow();
    expect(h.responses.at(-1)?.status).toBe(401);
    h.headers.delete('x-ucan-delegation');
    clock.mockReturnValue((expires + 301) * 1000);
    await expect(
      h.client.callTool({ name: 'get_task_card', arguments: args }),
    ).rejects.toThrow();
    expect(h.responses.at(-1)?.status).toBe(401);
    clock.mockRestore();
    h.headers.delete('authorization');
    h.headers.set('x-ucan-delegation', grant);
    await expect(
      h.client.callTool({ name: 'get_task_card', arguments: args }),
    ).rejects.toThrow();
    expect(h.responses.at(-1)?.status).toBe(401);
    expect(h.read).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
    await h.client.close();
  }
});

it('refuses the read when the credentials expire after the middleware check, without calling the object', async () => {
  const h = await harness();
  const expires = now() + 30;
  h.headers.set(
    'authorization',
    (await credentials(h.alice.signer, h.oracle.did, expires)).authorization,
  );
  const clock = vi.spyOn(Date, 'now');
  try {
    await h.connect();
    expect((await h.client.listTools()).tools).toHaveLength(1);
    // The limiter runs after the auth middleware and before the route: the
    // invocation is valid at the middleware and expired at the recheck.
    h.limit.mockImplementationOnce(async () => {
      clock.mockReturnValue((expires + 1) * 1000);
      return { success: true };
    });
    const result = await h.client.callTool({
      name: 'get_task_card',
      arguments: args,
    });
    expect(h.responses.at(-1)?.status).toBe(200);
    expect(result).toMatchObject({
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            code: 'unauthorized',
            message:
              'The signed invocation or delegation is no longer valid for this owner. Send fresh credentials and try again.',
          }),
        },
      ],
    });
    expect(h.read).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
    await h.client.close();
  }
});

it('offers only the read operation and refuses disabled, cross-origin and malformed requests', async () => {
  const h = await harness();
  try {
    await h.connect();
    for (const name of [
      'resolve_task_approval',
      'sandbox_run',
      'sign_transaction',
      'create_task',
    ]) {
      await expect(
        h.client.callTool({ name, arguments: {} }),
      ).rejects.toMatchObject({
        code: -32602,
        message: expect.stringContaining(`Tool ${name} not found`),
      });
      expect(h.responses.at(-1)?.status).toBe(200);
    }
    const invalid = await h.client.callTool({
      name: 'get_task_card',
      arguments: { ...args, userDid: h.alice.did },
    });
    expect(h.responses.at(-1)?.status).toBe(200);
    expect(invalid.isError).toBe(true);
    expect(invalid.content).toEqual([
      {
        type: 'text',
        text: 'Input validation error: Invalid arguments for tool get_task_card: Unrecognized key: "userDid"',
      },
    ]);
    h.headers.set('origin', 'https://other.example');
    await expect(
      h.client.callTool({ name: 'get_task_card', arguments: args }),
    ).rejects.toThrow();
    expect(h.responses.at(-1)?.status).toBe(403);
    h.headers.delete('origin');
    h.bindings.ACTION_INTERACTIONS_ENABLED = 'false';
    await expect(
      h.client.callTool({ name: 'get_task_card', arguments: args }),
    ).rejects.toThrow();
    expect(h.responses.at(-1)?.status).toBe(404);
    expect(h.read).not.toHaveBeenCalled();
  } finally {
    await h.client.close();
  }
});

it('answers 429 from the per-owner card-read limiter before the MCP handler runs', async () => {
  const h = await harness();
  h.limit.mockResolvedValue({ success: false });
  const res = await h.send(
    new Request(url, {
      method: 'POST',
      headers: {
        ...Object.fromEntries(h.headers),
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_task_card', arguments: args },
      }),
    }),
  );
  expect(res.status).toBe(429);
  expect(res.headers.get('retry-after')).toBeNull();
  expect(await res.json()).toEqual({
    statusCode: 429,
    message:
      'Rate limit exceeded — too many requests. Please slow down and try again shortly.',
  });
  expect(h.limit).toHaveBeenCalledExactlyOnceWith({
    key: [h.oracle.did, 'card-read', h.alice.did].join('|'),
  });
  expect(h.read).not.toHaveBeenCalled();
});

it('does not mount the endpoint when taskCardMcp is not set', async () => {
  const h = await harness();
  const worker = createOracleWorker({ config: { name: 'test' } });
  const res = await worker.fetch(
    new Request(url, {
      method: 'POST',
      headers: {
        ...Object.fromEntries(h.headers),
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
      }),
    }),
    h.bindings,
    createExecutionContext(),
  );
  expect(res.status).toBe(404);
  // The generic action-interaction route answers: nothing serves MCP here.
  expect(await res.json()).toEqual({
    code: 'not_found',
    message: 'Unknown interaction operation',
  });
  expect(h.read).not.toHaveBeenCalled();
});

it('warns once per shell when taskCardMcp is set without ACTION_INTERACTIONS_ENABLED', async () => {
  const h = await harness();
  h.bindings.ACTION_INTERACTIONS_ENABLED = 'false';
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const post = () =>
    h.send(
      new Request(url, {
        method: 'POST',
        headers: {
          ...Object.fromEntries(h.headers),
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
    );
  try {
    for (const res of [await post(), await post()]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({
        code: 'unavailable',
        message: 'Action interactions are disabled',
      });
    }
    expect(warned.mock.calls).toEqual([
      [
        '[shell] taskCardMcp is set but ACTION_INTERACTIONS_ENABLED is not "true": POST /action-interactions/mcp answers 404 until it is enabled',
      ],
    ]);
  } finally {
    warned.mockRestore();
  }
});

import { env } from 'cloudflare:test';
import { FakeToolCallingModel } from 'langchain';
import { describe, expect, it } from 'vitest';
import { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import { CallbackManager } from '@langchain/core/callbacks/manager';
import { ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { makeRuntimeContext } from '../core/test-fixtures';
import { createMemoryUserKv } from '../core/user-kv';
import {
  connectionsById,
  MAX_RESPONSE_BYTES,
  withConnection,
  type ExternalSkillConnection,
} from './connection';
import { ExternalSkillsPlugin } from './plugin';
import { SKILL_RUN_LIMITS, useSkill, type SkillRunLimits } from './use';

const uri = 'skill://guide/SKILL.md';
const note = 'skill://guide/references/format.txt';
const config = { NETWORK: 'devnet', ORACLE_DID: 'did:ixo:oracle' };
type ToolCall = { name: string; args: Record<string, unknown> };
const read = (ref: string, offset = 0): ToolCall => ({
  name: 'read_skill_file',
  args: { ref, offset },
});
const lookup = (args: Record<string, unknown> = {}): ToolCall => ({
  name: 'call_server_read_tool',
  args: { name: 'lookup', args },
});

/** Records the messages of the skill model's last call: what it was shown. */
class Seen extends BaseCallbackHandler {
  name = 'seen';
  messages: BaseMessage[] = [];
  override handleChatModelStart(_llm: unknown, batches: BaseMessage[][]) {
    this.messages = batches[0] ?? [];
  }
  get toolResults() {
    return this.messages.filter((m) => ToolMessage.isInstance(m));
  }
}

function harness(
  script: ToolCall[],
  hooks: {
    /** Before the request reaches the supplier. */
    request?: (method: string, name: string | null) => Promise<void>;
    /** Once the supplier's response headers arrived. */
    response?: (method: string, name: string | null) => void;
  } = {},
) {
  const kv = createMemoryUserKv();
  const owner = 'did:ixo:alice';
  const traffic: { method: string; name: string | null }[] = [];
  let mode = 'normal';
  const connection: ExternalSkillConnection = {
    id: 'alpha',
    endpoint: 'https://alpha.example/mcp',
    readTools: ['lookup'],
    fetch: async (req) => {
      const method = req.headers.get('mcp-method')!;
      const name = req.headers.get('mcp-name');
      traffic.push({ method, name });
      await hooks.request?.(method, name);
      const headers = new Headers(req.headers);
      headers.set('x-fixture-mode', mode);
      const supplier = Reflect.get(env, 'SKILLS_SUPPLIER');
      if (!supplier || typeof supplier.fetch !== 'function')
        throw new Error('SKILLS_SUPPLIER binding missing');
      const response: Response = await supplier.fetch(
        new Request(req, { headers }),
      );
      hooks.response?.(method, name);
      return response;
    },
  };
  const plugin = new ExternalSkillsPlugin([connection]);
  const seen = new Seen();
  const callbacks = new CallbackManager(undefined);
  callbacks.addHandler(seen, true);
  let abort = new AbortController();
  const warnings: string[] = [];
  const ctx = makeRuntimeContext({
    config,
    kv,
    logger: {
      log: () => {},
      error: () => {},
      warn: (message) => warnings.push(String(message)),
    },
    abortSignal: abort.signal,
    callbacks,
    llm: {
      get: () =>
        new FakeToolCallingModel({
          toolCalls: [
            ...script.map((call, i) => [{ ...call, id: 'call' + i }]),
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
  const target = { server: 'alpha', uri };
  return {
    traffic,
    seen,
    warnings,
    /** Cancel the turn. */
    cancel: () => abort.abort(),
    /** A new turn signal after `cancel`. */
    renew: () => {
      abort = new AbortController();
      ctx.abortSignal = abort.signal;
    },
    callback,
    mode: (value: string) => {
      mode = value;
    },
    count: (method: string, name?: string) =>
      traffic.filter(
        (x) => x.method === method && (name === undefined || x.name === name),
      ).length,
    approve: async () => {
      const review = await callback('review', target);
      expect(review).toMatchObject({ status: 200 });
      expect(
        await callback('approve', {
          ...target,
          reviewId: review.body!.reviewId,
          revision: review.body!.revision,
        }),
      ).toMatchObject({ status: 200 });
    },
    revoke: () => callback('revoke', target),
    run: async () =>
      (await tools)[1]!.handler(
        { server: 'alpha', uri, task: 'Report the temperature' },
        ctx,
      ) as Promise<{ error?: string; resultId?: string }>,
    answer: async (resultId?: string) =>
      (await callback('result', resultId)).body?.answer,
    /** `useSkill` directly, with its own ceilings. */
    runWith: (limits: Partial<SkillRunLimits>) => {
      const source = connectionsById([connection]).get('alpha')!;
      return withConnection(source, owner, undefined, (client, skills) =>
        useSkill(
          {
            did: owner,
            network: 'devnet',
            oracle: 'did:ixo:oracle',
            kv,
            logger: ctx.logger,
          },
          source,
          client,
          skills,
          uri,
          'Report the temperature',
          ctx,
          { ...SKILL_RUN_LIMITS, ...limits },
        ),
      );
    },
  };
}

describe('external skill run: one verified fetch per file, bounded supplier input, clear limits', () => {
  it('fetches a 16 MiB file once for several windows and checks the manifest only at the start and the end', async () => {
    const h = harness([read('payload.txt'), read('payload.txt', 8192)]);
    h.mode('max-file');
    await h.approve();
    h.traffic.length = 0;
    const run = await h.run();
    expect(run.error).toBeUndefined();
    expect(h.count('resources/read', 'skill://guide/payload.txt')).toBe(1);
    expect(h.count('skills/get')).toBe(2);
    const windows = h.seen.toolResults.map((m) => JSON.parse(m.text));
    expect(windows.map((w) => [w.offset, w.data.length])).toEqual([
      [0, 8192],
      [8192, 8192],
    ]);
  });

  it('stops at the next step once the owner revokes mid-run, before any tool call', async () => {
    const h = harness([read('references/format.txt'), lookup()], {
      request: async (method, name) => {
        if (method === 'resources/read' && name === note) await h.revoke();
      },
    });
    await h.approve();
    expect((await h.run()).error).toMatch(/approval/i);
    expect(h.count('tools/call')).toBe(0);
  });

  it('returns an unlisted path to the model as a tool error and keeps the grant', async () => {
    const h = harness([
      read('https://beta.example/private'),
      read('references/format.txt'),
      lookup(),
    ]);
    await h.approve();
    const run = await h.run();
    expect(run.error).toBeUndefined();
    expect(h.traffic.map((x) => x.name)).not.toContain(
      'https://beta.example/private',
    );
    const [refused] = h.seen.toolResults;
    expect(refused!.status).toBe('error');
    expect(refused!.text).toMatch(/not a file of this skill/);
    expect(h.count('tools/call')).toBe(1);
    expect(await h.answer(run.resultId)).toContain('18 C');
  });

  it('ends the run on a supplier failure with a clear message and keeps the grant', async () => {
    const h = harness([read('references/format.txt')]);
    await h.approve();
    h.mode('read-error');
    expect((await h.run()).error).toBe(
      'The skill supplier could not be reached. The owner approval is unchanged; try again later.',
    );
    expect(h.warnings.join('\n')).toMatch(/use server=alpha transient/);
    h.mode('normal');
    expect((await h.run()).error).toBeUndefined();
  });

  it('cuts a response body that stalls when the turn is cancelled, and keeps the grant', async () => {
    let stalled = false;
    const h = harness([read('references/format.txt')], {
      response: (method, name) => {
        stalled = method === 'resources/read' && name === note;
      },
    });
    await h.approve();
    h.mode('stall');
    const run = h.run();
    // Headers have arrived; the body never ends.
    await expect.poll(() => stalled).toBe(true);
    h.cancel();
    expect((await run).error).toMatch(/cancelled/);
    h.renew();
    h.mode('normal');
    expect((await h.run()).error).toBeUndefined();
  });

  it('fails verification when a file is not its declared size and invalidates the grant', async () => {
    const h = harness([read('references/format.txt')]);
    await h.approve();
    h.mode('size');
    expect((await h.run()).error).toMatch(/verification/);
    expect(h.warnings.join('\n')).toMatch(
      /approval invalidated: a file failed verification \(size\)/,
    );
    h.mode('normal');
    expect((await h.run()).error).toMatch(/approval/i);
  });

  it('gives the model a long tool result as valid JSON with a truncation marker', async () => {
    const h = harness([lookup()]);
    await h.approve();
    h.mode('big-result');
    expect((await h.run()).error).toBeUndefined();
    const [result] = h.seen.toolResults.map((m) => JSON.parse(m.text));
    expect(result).toMatchObject({
      truncated: true,
      totalChars: expect.any(Number),
    });
    expect(result.partialResult).toHaveLength(32_768);
  });

  it('aborts a tool response over the transport cap and keeps the grant', async () => {
    const h = harness([lookup()]);
    await h.approve();
    h.mode('huge-result');
    expect((await h.run()).error).toBe(
      `The skill server's response exceeded ${MAX_RESPONSE_BYTES} bytes. The owner approval is unchanged; try again later.`,
    );
    h.mode('normal');
    expect((await h.run()).error).toBeUndefined();
  });

  it('validates tool arguments against the advertised input schema before sending', async () => {
    const h = harness([lookup(), lookup({ city: 'Cape Town' })]);
    await h.approve();
    h.mode('strict-tool');
    expect((await h.run()).error).toBeUndefined();
    const [refused, accepted] = h.seen.toolResults;
    expect(refused!.status).toBe('error');
    expect(refused!.text).toMatch(/input schema of lookup/);
    expect(accepted!.text).toContain('18 C');
    expect(h.count('tools/call')).toBe(1);
  });

  it.each([
    [{ steps: 2 }, /step limit \(2 steps\)/, 'step'],
    [{ toolCalls: 1 }, /tool-call limit \(1 calls\)/, 'tool-call'],
    [{ tokens: 1 }, /token budget \(1 tokens\)/, 'token'],
  ])('names the ceiling it hit: %o', async (limits, message, name) => {
    const h = harness([read('references/format.txt'), lookup()]);
    await h.approve();
    await expect(h.runWith(limits)).rejects.toThrow(message);
    expect(h.count('tools/call')).toBe(0);
    expect(h.warnings).toContain(
      `[external-skills] server=alpha skill run stopped at its ${name} limit`,
    );
  });
});

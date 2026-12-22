import { env, runInDurableObject } from 'cloudflare:test';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import type { ChatResult } from '@langchain/core/outputs';
import type { StructuredTool } from '@langchain/core/tools';
import {
  createDelegation,
  generateKeypair,
  serializeDelegation,
} from '@ixo/ucan';
import { FakeToolCallingModel } from 'langchain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createRuntimeCore } from '../core';
import type { DecisionAdapter } from '@ixo/common/ai/decisions';
import { CONTEXT_SECTION_LABELS } from '../core/prompt-composer';
import { makeEnv, makePlugin } from '../core/test-fixtures';
import {
  MODEL_CALL_METADATA_KEY,
  type ModelCallRecord,
  type ModelCallReport,
} from '../llm/model-call';
import type { OraclePlugin } from '../plugin-api/oracle-plugin';
import type { TurnGateResult } from '../plugin-api/turn-gate';
import {
  USER_CONTEXT_SLOTS,
  type UserContextSlot,
} from '../memory/user-context-fetcher';
import {
  bytesOfStream,
  streamOfBytes,
  type FileSnapshot,
  type OwnerCopy,
  type OwnerStore,
} from '../owner-store/types';
import { MemoryPlugin } from '../plugins/memory/memory.plugin';
import { MEMORY_ADD_MCP_NAME } from '../plugins/memory/memory-tools';
import { DoSqliteDatabase } from '../sqlite/database';
import { SessionsStore } from '../sqlite/sessions-store';
import { SqliteSaver } from '../sqlite/sqlite-saver';
import type { SqliteTestDO } from '../sqlite/test-do';
import { TASK_SESSION_PREFIX } from '../tasks/scheduler';
import type { TurnRequest } from './contracts';
import { RunCoordinator } from './run-coordinator';
import type { RunFrame } from './run-buffer';
import { storedRunRequest, type StoredRunRequest } from './run-request';
import {
  channelRequestHash,
  type ChannelTurnInput,
  type ChannelControlInput,
} from '../channels/contract';
import { createUserOracleDO } from './user-oracle-do';

/**
 * The first-turn user-context prefetch through a real `UserOracleDO` turn: a
 * real wa-sqlite working copy, the real run coordinator, agent build and
 * UCAN minting (a real user delegation to the oracle's signing key), a
 * scripted model, and the memory engine behind a stubbed `fetch`. The
 * gateway and the owner store are in-memory fakes; the memory plugin's MCP
 * surface is one stub tool under the upstream `add_memory` name, so a
 * scripted memory write runs through the real tool middlewares.
 */

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- augmenting the ambient `Cloudflare.Env` needs namespace syntax
  namespace Cloudflare {
    interface Env {
      SQLITE_TEST: DurableObjectNamespace<SqliteTestDO>;
    }
  }
}

const USER_DID = 'did:ixo:user-context-user';
const ORACLE_DID = 'did:ixo:entity:testoracle0000000000000001';
/** The oracle's configured domain entity (`ORACLE_ENTITY_DID`). */
const ENTITY_DID = 'did:ixo:entity:5e1fc0de5e1fc0de5e1fc0de5e1fc0de';
// Deterministic BIP39 test vector — never a real account.
const ORACLE_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const ENGINE = 'https://memory-engine.example';
const ENGINE_DID = 'did:web:memory-engine.example';
const ROOM = '!oracle-room:example.org';
const GROUP_ROOM = '!group-room:example.org';
const BATCH_PATH = '/search-enhanced-batch';
const CONTEXT_HEADING = '## What you know about the user';
const PROGRESS_STEP = 'Recalling your memories…';

const FAVOURITE_SEA = 'The user’s favourite sea is the Aegean.';
const WORKS_AT = 'The user works at a marine research institute.';
const LEARNING = 'The user is learning to sail.';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The `[user-context] first contact` warn lines logged for `sessionId`. */
const firstContacts = (warnCalls: unknown[][], sessionId: string): string[] =>
  warnCalls
    .map(([line]) => line)
    .filter(
      (line): line is string =>
        typeof line === 'string' &&
        line.startsWith(
          `[user-context] first contact room=${ROOM} session=${sessionId} `,
        ),
    );

// ── The memory engine ───────────────────────────────────────────────────────

interface EngineRequest {
  pathname: string;
  authorization: string | null;
  authType: string | null;
  /** `x-oracle-entity-did`: the domain entity every memory space is keyed by. */
  entityDid: string | null;
  roomId: string | null;
  queries: number;
  /** The batch queries' `oracle_dids`, one list per query (batch only). */
  oracleDids: unknown[];
}

type EngineMode =
  | { kind: 'answer'; delayMs?: number }
  | { kind: 'status'; status: number }
  /** Hold every batch until `release()`. */
  | { kind: 'hang' };

/** Six `/search-enhanced` answers in query order, one fact per given slot. */
function batchResults(facts: Partial<Record<UserContextSlot, string>>) {
  return USER_CONTEXT_SLOTS.map((slot) => {
    const fact = facts[slot];
    return {
      total_results: {
        facts: fact ? 1 : 0,
        entities: 0,
        episodes: 0,
        communities: 0,
      },
      facts: fact
        ? [
            {
              uuid: `${slot}-fact`,
              name: 'FACT',
              fact,
              created_at: '2026-10-01T00:00:00Z',
            },
          ]
        : [],
      entities: [],
      episodes: [],
      communities: [],
    };
  });
}

class FakeEngine {
  readonly requests: EngineRequest[] = [];
  /** The message contents of each accepted session-history upload (`POST /messages`). */
  readonly uploads: string[][] = [];
  /** The message `uuid`s of each accepted upload. */
  readonly uploadIds: string[][] = [];
  /** Uploads refused for holding more than `maxMessages` (the engine's rule). */
  refusedUploads = 0;
  /** The engine's per-request message limit (`MAX_MESSAGES_PER_REQUEST`). */
  maxMessages = 50;
  mode: EngineMode = { kind: 'answer' };
  facts: Partial<Record<UserContextSlot, string>> = {
    identity: FAVOURITE_SEA,
    work: WORKS_AT,
  };
  private held: Array<() => void> = [];

  get batches(): EngineRequest[] {
    return this.requests.filter((r) => r.pathname === BATCH_PATH);
  }

  /** Answer every held batch with the facts set now. */
  release(): void {
    for (const answer of this.held.splice(0)) answer();
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    let queries = 0;
    let oracleDids: unknown[] = [];
    if (url.pathname === BATCH_PATH) {
      const body: unknown = await request.json();
      const list: unknown =
        typeof body === 'object' && body !== null
          ? Reflect.get(body, 'queries')
          : undefined;
      queries = Array.isArray(list) ? list.length : -1;
      if (Array.isArray(list)) {
        oracleDids = list.map((q: unknown) =>
          typeof q === 'object' && q !== null
            ? Reflect.get(q, 'oracle_dids')
            : undefined,
        );
      }
    }
    let tooMany = false;
    if (url.pathname === '/messages') {
      const body: unknown = await request.json();
      const list: unknown =
        typeof body === 'object' && body !== null
          ? Reflect.get(body, 'messages')
          : undefined;
      const field = (m: unknown, key: string): string =>
        String(typeof m === 'object' && m !== null ? Reflect.get(m, key) : m);
      if (Array.isArray(list) && list.length > this.maxMessages) {
        tooMany = true;
        this.refusedUploads += 1;
      } else {
        this.uploads.push(
          Array.isArray(list) ? list.map((m) => field(m, 'content')) : [],
        );
        this.uploadIds.push(
          Array.isArray(list) ? list.map((m) => field(m, 'uuid')) : [],
        );
      }
    }
    this.requests.push({
      pathname: url.pathname,
      authorization: request.headers.get('authorization'),
      authType: request.headers.get('x-auth-type'),
      entityDid: request.headers.get('x-oracle-entity-did'),
      roomId: request.headers.get('x-room-id'),
      queries,
      oracleDids,
    });
    if (url.pathname === '/.well-known/did.json')
      return Response.json({ id: ENGINE_DID });
    // Session-history upload (the history indexer), refused whole above the
    // engine's per-request limit as the memory engine does.
    if (url.pathname === '/messages')
      return tooMany
        ? Response.json(
            {
              detail: `messages: Array must contain at most ${this.maxMessages} element(s)`,
              code: 'MESSAGES_INVALID',
              retryable: false,
            },
            { status: 422 },
          )
        : Response.json(
            { message: 'Messages added to processing queue', success: true },
            { status: 202 },
          );
    if (url.pathname !== BATCH_PATH)
      return new Response('not stubbed', { status: 404 });
    const mode = this.mode;
    if (mode.kind === 'status')
      return new Response('engine failure', { status: mode.status });
    if (mode.kind === 'hang')
      await new Promise<void>((resolve) => this.held.push(resolve));
    else if (mode.delayMs) await sleep(mode.delayMs);
    return Response.json({ results: batchResults(this.facts) });
  }
}

function stubEngine(engine: FakeEngine): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.url.startsWith(ENGINE)) return engine.handle(request);
      return new Response('not stubbed', { status: 404 });
    }),
  );
}

// ── A scripted model that records the system prompt of each call ────────────

/** A message's text, whether a string or text blocks (the cached system prompt). */
function textOf(content: BaseMessage['content']): string {
  if (typeof content === 'string') return content;
  return content
    .map((block) =>
      block.type === 'text' && typeof block.text === 'string' ? block.text : '',
    )
    .join('');
}

/** A tool call the model makes on its next agent call. */
interface ScriptedCall {
  name: string;
  args: Record<string, unknown>;
}

class RecordingModel extends FakeToolCallingModel {
  constructor(
    readonly calls: Array<{ system: string; agent: boolean }> = [],
    /** Tool calls for the next agent calls, one per call, in order. */
    readonly script: ScriptedCall[] = [],
    private readonly boundTools: string[] = [],
  ) {
    super({});
  }

  override bindTools(tools: StructuredTool[]): RecordingModel {
    return new RecordingModel(
      this.calls,
      this.script,
      tools.map((t) => t.name),
    );
  }

  override async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    const system = messages.find((m) => m.type === 'system');
    const agent = this.boundTools.length > 0;
    this.calls.push({ system: system ? textOf(system.content) : '', agent });
    const next = agent ? this.script.shift() : undefined;
    const message = next
      ? new AIMessage({
          content: '',
          tool_calls: [
            {
              id: `call-${this.calls.length}`,
              name: next.name,
              args: next.args,
              type: 'tool_call',
            },
          ],
        })
      : new AIMessage({ content: 'Done.' });
    return { generations: [{ text: next ? '' : 'Done.', message }] };
  }
}

/** The small model that writes the next-prompt suggestion. */
class SuggestingModel extends FakeToolCallingModel {
  constructor(readonly write: (prompt: string) => string | Promise<string>) {
    super({});
  }

  override async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    const text = await this.write(
      messages.map((message) => textOf(message.content)).join('\n'),
    );
    const kept: ModelCallRecord = {
      role: 'routing',
      paidBy: 'platform',
      requestedModel: 'openai/gpt-oss-120b',
      fallback: false,
      modelFallback: false,
      providerFallback: false,
      durationMs: 1,
      ok: true,
    };
    const message = new AIMessage({
      content: text,
      response_metadata: { [MODEL_CALL_METADATA_KEY]: kept },
    });
    return { generations: [{ text, message }] };
  }
}

// ── The user object ─────────────────────────────────────────────────────────

function fakeOwnerStore(): OwnerStore {
  let file: Uint8Array | null = null;
  let etag = 'etag-0';
  return {
    kind: 'vfs',
    load: async (): Promise<OwnerCopy | null> =>
      file ? { stream: streamOfBytes(file), etag } : null,
    head: async () => (file ? { etag } : null),
    save: async (snapshot: FileSnapshot) => {
      file = await bytesOfStream(snapshot.open());
      etag = `etag-${Date.now()}`;
      return { etag, bytes: file.byteLength };
    },
    remove: async () => {
      file = null;
    },
  };
}

function fakeGateway() {
  return {
    ensureStarted: async () => ({}),
    getOracleSigningMnemonic: async () => null,
    getOracleSecretsKey: async () => null,
    resolveUserRoom: async () => ({ roomId: ROOM }),
    getRoomStateEvent: async (_roomId: string, type: string) =>
      type === 'm.room.encryption'
        ? JSON.stringify({ algorithm: 'm.megolm.v1.aes-sha2' })
        : null,
    sendText: async (
      _roomId: string,
      _text: string,
      options?: { txnId?: string },
    ) => `$${options?.txnId ?? 'event'}`,
    sendEvent: async () => '$event',
  };
}

/** The alarm stays in memory: the host test object has no alarm handler. */
function storageWithMemoryAlarm(storage: DurableObjectStorage) {
  let alarm: number | null = null;
  const alarms = {
    getAlarm: async (): Promise<number | null> => alarm,
    setAlarm: async (at: number | Date): Promise<void> => {
      alarm = typeof at === 'number' ? at : at.getTime();
    },
    deleteAlarm: async (): Promise<void> => {
      alarm = null;
    },
  };
  return new Proxy(storage, {
    get(target, property) {
      if (property in alarms) return Reflect.get(alarms, property);
      const value: unknown = Reflect.get(target, property);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** A real serialized delegation from the user to the oracle, granting `grant`. */
async function delegationTo(
  grant: 'memory' | 'sandbox' = 'memory',
): Promise<string> {
  const user = await generateKeypair();
  return serializeDelegation(
    await createDelegation({
      issuer: user.signer,
      audience: ORACLE_DID,
      capabilities: [
        grant === 'memory'
          ? { can: 'memory/*', with: 'ixo:memory' }
          : { can: 'sandbox/*', with: 'ixo:sandbox' },
      ],
      expiration: Math.floor(Date.now() / 1000) + 3600,
    }),
  );
}

interface ObjectOptions {
  /** Extra env (the `USER_CONTEXT_*` knobs). */
  env?: Record<string, unknown>;
  delegation?: string;
  decisionAdapter?: DecisionAdapter;
  /** Plugins next to the memory plugin. */
  plugins?: OraclePlugin[];
  /**
   * Boot without `ORACLE_ENTITY_DID`. The memory plugin refuses that at
   * boot, so a stand-in plugin declares the engine URLs instead — the case
   * the prefetch, the history indexer and the memory debug route guard
   * themselves against.
   */
  withoutEntity?: boolean;
}

async function userObject(
  state: DurableObjectState,
  engine: FakeEngine,
  opts: ObjectOptions,
) {
  const objectEnv = {
    ORACLE_DID,
    ORACLE_ENTITY_DID: ENTITY_DID,
    ORACLE_SIGNING_MNEMONIC: ORACLE_MNEMONIC,
    MEMORY_ENGINE_URL: ENGINE,
    MEMORY_MCP_URL: `${ENGINE}/mcp`,
    // A finished channel run indexes at once unless a test sets a quiet
    // period: `drain` waits for every pending timer.
    CHANNEL_HISTORY_INDEX_DEBOUNCE_MS: 0,
    ...opts.env,
  };
  const coreEnv = makeEnv(objectEnv);
  if (opts.withoutEntity) delete coreEnv.ORACLE_ENTITY_DID;
  let memoryWrites = 0;
  const core = createRuntimeCore({
    config: { name: 'Test' },
    env: coreEnv,
    decisionAdapter: opts.decisionAdapter,
    // The memory plugin declares MEMORY_ENGINE_URL; its MCP surface is one
    // stub write tool under the upstream name.
    plugins: opts.withoutEntity
      ? [
          makePlugin({
            name: 'memory-engine-client',
            configSchema: z.object({
              MEMORY_ENGINE_URL: z.string().url(),
              MEMORY_MCP_URL: z.string().url(),
            }),
          }),
        ]
      : [
          new MemoryPlugin({
            mcpFactory: () => async () => [
              {
                name: MEMORY_ADD_MCP_NAME,
                description: 'Store a memory about the user.',
                schema: z.object({ content: z.string() }),
                invoke: async () => {
                  memoryWrites += 1;
                  return 'Memory stored.';
                },
              },
            ],
          }),
          ...(opts.plugins ?? []),
        ],
  });
  const background: Promise<unknown>[] = [];
  const ctx = {
    id: state.id,
    storage: storageWithMemoryAlarm(state.storage),
    getWebSockets: () => [],
    waitUntil: (work: Promise<unknown>) => {
      background.push(work);
    },
    abort: (reason?: string) => state.abort(reason),
  };
  const Oracle = createUserOracleDO({ core: () => core });
  const host: object = Reflect.construct(Oracle, [
    state,
    makeEnv({ ...objectEnv, BLOCKSYNC_GRAPHQL_URL: '' }),
  ]);
  const gateway = fakeGateway();
  Object.defineProperty(host, 'ctx', { value: ctx });
  Object.defineProperty(host, 'gateway', { get: () => gateway });
  const ownerStore = fakeOwnerStore();
  Object.assign(host, { createOwnerStore: async () => ownerStore });

  const call = async (name: string, ...args: unknown[]): Promise<unknown> => {
    const method: unknown = Reflect.get(host, name);
    if (typeof method !== 'function')
      throw new Error(`Missing host method ${name}`);
    return Reflect.apply(method, host, args);
  };
  const field = (name: string): unknown => Reflect.get(host, name);

  const delegation = opts.delegation ?? (await delegationTo());
  const identity = { userDid: USER_DID, ucanDelegation: delegation };
  await call('ready', identity);
  // Offline model lookups, no capability router, the scripted model.
  Reflect.set(host, 'contextWindows', {
    resolve: async (model: string) => ({
      model,
      tokens: 100_000,
      origin: 'default',
    }),
    learnFromError: () => undefined,
  });
  Reflect.set(host, 'capabilityRouter', undefined);
  const model = new RecordingModel();
  const ambient = field('ambient');
  if (typeof ambient !== 'object' || ambient === null)
    throw new Error('not booted');
  Reflect.set(host, 'ambient', { ...ambient, llm: { get: () => model } });

  const sessions = (): SessionsStore => {
    const value = field('sessions');
    if (!(value instanceof SessionsStore)) throw new Error('not booted');
    return value;
  };
  const saver = (): SqliteSaver => {
    const value = field('saver');
    if (!(value instanceof SqliteSaver)) throw new Error('not booted');
    return value;
  };
  const db = (): DoSqliteDatabase => {
    const value = field('db');
    if (!(value instanceof DoSqliteDatabase)) throw new Error('not booted');
    return value;
  };

  /** Settle every background job (gathers, indexing) handed to `waitUntil`. */
  const drain = async (): Promise<void> => {
    while (background.length > 0)
      await Promise.allSettled(background.splice(0));
  };

  /**
   * One turn (a Portal turn unless `options` say otherwise), run as a
   * durable run to its end. Background work is NOT awaited: a refresh may
   * still be running when this returns.
   */
  const turn = async (
    sessionId: string,
    requestId: string,
    options: {
      /** A Matrix turn in `roomKind`'s room (`ROOM`, or `GROUP_ROOM` for a group). */
      matrix?: 'direct' | 'group';
      channel?: boolean;
      executionProfile?: TurnRequest['executionProfile'];
      /** Abort the run this long after it starts; the agent may never run. */
      abortAfterMs?: number;
    } = {},
  ) => {
    const roomId = options.matrix === 'group' ? GROUP_ROOM : ROOM;
    if (!(await sessions().getSession(sessionId)))
      await sessions().createSession({
        sessionId,
        roomId,
        oracleName: 'Test',
        oracleDid: ORACLE_DID,
        oracleEntityDid: 'did:ixo:entity:oracle1',
      });
    const runs = field('runs');
    if (!(runs instanceof RunCoordinator)) throw new Error('not booted');
    const client = options.channel
      ? 'channel'
      : options.matrix
        ? 'matrix'
        : 'portal';
    const request: TurnRequest = {
      identity: { ...identity, timezone: 'UTC' },
      sessionId,
      message: 'What do you know about me?',
      client,
      requestId,
      ...(options.matrix ? { roomId, roomKind: options.matrix } : {}),
      ...(options.channel
        ? {
            channel: {
              provider: 'whatsapp',
              bindingId: 'chb_context',
              remoteMessageRef: `hmac:${'a'.repeat(64)}`,
            },
          }
        : {}),
      ...(options.executionProfile
        ? { executionProfile: options.executionProfile }
        : {}),
    };
    const stored: StoredRunRequest = {
      ...storedRunRequest(request, { stream: true }),
      disposition: { kind: 'agent' },
    };
    const frames: RunFrame[] = [];
    const callsBefore = model.calls.length;
    const startedAt = Date.now();
    const { live } = await runs.begin({
      runId: `run-${requestId}`,
      sessionId,
      requestId,
      client,
      request: JSON.stringify(stored),
      multitask: 'interrupt',
    });
    live.buffer.subscribe((frame) => frames.push(frame));
    const abortTimer =
      options.abortAfterMs !== undefined
        ? setTimeout(() => live.abort.abort(), options.abortAfterMs)
        : undefined;
    const outcome = await live.done;
    clearTimeout(abortTimer);
    const elapsedMs = Date.now() - startedAt;
    const turnCalls = model.calls.slice(callsBefore);
    // A supplied-context turn binds no tools: its first call is the agent's.
    const agentCall = options.executionProfile
      ? turnCalls[0]
      : turnCalls.find((c) => c.agent);
    if (
      !agentCall &&
      options.abortAfterMs === undefined &&
      outcome.status !== 'aborted'
    )
      throw new Error('the agent was never called');
    const steps = frames
      .filter((f) => f.event === 'router.update')
      .map((f) =>
        typeof f.data === 'object' && f.data !== null
          ? Reflect.get(f.data, 'step')
          : undefined,
      );
    return { outcome, elapsedMs, system: agentCall?.system ?? '', steps };
  };

  /** The `userContext` channel of the session's latest checkpoint. */
  const checkpointedContext = async (sessionId: string): Promise<unknown> => {
    const tuple = await saver().getTupleWithoutMessages({
      configurable: { thread_id: sessionId },
    });
    return tuple?.checkpoint.channel_values.userContext;
  };

  /** `GET /debug/context` → `userContext`, as the route returns it. */
  const status = async (
    sessionId?: string,
  ): Promise<Record<string, unknown>> => {
    const result = await call(
      'contextStatus',
      { userDid: USER_DID },
      undefined,
      undefined,
      sessionId,
    );
    if (typeof result !== 'object' || result === null)
      throw new Error('no context status');
    const userContext: unknown = JSON.parse(
      JSON.stringify(Reflect.get(result, 'userContext')),
    );
    if (typeof userContext !== 'object' || userContext === null)
      throw new Error('no userContext in the context status');
    return Object.fromEntries(Object.entries(userContext));
  };

  return {
    engine,
    turn,
    /** Answer the next-prompt calls with `write`; every other role keeps `model`. */
    suggestWith(write: (prompt: string) => string | Promise<string>) {
      Reflect.set(host, 'ambient', {
        ...ambient,
        llm: {
          get: (role: string) =>
            role === 'routing' ? new SuggestingModel(write) : model,
        },
      });
    },
    /** The gateway stub: a test replaces a method to make a lookup fail. */
    gateway,
    /** Forget the main room, as an instance that just woke up has. */
    forgetRoom: () => Reflect.set(host, 'mainRoomId', null),
    nextPrompt: (sessionId: string) => call('nextPrompt', identity, sessionId),
    openingNextPrompt: (language?: string) =>
      call('openingNextPrompt', identity, language),
    titleSession: (sessionId: string, title: string) =>
      sessions().setTitle(sessionId, title),
    deleteSession: (sessionId: string) =>
      call('deleteSession', identity, sessionId),
    async channelTurn(
      message: string,
      requestId: string,
      extra: Partial<Pick<ChannelTurnInput, 'sessionId' | 'replyTo'>> = {},
    ) {
      const input: ChannelTurnInput = {
        provider: 'whatsapp',
        bindingId: 'chb_context',
        bindingRevision: 1,
        requestId,
        remoteMessageRef: `hmac:${'a'.repeat(64)}`,
        message,
        context: { kind: 'companion' },
        ...extra,
      };
      const identity = {
        userDid: USER_DID,
        channel: {
          callerDid: 'did:web:channel.test',
          provider: input.provider,
          bindingId: input.bindingId,
          bindingRevision: 1,
        },
      };
      const hash = await channelRequestHash(JSON.stringify(input));
      const parse = z.object({
        ok: z.literal(true),
        result: z.object({
          sessionId: z.string(),
          runId: z.string(),
          status: z.string(),
          text: z.string().optional(),
        }),
      });
      parse.parse(await call('channelTurn', identity, input, hash));
      await drain();
      return parse.parse(await call('channelTurn', identity, input, hash))
        .result;
    },
    async transcriptText(sessionId: string) {
      const tuple = await saver().getTuple({
        configurable: { thread_id: sessionId },
      });
      const messages: unknown = tuple?.checkpoint.channel_values.messages;
      return Array.isArray(messages)
        ? messages
            .map((message) => textOf(Reflect.get(message, 'content')))
            .join('\n')
        : '';
    },
    async cancel(requestId: string): Promise<void> {
      const control: ChannelControlInput = {
        provider: 'whatsapp',
        bindingId: 'chb_context',
        bindingRevision: 1,
        requestId: `stop:${requestId}`,
        cancelRequestIds: [requestId],
        command: { kind: 'stop' },
      };
      const outcome = await call(
        'channelControl',
        {
          userDid: USER_DID,
          channel: {
            callerDid: 'did:web:channel.test',
            provider: 'whatsapp',
            bindingId: 'chb_context',
            bindingRevision: 1,
          },
        },
        control,
        await channelRequestHash(JSON.stringify(control)),
      );
      expect(outcome).toMatchObject({ ok: true });
    },
    drain,
    status,
    checkpointedContext,
    model,
    memoryWrites: () => memoryWrites,
    /** `GET /debug/memory-schema` for the user. */
    memorySchema: () => call('debugMemorySchema', USER_DID),
    /** Hand the session's transcript to the history indexer. */
    indexHistory: (sessionId: string) =>
      call('scheduleHistoryIndexing', sessionId),
    /** One housekeeping alarm, as Cloudflare delivers it. */
    alarm: () => call('alarm'),
    /** The session's history-indexing watermark (`last_processed_count`). */
    processedCount: async (sessionId: string) =>
      (await sessions().getSession(sessionId))?.lastProcessedCount ?? 0,
    /** The session's transcript length, as the indexer counts it. */
    historyLength: async (sessionId: string) => {
      const read: unknown = await call('historyMessages', sessionId);
      return Array.isArray(read) ? read.length : -1;
    },
    /** Let a supplied-context profile through (no persisted task needed). */
    allowSuppliedContext: () =>
      Reflect.set(host, 'taskScheduler', {
        assertTurnProfile: async () => undefined,
        isRestrictedSession: async () => true,
      }),
    async close(): Promise<void> {
      engine.release();
      await drain();
      await db().close();
    },
  };
}

type UserObject = Awaited<ReturnType<typeof userObject>>;

async function withObject(
  name: string,
  opts: ObjectOptions,
  body: (o: UserObject) => Promise<void>,
  engine = new FakeEngine(),
): Promise<void> {
  stubEngine(engine);
  const stub = env.SQLITE_TEST.get(env.SQLITE_TEST.idFromName(name));
  await runInDurableObject(stub, async (_instance, state) => {
    const o = await userObject(state, engine, opts);
    try {
      await body(o);
    } finally {
      await o.close();
    }
  });
}

const factLine = (fact: string) => `- ${fact}`;
const label = (slot: UserContextSlot) => `**${CONTEXT_SECTION_LABELS[slot]}**`;

// ── Tests ───────────────────────────────────────────────────────────────────

describe('user-context prefetch in a user-object turn', () => {
  it('waits on a first turn and puts what the engine knows in the prompt and the checkpoint', async () => {
    await withObject('user-context-first-turn', {}, async (o) => {
      const warn = vi.spyOn(console, 'warn');
      const first = await o.turn('s1', 'r1');
      expect(first.outcome.status).toBe('finished');
      const [contact, ...more] = firstContacts(warn.mock.calls, 's1');
      expect(more).toEqual([]);
      expect(contact).toMatch(/ outcome=fresh waited=\d+ms$/);

      // One batch, authenticated with a UCAN minted from the delegation.
      expect(o.engine.batches).toHaveLength(1);
      const [batch] = o.engine.batches;
      expect(batch?.queries).toBe(USER_CONTEXT_SLOTS.length);
      expect(batch?.authType).toBe('ucan');
      expect(batch?.roomId).toBe(ROOM);
      expect(batch?.authorization).toMatch(/^Bearer \S{100,}$/);
      // Keyed by the configured entity, never the agent DID.
      expect(batch?.entityDid).toBe(ENTITY_DID);
      expect(batch?.oracleDids).toEqual(
        USER_CONTEXT_SLOTS.map(() => [ENTITY_DID]),
      );

      expect(first.system).toContain(CONTEXT_HEADING);
      expect(first.system).toContain(
        `${label('identity')}\n_Facts:_\n${factLine(FAVOURITE_SEA)}`,
      );
      expect(first.system).toContain(
        `${label('work')}\n_Facts:_\n${factLine(WORKS_AT)}`,
      );
      // A fast engine never shows the progress step.
      expect(first.steps).not.toContain(PROGRESS_STEP);

      // Every slot is checkpointed; the empty ones as empty sections.
      expect(await o.checkpointedContext('s1')).toEqual({
        identity: {
          facts: [{ fact: FAVOURITE_SEA }],
          total_results: { facts: 1, entities: 0, episodes: 0, communities: 0 },
        },
        work: {
          facts: [{ fact: WORKS_AT }],
          total_results: { facts: 1, entities: 0, episodes: 0, communities: 0 },
        },
        goals: {},
        interests: {},
        relationships: {},
        recent: {},
      });

      const status = await o.status('s1');
      expect(status).toMatchObject({
        enabled: true,
        room: ROOM,
        cached: true,
        inFlight: false,
        lastOutcome: 'fresh',
      });
      expect(status.lastSlots).toEqual({
        identity: 'f1/e0/p0/c0',
        work: 'f1/e0/p0/c0',
        goals: 'f0/e0/p0/c0',
        interests: 'f0/e0/p0/c0',
        relationships: 'f0/e0/p0/c0',
        recent: 'f0/e0/p0/c0',
      });
      expect(status.lastMs).toEqual(expect.any(Number));
      expect(Date.parse(String(status.lastAt))).not.toBeNaN();
      // Without a session: the user's room, the same cache.
      expect(await o.status()).toMatchObject({ room: ROOM, cached: true });
    });
  });

  it('keeps a thread on its first-contact context: later turns never wait or adopt, the refresh serves the next session', async () => {
    await withObject(
      'user-context-later-turns',
      { env: { USER_CONTEXT_CACHE_TTL_MS: 1000 } },
      async (o) => {
        const warn = vi.spyOn(console, 'warn');
        await o.turn('s1', 'r1');
        expect(o.engine.batches).toHaveLength(1);
        const firstContext = await o.checkpointedContext('s1');
        await o.drain();
        await sleep(1100); // the room's cached answer expires

        // The engine now hangs: the turn must not wait on it.
        o.engine.mode = { kind: 'hang' };
        const second = await o.turn('s1', 'r2');
        expect(second.outcome.status).toBe('finished');
        expect(second.system).toContain(factLine(FAVOURITE_SEA));
        expect(second.steps).not.toContain(PROGRESS_STEP);
        // One background refresh. The turn does not wait for it, so its
        // request may reach the engine after the turn has returned.
        await vi.waitFor(() => expect(o.engine.batches).toHaveLength(2));
        expect(await o.status('s1')).toMatchObject({
          cached: false,
          inFlight: true,
        });

        // A turn while the refresh runs joins it instead of asking again.
        const third = await o.turn('s1', 'r3');
        expect(third.system).toContain(factLine(FAVOURITE_SEA));
        expect(o.engine.batches).toHaveLength(2);

        // The engine answers: the user changed jobs and forgot the sea.
        o.engine.facts = { goals: LEARNING };
        o.engine.release();
        await o.drain();
        expect(await o.status('s1')).toMatchObject({
          cached: true,
          inFlight: false,
          lastOutcome: 'fresh',
        });

        // The thread keeps the context it got on first contact: no request
        // (the cache is fresh), no newer answer in the prompt or checkpoint.
        const fourth = await o.turn('s1', 'r4');
        expect(o.engine.batches).toHaveLength(2);
        expect(fourth.system).toContain(factLine(FAVOURITE_SEA));
        expect(fourth.system).not.toContain(LEARNING);
        expect(await o.checkpointedContext('s1')).toEqual(firstContext);
        // Four turns, one first contact: later turns log no such line.
        const [contact, ...more] = firstContacts(warn.mock.calls, 's1');
        expect(more).toEqual([]);
        expect(contact).toMatch(/ outcome=fresh waited=\d+ms$/);

        // The next session's first turn starts from the refreshed answer.
        const next = await o.turn('s2', 'r5');
        expect(o.engine.batches).toHaveLength(2);
        expect(next.system).toContain(
          `${label('goals')}\n_Facts:_\n${factLine(LEARNING)}`,
        );
        expect(next.system).not.toContain(FAVOURITE_SEA);
        expect(next.system).not.toContain(WORKS_AT);
        expect(await o.status('s2')).toMatchObject({ lastOutcome: 'cached' });
        expect(firstContacts(warn.mock.calls, 's2')).toEqual([
          expect.stringMatching(/ outcome=cached waited=\d+ms$/),
        ]);
        expect(firstContacts(warn.mock.calls, 's1')).toHaveLength(1);
        expect(await o.checkpointedContext('s2')).toMatchObject({
          identity: {},
          work: {},
          goals: { facts: [{ fact: LEARNING }] },
        });
      },
    );
  });

  it('goes ahead at the cap on a slow first turn and serves the late answer from the cache next time', async () => {
    const engine = new FakeEngine();
    engine.mode = { kind: 'answer', delayMs: 5000 };
    await withObject(
      'user-context-slow-engine',
      { env: { USER_CONTEXT_PREFETCH_CAP_MS: 800 } },
      async (o) => {
        const warn = vi.spyOn(console, 'warn');
        const first = await o.turn('s1', 'r1');
        expect(first.outcome.status).toBe('finished');
        expect(first.elapsedMs).toBeGreaterThanOrEqual(800);
        expect(first.elapsedMs).toBeLessThan(5000);
        const [contact, ...more] = firstContacts(warn.mock.calls, 's1');
        expect(more).toEqual([]);
        const waited = Number(
          /^.* outcome=timeout waited=(\d+)ms$/.exec(contact ?? '')?.[1],
        );
        expect(waited).toBeGreaterThanOrEqual(800);
        expect(waited).toBeLessThan(5000);
        expect(first.system).not.toContain(CONTEXT_HEADING);
        // Waiting past the grace is reported to the Portal.
        expect(first.steps).toContain(PROGRESS_STEP);
        expect(await o.status('s1')).toMatchObject({
          lastOutcome: 'timeout',
          inFlight: true,
        });

        await o.drain(); // the late answer lands in the cache
        expect(await o.status('s1')).toMatchObject({
          cached: true,
          lastOutcome: 'fresh',
        });

        // A new session's first turn: served from the cache, no request.
        const next = await o.turn('s2', 'r2');
        expect(o.engine.batches).toHaveLength(1);
        expect(next.system).toContain(factLine(FAVOURITE_SEA));
        expect(next.steps).not.toContain(PROGRESS_STEP);
        expect(await o.status('s2')).toMatchObject({ lastOutcome: 'cached' });
        expect(firstContacts(warn.mock.calls, 's2')).toEqual([
          expect.stringMatching(/ outcome=cached waited=\d+ms$/),
        ]);
        expect(firstContacts(warn.mock.calls, 's1')).toHaveLength(1);
      },
      engine,
    );
  });

  it('runs a turn without the block when the engine fails, and does not ask again within the failure window', async () => {
    const engine = new FakeEngine();
    engine.mode = { kind: 'status', status: 500 };
    await withObject(
      'user-context-engine-failure',
      {},
      async (o) => {
        const first = await o.turn('s1', 'r1');
        expect(first.outcome.status).toBe('finished');
        expect(first.system).not.toContain(CONTEXT_HEADING);
        expect(o.engine.batches).toHaveLength(1);
        expect(await o.status('s1')).toMatchObject({
          cached: false,
          lastOutcome: 'failed',
        });
        // Nothing was checkpointed: the next turn is still a first contact.
        expect(await o.checkpointedContext('s1')).toBeUndefined();

        await o.drain();
        const second = await o.turn('s1', 'r2');
        expect(second.outcome.status).toBe('finished');
        expect(o.engine.batches).toHaveLength(1);
        expect(await o.status('s1')).toMatchObject({
          lastOutcome: 'skipped',
          lastReason: 'recently-failed',
        });
      },
      engine,
    );
  });

  it('asks nothing without a memory grant in the delegation', async () => {
    const delegation = await delegationTo('sandbox');
    await withObject('user-context-no-grant', { delegation }, async (o) => {
      const warn = vi.spyOn(console, 'warn');
      const first = await o.turn('s1', 'r1');
      expect(first.outcome.status).toBe('finished');
      // Neither the batch nor the did.json look-up that would precede it.
      expect(o.engine.requests).toEqual([]);
      expect(first.system).not.toContain(CONTEXT_HEADING);
      // Skipped before any request, but still one first-contact line.
      expect(firstContacts(warn.mock.calls, 's1')).toHaveLength(1);
      expect(firstContacts(warn.mock.calls, 's1')[0]).toMatch(
        / outcome=skipped reason=no-memory-grant waited=0ms$/,
      );
      const status = await o.status('s1');
      expect(status).toMatchObject({ enabled: true, cached: false });
      expect(status.lastOutcome).toBeUndefined();
    });
  });

  it('asks nothing when USER_CONTEXT_PREFETCH is off', async () => {
    await withObject(
      'user-context-off',
      { env: { USER_CONTEXT_PREFETCH: 'off' } },
      async (o) => {
        const first = await o.turn('s1', 'r1');
        expect(first.outcome.status).toBe('finished');
        expect(o.engine.batches).toEqual([]);
        expect(first.system).not.toContain(CONTEXT_HEADING);
        expect(await o.status('s1')).toMatchObject({
          enabled: false,
          cached: false,
        });
      },
    );
  });

  it('asks nothing for a task-run session', async () => {
    await withObject('user-context-task-session', {}, async (o) => {
      const sessionId = `${TASK_SESSION_PREFIX}task_prefetch_0000001`;
      const first = await o.turn(sessionId, 'r1');
      expect(first.outcome.status).toBe('finished');
      expect(o.engine.batches).toEqual([]);
      expect(first.system).not.toContain(CONTEXT_HEADING);
    });
  });

  it('asks nothing for a supplied-context turn and renders no block', async () => {
    await withObject('user-context-supplied', {}, async (o) => {
      o.allowSuppliedContext();
      const first = await o.turn('s-supplied', 'r1', {
        executionProfile: 'supplied-context-markdown',
      });
      expect(first.outcome.status).toBe('finished');
      expect(o.engine.requests).toEqual([]);
      expect(first.system).toContain('Produce a Markdown deliverable');
      expect(first.system).not.toContain(CONTEXT_HEADING);
    });
  });

  it('asks nothing in a Matrix group room: the reply is posted to every member', async () => {
    await withObject('user-context-group-room', {}, async (o) => {
      const warn = vi.spyOn(console, 'warn');
      const first = await o.turn('s-group', 'r1', { matrix: 'group' });
      expect(first.outcome.status).toBe('finished');
      expect(o.engine.batches).toEqual([]);
      expect(first.system).not.toContain(CONTEXT_HEADING);
      // The skipped first contact still prints the one first-contact line
      // (`firstContacts` keys on the direct room, so filter by hand here).
      expect(
        warn.mock.calls
          .map(([line]) => line)
          .filter(
            (line): line is string =>
              typeof line === 'string' &&
              line.startsWith('[user-context] first contact '),
          ),
      ).toEqual([
        `[user-context] first contact room=${GROUP_ROOM} session=s-group outcome=skipped reason=group-room waited=0ms`,
      ]);
      expect(await o.status('s-group')).toMatchObject({
        room: GROUP_ROOM,
        cached: false,
      });
    });
  });

  it('prefetches for a Matrix direct turn without the Portal progress step', async () => {
    const engine = new FakeEngine();
    engine.mode = { kind: 'answer', delayMs: 1500 };
    await withObject(
      'user-context-matrix-direct',
      { env: { USER_CONTEXT_PREFETCH_CAP_MS: 1000 } },
      async (o) => {
        const first = await o.turn('s-direct', 'r1', { matrix: 'direct' });
        expect(first.outcome.status).toBe('finished');
        expect(o.engine.batches).toHaveLength(1);
        // It waited past the grace, but only the Portal gets the step.
        expect(first.elapsedMs).toBeGreaterThanOrEqual(1000);
        expect(first.steps).not.toContain(PROGRESS_STEP);
        expect(await o.status('s-direct')).toMatchObject({
          lastOutcome: 'timeout',
        });
      },
      engine,
    );
  });

  it('stops waiting as soon as the turn is aborted', async () => {
    const engine = new FakeEngine();
    engine.mode = { kind: 'hang' };
    await withObject(
      'user-context-abort',
      { env: { USER_CONTEXT_PREFETCH_CAP_MS: 10_000 } },
      async (o) => {
        const first = await o.turn('s1', 'r1', { abortAfterMs: 500 });
        expect(first.outcome.status).not.toBe('finished');
        // Well short of the 10 s cap.
        expect(first.elapsedMs).toBeLessThan(5000);
        expect(o.engine.batches).toHaveLength(1);
        // The gather keeps running in the background.
        expect(await o.status('s1')).toMatchObject({ inFlight: true });
        expect(await o.checkpointedContext('s1')).toBeUndefined();
      },
      engine,
    );
  });

  it('does not call the model for a channel request cancelled before execution', async () => {
    await withObject('user-context-cancelled-channel', {}, async (o) => {
      await o.cancel('cancelled-before-start');
      const result = await o.turn('s-cancelled', 'cancelled-before-start', {
        channel: true,
      });
      expect(result.outcome.status).toBe('aborted');
      expect(o.model.calls).toEqual([]);
      expect(o.engine.batches).toEqual([]);
    });
  });

  it('routes authenticated channel turns while Portal stays explicit, and persists clarification without calling an agent or tools', async () => {
    let decisions = 0;
    const decisionAdapter: DecisionAdapter = {
      provider: 'test',
      model: 'channel-router',
      evaluate: async (request) => {
        decisions++;
        const question = request.questions.destination;
        if (question?.kind !== 'choice')
          throw new Error('Expected routing choice');
        const { message } = z
          .object({ message: z.string() })
          .parse(request.state);
        const value = message === 'Yes' ? 'ambiguous' : 'new_thread';
        const keys = Object.keys(question.options);
        return {
          answers: {
            destination: {
              kind: 'choice',
              value,
              confidence: 0.99,
              probabilities: Object.fromEntries(
                keys.map((key) => [
                  key,
                  key === value ? 0.99 : 0.01 / (keys.length - 1),
                ]),
              ),
            },
          },
        };
      },
    };
    await withObject(
      'channel-router-versus-portal',
      { env: { CHANNEL_SEMANTIC_ROUTING: 'on' }, decisionAdapter },
      async (o) => {
        await o.turn('portal-one', 'portal-r1');
        await o.turn('portal-one', 'portal-r2');
        expect(decisions).toBe(0);
        const application = await o.channelTurn(
          'Help with my application',
          'wa:application',
        );
        expect(application.status).toBe('finished');
        const trip = await o.channelTurn('A separate trip', 'wa:trip', {
          sessionId: application.sessionId,
        });
        expect(trip.status).toBe('finished');
        expect(trip.sessionId).not.toBe(application.sessionId);
        expect(trip.text).toContain(
          'Starting a fresh topic for this. Send /resume',
        );
        const calls = o.model.calls.length;
        const clarification = await o.channelTurn('Yes', 'wa:yes', {
          sessionId: trip.sessionId,
        });
        expect(clarification.status).toBe('finished');
        expect(clarification.text).toContain(
          'Is this about something we discussed earlier?',
        );
        expect(o.model.calls).toHaveLength(calls);
        expect(o.memoryWrites()).toBe(0);
        expect(await o.transcriptText(trip.sessionId)).toContain(
          'Is this about something we discussed earlier?',
        );
        await o.turn('portal-one', 'portal-r3');
        expect(decisions).toBe(2);
      },
    );
  });

  it('indexes a channel session once it goes quiet, and later channel turns adopt only a warm room cache', async () => {
    await withObject(
      'user-context-continuous-channel',
      // Every turn counts as cold here: the warm thread is the next test.
      {
        env: {
          CHANNEL_HISTORY_INDEX_DEBOUNCE_MS: 1500,
          CONTEXT_CACHE_COLD_MS: '0',
        },
      },
      async (o) => {
        const turn = (requestId: string) =>
          o.turn('s-channel', requestId, { channel: true });
        // First contact waits for the gather, as on every client.
        const first = await turn('channel-r1');
        expect(first.system).toContain(factLine(FAVOURITE_SEA));
        expect(o.engine.batches).toHaveLength(1);

        // Two more finished turns inside the quiet period: they take the
        // warm cache (no new request) and nothing is uploaded yet.
        o.engine.facts = { goals: LEARNING };
        const second = await turn('channel-r2');
        expect(second.system).toContain(factLine(FAVOURITE_SEA));
        await turn('channel-r3');
        expect(o.engine.batches).toHaveLength(1);
        expect(o.engine.uploads).toHaveLength(0);

        // One upload for the three turns once the session is quiet; it
        // invalidates the room's cache.
        await o.drain();
        expect(o.engine.uploads).toHaveLength(1);
        expect(o.engine.uploads[0]).toHaveLength(6);
        expect(await o.status('s-channel')).toMatchObject({ cached: false });

        // A cold cache must not hold the next channel turn: it keeps the
        // thread's context and refreshes in the background.
        o.engine.mode = { kind: 'hang' };
        const cold = await turn('channel-r4');
        expect(cold.outcome.status).toBe('finished');
        expect(cold.system).toContain(factLine(FAVOURITE_SEA));
        expect(cold.system).not.toContain(LEARNING);
        expect(cold.steps).not.toContain(PROGRESS_STEP);
        expect(cold.elapsedMs).toBeLessThan(2500);
        // The background refresh: the turn does not wait for it, so its
        // request may reach the engine after the turn has returned.
        await vi.waitFor(() => expect(o.engine.batches).toHaveLength(2));

        // The refresh lands; the next turn (inside r4's quiet period, so no
        // upload invalidates it first) takes the newer answer.
        o.engine.release();
        while (!(await o.status('s-channel'))['cached']) await sleep(10);
        const warm = await turn('channel-r5');
        expect(warm.system).toContain(factLine(LEARNING));
        expect(warm.system).not.toContain(FAVOURITE_SEA);
        expect(o.engine.batches).toHaveLength(2);
        expect(await o.checkpointedContext('s-channel')).toMatchObject({
          identity: {},
          goals: { facts: [{ fact: LEARNING }] },
        });

        // r4 and r5 go up together, and only they: the tail after the
        // first upload.
        await o.drain();
        expect(o.engine.uploads).toHaveLength(2);
        expect(o.engine.uploads[1]).toHaveLength(4);
      },
    );
  });

  it('keeps a warm channel thread on its context, so the prompt and the provider cache hold', async () => {
    await withObject(
      'user-context-warm-channel',
      { env: { CHANNEL_HISTORY_INDEX_DEBOUNCE_MS: 1500 } },
      async (o) => {
        const turn = (requestId: string) =>
          o.turn('s-channel', requestId, { channel: true });
        const first = await turn('channel-r1');
        await o.drain();
        expect(await o.status('s-channel')).toMatchObject({ cached: false });

        // The room has a newer answer in its cache by the next turn.
        o.engine.facts = { goals: LEARNING };
        await turn('channel-r2');
        while (!(await o.status('s-channel'))['cached']) await sleep(10);
        const warm = await turn('channel-r3');
        expect(warm.system).toBe(first.system);
        expect(warm.system).not.toContain(LEARNING);
      },
    );
  });

  it('a memory write in a turn drops the room cache, so the next session gathers again', async () => {
    await withObject('user-context-invalidate-write', {}, async (o) => {
      await o.turn('s1', 'r1');
      expect(o.engine.batches).toHaveLength(1);
      await o.drain();
      expect(await o.status('s1')).toMatchObject({ cached: true });

      o.engine.facts = { goals: LEARNING };
      o.model.script.push({
        name: MEMORY_ADD_MCP_NAME,
        args: { content: 'The user is learning to sail.' },
      });
      const second = await o.turn('s1', 'r2');
      expect(second.outcome.status).toBe('finished');
      expect(o.memoryWrites()).toBe(1);
      expect(await o.status('s1')).toMatchObject({ cached: false });
      // This thread keeps its own context.
      expect(await o.checkpointedContext('s1')).toMatchObject({
        identity: { facts: [{ fact: FAVOURITE_SEA }] },
      });
      await o.drain();

      const next = await o.turn('s2', 'r3');
      expect(o.engine.batches).toHaveLength(2);
      expect(next.system).toContain(factLine(LEARNING));
      expect(await o.status('s2')).toMatchObject({ lastOutcome: 'fresh' });
    });
  });

  it('indexing session history drops the room cache', async () => {
    await withObject('user-context-invalidate-history', {}, async (o) => {
      await o.turn('s1', 'r1');
      await o.drain();
      expect(await o.status('s1')).toMatchObject({ cached: true });

      await o.indexHistory('s1');
      await o.drain();
      const uploads = o.engine.requests.filter(
        (r) => r.pathname === '/messages',
      );
      expect(uploads).toHaveLength(1);
      expect(uploads[0]?.entityDid).toBe(ENTITY_DID);
      expect(await o.status('s1')).toMatchObject({ cached: false });
    });
  });

  it('a long unindexed conversation goes up from the housekeeping alarm in parts of at most 50, each message once', async () => {
    await withObject('history-catch-up', {}, async (o) => {
      // 32 Portal turns and no trigger (a Portal session is indexed on the
      // next session create or the last disconnect): the state a person who
      // stopped writing leaves behind.
      for (let i = 0; i < 32; i += 1) await o.turn('s-long', `long-r${i}`);
      await o.drain();
      expect(o.engine.uploads).toHaveLength(0);
      const length = await o.historyLength('s-long');
      expect(length).toBeGreaterThanOrEqual(64);

      // The first housekeeping tick finds the recent session once and
      // uploads it in the background.
      await o.alarm();
      await o.drain();
      expect(o.engine.refusedUploads).toBe(0);
      expect(o.engine.uploads.length).toBeGreaterThanOrEqual(2);
      for (const part of o.engine.uploads)
        expect(part.length).toBeLessThanOrEqual(50);
      const sent = o.engine.uploads.flat();
      expect(
        sent.filter((m) => m === 'What do you know about me?'),
      ).toHaveLength(32);
      const ids = o.engine.uploadIds.flat();
      expect(new Set(ids).size).toBe(ids.length);
      expect(await o.processedCount('s-long')).toBe(length);

      // Nothing is left on the record: the next tick sends nothing.
      const before = o.engine.uploads.length;
      await o.alarm();
      await o.drain();
      expect(o.engine.uploads).toHaveLength(before);
    });
  });

  it('the memory debug route names the entity on its MCP request', async () => {
    await withObject('user-context-debug-schema', {}, async (o) => {
      // The fake engine serves no MCP endpoint: the route reports the
      // failure, but the request it made is on record.
      expect(await o.memorySchema()).toHaveProperty('error');
      const mcp = o.engine.requests.filter((r) => r.pathname === '/mcp');
      expect(mcp.length).toBeGreaterThan(0);
      for (const request of mcp) {
        expect(request.entityDid).toBe(ENTITY_DID);
        expect(request.authType).toBe('ucan');
      }
    });
  });

  it('asks nothing and indexes nothing without ORACLE_ENTITY_DID, and warns once', async () => {
    await withObject(
      'user-context-no-entity',
      { withoutEntity: true },
      async (o) => {
        const warn = vi.spyOn(console, 'warn');
        const first = await o.turn('s1', 'r1');
        expect(first.outcome.status).toBe('finished');
        expect(firstContacts(warn.mock.calls, 's1')[0]).toMatch(
          / outcome=skipped reason=no-entity waited=\d+ms$/,
        );
        const second = await o.turn('s2', 'r2');
        expect(second.outcome.status).toBe('finished');
        await o.indexHistory('s1');
        await o.drain();
        expect(await o.memorySchema()).toEqual({
          error:
            'ORACLE_ENTITY_DID is not a domain entity DID (did:ixo:entity:<32 hex>)',
        });

        // No batch, no history upload, no MCP call, not even the did.json
        // look-up.
        expect(o.engine.requests).toEqual([]);
        expect(first.system).not.toContain(CONTEXT_HEADING);
        const entityWarnings = warn.mock.calls
          .map(([line]) => line)
          .filter(
            (line): line is string =>
              typeof line === 'string' && line.includes('ORACLE_ENTITY_DID'),
          );
        // One from the prefetch, one from the indexer — not one per turn.
        expect(entityWarnings).toHaveLength(2);
        expect(
          entityWarnings.filter((l) => l.startsWith('[user-context]')),
        ).toHaveLength(1);
        expect(
          entityWarnings.filter((l) => l.startsWith('[history-indexer]')),
        ).toHaveLength(1);
      },
    );
  });
});

describe('next-prompt suggestions', () => {
  const ON = { env: { NEXT_PROMPT_SUGGESTIONS: 'on' } };
  /** Move the clock past the pause that follows a refused or failed new-chat suggestion. */
  const afterPause = (): void => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now + 61_000);
  };
  /** A gate that counts its questions and answers with `answer`. */
  const countingGate = (
    answer: () => TurnGateResult = () => ({ allow: true }),
  ) => {
    const asked = { count: 0 };
    const plugin = makePlugin({
      name: 'counting-gate',
      gateTurn: async () => {
        asked.count += 1;
        return answer();
      },
    });
    return { asked, plugin };
  };

  it('writes one after a Portal reply, from the conversation, and the read waits for it', async () => {
    await withObject('next-prompt-reply', ON, async (o) => {
      const prompts: string[] = [];
      let answer: (text: string) => void = () => undefined;
      o.suggestWith((prompt) => {
        prompts.push(prompt);
        return new Promise<string>((resolve) => {
          answer = resolve;
        });
      });
      // The reply is done while the suggestion is still being written.
      expect((await o.turn('s1', 'r1')).outcome.status).toBe('finished');
      const read = o.nextPrompt('s1');
      await vi.waitFor(() => expect(prompts).toHaveLength(1));
      answer('"Which of these memories are out of date?"');

      expect(await read).toBe('Which of these memories are out of date?');
      expect(prompts[0]).toContain('Person: "What do you know about me?"');
      expect(prompts[0]).toContain('Assistant: "Done."');
      // Reading it again asks no model.
      expect(await o.nextPrompt('s1')).toBe(
        'Which of these memories are out of date?',
      );
      expect(prompts).toHaveLength(1);
    });
  });

  it('never offers the suggestion of an earlier reply, and forgets it with the session', async () => {
    await withObject('next-prompt-stale', ON, async (o) => {
      const answers = ['Show me the oldest one.', 'NONE'];
      o.suggestWith(() => answers.shift() ?? 'NONE');
      await o.turn('s1', 'r1');
      expect(await o.nextPrompt('s1')).toBe('Show me the oldest one.');
      await o.turn('s1', 'r2');
      expect(await o.nextPrompt('s1')).toBeNull();

      o.suggestWith(() => 'Show me the newest one.');
      await o.turn('s2', 'r3');
      expect(await o.nextPrompt('s2')).toBe('Show me the newest one.');
      await o.deleteSession('s2');
      expect(await o.nextPrompt('s2')).toBeNull();
    });
  });

  it('keeps the latest suggestion when an earlier one is written after it', async () => {
    await withObject('next-prompt-overlap', ON, async (o) => {
      const answers: Array<(text: string) => void> = [];
      o.suggestWith(
        () => new Promise<string>((resolve) => void answers.push(resolve)),
      );
      await o.turn('s1', 'r1');
      await vi.waitFor(() => expect(answers).toHaveLength(1));
      await o.turn('s1', 'r2');
      await vi.waitFor(() => expect(answers).toHaveLength(2));
      answers[1]?.('Show me the newest one.');
      expect(await o.nextPrompt('s1')).toBe('Show me the newest one.');
      answers[0]?.('Show me the oldest one.');
      await o.drain();
      expect(await o.nextPrompt('s1')).toBe('Show me the newest one.');
    });
  });

  it('a failing model leaves no suggestion and a finished turn', async () => {
    await withObject('next-prompt-failure', ON, async (o) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      o.suggestWith(() => Promise.reject(new Error('provider down')));
      expect((await o.turn('s1', 'r1')).outcome.status).toBe('finished');
      expect(await o.nextPrompt('s1')).toBeNull();
      expect(warn.mock.calls.flat()).toContain(
        '[next-prompt] none for s1: provider down',
      );
    });
  });

  it('asks nothing for a Matrix or task turn, nor when suggestions are off', async () => {
    const write = vi.fn(() => 'Show me more.');
    await withObject('next-prompt-elsewhere', ON, async (o) => {
      o.suggestWith(write);
      await o.turn('s1', 'r1', { matrix: 'direct' });
      await o.turn(`${TASK_SESSION_PREFIX}task_suggest_0000001`, 'r2');
      await o.drain();
      expect(await o.nextPrompt('s1')).toBeNull();
    });
    await withObject('next-prompt-off', {}, async (o) => {
      o.suggestWith(write);
      await o.turn('s1', 'r1');
      await o.drain();
      expect(await o.nextPrompt('s1')).toBeUndefined();
      expect(await o.openingNextPrompt()).toBeUndefined();
    });
    expect(write).not.toHaveBeenCalled();
  });

  it('writes a new chat one from memory and recent chats, once for the same material', async () => {
    await withObject('next-prompt-opening', ON, async (o) => {
      const prompts: string[] = [];
      await o.turn('s1', 'r1');
      await o.drain();
      await o.titleSession('s1', 'Reef survey budget');
      o.suggestWith((prompt) => {
        prompts.push(prompt);
        return "Let's finish the reef survey budget.";
      });

      expect(await o.openingNextPrompt('de')).toBe(
        "Let's finish the reef survey budget.",
      );
      expect(prompts[0]).toContain(WORKS_AT);
      expect(prompts[0]).toContain('- "Reef survey budget" (');
      expect(prompts[0]).toContain('code "de"');
      await o.openingNextPrompt('de');
      expect(prompts).toHaveLength(1);
      await o.titleSession('s1', 'Reef survey report');
      await o.openingNextPrompt('de');
      expect(prompts).toHaveLength(2);
    });
  });

  it('reads no memory without the memory grant, and asks no model with nothing to go on', async () => {
    const write = vi.fn(() => 'Show me more.');
    await withObject(
      'next-prompt-no-grant',
      { ...ON, delegation: await delegationTo('sandbox') },
      async (o) => {
        o.suggestWith(write);
        expect(await o.openingNextPrompt()).toBeNull();
        expect(o.engine.batches).toEqual([]);
      },
    );
    expect(write).not.toHaveBeenCalled();
  });

  it('writes one suggestion for two requests that meet at the gate', async () => {
    const waiting: Array<() => void> = [];
    let hold = false;
    const slowGate = makePlugin({
      name: 'slow-gate',
      gateTurn: async () => {
        if (hold) await new Promise<void>((resolve) => waiting.push(resolve));
        return { allow: true };
      },
    });
    await withObject(
      'next-prompt-gate-race',
      { ...ON, plugins: [slowGate] },
      async (o) => {
        const write = vi.fn(() => 'Show me more.');
        o.suggestWith(write);
        hold = true;
        const first = o.openingNextPrompt();
        // The second arrives while the first is held at the gate.
        await vi.waitFor(() => expect(waiting).toHaveLength(1));
        const second = o.openingNextPrompt();
        hold = false;
        for (const pass of waiting) pass();
        expect(await Promise.all([first, second])).toEqual([
          'Show me more.',
          'Show me more.',
        ]);
        // One gate question and one call, whichever way the second was answered.
        expect(waiting).toHaveLength(1);
        expect(write).toHaveBeenCalledTimes(1);
      },
    );
  });

  it('neither offers nor keeps a new chat one written while a chat was deleted', async () => {
    const waiting: Array<() => void> = [];
    let hold = false;
    const slowGate = makePlugin({
      name: 'slow-gate',
      gateTurn: async () => {
        if (hold) await new Promise<void>((resolve) => waiting.push(resolve));
        return { allow: true };
      },
    });
    await withObject(
      'next-prompt-opening-deleted',
      { ...ON, plugins: [slowGate] },
      async (o) => {
        // An untitled chat is not in the chat list: deleting it leaves the
        // material, and so what a kept answer is found by, unchanged.
        await o.turn('s1', 'r1');
        await o.drain();
        const write = vi.fn(() => 'Show me more.');
        o.suggestWith(write);
        hold = true;
        const first = o.openingNextPrompt();
        await vi.waitFor(() => expect(waiting).toHaveLength(1));
        await o.deleteSession('s1');
        hold = false;
        for (const pass of waiting) pass();
        expect(await first).toBeNull();
        // Not kept: the next request writes its own.
        expect(await o.openingNextPrompt()).toBe('Show me more.');
        expect(write).toHaveBeenCalledTimes(2);
      },
    );
  });

  it("reports a reply's call with its turn, and a new chat's through the gate as a call of its own", async () => {
    const calls: ModelCallReport[] = [];
    const turns: string[][] = [];
    let refuse = false;
    const meter = makePlugin({
      name: 'meter',
      gateTurn: async () =>
        refuse
          ? {
              refuse: {
                status: 402,
                code: 'credits_exhausted',
                message: 'You are out of credits.',
              },
            }
          : { allow: true },
      onModelCall: async (call) => {
        calls.push(call);
      },
      onTurnUsage: async (usage) => {
        turns.push(usage.calls.map((call) => call.purpose));
      },
    });
    await withObject(
      'next-prompt-metering',
      { ...ON, plugins: [meter] },
      async (o) => {
        const write = vi.fn(() => 'Show me more.');
        o.suggestWith(write);
        await o.turn('s1', 'r1');
        await o.drain();
        expect(turns).toHaveLength(1);
        expect(turns[0]).toEqual(['next-prompt']);

        calls.length = 0;
        refuse = true;
        expect(await o.openingNextPrompt()).toBeNull();
        expect(write).toHaveBeenCalledTimes(1);
        refuse = false;
        // Straight after a refusal nothing is asked again.
        expect(await o.openingNextPrompt()).toBeNull();
        expect(write).toHaveBeenCalledTimes(1);
        afterPause();
        expect(await o.openingNextPrompt()).toBe('Show me more.');
        await o.drain();
        expect(calls.map((call) => call.purpose)).toEqual(['next-prompt']);
        expect(turns).toHaveLength(1);
      },
    );
  });

  it('asks nothing after an aborted turn, nor for a person the gate holds to their own provider', async () => {
    const write = vi.fn(() => 'Show me more.');
    const hung = new FakeEngine();
    hung.mode = { kind: 'hang' };
    await withObject(
      'next-prompt-aborted',
      { env: { ...ON.env, USER_CONTEXT_PREFETCH_CAP_MS: 10_000 } },
      async (o) => {
        o.suggestWith(write);
        // Aborted while it waits for the memory, before any reply.
        const aborted = await o.turn('s1', 'r1', { abortAfterMs: 200 });
        expect(aborted.outcome.status).not.toBe('finished');
        hung.release();
        await o.drain();
        expect(await o.nextPrompt('s1')).toBeNull();
      },
      hung,
    );
    const gate = countingGate(() => ({ allow: true, platformModels: 'deny' }));
    await withObject(
      'next-prompt-denied',
      { ...ON, plugins: [gate.plugin] },
      async (o) => {
        o.suggestWith(write);
        expect(await o.openingNextPrompt()).toBeNull();
        expect(gate.asked.count).toBe(1);
        // Asked the gate before the memory engine.
        expect(o.engine.batches).toEqual([]);
      },
    );
    expect(write).not.toHaveBeenCalled();
  });

  it('keeps nothing for a session deleted while its suggestion is written', async () => {
    await withObject('next-prompt-deleted', ON, async (o) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const answers: Array<(text: string) => void> = [];
      o.suggestWith(
        () => new Promise<string>((resolve) => void answers.push(resolve)),
      );
      await o.turn('s1', 'r1');
      await vi.waitFor(() => expect(answers).toHaveLength(1));
      await o.deleteSession('s1');
      // The call was ended, not waited for: the read answers at once.
      expect(await o.nextPrompt('s1')).toBeNull();
      answers[0]?.('Show me the oldest one.');
      await o.drain();
      expect(await o.nextPrompt('s1')).toBeNull();
      expect(
        warn.mock.calls
          .flat()
          .filter((line) => String(line).includes('[next-prompt]')),
      ).toEqual([]);
    });
  });

  it("ends the earlier reply's call when the next turn starts, so its turn is reported at once", async () => {
    const turns: string[][] = [];
    const meter = makePlugin({
      name: 'meter',
      onTurnUsage: async (usage) => {
        turns.push(usage.calls.map((call) => call.purpose));
      },
    });
    await withObject(
      'next-prompt-superseded',
      { ...ON, plugins: [meter] },
      async (o) => {
        const answers: Array<(text: string) => void> = [];
        o.suggestWith(
          () => new Promise<string>((resolve) => void answers.push(resolve)),
        );
        await o.turn('s1', 'r1');
        await vi.waitFor(() => expect(answers).toHaveLength(1));
        expect(turns).toHaveLength(0);
        // The first call is never answered: only its end lets the turn report.
        await o.turn('s1', 'r2');
        await vi.waitFor(() => expect(turns).toHaveLength(1));
        await vi.waitFor(() => expect(answers).toHaveLength(2));
        answers[1]?.('Show me the newest one.');
        expect(await o.nextPrompt('s1')).toBe('Show me the newest one.');
      },
    );
  });

  it('answers a new chat from storage on an instance that just woke up: no gateway, memory, gate or model', async () => {
    const engine = new FakeEngine();
    await withObject(
      'next-prompt-kept',
      ON,
      async (o) => {
        await o.turn('s1', 'r1');
        await o.drain();
        await o.titleSession('s1', 'Reef survey budget');
        o.suggestWith(() => "Let's finish the reef survey budget.");
        expect(await o.openingNextPrompt('de')).toBe(
          "Let's finish the reef survey budget.",
        );
      },
      engine,
    );
    const gate = countingGate();
    await withObject(
      'next-prompt-kept',
      { ...ON, plugins: [gate.plugin] },
      async (o) => {
        const write = vi.fn(() => 'Something else.');
        o.suggestWith(write);
        o.forgetRoom();
        o.gateway.resolveUserRoom = async () => {
          throw new Error('Network connection lost');
        };
        const batches = engine.batches.length;
        expect(await o.openingNextPrompt('de')).toBe(
          "Let's finish the reef survey budget.",
        );
        expect(write).not.toHaveBeenCalled();
        expect(gate.asked.count).toBe(0);
        expect(engine.batches).toHaveLength(batches);
        // Another language is other material: written anew.
        expect(await o.openingNextPrompt('fr')).toBe('Something else.');
        expect(gate.asked.count).toBe(1);
      },
      engine,
    );
  });

  it('answers null, never an error, when the gateway or the model fails, and pauses before trying again', async () => {
    await withObject('next-prompt-opening-failure', ON, async (o) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await o.turn('s1', 'r1');
      await o.drain();
      await o.titleSession('s1', 'Reef survey budget');
      const write = vi.fn(async (): Promise<string> => {
        throw new Error('provider down');
      });
      o.suggestWith(write);

      // The gateway is asked once, not retried across its restart.
      const resolve = o.gateway.resolveUserRoom;
      const lookup = vi.fn(async (): Promise<{ roomId: string }> => {
        throw new Error('Network connection lost');
      });
      o.forgetRoom();
      o.gateway.resolveUserRoom = lookup;
      expect(await o.openingNextPrompt()).toBeNull();
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(write).not.toHaveBeenCalled();
      o.gateway.resolveUserRoom = resolve;

      expect(await o.openingNextPrompt()).toBeNull();
      expect(write).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls.flat()).toContain(
        '[next-prompt] none for a new chat: provider down',
      );
      // Within the pause a working model is not asked either.
      write.mockImplementation(async () => 'Show me more.');
      expect(await o.openingNextPrompt()).toBeNull();
      expect(write).toHaveBeenCalledTimes(1);
      afterPause();
      expect(await o.openingNextPrompt()).toBe('Show me more.');
      expect(write).toHaveBeenCalledTimes(2);
    });
  });

  it('offers what it wrote without the memory, but does not keep it', async () => {
    const engine = new FakeEngine();
    engine.mode = { kind: 'status', status: 500 };
    await withObject(
      'next-prompt-memory-down',
      ON,
      async (o) => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        // Nothing to go on while the memory is unreachable: not an answer to keep.
        const write = vi.fn(() => 'Show me more.');
        o.suggestWith(write);
        expect(await o.openingNextPrompt()).toBeNull();
        expect(write).not.toHaveBeenCalled();
      },
      engine,
    );
    engine.mode = { kind: 'answer' };
    await withObject(
      'next-prompt-memory-down',
      ON,
      async (o) => {
        const write = vi.fn(() => 'Show me more.');
        o.suggestWith(write);
        // The instance that woke up kept no "nothing to suggest".
        expect(await o.openingNextPrompt()).toBe('Show me more.');
        expect(write).toHaveBeenCalledTimes(1);
      },
      engine,
    );
  });
});

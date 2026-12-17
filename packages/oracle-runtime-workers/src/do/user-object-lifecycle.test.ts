import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { publishTaskCardMcp } from '../mcp/task-card';
import { createShell } from '../shell/app';
import { userObjectName } from './contracts';
import { TasksStore } from '../tasks/store';
import { env, runInDurableObject } from 'cloudflare:test';
import { emptyCheckpoint } from '@langchain/langgraph-checkpoint';
import { describe, expect, it, vi } from 'vitest';
import { createRuntimeCore } from '../core';
import {
  makeEnv,
  makeManifest,
  makePlugin,
  makeTool,
} from '../core/test-fixtures';
import { USAGE_CARRIED_KWARG } from '../core/operating-guides';
import { visibleText } from './transcript';
import type { OraclePlugin } from '../plugin-api/oracle-plugin';
import {
  bytesOfStream,
  streamOfBytes,
  type FileSnapshot,
  type OwnerCopy,
  type OwnerStore,
} from '../owner-store/types';
import { DoSqliteDatabase } from '../sqlite/database';
import { SqliteSaver } from '../sqlite/sqlite-saver';
import { createUserOracleDO } from './user-oracle-do';
import { MigratingOwnerStore } from '../owner-store/migrating-store';
import {
  LEGACY_HISTORY_KV,
  LEGACY_KEY_MISSING_RECORD_KEY,
  LegacyKeyMissingGuard,
  type LegacyKeyMissingRecord,
} from '../owner-store/legacy-key-missing';
import { parseOwnerCopyFailure } from '../owner-store/owner-copy-errors';
import {
  VfsNoDelegationError,
  VfsRequestError,
} from '../owner-store/ixo-vfs-store';
import {
  createDelegation,
  createInvocation,
  serializeInvocation,
  generateKeypair,
  serializeDelegation,
} from '@ixo/ucan';
import {
  CHANNEL_DELEGATION_MIN_REMAINING_SECONDS,
  type ChannelTurnInput,
} from '../channels/contract';

import type { SqliteTestDO } from '../sqlite/test-do';
import {
  AIMessage,
  HumanMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';
import { turnLimitsFromEnv } from '../core/turn-budget';
import { SessionsStore, UNTITLED_SESSION } from '../sqlite/sessions-store';
import { RunCoordinator, type LiveRun } from './run-coordinator';
import { RunStore } from './run-store';
import { RealtimeEndpoint } from '../realtime/realtime-endpoint';
import { DEFAULT_MODEL_ID, OPENROUTER_MODEL_MAP } from '../core/llm';
import { renderTurnTimeNote } from '../core/prompt-composer';
import { TURN_TIME_NOTE_KWARG } from '../core/turn-time-note';
import { RunBuffer } from './run-buffer';
import { storedRunRequest } from './run-request';
import type {
  BotCredentials,
  EventMediaInfo,
  LegacySnapshotKeyCheck,
  RunSummary,
  SessionSummary,
  TurnRequest,
} from './contracts';
import { createAttachmentEncryptor } from '@ixo/matrix-bot-workers-sdk';
import { ChannelAttachmentLinkStore } from '../attachments';
import { installTimerTracker, pendingTimers } from './debug-timers';
/**
 * The user object's lifecycle over a real Durable Object's storage: boot and
 * import, the owner-copy flush, alarm multiplexing, idle eviction (with and
 * without the R2 page tier), and what a request or a turn costs in storage
 * operations. A real `UserOracleDO` instance runs over a real wa-sqlite
 * working copy; the gateway and the owner store are in-memory fakes and the
 * alarm is held in memory (the host test object has no alarm handler).
 */

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- augmenting the ambient `Cloudflare.Env` needs namespace syntax
  namespace Cloudflare {
    interface Env {
      SQLITE_TEST: DurableObjectNamespace<SqliteTestDO>;
      TIER_TEST: R2Bucket;
    }
  }
}

const USER_DID = 'did:ixo:lifecycle';
const HOMESERVER = 'https://hs.test';
const DAY_MS = 24 * 60 * 60_000;

/** The user's file upstream, as a VFS would hold it. */
function fakeOwnerStore(
  opts: { legacy?: () => Promise<OwnerCopy | null> } = {},
) {
  const upstream: { file: Uint8Array | null; etag: string; saves: number } = {
    file: null,
    etag: 'etag-0',
    saves: 0,
  };
  const store = {
    kind: 'vfs' as const,
    upstream,
    load: vi.fn(
      async (): Promise<OwnerCopy | null> =>
        upstream.file
          ? { stream: streamOfBytes(upstream.file), etag: upstream.etag }
          : null,
    ),
    head: vi.fn(
      async (): Promise<{ etag: string } | null> =>
        upstream.file ? { etag: upstream.etag } : null,
    ),
    save: vi.fn(async (snapshot: FileSnapshot) => {
      upstream.file = await bytesOfStream(snapshot.open());
      upstream.saves += 1;
      upstream.etag = `etag-${upstream.saves}`;
      return { etag: upstream.etag, bytes: upstream.file.byteLength };
    }),
    remove: vi.fn(async () => {
      upstream.file = null;
    }),
    ...(opts.legacy
      ? {
          loadLegacy: vi.fn(opts.legacy),
          removeLegacyCopy: vi.fn(async (_etag: string) => true),
        }
      : {}),
  } satisfies OwnerStore & Record<string, unknown>;
  return store;
}

type FakeOwnerStore = ReturnType<typeof fakeOwnerStore>;

function fakeGateway() {
  return {
    ensureStarted: vi.fn(async () => ({})),
    getOracleSigningMnemonic: vi.fn(async () => null),
    getOracleSecretsKey: vi.fn(async () => null),
    resolveUserRoom: vi.fn(
      async (
        _userDid: string,
      ): Promise<{
        roomId: string;
        alias: string;
      } | null> => null,
    ),
    getRoomStateEvent: vi.fn(
      async (
        _roomId: string,
        _type: string,
        _stateKey?: string,
      ): Promise<string | null> => null,
    ),
    sendText: vi.fn(async () => '$event'),
    sendEvent: vi.fn(
      async (
        _roomId: string,
        _type: string,
        _content: string,
        _opts?: { txnId?: string; priority?: 'interactive' | 'background' },
      ) => '$event',
    ),
    botCredentials: vi.fn(
      async (_opts?: { rejected?: string }): Promise<BotCredentials> => ({
        baseUrl: HOMESERVER,
        userId: '@oracle:hs.test',
        accessToken: 'plugin-token',
        deviceId: 'PLUGINS',
      }),
    ),
    eventMediaInfo: vi.fn(
      async (
        _roomId: string,
        _eventId: string,
        _opts?: { timeoutMs?: number },
      ): Promise<EventMediaInfo | null> => null,
    ),
  };
}

interface HarnessOptions {
  env?: Record<string, unknown>;
  plugins?: OraclePlugin[];
  store?: FakeOwnerStore;
  /** What the object boots from instead of `store` (a store composed of fakes). */
  ownerStore?: OwnerStore;
}

/**
 * Storage with the alarm kept in memory: the host test object has no alarm
 * handler, and a test asserts on the alarm rather than letting it fire.
 */
function storageWithMemoryAlarm(storage: DurableObjectStorage) {
  let alarm: number | null = null;
  const alarms = {
    /** The platform consumes the alarm as it fires. */
    consumeAlarm: (): void => {
      alarm = null;
    },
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

function userObjectHarness(
  state: DurableObjectState,
  opts: HarnessOptions = {},
) {
  const core = createRuntimeCore({
    config: { name: 'Test' },
    env: makeEnv(),
    plugins: opts.plugins ?? [],
  });
  const store = opts.store ?? fakeOwnerStore();
  const gateway = fakeGateway();
  const sockets: unknown[] = [];
  const background: Promise<unknown>[] = [];
  const ctx = {
    id: state.id,
    storage: storageWithMemoryAlarm(state.storage),
    getWebSockets: () => sockets,
    waitUntil: (work: Promise<unknown>) => {
      background.push(work);
    },
    abort: (reason?: string) => state.abort(reason),
  };
  const workerEnv = makeEnv({
    BLOCKSYNC_GRAPHQL_URL: '',
    ORACLE_SIGNING_MNEMONIC: '',
    ...opts.env,
  });
  const Oracle = createUserOracleDO({ core: () => core });

  /** A new in-memory instance over the same storage (an unload in between). */
  const instance = (): object => {
    const host: object = Reflect.construct(Oracle, [state, workerEnv]);
    // The object reaches its state through `ctx`: the memory alarm and the
    // test's socket list stand in for the platform's.
    Object.defineProperty(host, 'ctx', { value: ctx });
    Object.defineProperty(host, 'gateway', { get: () => gateway });
    Object.assign(host, {
      createOwnerStore: async () => opts.ownerStore ?? store,
    });
    return host;
  };

  let host = instance();

  const call = async (name: string, ...args: unknown[]): Promise<unknown> => {
    const method: unknown = Reflect.get(host, name);
    if (typeof method !== 'function')
      throw new Error(`Missing host method ${name}`);
    return Reflect.apply(method, host, args);
  };
  const field = (name: string): unknown => Reflect.get(host, name);
  const db = (): DoSqliteDatabase | null => {
    const value = field('db');
    return value instanceof DoSqliteDatabase ? value : null;
  };
  const saver = (): SqliteSaver => {
    const value = field('saver');
    if (!(value instanceof SqliteSaver)) throw new Error('not booted');
    return value;
  };

  return {
    core,
    store,
    gateway,
    sockets,
    ctx,
    storage: ctx.storage,
    get host(): object {
      return host;
    },
    call,
    field,
    db,
    saver,
    /** The alarm fires: consumed, then the handler runs. */
    async fireAlarm(): Promise<void> {
      Reflect.get(ctx.storage, 'consumeAlarm')();
      await call('alarm');
    },
    /** A request from the user (records access). */
    ready: () => call('ready', { userDid: USER_DID }),
    /** Commit one checkpoint, the way a turn's graph step does. */
    async writeTurn(sessionId = 'session'): Promise<void> {
      await saver().put(
        { configurable: { thread_id: sessionId, checkpoint_ns: '' } },
        emptyCheckpoint(),
        { source: 'update', step: 1, parents: {} },
      );
    },
    /** Every `ctx.waitUntil` handed over so far, settled. */
    async settle(): Promise<void> {
      while (background.length > 0)
        await Promise.allSettled(background.splice(0));
    },
    /** Unload: close the working copy and start a fresh instance. */
    async restart(): Promise<object> {
      await db()?.close();
      host = instance();
      return host;
    },
    async close(): Promise<void> {
      await Promise.allSettled(background.splice(0));
      await db()?.close();
    },
  };
}

type UserObjectHarness = ReturnType<typeof userObjectHarness>;

async function withObject(
  name: string,
  opts: HarnessOptions,
  body: (h: UserObjectHarness) => Promise<void>,
): Promise<void> {
  const stub = env.SQLITE_TEST.get(env.SQLITE_TEST.idFromName(name));
  await runInDurableObject(stub, async (_instance, state) => {
    const h = userObjectHarness(state, opts);
    try {
      await body(h);
    } finally {
      await h.close();
    }
  });
}

/** Boot, commit one turn and upload it: a clean copy the owner store verifiably holds. */
async function verifiedCopy(h: UserObjectHarness): Promise<void> {
  await h.ready();
  await h.writeTurn();
  // The first ticks of a new object finish its blob compaction.
  while (await h.call('compactionTick', h.db()));
  await h.call('markDirty');
  await h.call('flushToOwnerStore');
  expect(h.field('dirty')).toBe(false);
}

/** An open browser tab: a hibernated socket and the heartbeat it needs. */
function attachSocket(h: UserObjectHarness, pingInMs = 180_000) {
  h.sockets.push({});
  const realtime = {
    pingTick: vi.fn(() => Date.now() + pingInMs),
    nextPingAt: vi.fn(() => Date.now() + pingInMs),
    frontend: undefined,
  };
  Object.defineProperty(h.host, 'realtime', { get: () => realtime });
  return realtime;
}

/** Replace one method of `target` by a recording wrapper around it. */
function recordCalls(target: unknown, name: string): unknown[][] {
  if (typeof target !== 'object' || target === null)
    throw new Error(`no object to record ${name} on`);
  const original: unknown = Reflect.get(target, name);
  if (typeof original !== 'function') throw new Error(`no method ${name}`);
  const calls: unknown[][] = [];
  Reflect.set(target, name, (...args: unknown[]) => {
    calls.push(args);
    return Reflect.apply(original, target, args);
  });
  return calls;
}

/** The `requestAlarm` hook a component received from the object. */
function armHook(component: unknown): (at: number) => unknown {
  if (typeof component !== 'object' || component === null)
    throw new Error('component not built');
  const host: unknown = Reflect.get(component, 'host');
  const hook: unknown =
    typeof host === 'object' && host !== null
      ? Reflect.get(host, 'requestAlarm')
      : undefined;
  if (typeof hook !== 'function') throw new Error('no requestAlarm hook');
  return (at: number) => Reflect.apply(hook, host, [at]);
}

async function fileSizeOnDisk(h: UserObjectHarness): Promise<number> {
  const db = await DoSqliteDatabase.open(h.ctx, 'oracle.db');
  try {
    return db.fileSize;
  } finally {
    await db.close();
  }
}

describe('idle eviction', () => {
  it('wipes a cold, clean, verified copy whose last request is six days old', async () => {
    await withObject('idle-six-days', {}, async (h) => {
      await verifiedCopy(h);
      await h.restart();
      const aged = Date.now() - 6 * DAY_MS;
      await h.storage.put('meta:lastAccessAt', aged);

      await h.fireAlarm();

      expect(h.db()).toBeNull();
      expect(await fileSizeOnDisk(h)).toBe(0);
      expect(await h.storage.get('meta:ownerEtag')).toBeUndefined();
      expect(await h.storage.getAlarm()).toBeNull();
      // The alarm's own boot is not a request.
      expect(await h.storage.get('meta:lastAccessAt')).toBe(aged);
      // Nothing new was uploaded: the copy was already verified.
      expect(h.store.save).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps a copy whose last request is four days old and re-arms for the horizon', async () => {
    await withObject('idle-four-days', {}, async (h) => {
      await verifiedCopy(h);
      await h.restart();
      const aged = Date.now() - 4 * DAY_MS;
      await h.storage.put('meta:lastAccessAt', aged);

      await h.fireAlarm();

      expect(h.db()).not.toBeNull();
      expect(await h.storage.get('meta:lastAccessAt')).toBe(aged);
      const alarm = await h.storage.getAlarm();
      expect(alarm).toBeGreaterThan(Date.now() + 4 * DAY_MS);
      expect(await h.storage.get('meta:housekeepingAt')).toBe(alarm);
    });
  });

  it('keeps a copy a request reached in between, even before that access was persisted', async () => {
    await withObject('idle-request-between', {}, async (h) => {
      await verifiedCopy(h);
      await h.restart();
      await h.ready();
      // The hourly throttle has not written this request yet: storage
      // still says six days (written by this instance an hour or more ago).
      const aged = Date.now() - 6 * DAY_MS;
      await h.storage.put('meta:lastAccessAt', aged);
      Reflect.set(h.host, 'persistedAccessAt', aged);

      await h.fireAlarm();

      expect(h.db()).not.toBeNull();
      expect(await fileSizeOnDisk(h)).toBeGreaterThan(0);
      // The tick stored what this instance saw before deciding on it.
      const stored = await h.storage.get<number>('meta:lastAccessAt');
      expect(stored).toBeGreaterThan(Date.now() - 60_000);
    });
  });

  it('wipes an idle tiered copy and its R2 prefix although a tier pass is pending', async () => {
    await withObject(
      'idle-tiered',
      { env: { TIER_BUCKET: env.TIER_TEST } },
      async (h) => {
        await verifiedCopy(h);
        expect(h.db()?.tierEnabled).toBe(true);
        await h.restart();
        await h.storage.put('meta:lastAccessAt', Date.now() - 6 * DAY_MS);

        await h.fireAlarm();

        expect(h.db()).toBeNull();
        expect(await h.storage.getAlarm()).toBeNull();
        const left = await env.TIER_TEST.list({
          prefix: h.ctx.id.toString(),
        });
        expect(left.objects).toEqual([]);
      },
    );
  });

  it('flushes a dirty idle copy before the wipe', async () => {
    await withObject('idle-dirty', {}, async (h) => {
      await verifiedCopy(h);
      await h.writeTurn('second');
      await h.call('markDirty');
      await h.restart();
      await h.storage.put('meta:lastAccessAt', Date.now() - 6 * DAY_MS);

      await h.fireAlarm();

      // The unflushed turn went up first; the copy stays until the next
      // tick verifies the upload.
      expect(h.store.save).toHaveBeenCalledTimes(2);
      expect(await h.storage.get('meta:dirty')).toBeUndefined();
    });
  });
});

describe('alarm multiplexing with a socket attached', () => {
  it('a heartbeat-only wake of a cold object re-arms at the ping without booting', async () => {
    await withObject('fast-path-cold', {}, async (h) => {
      await verifiedCopy(h);
      await h.restart();
      const realtime = attachSocket(h);
      await h.storage.put('meta:housekeepingAt', Date.now() + DAY_MS);

      await h.fireAlarm();

      expect(realtime.pingTick).toHaveBeenCalledTimes(1);
      expect(h.db()).toBeNull();
      const alarm = await h.storage.getAlarm();
      expect(alarm).toBeGreaterThan(Date.now() + 170_000);
      expect(alarm).toBeLessThanOrEqual(Date.now() + 180_000);
    });
  });

  it('a task armed after the last full tick runs at its time', async () => {
    await withObject('fast-path-task', {}, async (h) => {
      await verifiedCopy(h);
      attachSocket(h);
      await h.storage.put('meta:housekeepingAt', Date.now() + 5 * DAY_MS);
      const scheduler = h.field('taskScheduler');
      const ticks = recordCalls(scheduler, 'onAlarm');

      await armHook(scheduler)(Date.now() + 500);
      expect(
        await h.storage.get<number>('meta:housekeepingAt'),
      ).toBeLessThanOrEqual(Date.now() + 500);
      await h.fireAlarm();

      expect(ticks).toHaveLength(1);
    });
  });

  it('a flush retry armed after the last full tick uploads at its time', async () => {
    await withObject('fast-path-flush-retry', {}, async (h) => {
      await verifiedCopy(h);
      attachSocket(h);
      await h.writeTurn('second');
      await h.call('markDirty');
      await h.storage.put('meta:housekeepingAt', Date.now() + 5 * DAY_MS);

      await h.call('scheduleFlushRetry', Date.now() + 300);
      await h.fireAlarm();

      expect(h.store.save).toHaveBeenCalledTimes(2);
      expect(h.field('dirty')).toBe(false);
    });
  });

  it('a run keep-alive armed before a reset boots the next instance to recover', async () => {
    await withObject('fast-path-recovery', {}, async (h) => {
      await verifiedCopy(h);
      await h.storage.put('meta:housekeepingAt', Date.now() + 5 * DAY_MS);
      await armHook(h.field('runs'))(Date.now() + 300);
      await h.settle();
      await h.restart();
      attachSocket(h);

      await h.fireAlarm();

      expect(h.db()).not.toBeNull();
    });
  });

  it('a deadline armed while a full tick runs is not overwritten by its housekeeping write', async () => {
    await withObject('tick-floor', {}, async (h) => {
      await verifiedCopy(h);
      attachSocket(h);
      const scheduler = h.field('taskScheduler');
      const arm = armHook(scheduler);
      Reflect.set(scheduler as object, 'onAlarm', async () => {
        await arm(Date.now() + 400);
        return null;
      });
      Reflect.set(scheduler as object, 'nextWakeAt', async () => null);
      await h.storage.put('meta:housekeepingAt', Date.now());

      await h.fireAlarm();

      expect(
        await h.storage.get<number>('meta:housekeepingAt'),
      ).toBeLessThanOrEqual(Date.now() + 400);
      expect(await h.storage.getAlarm()).toBeLessThanOrEqual(Date.now() + 400);
    });
  });
});

describe('boot', () => {
  it('skips the whole-file hash when no legacy copy can be left to remove', async () => {
    const legacyStore = fakeOwnerStore({ legacy: async () => null });
    await withObject('boot-no-hash', { store: legacyStore }, async (h) => {
      await verifiedCopy(h);
      // The upload removed the legacy copy. A user whose removal failed
      // then (a gateway outage) still has one to remove:
      expect(legacyStore.removeLegacyCopy).toHaveBeenCalledTimes(1);
      await h.storage.delete('meta:legacyCleared');
      const checksum = vi.spyOn(DoSqliteDatabase.prototype, 'checksum');
      const reads = vi.spyOn(DoSqliteDatabase.prototype, 'get');
      try {
        // A legacy copy may still exist: verified once, then removed.
        await h.restart();
        await h.ready();
        expect(checksum).toHaveBeenCalledTimes(1);
        expect(legacyStore.removeLegacyCopy).toHaveBeenCalledTimes(2);
        expect(await h.storage.get('meta:legacyCleared')).toBe(true);

        checksum.mockClear();
        reads.mockClear();
        await h.restart();
        await h.ready();
        expect(checksum).not.toHaveBeenCalled();
        // One existence query for "does the copy hold turns", no counts.
        const turnQueries = reads.mock.calls
          .map(([sql]) => sql)
          .filter((sql) => sql.includes('FROM checkpoints'));
        expect(turnQueries).toEqual([
          'SELECT 1 AS one FROM checkpoints LIMIT 1',
        ]);
      } finally {
        checksum.mockRestore();
        reads.mockRestore();
      }
    });
  });

  it('never hashes on boot for a store without a legacy source', async () => {
    await withObject('boot-no-legacy-source', {}, async (h) => {
      await verifiedCopy(h);
      const checksum = vi.spyOn(DoSqliteDatabase.prototype, 'checksum');
      try {
        await h.restart();
        await h.ready();
        expect(checksum).not.toHaveBeenCalled();
      } finally {
        checksum.mockRestore();
      }
    });
  });

  it('keeps unflushed local turns when the upstream file changed', async () => {
    await withObject('boot-etag-dirty', {}, async (h) => {
      await verifiedCopy(h);
      await h.writeTurn('unsaved');
      await h.call('markDirty');
      await h.restart();
      h.store.load.mockClear();
      h.store.upstream.etag = 'etag-replaced-upstream';

      await h.ready();

      expect(h.store.load).not.toHaveBeenCalled();
      expect(h.field('dirty')).toBe(true);
      expect(await h.storage.get('meta:dirty')).toBe(true);
      const unsaved = await h.saver().getTuple({
        configurable: { thread_id: 'unsaved', checkpoint_ns: '' },
      });
      expect(unsaved).toBeDefined();
    });
  });

  it('keeps a turn that ended without its dirty mark when the upstream file changed', async () => {
    await withObject('boot-etag-unmarked', {}, async (h) => {
      await verifiedCopy(h);
      // A turn that died mid-way: checkpoints committed, no mark.
      await h.writeTurn('unmarked');
      await h.restart();
      h.store.load.mockClear();
      h.store.upstream.etag = 'etag-replaced-upstream';

      await h.ready();

      expect(h.store.load).not.toHaveBeenCalled();
      expect(h.field('dirty')).toBe(true);
    });
  });

  it('re-imports a changed upstream file over a clean copy', async () => {
    await withObject('boot-etag-clean', {}, async (h) => {
      await verifiedCopy(h);
      await h.restart();
      h.store.load.mockClear();
      h.store.upstream.etag = 'etag-replaced-upstream';

      await h.ready();

      expect(h.store.load).toHaveBeenCalledTimes(1);
      expect(h.field('reloadedFromOwnerStore')).toBe(true);
      expect(await h.storage.get('meta:ownerEtag')).toBe(
        'etag-replaced-upstream',
      );
    });
  });

  it('a boot that fails after opening the database leaves one connection and a re-bootable object', async () => {
    await withObject('boot-fails-after-open', {}, async (h) => {
      await verifiedCopy(h);
      const openFiles = h.db()?.vfsStats().openFiles;
      await h.restart();
      const warm = vi
        .spyOn(h.core, 'warm')
        .mockRejectedValueOnce(new Error('getTools failed'));

      await expect(h.ready()).rejects.toThrow('getTools failed');
      expect(h.db()).toBeNull();
      expect(h.field('taskScheduler')).toBeNull();

      await h.ready();
      expect(warm).toHaveBeenCalledTimes(2);
      expect(h.db()?.vfsStats().openFiles).toBe(openFiles);
    });
  });

  it('an alarm whose boot failed after opening the database boots again on the retry', async () => {
    await withObject('boot-fails-alarm', {}, async (h) => {
      await verifiedCopy(h);
      await h.restart();
      vi.spyOn(h.core, 'warm').mockRejectedValueOnce(
        new Error('getTools failed'),
      );

      await h.fireAlarm();
      expect(h.db()).toBeNull();
      const retry = await h.storage.getAlarm();
      expect(retry).toBeGreaterThan(Date.now() + 50_000);
      expect(retry).toBeLessThanOrEqual(Date.now() + 60_000);

      await h.fireAlarm();
      expect(h.db()).not.toBeNull();
      expect(h.field('taskScheduler')).not.toBeNull();
    });
  });

  it('refuses to start empty when the owner copy cannot be loaded, and stays re-bootable', async () => {
    await withObject('boot-load-fails', {}, async (h) => {
      h.store.load.mockRejectedValue(new Error('VFS unreachable'));
      await expect(h.ready()).rejects.toThrow();
      expect(h.db()).toBeNull();
      expect(await fileSizeOnDisk(h)).toBe(0);

      h.store.load.mockResolvedValue(null);
      await h.ready();
      expect(h.db()).not.toBeNull();
    });
  }, 30_000);

  it.each([
    { label: 'a short file', bytes: 40 },
    { label: 'a file with a foreign header', bytes: 4096 },
  ])(
    'an owner copy that is not a database ($label) fails the boot and leaves the object empty',
    async ({ bytes }) => {
      await withObject(`boot-corrupt-${bytes}`, {}, async (h) => {
        h.store.upstream.file = new Uint8Array(bytes).fill(0x41);
        await expect(h.ready()).rejects.toThrow();
        expect(h.db()).toBeNull();
        expect(await fileSizeOnDisk(h)).toBe(0);
        // Fixed upstream: the next request boots normally.
        h.store.upstream.file = null;
        await h.ready();
        expect(h.db()).not.toBeNull();
      });
    },
  );

  it('remembers that no legacy copy is usable, so later boots skip the gateway', async () => {
    const legacy = vi.fn(async (): Promise<OwnerCopy | null> => null);
    const store = fakeOwnerStore({ legacy });
    await withObject('boot-legacy-absent', { store }, async (h) => {
      await h.ready();
      expect(legacy).toHaveBeenCalledTimes(1);
      expect(await h.storage.get('meta:legacyUnusable')).toBe(true);
      await h.restart();
      await h.ready();
      expect(legacy).toHaveBeenCalledTimes(1);
    });
  });

  it('remembers a legacy copy without turns and adopts one with turns', async () => {
    let legacyBytes: Uint8Array | null = null;
    const legacy = vi.fn(
      async (): Promise<OwnerCopy | null> =>
        legacyBytes
          ? {
              stream: streamOfBytes(legacyBytes),
              etag: 'legacy',
              fromLegacy: true,
            }
          : null,
    );
    const store = fakeOwnerStore({ legacy });
    await withObject('boot-legacy-empty', { store }, async (h) => {
      await h.ready();
      // An empty legacy file: tried, put back, remembered.
      legacyBytes = (await h.db()?.export()) ?? null;
      await h.storage.delete('meta:legacyUnusable');
      await h.restart();
      await h.ready();
      expect(legacy).toHaveBeenCalledTimes(2);
      expect(await h.storage.get('meta:legacyUnusable')).toBe(true);
      await h.restart();
      await h.ready();
      expect(legacy).toHaveBeenCalledTimes(2);
    });
  });
});

describe('size points (DO_SIZE_ANALYTICS)', () => {
  type SizePoint = {
    indexes?: string[];
    blobs?: string[];
    doubles?: number[];
  };
  const sizeDataset = () => {
    const points: SizePoint[] = [];
    return {
      points,
      binding: {
        writeDataPoint: (point: SizePoint) => {
          points.push(point);
        },
      },
    };
  };
  const databaseSize = (h: UserObjectHarness): number =>
    h.ctx.storage.sql.databaseSize;

  it('writes the object size once ready, never anything personal', async () => {
    const { points, binding } = sizeDataset();
    await withObject(
      'size-points-ready',
      { env: { DO_SIZE_ANALYTICS: binding } },
      async (h) => {
        await h.ready();
        expect(points).toEqual([
          {
            indexes: ['UserOracleDO'],
            blobs: ['size', 'UserOracleDO', h.ctx.id.toString(), 'v1'],
            doubles: [databaseSize(h), 1],
          },
        ]);
        expect(points[0]?.blobs?.[2]).toMatch(/^[0-9a-f]{64}$/);
        expect(points[0]?.doubles?.[0]).toBeGreaterThan(0);
        expect(JSON.stringify(points)).not.toContain('did:');
        // A second request within the hour, a few KB bigger: throttled.
        await h.writeTurn();
        await h.ready();
        await h.call('markDirty');
        expect(points).toHaveLength(1);
      },
    );
  });

  it('writes the size again from the flush once the hour is up', async () => {
    const { points, binding } = sizeDataset();
    const realNow = Date.now.bind(Date);
    await withObject(
      'size-points-flush',
      { env: { DO_SIZE_ANALYTICS: binding } },
      async (h) => {
        await h.ready();
        await h.writeTurn();
        expect(points).toHaveLength(1);
        const later = vi
          .spyOn(Date, 'now')
          .mockImplementation(() => realNow() + 61 * 60_000);
        try {
          await h.call('flushToOwnerStore');
        } finally {
          later.mockRestore();
        }
        expect(h.store.save).toHaveBeenCalledTimes(1);
        expect(points).toHaveLength(2);
        expect(points[1]).toEqual({
          indexes: ['UserOracleDO'],
          blobs: ['size', 'UserOracleDO', h.ctx.id.toString(), 'v1'],
          doubles: [databaseSize(h), 1],
        });
      },
    );
  });

  it('boots and flushes as before without the binding or with a failing one', async () => {
    await withObject('size-points-unbound', {}, async (h) => {
      await verifiedCopy(h);
    });
    const throwing = {
      writeDataPoint: vi.fn(() => {
        throw new Error('Analytics Engine down');
      }),
    };
    await withObject(
      'size-points-throwing',
      { env: { DO_SIZE_ANALYTICS: throwing } },
      async (h) => {
        await verifiedCopy(h);
        expect(throwing.writeDataPoint).toHaveBeenCalledTimes(1);
      },
    );
  });
});

describe('delegations', () => {
  const as = (ucanDelegation: string) =>
    ({ userDid: USER_DID, ucanDelegation }) as const;

  it('alternating delegations of two clients never flush early without a recorded failure', async () => {
    await withObject('delegation-alternating', {}, async (h) => {
      await verifiedCopy(h);
      await h.writeTurn('pending');
      await h.call('markDirty');
      for (const raw of ['client-a', 'client-b', 'client-a', 'client-b'])
        await h.call('ready', as(raw));
      await h.settle();
      await Promise.resolve(h.field('flushInFlight')).catch(() => undefined);
      expect(h.store.save).toHaveBeenCalledTimes(1);
      expect(h.field('dirty')).toBe(true);
    });
  });

  it('a new delegation after a failed flush uploads at once and clears the failure streak', async () => {
    await withObject('delegation-after-failure', {}, async (h) => {
      await verifiedCopy(h);
      await h.writeTurn('pending');
      await h.call('markDirty');
      await h.storage.put('meta:flushFailures', 2);

      await h.call('ready', as('fresh-grant'));
      await h.settle();
      await vi.waitFor(() => expect(h.store.save).toHaveBeenCalledTimes(2));
      expect(await h.storage.get('meta:flushFailures')).toBeUndefined();
    });
  });

  /** A dirty copy whose due upload fails for want of a delegation. */
  async function waitingForDelegation(h: UserObjectHarness): Promise<number> {
    await verifiedCopy(h);
    await h.writeTurn('pending');
    await h.call('markDirty');
    h.store.save.mockImplementationOnce(async () => {
      throw new VfsNoDelegationError(USER_DID, 'no-delegation');
    });
    // `markDirty` arms the daily deadline in the background: let it land
    // before the deadline is brought forward to now.
    await vi.waitFor(async () =>
      expect(await h.storage.get('meta:flushAt')).toEqual(expect.any(Number)),
    );
    await h.call('scheduleFlushRetry', Date.now());
    await h.storage.put('meta:housekeepingAt', Date.now());
    await h.fireAlarm();
    expect(h.store.save).toHaveBeenCalledTimes(2);
    return h.store.save.mock.calls.length;
  }

  it('a flush without a delegation waits for one instead of retrying every 10 minutes', async () => {
    await withObject('delegation-missing-waits', {}, async (h) => {
      const saves = await waitingForDelegation(h);

      expect(
        await h.storage.get<{ reason: string; since: number }>(
          'meta:flushWaitsForDelegation',
        ),
      ).toMatchObject({
        reason: expect.stringContaining('has not deposited a delegation'),
        since: expect.any(Number),
      });
      expect(await h.storage.get('meta:flushAt')).toBeUndefined();
      expect(await h.storage.get('meta:flushFailures')).toBeUndefined();
      expect(h.field('dirty')).toBe(true);
      // No 10-minute retry: the next wake is the idle horizon, days away.
      expect(await h.storage.getAlarm()).toBeGreaterThan(Date.now() + DAY_MS);
      // A wake for anything else does not try the upload again.
      await h.fireAlarm();
      expect(h.store.save).toHaveBeenCalledTimes(saves);
      expect(
        (await h.call('storageStatus')) as Record<string, unknown>,
      ).toMatchObject({
        flushWaitsForDelegation: {
          reason: expect.stringContaining('has not deposited a delegation'),
        },
      });
    });
  });

  it('a request carrying a delegation uploads the copy that waited for one', async () => {
    await withObject('delegation-waiting-request', {}, async (h) => {
      const saves = await waitingForDelegation(h);

      await h.call('ready', as('fresh-grant'));
      await h.settle();
      await vi.waitFor(() =>
        expect(h.store.save).toHaveBeenCalledTimes(saves + 1),
      );
      await Promise.resolve(h.field('flushInFlight')).catch(() => undefined);
      expect(
        await h.storage.get('meta:flushWaitsForDelegation'),
      ).toBeUndefined();
      expect(h.field('dirty')).toBe(false);
    });
  });

  it('a deposited delegation (POST /delegation) uploads the copy that waited for one', async () => {
    await withObject('delegation-waiting-deposit', {}, async (h) => {
      const saves = await waitingForDelegation(h);

      await h.call('setDelegation', USER_DID, 'deposited-grant');
      await h.settle();
      await vi.waitFor(() =>
        expect(h.store.save).toHaveBeenCalledTimes(saves + 1),
      );
      await Promise.resolve(h.field('flushInFlight')).catch(() => undefined);
      expect(
        await h.storage.get('meta:flushWaitsForDelegation'),
      ).toBeUndefined();
      expect(h.field('dirty')).toBe(false);
    });
  });

  it('stores a delegation once, not on every request that carries it', async () => {
    await withObject('delegation-stored-once', {}, async (h) => {
      await h.ready();
      const puts = vi.spyOn(h.storage, 'put');
      try {
        for (let i = 0; i < 3; i++) await h.call('ready', as('same'));
        const delegationWrites = puts.mock.calls.filter(
          ([key]) => typeof key === 'string' && key === 'meta:delegation',
        );
        expect(delegationWrites).toHaveLength(1);
        expect(
          await h.storage.get<{ raw: string }>('meta:delegation'),
        ).toMatchObject({ raw: 'same' });
      } finally {
        puts.mockRestore();
      }
    });
  });
});

describe("the user's Matrix id", () => {
  it('falls back to the oracle homeserver when Blocksync does not answer in time', async () => {
    const fetch = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(init.signal?.reason),
          );
        }),
    );
    vi.stubGlobal('fetch', fetch);
    try {
      await withObject(
        'matrix-id-timeout',
        {
          env: {
            BLOCKSYNC_GRAPHQL_URL: 'https://blocksync.invalid/graphql',
            MATRIX_HOMESERVER_NAME: 'oracle.example',
          },
        },
        async (h) => {
          const started = Date.now();
          expect(await h.call('resolveMatrixUserId', USER_DID)).toBe(
            '@did-ixo-lifecycle:oracle.example',
          );
          expect(Date.now() - started).toBeLessThan(5_000);
          expect(fetch).toHaveBeenCalledTimes(1);
          // The fallback is remembered (and re-resolved after its TTL).
          expect(await h.call('resolveMatrixUserId', USER_DID)).toBe(
            '@did-ixo-lifecycle:oracle.example',
          );
          expect(fetch).toHaveBeenCalledTimes(1);
        },
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/** The booted object's session store. */
function sessionsOf(h: UserObjectHarness): SessionsStore {
  const sessions = h.field('sessions');
  if (!(sessions instanceof SessionsStore)) throw new Error('not booted');
  return sessions;
}

async function newSession(h: UserObjectHarness, sessionId: string) {
  return sessionsOf(h).createSession({
    sessionId,
    oracleName: 'Test',
    oracleDid: 'did:ixo:oracle1',
    oracleEntityDid: 'did:ixo:oracle1',
  });
}

/** Route the object's session-title model to `invoke`. */
function titleModel(
  h: UserObjectHarness,
  invoke: (
    prompt: string,
    options?: { signal?: AbortSignal },
  ) => Promise<{
    content: string;
  }>,
) {
  const model = { invoke: vi.fn(invoke) };
  const ambient = h.field('ambient');
  if (typeof ambient !== 'object' || ambient === null)
    throw new Error('not booted');
  Reflect.set(h.host, 'ambient', { ...ambient, llm: { get: () => model } });
  return model;
}

const exchange = [new HumanMessage('Plan my week'), new AIMessage('Sure.')];

describe('session titles', () => {
  it('a title model that never answers does not hold the turn, and the turn abort ends it', async () => {
    await withObject('title-hanging', {}, async (h) => {
      installTimerTracker();
      await h.ready();
      await newSession(h, 's1');
      // A provider that ignores the abort signal entirely.
      const model = titleModel(h, () => new Promise(() => undefined));
      const turn = new AbortController();

      await h.call('afterTurn', 's1', exchange, { kind: 'agent' }, turn.signal);
      await vi.waitFor(() => expect(model.invoke).toHaveBeenCalledTimes(1));
      expect(model.invoke.mock.calls[0]?.[1]?.signal).toBeInstanceOf(
        AbortSignal,
      );
      expect(
        pendingTimers().filter((timer) => timer.delayMs === 15_000),
      ).toHaveLength(1);

      turn.abort(new Error('user stopped'));
      await h.settle();
      expect((await sessionsOf(h).getSession('s1'))?.title).toBe(
        UNTITLED_SESSION,
      );
      expect(
        pendingTimers().filter((timer) => timer.delayMs === 15_000),
      ).toEqual([]);
    });
  });

  it('titles the session in the background once the model answers', async () => {
    await withObject('title-background', {}, async (h) => {
      await h.ready();
      await newSession(h, 's1');
      let answer: (title: { content: string }) => void = () => undefined;
      titleModel(
        h,
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      );

      await h.call('afterTurn', 's1', exchange, { kind: 'agent' });
      expect((await sessionsOf(h).getSession('s1'))?.title).toBe(
        UNTITLED_SESSION,
      );

      answer({ content: '"Weekly plan"' });
      await h.settle();
      expect((await sessionsOf(h).getSession('s1'))?.title).toBe('Weekly plan');
      expect(h.field('dirty')).toBe(true);
    });
  });
});

describe('storage operations per request and turn', () => {
  it('a second turn of a warm object writes nothing to the KV storage', async () => {
    await withObject(
      'storage-ops',
      { env: { MATRIX_HOMESERVER_NAME: 'oracle.example' } },
      async (h) => {
        await h.ready();
        const puts = vi.spyOn(h.storage, 'put');
        const deletes = vi.spyOn(h.storage, 'delete');
        const identity = { userDid: USER_DID, ucanDelegation: 'grant' };
        /** What one non-streamed HTTP turn asks of the object. */
        const turn = async (): Promise<string[]> => {
          puts.mockClear();
          await h.call('ready', identity); // fetch
          await h.call('ready', identity); // runTurn
          await h.call('resolveMatrixUserId', USER_DID); // prepareTurn
          await h.call('markDirty'); // afterTurn
          await h.call('ready', identity); // listMessages
          await h.settle();
          await Promise.resolve(Reflect.get(h.host, 'alarmArm'));
          return puts.mock.calls.map(([key]) => String(key));
        };
        try {
          const first = await turn();
          expect(new Set(first)).toEqual(
            new Set(['meta:delegation', 'meta:dirty', 'meta:flushAt']),
          );
          expect(first).toHaveLength(3);
          expect(await turn()).toEqual([]);
          expect(deletes).not.toHaveBeenCalled();
          // The upload is still scheduled for the first write's deadline.
          const flushAt = await h.storage.get<number>('meta:flushAt');
          expect(await h.storage.getAlarm()).toBeLessThanOrEqual(flushAt ?? 0);
        } finally {
          puts.mockRestore();
          deletes.mockRestore();
        }
      },
    );
  });
});

describe('turn preparation', () => {
  it('a build that fails part-way leaves no turn timer and no abort entry behind', async () => {
    await withObject('prepare-fails', {}, async (h) => {
      installTimerTracker();
      await h.ready();
      Reflect.set(h.host, 'contextWindows', {
        resolve: async () => ({
          model: 'test',
          tokens: 100_000,
          origin: 'default',
        }),
      });
      Reflect.set(h.host, 'resolveMatrixUserId', async () => {
        throw new Error('storage unavailable');
      });
      const durationMs = turnLimitsFromEnv(h.core.validatedEnv).durationMs;
      const abortController = new AbortController();

      await expect(
        h.call(
          'prepareTurn',
          {
            identity: { userDid: USER_DID },
            sessionId: 's1',
            message: 'hello',
            client: 'portal',
            requestId: 'r1',
          },
          { message: 'hello' },
          {
            runId: 'run-1',
            abortController,
            resumed: false,
            continuation: null,
          },
        ),
      ).rejects.toThrow('storage unavailable');

      expect(
        pendingTimers().filter((timer) => timer.delayMs === durationMs),
      ).toEqual([]);
      const aborts = h.field('aborts');
      expect(aborts instanceof Map && aborts.has('s1')).toBe(false);
    });
  });
});

describe('deleting a session', () => {
  it('ends the running run and the one queued behind it before the rows go', async () => {
    await withObject('delete-session-runs', {}, async (h) => {
      await h.ready();
      await newSession(h, 's1');
      const runs = h.field('runs');
      if (!(runs instanceof RunCoordinator)) throw new Error('not booted');
      const started: string[] = [];
      Reflect.set(h.host, 'runAttempt', async (live: LiveRun) => {
        started.push(live.runId);
        // The graph's first step, then work until aborted.
        await h.writeTurn('s1');
        await new Promise((resolve) =>
          live.abort.signal.addEventListener('abort', resolve),
        );
        return { status: 'aborted', text: '' };
      });
      const begin = (runId: string, multitask: 'interrupt' | 'enqueue') =>
        runs.begin({
          runId,
          sessionId: 's1',
          requestId: runId,
          client: 'portal',
          request: JSON.stringify({
            turn: {
              identity: { userDid: USER_DID },
              sessionId: 's1',
              message: 'hi',
              client: 'portal',
              requestId: runId,
            },
          }),
          multitask,
        });
      const first = await begin('run-1', 'interrupt');
      await vi.waitFor(() => expect(started).toEqual(['run-1']));
      const second = await begin('run-2', 'enqueue');
      expect(second.queued).toBe(true);

      expect(await h.call('deleteSession', { userDid: USER_DID }, 's1')).toBe(
        true,
      );
      await Promise.all([first.live.done, second.live.done]);
      await h.settle();

      expect(started).toEqual(['run-1']);
      expect((await second.live.done).status).toBe('aborted');
      expect(await sessionsOf(h).getSession('s1')).toBeUndefined();
      expect(
        await h.saver().getTuple({
          configurable: { thread_id: 's1', checkpoint_ns: '' },
        }),
      ).toBeUndefined();
    });
  });

  it('deleting an unknown session changes nothing', async () => {
    await withObject('delete-session-unknown', {}, async (h) => {
      await verifiedCopy(h);
      expect(
        await h.call('deleteSession', { userDid: USER_DID }, 'missing'),
      ).toBe(false);
      expect(h.field('dirty')).toBe(false);
    });
  });
});

const portalTurn: TurnRequest = {
  identity: { userDid: USER_DID, timezone: 'Africa/Johannesburg' },
  sessionId: 's1',
  message: 'What is on today?',
  client: 'portal',
  requestId: 'r1',
};

/** A booted object whose model lookups stay offline. */
async function bootedForTurns(h: UserObjectHarness) {
  await h.ready();
  const resolve = vi.fn(async (model: string) => ({
    model,
    tokens: 100_000,
    origin: 'default',
  }));
  Reflect.set(h.host, 'contextWindows', {
    resolve,
    learnFromError: () => undefined,
  });
  const router = vi.fn(async (_input: Record<string, unknown>) => undefined);
  Reflect.set(h.host, 'capabilityRouter', router);
  return { resolve, router };
}

function attemptRun(runId = 'run-1') {
  return {
    runId,
    abortController: new AbortController(),
    resumed: false,
    continuation: null,
  };
}

/** The first message of a prepared turn's graph input. */
function inputMessage(prepared: unknown): HumanMessage {
  if (typeof prepared !== 'object' || prepared === null)
    throw new Error('no prepared turn');
  const input: unknown = Reflect.get(prepared, 'stateInput');
  const messages: unknown =
    typeof input === 'object' && input !== null
      ? Reflect.get(input, 'messages')
      : undefined;
  const first: unknown = Array.isArray(messages) ? messages[0] : undefined;
  if (!(first instanceof HumanMessage)) throw new Error('no input message');
  return first;
}

async function disposeTurn(h: UserObjectHarness, prepared: unknown) {
  if (typeof prepared === 'object' && prepared !== null)
    await h.call(
      'runTurnDisposables',
      Reflect.get(prepared, 'turnDisposables'),
    );
}

describe('turn preparation wiring', () => {
  it("puts the turn's exact time on the user's message, recorded so it can be taken off", async () => {
    await withObject('turn-time-note', {}, async (h) => {
      await bootedForTurns(h);
      const prepared = await h.call(
        'prepareTurn',
        portalTurn,
        { message: portalTurn.message },
        attemptRun(),
      );
      const message = inputMessage(prepared);
      const note = message.additional_kwargs[TURN_TIME_NOTE_KWARG];
      expect(typeof note).toBe('string');
      expect(message.content).toBe(`${String(note)}\n\n${portalTurn.message}`);
      // The note is the instant the prompt was built for.
      const timestamp = message.additional_kwargs.timestamp;
      expect(note).toBe(
        renderTurnTimeNote(
          new Date(String(timestamp)),
          portalTurn.identity.timezone,
        ),
      );
      await disposeTurn(h, prepared);
    });
  });

  const adEntryPoint = {
    kind: 'ad' as const,
    provider: 'meta' as const,
    sentAt: Date.now() - 2_000,
    sourceType: 'ad',
    sourceId: '120252638173670287',
    sourceUrl: 'https://fb.me/91x4AM4CH',
    headline: 'Chat with us',
    body: 'Internal test ad for a WhatsApp chat link. Please ignore.',
    mediaType: 'image',
    imageUrl:
      'https://interncache-ldc.fbcdn.net/v/t45.1600-4/ad_n.jpg?oe=6B01DE60',
    ctwaClid: 'AfjK-4OyWoOufgO2Ynmc',
    welcomeMessageText: 'Hi! Please let us know how we can help you.',
  };
  const adTurn: TurnRequest = {
    identity: { userDid: USER_DID },
    sessionId: 's1',
    message: 'Hi, I saw your ad',
    client: 'channel',
    requestId: 'wa:ad',
    channel: {
      provider: 'whatsapp',
      bindingId: 'chb_ad',
      bindingRevision: 2,
      remoteMessageRef: `hmac:${'b'.repeat(64)}`,
      providerSentAt: adEntryPoint.sentAt,
      entryPoint: adEntryPoint,
    },
  };

  it('names the app a message was sent from, for that message only and never off a channel', async () => {
    const seen: unknown[] = [];
    const reader = makePlugin({ name: 'app-reader' });
    reader.getRequestTools = (ctx) => {
      seen.push(ctx.session.hostApp);
      return [];
    };
    await withObject('turn-host-app', { plugins: [reader] }, async (h) => {
      await bootedForTurns(h);
      const portal = {
        identity: { userDid: USER_DID },
        sessionId: 's1',
        message: 'Set up an ask',
        client: 'portal' as const,
      };
      const turns: TurnRequest[] = [
        {
          ...portal,
          requestId: 'in-asks',
          metadata: JSON.stringify({ hostApp: 'asks', page: '/me' }),
        },
        // The same conversation, from the Portal.
        { ...portal, requestId: 'in-portal' },
        {
          ...portal,
          requestId: 'in-another',
          metadata: JSON.stringify({ hostApp: 'elsewhere' }),
        },
        {
          ...adTurn,
          requestId: 'wa:app',
          metadata: JSON.stringify({ hostApp: 'asks' }),
        },
      ];
      for (const turn of turns) {
        const prepared = await h.call(
          'prepareTurn',
          turn,
          { message: turn.message },
          attemptRun(),
        );
        // Not state: nothing of it is checkpointed for a later message.
        if (typeof prepared !== 'object' || prepared === null)
          throw new Error('no prepared turn');
        expect(Reflect.get(prepared, 'stateInput')).not.toHaveProperty(
          'hostApp',
        );
        await disposeTurn(h, prepared);
      }
      expect(seen).toEqual(['asks', undefined, undefined, undefined]);
    });
  });

  it("hands a channel turn's ad entry point to plugin code only, the same on a resumed attempt", async () => {
    const seen: unknown[] = [];
    const reader = makePlugin({ name: 'ad-reader' });
    reader.getRequestTools = (ctx) => {
      seen.push(ctx.session.channel);
      return [];
    };
    await withObject('turn-entry-point', { plugins: [reader] }, async (h) => {
      await bootedForTurns(h);
      const prepared = await h.call(
        'prepareTurn',
        adTurn,
        { message: adTurn.message },
        attemptRun(),
      );
      expect(seen).toEqual([
        {
          provider: 'whatsapp',
          bindingId: 'chb_ad',
          bindingRevision: 2,
          providerSentAt: adEntryPoint.sentAt,
          entryPoint: adEntryPoint,
        },
      ]);
      // Nothing of the ad reaches the model's input (the message, its
      // kwargs, the rest of the graph input) or the trace metadata.
      const message = inputMessage(prepared);
      expect(visibleText(message)).toBe(adTurn.message);
      if (typeof prepared !== 'object' || prepared === null)
        throw new Error('no prepared turn');
      const graphInput = JSON.stringify(Reflect.get(prepared, 'stateInput'));
      // The graph config carries it only in `context`, the runtime context
      // plugin code reads; never in what LangSmith records with a run.
      const config: unknown = Reflect.get(prepared, 'config');
      if (typeof config !== 'object' || config === null)
        throw new Error('no graph config');
      const traced = JSON.stringify({
        metadata: Reflect.get(config, 'metadata'),
        configurable: Reflect.get(config, 'configurable'),
      });
      for (const value of [
        adEntryPoint.sourceId,
        adEntryPoint.sourceUrl,
        adEntryPoint.headline,
        adEntryPoint.body,
        adEntryPoint.imageUrl,
        adEntryPoint.ctwaClid,
        adEntryPoint.welcomeMessageText,
      ]) {
        expect(graphInput).not.toContain(value);
        expect(traced).not.toContain(value);
      }
      expect(JSON.stringify(message.additional_kwargs)).not.toContain(
        'entryPoint',
      );
      await disposeTurn(h, prepared);

      // A resumed attempt reads the request back from the run row, written
      // by the channel host's own `begin` (the attempt it starts is a stub).
      Reflect.set(h.host, 'runAttempt', async () => ({
        status: 'finished',
        text: '',
      }));
      const channelTurns: unknown = h.field('channelTurns');
      if (typeof channelTurns !== 'object' || channelTurns === null)
        throw new Error('no channel turns');
      const channelHost: unknown = Reflect.get(channelTurns, 'host');
      if (typeof channelHost !== 'object' || channelHost === null)
        throw new Error('no channel host');
      const begun: unknown = await Reflect.apply(
        Reflect.get(channelHost, 'begin'),
        channelHost,
        ['run-ad', adTurn],
      );
      if (typeof begun !== 'object' || begun === null)
        throw new Error('no run record');
      const runStore = h.field('runStore');
      if (!(runStore instanceof RunStore)) throw new Error('no run store');
      const row = await runStore.get('run-ad');
      if (!row) throw new Error('no stored run');
      const stored = JSON.parse(row.request) as ReturnType<
        typeof storedRunRequest
      >;
      expect(stored.turn.channel?.entryPoint).toEqual(adEntryPoint);
      const resumed = await h.call(
        'prepareTurn',
        stored.turn,
        { message: adTurn.message },
        { ...attemptRun('run-2'), resumed: true },
      );
      expect(seen).toHaveLength(2);
      expect(seen[1]).toEqual(seen[0]);
      await disposeTurn(h, resumed);
    });
  });

  it("never shows the ad to the model: the request the model gets holds the person's words only", async () => {
    const requests: BaseMessage[][] = [];
    class RecordingModel extends BaseChatModel {
      _llmType(): string {
        return 'recording';
      }
      override bindTools(): this {
        return this;
      }
      async _generate(messages: BaseMessage[]): Promise<ChatResult> {
        requests.push(messages);
        const message = new AIMessage('Welcome!');
        return { generations: [{ text: 'Welcome!', message }] };
      }
    }
    const model = new RecordingModel({});
    await withObject('turn-entry-point-model', {}, async (h) => {
      await bootedForTurns(h);
      const ambient = h.field('ambient');
      if (typeof ambient !== 'object' || ambient === null)
        throw new Error('not booted');
      Reflect.set(h.host, 'ambient', { ...ambient, llm: { get: () => model } });
      const prepared = await h.call(
        'prepareTurn',
        adTurn,
        { message: adTurn.message },
        attemptRun(),
      );
      if (typeof prepared !== 'object' || prepared === null)
        throw new Error('no prepared turn');
      const agent: unknown = Reflect.get(prepared, 'agent');
      if (typeof agent !== 'object' || agent === null)
        throw new Error('no agent');
      await Reflect.apply(Reflect.get(agent, 'invoke'), agent, [
        Reflect.get(prepared, 'stateInput'),
        Reflect.get(prepared, 'config'),
      ]);
      expect(requests.length).toBeGreaterThan(0);
      const seenByModel = JSON.stringify(
        requests.map((messages) =>
          messages.map((message) => ({
            type: message.type,
            content: message.content,
            additional_kwargs: message.additional_kwargs,
          })),
        ),
      );
      // The system prompt and the person's words are there; the ad is not.
      expect(requests[0]?.[0]?.type).toBe('system');
      expect(seenByModel).toContain(adTurn.message);
      for (const value of [
        adEntryPoint.sourceId,
        adEntryPoint.sourceUrl,
        adEntryPoint.headline,
        adEntryPoint.body,
        adEntryPoint.imageUrl,
        adEntryPoint.ctwaClid,
        adEntryPoint.welcomeMessageText,
      ])
        expect(seenByModel).not.toContain(value);
      await disposeTurn(h, prepared);
    });
  });

  it("keeps a supplied-context task's input exactly as supplied", async () => {
    await withObject('turn-time-note-supplied', {}, async (h) => {
      await bootedForTurns(h);
      Reflect.set(h.host, 'taskScheduler', {
        assertTurnProfile: async () => undefined,
        isRestrictedSession: async () => true,
      });
      const prepared = await h.call(
        'prepareTurn',
        {
          ...portalTurn,
          sessionId: 'task:brief',
          executionProfile: 'supplied-context-markdown',
        },
        { message: portalTurn.message },
        attemptRun(),
      );
      const message = inputMessage(prepared);
      expect(message.content).toBe(portalTurn.message);
      expect(message.additional_kwargs[TURN_TIME_NOTE_KWARG]).toBeUndefined();
      await disposeTurn(h, prepared);
    });
  });

  it('a resumed attempt hands the graph no new message, so no second note', async () => {
    await withObject('turn-time-note-resumed', {}, async (h) => {
      await bootedForTurns(h);
      await newSession(h, 's1');
      const original: unknown = Reflect.get(h.host, 'prepareTurn');
      if (typeof original !== 'function') throw new Error('no prepareTurn');
      const handed: unknown[] = [];
      Reflect.set(h.host, 'prepareTurn', async (...args: unknown[]) => {
        const prepared: unknown = await Reflect.apply(original, h.host, args);
        if (typeof prepared !== 'object' || prepared === null)
          throw new Error('no prepared turn');
        return {
          ...prepared,
          agent: {
            streamEvents: (input: unknown) => {
              handed.push(input);
              return (async function* () {})();
            },
          },
        };
      });
      const run = async (resumed: boolean, runId: string) => {
        const live: LiveRun = {
          runId,
          sessionId: 's1',
          requestId: runId,
          record: {
            runId,
            sessionId: 's1',
            requestId: runId,
            client: 'portal',
            status: 'running',
            request: JSON.stringify({
              ...storedRunRequest({ ...portalTurn, requestId: runId }),
              disposition: { kind: 'agent' },
            }),
            checkpointId: null,
            startCheckpointId: null,
            startRecorded: true,
            instanceId: 'test',
            attempts: 0,
            generation: 0,
            nextAttemptAt: null,
            lastSeq: 0,
            messageId: null,
            partialText: null,
            error: null,
            taskRunId: null,
            usage: null,
            startedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          buffer: new RunBuffer({
            flushMs: 60_000,
            flushBytes: 100_000,
            onPack: () => undefined,
          }),
          abort: new AbortController(),
          continuation: null,
          done: Promise.resolve({ status: 'finished', text: '' }),
          resolve: () => undefined,
          attemptInFlight: true,
        };
        await h.call('runAttempt', live, resumed);
        await live.buffer.close();
      };
      await run(false, 'fresh');
      await run(true, 'resumed');
      expect(handed).toHaveLength(2);
      expect(
        inputMessage({ stateInput: handed[0] }).additional_kwargs,
      ).toHaveProperty(TURN_TIME_NOTE_KWARG);
      expect(handed[1]).toBeNull();
    });
  });

  it("derives the context budget from the main model's window alone", async () => {
    await withObject('turn-summary-window', {}, async (h) => {
      const { resolve } = await bootedForTurns(h);
      const prepared = await h.call(
        'prepareTurn',
        portalTurn,
        { message: portalTurn.message },
        attemptRun(),
      );
      // The summary is written by the main model: no second window (the
      // helper `routing` model's) is resolved for it.
      expect(resolve.mock.calls.map(([model]) => model)).toEqual([
        DEFAULT_MODEL_ID,
      ]);
      expect(OPENROUTER_MODEL_MAP.routing).not.toBe(DEFAULT_MODEL_ID);
      await disposeTurn(h, prepared);
    });
  });

  it("titles a session from the user's own words, not the time note", async () => {
    await withObject('title-without-note', {}, async (h) => {
      await h.ready();
      await newSession(h, 's1');
      const prompts: string[] = [];
      titleModel(h, async (prompt) => {
        prompts.push(prompt);
        return { content: 'Plans' };
      });
      const note = 'Current time: Monday, 2026-10-05 09:00 (UTC)';
      const noted = new HumanMessage({
        content: `${note}\n\nPlan my week`,
        additional_kwargs: { [TURN_TIME_NOTE_KWARG]: note },
      });
      await h.call('afterTurn', 's1', [noted, new AIMessage('Sure.')]);
      await h.settle();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain('User: Plan my week');
      expect(prompts[0]).not.toContain('Current time');
    });
  });
});

describe('capability preloads on a prepared turn', () => {
  const GUIDE = '### Probe mode\n\nCheck twice.';
  const probe = () =>
    makePlugin({
      name: 'probe',
      manifest: makeManifest({ title: 'Probe', visibility: 'on-demand' }),
      operatingGuide: GUIDE,
      getTools: () => [makeTool('probe_run')],
    });
  const env = { CAPABILITY_ROUTER: 'on' };

  function routeTo(h: UserObjectHarness, plugins: string[]) {
    const router = vi.fn(
      async (_turn: {
        threshold?: number;
        candidates: readonly { pluginName: string }[];
      }) => new Set(plugins),
    );
    Reflect.set(h.host, 'capabilityRouter', router);
    return router;
  }

  /** The thread as a finished turn left it. */
  async function seedThread(
    h: UserObjectHarness,
    channels: Record<string, unknown>,
    at: Date,
  ) {
    await h.saver().put(
      { configurable: { thread_id: portalTurn.sessionId, checkpoint_ns: '' } },
      {
        ...emptyCheckpoint(),
        ts: at.toISOString(),
        channel_values: channels,
      },
      { source: 'loop', step: 1, parents: {} },
    );
  }

  const input = (prepared: unknown): Record<string, unknown> => {
    const value: unknown =
      typeof prepared === 'object' && prepared !== null
        ? Reflect.get(prepared, 'stateInput')
        : undefined;
    if (typeof value !== 'object' || value === null)
      throw new Error('no input');
    return { ...value };
  };

  it('on a new thread: uses the cold threshold and writes the load and the prompt guides, no note', async () => {
    await withObject('preload-new', { env, plugins: [probe()] }, async (h) => {
      await bootedForTurns(h);
      const router = routeTo(h, ['probe']);
      const prepared = await h.call(
        'prepareTurn',
        portalTurn,
        { message: portalTurn.message },
        attemptRun(),
      );

      expect(router.mock.calls[0]?.[0].threshold).toBeUndefined();
      expect(
        router.mock.calls[0]?.[0].candidates.map((c) => c.pluginName),
      ).toEqual(['probe']);
      expect(input(prepared)).toMatchObject({
        loadedPlugins: ['probe'],
        promptGuides: ['probe'],
        capabilityUsage: ['probe'],
      });
      expect(String(inputMessage(prepared).content)).not.toContain(
        'Check twice',
      );
      await disposeTurn(h, prepared);
    });
  });

  it('on a warm thread: asks for the warm threshold and puts the guide on the message, off the transcript', async () => {
    await withObject('preload-warm', { env, plugins: [probe()] }, async (h) => {
      await bootedForTurns(h);
      await seedThread(
        h,
        { promptGuides: [], capabilityUsage: [] },
        new Date(),
      );
      const router = routeTo(h, ['probe']);
      const prepared = await h.call(
        'prepareTurn',
        portalTurn,
        { message: portalTurn.message },
        attemptRun(),
      );

      expect(router.mock.calls[0]?.[0].threshold).toBe(0.8);
      const fields = input(prepared);
      expect(fields.loadedPlugins).toEqual(['probe']);
      expect(fields).not.toHaveProperty('promptGuides');
      const message = inputMessage(prepared);
      expect(String(message.content)).toContain('Check twice');
      expect(message.additional_kwargs[USAGE_CARRIED_KWARG]).toEqual(['probe']);
      expect(visibleText(message)).toBe(portalTurn.message);
      await disposeTurn(h, prepared);
    });
  });

  it('on a thread quiet past the cache: is a cold turn, the guide in the prompt and off the message', async () => {
    await withObject('preload-cold', { env, plugins: [probe()] }, async (h) => {
      await bootedForTurns(h);
      await seedThread(
        h,
        { promptGuides: [] },
        new Date(Date.now() - 3 * 60 * 60 * 1000),
      );
      const router = routeTo(h, ['probe']);
      const prepared = await h.call(
        'prepareTurn',
        portalTurn,
        { message: portalTurn.message },
        attemptRun(),
      );

      expect(router.mock.calls[0]?.[0].threshold).toBeUndefined();
      expect(input(prepared).promptGuides).toEqual(['probe']);
      expect(String(inputMessage(prepared).content)).not.toContain(
        'Check twice',
      );
      await disposeTurn(h, prepared);
    });
  });

  it('a resumed attempt does not route: it keeps what the run started with', async () => {
    await withObject(
      'preload-resumed',
      { env, plugins: [probe()] },
      async (h) => {
        await bootedForTurns(h);
        const router = routeTo(h, ['probe']);
        const prepared = await h.call(
          'prepareTurn',
          portalTurn,
          { message: portalTurn.message },
          { ...attemptRun(), resumed: true },
        );
        expect(router).not.toHaveBeenCalled();
        await disposeTurn(h, prepared);
      },
    );
  });
});

describe('alarm and boot wiring', () => {
  it('uses the next wake the task tick reports, and asks again only when the tick failed', async () => {
    await withObject('task-next-wake', {}, async (h) => {
      await verifiedCopy(h);
      const scheduler = h.field('taskScheduler');
      if (typeof scheduler !== 'object' || scheduler === null)
        throw new Error('no scheduler');
      const at = Date.now() + 50_000;
      const nextWakeAt = vi.fn(async () => at + 10_000);
      Reflect.set(scheduler, 'nextWakeAt', nextWakeAt);
      Reflect.set(scheduler, 'onAlarm', async () => at);
      await h.fireAlarm();
      expect(nextWakeAt).not.toHaveBeenCalled();
      expect(await h.storage.get('meta:housekeepingAt')).toBe(at);

      Reflect.set(scheduler, 'onAlarm', async () => {
        throw new Error('tick failed');
      });
      await h.fireAlarm();
      expect(nextWakeAt).toHaveBeenCalledTimes(1);
      expect(await h.storage.get('meta:housekeepingAt')).toBe(at + 10_000);
    });
  });

  it('a failing recovery start on the heartbeat path does not reject the alarm', async () => {
    await withObject('fast-path-resume-fails', {}, async (h) => {
      await verifiedCopy(h);
      attachSocket(h);
      const runs = h.field('runs');
      if (!(runs instanceof RunCoordinator)) throw new Error('not booted');
      Reflect.set(runs, 'nextRecoveryAt', () => Date.now());
      const resumeDue = vi.fn(async () => {
        throw new Error('run store unavailable');
      });
      Reflect.set(runs, 'resumeDue', resumeDue);

      await expect(h.fireAlarm()).resolves.toBeUndefined();
      expect(resumeDue).toHaveBeenCalled();
      expect(await h.storage.getAlarm()).not.toBeNull();
    });
  });

  it('sweeps expired blobs page by page without holding an idle copy back', async () => {
    await withObject('blob-sweep', {}, async (h) => {
      await verifiedCopy(h);
      const expired = Date.now() - 1000;
      for (let i = 0; i < 130; i++)
        await h.storage.put(`blob:${String(i).padStart(3, '0')}`, {
          name: 'n',
          value: 'v',
          expiresAt: expired,
        });
      await h.storage.put('blob:zzz-live', {
        name: 'n',
        value: 'v',
        expiresAt: Date.now() + DAY_MS,
      });
      await h.restart();
      await h.storage.put('meta:lastAccessAt', Date.now() - 6 * DAY_MS);

      await h.fireAlarm();

      // One page went, the rest waits for the next tick; the wipe did not.
      const left = await h.storage.list({ prefix: 'blob:' });
      expect(left.size).toBe(3);
      expect(h.db()).toBeNull();
    });
  });

  it('forgets the cached attachment text of a deleted session', async () => {
    await withObject('attachment-cache-forget', {}, async (h) => {
      await h.ready();
      await newSession(h, 's1');
      const store = h.field('attachmentTextCache');
      if (typeof store !== 'object' || store === null)
        throw new Error('no attachment text cache');
      const forSession: unknown = Reflect.get(store, 'forSession');
      if (typeof forSession !== 'function') throw new Error('no forSession');
      const cache: unknown = Reflect.apply(forSession, store, ['s1']);
      if (typeof cache !== 'object' || cache === null) throw new Error();
      const put: unknown = Reflect.get(cache, 'put');
      const get: unknown = Reflect.get(cache, 'get');
      if (typeof put !== 'function' || typeof get !== 'function')
        throw new Error('no cache methods');
      await Reflect.apply(put, cache, ['ref', 'model', 'text']);
      expect(await Reflect.apply(get, cache, ['ref', 'model'])).toBe('text');

      await h.call('deleteSession', { userDid: USER_DID }, 's1');

      expect(await Reflect.apply(get, cache, ['ref', 'model'])).toBeUndefined();
    });
  });

  /** A stalled stream that records the reason it was cancelled with. */
  function stalledMedia() {
    const cancelled: unknown[] = [];
    const stream = new ReadableStream<Uint8Array>({
      pull: () => undefined,
      cancel: (reason) => {
        cancelled.push(reason);
      },
    });
    return { stream, cancelled };
  }

  async function mediaSource(h: {
    call(name: string): Promise<unknown>;
  }): Promise<{
    downloadMxc: (
      mxc: string,
      maxBytes: number,
      signal?: AbortSignal,
    ) => Promise<Uint8Array>;
    downloadEvent: (
      roomId: string,
      eventId: string,
      maxBytes: number,
      signal?: AbortSignal,
    ) => Promise<{ bytes: Uint8Array } | null>;
  }> {
    const source = await h.call('matrixMediaSource');
    const pick = (name: string) => {
      const method: unknown =
        typeof source === 'object' && source !== null
          ? Reflect.get(source, name)
          : undefined;
      if (typeof method !== 'function') throw new Error(`no ${name}`);
      return (...args: unknown[]) => Reflect.apply(method, source, args);
    };
    const downloadMxc = pick('downloadMxc');
    const downloadEvent = pick('downloadEvent');
    return {
      downloadMxc: async (...args) => {
        const bytes: unknown = await downloadMxc(...args);
        if (!(bytes instanceof Uint8Array)) throw new Error('no bytes');
        return bytes;
      },
      downloadEvent: async (...args) => {
        const media: unknown = await downloadEvent(...args);
        if (media === null) return null;
        const bytes: unknown =
          typeof media === 'object' ? Reflect.get(media, 'bytes') : undefined;
        if (!(bytes instanceof Uint8Array)) throw new Error('no bytes');
        return { bytes };
      },
    };
  }

  /** Requests to the homeserver, answered by `answer`. */
  function homeserverFetch(
    answer: (url: URL, init?: RequestInit) => Response | Promise<Response>,
  ) {
    const requests: Array<{ url: URL; token: string | null }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      requests.push({
        url,
        token: new Headers(init?.headers).get('authorization'),
      });
      return answer(url, init);
    });
    return requests;
  }

  it('reads Matrix media from the homeserver itself on the plugin token, and cancels it when the turn aborts', async () => {
    await withObject('media-signal', {}, async (h) => {
      await h.ready();
      const media = stalledMedia();
      const requests = homeserverFetch(() => new Response(media.stream));
      const source = await mediaSource(h);
      const abort = new AbortController();
      const reading = source.downloadMxc(
        'mxc://example/media',
        1024,
        abort.signal,
      );
      await vi.waitFor(() => expect(requests).toHaveLength(1));
      const stop = new Error('turn stopped');
      abort.abort(stop);
      await expect(reading).rejects.toThrow('turn stopped');
      expect(requests[0]?.url.href).toBe(
        `${HOMESERVER}/_matrix/client/v1/media/download/example/media?allow_redirect=true`,
      );
      expect(requests[0]?.token).toBe('Bearer plugin-token');
      expect(media.cancelled).toEqual([stop]);
    });
  });

  it('asks the gateway only for the event, downloads and decrypts the media here (legacy endpoint on 404)', async () => {
    await withObject('media-event-direct', {}, async (h) => {
      await h.ready();
      const plain = new TextEncoder().encode('the person sent this file');
      const encryptor = createAttachmentEncryptor();
      const cipher = new Uint8Array(
        await new Response(
          new Response(plain).body!.pipeThrough(encryptor.transform),
        ).arrayBuffer(),
      );
      h.gateway.eventMediaInfo.mockImplementationOnce(async () => ({
        mxc: 'mxc://example/file',
        file: await encryptor.info,
        mimetype: 'text/plain',
      }));
      const requests = homeserverFetch((url) =>
        url.pathname.startsWith('/_matrix/client/v1/')
          ? new Response('', { status: 404 })
          : new Response(cipher),
      );
      const source = await mediaSource(h);
      const media = await source.downloadEvent('!room:example', '$event', 1024);
      expect(media?.bytes).toEqual(plain);
      expect(h.gateway.eventMediaInfo).toHaveBeenCalledWith(
        '!room:example',
        '$event',
        { timeoutMs: 60_000 },
      );
      expect(requests.map((r) => r.url.pathname)).toEqual([
        '/_matrix/client/v1/media/download/example/file',
        '/_matrix/media/v3/download/example/file',
      ]);
    });
  });

  it('on a 401 asks the gateway for fresh credentials naming the rejected token, once, and tries again', async () => {
    await withObject('media-401', {}, async (h) => {
      await h.ready();
      h.gateway.botCredentials
        .mockImplementationOnce(async () => ({
          baseUrl: HOMESERVER,
          userId: '@oracle:hs.test',
          accessToken: 'old-token',
          deviceId: 'PLUGINS',
        }))
        .mockImplementationOnce(async () => ({
          baseUrl: HOMESERVER,
          userId: '@oracle:hs.test',
          accessToken: 'new-token',
          deviceId: 'PLUGINS',
        }));
      const requests = homeserverFetch((_url, init) =>
        new Headers(init?.headers).get('authorization') === 'Bearer old-token'
          ? new Response('{"errcode":"M_UNKNOWN_TOKEN"}', { status: 401 })
          : new Response(new Uint8Array([1, 2, 3])),
      );
      const source = await mediaSource(h);
      expect(await source.downloadMxc('mxc://example/m', 1024)).toEqual(
        new Uint8Array([1, 2, 3]),
      );
      expect(requests.map((r) => r.token)).toEqual([
        'Bearer old-token',
        'Bearer new-token',
      ]);
      expect(h.gateway.botCredentials.mock.calls).toEqual([
        [{}],
        [{ rejected: 'old-token' }],
      ]);
      // The fresh token is cached: the next read asks the gateway nothing.
      await source.downloadMxc('mxc://example/m', 1024);
      expect(h.gateway.botCredentials).toHaveBeenCalledTimes(2);
    });
  });
});

describe('channel files in the session thread', () => {
  const GATEWAY = 'https://channels.test';
  const ROOM = '!room:hs.test';
  const SESSION = '$session';

  /** `size` bytes that sniff as a JPEG. */
  function jpeg(size: number, seed: number): Uint8Array {
    const out = new Uint8Array(size).fill(seed);
    out.set([0xff, 0xd8, 0xff, 0xe0]);
    return out;
  }

  async function channelPhoto(bytes: Uint8Array, name: string) {
    const digest = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      (b) => b.toString(16).padStart(2, '0'),
    ).join('');
    return {
      url: `${GATEWAY}/media/chb_one/${name}?exp=1893456000&kid=k1&sig=c2ln`,
      filename: `${name}.jpg`,
      mimetype: 'image/jpeg',
      size: bytes.length,
      sha256: digest,
      kind: 'image' as const,
    };
  }

  function channelRequest(
    attachments: Awaited<ReturnType<typeof channelPhoto>>[],
  ): TurnRequest {
    return {
      identity: { userDid: USER_DID },
      sessionId: SESSION,
      roomId: ROOM,
      message: 'caption',
      client: 'channel',
      requestId: 'req-1',
      channel: {
        provider: 'whatsapp',
        bindingId: 'chb_one',
        remoteMessageRef: `hmac:${'a'.repeat(64)}`,
        attachments,
      },
    };
  }

  /** The gateway's links and the homeserver's upload endpoint. */
  function network(bodies: Map<string, () => Promise<Uint8Array>>) {
    const uploads: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.origin === GATEWAY) {
        const body = bodies.get(`${url.origin}${url.pathname}`);
        return body
          ? new Response(await body())
          : new Response('gone', { status: 404 });
      }
      await new Response(init?.body).arrayBuffer();
      uploads.push(url.pathname);
      return Response.json({ content_uri: `mxc://hs.test/u${uploads.length}` });
    });
    return uploads;
  }

  const ENV = { CHANNEL_SERVICE_DID: 'did:web:channels.test' };

  function encryptedRoom(h: UserObjectHarness): void {
    h.gateway.getRoomStateEvent.mockImplementation(async (_room, type) =>
      type === 'm.room.encryption'
        ? JSON.stringify({ algorithm: 'm.megolm.v1.aes-sha2' })
        : null,
    );
  }

  function linkStore(h: UserObjectHarness): ChannelAttachmentLinkStore {
    const store = h.field('channelAttachmentLinks');
    if (!(store instanceof ChannelAttachmentLinkStore))
      throw new Error('no link store');
    return store;
  }

  async function post(
    h: UserObjectHarness,
    req: TurnRequest,
    opts: { signal?: AbortSignal; resumed?: boolean } = {},
  ): Promise<Map<string, Promise<{ bytes: Uint8Array } | null>>> {
    const copies: unknown = await h.call(
      'postChannelFilesToThread',
      req,
      ROOM,
      opts.signal ?? new AbortController().signal,
      opts.resumed ?? false,
    );
    if (!(copies instanceof Map)) throw new Error('no copies');
    return copies;
  }

  it("hands the turn its copies at once, then posts the files after the person's text, in message order, in the background", async () => {
    await withObject('thread-files-order', { env: ENV }, async (h) => {
      await h.ready();
      encryptedRoom(h);
      const first = jpeg(600, 1);
      const second = jpeg(400, 2);
      const [a, b] = [
        await channelPhoto(first, 'first'),
        await channelPhoto(second, 'second'),
      ];
      let releaseFirst: () => void = () => undefined;
      const firstHeld = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      const uploads = network(
        new Map([
          [
            a.url.split('?')[0]!,
            async () => {
              // The first file arrives after the second.
              await firstHeld;
              return first;
            },
          ],
          [b.url.split('?')[0]!, async () => second],
        ]),
      );
      let sent = 0;
      h.gateway.sendEvent.mockImplementation(async () => `$sent-${++sent}`);
      const req = channelRequest([a, b]);
      const refs = [...(await post(h, req)).keys()];
      await linkStore(h).put(SESSION, [
        { ref: refs[0]!, url: a.url, sha256: a.sha256, bindingId: 'chb_one' },
        { ref: refs[1]!, url: b.url, sha256: b.sha256, bindingId: 'chb_one' },
      ]);
      const copies = await post(h, { ...req, requestId: 'req-2' });
      // The copy of the second file comes while the first is still held.
      expect((await copies.get(refs[1]!))?.bytes).toEqual(second);
      releaseFirst();
      expect((await copies.get(refs[0]!))?.bytes).toEqual(first);
      await vi.waitFor(() => expect(uploads).toHaveLength(4));
      // Nothing is sent before the mirror pass queues the person's text.
      expect(h.gateway.sendEvent).not.toHaveBeenCalled();
      await h.call(
        'replayToRoom',
        { ...req, requestId: 'req-2' },
        'caption',
        'user',
      );
      await h.call('replayToRoom', req, 'caption', 'user');
      await h.settle();
      const calls = h.gateway.sendEvent.mock.calls;
      const bodies = calls.map(([, , content]) => {
        const body: unknown = JSON.parse(content).body;
        return String(body);
      });
      expect(bodies).toEqual([
        '**You:**\ncaption',
        'first.jpg',
        'second.jpg',
        '**You:**\ncaption',
        'first.jpg',
        'second.jpg',
      ]);
      expect(
        calls.every(([, , , opts]) => opts?.priority === 'background'),
      ).toBe(true);
      const txnIds = calls.map(([, , , opts]) => opts?.txnId ?? '');
      expect(txnIds.every((id) => /^channel-[0-9a-f]{64}$/.test(id))).toBe(
        true,
      );
      expect(new Set(txnIds).size).toBe(6);
      // The room copy is recorded with the link.
      expect(await linkStore(h).eventIdOf(SESSION, refs[0]!)).toMatch(
        /^\$sent-/,
      );
    });
  });

  it('posts nothing when the plugin device cannot be had, or the room is not encrypted: the copies come back empty', async () => {
    const photo = await channelPhoto(jpeg(100, 3), 'p');
    const cases: Array<[string, (h: UserObjectHarness) => void]> = [
      [
        'thread-files-no-device',
        (h) => {
          encryptedRoom(h);
          h.gateway.botCredentials.mockRejectedValueOnce(
            new Error('login failed'),
          );
        },
      ],
      [
        'thread-files-plain-room',
        (h) => {
          h.gateway.getRoomStateEvent.mockImplementation(async () => null);
        },
      ],
    ];
    for (const [name, arrange] of cases)
      await withObject(name, { env: ENV }, async (h) => {
        await h.ready();
        const uploads = network(
          new Map([[photo.url.split('?')[0]!, async () => jpeg(100, 3)]]),
        );
        arrange(h);
        const copies = await post(h, channelRequest([photo]));
        for (const copy of copies.values()) expect(await copy).toBeNull();
        await h.call(
          'replayToRoom',
          channelRequest([photo]),
          'caption',
          'user',
        );
        await h.settle();
        expect(uploads).toEqual([]);
        // Only the text mirror went out.
        expect(h.gateway.sendEvent).toHaveBeenCalledOnce();
      });
  });

  it('gives up on a gateway that never answers the setup once the turn stops, and posts nothing on a resumed attempt', async () => {
    await withObject('thread-files-setup', { env: ENV }, async (h) => {
      await h.ready();
      encryptedRoom(h);
      const photo = await channelPhoto(jpeg(100, 4), 'q');
      network(new Map());
      h.gateway.botCredentials.mockImplementationOnce(
        () => new Promise<BotCredentials>(() => undefined),
      );
      const run = new AbortController();
      const copies = await post(h, channelRequest([photo]), {
        signal: run.signal,
      });
      run.abort(new Error('turn stopped'));
      for (const copy of copies.values()) expect(await copy).toBeNull();

      h.gateway.botCredentials.mockClear();
      expect(
        (await post(h, channelRequest([photo]), { resumed: true })).size,
      ).toBe(0);
      expect(h.gateway.botCredentials).not.toHaveBeenCalled();
    });
  });

  it('recall refuses bytes that are not an image, and an image over its byte limit', async () => {
    await withObject('recall-loader', {}, async (h) => {
      await h.ready();
      const loader: unknown = await h.call('recallImageLoader', {
        sessionId: SESSION,
        roomId: ROOM,
        channelLinks: [],
      });
      if (typeof loader !== 'function') throw new Error('no loader');
      vi.spyOn(globalThis, 'fetch').mockImplementation(
        async () =>
          new Response(new TextEncoder().encode('%PDF-1.4 not an image')),
      );
      const meta = {
        filename: 'photo.jpg',
        mimetype: 'image/jpeg',
        mxcUri: 'mxc://example/pdf',
        category: 'image',
      };
      const signal = new AbortController().signal;
      await expect(
        Reflect.apply(loader, undefined, [meta, { signal, maxBytes: 1024 }]),
      ).rejects.toThrow('not an image');
      await expect(
        Reflect.apply(loader, undefined, [meta, { signal, maxBytes: 4 }]),
      ).resolves.toBeNull();
    });
  });
});

/** Unix seconds `seconds` from now. */
const secondsFromNow = (seconds: number): number =>
  Math.floor(Date.now() / 1000) + seconds;

/** A real serialized delegation from the user, expiring at `expiration`. */
async function delegationToken(expiration: number): Promise<string> {
  const user = await generateKeypair();
  const oracle = await generateKeypair();
  return serializeDelegation(
    await createDelegation({
      issuer: user.signer,
      audience: oracle.did,
      capabilities: [{ can: 'memory/*', with: 'ixo:memory' }],
      expiration,
    }),
  );
}

const channelInput: ChannelTurnInput = {
  provider: 'whatsapp',
  bindingId: 'chb_lifecycle',
  bindingRevision: 1,
  requestId: 'wa:lifecycle',
  remoteMessageRef: `hmac:${'c'.repeat(64)}`,
  message: 'Hello',
  context: { kind: 'companion' },
};

const channelIdentity = {
  userDid: USER_DID,
  channel: {
    callerDid: 'did:web:channels.test',
    provider: 'whatsapp' as const,
    bindingId: channelInput.bindingId,
    bindingRevision: 1,
  },
};

const delegationRequired = {
  ok: false,
  status: 428,
  code: 'delegation_required',
  message: 'Delegation required: the user must authorize this oracle again',
};

/** What the shell's `/delegation` deposit stored for this user. */
async function storeDelegation(
  h: UserObjectHarness,
  expiration: number,
): Promise<void> {
  await h.storage.put('meta:delegation', {
    raw: 'deposited-grant',
    at: Date.now(),
    expiration,
  });
}

/**
 * Replace the object's channel admission by `submit` once it boots, so a
 * test observes whether a turn got past the delegation check and the boot.
 */
function admitAfterBoot(h: UserObjectHarness) {
  const submit = vi.fn(async () => ({ status: 'queued' }));
  const ready: unknown = h.field('ready');
  if (typeof ready !== 'function') throw new Error('no ready');
  Reflect.set(h.host, 'ready', async (...args: unknown[]) => {
    await Reflect.apply(ready, h.host, args);
    Reflect.set(h.host, 'channelTurns', { submit });
  });
  return submit;
}

describe('channel turn admission', () => {
  it('refuses a user without a delegation with 428 before the object boots', async () => {
    await withObject('channel-no-delegation', {}, async (h) => {
      const submit = admitAfterBoot(h);
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toEqual(delegationRequired);
      expect(h.db()).toBeNull();
      expect(h.store.load).not.toHaveBeenCalled();
      expect(await h.storage.get('meta:userDid')).toBeUndefined();
      expect(submit).not.toHaveBeenCalled();
    });
  });

  it('refuses an expired stored delegation with 428 before the object boots', async () => {
    await withObject('channel-delegation-expired', {}, async (h) => {
      await storeDelegation(h, secondsFromNow(-60));
      const submit = admitAfterBoot(h);
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toEqual(delegationRequired);
      expect(h.db()).toBeNull();
      expect(h.store.load).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
    });
  });

  it('boots a cold object under a live delegation inside the margin, so a poll of an existing run still answers', async () => {
    await withObject('channel-delegation-margin-poll', {}, async (h) => {
      await storeDelegation(
        h,
        secondsFromNow(CHANNEL_DELEGATION_MIN_REMAINING_SECONDS - 30),
      );
      // Admission decides: here, the request's run exists.
      const submit = admitAfterBoot(h);
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toEqual({ ok: true, result: { status: 'queued' } });
      expect(submit).toHaveBeenCalledTimes(1);
      expect(h.db()).not.toBeNull();
    });
  });

  it('refuses a NEW request under a delegation inside the margin (428), before any session marker', async () => {
    await withObject('channel-delegation-margin-new', {}, async (h) => {
      await storeDelegation(
        h,
        secondsFromNow(CHANNEL_DELEGATION_MIN_REMAINING_SECONDS - 30),
      );
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toEqual(delegationRequired);
      expect(h.gateway.sendText).not.toHaveBeenCalled();
    });
  });

  it('a NEW request re-reads the deposited room state when the stored delegation is inside the margin', async () => {
    await withObject('channel-delegation-margin-reread', {}, async (h) => {
      await storeDelegation(
        h,
        secondsFromNow(CHANNEL_DELEGATION_MIN_REMAINING_SECONDS - 30),
      );
      // The fresh deposit reached the room state; its push to the object
      // was lost.
      h.gateway.resolveUserRoom.mockImplementation(async () => ({
        roomId: '!room:test',
        alias: '#room:test',
      }));
      const fresh = secondsFromNow(7 * 24 * 3600);
      h.gateway.getRoomStateEvent.mockImplementation(
        async (_room: string, type: string) =>
          type === 'ixo.room.state'
            ? JSON.stringify({ raw: 'fresh-grant', expiration: fresh })
            : null,
      );
      const outcome = await h.call(
        'channelTurn',
        channelIdentity,
        channelInput,
        'hash',
      );
      // Past the delegation check: the next refusal is the room's (the
      // fake room is not encrypted).
      expect(outcome).toMatchObject({ ok: false, code: 'room_not_encrypted' });
      const delegations = h.field('delegations');
      expect(
        delegations instanceof Map && delegations.get(USER_DID),
      ).toMatchObject({ raw: 'fresh-grant', expiration: fresh });
      expect(await h.storage.get('meta:delegation')).toMatchObject({
        raw: 'fresh-grant',
      });
    });
  });

  it('admits a turn under a stored delegation with more than the margin left', async () => {
    await withObject('channel-delegation-valid', {}, async (h) => {
      await storeDelegation(
        h,
        secondsFromNow(CHANNEL_DELEGATION_MIN_REMAINING_SECONDS + 60),
      );
      const submit = admitAfterBoot(h);
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toEqual({ ok: true, result: { status: 'queued' } });
      expect(submit).toHaveBeenCalledTimes(1);
      expect(h.db()).not.toBeNull();
    });
  });

  it('a poll of an admitted request still answers after the delegation lapsed into the margin on a warm object', async () => {
    await withObject('channel-delegation-lapsed', {}, async (h) => {
      await storeDelegation(h, secondsFromNow(3600));
      const submit = admitAfterBoot(h);
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toMatchObject({ ok: true });
      // Still held in memory, but now inside the margin.
      Reflect.set(
        h.host,
        'delegations',
        new Map([
          [
            USER_DID,
            { raw: 'deposited-grant', expiration: secondsFromNow(60) },
          ],
        ]),
      );
      await storeDelegation(h, secondsFromNow(60));
      // The same request (its run exists): admission answers its status.
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toEqual({ ok: true, result: { status: 'queued' } });
      expect(submit).toHaveBeenCalledTimes(2);
    });
  });

  it('refuses a NEW request once the delegation lapsed into the margin on a warm object', async () => {
    await withObject('channel-delegation-lapsed-new', {}, async (h) => {
      await storeDelegation(h, secondsFromNow(3600));
      // The first request gets past the delegation (no room yet).
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toMatchObject({ ok: false, code: 'room_not_ready' });
      expect(h.db()).not.toBeNull();
      Reflect.set(
        h.host,
        'delegations',
        new Map([
          [
            USER_DID,
            { raw: 'deposited-grant', expiration: secondsFromNow(60) },
          ],
        ]),
      );
      await storeDelegation(h, secondsFromNow(60));
      expect(
        await h.call(
          'channelTurn',
          channelIdentity,
          { ...channelInput, requestId: 'wa:lifecycle-2' },
          'hash',
        ),
      ).toEqual(delegationRequired);
    });
  });

  it('answers 428 delegation_required when the delegation cannot load the owner copy', async () => {
    await withObject('channel-no-vfs-capability', {}, async (h) => {
      await storeDelegation(h, secondsFromNow(3600));
      h.store.load.mockRejectedValue(
        new VfsNoDelegationError(USER_DID, 'no-capability'),
      );
      const submit = admitAfterBoot(h);
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toEqual(delegationRequired);
      expect(h.store.load).toHaveBeenCalledTimes(1);
      expect(submit).not.toHaveBeenCalled();
    });
  });

  it.each([401, 403])(
    'answers 403 storage_unauthorized when the file storage rejects the oracle (VFS %i), a final refusal',
    async (status) => {
      await withObject(`channel-storage-${status}`, {}, async (h) => {
        await storeDelegation(h, secondsFromNow(3600));
        h.store.load.mockRejectedValue(
          new VfsRequestError(status, '', 'VFS rejected the oracle'),
        );
        const submit = admitAfterBoot(h);
        expect(
          await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
        ).toEqual({
          ok: false,
          status: 403,
          code: 'storage_unauthorized',
          message:
            "The user's file storage rejected the oracle; the oracle cannot load the user's data",
        });
        expect(submit).not.toHaveBeenCalled();
      });
    },
  );

  it('lets any other failure propagate (the shell answers 503 unavailable)', async () => {
    await withObject('channel-other-failure', {}, async (h) => {
      await storeDelegation(h, secondsFromNow(3600));
      const submit = admitAfterBoot(h);
      submit.mockRejectedValue(new Error('Network connection lost'));
      await expect(
        h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).rejects.toThrow('Network connection lost');
    });
  });

  it('answers 409 room_unavailable when the homeserver refuses the oracle in the room (M_FORBIDDEN)', async () => {
    await withObject('channel-room-forbidden', {}, async (h) => {
      await storeDelegation(h, secondsFromNow(3600));
      h.gateway.resolveUserRoom.mockImplementation(async () => ({
        roomId: '!room:test',
        alias: '#room:test',
      }));
      // What crosses the gateway RPC: the MatrixError's message only.
      h.gateway.sendText.mockRejectedValue(
        new Error(
          'MatrixError: [403] User @oracle:test not in room !room:test (https://hs.test/_matrix/client/v3/rooms/!room:test/send/m.room.message/x)',
        ),
      );
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toEqual({
        ok: false,
        status: 409,
        code: 'room_unavailable',
        message:
          "The oracle cannot use the user's oracle room (it is not a member or was refused)",
      });
    });
  });

  it('a deposited delegation makes a refused turn admissible at once', async () => {
    await withObject('channel-delegation-deposit', {}, async (h) => {
      const submit = admitAfterBoot(h);
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toEqual(delegationRequired);
      // What `POST /delegation` hands the object after storing the deposit
      // (the room-state re-read after the miss above is throttled).
      await h.call(
        'setDelegation',
        USER_DID,
        'deposited-grant',
        secondsFromNow(3600),
      );
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toEqual({ ok: true, result: { status: 'queued' } });
      expect(submit).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    { name: 'long-lived', left: 3600, admitted: true },
    { name: 'short-lived', left: 600, admitted: false },
  ])(
    "reads a $name delegation's expiry off the token when none is stated",
    async ({ name, left, admitted }) => {
      await withObject(`channel-token-expiry-${name}`, {}, async (h) => {
        const expiration = secondsFromNow(left);
        await h.call(
          'setDelegation',
          USER_DID,
          await delegationToken(expiration),
        );
        const delegations = h.field('delegations');
        expect(
          delegations instanceof Map && delegations.get(USER_DID),
        ).toMatchObject({ expiration });
        const outcome = await h.call(
          'channelTurn',
          channelIdentity,
          channelInput,
          'hash',
        );
        // Admitted past the delegation check, the request meets the next
        // one: this user has no oracle room yet.
        expect(outcome).toEqual(
          admitted
            ? {
                ok: false,
                status: 428,
                code: 'room_not_ready',
                message: "The user's oracle room is not ready",
              }
            : delegationRequired,
        );
      });
    },
  );

  it('answers 428 room_not_ready while the user has no oracle room', async () => {
    await withObject('channel-room-not-ready', {}, async (h) => {
      await storeDelegation(h, secondsFromNow(3600));
      expect(
        await h.call('channelTurn', channelIdentity, channelInput, 'hash'),
      ).toEqual({
        ok: false,
        status: 428,
        code: 'room_not_ready',
        message: "The user's oracle room is not ready",
      });
    });
  });
});

describe('channel polls and room checks', () => {
  it('a cold object leaves a poll to admission; a warm one answers it without booting again', async () => {
    await withObject('channel-poll', {}, async (h) => {
      expect(
        await h.call('channelPoll', channelIdentity, channelInput, 'hash'),
      ).toBeNull();
      expect(h.db()).toBeNull();
      await storeDelegation(h, secondsFromNow(3600));
      const submit = admitAfterBoot(h);
      await h.call('channelTurn', channelIdentity, channelInput, 'hash');
      const poll = vi.fn(
        async (): Promise<{ status: string } | null> => ({ status: 'running' }),
      );
      Reflect.set(h.host, 'channelTurns', { submit, poll });
      expect(
        await h.call('channelPoll', channelIdentity, channelInput, 'hash'),
      ).toEqual({ ok: true, result: { status: 'running' } });
      poll.mockResolvedValueOnce(null);
      expect(
        await h.call('channelPoll', channelIdentity, channelInput, 'hash'),
      ).toBeNull();
    });
  });

  it('asks the homeserver whether a room is encrypted once, and remembers a yes across instances', async () => {
    await withObject('channel-room-encrypted', {}, async (h) => {
      h.gateway.getRoomStateEvent.mockImplementation(
        async (_room: string, type: string) =>
          type === 'm.room.encryption'
            ? JSON.stringify({ algorithm: 'm.megolm.v1.aes-sha2' })
            : null,
      );
      expect(await h.call('roomIsEncrypted', '!room:test')).toBe(true);
      expect(await h.call('roomIsEncrypted', '!room:test')).toBe(true);
      expect(h.gateway.getRoomStateEvent).toHaveBeenCalledTimes(1);
      expect(await h.storage.get('room-encrypted:!room:test')).toBe(true);
      // A new instance reads the stored answer.
      Reflect.set(h.host, 'encryptedRooms', new Set<string>());
      expect(await h.call('roomIsEncrypted', '!room:test')).toBe(true);
      expect(h.gateway.getRoomStateEvent).toHaveBeenCalledTimes(1);
      // A room without encryption is asked again every time.
      h.gateway.getRoomStateEvent.mockImplementation(async () => null);
      expect(await h.call('roomIsEncrypted', '!plain:test')).toBe(false);
      expect(await h.call('roomIsEncrypted', '!plain:test')).toBe(false);
      expect(h.gateway.getRoomStateEvent).toHaveBeenCalledTimes(3);
    });
  });
});

describe('channel turns', () => {
  it('does not check the binding again after the shell did', async () => {
    await withObject('channel-turn-binding', {}, async (h) => {
      await h.ready();
      await h.call('setDelegation', USER_DID, 'grant', secondsFromNow(3600));
      const submit = vi.fn(async () => ({ status: 'accepted' }));
      Reflect.set(h.host, 'channelTurns', { submit });
      const outcome = await h.call(
        'channelTurn',
        { userDid: USER_DID },
        { text: 'hi' },
        'hash',
      );
      expect(outcome).toMatchObject({ ok: true });
      expect(submit).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    { source: 'begin' as const, checked: false },
    { source: 'recovery' as const, checked: true },
  ])(
    'a $source attempt checks the channel binding: $checked',
    async ({ source, checked }) => {
      await withObject(`channel-attempt-${source}`, {}, async (h) => {
        await h.ready();
        Reflect.set(
          h.host,
          'delegations',
          new Map([
            [USER_DID, { raw: 'grant', expiration: secondsFromNow(3600) }],
          ]),
        );
        const prepared = vi.fn(async () => {
          throw new Error('agent build reached');
        });
        Reflect.set(h.host, 'prepareTurn', prepared);
        const req: TurnRequest = { ...portalTurn, client: 'channel' };
        const live = {
          runId: 'run',
          sessionId: req.sessionId,
          requestId: req.requestId,
          attemptSource: source,
          record: {
            request: JSON.stringify({
              ...storedRunRequest(req),
              disposition: { kind: 'agent' },
            }),
          },
          buffer: { isClosed: false, push: vi.fn() },
          abort: new AbortController(),
          continuation: null,
        };
        const attempt = h.call('runAttempt', live, false);
        // A refused check never reaches the agent build; an unchecked
        // attempt does. (This request carries no channel identity.)
        await expect(attempt).rejects.toThrow(
          checked ? 'Channel identity is required' : 'agent build reached',
        );
        expect(prepared).toHaveBeenCalledTimes(checked ? 0 : 1);
      });
    },
  );
});

describe('run rows per turn', () => {
  it('a turn writes its run row twice: when it starts and when it ends, usage included', async () => {
    await withObject('run-row-writes', {}, async (h) => {
      await bootedForTurns(h);
      await newSession(h, 's1');
      const runs = h.field('runs');
      const store = h.field('runStore');
      if (!(runs instanceof RunCoordinator) || !(store instanceof RunStore))
        throw new Error('not booted');
      const original: unknown = Reflect.get(h.host, 'prepareTurn');
      if (typeof original !== 'function') throw new Error('no prepareTurn');
      Reflect.set(h.host, 'prepareTurn', async (...args: unknown[]) => {
        const prepared: unknown = await Reflect.apply(original, h.host, args);
        if (typeof prepared !== 'object' || prepared === null)
          throw new Error('no prepared turn');
        return {
          ...prepared,
          agent: { streamEvents: () => (async function* () {})() },
        };
      });
      const creates = vi.spyOn(store, 'create');
      const updates = vi.spyOn(store, 'update');
      const { live } = await runs.begin({
        runId: 'run-rows',
        sessionId: 's1',
        requestId: 'r1',
        client: 'portal',
        request: String(
          await h.call(
            'runRequestJson',
            portalTurn,
            storedRunRequest(portalTurn),
          ),
        ),
        multitask: 'interrupt',
      });
      await live.done;
      expect(creates).toHaveBeenCalledTimes(1);
      expect(updates).toHaveBeenCalledTimes(1);
      expect(updates.mock.calls[0]?.[1]).toMatchObject({
        usage: expect.stringContaining('"modelCalls":0'),
      });
      expect((await store.get('run-rows'))?.usage).toContain('"modelCalls"');
    });
  });
});

describe('what a person reads back', () => {
  it('indexes the history without the turn time note', async () => {
    await withObject('history-without-note', {}, async (h) => {
      await h.ready();
      const note = 'Current time: Monday, 2026-10-05 09:00 (UTC)';
      await h.saver().appendTurnMessages('s1', [
        new HumanMessage({
          id: 'h1',
          content: `${note}\n\nPlan my week`,
          additional_kwargs: { [TURN_TIME_NOTE_KWARG]: note },
        }),
        new AIMessage({ id: 'a1', content: 'Sure.' }),
      ]);
      const history = await h.call('historyMessages', 's1');
      expect(JSON.stringify(history)).not.toContain('Current time:');
      expect(history).toEqual([
        { type: 'human', content: 'Plan my week' },
        { type: 'ai', content: 'Sure.' },
      ]);
    });
  });
});

/** The bytes of a SQLite file built in this object's storage under `name`. */
async function sqliteFile(
  h: UserObjectHarness,
  name: string,
  withTurn: boolean,
): Promise<Uint8Array> {
  const db = await DoSqliteDatabase.open(h.ctx, name);
  try {
    const saver = new SqliteSaver(db);
    await saver.setup();
    if (withTurn)
      await saver.put(
        { configurable: { thread_id: 'legacy', checkpoint_ns: '' } },
        emptyCheckpoint(),
        { source: 'update', step: 1, parents: {} },
      );
    return await db.export();
  } finally {
    await db.close();
  }
}

describe('the legacy Matrix copy', () => {
  it('a legacy read that fails is retried on the next boot, which adopts the copy', async () => {
    const primary = fakeOwnerStore();
    const legacy = fakeOwnerStore();
    const ownerStore = new MigratingOwnerStore({
      primary,
      legacy,
      log: () => undefined,
    });
    await withObject('legacy-probe-retry', { ownerStore }, async (h) => {
      // The VFS holds a never-chatted stub; Matrix holds the history.
      primary.upstream.file = await sqliteFile(h, 'stub.db', false);
      legacy.upstream.file = await sqliteFile(h, 'history.db', true);
      legacy.load.mockRejectedValueOnce(new Error('homeserver timed out'));

      await h.ready();
      expect(await h.storage.get('meta:legacyUnusable')).toBeUndefined();

      await h.restart();
      await h.ready();
      expect(
        await h.saver().getTuple({
          configurable: { thread_id: 'legacy', checkpoint_ns: '' },
        }),
      ).toBeDefined();
      expect(h.field('dirty')).toBe(true);
    });
  });
});

describe('a legacy Matrix copy whose key is provably gone', () => {
  const LEGACY_EVENT = '$legacyCheckpoint';
  const WEBHOOK = 'https://hooks.slack.test/services/T/B/x';

  const keyMissing: LegacySnapshotKeyCheck = {
    status: 'key-missing-from-backup',
    pointer: JSON.stringify({ eventId: LEGACY_EVENT }),
    evidence: {
      roomId: '!room:hs.test',
      eventId: LEGACY_EVENT,
      sessionId: 'megolm-session',
      algorithm: 'm.megolm.v1.aes-sha2',
      senderUserId: '@oracle:hs.test',
      senderDeviceId: 'NODEDEVICE',
      senderKey: null,
      originServerTs: 1_757_077_800_000,
      backupVersion: '2',
      backupAlgorithm: 'm.megolm_backup.v1.curve25519-aes-sha2',
      backupKeyCount: 209,
      backupEtag: '17',
      decryptionFailureCode: 'HISTORICAL_MESSAGE_WORKING_BACKUP',
      checkedAt: 1_764_780_000_000,
    },
  };

  /** An object over a VFS without a file and a legacy copy that cannot be decrypted. */
  function undecryptableLegacy(check: () => Promise<LegacySnapshotKeyCheck>) {
    const primary = fakeOwnerStore();
    const legacy = {
      kind: 'matrix' as const,
      load: vi.fn(async (): Promise<OwnerCopy | null> => {
        throw new Error(
          `MatrixBotDO: cannot decrypt ${LEGACY_EVENT} in !room:hs.test: HISTORICAL_MESSAGE_WORKING_BACKUP`,
        );
      }),
      save: vi.fn(async (): Promise<never> => {
        throw new Error('the legacy store must never be written');
      }),
      head: vi.fn(async () => ({ etag: LEGACY_EVENT })),
      remove: vi.fn(async () => undefined),
    } satisfies OwnerStore;
    const checked = vi.fn(check);
    let storage: DurableObjectStorage | null = null;
    const bound = (): DurableObjectStorage => {
      if (!storage) throw new Error('the harness storage is not attached yet');
      return storage;
    };
    const guard = new LegacyKeyMissingGuard({
      storage: {
        get: (key) => bound().get(key),
        put: (key, value) => bound().put(key, value),
      },
      check: checked,
      storageKey: 'user_oracle',
      identity: {
        network: 'testnet',
        oracleDid: 'did:ixo:oracle',
        oracleName: 'Test',
        userDid: USER_DID,
        runtimeVersion: '0.0.0-test',
      },
      log: () => undefined,
    });
    const ownerStore = new MigratingOwnerStore({
      primary,
      legacy,
      keyMissing: guard,
      checkLegacyKey: checked,
      log: () => undefined,
    });
    /** What `createOwnerStore` does on a real boot: hand the guard to the object. */
    const attach = (h: UserObjectHarness): void => {
      storage = h.storage;
      Reflect.set(h.host, 'legacyKeyGuard', guard);
    };
    return { primary, legacy, checked, ownerStore, attach };
  }

  const recordOf = (h: UserObjectHarness) =>
    h.storage.get<LegacyKeyMissingRecord>(LEGACY_KEY_MISSING_RECORD_KEY);

  /** Slack answering as told; returns the texts it was sent. */
  function slack(ok: () => boolean) {
    const texts: string[] = [];
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) => {
        if (String(input) !== WEBHOOK)
          throw new Error(`unexpected fetch ${String(input)}`);
        const body: unknown = JSON.parse(String(init?.body));
        if (
          typeof body === 'object' &&
          body !== null &&
          'text' in body &&
          typeof body.text === 'string'
        )
          texts.push(body.text);
        return new Response(ok() ? 'ok' : 'nope', { status: ok() ? 200 : 500 });
      });
    return { texts, restore: () => spy.mockRestore() };
  }

  /** The alert is sent off the boot path: wait until the record says how it went. */
  async function alertAttempts(
    h: UserObjectHarness,
    attempts: number,
  ): Promise<LegacyKeyMissingRecord> {
    for (let i = 0; i < 200; i++) {
      const record = await recordOf(h);
      if (record && record.alert.attempts >= attempts) return record;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`the alert never reached attempt ${attempts}`);
  }

  it('starts the user empty, records it, alerts once, and keeps the old copy through chats, saves and restarts', async () => {
    const s = undecryptableLegacy(async () => keyMissing);
    const hook = slack(() => true);
    try {
      await withObject(
        'legacy-key-missing-fallback',
        { ownerStore: s.ownerStore, env: { SLACK_ALERT_WEBHOOK_URL: WEBHOOK } },
        async (h) => {
          s.attach(h);
          await h.ready();

          // Started, with nothing in it.
          expect(h.db()).not.toBeNull();
          expect(await h.call('hasLocalTurns', h.db())).toBe(false);
          // The slow read ran once; the same boot's second look asked the key check instead.
          expect(s.legacy.load).toHaveBeenCalledTimes(1);
          // The record is there, and "nothing usable in Matrix" was NOT concluded.
          const record = await alertAttempts(h, 1);
          expect(record.current.eventId).toBe(LEGACY_EVENT);
          expect(record.decision).toBe('started-with-empty-history');
          expect(record.alert.deliveredAt).not.toBeNull();
          expect(await h.storage.get('meta:legacyUnusable')).toBeUndefined();
          expect(hook.texts).toHaveLength(1);
          expect(hook.texts[0]).toContain('started with EMPTY history');
          expect(hook.texts[0]).toContain(USER_DID);
          expect(hook.texts[0]).toContain(LEGACY_EVENT);
          // The record travels in the user's own database.
          const mirrored = await h.db()!.get<{
            value: string;
          }>('SELECT value FROM user_kv WHERE namespace = ? AND key = ?', [LEGACY_HISTORY_KV.namespace, LEGACY_HISTORY_KV.key]);
          expect(JSON.parse(mirrored!.value)).toMatchObject({
            decision: 'started-with-empty-history',
            current: { eventId: LEGACY_EVENT, sessionId: 'megolm-session' },
          });

          // The user chats and the copy is saved: the old copy is not removed.
          await h.writeTurn();
          while (await h.call('compactionTick', h.db()));
          await h.call('markDirty');
          await h.call('flushToOwnerStore');
          expect(s.primary.upstream.saves).toBeGreaterThanOrEqual(1);
          expect(s.legacy.remove).not.toHaveBeenCalled();
          expect(s.legacy.save).not.toHaveBeenCalled();

          // A later boot: no second alert, no second record, still nothing removed.
          await h.restart();
          s.attach(h);
          await h.ready();
          await new Promise((resolve) => setTimeout(resolve, 50));
          expect(hook.texts).toHaveLength(1);
          expect((await recordOf(h))?.current.recordedAt).toBe(
            record.current.recordedAt,
          );
          expect(s.legacy.remove).not.toHaveBeenCalled();
          expect(await h.call('hasLocalTurns', h.db())).toBe(true);
        },
      );
    } finally {
      hook.restore();
    }
  });

  it('refuses the user, as before, when the key is not confirmed missing: no record, no alert, no working copy', async () => {
    const s = undecryptableLegacy(async () => ({
      status: 'not-confirmed',
      reason: 'backup-lookup-failed',
      detail: 'HTTP 502 no errcode',
    }));
    const hook = slack(() => true);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      await withObject(
        'legacy-key-not-confirmed',
        { ownerStore: s.ownerStore, env: { SLACK_ALERT_WEBHOOK_URL: WEBHOOK } },
        async (h) => {
          s.attach(h);
          const boot = h.ready().catch((err: unknown) => err);
          await vi.runAllTimersAsync();
          const failure = parseOwnerCopyFailure(await boot);
          expect(failure).toMatchObject({
            code: 'OWNER_COPY_UNAVAILABLE',
            httpStatus: 503,
            retryable: true,
          });
          // Every attempt of the boot's own retry loop read and failed.
          expect(s.legacy.load).toHaveBeenCalledTimes(4);
          expect(await recordOf(h)).toBeUndefined();
          expect(h.db()).toBeNull();
          expect(hook.texts).toHaveLength(0);
          expect(s.legacy.remove).not.toHaveBeenCalled();
        },
      );
    } finally {
      vi.useRealTimers();
      hook.restore();
    }
  });

  it('does not block the boot when Slack is down, and delivers the alert once on a later boot', async () => {
    const s = undecryptableLegacy(async () => keyMissing);
    let slackUp = false;
    const hook = slack(() => slackUp);
    try {
      await withObject(
        'legacy-key-alert-retry',
        { ownerStore: s.ownerStore, env: { SLACK_ALERT_WEBHOOK_URL: WEBHOOK } },
        async (h) => {
          s.attach(h);
          await h.ready();
          expect(h.db()).not.toBeNull();
          const failed = await alertAttempts(h, 1);
          expect(failed.alert.deliveredAt).toBeNull();
          expect(failed.alert.lastError).toBe('Slack did not accept the alert');

          slackUp = true;
          await h.restart();
          s.attach(h);
          await h.ready();
          const delivered = await alertAttempts(h, 2);
          expect(delivered.alert.deliveredAt).not.toBeNull();

          await h.restart();
          s.attach(h);
          await h.ready();
          await new Promise((resolve) => setTimeout(resolve, 50));
          expect((await recordOf(h))?.alert.attempts).toBe(2);
          expect(hook.texts).toHaveLength(2);
        },
      );
    } finally {
      hook.restore();
    }
  });

  it('imports the old history by itself when the key comes back before the user has chatted, and says so once', async () => {
    let keyBack = false;
    const s = undecryptableLegacy(async () =>
      keyBack
        ? {
            status: 'decryptable',
            roomId: '!room:hs.test',
            eventId: LEGACY_EVENT,
          }
        : keyMissing,
    );
    const hook = slack(() => true);
    try {
      await withObject(
        'legacy-key-comes-back',
        { ownerStore: s.ownerStore, env: { SLACK_ALERT_WEBHOOK_URL: WEBHOOK } },
        async (h) => {
          s.attach(h);
          await h.ready();
          await alertAttempts(h, 1);
          expect(await h.call('hasLocalTurns', h.db())).toBe(false);

          // The key is restored into the oracle's backup: the copy decrypts.
          const history = await sqliteFile(h, 'history.db', true);
          keyBack = true;
          s.legacy.load.mockImplementation(async () => ({
            stream: streamOfBytes(history),
            etag: LEGACY_EVENT,
          }));

          await h.restart();
          s.attach(h);
          await h.ready();
          expect(
            await h.saver().getTuple({
              configurable: { thread_id: 'legacy', checkpoint_ns: '' },
            }),
          ).toBeDefined();
          for (let i = 0; i < 200 && hook.texts.length < 2; i++)
            await new Promise((resolve) => setTimeout(resolve, 5));
          expect(hook.texts).toHaveLength(2);
          expect(hook.texts[1]).toContain(
            'Old chat history recovered and imported',
          );
          const record = await recordOf(h);
          expect(record?.imported).not.toBeNull();
          expect(record?.current.eventId).toBe(LEGACY_EVENT);
          // Now that the history is in the system of record, the legacy copy
          // is the ordinary migrated copy and is cleaned up as always.
          expect(s.primary.upstream.saves).toBeGreaterThanOrEqual(1);
          expect(s.legacy.remove).toHaveBeenCalledTimes(1);
        },
      );
    } finally {
      hook.restore();
    }
  });

  it('never imports over, or probes for, a user who has chatted since', async () => {
    let keyBack = false;
    const s = undecryptableLegacy(async () =>
      keyBack
        ? {
            status: 'decryptable',
            roomId: '!room:hs.test',
            eventId: LEGACY_EVENT,
          }
        : keyMissing,
    );
    await withObject(
      'legacy-key-back-after-chat',
      { ownerStore: s.ownerStore },
      async (h) => {
        s.attach(h);
        await h.ready();
        await h.writeTurn('new-session');
        const history = await sqliteFile(h, 'history.db', true);
        keyBack = true;
        s.legacy.load.mockImplementation(async () => ({
          stream: streamOfBytes(history),
          etag: LEGACY_EVENT,
        }));
        const readsBefore = s.legacy.load.mock.calls.length;

        await h.restart();
        s.attach(h);
        await h.ready();
        // The new history is what the user has; the old copy was not read,
        // not merged in, and not removed.
        expect(
          await h.saver().getTuple({
            configurable: { thread_id: 'new-session', checkpoint_ns: '' },
          }),
        ).toBeDefined();
        expect(
          await h.saver().getTuple({
            configurable: { thread_id: 'legacy', checkpoint_ns: '' },
          }),
        ).toBeUndefined();
        expect(s.legacy.load.mock.calls.length).toBe(readsBefore);
        expect((await recordOf(h))?.imported).toBeNull();
        expect(s.legacy.remove).not.toHaveBeenCalled();
      },
    );
  });

  it('keeps the alert owed, and says so, while no webhook is configured', async () => {
    const s = undecryptableLegacy(async () => keyMissing);
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    try {
      await withObject(
        'legacy-key-no-webhook',
        { ownerStore: s.ownerStore },
        async (h) => {
          s.attach(h);
          await h.ready();
          expect(h.db()).not.toBeNull();
          expect((await recordOf(h))?.alert).toEqual({
            deliveredAt: null,
            attempts: 0,
            lastError: null,
          });
          expect(
            errors.mock.calls.some(([line]) =>
              String(line).includes('SLACK_ALERT_WEBHOOK_URL is not set'),
            ),
          ).toBe(true);
        },
      );
    } finally {
      errors.mockRestore();
    }
  });
});

describe('the expired-blob sweep', () => {
  it('runs at most once an hour while nothing is left to page through', async () => {
    await withObject('blob-sweep-throttle', {}, async (h) => {
      await verifiedCopy(h);
      const list = vi.spyOn(h.storage, 'list');
      try {
        await h.fireAlarm();
        await h.fireAlarm();
        const blobLists = list.mock.calls.filter(
          ([options]) => options?.prefix === 'blob:',
        );
        expect(blobLists).toHaveLength(1);
      } finally {
        list.mockRestore();
      }
    });
  });
});

describe('resetting the working copy', () => {
  /** The owner store answers only once the object holds a delegation, as the VFS does. */
  function requireDelegation(h: UserObjectHarness): void {
    h.store.load.mockImplementation(async () => {
      const delegations = h.field('delegations');
      if (!(delegations instanceof Map) || !delegations.has(USER_DID))
        throw new VfsNoDelegationError(USER_DID, 'no-delegation');
      return null;
    });
  }

  it('boots an object that never booted, with the delegation the request carried', async () => {
    await withObject('reset-fresh-object', {}, async (h) => {
      requireDelegation(h);
      expect(await h.storage.get('meta:userDid')).toBeUndefined();

      expect(
        await h.call('resetWorkingCopy', {
          userDid: USER_DID,
          ucanDelegation: 'reset-grant',
        }),
      ).toEqual({ reloadedFromOwnerStore: false });

      expect(h.db()).not.toBeNull();
      const status = await h.call('storageStatus');
      expect(status).toMatchObject({
        writeGeneration: expect.any(Number),
        tier: expect.any(Object),
      });
      expect(await h.storage.get('meta:userDid')).toBe(USER_DID);
    });
  });

  it('keeps the delegation the reset request carried', async () => {
    await withObject('reset-keeps-delegation', {}, async (h) => {
      await h.call('ready', { userDid: USER_DID, ucanDelegation: 'old-grant' });

      await h.call('resetWorkingCopy', {
        userDid: USER_DID,
        ucanDelegation: 'new-grant',
      });

      const delegations = h.field('delegations');
      expect(delegations instanceof Map && delegations.get(USER_DID)).toEqual({
        raw: 'new-grant',
      });
      expect(
        await h.storage.get<{ raw: string }>('meta:delegation'),
      ).toMatchObject({ raw: 'new-grant' });
    });
  });

  it('refuses a DID other than the one the object is bound to', async () => {
    await withObject('reset-other-did', {}, async (h) => {
      await verifiedCopy(h);
      const etag = await h.storage.get('meta:ownerEtag');
      await expect(
        h.call('resetWorkingCopy', {
          userDid: 'did:ixo:someone-else',
          ucanDelegation: 'other-grant',
        }),
      ).rejects.toThrow('did:ixo:someone-else');
      expect(h.db()).not.toBeNull();
      expect(await h.storage.get('meta:ownerEtag')).toBe(etag);
    });
  });
});

describe('user-wide run listings and Stop', () => {
  const identity = { userDid: USER_DID };

  function coordinatorOf(h: UserObjectHarness): RunCoordinator {
    const runs = h.field('runs');
    if (!(runs instanceof RunCoordinator)) throw new Error('not booted');
    return runs;
  }

  /** Attempts that run until aborted, then wind down after `windDownMs`. */
  function attemptsUntilAborted(h: UserObjectHarness, windDownMs = 0) {
    Reflect.set(h.host, 'runAttempt', async (live: LiveRun) => {
      await new Promise((resolve) =>
        live.abort.signal.addEventListener('abort', resolve),
      );
      await new Promise((resolve) => setTimeout(resolve, windDownMs));
      return { status: 'aborted', text: '' };
    });
  }

  function begin(
    h: UserObjectHarness,
    runId: string,
    sessionId: string,
    client: 'portal' | 'matrix' | 'channel' = 'portal',
    roomId?: string,
  ) {
    return coordinatorOf(h).begin({
      runId,
      sessionId,
      requestId: runId,
      client,
      request: JSON.stringify({
        turn: {
          identity,
          sessionId,
          message: 'hi',
          client,
          requestId: runId,
          ...(roomId ? { roomId } : {}),
        },
      }),
      multitask: 'interrupt',
    });
  }

  async function sessionIn(
    h: UserObjectHarness,
    sessionId: string,
    roomId: string,
  ) {
    await sessionsOf(h).createSession({
      sessionId,
      roomId,
      oracleName: 'Test',
      oracleDid: 'did:ixo:oracle1',
      oracleEntityDid: 'did:ixo:oracle1',
    });
  }

  it("lists the busy chats of the user's main room, on GET /runs/active and as activeRun on GET /sessions", async () => {
    await withObject('active-runs-listing', {}, async (h) => {
      h.gateway.resolveUserRoom.mockResolvedValue({
        roomId: '!main',
        alias: '#main',
      });
      await h.ready();
      await sessionIn(h, 'busy', '!main');
      await sessionIn(h, 'idle', '!main');
      await sessionIn(h, 'elsewhere', '!other');
      attemptsUntilAborted(h);
      await begin(h, 'r-busy', 'busy');
      await begin(h, 'r-elsewhere', 'elsewhere', 'matrix', '!other');
      await begin(h, 'r-task', 'task:t1');
      // A room thread whose session row the attempt has not written yet.
      await begin(h, 'r-thread', '$thread-root', 'matrix', '!main');

      const active = (await h.call('activeRuns', identity)) as RunSummary[];
      expect(active.map((r) => [r.runId, r.client, r.status])).toEqual([
        ['r-busy', 'portal', 'running'],
        ['r-thread', 'matrix', 'running'],
      ]);
      for (const summary of active)
        expect(summary).not.toHaveProperty('partialText');

      const { sessions } = (await h.call('listSessions', identity)) as {
        sessions: SessionSummary[];
      };
      const byId = new Map(sessions.map((s) => [s.sessionId, s]));
      expect([...byId.keys()].sort()).toEqual(['busy', 'idle']);
      expect(byId.get('busy')?.activeRun).toMatchObject({
        runId: 'r-busy',
        sessionId: 'busy',
        status: 'running',
      });
      expect(byId.get('idle')).not.toHaveProperty('activeRun');

      const runs = coordinatorOf(h);
      for (const sessionId of ['busy', 'elsewhere', 'task:t1', '$thread-root'])
        await runs.abortAllForSession(sessionId);
      expect(await h.call('activeRuns', identity)).toEqual([]);
      const after = (await h.call('listSessions', identity)) as {
        sessions: SessionSummary[];
      };
      for (const session of after.sessions)
        expect(session).not.toHaveProperty('activeRun');
    });
  });

  it('reports the browser call a run is parked on as waitingFor on GET /runs/active, GET /sessions/:id/run and the session row, and drops it when the call ends', async () => {
    await withObject('active-runs-waiting', {}, async (h) => {
      h.gateway.resolveUserRoom.mockResolvedValue({
        roomId: '!main',
        alias: '#main',
      });
      await h.ready();
      await sessionIn(h, 'busy', '!main');
      attemptsUntilAborted(h);
      await begin(h, 'r-busy', 'busy');
      const listings = async () => {
        const active = (await h.call('activeRuns', identity)) as RunSummary[];
        const own = (await h.call(
          'sessionRun',
          identity,
          'busy',
        )) as RunSummary | null;
        const { sessions } = (await h.call('listSessions', identity)) as {
          sessions: SessionSummary[];
        };
        return [
          active[0],
          own,
          sessions.find((s) => s.sessionId === 'busy')?.activeRun,
        ];
      };
      for (const summary of await listings())
        expect(summary).not.toHaveProperty('waitingFor');

      // The turn's browser tool, with no browser of the chat connected.
      const realtime = h.field('realtime');
      if (!(realtime instanceof RealtimeEndpoint))
        throw new Error('no realtime endpoint');
      const turn = new AbortController();
      const outcome = realtime.frontend
        .callBrowserTool({
          sessionId: 'busy',
          toolCallId: 'tc-r-busy',
          toolName: 'mutate_topic',
          args: {},
          signal: turn.signal,
        })
        .then(
          () => 'resolved',
          (err: unknown) => (err instanceof Error ? err.message : String(err)),
        );
      for (const summary of await listings())
        expect(summary).toMatchObject({
          runId: 'r-busy',
          status: 'running',
          waitingFor: {
            kind: 'browser',
            toolName: 'mutate_topic',
            since: expect.stringMatching(/^\d{4}-/),
          },
        });

      turn.abort();
      expect(await outcome).toBe(
        'Browser tool mutate_topic was not sent: the turn was aborted',
      );
      for (const summary of await listings())
        expect(summary).not.toHaveProperty('waitingFor');
      await coordinatorOf(h).abortAllForSession('busy');
    });
  });

  it('never builds the realtime endpoint to answer a listing', async () => {
    await withObject('active-runs-no-endpoint', {}, async (h) => {
      await h.ready();
      attemptsUntilAborted(h);
      await begin(h, 'r1', 's1');
      // An instance whose endpoint was never built (no socket, no turn
      // context yet): the listings leave it unbuilt.
      Reflect.set(h.host, 'realtimeEndpoint', null);
      const active = (await h.call('activeRuns', identity)) as RunSummary[];
      expect(active.map((r) => r.runId)).toEqual(['r1']);
      expect(active[0]).not.toHaveProperty('waitingFor');
      expect(await h.call('sessionRun', identity, 's1')).not.toHaveProperty(
        'waitingFor',
      );
      expect(h.field('realtimeEndpoint')).toBeNull();
      await coordinatorOf(h).abortAllForSession('s1');
    });
  });

  it('a cold object that has run nothing since its last boot answers without booting', async () => {
    await withObject('active-runs-cold', {}, async (h) => {
      await h.ready();
      expect(await h.storage.get('meta:runsMaybeActive')).toBe(false);
      const loads = h.store.load.mock.calls.length;
      await h.restart();
      expect(await h.call('activeRuns', identity)).toEqual([]);
      expect(h.field('initPromise')).toBeNull();
      expect(h.db()).toBeNull();
      expect(h.store.load.mock.calls.length).toBe(loads);
    });
  });

  it('boots for a cold poll once a run was created, and clears the mark when that boot finds nothing running', async () => {
    await withObject('active-runs-marked', {}, async (h) => {
      await h.ready();
      Reflect.set(h.host, 'runAttempt', async () => ({
        status: 'finished',
        text: 'done',
      }));
      const { live } = await begin(h, 'r1', 's1');
      await live.done;
      expect(await h.storage.get('meta:runsMaybeActive')).toBe(true);
      await h.restart();
      expect(await h.call('activeRuns', identity)).toEqual([]);
      expect(h.db()).not.toBeNull();
      expect(await h.storage.get('meta:runsMaybeActive')).toBe(false);
    });
  });

  it('Stop on a run only the store knows (recovering after a reset) boots the object and ends it', async () => {
    await withObject('abort-stored-only', {}, async (h) => {
      await h.ready();
      const store = h.field('runStore');
      if (!(store instanceof RunStore)) throw new Error('not booted');
      await store.create({
        runId: 'orphan',
        sessionId: 's1',
        requestId: 'orphan',
        client: 'portal',
        status: 'running',
        request: JSON.stringify({
          turn: { ...portalTurn, requestId: 'orphan' },
        }),
        checkpointId: null,
        instanceId: 'previous-instance',
      });
      await h.restart();
      expect(await h.call('abortTurn', 's1', identity)).toBe(true);
      expect(coordinatorOf(h).records()).toEqual([]);
      const reopened = h.field('runStore');
      if (!(reopened instanceof RunStore)) throw new Error('not booted');
      expect((await reopened.get('orphan'))?.status).toBe('aborted');
    });
  });

  it('Stop answers once the stopped run has ended, so the next look sees the chat idle', async () => {
    await withObject('abort-settled', {}, async (h) => {
      await h.ready();
      attemptsUntilAborted(h, 50);
      await begin(h, 'r1', 's1');
      expect(
        ((await h.call('activeRuns', identity)) as RunSummary[]).length,
      ).toBe(1);
      expect(await h.call('abortTurn', 's1', identity)).toBe(true);
      expect(coordinatorOf(h).records()).toEqual([]);
      expect(await h.call('activeRuns', identity)).toEqual([]);
      expect(await h.call('abortTurn', 's1', identity)).toBe(false);
    });
  });
});

describe('work the gateway hands over starts from a fresh invocation (loop limit)', () => {
  const HOUSEKEEPING_KEY = 'meta:housekeepingAt';

  it('closing a status card answers at once; the post waits for an alarm, which skips the full tick', async () => {
    await withObject('fresh-invocation-finish', {}, async (h) => {
      await h.ready();
      await h.settle();
      const later = Date.now() + 3_600_000;
      await h.storage.put(HOUSEKEEPING_KEY, later);
      await h.storage.setAlarm(later);
      const ticks = recordCalls(h.host, 'persistAccess');
      const card = h.field('workStatus') as {
        beginTurn: (turn: object) => void;
        emit: (requestId: string, phase: string) => void;
      };
      card.beginTurn({
        requestId: 'req-1',
        roomId: '!room:mx',
        threadId: '$thread',
        sessionId: 'thread:$thread',
        forEventId: '$msg',
      });
      card.emit('req-1', 'routing');
      await vi.waitFor(() =>
        expect(h.gateway.sendEvent).toHaveBeenCalledTimes(1),
      );

      // The RPC returns before the closing post; the post waits for an alarm.
      await h.call('finishWorkStatus', 'req-1', 'done');
      await vi.waitFor(async () => {
        expect(await h.storage.getAlarm()).toBeLessThanOrEqual(Date.now());
      });
      expect(h.gateway.sendEvent).toHaveBeenCalledTimes(1);

      await h.fireAlarm();
      await h.settle();
      expect(h.gateway.sendEvent).toHaveBeenCalledTimes(2);
      expect(String(h.gateway.sendEvent.mock.calls[1]?.[2])).toContain(
        '"phase":"done"',
      );
      // A wake only for the gate: no full housekeeping tick, and the alarm
      // is back on the deadline that was pending.
      expect(ticks).toHaveLength(0);
      expect(await h.storage.getAlarm()).toBe(later);
    });
  });

  it('a room turn waits for the alarm and a second dispatch of the same event attaches to it; Portal turns do not wait', async () => {
    await withObject('fresh-invocation-claim', {}, async (h) => {
      await h.ready();
      await h.settle();
      await h.storage.put(HOUSEKEEPING_KEY, Date.now() + 3_600_000);
      const ran: string[] = [];
      Object.defineProperty(h.host, 'runTurnInPlace', {
        value: async (req: { requestId: string; eventId?: string }) => {
          ran.push(req.requestId);
          return {
            sessionId: 's',
            requestId: req.requestId,
            text: 'hi',
            toolCalls: [],
          };
        },
      });
      const identity = { userDid: USER_DID };
      const room = (requestId: string) => ({
        identity,
        sessionId: 's',
        message: 'hello',
        client: 'matrix',
        eventId: '$E',
        roomId: '!room:mx',
        requestId,
      });
      const first = h.call('runTurn', room('r1'));
      const replay = h.call('runTurn', room('r2'));
      await vi.waitFor(async () => {
        expect(await h.storage.getAlarm()).toBeLessThanOrEqual(Date.now());
      });
      expect(ran).toEqual([]);

      await h.fireAlarm();
      const [a, b] = await Promise.all([first, replay]);
      expect(ran).toEqual(['r1']);
      expect(a).toEqual(b);

      // Not a room turn: runs at once, no alarm needed.
      await h.call('runTurn', {
        ...room('r3'),
        client: 'portal',
        eventId: undefined,
      });
      expect(ran).toEqual(['r1', 'r3']);
      await h.settle();
    });
  });

  it('a gate wake does not boot a bare object', async () => {
    await withObject('fresh-invocation-bare', {}, async (h) => {
      const gate = h.field('freshInvocations') as {
        enter: (label: string) => Promise<{ fresh: boolean; end: () => void }>;
      };
      const entered = gate.enter('group summary');
      await vi.waitFor(async () => {
        expect(await h.storage.getAlarm()).not.toBeNull();
      });
      await h.fireAlarm();
      const lease = await entered;
      expect(lease.fresh).toBe(true);
      lease.end();
      expect(h.db()).toBeNull();
      expect(await h.storage.getAlarm()).toBeNull();
      await h.settle();
    });
  });
});

it('reads a restricted task through MCP and the native owner route over the same SQLite working copy', async () => {
  const [oracle, owner] = await Promise.all([
    generateKeypair(),
    generateKeypair(),
  ]);
  const origin = 'https://oracle.example';
  const sessionId = '$mcp-task';
  const taskId = 'task_private_01234567';
  await withObject(
    'mcp-task-card',
    { env: { ORACLE_DID: oracle.did } },
    async (h) => {
      await h.call('ready', { userDid: owner.did });
      await newSession(h, sessionId);
      const at = new Date().toISOString();
      const store = new TasksStore(h.db()!, console);
      await store.insert({
        id: taskId,
        title: 'Restricted brief',
        intent: 'Private source text',
        executionProfile: 'supplied-context-markdown',
        status: 'active',
        schedule: { kind: 'once', at },
        createdAt: at,
        updatedAt: at,
        approval: 'before-action',
        consecutiveFailures: 0,
        lastResult: { ok: true, summary: 'Private result text', at },
      });
      const shell = createShell({
        taskCardMcp: publishTaskCardMcp({ origins: [origin] }),
      });
      const bindings = {
        ORACLE_DID: oracle.did,
        BLOCKSYNC_GRAPHQL_URL: origin,
        ACTION_INTERACTIONS_ENABLED: 'true',
        USER_ORACLE: {
          idFromName: (key: string) => key,
          get: (key: string) => {
            expect(key).toBe(userObjectName(owner.did, oracle.did));
            return h.host;
          },
        },
      };
      const headers = {
        'x-auth-type': 'ucan',
        authorization:
          'Bearer ' +
          (await serializeInvocation(
            await createInvocation({
              issuer: owner.signer,
              audience: oracle.did,
              capability: { can: '*', with: 'ixo:oracle' },
              expiration: Math.floor(Date.now() / 1000) + 300,
            }),
          )),
      };
      const native = await shell.request(
        origin +
          '/action-interactions/tasks/' +
          taskId +
          '?sessionId=' +
          encodeURIComponent(sessionId),
        { headers },
        bindings,
      );
      expect(native.status).toBe(200);
      const nativeText = await native.text();
      expect(JSON.parse(nativeText)).toMatchObject({
        task: {
          title: 'Restricted brief',
          restricted: true,
          approval: 'before-action',
          lastResult: { ok: true, at },
        },
      });
      expect(nativeText).not.toMatch(/Private source text|Private result text/);
      const client = new Client(
        { name: 'test', version: '1' },
        { versionNegotiation: { mode: { pin: '2026-07-28' } } },
      );
      try {
        await client.connect(
          new StreamableHTTPClientTransport(
            new URL('/action-interactions/mcp', origin),
            {
              requestInit: { headers },
              fetch: async (input, init) =>
                shell.request(new Request(input, init), {}, bindings),
            },
          ),
        );
        const result = await client.callTool({
          name: 'get_task_card',
          arguments: { sessionId, taskId },
        });
        expect(result.content).toEqual([{ type: 'text', text: nativeText }]);
        expect(
          (
            await client.callTool({
              name: 'get_task_card',
              arguments: { sessionId: '$missing', taskId },
            })
          ).isError,
        ).toBe(true);
        expect(
          (
            await client.callTool({
              name: 'get_task_card',
              arguments: { sessionId, taskId: 'task_unknown_11111111' },
            })
          ).isError,
        ).toBe(true);
        expect((await store.get(taskId))?.approval).toBe('before-action');
      } finally {
        await client.close();
      }
    },
  );
});

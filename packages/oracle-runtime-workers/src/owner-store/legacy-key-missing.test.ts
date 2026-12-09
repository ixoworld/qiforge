import { describe, expect, it, vi } from 'vitest';
import type { LegacySnapshotKeyCheck } from '../do/contracts';
import { VfsNoDelegationError } from './ixo-vfs-store';
import {
  LEGACY_KEY_MISSING_RECORD_KEY,
  LegacyKeyMissingError,
  LegacyKeyMissingGuard,
  LegacyPreservationError,
  legacyHistoryImportedAlertText,
  legacyKeyMissingAlertText,
  type LegacyKeyMissingRecord,
  type RecordStorage,
} from './legacy-key-missing';
import { MigratingOwnerStore } from './migrating-store';
import {
  isRetryableOwnerCopyError,
  OwnerCopyUnavailableError,
} from './owner-copy-errors';
import {
  bytesOfStream,
  NotSqliteFileError,
  snapshotOfBytes,
  streamOfBytes,
  type OwnerStore,
} from './types';

const USER = 'did:ixo:ixo1user';
const ROOM = '!room:testmx.ixo.earth';
const EVENT = '$legacyCheckpoint';
const SESSION = 'eaU/CyQYsession';
const POINTER = JSON.stringify({ eventId: EVENT });
const NOW = Date.UTC(2026, 11, 3, 18, 12, 5);

const missing = (
  over: Partial<{ eventId: string; sessionId: string }> = {},
): LegacySnapshotKeyCheck => ({
  status: 'key-missing-from-backup',
  pointer: JSON.stringify({ eventId: over.eventId ?? EVENT }),
  evidence: {
    roomId: ROOM,
    eventId: over.eventId ?? EVENT,
    sessionId: over.sessionId ?? SESSION,
    algorithm: 'm.megolm.v1.aes-sha2',
    senderUserId: '@oracle:testmx.ixo.earth',
    senderDeviceId: 'MMWQTGGGLF',
    senderKey: 'curve25519key',
    originServerTs: Date.UTC(2026, 8, 5, 13, 10, 0),
    backupVersion: '2',
    backupAlgorithm: 'm.megolm_backup.v1.curve25519-aes-sha2',
    backupKeyCount: 209,
    backupEtag: '17',
    decryptionFailureCode: 'HISTORICAL_MESSAGE_WORKING_BACKUP',
    checkedAt: NOW,
  },
});

/** In-memory Durable Object storage, structured-cloning like the real one. */
function memStorage(
  opts: { failPut?: () => boolean; corruptRead?: () => boolean } = {},
) {
  const map = new Map<string, unknown>();
  const puts: unknown[] = [];
  const storage: RecordStorage = {
    get: async <T>(key: string) => {
      const value = map.get(key);
      if (value === undefined) return undefined;
      const copy = structuredClone(value) as Record<string, unknown>;
      if (opts.corruptRead?.()) copy['userDid'] = 'did:ixo:someone-else';
      return copy as T;
    },
    put: async <T>(key: string, value: T) => {
      if (opts.failPut?.()) throw new Error('storage put failed');
      puts.push(structuredClone(value));
      map.set(key, structuredClone(value));
    },
  };
  return {
    storage,
    puts,
    record: () =>
      map.get(LEGACY_KEY_MISSING_RECORD_KEY) as
        | LegacyKeyMissingRecord
        | undefined,
    clear: () => map.clear(),
  };
}

function guardOver(
  storage: RecordStorage,
  check: () => Promise<LegacySnapshotKeyCheck>,
  log: (level: 'log' | 'warn' | 'error', message: string) => void = () =>
    undefined,
) {
  return new LegacyKeyMissingGuard({
    storage,
    check,
    storageKey: 'user_oracle',
    identity: {
      network: 'testnet',
      oracleDid: 'did:ixo:ixo1oracle',
      oracleName: 'IXO Companion',
      userDid: USER,
      runtimeVersion: '0.67.0',
    },
    now: () => NOW,
    log,
  });
}

/** A legacy store whose copy exists (`head`) and whose read behaves as told; counts every destructive call. */
function legacyStore(load: () => Promise<never> | Promise<null>) {
  const calls = { load: 0, remove: 0, save: 0 };
  const store: OwnerStore = {
    kind: 'matrix',
    load: async () => {
      calls.load += 1;
      return load();
    },
    save: async () => {
      calls.save += 1;
      throw new Error('the legacy store must never be written');
    },
    head: async () => ({ etag: EVENT }),
    remove: async () => {
      calls.remove += 1;
    },
  };
  return { store, calls };
}

function vfsStore(opts: { file?: Uint8Array; loadError?: Error } = {}): {
  store: OwnerStore;
  saves: () => number;
} {
  let file = opts.file ? { bytes: opts.file, etag: 'vfs-v1' } : null;
  let saves = 0;
  return {
    saves: () => saves,
    store: {
      kind: 'vfs',
      load: async () => {
        if (opts.loadError) throw opts.loadError;
        return file
          ? { stream: streamOfBytes(file.bytes), etag: file.etag }
          : null;
      },
      save: async (snapshot) => {
        saves += 1;
        const bytes = await bytesOfStream(snapshot.open());
        file = { bytes, etag: `vfs-v${saves + 1}` };
        return { etag: file.etag, bytes: bytes.byteLength };
      },
      head: async () => (file ? { etag: file.etag } : null),
      remove: async () => {
        file = null;
      },
    },
  };
}

const decryptFailure = () =>
  Promise.reject(
    // What reaches the user object from the gateway: a bare message.
    new Error(
      `MatrixBotDO: cannot decrypt ${EVENT} in ${ROOM}: HISTORICAL_MESSAGE_WORKING_BACKUP`,
    ),
  );

function scenario(opts: {
  check: () => Promise<LegacySnapshotKeyCheck>;
  load?: () => Promise<never> | Promise<null>;
  vfs?: Parameters<typeof vfsStore>[0];
  storage?: ReturnType<typeof memStorage>;
}) {
  const storage = opts.storage ?? memStorage();
  const check = vi.fn(opts.check);
  const legacy = legacyStore(opts.load ?? decryptFailure);
  const vfs = vfsStore(opts.vfs);
  const guard = guardOver(storage.storage, check);
  const store = new MigratingOwnerStore({
    primary: vfs.store,
    legacy: legacy.store,
    keyMissing: guard,
    checkLegacyKey: check,
    log: () => undefined,
  });
  return { storage, check, legacy, vfs, guard, store };
}

describe('legacy copy whose key is provably gone', () => {
  it('starts the user empty only after the record is stored and read back, and touches nothing in the room', async () => {
    const s = scenario({ check: async () => missing() });

    expect(await s.store.load()).toBeNull();

    const record = s.storage.record();
    expect(record).toMatchObject({
      v: 1,
      decision: 'started-with-empty-history',
      network: 'testnet',
      oracleDid: 'did:ixo:ixo1oracle',
      userDid: USER,
      current: {
        roomId: ROOM,
        eventId: EVENT,
        sessionId: SESSION,
        pointer: POINTER,
        storageKey: 'user_oracle',
        senderDeviceId: 'MMWQTGGGLF',
        backupVersion: '2',
        backupKeyCount: 209,
        recordedAt: NOW,
        runtimeVersion: '0.67.0',
      },
      earlier: [],
      alert: { deliveredAt: null, attempts: 0 },
      imported: null,
    });
    // The legacy copy was read once and never removed or written.
    expect(s.legacy.calls).toEqual({ load: 1, remove: 0, save: 0 });
    expect(s.vfs.saves()).toBe(0);
  });

  it('holds no key material and no message content in the record', async () => {
    const s = scenario({ check: async () => missing() });
    await s.store.load();
    const text = JSON.stringify(s.storage.record());
    expect(text).not.toMatch(/ciphertext|session_data|"key":|plaintext|body/i);
  });

  const transient: [string, () => Promise<LegacySnapshotKeyCheck>][] = [
    [
      'the gateway could not be reached',
      async () => ({
        status: 'not-confirmed',
        reason: 'gateway-unavailable',
        detail: 'Network connection lost',
      }),
    ],
    [
      'the check hit a network error or timeout',
      async () => ({
        status: 'not-confirmed',
        reason: 'check-failed',
        detail: 'fetch failed',
      }),
    ],
    [
      'the homeserver answered 5xx on the backup lookup',
      async () => ({
        status: 'not-confirmed',
        reason: 'backup-lookup-failed',
        detail: 'HTTP 502 no errcode',
      }),
    ],
    [
      'the homeserver rate-limited the backup lookup (429)',
      async () => ({
        status: 'not-confirmed',
        reason: 'backup-lookup-failed',
        detail: 'HTTP 429 M_LIMIT_EXCEEDED',
      }),
    ],
    [
      'the key backup is not loaded on the device yet',
      async () => ({ status: 'not-confirmed', reason: 'backup-not-active' }),
    ],
    [
      'the key backup is being replaced',
      async () => ({
        status: 'not-confirmed',
        reason: 'backup-version-mismatch',
      }),
    ],
    [
      'the key backup changed during the check',
      async () => ({
        status: 'not-confirmed',
        reason: 'backup-changed-during-check',
      }),
    ],
    [
      'the key IS in the backup',
      async () => ({ status: 'not-confirmed', reason: 'key-in-backup' }),
    ],
    [
      'decryption failed for another reason',
      async () => ({
        status: 'not-confirmed',
        reason: 'decryption-failed-other',
        detail: 'UNKNOWN_ERROR',
      }),
    ],
    [
      'the event decrypts after all',
      async () => ({ status: 'decryptable', roomId: ROOM, eventId: EVENT }),
    ],
    ['the room has no snapshot', async () => ({ status: 'no-snapshot' })],
    [
      'the check itself throws',
      async () => {
        throw new Error('gateway method missing on an older build');
      },
    ],
  ];

  it.each(transient)(
    'refuses exactly as before when %s: no record, nothing started',
    async (_name, check) => {
      const s = scenario({ check });
      await expect(s.store.load()).rejects.toThrow(
        /cannot decrypt \$legacyCheckpoint/,
      );
      expect(s.storage.record()).toBeUndefined();
      expect(s.storage.puts).toHaveLength(0);
      expect(s.legacy.calls.remove).toBe(0);
      // The failure is still the retryable kind the boot always saw.
      const failure = await s.store.load().catch((err: unknown) => err);
      expect(isRetryableOwnerCopyError(failure)).toBe(true);
      expect(new OwnerCopyUnavailableError(USER, failure, 4).code).toBe(
        'OWNER_COPY_UNAVAILABLE',
      );
    },
  );

  it('does not conclude anything from the error text alone (no guard wired)', async () => {
    const legacy = legacyStore(decryptFailure);
    const store = new MigratingOwnerStore({
      primary: vfsStore().store,
      legacy: legacy.store,
      log: () => undefined,
    });
    await expect(store.load()).rejects.toThrow(
      /HISTORICAL_MESSAGE_WORKING_BACKUP/,
    );
  });

  it('refuses when the record cannot be written', async () => {
    const storage = memStorage({ failPut: () => true });
    const s = scenario({ check: async () => missing(), storage });
    const failure = await s.store.load().catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(LegacyPreservationError);
    expect(storage.record()).toBeUndefined();
    const reported = new OwnerCopyUnavailableError(USER, failure, 1);
    expect(reported.code).toBe('OWNER_COPY_UNAVAILABLE');
    expect(reported.retryable).toBe(true);
    expect(reported.message).toMatch(/cannot be decrypted/);
    expect(reported.message).toMatch(/nothing was started or changed/);
    expect(reported.message).not.toMatch(/file storage after/);
  });

  it('refuses when the record read back does not match what was written', async () => {
    let reads = 0;
    // First read: "is there a record?" (none). Later reads return a record
    // that differs from the one just written.
    const storage = memStorage({ corruptRead: () => (reads += 1) > 0 });
    const s = scenario({ check: async () => missing(), storage });
    await expect(s.store.load()).rejects.toBeInstanceOf(
      LegacyPreservationError,
    );
  });

  it('is idempotent: a second boot keeps the one record and skips the slow read', async () => {
    const s = scenario({ check: async () => missing() });
    await s.store.load();
    const first = structuredClone(s.storage.record());
    expect(s.storage.puts).toHaveLength(1);

    expect(await s.store.load()).toBeNull();
    expect(s.storage.puts).toHaveLength(1);
    expect(s.storage.record()).toEqual(first);
    // The second boot asked the key check first and never waited on the read.
    expect(s.legacy.calls.load).toBe(1);
  });

  it('completes safely after a crash that left the record without the boot finishing', async () => {
    // The record is in storage (written by a boot that then died); a new
    // object, with a new guard and store over the same storage, boots.
    const storage = memStorage();
    await scenario({ check: async () => missing(), storage }).store.load();
    const again = scenario({ check: async () => missing(), storage });
    expect(await again.store.load()).toBeNull();
    expect(storage.puts).toHaveLength(1);
    expect(storage.record()?.alert.deliveredAt).toBeNull();
  });

  it('re-checks instead of latching: a transient failure after the fallback refuses again', async () => {
    const answers: LegacySnapshotKeyCheck[] = [
      missing(),
      { status: 'not-confirmed', reason: 'check-failed' },
      { status: 'not-confirmed', reason: 'check-failed' },
    ];
    const s = scenario({ check: async () => answers.shift() ?? missing() });
    expect(await s.store.load()).toBeNull();
    await expect(s.store.load()).rejects.toThrow(/cannot decrypt/);
    expect(s.storage.puts).toHaveLength(1);
  });

  it('keeps the earlier finding when the pointer later names another undecryptable event', async () => {
    const answers = [
      missing(),
      missing({ eventId: '$other', sessionId: 's2' }),
    ];
    const s = scenario({ check: async () => answers.shift() ?? missing() });
    await s.store.load();
    await s.guard.confirmAndPreserve();
    const record = s.storage.record();
    expect(record?.current.eventId).toBe('$other');
    expect(record?.earlier.map((facts) => facts.eventId)).toEqual([EVENT]);
  });

  it('never asks about the key, and never records, when VFS could not be read (no delegation)', async () => {
    const s = scenario({
      check: async () => missing(),
      vfs: { loadError: new VfsNoDelegationError(USER, 'no-capability') },
    });
    // As before this change: the failed legacy read is what the boot sees.
    await expect(s.store.load()).rejects.toThrow(
      /cannot decrypt \$legacyCheckpoint/,
    );
    expect(s.check).not.toHaveBeenCalled();
    expect(s.storage.record()).toBeUndefined();
  });

  it('never consults the legacy copy when VFS holds the file', async () => {
    const s = scenario({
      check: async () => missing(),
      vfs: { file: new Uint8Array([1, 2, 3]) },
    });
    expect((await s.store.load())?.etag).toBe('vfs-v1');
    expect(s.legacy.calls.load).toBe(0);
    expect(s.check).not.toHaveBeenCalled();
  });

  it('leaves the corrupt-file case as it was: absent, no record', async () => {
    const s = scenario({
      check: async () => missing(),
      load: () => Promise.reject(new NotSqliteFileError('legacy copy', 100)),
    });
    expect(await s.store.load()).toBeNull();
    expect(s.check).not.toHaveBeenCalled();
    expect(s.storage.record()).toBeUndefined();
  });

  it('leaves a user without a legacy copy as they were', async () => {
    const s = scenario({
      check: async () => missing(),
      load: () => Promise.resolve(null),
    });
    expect(await s.store.load()).toBeNull();
    expect(s.check).not.toHaveBeenCalled();
    expect(s.storage.record()).toBeUndefined();
  });

  it('loadLegacy() says "key missing", never "no copy", so the object looks again on a later boot', async () => {
    const s = scenario({
      check: async () => missing(),
      vfs: { file: new Uint8Array([0]) },
    });
    await expect(s.store.loadLegacy()).rejects.toBeInstanceOf(
      LegacyKeyMissingError,
    );
    expect(s.storage.record()?.current.eventId).toBe(EVENT);
    expect(s.legacy.calls.remove).toBe(0);
  });
});

describe('a key that comes back', () => {
  it('reads the legacy copy again once the check no longer confirms the key missing', async () => {
    const legacyBytes = new Uint8Array([7, 7, 7]);
    let keyBack = false;
    const storage = memStorage();
    const check = vi.fn(
      async (): Promise<LegacySnapshotKeyCheck> =>
        keyBack
          ? { status: 'decryptable', roomId: ROOM, eventId: EVENT }
          : missing(),
    );
    const guard = guardOver(storage.storage, check);
    const legacy: OwnerStore = {
      kind: 'matrix',
      load: async () => {
        if (!keyBack) return decryptFailure();
        return { stream: streamOfBytes(legacyBytes), etag: EVENT };
      },
      save: async () => {
        throw new Error('never written');
      },
      head: async () => ({ etag: EVENT }),
      remove: async () => undefined,
    };
    const store = new MigratingOwnerStore({
      primary: vfsStore().store,
      legacy,
      keyMissing: guard,
      checkLegacyKey: check,
      log: () => undefined,
    });

    expect(await store.load()).toBeNull();
    keyBack = true;
    const copy = await store.load();
    expect(copy?.fromLegacy).toBe(true);
    expect(await bytesOfStream(copy!.stream)).toEqual(legacyBytes);

    // The object reports the import; the record keeps the finding and gains the import.
    await guard.noteLegacyImported(EVENT);
    expect(storage.record()?.imported?.at).toBe(NOW);
    expect(storage.record()?.current.eventId).toBe(EVENT);
    // Reported once only.
    const puts = storage.puts.length;
    await guard.noteLegacyImported(EVENT);
    expect(storage.puts).toHaveLength(puts);
  });
});

describe('removeLegacyCopy with an undecryptable legacy copy', () => {
  async function migrated(check: () => Promise<LegacySnapshotKeyCheck>) {
    const s = scenario({ check, vfs: { file: new Uint8Array([1]) } });
    return s;
  }

  it('never redacts a copy whose key is gone, even though VFS holds the confirmed file', async () => {
    const s = await migrated(async () => missing());
    expect(await s.store.removeLegacyCopy('vfs-v1')).toBe(false);
    expect(s.legacy.calls.remove).toBe(0);
  });

  it('never redacts on an unknown answer, and reports it so the caller looks again', async () => {
    const s = await migrated(async () => ({
      status: 'not-confirmed',
      reason: 'check-failed',
      detail: 'fetch failed',
    }));
    await expect(s.store.removeLegacyCopy('vfs-v1')).rejects.toThrow(
      /could not confirm it is decryptable/,
    );
    expect(s.legacy.calls.remove).toBe(0);
  });

  it('never redacts when the check answers about another event than the one the room points at', async () => {
    const s = await migrated(async () => ({
      status: 'decryptable',
      roomId: ROOM,
      eventId: '$another',
    }));
    await expect(s.store.removeLegacyCopy('vfs-v1')).rejects.toThrow(
      /could not confirm/,
    );
    expect(s.legacy.calls.remove).toBe(0);
  });

  it('never redacts without a way to check (and survives a storage reset: no stored marker is involved)', async () => {
    const storage = memStorage();
    const legacy = legacyStore(decryptFailure);
    const store = new MigratingOwnerStore({
      primary: vfsStore({ file: new Uint8Array([1]) }).store,
      legacy: legacy.store,
      keyMissing: guardOver(storage.storage, async () => missing()),
      log: () => undefined,
    });
    storage.clear();
    expect(await store.removeLegacyCopy('vfs-v1')).toBe(false);
    expect(legacy.calls.remove).toBe(0);
  });

  it('still redacts a migrated copy that is decryptable', async () => {
    const s = await migrated(async () => ({
      status: 'decryptable',
      roomId: ROOM,
      eventId: EVENT,
    }));
    expect(await s.store.removeLegacyCopy('vfs-v1')).toBe(true);
    expect(s.legacy.calls.remove).toBe(1);
  });

  it('keeps the legacy copy when the user chats and saves after the fallback', async () => {
    const s = scenario({ check: async () => missing() });
    expect(await s.store.load()).toBeNull();
    const saved = await s.store.save(snapshotOfBytes(new Uint8Array([5])));
    expect(await s.store.removeLegacyCopy(saved.etag)).toBe(false);
    expect(s.legacy.calls).toEqual({ load: 1, remove: 0, save: 0 });
  });
});

describe('Slack alert', () => {
  async function preserved() {
    const storage = memStorage();
    const errors: string[] = [];
    const guard = guardOver(
      storage.storage,
      async () => missing(),
      (level, message) => {
        if (level === 'error') errors.push(message);
      },
    );
    await guard.confirmAndPreserve();
    return { storage, guard, errors };
  }

  it('logs one structured line when the fallback happens', async () => {
    const { errors } = await preserved();
    expect(errors).toHaveLength(1);
    const line = JSON.parse(errors[0]!.replace('[legacy-key] ', '')) as Record<
      string,
      unknown
    >;
    expect(line).toMatchObject({
      event: 'legacy_history_key_missing',
      decision: 'started-with-empty-history',
      network: 'testnet',
      userDid: USER,
      roomId: ROOM,
      eventId: EVENT,
      sessionId: SESSION,
      backupVersion: '2',
      recordKey: LEGACY_KEY_MISSING_RECORD_KEY,
    });
  });

  it('is sent once, and never again on later boots', async () => {
    const { storage, guard } = await preserved();
    const send = vi.fn(async () => true);
    await guard.deliverAlerts(send);
    await guard.deliverAlerts(send);
    // A later boot: a new guard over the same storage.
    await guardOver(storage.storage, async () => missing()).deliverAlerts(send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(storage.record()?.alert).toEqual({
      deliveredAt: NOW,
      attempts: 1,
      lastError: null,
    });
  });

  it('does not block on a failed send, logs it, and is delivered once by a later boot', async () => {
    const { storage, guard, errors } = await preserved();
    const send = vi
      .fn<(text: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('Slack unreachable'))
      .mockResolvedValue(true);

    await expect(guard.deliverAlerts(send)).resolves.toBeUndefined();
    expect(storage.record()?.alert).toMatchObject({
      deliveredAt: null,
      attempts: 1,
      lastError: 'Slack did not accept the alert',
    });
    await guard.deliverAlerts(send);
    expect(storage.record()?.alert).toMatchObject({
      deliveredAt: null,
      attempts: 2,
      lastError: 'Slack unreachable',
    });
    expect(
      errors.filter((line) => line.includes('NOT delivered')),
    ).toHaveLength(2);

    await guard.deliverAlerts(send);
    await guard.deliverAlerts(send);
    expect(send).toHaveBeenCalledTimes(3);
    expect(storage.record()?.alert).toMatchObject({
      deliveredAt: NOW,
      attempts: 3,
      lastError: null,
    });
  });

  it('sends nothing when no fallback happened', async () => {
    const send = vi.fn(async () => true);
    await guardOver(memStorage().storage, async () => missing()).deliverAlerts(
      send,
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('says exactly what happened, with every identifier and no message content', async () => {
    const { storage } = await preserved();
    expect(legacyKeyMissingAlertText(storage.record()!)).toBe(
      [
        '[testnet] :rotating_light: *Old chat history could not be decrypted: a user was started with EMPTY history*',
        '• Oracle: IXO Companion (`did:ixo:ixo1oracle`)',
        '• User: `did:ixo:ixo1user`',
        "• What happened: this user's old chat history (the Node-era checkpoint in their Matrix room) could not be decrypted: the key is not in the oracle account's key backup. The user was started with empty history. The old history is preserved: nothing was deleted or changed in the room.",
        '• Room: `!room:testmx.ixo.earth`',
        '• Checkpoint event: `$legacyCheckpoint` (pointer `m.ixo.media_state` / `user_oracle`)',
        '• Megolm session: `eaU/CyQYsession`',
        '• Sent by: `@oracle:testmx.ixo.earth`, device `MMWQTGGGLF`, on 2026-09-05 13:10:00 UTC',
        '• Key backup checked: version 2 (209 keys, etag 17) answered "no such key" at 2026-12-03 18:12:05 UTC',
        "• Recovery record: Durable Object storage key `meta:legacyKeyMissing` of this user's object, copied to their database (`user_kv` `runtime.legacy-history` / `key-missing`)",
        '*What to check:*',
        "1. Why the key is missing: was the oracle account's key backup recreated, or was the event sent by a device that never backed its keys up?",
        "2. Whether another backup still holds session `eaU/CyQYsession` (the room bot's, or the user's own).",
        '3. If the key is put back into the oracle\'s backup: a user who has not chatted since gets the old history back by itself on their next visit; a user who has chatted since needs the manual import in docs/operations.md ("Old history whose key is missing").',
      ].join('\n'),
    );
  });

  it('sends a second alert, once, when the old history is imported after all', async () => {
    const { storage, guard } = await preserved();
    const sent: string[] = [];
    const send = async (text: string) => {
      sent.push(text);
      return true;
    };
    await guard.deliverAlerts(send);
    await guard.noteLegacyImported(EVENT);
    await guard.deliverAlerts(send);
    await guard.deliverAlerts(send);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(
      legacyHistoryImportedAlertText(storage.record()!, NOW),
    );
    expect(sent[1]?.split('\n')[0]).toBe(
      '[testnet] :white_check_mark: *Old chat history recovered and imported*',
    );
    expect(storage.record()?.imported?.alert.deliveredAt).toBe(NOW);
  });

  it('names no network in either alert when the oracle sets none', async () => {
    const { storage } = await preserved();
    const record = { ...storage.record()!, network: null };
    expect(legacyKeyMissingAlertText(record).split('\n')[0]).toBe(
      ':rotating_light: *Old chat history could not be decrypted: a user was started with EMPTY history*',
    );
    expect(legacyHistoryImportedAlertText(record, NOW).split('\n')[0]).toBe(
      ':white_check_mark: *Old chat history recovered and imported*',
    );
    expect(legacyKeyMissingAlertText(record)).not.toContain('null');
    expect(legacyHistoryImportedAlertText(record, NOW)).not.toContain('null');
  });
});

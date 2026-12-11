import { describe, expect, it, vi } from 'vitest';
import { VfsNoDelegationError } from './ixo-vfs-store';
import { MigratingOwnerStore } from './migrating-store';
import {
  assertSqliteStream,
  bytesOfStream,
  NotSqliteFileError,
  snapshotOfBytes,
  streamOfBytes,
  type OwnerStore,
} from './types';

/** In-memory OwnerStore double. */
function memStore(kind: 'matrix' | 'vfs', opts: { failSave?: boolean } = {}) {
  let file: { bytes: Uint8Array; etag: string } | null = null;
  let version = 0;
  const store: OwnerStore = {
    kind,
    load: async () =>
      file ? { stream: streamOfBytes(file.bytes), etag: file.etag } : null,
    save: async (snapshot) => {
      if (opts.failSave) throw new Error(`${kind} save unavailable`);
      const bytes = await bytesOfStream(snapshot.open());
      version += 1;
      file = { bytes, etag: `${kind}-v${version}` };
      return { etag: file.etag, bytes: bytes.byteLength };
    },
    head: async () => (file ? { etag: file.etag } : null),
    remove: async () => {
      file = null;
    },
  };
  return {
    store,
    seed: (bytes: Uint8Array) => {
      version += 1;
      file = { bytes, etag: `${kind}-v${version}` };
    },
    get file() {
      return file;
    },
  };
}

const bytes = (...values: number[]) => new Uint8Array(values);
const noopLog = () => undefined;

describe('MigratingOwnerStore', () => {
  it('prefers the VFS copy and never touches legacy when VFS has the file', async () => {
    const vfs = memStore('vfs');
    const legacy = memStore('matrix');
    vfs.seed(bytes(1, 2, 3));
    legacy.seed(bytes(9, 9, 9));
    const legacyLoad = vi.spyOn(legacy.store, 'load');

    const store = new MigratingOwnerStore({
      primary: vfs.store,
      legacy: legacy.store,
      log: noopLog,
    });
    const loaded = await store.load();
    expect(await bytesOfStream(loaded!.stream)).toEqual(bytes(1, 2, 3));
    expect(loaded?.etag).toBe('vfs-v1');
    expect(legacyLoad).not.toHaveBeenCalled();
    expect((await store.head())?.etag).toBe('vfs-v1');
  });

  it('hands the legacy copy to the object flagged for migration — unread, and without a VFS write of its own', async () => {
    const vfs = memStore('vfs');
    const legacy = memStore('matrix');
    legacy.seed(bytes(4, 5, 6));
    let pulled = 0;
    // The bytes are only handed out when pulled: the store must not read them.
    legacy.store.load = async () => ({
      stream: new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            pulled += 1;
            if (pulled === 1) controller.enqueue(bytes(4, 5, 6));
            else controller.close();
          },
        },
        { highWaterMark: 0 },
      ),
      etag: 'matrix-v1',
    });

    const store = new MigratingOwnerStore({
      primary: vfs.store,
      legacy: legacy.store,
      log: noopLog,
    });
    const loaded = await store.load();
    expect(loaded?.fromLegacy).toBe(true);
    expect(loaded?.etag).toBe('matrix-v1');
    expect(pulled).toBe(0);
    // VFS is written by the OBJECT from its working copy (streamed), not here.
    expect(vfs.file).toBeNull();
    expect(legacy.file).not.toBeNull();
    expect(await bytesOfStream(loaded!.stream)).toEqual(bytes(4, 5, 6));
    expect((await store.head())?.etag).toBe('matrix-v1');
    // Once the object has flushed, head() answers from VFS.
    await store.save(snapshotOfBytes(bytes(4, 5, 6)));
    expect((await store.head())?.etag).toBe('vfs-v1');
  });

  it('keeps serving the legacy copy while VFS cannot be written (the object retries the flush)', async () => {
    const vfs = memStore('vfs', { failSave: true });
    const legacy = memStore('matrix');
    legacy.seed(bytes(7, 7));

    const store = new MigratingOwnerStore({
      primary: vfs.store,
      legacy: legacy.store,
      log: noopLog,
    });
    const loaded = await store.load();
    expect(loaded?.fromLegacy).toBe(true);
    expect(await bytesOfStream(loaded!.stream)).toEqual(bytes(7, 7));
    await expect(store.save(snapshotOfBytes(bytes(7, 7)))).rejects.toThrow(
      /vfs save unavailable/,
    );
    expect(legacy.file).not.toBeNull();
    expect((await store.head())?.etag).toBe('matrix-v1');
  });

  it('saves to VFS only; every failure propagates (the object keeps the copy dirty) and Matrix is never written', async () => {
    const vfs = memStore('vfs');
    const legacy = memStore('matrix');
    const legacySave = vi.spyOn(legacy.store, 'save');

    const store = new MigratingOwnerStore({
      primary: vfs.store,
      legacy: legacy.store,
      log: noopLog,
    });
    const saved = await store.save(snapshotOfBytes(bytes(1)));
    expect(saved.etag).toBe('vfs-v1');

    const broken = new MigratingOwnerStore({
      primary: memStore('vfs', { failSave: true }).store,
      legacy: legacy.store,
      log: noopLog,
    });
    await expect(broken.save(snapshotOfBytes(bytes(2)))).rejects.toThrow(
      /vfs save unavailable/,
    );

    const notOnVfs = new MigratingOwnerStore({
      primary: {
        ...memStore('vfs').store,
        save: async () => {
          throw new VfsNoDelegationError('did:ixo:user', 'no-capability');
        },
      },
      legacy: legacy.store,
      log: noopLog,
    });
    await expect(notOnVfs.save(snapshotOfBytes(bytes(3)))).rejects.toThrow(
      VfsNoDelegationError,
    );
    expect(legacySave).not.toHaveBeenCalled();
    expect(legacy.file).toBeNull();
  });

  it('removeLegacyCopy() redacts the Matrix copy only once VFS holds the expected etag', async () => {
    const vfs = memStore('vfs');
    const legacy = memStore('matrix');
    legacy.seed(bytes(9, 9));
    const store = new MigratingOwnerStore({
      primary: vfs.store,
      legacy: legacy.store,
      // The legacy copy is readable (it is what was migrated).
      checkLegacyKey: async () => ({
        status: 'decryptable',
        roomId: '!room:ixo.test',
        eventId: 'matrix-v1',
      }),
      log: noopLog,
    });
    // VFS has nothing yet: nothing is removed.
    expect(await store.removeLegacyCopy('vfs-v1')).toBe(false);
    expect(legacy.file).not.toBeNull();
    // VFS holds a different version than the caller confirmed: kept.
    await store.save(snapshotOfBytes(bytes(1)));
    expect(await store.removeLegacyCopy('vfs-v0')).toBe(false);
    expect(legacy.file).not.toBeNull();
    // Confirmed: removed, and a second call finds nothing.
    expect(await store.removeLegacyCopy('vfs-v1')).toBe(true);
    expect(legacy.file).toBeNull();
    expect(await store.removeLegacyCopy('vfs-v1')).toBe(false);
    // head()/load() keep serving VFS.
    expect(await store.head()).toEqual({ etag: 'vfs-v1' });
  });

  it('head() propagates a VFS error instead of reporting the file absent', async () => {
    const legacy = memStore('matrix');
    legacy.seed(bytes(1));
    const store = new MigratingOwnerStore({
      primary: {
        ...memStore('vfs').store,
        head: async () => {
          throw new Error('VFS list unavailable');
        },
      },
      legacy: legacy.store,
      log: noopLog,
    });
    // A transient VFS failure must NOT fall through to "absent" (which a boot
    // would read as an upstream deletion) — it must throw.
    await expect(store.head()).rejects.toThrow(/VFS list unavailable/);
  });

  it('load() without a VFS delegation throws when there is no legacy copy (never "no file")', async () => {
    const noDelegation = {
      ...memStore('vfs').store,
      load: async () => {
        throw new VfsNoDelegationError('did:ixo:user', 'no-capability');
      },
    };
    const empty = new MigratingOwnerStore({
      primary: noDelegation,
      legacy: memStore('matrix').store,
      log: noopLog,
    });
    await expect(empty.load()).rejects.toThrow(VfsNoDelegationError);

    // A legacy copy is still served (its migration write fails softly).
    const legacy = memStore('matrix');
    legacy.seed(bytes(7, 7, 7));
    const withLegacy = new MigratingOwnerStore({
      primary: {
        ...noDelegation,
        save: async () => {
          throw new VfsNoDelegationError('did:ixo:user', 'no-capability');
        },
      },
      legacy: legacy.store,
      log: noopLog,
    });
    const served = await withLegacy.load();
    expect(served && (await bytesOfStream(served.stream))).toEqual(
      bytes(7, 7, 7),
    );
    expect(served?.fromLegacy).toBe(true);
  });

  it('load() propagates a legacy read failure instead of reporting a new user', async () => {
    const legacy = memStore('matrix');
    vi.spyOn(legacy.store, 'load').mockRejectedValue(
      new Error('M_FORBIDDEN: media unavailable'),
    );
    const store = new MigratingOwnerStore({
      primary: memStore('vfs').store,
      legacy: legacy.store,
      log: noopLog,
    });
    // VFS proves it has no file, but the legacy copy could not be read: the
    // boot must fail and retry, never start an empty history that a later
    // flush would make the user's system of record.
    await expect(store.load()).rejects.toThrow(/M_FORBIDDEN/);
  });

  it('load() treats only a legacy copy PROVEN not to be SQLite as absent', async () => {
    const legacyFailing = (bytes: Uint8Array) => {
      const legacy = memStore('matrix');
      vi.spyOn(legacy.store, 'load').mockImplementation(async () => ({
        stream: await assertSqliteStream(
          streamOfBytes(bytes),
          'snapshot $junk',
        ),
        etag: '$junk',
      }));
      return new MigratingOwnerStore({
        primary: memStore('vfs').store,
        legacy: legacy.store,
        log: noopLog,
      });
    };
    // The whole 16-byte header arrived and is not SQLite: no retry can load it.
    expect(await legacyFailing(new Uint8Array(64).fill(7)).load()).toBeNull();
    // A short read may be a transfer cut short: it proves nothing.
    await expect(
      legacyFailing(new Uint8Array(4).fill(7)).load(),
    ).rejects.toThrow(/not a SQLite file \(4 header byte/);
  });

  it('head() propagates a legacy error instead of reporting the file absent', async () => {
    const legacy = memStore('matrix');
    vi.spyOn(legacy.store, 'head').mockRejectedValue(
      new Error('homeserver unavailable'),
    );
    const store = new MigratingOwnerStore({
      primary: memStore('vfs').store,
      legacy: legacy.store,
      log: noopLog,
    });
    await expect(store.head()).rejects.toThrow(/homeserver unavailable/);
  });

  it('remove() clears both copies', async () => {
    const vfs = memStore('vfs');
    const legacy = memStore('matrix');
    vfs.seed(bytes(1));
    legacy.seed(bytes(2));
    const store = new MigratingOwnerStore({
      primary: vfs.store,
      legacy: legacy.store,
      log: noopLog,
    });
    await store.remove();
    expect(vfs.file).toBeNull();
    expect(legacy.file).toBeNull();
    expect(await store.head()).toBeNull();
  });
  it('loadLegacy() returns the Matrix copy even when VFS already holds a file (never-chatted object flushed an empty one)', async () => {
    const vfs = memStore('vfs');
    const legacy = memStore('matrix');
    vfs.seed(bytes(0));
    legacy.seed(bytes(7, 7, 7));
    const store = new MigratingOwnerStore({
      primary: vfs.store,
      legacy: legacy.store,
      log: noopLog,
    });
    // The normal path still prefers VFS…
    expect((await store.load())?.etag).toBe('vfs-v1');
    // …but the legacy copy stays reachable for the object's zero-turn adoption.
    expect(await bytesOfStream((await store.loadLegacy())!.stream)).toEqual(
      bytes(7, 7, 7),
    );
    expect(vfs.file?.etag).toBe('vfs-v1');

    const noLegacy = new MigratingOwnerStore({
      primary: vfs.store,
      legacy: memStore('matrix').store,
      log: noopLog,
    });
    expect(await noLegacy.loadLegacy()).toBeNull();
  });

  it('loadLegacy() reports a failed legacy read as unknown, never as "no copy"', async () => {
    const legacy = memStore('matrix');
    vi.spyOn(legacy.store, 'load').mockRejectedValue(new Error('room gone'));
    const store = new MigratingOwnerStore({
      primary: memStore('vfs').store,
      legacy: legacy.store,
      log: noopLog,
    });
    await expect(store.loadLegacy()).rejects.toThrow('room gone');
  });

  it('loadLegacy() treats a legacy copy proven unusable as "no copy"', async () => {
    const legacy = memStore('matrix');
    vi.spyOn(legacy.store, 'load').mockRejectedValue(
      new NotSqliteFileError('legacy copy', 100),
    );
    const store = new MigratingOwnerStore({
      primary: memStore('vfs').store,
      legacy: legacy.store,
      log: noopLog,
    });
    expect(await store.loadLegacy()).toBeNull();
  });
});

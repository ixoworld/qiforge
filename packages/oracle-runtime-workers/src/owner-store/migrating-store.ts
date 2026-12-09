/**
 * The default owner store: **IXO VFS is the system of record**; the user's
 * Matrix room media is only a read-only *legacy* source, checked when VFS has
 * no file yet so users coming from the Node runtime keep their history.
 *
 *   load():  VFS first. If absent there but present in Matrix media, hand
 *            the legacy stream over flagged `fromLegacy`: the object imports
 *            it chunk by chunk and writes it to VFS from its working copy at
 *            once (`flushToOwnerStore`) — from that moment the VFS copy is
 *            authoritative and Matrix is never consulted again (head() sees
 *            the VFS file). Nothing on this path holds the file in memory.
 *   save():  VFS, and only VFS. Nothing is ever written to Matrix media any
 *            more: a failed VFS write (no `ixo:filesystem` delegation yet, a
 *            VFS outage) propagates, and the object keeps its working copy
 *            dirty in Durable Object storage and retries.
 *   head():  VFS if a file exists there, else legacy.
 *   remove(): both (the user asked to be forgotten).
 *   removeLegacyCopy(etag): once the VFS copy is confirmed (its etag matches
 *            what the caller just uploaded or loaded), redact the legacy
 *            Matrix copy so no second copy of the user's history lingers —
 *            but never a copy that cannot be decrypted right now: such a
 *            copy was not imported, so it is the only place that history
 *            exists.
 *
 * A legacy copy whose room key is PROVABLY gone from the oracle's key backup
 * (`LegacyKeyMissingGuard`) is the one failed legacy read that lets the user
 * start: no retry can read it, the finding is recorded first, and the copy
 * stays in the room untouched.
 */
import { VfsNoDelegationError } from './ixo-vfs-store';
import type { LegacySnapshotKeyCheck } from '../do/contracts';
import {
  LegacyKeyMissingError,
  type LegacyKeyMissingGuard,
} from './legacy-key-missing';
import {
  NotSqliteFileError,
  type FileSnapshot,
  type OwnerCopy,
  type OwnerStore,
  type SaveHints,
  type SaveResult,
} from './types';

export interface MigratingOwnerStoreOptions {
  /** System of record (IXO VFS). */
  primary: OwnerStore;
  /** Read-mostly legacy source (Matrix room media). */
  legacy: OwnerStore;
  /**
   * Decides, and records, when the legacy copy's key is provably gone.
   * Without it every failed legacy read refuses the user, as before.
   */
  keyMissing?: LegacyKeyMissingGuard;
  /**
   * Whether the legacy copy can be decrypted right now (the legacy store's
   * `checkSnapshotKey`). `removeLegacyCopy` redacts nothing without it.
   */
  checkLegacyKey?: () => Promise<LegacySnapshotKeyCheck>;
  log?: (level: 'log' | 'warn' | 'error', message: string) => void;
}

export class MigratingOwnerStore implements OwnerStore {
  readonly kind = 'vfs' as const;
  private readonly primary: OwnerStore;
  private readonly legacy: OwnerStore;
  private readonly keyMissing: LegacyKeyMissingGuard | undefined;
  private readonly checkLegacyKey:
    | (() => Promise<LegacySnapshotKeyCheck>)
    | undefined;
  private readonly log: (
    level: 'log' | 'warn' | 'error',
    message: string,
  ) => void;

  constructor(opts: MigratingOwnerStoreOptions) {
    this.primary = opts.primary;
    this.legacy = opts.legacy;
    this.keyMissing = opts.keyMissing;
    this.checkLegacyKey = opts.checkLegacyKey;
    this.log =
      opts.log ??
      ((level, message) => {
        // eslint-disable-next-line no-console -- console IS the logger on Workers
        console[level](message);
      });
  }

  async load(): Promise<OwnerCopy | null> {
    // "Not on VFS yet" (no ixo:filesystem delegation deposited) means *no VFS
    // copy* — fall through to the legacy source so the user's boot works and
    // their Matrix history stays reachable. Any OTHER failure (store/VFS
    // outage) still throws: silently serving a stale legacy copy to a user
    // whose system of record IS the VFS would fork their history.
    let fromVfs: OwnerCopy | null;
    let noDelegation: VfsNoDelegationError | null = null;
    try {
      fromVfs = await this.primary.load();
    } catch (err) {
      if (!(err instanceof VfsNoDelegationError)) throw err;
      this.log(
        'warn',
        `[owner-store] ${err.message} — this user is not on VFS yet; checking legacy Matrix media`,
      );
      noDelegation = err;
      fromVfs = null;
    }
    if (fromVfs) return fromVfs;

    // A legacy read that FAILS is not "no legacy copy": a new, empty working
    // copy would hide the user's history and, once a turn dirtied it, be
    // flushed to VFS as their system of record. So the failure propagates
    // and the boot retries. The exceptions are a copy proven unusable (its
    // whole header arrived and is not SQLite) and a copy whose key is
    // provably gone from the key backup: no retry can load either.
    // "Start empty" is only ever on the table when VFS was READ and holds no
    // file: without a delegation the user is refused below whatever the
    // legacy copy looks like, so its key is not asked about at all.
    let fromLegacy: OwnerCopy | null;
    try {
      fromLegacy = await this.readLegacy(noDelegation === null);
    } catch (err) {
      if (!(err instanceof LegacyKeyMissingError)) throw err;
      this.log(
        'error',
        `[owner-store] ${err.message} — the user starts with an empty history`,
      );
      fromLegacy = null;
    }
    if (!fromLegacy) {
      // Without a delegation VFS could not be READ, so "no legacy copy" is
      // not "no file": an existing user whose grant lapsed would otherwise
      // start with an empty history (and later flush it over the real
      // copy). Only a successful VFS listing may say the user has no file.
      if (noDelegation) throw noDelegation;
      return null;
    }

    // One-time migration, streamed: the object imports this copy chunk by
    // chunk and then flushes its working copy to VFS (`fromLegacy`). Writing
    // VFS from here would need the whole file in memory twice over (the VFS
    // store measures the gzip before it uploads) — what used to reset the
    // isolate on large Node-era histories.
    this.log(
      'log',
      `[owner-store] legacy Matrix copy ${fromLegacy.etag} found and no VFS copy yet — importing it for migration`,
    );
    return { ...fromLegacy, fromLegacy: true };
  }

  /**
   * Write to the system of record. Every failure propagates — including
   * "not on VFS yet" (no delegation) — so the object keeps the copy dirty
   * and retries; Matrix media is never written.
   */
  async save(snapshot: FileSnapshot, hints?: SaveHints): Promise<SaveResult> {
    return this.primary.save(snapshot, hints);
  }

  /**
   * Delete the legacy Matrix copy once VFS is confirmed to hold the file:
   * the VFS `head()` etag must equal `expectedEtag` (the etag the caller just
   * uploaded or loaded), otherwise nothing is touched. Returns true when a
   * legacy copy existed and was removed.
   */
  async removeLegacyCopy(expectedEtag: string): Promise<boolean> {
    const legacyHead = await this.legacy.head();
    if (!legacyHead) return false;
    const vfsHead = await this.primary.head();
    if (!vfsHead || vfsHead.etag !== expectedEtag) {
      this.log(
        'warn',
        `[owner-store] legacy Matrix copy kept: VFS copy not confirmed (have ${vfsHead?.etag ?? 'none'}, expected ${expectedEtag})`,
      );
      return false;
    }
    // A copy that cannot be decrypted was never imported: the VFS file does
    // not contain it, and redacting it would destroy the only place that
    // history exists. So the copy must be readable NOW, by a fresh check —
    // not by a marker a storage reset could lose. Provably undecryptable →
    // kept for good; unknown → the caller looks again later.
    if (!this.checkLegacyKey) {
      this.log(
        'warn',
        `[owner-store] legacy Matrix copy ${legacyHead.etag} kept: this store cannot tell whether it is decryptable`,
      );
      return false;
    }
    const check = await this.checkLegacyKey();
    if (check.status === 'key-missing-from-backup') {
      this.log(
        'warn',
        `[owner-store] legacy Matrix copy ${legacyHead.etag} kept: its key is not in the key backup, so it was never imported`,
      );
      return false;
    }
    if (check.status !== 'decryptable' || check.eventId !== legacyHead.etag) {
      throw new Error(
        `legacy Matrix copy ${legacyHead.etag} kept: could not confirm it is decryptable (${
          check.status === 'not-confirmed'
            ? `${check.reason}${check.detail ? `: ${check.detail}` : ''}`
            : check.status
        })`,
      );
    }
    await this.legacy.remove('Migrated to IXO VFS');
    this.log(
      'log',
      `[owner-store] removed the legacy Matrix copy (${legacyHead.etag}); VFS ${vfsHead.etag} is the only copy now`,
    );
    return true;
  }

  async head(): Promise<{ etag: string } | null> {
    // Errors PROPAGATE: a caller must be able to tell "the file is absent"
    // (null) from "could not check" (throw). Swallowing a VFS error to null
    // here would let a boot read a transient outage as an upstream deletion.
    // Only fall through to legacy when VFS positively has no file.
    const vfs = await this.primary.head();
    if (vfs) return vfs;
    return this.legacy.head();
  }

  /**
   * The legacy Matrix copy regardless of what VFS holds (see
   * `OwnerStore.loadLegacy`). Null means there is none, or one proven
   * unusable; a read that failed throws, so the caller can tell "absent"
   * from "unknown" and look again later. A copy whose key is provably gone
   * throws `LegacyKeyMissingError`: the copy exists and is preserved, and a
   * later look finds it again should the key come back.
   */
  async loadLegacy(): Promise<OwnerCopy | null> {
    const copy = await this.readLegacy(true);
    return copy ? { ...copy, fromLegacy: true } : null;
  }

  /**
   * One read of the legacy copy. Null: none, or proven not to be a database.
   * Throws `LegacyKeyMissingError` when the key is confirmed gone and the
   * finding is recorded; throws the original error for every other failure.
   * With `mayConclude` false the key is never asked about: every failure is
   * the original error.
   *
   * A user already recorded as "key missing" is asked about with the key
   * check FIRST: it answers in a few requests, where the read itself waits
   * for a key that is not coming. If that check no longer confirms the
   * finding (the key may be back, or the check itself failed), the read
   * runs as for anybody else.
   */
  private async readLegacy(mayConclude: boolean): Promise<OwnerCopy | null> {
    const guard = mayConclude ? this.keyMissing : undefined;
    if (guard && (await guard.record())) {
      const still = await guard.confirmAndPreserve();
      if (still) throw new LegacyKeyMissingError(still.current.eventId);
    }
    let copy: OwnerCopy | null;
    try {
      copy = await this.legacy.load();
    } catch (err) {
      if (err instanceof NotSqliteFileError && err.proven) {
        this.log(
          'error',
          `[owner-store] legacy Matrix copy is unusable, treating it as absent: ${err.message}`,
        );
        return null;
      }
      // The error itself decides nothing (across the gateway it is a bare
      // message): only a fresh, positive "the key is gone" from the gateway
      // does. Anything else, and the read failed as it always did.
      const preserved = await guard?.confirmAndPreserve();
      if (preserved) throw new LegacyKeyMissingError(preserved.current.eventId);
      throw err;
    }
    return copy;
  }

  async remove(): Promise<void> {
    await this.primary.remove().catch((err) => {
      this.log(
        'warn',
        `[owner-store] VFS remove failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
    await this.legacy.remove().catch((err) => {
      this.log(
        'warn',
        `[owner-store] legacy Matrix remove failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }
}

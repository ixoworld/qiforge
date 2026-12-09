/**
 * A legacy (Node-runtime) checkpoint whose room key is provably gone.
 *
 * A user coming from the Node runtime has their history in a Matrix media
 * event of their room. When the oracle account's key backup no longer holds
 * the key of that event, no retry can ever read it, and refusing to start
 * the user (the rule for every legacy read that merely FAILED) locks them
 * out for good. This module is the one exception to that rule, and it is
 * deliberately narrow:
 *
 *   - The only trigger is the gateway answering `key-missing-from-backup`
 *     (`MatrixGatewayObject.checkUserSnapshotKey`): the homeserver was asked,
 *     in that very call, for the backup entry of the event's session and
 *     answered a clean "no such key", with the backup unchanged before and
 *     after. A network error, a timeout, a 5xx, a 429, a backup that is not
 *     loaded or is being replaced, an older gateway, an unknown error: every
 *     one of them is `not-confirmed`, and the user is refused exactly as
 *     before. Nothing is inferred from an error message, and nothing counts
 *     attempts or waits.
 *   - Before the user may start with an empty history, a recovery record is
 *     written to the user's Durable Object storage and read back. If it
 *     cannot be stored and verified, the user is refused
 *     (`LegacyPreservationError`).
 *   - Nothing of the old history is touched: this module never writes to
 *     Matrix. The checkpoint event, its media and the room's
 *     `m.ixo.media_state` pointer stay as they are, and
 *     `MigratingOwnerStore.removeLegacyCopy` will not redact a copy it
 *     cannot decrypt.
 *
 * Why Durable Object storage for the record: it is the user's own object,
 * its writes are transactional and strongly consistent (so "written and
 * read back" is a real guarantee before the next line runs), it survives
 * eviction, restarts and deploys, and it is where every other owner-copy
 * marker of this user lives. The user's file storage (VFS) may be the very
 * thing that is unreachable, or not delegated, at this moment; the record
 * is copied into the user's database afterwards (`LEGACY_HISTORY_KV`), which
 * travels to their VFS with the next save. If the object's storage is ever
 * reset, the record is rebuilt from the untouched room on the next check.
 */
import type { HistoricalKeyMissingEvidence } from '@ixo/matrix-bot-workers-sdk';
import type { LegacySnapshotKeyCheck } from '../do/contracts';
import { alertNetworkPrefix } from '../do/size-alerts';

/** Durable Object storage key of the recovery record. */
export const LEGACY_KEY_MISSING_RECORD_KEY = 'meta:legacyKeyMissing';

/** Where the record is copied in the user's own database (`user_kv`). */
export const LEGACY_HISTORY_KV = {
  namespace: 'runtime.legacy-history',
  key: 'key-missing',
} as const;

/** One confirmed "the key of this checkpoint is gone" finding. No key material, no message content. */
export interface LegacyKeyMissingFacts extends HistoricalKeyMissingEvidence {
  /** The room's `m.ixo.media_state` content exactly as found (JSON text). */
  pointer: string;
  /** The `m.ixo.media_state` state key the pointer lives under. */
  storageKey: string;
  /** When this record was written (ms since the epoch). */
  recordedAt: number;
  runtimeVersion: string;
}

export interface AlertState {
  /** When Slack accepted the alert; null until it has. */
  deliveredAt: number | null;
  attempts: number;
  lastError: string | null;
}

export interface LegacyKeyMissingRecord {
  v: 1;
  /** What the runtime did about it. */
  decision: 'started-with-empty-history';
  /** The oracle's `NETWORK`; null when it names none. */
  network: string | null;
  oracleDid: string;
  oracleName: string;
  userDid: string;
  /** The finding the decision rests on. */
  current: LegacyKeyMissingFacts;
  /** Findings about other checkpoint events of this user, oldest first. */
  earlier: LegacyKeyMissingFacts[];
  /** The "started with empty history" alert. */
  alert: AlertState;
  /**
   * Set when the old history was imported after all (the key came back
   * while the user had not chatted yet), with its own alert.
   */
  imported: { at: number; alert: AlertState } | null;
  /** When the record was last copied into the user's database; null until then. */
  mirroredAt: number | null;
}

/** The slice of `DurableObjectStorage` the guard uses. */
export interface RecordStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}

export interface LegacyKeyMissingGuardOptions {
  storage: RecordStorage;
  /** Ask the gateway, afresh, whether the snapshot key is provably gone. */
  check: () => Promise<LegacySnapshotKeyCheck>;
  storageKey: string;
  identity: {
    network: string | null;
    oracleDid: string;
    oracleName: string;
    userDid: string;
    runtimeVersion: string;
  };
  now?: () => number;
  log?: (level: 'log' | 'warn' | 'error', message: string) => void;
}

/**
 * The key is confirmed gone, but the recovery record could not be stored and
 * verified, so the user was NOT started. Retrying can succeed.
 */
export class LegacyPreservationError extends Error {
  constructor(detail: string) {
    super(
      `Your earlier chat history cannot be decrypted, and the record that keeps it recoverable could not be saved, so nothing was started or changed: ${detail}`,
    );
    this.name = 'LegacyPreservationError';
  }
}

/**
 * The legacy copy exists and its key is confirmed gone (the record is
 * stored). Thrown where a caller must not read "no legacy copy" into the
 * answer (`MigratingOwnerStore.loadLegacy`).
 */
export class LegacyKeyMissingError extends Error {
  readonly eventId: string;

  constructor(eventId: string) {
    super(
      `legacy Matrix copy ${eventId} cannot be decrypted: its key is not in the key backup (the copy is preserved)`,
    );
    this.name = 'LegacyKeyMissingError';
    this.eventId = eventId;
  }
}

const NEW_ALERT: AlertState = {
  deliveredAt: null,
  attempts: 0,
  lastError: null,
};

/** Key order must not decide whether two records are the same. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === 'object' && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : inner,
  );
}

function isRecord(value: unknown): value is LegacyKeyMissingRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { v?: unknown }).v === 1 &&
    typeof (value as { current?: { eventId?: unknown } }).current?.eventId ===
      'string'
  );
}

export class LegacyKeyMissingGuard {
  private readonly storage: RecordStorage;
  private readonly check: () => Promise<LegacySnapshotKeyCheck>;
  private readonly storageKey: string;
  private readonly identity: LegacyKeyMissingGuardOptions['identity'];
  private readonly now: () => number;
  private readonly log: (
    level: 'log' | 'warn' | 'error',
    message: string,
  ) => void;

  constructor(opts: LegacyKeyMissingGuardOptions) {
    this.storage = opts.storage;
    this.check = opts.check;
    this.storageKey = opts.storageKey;
    this.identity = opts.identity;
    this.now = opts.now ?? Date.now;
    this.log =
      opts.log ??
      ((level, message) => {
        // eslint-disable-next-line no-console -- console IS the logger on Workers
        console[level](message);
      });
  }

  /** The stored record, or null. A read that fails throws. */
  async record(): Promise<LegacyKeyMissingRecord | null> {
    const stored = await this.storage.get<unknown>(
      LEGACY_KEY_MISSING_RECORD_KEY,
    );
    return isRecord(stored) ? stored : null;
  }

  /**
   * Ask the gateway now. Returns the stored record when — and only when —
   * the key is confirmed gone AND the record is in storage, verified by
   * reading it back. Returns null for every other answer (the caller then
   * behaves as if this guard did not exist). Throws `LegacyPreservationError`
   * when the key is confirmed gone but the record could not be stored.
   */
  async confirmAndPreserve(): Promise<LegacyKeyMissingRecord | null> {
    let check: LegacySnapshotKeyCheck;
    try {
      check = await this.check();
    } catch (err) {
      this.log(
        'warn',
        `[legacy-key] key check for ${this.identity.userDid} failed, nothing concluded: ${describe(err)}`,
      );
      return null;
    }
    if (check.status !== 'key-missing-from-backup') {
      this.log(
        'warn',
        `[legacy-key] key of the legacy copy of ${this.identity.userDid} is not confirmed missing (${
          check.status === 'not-confirmed'
            ? `${check.reason}${check.detail ? `: ${check.detail}` : ''}`
            : check.status
        }), nothing concluded`,
      );
      return null;
    }

    let existing: LegacyKeyMissingRecord | null;
    try {
      existing = await this.record();
    } catch (err) {
      throw new LegacyPreservationError(describe(err));
    }
    const { evidence } = check;
    if (
      existing &&
      existing.current.eventId === evidence.eventId &&
      existing.current.sessionId === evidence.sessionId &&
      existing.current.roomId === evidence.roomId
    ) {
      // Already preserved for this very checkpoint: the record is written
      // once and never rewritten by a later confirmation.
      return existing;
    }

    const facts: LegacyKeyMissingFacts = {
      ...evidence,
      pointer: check.pointer,
      storageKey: this.storageKey,
      recordedAt: this.now(),
      runtimeVersion: this.identity.runtimeVersion,
    };
    const record: LegacyKeyMissingRecord = {
      v: 1,
      decision: 'started-with-empty-history',
      network: this.identity.network,
      oracleDid: this.identity.oracleDid,
      oracleName: this.identity.oracleName,
      userDid: this.identity.userDid,
      current: facts,
      earlier: existing ? [...existing.earlier, existing.current] : [],
      alert: { ...NEW_ALERT },
      imported: null,
      mirroredAt: null,
    };
    let stored: LegacyKeyMissingRecord | null;
    try {
      await this.storage.put(LEGACY_KEY_MISSING_RECORD_KEY, record);
      stored = await this.record();
    } catch (err) {
      throw new LegacyPreservationError(describe(err));
    }
    if (!stored || canonical(stored) !== canonical(record)) {
      throw new LegacyPreservationError(
        'the record read back from storage does not match what was written',
      );
    }
    this.log(
      'error',
      `[legacy-key] ${JSON.stringify({
        event: 'legacy_history_key_missing',
        decision: record.decision,
        network: record.network,
        oracleDid: record.oracleDid,
        userDid: record.userDid,
        roomId: facts.roomId,
        eventId: facts.eventId,
        sessionId: facts.sessionId,
        senderUserId: facts.senderUserId,
        senderDeviceId: facts.senderDeviceId,
        backupVersion: facts.backupVersion,
        backupKeyCount: facts.backupKeyCount,
        recordKey: LEGACY_KEY_MISSING_RECORD_KEY,
      })}`,
    );
    return stored;
  }

  /**
   * The legacy copy `eventId` was imported after all. Marks the record (if
   * it is about that event) so the second alert goes out once.
   */
  async noteLegacyImported(eventId: string): Promise<void> {
    const record = await this.record();
    if (!record || record.current.eventId !== eventId || record.imported)
      return;
    await this.storage.put<LegacyKeyMissingRecord>(
      LEGACY_KEY_MISSING_RECORD_KEY,
      {
        ...record,
        imported: { at: this.now(), alert: { ...NEW_ALERT } },
        mirroredAt: null,
      },
    );
    this.log(
      'warn',
      `[legacy-key] the legacy copy ${eventId} of ${record.userDid} decrypted after all and was imported`,
    );
  }

  /**
   * Send whatever alert the record still owes, once each. `send` resolves
   * true when Slack accepted the message. A failure is recorded and logged,
   * never thrown: the record is the source of truth and the next boot tries
   * again.
   */
  async deliverAlerts(send: (text: string) => Promise<boolean>): Promise<void> {
    const record = await this.record();
    if (!record) return;
    if (!record.alert.deliveredAt) {
      const alert = await this.attempt(
        record.alert,
        legacyKeyMissingAlertText(record),
        send,
      );
      await this.update((latest) => ({ ...latest, alert }));
    }
    const afterFirst = await this.record();
    if (afterFirst?.imported && !afterFirst.imported.alert.deliveredAt) {
      const { imported } = afterFirst;
      const alert = await this.attempt(
        imported.alert,
        legacyHistoryImportedAlertText(afterFirst, imported.at),
        send,
      );
      await this.update((latest) =>
        latest.imported
          ? { ...latest, imported: { ...latest.imported, alert } }
          : latest,
      );
    }
  }

  /** Remember that the record was copied into the user's database. */
  async markMirrored(): Promise<void> {
    await this.update((latest) => ({ ...latest, mirroredAt: this.now() }));
  }

  private async attempt(
    state: AlertState,
    text: string,
    send: (text: string) => Promise<boolean>,
  ): Promise<AlertState> {
    let error: string | null = null;
    try {
      if (!(await send(text))) error = 'Slack did not accept the alert';
    } catch (err) {
      error = describe(err);
    }
    if (error === null)
      return {
        deliveredAt: this.now(),
        attempts: state.attempts + 1,
        lastError: null,
      };
    this.log(
      'error',
      `[legacy-key] Slack alert for ${this.identity.userDid} NOT delivered (attempt ${state.attempts + 1}); the next boot tries again: ${error}`,
    );
    return {
      deliveredAt: null,
      attempts: state.attempts + 1,
      lastError: error,
    };
  }

  private async update(
    change: (record: LegacyKeyMissingRecord) => LegacyKeyMissingRecord,
  ): Promise<void> {
    const latest = await this.record();
    if (!latest) return;
    await this.storage.put(LEGACY_KEY_MISSING_RECORD_KEY, change(latest));
  }
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function utc(ms: number | null): string {
  if (ms === null) return 'unknown time';
  return `${new Date(ms).toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

/** The alert for "this user was started with empty history". No message content. */
export function legacyKeyMissingAlertText(
  record: LegacyKeyMissingRecord,
): string {
  const facts = record.current;
  return (
    `${alertNetworkPrefix(record.network)}:rotating_light: *Old chat history could not be decrypted: a user was started with EMPTY history*\n` +
    `• Oracle: ${record.oracleName} (\`${record.oracleDid}\`)\n` +
    `• User: \`${record.userDid}\`\n` +
    `• What happened: this user's old chat history (the Node-era checkpoint in their Matrix room) could not be decrypted: the key is not in the oracle account's key backup. The user was started with empty history. The old history is preserved: nothing was deleted or changed in the room.\n` +
    `• Room: \`${facts.roomId}\`\n` +
    `• Checkpoint event: \`${facts.eventId}\` (pointer \`m.ixo.media_state\` / \`${facts.storageKey}\`)\n` +
    `• Megolm session: \`${facts.sessionId}\`\n` +
    `• Sent by: \`${facts.senderUserId || 'unknown'}\`, device \`${facts.senderDeviceId ?? 'not named in the event'}\`, on ${utc(facts.originServerTs)}\n` +
    `• Key backup checked: version ${facts.backupVersion} (${facts.backupKeyCount} keys, etag ${facts.backupEtag}) answered "no such key" at ${utc(facts.checkedAt)}\n` +
    `• Recovery record: Durable Object storage key \`${LEGACY_KEY_MISSING_RECORD_KEY}\` of this user's object, copied to their database (\`user_kv\` \`${LEGACY_HISTORY_KV.namespace}\` / \`${LEGACY_HISTORY_KV.key}\`)\n` +
    `*What to check:*\n` +
    `1. Why the key is missing: was the oracle account's key backup recreated, or was the event sent by a device that never backed its keys up?\n` +
    `2. Whether another backup still holds session \`${facts.sessionId}\` (the room bot's, or the user's own).\n` +
    `3. If the key is put back into the oracle's backup: a user who has not chatted since gets the old history back by itself on their next visit; a user who has chatted since needs the manual import in docs/operations.md ("Old history whose key is missing").`
  );
}

/** The alert for "the old history came back and was imported". */
export function legacyHistoryImportedAlertText(
  record: LegacyKeyMissingRecord,
  importedAt: number,
): string {
  const facts = record.current;
  return (
    `${alertNetworkPrefix(record.network)}:white_check_mark: *Old chat history recovered and imported*\n` +
    `• Oracle: ${record.oracleName} (\`${record.oracleDid}\`)\n` +
    `• User: \`${record.userDid}\`\n` +
    `• What happened: the checkpoint \`${facts.eventId}\` in room \`${facts.roomId}\`, reported undecryptable on ${utc(facts.recordedAt)}, decrypted on ${utc(importedAt)}. The user had not chatted since, so the old history was imported as their history. Nothing else was changed.`
  );
}

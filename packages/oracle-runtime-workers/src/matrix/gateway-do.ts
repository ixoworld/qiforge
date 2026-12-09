/**
 * Matrix gateway Durable Object — one per oracle, home of the bot identity.
 *
 * Built on `@ixo/matrix-bot-workers-sdk`'s `MatrixBotDO`, which owns
 * everything generic about running an E2EE Matrix bot on Workers: password
 * login and the device identity, the crypto store persisted to DO storage,
 * the sync loop and its keep-alive alarm, paced durable sends (per-room
 * FIFOs, token bucket, outbox with poison-row eviction), resumable catch-up
 * after a restart, invite handling, the idle recycle and device rotation.
 *
 * This subclass adds only what is specific to the oracle:
 *
 *  - inbound room messages → user-object turns (`IngestPipeline` for the
 *    per-session debounce, thread / quote-reply resolution, attachments,
 *    typing, the work-status card);
 *  - user↔oracle room resolution from DIDs (alias on the user's homeserver);
 *  - dedicated task rooms;
 *  - user SQLite snapshots as encrypted room media (`m.ixo.media_*`);
 *  - the oracle's P-256 secrets key from its account room;
 *  - a second, crypto-less password device for plugins that need a raw
 *    matrix-js-sdk client (editor, flows).
 */
import {
  listPendingSends,
  MatrixBotDO,
  optionsFromEnv,
  parseEncryptedFileInfo,
  Semaphore,
  withRateLimitRetry,
  type BotMessage,
  type EncryptedFileInfo,
  type BotTimelineEvent,
  type MatrixBotOptions,
  type StartResult,
} from '@ixo/matrix-bot-workers-sdk';
import { createClient, MatrixError, Preset, Visibility } from 'matrix-js-sdk';
import {
  userObjectName,
  userOracleRoomAlias,
  type BotCredentials,
  type CreateRoomOptions,
  type EventMediaInfo,
  type GatewayStatus,
  type GroupRoomInfo,
  type JsonString,
  type MatrixGatewayObject,
  type OracleWorkerEnv,
  type OutboxRow,
  type TurnResult,
  type UserOracleObject,
  type LegacySnapshotKeyCheck,
  type MediaStream,
  type SnapshotStream,
  isInterruptedTurnError,
} from '../do/contracts';
import { decryptWithPin } from '../secrets/pin-cipher';
import {
  encryptedMnemonicOf,
  parseSigningMnemonic,
  SIGNING_MNEMONIC_STATE_KEY,
  SIGNING_MNEMONIC_STATE_TYPE,
} from '../secrets/signing-mnemonic';
import {
  attributeUser,
  IngestPipeline,
  userDidFromRoomAlias,
  type InboundAttachment,
  type IngestTurn,
  type InboundMessage,
} from './ingest';
import {
  bumpInboxAttempts,
  countInboxRows,
  deleteInboxRows,
  ensureInboxTable,
  inboundOfRow,
  type InboxRow,
  insertInboxRow,
  listInboxRows,
  MAX_TURN_REPLAYS,
  planInboxReplay,
  replyTxnId,
  settleOfferedRow,
  updateInboxThread,
} from './inbox-store';
import {
  type GateDecision,
  GroupChatService,
  groupChatOptionsFromEnv,
  isBotMentioned,
} from './group-chat';
import {
  inReplyToOf,
  type MatrixRelatesTo,
  readRelatesTo,
  resolveReplyChainRoot,
  ThreadRootCache,
} from './reply-chain';
import {
  type CachedUserServerName,
  lookupUserServerName,
  type UserServerNameLookup,
} from './user-homeserver';
import { replyPartTxnId, roomReplyMessages } from './reply-parts';
import {
  claimRefusalNotice,
  clearRefusalNotices,
  ensureRefusalNoticeTable,
  hasRefusalNoticeTable,
  refusalNoticeContent,
  releaseRefusalNotice,
} from './refusal-notice';
import type { TurnRefusal } from '../plugin-api/turn-gate';
import { VerifiedRoomAliases } from './room-alias';
import { boundedSignal, raceSignal } from './media-deadline';

const TYPING_REFRESH_MS = 20_000;
const TYPING_TIMEOUT_MS = 30_000;
/**
 * User DID → room id memo (aliases never move; a miss re-resolves), and the
 * lifetime of a room's verified canonical alias (`room-alias.ts`).
 */
const ALIAS_CACHE_TTL_MS = 30 * 60_000;
/** User DID → Matrix server name (from the DID document via Blocksync). */
const HOMESERVER_CACHE_TTL_MS = 6 * 60 * 60_000;
/** Entries each in-memory memo in front of the `hs:` / `alias:` storage keys holds. */
const MEMO_MAX_ENTRIES = 5_000;
/**
 * The full `status()` is served from memory for this long: it scans several
 * tables, and the route that asks for it is public.
 */
const STATUS_CACHE_MS = 5_000;
/**
 * Upper bound on one media event lookup (`eventMediaInfo`), unless the caller
 * asks for less. A stalled homeserver must not hold the user's turn open
 * indefinitely.
 */
export const MEDIA_DOWNLOAD_TIMEOUT_MS = 60_000;
/**
 * `sendEvent` calls with `priority: 'background'` (channel text mirrors and
 * file events) in the SDK's send path at once. The SDK 0.7.0 `sendEvent`
 * dispatches every event `interactive`, so this lane is what keeps a burst
 * of them from queueing ahead of replies in the rate-limited sender: at most
 * this many sit there, the rest wait here.
 */
export const BACKGROUND_SEND_CONCURRENCY = 2;
/**
 * A live message whose sender's homeserver could not be looked up stays in
 * the inbox and is replayed on its own after this delay (each replay is
 * charged to the row, so a long Blocksync outage ends in the "try again"
 * notice, not a silent drop).
 */
const SENDER_CHECK_RETRY_MS = 60_000;
/**
 * A room created by a user seconds ago may not have delivered its invite
 * through sync yet when the user's object asks for its state; within this
 * window a 403 is answered by accepting the invite and reading again.
 */
const PENDING_INVITE_GRACE_MS = 5_000;
/** Room turns in flight at once (each ends in an encrypted reply). */
const DEFAULT_TURN_CONCURRENCY = 4;
/**
 * Planned recycle of the object after this many sends: 0 = off (default).
 * `MATRIX_RECYCLE_AFTER_SENDS` opts back in.
 *
 * It was 300, against fake-indexeddb keeping every finished transaction
 * (~250 KB per encrypted send). The SDK prunes those transactions now
 * (`cryptoStoreTransactions` in `/matrix/status` stays at a handful): with
 * the recycle off, a local gateway carried 2,000 encrypted sends in one
 * instance with no transaction kept and no memory growth.
 *
 * The recycle restarts the bot in the same isolate, so the crypto WASM's
 * memory is never returned. Under steady load it fired every few minutes:
 * each restart cancelled sends still waiting in the scheduler and held every
 * gateway call until the bot was back, sometimes for minutes.
 */
export const DEFAULT_RECYCLE_AFTER_SENDS = 0;
const LOGIN_RETRY_ATTEMPTS = 3;
const LOGIN_RETRY_MAX_MS = 30_000;

/** State event (keyed by storageKey) naming the live media event of a user snapshot. */
const MEDIA_STATE_TYPE = 'm.ixo.media_state';
/** Timeline event carrying the snapshot bytes (encrypted in E2EE rooms). */
const MEDIA_UPLOAD_TYPE = 'm.ixo.media_upload';
const SNAPSHOT_MIMETYPE = 'application/x-sqlite3';

/** Media msgtypes the ingest turns into attachments (the Node bridge's set). */
const FILE_MSGTYPES = new Set<string>([
  'm.file',
  'm.image',
  'm.video',
  'm.audio',
]);

/** Storage key of the plugins' (crypto-less) device — see `botCredentials`. */
const BOT_CLIENT_IDENTITY_KEY = 'identity:bot-client';

interface OracleGatewayConfig {
  baseUrl: string;
  userId: string;
  password: string;
  recoveryPassphrase?: string;
  /** Server name used for user↔oracle room aliases when the user's DID names none. */
  serverName: string;
  /** The oracle's chain (account) DID — Durable-Object routing of user objects. */
  oracleDid: string;
  /**
   * The DID that forms the oracle half of the user↔oracle room alias
   * (`#<userDidDashed>_<oracleRoomDidDashed>:server`). The Node runtime builds
   * this alias from the oracle's ENTITY DID, not its account DID, so a Workers
   * oracle whose `ORACLE_ENTITY_DID` differs from `ORACLE_DID` must resolve the
   * SAME room to read a migrating user's media. Falls back to `oracleDid` when
   * no entity DID is configured (e.g. the local harness, where they are equal).
   */
  oracleRoomDid: string;
}

/** A JSON object's own property, or undefined. */
function prop(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null && name in value
    ? Reflect.get(value, name)
    : undefined;
}

/** Whether event content (JSON) carries an attachment key (`file.key`, `EncryptedFile`). */
function carriesAttachmentKey(content: JsonString): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    // The SDK refuses content that is not a JSON object.
    return false;
  }
  return prop(prop(parsed, 'file'), 'key') !== undefined;
}

/**
 * The `EncryptedFile` fields of an event's `file`, validated
 * (`parseEncryptedFileInfo` throws on a malformed one) and rebuilt from the
 * checked values, without `url`, `mimetype` and `size`.
 */
function encryptedFileOf(file: unknown): EncryptedFileInfo {
  parseEncryptedFileInfo(file);
  const key = prop(file, 'key');
  const k = prop(key, 'k');
  const iv = prop(file, 'iv');
  const sha256 = prop(prop(file, 'hashes'), 'sha256');
  if (
    typeof k !== 'string' ||
    typeof iv !== 'string' ||
    typeof sha256 !== 'string'
  )
    throw new Error('encrypted attachment: malformed EncryptedFile');
  const ops = prop(key, 'key_ops');
  return {
    v: 'v2',
    key: {
      kty: 'oct',
      key_ops: Array.isArray(ops)
        ? ops.filter((op): op is string => typeof op === 'string')
        : ['encrypt', 'decrypt'],
      alg: 'A256CTR',
      k,
      ext: true,
    },
    iv,
    hashes: { sha256 },
  };
}

/**
 * Where a decrypted media event's file lives (`eventMediaInfo`): null for a
 * redaction, a redacted (empty) event or one without an `mxc://` URL.
 */
export function mediaInfoOfEvent(
  event: unknown,
  eventId: string,
): EventMediaInfo | null {
  if (prop(event, 'type') === 'm.room.redaction') return null;
  const content = prop(event, 'content');
  if (typeof content !== 'object' || content === null) return null;
  if (Object.keys(content).length === 0) return null;
  const file = prop(content, 'file');
  const mxc = file !== undefined ? prop(file, 'url') : prop(content, 'url');
  if (typeof mxc !== 'string' || !mxc.startsWith('mxc://'))
    throw new Error(
      `MatrixGatewayDO: media event ${eventId} carries no mxc url`,
    );
  const info = prop(content, 'info');
  const mimetype = prop(info, 'mimetype');
  const size = prop(info, 'size');
  const filename = prop(content, 'filename') ?? prop(content, 'body');
  return {
    mxc,
    ...(file !== undefined ? { file: encryptedFileOf(file) } : {}),
    ...(typeof mimetype === 'string' ? { mimetype } : {}),
    ...(typeof filename === 'string' ? { filename } : {}),
    ...(typeof size === 'number' ? { size } : {}),
  };
}

/** The plugins' device credentials as stored (`identity:bot-client`). */
interface StoredDevice {
  userId: string;
  deviceId: string;
  accessToken: string;
}

interface AliasCacheEntry {
  roomId: string;
  alias: string;
  at: number;
}

/** A media event lookup's bound. `signal` only works for a caller in this isolate: an `AbortSignal` cannot cross an RPC boundary. */
export interface MediaDownloadOptions {
  /** Upper bound on the whole lookup (default `MEDIA_DOWNLOAD_TIMEOUT_MS`). */
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** What `GET /health` on the gateway answers: from memory only, no storage read. */
export interface GatewayHealth {
  running: boolean;
}

/**
 * A small bounded memo with insertion-order eviction, in front of the
 * gateway's storage keys (the values carry their own timestamps; freshness
 * is the caller's rule, the same one the stored copy is judged by).
 */
class BoundedMemo<V> {
  private readonly map = new Map<string, V>();
  get(key: string): V | undefined {
    return this.map.get(key);
  }
  set(key: string, value: V): void {
    this.map.delete(key);
    while (this.map.size >= MEMO_MAX_ENTRIES) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
    this.map.set(key, value);
  }
}

function gateSizeFromEnv(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || /\babort(ed)?\b/i.test(err.message))
  );
}

function isForbidden(err: unknown): boolean {
  return (
    err instanceof MatrixError &&
    (err.errcode === 'M_FORBIDDEN' || err.httpStatus === 403)
  );
}

/** A topic read's own ceiling when the caller names no deadline. */
const TOPIC_READ_MS = 10_000;
/** Relations pages one topic history read may walk (32 relations each). */
const TOPIC_HISTORY_MAX_PAGES = 16;
/** Decrypted bytes one topic history read may hand back over the stub. */
const TOPIC_HISTORY_MAX_BYTES = 2 * 1024 * 1024;
/** Milliseconds left before `deadlineAt`, at least one. */
function remaining(deadlineAt: number): number {
  return Math.max(1, Math.min(TOPIC_READ_MS, deadlineAt - Date.now()));
}
/**
 * `work`, or a rejection at `deadlineAt`. The work itself is not cancelled
 * (the SDK's decrypt wait takes no signal); the caller just stops waiting.
 */
async function withinDeadline<T>(
  work: Promise<T>,
  deadlineAt: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('Topic history verification timed out')),
          Math.max(0, deadlineAt - Date.now()),
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** `info.mimetype` / `info.size` of a media message when well-formed. */
function readMediaInfo(content: Record<string, unknown>): {
  mimetype?: string;
  size?: number;
} {
  const info: unknown = content['info'];
  if (typeof info !== 'object' || info === null) return {};
  const rec: Record<string, unknown> = { ...info };
  return {
    ...(typeof rec['mimetype'] === 'string'
      ? { mimetype: rec['mimetype'] }
      : {}),
    ...(typeof rec['size'] === 'number' ? { size: rec['size'] } : {}),
  };
}

/** The `eventId` a `m.ixo.media_state` event points at, when set. */
/** `content` of a room event fetched as JSON (undefined when the shape is off). */
function eventContentOf(json: JsonString): unknown {
  const parsed: unknown = JSON.parse(json);
  return typeof parsed === 'object' && parsed !== null && 'content' in parsed
    ? parsed.content
    : undefined;
}

function stateEventId(json: JsonString | null): string | undefined {
  if (!json) return undefined;
  const parsed: unknown = JSON.parse(json);
  return typeof parsed === 'object' &&
    parsed !== null &&
    'eventId' in parsed &&
    typeof parsed.eventId === 'string' &&
    parsed.eventId
    ? parsed.eventId
    : undefined;
}

// ---------------------------------------------------------------------------
// Durable Object
// ---------------------------------------------------------------------------

/** Posted when a room turn fails or is given up; the user resends. */
const TURN_FAILED_NOTICE =
  'Sorry — something went wrong while handling your message. Please try again.';

export class MatrixGatewayDO
  extends MatrixBotDO<OracleWorkerEnv>
  implements MatrixGatewayObject
{
  private config: OracleGatewayConfig | null = null;
  private ingest: IngestPipeline | null = null;
  /** How long a row without a verdict waits before it is offered again. */
  protected readonly senderCheckRetryMs: number = SENDER_CHECK_RETRY_MS;
  /**
   * The verified user↔oracle alias per room (`room-alias.ts`): a canonical
   * alias counts only when its homeserver resolves it to that same room.
   */
  private readonly roomAliases = new VerifiedRoomAliases({
    readCanonicalAlias: (roomId) => this.readOracleRoomAlias(roomId),
    resolveAlias: (alias) => this.resolveAlias(alias),
    ttlMs: ALIAS_CACHE_TTL_MS,
  });
  /** In front of `hs:<did>` in storage (same entries, same TTL). */
  private readonly homeserverMemo = new BoundedMemo<CachedUserServerName>();
  /** In front of `alias:<did>` in storage (same entries, same TTL). */
  private readonly roomMemo = new BoundedMemo<AliasCacheEntry>();
  /** The storage-scanning half of `status()`, served for `STATUS_CACHE_MS`. */
  private statusCache: {
    at: number;
    value: Promise<Omit<GatewayStatus, 'turns' | 'ingestPending'>>;
  } | null = null;
  /** Whether the bot was last seen started (set by a start, cleared by `stop`); read by `GET /health`. */
  private botRunning = false;
  /**
   * User DID → registered Matrix server name (lowercased), refreshed before
   * every offer from `userServerName` so the pipeline can check it synchronously.
   */
  private readonly userServers = new Map<string, string>();
  /** Quote-reply chain → thread root memo (see reply-chain.ts). */
  private readonly threadRoots = new ThreadRootCache();
  private readonly turnGate = new Semaphore(
    gateSizeFromEnv(this.env.MATRIX_TURN_CONCURRENCY, DEFAULT_TURN_CONCURRENCY),
  );
  private pluginDevice: BotCredentials | null = null;
  /** The plugin device lookup in flight: concurrent first callers share one `whoami` / login. */
  private pluginDeviceLoad: Promise<BotCredentials> | null = null;
  private readonly backgroundSends = new Semaphore(BACKGROUND_SEND_CONCURRENCY);
  /** Memoised `getOracleSecretsKey` result (private JWK JSON). */
  private oracleSecretsKeyJson: string | null = null;
  private oracleSigningMnemonic: string | null = null;
  private inboxTableReady = false;
  /** Whether the refused-turn notice throttle table exists (null: not looked yet). */
  private refusalNoticeTable: boolean | null = null;
  /** Event ids of turns running in this instance (a graceful restart must not replay them). */
  private readonly inFlightEvents = new Set<string>();
  /**
   * Event ids waiting in the ingest debounce buffer: their turn exists in
   * this instance already, so a start in place (a device rotation) must not
   * replay them. Cleared with the buffers on `stop`, which drops them.
   */
  private readonly debouncing = new Set<string>();
  private inboxReplayRunning = false;
  /** Inbox rows whose sender check had no verdict, waiting for `unverifiedRetry`. */
  private readonly unverifiedEvents = new Set<string>();
  private unverifiedRetry: ReturnType<typeof setTimeout> | null = null;
  /** Typing-refresh intervals of the turns in flight (cleared with their turn, or when this instance is superseded). */
  private readonly typingTimers = new Set<ReturnType<typeof setInterval>>();
  /** Group rooms: the gate and the per-room channel memory (see group-chat.ts). */
  private groupChatService: GroupChatService | null = null;

  // -------------------------------------------------------------------------
  // Configuration
  // -------------------------------------------------------------------------

  private cfg(): OracleGatewayConfig {
    if (this.config) return this.config;
    const env = this.env;
    const baseUrl = env.MATRIX_BASE_URL;
    const userId = env.MATRIX_ORACLE_ADMIN_USER_ID;
    if (!baseUrl || !userId)
      throw new Error(
        'MatrixGatewayDO: MATRIX_BASE_URL and MATRIX_ORACLE_ADMIN_USER_ID are required',
      );
    if (!env.ORACLE_DID)
      throw new Error('MatrixGatewayDO: ORACLE_DID is required');
    const password = env.MATRIX_ORACLE_ADMIN_PASSWORD;
    if (!password)
      throw new Error(
        'MatrixGatewayDO: MATRIX_ORACLE_ADMIN_PASSWORD is required — the gateway logs its own device in with it',
      );
    const phrase = env.MATRIX_RECOVERY_PHRASE;
    this.config = {
      baseUrl: baseUrl.replace(/\/+$/, ''),
      userId,
      password,
      // The infra chart ships the literal placeholder `secret` when no
      // passphrase was provisioned.
      ...(phrase && phrase !== 'secret' ? { recoveryPassphrase: phrase } : {}),
      serverName:
        env.MATRIX_HOMESERVER_NAME || userId.slice(userId.indexOf(':') + 1),
      oracleDid: env.ORACLE_DID,
      oracleRoomDid: env.ORACLE_ENTITY_DID || env.ORACLE_DID,
    };
    return this.config;
  }

  protected override async resolveOptions(): Promise<MatrixBotOptions> {
    const cfg = this.cfg();
    const env = this.env;
    const options = optionsFromEnv({
      MATRIX_HOMESERVER_URL: cfg.baseUrl,
      MATRIX_USER_ID: cfg.userId,
      MATRIX_PASSWORD: cfg.password,
      MATRIX_DEVICE_DISPLAY_NAME: `QiForge oracle (${env.ORACLE_NAME ?? 'workers'})`,
      MATRIX_RECOVERY_PASSPHRASE: cfg.recoveryPassphrase,
      MATRIX_SEND_RATE_PER_SECOND: env.MATRIX_SEND_RATE_PER_SECOND,
      MATRIX_SEND_BURST: env.MATRIX_SEND_BURST,
      MATRIX_SEND_CONCURRENCY: env.MATRIX_SEND_CONCURRENCY,
      // Off unless the deployment sets a positive count (see the constant).
      MATRIX_RECYCLE_AFTER_SENDS:
        env.MATRIX_RECYCLE_AFTER_SENDS ?? String(DEFAULT_RECYCLE_AFTER_SENDS),
      MATRIX_HOT_ROOMS: env.MATRIX_HOT_ROOMS,
      MATRIX_BACKFILL_MAX_EVENTS: env.MATRIX_BACKFILL_MAX_EVENTS,
      // Memory guards (SDK 0.5+): byte-capped /sync and catch-up pages and
      // an optional ciphertext cap on decryption. Unset = the SDK defaults.
      MATRIX_SYNC_TIMELINE_LIMIT: env.MATRIX_SYNC_TIMELINE_LIMIT,
      MATRIX_SYNC_BYTES_CAP: env.MATRIX_SYNC_BYTES_CAP,
      MATRIX_CATCHUP_PAGE_SIZE: env.MATRIX_CATCHUP_PAGE_SIZE,
      MATRIX_PAGE_BYTES_CAP: env.MATRIX_PAGE_BYTES_CAP,
      MATRIX_MAX_DECRYPT_BYTES: env.MATRIX_MAX_DECRYPT_BYTES,
      // Opt-in bulk restore of the key backup on a device's first start
      // (SDK 0.6+); off by default — the gateway fetches room keys from the
      // backup on demand, one session at a time.
      MATRIX_BACKUP_BULK_RESTORE: env.MATRIX_BACKUP_BULK_RESTORE,
      MATRIX_BACKUP_BULK_RESTORE_MAX_KEYS:
        env.MATRIX_BACKUP_BULK_RESTORE_MAX_KEYS,
      // Keep-alive fuse (SDK 0.7+): the alarm is re-armed a few seconds
      // ahead while the object works, so a host drain brings it back within
      // the fuse instead of at the next cycle.
      MATRIX_KEEPALIVE_FUSE_MS: env.MATRIX_KEEPALIVE_FUSE_MS,
      LOG_LEVEL: env.LOG_LEVEL,
    });
    return {
      ...options,
      // The SDK delivers every message at once; the per-session debounce that
      // merges a burst into one turn is the ingest pipeline's (Node parity).
      messageDebounceMs: 0,
    };
  }

  // -------------------------------------------------------------------------
  // Inbound: room messages → user-object turns
  // -------------------------------------------------------------------------

  private ingestPipeline(): IngestPipeline {
    if (this.ingest) return this.ingest;
    const cfg = this.cfg();
    this.ingest = new IngestPipeline({
      oracleDid: cfg.oracleRoomDid,
      botUserId: cfg.userId,
      canonicalAlias: (roomId) => this.roomAliases.known(roomId),
      userServerName: (userDid) => this.userServers.get(userDid) ?? null,
      dispatch: (turn) => this.dispatchTurn(turn),
      onError: (err, context) =>
        this.log('error', `ingest failed (${context})`, err),
    });
    return this.ingest;
  }

  protected override async onMessage(message: BotMessage): Promise<void> {
    // `messageDebounceMs` is 0, so every delivery carries exactly one event.
    const eventId = message.eventIds[0];
    if (!eventId) return;
    const content = message.content;
    if ('INTERNAL' in content) return; // Node-runtime bookkeeping events
    const isText = message.msgtype === 'm.text';
    const isFile = FILE_MSGTYPES.has(message.msgtype);
    if (!isText && !isFile) return;
    const inbound: InboundMessage = {
      eventId,
      roomId: message.roomId,
      sender: message.sender,
      ts: message.ts,
      body: isText ? message.body : '',
      ...(message.threadRootId ? { threadRootId: message.threadRootId } : {}),
      ...(isFile
        ? { attachment: attachmentOf(content, eventId, message.body) }
        : {}),
      ...(isBotMentioned(content, this.cfg().userId)
        ? { mentionsBot: true }
        : {}),
      ...(() => {
        const target = inReplyToOf(readRelatesTo(content));
        return target ? { inReplyTo: target } : {};
      })(),
    };
    // Durable before anything waits on the network: the SDK has already
    // marked the event processed, so from here on only this row brings the
    // message back if the instance dies before its reply is in the outbox.
    const sql = this.inboxSql();
    insertInboxRow(sql, inbound, Date.now());
    try {
      // The thread (a quote-reply chain walk) and the sender's identity (the
      // verified alias, then the user's registered homeserver) are
      // independent lookups: they run side by side.
      const [alias, threadRootId] = await Promise.all([
        this.attributionFor(inbound),
        this.threadRootFor(
          eventId,
          message.roomId,
          readRelatesTo(message.content),
          message.threadRootId,
        ),
      ]);
      if (threadRootId !== inbound.threadRootId) {
        inbound.threadRootId = threadRootId;
        updateInboxThread(sql, eventId, threadRootId);
      }
      this.offerInbound(inbound, alias);
    } catch (err) {
      // A homeserver error while preparing the offer (the alias lookup, a
      // rate limit) is not a verdict on the message. The SDK has already
      // marked the event processed, so the row comes back on its own timer.
      this.log(
        'warn',
        `ingest: could not prepare ${eventId} in ${message.roomId}; keeping it in the inbox for a replay`,
        err,
      );
      this.retryUnverifiedLater(eventId);
    }
  }

  /**
   * Feed a message into the ingest pipeline. A message it will not turn into
   * a turn leaves the inbox at once; one whose sender could not be checked
   * stays there and is replayed after `SENDER_CHECK_RETRY_MS`.
   */
  private offerInbound(inbound: InboundMessage, alias: string | null): void {
    const outcome = this.ingestPipeline().offer(inbound, alias);
    const row = settleOfferedRow(this.inboxSql(), inbound.eventId, outcome);
    if (outcome === 'queued') this.debouncing.add(inbound.eventId);
    else if (outcome === 'unverified') {
      this.log(
        'warn',
        `ingest: no homeserver verdict for ${inbound.sender}; keeping ${inbound.eventId} in ${inbound.roomId} for a replay`,
      );
      this.retryUnverifiedLater(inbound.eventId);
    } else if (row === 'deleted') {
      this.log(
        // A DID-shaped identity from a server that is not the DID's own is
        // someone presenting a DID they do not control.
        outcome === 'foreign' ? 'warn' : 'debug',
        `ingest dropped ${inbound.eventId} in ${inbound.roomId} from ${inbound.sender}: ${outcome}`,
      );
    }
  }

  /** Replay the unverified rows once `SENDER_CHECK_RETRY_MS` has passed (one timer for all of them). */
  private retryUnverifiedLater(eventId: string): void {
    this.unverifiedEvents.add(eventId);
    if (this.unverifiedRetry) return;
    this.unverifiedRetry = setTimeout(() => {
      this.unverifiedRetry = null;
      // A newer instance of this object took over: its start replays the inbox.
      if (this.supersededReason !== null) return;
      const only = new Set(this.unverifiedEvents);
      this.unverifiedEvents.clear();
      this.scheduleInboxReplay(only);
    }, this.senderCheckRetryMs);
  }

  /**
   * The room's verified alias, with the homeserver of the user the message
   * is then attributed to looked up for the sender check. The alias is
   * handed on as checked here: re-reading the memo later could find it
   * expired or invalidated meanwhile, and a legacy sender would read as
   * unmapped. Throws when the alias could not be checked.
   */
  private async attributionFor(
    inbound: InboundMessage,
  ): Promise<string | null> {
    const alias = await this.canonicalAliasOf(inbound.roomId);
    await this.resolveSenderServer(inbound, alias);
    return alias;
  }

  /**
   * Look up the registered homeserver of the user a message is attributed
   * to, for the pipeline's sender check. A DID document that names no
   * homeserver answers the oracle's own server. A Blocksync failure answers
   * the last cached server even when it has expired; with nothing cached the
   * memo is cleared, so the pipeline gives no verdict (`'unverified'`) and
   * the message stays in the inbox instead of being dropped as foreign.
   */
  private async resolveSenderServer(
    inbound: InboundMessage,
    alias: string | null,
  ): Promise<void> {
    const attribution = attributeUser({
      alias,
      sender: inbound.sender,
      oracleDid: this.cfg().oracleRoomDid,
    });
    if (!attribution) return;
    try {
      const { serverName } = await this.lookupUserServer(attribution.userDid);
      this.userServers.set(attribution.userDid, serverName.toLowerCase());
    } catch (err) {
      this.userServers.delete(attribution.userDid);
      this.log(
        'warn',
        `could not resolve ${attribution.userDid}'s homeserver from Blocksync and nothing is cached; ${inbound.eventId} waits for a replay`,
        err,
      );
    }
  }

  /**
   * A membership change invalidates what the group-chat gate knows about the
   * room; an alias change also invalidates the room's verified alias (the
   * gate's "direct" verdict rests on it too).
   */
  protected override async onEvent(event: BotTimelineEvent): Promise<void> {
    await super.onEvent(event);
    if (event.type === 'm.room.canonical_alias') {
      this.roomAliases.invalidate(event.roomId);
      this.groupChat().invalidateRoom(event.roomId);
    } else if (event.type === 'm.room.member')
      this.groupChat().invalidateRoom(event.roomId);
  }

  /**
   * The group-room gate and channel memory, built once per instance on the
   * gateway's own SQLite. Summaries are produced by the speaker's user
   * object (the platform model's keys live there, not in this script).
   */
  private groupChat(): GroupChatService {
    if (this.groupChatService) return this.groupChatService;
    const cfg = this.cfg();
    this.groupChatService = new GroupChatService(
      this.ctx.storage.sql,
      {
        botUserId: cfg.userId,
        isOracleRoom: async (roomId) => {
          const alias = await this.canonicalAliasOf(roomId);
          return (
            alias !== null &&
            userDidFromRoomAlias(alias, cfg.oracleRoomDid) !== null
          );
        },
        getRoomStateEvent: (roomId, type, stateKey) =>
          this.getRoomStateEvent(roomId, type, stateKey),
        getJoinedRoomMembers: (roomId) => this.getJoinedRoomMembers(roomId),
        getEvent: (roomId, eventId) => this.getEvent(roomId, eventId),
        getUserProfile: (userId) => this.getUserProfile(userId),
        summarize: (messages) => {
          const last = messages[messages.length - 1];
          if (!last) return Promise.resolve(null);
          return this.userStub(last.senderDid).summarizeGroupMessages(
            JSON.stringify(messages),
          );
        },
        keepAlive: (work) => this.ctx.waitUntil(work),
        log: (level, msg, extra) => this.log(level, msg, extra),
      },
      groupChatOptionsFromEnv(this.env),
    );
    return this.groupChatService;
  }

  /**
   * The thread of an inbound message — its session (`reply-chain.ts`): the
   * SDK's `threadRootId` (an explicit `m.thread` relation), the root of the
   * chain a quote-reply answers, or the message itself when it is bare.
   */
  private async threadRootFor(
    eventId: string,
    roomId: string,
    relatesTo: MatrixRelatesTo | undefined,
    sdkThreadRootId?: string,
  ): Promise<string> {
    if (sdkThreadRootId) return sdkThreadRootId;
    return resolveReplyChainRoot({
      eventId,
      relatesTo,
      cache: this.threadRoots,
      fetchRelatesTo: async (id) => this.relatesToOf(roomId, id),
    });
  }

  /** `m.relates_to` of a room event from the homeserver; null when the event is unavailable. */
  private async relatesToOf(
    roomId: string,
    eventId: string,
  ): Promise<MatrixRelatesTo | null> {
    const json = await this.getEvent(roomId, eventId);
    if (!json) return null;
    return readRelatesTo(eventContentOf(json)) ?? {};
  }

  /**
   * The thread of an inbox row on replay. A row whose turn was resolved
   * before the reset carries it; one interrupted between the insert and the
   * resolution has to read its own event back (relations travel in the
   * clear, so an encrypted event answers too). Unreadable → the message is
   * treated as bare, which is right for every message without a relation.
   */
  private async threadRootForRow(row: InboxRow): Promise<string> {
    if (row.threadRootId) return row.threadRootId;
    let relatesTo: MatrixRelatesTo | undefined;
    try {
      relatesTo =
        (await this.relatesToOf(row.roomId, row.eventId)) ?? undefined;
    } catch (err) {
      this.log(
        'warn',
        `inbox: could not read ${row.eventId} back to resolve its thread; treating it as a bare message`,
        err,
      );
      relatesTo = undefined;
    }
    return this.threadRootFor(row.eventId, row.roomId, relatesTo);
  }

  /**
   * The room's verified user↔oracle alias (null = none): its canonical alias,
   * when that is an alias of this oracle AND its homeserver resolves it to
   * this room. Memoised (`room-alias.ts`). Throws when the homeserver could
   * not be asked — no verdict, never "accept".
   */
  private async canonicalAliasOf(roomId: string): Promise<string | null> {
    return this.roomAliases.verify(roomId);
  }

  /** `m.room.canonical_alias` of a room when it is a user↔oracle alias of this oracle. */
  private async readOracleRoomAlias(roomId: string): Promise<string | null> {
    const json = await this.getRoomStateEvent(roomId, 'm.room.canonical_alias');
    const parsed: unknown = json ? JSON.parse(json) : null;
    const alias =
      typeof parsed === 'object' &&
      parsed !== null &&
      'alias' in parsed &&
      typeof parsed.alias === 'string' &&
      parsed.alias
        ? parsed.alias
        : null;
    return alias !== null &&
      userDidFromRoomAlias(alias, this.cfg().oracleRoomDid) !== null
      ? alias
      : null;
  }

  private async dispatchTurn(turn: IngestTurn): Promise<void> {
    // A reset with unchanged code leaves this instance running for seconds
    // beside the one that replaced it. From then on it dispatches nothing:
    // the inbox row stays, and the live instance's start replays it.
    if (this.supersededReason !== null) return;
    // In flight from the moment the turn exists, not only once it holds a
    // gate slot: an in-place restart replays the inbox, and a row still
    // queued behind the gate must not be offered (and charged) again.
    for (const id of turn.eventIds) {
      this.debouncing.delete(id);
      this.inFlightEvents.add(id);
    }
    try {
      await this.turnGate.run(() => this.dispatchTurnNow(turn));
    } finally {
      for (const id of turn.eventIds) this.inFlightEvents.delete(id);
    }
  }

  private async dispatchTurnNow(turn: IngestTurn): Promise<void> {
    if (this.supersededReason !== null) return;
    const requestId = crypto.randomUUID();
    // Group rooms: the Node gate — answer a mention, a reply to the bot, or
    // a thread the bot is in; stay silent otherwise (the message is still
    // captured into channel memory). Direct rooms always pass.
    const decision = await this.groupChat()
      .gate({
        roomId: turn.roomId,
        threadId: turn.threadId,
        eventId: turn.sourceEventId,
        sender: turn.matrixUserId,
        senderDid: turn.userDid,
        body: turn.message,
        ts: turn.ts,
        mentionsBot: turn.mentionsBot,
        ...(turn.inReplyTo ? { inReplyTo: turn.inReplyTo } : {}),
      })
      .catch((err: unknown): GateDecision => {
        this.log(
          'warn',
          `turn ${requestId}: group-chat gate failed; answering`,
          err,
        );
        return {
          respond: true,
          reason: 'dm',
          roomKind: 'direct',
          memberCount: 0,
          displayName: turn.matrixUserId,
        };
      });
    // Replaced while the gate ran (its failure falls back to "answer"): the
    // live instance decides, from the inbox row this one leaves in place.
    if (this.supersededReason !== null) return;
    if (!decision.respond) {
      this.log(
        'info',
        `turn ${requestId}: ${turn.userDid} in ${turn.roomId} (thread ${turn.threadId}) not answered (${decision.reason})`,
      );
      deleteInboxRows(this.inboxSql(), turn.eventIds);
      return;
    }
    this.log(
      'info',
      `turn ${requestId}: ${turn.userDid} in ${turn.roomId} (thread ${turn.threadId}${decision.roomKind === 'group' ? `, group room: ${decision.reason}` : ''})`,
    );
    let typing: ReturnType<typeof setInterval> | null = null;
    try {
      // Cosmetic: a homeserver hiccup on the typing notice must not cost the
      // user their turn.
      await this.setTyping(turn.roomId, true, TYPING_TIMEOUT_MS).catch(
        (err: unknown) =>
          this.log('debug', `turn ${requestId}: typing notice failed`, err),
      );
      const typingTimer = setInterval(() => {
        // Replaced by a newer instance: this interval ends itself here (the
        // turn it belongs to may never settle in a dead instance).
        if (this.supersededReason !== null) {
          clearInterval(typingTimer);
          this.typingTimers.delete(typingTimer);
          return;
        }
        this.setTyping(turn.roomId, true, TYPING_TIMEOUT_MS).catch(
          () => undefined,
        );
      }, TYPING_REFRESH_MS);
      typing = typingTimer;
      this.typingTimers.add(typingTimer);
      const result = await this.runTurn(turn, requestId, decision);
      // Replaced while the turn ran: the reply is the live instance's to
      // send. The inbox row is still there, its replay asks the user's
      // object for the same turn, and that object serves the finished reply
      // from its ledger — so nothing is sent, deleted or apologised for here.
      if (this.supersededReason !== null) {
        this.log(
          'info',
          `turn ${requestId}: this gateway instance was replaced while the turn ran; the live instance delivers the reply`,
        );
        return;
      }
      // A plugin refused the turn before it started: its message is the
      // answer, as a notice (deduplicated on the event like a reply).
      if (result.refused) {
        await this.postRefusalNotice(turn, decision, result.refused, requestId);
        deleteInboxRows(this.inboxSql(), turn.eventIds);
        return;
      }
      // Allowed: a later refusal for this person here is told again at once.
      this.clearRefusalThrottle(turn.roomId, turn.matrixUserId);
      if (result.replayed)
        this.log(
          'info',
          `turn ${requestId}: reply served from the user object's ledger (turn had already finished)`,
        );
      const messages = roomReplyMessages(result);
      if (messages.length === 0)
        this.log('info', `turn ${requestId}: empty reply, nothing sent`);
      // Transaction ids are derived from the event id (one per plan part), so
      // a reply is deduplicated by the homeserver if a previous incarnation
      // already sent it before it died (see inbox-store.ts). Always inside the
      // thread: the reply to a bare message opens the thread on it (Node's
      // listener bridge does the same).
      const eventId = turn.eventIds[0];
      for (const message of messages)
        await this.sendText(turn.roomId, message.body, {
          threadId: turn.threadId,
          ...(message.formattedBody
            ? { formattedBody: message.formattedBody }
            : {}),
          ...(eventId
            ? {
                txnId:
                  message.partId !== undefined
                    ? replyPartTxnId(eventId, message.partId)
                    : replyTxnId(eventId),
              }
            : {}),
        });
      // The reply is in the durable outbox (or there is none): the turn
      // has ended, the inbox row has done its job.
      deleteInboxRows(this.inboxSql(), turn.eventIds);
    } catch (err) {
      // Whatever failed, a replaced instance reports nothing and keeps the
      // inbox row: the live instance replays the turn.
      if (this.supersededReason !== null) return;
      // A turn aborted because a newer message on the same thread superseded
      // it is not a failure: the new turn answers, the old card says so.
      if (isAbortError(err)) {
        this.log('info', `turn ${requestId}: superseded by a newer message`);
        deleteInboxRows(this.inboxSql(), turn.eventIds);
        return;
      }
      if (isInterruptedTurnError(err))
        this.log(
          'warn',
          `turn ${requestId}: the user object lost this turn in a reset and will not re-run it; asking the user to retry`,
        );
      // The message first: an error that crossed the RPC boundary logs a
      // stack without it.
      else
        this.log(
          'error',
          `turn ${requestId} failed: ${err instanceof Error ? err.message : String(err)}`,
          err,
        );
      try {
        await this.sendNotice(turn.roomId, TURN_FAILED_NOTICE, {
          threadId: turn.threadId,
          ...(turn.eventIds[0]
            ? { txnId: `${replyTxnId(turn.eventIds[0])}-notice` }
            : {}),
        });
      } catch (noticeErr) {
        this.log(
          'error',
          `turn ${requestId}: could not post error notice`,
          noticeErr,
        );
      }
      // Told the user (or could not): either way this turn is over.
      deleteInboxRows(this.inboxSql(), turn.eventIds);
    } finally {
      if (typing) {
        clearInterval(typing);
        this.typingTimers.delete(typing);
      }
      // The card and the typing notice are the live instance's once this one
      // was replaced (its replay of the turn re-opens and closes them).
      if (this.supersededReason === null) {
        await this.setTyping(turn.roomId, false).catch(() => undefined);
        // Close the card on every exit — reply posted, empty reply, thrown
        // error — so no turn can leave a spinner running in the room.
        await this.finishWorkStatus(turn.userDid, requestId).catch(
          (err: unknown) =>
            this.log(
              'warn',
              `turn ${requestId}: could not close the status card: ${err instanceof Error ? err.message : String(err)}`,
              err,
            ),
        );
      }
    }
  }

  /** Close the turn's work-status card in the user's object. */
  protected async finishWorkStatus(
    userDid: string,
    requestId: string,
  ): Promise<void> {
    await this.userStub(userDid).finishWorkStatus(requestId, 'done');
  }

  private userStub(userDid: string): DurableObjectStub<UserOracleObject> {
    return this.env.USER_ORACLE.get(
      this.env.USER_ORACLE.idFromName(
        userObjectName(userDid, this.cfg().oracleDid),
      ),
    );
  }

  /** Run the turn in the user's object. */
  protected async runTurn(
    turn: IngestTurn,
    requestId: string,
    decision: GateDecision,
  ): Promise<TurnResult> {
    return this.userStub(turn.userDid).runTurn({
      identity: { userDid: turn.userDid, matrixUserId: turn.matrixUserId },
      sessionId: turn.sessionId,
      message: turn.message,
      client: 'matrix',
      roomId: turn.roomId,
      threadId: turn.threadId,
      roomKind: decision.roomKind,
      senderDisplayName: decision.displayName,
      ...(turn.eventIds[0] ? { eventId: turn.eventIds[0] } : {}),
      ...(turn.attachments?.length ? { attachments: turn.attachments } : {}),
      requestId,
    });
  }

  // -------------------------------------------------------------------------
  // Refused turns: one notice per (room, user, code) per window
  // -------------------------------------------------------------------------

  /**
   * Post the refusal of a plugin's gate as one notice in the turn's thread
   * (`refusal-notice.ts`), unless one for the same room, person and code
   * was posted inside the window: then nothing is posted. Deduplicated on
   * the event like a reply.
   */
  private async postRefusalNotice(
    turn: IngestTurn,
    decision: GateDecision,
    refusal: TurnRefusal,
    requestId: string,
  ): Promise<void> {
    const sql = this.ctx.storage.sql;
    if (this.refusalNoticeTable !== true) {
      ensureRefusalNoticeTable(sql);
      this.refusalNoticeTable = true;
    }
    const key = {
      roomId: turn.roomId,
      userId: turn.matrixUserId,
      code: refusal.code ?? '',
    };
    const described = `${refusal.status}${refusal.code ? ` ${refusal.code}` : ''}`;
    if (!claimRefusalNotice(sql, key, Date.now())) {
      this.log(
        'info',
        `turn ${requestId}: refused before it started (${described}); notice already posted in this window, nothing sent`,
      );
      return;
    }
    this.log(
      'info',
      `turn ${requestId}: refused before it started (${described})`,
    );
    const content = refusalNoticeContent(refusal, {
      roomKind: decision.roomKind,
      userId: turn.matrixUserId,
      displayName: decision.displayName,
    });
    try {
      await this.sendNotice(turn.roomId, content.body, {
        threadId: turn.threadId,
        formattedBody: content.formattedBody,
        ...(content.mentions ? { mentions: content.mentions } : {}),
        ...(turn.eventIds[0]
          ? { txnId: `${replyTxnId(turn.eventIds[0])}-refused` }
          : {}),
      });
    } catch (err) {
      // Not posted: the next refused message may try again.
      releaseRefusalNotice(sql, key);
      throw err;
    }
  }

  /** A turn was allowed for `userId` in `roomId`: their throttle there ends. */
  private clearRefusalThrottle(roomId: string, userId: string): void {
    const sql = this.ctx.storage.sql;
    // No table: this gateway never posted a refusal notice, nothing to clear.
    this.refusalNoticeTable ??= hasRefusalNoticeTable(sql);
    if (this.refusalNoticeTable) clearRefusalNotices(sql, roomId, userId);
  }

  // -------------------------------------------------------------------------
  // Turn inbox: room messages whose reply is not in the outbox yet
  // -------------------------------------------------------------------------

  private inboxSql(): SqlStorage {
    const sql = this.ctx.storage.sql;
    if (!this.inboxTableReady) {
      ensureInboxTable(sql);
      this.inboxTableReady = true;
    }
    return sql;
  }

  /**
   * After every successful start of this instance — a request, the
   * keep-alive alarm bringing it back after a reset, a device rotation
   * (the SDK's `onStarted` hook, detached from the caller). That is the
   * moment to re-dispatch the turns a previous incarnation left unfinished.
   */
  protected override async onStarted(_result: StartResult): Promise<void> {
    this.noteRunning(true);
    this.scheduleInboxReplay();
  }

  override async ensureStarted(): Promise<StartResult> {
    const result = await super.ensureStarted();
    this.noteRunning(true);
    return result;
  }

  /** A lifecycle change: `GET /health` follows it, the cached status is stale. */
  private noteRunning(running: boolean): void {
    if (this.botRunning !== running) this.statusCache = null;
    this.botRunning = running;
  }

  /** `only`: replay just these rows (the unverified-sender retry); omitted, every row. */
  private scheduleInboxReplay(only?: ReadonlySet<string>): void {
    // The inbox belongs to the live instance of this object.
    if (this.supersededReason !== null) return;
    if (this.inboxReplayRunning) {
      // A full replay already listed every row; a targeted one may not have,
      // so the rows asked for here wait for the next retry.
      if (only) for (const id of only) this.retryUnverifiedLater(id);
      return;
    }
    this.inboxReplayRunning = true;
    void this.replayInbox(only)
      .catch((err: unknown) => this.log('error', 'inbox replay failed', err))
      .finally(() => {
        this.inboxReplayRunning = false;
      });
  }

  /**
   * Re-dispatch the messages whose turn never ended. Each replay is charged
   * to the row; a row that has used its replays gets the "try again" notice
   * instead, so a message that kills the instance cannot loop. The user
   * object decides what a replay means for it (`matrix-turn-ledger.ts`):
   * stored reply, attach to the running turn, or refuse — never a second run.
   */
  private async replayInbox(only?: ReadonlySet<string>): Promise<void> {
    if (this.supersededReason !== null) return;
    const sql = this.inboxSql();
    const rows = listInboxRows(sql).filter(
      (row) => !only || only.has(row.eventId),
    );
    if (rows.length === 0) return;
    const plan = planInboxReplay(rows, {
      inFlight: new Set([...this.inFlightEvents, ...this.debouncing]),
      maxReplays: MAX_TURN_REPLAYS,
    });
    for (const row of plan.exhausted) {
      this.log(
        'warn',
        `inbox: giving up on ${row.eventId} in ${row.roomId} after ${row.attempts} replays; notifying the user`,
      );
      try {
        await this.sendNotice(row.roomId, TURN_FAILED_NOTICE, {
          threadId: row.threadRootId ?? row.eventId,
          txnId: `${replyTxnId(row.eventId)}-notice`,
        });
      } catch (err) {
        this.log(
          'error',
          `inbox: could not post the notice for ${row.eventId}`,
          err,
        );
      }
      // Replaced while the notice was sent: the rows are the live instance's.
      if (this.supersededReason !== null) return;
      deleteInboxRows(sql, [row.eventId]);
    }
    if (plan.replay.length > 0)
      bumpInboxAttempts(
        sql,
        plan.replay.map((row) => row.eventId),
      );
    for (const row of plan.replay) {
      if (this.supersededReason !== null) return;
      try {
        // Without an alias verdict a legacy sender would read as unmapped
        // and the row would be dropped: the row waits for the next retry
        // instead (its attempts were bumped above, so an outage still ends
        // in the "try again" notice).
        // A failed homeserver lookup leaves no verdict: the offer answers
        // 'unverified' and the row stays for the next replay.
        const inbound = inboundOfRow(row);
        const [alias, threadRootId] = await Promise.all([
          this.attributionFor(inbound),
          this.threadRootForRow(row),
        ]);
        if (threadRootId !== inbound.threadRootId) {
          inbound.threadRootId = threadRootId;
          updateInboxThread(sql, row.eventId, threadRootId);
        }
        this.offerInbound(inbound, alias);
      } catch (err) {
        this.log(
          'warn',
          `inbox: could not prepare ${row.eventId} in ${row.roomId}; retrying later`,
          err,
        );
        this.retryUnverifiedLater(row.eventId);
      }
    }
    this.log(
      'info',
      `inbox replay: ${plan.replay.length} turn(s) re-dispatched, ${plan.exhausted.length} given up, ${plan.skipped.length} already running`,
    );
  }

  /**
   * Operator / testing aid behind `ORACLE_DEBUG_ROUTES`: reset this object
   * the way an unplanned platform reset does — in-flight turns and the sync
   * loop die, committed storage (outbox, inbox, crypto snapshot) survives,
   * the next request or alarm boots a fresh instance. The RPC rejects.
   */
  async debugAbortObject(): Promise<void> {
    // Worded like the platform's own reset so RPC callers classify it as
    // transient (see `isTransientGatewayError`), exactly as in production.
    this.ctx.abort('gateway reset requested by the debug route');
  }

  /**
   * This instance was replaced by a newer instance of the same object in the
   * isolate (a reset that kept the isolate) and has stood down. Its own
   * timers go with it — the debounce buffers, the sender-check retry, the
   * typing refreshes of turns in flight — so nothing of it dispatches a turn,
   * touches the inbox or calls the homeserver again. Memory only: storage and
   * the client are already out of reach here.
   */
  protected override onSuperseded(_reason: string): void {
    this.ingest?.clear();
    this.debouncing.clear();
    if (this.unverifiedRetry) clearTimeout(this.unverifiedRetry);
    this.unverifiedRetry = null;
    this.unverifiedEvents.clear();
    for (const timer of this.typingTimers) clearInterval(timer);
    this.typingTimers.clear();
  }

  override async stop(): Promise<void> {
    // A debounce buffer firing after the stop would send through
    // `startedClient()`, which restarts the bot.
    this.ingest?.clear();
    this.debouncing.clear();
    if (this.unverifiedRetry) clearTimeout(this.unverifiedRetry);
    this.unverifiedRetry = null;
    this.unverifiedEvents.clear();
    this.noteRunning(false);
    await super.stop();
  }

  // -------------------------------------------------------------------------
  // Rooms
  // -------------------------------------------------------------------------

  /**
   * The user's registered homeserver (`lookupUserServerName`: a 6 h cache
   * over Blocksync, an expired entry when Blocksync fails). Throws when
   * Blocksync fails and nothing was ever cached.
   */
  private async lookupUserServer(
    userDid: string,
  ): Promise<UserServerNameLookup> {
    const cfg = this.cfg();
    const cacheKey = `hs:${userDid}`;
    const lookup = await lookupUserServerName(userDid, {
      blocksyncGraphqlUrl: this.env.BLOCKSYNC_GRAPHQL_URL,
      defaultServerName: cfg.serverName,
      ttlMs: HOMESERVER_CACHE_TTL_MS,
      readCache: async () => {
        const memo = this.homeserverMemo.get(userDid);
        if (memo) return memo;
        const stored =
          await this.ctx.storage.get<CachedUserServerName>(cacheKey);
        if (stored) this.homeserverMemo.set(userDid, stored);
        return stored;
      },
      writeCache: async (_did, entry) => {
        this.homeserverMemo.set(userDid, entry);
        await this.ctx.storage.put(cacheKey, entry);
      },
    });
    if (lookup.source === 'stale')
      this.log(
        'warn',
        `could not refresh ${userDid}'s homeserver from Blocksync; using the expired cached ${lookup.serverName}`,
        lookup.error,
      );
    else if (
      lookup.source === 'blocksync' &&
      lookup.serverName !== cfg.serverName
    )
      this.log(
        'info',
        `user ${userDid} lives on ${lookup.serverName} (oracle is on ${cfg.serverName}); room alias uses the user's server`,
      );
    return lookup;
  }

  /**
   * The server half of the user's room alias. When the lookup has no answer
   * the alias is tried on the oracle's own server — a wrong guess only
   * misses the room — unlike the sender check, which gives no verdict then.
   */
  private async userServerName(userDid: string): Promise<string> {
    try {
      return (await this.lookupUserServer(userDid)).serverName;
    } catch (err) {
      const fallback = this.cfg().serverName;
      this.log(
        'warn',
        `could not resolve ${userDid}'s homeserver from Blocksync; using ${fallback} for the room alias`,
        err,
      );
      return fallback;
    }
  }

  async resolveUserRoom(
    userDid: string,
  ): Promise<{ roomId: string; alias: string } | null> {
    const alias = userOracleRoomAlias(
      userDid,
      this.cfg().oracleRoomDid,
      await this.userServerName(userDid),
    );
    const cacheKey = `alias:${userDid}`;
    const fresh = (
      entry: AliasCacheEntry | undefined,
    ): entry is AliasCacheEntry =>
      entry !== undefined &&
      entry.alias === alias &&
      Date.now() - entry.at < ALIAS_CACHE_TTL_MS;
    const memo = this.roomMemo.get(userDid);
    if (fresh(memo)) return { roomId: memo.roomId, alias };
    const cached = await this.ctx.storage.get<AliasCacheEntry>(cacheKey);
    if (fresh(cached)) {
      this.roomMemo.set(userDid, cached);
      return { roomId: cached.roomId, alias };
    }
    const roomId = await this.resolveAlias(alias);
    if (!roomId) return null;
    const entry: AliasCacheEntry = { roomId, alias, at: Date.now() };
    this.roomMemo.set(userDid, entry);
    await this.ctx.storage.put(cacheKey, entry);
    return { roomId, alias };
  }

  /**
   * Create a private room the bot owns (dedicated `[Task] <title>` rooms) and
   * invite the given users. Like the Node runtime's `createDedicatedRoom`:
   * `private_chat` preset, no alias. Replies in it route to the sender's
   * object (no alias → the sender's own DID), so nothing else is recorded.
   */
  async createDedicatedRoom(
    opts: CreateRoomOptions,
  ): Promise<{ roomId: string }> {
    const roomId = await this.createRoom(
      JSON.stringify({
        name: opts.name,
        ...(opts.topic ? { topic: opts.topic } : {}),
        visibility: Visibility.Private,
        preset: Preset.PrivateChat,
        invite: opts.invite,
      }),
    );
    this.log(
      'info',
      `created room ${roomId} (${opts.name}) for ${opts.userDid}`,
    );
    return { roomId };
  }

  async getTopicRoomState(roomId: string): Promise<JsonString> {
    const response = await this.fetchCapped<unknown>(
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state`,
      {},
      { capBytes: 524288, timeoutMs: 10000 },
    );
    if (response.oversized || !response.json)
      throw new Error('Topic room state exceeds verification bounds');
    return JSON.stringify(response.json);
  }
  /**
   * One topic event: `/event` once, with its room binding and state key.
   * A plaintext event (every state event) is returned from that read; an
   * encrypted one needs the SDK's decrypting read (a second GET: its
   * decrypt API takes an event id, not an event). The decrypt wait is cut
   * at the caller's deadline.
   */
  async getTopicEvent(
    roomId: string,
    eventId: string,
    opts: { deadlineAt?: number } = {},
  ): Promise<JsonString | null> {
    const deadlineAt = Math.min(
      opts.deadlineAt ?? Infinity,
      Date.now() + TOPIC_READ_MS,
    );
    const raw = await this.fetchCapped<Record<string, unknown>>(
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`,
      {},
      { capBytes: 262144, timeoutMs: remaining(deadlineAt) },
    );
    if (raw.oversized || !raw.json)
      throw new Error('Topic event exceeds verification bounds');
    if (raw.json.room_id !== undefined && raw.json.room_id !== roomId)
      throw new Error('Topic event room binding mismatch');
    const stateKey =
      typeof raw.json.state_key === 'string'
        ? { state_key: raw.json.state_key }
        : {};
    if (raw.json.type !== 'm.room.encrypted')
      return JSON.stringify({
        event_id: raw.json.event_id,
        type: raw.json.type,
        content: raw.json.content,
        sender: raw.json.sender,
        origin_server_ts: raw.json.origin_server_ts,
        ...stateKey,
        room_id: roomId,
      });
    const decrypted = await withinDeadline(
      this.getEvent(roomId, eventId),
      deadlineAt,
    );
    if (!decrypted) return null;
    return JSON.stringify({
      ...JSON.parse(decrypted),
      ...stateKey,
      room_id: roomId,
    });
  }
  /**
   * The `m.reference` relations of a topic root, decrypted. Only `sender`'s
   * relations are decrypted and counted (another member's cost nothing and
   * cannot fork or overflow the read); at most 256 of them and
   * `TOPIC_HISTORY_MAX_BYTES` decrypted, within the caller's deadline.
   */
  async getTopicHistory(
    roomId: string,
    root: string,
    opts: { deadlineAt?: number; sender?: string } = {},
  ): Promise<JsonString> {
    const events: unknown[] = [];
    let bytes = 0;
    const deadlineAt = Math.min(
      opts.deadlineAt ?? Infinity,
      Date.now() + TOPIC_READ_MS,
    );
    const timedOut = () => {
      if (Date.now() >= deadlineAt)
        throw new Error('Topic history verification timed out');
    };
    let from: string | undefined;
    for (let page = 0; page < TOPIC_HISTORY_MAX_PAGES; page++) {
      timedOut();
      const response = await this.fetchCapped<{
        chunk: {
          event_id?: string;
          room_id?: string;
          state_key?: string;
          sender?: string;
        }[];
        next_batch?: string;
      }>(
        `/_matrix/client/v1/rooms/${encodeURIComponent(roomId)}/relations/${encodeURIComponent(root)}/m.reference`,
        { limit: '32', ...(from ? { from } : {}) },
        { capBytes: 524288, timeoutMs: remaining(deadlineAt) },
      );
      if (response.oversized || !response.json)
        throw new Error('Topic history exceeds verification bounds');
      // The relations page already carries each event's room, sender and
      // state key; only the decryption read is needed per kept event, eight
      // at a time, which keeps a 60-event topic inside the caller's budget
      // without flooding the homeserver from this one shared object.
      const chunk = response.json.chunk.filter(
        (event) => opts.sender === undefined || event.sender === opts.sender,
      );
      if (events.length + chunk.length > 256)
        throw new Error('Topic history exceeds 256 events');
      for (let i = 0; i < chunk.length; i += 8) {
        timedOut();
        const values = await Promise.all(
          chunk.slice(i, i + 8).map(async (event) => {
            if (!event.event_id)
              throw new Error('Topic history event has no ID');
            if (event.room_id !== undefined && event.room_id !== roomId)
              throw new Error('Topic history event room binding mismatch');
            timedOut();
            const decrypted = await withinDeadline(
              this.getEvent(roomId, event.event_id),
              deadlineAt,
            );
            if (!decrypted) throw new Error('Topic history is incomplete');
            bytes += decrypted.length;
            if (bytes > TOPIC_HISTORY_MAX_BYTES)
              throw new Error('Topic history exceeds verification bounds');
            return {
              ...(JSON.parse(decrypted) as Record<string, unknown>),
              ...(typeof event.state_key === 'string'
                ? { state_key: event.state_key }
                : {}),
              room_id: roomId,
            };
          }),
        );
        events.push(...values);
      }
      if (!response.json.next_batch) return JSON.stringify(events);
      from = response.json.next_batch;
    }
    throw new Error('Topic history exceeds verification bounds');
  }

  override async getRoomState(roomId: string): Promise<JsonString> {
    return this.joinedRetry(roomId, 'getRoomState', () =>
      super.getRoomState(roomId),
    );
  }

  override async getRoomStateEvent(
    roomId: string,
    type: string,
    stateKey?: string,
  ): Promise<JsonString | null> {
    return this.joinedRetry(roomId, `getRoomStateEvent(${type})`, () =>
      super.getRoomStateEvent(roomId, type, stateKey),
    );
  }

  override async sendStateEvent(
    roomId: string,
    type: string,
    content: JsonString,
    stateKey?: string,
  ): Promise<string> {
    return this.joinedRetry(roomId, `sendStateEvent(${type})`, () =>
      super.sendStateEvent(roomId, type, content, stateKey),
    );
  }

  /**
   * A room-state read or write in a room the oracle may not have joined
   * yet. 403 = not a member: the oracle was invited seconds ago (a user's
   * new room, a page room) and the sync loop has not accepted the invite —
   * for example while the bot restarts, when rooms created meanwhile are
   * joined only after its first sync. The invite is accepted here and the
   * call tried again, for up to `PENDING_INVITE_GRACE_MS`. The join fails
   * quietly for a room the oracle is not invited to. A call that still
   * fails is logged with the homeserver's own message before it is thrown.
   */
  private async joinedRetry<T>(
    roomId: string,
    what: string,
    call: () => Promise<T>,
  ): Promise<T> {
    const deadline = Date.now() + PENDING_INVITE_GRACE_MS;
    let joined = false;
    for (;;) {
      try {
        return await call();
      } catch (err) {
        if (!isForbidden(err) || Date.now() > deadline) {
          this.log(
            'warn',
            `${what} in ${roomId} failed${joined ? ' after joining' : ''}: ${err instanceof Error ? err.message : String(err)}`,
          );
          throw err;
        }
        await this.joinRoom(roomId).then(
          () => {
            if (!joined)
              this.log('info', `${what}: joined ${roomId} and trying again`);
            joined = true;
          },
          () => undefined,
        );
        await sleep(250);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Oracle secrets key (P-256 private JWK from the account room)
  // -------------------------------------------------------------------------

  /**
   * Load the oracle's P-256 secrets key from its Matrix *account* room —
   * the port of the chain-client's `loadEncryptionKey`
   * (`matrix-bot/setup-encryption-key.ts`): the state event
   * `ixo.room.encryption_key.index` / `p256_encryption` names the active
   * key's timeline event, whose `encrypted_private_key` is AES-256-CBC
   * encrypted with `MATRIX_VALUE_PIN` (`ivHex:cipherHex`, key =
   * `pin.padEnd(32)` UTF-8 — the exact scheme of the chain-client's
   * `decrypt` in `setup-claim-signing-mnemonics.ts`). Returns the private
   * JWK JSON, or null when the key is not provisioned / env is unset.
   * Memoised for the life of this object (the Node runtime loads it once at
   * boot).
   */
  async getOracleSecretsKey(): Promise<JsonString | null> {
    if (this.oracleSecretsKeyJson !== null) return this.oracleSecretsKeyJson;
    const roomId = this.env.MATRIX_ACCOUNT_ROOM_ID;
    const pin = this.env.MATRIX_VALUE_PIN;
    if (!roomId || !pin) {
      this.log(
        'debug',
        'secrets key unavailable: MATRIX_ACCOUNT_ROOM_ID / MATRIX_VALUE_PIN not set',
      );
      return null;
    }
    await this.ensureStarted();
    const indexJson = await this.getRoomStateEvent(
      roomId,
      'ixo.room.encryption_key.index',
      'p256_encryption',
    );
    if (!indexJson) {
      this.log(
        'warn',
        'no encryption key index in the account room — run "oracles-cli setup-encryption-key" to provision one',
      );
      return null;
    }
    const indexContent = JSON.parse(indexJson) as {
      keys?: Record<string, { eventId?: string; active?: boolean }>;
    };
    const entries = Object.entries(indexContent.keys ?? {});
    const active = entries.find(([, entry]) => entry.active === true);
    if (!active || typeof active[1].eventId !== 'string') {
      this.log('warn', 'encryption key index exists but has no active key');
      return null;
    }
    const eventJson = await this.getEvent(roomId, active[1].eventId);
    if (!eventJson) {
      this.log(
        'warn',
        `encryption key event ${active[1].eventId} not found in the account room`,
      );
      return null;
    }
    const event = JSON.parse(eventJson) as {
      content?: { encrypted_private_key?: unknown };
    };
    const encrypted = event.content?.encrypted_private_key;
    if (typeof encrypted !== 'string' || encrypted.length === 0) {
      this.log(
        'warn',
        `encryption key event ${active[1].eventId} has no encrypted_private_key`,
      );
      return null;
    }
    const jwkJson = await decryptWithPin(encrypted, pin);
    // Round-trip through JSON.parse to fail fast on a wrong PIN (garbage
    // plaintext) before any user object seats it.
    JSON.parse(jwkJson);
    this.oracleSecretsKeyJson = jwkJson;
    this.log('info', 'oracle secrets key loaded from the account room');
    return jwkJson;
  }

  /**
   * The oracle's UCAN signing mnemonic from the account room — the Node
   * runtime's storage (`setup-claim-signing-mnemonics.ts`): state event
   * `ixo.room.state.secure` / `encrypted_mnemonic_ed_signing`, content
   * `{ encrypted_mnemonic: 'ivHex:cipherHex' }`, AES-256-CBC with
   * `MATRIX_VALUE_PIN` (the same cipher as the secrets key above). Read-only:
   * provisioning (generate, store, publish the verification method on chain)
   * stays with the Node runtime and the CLI. Memoised for the life of this
   * object. Every failure is logged and yields null — a user object then
   * runs without a signing key, exactly as with no `ORACLE_SIGNING_MNEMONIC`.
   */
  async getOracleSigningMnemonic(): Promise<string | null> {
    if (this.oracleSigningMnemonic !== null) return this.oracleSigningMnemonic;
    const roomId = this.env.MATRIX_ACCOUNT_ROOM_ID;
    const pin = this.env.MATRIX_VALUE_PIN;
    if (!roomId || !pin) {
      this.log(
        'warn',
        'signing mnemonic unavailable: ORACLE_SIGNING_MNEMONIC is unset and MATRIX_ACCOUNT_ROOM_ID / MATRIX_VALUE_PIN are not set',
      );
      return null;
    }
    await this.ensureStarted();
    const stateJson = await this.getRoomStateEvent(
      roomId,
      SIGNING_MNEMONIC_STATE_TYPE,
      SIGNING_MNEMONIC_STATE_KEY,
    );
    if (!stateJson) {
      this.log(
        'warn',
        `no ${SIGNING_MNEMONIC_STATE_TYPE}/${SIGNING_MNEMONIC_STATE_KEY} in the account room — set ORACLE_SIGNING_MNEMONIC or provision the mnemonic with the Node runtime / CLI; downstream UCAN minting stays off`,
      );
      return null;
    }
    const encrypted = encryptedMnemonicOf(stateJson);
    if (!encrypted) {
      this.log(
        'warn',
        `${SIGNING_MNEMONIC_STATE_KEY} in the account room carries no encrypted_mnemonic — downstream UCAN minting stays off`,
      );
      return null;
    }
    let plain: string;
    try {
      plain = await decryptWithPin(encrypted, pin);
    } catch (err) {
      this.log(
        'error',
        `could not decrypt ${SIGNING_MNEMONIC_STATE_KEY} with MATRIX_VALUE_PIN (wrong PIN?): ${err instanceof Error ? err.message : String(err)} — downstream UCAN minting stays off`,
      );
      return null;
    }
    const mnemonic = parseSigningMnemonic(plain);
    if (!mnemonic) {
      this.log(
        'error',
        `${SIGNING_MNEMONIC_STATE_KEY} decrypted to something that is not a BIP-39 mnemonic (wrong PIN?) — downstream UCAN minting stays off`,
      );
      return null;
    }
    this.oracleSigningMnemonic = mnemonic;
    this.log(
      'info',
      `oracle signing mnemonic loaded from the account room (${mnemonic.split(' ').length} words)`,
    );
    return mnemonic;
  }

  // -------------------------------------------------------------------------
  // User snapshots (SQLite files as room media) and media event lookups
  // -------------------------------------------------------------------------

  async uploadUserSnapshotStream(
    userDid: string,
    storageKey: string,
    body: ReadableStream<Uint8Array>,
    filename: string,
    size: number,
  ): Promise<{ eventId: string }> {
    const target = await this.resolveUserRoom(userDid);
    if (!target)
      throw new Error(`MatrixGatewayDO: no user↔oracle room for ${userDid}`);
    const roomId = target.roomId;
    // Look up the previous media event FIRST so it is redacted only after the
    // replacement is live (a failed upload must not destroy the old copy).
    const oldEventId = stateEventId(
      await this.getRoomStateEvent(roomId, MEDIA_STATE_TYPE, storageKey),
    );
    // `{"file":{…}}` (encrypted) or `{"url":"mxc://…"}`, per the room.
    // Streamed: encrypted chunk by chunk in an E2EE room and sent with the
    // exact length; the whole-buffer upload grew the crypto WASM heap for good.
    const source: unknown = JSON.parse(
      await this.uploadFileStream(roomId, body, {
        filename,
        mimetype: SNAPSHOT_MIMETYPE,
        size,
      }),
    );
    const content = {
      msgtype: 'm.file',
      body: storageKey,
      filename: storageKey,
      cid: storageKey,
      sender: this.cfg().userId,
      info: { mimetype: SNAPSHOT_MIMETYPE, size },
      ...(typeof source === 'object' && source !== null ? source : {}),
    };
    const eventId = await this.sendEvent(
      roomId,
      MEDIA_UPLOAD_TYPE,
      JSON.stringify(content),
    );
    await this.sendStateEvent(
      roomId,
      MEDIA_STATE_TYPE,
      JSON.stringify({ eventId }),
      storageKey,
    );
    if (oldEventId && oldEventId !== eventId) {
      try {
        await this.sendEvent(
          roomId,
          'm.room.redaction',
          JSON.stringify({
            redacts: oldEventId,
            reason: 'Replacing with updated file',
          }),
        );
      } catch (err) {
        this.log(
          'warn',
          `could not redact previous snapshot ${oldEventId}`,
          err,
        );
      }
    }
    this.log(
      'info',
      `uploaded snapshot ${storageKey} (${size} bytes) for ${userDid} → ${eventId}`,
    );
    return { eventId };
  }

  async downloadUserSnapshotStream(
    userDid: string,
    storageKey: string,
  ): Promise<SnapshotStream | null> {
    const target = await this.resolveUserRoom(userDid);
    if (!target) return null;
    const eventId = stateEventId(
      await this.getRoomStateEvent(target.roomId, MEDIA_STATE_TYPE, storageKey),
    );
    if (!eventId) return null;
    const media = await this.mediaStream(target.roomId, eventId);
    return media ? { ...media, eventId } : null;
  }

  /**
   * See `MatrixGatewayObject.checkUserSnapshotKey`. The pointer is read
   * before and after the key check and must name the same event both times,
   * so the answer is about the snapshot the room points at now. Nothing here
   * writes to the room.
   */
  async checkUserSnapshotKey(
    userDid: string,
    storageKey: string,
  ): Promise<LegacySnapshotKeyCheck> {
    try {
      const target = await this.resolveUserRoom(userDid);
      if (!target) return { status: 'no-snapshot' };
      const pointer = await this.getRoomStateEvent(
        target.roomId,
        MEDIA_STATE_TYPE,
        storageKey,
      );
      const eventId = stateEventId(pointer);
      if (!pointer || !eventId) return { status: 'no-snapshot' };
      const check = await this.checkHistoricalKey(target.roomId, eventId);
      if (check.status === 'decryptable')
        return { status: 'decryptable', roomId: target.roomId, eventId };
      if (check.status === 'not-confirmed') return check;
      const pointerAfter = await this.getRoomStateEvent(
        target.roomId,
        MEDIA_STATE_TYPE,
        storageKey,
      );
      if (stateEventId(pointerAfter) !== eventId)
        return {
          status: 'not-confirmed',
          reason: 'pointer-changed-during-check',
        };
      return {
        status: 'key-missing-from-backup',
        pointer,
        evidence: check.evidence,
      };
    } catch (err) {
      return {
        status: 'not-confirmed',
        reason: 'check-failed',
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * A media event as a stream, AS STORED — raw ciphertext plus the
   * `EncryptedFile` fields in an E2EE room. Decryption happens in the calling
   * object: the SDK's whole-buffer `downloadFile` decrypts in the crypto WASM
   * and grows its heap for good, and a stream that fails its hash check on
   * this side of the RPC would reach the caller as a bare disconnect.
   */
  private async mediaStream(
    roomId: string,
    eventId: string,
  ): Promise<MediaStream | null> {
    const media = await this.downloadFileStream(roomId, eventId, {
      raw: true,
    });
    if (!media) return null;
    return {
      stream: media.stream,
      ...(media.file ? { file: media.file } : {}),
      ...(media.size !== undefined ? { size: media.size } : {}),
      ...(media.mimetype ? { mimetype: media.mimetype } : {}),
      ...(media.filename ? { filename: media.filename } : {}),
    };
  }

  /**
   * See `MatrixGatewayObject.eventMediaInfo`: the media event fetched and
   * decrypted here, its file left on the homeserver for the caller to read.
   */
  async eventMediaInfo(
    roomId: string,
    eventId: string,
    opts: MediaDownloadOptions = {},
  ): Promise<EventMediaInfo | null> {
    const bound = boundedSignal(
      opts.timeoutMs ?? MEDIA_DOWNLOAD_TIMEOUT_MS,
      opts.signal,
    );
    try {
      const raw = await raceSignal(
        this.getEvent(roomId, eventId),
        bound.signal,
        () => undefined,
      );
      return raw ? mediaInfoOfEvent(JSON.parse(raw), eventId) : null;
    } finally {
      bound.clear();
    }
  }

  // -------------------------------------------------------------------------
  // Plugins' device
  // -------------------------------------------------------------------------

  /**
   * Password login with Synapse's per-address login rate limit handled: every
   * object shares the Worker's egress addresses, so parallel boots can see
   * 429 with `retry_after_ms`, which the SDK's own login call does not retry.
   */
  private async passwordLogin(opts: {
    displayName: string;
    deviceId?: string;
  }): Promise<StoredDevice> {
    const cfg = this.cfg();
    const login = createClient({ baseUrl: cfg.baseUrl });
    const localpart = cfg.userId.slice(1, cfg.userId.indexOf(':'));
    const res = await withRateLimitRetry(
      () =>
        login.login('m.login.password', {
          identifier: { type: 'm.id.user', user: localpart },
          password: cfg.password,
          initial_device_display_name: opts.displayName,
          ...(opts.deviceId ? { device_id: opts.deviceId } : {}),
        }),
      {
        retries: LOGIN_RETRY_ATTEMPTS,
        maxWaitMs: LOGIN_RETRY_MAX_MS,
        onWait: (waitMs, attempt) =>
          this.log(
            'warn',
            `login rate-limited (attempt ${attempt}); retrying in ${waitMs} ms`,
          ),
      },
    );
    if (!res.access_token || !res.device_id)
      throw new Error(
        'MatrixGatewayDO: login returned no access_token/device_id',
      );
    if (res.user_id !== cfg.userId)
      throw new Error(
        `MatrixGatewayDO: logged in as ${res.user_id}, expected ${cfg.userId}`,
      );
    return {
      userId: res.user_id,
      deviceId: res.device_id,
      accessToken: res.access_token,
    };
  }

  /**
   * See `MatrixGatewayObject.botCredentials`: a second password device with
   * NO crypto store, for plugins that drive a raw matrix-js-sdk client
   * (editor, flows) and the user objects' media transfers — it must never
   * be the gateway's own E2EE device, whose one-time keys and store are the
   * SDK's. Its id is pinned in storage so a re-login keeps the same device.
   * Cached per instance after one `whoami`; concurrent callers share one
   * lookup (a login rotates the token, so a herd would invalidate each
   * other's). `rejected` drops the cache only when it is the cached token.
   */
  async botCredentials(
    opts: { rejected?: string } = {},
  ): Promise<BotCredentials> {
    if (opts.rejected && this.pluginDevice?.accessToken === opts.rejected) {
      this.log(
        'warn',
        'plugin device token rejected by a caller; re-validating',
      );
      this.pluginDevice = null;
    }
    if (this.pluginDevice) return this.pluginDevice;
    this.pluginDeviceLoad ??= this.loadPluginDevice().finally(() => {
      this.pluginDeviceLoad = null;
    });
    return this.pluginDeviceLoad;
  }

  private async loadPluginDevice(): Promise<BotCredentials> {
    const cfg = this.cfg();
    const stored = await this.ctx.storage.get<StoredDevice>(
      BOT_CLIENT_IDENTITY_KEY,
    );
    if (stored?.accessToken && stored.userId === cfg.userId) {
      try {
        const who = await createClient({
          baseUrl: cfg.baseUrl,
          accessToken: stored.accessToken,
          useAuthorizationHeader: true,
        }).whoami();
        if (who.device_id === stored.deviceId) {
          this.pluginDevice = { baseUrl: cfg.baseUrl, ...stored };
          return this.pluginDevice;
        }
      } catch (err) {
        this.log(
          'warn',
          'plugin device token rejected; re-logging in with the same device id',
          err,
        );
      }
    }
    const device = await this.passwordLogin({
      displayName: `QiForge oracle plugins (${this.env.ORACLE_NAME ?? 'workers'})`,
      ...(stored?.deviceId ? { deviceId: stored.deviceId } : {}),
    });
    await this.ctx.storage.put(BOT_CLIENT_IDENTITY_KEY, device);
    this.log('info', `plugin device ${device.deviceId} logged in`);
    this.pluginDevice = { baseUrl: cfg.baseUrl, ...device };
    return this.pluginDevice;
  }

  /**
   * See `MatrixGatewayObject.sendEvent`: the SDK's send, behind the
   * background lane for `priority: 'background'`, and never an attachment
   * key into a room this gateway does not see as end-to-end encrypted.
   */
  override async sendEvent(
    roomId: string,
    type: string,
    content: JsonString,
    opts: { txnId?: string; priority?: 'interactive' | 'background' } = {},
  ): Promise<string> {
    if (carriesAttachmentKey(content) && !(await this.isRoomEncrypted(roomId)))
      throw new Error(
        `MatrixGatewayDO: refusing to send an encrypted attachment's key into ${roomId}, which is not end-to-end encrypted`,
      );
    const send = (): Promise<string> =>
      super.sendEvent(
        roomId,
        type,
        content,
        opts.txnId ? { txnId: opts.txnId } : {},
      );
    return opts.priority === 'background'
      ? this.backgroundSends.run(send)
      : send();
  }

  // -------------------------------------------------------------------------
  // Operator surface
  // -------------------------------------------------------------------------

  /** The durable outbox (pending sends), without message bodies. */
  async listOutbox(): Promise<OutboxRow[]> {
    return listPendingSends(this.ctx.storage.sql).map((row) => ({
      txnId: row.txnId,
      roomId: row.roomId,
      kind: row.kind,
      ...(row.threadId ? { threadId: row.threadId } : {}),
      bodyChars: row.body.length,
      htmlChars: row.formattedBody?.length ?? 0,
      attempts: row.attempts ?? 0,
      enqueuedAt: row.enqueuedAt,
    }));
  }

  // -------------------------------------------------------------------------
  // Group rooms: room kind + channel memory for the user objects' tools
  // -------------------------------------------------------------------------

  async groupChatRoomInfo(roomId: string): Promise<GroupRoomInfo> {
    const service = this.groupChat();
    return {
      ...(await service.roomInfo(roomId)),
      groupLane: service.options.groupRooms === 'gate',
    };
  }

  async channelMemoryRecall(
    roomId: string,
    limit?: number,
  ): Promise<JsonString> {
    return JSON.stringify(this.groupChat().recall(roomId, limit));
  }

  async channelMemorySearch(
    roomId: string,
    query: string,
    limit?: number,
  ): Promise<JsonString> {
    return JSON.stringify(this.groupChat().search(roomId, query, limit));
  }

  async channelMemoryPin(
    roomId: string,
    fact: string,
    pinnedByDid: string,
    sourceEventId?: string,
  ): Promise<JsonString> {
    return JSON.stringify(
      this.groupChat().pinFact({
        roomId,
        fact,
        pinnedByDid,
        ...(sourceEventId ? { sourceEventId } : {}),
      }),
    );
  }

  async channelMemoryUnpin(roomId: string, factId: string): Promise<boolean> {
    return this.groupChat().unpinFact(roomId, factId);
  }

  /**
   * The bot's status. The half that scans storage (the SDK's room, outbox
   * and catch-up counts, crypto key counts, channel memory, the inbox) is
   * computed at most once per `STATUS_CACHE_MS` and whenever the bot starts
   * or stops; the in-memory turn counters are always live.
   */
  override async status(): Promise<GatewayStatus> {
    const now = Date.now();
    if (!this.statusCache || now - this.statusCache.at >= STATUS_CACHE_MS) {
      const value = this.scanStatus();
      this.statusCache = { at: now, value };
      // A failed scan is not served to the next caller.
      value.catch(() => {
        if (this.statusCache?.value === value) this.statusCache = null;
      });
    }
    return {
      ...(await this.statusCache.value),
      turns: { inFlight: this.turnGate.inUse, waiting: this.turnGate.queued },
      ingestPending: this.ingest?.pendingCount ?? 0,
    };
  }

  private async scanStatus(): Promise<
    Omit<GatewayStatus, 'turns' | 'ingestPending'>
  > {
    return {
      ...(await super.status()),
      groupChat: this.groupChat().stats(),
      inbox: countInboxRows(this.inboxSql()),
    };
  }

  /** Whether the bot is running, from memory only (no storage read, no start). */
  health(): GatewayHealth {
    return { running: this.botRunning };
  }

  /**
   * The gateway's HTTP surface: `GET /health` answers `health()` — what the
   * shell's public `GET /health/matrix` asks, at the price of a request to
   * this object and nothing more.
   */
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === '/health')
      return Response.json(this.health());
    return new Response('Not found', { status: 404 });
  }
}

/** Attachment descriptor of a media message for the ingest (Node bridge shape). */
function attachmentOf(
  content: Record<string, unknown>,
  eventId: string,
  body: string,
): InboundAttachment {
  const info = readMediaInfo(content);
  const filename: unknown = content['filename'];
  return {
    eventId,
    filename: typeof filename === 'string' ? filename : body || 'file',
    mimetype: info.mimetype ?? 'application/octet-stream',
    ...(info.size !== undefined ? { size: info.size } : {}),
  };
}

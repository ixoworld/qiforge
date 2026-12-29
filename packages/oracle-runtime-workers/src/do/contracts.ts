import type {
  CheckClaimDispatch,
  CheckDispatch,
} from '@ixo/action-interactions';
import type {
  InteractionCommand,
  InteractionOutcome,
} from '../action-interactions/store';
import type {
  ChannelAttachment,
  ChannelControlInput,
  ChannelControlOutcome,
  ChannelEntryPoint,
  ChannelHistoryInput,
  ChannelHistoryOutcome,
  ChannelFileNotice,
  ChannelEvent,
  ChannelReplyContext,
  ChannelReplyReference,
} from '../channels/contract';
import type {
  BeginTopicStep,
  TopicReceiptReferences,
} from '@ixo/ixo-transaction/topic-proposals';
import type { ProposalCommand } from '../action-proposals/store';
import type { ChannelMediaInput, ChannelMediaOutcome } from '../channels/media';
import type { OpsAnalyticsDataset } from '../channels/ops-analytics';
import type { ActionOutcomeV1 } from '@ixo/action-protocol';
import type {
  TopicDeliverableCommand,
  TopicDeliverableResult,
} from '../tasks/topic-deliverables';
import type {
  ChannelIdentity,
  ChannelTurnInput,
  ChannelTurnOutcome,
} from '../channels/contract';
import type { TaskExecutionProfile } from '../core/execution-profile';
import type { TurnRefusal } from '../plugin-api/turn-gate';
import type {
  CapabilityRouterMode,
  DecisionProviderName,
} from '@ixo/common/ai/decisions';
import type { TranscriptPageOptions } from './transcript';
import type { TurnUsage } from '../core/turn-budget';
import type { ToolSchedulerSnapshot } from '../core/tool-scheduler';
import type {
  BotStatus,
  EncryptedFileInfo,
  HistoricalKeyMissingEvidence,
} from '@ixo/matrix-bot-workers-sdk';
import type { AttachmentInput } from '../attachments/types';
import type { RenderCapability } from '../delivery/types';
import type { TappedChoice } from '../channels/choices';
import type { RealtimeStatus } from '../realtime/realtime-endpoint';
import type { FrontendWaitingFor } from '../plugin-api/types';
import type { TierFlushResult, TierStatus } from '../sqlite/do-vfs';
import type { OwnedArtifact } from '../artifacts/store';
import type {
  FeedbackReservation,
  FeedbackSettlement,
  FeedbackTarget,
} from '../feedback/contract';
import type { DomainContextProvenance } from '../core/domain-context';
/**
 * Cross-object contracts for the Workers runtime.
 *
 * Topology (one Worker deployment = one oracle):
 *
 *   Worker (Hono shell)  ──HTTP──▶  UserOracleDO   (one per user DID)
 *                                       ▲  ▼ RPC
 *   Matrix homeserver  ◀──/sync──▶  MatrixGatewayDO (one per oracle)
 *
 * - `UserOracleDO` owns the user's SQLite working copy (LangGraph checkpoints,
 *   sessions, transcript), runs the agent turn, and streams SSE back to the
 *   shell. Its durable copy of the SQLite file lives in an `OwnerStore` the
 *   user controls (their Matrix room today, their IXO VFS going forward).
 * - `MatrixGatewayDO` owns the bot identity: the E2EE crypto store, the sync
 *   loop, room→user routing, and media upload/download on behalf of user
 *   objects (it is the only object that can encrypt/decrypt).
 *
 * Everything below is plain data so it survives DO RPC / `fetch` boundaries.
 */

/** Bindings every oracle Worker must declare (see the example `wrangler.jsonc`). */
export interface OracleWorkerEnv {
  ACTION_INTERACTIONS_ENABLED?: string;
  TOPIC_DELIVERABLES_ENABLED?: string;
  ACTION_PROPOSALS_RPC_TESTNET?: string;
  ACTION_PROPOSALS_RPC_DEVNET?: string;
  ACTION_PROPOSALS_RPC_MAINNET?: string;
  ACTION_PROPOSALS_ENABLED?: string;
  ACTION_TOPIC_PROPOSALS_ENABLED?: string;
  ACTION_PROPOSALS_PORTAL_ORIGIN?: string;
  USER_ORACLE: DurableObjectNamespace<UserOracleObject>;
  MATRIX_GATEWAY: DurableObjectNamespace<MatrixGatewayObject>;

  // --- identity -----------------------------------------------------------
  ORACLE_NAME: string;
  /** UCAN audience — the DID users address invocations/delegations to. */
  ORACLE_DID: string;
  /** On-chain entity DID of the oracle (identity surfaced to the agent). */
  ORACLE_ENTITY_DID?: string;
  NETWORK?: 'mainnet' | 'testnet' | 'devnet';

  // --- auth ---------------------------------------------------------------
  /** Blocksync GraphQL endpoint used to resolve `did:ixo` verification keys. */
  BLOCKSYNC_GRAPHQL_URL: string;
  UCAN_AUTH_MAX_TTL_SECONDS?: string;
  /** `true` restores the legacy bare-delegation authentication (off by default). */
  UCAN_ALLOW_BARE_DELEGATION_AUTH?: string;
  /** The channel service DID, or a comma-separated list of them. */
  CHANNEL_SERVICE_DID?: string;
  AUTH_HUB?: Fetcher;
  AUTH_HUB_URL?: string;
  AUTH_HUB_CHANNEL_SERVICE_KEY?: string;
  HUB_ACTIONS_ENABLED?: string;

  // --- matrix -------------------------------------------------------------
  MATRIX_BASE_URL: string;
  MATRIX_ORACLE_ADMIN_USER_ID: string;
  /** The bot's password: the gateway logs its own device in with it (and a second, crypto-less device for plugins). */
  MATRIX_ORACLE_ADMIN_PASSWORD: string;
  /** SSSS recovery passphrase — lets a fresh device restore room keys from backup. */
  MATRIX_RECOVERY_PHRASE?: string;
  /** Matrix server name used when composing per-user room aliases. */
  MATRIX_HOMESERVER_NAME?: string;
  /**
   * Outgoing-message pacing for the oracle bot (gateway), passed to
   * `@ixo/matrix-bot-workers-sdk`. Mirror the homeserver's `rc_message`
   * (`per_second` / `burst_count`, infra default 3 / 40);
   * `MATRIX_SEND_CONCURRENCY` caps parallel sends across rooms (SDK default
   * 4). Unset = the SDK defaults.
   */
  MATRIX_SEND_RATE_PER_SECOND?: string;
  MATRIX_SEND_BURST?: string;
  MATRIX_SEND_CONCURRENCY?: string;
  /** Room turns in flight at once in the gateway (each ends in an encrypted reply; default 4). */
  MATRIX_TURN_CONCURRENCY?: string;
  /** Group rooms (gateway): `silent` (default) never speaks there, `gate` runs the Node lane, `answer` replies to everything. */
  MATRIX_GROUP_ROOMS?: string;
  GROUP_CHAT_ACTIVE_THREAD_TTL_MS?: string;
  GROUP_CHAT_REQUIRE_POWER_LEVEL?: string;
  GROUP_CHAT_ROOM_INFO_TTL_MS?: string;
  /** Opt-in planned restart of the gateway bot after this many sends, once idle (default 0 = off). */
  MATRIX_RECYCLE_AFTER_SENDS?: string;
  /** Rooms kept fully built in memory (SDK default 64; idle rooms are released). */
  MATRIX_HOT_ROOMS?: string;
  /** Cap on events replayed per room after a restart (SDK default 0 = unbounded). */
  MATRIX_BACKFILL_MAX_EVENTS?: string;
  /**
   * Gateway memory guards (`@ixo/matrix-bot-workers-sdk` 0.5+): events per
   * room per `/sync` batch (default 30), the largest `/sync` response held
   * in memory (default 16 MiB; over it the batch is re-requested at timeline
   * limit 1 and the rooms catch up through `/messages`), events per catch-up
   * page (default 100), the largest catch-up page (default 10 MiB; a bigger
   * one is fetched again smaller) and the largest ciphertext the bot will
   * decrypt (default 0 = no cap). A cap of `0` switches that guard off.
   */
  MATRIX_SYNC_TIMELINE_LIMIT?: string;
  MATRIX_SYNC_BYTES_CAP?: string;
  MATRIX_CATCHUP_PAGE_SIZE?: string;
  MATRIX_PAGE_BYTES_CAP?: string;
  MATRIX_MAX_DECRYPT_BYTES?: string;
  /**
   * `true` restores every room key the account's key backup holds on a
   * device's first start (SDK 0.6+), capped at `..._MAX_KEYS` (default
   * 5,000; a larger backup is skipped and keys stay on demand). Off by
   * default: the gateway reads keys from the backup one session at a time.
   */
  MATRIX_BACKUP_BULK_RESTORE?: string;
  MATRIX_BACKUP_BULK_RESTORE_MAX_KEYS?: string;
  /**
   * Keep-alive fuse (SDK 0.7+): while the gateway object works, its alarm is
   * re-armed this far ahead so a host drain brings it back within the fuse
   * (default 10 s, floor 2 s, `0` = off).
   */
  MATRIX_KEEPALIVE_FUSE_MS?: string;

  // --- storage ------------------------------------------------------------
  /**
   * Where the user-owned SQLite file lives. Default (unset) = `vfs`: the IXO
   * VFS is the system of record, with the Matrix room media checked once as a
   * legacy source and migrated in. `matrix` forces legacy room-media storage
   * (dev/harness environments without a VFS worker).
   */
  OWNER_STORE?: 'matrix' | 'vfs';
  /**
   * Per-object budget of clean 64 KiB chunks the DO VFS keeps in memory
   * (bytes, or `4m`/`4096k`; default 8 MiB, range 1–64 MiB). All user
   * objects of a script share one 128 MB isolate — see `GET /debug/storage`
   * for the hit/miss counters that show what a budget buys.
   */
  CHUNK_CACHE_BYTES?: string;
  /**
   * R2 page tier for the users' working copies (see `sqlite/page-tier.ts`):
   * chunks no turn touched for `TIER_EVICT_AFTER_PERIODS` periods move
   * from DO SQLite ($0.20/GB-month, 10 GB cap per object) into 1 MiB R2
   * segment objects ($0.015/GB-month, no cap) under a per-object prefix.
   * Absent = every chunk stays in DO storage (the pre-tier behaviour).
   */
  TIER_BUCKET?: R2Bucket;
  /** Soft target for hot bytes per user object (bytes or `16m`; default 16 MiB). */
  TIER_HOT_BUDGET_BYTES?: string;
  /** Periods (of `TIER_PERIOD_MS`) a chunk must go untouched before eviction (default 2). */
  TIER_EVICT_AFTER_PERIODS?: string;
  /** Length of one access-tracking period in ms (default one day; tests shorten it). */
  TIER_PERIOD_MS?: string;
  /**
   * Artefacts (chat delivery): long replies on chat surfaces become documents
   * behind a link. The R2 bucket holds only ciphertext share copies; absent
   * bucket = artefacts off; a bucket without a public origin keeps stored
   * artefacts readable and revocable but makes no new ones. Long replies are
   * then split into messages instead.
   */
  ARTIFACT_BUCKET?: R2Bucket;
  /** The oracle Worker's public origin; artefact links point at `/a/:id` under it. */
  ORACLE_PUBLIC_URL?: string;
  /** A shared viewer page (Qi.Space). Unset = the oracle's own `/a/:id` page. */
  ARTIFACT_VIEWER_URL?: string;
  /** Days an artefact link stays valid (default 30). */
  ARTIFACT_LINK_TTL_DAYS?: string;
  /** Hours between the cron's sweeps of expired share copies (default 24, 1–168). */
  ARTIFACT_SWEEP_INTERVAL_HOURS?: string;
  /** IXO VFS worker base URL when `OWNER_STORE=vfs` (defaults per NETWORK). */
  VFS_BASE_URL?: string;
  /** UCAN store worker base URL when `OWNER_STORE=vfs` (defaults per NETWORK). */
  UCAN_STORE_URL?: string;

  // --- ops ----------------------------------------------------------------
  /**
   * Slack incoming-webhook URL for operator alerts (currently: a user's
   * working copy crossing each GB watermark from 1 GB toward the 10 GB DO
   * storage cap). Unset = alerts off.
   */
  SLACK_ALERT_WEBHOOK_URL?: string;
  /**
   * Cloudflare native rate-limit binding, keyed per authenticated user DID
   * (limit/period are set on the binding in `wrangler.jsonc`). Absent in the
   * local harness and vitest pool, where the shell degrades to no limiting.
   */
  RATE_LIMIT?: RateLimit;
  /**
   * Optional rate-limit binding for anonymous feedback, keyed per client IP
   * pseudonym (declare it with `simple: { limit: 3, period: 60 }`). Without
   * it the per-IP check uses `RATE_LIMIT`'s limit under a feedback-only key.
   */
  FEEDBACK_RATE_LIMIT?: RateLimit;
  /**
   * Optional rate-limit binding for the credentials plugin's response
   * endpoint, keyed per client IP. The Hub answers every person's checks
   * from shared Cloudflare addresses, so it must be generous (e.g.
   * `simple: { limit: 2000, period: 60 }`). Without it the endpoint keeps a
   * per-isolate budget and never uses the shared `RATE_LIMIT` per IP.
   */
  CREDENTIALS_RATE_LIMIT?: RateLimit;
  /**
   * Optional Workers Analytics Engine dataset (`analytics_engine_datasets`)
   * for operations metrics: one data point per channel request (index
   * `oracle-runtime`; docs/operations.md#channel-request-metrics). Absent =
   * nothing is written.
   */
  OPS_ANALYTICS?: OpsAnalyticsDataset;
  /**
   * Optional Workers Analytics Engine dataset (`analytics_engine_datasets`)
   * for Durable Object size points: each user object writes its own SQLite
   * size (index `UserOracleDO`), at most hourly or per 100 MB of growth
   * (docs/operations.md#durable-object-size-points). Dataset name: one per
   * Worker script, `do_sizes_` + the script name with `-` as `_`. Absent =
   * nothing is written.
   */
  DO_SIZE_ANALYTICS?: OpsAnalyticsDataset;

  // --- anonymous response feedback (docs/configuration.md) ------------------
  // Read by the shell only (`src/feedback/config.ts`); never part of the
  // validated config plugins receive. Off unless the key and secret are set.
  /** Linear API key allowed to create issues in the feedback team. */
  FEEDBACK_LINEAR_API_KEY?: string;
  /** At least 32 characters; derives the user/session/message pseudonyms. */
  FEEDBACK_HMAC_SECRET?: string;
  /** Linear team (default: Studio). */
  FEEDBACK_LINEAR_TEAM_ID?: string;
  /** Linear project (default: "User Feedback from Portal"). */
  FEEDBACK_LINEAR_PROJECT_ID?: string;
  /** Optional comma-separated Linear label ids. */
  FEEDBACK_LINEAR_LABEL_IDS?: string;
  /** Linear GraphQL endpoint override (default `https://api.linear.app/graphql`). */
  FEEDBACK_LINEAR_API_URL?: string;
  /** Release or commit identifier shown in feedback issues (default `unknown`). */
  QIFORGE_BUILD_VERSION?: string;
  /**
   * Workers AI binding. Optional: `DECISION_PROVIDER=cloudflare-jev` runs the
   * Jev model through it instead of the account credentials. Declare it with
   * `"ai": { "binding": "AI" }` in the wrangler config.
   */
  AI?: Ai;
  /**
   * Cloudflare Images binding. Optional: images sent natively to a model are
   * downscaled to a 1568 px long edge as JPEG first (`attachments/resize.ts`); the
   * sandbox keeps the original. Absent = images go as they are. Declare it
   * with `"images": { "binding": "IMAGES" }` in the wrangler config.
   */
  IMAGES?: ImagesBinding;

  // --- chain (the oracle's own account) -------------------------------------
  /**
   * The oracle's secp256k1 wallet mnemonic: the account its chain writes sign
   * as (an agent's claim intents and claims go out as the AuthZ grantee).
   * With `SEQUENCE_MANAGER` it turns on `ctx.chain`; without either,
   * `ctx.chain` is absent.
   */
  ORACLE_SECP_MNEMONIC?: string;
  /** IXO RPC for signing; defaults per `NETWORK`. */
  CHAIN_RPC_URL?: string;
  /**
   * The SDK's `SequenceManagerDO` (`@ixo/impactxclient-sdk/cloudflare`, re-exported
   * as `SequenceManagerDO`): one instance per signer address allocates account
   * sequences atomically, so concurrent user objects never collide.
   */
  SEQUENCE_MANAGER?: DurableObjectNamespace;

  // --- llm ----------------------------------------------------------------
  OPEN_ROUTER_API_KEY: string;
  DEFAULT_MODEL?: string;
  /** Display markup for `GET /models` prices (default 1.6). */
  MODEL_PRICE_MARKUP?: string;
  MAIN_REASONING_EFFORT?: string;
  /**
   * Model-call liveness (docs/configuration.md): ms to response headers
   * (default 120000), ms of silence between body bytes on the platform lane
   * (90000) and on BYO lanes (300000), retries before the first byte (1).
   */
  LLM_HEADERS_TIMEOUT_MS?: string;
  LLM_STREAM_IDLE_TIMEOUT_MS?: string;
  LLM_BYO_STREAM_IDLE_TIMEOUT_MS?: string;
  LLM_STREAM_RETRIES?: string;
  /** Most tokens one platform model call may generate, reasoning included (default 16384; 0 = the model's limit). */
  LLM_MAX_OUTPUT_TOKENS?: string;
  /** LangGraph steps one turn may take before `GraphRecursionError` (default 600; Node hard-codes 200). */
  TURN_RECURSION_LIMIT?: string;
  /** Turn budget: tool attempts (default 120) and deadline in ms (600000). */
  TURN_MAX_TOOL_CALLS?: string;
  TURN_TIMEOUT_MS?: string;
  /** Repetition guard: identical successful writes (default 1) and reads (5) per turn. */
  TURN_MAX_IDENTICAL_WRITES?: string;
  TURN_MAX_IDENTICAL_READS?: string;
  /** Time limit per request-admission handler in ms (default 2000). */
  REQUEST_ADMISSION_TIMEOUT_MS?: string;
  /** How long a frontend call waits unsent for a browser, in ms (default 300000). */
  FRONTEND_PARK_TIMEOUT_MS?: string;
  /** Durable-run knobs (docs/plans/durable-runs.md); see `runDurabilityConfig`. */
  RUN_KEEPALIVE_MS?: string;
  RUN_SEGMENT_FLUSH_MS?: string;
  RUN_SEGMENT_BYTES?: string;
  RUN_RECOVERY_ATTEMPTS?: string;
  RUN_RECOVERY_TOTAL_ATTEMPTS?: string;
  RUN_RECOVERY_DELAYS_MS?: string;
  TURN_MULTITASK_DEFAULT?: string;
  /** Context-budget knobs (docs/plans/context-budgets.md). */
  MODEL_CONTEXT_TOKENS?: string;
  MODEL_CONTEXT_OVERRIDES?: string;
  CONTEXT_SUMMARIZE_FRACTION?: string;
  CONTEXT_SUMMARIZE_MAX_TOKENS?: string;
  CONTEXT_PRUNE_FRACTION?: string;
  CONTEXT_PRUNE_MAX_TOKENS?: string;
  CONTEXT_STALE_RESULT_TURNS?: string;
  CONTEXT_CACHE_COLD_MS?: string;
  CONTEXT_PLUGIN_IDLE_TURNS?: string;
  CONTEXT_RESULT_CAP_FRACTION?: string;
  CONTEXT_RESULT_CAP_MAX_CHARS?: string;
  CONTEXT_REQUEST_FRACTION?: string;
  CONTEXT_OUTPUT_RESERVE_TOKENS?: string;
  CONTEXT_SUMMARIZE_MESSAGES?: string;
  CONTEXT_KEEP_MESSAGES?: string;
  TOOL_RESULT_TTL_HOURS?: string;
  TOOL_RESULT_R2_MIN_BYTES?: string;
  /** Platform model provider. Default `openrouter`; `nebius` for self-hosted. */
  LLM_PROVIDER?: 'openrouter' | 'nebius';
  /** Nebius Token Factory API key — required when `LLM_PROVIDER=nebius`. */
  NEBIUS_API_KEY?: string;

  // --- decisions ----------------------------------------------------------
  /** Bounded semantic Decision provider; unset leaves Decisions unconfigured. `openrouter-jev` reuses `OPEN_ROUTER_API_KEY`; the Databricks lanes need `DATABRICKS_WORKSPACE_URL` + `DATABRICKS_TOKEN`. */
  DECISION_PROVIDER?: DecisionProviderName;
  /** Model id override (`typesafe/jev` on Workers AI, `typesafe/jev-1.13` on OpenRouter, the Unity Catalog model service `system.ai.openjev-qwen35-4b` for `databricks-systemone`); not used by `databricks-ai-decide`. */
  DECISION_MODEL?: string;
  /** Databricks workspace origin (`https://<host>`, no path or query) for both Databricks lanes. */
  DATABRICKS_WORKSPACE_URL?: string;
  /** Secret. Databricks workspace token for both Databricks lanes (sent as HTTP Basic `token:<token>`). */
  DATABRICKS_TOKEN?: string;
  /** `ai_decide` function API version for `databricks-ai-decide` (default and only accepted value `1.0`). */
  DATABRICKS_AI_DECIDE_VERSION?: string;
  /** Cloudflare account for `cloudflare-jev` over the REST API; not needed when the `AI` binding is declared. */
  CLOUDFLARE_ACCOUNT_ID?: string;
  /** Workers AI token for `cloudflare-jev` over the REST API; not needed when the `AI` binding is declared. */
  CLOUDFLARE_API_TOKEN?: string;
  /**
   * Capability router (needs a `DECISION_PROVIDER`). `off` (default) never
   * evaluates; `shadow` evaluates and logs the verdict without preloading;
   * `on` loads the predicted plugins on the thread before the first model
   * call.
   */
  CAPABILITY_ROUTER?: CapabilityRouterMode;
  /** The score a preload needs on a warm turn (default 0.8; above 1, never). */
  CAPABILITY_ROUTER_WARM_THRESHOLD?: string;
  /** The score a preload needs on a cold turn (default 0.7). */
  CAPABILITY_ROUTER_COLD_THRESHOLD?: string;
  /** Applies exclusively to authenticated channel admission; Portal/Matrix turns never route. */
  CHANNEL_SEMANTIC_ROUTING?: 'off' | 'shadow' | 'on';
  CHANNEL_SEMANTIC_ROUTING_BINDINGS?: string;
  CHANNEL_SEMANTIC_ROUTING_MIN_PROBABILITY?: string;

  // --- langsmith tracing ---------------------------------------------------
  /** `'true'` traces every turn (explicit tracer — Workers has no env auto-attach). */
  LANGSMITH_TRACING?: string;
  LANGSMITH_API_KEY?: string;
  LANGSMITH_PROJECT?: string;
  /** LangSmith API endpoint override (self-hosted / EU). */
  LANGSMITH_ENDPOINT?: string;
  /**
   * Comma-separated DID allowlist for selective per-user tracing (`*` traces
   * everyone). Requires `LANGSMITH_API_KEY`; ignored when `LANGSMITH_TRACING`
   * is `'true'` (global mode already traces every turn).
   */
  LANGSMITH_TRACED_DIDS?: string;

  // --- IXO Traces ----------------------------------------------------------
  /**
   * The traces project's write key (`ixt_w_…`). With `TRACES` or
   * `TRACES_ENDPOINT` it turns on the turn tracer (`src/traces/`): one
   * finished turn per request, after the reply, for the same users as
   * LangSmith unless `TRACES_TRACED_DIDS` is set.
   */
  TRACES_API_KEY?: string;
  /** IXO Traces base URL (`https://…`; `http://` only for a local host). */
  TRACES_ENDPOINT?: string;
  /** Service binding to the IXO Traces Worker; preferred over `TRACES_ENDPOINT`. */
  TRACES?: Fetcher;
  /**
   * Which users the turn tracer traces. Unset: the users LangSmith traces
   * (`LANGSMITH_TRACING=true` = everyone, else `LANGSMITH_TRACED_DIDS`;
   * neither set = everyone). `*` = everyone. Otherwise a comma-separated DID
   * list, matched exactly like `LANGSMITH_TRACED_DIDS`.
   */
  TRACES_TRACED_DIDS?: string;

  // --- byo-llm -------------------------------------------------------------
  /** `'true'` enables bring-your-own-credential LLMs (`/byo-llm/*` surface). */
  BYO_LLM_ENABLED?: string;
  /** ChatGPT-subscription backend override (a transparent proxy off Cloudflare egress). */
  BYO_CHATGPT_BACKEND_URL?: string;
  BYO_CHATGPT_PROXY_AUTH_TOKEN?: string;
  /** Override of the public ChatGPT OAuth client id (Codex CLI client). */
  BYO_CHATGPT_CLIENT_ID?: string;

  // --- secrets -------------------------------------------------------------
  /**
   * The oracle's Matrix *account* room — where the CLI published the P-256
   * encryption key (`ixo.room.encryption_key.index` / `p256_encryption`).
   * Only the gateway (holding the bot session) can read it.
   */
  MATRIX_ACCOUNT_ROOM_ID?: string;
  /** PIN the published private JWK is AES-256-CBC-encrypted with. */
  MATRIX_VALUE_PIN?: string;

  // --- misc ---------------------------------------------------------------
  LOG_LEVEL?: string;
  CORS_ORIGIN?: string;

  /** Plugin-declared env is read through the same object. */
  [key: string]: unknown;
}

/**
 * RPC payload rule: Durable Object RPC types reject `unknown`/deeply nested
 * generic shapes, so anything nested (event content, transcripts, metadata)
 * crosses the boundary as a JSON **string**. Flat records of primitives are
 * passed as objects.
 */
export type JsonString = string;

/** Who is talking and through which transport. */
export interface TurnIdentity {
  channel?: ChannelIdentity;
  /** Validated user DID (from the UCAN signer or the Matrix sender mapping). */
  userDid: string;
  /** `@did-ixo-…:server` when known. */
  matrixUserId?: string;
  /** Raw UCAN delegation CAR forwarded by the client (HTTP turns only). */
  ucanDelegation?: string;
  /** Its expiration (unix seconds) when the shell validated one. */
  ucanDelegationExpiration?: number;
  timezone?: string;
}

/** Request the shell / gateway sends to `UserOracleDO` to run one turn. */
export interface TurnRequest {
  channel?: {
    /** A provider id (`/^[a-z][a-z0-9_-]{0,31}$/`), e.g. `whatsapp`. */
    provider: string;
    bindingId: string;
    bindingRevision?: number;
    remoteMessageRef: string;
    replyContext?: ChannelReplyContext;
    replyTo?: ChannelReplyReference;
    /** Host-generated direct reply: no agent or tools run for an ambiguous destination. */
    routingClarification?: string;
    /** Files the person sent with this message, as the gateway serves them. */
    attachments?: ChannelAttachment[];
    /**
     * The gateway's delivery notice this turn carries instead of a message
     * from the person (`message` is empty): the model reads it as a note
     * that is not the user's, and nothing shows it as a user message.
     */
    notice?: ChannelFileNotice;
    /**
     * The event (a permission card's answer, an identity check's change) this turn carries instead of a message (`message`
     * is empty): handed to the plugins when the run starts
     * (`OraclePlugin.handleChannelEvent`).
     */
    channelEvent?: ChannelEvent;
    /**
     * The plugin's fixed note for the model, set by the run's first attempt
     * and stored with the run so a restart reads the same: it stands where
     * the person's words would be, hidden like a delivery notice.
     */
    eventNote?: string;
    /**
     * What the gateway can show beyond text on this turn (its `render`
     * object, normalised). Stored with the run, so a resumed run renders
     * the same way.
     */
    render?: RenderCapability;
    /**
     * When the person sent this message according to the provider (epoch
     * ms), already checked by the channel host (`plausibleProviderSentAt`).
     * Stored with the run, so a resumed run reads the same.
     */
    providerSentAt?: number;
    /**
     * The ad the person tapped to reach the chat, as the channel contract
     * checked it (`ChannelEntryPoint`). Stored with the run, so a resumed
     * run reads the same. Handed to plugin code only
     * (`ctx.session.channel.entryPoint`): never to the model, the
     * message's `additional_kwargs`, the oracle room or a log.
     */
    entryPoint?: ChannelEntryPoint;
    /**
     * The option the person tapped, checked against the choices offered in
     * this session: the model reads a note naming it with the message.
     */
    choice?: TappedChoice;
  };
  executionProfile?: TaskExecutionProfile;
  identity: TurnIdentity;
  sessionId: string;
  message: string;
  client: 'portal' | 'matrix' | 'channel';
  /** Matrix room the turn arrived in (Matrix turns) or the user's DM room. */
  roomId?: string;
  /** Thread root when the user replied inside a thread. */
  threadId?: string;
  /** The user's message event this turn answers (Matrix turns): anchors the `work_status` card. */
  eventId?: string;
  /**
   * Matrix turns: whether the room is a direct room or a group room (more
   * than two members) as the gateway's group-chat gate saw it. A group turn's
   * message is prefixed `[DisplayName]: ` and gets the channel-memory tools.
   */
  roomKind?: 'direct' | 'group';
  /** The speaker's display name in the room (Matrix turns). */
  senderDisplayName?: string;
  requestId: string;
  /** Per-request model override (validated against the catalog). */
  model?: string;
  /** JSON-encoded free-form metadata forwarded by the client. */
  metadata?: JsonString;
  /** Files attached to the message (validated `AttachmentDto` shape). */
  attachments?: AttachmentInput[];
  /**
   * What this message does to a run already active on the same session:
   * `interrupt` (default; the running turn is aborted, Node parity) or
   * `enqueue` (it waits its turn). See docs/plans/durable-runs.md.
   */
  multitask?: 'interrupt' | 'enqueue';
  /** The scheduler's run id when this turn executes a scheduled task. */
  taskRunId?: string;
  /**
   * Set by the pre-turn gate (`TurnGateResult.platformModels`): the turn
   * may run on the person's own provider only. Stored with the run, so a
   * queued or resumed attempt keeps it.
   */
  platformModels?: 'deny';
  /**
   * Portal turns: the billing delegation the request carried
   * (`x-ucan-billing-delegation`, validated by the shell), as the JSON of a
   * `BillingDelegation` (`do/billing-delegation.ts`). It belongs to this
   * turn only: it is never written to the person's stored delegation, it is
   * stored with the run (a resumed attempt keeps it) and removed from the
   * run row when the run ends. Plugins read it as
   * `ctx.user.billingDelegation`.
   */
  billingDelegation?: JsonString;
}

/** `GET /debug/context` — the context budget a model gets on this object. */
/**
 * Per-session context counters (`GET /debug/context?session=`): what the
 * guard did across the session's turns plus the thread as stored, so a test
 * or an operator can see pruning and summarization without the logs.
 */
export interface SessionContextStatus {
  id: string;
  /** Every row of the stored transcript (never condensed; what the user sees). */
  threadMessages: number;
  /**
   * The working context: the messages the latest checkpoint carries into
   * the next request — after a summary, one summary message plus the kept
   * tail, however long the transcript is.
   */
  contextMessages: number;
  /** Summary messages in the working context (1 once the history was condensed). */
  contextSummaries: number;
  contextToolMessages: number;
  /** chars/4 estimate of the working context. */
  contextTokens: number;
  /** Requests the guard pruned before sending (soft or hard). */
  prunes: number;
  hardPrunes: number;
  /** Tool results demoted or de-duplicated in total. */
  prunedResults: number;
  overflowRetries: number;
  refusals: number;
  lastEventAt?: string;
}

/**
 * The first-turn user-context prefetch for one room (`UserContextFetcher`):
 * whether it runs here, the room's cache, and the last gather's outcome.
 */
export interface UserContextPrefetchStatus {
  /** `USER_CONTEXT_PREFETCH` is on and `MEMORY_ENGINE_URL` is set. */
  enabled: boolean;
  /** The room asked about: the session's room, else the user's oracle room. */
  room?: string;
  cached: boolean;
  /** Age of the cached answer. */
  ageMs?: number;
  /** A gather for the room is running right now. */
  inFlight: boolean;
  lastOutcome?: 'cached' | 'fresh' | 'timeout' | 'failed' | 'skipped';
  /** Why the last outcome was `failed` or `skipped`. */
  lastReason?: string;
  /** Duration of the last `fresh` gather. */
  lastMs?: number;
  /** Per slot of the last `fresh` gather: `f12/e8/p3/c1` or `missing`. */
  lastSlots?: Record<string, string>;
  /** When the last outcome was recorded (ISO). */
  lastAt?: string;
}

export interface ContextStatus {
  model: string;
  byoProvider?: string;
  window: { tokens: number; origin: string; catalogId?: string };
  budget: {
    summarizeAtTokens: number;
    pruneAtTokens: number;
    resultCapChars: number;
    requestCapTokens: number;
    outputReserveTokens: number;
    keepMessages: number;
    summarizeTriggerMessages?: number;
  };
  results: {
    rows: number;
    sqliteBytes: number;
    r2Rows: number;
    r2Bytes: number;
    tier: 'sqlite+r2' | 'sqlite';
  };
  /** Present when a session was asked for; null when that session is unknown. */
  session?: SessionContextStatus | null;
  /** The user-context prefetch for the session's room (else the user's room). */
  userContext: UserContextPrefetchStatus;
}

/**
 * The `router_update` frame (`router.update` on the SSE stream) that reports
 * a turn's domain context: one entry per domain the turn looked up (the
 * oracle's, then the subject's), with CIDs, status and findings. Other
 * `router_update` frames (a queued run, plugin steps) carry other fields.
 */
export interface DomainContextRouterUpdate {
  sessionId: string;
  requestId: string;
  domainContext: DomainContextProvenance[];
}

/**
 * A run as the shell reports it (`GET /sessions/:id/run`, `GET /runs/active`,
 * `activeRun` on `GET /sessions` rows, `GET /debug/runs`).
 */
export interface RunSummary {
  runId: string;
  sessionId: string;
  requestId: string;
  client: 'portal' | 'matrix' | 'channel';
  status:
    | 'queued'
    | 'running'
    | 'recovering'
    | 'finished'
    | 'aborted'
    | 'interrupted'
    | 'failed';
  /**
   * When the run's row was created (`RunStore.create`), unchanged when a
   * queued run starts: a dequeued run's elapsed time includes its wait.
   */
  startedAt: string;
  updatedAt: string;
  /**
   * Highest frame sequence packed when the row was last written; written
   * when the run ends, so not a live cursor for an active run.
   */
  lastSeq: number;
  messageId?: string;
  /** The reply so far, for a run that ended without a committed reply. */
  partialText?: string;
  /**
   * The browser tool / AG-UI action the run is waiting on, parked because no
   * browser of the session that can run it is connected: opening the chat
   * sends it. Live state of this object only, never persisted; absent when
   * the run waits on nothing.
   */
  waitingFor?: FrontendWaitingFor;
}

/** `GET /debug/runs`: the durable-run configuration, live runs and recent rows. */
export interface RunsStatus {
  config: {
    keepAliveMs: number;
    segmentFlushMs: number;
    segmentBytes: number;
    recoveryAttempts: number;
    recoveryTotalAttempts: number;
    recoveryDelaysMs: readonly number[];
    multitaskDefault: 'interrupt' | 'enqueue';
  };
  live: Array<{
    runId: string;
    sessionId: string;
    status: string;
    attemptInFlight: boolean;
    generation: number;
    lastSeq: number;
    /** Highest frame sequence packed into a segment so far. */
    packedSeq: number;
    subscribers: number;
    nextAttemptAt: number | null;
  }>;
  runs: Array<
    RunSummary & {
      marks: Array<{
        toolCallId: string;
        toolName: string;
        effect: 'read' | 'write';
        startedAt: string;
        doneAt: string | null;
        outcome: string | null;
        attempts: number;
      }>;
      segments: number;
      attempts: number;
      nextAttemptAt: number | null;
      error: string | null;
      taskRunId: string | null;
      /** The turn's budget usage, once the run ended (`TurnUsage`). */
      usage: TurnUsage | null;
    }
  >;
  /** Writes whose outcome is still unknown (tool-execution.ts); never their arguments. */
  claims: Array<{
    fingerprint: string;
    toolName: string;
    runId: string;
    sessionId: string;
    startedAt: string;
    state: 'pending' | 'warned';
  }>;
  /**
   * Tool lanes of the object right now (tool-scheduler.ts): the user-wide
   * `read` / `write` lanes, the per-session `frontend` and `subagent` lanes
   * summed, and each busy per-session lane by key (`sessionLanes`).
   */
  tools: ToolSchedulerSnapshot;
}

/** Non-streaming turn result. */
export interface TurnResult {
  sessionId: string;
  requestId: string;
  /** The model's final text, on every surface (never a chat rendering). */
  text: string;
  /** Chat-surface turns: the Reply Plan (JSON) to deliver part by part. */
  plan?: JsonString;
  /** Id of the final assistant message, when one was produced. */
  messageId?: string;
  /** Tool calls made during the turn (name + summarized status), for logging. */
  toolCalls: Array<{ name: string; status: 'done' | 'error' }>;
  /** The stored reply of a turn that had already finished (a gateway asked again after a reset). */
  replayed?: boolean;
  /**
   * A plugin's `gateTurn` refused the turn before anything of it existed
   * (`text` is empty, nothing was stored or run). A refusal is an outcome,
   * not an error: it never travels as a thrown RPC exception. The gateway
   * posts it as a notice (`src/matrix/refusal-notice.ts`); a task run is
   * skipped with it recorded.
   */
  refused?: TurnRefusal;
}

/** The `TurnResult` of a turn a gate refused. */
export function refusedTurnResult(
  req: Pick<TurnRequest, 'sessionId' | 'requestId'>,
  refused: TurnRefusal,
): TurnResult {
  return {
    sessionId: req.sessionId,
    requestId: req.requestId,
    text: '',
    toolCalls: [],
    refused,
  };
}

/**
 * Prefix of the error a user object raises when a gateway asks again about a
 * room message whose turn the object itself lost mid-run (see
 * `src/do/matrix-turn-ledger.ts`): not re-run, the user is told to retry.
 */
export const TURN_INTERRUPTED_MARKER =
  'turn interrupted by a runtime reset before it finished; not re-run';

export function isInterruptedTurnError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes(TURN_INTERRUPTED_MARKER);
}

/** Row shape served by `GET /sessions`. */
export interface SessionSummary {
  sessionId: string;
  title?: string;
  createdAt: string;
  lastUpdatedAt: string;
  roomId?: string;
  /**
   * The run the session is busy with (queued / running / recovering), as
   * `GET /runs/active` reports it: without `partialText`. Absent, never
   * null, when the session has none.
   */
  activeRun?: RunSummary;
}

/** `search_memory_engine`'s raw upstream schema + whether it converts to Zod. */
export interface MemorySchemaSnapshot {
  tool: string;
  toolCount: number;
  rawSchema: string;
  convertible: boolean;
  capturedAt: string;
}

/** `GET /debug/memory-schema` payload. */
export type MemorySchemaDebug = MemorySchemaSnapshot | { error: string };

/** `GET /debug/storage`: the user object's working-copy and owner-store state. */
export interface StorageStatus {
  /**
   * Raw upstream schema of the memory engine's `search_memory_engine` tool
   * as this isolate last received it, plus whether it converts to Zod —
   * evidence for "did the model see the enum" questions. Present only after
   * a memory turn ran in this isolate.
   */
  memorySchemaDump?: MemorySchemaSnapshot | null;
  /** Random per in-memory instance; changes whenever the platform unloaded and re-created the object. */
  instanceId: string;
  /** Milliseconds since this instance was constructed. */
  instanceUptimeMs: number;
  fileBytes: number;
  pages: number;
  ownerEtag?: string;
  lastFlushAt?: number;
  /** When the dirty copy is due to be uploaded (absent when clean). */
  nextFlushAt?: number;
  dirty: boolean;
  flushInFlight: boolean;
  /** VFS write generation now vs. at the last successful upload. */
  writeGeneration?: number;
  uploadedGeneration?: number;
  lastChecksum?: string;
  flushFailures: number;
  /** Set while the owner copy waits for a delegation instead of retrying (reason, since). */
  flushWaitsForDelegation: { reason: string; since: number } | null;
  lastVacuumAt?: number;
  /** True once the user's legacy Matrix copy has been removed or found absent. */
  legacyCleared?: boolean;
  /** Background session-history indexing runs in progress (keeps the object resident). */
  indexingInFlight?: number;
  /** Turns currently running in this object (streaming or not). */
  activeTurns?: number;
  /** Live JavaScript timers (debug routes only) — any keeps the object resident. */
  pendingTimers?: number;
  lastAccessAt?: number;
  alarmAt: number | null;
  pageCount?: number;
  freelistCount?: number;
  /** SQLite's own page cache (`PRAGMA cache_size`; negative = KiB). */
  sqliteCacheSize?: number;
  /** The R2 page tier of this object's working copy (see sqlite/page-tier.ts). */
  tier?: TierStatus & { lastPassAt?: number };
  /** The DO VFS clean-chunk cache and its storage counters (isolate lifetime). */
  chunkCache?: {
    budgetBytes: number;
    capacityChunks: number;
    cachedBytes: number;
    hits: number;
    misses: number;
    storageReads: number;
    rowsRead: number;
    storageWrites: number;
    rowsWritten: number;
  };
}

/**
 * RPC surface of `UserOracleDO` (methods callable on the stub). HTTP-shaped
 * calls (streaming turns) go through `fetch()` instead so the SSE body can be
 * piped straight to the client.
 */
export interface UserOracleObject extends Rpc.DurableObjectBranded {
  readActionInteractionTask(
    identity: TurnIdentity,
    sessionId: string,
    taskId: string,
  ): Promise<InteractionOutcome<string>>;
  checkDispatch(
    identity: TurnIdentity,
    input: CheckDispatch,
  ): Promise<InteractionOutcome<string>>;
  checkClaimDispatch(
    identity: TurnIdentity,
    input: CheckClaimDispatch,
  ): Promise<InteractionOutcome<string>>;
  actionInteraction(
    identity: TurnIdentity,
    command: InteractionCommand,
  ): Promise<InteractionOutcome<string>>;
  readActionInteraction(
    identity: TurnIdentity,
    sessionId: string,
    id?: string,
    references?: boolean,
  ): Promise<InteractionOutcome<string>>;
  recordHubActionOutcome(outcome: ActionOutcomeV1): Promise<void>;
  /**
   * Run a plugin's `handleOwnerCallback` in this owner's object (a plugin
   * route forwards a reply only this object can check, such as a verifier's
   * encrypted answer). 404 when no loaded plugin of that name handles one.
   * Does not count as the owner's access.
   */
  ownerCallback(
    ownerDid: string,
    plugin: string,
    call: { key: string; body: string },
  ): Promise<{
    status: 200 | 400 | 404 | 410 | 503;
    body?: Record<string, string>;
  }>;
  topicDeliverable(
    identity: TurnIdentity,
    operationId: string,
    command: TopicDeliverableCommand,
  ): Promise<TopicDeliverableResult>;
  channelControl(
    identity: TurnIdentity,
    input: ChannelControlInput,
    requestHash: string,
  ): Promise<ChannelControlOutcome>;
  channelTurn(
    identity: TurnIdentity,
    input: ChannelTurnInput,
    requestHash: string,
  ): Promise<ChannelTurnOutcome>;
  /**
   * A poll of a channel request whose run exists, answered by a warm
   * object; `null` = admit it through `channelTurn` (after the binding
   * check).
   */
  channelPoll(
    identity: TurnIdentity,
    input: ChannelTurnInput,
    requestHash: string,
  ): Promise<ChannelTurnOutcome | null>;
  /** One page of a web binding's conversations, as JSON text (`POST /channels/history`). */
  channelHistory(
    identity: TurnIdentity,
    input: ChannelHistoryInput,
  ): Promise<ChannelHistoryOutcome>;
  /**
   * One file or document of a web binding's history (`POST /channels/media`,
   * `channels/media.ts`): a file as a plaintext byte stream, a document as
   * JSON text. One read per object at a time (`429 busy` otherwise).
   */
  channelMedia(
    identity: TurnIdentity,
    input: ChannelMediaInput,
  ): Promise<ChannelMediaOutcome>;
  /** Run a turn and return the final text (used by the Matrix gateway). */
  runTurn(req: TurnRequest): Promise<TurnResult>;
  /**
   * Compact a batch of group-room messages (JSON `ObservedMessage[]`) into
   * one channel-memory summary with the platform model, for the gateway's
   * per-room memory (`src/matrix/group-chat.ts`). `null` when the model
   * answered nothing — the gateway keeps the batch buffered.
   */
  summarizeGroupMessages(messages: JsonString): Promise<string | null>;
  createSession(
    identity: TurnIdentity,
    opts?: { roomId?: string; sessionId?: string },
  ): Promise<SessionSummary>;
  listSessions(
    identity: TurnIdentity,
    opts?: { limit?: number; offset?: number },
  ): Promise<{ sessions: SessionSummary[]; total: number }>;
  deleteSession(identity: TurnIdentity, sessionId: string): Promise<boolean>;
  actionProposal(
    identity: TurnIdentity,
    id: string,
    command?:
      | ProposalCommand
      | { kind: 'topic-reconcile'; input: TopicReceiptReferences },
  ): Promise<JsonString | null>;
  beginTopicStep(
    identity: TurnIdentity,
    id: string,
    input: BeginTopicStep,
  ): Promise<JsonString | null>;
  /** `GET /artifacts/:id` — the owner's canonical copy, or null. */
  artifact(
    identity: TurnIdentity,
    artifactId: string,
  ): Promise<OwnedArtifact | null>;
  /** `DELETE /artifacts/:id` — false when there is no such artefact. */
  revokeArtifact(identity: TurnIdentity, artifactId: string): Promise<boolean>;
  /** JSON-encoded `MessageDto[]` for `GET /messages/:sessionId`. */
  listMessages(identity: TurnIdentity, sessionId: string): Promise<JsonString>;
  /**
   * `GET /sessions/:id/messages` — one turn-aligned page of the transcript
   * (docs/plans/transcript-paging.md); the JSON of a `TranscriptPage`, or
   * the 400 to answer with when the cursor names no row.
   */
  listMessagesPage(
    identity: TurnIdentity,
    sessionId: string,
    options: TranscriptPageOptions,
  ): Promise<
    { ok: true; json: JsonString } | { ok: false; status: 400; message: string }
  >;
  /**
   * Anonymous feedback (src/feedback/): validate the target message in this
   * user's database and reserve its idempotency marker. Never sees the text.
   */
  reserveMessageFeedback(
    identity: TurnIdentity,
    target: FeedbackTarget,
  ): Promise<FeedbackReservation>;
  /** Record the delivery, keep the earlier submission's, or release the reservation. */
  settleMessageFeedback(
    identity: TurnIdentity,
    target: FeedbackTarget,
    outcome: FeedbackSettlement,
  ): Promise<void>;
  /**
   * Stop the session's current message. With `identity` (the HTTP route)
   * the object boots first and the answer waits until the stopped runs
   * have ended (at most the supersede grace).
   */
  abortTurn(sessionId: string, identity?: TurnIdentity): Promise<boolean>;
  /** The session's active (queued/running/recovering) run, if any. */
  sessionRun(
    identity: TurnIdentity,
    sessionId: string,
  ): Promise<RunSummary | null>;
  /**
   * `GET /runs/active` — every active run of the chats `GET /sessions`
   * lists (same main-room rule, task runs excluded), oldest first, without
   * `partialText`.
   */
  activeRuns(identity: TurnIdentity): Promise<RunSummary[]>;
  /** Diagnostics: recent runs with their tool marks and live state. */
  runsStatus(): Promise<RunsStatus>;
  /** `GET /debug/context` — the context budget a model gets on this object. */
  contextStatus(
    identity: TurnIdentity,
    model?: string,
    byoProvider?: string,
    sessionId?: string,
  ): Promise<ContextStatus>;
  /** Adopt a freshly deposited delegation for header-less turns (no boot). */
  setDelegation(
    userDid: string,
    raw: string,
    expiration?: number,
  ): Promise<void>;
  /** Forget the cached delegation at once (revocation). */
  clearDelegation(userDid: string): Promise<void>;
  /**
   * Close the Matrix `work_status` card of a turn once its reply has been
   * posted (or the turn ended without one). No-op for unregistered turns.
   */
  finishWorkStatus(
    requestId: string,
    phase: 'done' | 'superseded',
  ): Promise<void>;
  /** Operator probe: what header-less turns would mint from. */
  delegationStatus(userDid: string): Promise<{
    present: boolean;
    expiration?: number;
    source: 'memory' | 'storage' | 'none';
  }>;
  /** Force an owner-copy export now (tests / admin). */
  flushToOwnerStore(): Promise<{
    uploaded: boolean;
    bytes: number;
    etag?: string;
    /** Why nothing was sent: no write since the last upload, or same bytes. */
    skipped?: 'unchanged-generation' | 'unchanged-checksum';
    /** The upload went to legacy Matrix media after repeated VFS failures. */
    fallback?: 'matrix';
  }>;
  /**
   * Drop the working copy (pages + caches) so the next access re-imports from
   * the owner store. Simulates eviction/loss of the DO cache in tests and is
   * the "user deleted their file upstream" path. `userDid` is the caller the
   * shell authenticated, so an object that never booted boots for it.
   */
  resetWorkingCopy(
    identity?: TurnIdentity,
  ): Promise<{ reloadedFromOwnerStore: boolean }>;
  /** Run one R2 page-tier eviction pass now (debug routes; `force` ignores recency). */
  tierFlush(opts?: {
    force?: boolean;
    maxSegments?: number;
  }): Promise<TierFlushResult>;
  /** Raw upstream schema of the memory search tool as fetched right now. */
  debugMemorySchema(userDid: string): Promise<MemorySchemaDebug>;
  /** Forcibly reset the object like a platform host drain (debug routes only). The call itself rejects. */
  debugAbortObject(): Promise<void>;
  /** Forget when the last re-authorise prompt was posted (debug routes only). */
  debugResetReauthThrottle(): Promise<void>;
  /** Raw session row for `GET /debug/sessions/:id` (null when unknown). */
  debugSession(
    userDid: string,
    sessionId: string,
  ): Promise<Record<string, unknown> | null>;
  /** Diagnostics: file size, page count, owner-store state, cache counters. */
  storageStatus(): Promise<StorageStatus>;
  /** Realtime (socket.io) channel: attached sockets and pending browser calls. */
  realtimeStatus(): Promise<RealtimeStatus>;
  /**
   * Diagnostics: the object's current alarm and the user's task records — the
   * pair that answers "is this task going to fire, and when?".
   */
  /** Task records, open runs and the alarm; boots the object when cold (`userDid` = the caller). */
  tasksStatus(userDid?: string): Promise<{
    now: number;
    alarm: number | null;
    schedulerActive: boolean;
    tasks: Array<{
      id: string;
      title: string;
      status: string;
      nextRunAt: string | null;
      lastResult: { ok: boolean; summary: string; at: string } | null;
      consecutiveFailures: number;
      deliveryRoomId: string | null;
    }>;
    /** Runs no incarnation has finished: what an alarm will re-deliver or close. */
    openRuns: Array<{
      runId: string;
      taskId: string;
      startedAt: string;
      state: 'running' | 'delivering';
      attempts: number;
      retryAt: number | null;
    }>;
  }>;
}

/** A private room the bot creates and owns (dedicated `[Task]` rooms). */
export interface CreateRoomOptions {
  name: string;
  topic?: string;
  /** Matrix ids to invite (the user, typically). */
  invite: string[];
  /** The user this room belongs to: replies in it route to their object. */
  userDid: string;
}

/**
 * Deadline for one gateway media event lookup (`eventMediaInfo`; the
 * gateway's default applies when omitted). Only the timeout crosses the RPC:
 * an `AbortSignal` cannot.
 */
export interface MediaDownloadDeadline {
  timeoutMs?: number;
}

/**
 * RPC surface of `MatrixGatewayDO`. User objects call it for anything that
 * needs the bot identity (sending, media, room lookups); the shell calls
 * `ensureStarted()` on boot/health so the sync loop is running. The
 * lifecycle, send and state members are the bot SDK's (`MatrixBotDO`); the
 * rest is the oracle's.
 */
export interface MatrixGatewayObject extends Rpc.DurableObjectBranded {
  /**
   * Where the media of event `eventId` in `roomId` lives, as small JSON: the
   * gateway fetches and decrypts the EVENT (only it holds the room keys),
   * never the media. The caller downloads `mxc` from the homeserver itself
   * (`openHomeserverMedia`, with the plugin device's token) and decrypts it
   * with `file` (`createAttachmentDecryptor`), so no media byte crosses the
   * shared gateway object. Bounded by `opts.timeoutMs` (default the media
   * download deadline). Null when the event is unknown, redacted or carries
   * no media.
   */
  eventMediaInfo(
    roomId: string,
    eventId: string,
    opts?: MediaDownloadDeadline,
  ): Promise<EventMediaInfo | null>;
  /** Forcibly reset the gateway object like a platform host drain (debug routes only). The call itself rejects. */
  debugAbortObject(): Promise<void>;
  /** Stop the bot (operator/debug; `ensureStarted`/cron brings it back). */
  stop(): Promise<void>;
  /** Idempotent — starts the bot + keep-alive alarm if not running. */
  ensureStarted(): Promise<{
    started: boolean;
    userId: string;
    deviceId: string;
  }>;
  /**
   * Stop the bot and start it again from its persisted state — the same
   * device, the same keys. Operators after a bad state; the matrix tests.
   */
  restart(): Promise<{ started: boolean; userId: string; deviceId: string }>;
  /**
   * Log the bot in as a NEW device (one-time-key conflict recovery) and retire
   * the old one; resolves once the new device serves.
   */
  rotateDevice(
    reason?: string,
  ): Promise<{ started: boolean; userId: string; deviceId: string }>;
  /** Durable outbox rows (no bodies), oldest first. */
  listOutbox(): Promise<OutboxRow[]>;
  /**
   * Credentials of the oracle's second, crypto-less device for plugins that
   * run their own Matrix client (editor, flows) and for the user objects'
   * own media transfers (channel file uploads, Matrix media downloads).
   * Logged in once with the account password, kept in the gateway's
   * storage; concurrent first calls share one login. A caller whose
   * request the homeserver answered 401 passes the token it used as
   * `rejected`: when that is still the cached token, the cache is dropped and
   * the stored token re-validated (`whoami`), else the device is logged in
   * again with the same device id — once, for every caller waiting.
   */
  botCredentials(opts?: { rejected?: string }): Promise<BotCredentials>;
  status(): Promise<GatewayStatus>;
  /** Send a text message (encrypted when the room is). Returns the event id. */
  sendText(
    roomId: string,
    body: string,
    opts?: {
      threadId?: string;
      formattedBody?: string;
      /**
       * `interactive` (default: markers, replies, notices) is dispatched
       * ahead of `background` (HTTP-turn room replays).
       */
      priority?: 'interactive' | 'background';
      /**
       * Persist in the gateway's outbox until acknowledged and re-issue
       * after a restart (default true). `false` for the session marker,
       * whose event id the caller consumes synchronously.
       */
      durable?: boolean;
      /** Caller-pinned transaction id (idempotent retries across restarts). */
      txnId?: string;
    },
  ): Promise<string>;
  /**
   * Send an arbitrary timeline event (`content` JSON-encoded). Returns the
   * event id. `txnId` pins the transaction id, as for `sendText`: the
   * homeserver deduplicates by it per device, so a send retried after a lost
   * response returns the original event instead of posting a second one.
   * `priority: 'background'` (channel text mirrors, channel file events)
   * goes through the gateway's small background lane, so such sends never
   * hold more than a few of the send path's places ahead of a reply
   * (`interactive`, the default). Content carrying an attachment key
   * (`file.key`) is refused for a room the gateway does not see as
   * end-to-end encrypted.
   */
  sendEvent(
    roomId: string,
    type: string,
    content: JsonString,
    opts?: { txnId?: string; priority?: 'interactive' | 'background' },
  ): Promise<string>;
  /** Resolve the canonical user↔oracle room for a user DID (alias lookup, cached). */
  resolveUserRoom(
    userDid: string,
  ): Promise<{ roomId: string; alias: string } | null>;
  /** Create a private bot-owned room (dedicated `[Task]` rooms) and invite users. */
  createDedicatedRoom(opts: CreateRoomOptions): Promise<{ roomId: string }>;
  /**
   * Upload a user's SQLite snapshot as room media (`m.ixo.media_upload` +
   * `m.ixo.media_state[storageKey]`), encrypting when the room is E2EE.
   * Returns the new event id. Wire-compatible with the Node runtime so
   * existing users migrate transparently.
   */
  uploadUserSnapshotStream(
    userDid: string,
    storageKey: string,
    /** The gzipped file; encrypted chunk by chunk in an E2EE room, never buffered. */
    body: ReadableStream<Uint8Array>,
    filename: string,
    /** Exact byte length of `body` (the homeserver needs a Content-Length). */
    size: number,
  ): Promise<{ eventId: string }>;
  /**
   * The latest snapshot for `storageKey` as a stream, as stored (see
   * `MediaStream`), or null when none exists.
   */
  downloadUserSnapshotStream(
    userDid: string,
    storageKey: string,
  ): Promise<SnapshotStream | null>;
  /**
   * Whether the room key of the user's latest snapshot for `storageKey` is
   * PROVABLY gone from the oracle account's key backup. The gateway asks the
   * homeserver afresh on every call and waits for nothing; every failure and
   * every doubt is `not-confirmed`. Plain data, so the answer survives the
   * RPC call (a thrown error would arrive as a bare `Error`).
   */
  checkUserSnapshotKey(
    userDid: string,
    storageKey: string,
  ): Promise<LegacySnapshotKeyCheck>;
  /** Read a room state event's content, JSON-encoded (state is never E2EE). Null when absent. */
  getRoomStateEvent(
    roomId: string,
    type: string,
    stateKey?: string,
  ): Promise<JsonString | null>;
  /** Write a room state event (`content` JSON-encoded). Returns the event id. */
  sendStateEvent(
    roomId: string,
    type: string,
    content: JsonString,
    stateKey?: string,
  ): Promise<string>;
  /** Full room state as a JSON-encoded array of `{ type, state_key, content, sender, event_id }`. */
  getRoomState(roomId: string): Promise<JsonString>;
  getTopicRoomState(roomId: string): Promise<JsonString>;
  getTopicEvent(
    roomId: string,
    eventId: string,
    opts?: { deadlineAt?: number },
  ): Promise<JsonString | null>;
  getTopicHistory(
    roomId: string,
    root: string,
    opts?: { deadlineAt?: number; sender?: string },
  ): Promise<JsonString>;
  /** One timeline event (decrypted when E2EE) as JSON `{ event_id, type, content, sender, origin_server_ts }`, or null. */
  getEvent(roomId: string, eventId: string): Promise<JsonString | null>;
  /**
   * Group rooms (`src/matrix/group-chat.ts`): whether a room is direct or a
   * group room, and the room's channel memory — what the user object's
   * `matrix-group-chats` tools read and write. Payloads are JSON strings.
   */
  groupChatRoomInfo(roomId: string): Promise<GroupRoomInfo>;
  /** `{ chunks, pinnedFacts, members }` — the newest `limit` summary chunks (1..30, default 10). */
  channelMemoryRecall(roomId: string, limit?: number): Promise<JsonString>;
  /** Matching summary chunks for the keywords. */
  channelMemorySearch(
    roomId: string,
    query: string,
    limit?: number,
  ): Promise<JsonString>;
  /** The pinned fact as stored. */
  channelMemoryPin(
    roomId: string,
    fact: string,
    pinnedByDid: string,
    sourceEventId?: string,
  ): Promise<JsonString>;
  channelMemoryUnpin(roomId: string, factId: string): Promise<boolean>;
  /**
   * The oracle's P-256 secrets key, JSON-encoded private JWK. Read from the
   * oracle's Matrix *account* room (`MATRIX_ACCOUNT_ROOM_ID`) — the published
   * `ixo.room.encryption_key.index` state names the timeline event carrying
   * the PIN-encrypted private key, decrypted here with `MATRIX_VALUE_PIN`.
   * Null when the key is not provisioned or the env vars are unset. User
   * objects fetch it once at boot and seat it into their secrets service.
   */
  getOracleSecretsKey(): Promise<JsonString | null>;
  /**
   * The oracle's Ed25519 UCAN signing mnemonic, read the way the Node
   * runtime stores it: the account room's `ixo.room.state.secure` /
   * `encrypted_mnemonic_ed_signing` state event, whose `encrypted_mnemonic`
   * is AES-256-CBC encrypted with `MATRIX_VALUE_PIN`. Read-only (the Node
   * runtime provisions it). Null when the env vars are unset, the event is
   * missing or the PIN does not decrypt it — each logged, never thrown.
   * User objects call this at boot when `ORACLE_SIGNING_MNEMONIC` is unset.
   */
  getOracleSigningMnemonic(): Promise<string | null>;
}

export interface BotCredentials {
  baseUrl: string;
  userId: string;
  accessToken: string;
  deviceId: string;
}

export interface OutboxRow {
  txnId: string;
  roomId: string;
  kind: 'text' | 'notice';
  threadId?: string;
  bodyChars: number;
  htmlChars: number;
  attempts: number;
  enqueuedAt: number;
}

/**
 * Media handed across the Durable Object boundary as a stream, as stored on
 * the homeserver: `file` is present when the event carried an encrypted
 * attachment — pipe `stream` through the SDK's `createAttachmentDecryptor`
 * with it; without `file` the stream is the plain upload. `size` is the
 * sender's `info.size` when it set one.
 */
export interface MediaStream {
  stream: ReadableStream<Uint8Array>;
  file?: EncryptedFileInfo;
  size?: number;
  mimetype?: string;
  filename?: string;
}

/**
 * Where a media event's file lives (`MatrixGatewayObject.eventMediaInfo`):
 * its `mxc://` URI and, for an encrypted attachment, the `EncryptedFile`
 * fields to decrypt it with. `size` is the sender's `info.size` when set.
 */
export interface EventMediaInfo {
  mxc: string;
  file?: EncryptedFileInfo;
  mimetype?: string;
  filename?: string;
  size?: number;
}

/**
 * What the gateway found when asked whether a user's legacy snapshot can
 * still be decrypted (`MatrixGatewayObject.checkUserSnapshotKey`). Only
 * `key-missing-from-backup` means "no retry will ever read this copy with
 * the keys the oracle account holds"; `not-confirmed` means nothing.
 */
export type LegacySnapshotKeyCheck =
  /** The user has no room, or the room has no snapshot pointer. */
  | { status: 'no-snapshot' }
  /** The snapshot event is readable (plain, or the key is held). */
  | { status: 'decryptable'; roomId: string; eventId: string }
  | {
      status: 'key-missing-from-backup';
      /** The `m.ixo.media_state` content exactly as the room holds it (JSON). */
      pointer: JsonString;
      evidence: HistoricalKeyMissingEvidence;
    }
  | { status: 'not-confirmed'; reason: string; detail?: string };

/** `MediaStream` of a user's snapshot, plus the media event that carries it. */
export interface SnapshotStream extends MediaStream {
  eventId: string;
}

export interface GroupRoomInfo {
  isDirect: boolean;
  memberCount: number;
  joinedMemberIds: string[];
  /** Whether this deployment runs the group-chat lane (`MATRIX_GROUP_ROOMS=gate`); the channel-memory tools exist only then. */
  groupLane: boolean;
}

/** `MatrixBotDO.status()` plus the gateway's own turn bookkeeping. */
export interface GatewayStatus extends BotStatus {
  turns: { inFlight: number; waiting: number };
  /** Channel memory of group rooms: messages awaiting compaction, summary chunks, pinned facts. */
  groupChat: { buffered: number; chunks: number; facts: number };
  /** Debounce buffers waiting to become turns. */
  ingestPending: number;
  /** Room messages whose turn has not ended yet (durable; replayed after a reset). */
  inbox: number;
}

/** Derive the durable-object name for a user's object. */
export function userObjectName(userDid: string, oracleDid: string): string {
  return `${oracleDid}::${userDid}`;
}

/** Storage key for a user's checkpoint snapshot — identical to the Node runtime. */
export async function checkpointStorageKey(
  userDid: string,
  oracleDid: string,
): Promise<string> {
  const data = new TextEncoder().encode(`checkpoint_${userDid}_${oracleDid}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 17);
}

/** `did:ixo:ixo1abc` → `did-ixo-ixo1abc` (room-alias form, same as the Node runtime). */
export function didToAliasPart(did: string): string {
  return did.replace(/:/g, '-');
}

/** Canonical user↔oracle room alias local part: `<user>_<oracle>`. */
export function userOracleRoomAlias(
  userDid: string,
  oracleDid: string,
  serverName: string,
): string {
  return `#${didToAliasPart(userDid)}_${didToAliasPart(oracleDid)}:${serverName}`;
}

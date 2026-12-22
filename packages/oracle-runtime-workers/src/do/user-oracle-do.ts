import { readTaskCard } from '../plugins/tasks/tasks-tools';
import {
  ActionInteractionError,
  type CheckClaimDispatch,
  type CheckDispatch,
} from '@ixo/action-interactions';
import {
  ActionInteractionStore,
  interactionOutcome,
  type InteractionCommand,
} from '../action-interactions/store';
import {
  CHANNEL_DELIVERY_NOTICE_KWARG,
  channelDeliveryNote,
  channelChoiceNote,
  channelReplyNote,
  CHANNEL_CHOICE_NOTE_KWARG,
  CHANNEL_PROVIDER_SENT_AT_KWARG,
  CHANNEL_REPLY_NOTE_KWARG,
  CHANNEL_REQUEST_ID_KWARG,
  isDeliveryNoticeMessage,
} from '../channels/replies';
import { channelRoutingConfig } from '../channels/routing';
import { digestTopicProposalEffect } from '../action-proposals/topic-store';
import {
  chainIdsFromConfig,
  chainIdConfigSchema,
} from '../plugins/ixo-transaction/chain-ids';
import { TopicProposalStore } from '../action-proposals/topic-store';
import {
  prepareTopicSubject,
  type TopicCandidate,
} from '../action-proposals/topic-prepare';
import {
  assertTopicDependencies,
  reconcileTopicReferences,
  type TopicVerificationContext,
} from '../action-proposals/topic-verify';
import { topicExpectedEffect } from '../action-proposals/topic-effects';
import {
  topicActionOutcome,
  type ActionProposalWire,
  type TopicActionProposal,
  type TopicProposalSubject,
  type BeginTopicStep,
  type TopicReceiptReferences,
} from '@ixo/ixo-transaction/topic-proposals';
import type {
  ChannelControlInput,
  ChannelControlOutcome,
  ChannelHistoryInput,
  ChannelHistoryOutcome,
  ChannelTurnResponse,
} from '../channels/contract';
import { readChannelHistory } from '../channels/history';
import {
  ChannelMediaSlot,
  serveChannelMedia,
  type ChannelMediaInput,
  type ChannelMediaOutcome,
} from '../channels/media';
import { refreshActionProposal } from '../action-proposals/reconcile';
import { assertActionProposalPolicy } from '../action-proposals/policy';
import { TopicReadUnavailable } from '../action-proposals/topic-errors';
import { actionOutcome } from '@ixo/ixo-transaction/action-proposals';
import {
  ActionProposalConflict,
  ActionProposalStore,
  receiptChannel,
  type ProposalCommand,
} from '../action-proposals/store';
import type {
  ActionProposal,
  ActionProposalSubject,
} from '@ixo/ixo-transaction/action-proposals';
import { ChannelTurns } from '../channels/turns';
import {
  HubActionClient,
  type HubOperationStatus,
  type HubReviewStatus,
} from '../hub-actions/client';
import { chainTxOperation, prepareHubAction } from '../hub-actions/request';
import {
  bankReceiptSummary,
  chainTxAmountsInBaseUnits,
  chainTxNeedsTokenList,
} from '../hub-actions/transfer';
import {
  HUB_CHECK_AFTER_EXPIRY_MS,
  HubActionRefused,
  HubActionStore,
  TERMINAL_HUB_STATUSES,
} from '../hub-actions/store';
import {
  canonicalJson,
  type ActionCapabilitiesV1,
  type HubActionOptionsV2,
  type HubActionOptionsV3,
  v1Receipt,
  type ActionOperationV1,
  type ActionOutcomeV1,
} from '@ixo/action-protocol';
import {
  assertActiveChannelBinding,
  assertChannelAttemptAllowed,
} from '../channels/auth';
import {
  CHANNEL_DELEGATION_MIN_REMAINING_SECONDS,
  ChannelError,
  channelErrorOutcome,
  channelRequestHash,
  channelOrigin,
  channelTurnRefusedError,
  delegationRequiredError,
  requireChannelDelegation,
  StaleSessionError,
  type ChannelTurnInput,
  type ChannelTurnOutcome,
} from '../channels/contract';
import { classifyChannelFailure } from '../channels/failures';
/* eslint-disable no-console -- console IS the logger on Workers (Logs/observability). */
/**
 * `UserOracleDO` — one Durable Object per (user DID, oracle).
 *
 * Owns, for exactly one user:
 *   - the SQLite **working copy** (LangGraph checkpoints, transcript,
 *     sessions) as 4 KB pages in this object's storage, opened through
 *     wa-sqlite — bounded by DO storage (10 GB), not isolate memory;
 *   - the **owner copy** sync: on first access the file is imported from the
 *     user's `OwnerStore` (their Matrix room today, their IXO VFS when
 *     `OWNER_STORE=vfs`); after every turn a debounced alarm exports it back.
 *     The object is a cache — the user's file is the truth;
 *   - the **agent turn** itself: `createMainAgent` from the runtime core with
 *     this user's checkpointer, streamed as SSE straight from the object.
 *
 * A Durable Object is single-threaded, which replaces the Node runtime's
 * per-user ref-counting, busy timeouts and cron locks outright.
 */
import {
  TopicOperationId,
  TopicDeliverableRequestSchema,
  type TopicDeliverableCommand,
  type TopicDeliverableResult,
} from '../tasks/topic-deliverables';
import { DurableObject } from 'cloudflare:workers';
import {
  AIMessage,
  HumanMessage,
  isBaseMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import {
  ATTACHMENT_PLACEHOLDER_PREFIX,
  classifyAttachment,
  createAttachmentViewSurface,
  findPersistedAttachmentMeta,
  IngestTextLru,
  isAttachmentViewMessage,
  loadAttachmentBytes,
  parseAttachmentInputs,
  prepareAttachments,
  resizeForModel,
  sanitizeAttachmentFilename,
  ChannelAttachmentLinkStore,
  roomCopyMediaInfo,
  type AttachmentViewSurface,
  type AttachmentInput,
  type MatrixMediaSource,
  type ViewAttachmentDeps,
  type SandboxUploadConfig,
  DOWNLOAD_TIMEOUT_MS,
  MAX_FILE_SIZE,
  readBytesCapped,
  AttachmentTextCacheStore,
} from '../attachments';
import {
  AttachmentTooLargeError,
  boundedSignal,
  HomeserverUnauthorizedError,
  openHomeserverMedia,
  untilAborted,
} from '../attachments/download';
// Not in the attachments index: it loads the bot SDK, which only workerd runs.
import {
  CHANNEL_MEDIA_SEND_TIMEOUT_MS,
  CHANNEL_MEDIA_TEXT_WAIT_MS,
  CHANNEL_MEDIA_TURN_TIMEOUT_MS,
  channelFilesToKeep,
  channelMediaTxnId,
  startChannelFileUploads,
  type ChannelFileUpload,
  type ThreadFileCopy,
} from '../attachments/room-media';
import {
  channelGatewayOrigins,
  channelThreadFiles,
  channelTurnLinks,
  prepareTurnAttachments,
  turnAttachmentInputs,
  turnChannelMediaSource,
} from './turn-attachments';
import type { RuntimeCore } from '../core';
import {
  createLlmAdapter,
  getDefaultModelId,
  getModelCapabilities,
  isAllowedModel,
  langsmithEnvFromWorkerEnv,
  llmEnvFromWorkerEnv,
  resolveLangsmithTracing,
  streamLivenessFromEnv,
  type LangsmithTracingDecision,
  type OpenRouterLlmAdapter,
  DEFAULT_MODEL_ID,
} from '../core/llm';
import { invokeBounded } from '../core/bounded-call';
import {
  followUpPrompt,
  followUpTurns,
  openingPrompt,
  readNextPrompt,
  type NextPromptAnswer,
} from '../core/next-prompt';
import {
  buildContextBlock,
  formatDateContext,
  renderTurnTimeNote,
} from '../core/prompt-composer';
import {
  TurnTracer,
  tracesConfigFromEnv,
  turnTracesUsersFromEnv,
} from '../traces';
import { isTracedUser } from '../core/traced-users';
import type { RegisteredManifest } from '../core/registries';
import {
  TURN_GUIDE_NOTE_KWARG,
  USAGE_CARRIED_KWARG,
} from '../core/operating-guides';
import { TURN_TIME_NOTE_KWARG, withTurnTimeNote } from '../core/turn-time-note';
import {
  capabilityRouterMode,
  preloadThreshold,
  createCapabilityRouter,
  shadowAgreement,
  type CapabilityRouter,
} from '../core/capability-router';
import { createMainAgent } from '../core/main-agent';
import {
  REQUEST_ADMISSION_TIMEOUT_MS_DEFAULT,
  admitRequest,
  admissionMetadata,
} from '../core/request-admission';
import {
  routeChannelEvent,
  type ChannelEventDecision,
} from '../core/channel-events';
import type {
  RequestAdmissionResult,
  RequestDisposition,
} from '../plugin-api/request-admission';
import type { ChannelFailureInfo } from '../plugin-api/oracle-plugin';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { AmbientServices, LlmAdapter } from '../core/runtime-context';
import { chatGptBackendFromEnv } from '../llm/byo-client';
import { createByoLlmAdapter } from '../llm/byo-adapter';
import { isByoModelId } from '../llm/byo-catalog';
import { handleByoRequest } from '../llm/byo-routes';
import {
  WorkersByoService,
  type ByoStateStore,
  type ByoTurnState,
} from '../llm/byo-service';
import { buildByoFallbackNotice } from '../llm/provider-error';
import { parseJwk } from '../secrets/jwe';
import { WorkersSecretsService } from '../secrets/secrets-service';
import { createSecretsAdapter } from './secrets-adapter';
import {
  EDITOR_PLUGIN_NAME,
  editorContextActive,
  metadataBuildState,
  metadataGraphInput,
  parseTurnMetadata,
  priorMetadataState,
} from './turn-metadata';
import {
  frontendParkTimeoutMs,
  RealtimeEndpoint,
  type RealtimeStatus,
} from '../realtime/realtime-endpoint';
import {
  authConfigFromEnv,
  authenticate,
  BILLING_DELEGATION_INVALID,
} from '../shell/auth';
import {
  compactStep,
  finishCompaction,
  type CompactCursors,
} from '../sqlite/blob-compactor';
import {
  cachePagesForBytes,
  parseByteSize,
  parseChunkCacheBytes,
} from '../sqlite/cache-config';
import { DoSqliteDatabase, type DoSqliteOpenOptions } from '../sqlite/database';
import type { TierFlushResult } from '../sqlite/do-vfs';
import type { AttachmentMeta } from '../sqlite/serialization';
import {
  DEFAULT_TIER_HOT_BUDGET_BYTES,
  type PageTierOptions,
} from '../sqlite/page-tier';
import {
  shouldVacuum,
  vacuumWanted,
  VACUUM_IDLE_MS,
} from '../sqlite/vacuum-policy';
import { SqliteSaver } from '../sqlite/sqlite-saver';
import {
  crossedGbThreshold,
  postSlackAlert,
  storageAlertText,
} from './size-alerts';
import { DoSizeReporter } from './size-analytics';
import {
  SessionsStore,
  UNTITLED_SESSION,
  type SessionRecord,
} from '../sqlite/sessions-store';
import { NextPromptsStore } from '../sqlite/next-prompts-store';
import { createAttachmentDecryptor } from '@ixo/matrix-bot-workers-sdk';
import { MatrixMediaOwnerStore } from '../owner-store/matrix-media-store';
import { measureForSave } from '../owner-store/measure';
import { MigratingOwnerStore } from '../owner-store/migrating-store';
import {
  LEGACY_HISTORY_KV,
  LegacyKeyMissingGuard,
} from '../owner-store/legacy-key-missing';
import { RUNTIME_VERSION } from '../traces/runtime-version';
import type { OwnerCopy } from '../owner-store/types';
import {
  isRetryableOwnerCopyError,
  OWNER_COPY_LOAD_RETRY_DELAYS_MS,
  OwnerCopyUnavailableError,
  parseOwnerCopyFailure,
  toRpcError,
} from '../owner-store/owner-copy-errors';
import { withRetry } from '../owner-store/retry';
import {
  installTimerTracker,
  pendingTimers,
  timerTrackerInstalled,
} from './debug-timers';
import {
  IxoVfsOwnerStore,
  VFS_DEFAULT_BASE_URLS,
  VfsNoDelegationError,
} from '../owner-store/ixo-vfs-store';
import type { OwnerStore } from '../owner-store/types';
import {
  createAmbientServices,
  SessionEventRouter,
  sweepExpiredBlobs,
} from './ambient';
import {
  checkpointStorageKey,
  type BotCredentials,
  type EventMediaInfo,
  type MatrixGatewayObject,
  type OracleWorkerEnv,
  type SessionSummary,
  type StorageStatus,
  type RunsStatus,
  type ContextStatus,
  type SessionContextStatus,
  type UserContextPrefetchStatus,
  type RunSummary,
  type TurnIdentity,
  type TurnRequest,
  type TurnResult,
  type DomainContextRouterUpdate,
  type MemorySchemaDebug,
  TURN_INTERRUPTED_MARKER,
  type JsonString,
  refusedTurnResult,
} from './contracts';
import { turnRecursionLimit } from './turn-config';
import { decideMatrixTurn, MatrixTurnLedger } from './matrix-turn-ledger';
import { decideBootDirty } from './boot-dirty';
import { decideFlush } from './flush-schedule';
import { mirrorTxnId, mirrorEventContent, RoomMirror } from './room-mirror';
import { prefixSpeaker } from './speaker-prefix';
import { assembleTurnMessages } from './turn-messages';
import {
  type ObservedMessage,
  summarizeObservedMessages,
} from '../matrix/group-chat-summarizer';
import { migrateThreadSessionIds } from './session-id-migration';
import { ReauthPrompter } from './reauth-prompt';
import {
  createTaskScheduler,
  TASK_SESSION_PREFIX,
  type TaskScheduler,
} from '../tasks/scheduler';
import { decodeRoomStateContent } from '../matrix/room-state-codec';
import { freshStub } from './fresh-stub';
import {
  FreshInvocationGate,
  mentionsLoopLimit,
  withLoopLimitRetry,
} from './fresh-invocation';

/** Gateway reads the user object may repeat (see `withLoopLimitRetry`). */
const GATEWAY_READS: ReadonlySet<string> = new Set([
  'ensureStarted',
  'resolveUserRoom',
  'getRoomState',
  'getRoomStateEvent',
  'groupChatRoomInfo',
  'getTopicRoomState',
  'getTopicEvent',
  'getTopicHistory',
  'eventMediaInfo',
  'getOracleSecretsKey',
  'getOracleSigningMnemonic',
  'channelMemoryRecall',
  'channelMemorySearch',
  'status',
  'listOutbox',
]);

/**
 * A refused gateway call the user object retries once: a read, or a send
 * that carries a transaction id (`sendEvent`'s and `sendText`'s last
 * argument), which the homeserver deduplicates.
 */
function retryableGatewayCall(
  method: string,
  args: readonly unknown[],
): boolean {
  // With `rejected` it logs the plugins device in again: not a read.
  if (method === 'botCredentials')
    return !(
      typeof args[0] === 'object' &&
      args[0] !== null &&
      Reflect.get(args[0], 'rejected')
    );
  if (GATEWAY_READS.has(method)) return true;
  if (method !== 'sendEvent' && method !== 'sendText') return false;
  const opts = args[method === 'sendEvent' ? 3 : 2];
  return (
    typeof opts === 'object' &&
    opts !== null &&
    typeof Reflect.get(opts, 'txnId') === 'string'
  );
}
import { WorkStatusProducer } from '../matrix/work-status';
import { fetchUserMatrixServerName } from '../matrix/user-homeserver';
import { createWorkStatusMiddleware } from '../core/middlewares/work-status';
import {
  RecalledImageCache,
  type RecallImageLoader,
} from '../core/middlewares/attachment-recall';
import { bytesToBase64 } from '../plugins/base64';
import { UserPreferencesStore } from '../plugins/user-preferences/user-preferences-store';
import { SqliteUserKv } from '../sqlite/user-kv-store';
import {
  channelHistoryIndexDebounceMs,
  pageOfMessages,
  SessionHistoryIndexer,
  type HistoryEntry,
  conversationReader,
  type HistoryMessage,
  type HistoryPage,
  type IndexableSession,
} from '../memory/session-history-indexer';
import {
  HISTORY_BACKLOG_FIRST_DELAY_MS,
  HISTORY_BACKLOG_PER_TICK,
  HISTORY_BACKLOG_SEED_SESSIONS,
  HistoryBacklog,
} from '../memory/history-backlog';
import {
  USER_CONTEXT_SLOTS,
  UserContextFetcher,
  type UserContextFetchOutcome,
  type UserContextFetchParams,
} from '../memory/user-context-fetcher';
import { createUserContextInvalidationMiddleware } from '../memory/user-context-invalidation';
import { MEMORY_CAPABILITY } from '../plugins/delegated-capabilities';
import {
  createSseSubscriberStream,
  runTurnFrames,
  SSE_HEADERS,
} from './sse-stream';
import { parseTurnBody, type TurnBody } from './turn-body';
import {
  RunCoordinator,
  type LiveRun,
  type RunOutcome,
} from './run-coordinator';
import {
  RunStore,
  runDurabilityConfig,
  type RunDurabilityConfig,
  type RunRecord,
} from './run-store';
import {
  runSummaryOf,
  clientSurfaceFor,
  storedRunRequest,
  type StoredRunRequest,
} from './run-request';
import {
  billingUserFields,
  forwardedBillingDelegation,
  requestWithoutBillingDelegation,
  TURN_BILLING_DELEGATION_HEADER,
} from './billing-delegation';
import {
  activeChatRuns,
  activeRunSummaryOf,
  listedChatRuns,
  withActiveRuns,
  withWaitingFor,
} from './active-runs';
import {
  createToolMarksMiddleware,
  toolEffectOf,
  type ToolEffect,
} from '../core/middlewares/tool-marks';
import { createResultCapMiddleware } from '../core/middlewares/result-cap';
import { createToolExecutionMiddleware } from '../core/middlewares/tool-execution';
import { budgetedLlm } from '../core/budgeted-llm';
import { ToolScheduler, type ToolLane } from '../core/tool-scheduler';
import {
  HarnessLimitError,
  TurnBudget,
  turnLimitsFromEnv,
  type TurnUsage,
} from '../core/turn-budget';
import { READ_RESULT_TOOL_NAME } from '../core/read-result-tool';
import {
  ContextWindowResolver,
  contextWindowConfig,
} from '../core/context-window';
import { contextBudgetFor, contextKnobs } from '../core/context-budget';
import {
  estimateRequestTokens,
  type ContextGuardEvent,
} from '../core/middlewares/context-guard';
import { fetchOpenRouterContextLengths } from '../core/openrouter-pricing';
import { ResultStore, resultStoreKnobs } from './result-store';
import {
  DomainContextResolver,
  type DomainContextOptions,
  type DomainContextPins,
  type DomainContextProvenance,
} from '../core/domain-context';
import { DomainContextStore } from './domain-context-store';
import { buildRuntimeContext, EVENT_NAMES } from '../core/runtime-context';
import {
  fetchGenerationAttempts,
  turnModelUsageTotals,
  type ModelCallReport,
  type TurnModelUsage,
} from '../llm/model-call';
import {
  ModelCallReporter,
  purposeLlm,
  reportingDecisions,
  reportingLlm,
  TurnModelCalls,
} from '../core/model-call-reporter';
import {
  isGateRefusal,
  platformModelsOf,
  runTurnGates,
  turnGatePlugins,
  turnRefusalResponse,
  type TurnGateVerdict,
} from '../core/turn-gate';
import type { TurnTrigger } from '../plugin-api/turn-gate';
import type { ExtractionProvider } from '../attachments/extract';
import {
  deniedDecisions,
  deniedPlatformLlm,
  PlatformModelsDeniedError,
} from '../llm/platform-models-policy';
import {
  busyReplyDue,
  busyReplyKey,
  busyReplyText,
  CHANNEL_EMPTY_REPLY_DEFAULT,
  EMPTY_REPLY_KIND,
  emptyReplyNudge,
  modelFailureOf,
} from '../channels/busy-reply';
import { artifactStorageConfig } from '../artifacts/config';
import {
  ArtifactStore,
  artifactIdFor,
  type OwnedArtifact,
} from '../artifacts/store';
import { buildCreateArtifactTool } from '../artifacts/tool';
import { buildRichMessageTools } from '../delivery/rich-tools';
import {
  channelSurfaceLabel,
  resolveDeliveryProfile,
} from '../delivery/profile';
import {
  draftReplyPlan,
  failedRunFiles,
  hasDeliverableReply,
  materializeReplyPlan,
  turnSteps,
} from '../delivery/plan';
import { parseReplyPlan } from '../delivery/schema';
import type { DeliveryProfile, ReplyPlan } from '../delivery/types';
import { formatReplay } from '../matrix/replay-format';
import { retryGateway } from './gateway-retry';
import {
  fetchMemorySchemaDump,
  getMemorySchemaDump,
} from '../plugins/memory/memory-tools';
import {
  MEMORY_ENTITY_HEADER,
  memoryEntityDid,
} from '../plugins/memory/memory-entity';
import {
  contentToText,
  isSummarizationMessage,
  pageThreadTranscript,
  recentTurnTexts,
  TranscriptCursorError,
  transformTranscript,
  type TranscriptPageOptions,
  visibleText,
  visibleToUser,
} from './transcript';
import { evictIdleWorkingCopy } from './idle-eviction';
import { FeedbackMarkers, reserveFeedback } from '../feedback/reservation';
import type {
  FeedbackReservation,
  FeedbackSettlement,
  FeedbackTarget,
} from '../feedback/contract';
import {
  readDelegation,
  resolveTurnDelegation,
  WorkersUcanService,
} from './ucan-service';
import type {
  BillingDelegation,
  ChainTxMessageInput,
  HubActionStatusRead,
  UcanDelegation,
  UserContextData,
} from '../plugin-api/types';

/**
 * The gateway's topic read errors that describe what the homeserver
 * returned rather than a read that failed (`MatrixGatewayDO.getTopicEvent`
 * / `getTopicHistory`).
 */
const GATEWAY_TOPIC_FACTS = new Set([
  'Topic event room binding mismatch',
  'Topic history event room binding mismatch',
  'Topic history event has no ID',
]);

/**
 * The transfer card store failed to open for this owner: every transfer
 * route is told to retry later, with the reason in the log.
 */
function storeUnavailable(id: string): {
  ok: false;
  kind: 'unavailable';
  error: string;
} {
  console.warn(`[action-proposals] ${id} refused: card store unavailable`);
  return {
    ok: false,
    kind: 'unavailable',
    error: 'Action cards are unavailable',
  };
}

/**
 * A topic command's refusal, for the shell: a `conflict` is the card or an
 * authority it was sealed on having changed (the Portal re-reads and
 * retries), `unavailable` is a room, DID or chain read that failed and may
 * succeed later. Anything else is a bug and surfaces as one.
 */
function topicRefusal(
  error: unknown,
  id: string,
): { ok: false; kind: 'conflict' | 'unavailable'; error: string } {
  if (error instanceof ActionProposalConflict)
    return { ok: false, kind: 'conflict', error: error.message };
  if (error instanceof TopicReadUnavailable) {
    console.warn(
      `[topic-actions] ${id} authority unavailable: ${error.message}`,
    );
    return {
      ok: false,
      kind: 'unavailable',
      error: 'Topic authority is unavailable',
    };
  }
  throw error;
}

/** What one attempt's agent build reads from the request body. */
type TurnBuildBody = Pick<
  TurnBody,
  'message' | 'timezone' | 'model' | 'tools' | 'agActions' | 'attachments'
>;

/** The run an attempt's agent build belongs to. */
interface TurnBuildRun {
  runId: string;
  abortController: AbortController;
  /** A recovery attempt: no new input, the graph continues from the checkpoint. */
  resumed: boolean;
  /** The reply text the user already received (resumed attempts). */
  continuation: string | null;
  /** Domain anchors the run started with (resumed attempts keep them). */
  domainPins?: DomainContextPins;
  /** A `router.update` step for the run's client while the build waits. */
  onProgress?: (step: string) => void;
  /**
   * The attempt's model-call reporting (`runAttempt`): every call the build
   * and the turn make goes through `reportCall` to `onModelCall` and is
   * collected in `modelCalls` for the attempt's `onTurnUsage`.
   */
  modelCalls: TurnModelCalls;
  reportCall: (call: ModelCallReport) => void;
}

/** One run attempt's model calls and how it ended, for its `onTurnUsage`. */
interface AttemptUsage {
  calls: TurnModelCalls;
  status: RunOutcome['status'];
  /** The attempt got as far as building the agent. */
  built: boolean;
}

/** Where the user-context prefetch runs: the engine and the `USER_CONTEXT_*` knobs. */
interface UserContextSettings {
  engineUrl: string;
  capMs?: number;
  cacheTtlMs?: number;
}

/**
 * The second half of a first-contact prefetch: waits for the gather (at
 * most the cap; calling `onSlow` once it has waited past the grace) and
 * returns the context the thread takes, or `undefined` when there is none
 * — no answer within the cap, a failure, a skip, or the turn was aborted
 * (the gather then keeps running in the background).
 */
type UserContextSettle = (
  onSlow: () => void,
  signal: AbortSignal,
) => Promise<UserContextData | undefined>;

/**
 * What the capability router sees of the thread: enough to route a follow-up
 * (two exchanges, each turn cut short), read from a bounded number of rows so
 * a long thread costs nothing extra.
 */
const ROUTER_RECENT_TURNS = 4;
const ROUTER_RECENT_TURN_CHARS = 300;
const ROUTER_RECENT_ROWS = 12;

/** How long a first turn waits on the user-context prefetch before saying so. */
const USER_CONTEXT_PROGRESS_GRACE_MS = 300;
const USER_CONTEXT_PROGRESS_STEP = 'Recalling your memories…';

/**
 * A prefetched context with every slot present, a slot the engine did not
 * return as an empty section (which renders nothing). The checkpointed
 * value then marks a landed gather (see `hasUserContext`) even for a user
 * with no memory yet, so the thread's later turns do not count as first
 * contact. The agent's `userContext` channel is the last-value field
 * `userContextStateMiddleware` declares (`createAgent` does not build
 * channels from the `MainAgentGraphState` annotation, so its merging
 * reducer never runs): the written value replaces the previous context
 * whole, and every slot present keeps that replacement complete.
 */
function withEverySlot(context: UserContextData): UserContextData {
  const out: UserContextData = { ...context };
  for (const slot of USER_CONTEXT_SLOTS) out[slot] ??= {};
  return out;
}

/** A checkpointed `userContext` a gather has written (not the channel's `{}` default). */
function hasUserContext(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0
  );
}

/**
 * Whether a turn is offered to the plugins' admission handlers. Not for a
 * turn with attachments, a gateway's delivery notice or event (no
 * request of the person to read), a scheduled task run, or a Matrix group
 * room: a direct
 * read is posted into the room, so one user's authorized read would be
 * shown to every member.
 */
function admissionApplies(req: TurnRequest): boolean {
  return (
    !req.attachments?.length &&
    !req.channel?.attachments?.length &&
    !req.channel?.notice &&
    !req.channel?.channelEvent &&
    !req.taskRunId &&
    !req.sessionId.startsWith(TASK_SESSION_PREFIX) &&
    req.roomKind !== 'group'
  );
}

/** How a turn request started, for the pre-turn gate. */
function turnTriggerOf(req: TurnRequest): TurnTrigger {
  if (req.client === 'portal') return 'portal';
  if (req.client === 'channel')
    return req.channel?.channelEvent
      ? 'channel-event'
      : req.channel?.notice
        ? 'channel-notice'
        : 'channel';
  if (req.taskRunId || req.sessionId.startsWith(TASK_SESSION_PREFIX))
    return 'task';
  return req.roomKind === 'group' ? 'matrix-group' : 'matrix';
}

/**
 * `req` as the gate admitted it: restricted to the person's own provider
 * when a gate said so (`TurnRequest.platformModels`, stored with the run).
 */
function admittedTurn(req: TurnRequest, verdict: TurnGateVerdict): TurnRequest {
  return platformModelsOf(verdict) === 'deny'
    ? { ...req, platformModels: 'deny' }
    : req;
}

/** How long a turn's usage report waits for its `onModelCall` deliveries. */
const TURN_USAGE_SETTLE_MS = 60_000;

function admissionTimeoutMs(env: Record<string, unknown>): number {
  const ms = env.REQUEST_ADMISSION_TIMEOUT_MS;
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0
    ? ms
    : REQUEST_ADMISSION_TIMEOUT_MS_DEFAULT;
}

const DB_FILE = 'oracle.db';
/**
 * Owner-store flush debounce after a write: hourly. A flush streams the
 * working copy to the user's VFS (constant memory, see `flushToOwnerStore`)
 * and is skipped outright when nothing was written since the last upload,
 * so the cost of a tick is small — but every upload is still a full-file
 * transfer, and the Node runtime uploads on a cron of similar order. The
 * idle path flushes before any eviction, so nothing waits longer than this
 * plus one retry window.
 */
const FLUSH_DEBOUNCE_MS = 24 * 60 * 60_000;
/** A failed flush is retried this soon (not at the next daily tick). */
const FLUSH_RETRY_DELAY_MS = 10 * 60_000;
/** From this many consecutive failed flushes on, the failure is logged at error level. */
const FLUSH_FAILURES_ERROR_THRESHOLD = 3;
/**
 * Idle time after which the working copy is dropped from Durable Object
 * storage (rebuilt from the VFS copy on the next touch). Five days: a
 * wipe + re-import costs about as much as keeping the file for ~5 days
 * (see the README's "Object lifetime and cost"), so wiping sooner costs
 * more for anyone who comes back within that window.
 */
const IDLE_EVICT_MS = 5 * 24 * 60 * 60 * 1000;
/** The history catch-up never asks for the next housekeeping tick sooner than this. */
const HISTORY_CATCH_UP_MIN_WAIT_MS = 60_000;
/**
 * A stream of requests to a loaded object persists its last access at most
 * this often. The idle checks read the in-memory value as well, so what an
 * instance saw is never lost to the throttle while it lives; an instance
 * that unloads takes at most this much of its last access with it, against
 * the five-day idle horizon.
 */
const ACCESS_PERSIST_INTERVAL_MS = 60 * 60_000;
/**
 * The session title is a separate model call after the reply; it runs in
 * the background and is abandoned after this long.
 */
const TITLE_TIMEOUT_MS = 15_000;
/**
 * The next-prompt suggestion (core/next-prompt.ts) is worth something only
 * while the person looks at an empty composer: late is the same as none.
 */
const NEXT_PROMPT_TIMEOUT_MS = 10_000;
/** Rows read for it: tool-call and hidden rows sit between the visible ones. */
const NEXT_PROMPT_ROWS = 24;
/** Chat titles offered to the model for a new chat's suggestion. */
const NEXT_PROMPT_RECENT_CHATS = 6;
/**
 * After a new chat's suggestion was refused or failed, none is written for
 * this long: a client that asks again gets null, not another attempt.
 */
const NEXT_PROMPT_RETRY_AFTER_MS = 60_000;
/**
 * The new-chat suggestion last written and what it was written for
 * (`KeptOpeningPrompt`), in storage: an instance that wakes up answers from
 * it without the gateway, the memory engine, the gate or a model.
 */
const META_OPENING_NEXT_PROMPT = 'meta:openingNextPrompt';
interface KeptOpeningPrompt {
  /** The day, language and chat list it was written for. */
  key: string;
  /** The main room the chats were listed in, so a cold instance need not ask the gateway. */
  roomId: string | null;
  /** Null: the model had nothing to suggest. */
  suggestion: string | null;
}
/** A short answer after a little reasoning, on the one-shot helper model. */
const NEXT_PROMPT_MODEL_PARAMS = {
  temperature: 0.2,
  maxTokens: 800,
  reasoning: { effort: 'low' },
} as const;
/** A new sweep of expired ambient blobs starts at most this often per instance. */
const BLOB_SWEEP_INTERVAL_MS = 60 * 60_000;
/**
 * Wall time the alarm's action-card tick may spend on chain lookups (two at
 * most, run together); an abort counts as an RPC outage (the card stays
 * `unknown`, its attempt spent).
 */
const ACTION_TICK_BUDGET_MS = 15_000;
/** The card retention sweep runs at most this often per instance. */
const ACTION_PRUNE_INTERVAL_MS = 60 * 60_000;
/** How long the Hub's capabilities answer is reused per object. */
const HUB_CAPABILITIES_CACHE_MS = 60_000;
/**
 * A capabilities read on a turn's critical path (the chain transaction
 * tool's types): a short timeout, and after a failed read none for this
 * long, so a slow or failing Hub costs a turn at most this timeout once per
 * window instead of the full Hub timeout on every turn.
 */
const HUB_TURN_CAPABILITIES_TIMEOUT_MS = 3_000;
const HUB_CAPABILITIES_FAILURE_CACHE_MS = 30_000;
/** A Hub network name as the chain-id config key it is configured under. */
/**
 * Whether two Hub outcomes are the same event. Receipts are compared in the
 * 0.4.1 shape: an action prepared at protocol version 2 (runtime 0.23.0) gets
 * its callback without the 0.5.0 bank fields (`denom`, `amountBaseUnits`),
 * while the confirming status read (version 3) carries them.
 */
function sameHubOutcome(a: ActionOutcomeV1, b: ActionOutcomeV1): boolean {
  return (
    canonicalJson({ ...a, receipt: v1Receipt(a.receipt) }) ===
    canonicalJson({ ...b, receipt: v1Receipt(b.receipt) })
  );
}

const HUB_NETWORK_CHAIN = {
  'ixo mainnet': 'mainnet',
  'ixo testnet': 'testnet',
  'ixo devnet': 'devnet',
} as const;
/** How long a `hub_action_options` answer vouches for a Gmail connection. */
const HUB_OPTIONS_REUSE_MS = 10 * 60_000;
/** A channel poll waits this long for Auth Hub, once per poll at most. */
const HUB_POLL_TIMEOUT_MS = 3_000;
/** How long a passed topic authority read is reused for the same card. */
const TOPIC_AUTHORITY_MEMO_MS = 30_000;
/** The Blocksync lookup of the user's homeserver is abandoned after this long (the fallback applies). */
const HOMESERVER_LOOKUP_TIMEOUT_MS = 3_000;
/** Set once the legacy Matrix copy has been removed (or found absent): no more lookups. */
const META_LEGACY_CLEARED = 'meta:legacyCleared';
/**
 * Set once a zero-turn working copy looked for a legacy Matrix copy to adopt
 * and found none, or one without turns: later boots skip the gateway round
 * trips. Cleared when a legacy copy is imported after all.
 */
const META_LEGACY_UNUSABLE = 'meta:legacyUnusable';
const META_USER_DID = 'meta:userDid';
/**
 * Set when an evicted object keeps an alarm only for action-card draft
 * retention; a boot clears it. The alarm then prunes on the bare object.
 */
const META_RETENTION_WAKE = 'meta:interactionRetentionWake';
/**
 * The earliest wake a plugin asked for (`ctx.requestWake`), epoch ms: the
 * housekeeping tick calls the plugins' `onWake` once it is due. Dropped when
 * the idle working copy is evicted.
 */
const META_PLUGIN_WAKE_AT = 'meta:pluginWakeAt';
/** Longest one plugin's `onWake` may hold the alarm tick. */
const PLUGIN_WAKE_TIMEOUT_MS = 30_000;

/** KV key of a session's context-guard counters (`GET /debug/context?session=`). */
const contextStatsKey = (sessionId: string): string => `ctxstats:${sessionId}`;

type SessionContextCounters = Pick<
  SessionContextStatus,
  | 'prunes'
  | 'hardPrunes'
  | 'prunedResults'
  | 'overflowRetries'
  | 'refusals'
  | 'lastEventAt'
>;

const EMPTY_CONTEXT_COUNTERS: SessionContextCounters = {
  prunes: 0,
  hardPrunes: 0,
  prunedResults: 0,
  overflowRetries: 0,
  refusals: 0,
};
/** VFS write generation of the file at the last successful upload (see `DoVfs.writeGeneration`). */
const META_UPLOADED_GEN = 'meta:uploadedGen';
/**
 * The next housekeeping deadline (flush, tasks, compaction, vacuum, idle
 * eviction) the alarm was armed for. Lets a wake that is only due for a
 * realtime heartbeat round skip booting the database.
 */
const META_HOUSEKEEPING_AT = 'meta:housekeepingAt';
const META_MATRIX_USER_ID = 'meta:matrixUserId';
/** A fallback-built Matrix id (homeserver not resolvable) is retried after this long. */
const MATRIX_USER_ID_FALLBACK_TTL_MS = 60 * 60_000;

interface MatrixUserIdCache {
  userDid: string;
  matrixUserId: string;
  /** True when the homeserver came from the DID document (never re-resolved). */
  resolved: boolean;
  at: number;
}
/** Consecutive flush failures (cleared on success). */
const META_FLUSH_FAILURES = 'meta:flushFailures';
/**
 * Set when an upload failed because the user has no delegation to this
 * oracle that reaches the owner copy (`VfsNoDelegationError`): the copy then
 * waits for one instead of retrying every `FLUSH_RETRY_DELAY_MS`, and the
 * next delegation (`POST /delegation`, a request's header, the room state)
 * uploads it. Holds the reason and when the wait began.
 */
const META_FLUSH_WAITS_FOR_DELEGATION = 'meta:flushWaitsForDelegation';
const META_LAST_VACUUM = 'meta:lastVacuumAt';
/** When the last R2 page-tier eviction pass ran (see `tierTick`). */
const META_LAST_TIER_PASS = 'meta:lastTierPassAt';
/**
 * Eviction passes at most this often per object. The horizon is two daily
 * periods, so four checks a day catch chunks the moment they age out
 * without re-reading the hot set more than that.
 */
const TIER_PASS_INTERVAL_MS = 6 * 60 * 60_000;
/**
 * Persisted twin of the in-memory `dirty` flag. The flag alone dies with an
 * eviction, and evictions are routine — without the marker an alarm waking a
 * cold object would see "nothing to flush" and the user's owner copy would go
 * silently stale.
 */
const META_DIRTY = 'meta:dirty';
/**
 * When the dirty working copy is due to be uploaded. Armed by the first
 * write after an upload (`FLUSH_DEBOUNCE_MS` later), replaced by the retry
 * delay after a failed upload, cleared with the dirty mark. The alarm is
 * shared with the realtime heartbeat, the durable-run keep-alive, task runs
 * and compaction, so a wake alone never means "upload now" — the tick
 * consults this deadline (`do/flush-schedule.ts`).
 */
const META_FLUSH_AT = 'meta:flushAt';
const META_OWNER_ETAG = 'meta:ownerEtag';
const META_LAST_FLUSH = 'meta:lastFlushAt';
const META_LAST_CHECKSUM = 'meta:lastChecksum';
const META_LAST_ACCESS = 'meta:lastAccessAt';
/**
 * The user's most recent delegation to this oracle, cached so header-less
 * turns (Matrix ingress, tasks, clients that authenticate with the
 * invocation alone) can still mint downstream invocations. The durable
 * source is the `ucan_delegation` room state the client deposits via
 * `POST /delegation` — the same place the Node runtime reads it from.
 */
const META_DELEGATION = 'meta:delegation';
/**
 * `false` only when no run can be active: written at a boot that found
 * none, turned `true` before the first run row an instance creates (once
 * per instance, not per turn). A cold object whose flag is `false` answers
 * `GET /runs/active` without booting; absent or `true`, it boots and asks
 * the coordinator.
 */
const META_RUNS_MAYBE_ACTIVE = 'meta:runsMaybeActive';
/** How long a "no deposited delegation" verdict is trusted before re-checking the room. */
const DELEGATION_MISS_TTL_MS = 60_000;
/** Storage key prefix: a room this object found end-to-end encrypted. */
const ROOM_ENCRYPTED_PREFIX = 'room-encrypted:';
const META_REAUTH_PROMPT_AT = 'meta:reauthPromptAt';
/** Node's `AgentBuilder.DEFAULT_REAUTH_THROTTLE_SECONDS`. */
const DEFAULT_REAUTH_THROTTLE_SECONDS = 6 * 60 * 60;

/** `UCAN_REAUTH_PROMPT_THROTTLE_SECONDS` as a positive number, else the default. */
function reauthThrottleSeconds(env: OracleWorkerEnv): number {
  const raw = env.UCAN_REAUTH_PROMPT_THROTTLE_SECONDS;
  return typeof raw === 'string' &&
    Number.isFinite(Number(raw)) &&
    Number(raw) > 0
    ? Number(raw)
    : DEFAULT_REAUTH_THROTTLE_SECONDS;
}
/** Highest whole-GB size watermark already alerted to Slack (0 = none). */
const META_SIZE_ALERT_GB = 'meta:sizeAlertGb';
/** Blob re-compression bookkeeping (see sqlite/blob-compactor.ts). */
const META_COMPACT_DONE = 'meta:compactDone';
const META_COMPACT_CURSORS = 'meta:compactCursors';
const META_COMPACT_SAVED = 'meta:compactSavedBytes';
/** Rows examined per compaction alarm tick. */
const COMPACT_BATCH = 300;
const NEW_CONVERSATION_TEXT = 'New Conversation Started';
/** Node's `SYNTHETIC_SESSION_PREFIX`: background-task sessions, no Matrix root event. */
const SYNTHETIC_SESSION_PREFIX = '$task-';

/**
 * Host hooks for the per-turn agent build — the Workers form of the Node
 * runtime's `opts.hooks.getRoomTitle` / `opts.hooks.safetyModel`. Both are
 * resolved per turn against the user object's ambient services (a Worker has
 * no process-wide model instance or Matrix client to capture at module
 * scope). Absent hooks leave the corresponding middleware uninstalled, as on
 * Node.
 */
export interface OracleWorkerHooks {
  /**
   * Page title for the page-context middleware (`state.editorRoomId`).
   * Return `undefined` when unknown; the block then shows the bare room id.
   */
  getRoomTitle?: (
    roomId: string,
    ambient: AmbientServices,
  ) => Promise<string | undefined>;
  /** Cheap classification model for the safety-guardrail middleware. */
  safetyModel?: (ambient: AmbientServices) => BaseChatModel;
}

export interface UserOracleDOOptions {
  core: (env: OracleWorkerEnv) => RuntimeCore;
  hooks?: OracleWorkerHooks;
  /**
   * Observe-only domain context (docs/configuration.md). Absent or `off`:
   * no lookups, no prompt block, no tools.
   */
  domainContext?: DomainContextOptions;
}

interface StoredDelegation {
  raw: string;
  /** UCAN expiration (seconds) when known — deposits carry it, headers don't. */
  expiration?: number;
  at: number;
}

/** The user's delegation as the object holds it in memory. */
interface CachedDelegation {
  raw: string;
  /**
   * Unix seconds: the delegation's effective expiry. Taken from where the
   * delegation arrived (the shell's validation, the deposit record) or read
   * off the token itself; absent only when the token cannot be parsed.
   */
  expiration?: number;
}

interface FlushResult {
  uploaded: boolean;
  /** Raw file size (skips) or bytes sent upstream (uploads). */
  bytes: number;
  etag?: string;
  skipped?: 'unchanged-generation' | 'unchanged-checksum';
  /** True when this flush also removed the user's legacy Matrix copy. */
  legacyRemoved?: boolean;
}

/** Hex SHA-256 of a byte stream, hashed as it flows. */

/** Does this adapter expose provider config + role resolution (platform adapters do)? */
function isProviderAdapter(llm: LlmAdapter): llm is OpenRouterLlmAdapter {
  return 'providerConfig' in llm && 'modelForRole' in llm;
}

/**
 * The object could not boot for this user: answer with the owner-copy code
 * (403 no grant / rejected credentials, 503 transient store failure) or a
 * plain 500 for anything else. Same mapping as the shell's `onError`.
 */
function readyFailureResponse(err: unknown): Response {
  const failure = parseOwnerCopyFailure(err);
  if (failure) {
    return Response.json(
      {
        statusCode: failure.httpStatus,
        code: failure.code,
        message: failure.message,
        retryable: failure.retryable,
      },
      { status: failure.httpStatus },
    );
  }
  return Response.json(
    {
      statusCode: 500,
      message: err instanceof Error ? err.message : String(err),
    },
    { status: 500 },
  );
}

function toSummary(row: SessionRecord): SessionSummary {
  return {
    sessionId: row.sessionId,
    title: row.title,
    createdAt: row.createdAt,
    lastUpdatedAt: row.lastUpdatedAt,
    roomId: row.roomId,
  };
}

function lastAiText(messages: BaseMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.type === 'ai') return contentToText(m.content);
  }
  return '';
}

/** Id of the final assistant message (what `POST /messages` reports as `message.id`). */
/**
 * `turn_runs.usage` for `/debug/runs`; a row written before the column
 * existed, or an unreadable one, is null. A `limits.tokens` a row from an
 * older runtime still carries is ignored: tokens are no longer limited.
 */
function parseUsage(raw: string | null): TurnUsage | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const num = (key: string): number | undefined => {
      const value: unknown = Reflect.get(parsed, key);
      return typeof value === 'number' ? value : undefined;
    };
    const limits: unknown = Reflect.get(parsed, 'limits');
    const limit = (key: string): number | undefined => {
      if (!limits || typeof limits !== 'object') return undefined;
      const value: unknown = Reflect.get(limits, key);
      return typeof value === 'number' ? value : undefined;
    };
    const usage = {
      tokens: num('tokens'),
      reportedTokens: num('reportedTokens'),
      modelCalls: num('modelCalls'),
      toolAttempts: num('toolAttempts'),
      elapsedMs: num('elapsedMs'),
      limits: {
        tools: limit('tools'),
        durationMs: limit('durationMs'),
      },
    };
    if (
      usage.tokens === undefined ||
      usage.reportedTokens === undefined ||
      usage.modelCalls === undefined ||
      usage.toolAttempts === undefined ||
      usage.elapsedMs === undefined ||
      usage.limits.tools === undefined ||
      usage.limits.durationMs === undefined
    )
      return null;
    return {
      tokens: usage.tokens,
      reportedTokens: usage.reportedTokens,
      modelCalls: usage.modelCalls,
      toolAttempts: usage.toolAttempts,
      elapsedMs: usage.elapsedMs,
      limits: {
        tools: usage.limits.tools,
        durationMs: usage.limits.durationMs,
      },
    };
  } catch {
    return null;
  }
}

function lastAiMessageId(messages: BaseMessage[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.type === 'ai' && typeof m.id === 'string' && m.id.length > 0)
      return m.id;
  }
  return undefined;
}

export function createUserOracleDO(opts: UserOracleDOOptions) {
  return class UserOracleDO extends DurableObject<OracleWorkerEnv> {
    private db: DoSqliteDatabase | null = null;
    private saver: SqliteSaver | null = null;
    private sessions: SessionsStore | null = null;
    private ownerStore: OwnerStore | null = null;
    /** Decides and records "the legacy copy's key is provably gone" (VFS deployments only). */
    private legacyKeyGuard: LegacyKeyMissingGuard | null = null;
    private ambient: AmbientServices | null = null;
    private ucan: WorkersUcanService | null = null;
    private secretsService: WorkersSecretsService | null = null;
    private byo: WorkersByoService | null = null;
    private userDid: string | null = null;
    private readonly events = new SessionEventRouter();
    /** socket.io endpoint (built on first use; restores hibernated sockets). */
    private realtimeEndpoint: RealtimeEndpoint | null = null;

    constructor(ctx: DurableObjectState, env: OracleWorkerEnv) {
      super(ctx, env);
      this.adoptHibernatedSockets();
    }

    /**
     * Work the Matrix gateway hands over (a room turn, closing a status card,
     * a group summary) starts under an alarm invocation of this object, so
     * its calls get Cloudflare's full loop budget instead of the remains of
     * the gateway ↔ user call chain (see fresh-invocation.ts).
     */
    private readonly freshInvocations = new FreshInvocationGate({
      armNow: () => this.requestAlarm(Date.now()),
      keepAlive: (work) => this.ctx.waitUntil(work),
      alarmRunning: () => this.alarmsRunning > 0,
      warn: (message) => console.warn(message),
    });

    /**
     * Woken with hibernated sockets attached: build the realtime endpoint
     * NOW so it re-adopts them and taps the event router before any turn
     * runs. Left lazy, a turn arriving on a fresh instance (nothing touched
     * the realtime surface yet) would emit into an untapped router and the
     * still-connected browser would see none of its events. Called from the
     * constructor and again from `ready()` — the per-request boot every RPC
     * goes through — because the hibernated sockets are only guaranteed to
     * be listed once a request is being handled.
     */
    private adoptHibernatedSockets(): void {
      if (this.realtimeEndpoint) return;
      if (this.ctx.getWebSockets().length > 0) this.realtime.nextPingAt();
    }
    private readonly aborts = new Map<string, AbortController>();
    /** Capability router (core/capability-router.ts); built with the ambient services. */
    private capabilityRouter: CapabilityRouter | null = null;
    /**
     * Shadow-mode predictions awaiting the turn's end, by session: what the
     * router would have preloaded, against the plugins loaded before the turn.
     */
    private readonly shadowRoutes = new Map<
      string,
      {
        requestId: string;
        priorLoaded: ReadonlySet<string>;
        wouldPreload: readonly string[];
      }
    >();
    /** Durable runs (docs/plans/durable-runs.md): the rows, and the live side. */
    private runStore: RunStore | null = null;
    /**
     * Tool concurrency of this user object (tool-scheduler.ts): writes one
     * at a time across every session and turn, reads in a bounded lane,
     * browser tools and sub-agents in bounded lanes per session. Lives as
     * long as the object; `GET /debug/runs` reports its occupancy.
     */
    private readonly toolScheduler = new ToolScheduler();
    /**
     * Domain-context anchors and documents, cached for every session of this
     * object; `refresh_domain_context` invalidates entries here.
     */
    private readonly domainResolver = new DomainContextResolver({
      logger: console,
    });
    /** Per-turn domain-context provenance (`domain_context_runs`). */
    private domainContextStore: DomainContextStore | null = null;
    private runs: RunCoordinator | null = null;
    /**
     * The boot's scan for runs a previous incarnation left failed: rows may
     * be active that the coordinator does not hold, so the user-wide run
     * listings read the store as well.
     */
    private runRecoveryFailed = false;
    /** Whether this instance has written `META_RUNS_MAYBE_ACTIVE` true. */
    private runsMarkedActive = false;
    private readonly runConfig: RunDurabilityConfig = runDurabilityConfig(
      this.env,
    );
    /** Whole tool results the result cap saved (docs/plans/context-budgets.md). */
    private resultStore: ResultStore | null = null;
    /** Chat delivery's artefacts; null when no bucket is bound (see `canShare` for new ones). */
    private artifacts: ArtifactStore | null = null;
    private actionProposals: ActionProposalStore | null = null;
    private hubActionStore: HubActionStore | null = null;
    private hubActionClient: HubActionClient | null = null;
    /** The Hub's capabilities for this oracle account, reused for `HUB_CAPABILITIES_CACHE_MS` (and on a turn, while a read fails). */
    private hubCapabilities: {
      value: ActionCapabilitiesV1;
      at: number;
    } | null = null;
    /** The last failed capabilities read: a turn does not read again within `HUB_CAPABILITIES_FAILURE_CACHE_MS`. */
    private hubCapabilitiesFailure: { error: unknown; at: number } | null =
      null;
    /** A turn's capabilities read in flight, shared by concurrent turns. */
    private hubTurnCapabilitiesRead: Promise<ActionCapabilitiesV1> | null =
      null;
    /** The last `hub_action_options` answer for this owner (Gmail connection checks). */
    private lastHubOptions: {
      value: HubActionOptionsV2 | HubActionOptionsV3;
      at: number;
    } | null = null;
    private topicProposals: TopicProposalStore | null = null;
    /** `assertTopicDependenciesMemo`: card id and digest -> when it passed. */
    private topicAuthorityMemo: Map<string, number> | undefined;
    /** When this instance last ran the card retention sweep (at most hourly). */
    private lastActionPruneAt: number | null = null;
    /** Text `view_attachment` extracted, per session (`attachments/view-cache.ts`). */
    private attachmentTextCache: AttachmentTextCacheStore | null = null;
    /** The links behind the `channel:` references of each session's files. */
    private channelAttachmentLinks: ChannelAttachmentLinkStore | null = null;
    /** The one `POST /channels/media` read this object serves at a time. */
    private readonly mediaReads = new ChannelMediaSlot();
    /** Large texts of document ingestion, in memory (a few, minutes). */
    private readonly ingestTextLru = new IngestTextLru();
    /**
     * Per-model context windows; learned limits persist in this object's KV
     * storage (`ctxwin:<model>`), so a provider's rejection is remembered
     * across boots.
     */
    private readonly contextWindows = new ContextWindowResolver({
      config: contextWindowConfig(this.env, console),
      catalog: () =>
        fetchOpenRouterContextLengths({
          apiKey: this.env.OPEN_ROUTER_API_KEY,
          logger: console,
          // A background refresh of the catalogue outlives the request.
          waitUntil: (work) => this.ctx.waitUntil(work),
        }),
      learned: {
        get: (model) => this.ctx.storage.get<number>(`ctxwin:${model}`),
        set: (model, tokens) => this.ctx.storage.put(`ctxwin:${model}`, tokens),
      },
      logger: console,
    });
    /**
     * Per-session context-guard counters (`ctxstats:<session>` in KV
     * storage; `GET /debug/context?session=`). Writes are chained so two
     * events of one request (a soft then a hard prune) never race.
     */
    private contextStatsWrites: Promise<void> = Promise.resolve();
    private readonly delegations = new Map<string, CachedDelegation>();
    /** Epoch-ms until which a room-state delegation lookup is not retried. */
    private delegationMissUntil = 0;
    private dirty = false;
    /**
     * `META_FLUSH_AT` as this instance last wrote or read it (null =
     * unknown). With `dirty`, it tells `markDirty` that the upload is
     * already scheduled, so a turn's mark costs no storage operation.
     */
    private flushAt: number | null = null;
    /** The newest real request this instance served (null = none yet). */
    private lastAccessAt: number | null = null;
    /** The `META_LAST_ACCESS` this instance last wrote (null = none yet). */
    private persistedAccessAt: number | null = null;
    /** The user's Matrix id as resolved (or read from storage) by this instance. */
    private matrixUserIdCache: MatrixUserIdCache | null = null;
    /**
     * The earliest housekeeping deadline armed since the current full alarm
     * tick began: the tick's own `META_HOUSEKEEPING_AT` write never rises
     * above a deadline armed while it ran.
     */
    private housekeepingFloor = Infinity;
    /** Where the expired-blob sweep continues on the next tick (null = from the start). */
    private blobSweepCursor: string | null = null;
    /** When this instance last swept from the start (the sweep reads whole values). */
    private lastBlobSweepAt: number | null = null;
    /** The flush in progress, if any (single-flight; a VFS snapshot is open while it runs). */
    private flushInFlight: Promise<FlushResult> | null = null;

    /** Identifies this in-memory instance: a new id means the platform unloaded the object in between. */
    private readonly instanceId = crypto.randomUUID();

    private readonly bootedAt = Date.now();
    /** Memoised `META_COMPACT_DONE` (null = not yet read from storage). */
    private compactDone: boolean | null = null;
    private compactCursors: CompactCursors | null = null;
    /** Memoised `META_SIZE_ALERT_GB` (null = not yet read from storage). */
    private sizeAlertGb: number | null = null;
    /**
     * This instance's size points (`DO_SIZE_ANALYTICS`; off when unbound):
     * written from `ready()`, `markDirty()` and the flush, throttled in
     * memory to one an hour or one per 100 MB of growth.
     */
    private readonly sizeReporter = new DoSizeReporter(
      this.env.DO_SIZE_ANALYTICS,
      'UserOracleDO',
      this.ctx.id,
      this.ctx.storage,
    );
    private taskScheduler: TaskScheduler | null = null;

    /** Per-room user preferences (room state, Node-compatible envelope). */
    private preferences: UserPreferencesStore | null = null;

    /** Matrix `work_status` liveness cards, one per in-flight Matrix turn. */
    private workStatus: WorkStatusProducer | null = null;

    /** In-flight Matrix turn per session (sessionId → requestId), for supersede. */
    private readonly matrixTurns = new Map<string, string>();
    /** What this object remembers about each room message it answered (see matrix-turn-ledger.ts). */
    private matrixLedger: MatrixTurnLedger | null = null;
    /** Room mirrors of HTTP turns, serialised per session and retried across gateway restarts (see room-mirror.ts). */
    private mirror: RoomMirror | null = null;
    /** The oracle's plugin device, once known (see `pluginDevice`). */
    private pluginCredentials: BotCredentials | null = null;
    /** Its lookup in flight: concurrent callers share one gateway RPC. */
    private pluginCredentialsLoad: Promise<BotCredentials> | null = null;
    /**
     * Channel requests with files whose person's text the mirror pass has
     * queued on the session chain (value without `waiter`), or whose file
     * events wait for that (`waiter`); see `afterChannelText`.
     */
    private readonly channelTextQueued = new Map<
      string,
      { at: number; waiter?: () => void }
    >();
    /** Images the recall middleware re-attached lately, kept across this instance's turns. */
    private readonly recallCache = new RecalledImageCache();
    private channelTurns: ChannelTurns | null = null;
    /** Anonymous-feedback idempotency markers and the user's submission limit. */
    private feedbackMarkers: FeedbackMarkers | null = null;
    private nextPrompts: NextPromptsStore | null = null;
    /** Suggestions being written after a reply, by session. */
    private readonly nextPromptRuns = new Map<
      string,
      { run: Promise<void>; abort: AbortController }
    >();
    /**
     * The new-chat suggestion written by this instance, by what it was
     * written for: requests for the same material share one call.
     */
    private openingSuggestion: {
      key: string;
      suggestion: Promise<string | null>;
    } | null = null;
    /** A new-chat suggestion is being written: a second one waits its turn. */
    private openingWriting = false;
    /** No new-chat suggestion is written before this time (`NEXT_PROMPT_RETRY_AFTER_MS`). */
    private openingRetryAt = 0;
    /**
     * Counts the times the person's data was deleted (a chat, or all of it):
     * a new-chat suggestion being written from what was there before is
     * neither kept nor offered.
     */
    private openingDeletions = 0;
    /** The oracle room of each session this instance resolved: spares the mirrors a row read per send. */
    private readonly sessionRooms = new Map<string, string>();
    /** The user's main oracle room, once resolved (the session list is scoped to it). */
    private mainRoomId: string | null = null;
    /** Rooms known to be end-to-end encrypted (see `roomIsEncrypted`). */
    private readonly encryptedRooms = new Set<string>();
    /** The throttled `delegation_required` prompt (see reauth-prompt.ts). */
    private reauthPrompter: ReauthPrompter | null = null;
    /** Room turns running right now, by Matrix event id: a gateway that asks again attaches instead of re-running. */
    private readonly matrixTurnRuns = new Map<string, Promise<TurnResult>>();
    /** Room turns by event id from the moment the gateway's call arrives (see `runTurn`). */
    private readonly roomTurnClaims = new Map<string, Promise<TurnResult>>();

    /** Session-history → memory-engine indexing (built lazily, see `scheduleHistoryIndexing`). */
    private historyIndexer: SessionHistoryIndexer | null = null;

    /** First-turn user-context prefetch (built lazily, see `startUserContextPrefetch`). */
    private userContextFetcher: UserContextFetcher | null = null;

    /**
     * Transcripts captured BEFORE a session is deleted, keyed by session id:
     * the indexer runs after the RPC returned, when the rows are gone.
     */
    private readonly historySnapshots = new Map<
      string,
      { session: IndexableSession; messages: HistoryMessage[] }
    >();
    private initPromise: Promise<void> | null = null;
    /** An idle eviction deleting the working copy; a boot waits for it. */
    private evicting: Promise<void> | null = null;
    private reloadedFromOwnerStore = false;
    /** Set by `adoptOwnerCopy` for a legacy copy: `ready()` flushes it to the system of record right after. */
    private pendingLegacyMigration: { bytes: number } | null = null;

    // ── lifecycle ───────────────────────────────────────────────────────────

    private get core(): RuntimeCore {
      return opts.core(this.env);
    }

    /**
     * The user's Matrix id for a turn that did not come through Matrix (HTTP,
     * socket, alarm): `@did-ixo-<address>:<their homeserver>`, the way the
     * Node runtime's `didToMatrixUserId(did, homeServerName)` builds it. The
     * homeserver is the DID document's MatrixHomeServer service (Blocksync),
     * falling back to this oracle's own server; the answer is cached in the
     * object's storage because a DID's homeserver does not change. Room
     * membership checks (the editor) and task invites depend on this being
     * right, so an unresolvable id is `undefined`, never a guess.
     */
    private async resolveMatrixUserId(
      userDid: string,
    ): Promise<string | undefined> {
      if (!userDid.startsWith('did:ixo:')) return undefined;
      const fresh = (
        entry: MatrixUserIdCache | null | undefined,
      ): entry is MatrixUserIdCache =>
        !!entry &&
        entry.userDid === userDid &&
        (entry.resolved ||
          Date.now() - entry.at < MATRIX_USER_ID_FALLBACK_TTL_MS);
      if (fresh(this.matrixUserIdCache))
        return this.matrixUserIdCache.matrixUserId;
      const cached =
        await this.ctx.storage.get<MatrixUserIdCache>(META_MATRIX_USER_ID);
      if (fresh(cached)) {
        this.matrixUserIdCache = cached;
        return cached.matrixUserId;
      }
      let server: string | undefined;
      let resolved = false;
      const blocksync = this.env.BLOCKSYNC_GRAPHQL_URL;
      if (blocksync) {
        // Bounded: this lookup sits on the boot path and on every turn
        // start. The timer is cleared however the lookup ends.
        const lookup = new AbortController();
        const timer = setTimeout(
          () =>
            lookup.abort(
              new Error(
                `Blocksync lookup timed out after ${HOMESERVER_LOOKUP_TIMEOUT_MS} ms`,
              ),
            ),
          HOMESERVER_LOOKUP_TIMEOUT_MS,
        );
        try {
          const fromDid = await fetchUserMatrixServerName(
            blocksync,
            userDid,
            (input, init) =>
              globalThis.fetch(input, { ...init, signal: lookup.signal }),
          );
          if (fromDid) {
            server = fromDid;
            resolved = true;
          }
        } catch (err) {
          console.warn(
            `[user-do] could not resolve the Matrix homeserver of ${userDid} — using this oracle's: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        } finally {
          clearTimeout(timer);
        }
      }
      server ??=
        typeof this.env.MATRIX_HOMESERVER_NAME === 'string'
          ? this.env.MATRIX_HOMESERVER_NAME
          : undefined;
      if (!server) return undefined;
      const matrixUserId = `@${userDid.replace(/:/g, '-')}:${server}`;
      const entry: MatrixUserIdCache = {
        userDid,
        matrixUserId,
        resolved,
        at: Date.now(),
      };
      this.matrixUserIdCache = entry;
      await this.ctx.storage.put<MatrixUserIdCache>(META_MATRIX_USER_ID, entry);
      return matrixUserId;
    }

    /**
     * The oracle's gateway. A self-refreshing handle (see `fresh-stub.ts`):
     * helpers that keep it for the object's lifetime (owner store,
     * preferences, ambient adapter) keep working across gateway restarts.
     */
    private get gateway(): DurableObjectStub<MatrixGatewayObject> {
      // A call the loop limit refuses is retried once from a fresh
      // invocation (fresh-invocation.ts); the gate makes that rare.
      return withLoopLimitRetry(
        freshStub(() =>
          this.env.MATRIX_GATEWAY.get(
            this.env.MATRIX_GATEWAY.idFromName(this.env.ORACLE_DID),
          ),
        ),
        {
          name: 'gateway',
          refresh: (label) => this.freshInvocations.enter(label),
          warn: (message) => console.warn(message),
          retryable: retryableGatewayCall,
        },
      );
    }

    /** The delegation a turn runs under (`resolveTurnDelegation`). */
    private async turnDelegation(
      identity: TurnIdentity,
    ): Promise<UcanDelegation> {
      return resolveTurnDelegation(
        identity.ucanDelegation,
        this.delegations.get(identity.userDid)?.raw,
        this.ucan,
      );
    }

    /**
     * Idempotent boot: bind user, open SQLite (importing the owner copy on a
     * cold object). A request from the user records the access the idle
     * eviction reads; the object's own wakes (the alarm, a flush, debug and
     * operator calls) pass `recordAccess: false`, or an idle object would
     * keep itself alive.
     */
    private async ready(
      identity: TurnIdentity,
      options: { recordAccess?: boolean } = {},
    ): Promise<void> {
      this.installDebugTimerTracker();
      this.adoptHibernatedSockets();
      let delegationReplaced = false;
      if (identity.ucanDelegation) {
        // Clients (the Portal's SDK) send their cached delegation with every
        // request; a token this object has not seen is a re-authorization.
        const known =
          this.delegations.get(identity.userDid)?.raw ??
          (await this.ctx.storage.get<StoredDelegation>(META_DELEGATION))?.raw;
        delegationReplaced = known !== identity.ucanDelegation;
        const cached = this.delegations.get(identity.userDid);
        if (
          cached?.raw !== identity.ucanDelegation ||
          typeof cached.expiration !== 'number'
        )
          this.delegations.set(
            identity.userDid,
            await this.delegationRecord(
              identity.ucanDelegation,
              identity.ucanDelegationExpiration,
            ),
          );
        // Remember a new one for turns that arrive without the header.
        if (delegationReplaced)
          await this.ctx.storage.put(META_DELEGATION, {
            raw: identity.ucanDelegation,
            at: Date.now(),
            ...(typeof identity.ucanDelegationExpiration === 'number'
              ? { expiration: identity.ucanDelegationExpiration }
              : {}),
          } satisfies StoredDelegation);
      } else if (!this.delegations.has(identity.userDid)) {
        await this.hydrateDelegation(identity.userDid);
      }
      // A request that arrived while an idle eviction deletes the working
      // copy boots afresh from the owner copy once it is gone.
      while (this.evicting) await this.evicting;
      if (!this.initPromise) {
        this.initPromise = this.boot(identity.userDid).catch((err) => {
          this.initPromise = null;
          throw err;
        });
      }
      await this.initPromise;
      if (this.userDid && this.userDid !== identity.userDid) {
        throw new Error(
          `UserOracleDO bound to ${this.userDid} received a request for ${identity.userDid}`,
        );
      }
      // The boot's size point, then at most one an hour (or per 100 MB):
      // storage written outside the working copy (`ctx.storage` keys) is
      // measured by the next request's call.
      this.sizeReporter.report();
      if (options.recordAccess !== false) await this.recordAccess();
      if (delegationReplaced) await this.onDelegationReplaced();
    }

    /**
     * A request from the user: remember it in memory, and in storage on this
     * instance's first request and then at most every
     * `ACCESS_PERSIST_INTERVAL_MS`.
     */
    private async recordAccess(): Promise<void> {
      const now = Date.now();
      this.lastAccessAt = now;
      if (
        typeof this.persistedAccessAt === 'number' &&
        now - this.persistedAccessAt < ACCESS_PERSIST_INTERVAL_MS
      )
        return;
      this.persistedAccessAt = now;
      await this.ctx.storage.put(META_LAST_ACCESS, now);
    }

    /** The in-memory last access, when it is newer than the stored one. */
    private async persistAccess(): Promise<void> {
      const inMemory = this.lastAccessAt;
      if (
        typeof inMemory !== 'number' ||
        (typeof this.persistedAccessAt === 'number' &&
          this.persistedAccessAt >= inMemory)
      )
        return;
      this.persistedAccessAt = inMemory;
      await this.ctx.storage.put(META_LAST_ACCESS, inMemory);
    }

    /**
     * The user's last request: the newer of what storage holds and what
     * this instance saw (undefined when neither knows of one).
     */
    private async knownLastAccess(): Promise<number | undefined> {
      const stored = await this.ctx.storage.get<number>(META_LAST_ACCESS);
      const inMemory = this.lastAccessAt;
      const known = Math.max(
        typeof stored === 'number' ? stored : -Infinity,
        typeof inMemory === 'number' ? inMemory : -Infinity,
      );
      return Number.isFinite(known) ? known : undefined;
    }

    /** `knownLastAccess`, or `now` when there is none (never idle). */
    private async lastAccess(now: number): Promise<number> {
      return (await this.knownLastAccess()) ?? now;
    }

    /**
     * The mnemonic the oracle signs downstream UCAN invocations with:
     * `ORACLE_SIGNING_MNEMONIC` when set, otherwise the one the Node runtime
     * keeps in the Matrix account room (read and decrypted by the gateway,
     * memoised there). Undefined leaves the object without a signing key —
     * plugins that need one degrade with their usual "no signing key" result
     * — and never fails the boot.
     */
    private async resolveSigningMnemonic(): Promise<string | undefined> {
      const fromEnv = this.env.ORACLE_SIGNING_MNEMONIC;
      if (typeof fromEnv === 'string' && fromEnv.trim().length > 0)
        return fromEnv;
      try {
        const fromRoom = await this.gateway.getOracleSigningMnemonic();
        if (fromRoom) return fromRoom;
      } catch (err) {
        console.warn(
          `[user-do] signing mnemonic unavailable from the account room: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      console.warn(
        '[user-do] no UCAN signing key: ORACLE_SIGNING_MNEMONIC is unset and the account room holds no readable mnemonic — downstream minting is off',
      );
      return undefined;
    }

    /**
     * The object holds a delegation it had not seen before (a header on this
     * request, or a deposit through the shell). A fresh delegation is the one
     * thing that turns a "no file-storage grant" flush failure into a
     * success: after a recorded failure, forget the streak and, with unsaved
     * turns, flush now instead of at the next 10-minute retry. Without one
     * the debounce stands: a user on two clients alternates two delegations,
     * and an upload per request would replace the daily one.
     */
    private async onDelegationReplaced(): Promise<void> {
      const failures =
        (await this.ctx.storage.get<number>(META_FLUSH_FAILURES)) ?? 0;
      const waiting = await this.ctx.storage.get<unknown>(
        META_FLUSH_WAITS_FOR_DELEGATION,
      );
      if (failures === 0 && waiting === undefined) return;
      await this.ctx.storage.delete([
        META_FLUSH_FAILURES,
        META_FLUSH_WAITS_FOR_DELEGATION,
      ]);
      if (waiting !== undefined)
        console.log(
          `[user-do] ${this.userDid ?? 'user'} has a delegation again — uploading the owner copy that waited for it`,
        );
      // Not booted yet (a delegation adopted before boot): the alarm boots
      // the object and serves the upload at once.
      if (!this.db) {
        if (waiting !== undefined) await this.scheduleFlushRetry(Date.now());
        return;
      }
      if (
        !this.dirty &&
        (await this.ctx.storage.get<boolean>(META_DIRTY)) === true
      )
        this.dirty = true;
      if (this.dirty) void this.flushToOwnerStore().catch(() => undefined);
    }

    /**
     * Populate the in-memory delegation for a turn that carried none: first
     * this object's cache, then the `ucan_delegation` room state the client
     * deposited. Nothing found → plugins degrade exactly as before (no
     * downstream auth), re-checked after `DELEGATION_MISS_TTL_MS`.
     *
     * `minRemainingSeconds` (the channel path's margin): a stored copy with
     * less than that left is held, but the room state is read anyway, at
     * once and without the miss throttle — a newer deposit whose push to
     * this object failed is there — and adopted when it outlives the held
     * copy. The throttle stays for true misses (nothing stored).
     */
    private async hydrateDelegation(
      userDid: string,
      options: { minRemainingSeconds?: number } = {},
    ): Promise<void> {
      const nowSeconds = Math.floor(Date.now() / 1000);
      const margin = options.minRemainingSeconds ?? 0;
      const live = (
        d: StoredDelegation | null | undefined,
      ): d is StoredDelegation =>
        Boolean(d?.raw) &&
        (typeof d?.expiration !== 'number' || d.expiration > nowSeconds);
      const cached =
        await this.ctx.storage.get<StoredDelegation>(META_DELEGATION);
      let held: CachedDelegation | null = null;
      if (live(cached)) {
        held = await this.delegationRecord(cached.raw, cached.expiration);
        this.delegations.set(userDid, held);
        if (
          margin === 0 ||
          (typeof held.expiration === 'number' &&
            held.expiration > nowSeconds + margin)
        )
          return;
      }
      if (!held && Date.now() < this.delegationMissUntil) return;
      try {
        const room = await this.gateway.resolveUserRoom(userDid);
        const json = room
          ? await this.gateway.getRoomStateEvent(
              room.roomId,
              'ixo.room.state',
              'ucan_delegation',
            )
          : null;
        // Node writes this key through its compressed room-state codec;
        // earlier builds of this runtime wrote plain JSON. Read both.
        const state = json
          ? ((await decodeRoomStateContent(JSON.parse(json) as unknown)) as {
              raw?: string;
              expiration?: number;
            } | null)
          : null;
        const deposited: StoredDelegation | null = state?.raw
          ? {
              raw: state.raw,
              at: Date.now(),
              ...(typeof state.expiration === 'number'
                ? { expiration: state.expiration }
                : {}),
            }
          : null;
        if (live(deposited) && deposited.raw !== held?.raw) {
          const record = await this.delegationRecord(
            deposited.raw,
            deposited.expiration,
          );
          // A held copy is replaced only by a deposit that outlives it.
          if (
            !held ||
            (typeof record.expiration === 'number' &&
              record.expiration > (held.expiration ?? 0))
          ) {
            this.delegations.set(userDid, record);
            await this.ctx.storage.put(META_DELEGATION, deposited);
            console.log(
              `[user-do] delegation for ${userDid} loaded from the deposited room state (${held ? 'the held copy was inside the margin' : 'header-less turn'})`,
            );
            await this.onDelegationReplaced();
          }
          return;
        }
      } catch (err) {
        console.warn(
          `[user-do] could not load ${userDid}'s deposited delegation: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (!held) this.delegationMissUntil = Date.now() + DELEGATION_MISS_TTL_MS;
    }

    /**
     * The in-memory record of a delegation: the expiry where it arrived
     * stated one (the shell validated the token and read it off the chain),
     * else the token's own effective expiry along its proof chain. A token
     * that cannot be parsed keeps no expiry; channel turns refuse it.
     */
    private async delegationRecord(
      raw: string,
      expiration: number | undefined,
    ): Promise<CachedDelegation> {
      if (typeof expiration === 'number' && Number.isFinite(expiration))
        return { raw, expiration };
      try {
        const grant = await readDelegation(raw);
        return typeof grant.expiration === 'number'
          ? { raw, expiration: grant.expiration }
          : { raw };
      } catch (err) {
        console.warn(
          `[user-do] could not read the expiry of a delegation: ${err instanceof Error ? err.message : String(err)}`,
        );
        return { raw };
      }
    }

    private async boot(userDid: string): Promise<void> {
      const stored = await this.ctx.storage.get<string>(META_USER_DID);
      if (stored && stored !== userDid)
        throw new Error(`Object bound to ${stored}, not ${userDid}`);
      if (!stored) await this.ctx.storage.put(META_USER_DID, userDid);
      this.userDid = userDid;
      await this.ctx.storage.delete(META_RETENTION_WAKE);

      const env = this.env;
      // The gateway lazily starts on first use; make sure it is up before the
      // signing mnemonic, the owner store or room lookups need it (idempotent,
      // cheap once running).
      await this.gateway.ensureStarted().catch((err) => {
        console.warn(
          `[user-do] matrix gateway not available yet: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
      this.ucan = new WorkersUcanService({
        oracleDid: env.ORACLE_DID,
        signingMnemonic: await this.resolveSigningMnemonic(),
        logger: console,
      });
      this.ownerStore = await this.createOwnerStore(userDid);

      // Per-room JWE secrets: seat the oracle's P-256 key (fetched once from
      // the gateway, which reads the Matrix account room). Without a key the
      // service still lists the index; values/writes degrade as on Node.
      const secretsService = new WorkersSecretsService({
        gateway: this.gateway,
        logger: console,
      });
      this.secretsService = secretsService;
      try {
        const keyJson = await this.gateway.getOracleSecretsKey();
        if (keyJson) {
          const jwk = parseJwk(keyJson);
          if (jwk) secretsService.setEncryptionKey(jwk);
          else
            console.error(
              '[user-do] oracle secrets key is not a valid JWK — secrets stay unavailable',
            );
        }
      } catch (err) {
        console.warn(
          `[user-do] oracle secrets key unavailable: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      // Bring-your-own-credential LLMs (gated by BYO_LLM_ENABLED). The
      // service lives here because this object is single-threaded per user —
      // refresh single-flight, credential epochs and pending rotated tokens
      // need exactly that.
      this.byo = new WorkersByoService({
        enabled: env.BYO_LLM_ENABLED === 'true',
        chatGptClientId:
          typeof env.BYO_CHATGPT_CLIENT_ID === 'string' &&
          env.BYO_CHATGPT_CLIENT_ID.length > 0
            ? env.BYO_CHATGPT_CLIENT_ID
            : undefined,
        secrets: secretsService,
        resolveRoomId: async (did) => {
          try {
            return (await this.gateway.resolveUserRoom(did))?.roomId ?? null;
          } catch (err) {
            console.warn(
              `[user-do] could not resolve oracle room for ${did}: ${err instanceof Error ? err.message : String(err)}`,
            );
            return null;
          }
        },
        store: createByoStateStore(this.ctx.storage),
        logger: console,
        chatGptBackend: chatGptBackendFromEnv(env),
      });

      const db = await DoSqliteDatabase.open(
        this.ctx,
        DB_FILE,
        this.sqliteOpenOptions(),
      );
      try {
        await this.bootWorkingCopy(
          db,
          userDid,
          this.ownerStore,
          this.ucan,
          secretsService,
        );
      } catch (err) {
        // Nothing of a failed boot stays behind: the connection (and the
        // one a dropped zero-turn copy was reopened into) is closed and the
        // handles forgotten, so the next request or alarm boots afresh on
        // one connection instead of finding a half-built object.
        const reopened = this.db;
        this.dropInMemoryState();
        await db.close().catch(() => undefined);
        if (reopened && reopened !== db)
          await reopened.close().catch(() => undefined);
        throw err;
      }
    }

    /**
     * The fallible part of `boot()`, from the open database on: reconcile it
     * with the owner copy, then build the stores and services over it.
     */
    private async bootWorkingCopy(
      db: DoSqliteDatabase,
      userDid: string,
      ownerStore: OwnerStore,
      ucan: WorkersUcanService,
      secretsService: WorkersSecretsService,
    ): Promise<void> {
      const env = this.env;
      // Whether the working copy holds a turn: one existence query, asked
      // again only after an import or a wipe changed the file.
      let turns: boolean | undefined;
      const hasTurns = async (target: DoSqliteDatabase): Promise<boolean> =>
        (turns ??= await this.hasLocalTurns(target));
      // Cold object (no pages yet) → pull the user's file if they have one.
      // `null` means the owner store PROVABLY holds no file (a new user): an
      // empty working copy is right. A load that FAILS is different: there is
      // no local copy to fall back on, and starting empty would hide the
      // user's history and — once a turn dirtied it — get flushed over the
      // real copy. So the request fails instead; the boot is not memoised on
      // failure, and the next request simply retries the load.
      if (db.fileSize === 0) {
        const store = ownerStore;
        let loaded: OwnerCopy | null;
        let attempts = 0;
        try {
          loaded = await withRetry(
            () => {
              attempts += 1;
              return store.load();
            },
            {
              delaysMs: OWNER_COPY_LOAD_RETRY_DELAYS_MS,
              isRetryable: isRetryableOwnerCopyError,
              onRetry: (err, attempt, delayMs) =>
                console.warn(
                  `[user-do] owner copy load for ${userDid} failed (attempt ${attempt}) — retrying in ${delayMs} ms: ${
                    err instanceof Error ? err.message : String(err)
                  }`,
                ),
            },
          );
        } catch (err) {
          const failure = new OwnerCopyUnavailableError(userDid, err, attempts);
          console.error(
            `[user-do] owner copy load failed for ${userDid} (${failure.code}, ${attempts} attempt(s)) — refusing to start an empty working copy: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          throw toRpcError(failure);
        }
        if (loaded) {
          let imported: number;
          try {
            imported = await this.adoptOwnerCopy(db, loaded);
          } catch (err) {
            // The object was empty, so nothing is lost by emptying it
            // again: a copy that is not a database (a short or truncated
            // file passes the import's header check) must not stay behind,
            // or every later boot would open it and fail.
            await this.wipeWorkingCopy(db).catch(() => undefined);
            throw err;
          }
          this.reloadedFromOwnerStore = true;
          console.log(
            `[user-do] imported ${imported} bytes from ${loaded.fromLegacy ? 'legacy Matrix media' : ownerStore.kind} for ${userDid}`,
          );
        }
      } else {
        // Warm object: notice if the user replaced or deleted their file
        // upstream. A `head()` that FAILS (a VFS error/timeout, or our own
        // replace window between moving the old file aside and moving the
        // new one in, where the real path momentarily does not exist) must
        // NEVER be read as "the file is gone" — swallowing
        // the error to null and wiping the working copy on it would destroy
        // the durable local history over a transient blip. So distinguish a
        // proven absence (null) from an unknown (the call threw).
        const knownEtag = await this.ctx.storage.get<string>(META_OWNER_ETAG);
        let head: { etag: string } | null | undefined;
        try {
          head = await ownerStore.head();
        } catch (err) {
          head = undefined; // unknown — leave the working copy untouched
          console.warn(
            `[user-do] could not check the owner copy for ${userDid} (keeping the working copy): ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
        if (head === null && knownEtag) {
          // Proven gone upstream. The durable working copy is the live source
          // of truth: only DROP it when there is nothing to lose — a
          // zero-turn file. A working copy that holds turns is KEPT and
          // re-flushed, re-establishing the owner copy; a genuine "forget me"
          // goes through the explicit `remove()` path, never through an
          // auto-wipe that could fire on a mid-replace crash or a stale list.
          if (!(await hasTurns(db))) {
            console.warn(
              `[user-do] owner copy for ${userDid} is gone upstream and the working copy is empty — dropping it`,
            );
            await this.wipeWorkingCopy(db);
            turns = undefined;
            this.db = await DoSqliteDatabase.open(
              this.ctx,
              DB_FILE,
              this.sqliteOpenOptions(),
            );
          } else {
            console.warn(
              `[user-do] owner copy for ${userDid} is gone upstream but the working copy holds turns — keeping it and re-uploading on the next flush`,
            );
            this.markDirty();
          }
        } else if (head && knownEtag && head.etag !== knownEtag) {
          // The file changed upstream. Re-import it only when every local
          // write already went up: up to a day of turns waits for the
          // debounced flush, and an import would drop them. With unflushed
          // turns neither side can win automatically, so keep local (the
          // next flush replaces the upstream file) and say so loudly.
          const unflushed = await this.unflushedLocalWrites(db);
          if (unflushed) {
            console.warn(
              `[user-do] owner copy for ${userDid} changed upstream (${knownEtag} → ${head.etag}) but the working copy holds writes not uploaded yet — keeping the local copy`,
            );
            this.markDirty();
          } else {
            const loaded = await ownerStore.load().catch(() => null);
            if (loaded) {
              await this.adoptOwnerCopy(db, loaded);
              turns = undefined;
              this.reloadedFromOwnerStore = true;
              console.log(
                `[user-do] owner copy changed upstream (${knownEtag} → ${head.etag}); re-imported`,
              );
            }
          }
        } else if (head && !knownEtag) {
          // This object first booted before the user's owner file became
          // readable — e.g. a migrating Node oracle uploaded its final
          // checkpoint AFTER this object's first touch, or that first load
          // failed. The owner file is the system of record: adopt it while
          // nothing has been chatted here (a client may have created an
          // empty session, but no turn ever ran → no checkpoints); once local
          // turns exist neither side can win automatically, so keep local
          // and say so loudly (operators resolve via /debug/storage/reset).
          if (!(await hasTurns(db))) {
            const loaded = await ownerStore.load().catch((err) => {
              console.warn(
                `[user-do] late owner copy load failed for ${userDid}: ${err instanceof Error ? err.message : String(err)}`,
              );
              return null;
            });
            if (loaded) {
              const imported = await this.adoptOwnerCopy(db, loaded);
              turns = undefined;
              this.reloadedFromOwnerStore = true;
              console.log(
                `[user-do] owner copy appeared upstream after first boot; imported ${imported} bytes from ${ownerStore.kind} for ${userDid}`,
              );
            }
          } else {
            console.warn(
              `[user-do] owner copy exists upstream (${head.etag}) but was never imported and local checkpoints already exist for ${userDid} — keeping the local copy`,
            );
          }
        }
      }
      // A working copy that never held a single turn cannot be the user's
      // history — even when it was just imported from the system of record.
      // The system of record CAN legitimately hold a zero-turn file: a client
      // (the Portal) that created a session but never chatted flushes an empty
      // DB to VFS, which then shadows the user's real Node-runtime history in
      // Matrix media. So this runs regardless of `reloadedFromOwnerStore`: if
      // the working copy has zero turns and a legacy (Matrix) copy WITH turns
      // exists, adopt it and flush it over the empty file. Guard on the legacy
      // copy actually having turns so a genuinely new user (empty everywhere)
      // is left empty, not churned. A probe that proved there is nothing
      // usable is remembered (`META_LEGACY_UNUSABLE`), as is a legacy copy
      // already removed: later boots of a still zero-turn copy skip the
      // gateway. A probe that failed proves nothing and runs again on the
      // next boot.
      const activeDb = this.db ?? db;
      if (ownerStore.loadLegacy && !(await hasTurns(activeDb))) {
        const markers = await this.ctx.storage.get<boolean>([
          META_LEGACY_CLEARED,
          META_LEGACY_UNUSABLE,
        ]);
        const settled =
          markers.get(META_LEGACY_CLEARED) === true ||
          markers.get(META_LEGACY_UNUSABLE) === true;
        let legacy: OwnerCopy | null = null;
        if (!settled) {
          try {
            legacy = await ownerStore.loadLegacy();
            if (!legacy) await this.ctx.storage.put(META_LEGACY_UNUSABLE, true);
          } catch (err) {
            console.warn(
              `[user-do] legacy Matrix copy of ${userDid} could not be read; checking again on the next boot: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
        if (legacy) {
          // Trial import: only the checkpoints tell us whether the legacy
          // copy holds history, so keep the (tiny, zero-turn) working copy
          // to put back if it does not.
          const before = await activeDb.export();
          const adoptedBytes = await activeDb.importFromStream(legacy.stream);
          turns = undefined;
          if (await hasTurns(activeDb)) {
            // The adopted bytes are NOT what the system of record holds:
            // forget the last upload so the flush below actually sends them.
            await this.ctx.storage.delete([
              META_LAST_CHECKSUM,
              META_UPLOADED_GEN,
            ]);
            this.reloadedFromOwnerStore = true;
            await this.legacyKeyGuard?.noteLegacyImported(legacy.etag);
            // Flush the adopted history over the empty file in the system of
            // record so the next cold boot imports it directly.
            this.markDirty();
            console.log(
              `[user-do] working copy had no turns; adopted the legacy Matrix copy (${adoptedBytes} bytes) for ${userDid} — flushing it to the system of record`,
            );
          } else {
            await activeDb.import(before);
            turns = undefined;
            await this.ctx.storage.put(META_LEGACY_UNUSABLE, true);
            console.log(
              `[user-do] legacy Matrix copy for ${userDid} holds no turns either; working copy left as is`,
            );
          }
        }
      }

      this.db ??= db;
      const liveDb = this.db;
      if (this.pendingLegacyMigration) {
        const { bytes } = this.pendingLegacyMigration;
        this.pendingLegacyMigration = null;
        // Second half of the one-time migration: the legacy copy just
        // imported goes to the system of record from the working copy —
        // streamed from a snapshot like every flush, so a Node-era history of
        // any size costs a few chunks of memory. A failure (no
        // `ixo:filesystem` delegation yet, a VFS outage) keeps the copy dirty
        // and retried every 10 min; the object serves the legacy history
        // meanwhile, and the Matrix copy is only redacted once VFS holds it.
        try {
          const flushed = await this.flushToOwnerStore();
          console.log(
            `[user-do] migrated ${bytes} bytes from legacy Matrix media to ${ownerStore.kind} for ${userDid} (${flushed.etag ?? '-'})`,
          );
        } catch (err) {
          console.warn(
            `[user-do] VFS migration write failed for ${userDid} — serving the legacy Matrix copy for now: ${err instanceof Error ? err.message : String(err)}`,
          );
          // The failed upload armed the 10-minute retry (`flushOnce`), well
          // before the 24 h debounce `markDirty` set: the system of record
          // is still empty for this user.
        }
      }
      await this.reconcileDirtyOnBoot(liveDb, userDid);
      await this.settleLegacyKeyRecord(liveDb);
      {
        // One line per boot so an operator can tell what a user's object
        // actually holds without a debug route: which store, how big, how
        // many turns/sessions, and which upstream version it tracks.
        const sessionRow = await liveDb
          .get<{ n: number }>('SELECT count(*) AS n FROM sessions')
          .catch(() => undefined);
        // An already-migrated user (VFS holds the file, Matrix still has the
        // old copy): remove the legacy copy — but ONLY once the VFS copy
        // PROVABLY holds this working copy's exact bytes
        // (`ownerCopyIsCurrent` re-hashes and compares to the last upload),
        // never merely because a VFS file with the right etag exists.
        // Redacting on etag alone would drop the last backstop while the VFS
        // copy could still be a smaller or older export. A dirty or
        // not-yet-verified copy waits: the flush that lands it does the
        // removal itself. The verification hashes the whole file, so it
        // only runs while a legacy copy may still exist.
        const ownerEtag = await this.ctx.storage.get<string>(META_OWNER_ETAG);
        if (
          ownerEtag &&
          ownerStore.removeLegacyCopy &&
          (await this.ctx.storage.get<boolean>(META_LEGACY_CLEARED)) !== true &&
          (await hasTurns(liveDb)) &&
          (await this.ownerCopyIsCurrent(liveDb))
        )
          await this.removeLegacyCopyIfAny(ownerEtag);
        console.log(
          `[user-do] ready ${userDid}: store=${ownerStore.kind} legacy=${ownerStore.loadLegacy ? 'yes' : 'no'} file=${liveDb.fileSize}B turns=${(await hasTurns(liveDb)) ? 'yes' : 'none'} sessions=${sessionRow?.n ?? 0} ownerEtag=${ownerEtag ?? '-'} reloaded=${this.reloadedFromOwnerStore}`,
        );
      }
      this.saver = new SqliteSaver(liveDb, undefined, {
        oracleName: this.core.identity.name,
      });
      await this.saver.setup();
      if (this.env.HUB_ACTIONS_ENABLED === 'true') {
        try {
          if (!this.env.AUTH_HUB_URL || !this.env.AUTH_HUB_CHANNEL_SERVICE_KEY)
            throw new Error('Hub URL and oracle service key are required');
          const store = new HubActionStore(liveDb);
          await store.setup();
          this.hubActionStore = store;
          this.hubActionClient = new HubActionClient({
            origin: this.env.AUTH_HUB_URL,
            key: this.env.AUTH_HUB_CHANNEL_SERVICE_KEY,
            fetcher: this.env.AUTH_HUB,
          });
        } catch (error) {
          this.hubActionStore = null;
          this.hubActionClient = null;
          console.error(
            `[hub-actions] unavailable: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      // A card store this build cannot open must not take the user's whole
      // object down: the feature is unavailable for this user, the rest works.
      try {
        const actionProposals = new ActionProposalStore(liveDb);
        await actionProposals.setup();
        this.actionProposals = actionProposals;
      } catch (err) {
        this.actionProposals = null;
        console.error(
          `[action-proposals] store unavailable for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      try {
        const topicProposals = new TopicProposalStore(liveDb);
        await topicProposals.setup();
        this.topicProposals = topicProposals;
      } catch (err) {
        this.topicProposals = null;
        console.error(
          `[topic-actions] store unavailable for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      this.sessions = new SessionsStore(liveDb);
      await this.sessions.setup();
      this.matrixLedger = new MatrixTurnLedger(liveDb);
      await this.matrixLedger.setup();
      this.runStore = new RunStore(liveDb);
      await this.runStore.setup();
      this.feedbackMarkers = new FeedbackMarkers(liveDb);
      await this.feedbackMarkers.setup();
      this.nextPrompts = new NextPromptsStore(liveDb);
      await this.nextPrompts.setup();
      this.resultStore = new ResultStore(liveDb, {
        ...(this.env.TIER_BUCKET ? { bucket: this.env.TIER_BUCKET } : {}),
        prefix: this.ctx.id.toString(),
        ...resultStoreKnobs(this.env),
        logger: console,
      });
      await this.resultStore.setup();
      this.attachmentTextCache = new AttachmentTextCacheStore(liveDb, console);
      this.channelAttachmentLinks = new ChannelAttachmentLinkStore(
        liveDb,
        console,
      );
      // Constructing it touches no SQL. Only an observe turn records (and so
      // creates `domain_context_runs`); a session delete never creates it but
      // still removes rows an earlier observe deployment left behind.
      this.domainContextStore = new DomainContextStore(liveDb, console);
      // The store exists whenever the bucket is bound, so artefacts made
      // earlier stay readable, revocable and deleted with their session after
      // the public origin is removed; only new ones need it.
      const artifactConfig = artifactStorageConfig(this.env, (message) =>
        console.warn(message),
      );
      if (artifactConfig) {
        this.artifacts = new ArtifactStore(liveDb, artifactConfig);
        await this.artifacts.setup();
      }
      // Threads opened before the runtime adopted Node's session rule
      // (session id = thread root event id) are renamed to it, once.
      const renamed = await migrateThreadSessionIds(liveDb, console);
      if (renamed.renamed > 0) this.markDirty();
      this.runs = new RunCoordinator({
        store: this.runStore,
        config: this.runConfig,
        instanceId: this.instanceId,
        log: console,
        // Keep-alive and recovery deadlines alike: after a reset, the
        // keep-alive deadline is the wake that boots the object and
        // recovers its runs, so the heartbeat fast path must not skip it.
        requestAlarm: (at) => this.ctx.waitUntil(this.requestHousekeeping(at)),
        runAttempt: (live, resumed) => this.runAttempt(live, resumed),
        checkpointIdOf: (sessionId) => this.checkpointIdOf(sessionId),
        onRunEnded: (record, outcome) => this.onRunEnded(record, outcome),
        // A turn's billing delegation lives as long as its run.
        requestAtClose: requestWithoutBillingDelegation,
        beforeCreate: () => this.markRunsMaybeActive(),
      });

      const channelRouting = channelRoutingConfig.parse(this.core.validatedEnv);
      this.channelTurns = new ChannelTurns(liveDb, {
        createSession: async (identity, markerTxnId) => {
          const roomId = await this.resolveMainRoomId(identity.userDid);
          if (!roomId)
            throw new ChannelError(
              428,
              "The user's oracle room is not ready",
              'room_not_ready',
            );
          return (await this.createSession(identity, { roomId, markerTxnId }))
            .sessionId;
        },
        assertSession: async (identity, sessionId) => {
          const session = await this.sessions!.getSession(sessionId);
          // Deleted (or never created here): admission releases the
          // binding's hold on it instead of refusing for ever.
          if (!session) throw new StaleSessionError();
          const roomId = await this.resolveMainRoomId(identity.userDid);
          if (
            !sessionId.startsWith('$') ||
            !roomId ||
            session.roomId !== roomId
          )
            throw new ChannelError(
              404,
              'Oracle session not found',
              'session_not_found',
            );
          if (!(await this.roomIsEncrypted(roomId)))
            throw new ChannelError(
              409,
              "The user's oracle room must be encrypted",
              'room_not_encrypted',
            );
        },
        // A new request only (a poll of an existing run is never refused
        // for it); checked again as the run starts. A held delegation
        // inside the margin re-reads the deposited room state first.
        requireDelegation: async (identity) => {
          try {
            requireChannelDelegation(
              this.delegations.get(identity.userDid),
              Math.floor(Date.now() / 1000),
            );
          } catch {
            await this.hydrateDelegation(identity.userDid, {
              minRemainingSeconds: CHANNEL_DELEGATION_MIN_REMAINING_SECONDS,
            });
            requireChannelDelegation(
              this.delegations.get(identity.userDid),
              Math.floor(Date.now() / 1000),
            );
          }
        },
        gateTurn: async (identity, input, sessionId) => {
          const refused = await this.gateTurn({
            identity,
            trigger: input.event
              ? 'channel-event'
              : input.notice
                ? 'channel-notice'
                : 'channel',
            client: 'channel',
            requestId: input.requestId,
            ...(sessionId ? { sessionId } : {}),
            channel: {
              provider: input.provider,
              bindingId: input.bindingId,
              bindingRevision: input.bindingRevision,
            },
            hasAttachments: Boolean(input.attachments?.length),
          });
          if (!isGateRefusal(refused)) return platformModelsOf(refused);
          // The refusal's status, message, code (as `reason`) and details.
          throw channelTurnRefusedError(refused.refusal);
        },
        stopRuns: (runIds) => this.runs!.abortByIds(runIds),
        describeSessions: async (sessionIds) => {
          const found = await this.sessions!.summaries(sessionIds);
          return new Map(
            [...found].map(([sessionId, session]) => [
              sessionId,
              {
                title: session.title,
                createdAt: Date.parse(session.createdAt) || 0,
                updatedAt: Date.parse(session.lastUpdatedAt) || 0,
              },
            ]),
          );
        },
        renameSession: (sessionId, title) =>
          this.sessions!.setTitle(sessionId, title),
        getRun: (runId) => this.runStore!.get(runId),
        getPlan: (runId) => this.runStore!.getPlan(runId),
        wasPruned: (runId) => this.runStore!.wasChannelRunPruned(runId),
        begin: async (runId, request) => {
          const { live } = await this.runs!.begin({
            runId,
            sessionId: request.sessionId,
            requestId: request.requestId,
            client: 'channel',
            request: this.runRequestJson(request, storedRunRequest(request)),
            multitask: 'enqueue',
          });
          this.markDirty();
          await this.requestHousekeeping(
            Date.now() + this.runConfig.keepAliveMs,
          );
          await this.ctx.storage.sync();
          this.ctx.waitUntil(live.done.catch(() => undefined));
          return live.record;
        },
        requestOf: (record) =>
          (JSON.parse(record.request) as StoredRunRequest).turn,
        mirror: (request, text, author) =>
          this.replayToRoom(request, text, author),
        changed: async () => {
          this.markDirty();
          await this.ctx.storage.sync();
        },
        scheduleRetry: (at) => this.ctx.waitUntil(this.requestHousekeeping(at)),
        keepAlive: (work) => this.ctx.waitUntil(work),
        pruneTombstones: (before, limit) =>
          this.runStore!.pruneChannelTombstones(before, limit),
        routing: {
          mode: channelRouting.CHANNEL_SEMANTIC_ROUTING,
          bindings: channelRouting.CHANNEL_SEMANTIC_ROUTING_BINDINGS.split(',')
            .map((binding) => binding.trim())
            .filter(Boolean),
          minProbability:
            channelRouting.CHANNEL_SEMANTIC_ROUTING_MIN_PROBABILITY,
          // Before the request has a run: reported outside a turn, under the
          // channel request's id (`metadata.request_id`, set by the caller).
          evaluator: reportingDecisions(
            this.core.decisions,
            (call, options) => {
              const meta = options?.metadata;
              const requestId = meta?.request_id;
              const sessionId = meta?.session_id;
              this.outOfTurnObserver({
                client: 'channel',
                requestId:
                  typeof requestId === 'string'
                    ? requestId
                    : crypto.randomUUID(),
                sessionId: typeof sessionId === 'string' ? sessionId : '',
              })?.(call);
            },
            () => 'routing',
          ),
          ownsSession: async (sessionId) => {
            const session = await this.sessions!.getSession(sessionId);
            const roomId = await this.resolveMainRoomId(userDid);
            return Boolean(
              sessionId.startsWith('$') && roomId && session?.roomId === roomId,
            );
          },
          observe: (observation) =>
            console.log(`[channel-routing] ${JSON.stringify(observation)}`),
        },
      });

      const core = this.core;
      // Boot-time plugin hooks + collision checks, once per object (memoised).
      await core.warm();

      const maxTasks = Number(core.validatedEnv.TASKS_MAX_PER_USER);
      const minCron = Number(core.validatedEnv.TASKS_MIN_CRON_INTERVAL_SEC);
      this.taskScheduler = await createTaskScheduler({
        db: liveDb,
        userDid,
        oracleDid: env.ORACLE_DID,
        oracleName: core.identity.name,
        matrixUserId: await this.resolveMatrixUserId(userDid),
        gateway: this.gateway,
        runTurn: (req) => this.runTurn(req),
        abortTurn: (sessionId) => this.abortTurn(sessionId),
        requestAlarm: (at) => this.requestHousekeeping(at),
        turnRunLive: (taskRunId) => Boolean(this.runs?.byTaskRunId(taskRunId)),
        log: console,
        ...(Number.isFinite(maxTasks) ? { maxTasksPerUser: maxTasks } : {}),
        ...(Number.isFinite(minCron) ? { minCronIntervalSec: minCron } : {}),
      });
      if (this.taskScheduler) {
        const next = await this.taskScheduler.nextWakeAt().catch(() => null);
        if (next !== null)
          await this.requestHousekeeping(Math.max(next, Date.now() + 1000));
      }

      // Runs a previous incarnation left in flight: schedule their recovery
      // (attempts run from the alarm, never inside this boot).
      try {
        await this.runs.recoverOrphans();
        this.runRecoveryFailed = false;
      } catch (err) {
        this.runRecoveryFailed = true;
        console.error(
          `[user-do] run recovery scan failed for ${userDid}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      // Nothing left in flight: a cold poll of `GET /runs/active` may skip
      // the boot until this or a later instance creates a run.
      const runsMarked = await this.ctx.storage.get<boolean>(
        META_RUNS_MAYBE_ACTIVE,
      );
      if (!this.runRecoveryFailed && this.runs.size === 0) {
        if (runsMarked !== false)
          await this.ctx.storage.put(META_RUNS_MAYBE_ACTIVE, false);
        this.runsMarkedActive = false;
      } else {
        this.runsMarkedActive = runsMarked === true;
      }

      // Resume (or start) legacy-blob compaction in the background: files
      // imported from the Node runtime arrive with uncompressed blobs.
      this.compactDone ??=
        (await this.ctx.storage.get<boolean>(META_COMPACT_DONE)) ?? false;
      if (!this.compactDone) await this.requestHousekeeping(Date.now() + 3000);

      // Provider selection: `core.llm` is the OpenRouter adapter built from
      // the validated base env; `LLM_PROVIDER=nebius` (read from the raw
      // Worker env — it is not part of the base schema) swaps in the Nebius
      // adapter for this object's ambient services.
      const llm: LlmAdapter =
        env.LLM_PROVIDER === 'nebius'
          ? createLlmAdapter(llmEnvFromWorkerEnv(env), console)
          : core.llm;

      this.preferences = new UserPreferencesStore(this.gateway, {
        logger: console,
      });
      this.workStatus = new WorkStatusProducer({
        postEvent: (roomId, type, content, opts) =>
          this.gateway.sendEvent(
            roomId,
            type,
            JSON.stringify(content),
            opts ?? {},
          ),
        logger: console,
      });
      this.ambient = createAmbientServices({
        ...(this.hubActionStore && this.hubActionClient
          ? {
              hubActions: {
                capabilities: (opts) =>
                  opts?.turn
                    ? this.turnHubCapabilities()
                    : this.cachedHubCapabilities(),
                options: (input) => this.hubActionOptions(input),
                request: (input: {
                  ownerDid: string;
                  sessionId: string;
                  runId: string;
                  requestId: string;
                  provider: string;
                  bindingId: string;
                  bindingRevision: number;
                  requestKey: string;
                  operation: ActionOperationV1;
                }) => this.requestHubAction(input),
                chainTransaction: (input) =>
                  this.chainTransactionHubAction(input),
                status: (
                  ownerDid: string,
                  actionId: string,
                  opts?: { timeoutMs?: number },
                ) => this.hubActionStatusForTool(ownerDid, actionId, opts),
              },
            }
          : {}),
        actionProposals: {
          create: (subject) => this.prepareActionProposal(subject),
          prepareTopic: (input) => this.prepareTopicProposal(input),
        },
        ...(this.taskScheduler ? { tasks: this.taskScheduler.surface } : {}),
        preferences: this.preferences,
        kv: new SqliteUserKv(liveDb),
        frontend: this.realtime.frontend,
        config: core.validatedEnv,
        identity: core.identity,
        availablePlugins: core.availablePlugins,
        llm,
        decisions: core.decisions,
        logger: console,
        storage: this.ctx.storage,
        gateway: this.gateway,
        ucan,
        delegationFor: (did) => this.delegations.get(did),
        events: this.events,
        secrets: createSecretsAdapter(secretsService),
        background: (work) => this.ctx.waitUntil(work),
        ...(core.plugins.some((plugin) => typeof plugin.onWake === 'function')
          ? { requestWake: (at: number) => this.requestPluginWake(at) }
          : {}),
      });
      this.capabilityRouter = createCapabilityRouter({
        evaluator: core.decisions,
        logger: console,
        background: (work) => this.ctx.waitUntil(work),
      });
    }

    /**
     * IXO VFS is the system of record for the user's file. The Matrix room
     * media copy is a read-only LEGACY source: consulted only when VFS has no
     * file yet (users coming from the Node runtime), migrated into VFS on
     * first touch, never written again. `OWNER_STORE=matrix` remains as an
     * explicit legacy/dev override (e.g. environments with no VFS worker).
     */
    private async createOwnerStore(userDid: string): Promise<OwnerStore> {
      const env = this.env;
      const storageKey = await checkpointStorageKey(userDid, env.ORACLE_DID);
      const matrixStore = new MatrixMediaOwnerStore({
        gateway: this.gateway,
        userDid,
        storageKey,
      });
      if (env.OWNER_STORE === 'matrix') return matrixStore;

      const network = env.NETWORK ?? 'devnet';
      if (!this.ucan) throw new Error('ucan service not initialised');
      const vfsStore = new IxoVfsOwnerStore({
        ucan: this.ucan,
        userDid,
        oracleDid: env.ORACLE_DID,
        vfsBaseUrl:
          env.VFS_BASE_URL ??
          VFS_DEFAULT_BASE_URLS[network] ??
          VFS_DEFAULT_BASE_URLS.devnet!,
        // The user's one delegation to this oracle — hydrated by `ready()`
        // before boot, replaced at once by `setDelegation` / `clearDelegation`.
        delegation: () => this.delegations.get(userDid)?.raw,
      });
      this.legacyKeyGuard = new LegacyKeyMissingGuard({
        storage: this.ctx.storage,
        check: () => matrixStore.checkSnapshotKey(),
        storageKey,
        identity: {
          // The configured network, not the VFS URL fallback above: the
          // record and its alerts name no network rather than a guessed one.
          network: env.NETWORK ?? null,
          oracleDid: env.ORACLE_DID,
          oracleName: this.core.identity.name,
          userDid,
          runtimeVersion: RUNTIME_VERSION,
        },
      });
      return new MigratingOwnerStore({
        primary: vfsStore,
        legacy: matrixStore,
        keyMissing: this.legacyKeyGuard,
        checkLegacyKey: () => matrixStore.checkSnapshotKey(),
      });
    }

    /**
     * After a boot: if this user's legacy copy was found undecryptable for
     * good (`LegacyKeyMissingGuard`), copy the recovery record into their
     * database — it travels to their file storage with the next save — and
     * send the Slack alert the record still owes. Neither can fail the boot:
     * the record in Durable Object storage is the source of truth, and both
     * are tried again on every boot until done.
     */
    private async settleLegacyKeyRecord(
      liveDb: DoSqliteDatabase,
    ): Promise<void> {
      const guard = this.legacyKeyGuard;
      if (!guard) return;
      try {
        const record = await guard.record();
        if (!record) return;
        if (!record.mirroredAt) {
          await new SqliteUserKv(liveDb).set(
            LEGACY_HISTORY_KV.namespace,
            LEGACY_HISTORY_KV.key,
            {
              decision: record.decision,
              network: record.network,
              oracleDid: record.oracleDid,
              current: record.current,
              earlier: record.earlier,
              importedAt: record.imported?.at ?? null,
            },
          );
          await guard.markMirrored();
        }
        const owed =
          !record.alert.deliveredAt ||
          (record.imported !== null && !record.imported.alert.deliveredAt);
        if (!owed) return;
        const webhook = this.env.SLACK_ALERT_WEBHOOK_URL;
        if (!webhook) {
          console.error(
            `[user-do] legacy history alert for ${record.userDid} NOT sent: SLACK_ALERT_WEBHOOK_URL is not set (the next boot tries again)`,
          );
          return;
        }
        void guard
          .deliverAlerts((text) => postSlackAlert(webhook, text))
          .catch((err: unknown) => {
            console.error(
              `[user-do] legacy history alert failed: ${err instanceof Error ? err.message : String(err)}`,
            );
          });
      } catch (err) {
        console.error(
          `[user-do] legacy history record could not be settled (the next boot tries again): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    /**
     * Forget every handle on the working copy, so the next request boots
     * afresh (and imports the owner copy into an empty file).
     */
    private dropInMemoryState(): void {
      this.db = null;
      this.saver = null;
      this.sessions = null;
      this.matrixLedger = null;
      this.runStore = null;
      this.channelTurns = null;
      this.feedbackMarkers = null;
      this.nextPrompts = null;
      this.runs = null;
      this.resultStore = null;
      this.artifacts = null;
      this.actionProposals = null;
      this.hubActionStore = null;
      this.hubActionClient = null;
      this.hubCapabilities = null;
      this.hubCapabilitiesFailure = null;
      this.hubTurnCapabilitiesRead = null;
      this.lastHubOptions = null;
      this.topicProposals = null;
      this.attachmentTextCache = null;
      this.channelAttachmentLinks = null;
      this.domainContextStore = null;
      // Its store is bound to the database just dropped: a caller that sees
      // no scheduler boots again instead of reading a closed connection.
      this.taskScheduler = null;
      this.sessionRooms.clear();
      this.mainRoomId = null;
      this.ambient = null;
      this.secretsService = null;
      this.byo = null;
      this.initPromise = null;
      this.reloadedFromOwnerStore = false;
    }

    /**
     * Still idle after the idle tick's awaits: the same working copy, nothing
     * written or uploading, no run, and no request since (every request
     * records its access in `ready()`, in memory at once).
     */
    private async stillIdle(db: DoSqliteDatabase): Promise<boolean> {
      const lastAccess = await this.lastAccess(Date.now());
      return (
        this.db === db &&
        !this.dirty &&
        !this.flushInFlight &&
        (this.runs?.size ?? 0) === 0 &&
        Date.now() - lastAccess > IDLE_EVICT_MS
      );
    }

    /** Drop the working copy entirely; the caller reopens/reboots afterwards. */
    private async wipeWorkingCopy(db: DoSqliteDatabase | null): Promise<void> {
      if (db) {
        await db.close().catch(() => undefined);
      }
      const tier = this.tierOptions();
      await DoSqliteDatabase.wipe(this.ctx, DB_FILE, tier ? { tier } : {});
      await this.ctx.storage.delete([
        META_OWNER_ETAG,
        META_LAST_CHECKSUM,
        META_LAST_FLUSH,
        META_FLUSH_AT,
        META_UPLOADED_GEN,
        META_FLUSH_FAILURES,
        META_FLUSH_WAITS_FOR_DELEGATION,
        META_LAST_VACUUM,
        META_OPENING_NEXT_PROMPT,
      ]);
      this.openingSuggestion = null;
      this.openingDeletions += 1;
      this.flushAt = null;
    }

    /**
     * `CHUNK_CACHE_BYTES` → the VFS clean-chunk budget for this object, and
     * the R2 page tier when the script binds `TIER_BUCKET` (the object's id
     * is its key prefix; the knobs are documented in `contracts.ts`).
     */
    private sqliteOpenOptions(): DoSqliteOpenOptions {
      const bytes = parseChunkCacheBytes(this.env.CHUNK_CACHE_BYTES, (m) =>
        console.warn(`[user-do] ${m}`),
      );
      const tier = this.tierOptions();
      return { cachePages: cachePagesForBytes(bytes), ...(tier && { tier }) };
    }

    private tierOptions(): PageTierOptions | undefined {
      const bucket = this.env.TIER_BUCKET;
      if (!bucket) return undefined;
      const warn = (m: string): void => console.warn(`[user-do] ${m}`);
      const hotBudgetBytes = parseByteSize(this.env.TIER_HOT_BUDGET_BYTES, {
        name: 'TIER_HOT_BUDGET_BYTES',
        fallback: DEFAULT_TIER_HOT_BUDGET_BYTES,
        min: 1024 * 1024,
        max: 1024 * 1024 * 1024,
        warn,
      });
      const periods = Number(this.env.TIER_EVICT_AFTER_PERIODS);
      const periodMs = Number(this.env.TIER_PERIOD_MS);
      return {
        bucket,
        prefix: this.ctx.id.toString(),
        hotBudgetBytes,
        ...(Number.isInteger(periods) &&
          periods >= 1 && { evictAfterPeriods: periods }),
        ...(Number.isFinite(periodMs) && periodMs >= 1000 && { periodMs }),
      };
    }

    /**
     * Stream an owner copy into the working copy and record what it is:
     * upstream etag, its checksum, and the VFS generation that now matches
     * the upstream file (so the next flush knows there is nothing to send
     * until a turn writes). Returns the byte length imported.
     */
    private async adoptOwnerCopy(
      db: DoSqliteDatabase,
      copy: OwnerCopy,
    ): Promise<number> {
      const bytes = await db.importFromStream(copy.stream);
      await this.ctx.storage.put(META_OWNER_ETAG, copy.etag);
      if (copy.fromLegacy) {
        // Streamed in from the legacy Matrix media, not in the system of
        // record yet: forget any earlier upload markers so the flush that
        // `ready()` runs next (`pendingLegacyMigration`) actually sends it,
        // and forget "no legacy copy, stop looking" — a copy evidently
        // exists now, and the flush must be able to redact it.
        await this.ctx.storage.delete([
          META_LAST_CHECKSUM,
          META_UPLOADED_GEN,
          META_LEGACY_CLEARED,
          META_LEGACY_UNUSABLE,
        ]);
        this.markDirty();
        this.pendingLegacyMigration = { bytes };
        await this.legacyKeyGuard?.noteLegacyImported(copy.etag);
        return bytes;
      }
      await this.ctx.storage.put(META_LAST_CHECKSUM, await db.checksum());
      await this.ctx.storage.put(META_UPLOADED_GEN, db.writeGeneration);
      return bytes;
    }

    /**
     * Whether the upstream copy provably holds the working copy's content:
     * nothing was written since the last successful upload AND the file
     * still hashes to what was uploaded. A working copy that never ran a
     * turn holds nothing worth keeping either way.
     */
    private async ownerCopyIsCurrent(db: DoSqliteDatabase): Promise<boolean> {
      if (this.dirty) return false;
      const uploadedGen = await this.ctx.storage.get<number>(META_UPLOADED_GEN);
      const lastChecksum =
        await this.ctx.storage.get<string>(META_LAST_CHECKSUM);
      if (lastChecksum === undefined) return !(await this.hasLocalTurns(db));
      // Objects that last flushed before generations were recorded verify
      // by hash alone; everyone else gets the cheap generation gate first.
      if (uploadedGen !== undefined && uploadedGen !== db.writeGeneration)
        return false;
      return (await db.checksum()) === lastChecksum;
    }

    /** Whether the working copy holds a checkpoint — none means no turn ever ran here. */
    private async hasLocalTurns(db: DoSqliteDatabase): Promise<boolean> {
      const row = await db
        .get<{ one: number }>('SELECT 1 AS one FROM checkpoints LIMIT 1')
        .catch(() => undefined);
      return row !== undefined;
    }

    /**
     * Whether the working copy holds writes the owner store has not seen:
     * marked dirty (in memory or on disk), or written past the generation
     * of the last upload (`decideBootDirty`).
     */
    private async unflushedLocalWrites(db: DoSqliteDatabase): Promise<boolean> {
      const got = await this.ctx.storage.get<unknown>([
        META_DIRTY,
        META_UPLOADED_GEN,
      ]);
      const decision = decideBootDirty({
        dirtyInMemory: this.dirty,
        dirtyFlag: got.get(META_DIRTY),
        uploadedGen: got.get(META_UPLOADED_GEN),
        writeGeneration: db.writeGeneration,
      });
      return (
        decision === 'already-dirty' ||
        decision === 'flagged' ||
        decision === 'behind-upload'
      );
    }

    /**
     * The working copy holds writes the owner store has not seen: persist the
     * mark and make sure the upload is scheduled. Free once the copy is dirty
     * with a known deadline — the alarm armed for it only ever moves earlier,
     * and the tick that serves it re-arms whatever it leaves pending.
     */
    private markDirty(): void {
      // Every write to the working copy lands here: its size point is due
      // when the throttle allows, not only at the daily flush.
      this.sizeReporter.report();
      if (this.dirty && typeof this.flushAt === 'number') return;
      if (!this.dirty) void this.ctx.storage.put(META_DIRTY, true);
      this.dirty = true;
      void this.armFlush(Date.now() + FLUSH_DEBOUNCE_MS);
    }

    /**
     * Record the flush deadline and arm the alarm for it. An earlier
     * deadline already on disk wins, so a burst of writes uploads once,
     * `FLUSH_DEBOUNCE_MS` after the first of them, never later.
     */
    private async armFlush(at: number): Promise<void> {
      const existing =
        typeof this.flushAt === 'number'
          ? this.flushAt
          : await this.ctx.storage.get<number>(META_FLUSH_AT);
      const deadline =
        typeof existing === 'number' && existing <= at ? existing : at;
      this.flushAt = deadline;
      if (deadline !== existing)
        await this.ctx.storage.put(META_FLUSH_AT, deadline);
      await this.requestHousekeeping(deadline);
    }

    /**
     * After a failed upload: the next attempt is `at`, replacing the deadline
     * that just came due (which would otherwise make every wake retry).
     */
    private async scheduleFlushRetry(at: number): Promise<void> {
      this.flushAt = at;
      await this.ctx.storage.put(META_FLUSH_AT, at);
      await this.requestHousekeeping(at);
    }

    private alarmArm: Promise<void> = Promise.resolve();

    /**
     * Arm the alarm for a deadline the full housekeeping tick serves (a
     * flush, its retry, a task, compaction, a run's keep-alive or recovery),
     * and lower the stored housekeeping deadline to it: the heartbeat fast
     * path trusts that value, and a deadline it does not know of would wait
     * for as long as a socket stays attached. Serialised with every other
     * arm.
     */
    private requestHousekeeping(at: number): Promise<void> {
      this.housekeepingFloor = Math.min(this.housekeepingFloor, at);
      this.alarmArm = this.alarmArm
        .catch(() => {})
        .then(async () => {
          const stored =
            await this.ctx.storage.get<number>(META_HOUSEKEEPING_AT);
          if (typeof stored === 'number' && stored > at)
            await this.ctx.storage.put(META_HOUSEKEEPING_AT, at);
          const existing = await this.ctx.storage.getAlarm();
          if (existing === null || existing > at)
            await this.ctx.storage.setAlarm(at);
        });
      return this.alarmArm;
    }

    /** Arm the object's single alarm no later than `at` (multiplexed). */
    private requestAlarm(at: number): Promise<void> {
      this.alarmArm = this.alarmArm
        .catch(() => {})
        .then(async () => {
          const existing = await this.ctx.storage.getAlarm();
          if (existing === null || existing > at)
            await this.ctx.storage.setAlarm(at);
        });
      return this.alarmArm;
    }

    /**
     * One alarm, three clients: owner-store flush (debounced), the task
     * scheduler (when active), and week-idle eviction. Each tick runs what is
     * due and re-arms at the earliest future deadline.
     */
    async alarm(): Promise<void> {
      // Gateway work waiting for a fresh invocation runs under this alarm
      // from here on (fresh-invocation.ts). First, before any await.
      const released = this.freshInvocations.release();
      this.alarmsRunning += 1;
      try {
        await this.alarmTick(released);
      } finally {
        this.alarmsRunning -= 1;
      }
    }

    /** Alarm handlers in progress (the gate cannot get a new one meanwhile). */
    private alarmsRunning = 0;

    private async alarmTick(released: number): Promise<void> {
      // Realtime heartbeat first, on the bare object: a round only needs
      // the hibernated sockets and their attachments. When nothing else is
      // due yet, re-arm and return WITHOUT opening the database — that is
      // what lets a user with an open tab cost a few milliseconds every
      // PING_INTERVAL_MS instead of a resident object. A wake for the gate
      // only runs the round when it is due.
      const wakeAt = Date.now();
      let nextPingAt: number | null = null;
      if (this.ctx.getWebSockets().length > 0) {
        const due = released > 0 ? this.realtime.nextPingAt() : null;
        nextPingAt =
          due !== null && due > wakeAt + 1000 ? due : this.realtime.pingTick();
      }
      const housekeepingAt =
        await this.ctx.storage.get<number>(META_HOUSEKEEPING_AT);
      // Runs in flight in THIS instance need the keep-alive re-armed; a
      // recovery attempt that came due needs starting. Both are cheap and
      // do not open the database on a bare object (the coordinator only
      // exists once the object booted).
      const keepAliveAt = this.runs?.keepAliveDeadline(wakeAt) ?? null;
      const recoveryAt = this.runs?.nextRecoveryAt() ?? null;
      // An evicted object (no working copy, no housekeeping deadline) with
      // no socket is only woken for action-card draft retention: prune on
      // the bare object instead of importing the owner copy, and re-arm.
      if (
        !this.db &&
        nextPingAt === null &&
        keepAliveAt === null &&
        recoveryAt === null &&
        (await this.ctx.storage.get<boolean>(META_RETENTION_WAKE)) === true
      ) {
        const next = await this.bareInteractionRetention();
        if (next !== null) await this.requestAlarm(next);
        else await this.ctx.storage.delete(META_RETENTION_WAKE);
        return;
      }
      if (this.runs && recoveryAt !== null && recoveryAt <= wakeAt + 1000) {
        // A store error here must not reject the alarm: the tick below (or
        // the re-arm) still has to run.
        try {
          await this.runs.resumeDue(wakeAt);
        } catch (err) {
          console.error(
            `[user-do] run recovery tick failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      if (
        nextPingAt !== null &&
        housekeepingAt !== undefined &&
        housekeepingAt > wakeAt + 1000 &&
        keepAliveAt === null &&
        (recoveryAt === null || recoveryAt > wakeAt + 1000)
      ) {
        await this.requestAlarm(
          Math.min(nextPingAt, housekeepingAt, recoveryAt ?? Infinity),
        );
        return;
      }
      // A wake armed only to hand gateway work a fresh invocation: when
      // nothing else is due, re-arm for what is and skip the full tick.
      if (
        released > 0 &&
        housekeepingAt !== undefined &&
        housekeepingAt > wakeAt + 1000 &&
        (keepAliveAt === null || keepAliveAt > wakeAt + 1000) &&
        (recoveryAt === null || recoveryAt > wakeAt + 1000) &&
        (nextPingAt === null || nextPingAt > wakeAt + 1000)
      ) {
        await this.requestAlarm(
          Math.min(
            housekeepingAt,
            keepAliveAt ?? Infinity,
            recoveryAt ?? Infinity,
            nextPingAt ?? Infinity,
          ),
        );
        return;
      }
      // The same for a bare object (evicted or never booted, so no
      // housekeeping deadline): the gate's wake must not boot it — the room
      // turn boots it itself; a group summary needs no user file.
      if (
        released > 0 &&
        !this.db &&
        housekeepingAt === undefined &&
        keepAliveAt === null &&
        recoveryAt === null &&
        nextPingAt === null
      )
        return;

      // A full tick from here on. Deadlines armed while it runs (the boot
      // below included) are kept by the housekeeping write at its end.
      this.housekeepingFloor = Infinity;

      // Alarms routinely wake an EVICTED object: no db, no task scheduler,
      // dirty flag gone. Boot from the persisted identity first — a tick on
      // the un-booted object would skip every client and re-arm at the idle
      // horizon, silently dropping pending task runs and flushes. The boot
      // is not a request: it records no access.
      if (!this.db) {
        const storedDid = await this.ctx.storage.get<string>(META_USER_DID);
        if (storedDid) {
          try {
            await this.ready({ userDid: storedDid }, { recordAccess: false });
          } catch (err) {
            console.error(
              `[user-do] alarm boot failed for ${storedDid}: ${err instanceof Error ? err.message : String(err)}`,
            );
            // State exists but could not be opened — retry soon instead of
            // falling through to a schedulerless re-arm.
            await this.requestHousekeeping(Date.now() + 60_000);
            return;
          }
        }
      }
      if (
        this.db &&
        !this.dirty &&
        (await this.ctx.storage.get<boolean>(META_DIRTY)) === true
      ) {
        this.dirty = true;
      }

      const now = Date.now();
      const deadlines: number[] = [];

      // Durable runs: start the recovery attempts that are due (the boot
      // above may have just scheduled them), then keep the alarm inside the
      // keep-alive horizon while anything executes.
      if (this.runs) {
        try {
          await this.runs.resumeDue(now);
        } catch (err) {
          console.error(
            `[user-do] run recovery tick failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        const keepAlive = this.runs.keepAliveDeadline(now);
        if (keepAlive !== null) deadlines.push(keepAlive);
        const nextRecovery = this.runs.nextRecoveryAt();
        if (nextRecovery !== null)
          deadlines.push(Math.max(nextRecovery, now + 1000));
      }

      // The last real request, stored for the next instance before anything
      // is decided on it.
      await this.persistAccess();
      const lastAccess = await this.lastAccess(now);
      const idle = now - lastAccess > IDLE_EVICT_MS;

      // Owner-store flush: only when its own deadline is due, or the copy
      // is about to be evicted below. A wake for anything else (a run's
      // keep-alive, a heartbeat round that fell through, a compaction or
      // tier re-arm) leaves a dirty copy alone — the upload is a full-file
      // transfer and is meant to happen once a day, not once a turn.
      const flush = decideFlush({
        dirty: this.dirty && this.db !== null,
        flushAt: await this.ctx.storage.get<number>(META_FLUSH_AT),
        now,
        idle,
        waitingForDelegation:
          (await this.ctx.storage.get<unknown>(
            META_FLUSH_WAITS_FOR_DELEGATION,
          )) !== undefined,
      });
      if (flush.action === 'flush') {
        try {
          await this.flushToOwnerStore();
        } catch (err) {
          console.error(
            `[user-do] flush failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
          );
          // `flushOnce` arms the retry on an upload failure; anything that
          // failed before the upload gets the same retry window here. A
          // missing delegation is not retried: the copy waits for one.
          if (!(err instanceof VfsNoDelegationError)) {
            await this.scheduleFlushRetry(now + FLUSH_RETRY_DELAY_MS);
            deadlines.push(now + FLUSH_RETRY_DELAY_MS);
          }
        }
      } else if (flush.action === 'wait') {
        deadlines.push(Math.max(flush.at, now + 1000));
      }

      // Plugins' wakes (`onWake`): run when due. A later one is armed after
      // the eviction decision below: it is no reason to keep an idle copy.
      let pluginWakeAt: number | null = null;
      try {
        pluginWakeAt = await this.pluginWakeTick(now);
      } catch (err) {
        console.error(
          `[user-do] plugin wake tick failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      if (this.taskScheduler) {
        let next: number | null;
        try {
          next = await this.taskScheduler.onAlarm(now);
        } catch (err) {
          console.error(
            `[user-do] task scheduler tick failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
          );
          next = await this.taskScheduler.nextWakeAt().catch(() => null);
        }
        if (next !== null) deadlines.push(Math.max(next, now + 1000));
      }

      // Channel requests: retry the user's oracle room mirrors that are due, and
      // prune (bounded) receipts that never started a run and old run
      // tombstones (channels/turns.ts).
      if (this.channelTurns) {
        try {
          const next = await this.channelTurns.housekeeping();
          if (next !== null) deadlines.push(Math.max(next, now + 1000));
        } catch (err) {
          console.error(
            `[user-do] channel housekeeping failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      // Session history the memory engine does not have yet and no live
      // trigger is coming for: a few sessions per tick, in the background.
      // Before the eviction check, so a person who went quiet is uploaded
      // before their copy goes (its deadline keeps the copy meanwhile).
      try {
        const historyAt = await this.historyCatchUp();
        if (historyAt !== null) deadlines.push(Math.max(historyAt, now + 1000));
      } catch (err) {
        console.warn(
          `[user-do] history catch-up failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      // Action cards: look up recorded transactions the chain has not
      // confirmed yet, close cards claimed and never executed, post the
      // receipts that are due, drop old cards. It runs after the flush and
      // the task scheduler (a slow chain RPC must not delay a user's task)
      // under one wall budget, and before the eviction check (its deadline
      // keeps the copy). One bad row must not stop what follows, so the tick
      // is guarded like its neighbours.
      try {
        const actionAt = await this.tickActionProposals();
        if (actionAt !== undefined)
          deadlines.push(Math.max(actionAt, now + 1000));
      } catch (err) {
        console.error(
          `[user-do] action proposal tick failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
        );
        deadlines.push(now + 60_000);
      }

      // Legacy-blob compaction: one bounded batch per tick until the whole
      // file is codec-compressed (see sqlite/blob-compactor.ts). A flush in
      // flight holds a snapshot of the file, which the compactor's swap-in
      // cannot replace — a large migration flush (streamed, seconds long)
      // routinely overlaps the first tick, so wait for it instead of erroring.
      if (this.db && this.flushInFlight) {
        deadlines.push(now + 5000);
      } else if (this.db) {
        try {
          if (await this.compactionTick(this.db)) deadlines.push(now + 2000);
        } catch (err) {
          console.error(
            `[user-do] blob compaction tick failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
          );
          deadlines.push(now + 60_000);
        }
      }

      // Free-page reclaim on a quiet object (policy in sqlite/vacuum-policy.ts):
      // runs after the flush above so the upload holds the pre-rebuild file,
      // and marks dirty so the smaller file goes up on the next tick.
      if (this.db && !this.dirty) {
        const next = await this.vacuumTick(this.db, now, lastAccess);
        if (next !== null) deadlines.push(next);
      }

      // Expired ambient blobs (`blob:` keys), one page per tick while a
      // sweep is under way, a new sweep at most hourly (a page read loads
      // the whole values, and blobs live a day at most). Its follow-up is
      // no reason to keep an idle copy: it is armed after the eviction
      // decision below.
      let blobSweepPending = false;
      if (
        this.blobSweepCursor !== null ||
        this.lastBlobSweepAt === null ||
        now - this.lastBlobSweepAt >= BLOB_SWEEP_INTERVAL_MS
      ) {
        if (this.blobSweepCursor === null) this.lastBlobSweepAt = now;
        try {
          const swept = await sweepExpiredBlobs(
            this.ctx.storage,
            this.blobSweepCursor ? { startAfter: this.blobSweepCursor } : {},
          );
          this.blobSweepCursor = swept.next;
          blobSweepPending = swept.next !== null;
        } catch (err) {
          console.warn(
            `[user-do] blob sweep failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      // Action-card drafts past retention: one bounded batch per tick, so a
      // user who stopped preparing cards still loses expired draft values.
      // Its follow-up is no reason to keep an idle copy either.
      if (this.userDid) {
        try {
          await new ActionInteractionStore(this.ctx.storage, {
            oracleDid: this.env.ORACLE_DID,
            userDid: this.userDid,
          }).prune();
        } catch (err) {
          console.warn(
            `[action-interactions] retention tick failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      // Idle housekeeping: a user silent for five days loses the cached
      // pages — their file is safe upstream, and we stop paying to store a
      // copy. Never evict while tasks are scheduled: their runs ARE
      // activity. The flush above ran first; the wipe additionally verifies
      // the upstream copy matches the working copy, else the copy stays
      // until it does. The R2 tier's next pass is no reason to stay: the
      // wipe deletes the object's R2 prefix with the working copy.
      if (
        idle &&
        !this.dirty &&
        this.db &&
        deadlines.length === 0 &&
        (this.runs?.size ?? 0) === 0 &&
        // Gateway work released by this alarm or waiting for the next one
        // has not booted the object yet (it records no access until then).
        released === 0 &&
        this.freshInvocations.pending === 0
      ) {
        const db = this.db;
        const outcome = await evictIdleWorkingCopy({
          ownerCopyIsCurrent: () => this.ownerCopyIsCurrent(db),
          stillIdle: async () =>
            this.freshInvocations.pending === 0 && (await this.stillIdle(db)),
          dropHandles: () => this.dropInMemoryState(),
          wipe: () => {
            const wipe = this.wipeWorkingCopy(db);
            this.evicting = wipe
              .catch(() => undefined)
              .finally(() => {
                this.evicting = null;
              });
            return wipe;
          },
        });
        if (outcome === 'evicted') {
          await this.ctx.storage.delete(META_HOUSEKEEPING_AT);
          // A plugin's pending wake does not outlive the copy: its rows
          // travel with the owner copy and its next hook resumes the work.
          await this.ctx.storage.delete(META_PLUGIN_WAKE_AT);
          // Action-card drafts outlive the working copy: their retention
          // still needs a wake (handled on the bare object, see alarm()).
          const retentionAt = await this.interactionRetentionAt();
          // An attached (idle) socket still needs its heartbeat rounds.
          if (nextPingAt !== null)
            await this.requestAlarm(
              Math.min(nextPingAt, retentionAt ?? Infinity),
            );
          // A request that waited on the wipe has booted the object afresh
          // and armed its own deadlines (a task Start's run): keep them.
          else if (this.initPromise === null) {
            if (retentionAt !== null) {
              await this.ctx.storage.put(META_RETENTION_WAKE, true);
              await this.requestAlarm(retentionAt);
            } else await this.ctx.storage.deleteAlarm();
          }
          return;
        }
        if (outcome === 'not-current') {
          // Waiting for a delegation, the copy stays until one arrives (the
          // idle horizon below still wakes the object now and then).
          if (
            (await this.ctx.storage.get<unknown>(
              META_FLUSH_WAITS_FOR_DELEGATION,
            )) === undefined
          ) {
            console.warn(
              `[user-do] ${this.userDid} is idle but the owner copy is not verified current — keeping the working copy`,
            );
            deadlines.push(now + FLUSH_RETRY_DELAY_MS);
          }
        } else {
          console.log(
            `[user-do] ${this.userDid} became active during the idle check — keeping the working copy`,
          );
        }
      }

      // R2 page tier: move chunks no turn touched for a couple of days out
      // of DO storage (see sqlite/page-tier.ts). After the flush above (the
      // upload reads hot rows, not R2) and never over an in-flight one (it
      // holds a snapshot). A pass is capped; more work re-arms soon.
      if (
        this.db?.tierEnabled &&
        !this.flushInFlight &&
        (this.runs?.activeCount ?? 0) === 0
      ) {
        const next = await this.tierTick(this.db, now);
        if (next !== null) deadlines.push(next);
      }
      if (blobSweepPending) deadlines.push(now + 60_000);
      if (pluginWakeAt !== null)
        deadlines.push(Math.max(pluginWakeAt, now + 1000));

      deadlines.push(now + IDLE_EVICT_MS);
      const housekeeping = Math.min(...deadlines);
      await this.storeHousekeeping(housekeeping);
      await this.requestAlarm(
        nextPingAt === null ? housekeeping : Math.min(housekeeping, nextPingAt),
      );
    }

    /**
     * A plugin asked to be woken at `at` (`ctx.requestWake`): keep the
     * earliest requested wake and arm the alarm for it.
     */
    private async requestPluginWake(at: number): Promise<void> {
      if (!Number.isFinite(at)) return;
      const when = Math.max(Math.ceil(at), Date.now() + 1000);
      const stored = await this.ctx.storage.get<number>(META_PLUGIN_WAKE_AT);
      if (typeof stored === 'number' && stored <= when) return;
      await this.ctx.storage.put(META_PLUGIN_WAKE_AT, when);
      await this.requestHousekeeping(when);
    }

    /**
     * The plugins' wake, in a full housekeeping tick: when the requested
     * wake came due, clear it and call each plugin's `onWake` (bounded, a
     * failure logged). Returns the wake still requested (a future one, or
     * one a hook asked for again), or null.
     */
    private async pluginWakeTick(now: number): Promise<number | null> {
      // An oracle with no `onWake` plugin never reads the key.
      const plugins = this.core.plugins.filter(
        (plugin) => typeof plugin.onWake === 'function',
      );
      if (plugins.length === 0) return null;
      const at = await this.ctx.storage.get<number>(META_PLUGIN_WAKE_AT);
      if (typeof at !== 'number') return null;
      if (at > now + 1000) return at;
      await this.ctx.storage.delete(META_PLUGIN_WAKE_AT);
      const userDid = this.userDid;
      if (userDid) {
        const ctx = await this.pluginHookContext(
          {
            identity: { userDid },
            message: '',
            sessionId: '',
            client: 'matrix',
            requestId: crypto.randomUUID(),
          },
          undefined,
          new AbortController().signal,
        );
        for (const plugin of ctx ? plugins : []) {
          if (!ctx) break;
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              Promise.resolve(plugin.onWake?.(ctx)),
              new Promise((_, reject) => {
                timer = setTimeout(
                  () => reject(new Error('timed out')),
                  PLUGIN_WAKE_TIMEOUT_MS,
                );
              }),
            ]);
          } catch (err) {
            console.warn(
              `[user-do] plugin ${plugin.name}: onWake failed: ${err instanceof Error ? err.message : String(err)}`,
            );
          } finally {
            clearTimeout(timer);
          }
        }
      }
      const next = await this.ctx.storage.get<number>(META_PLUGIN_WAKE_AT);
      return typeof next === 'number' ? next : null;
    }

    /**
     * Record the next housekeeping deadline at the end of a full tick: the
     * earliest the tick found, lowered by any deadline armed while it ran
     * (an arm that lands after this write lowers it itself). Serialised
     * with the arms, so neither overwrites the other.
     */
    private storeHousekeeping(at: number): Promise<void> {
      this.alarmArm = this.alarmArm
        .catch(() => {})
        .then(async () => {
          const deadline = Math.min(at, this.housekeepingFloor);
          this.housekeepingFloor = Infinity;
          await this.ctx.storage.put(META_HOUSEKEEPING_AT, deadline);
        });
      return this.alarmArm;
    }

    /**
     * One page-tier eviction pass, at most once per `TIER_PASS_INTERVAL_MS`
     * (a pass that hit its segment cap re-arms in a minute). Returns the next
     * time a pass is due, or null when nothing is pending.
     */
    private async tierTick(
      db: DoSqliteDatabase,
      now: number,
    ): Promise<number | null> {
      const last =
        (await this.ctx.storage.get<number>(META_LAST_TIER_PASS)) ?? 0;
      if (now - last < TIER_PASS_INTERVAL_MS)
        return last + TIER_PASS_INTERVAL_MS;
      try {
        const pass = await db.tierFlush();
        await this.ctx.storage.put(META_LAST_TIER_PASS, now);
        if (pass.skipped) {
          if (pass.skipped !== 'no-tier')
            console.log(
              `[user-do] tier pass skipped for ${this.userDid}: ${pass.skipped}`,
            );
          return now + 60_000;
        }
        if (pass.evictedChunks > 0 || pass.remaining > 0) {
          console.log(
            `[user-do] tier pass for ${this.userDid}: ${pass.evictedChunks} chunks → R2 in ${pass.segmentsRewritten} segment(s), ${pass.hotRows} hot rows (${Math.round(pass.hotBytes / 1024 / 1024)} MB) kept, ${pass.remaining} segment(s) pending`,
          );
        }
        const budget = this.tierOptions()?.hotBudgetBytes;
        if (
          budget !== undefined &&
          pass.remaining === 0 &&
          pass.hotBytes > budget
        ) {
          // Everything left is recent: the user's real working set exceeds
          // the target — a sizing signal, not a failure.
          console.warn(
            `[user-do] tier hot set of ${this.userDid} is ${Math.round(pass.hotBytes / 1024 / 1024)} MB, over the ${Math.round(budget / 1024 / 1024)} MB target (all of it touched within the eviction horizon)`,
          );
        }
        return pass.remaining > 0 ? now + 60_000 : now + TIER_PASS_INTERVAL_MS;
      } catch (err) {
        console.error(
          `[user-do] tier pass failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return now + FLUSH_RETRY_DELAY_MS;
      }
    }

    /** Operator/test entry: run an eviction pass now (debug routes). */
    async tierFlush(
      opts: { force?: boolean; maxSegments?: number } = {},
    ): Promise<TierFlushResult> {
      if (!this.db) {
        const userDid =
          this.userDid ?? (await this.ctx.storage.get<string>(META_USER_DID));
        if (userDid) await this.ready({ userDid }, { recordAccess: false });
      }
      if (!this.db) throw new Error('no working copy');
      if (this.flushInFlight) await this.flushInFlight.catch(() => undefined);
      const pass = await this.db.tierFlush(opts);
      await this.ctx.storage.put(META_LAST_TIER_PASS, Date.now());
      return pass;
    }

    /**
     * One VACUUM policy check. Returns the time of a follow-up check when a
     * rebuild is wanted but the object is not quiet yet, else null.
     */
    private async vacuumTick(
      db: DoSqliteDatabase,
      now: number,
      lastAccessAt: number,
    ): Promise<number | null> {
      let usage: { pageCount: number; freelistCount: number };
      try {
        usage = await db.pageUsage();
      } catch (err) {
        console.warn(
          `[user-do] page usage unavailable for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return null;
      }
      const input = {
        now,
        lastAccessAt,
        lastVacuumAt: await this.ctx.storage.get<number>(META_LAST_VACUUM),
        dirty: this.dirty,
        exporting: this.flushInFlight !== null,
        fileBytes: db.fileSize,
        ...usage,
      };
      const verdict = shouldVacuum(input);
      if (!verdict.vacuum) {
        return vacuumWanted(input) ? now + VACUUM_IDLE_MS : null;
      }
      try {
        const { beforeBytes, afterBytes } = await db.compact();
        await this.ctx.storage.put(META_LAST_VACUUM, now);
        console.log(
          `[user-do] vacuumed ${this.userDid}: ${beforeBytes} → ${afterBytes} bytes (free share was ${(verdict.freeShare * 100).toFixed(0)}%)`,
        );
        this.markDirty();
      } catch (err) {
        console.error(
          `[user-do] vacuum failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
        );
        await this.ctx.storage.put(META_LAST_VACUUM, now);
      }
      return null;
    }

    // ── RPC surface (contracts.ts UserOracleObject) ───────────────────────

    private async interactionStore(
      identity: TurnIdentity,
      sessionId: string,
      options: { recordAccess?: boolean } = {},
    ) {
      await this.ready(identity, options);
      if (
        this.userDid !== identity.userDid ||
        !(await this.sessions?.getSession(sessionId))
      )
        throw new ActionInteractionError(404, 'not_found', 'Session not found');
      return new ActionInteractionStore(this.ctx.storage, {
        oracleDid: this.env.ORACLE_DID,
        userDid: identity.userDid,
      });
    }

    async readActionInteractionTask(
      identity: TurnIdentity,
      sessionId: string,
      taskId: string,
    ) {
      return interactionOutcome(async () => {
        // The task scheduler needs a booted object, but an open task card polls every 15 s:
        // the poll is not activity, so it never keeps an idle object from being evicted.
        await this.interactionStore(identity, sessionId, {
          recordAccess: false,
        });
        const task = this.taskScheduler
          ? await readTaskCard(this.taskScheduler.surface, taskId)
          : null;
        if (!task)
          throw new ActionInteractionError(404, 'not_found', 'Task not found');
        return JSON.stringify({ task });
      });
    }

    /**
     * The draft store without a boot: the object is addressed by the
     * caller's DID, and the stored binding is checked against it.
     */
    private async bareInteractionStore(identity: TurnIdentity) {
      const bound =
        this.userDid ?? (await this.ctx.storage.get<string>(META_USER_DID));
      if (bound && bound !== identity.userDid)
        throw new ActionInteractionError(404, 'not_found', 'Owner not found');
      return new ActionInteractionStore(this.ctx.storage, {
        oracleDid: this.env.ORACLE_DID,
        userDid: identity.userDid,
      });
    }

    async checkDispatch(identity: TurnIdentity, input: CheckDispatch) {
      return interactionOutcome(async () => {
        // Runs before every bid, claim-block and approval effect: no boot, as in checkClaimDispatch.
        const store = await this.bareInteractionStore(identity);
        return JSON.stringify(await store.checkDispatch(input));
      });
    }

    async checkClaimDispatch(
      identity: TurnIdentity,
      input: CheckClaimDispatch,
    ) {
      return interactionOutcome(async () => {
        // Every Portal claim calls this, Companion user or not, so it must
        // not boot the object (gateway, signer, SQLite, owner-copy import):
        // it only reads and writes a few keys. The object is addressed by
        // the caller's DID; the stored binding is checked without a boot.
        const store = await this.bareInteractionStore(identity);
        return JSON.stringify(await store.checkClaimDispatch(input));
      });
    }

    /** When stored action-card drafts next need retention, if any are kept. */
    private async interactionRetentionAt(): Promise<number | null> {
      const userDid =
        this.userDid ?? (await this.ctx.storage.get<string>(META_USER_DID));
      if (!userDid) return null;
      return new ActionInteractionStore(this.ctx.storage, {
        oracleDid: this.env.ORACLE_DID,
        userDid,
      })
        .nextRetentionAt()
        .catch(() => null);
    }

    /** One retention pass on an un-booted object; returns the next due time. */
    private async bareInteractionRetention(): Promise<number | null> {
      const userDid = await this.ctx.storage.get<string>(META_USER_DID);
      if (!userDid) return null;
      const store = new ActionInteractionStore(this.ctx.storage, {
        oracleDid: this.env.ORACLE_DID,
        userDid,
      });
      try {
        await store.prune();
      } catch (err) {
        console.warn(
          `[action-interactions] retention on an evicted object failed for ${userDid}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return Date.now() + 60 * 60 * 1000;
      }
      const next = await store.nextRetentionAt().catch(() => null);
      // A backlog larger than one pass resumes a minute later.
      return next === null ? null : Math.max(next, Date.now() + 60_000);
    }

    /** Drafts of a deleted chat, in bounded batches. */
    private async forgetInteractions(userDid: string, sessionId: string) {
      const store = new ActionInteractionStore(this.ctx.storage, {
        oracleDid: this.env.ORACLE_DID,
        userDid,
      });
      while ((await store.forgetSession(sessionId)) > 0);
    }

    async actionInteraction(
      identity: TurnIdentity,
      command: InteractionCommand,
    ) {
      return interactionOutcome(async () => {
        const store = await this.interactionStore(
          identity,
          command.input.sessionId,
        );
        if (
          command.kind === 'prepare' &&
          command.input.owner.kind === 'task' &&
          !(await this.taskScheduler?.surface.get(command.input.owner.taskId))
        )
          throw new ActionInteractionError(404, 'not_found', 'Task not found');
        return JSON.stringify(await store.command(command));
      });
    }

    async readActionInteraction(
      identity: TurnIdentity,
      sessionId: string,
      id?: string,
      references = false,
    ) {
      return interactionOutcome(async () => {
        // Card polls never boot the object or count as activity: they read a
        // few keys, so an open card neither imports an evicted owner copy nor
        // keeps an idle object alive. A deleted chat's drafts are deleted
        // with it, so no session lookup is needed to hide them.
        const store = await this.bareInteractionStore(identity);
        return JSON.stringify(
          await (id
            ? store.read(id, sessionId)
            : references
              ? store.listReferences(sessionId)
              : store.list(sessionId)),
        );
      });
    }

    async createSession(
      identity: TurnIdentity,
      o: { roomId?: string; sessionId?: string; markerTxnId?: string } = {},
    ): Promise<SessionSummary> {
      await this.ready(identity);
      const sessions = this.sessions!;
      // Like the Node runtime: creating a session sends the MOST RECENT
      // previous session's transcript to the memory engine, in the
      // background — the new session never waits on it. Task runs are not
      // conversations and are never indexed (`scheduleHistoryIndexing`).
      const { sessions: recent } = await sessions.listSessions(
        undefined,
        1,
        0,
        TASK_SESSION_PREFIX,
      );
      const previous = recent[0];
      if (previous) this.scheduleHistoryIndexing(previous.sessionId);
      let sessionId = o.sessionId;
      let roomId = o.roomId;
      if (!sessionId) {
        // Mirror the Node runtime: a session id IS a Matrix event id when the
        // user has an oracle room (clients rely on that for deep links).
        // `null` is the definitive "this user has no oracle room" (local id
        // below). A failing gateway is NOT that: swallowing it minted local
        // ids for users who do have rooms, and the room replays then
        // threaded on an id that is not a Matrix event id — which the
        // crypto WASM panics on. Transient failures retry, then fail the
        // request; the client retries and nothing half-exists.
        const room = roomId
          ? { roomId }
          : await retryGateway(() =>
              this.gateway.resolveUserRoom(identity.userDid),
            );
        if (room) {
          roomId = room.roomId;
          if (!o.roomId) this.mainRoomId = room.roomId;
          // The marker is a waited, non-durable send: it must never be
          // replayed after a gateway restart (its event id IS the session id,
          // an orphan marker would be a ghost session). Instead it retries
          // the same transaction id across the restart window, which the
          // homeserver deduplicates. Node fails the request on send failure;
          // so do we — no silent local id when the user has an oracle room.
          const txnId = o.markerTxnId ?? `marker-${crypto.randomUUID()}`;
          sessionId = await retryGateway(
            () =>
              this.gateway.sendText(room.roomId, NEW_CONVERSATION_TEXT, {
                priority: 'interactive',
                durable: false,
                txnId,
              }),
            {
              onRetry: (err, attempt, delayMs) =>
                console.warn(
                  `[user-do] session marker send failed (attempt ${attempt}) — retrying in ${delayMs} ms: ${
                    err instanceof Error ? err.message : String(err)
                  }`,
                ),
            },
          );
        }
      }
      sessionId ??= `s_${crypto.randomUUID()}`;
      if (o.markerTxnId) {
        const existing = await sessions.getSession(sessionId);
        if (existing) return toSummary(existing);
      }
      const row = await sessions.createSession({
        sessionId,
        roomId,
        oracleName: this.core.identity.name,
        oracleDid: this.env.ORACLE_DID,
        oracleEntityDid: this.core.identity.entityDid,
      });
      this.markDirty();
      return toSummary(row);
    }

    private async readyChannel(identity: TurnIdentity): Promise<void> {
      if (identity.ucanDelegation)
        throw new ChannelError(
          403,
          'Channel grants cannot become tool authority',
          'channel_grant_not_tool_authority',
        );
      // The shell (the only caller) checked the binding just before.
      // The 900 s margin is checked by admission, for a NEW request only
      // (and again as its run starts): a poll of a run that exists
      // answers its status whatever the delegation's state. Before a
      // COLD object boots, though, a delegation must be live (present,
      // unexpired): the boot may load the owner copy under it, and a user
      // without one must get `delegation_required`, not a boot failure.
      // Hydration reads the stored copy, then the deposited room state
      // (re-read when the stored copy is inside the margin).
      if (!this.db) {
        const live = (): boolean => {
          const held = this.delegations.get(identity.userDid);
          return (
            Boolean(held?.raw) &&
            (typeof held?.expiration !== 'number' ||
              held.expiration > Math.floor(Date.now() / 1000))
          );
        };
        if (!live())
          await this.hydrateDelegation(identity.userDid, {
            minRemainingSeconds: CHANNEL_DELEGATION_MIN_REMAINING_SECONDS,
          });
        if (!live()) throw delegationRequiredError();
      }
      try {
        await this.ready(identity);
      } catch (error) {
        // A delegation that lacks the file-storage grant over
        // `/.oracles` cannot load the owner copy: the user must
        // authorize again, exactly as without a delegation. (Boot throws
        // the failure as its RPC envelope, so it is parsed, not matched
        // by class.)
        if (parseOwnerCopyFailure(error)?.code === 'NO_VFS_DELEGATION')
          throw delegationRequiredError();
        throw error;
      }
    }

    async channelControl(
      identity: TurnIdentity,
      input: ChannelControlInput,
      requestHash: string,
    ): Promise<ChannelControlOutcome> {
      try {
        await this.readyChannel(identity);
        return {
          ok: true,
          result: await this.channelTurns!.control(
            identity,
            input,
            requestHash,
          ),
        };
      } catch (error) {
        const refusal =
          error instanceof ChannelError ? error : classifyChannelFailure(error);
        if (refusal) return channelErrorOutcome(refusal);
        throw error;
      }
    }

    async channelTurn(
      identity: TurnIdentity,
      input: ChannelTurnInput,
      requestHash: string,
    ): Promise<ChannelTurnOutcome> {
      try {
        await this.readyChannel(identity);
        return {
          ok: true,
          result: await this.withActionOutcomes(
            identity.userDid,
            await this.channelTurns!.submit(identity, input, requestHash),
          ),
        };
      } catch (error) {
        // A failure retrying cannot fix (the room refused the oracle, the
        // file storage rejected it) is a final refusal, not a 503.
        const refusal =
          error instanceof ChannelError ? error : classifyChannelFailure(error);
        if (refusal) return channelErrorOutcome(refusal);
        throw error;
      }
    }

    /**
     * One page of a web binding's conversations (`POST /channels/history`),
     * read from this object's SQLite only: the binding's own sessions, their
     * messages and the Reply Plans of runs still kept. The shell verified
     * the history grant and checked the binding with the Auth Hub. Answers
     * the page as JSON text (a plain copy across RPC).
     */
    async channelHistory(
      identity: TurnIdentity,
      input: ChannelHistoryInput,
    ): Promise<ChannelHistoryOutcome> {
      try {
        if (
          identity.channel?.bindingId !== input.bindingId ||
          identity.channel.bindingRevision !== input.bindingRevision ||
          identity.channel.provider !== input.provider
        )
          throw new ChannelError(
            403,
            'Channel identity does not match this request',
            'identity_mismatch',
          );
        await this.readyChannel(identity);
        const turns = this.channelTurns!;
        const page = await readChannelHistory(input, {
          rows: this.saver!,
          ownedSessions: () => turns.ownedSessions(input),
          replies: (sessionId, messageIds) =>
            turns.historyReplies(input.bindingId, sessionId, messageIds),
          runs: (sessionId, requestIds) =>
            turns.historyRuns(input.bindingId, sessionId, requestIds),
        });
        return {
          ok: true,
          json: JSON.stringify(page),
          items: page.items.length,
          plans: page.items.filter((item) => 'plan' in item && item.plan)
            .length,
        };
      } catch (error) {
        const refusal =
          error instanceof ChannelError ? error : classifyChannelFailure(error);
        if (refusal)
          return {
            ok: false,
            status: refusal.status,
            code: refusal.code,
            message: refusal.message,
          };
        throw error;
      }
    }

    /**
     * One file the person sent, or one document the oracle made, in a web
     * binding's history (`POST /channels/media`, `channels/media.ts`): the
     * shell verified the grant and checked the binding with the Auth Hub.
     * One read per object at a time: a second is `429 busy` at once, before
     * any boot or SQL. The slot is held until the read has ended (for a
     * file, the body's last byte, a failure, the deadline or a cancel).
     */
    async channelMedia(
      identity: TurnIdentity,
      input: ChannelMediaInput,
    ): Promise<ChannelMediaOutcome> {
      return serveChannelMedia(input.query, {
        slot: this.mediaReads,
        prepare: async () => {
          if (
            identity.channel?.bindingId !== input.bindingId ||
            identity.channel.bindingRevision !== input.bindingRevision ||
            identity.channel.provider !== input.provider
          )
            throw new ChannelError(
              403,
              'Channel identity does not match this request',
              'identity_mismatch',
            );
          try {
            await this.readyChannel(identity);
          } catch (error) {
            throw (
              (error instanceof ChannelError
                ? error
                : classifyChannelFailure(error)) ?? error
            );
          }
          const turns = this.channelTurns!;
          const links = this.channelAttachmentLinks!;
          const sessions = this.sessions!;
          return {
            ownsSession: (sessionId) =>
              turns.bindingOwnsSession(input, sessionId),
            fileRoomCopy: (sessionId, ref) =>
              links.roomCopy(sessionId, ref, input.bindingId),
            sessionRoom: async (sessionId) =>
              (await sessions.getSession(sessionId))?.roomId ?? undefined,
            // Only for a room copy recorded before its media info was kept:
            // the one call on the shared gateway object, the event's JSON.
            eventMediaInfo: (roomId, eventId, timeoutMs) =>
              this.gateway.eventMediaInfo(roomId, eventId, { timeoutMs }),
            openMedia: (mxc, signal) => this.openMatrixMedia(mxc, signal),
            decryptor: (file) => createAttachmentDecryptor(file),
            artifact: async (artifactId) => this.artifacts?.get(artifactId),
          };
        },
      });
    }

    /**
     * A poll of a channel request whose run exists, answered by a warm
     * object from SQLite without booting, admitting or waiting on the
     * admission lock. `null` when the object is cold or the request has no
     * run yet: the shell then checks the binding with the Auth Hub and
     * calls `channelTurn`. A binding revoked meanwhile is still enforced
     * where it matters: before a queued or recovered attempt executes.
     */
    async channelPoll(
      identity: TurnIdentity,
      input: ChannelTurnInput,
      requestHash: string,
    ): Promise<ChannelTurnOutcome | null> {
      if (identity.ucanDelegation || !this.initPromise || this.evicting)
        return null;
      try {
        await this.initPromise;
      } catch {
        return null;
      }
      if (this.userDid !== identity.userDid || !this.channelTurns) return null;
      const result = await this.channelTurns.poll(identity, input, requestHash);
      if (!result) return null;
      await this.recordAccess();
      return {
        ok: true,
        result: await this.withActionOutcomes(identity.userDid, result),
      };
    }

    private async withActionOutcomes(
      ownerDid: string,
      result: ChannelTurnResponse,
    ): Promise<ChannelTurnResponse> {
      if (result.status !== 'finished') return result;
      const actionOutcomes = [];
      let attempted = false;
      // Each store on its own: the other one failing to open must not hide
      // this one's cards from the poll.
      const store = this.actionProposals;
      if (store)
        for (const proposal of await store.forRun(
          ownerDid,
          result.sessionId,
          result.runId,
        )) {
          const refreshed: Awaited<ReturnType<typeof refreshActionProposal>> =
            attempted
              ? { proposal, attempted: false }
              : await refreshActionProposal(
                  store,
                  proposal,
                  this.actionProposalRpc(proposal),
                );
          attempted ||= refreshed.attempted;
          actionOutcomes.push(actionOutcome(refreshed.proposal));
        }
      const topics = this.topicProposals;
      if (topics) {
        let cards: TopicActionProposal[] = [];
        try {
          cards = await topics.forRun(ownerDid, result.sessionId, result.runId);
        } catch (error) {
          console.error(
            `[topic-actions] cards of run ${result.runId} unreadable: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        for (const proposal of cards) {
          let refreshed = proposal;
          // A card whose reference row this build cannot read is reported as
          // it stands and taken off the verification schedule; the turn
          // result is not failed over it.
          try {
            const refs = await topics.references(ownerDid, proposal.id);
            if (
              !attempted &&
              refs.length &&
              (await topics.claimVerification(ownerDid, proposal.id))
            ) {
              attempted = true;
              refreshed = await reconcileTopicReferences(
                topics,
                proposal,
                { v: 2, references: refs },
                this.topicVerificationContext(proposal),
                true,
              );
            }
          } catch (error) {
            await topics.quarantineVerification(ownerDid, proposal.id, error);
          }
          actionOutcomes.push(topicActionOutcome(refreshed));
        }
      }
      if (attempted) {
        this.markDirty();
        await this.requestHousekeeping(Date.now() + 1000);
      }
      // The gateway parses with @ixo/action-protocol 0.4.1, whose bank
      // receipt is exact: the 0.5.0 `denom`/`amountBaseUnits` fields are
      // dropped here (the owner-facing amount line comes from
      // hub_action_status instead), so the emitted shape stays 0.4.1. Every
      // other receipt goes as Auth Hub signed it, a failure's `detail`
      // included: the gateway confirms an outcome by comparing the whole
      // receipt with Auth Hub's copy. Only what the model sees drops it.
      const hubActionOutcomes = (
        await this.hubOutcomesForRun(ownerDid, result.sessionId, result.runId)
      ).map((outcome) => ({ ...outcome, receipt: v1Receipt(outcome.receipt) }));
      return {
        ...result,
        ...(actionOutcomes.length ? { actionOutcomes } : {}),
        ...(hubActionOutcomes.length ? { hubActionOutcomes } : {}),
      };
    }

    /** `hub_action_options` and a chain transaction's bank steps: version 3, with the owner's tokens. */
    private async hubActionOptions(
      input: {
        ownerDid: string;
        provider: string;
        bindingId: string;
        bindingRevision: number;
      },
      bindingChecked = false,
    ): Promise<HubActionOptionsV3> {
      const client = this.hubActionClient;
      if (!client || input.ownerDid !== this.userDid)
        throw new Error('Hub action options are unavailable for this owner');
      return this.readHubOptions(input, bindingChecked, (binding) =>
        client.options(binding),
      );
    }

    /**
     * Read the owner's options for the trusted binding (validated here
     * unless the caller already validated it in this same call) and keep
     * the read for the Gmail connection check.
     */
    private async readHubOptions<
      T extends HubActionOptionsV2 | HubActionOptionsV3,
    >(
      input: {
        ownerDid: string;
        provider: string;
        bindingId: string;
        bindingRevision: number;
      },
      bindingChecked: boolean,
      read: (binding: {
        bindingId: string;
        bindingRevision: number;
      }) => Promise<T>,
    ): Promise<T> {
      if (!bindingChecked) await this.assertHubBinding(input);
      const options = await read(input);
      if (
        options.ownerDid !== input.ownerDid ||
        options.bindingId !== input.bindingId ||
        options.bindingRevision !== input.bindingRevision
      )
        throw new Error(
          'Hub action options do not match this owner and binding',
        );
      this.lastHubOptions = { value: options, at: Date.now() };
      return options;
    }

    private async assertHubBinding(input: {
      ownerDid: string;
      provider: string;
      bindingId: string;
      bindingRevision: number;
    }): Promise<void> {
      await assertActiveChannelBinding(
        {
          userDid: input.ownerDid,
          channel: {
            provider: input.provider,
            bindingId: input.bindingId,
            bindingRevision: input.bindingRevision,
          },
        },
        this.env,
      );
    }

    /**
     * Only a run an inbound channel message started may prepare a review:
     * a scheduled or background run has no user asking for it. Checked
     * before any Hub read.
     */
    private async assertHubTurnOrigin(input: {
      ownerDid: string;
      sessionId: string;
      runId: string;
    }): Promise<void> {
      const record = await this.runStore?.get(input.runId);
      const turn = record
        ? (JSON.parse(record.request) as StoredRunRequest).turn
        : null;
      if (
        !turn ||
        turn.client !== 'channel' ||
        !turn.channel?.remoteMessageRef ||
        turn.identity.userDid !== input.ownerDid ||
        turn.sessionId !== input.sessionId ||
        turn.sessionId.startsWith(SYNTHETIC_SESSION_PREFIX)
      )
        throw new HubActionRefused(
          'limit',
          'Reviews are prepared only in reply to a message from the user.',
        );
    }

    /**
     * A Gmail operation that names a connection must name one the owner's
     * options list (service, id and label), from the last
     * `hub_action_options` read when it is recent, else a fresh one. One
     * Gmail send in flight per mailbox: while an earlier send to the same
     * connection or account label is authorized, submitted or unknown, a
     * new one is refused with that action's id.
     */
    private async assertGmailOperationAllowed(input: {
      ownerDid: string;
      provider: string;
      bindingId: string;
      bindingRevision: number;
      operation: ActionOperationV1;
    }): Promise<void> {
      const operation = input.operation;
      if (
        operation.kind !== 'gmail.message.send.v1' &&
        operation.kind !== 'gmail.disconnect.v1'
      )
        return;
      const cached = this.lastHubOptions ?? null;
      const options =
        cached &&
        Date.now() - cached.at < HUB_OPTIONS_REUSE_MS &&
        cached.value.ownerDid === input.ownerDid &&
        cached.value.bindingId === input.bindingId &&
        cached.value.bindingRevision === input.bindingRevision
          ? cached.value
          : await this.readHubOptions(input, true, (binding) =>
              this.hubActionClient!.connectionOptions(binding),
            );
      if (
        !options.connections.some(
          (c) =>
            c.service === 'gmail' &&
            c.id === operation.connectionId &&
            c.label === operation.accountLabel,
        )
      )
        throw new HubActionRefused(
          'refused',
          "That Gmail connection is not one of this owner's; read hub_action_options and use a listed connection.",
        );
      if (operation.kind !== 'gmail.message.send.v1') return;
      const prior = await this.hubActionStore?.gmailSendInFlight(
        input.ownerDid,
        operation.connectionId,
        operation.accountLabel,
      );
      if (prior)
        throw new HubActionRefused(
          'refused',
          `An earlier email from this mailbox (action ${prior}) is still in flight or unconfirmed; wait for its outcome, or ask the owner to check Gmail's Sent folder, before preparing another.`,
          prior,
        );
    }

    /** The Hub's capabilities, cached per object for `HUB_CAPABILITIES_CACHE_MS`. */
    private async cachedHubCapabilities(
      timeoutMs?: number,
    ): Promise<ActionCapabilitiesV1> {
      const client = this.hubActionClient;
      if (!client) throw new Error('Hub actions are unavailable');
      const now = Date.now();
      const cached = this.hubCapabilities ?? null;
      if (cached && now - cached.at < HUB_CAPABILITIES_CACHE_MS)
        return cached.value;
      try {
        const value = await client.capabilities(timeoutMs);
        this.hubCapabilities = { value, at: Date.now() };
        this.hubCapabilitiesFailure = null;
        return value;
      } catch (error) {
        this.hubCapabilitiesFailure = { error, at: Date.now() };
        throw error;
      }
    }

    /**
     * The capabilities for a turn's tool list: the cached ones while fresh;
     * else one read with `HUB_TURN_CAPABILITIES_TIMEOUT_MS`, shared by
     * concurrent turns and not repeated within
     * `HUB_CAPABILITIES_FAILURE_CACHE_MS` of a failed read. While reads
     * fail, the last capabilities read are answered (the Hub enforces its
     * own on every prepare); with none, the failure.
     */
    private async turnHubCapabilities(): Promise<ActionCapabilitiesV1> {
      const cached = this.hubCapabilities;
      if (cached && Date.now() - cached.at < HUB_CAPABILITIES_CACHE_MS)
        return cached.value;
      const failure = this.hubCapabilitiesFailure;
      if (
        failure &&
        Date.now() - failure.at < HUB_CAPABILITIES_FAILURE_CACHE_MS
      ) {
        if (cached) return cached.value;
        throw failure.error;
      }
      this.hubTurnCapabilitiesRead ??= this.cachedHubCapabilities(
        HUB_TURN_CAPABILITIES_TIMEOUT_MS,
      ).finally(() => {
        this.hubTurnCapabilitiesRead = null;
      });
      try {
        return await this.hubTurnCapabilitiesRead;
      } catch (error) {
        if (cached) return cached.value;
        throw error;
      }
    }

    /**
     * `checked`: the chain-transaction path already ran the turn-origin refusal and
     * validated the binding in this same call.
     */
    private async requestHubAction(
      input: {
        ownerDid: string;
        sessionId: string;
        runId: string;
        requestId: string;
        provider: string;
        bindingId: string;
        bindingRevision: number;
        requestKey: string;
        operation: ActionOperationV1;
      },
      checked = false,
    ) {
      const store = this.hubActionStore;
      const client = this.hubActionClient;
      if (!store || !client || input.ownerDid !== this.userDid)
        throw new Error('Hub actions are unavailable for this channel');
      if (!checked) {
        await this.assertHubTurnOrigin(input);
        await this.assertHubBinding(input);
      }
      await this.assertGmailOperationAllowed(input);
      const reference = await prepareHubAction(
        {
          capabilities: () => this.cachedHubCapabilities(),
          request: (body) => client.request(body),
        },
        {
          reserve: async (origin, operation, expiresAt) => {
            const reserved = await store.reserve(origin, operation, expiresAt);
            this.markDirty();
            return reserved;
          },
          record: (origin, reference) => store.record(origin, reference),
          byRequestKey: (key) => store.byRequestKey(key),
        },
        input,
      );
      this.markDirty();
      return reference;
    }

    /**
     * One chain transaction of the model's messages. The network is the
     * account's capability, the chain id this Worker's own for that
     * network; the signer and the owner's identity in the messages come
     * from the owner's DID (`chainTxOperation`). The model names none of
     * them. Bank steps name a listed token and a display amount, stake
     * steps an amount of IXO: with at least one of either, the owner's
     * options are read once, fresh (the balances must be current), and each
     * amount is converted to base units and checked against the listed
     * balance (`chainTxAmountsInBaseUnits`). A new group proposal's coin
     * send of another token than IXO reads them too, for the token's
     * decimals only. No fee is sent: the Hub simulates gas and sets it.
     */
    private async chainTransactionHubAction(input: {
      ownerDid: string;
      sessionId: string;
      runId: string;
      requestId: string;
      provider: string;
      bindingId: string;
      bindingRevision: number;
      requestKey: string;
      messages: ChainTxMessageInput[];
      memo: string;
    }) {
      if (!this.hubActionStore || input.ownerDid !== this.userDid)
        throw new Error('Hub actions are unavailable for this channel');
      await this.assertHubTurnOrigin(input);
      await this.assertHubBinding(input);
      const capabilities = await this.cachedHubCapabilities();
      if (
        !capabilities.network ||
        !capabilities.chainTx ||
        !capabilities.operations.includes('ixo.chain.tx.v1')
      )
        throw new HubActionRefused(
          'refused',
          'Chain transactions are not enabled for this oracle account; retrying or changing the fields will not help.',
        );
      const chainId = chainIdsFromConfig(chainIdConfigSchema.parse(this.env))[
        HUB_NETWORK_CHAIN[capabilities.network]
      ];
      const tokens = chainTxNeedsTokenList(input.messages)
        ? ((await this.hubActionOptions(input, true)).transfer?.tokens ?? null)
        : null;
      const operation = chainTxOperation({
        ownerDid: input.ownerDid,
        chainId,
        network: capabilities.network,
        memo: input.memo,
        messages: chainTxAmountsInBaseUnits(input.messages, tokens),
      });
      return this.requestHubAction({ ...input, operation }, true);
    }

    /**
     * `ctx.hubActions.status` (and `hub_action_status`): Auth Hub's review
     * and operation status, the outcome and, for a bank send, the
     * owner-facing line (amount from the token stored at preparation). An
     * action this object never prepared is `held: false`, without a Hub
     * read.
     */
    private async hubActionStatusForTool(
      ownerDid: string,
      actionId: string,
      opts: { timeoutMs?: number } = {},
    ): Promise<HubActionStatusRead> {
      const read = await this.statusHubAction(
        ownerDid,
        actionId,
        opts.timeoutMs,
      );
      if (!read)
        return {
          held: false,
          reviewStatus: null,
          operationStatus: null,
          outcome: null,
          summary: null,
        };
      const token = read.outcome
        ? await this.hubActionStore!.token(ownerDid, actionId)
        : null;
      return {
        held: true,
        reviewStatus: read.reviewStatus,
        operationStatus: read.operationStatus,
        outcome: read.outcome,
        summary: read.outcome
          ? bankReceiptSummary(read.outcome.receipt, token)
          : null,
      };
    }

    /**
     * One authenticated status read of a held action (null: not held), its
     * outcome recorded when new. An outcome for another revision than the
     * one Auth Hub reports is not taken (`outcome: null`).
     */
    private async statusHubAction(
      ownerDid: string,
      actionId: string,
      timeoutMs?: number,
    ): Promise<{
      reviewStatus: HubReviewStatus;
      operationStatus: HubOperationStatus;
      outcome: ActionOutcomeV1 | null;
    } | null> {
      const held = await this.hubActionStore?.get(ownerDid, actionId);
      if (!held || !this.hubActionClient) return null;
      const status = await this.hubActionClient.status(actionId, timeoutMs);
      if (
        status.ownerDid !== ownerDid ||
        canonicalJson(status.reference) !== canonicalJson(held.reference)
      )
        throw new Error('Hub status does not match the prepared action');
      const read = {
        reviewStatus: status.reviewStatus,
        operationStatus: status.operationStatus,
      };
      if (status.outcome) {
        if (
          status.revision !== status.outcome.authorizedRevision ||
          status.digest !== status.outcome.authorizedDigest
        )
          return { ...read, outcome: null };
        if (await this.hubActionStore!.recordOutcome(status.outcome))
          this.markDirty();
      }
      return { ...read, outcome: status.outcome };
    }

    /**
     * The run's Hub outcomes for a channel poll: stored outcomes first
     * (callback-delivered ones included, so a Hub outage hides nothing
     * already known), then at most ONE status refresh per poll, only for an
     * action with no terminal outcome whose backoff (15 s doubling to
     * 10 min) has passed, with a 3 s timeout. The newer outcome by
     * sequence wins.
     */
    private async hubOutcomesForRun(
      ownerDid: string,
      sessionId: string,
      runId: string,
    ): Promise<ActionOutcomeV1[]> {
      const store = this.hubActionStore;
      if (!store) return [];
      const now = Date.now();
      let refreshed = false;
      const current: ActionOutcomeV1[] = [];
      for (const row of await store.runState(ownerDid, sessionId, runId)) {
        let latest = row.latest;
        if (
          !refreshed &&
          this.hubActionClient &&
          !(latest && TERMINAL_HUB_STATUSES.has(latest.status)) &&
          row.nextCheckAt <= now &&
          row.reference.expiresAt * 1000 + HUB_CHECK_AFTER_EXPIRY_MS > now
        ) {
          refreshed = true;
          // The attempt is spent before the read: a Hub that hangs is
          // asked again only after the backoff.
          await store.scheduleCheck(row.reference.id, row.checkAttempts);
          // The schedule is SQLite state the owner copy must carry (else a
          // restored copy asks the Hub again at once). Only a poll that
          // refreshed writes it, at most one per poll.
          this.markDirty();
          try {
            const fresh = (
              await this.statusHubAction(
                ownerDid,
                row.reference.id,
                HUB_POLL_TIMEOUT_MS,
              )
            )?.outcome;
            if (fresh && (!latest || fresh.sequence > latest.sequence))
              latest = fresh;
          } catch (error) {
            console.warn(
              `[hub-actions] status recovery unavailable for ${row.reference.id}: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
        if (latest) current.push(latest);
      }
      return current;
    }

    async recordHubActionOutcome(input: ActionOutcomeV1): Promise<void> {
      if (this.env.HUB_ACTIONS_ENABLED !== 'true')
        throw new Error('Hub actions disabled');
      // A Hub callback is not the user: it must not count as access (that
      // would delay idle eviction).
      await this.ready({ userDid: input.ownerDid }, { recordAccess: false });
      const held = await this.hubActionStore?.get(
        input.ownerDid,
        input.reference.id,
      );
      if (!held || !this.hubActionClient) throw new Error('Unknown Hub action');
      if (canonicalJson(input.reference) !== canonicalJson(held.reference))
        throw new Error('Hub outcome does not match the prepared action');
      // A replay of an outcome already confirmed and stored (a Hub retry,
      // a callback delivered twice) is acknowledged without a Hub read.
      const stored = await this.hubActionStore!.outcomeAt(
        input.ownerDid,
        input.reference.id,
        input.sequence,
      );
      if (stored && sameHubOutcome(stored, input)) return;
      const remote = await this.hubActionClient.status(input.reference.id);
      if (
        !remote.outcome ||
        remote.ownerDid !== input.ownerDid ||
        canonicalJson(remote.reference) !== canonicalJson(held.reference) ||
        remote.outcome.sequence < input.sequence ||
        (remote.outcome.sequence === input.sequence &&
          !sameHubOutcome(remote.outcome, input))
      )
        throw new Error(
          'Hub outcome was not confirmed by authenticated status',
        );
      if (await this.hubActionStore!.recordOutcome(remote.outcome))
        this.markDirty();
    }

    async ownerCallback(
      ownerDid: string,
      plugin: string,
      call: { key: string; body: string },
    ): Promise<{
      status: 200 | 400 | 404 | 410 | 503;
      body?: Record<string, string>;
    }> {
      // A callback is not the user: it must not delay idle eviction.
      await this.ready({ userDid: ownerDid }, { recordAccess: false });
      const handler = this.core.plugins.find(
        (p) => p.name === plugin && typeof p.handleOwnerCallback === 'function',
      );
      if (!handler?.handleOwnerCallback || !this.db) return { status: 404 };
      return handler.handleOwnerCallback(
        { key: call.key, body: call.body },
        {
          ownerDid,
          kv: new SqliteUserKv(this.db),
          config: this.core.validatedEnv,
          logger: console,
        },
      );
    }

    async listSessions(
      identity: TurnIdentity,
      o: { limit?: number; offset?: number } = {},
    ): Promise<{ sessions: SessionSummary[]; total: number }> {
      await this.ready(identity);
      // Node parity (`SessionsService.listSessions`): the list is the user's
      // MAIN oracle room only — Portal sessions and the threads opened by
      // room messages there. Threads in dedicated task rooms (or any other
      // room) stay out of it, and task runs (`task:<id>`) are hidden
      // whichever room they deliver to. A user without an oracle room sees
      // every session, as on Node.
      const mainRoomId = await this.resolveMainRoomId(identity.userDid);
      const { sessions, total } = await this.sessions!.listSessions(
        mainRoomId ?? undefined,
        o.limit ?? 20,
        o.offset ?? 0,
        TASK_SESSION_PREFIX,
      );
      // One read of the active runs for the whole page, never one per row.
      return {
        sessions: withActiveRuns(
          sessions.map(toSummary),
          await this.activeChatRunRecords(),
          this.parkedFrontendCall,
        ),
        total,
      };
    }

    /**
     * The user↔oracle room, resolved once per instance. `null` is the
     * definitive "no oracle room"; a transient gateway failure retries and
     * then fails the request rather than answering with the wrong list.
     */
    private async resolveMainRoomId(
      userDid: string,
      retry?: Parameters<typeof retryGateway>[1],
    ): Promise<string | null> {
      if (this.mainRoomId) return this.mainRoomId;
      const room = await retryGateway(
        () => this.gateway.resolveUserRoom(userDid),
        retry,
      );
      if (room) this.mainRoomId = room.roomId;
      return room?.roomId ?? null;
    }

    /**
     * Whether the room is end-to-end encrypted (Megolm). Encryption cannot
     * be turned off in Matrix, so a positive answer is remembered for good,
     * in memory and in storage (`room-encrypted:<roomId>`): the homeserver
     * is asked once per room, not once per channel admission. A negative
     * answer is never remembered.
     */
    private async roomIsEncrypted(roomId: string): Promise<boolean> {
      if (this.encryptedRooms.has(roomId)) return true;
      const key = `${ROOM_ENCRYPTED_PREFIX}${roomId}`;
      if ((await this.ctx.storage.get<boolean>(key)) === true) {
        this.encryptedRooms.add(roomId);
        return true;
      }
      const encryption = await this.gateway.getRoomStateEvent(
        roomId,
        'm.room.encryption',
      );
      const parsed: unknown = encryption ? JSON.parse(encryption) : null;
      const encrypted =
        typeof parsed === 'object' &&
        parsed !== null &&
        'algorithm' in parsed &&
        parsed.algorithm === 'm.megolm.v1.aes-sha2';
      if (encrypted) {
        this.encryptedRooms.add(roomId);
        await this.ctx.storage.put(key, true);
      }
      return encrypted;
    }

    async deleteSession(
      identity: TurnIdentity,
      sessionId: string,
    ): Promise<boolean> {
      await this.ready(identity);
      // End every run of the session first: the executing one is aborted
      // and waited for (up to the supersede grace), queued and recovering
      // ones are closed — none may start a turn on the deleted thread, or
      // recreate its session row, after the rows below are gone.
      await this.runs?.abortAllForSession(sessionId);
      this.aborts.get(sessionId)?.abort();
      this.abandonFollowUp(sessionId);
      // Node indexes a session into the memory engine as it is deleted.
      // The rows are gone once this RPC returns, so capture the transcript
      // now and let the background indexer read the snapshot.
      const doomed = await this.sessions!.getSession(sessionId);
      if (doomed && !sessionId.startsWith(TASK_SESSION_PREFIX)) {
        const messages = await this.historyMessages(sessionId);
        // Read the row again after the transcript: a pass that moved the
        // count meanwhile must not have its parts sent a second time.
        const latest = (await this.sessions!.getSession(sessionId)) ?? doomed;
        this.historySnapshots.set(sessionId, { session: latest, messages });
        this.scheduleHistoryIndexing(sessionId);
      }
      const deleted = await this.sessions!.deleteSession(sessionId);
      if (deleted) {
        await this.saver!.deleteThread(sessionId);
        await this.attachmentTextCache
          ?.forgetSession(sessionId)
          .catch((err: unknown) => {
            console.warn(
              `[user-do] could not delete the cached attachment text of ${sessionId}: ${err instanceof Error ? err.message : String(err)}`,
            );
          });
        await this.channelAttachmentLinks
          ?.forgetSession(sessionId)
          .catch((err: unknown) => {
            console.warn(
              `[user-do] could not delete the channel file links of ${sessionId}; they expire with the links: ${err instanceof Error ? err.message : String(err)}`,
            );
          });
        await this.resultStore
          ?.deleteForSession(sessionId)
          .catch((err: unknown) => {
            console.warn(
              `[user-do] could not delete the saved tool results of ${sessionId}: ${err instanceof Error ? err.message : String(err)}`,
            );
          });
        await this.artifacts
          ?.deleteForSession(sessionId)
          .catch((err: unknown) => {
            console.warn(
              `[user-do] could not delete the artefacts of ${sessionId}; their links expire on schedule: ${err instanceof Error ? err.message : String(err)}`,
            );
          });
        await this.domainContextStore
          ?.deleteForSession(sessionId)
          .catch((err: unknown) => {
            console.warn(
              `[domain-context] could not delete the provenance of ${sessionId}: ${err instanceof Error ? err.message : String(err)}`,
            );
          });
        await this.ctx.storage.delete(contextStatsKey(sessionId));
        await this.feedbackMarkers!.forgetSession(sessionId);
        await this.nextPrompts!.forgetSession(sessionId);
        // The new-chat suggestion may name this chat.
        await this.ctx.storage.delete(META_OPENING_NEXT_PROMPT);
        this.openingSuggestion = null;
        this.openingDeletions += 1;
        // The chat's action-card drafts go with it; a dispatched claim keeps
        // only the tombstones that stop a duplicate.
        await this.forgetInteractions(identity.userDid, sessionId).catch(
          (err: unknown) => {
            console.warn(
              `[action-interactions] could not delete the drafts of ${sessionId}; retention removes them later: ${err instanceof Error ? err.message : String(err)}`,
            );
          },
        );
        this.markDirty();
      }
      // A channel binding that pointed at the session opens a new one on
      // its next message instead of failing the session check for ever.
      if (await this.channelTurns!.forgetSession(sessionId)) this.markDirty();
      return deleted;
    }

    /**
     * `assertTopicDependencies`, remembered per card (id and digest) for
     * `TOPIC_AUTHORITY_MEMO_MS` after it passed (or after preparation read
     * the same facts): prepare, claim and begin within seconds of each other
     * read the room, history and chain once, not three times. Only a pass
     * is remembered; a refusal re-reads.
     */
    private async assertTopicDependenciesMemo(
      proposal: TopicActionProposal,
    ): Promise<void> {
      const key = `${proposal.id}:${proposal.digest}`;
      const now = Date.now();
      const passed = this.topicAuthorityMemo?.get(key);
      if (passed !== undefined && now - passed < TOPIC_AUTHORITY_MEMO_MS)
        return;
      await assertTopicDependencies(
        proposal,
        this.topicVerificationContext(proposal),
      );
      this.rememberTopicAuthority(key, Date.now());
    }
    private rememberTopicAuthority(key: string, at: number): void {
      const memo = (this.topicAuthorityMemo ??= new Map());
      for (const [k, t] of memo)
        if (at - t >= TOPIC_AUTHORITY_MEMO_MS) memo.delete(k);
      memo.set(key, at);
    }

    private topicVerificationContext(
      proposal: TopicActionProposal,
    ): TopicVerificationContext {
      // The gateway's errors arrive as plain errors over the stub. Most are
      // reads that failed (oversized state, timed-out history, a room it
      // cannot read, an event it cannot decrypt yet); the few that describe
      // what the homeserver returned (an event bound to another room, an
      // event without an id) are facts about the reference.
      const read = async <T>(run: () => Promise<T>): Promise<T> => {
        try {
          return await run();
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          throw GATEWAY_TOPIC_FACTS.has(message)
            ? new ActionProposalConflict(message)
            : new TopicReadUnavailable(message);
        }
      };
      // Room state and history are lists of events; anything else from the
      // gateway is a read that failed, not content for the contract to judge.
      const readList = (raw: string): unknown[] => {
        const value: unknown = JSON.parse(raw);
        if (!Array.isArray(value))
          throw new TopicReadUnavailable('Topic read is not a list of events');
        return value;
      };
      return {
        reader: {
          state: async (room) =>
            readList(await read(() => this.gateway.getTopicRoomState(room))),
          event: async (room, id, opts) => {
            const raw = await read(() =>
              this.gateway.getTopicEvent(room, id, opts),
            );
            return raw ? JSON.parse(raw) : null;
          },
          history: async (room, root, opts) =>
            readList(
              await read(() => this.gateway.getTopicHistory(room, root, opts)),
            ),
        },
        blocksync: this.env.BLOCKSYNC_GRAPHQL_URL,
        rpc: this.actionProposalRpc(proposal),
      };
    }
    private async prepareTopicProposal(input: {
      candidate: TopicCandidate;
      origin: TopicProposalSubject['origin'];
      evidenceRefs: string[];
    }): Promise<TopicActionProposal> {
      const topics = this.topicProposals;
      if (
        this.env.ACTION_PROPOSALS_ENABLED !== 'true' ||
        this.env.ACTION_TOPIC_PROPOSALS_ENABLED !== 'true' ||
        !this.userDid ||
        !topics
      )
        throw new Error('Topic preparation unavailable');
      const record = await this.runStore!.get(input.origin.runId);
      if (!record) throw new Error('Originating run unavailable');
      const request = (JSON.parse(record.request) as StoredRunRequest).turn;
      if (
        request.identity.userDid !== this.userDid ||
        request.sessionId !== input.origin.sessionId
      )
        throw new Error('Topic origin mismatch');
      const candidateDigest = await digestTopicProposalEffect(input.candidate);
      const prior = await topics.replayPreparation(
        this.userDid,
        input.origin,
        input.candidate,
        input.evidenceRefs,
      );
      if (prior) return prior;
      const rpc = {
        devnet: this.env.ACTION_PROPOSALS_RPC_DEVNET,
        testnet: this.env.ACTION_PROPOSALS_RPC_TESTNET,
        mainnet: this.env.ACTION_PROPOSALS_RPC_MAINNET,
      }[input.candidate.network];
      const chainId = chainIdsFromConfig(chainIdConfigSchema.parse(this.env))[
        input.candidate.network
      ];
      const subject = await prepareTopicSubject(
        input.candidate,
        [...input.evidenceRefs, `candidate:${candidateDigest}`],
        {
          ownerDid: this.userDid,
          ...input.origin,
          blocksync: this.env.BLOCKSYNC_GRAPHQL_URL,
          rpc,
          chainId,
          reader: {
            state: async (room) =>
              JSON.parse(await this.gateway.getTopicRoomState(room)),
            event: async (room, id, opts) => {
              const raw = await this.gateway.getTopicEvent(room, id, opts);
              return raw ? JSON.parse(raw) : null;
            },
            history: async (room, root, opts) =>
              JSON.parse(await this.gateway.getTopicHistory(room, root, opts)),
          },
        },
      );
      const roomId =
        request.roomId ??
        (await this.sessions!.getSession(request.sessionId))?.roomId;
      const origin =
        request.sessionId.startsWith('$') && roomId
          ? {
              sessionId: request.sessionId,
              roomId,
              client: request.client,
              ...receiptChannel(request.channel),
            }
          : null;
      const p = await topics.create(subject, origin);
      this.markDirty();
      // Preparation just read and sealed every fact the claim re-checks.
      this.rememberTopicAuthority(`${p.id}:${p.digest}`, Date.now());
      return p;
    }
    /** Both switches: topic cards may be claimed and their steps permitted. */
    private topicExecutionEnabled(): boolean {
      return (
        this.env.ACTION_PROPOSALS_ENABLED === 'true' &&
        this.env.ACTION_TOPIC_PROPOSALS_ENABLED === 'true'
      );
    }
    async beginTopicStep(
      identity: TurnIdentity,
      id: string,
      input: BeginTopicStep,
    ): Promise<string | null> {
      await this.ready(identity);
      const store = this.topicProposals;
      if (!store)
        return JSON.stringify(
          topicRefusal(new TopicReadUnavailable('topic store unavailable'), id),
        );
      try {
        const proposal = await store.get(identity.userDid, id);
        if (!proposal) return null;
        // Switching the feature off stops new permits; reads, reconciliation
        // and receipts of cards already in flight keep working.
        if (!this.topicExecutionEnabled())
          throw new ActionProposalConflict(
            'Topic action execution is disabled',
          );
        // The local refusals first (not claimed, expired, out of order,
        // another executor); the ten second authority read only for a step
        // that could actually start.
        await store.assertBeginnable(identity.userDid, id, input);
        // A step whose reference is recorded is spoken for: no new permit,
        // and no authority read to find that out.
        if (await store.hasReference(identity.userDid, id, input.step))
          return JSON.stringify({
            ok: true,
            result: { status: 'already_started', proposal },
          });
        await this.assertTopicDependenciesMemo(proposal);
        const effect = await topicExpectedEffect(proposal, input.step);
        const result = await store.begin(identity.userDid, id, input, effect);
        this.markDirty();
        return result ? JSON.stringify({ ok: true, result }) : null;
      } catch (error) {
        return JSON.stringify(topicRefusal(error, id));
      }
    }

    private async prepareActionProposal(
      subject: ActionProposalSubject,
    ): Promise<ActionProposal> {
      const userDid = this.userDid;
      if (this.env.ACTION_PROPOSALS_ENABLED !== 'true' || !userDid)
        throw new Error('Action proposal preparation unavailable');
      const store = this.requireActionProposals();
      // The owner object's own policy, whichever plugin prepared the card:
      // this owner signs from their own account, off mainnet, on a chain the
      // Worker is configured for and can verify against, stamped now, within
      // the expiry window.
      assertActionProposalPolicy(subject, {
        ownerDid: userDid,
        chainIds: chainIdsFromConfig(chainIdConfigSchema.parse(this.env)),
        rpc: this.actionProposalRpcs(),
        now: store.now(),
      });
      const record = await this.runStore!.get(subject.origin.runId);
      if (!record) throw new Error('Action proposal origin unavailable');
      const request = (JSON.parse(record.request) as StoredRunRequest).turn;
      if (
        request.identity.userDid !== subject.ownerDid ||
        request.sessionId !== subject.origin.sessionId
      )
        throw new Error('Action proposal origin mismatch');
      // A card names one person's wallet; a group room would show its link
      // and its receipt to everyone in the room. The gateway marks every
      // Matrix turn, so an unmarked one is refused rather than trusted.
      if (request.client === 'matrix' && request.roomKind !== 'direct')
        throw new ActionProposalConflict(
          'Action cards are prepared in direct chats only',
        );
      let origin = null;
      if (request.sessionId.startsWith('$')) {
        const roomId =
          request.roomId ??
          this.sessionRooms.get(request.sessionId) ??
          (await this.sessions!.getSession(request.sessionId))?.roomId ??
          (
            await retryGateway(() =>
              this.gateway.resolveUserRoom(subject.ownerDid),
            )
          )?.roomId;
        if (!roomId) throw new Error('Action proposal room unavailable');
        origin = {
          sessionId: request.sessionId,
          roomId,
          client: request.client,
          ...receiptChannel(request.channel),
        };
      }
      const proposal = await store.create(subject, origin);
      this.markDirty();
      return proposal;
    }

    /** The card store, or the one error every card route answers when boot could not open it. */
    private requireActionProposals(): ActionProposalStore {
      if (!this.actionProposals)
        throw new Error('Action proposals are unavailable for this user');
      return this.actionProposals;
    }

    /** The chain RPC per network, as configured. */
    private actionProposalRpcs(): Record<
      'devnet' | 'testnet' | 'mainnet',
      string | undefined
    > {
      return {
        devnet: this.env.ACTION_PROPOSALS_RPC_DEVNET,
        testnet: this.env.ACTION_PROPOSALS_RPC_TESTNET,
        mainnet: this.env.ACTION_PROPOSALS_RPC_MAINNET,
      };
    }

    /**
     * The alarm's share of action cards: at most two chain lookups (run
     * together) for cards whose transaction is recorded but unconfirmed (so
     * a card the user signed and walked away from still gets its receipt
     * once the chain has indexed it), closing claimed cards whose execution
     * window passed with no transaction, the receipts due now (posted in the
     * background: their schedule already moved forward, so a crash cannot
     * post one sooner), and the retention sweep, at most hourly. All of it
     * shares `ACTION_TICK_BUDGET_MS` of wall time. Returns the earliest
     * moment any of it is due again.
     */
    private async tickActionProposals(): Promise<number | undefined> {
      if (!this.userDid) return undefined;
      const userDid = this.userDid;
      // Each store on its own: the other one failing to open must not stop
      // this one's verifications, receipts or retention.
      const store = this.actionProposals;
      const topics = this.topicProposals;
      const budget = new AbortController();
      const timer = setTimeout(() => budget.abort(), ACTION_TICK_BUDGET_MS);
      const settle = (
        label: string,
        results: PromiseSettledResult<unknown>[],
      ) => {
        for (const result of results)
          if (result.status === 'rejected')
            console.warn(
              `[${label}] verification failed for ${userDid}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`,
            );
      };
      try {
        await Promise.all([
          (async () => {
            if (!store) return;
            const due = await store.dueVerifications(userDid);
            const settled = await Promise.allSettled(
              due.map(async (proposal) => {
                const refreshed = await refreshActionProposal(
                  store,
                  proposal,
                  this.actionProposalRpc(proposal),
                  fetch,
                  budget.signal,
                );
                if (refreshed.attempted) this.markDirty();
              }),
            );
            settle('action-proposals', settled);
          })(),
          // Topic cards with started steps the room or chain has not
          // confirmed yet: reconcile their recorded references on the same
          // cooldown, under the same budget. Guarded on its own: a topic
          // card's trouble must not hold up the transfer receipts below.
          (async () => {
            if (!topics) return;
            try {
              const due = await topics.dueVerifications(userDid);
              const settled = await Promise.allSettled(
                due.map(async (proposal) => {
                  // The attempt is spent before the references are read: a
                  // reference row this build cannot parse is quarantined,
                  // not retried every second.
                  if (!(await topics.claimVerification(userDid, proposal.id)))
                    return;
                  this.markDirty();
                  try {
                    const refs = await topics.references(userDid, proposal.id);
                    if (refs.length)
                      await reconcileTopicReferences(
                        topics,
                        proposal,
                        { v: 2, references: refs },
                        {
                          ...this.topicVerificationContext(proposal),
                          signal: budget.signal,
                        },
                        true,
                      );
                  } catch (error) {
                    await topics.quarantineVerification(
                      userDid,
                      proposal.id,
                      error,
                    );
                  }
                }),
              );
              settle('topic-actions', settled);
            } catch (err) {
              console.error(
                `[topic-actions] tick failed for ${userDid}: ${err instanceof Error ? err.message : String(err)}`,
              );
            }
          })(),
        ]);
      } finally {
        clearTimeout(timer);
      }
      if (store && (await store.closeUnexecuted(userDid)) > 0) this.markDirty();
      const now = store?.now() ?? Date.now();
      const lastPruneAt = this.lastActionPruneAt ?? null;
      if (
        lastPruneAt === null ||
        now - lastPruneAt >= ACTION_PRUNE_INTERVAL_MS
      ) {
        this.lastActionPruneAt = now;
        if (store && (await store.prune(userDid)) > 0) this.markDirty();
        try {
          if (topics && (await topics.prune(userDid)) > 0) this.markDirty();
        } catch (err) {
          console.error(
            `[topic-actions] prune failed for ${userDid}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        // Hub action rows (requests, references, outcomes) 30 days after
        // their review expired.
        try {
          if (this.hubActionStore && (await this.hubActionStore.prune()) > 0)
            this.markDirty();
        } catch (err) {
          console.error(
            `[hub-actions] prune failed for ${userDid}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      const receiptAt = await this.mirrorActionReceipts(true);
      const next = [
        receiptAt,
        store ? await store.nextVerificationAt(userDid) : undefined,
        store ? await store.nextUnexecutedCloseAt(userDid) : undefined,
        topics ? await topics.nextVerificationAt(userDid) : undefined,
      ].filter((at): at is number => at !== undefined);
      return next.length ? Math.min(...next) : undefined;
    }

    /**
     * Take the receipts due now (both card stores) and post them. `detach`
     * hands the posts to `ctx.waitUntil` (the alarm does not wait on a slow
     * room); otherwise they are awaited.
     */
    private async mirrorActionReceipts(
      detach = false,
    ): Promise<number | undefined> {
      if (!this.userDid) return undefined;
      const store = this.actionProposals;
      const topics = this.topicProposals;
      const receipts = store ? await store.takeReceipts(this.userDid) : [];
      const topicReceipts = topics
        ? await topics.takeReceipts(this.userDid)
        : [];
      if (receipts.length || topicReceipts.length) this.markDirty();
      const posting = Promise.all([
        store ? this.postActionReceipts(store, receipts) : undefined,
        topics ? this.postTopicReceipts(topics, topicReceipts) : undefined,
      ]).then(() => undefined);
      if (detach) this.ctx.waitUntil(posting);
      else await posting;
      const due = store
        ? await store.nextReceiptAttempt(this.userDid)
        : undefined;
      const topicDue = topics
        ? await topics.nextReceiptAttempt(this.userDid)
        : undefined;
      return due === undefined
        ? topicDue
        : topicDue === undefined
          ? due
          : Math.min(due, topicDue);
    }

    private async postActionReceipts(
      store: ActionProposalStore,
      receipts: Awaited<ReturnType<ActionProposalStore['takeReceipts']>>,
    ): Promise<void> {
      for (const { proposal, origin } of receipts) {
        try {
          if (
            proposal.lifecycle.status !== 'succeeded' &&
            proposal.lifecycle.status !== 'failed'
          )
            continue;
          const status =
            proposal.lifecycle.status === 'succeeded'
              ? 'confirmed on chain'
              : 'failed on chain';
          const text = `${proposal.title} ${status}. Transaction ${proposal.lifecycle.transactionHash}. Block ${proposal.lifecycle.height}. Code ${proposal.lifecycle.code}.`;
          await this.replayToRoom(
            {
              ...origin,
              identity: { userDid: proposal.ownerDid },
              message: '',
              requestId: `action-receipt:${proposal.id}:${proposal.digest}`,
            },
            text,
            'oracle',
            true,
          );
          await store.receiptMirrored(proposal.ownerDid, proposal.id);
          this.markDirty();
        } catch (error) {
          console.warn(
            '[action-proposals] receipt mirror pending',
            error instanceof Error ? error.message : 'mirror failed',
          );
        }
      }
    }

    private async postTopicReceipts(
      topics: TopicProposalStore,
      receipts: Awaited<ReturnType<TopicProposalStore['takeReceipts']>>,
    ): Promise<void> {
      for (const { proposal, origin } of receipts) {
        try {
          const receipt = proposal.lifecycle.receipt;
          if (!receipt) continue;
          const text =
            receipt.kind === 'topic-created'
              ? `${proposal.title} created. Room ${receipt.roomId}. Topic ${receipt.topicId}. Root ${receipt.rootEventId}.`
              : `${proposal.title} ${receipt.kind === 'topic-access-granted' ? 'confirmed' : 'failed'} on chain. Transaction ${receipt.transactionHash}. Block ${receipt.height}. Code ${receipt.code}.`;
          await this.replayToRoom(
            {
              ...origin,
              identity: { userDid: proposal.ownerDid },
              message: '',
              requestId: `action-receipt:${proposal.id}:${proposal.digest}`,
            },
            text,
            'oracle',
            true,
          );
          await topics.receiptMirrored(proposal.ownerDid, proposal.id);
          this.markDirty();
        } catch (error) {
          console.warn(
            '[topic-actions] receipt mirror pending',
            error instanceof Error ? error.message : 'mirror failed',
          );
        }
      }
    }

    private actionProposalRpc(
      proposal: ActionProposalWire,
    ): string | undefined {
      return this.actionProposalRpcs()[proposal.action.network];
    }
    async actionProposal(
      identity: TurnIdentity,
      id: string,
      command?:
        | ProposalCommand
        | { kind: 'topic-reconcile'; input: TopicReceiptReferences },
    ): Promise<string | null> {
      await this.ready(identity);
      const topics = this.topicProposals;
      const topic = topics ? await topics.get(identity.userDid, id) : null;
      if (topics && topic) {
        try {
          let result = topic;
          let topicAttempted = false;
          const verification = {
            ...this.topicVerificationContext(topic),
            onAttempt: () => {
              topicAttempted = true;
            },
          };
          if (command?.kind === 'topic-reconcile')
            result = await reconcileTopicReferences(
              topics,
              topic,
              command.input,
              verification,
            );
          else if (command) {
            if (command.kind === 'reconcile')
              throw new ActionProposalConflict(
                'Topic reconciliation requires references',
              );
            if (command.kind === 'claim') {
              if (!this.topicExecutionEnabled())
                throw new ActionProposalConflict(
                  'Topic action execution is disabled',
                );
              // The local refusals first (already consumed, changed,
              // expired): the remote authority read only for a claim that
              // could succeed.
              await topics.assertClaimable(
                identity.userDid,
                id,
                command.digest,
              );
              await this.assertTopicDependenciesMemo(topic);
            }
            const next = await topics.transition(
              identity.userDid,
              id,
              command.kind,
              command.digest,
            );
            if (!next) return null;
            result = next;
          } else {
            const refs = await topics.references(identity.userDid, id);
            if (refs.length)
              result = await reconcileTopicReferences(
                topics,
                topic,
                { v: 2, references: refs },
                verification,
              );
          }
          if (command || topicAttempted) {
            this.markDirty();
            await this.requestHousekeeping(Date.now() + 1000);
          }
          return JSON.stringify({ ok: true, proposal: result });
        } catch (error) {
          return JSON.stringify(topicRefusal(error, id));
        }
      }
      // Without the topic store an id the transfer store does not know may
      // be a topic card: the Portal is told to retry, not that the card is
      // gone. Without the transfer store, the same for the other side.
      const unknownCard = () =>
        topics
          ? null
          : JSON.stringify(
              topicRefusal(
                new TopicReadUnavailable('topic store unavailable'),
                id,
              ),
            );
      if (command?.kind === 'topic-reconcile') return unknownCard();
      const store = this.actionProposals;
      if (!store) return JSON.stringify(storeUnavailable(id));
      try {
        let result = command
          ? await store.transition(identity.userDid, id, command)
          : await store.get(identity.userDid, id);
        if (command && result) this.markDirty();
        if (command?.kind === 'reconcile' && result) {
          const refreshed = await refreshActionProposal(
            store,
            result,
            this.actionProposalRpc(result),
          );
          result = refreshed.proposal;
          if (refreshed.attempted) {
            this.markDirty();
            await this.requestHousekeeping(Date.now() + 1000);
          }
        }
        return result
          ? JSON.stringify({ ok: true, proposal: result })
          : unknownCard();
      } catch (error) {
        if (error instanceof ActionProposalConflict)
          return JSON.stringify({
            ok: false,
            kind: 'conflict',
            error: error.message,
          });
        throw error;
      }
    }

    async artifact(
      identity: TurnIdentity,
      artifactId: string,
    ): Promise<OwnedArtifact | null> {
      await this.ready(identity);
      const stored = await this.artifacts?.get(artifactId);
      if (!stored) return null;
      const { url, ...ref } = stored.ref;
      const live =
        url !== undefined &&
        !stored.revoked &&
        Date.parse(ref.expiresAt) > Date.now();
      return {
        ...ref,
        ...(live ? { url } : {}),
        sessionId: stored.sessionId,
        createdAt: stored.createdAt,
        revoked: stored.revoked,
        content: stored.content,
      };
    }

    /** `DELETE /artifacts/:id` — revoke the share link; the canonical copy stays. */
    async revokeArtifact(
      identity: TurnIdentity,
      artifactId: string,
    ): Promise<boolean> {
      await this.ready(identity);
      const revoked = (await this.artifacts?.revoke(artifactId)) ?? false;
      if (revoked) this.markDirty();
      return revoked;
    }

    /** The session transcript as the indexer wants it (summarisation bookkeeping removed). */
    private async historyMessages(
      sessionId: string,
    ): Promise<HistoryMessage[]> {
      const messages = await this.saver!.listThreadMessages(sessionId);
      return messages
        .filter(
          (m) =>
            !isSummarizationMessage(m) &&
            !isAttachmentViewMessage(m) &&
            !isDeliveryNoticeMessage(m),
        )
        .map(conversationReader());
    }

    /**
     * The indexer's tail read: transcript rows after the message `after`
     * names (its id, re-resolved per read because rowids move when a
     * checkpoint rewrites the thread), paged so only the unindexed tail is
     * deserialized. The same messages as `historyMessages`, in its order;
     * null when `after` is no longer in the thread.
     */
    private async historyPage(
      sessionId: string,
      after: string | null,
      limit: number,
    ): Promise<HistoryPage | null> {
      const saver = this.saver!;
      let anchor = null;
      if (after !== null) {
        anchor = await saver.findThreadMessageAnchor(sessionId, after);
        if (!anchor) return null;
      }
      const pageRows = Math.max(1, limit);
      const entries: HistoryEntry[] = [];
      const read = conversationReader();
      for (;;) {
        const rows = await saver.listThreadMessageRows(sessionId, {
          direction: 'newer',
          anchor,
          limit: pageRows,
        });
        for (const row of rows) {
          anchor = row.anchor;
          const m = row.message;
          if (
            isSummarizationMessage(m) ||
            isAttachmentViewMessage(m) ||
            isDeliveryNoticeMessage(m)
          )
            continue;
          entries.push({
            message: read(m),
            cursor: row.messageId,
          });
        }
        if (rows.length < pageRows) return { entries, more: false };
        if (entries.length >= limit) return { entries, more: true };
      }
    }

    /**
     * Fire-and-forget session-history indexing (`SessionHistoryIndexer`).
     * The watermark is the session row's `last_processed_count` (the column
     * the Node runtime keeps, so a migrated file continues where it left
     * off); `touchSession` is not used because it bumps `last_updated_at`
     * and would reorder the session list. `afterQuietMs` defers the pass
     * until the session has been quiet that long (a finished channel run);
     * every other trigger indexes at once.
     *
     * Task-run sessions (`task:<id>`) are never indexed: a run's transcript
     * is the task's instructions and its result, not something the user
     * said, and a supplied-context task's source text must not become
     * long-term memory that ordinary, tool-enabled turns can retrieve.
     */
    private scheduleHistoryIndexing(
      sessionId: string,
      opts: { afterQuietMs?: number } = {},
    ): void {
      if (sessionId.startsWith(TASK_SESSION_PREFIX)) return;
      const indexer = this.ensureHistoryIndexer();
      if (!indexer) return;
      // On the durable record before the pass starts, so the housekeeping
      // catch-up uploads the session if the pass never happens or fails (a
      // deleted session's snapshot is gone after this pass: not recorded).
      const noted =
        indexer.active && !this.historySnapshots.has(sessionId)
          ? this.historyBacklog
              .note(
                sessionId,
                Date.now() +
                  (opts.afterQuietMs ?? 0) +
                  HISTORY_BACKLOG_FIRST_DELAY_MS,
              )
              .catch((err: unknown) => {
                console.warn(
                  `[user-do] could not record session ${sessionId} for the history catch-up: ${err instanceof Error ? err.message : String(err)}`,
                );
              })
          : Promise.resolve();
      // A deleted session's snapshot is its transcript's last chance: it is
      // indexed even while the session backs off after a failure.
      const work = noted.then(async (): Promise<void> => {
        if (opts.afterQuietMs !== undefined)
          await indexer.processAfterQuiet(sessionId, opts.afterQuietMs);
        else if (this.historySnapshots.has(sessionId))
          await indexer.process(sessionId, { ignoreBackoff: true });
        else await indexer.process(sessionId);
      });
      this.ctx.waitUntil(
        work
          .catch((err: unknown) => {
            console.error(
              `[user-do] session-history indexing failed for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`,
            );
          })
          .finally(() => {
            if (this.historySnapshots.has(sessionId)) {
              this.historySnapshots.delete(sessionId);
            }
          }),
      );
    }

    private historyBacklogStore: HistoryBacklog | null = null;

    /** Sessions with history the memory engine may not have yet (memory/history-backlog.ts). */
    private get historyBacklog(): HistoryBacklog {
      this.historyBacklogStore ??= new HistoryBacklog(
        this.ctx.storage,
        console,
      );
      return this.historyBacklogStore;
    }

    /**
     * The session-history indexer, built on first use; null before the
     * object has booted (no identity, no session store).
     */
    private ensureHistoryIndexer(): SessionHistoryIndexer | null {
      if (this.historyIndexer) return this.historyIndexer;
      const ambient = this.ambient;
      const userDid = this.userDid;
      if (!ambient || !this.sessions || !userDid) return null;
      // The store/saver are looked up per call, not captured: a working-copy
      // reset re-opens the database while a run is in flight.
      this.historyIndexer = new SessionHistoryIndexer({
        memoryEngineUrl: (() => {
          const v = this.core.validatedEnv['MEMORY_ENGINE_URL'];
          return typeof v === 'string' && v.length > 0 ? v : undefined;
        })(),
        // The configured entity only: `identity.entityDid` falls back to
        // `ORACLE_DID`, which the engine refuses as a space key.
        entityDid: memoryEntityDid(this.core.validatedEnv['ORACLE_ENTITY_DID']),
        getSession: async (id) => {
          const snapshot = this.historySnapshots.get(id);
          const row =
            snapshot?.session ?? (await this.sessions?.getSession(id));
          if (!row) return undefined;
          return {
            ...(row.title !== undefined ? { title: row.title } : {}),
            ...(row.roomId !== undefined ? { roomId: row.roomId } : {}),
            // The same `last_processed_count` column the Node runtime keeps,
            // so a migrated file continues where it left off either way.
            lastProcessedCount: row.lastProcessedCount ?? 0,
          };
        },
        readMessages: async (id, after, limit) => {
          const snapshot = this.historySnapshots.get(id);
          return snapshot
            ? pageOfMessages(snapshot.messages, after, limit)
            : this.historyPage(id, after, limit);
        },
        setProcessedCount: async (id, count) => {
          const snapshot = this.historySnapshots.get(id);
          if (snapshot) {
            // Deleted: no row to advance, but a retry within the pass must
            // resume after what the engine already took.
            snapshot.session = {
              ...snapshot.session,
              lastProcessedCount: count,
            };
            return;
          }
          // During a working-copy reset there is no store: fail the attempt
          // rather than let the indexer believe the count moved.
          const sessions = this.sessions;
          if (!sessions)
            throw new Error(
              'the session store is not open (working-copy reset)',
            );
          await sessions.setLastProcessedCount(id, count);
          this.markDirty();
        },
        onPassEnd: async (id, end) => {
          if (this.historySnapshots.has(id)) {
            await this.historyBacklog.forget(id);
            return;
          }
          const at = await this.historyBacklog.record(id, end);
          // Wake the housekeeping catch-up for it (a few times at most: the
          // record drops a session that keeps failing without progress).
          if (at !== null) await this.requestHousekeeping(at);
        },
        resolveUserRoom: () =>
          this.gateway.resolveUserRoom(userDid).catch(() => null),
        ucan: {
          hasSigningKey: () => ambient.ucan.hasSigningKey(),
          resolveServiceDid: (url) => ambient.ucan.resolveServiceDid(url),
          mintInvocation: (target, opts) =>
            ambient.ucan.mintInvocation(userDid, target, opts),
        },
        // Newly indexed history changes what the prefetch would recall.
        onIndexed: (roomId) => this.userContextFetcher?.invalidate(roomId),
        speakerLabels: async (roomId) => {
          const prefs = await this.preferences
            ?.get(roomId)
            .catch(() => undefined);
          const userName =
            typeof prefs?.userName === 'string' ? prefs.userName.trim() : '';
          const agentName =
            typeof prefs?.agentName === 'string' ? prefs.agentName.trim() : '';
          return {
            user: userName || 'Me',
            oracle: agentName || this.core.identity.name.trim() || 'Oracle',
          };
        },
        logger: console,
      });
      return this.historyIndexer;
    }

    /** The catch-up's background run, while one is going (one at a time). */
    private historyCatchUpRun: Promise<void> | null = null;

    /**
     * Housekeeping catch-up of session history (memory/history-backlog.ts):
     * starts one background run over up to `HISTORY_BACKLOG_PER_TICK`
     * recorded sessions that are due and returns when the record is next due
     * (a deadline, at least a minute out: it keeps the working copy until the
     * record is empty). The run is in the background so the alarm handler
     * ends at once — a running handler keeps the fresh-invocation gate from
     * getting its alarm — and a tick while it runs starts nothing. Called
     * from a full tick only, i.e. on a booted object; an evicted object is
     * never woken for it.
     */
    private async historyCatchUp(): Promise<number | null> {
      const now = Date.now();
      if (this.historyCatchUpRun) return now + HISTORY_CATCH_UP_MIN_WAIT_MS;
      const indexer = this.ensureHistoryIndexer();
      if (!indexer || !this.sessions) return null;
      const backlog = this.historyBacklog;
      if (!indexer.active) {
        await backlog.clear();
        return null;
      }
      if (!(await backlog.seeded())) {
        const { sessions } = await this.sessions.listSessions(
          undefined,
          HISTORY_BACKLOG_SEED_SESSIONS,
          0,
          TASK_SESSION_PREFIX,
        );
        const added = await backlog.seed(
          sessions.map((s) => ({
            sessionId: s.sessionId,
            lastUpdatedAt: Date.parse(s.lastUpdatedAt),
          })),
        );
        if (added > 0)
          console.log(
            `[history-indexer] ${this.userDid}: looking at the ${added} most recent conversations once for history the memory engine does not have yet`,
          );
      }
      const { taken, next } = await backlog.takeDue(
        HISTORY_BACKLOG_PER_TICK,
        (id) => this.runs?.activeForSession(id) !== undefined,
      );
      if (taken.length > 0) {
        const run = (async () => {
          for (const id of taken) {
            if (id.startsWith(TASK_SESSION_PREFIX)) {
              await backlog.forget(id);
              continue;
            }
            // The record's own schedule applies, not the in-memory backoff
            // of live triggers. Never rejects.
            await indexer.process(id, { ignoreBackoff: true });
          }
        })()
          .catch((err: unknown) => {
            console.warn(
              `[user-do] history catch-up run failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
            );
          })
          .finally(() => {
            this.historyCatchUpRun = null;
          });
        this.historyCatchUpRun = run;
        this.ctx.waitUntil(run);
      }
      return next === null
        ? null
        : Math.max(next, now + HISTORY_CATCH_UP_MIN_WAIT_MS);
    }

    /**
     * The user-context prefetch's settings, or null where it does not run:
     * switched off (`USER_CONTEXT_PREFETCH=off`) or no memory engine.
     */
    private userContextSettings(): UserContextSettings | null {
      const env = this.core.validatedEnv;
      if (env['USER_CONTEXT_PREFETCH'] === 'off') return null;
      const engineUrl = env['MEMORY_ENGINE_URL'];
      if (typeof engineUrl !== 'string' || engineUrl.length === 0) return null;
      const capMs = env['USER_CONTEXT_PREFETCH_CAP_MS'];
      const cacheTtlMs = env['USER_CONTEXT_CACHE_TTL_MS'];
      return {
        engineUrl,
        ...(typeof capMs === 'number' ? { capMs } : {}),
        ...(typeof cacheTtlMs === 'number' ? { cacheTtlMs } : {}),
      };
    }

    /** One fetcher per object: its cache outlives turns, sessions and resets. */
    private userContextFetcherFor(
      settings: UserContextSettings,
    ): UserContextFetcher {
      this.userContextFetcher ??= new UserContextFetcher(
        {
          memoryEngineUrl: settings.engineUrl,
          // The configured entity only: `identity.entityDid` falls back to
          // `ORACLE_DID`, which the engine refuses as a space key.
          entityDid: memoryEntityDid(
            this.core.validatedEnv['ORACLE_ENTITY_DID'],
          ),
          // Looked up per call, not captured: a working-copy reset replaces
          // the ambient services while a gather may still be running.
          ucan: {
            hasSigningKey: () => this.ambient?.ucan.hasSigningKey() ?? false,
            resolveServiceDid: async (url) =>
              (await this.ambient?.ucan.resolveServiceDid(url)) ?? null,
            mintInvocation: async (target, opts) => {
              const ambient = this.ambient;
              const userDid = this.userDid;
              if (!ambient || !userDid)
                throw new Error('the user object is not booted');
              return ambient.ucan.mintInvocation(userDid, target, opts);
            },
          },
          logger: console,
        },
        {
          ...(settings.capMs !== undefined
            ? { blockingCapMs: settings.capMs }
            : {}),
          ...(settings.cacheTtlMs !== undefined
            ? { cacheTtlMs: settings.cacheTtlMs }
            : {}),
        },
      );
      return this.userContextFetcher;
    }

    /**
     * Start a turn's user-context prefetch — stale-while-revalidate, as the
     * Node AgentBuilder does it. A thread whose checkpoint already holds a
     * gathered context never waits; it refreshes the room's cache in the
     * background (a no-op while the cache is fresh), so the NEXT session in
     * the room starts from it. A channel thread also takes the cached answer
     * when the cache is warm (indexed channel history invalidates it, so a
     * later turn picks up the refresh); other clients never take a newer
     * answer (first-contact policy). First contact — including
     * a thread whose earlier first turn got nothing (timeout, failure, skip)
     * — waits for the gather, at most the cap. Returns the step the build
     * awaits right before the agent is built, or null where this turn
     * writes no context. Nothing here throws; every gather is handed to
     * `ctx.waitUntil`, so one that outlives the cap still fills the cache.
     */
    private startUserContextPrefetch(input: {
      sessionId: string;
      roomId: string | undefined;
      userDid: string;
      delegation: UcanDelegation;
      prior: unknown;
      client: TurnRequest['client'];
      roomKind: TurnRequest['roomKind'];
      /** The provider's cache has expired, so the prompt may change. */
      coldTurn: boolean;
    }): UserContextSettle | null {
      // A first contact that fetches nothing still prints the one
      // first-contact line (see the settle step below), with its reason, so
      // a warn-level reading of the logs accounts for every first turn.
      const skipped = (reason: string): null => {
        if (!hasUserContext(input.prior)) {
          console.warn(
            `[user-context] first contact room=${input.roomId ?? '-'} session=${input.sessionId} outcome=skipped reason=${reason} waited=0ms`,
          );
        }
        return null;
      };
      // Task runs never get the user's memory (see `scheduleHistoryIndexing`).
      if (input.sessionId.startsWith(TASK_SESSION_PREFIX)) return null;
      if (!input.roomId) return skipped('no-room');
      const settings = this.userContextSettings();
      if (!settings) return skipped('disabled');
      const ambient = this.ambient;
      if (!ambient) return skipped('not-booted');
      // A group room's reply is posted to every member: one user's memory
      // must not be (as direct reads are not, see `admissionApplies`).
      if (input.client === 'matrix' && input.roomKind === 'group') {
        return skipped('group-room');
      }
      // Without a memory grant the gather could only fail at the mint: skip
      // it before any request (the engine's did.json included).
      if (
        !ambient.ucan.hasCapability(
          input.delegation,
          MEMORY_CAPABILITY.resource,
          MEMORY_CAPABILITY.action,
        )
      ) {
        return skipped('no-memory-grant');
      }
      const fetcher = this.userContextFetcherFor(settings);
      const params: UserContextFetchParams = {
        roomId: input.roomId,
        userDid: input.userDid,
        sessionId: input.sessionId,
      };
      const keepGathering = (): void =>
        this.ctx.waitUntil(
          fetcher.refresh(params).catch((err: unknown) => {
            console.warn(
              `[user-context] background refresh failed: ${err instanceof Error ? err.message : String(err)}`,
            );
          }),
        );
      if (hasUserContext(input.prior)) {
        // A channel session is one long conversation, so it takes a newer
        // room answer — but only one already in the cache: an upload that
        // just invalidated the room must not make the next message wait for
        // a gather. On a miss the thread keeps its context and the
        // (single-flight) refresh warms the cache for a later turn. The
        // answer sits in the system prompt, so it waits for a cold turn: a
        // change there re-reads the whole request at the uncached price.
        const warm =
          input.client === 'channel' && input.coldTurn
            ? fetcher.readCached(input.roomId)
            : undefined;
        keepGathering();
        if (!warm) return null;
        const context = withEverySlot(warm.context);
        return async () => context;
      }
      const pending = fetcher
        .fetch(params)
        .catch((err: unknown): UserContextFetchOutcome => {
          const reason = err instanceof Error ? err.message : String(err);
          console.warn(`[user-context] failed: ${reason}`);
          return { kind: 'failed', reason };
        });
      // Joins the gather `fetch` started (a no-op on a cache hit).
      keepGathering();
      return async (onSlow, signal) => {
        if (signal.aborted) return undefined;
        const waitedFrom = Date.now();
        const timer = setTimeout(onSlow, USER_CONTEXT_PROGRESS_GRACE_MS);
        let onAbort: (() => void) | undefined;
        const aborted = new Promise<undefined>((resolve) => {
          onAbort = () => resolve(undefined);
          signal.addEventListener('abort', onAbort, { once: true });
        });
        try {
          const outcome = await Promise.race([pending, aborted]);
          // One line per first contact, at warn so it stands out when logs
          // are read at warn and above: what the turn was given and how
          // long it waited for it.
          const reason =
            outcome?.kind === 'skipped' || outcome?.kind === 'failed'
              ? ` reason=${outcome.reason}`
              : '';
          console.warn(
            `[user-context] first contact room=${input.roomId} session=${input.sessionId} outcome=${outcome?.kind ?? 'aborted'}${reason} waited=${Date.now() - waitedFrom}ms`,
          );
          return outcome?.kind === 'cached' || outcome?.kind === 'fresh'
            ? withEverySlot(outcome.context)
            : undefined;
        } finally {
          clearTimeout(timer);
          if (onAbort) signal.removeEventListener('abort', onAbort);
        }
      };
    }

    /** `GET /debug/context` — the prefetch for a session's room, else the user's room. */
    private async userContextPrefetchStatus(
      sessionId: string | undefined,
    ): Promise<UserContextPrefetchStatus> {
      const userDid = this.userDid;
      const sessionRoom = sessionId
        ? (this.sessionRooms.get(sessionId) ??
          (await this.sessions?.getSession(sessionId))?.roomId)
        : undefined;
      const room =
        sessionRoom ??
        this.mainRoomId ??
        (userDid
          ? (await this.gateway.resolveUserRoom(userDid).catch(() => null))
              ?.roomId
          : undefined);
      const status =
        room && this.userContextFetcher
          ? this.userContextFetcher.status(room)
          : undefined;
      const last = status?.lastOutcome;
      return {
        enabled: this.userContextSettings() !== null,
        ...(room ? { room } : {}),
        cached: status?.cached ?? false,
        ...(status?.ageMs !== undefined ? { ageMs: status.ageMs } : {}),
        inFlight: status?.inFlight ?? false,
        ...(last ? { lastOutcome: last.kind } : {}),
        ...(last?.kind === 'failed' || last?.kind === 'skipped'
          ? { lastReason: last.reason }
          : {}),
        ...(last?.kind === 'fresh'
          ? { lastMs: last.ms, lastSlots: last.slots }
          : {}),
        ...(status?.lastAt !== undefined
          ? { lastAt: new Date(status.lastAt).toISOString() }
          : {}),
      };
    }

    async listMessages(
      identity: TurnIdentity,
      sessionId: string,
    ): Promise<string> {
      await this.ready(identity);
      const messages = (await this.saver!.listThreadMessages(sessionId)).filter(
        (m) => !isSummarizationMessage(m),
      );
      const { messages: dtos } = await transformTranscript(messages);
      return JSON.stringify(dtos);
    }

    /**
     * Anonymous feedback, step one (src/feedback/submit.ts): the message must
     * be a completed Agent reply in this user's own session; then the
     * idempotency marker and the user's submission limit decide. The shell
     * holds the feedback text; it never reaches this object.
     */
    async reserveMessageFeedback(
      identity: TurnIdentity,
      target: FeedbackTarget,
    ): Promise<FeedbackReservation> {
      await this.ready(identity);
      const reservation = await reserveFeedback(
        {
          sessionExists: async (sessionId) =>
            (await this.sessions!.getSession(sessionId)) !== undefined,
          transcript: async (sessionId) =>
            (
              await transformTranscript(
                (await this.saver!.listThreadMessages(sessionId)).filter(
                  (m) => !isSummarizationMessage(m),
                ),
              )
            ).messages,
          // A queued run has not written its user message yet, so it does
          // not make the latest reply incomplete; a running one has.
          runActive: async (sessionId) => {
            const status = (
              this.runs?.activeForSession(sessionId)?.record ??
              (await this.runStore?.activeForSession(sessionId))
            )?.status;
            return status === 'running' || status === 'recovering';
          },
          markers: this.feedbackMarkers!,
        },
        target,
      );
      if (reservation.kind === 'reserved') this.markDirty();
      return reservation;
    }

    /** Anonymous feedback, step two: settle the reservation (`FeedbackMarkers.settle`). */
    async settleMessageFeedback(
      identity: TurnIdentity,
      target: FeedbackTarget,
      outcome: FeedbackSettlement,
    ): Promise<void> {
      await this.ready(identity);
      await this.feedbackMarkers!.settle(target, outcome);
      this.markDirty();
    }

    async listMessagesPage(
      identity: TurnIdentity,
      sessionId: string,
      options: TranscriptPageOptions,
    ): Promise<
      { ok: true; json: string } | { ok: false; status: 400; message: string }
    > {
      await this.ready(identity);
      try {
        const page = await pageThreadTranscript(
          this.saver!,
          sessionId,
          options,
        );
        return { ok: true, json: JSON.stringify(page) };
      } catch (err) {
        if (err instanceof TranscriptCursorError)
          return { ok: false, status: 400, message: err.message };
        throw err;
      }
    }

    /**
     * The shell deposited a (new) delegation for this user: adopt it now so
     * header-less turns mint from it immediately. Does not boot the object.
     */
    async setDelegation(
      userDid: string,
      raw: string,
      expiration?: number,
    ): Promise<void> {
      this.delegations.set(
        userDid,
        await this.delegationRecord(raw, expiration),
      );
      this.delegationMissUntil = 0;
      await this.ctx.storage.put(META_DELEGATION, {
        raw,
        at: Date.now(),
        ...(typeof expiration === 'number' ? { expiration } : {}),
      } satisfies StoredDelegation);
      await this.onDelegationReplaced();
    }

    /**
     * The user revoked their delegation: forget the cached copy so plugin
     * mints stop at once (Node's `revokeDelegationForUser` clears its cache
     * for the same reason). The next header-less turn re-reads the room
     * state, which the shell has already cleared.
     */
    async clearDelegation(userDid: string): Promise<void> {
      this.delegations.delete(userDid);
      this.delegationMissUntil = 0;
      await this.ctx.storage.delete(META_DELEGATION);
    }

    async finishWorkStatus(
      requestId: string,
      phase: 'done' | 'superseded',
    ): Promise<void> {
      // The gateway calls this at the end of every room turn and waits for
      // it, holding one of its turn slots: answer at once. The card's
      // closing post goes back to the gateway, so it is made from a fresh
      // invocation (fresh-invocation.ts), in the background.
      for (const [sessionId, inFlight] of this.matrixTurns)
        if (inFlight === requestId) this.matrixTurns.delete(sessionId);
      const card = this.workStatus;
      if (!card?.has(requestId)) return;
      this.ctx.waitUntil(
        (async () => {
          const lease = await this.freshInvocations.enter(
            `status card ${requestId}`,
          );
          try {
            await card.finish(requestId, phase);
          } finally {
            lease.end();
          }
        })(),
      );
    }

    /**
     * Ask the web app to open its "authorize for Matrix" modal in place when a
     * Matrix turn finds no valid delegation — the Node AgentBuilder's
     * `maybePromptReauth`, throttled per object
     * (`UCAN_REAUTH_PROMPT_THROTTLE_SECONDS`, default 6 h). Never throws; the
     * prompt outlives the turn under `waitUntil` while it is retried across a
     * gateway restart (see reauth-prompt.ts for the ordering that matters).
     */
    private promptReauth(userDid: string, roomId: string): void {
      this.reauthPrompter ??= new ReauthPrompter({
        throttleMs: reauthThrottleSeconds(this.env) * 1000,
        getStamp: () => this.ctx.storage.get<number>(META_REAUTH_PROMPT_AT),
        setStamp: (at) => this.ctx.storage.put(META_REAUTH_PROMPT_AT, at),
        send: (room, txnId) =>
          this.gateway.sendEvent(
            room,
            'ixo.oracle.delegation_required',
            JSON.stringify({
              oracleEntityDid: this.core.identity.entityDid,
              oracleDid: this.env.ORACLE_DID,
            }),
            { txnId },
          ),
        keepAlive: (work) => this.ctx.waitUntil(work),
        log: (message) => console.log(message),
        warn: (message) => console.warn(message),
      });
      void this.reauthPrompter.prompt(userDid, roomId);
    }

    /** Debug route: forget when the last re-authorise prompt was posted, so a drill can trigger the next one. */
    async debugResetReauthThrottle(): Promise<void> {
      await this.ctx.storage.delete(META_REAUTH_PROMPT_AT);
    }

    /**
     * A turn that died mid-way leaves committed checkpoint steps with no dirty
     * mark (the mark is set at the end of a turn). Compare the file's write
     * generation with the last upload's on boot and mark the copy dirty when
     * it moved on; one batched storage read per boot (see boot-dirty.ts).
     */
    private async reconcileDirtyOnBoot(
      db: DoSqliteDatabase,
      userDid: string,
    ): Promise<void> {
      if (this.dirty) return;
      const got = await this.ctx.storage.get<unknown>([
        META_DIRTY,
        META_UPLOADED_GEN,
      ]);
      const decision = decideBootDirty({
        dirtyInMemory: this.dirty,
        dirtyFlag: got.get(META_DIRTY),
        uploadedGen: got.get(META_UPLOADED_GEN),
        writeGeneration: db.writeGeneration,
      });
      if (decision === 'flagged') {
        // The mark is on disk already (its deadline too); adopt it and make
        // sure the alarm is armed for that deadline.
        this.dirty = true;
        void this.armFlush(Date.now() + FLUSH_DEBOUNCE_MS);
      } else if (decision === 'behind-upload') {
        console.log(
          `[user-do] working copy of ${userDid} is at generation ${db.writeGeneration}, last upload at ${String(got.get(META_UPLOADED_GEN))} — a turn ended without marking it; flushing`,
        );
        this.markDirty();
      }
    }

    /** Operator probe (`GET /debug/delegation`): what header-less turns would mint from. */
    async delegationStatus(userDid: string): Promise<{
      present: boolean;
      expiration?: number;
      source: 'memory' | 'storage' | 'none';
    }> {
      const stored =
        await this.ctx.storage.get<StoredDelegation>(META_DELEGATION);
      const inMemory = this.delegations.get(userDid);
      if (inMemory) {
        const expiration = inMemory.expiration ?? stored?.expiration;
        return {
          present: true,
          source: 'memory',
          ...(typeof expiration === 'number' ? { expiration } : {}),
        };
      }
      if (stored?.raw) {
        return {
          present: true,
          source: 'storage',
          ...(typeof stored.expiration === 'number'
            ? { expiration: stored.expiration }
            : {}),
        };
      }
      return { present: false, source: 'none' };
    }

    /**
     * `POST /messages/abort`: stop the session's active run. The run is
     * closed as `aborted` with the text streamed so far kept on its row;
     * a queued run is dropped. (A client that merely disconnects does NOT
     * reach here — runs outlive their connections.)
     */
    /**
     * Stop the session's current message. From `POST /messages/abort`
     * (`identity` given) the object is booted first — the boot recovers the
     * runs a previous incarnation left, so a run only the store still knows
     * (`recovering` after a reset) is live and stopped like any other — and
     * the answer waits until the runs it stopped have ended (at most the
     * supersede grace), so the client's next look sees the chat idle. The
     * scheduler calls it on a booted object without `identity`.
     */
    async abortTurn(
      sessionId: string,
      identity?: TurnIdentity,
    ): Promise<boolean> {
      if (identity) {
        await this.ready(identity);
        if (await this.runs?.abortSessionSettled(sessionId)) return true;
      } else if (this.runs?.abortSession(sessionId)) return true;
      const controller = this.aborts.get(sessionId);
      if (!controller) return false;
      controller.abort();
      this.aborts.delete(sessionId);
      return true;
    }

    /**
     * A room turn runs at most once per Matrix event, however many times the
     * gateway asks (it asks again after a reset, see the inbox in
     * `src/matrix/gateway-do.ts`). The ledger and the in-flight map decide:
     * answered → stored reply; running → attach; started but lost in a reset
     * of this object → refused (tools may have run), the user is told to
     * retry; unknown → run once. HTTP and task turns carry no event id and
     * always run.
     */
    async runTurn(req: TurnRequest): Promise<TurnResult> {
      // A room turn comes from the gateway (task turns carry no event id and
      // start from this object's own alarm): start it from a fresh
      // invocation before its first call out (fresh-invocation.ts).
      if (req.client !== 'matrix' || !req.eventId)
        return this.runTurnInPlace(req);
      const eventId = req.eventId;
      // Claimed before the first await: a second dispatch of the same event
      // (a gateway replay after a reset) while this one waits for its alarm
      // must attach, not pass the ledger check alongside it.
      const claimed = this.roomTurnClaims.get(eventId);
      if (claimed) {
        console.log(
          `[user-do] turn for ${eventId} is already claimed; the gateway asked again and attaches to it`,
        );
        return claimed;
      }
      const turn = (async (): Promise<TurnResult> => {
        const lease = await this.freshInvocations.enter(
          `room turn ${req.requestId}`,
        );
        try {
          return await this.runTurnInPlace(req);
        } finally {
          lease.end();
        }
      })();
      this.roomTurnClaims.set(eventId, turn);
      void turn
        .finally(() => {
          if (this.roomTurnClaims.get(eventId) === turn)
            this.roomTurnClaims.delete(eventId);
        })
        .catch(() => undefined);
      return turn;
    }

    private async runTurnInPlace(req: TurnRequest): Promise<TurnResult> {
      await this.ready(req.identity);
      const eventId = req.client === 'matrix' ? req.eventId : undefined;
      const ledger = this.matrixLedger;
      if (!eventId || !ledger) {
        const verdict = await this.gateHeaderlessTurn(req);
        return isGateRefusal(verdict)
          ? refusedTurnResult(req, verdict.refusal)
          : this.runTurnOnce(admittedTurn(req, verdict));
      }

      const running = this.matrixTurnRuns.get(eventId);
      if (running) {
        console.log(
          `[user-do] turn for ${eventId} is still running; the gateway asked again and attaches to it`,
        );
        return running;
      }
      const existing = await ledger.get(eventId);
      switch (decideMatrixTurn(existing)) {
        case 'answered':
          console.log(
            `[user-do] turn for ${eventId} already answered; returning the stored reply`,
          );
          return {
            sessionId: req.sessionId,
            requestId: req.requestId,
            text: existing?.replyText ?? '',
            ...(existing?.replyPlan ? { plan: existing.replyPlan } : {}),
            toolCalls: [],
            replayed: true,
          };
        case 'interrupted': {
          // The object reset mid-turn. The run may be recovering (durable
          // runs): attach to it and answer with its reply; only a run that
          // is over without a reply is refused.
          const attached = existing?.requestId
            ? await this.attachToRun(existing.requestId, req)
            : null;
          if (attached) return attached;
          throw new Error(`${TURN_INTERRUPTED_MARKER} (${eventId})`);
        }
        case 'run':
          break;
      }
      // Before the ledger records the event: a refused message leaves no
      // trace, and the gateway's replay of it asks the gate again.
      const verdict = await this.gateHeaderlessTurn(req);
      if (isGateRefusal(verdict))
        return refusedTurnResult(req, verdict.refusal);
      await ledger.start(eventId, req.sessionId, req.requestId);
      const run = this.runTurnOnce(admittedTurn(req, verdict))
        .then(async (result) => {
          await ledger.answer(eventId, result.text, result.plan);
          return result;
        })
        .finally(() => {
          if (this.matrixTurnRuns.get(eventId) === run)
            this.matrixTurnRuns.delete(eventId);
        });
      this.matrixTurnRuns.set(eventId, run);
      // The turn's I/O belongs to this RPC's request context. If the gateway
      // that made the call is reset, the context would be cancelled with it:
      // fetches started afterwards (the next model call, the next tool) never
      // settle, and the turn hangs forever — with a replay attached to it.
      // `waitUntil` keeps the context alive until the turn has ended, so the
      // turn finishes, the ledger records the reply, and the replayed request
      // returns it.
      this.ctx.waitUntil(run.catch(() => undefined));
      return run;
    }

    /**
     * The gate for a turn that comes through `runTurn` (Matrix rooms, task
     * runs). A Portal request was gated by `fetch` already (the non-streamed
     * turn reaches `runTurn` after it).
     */
    private gateHeaderlessTurn(req: TurnRequest): Promise<TurnGateVerdict> {
      return req.client === 'portal'
        ? Promise.resolve(null)
        : this.gateTurn(this.gateScopeOf(req));
    }

    private async runTurnOnce(req: TurnRequest): Promise<TurnResult> {
      // Matrix turns drive a `work_status` card in the user's thread; a newer
      // message on the same session supersedes the previous card (the
      // previous turn itself is aborted by prepareTurn).
      const card =
        req.client === 'matrix' && req.roomId && req.eventId && this.workStatus
          ? this.workStatus
          : null;
      if (card && req.roomId && req.eventId) {
        const previous = this.matrixTurns.get(req.sessionId);
        if (previous && previous !== req.requestId)
          void card.finish(previous, 'superseded');
        this.matrixTurns.set(req.sessionId, req.requestId);
        card.beginTurn({
          requestId: req.requestId,
          roomId: req.roomId,
          threadId: req.threadId ?? req.eventId,
          sessionId: req.sessionId,
          forEventId: req.eventId,
        });
        card.emit(req.requestId, 'routing');
      }
      // Every turn is a durable run (docs/plans/durable-runs.md): recorded
      // before the first model call, kept alive by the alarm, resumed after
      // a reset. Headless turns (Matrix, tasks) simply await the outcome.
      const { live } = await this.runs!.begin({
        runId: crypto.randomUUID(),
        sessionId: req.sessionId,
        requestId: req.requestId,
        client: req.client,
        request: this.runRequestJson(
          req,
          storedRunRequest(req, { timezone: req.identity.timezone }),
        ),
        multitask: req.multitask ?? this.runConfig.multitaskDefault,
        ...(req.taskRunId ? { taskRunId: req.taskRunId } : {}),
      });
      const outcome = await live.done;
      if (outcome.status !== 'finished') {
        const reason =
          outcome.error instanceof Error
            ? outcome.error.message
            : outcome.error !== undefined
              ? String(outcome.error)
              : `turn ${outcome.status}`;
        if (outcome.status === 'failed' && mentionsLoopLimit(outcome.error))
          console.warn(
            `[loop-limit] turn ${req.requestId} (${req.client}) failed: Cloudflare's loop limit refused one of its calls — ${reason}`,
          );
        throw new Error(reason);
      }
      card?.emit(req.requestId, 'delivering');
      return {
        sessionId: req.sessionId,
        requestId: req.requestId,
        text: outcome.text,
        ...(outcome.plan ? { plan: JSON.stringify(outcome.plan) } : {}),
        ...(outcome.messageId !== undefined
          ? { messageId: outcome.messageId }
          : {}),
        toolCalls: outcome.toolCalls ?? [],
      };
    }

    /**
     * A Matrix turn asked about again after this object reset: hand back the
     * reply of its (recovering or finished) run instead of refusing it.
     */
    private async attachToRun(
      requestId: string,
      req: TurnRequest,
    ): Promise<TurnResult | null> {
      const live = this.runs?.byRequestId(requestId);
      if (live) {
        console.log(
          `[user-do] turn ${requestId} for ${req.eventId} is being recovered; the gateway attaches to it`,
        );
        const outcome = await live.done;
        if (outcome.status !== 'finished') return null;
        return {
          sessionId: req.sessionId,
          requestId: req.requestId,
          text: outcome.text,
          ...(outcome.plan ? { plan: JSON.stringify(outcome.plan) } : {}),
          ...(outcome.messageId ? { messageId: outcome.messageId } : {}),
          toolCalls: outcome.toolCalls ?? [],
          replayed: true,
        };
      }
      const record = await this.runStore?.getByRequestId(requestId);
      if (record?.status === 'finished') {
        const plan = parseReplyPlan(await this.runStore!.getPlan(record.runId));
        return {
          sessionId: req.sessionId,
          requestId: req.requestId,
          text: record.partialText ?? '',
          ...(plan ? { plan: JSON.stringify(plan) } : {}),
          ...(record.messageId ? { messageId: record.messageId } : {}),
          toolCalls: [],
          replayed: true,
        };
      }
      return null;
    }

    /**
     * One bounded blob-compaction step. Returns true while work remains.
     * On completion: reclaim pages and export the (smaller) file.
     */
    private async compactionTick(db: DoSqliteDatabase): Promise<boolean> {
      this.compactDone ??=
        (await this.ctx.storage.get<boolean>(META_COMPACT_DONE)) ?? false;
      if (this.compactDone) return false;
      this.compactCursors ??=
        (await this.ctx.storage.get<CompactCursors>(META_COMPACT_CURSORS)) ??
        {};
      const step = await compactStep(db, COMPACT_BATCH, this.compactCursors);
      this.compactCursors = step.cursors;
      await this.ctx.storage.put(META_COMPACT_CURSORS, step.cursors);
      if (step.savedBytes > 0) {
        const prior =
          (await this.ctx.storage.get<number>(META_COMPACT_SAVED)) ?? 0;
        await this.ctx.storage.put(META_COMPACT_SAVED, prior + step.savedBytes);
      }
      if (!step.done) return true;
      const { vacuumed } = await finishCompaction(db, {
        fileSize: db.fileSize,
      });
      this.compactDone = true;
      await this.ctx.storage.put(META_COMPACT_DONE, true);
      const saved =
        (await this.ctx.storage.get<number>(META_COMPACT_SAVED)) ?? 0;
      if (saved > 0) {
        console.log(
          `[user-do] blob compaction complete for ${this.userDid}: ${saved} bytes saved (${vacuumed} vacuum), exporting the compacted file`,
        );
        // One export at the end, not per batch — flushing a multi-GB file
        // after every 300 rows would dwarf the savings.
        this.markDirty();
      } else if (await this.unflushedLocalWrites(db)) {
        // Nothing saved, but the closing vacuum rewrote the file: an
        // unmarked write would keep the owner copy unverifiable, and the
        // idle wipe waiting on it, until some later boot noticed.
        this.markDirty();
      }
      return false;
    }

    /**
     * Slack watermark alert when the working copy crosses a new whole-GB
     * threshold toward the 10 GB DO cap. Fire-and-forget off the flush path.
     */
    private checkSizeAlert(fileBytes: number): void {
      const webhook = this.env.SLACK_ALERT_WEBHOOK_URL;
      const userDid = this.userDid;
      if (!webhook || !userDid) return;
      void (async () => {
        this.sizeAlertGb ??=
          (await this.ctx.storage.get<number>(META_SIZE_ALERT_GB)) ?? 0;
        const gb = crossedGbThreshold(fileBytes, this.sizeAlertGb);
        if (gb === null) return;
        this.sizeAlertGb = gb;
        await this.ctx.storage.put(META_SIZE_ALERT_GB, gb);
        await postSlackAlert(
          webhook,
          storageAlertText({
            network: this.env.NETWORK,
            oracleName: this.core.identity.name,
            oracleDid: this.env.ORACLE_DID,
            userDid,
            fileBytes,
            gb,
          }),
        );
        console.warn(
          `[user-do] storage watermark alert sent: ${userDid} crossed ${gb} GB`,
        );
      })().catch((err: unknown) => {
        console.warn(
          `[user-do] size alert failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }

    /**
     * Push the working copy to the user's owner store — without ever holding
     * the file in memory:
     *
     *   1. nothing written since the last upload (VFS write generation) →
     *      done, no reads at all;
     *   2. otherwise pin a snapshot (SQLite keeps committing; the VFS shadows
     *      the pages the snapshot needs) and hash it in one streamed pass —
     *      same checksum as last time → done, no upload;
     *   3. otherwise the store streams the snapshot upstream (gzip → tus
     *      parts → temp path → swap; see `IxoVfsOwnerStore.save`).
     *
     * A failed upload leaves the copy dirty for the next tick; after
     * `FLUSH_FALLBACK_AFTER_FAILURES` consecutive failures the legacy Matrix
     * media path takes the snapshot instead, loudly. Single-flight: a call
     * while one runs joins it.
     */
    async flushToOwnerStore(): Promise<FlushResult> {
      if (!this.db) {
        // A cold (evicted) object: boot from the persisted identity first, so
        // an operator's `POST /debug/storage/flush` is never a silent no-op.
        const userDid =
          this.userDid ?? (await this.ctx.storage.get<string>(META_USER_DID));
        if (userDid) await this.ready({ userDid }, { recordAccess: false });
      }
      if (this.flushInFlight) return this.flushInFlight;
      const run = this.flushOnce().finally(() => {
        this.flushInFlight = null;
      });
      this.flushInFlight = run;
      return run;
    }

    private async flushOnce(): Promise<FlushResult> {
      const db = this.db;
      const store = this.ownerStore;
      if (!db || !store) return { uploaded: false, bytes: 0 };
      this.checkSizeAlert(db.fileSize);
      this.sizeReporter.report();
      const knownEtag = await this.ctx.storage.get<string>(META_OWNER_ETAG);
      const uploadedGen = await this.ctx.storage.get<number>(META_UPLOADED_GEN);
      if (uploadedGen !== undefined && uploadedGen === db.writeGeneration) {
        await this.clearDirty();
        return {
          uploaded: false,
          bytes: db.fileSize,
          etag: knownEtag,
          skipped: 'unchanged-generation',
        };
      }

      const snapshot = await db.snapshot();
      try {
        // One pass yields the change gate (hash) AND the length the store
        // needs to upload; the upload is the only other read of the file.
        const { sha256Hex: checksum, gzippedLength } = await measureForSave(
          snapshot.open(),
        );
        const last = await this.ctx.storage.get<string>(META_LAST_CHECKSUM);
        if (last === checksum) {
          await this.ctx.storage.put(META_UPLOADED_GEN, snapshot.generation);
          await this.clearDirty();
          return {
            uploaded: false,
            bytes: snapshot.size,
            etag: knownEtag,
            skipped: 'unchanged-checksum',
          };
        }

        let saved: { etag: string; bytes: number };
        try {
          saved = await store.save(snapshot, { gzippedLength });
        } catch (err) {
          // Never diverted anywhere else: the working copy in Durable Object
          // storage is durable, stays dirty, and is retried. Loud from the
          // third consecutive failure so an outage (or a user without an
          // `ixo:filesystem` delegation) is visible in the logs.
          const failures =
            ((await this.ctx.storage.get<number>(META_FLUSH_FAILURES)) ?? 0) +
            1;
          const detail = err instanceof Error ? err.message : String(err);
          if (err instanceof VfsNoDelegationError) {
            // Nothing to retry until the user deposits a delegation that
            // reaches the owner copy: say so once, drop the deadline, and
            // let the next delegation (or the next turn's daily deadline)
            // upload it.
            const already = await this.ctx.storage.get<unknown>(
              META_FLUSH_WAITS_FOR_DELEGATION,
            );
            if (already === undefined) {
              await this.ctx.storage.put(META_FLUSH_WAITS_FOR_DELEGATION, {
                reason: detail,
                since: Date.now(),
              });
              console.warn(
                `[user-do] owner copy for ${this.userDid} waits for a delegation — working copy kept, no retry until one arrives: ${detail}`,
              );
            }
            this.flushAt = null;
            await this.ctx.storage.delete(META_FLUSH_AT);
            throw err;
          }
          await this.ctx.storage.put(META_FLUSH_FAILURES, failures);
          const line = `[user-do] owner-store flush failed (${failures} in a row) for ${this.userDid} — working copy kept dirty, retrying in ${FLUSH_RETRY_DELAY_MS / 60_000} min: ${detail}`;
          if (failures >= FLUSH_FAILURES_ERROR_THRESHOLD) console.error(line);
          else console.warn(line);
          await this.scheduleFlushRetry(Date.now() + FLUSH_RETRY_DELAY_MS);
          throw err;
        }
        await this.ctx.storage.put(META_OWNER_ETAG, saved.etag);
        await this.ctx.storage.put(META_LAST_CHECKSUM, checksum);
        await this.ctx.storage.put(META_LAST_FLUSH, Date.now());
        await this.ctx.storage.put(META_UPLOADED_GEN, snapshot.generation);
        await this.ctx.storage.delete([
          META_FLUSH_FAILURES,
          META_FLUSH_WAITS_FOR_DELEGATION,
        ]);
        await this.clearDirty();
        console.log(
          `[user-do] flushed ${snapshot.size} bytes (${saved.bytes} sent) to ${store.kind} for ${this.userDid} (${saved.etag})`,
        );
        const legacyRemoved = await this.removeLegacyCopyIfAny(saved.etag);
        return {
          uploaded: true,
          bytes: saved.bytes,
          etag: saved.etag,
          ...(legacyRemoved ? { legacyRemoved } : {}),
        };
      } finally {
        snapshot.close();
      }
    }

    /**
     * Remove the user's legacy Matrix copy once VFS is confirmed to hold
     * `etag` (just uploaded, or just loaded from VFS). Runs at most until it
     * succeeds or finds no legacy copy — then `META_LEGACY_CLEARED` stops the
     * lookups for good. Errors are logged and retried on the next occasion.
     */
    private async removeLegacyCopyIfAny(etag: string): Promise<boolean> {
      const store = this.ownerStore;
      if (!store?.removeLegacyCopy) return false;
      if (await this.ctx.storage.get<boolean>(META_LEGACY_CLEARED))
        return false;
      // Defence in depth: never drop the backstop for an empty working copy —
      // a zero-turn file is not worth confirming against, and redacting here
      // would strip a migrated user's only history if VFS held a stub.
      if (this.db && !(await this.hasLocalTurns(this.db))) return false;
      try {
        const removed = await store.removeLegacyCopy(etag);
        await this.ctx.storage.put(META_LEGACY_CLEARED, true);
        if (removed) {
          console.log(
            `[user-do] legacy Matrix copy removed for ${this.userDid}; VFS is the only copy`,
          );
        }
        return removed;
      } catch (err) {
        console.warn(
          `[user-do] legacy Matrix copy check failed for ${this.userDid} (will retry): ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return false;
      }
    }

    /** Run (and forget) the cleanups a turn registered; each at most once. */
    private async runTurnDisposables(
      disposables: Set<() => void | Promise<void>>,
    ): Promise<void> {
      const pending = [...disposables];
      disposables.clear();
      if (pending.length > 0)
        console.log(
          `[user-do] turn cleanup: running ${pending.length} dispose(s)`,
        );
      for (const dispose of pending) {
        try {
          await dispose();
        } catch (err) {
          console.warn(
            `[user-do] turn cleanup failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }

    private async clearDirty(): Promise<void> {
      // A write that landed while the snapshot was being uploaded keeps the
      // copy dirty; its upload is a full debounce away (the deadline the
      // write found on disk was the one that just ran).
      const uploadedGen = await this.ctx.storage.get<number>(META_UPLOADED_GEN);
      if (
        this.db &&
        uploadedGen !== undefined &&
        uploadedGen !== this.db.writeGeneration
      ) {
        const at = Date.now() + FLUSH_DEBOUNCE_MS;
        this.flushAt = at;
        await this.ctx.storage.put(META_FLUSH_AT, at);
        await this.requestHousekeeping(at);
        return;
      }
      this.dirty = false;
      this.flushAt = null;
      await this.ctx.storage.delete([META_DIRTY, META_FLUSH_AT]);
    }

    /**
     * `POST /debug/storage/reset`: upload what is unsaved, drop the working
     * copy and boot again from the owner copy. `identity` is the caller the
     * shell authenticated, with the delegation the request carried: an
     * object that never booted boots for it (the owner store needs that
     * delegation), and an object bound to another DID refuses before
     * anything is dropped.
     */
    async resetWorkingCopy(
      identity?: TurnIdentity,
    ): Promise<{ reloadedFromOwnerStore: boolean }> {
      const userDid =
        identity?.userDid ??
        this.userDid ??
        (await this.ctx.storage.get<string>(META_USER_DID));
      const caller = identity ?? (userDid ? { userDid } : undefined);
      // On a cold (evicted) object the in-memory dirty flag is gone — boot and
      // consult the persisted marker, or the wipe below discards changes the
      // owner store never received. A booted object only checks the caller.
      if (caller) await this.ready(caller, { recordAccess: false });
      if (
        this.dirty ||
        (await this.ctx.storage.get<boolean>(META_DIRTY)) === true
      ) {
        this.dirty = true;
        await this.flushToOwnerStore();
      }
      await this.wipeWorkingCopy(this.db);
      this.dropInMemoryState();
      if (caller) await this.ready(caller, { recordAccess: false });
      return { reloadedFromOwnerStore: this.reloadedFromOwnerStore };
    }

    /**
     * `GET /debug/sessions/:id` — the raw session row (incl.
     * `lastProcessedCount`, which the public listing does not expose) so a
     * test can observe history indexing without going through the memory
     * engine.
     */
    async debugSession(
      userDid: string,
      sessionId: string,
    ): Promise<Record<string, unknown> | null> {
      await this.ready({ userDid }, { recordAccess: false });
      const session = await this.sessions!.getSession(sessionId);
      if (!session) return null;
      // Whether the thread's agent context was condensed: the summarization
      // middleware's bookkeeping message is stored with the history but
      // never listed, so `GET /messages/:id` alone cannot tell.
      const all = await this.saver!.listThreadMessages(sessionId);
      return {
        ...session,
        threadMessages: all.length,
        summaryMessages: all.filter(isSummarizationMessage).length,
        // Folded into their assistant messages by the listing, not shown alone.
        toolMessages: all.filter((m) => m.type === 'tool').length,
      };
    }

    /**
     * `GET /debug/memory-schema` — fetch the memory engine's tool list with
     * this user's credentials and return `search_memory_engine`'s raw schema
     * plus whether it converts to Zod. Same headers the memory plugin sends.
     */
    /**
     * Operator / testing aid behind `ORACLE_DEBUG_ROUTES`: reset this object
     * the way an unplanned platform reset does — in-memory state and every
     * in-flight turn are gone, committed storage survives, the next request
     * boots a fresh instance. The RPC rejects by design.
     */
    async debugAbortObject(): Promise<void> {
      this.ctx.abort('debug reset requested');
    }

    async debugMemorySchema(userDid: string): Promise<MemorySchemaDebug> {
      await this.ready({ userDid }, { recordAccess: false });
      const ambient = this.ambient;
      const url = this.core.validatedEnv['MEMORY_MCP_URL'];
      if (!ambient || typeof url !== 'string' || url.length === 0) {
        return { error: 'MEMORY_MCP_URL is not configured' };
      }
      const entityDid = memoryEntityDid(
        this.core.validatedEnv['ORACLE_ENTITY_DID'],
      );
      if (!entityDid) {
        return {
          error:
            'ORACLE_ENTITY_DID is not a domain entity DID (did:ixo:entity:<32 hex>)',
        };
      }
      const memoryDid = await ambient.ucan.resolveServiceDid(url);
      if (!memoryDid)
        return { error: 'memory engine DID could not be resolved' };
      const invocation = await ambient.ucan.mintInvocation(
        userDid,
        { did: memoryDid, capability: 'ixo:memory' },
        { can: 'memory/*' },
      );
      if (!invocation)
        return { error: 'no UCAN invocation for the memory engine' };
      const room = await this.gateway
        .resolveUserRoom(userDid)
        .catch(() => null);
      const headers: Record<string, string> = {
        Authorization: `Bearer ${invocation}`,
        'X-Auth-Type': 'ucan',
        'User-Agent': 'LangChain-MCP-Client/1.0',
        [MEMORY_ENTITY_HEADER]: entityDid,
        ...(room?.roomId ? { 'x-room-id': room.roomId } : {}),
      };
      try {
        return (
          (await fetchMemorySchemaDump(url, headers)) ?? {
            error: 'search_memory_engine not in the tool list',
          }
        );
      } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
    }

    async storageStatus(): Promise<StorageStatus> {
      const db = this.db;
      const fileBytes = db?.fileSize ?? 0;
      const vfs = db?.vfsStats();
      const usage = db
        ? await db.pageUsage().catch(() => undefined)
        : undefined;
      return {
        instanceId: this.instanceId,
        instanceUptimeMs: Date.now() - this.bootedAt,
        memorySchemaDump: getMemorySchemaDump(),
        fileBytes,
        pages: Math.ceil(fileBytes / 4096),
        ownerEtag: await this.ctx.storage.get<string>(META_OWNER_ETAG),
        lastFlushAt: await this.ctx.storage.get<number>(META_LAST_FLUSH),
        nextFlushAt: await this.ctx.storage.get<number>(META_FLUSH_AT),
        dirty: this.dirty,
        flushInFlight: this.flushInFlight !== null,
        writeGeneration: db?.writeGeneration,
        uploadedGeneration:
          await this.ctx.storage.get<number>(META_UPLOADED_GEN),
        lastChecksum: await this.ctx.storage.get<string>(META_LAST_CHECKSUM),
        flushFailures:
          (await this.ctx.storage.get<number>(META_FLUSH_FAILURES)) ?? 0,
        flushWaitsForDelegation:
          (await this.ctx.storage.get<{ reason: string; since: number }>(
            META_FLUSH_WAITS_FOR_DELEGATION,
          )) ?? null,
        lastVacuumAt: await this.ctx.storage.get<number>(META_LAST_VACUUM),
        legacyCleared:
          (await this.ctx.storage.get<boolean>(META_LEGACY_CLEARED)) === true,
        lastAccessAt: await this.knownLastAccess(),
        indexingInFlight: this.historyIndexer?.inFlightCount ?? 0,
        activeTurns: this.aborts.size,
        pendingTimers: timerTrackerInstalled()
          ? pendingTimers().length
          : undefined,
        alarmAt: await this.ctx.storage.getAlarm(),
        pageCount: usage?.pageCount,
        freelistCount: usage?.freelistCount,
        sqliteCacheSize: db
          ? await db.cacheSizePragma().catch(() => undefined)
          : undefined,
        chunkCache: vfs
          ? {
              budgetBytes: vfs.cacheBudgetBytes,
              capacityChunks: vfs.cacheCapacityChunks,
              cachedBytes: vfs.cachedPages * 4096,
              hits: vfs.cacheHits,
              misses: vfs.cacheMisses,
              storageReads: vfs.storageReads,
              rowsRead: vfs.rowsRead,
              storageWrites: vfs.storageWrites,
              rowsWritten: vfs.rowsWritten,
            }
          : undefined,
        tier: db
          ? {
              ...db.tierStatus(),
              lastPassAt:
                await this.ctx.storage.get<number>(META_LAST_TIER_PASS),
            }
          : undefined,
      };
    }

    async topicDeliverable(
      identity: TurnIdentity,
      operationId: string,
      command: TopicDeliverableCommand,
    ): Promise<TopicDeliverableResult> {
      if (this.env.TOPIC_DELIVERABLES_ENABLED !== 'true')
        return { ok: false, status: 404, message: 'Not found.' };
      TopicOperationId.parse(operationId);
      // Like every request: waits out an idle eviction in progress and
      // records the access, so the idle tick re-reads this as activity.
      await this.ready(identity);
      const scheduler = this.taskScheduler;
      const db = this.db;
      if (!scheduler || !db) throw new Error('Task scheduler unavailable');
      // Start and cancel write the task row outside any turn; nothing else
      // would schedule their upload (and an unmarked write keeps the owner
      // copy "not current", which blocks eviction for good). A write that
      // committed before a later step threw (the alarm arm) counts too.
      const execute = (): Promise<TopicDeliverableResult> => {
        switch (command.action) {
          case 'start':
            return scheduler.startTopicDeliverable(
              operationId,
              TopicDeliverableRequestSchema.parse(command.request),
            );
          case 'read':
            return scheduler.readTopicDeliverable(operationId);
          case 'cancel':
            return scheduler.cancelTopicDeliverable(
              operationId,
              TopicDeliverableRequestSchema.parse(command.request),
            );
        }
      };
      const generation = db.writeGeneration;
      try {
        return await execute();
      } finally {
        if (this.db === db && db.writeGeneration !== generation)
          this.markDirty();
      }
    }

    async tasksStatus(userDid?: string): Promise<{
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
      }>;
      openRuns: Array<{
        runId: string;
        taskId: string;
        startedAt: string;
        state: 'running' | 'delivering';
        attempts: number;
        retryAt: number | null;
      }>;
    }> {
      // A cold (evicted or reset) object has no scheduler until it boots;
      // reporting "no tasks" for it would be wrong, so boot like the alarm
      // does when the caller — or the stored identity — says whose object.
      if (!this.taskScheduler) {
        const did =
          userDid ?? (await this.ctx.storage.get<string>(META_USER_DID));
        if (did) await this.ready({ userDid: did }, { recordAccess: false });
      }
      const records = this.taskScheduler
        ? await this.taskScheduler.surface.list()
        : [];
      const openRuns = this.taskScheduler
        ? await this.taskScheduler.openRuns()
        : [];
      return {
        now: Date.now(),
        alarm: await this.ctx.storage.getAlarm(),
        schedulerActive: this.taskScheduler !== null,
        openRuns: openRuns.map((r) => ({
          runId: r.runId,
          taskId: r.taskId,
          startedAt: r.startedAt,
          state: r.state,
          attempts: r.attempts,
          retryAt: r.retryAt ?? null,
        })),
        tasks: records.map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          nextRunAt: t.nextRunAt ?? null,
          lastResult: t.lastResult ?? null,
          consecutiveFailures: t.consecutiveFailures,
          deliveryRoomId: t.deliveryRoomId ?? null,
        })),
      };
    }

    // ── realtime (socket.io) channel ─────────────────────────────────────

    /**
     * The socket.io endpoint of this object. Built lazily: the first socket
     * upgrade, hibernation callback or turn needing `ctx.frontend` creates
     * it, and its constructor re-adopts sockets that survived a restart.
     */
    private get realtime(): RealtimeEndpoint {
      this.realtimeEndpoint ??= new RealtimeEndpoint({
        ctx: this.ctx,
        authenticate: (auth) => {
          const headers = new Headers();
          if (auth.invocation) {
            headers.set('authorization', `Bearer ${auth.invocation}`);
            headers.set('x-auth-type', 'ucan');
          }
          if (auth.ucanDelegation)
            headers.set('x-ucan-delegation', auth.ucanDelegation);
          return authenticate(headers, authConfigFromEnv(this.env));
        },
        sessionExists: async (userDid, sessionId) => {
          await this.ready({ userDid });
          return Boolean(await this.sessions!.getSession(sessionId));
        },
        router: this.events,
        logger: console,
        requestAlarm: (at) => this.ctx.waitUntil(this.requestAlarm(at)),
        // Node indexes a session into the memory engine when its last socket
        // disconnects (`WsService.removeClientConnection`); same trigger here.
        onSessionDrained: (sessionId) =>
          this.scheduleHistoryIndexing(sessionId),
        parkTimeoutMs: frontendParkTimeoutMs(this.env),
      });
      return this.realtimeEndpoint;
    }

    /**
     * The session's parked frontend call, for `waitingFor` on run
     * summaries. Never builds the endpoint: without one nothing is parked.
     */
    private readonly parkedFrontendCall = (sessionId: string) =>
      this.realtimeEndpoint?.frontend.parkedFor(sessionId) ?? null;

    async realtimeStatus(): Promise<RealtimeStatus> {
      return {
        ...this.realtime.status(),
        ...(timerTrackerInstalled() ? { pendingTimers: pendingTimers() } : {}),
      };
    }

    /**
     * With `ORACLE_DEBUG_ROUTES=true`, record every live timer so
     * `GET /debug/realtime` can show what keeps the object resident (a
     * pending timer blocks WebSocket hibernation). Idempotent per isolate.
     */
    private installDebugTimerTracker(): void {
      if (this.env.ORACLE_DEBUG_ROUTES === 'true') installTimerTracker();
    }

    override async webSocketMessage(
      ws: WebSocket,
      message: string | ArrayBuffer,
    ): Promise<void> {
      await this.realtime.onMessage(ws, message);
    }

    override async webSocketClose(ws: WebSocket): Promise<void> {
      this.realtime.onClose(ws);
    }

    override async webSocketError(
      ws: WebSocket,
      error: unknown,
    ): Promise<void> {
      this.realtime.onError(ws, error);
    }

    // ── HTTP surface (used by the shell for streaming turns) ─────────────

    override async fetch(request: Request): Promise<Response> {
      this.installDebugTimerTracker();
      const url = new URL(request.url);
      if (url.pathname.startsWith('/socket.io')) {
        return this.realtime.handleUpgrade(request, url);
      }
      if (url.pathname.startsWith('/byo-llm/')) {
        const byoIdentity = JSON.parse(
          request.headers.get('x-identity') ?? '{}',
        ) as TurnIdentity;
        if (!byoIdentity.userDid) {
          return Response.json(
            { statusCode: 400, message: 'x-identity is required' },
            { status: 400 },
          );
        }
        try {
          await this.ready(byoIdentity);
        } catch (err) {
          return readyFailureResponse(err);
        }
        return handleByoRequest(
          this.byo!,
          byoIdentity.userDid,
          request,
          console,
        );
      }
      const joinMatch = /^\/runs\/([^/]+)$/.exec(url.pathname);
      if (joinMatch && request.method === 'GET')
        return this.joinRun(request, decodeURIComponent(joinMatch[1]!), url);
      const match = /^\/turn\/([^/]+)$/.exec(url.pathname);
      if (!match || request.method !== 'POST')
        return new Response('Not found', { status: 404 });
      const sessionId = decodeURIComponent(match[1]!);
      const identity = JSON.parse(
        request.headers.get('x-identity') ?? '{}',
      ) as TurnIdentity;
      const requestId =
        request.headers.get('x-request-id') ?? crypto.randomUUID();
      const parsed = parseTurnBody(await request.text());
      if (!parsed.ok) {
        return Response.json(
          { statusCode: parsed.status, message: parsed.message },
          { status: parsed.status },
        );
      }
      const body = parsed.body;
      // This turn's billing delegation, validated by the shell. It rides on
      // the turn request only: `ready` below stores `identity`'s delegation,
      // never this one.
      const billing = forwardedBillingDelegation(
        request.headers.get(TURN_BILLING_DELEGATION_HEADER),
        identity.userDid,
      );
      if (!billing.ok)
        return Response.json(
          {
            statusCode: 400,
            code: BILLING_DELEGATION_INVALID,
            message: 'Invalid billing delegation',
          },
          { status: 400 },
        );
      try {
        await this.ready(identity);
      } catch (err) {
        return readyFailureResponse(err);
      }
      if (!(await this.sessions!.getSession(sessionId))) {
        return Response.json(
          { statusCode: 404, message: `Session ${sessionId} not found` },
          { status: 404 },
        );
      }
      // Validate attachments up front so a malformed payload is a 400 (the
      // Node DTO's behaviour), not a failed turn.
      let attachments: ReturnType<typeof parseAttachmentInputs>;
      try {
        attachments = parseAttachmentInputs(body.attachments);
      } catch (err) {
        return Response.json(
          {
            statusCode: 400,
            message: err instanceof Error ? err.message : String(err),
          },
          { status: 400 },
        );
      }
      const req: TurnRequest = {
        identity: { ...identity, timezone: body.timezone ?? identity.timezone },
        sessionId,
        message: body.message,
        client: 'portal',
        requestId,
        model: body.model,
        metadata: body.metadata ? JSON.stringify(body.metadata) : undefined,
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(billing.json ? { billingDelegation: billing.json } : {}),
      };
      // The plugins' pre-turn gate: a refusal is the HTTP answer, before the
      // message is mirrored, a run recorded or anything streamed. A
      // restriction rides on the request (and the run stored from it).
      const verdict = await this.gateTurn(
        this.gateScopeOf(req),
        request.signal,
      );
      if (isGateRefusal(verdict))
        return turnRefusalResponse(verdict.refusal, requestId);
      if (platformModelsOf(verdict) === 'deny') req.platformModels = 'deny';
      const stream = body.stream !== false;
      if (!stream) {
        void this.replayToRoom(req, body.message, 'user');
        try {
          const result = await this.runTurn(req);
          void this.replayToRoom(req, result.text, 'oracle');
          // Node's `SendMessageResponse.message` is `{ type, content, id }`.
          const payload: Record<string, unknown> = {
            message: {
              type: 'ai',
              content: result.text,
              id: result.messageId ?? requestId,
            },
            sessionId,
            requestId,
          };
          if (body.returnAllMessages)
            payload.messages = JSON.parse(
              await this.listMessages(identity, sessionId),
            );
          return Response.json(payload, {
            headers: { 'x-request-id': requestId },
          });
        } catch (err) {
          return Response.json(
            {
              statusCode: 500,
              message: err instanceof Error ? err.message : 'Turn failed',
              requestId,
            },
            { status: 500, headers: { 'x-request-id': requestId } },
          );
        }
      }

      // A streamed turn is a durable run: recorded, kept alive and resumable
      // (docs/plans/durable-runs.md). The response is one subscriber of the
      // run's buffer; the run itself outlives it.
      void this.replayToRoom(req, body.message, 'user');
      const { live, queued } = await this.runs!.begin({
        runId: crypto.randomUUID(),
        sessionId,
        requestId,
        client: 'portal',
        request: this.runRequestJson(
          req,
          storedRunRequest(req, {
            timezone: body.timezone,
            tools: body.tools,
            agActions: body.agActions,
            stream: true,
          }),
        ),
        multitask: body.multitask ?? this.runConfig.multitaskDefault,
      });
      if (queued)
        live.buffer.push('router.update', {
          step: 'Queued…',
          sessionId,
          requestId,
          runId: live.runId,
          queued: true,
        });
      const responseStream = createSseSubscriberStream({
        replay: live.buffer.tailAfter(0),
        buffer: live.buffer,
        onCancel: () =>
          console.log(
            `[user-do] client left run ${live.runId} (${sessionId}); the run continues`,
          ),
      });
      return new Response(responseStream, {
        headers: {
          ...SSE_HEADERS,
          'x-request-id': requestId,
          'x-run-id': live.runId,
        },
      });
    }

    /**
     * `GET /runs/:id?after=<seq>` — re-join a run: replay the frames after
     * the cursor (packed segments, then the live tail) and stay attached
     * until its `done` frame. A run that already ended replays what is left
     * and closes with a synthetic `done` carrying its final state.
     */
    private async joinRun(
      request: Request,
      runId: string,
      url: URL,
    ): Promise<Response> {
      const identity = JSON.parse(
        request.headers.get('x-identity') ?? '{}',
      ) as TurnIdentity;
      try {
        await this.ready(identity);
      } catch (err) {
        return readyFailureResponse(err);
      }
      const afterRaw = Number(url.searchParams.get('after') ?? '0');
      const after =
        Number.isFinite(afterRaw) && afterRaw > 0 ? Math.floor(afterRaw) : 0;
      const joined = await this.runs!.join(runId, after);
      if (!joined)
        return Response.json(
          { statusCode: 404, message: `Run ${runId} not found` },
          { status: 404 },
        );
      const { record, replay, buffer } = joined;
      const ended = !buffer || buffer.isClosed;
      const stream = createSseSubscriberStream({
        replay,
        ...(buffer && !buffer.isClosed ? { buffer } : {}),
        ...(ended
          ? {
              trailer: {
                event: 'done',
                data: {
                  runId,
                  status: record.status,
                  ...(record.messageId ? { messageId: record.messageId } : {}),
                  ...(record.partialText && record.status !== 'finished'
                    ? { partialText: record.partialText }
                    : {}),
                  replayed: true,
                },
              },
            }
          : {}),
      });
      return new Response(stream, {
        headers: {
          ...SSE_HEADERS,
          'x-request-id': record.requestId,
          'x-run-id': runId,
          'x-run-status': record.status,
        },
      });
    }

    /**
     * The stored request of a new run. When no admission handler can see the
     * turn (no plugin declares one, or the turn is out of admission's scope)
     * it is recorded as an agent turn from the start, which spares the first
     * attempt both rewrites of the row (`admitting`, then `agent`). Recovery
     * stays correct: a run the graph never checkpointed is retried with its
     * input whatever its disposition.
     */
    private runRequestJson(req: TurnRequest, stored: StoredRunRequest): string {
      if (req.client === 'channel' && req.channel?.routingClarification)
        return JSON.stringify({
          ...stored,
          disposition: {
            kind: 'direct-read',
            text: req.channel.routingClarification,
            title: 'Conversation clarification',
            messageId: `direct:${req.sessionId}:${req.requestId}:ai`,
          },
        });
      const admissible =
        admissionApplies(req) &&
        this.core.plugins.some((plugin) => plugin.getRequestAdmission);
      return JSON.stringify(
        admissible ? stored : { ...stored, disposition: { kind: 'agent' } },
      );
    }

    /**
     * One attempt of a run (the coordinator's `runAttempt` host hook): build
     * the agent for the stored request, stream the turn's frames into the
     * run's buffer, and report the outcome. `resumed` attempts hand the
     * graph no new input, so LangGraph continues from the checkpoint's
     * pending node; the tool-mark middleware keeps that safe.
     */
    private async runAttempt(
      live: LiveRun,
      resumed: boolean,
    ): Promise<RunOutcome> {
      const stored = JSON.parse(live.record.request) as StoredRunRequest;
      const req = stored.turn;
      // Every model call of this attempt (a plugin deciding an event turn,
      // the build, the agent, its title) is reported to `onModelCall` and
      // collected here; the attempt's `onTurnUsage` follows once it ended:
      // always when it got as far as building the agent, otherwise when it
      // made at least one call (an event turn a plugin decided, a build
      // that failed after reading a file).
      const usage: AttemptUsage = {
        calls: new TurnModelCalls(),
        status: 'failed',
        built: false,
      };
      try {
        const outcome = await this.runAttemptTurn(live, resumed, stored, usage);
        usage.status = outcome.status;
        return outcome;
      } finally {
        if (usage.built || usage.calls.size > 0)
          this.reportTurnUsage(req, live.runId, usage.calls, usage.status);
      }
    }

    private async runAttemptTurn(
      live: LiveRun,
      resumed: boolean,
      stored: StoredRunRequest,
      usage: AttemptUsage,
    ): Promise<RunOutcome> {
      const req = stored.turn;
      const reportCall = this.modelCallObserver(
        req,
        live.runId,
        live.abort.signal,
        usage.calls,
      );
      if (req.client === 'channel') {
        if (
          req.channel &&
          (await this.channelTurns!.isCancelled({
            bindingId: req.channel.bindingId,
            requestId: req.requestId,
          }))
        )
          return { status: 'aborted', text: '' };
        await this.ctx.storage.sync();
        // The binding was checked as the request was admitted; a queued or
        // recovered attempt starts later and checks it again.
        if (live.attemptSource !== 'begin')
          await assertChannelAttemptAllowed(req.identity, this.env);
        requireChannelDelegation(
          this.delegations.get(req.identity.userDid),
          Math.floor(Date.now() / 1000),
        );
      }
      // An attempt that starts from `admitting` never reached the agent (the
      // previous incarnation stopped during admission), so the user's message
      // is not in the graph: the agent runs with its input, not from the
      // checkpoint.
      const freshInput = !resumed || stored.disposition?.kind === 'admitting';
      let announced = resumed;
      const announce = (): void => {
        if (announced) return;
        announced = true;
        live.buffer.push('run', {
          runId: live.runId,
          sessionId: req.sessionId,
          requestId: req.requestId,
        });
      };
      // An event turn: the plugins decide what is said, once, and the
      // decision is stored with the run (a restart reads the same).
      if (
        req.client === 'channel' &&
        req.channel?.channelEvent &&
        req.channel.eventNote === undefined
      ) {
        const decided = await this.decideChannelEvent(req, live, reportCall);
        if (decided.kind === 'ignore') {
          announce();
          live.buffer.push('done', { runId: live.runId });
          return { status: 'finished', text: '', toolCalls: [] };
        }
        req.channel.eventNote = decided.note;
        stored.disposition =
          decided.kind === 'reply'
            ? {
                kind: 'direct-read',
                text: decided.text,
                title: 'Update',
                messageId: `direct:${req.sessionId}:${req.requestId}:ai`,
              }
            : { kind: 'agent' };
        const request = JSON.stringify(stored);
        await this.runStore!.update(live.runId, { request });
        live.record.request = request;
      }
      if (!stored.disposition && !resumed) {
        stored.disposition = { kind: 'admitting' };
        const request = JSON.stringify(stored);
        await this.runStore!.update(live.runId, { request });
        live.record.request = request;
      }
      if (!stored.disposition || stored.disposition.kind === 'admitting') {
        let admission: RequestAdmissionResult = { kind: 'pass' };
        try {
          if (stored.disposition?.kind === 'admitting' && admissionApplies(req))
            admission = await admitRequest(
              this.core.plugins,
              {
                user: {
                  did: req.identity.userDid,
                  matrixUserId: req.identity.matrixUserId ?? '',
                  ucanDelegation: { raw: req.identity.ucanDelegation ?? '' },
                  ...billingUserFields(req.billingDelegation),
                  timezone: req.identity.timezone,
                  currentTime: new Date().toISOString(),
                },
                session: {
                  id: req.sessionId,
                  client: req.client,
                  requestId: req.requestId,
                  roomId:
                    req.roomId ??
                    (await this.sessions!.getSession(req.sessionId))?.roomId,
                  ...(req.roomKind ? { roomKind: req.roomKind } : {}),
                  ...(req.eventId ? { eventId: req.eventId } : {}),
                  ...(req.threadId ? { threadId: req.threadId } : {}),
                  // A channel turn's binding and ad entry point, so a plugin
                  // can record the ad even when it answers the turn itself
                  // (a direct read builds no agent). Plugin code only.
                  ...(req.channel?.bindingRevision
                    ? {
                        channel: {
                          provider: req.channel.provider,
                          bindingId: req.channel.bindingId,
                          bindingRevision: req.channel.bindingRevision,
                          ...(req.channel.entryPoint
                            ? { entryPoint: req.channel.entryPoint }
                            : {}),
                        },
                      }
                    : {}),
                },
                message: req.message,
                metadata: admissionMetadata(req.metadata),
                signal: live.abort.signal,
              },
              {
                env: this.core.validatedEnv,
                timeoutMs: admissionTimeoutMs(this.core.validatedEnv),
                warn: (m) => console.warn(`[user-do] ${m}`),
              },
            );
        } catch (error) {
          return this.refuseTurn(live, req, error, announce, 'admission');
        }
        stored.disposition =
          admission.kind === 'handled'
            ? {
                kind: 'direct-read',
                text: admission.text,
                title: admission.title,
                messageId: `direct:${req.sessionId}:${req.requestId}:ai`,
              }
            : { kind: 'agent' };
        const request = JSON.stringify(stored);
        await this.runStore!.update(live.runId, { request });
        live.record.request = request;
      }
      if (stored.disposition.kind === 'direct-read') {
        try {
          return await this.runDirectRead(
            live,
            req,
            stored.disposition,
            announce,
          );
        } catch (error) {
          return this.refuseTurn(live, req, error, announce, 'direct read');
        }
      }
      const {
        agent,
        stateInput,
        config,
        turnDisposables,
        byoNotice,
        byoProvider,
        toolOutputCapChars,
        delivery,
        usage: budgetUsage,
        domainContext,
        modelCalls,
      } = await this.prepareTurn(
        req,
        {
          message: req.message,
          timezone: stored.timezone ?? req.identity.timezone,
          model: req.model,
          tools: stored.tools,
          agActions: stored.agActions,
          ...(freshInput ? { attachments: req.attachments } : {}),
        },
        {
          runId: live.runId,
          abortController: live.abort,
          resumed: !freshInput,
          continuation: freshInput ? null : live.continuation,
          ...(stored.domainPins ? { domainPins: stored.domainPins } : {}),
          modelCalls: usage.calls,
          reportCall,
          // The Portal shows `router.update` steps (as it shows "Queued…");
          // chat surfaces have no place for one.
          ...(req.client === 'portal'
            ? {
                onProgress: (step: string) => {
                  if (live.buffer.isClosed) return;
                  live.buffer.push('router.update', {
                    step,
                    sessionId: req.sessionId,
                    requestId: req.requestId,
                    runId: live.runId,
                  });
                },
              }
            : {}),
        },
      );
      usage.built = true;
      const sessionId = req.sessionId;
      // The anchors this run read are pinned on its row, so a resumed
      // attempt reads the same document revisions.
      if (
        domainContext &&
        JSON.stringify(domainContext.pins) !==
          JSON.stringify(stored.domainPins ?? {})
      ) {
        stored.domainPins = domainContext.pins;
        const request = JSON.stringify(stored);
        try {
          await this.runStore!.update(live.runId, { request });
          live.record.request = request;
        } catch (error) {
          console.warn(
            `[domain-context] could not pin the anchors of run ${live.runId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      const sink = {
        emit: (eventName: string, payload: Record<string, unknown>) => {
          if (live.buffer.isClosed) return;
          live.buffer.push(eventName, payload);
        },
      };
      const capture: BaseMessage[] = [];
      let completed = false;
      // Everything after `prepareTurn` runs inside the try: its cleanups
      // (the turn's deadline timer among them) run however the attempt ends.
      try {
        this.events.register(sessionId, sink);
        if (domainContext)
          await this.reportDomainContext(req, domainContext.provenance);
        if (byoNotice)
          sink.emit('error', {
            ...byoNotice,
            sessionId,
            requestId: req.requestId,
          });
        // A channel turn whose reply came out empty (no text, no rich
        // part) asks the model once more, on the same thread, before the
        // turn ends (channels/busy-reply.ts).
        const retryEmpty = req.client === 'channel' && delivery.kind === 'chat';
        let nudged = false;
        const streamTurn = async function* (
          this: void,
        ): AsyncIterable<unknown> {
          yield* tapMessages(
            agent.streamEvents(freshInput ? stateInput : null, {
              ...config,
              version: 'v2',
            }),
            capture,
          );
          if (
            !retryEmpty ||
            live.abort.signal.aborted ||
            hasDeliverableReply(capture, delivery.limits, live.continuation)
          )
            return;
          nudged = true;
          console.warn(
            `[channels] run ${live.runId}: the model's reply was empty (${EMPTY_REPLY_KIND}); asking it once more`,
          );
          yield* tapMessages(
            agent.streamEvents(
              { messages: [emptyReplyNudge()] },
              { ...config, version: 'v2' },
            ),
            capture,
          );
        };
        const outcome = await runTurnFrames({
          events: streamTurn(),
          sink: live.buffer,
          sessionId,
          requestId: req.requestId,
          runId: live.runId,
          resumed,
          abortController: live.abort,
          mirror: (eventName, payload) =>
            this.events.emitToTaps(eventName, payload),
          agActionNames: new Set((stored.agActions ?? []).map((a) => a.name)),
          byoProvider,
          toolOutputCapChars,
          messageIdOf: () => lastAiMessageId(capture),
          onFrame: () => this.runs?.touchKeepAlive(),
          onComplete: async () => {
            completed = true;
            if (req.client !== 'channel')
              void this.replayToRoom(req, lastAiText(capture), 'oracle');
            await this.afterTurn(
              sessionId,
              capture,
              { kind: 'agent' },
              live.abort.signal,
              {
                observe: reportCall,
                calls: modelCalls,
                // No title on a turn restricted to the person's provider:
                // the title model is the platform's.
                title: req.platformModels !== 'deny',
                nextPrompt:
                  req.client === 'portal' && req.platformModels !== 'deny',
              },
            );
          },
          onError: (err) => {
            console.error(`[user-do] turn ${req.requestId} failed:`, err);
          },
          log: (m) => console.log(`[user-do] ${m}`),
        });
        const toolCalls = capture
          .filter((m): m is AIMessage => m.type === 'ai')
          .flatMap((m) =>
            (m.tool_calls ?? []).map((t) => ({
              name: t.name,
              status: 'done' as const,
            })),
          );
        const messageId = completed ? lastAiMessageId(capture) : undefined;
        // A chat surface also gets its reply as a plan. `text` stays the
        // model's own text on every surface: stored results (task runs, the
        // run record, the Matrix ledger) never hold a chat rendering whose
        // links expire.
        const built =
          completed && delivery.kind === 'chat'
            ? await this.replyPlanOf(live, req, capture, delivery)
            : undefined;
        // Still empty after the retry: the oracle's short line, never
        // silence (channels/busy-reply.ts).
        const plan =
          built && built.parts.length === 0 && retryEmpty
            ? await this.emptyReplyPlan(live, req, nudged)
            : built;
        // `send_file` always needs another model step, which can fail. A
        // gateway reads a plan only off a `finished` run, so a run that failed
        // after sending files finishes with them; the row keeps the error.
        const filesPlan =
          outcome.status === 'failed' && delivery.kind === 'chat'
            ? await this.filesOfFailedRun(live, sessionId, delivery)
            : null;
        // A channel turn the model could not answer gets one short message
        // instead of silence (channels/busy-reply.ts); the row keeps the
        // error.
        const busyPlan =
          outcome.status === 'failed' &&
          !filesPlan &&
          delivery.kind === 'chat' &&
          req.client === 'channel'
            ? await this.busyReplyPlan(live, req, outcome.error)
            : null;
        const text =
          (live.continuation ?? '') +
          (completed ? lastAiText(capture) : outcome.fullText);
        return {
          status:
            outcome.status === 'completed' || filesPlan || busyPlan
              ? 'finished'
              : outcome.status === 'aborted'
                ? 'aborted'
                : 'failed',
          text,
          ...(plan ? { plan } : {}),
          ...(filesPlan ? { plan: filesPlan } : {}),
          ...(busyPlan ? { plan: busyPlan } : {}),
          ...(messageId ? { messageId } : {}),
          toolCalls,
          ...(outcome.status === 'failed' ? { error: outcome.error } : {}),
          // Written with the terminal status: one row update per run.
          usage: budgetUsage(),
        };
      } finally {
        this.events.unregister(sessionId, sink);
        await this.runTurnDisposables(turnDisposables);
        if (this.aborts.get(sessionId) === live.abort)
          this.aborts.delete(sessionId);
      }
    }

    /**
     * The Reply Plan of a finished chat-surface run, built once from the
     * turn's messages and kept with the run (`/channels/turn` polls read it
     * back). A long step becomes an artefact when storage is configured; an
     * artefact that fails falls back to plain messages.
     */
    private async replyPlanOf(
      live: LiveRun,
      req: TurnRequest,
      capture: BaseMessage[],
      delivery: Extract<DeliveryProfile, { kind: 'chat' }>,
    ): Promise<ReplyPlan> {
      const artifacts = this.artifacts?.canShare ? this.artifacts : null;
      const { steps, toolResults, toolArtifacts } = turnSteps(capture);
      const withheld = steps.filter((step) => step.withheld).length;
      if (withheld > 0)
        console.warn(
          `[delivery] run ${live.runId}: ${withheld} model step(s) not delivered: their text quoted a tool result verbatim (reasoning, not a reply)`,
        );
      const draft = draftReplyPlan({
        steps,
        toolResults,
        toolArtifacts,
        continuation: live.continuation,
        limits: delivery.limits,
        canSpill: artifacts !== null,
      });
      const plan = await materializeReplyPlan(draft, {
        limits: delivery.limits,
        createSpill: async (key, spill) => {
          if (!artifacts)
            throw new Error('artifacts: storage is not configured');
          return artifacts.create({
            artifactId: await artifactIdFor(live.runId, `spill:${key}`),
            sessionId: req.sessionId,
            runId: live.runId,
            title: spill.title,
            content: spill.markdown,
          });
        },
        onSpillError: (error) =>
          console.warn(
            `[delivery] run ${live.runId}: could not store a long reply as an artefact; sending it as messages: ${error instanceof Error ? error.message : String(error)}`,
          ),
      });
      await this.runStore!.setPlan(live.runId, JSON.stringify(plan));
      // The choices it offers, so a tap on one can be checked later.
      if (this.channelTurns)
        await this.channelTurns.choices
          .record(req.sessionId, plan)
          .catch((error: unknown) =>
            console.warn(
              `[delivery] run ${live.runId}: could not keep the offered choices; a tap will read as text: ${error instanceof Error ? error.message : String(error)}`,
            ),
          );
      const rich = plan.parts.filter(
        (p) =>
          p.kind === 'choices' ||
          p.kind === 'link_button' ||
          p.kind === 'cards',
      );
      console.log(
        `[delivery] run ${live.runId}: ${delivery.surface} reply in ${plan.parts.length} parts (${plan.parts.filter((p) => p.kind === 'artifact').length} artefacts, ${plan.parts.filter((p) => p.kind === 'file').length} files, ${rich.length} rich${rich.length ? `: ${rich.map((p) => (p.kind === 'choices' ? `choices/${p.choices.style}` : p.kind)).join(',')}` : ''}; render ${delivery.render ? `on [${delivery.render.kinds.join(',')}]` : 'off'})`,
      );
      return plan;
    }

    /**
     * The plan of a chat run that failed after sending files, or null. It
     * reads the checkpoint, not `capture`: without the graph's own end,
     * `capture` is whatever node ended last with messages, and nothing when
     * an attempt failed early, which would lose an earlier attempt's files.
     * A read failure leaves the run failed, as it was.
     */
    private async filesOfFailedRun(
      live: LiveRun,
      sessionId: string,
      delivery: Extract<DeliveryProfile, { kind: 'chat' }>,
    ): Promise<ReplyPlan | null> {
      try {
        const tuple = await this.saver!.getTuple({
          configurable: { thread_id: sessionId },
        });
        const channel: unknown = tuple?.checkpoint.channel_values.messages;
        const marks = await this.runStore!.listMarks(live.runId);
        const plan = await failedRunFiles(
          Array.isArray(channel) ? channel.filter(isBaseMessage) : [],
          new Set(marks.map((mark) => mark.toolCallId)),
          delivery.limits,
        );
        if (plan) {
          await this.runStore!.setPlan(live.runId, JSON.stringify(plan));
          console.warn(
            `[delivery] run ${live.runId}: failed after sending ${plan.parts.filter((p) => p.kind === 'file').length} files; delivering them`,
          );
        }
        return plan;
      } catch (error) {
        console.warn(
          `[delivery] run ${live.runId}: could not read the files of a failed run: ${error instanceof Error ? error.name : 'unknown'}`,
        );
        return null;
      }
    }

    /**
     * The plugins' pre-turn gate (`OraclePlugin.gateTurn`, `core/turn-gate.ts`)
     * for a turn about to start: the refusal, or null when it may run. Called
     * by every entry before it records, stores or mirrors anything; costs
     * nothing when no plugin gates. A refusal is the entry's to answer.
     */
    private async gateTurn(
      scope: {
        identity: TurnIdentity;
        trigger: TurnTrigger;
        client: TurnRequest['client'];
        requestId: string;
        sessionId?: string;
        roomId?: string;
        roomKind?: 'direct' | 'group';
        taskRunId?: string;
        channel?: {
          provider: string;
          bindingId: string;
          bindingRevision?: number;
        };
        model?: string;
        hasAttachments: boolean;
        /** The turn's own billing delegation (Portal turns that sent one). */
        billingDelegation?: BillingDelegation;
      },
      signal?: AbortSignal,
    ): Promise<TurnGateVerdict> {
      const gated = turnGatePlugins(this.core.plugins);
      if (gated.length === 0) return null;
      const ambient = this.ambient;
      if (!ambient) throw new Error('turn gate asked before the object booted');
      const userDid = scope.identity.userDid;
      const matrixUserId = scope.identity.matrixUserId ?? '';
      const ucanDelegation = await this.turnDelegation(scope.identity);
      // The UCAN helpers exactly as a turn's runtime context binds them.
      const { ucan } = buildRuntimeContext(
        {
          context: {
            user: { did: userDid, matrixUserId, ucanDelegation },
            session: {
              id: scope.sessionId ?? '',
              client: scope.client,
              requestId: scope.requestId,
            },
          },
        },
        ambient,
        { messages: [], loadedPlugins: new Set() },
      );
      const byo = this.byo;
      return runTurnGates(
        gated,
        {
          trigger: scope.trigger,
          user: {
            did: userDid,
            matrixUserId,
            ucanDelegation,
            ...(scope.billingDelegation
              ? { billingDelegation: scope.billingDelegation }
              : {}),
          },
          session: {
            client: scope.client,
            requestId: scope.requestId,
            ...(scope.sessionId ? { id: scope.sessionId } : {}),
            ...(scope.roomId ? { roomId: scope.roomId } : {}),
            ...(scope.roomKind ? { roomKind: scope.roomKind } : {}),
            ...(scope.taskRunId ? { taskRunId: scope.taskRunId } : {}),
            ...(scope.channel ? { channel: scope.channel } : {}),
          },
          ...(scope.model ? { model: scope.model } : {}),
          hasAttachments: scope.hasAttachments,
          config: ambient.config,
          ...(ambient.kv ? { kv: ambient.kv } : {}),
          ucan,
          hasByoCredentials: () =>
            byo ? byo.hasCredentials(userDid) : Promise.resolve(false),
          logger: ambient.logger,
          background: (work) => this.ctx.waitUntil(work),
        },
        {
          requestId: scope.requestId,
          ...(signal ? { signal } : {}),
          log: (level, line) =>
            level === 'warn' ? console.warn(line) : console.log(line),
        },
      );
    }

    /** The gate's view of a turn request. */
    private gateScopeOf(req: TurnRequest): Parameters<typeof this.gateTurn>[0] {
      return {
        identity: req.identity,
        trigger: turnTriggerOf(req),
        client: req.client,
        requestId: req.requestId,
        sessionId: req.sessionId,
        ...(req.roomId ? { roomId: req.roomId } : {}),
        ...(req.roomKind ? { roomKind: req.roomKind } : {}),
        ...(req.taskRunId ? { taskRunId: req.taskRunId } : {}),
        ...(req.model ? { model: req.model } : {}),
        hasAttachments: Boolean(
          req.attachments?.length || req.channel?.attachments?.length,
        ),
        ...billingUserFields(req.billingDelegation),
      };
    }

    /**
     * The runtime context a plugin hook outside the agent gets for a turn
     * (`onModelCall`, `channelFailureReply`): the turn's user and session,
     * the person's kv, the ambient services.
     */
    private async pluginHookContext(
      req: TurnRequest,
      runId: string | undefined,
      signal: AbortSignal,
    ) {
      const ambient = this.ambient;
      if (!ambient) return undefined;
      return buildRuntimeContext(
        {
          context: {
            user: {
              did: req.identity.userDid,
              matrixUserId: req.identity.matrixUserId ?? '',
              ucanDelegation: await this.turnDelegation(req.identity),
              ...billingUserFields(req.billingDelegation),
              timezone: req.identity.timezone,
              currentTime: new Date().toISOString(),
            },
            session: {
              id: req.sessionId,
              client: req.client,
              requestId: req.requestId,
              ...(runId ? { runId } : {}),
              ...(req.channel?.bindingRevision
                ? {
                    channel: {
                      provider: req.channel.provider,
                      bindingId: req.channel.bindingId,
                      bindingRevision: req.channel.bindingRevision,
                    },
                  }
                : {}),
            },
          },
          signal,
        },
        ambient,
        { messages: [], loadedPlugins: new Set() },
      );
    }

    /**
     * What happens with each model call's report, after the call, in the
     * background: after a fallback or a failure, OpenRouter's record of every
     * provider it tried is logged (`[llm-call-attempts] {…}`); then each
     * plugin's `onModelCall` gets it with `req`'s context. Inside a turn
     * `calls` collects the attempt's reports and tracks their delivery for
     * `onTurnUsage`; a call outside a turn passes a `req` of its own and no
     * run.
     */
    private modelCallObserver(
      req: TurnRequest,
      runId: string | undefined,
      signal: AbortSignal,
      calls?: TurnModelCalls,
    ): (call: ModelCallReport) => void {
      let hookContext: ReturnType<typeof this.pluginHookContext> | undefined;
      const observers = this.core.plugins.filter(
        (plugin) => typeof plugin.onModelCall === 'function',
      );
      return (call) => {
        calls?.add(call);
        const work: Promise<unknown>[] = [];
        const { providerConfig } = this.core.llm;
        if (
          call.generationId?.startsWith('gen-') &&
          (call.fallback || !call.ok) &&
          providerConfig.apiKey
        )
          work.push(
            fetchGenerationAttempts({
              apiKey: providerConfig.apiKey,
              baseURL: providerConfig.baseURL,
              generationId: call.generationId,
            })
              .then((attempts) =>
                console.log(
                  `[llm-call-attempts] ${JSON.stringify({
                    generationId: call.generationId,
                    role: call.role,
                    requestedModel: call.requestedModel,
                    ...(call.servedModel
                      ? { servedModel: call.servedModel }
                      : {}),
                    ok: call.ok,
                    attempts: attempts ?? null,
                  })}`,
                ),
              )
              .catch((error: unknown) =>
                console.warn(
                  `[llm-call-attempts] ${call.generationId}: could not read the generation record: ${error instanceof Error ? error.message : String(error)}`,
                ),
              ),
          );
        if (observers.length > 0) {
          hookContext ??= this.pluginHookContext(req, runId, signal);
          const context = hookContext;
          work.push(
            (async () => {
              const ctx = await context;
              if (!ctx) return;
              for (const plugin of observers) {
                try {
                  await plugin.onModelCall?.(call, ctx);
                } catch (error) {
                  console.warn(
                    `[llm-call] plugin ${plugin.name}: onModelCall failed: ${error instanceof Error ? error.message : String(error)}`,
                  );
                }
              }
            })().catch((error: unknown) =>
              console.warn(
                `[llm-call] model-call hooks skipped: ${error instanceof Error ? error.message : String(error)}`,
              ),
            ),
          );
        }
        if (work.length > 0) {
          const all = Promise.all(work);
          calls?.track(all);
          this.ctx.waitUntil(all);
        }
      };
    }

    /**
     * The report of one turn attempt's model calls (`onTurnUsage`), in the
     * background once every call of the attempt went through `onModelCall`.
     * Costs nothing when no plugin listens.
     */
    private reportTurnUsage(
      req: TurnRequest,
      runId: string,
      calls: TurnModelCalls,
      status: TurnModelUsage['status'],
    ): void {
      const listeners = this.core.plugins.filter(
        (plugin) => typeof plugin.onTurnUsage === 'function',
      );
      if (listeners.length === 0) return;
      this.ctx.waitUntil(
        (async () => {
          const settled = await calls.settled(TURN_USAGE_SETTLE_MS);
          if (settled.timedOut)
            console.warn(
              `[llm-call] turn ${req.requestId}: model-call deliveries still running after ${TURN_USAGE_SETTLE_MS} ms; reporting the turn's usage without waiting`,
            );
          const ctx = await this.pluginHookContext(
            req,
            runId,
            new AbortController().signal,
          );
          if (!ctx) return;
          const usage: TurnModelUsage = {
            requestId: req.requestId,
            runId,
            sessionId: req.sessionId,
            status,
            calls: settled.calls,
            ...turnModelUsageTotals(settled.calls),
          };
          for (const plugin of listeners) {
            try {
              await plugin.onTurnUsage?.(usage, ctx);
            } catch (error) {
              console.warn(
                `[llm-call] plugin ${plugin.name}: onTurnUsage failed: ${error instanceof Error ? error.message : String(error)}`,
              );
            }
          }
        })().catch((error: unknown) =>
          console.warn(
            `[llm-call] turn usage hooks skipped: ${error instanceof Error ? error.message : String(error)}`,
          ),
        ),
      );
    }

    /**
     * The observer of model calls made for the person this object serves
     * outside a turn: `scope` names the request the hooks see (a request id
     * of the call's own when no turn has one). Undefined before boot.
     */
    private outOfTurnObserver(
      scope: Pick<TurnRequest, 'sessionId' | 'client' | 'requestId'> &
        Partial<Pick<TurnRequest, 'roomId'>>,
    ): ((call: ModelCallReport) => void) | undefined {
      const userDid = this.userDid;
      if (!userDid) return undefined;
      return this.modelCallObserver(
        { identity: { userDid }, message: '', ...scope },
        undefined,
        new AbortController().signal,
      );
    }

    /** `adapter` with its calls reported as `purpose` outside a turn. */
    private outOfTurnLlm(
      adapter: LlmAdapter,
      purpose: Parameters<typeof reportingLlm>[2],
      scope: Parameters<typeof this.outOfTurnObserver>[0],
    ): LlmAdapter {
      const observe = this.outOfTurnObserver(scope);
      return observe
        ? reportingLlm(
            adapter,
            new ModelCallReporter(observe, console),
            purpose,
          )
        : adapter;
    }

    /**
     * The plan of a channel run the model could not answer: the busy reply,
     * an empty plan when one already went to this chat within the cooldown,
     * or null when the failure was not the model's (channels/busy-reply.ts).
     */
    private async busyReplyPlan(
      live: LiveRun,
      req: TurnRequest,
      error: unknown,
    ): Promise<ReplyPlan | null> {
      const failure = modelFailureOf(error);
      const bindingId = req.channel?.bindingId;
      if (!failure || !bindingId) return null;
      const cause = `${failure.kind}${failure.status !== undefined ? ` ${failure.status}` : ''}`;
      try {
        const key = busyReplyKey(bindingId);
        const now = Date.now();
        const last = await this.ctx.storage.get<number>(key);
        if (!busyReplyDue(last, now)) {
          console.warn(
            `[channels] run ${live.runId}: the model could not answer (${cause}); a busy reply went to this chat ${Math.round((now - (last ?? now)) / 1000)} s ago, so nothing is sent`,
          );
          const empty: ReplyPlan = { v: 1, parts: [] };
          await this.runStore!.setPlan(live.runId, JSON.stringify(empty));
          return empty;
        }
        const plugins = this.core.plugins.filter(
          (plugin) => typeof plugin.channelFailureReply === 'function',
        );
        const ctx =
          plugins.length > 0
            ? await this.pluginHookContext(
                req,
                live.runId,
                AbortSignal.timeout(5_000),
              )
            : undefined;
        const text = await busyReplyText(
          ctx
            ? plugins.map(
                (plugin) => () => plugin.channelFailureReply?.(ctx, failure),
              )
            : [],
          typeof this.core.validatedEnv.CHANNEL_BUSY_REPLY === 'string'
            ? this.core.validatedEnv.CHANNEL_BUSY_REPLY
            : undefined,
          (message) => console.warn(message),
        );
        const plan: ReplyPlan = {
          v: 1,
          parts: [{ partId: 'busy_reply', kind: 'text', text }],
        };
        await this.runStore!.setPlan(live.runId, JSON.stringify(plan));
        await this.ctx.storage.put(key, now);
        console.warn(
          `[channels] run ${live.runId}: the model could not answer (${cause}); sent the busy reply`,
        );
        return plan;
      } catch (storeError) {
        console.warn(
          `[channels] run ${live.runId}: could not prepare the busy reply: ${storeError instanceof Error ? storeError.message : String(storeError)}`,
        );
        return null;
      }
    }

    /**
     * The plan of a channel run whose reply stayed empty: the oracle's short
     * line (a plugin's `channelFailureReply`, told `empty_reply`, else
     * `CHANNEL_BUSY_REPLY`, else `CHANNEL_EMPTY_REPLY_DEFAULT`). Logged with
     * its own code, so an empty reply is never read as a model outage.
     */
    private async emptyReplyPlan(
      live: LiveRun,
      req: TurnRequest,
      nudged: boolean,
    ): Promise<ReplyPlan> {
      const failure: ChannelFailureInfo = { kind: EMPTY_REPLY_KIND };
      const plugins = this.core.plugins.filter(
        (plugin) => typeof plugin.channelFailureReply === 'function',
      );
      let text = CHANNEL_EMPTY_REPLY_DEFAULT;
      try {
        const ctx =
          plugins.length > 0
            ? await this.pluginHookContext(
                req,
                live.runId,
                AbortSignal.timeout(5_000),
              )
            : undefined;
        text = await busyReplyText(
          ctx
            ? plugins.map(
                (plugin) => () => plugin.channelFailureReply?.(ctx, failure),
              )
            : [],
          typeof this.core.validatedEnv.CHANNEL_BUSY_REPLY === 'string'
            ? this.core.validatedEnv.CHANNEL_BUSY_REPLY
            : undefined,
          (message) => console.warn(message),
          CHANNEL_EMPTY_REPLY_DEFAULT,
        );
      } catch (error) {
        console.warn(
          `[channels] run ${live.runId}: could not read the fallback line; sending the default: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      const plan: ReplyPlan = {
        v: 1,
        parts: [{ partId: EMPTY_REPLY_KIND, kind: 'text', text }],
      };
      try {
        await this.runStore!.setPlan(live.runId, JSON.stringify(plan));
      } catch (error) {
        console.warn(
          `[channels] run ${live.runId}: could not store the fallback plan: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      console.warn(
        `[channels] run ${live.runId}: the model's reply was empty${nudged ? ' after a retry' : ''} (${EMPTY_REPLY_KIND}); sent the fallback line`,
      );
      return plan;
    }

    /**
     * Hand an event turn (a permission card's answer, an identity check's
     * change) to the plugins (`OraclePlugin.handleChannelEvent`) with the
     * turn's runtime context: the person's kv, the oracle's signer, the
     * channel binding. A plugin reads the card at the Auth Hub, or the link
     * at Self, before it says anything.
     */
    private async decideChannelEvent(
      req: TurnRequest,
      live: LiveRun,
      reportCall: (call: ModelCallReport) => void,
    ): Promise<ChannelEventDecision> {
      const event = req.channel?.channelEvent;
      const ambient = this.ambient;
      if (!event || !ambient || !req.channel?.bindingRevision)
        return { kind: 'ignore' };
      const ctx = buildRuntimeContext(
        {
          context: {
            user: {
              did: req.identity.userDid,
              matrixUserId: req.identity.matrixUserId ?? '',
              ucanDelegation: await this.turnDelegation(req.identity),
              timezone: req.identity.timezone,
              currentTime: new Date().toISOString(),
            },
            session: {
              id: req.sessionId,
              client: req.client,
              requestId: req.requestId,
              runId: live.runId,
              channel: {
                provider: req.channel.provider,
                bindingId: req.channel.bindingId,
                bindingRevision: req.channel.bindingRevision,
              },
            },
          },
          signal: live.abort.signal,
        },
        // A plugin's own model calls here are the attempt's, like in a tool
        // (and in its `onTurnUsage`). A restricted turn's plugin gets the
        // denied adapter: event decisions run on the platform key.
        {
          ...ambient,
          llm:
            req.platformModels === 'deny'
              ? deniedPlatformLlm()
              : reportingLlm(
                  ambient.llm,
                  new ModelCallReporter(reportCall, console),
                  'plugin',
                ),
          ...(req.platformModels === 'deny'
            ? { decisions: deniedDecisions() }
            : {}),
        },
        { messages: [], loadedPlugins: new Set() },
      );
      return routeChannelEvent(
        this.core.plugins,
        { ...event, requestId: req.requestId },
        ctx,
        (m) => console.warn(`[user-do] ${m}`),
      );
    }

    private async runDirectRead(
      live: LiveRun,
      req: TurnRequest,
      disposition: Extract<RequestDisposition, { kind: 'direct-read' }>,
      announce: () => void,
    ): Promise<RunOutcome> {
      live.abort.signal.throwIfAborted();
      announce();
      const sessions = this.sessions!;
      if (
        req.client === 'matrix' &&
        !(await sessions.getSession(req.sessionId))
      ) {
        await sessions.createSession({
          sessionId: req.sessionId,
          roomId: req.roomId,
          oracleName: this.core.identity.name,
          oracleDid: this.env.ORACLE_DID,
          oracleEntityDid: this.core.identity.entityDid,
        });
      }
      const kwargs = {
        timestamp: new Date().toISOString(),
        oracleName: this.core.identity.name,
        msgFromMatrixRoom: req.client === 'matrix',
        ...(req.client === 'channel' && req.channel
          ? {
              'org.ixo.qi.origin': channelOrigin(req.channel),
              ...(req.channel.replyTo
                ? { 'org.ixo.qi.reply': req.channel.replyTo }
                : {}),
              [CHANNEL_REQUEST_ID_KWARG]: req.requestId,
            }
          : {}),
        ...(req.client === 'matrix'
          ? {
              senderDid: req.identity.userDid,
              senderMatrixUserId: req.identity.matrixUserId,
              senderDisplayName: req.senderDisplayName ?? req.identity.userDid,
              threadId: req.sessionId,
              eventId: req.eventId,
            }
          : {}),
      };
      // An event's note stands where the person's words would be,
      // hidden like a delivery notice (`isDeliveryNoticeMessage`).
      const eventNote = req.channel?.eventNote;
      const messages = [
        new HumanMessage({
          id: `direct:${req.sessionId}:${req.requestId}:human`,
          content: eventNote
            ? eventNote
            : req.client === 'matrix' && req.roomKind === 'group'
              ? prefixSpeaker(
                  req.message,
                  req.senderDisplayName ??
                    req.identity.matrixUserId ??
                    req.identity.userDid,
                )
              : req.message,
          additional_kwargs: eventNote
            ? { ...kwargs, [CHANNEL_DELIVERY_NOTICE_KWARG]: eventNote }
            : kwargs,
        }),
        new AIMessage({
          id: disposition.messageId,
          content: disposition.text,
          additional_kwargs: {
            timestamp: kwargs.timestamp,
            oracleName: kwargs.oracleName,
            msgFromMatrixRoom: kwargs.msgFromMatrixRoom,
          },
        }),
      ];
      await this.saver!.appendTurnMessages(req.sessionId, messages);
      // An abort that lands now ends the run as `aborted`; the reply stays
      // in the transcript (the Matrix mirror and the title are skipped).
      live.abort.signal.throwIfAborted();
      await this.afterTurn(req.sessionId, messages, disposition);
      // A channel's reply reaches the room through the channel's own
      // delivery (`onRunEnded`), as on the agent path; its mirror is the
      // required kind, whose failure would surface here unhandled.
      if (req.client !== 'channel')
        void this.replayToRoom(req, disposition.text, 'oracle');
      const delivered = live.continuation ?? '';
      const content = disposition.text.startsWith(delivered)
        ? disposition.text.slice(delivered.length)
        : disposition.text;
      if (content)
        live.buffer.push('message', { content, timestamp: kwargs.timestamp });
      live.buffer.push('done', {
        runId: live.runId,
        messageId: disposition.messageId,
      });
      return {
        status: 'finished',
        text: disposition.text,
        messageId: disposition.messageId,
        toolCalls: [],
      };
    }

    /**
     * End a turn whose admission or direct read did not complete. The client
     * gets the same terminal frames as a failed agent turn (`error`, then
     * `done`) or, after a user abort or a superseding message, `done` with
     * `aborted`. The handler's own message goes to the log only.
     */
    private refuseTurn(
      live: LiveRun,
      req: TurnRequest,
      error: unknown,
      announce: () => void,
      stage: 'admission' | 'direct read',
    ): RunOutcome {
      announce();
      if (live.abort.signal.aborted) {
        live.buffer.push('done', { runId: live.runId, aborted: true });
        return { status: 'aborted', text: live.continuation ?? '' };
      }
      console.error(
        `[user-do] turn ${req.requestId}: ${stage} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      live.buffer.push('error', {
        error: 'This request could not be answered. Please try again.',
        kind: 'request_admission',
        source: 'platform',
        retryable: true,
        sessionId: req.sessionId,
        requestId: req.requestId,
        runId: live.runId,
        timestamp: new Date().toISOString(),
      });
      live.buffer.push('done', { runId: live.runId, failed: true });
      return {
        status: 'failed',
        text: live.continuation ?? '',
        error: new Error(`request ${stage} failed`),
      };
    }

    /** Latest checkpoint id of a session — recovery's progress marker. */
    private async checkpointIdOf(sessionId: string): Promise<string | null> {
      const tuple = await this.saver
        ?.getTupleWithoutMessages({ configurable: { thread_id: sessionId } })
        .catch(() => undefined);
      return tuple?.checkpoint.id ?? null;
    }

    /**
     * A run reached a terminal state. A recovered task run has no scheduler
     * continuation waiting on it any more: hand the result (or the failure)
     * to the scheduler so it is delivered / recorded as it would have been.
     */
    private async onRunEnded(
      record: RunRecord,
      outcome: RunOutcome,
    ): Promise<void> {
      // A channel run's reply (or the end of a run without one) is mirrored
      // into the user's oracle room in the background: never awaited here, so
      // the session's next queued run starts at once. Without the handle (a
      // reset dropped it mid-run) the next poll or alarm mirrors it.
      if (record.client === 'channel') {
        this.channelTurns?.deliverReply();
        // Indexed once the session has been quiet for a while, not per turn:
        // each upload invalidates the room's prefetch cache.
        if (outcome.status === 'finished')
          this.scheduleHistoryIndexing(record.sessionId, {
            afterQuietMs: channelHistoryIndexDebounceMs(this.core.validatedEnv),
          });
      }
      if (!record.taskRunId || !this.taskScheduler) return;
      if (this.taskScheduler.isRunActive(record.taskRunId)) return;
      if (outcome.status === 'finished')
        await this.taskScheduler.completeRecoveredRun(
          record.taskRunId,
          outcome.text,
        );
      else
        await this.taskScheduler.failRecoveredRun(
          record.taskRunId,
          outcome.status === 'interrupted'
            ? 'interrupted: the object was reset while the run was in progress and recovery did not complete'
            : `${outcome.status}: ${outcome.error instanceof Error ? outcome.error.message : String(outcome.error ?? outcome.status)}`,
        );
    }

    /** `GET /sessions/:id/run` — the session's active run, if any. */
    async sessionRun(
      identity: TurnIdentity,
      sessionId: string,
    ): Promise<RunSummary | null> {
      await this.ready(identity);
      const live = this.runs?.activeForSession(sessionId);
      const record =
        live?.record ?? (await this.runStore?.activeForSession(sessionId));
      return record
        ? withWaitingFor(runSummaryOf(record), this.parkedFrontendCall)
        : null;
    }

    /**
     * `GET /runs/active` — the active runs of the chats `GET /sessions`
     * lists (same room rule, task runs out), oldest first. A cold object
     * that has run nothing since a boot found none answers without booting
     * (`META_RUNS_MAYBE_ACTIVE`): an idle user's polls never pay a boot,
     * and do not count as access for the idle eviction.
     */
    async activeRuns(identity: TurnIdentity): Promise<RunSummary[]> {
      if (
        !this.initPromise &&
        (await this.ctx.storage.get<boolean>(META_RUNS_MAYBE_ACTIVE)) === false
      )
        return [];
      await this.ready(identity);
      const runs = await this.activeChatRunRecords();
      if (runs.length === 0) return [];
      const mainRoomId = await this.resolveMainRoomId(identity.userDid);
      const sessionRooms =
        mainRoomId === null
          ? new Map<string, string | null>()
          : await this.sessions!.roomsOf([
              ...new Set(runs.map((run) => run.sessionId)),
            ]);
      return listedChatRuns(runs, { mainRoomId, sessionRooms }).map((run) =>
        activeRunSummaryOf(run, this.parkedFrontendCall),
      );
    }

    /**
     * The active chat runs (task runs excluded). After a boot whose
     * recovery scan succeeded every active row is live, and the live record
     * is the truth (a run leaves the map before its row is closed): no SQL.
     * Without a coordinator, or after a failed scan, the stored rows count
     * too, live records winning.
     */
    private async activeChatRunRecords(): Promise<RunRecord[]> {
      if (this.runs && !this.runRecoveryFailed)
        return activeChatRuns(this.runs.records(), []);
      return activeChatRuns(
        this.runs?.records() ?? [],
        (await this.runStore?.listActive()) ?? [],
      );
    }

    /** Before a run row is created: from now on a cold poll must boot. */
    private async markRunsMaybeActive(): Promise<void> {
      if (this.runsMarkedActive) return;
      await this.ctx.storage.put(META_RUNS_MAYBE_ACTIVE, true);
      this.runsMarkedActive = true;
    }

    /** `GET /debug/context?model=` — the context budget a model gets here. */
    async contextStatus(
      identity: TurnIdentity,
      model?: string,
      byoProvider?: string,
      sessionId?: string,
    ): Promise<ContextStatus> {
      await this.ready(identity);
      const llm = this.ambient?.llm;
      const modelId =
        model ??
        (llm && isProviderAdapter(llm)
          ? llm.modelForRole('main')
          : DEFAULT_MODEL_ID);
      const window = await this.contextWindows.resolve(modelId, {
        ...(byoProvider ? { byoProvider } : {}),
      });
      const budget = contextBudgetFor(window, contextKnobs(this.env, console));
      const stats = (await this.resultStore?.stats()) ?? {
        rows: 0,
        sqliteBytes: 0,
        r2Rows: 0,
        r2Bytes: 0,
      };
      return {
        model: modelId,
        ...(byoProvider ? { byoProvider } : {}),
        window: {
          tokens: window.tokens,
          origin: window.origin,
          ...(window.catalogId ? { catalogId: window.catalogId } : {}),
        },
        budget: {
          summarizeAtTokens: budget.summarizeAtTokens,
          pruneAtTokens: budget.pruneAtTokens,
          resultCapChars: budget.resultCapChars,
          requestCapTokens: budget.requestCapTokens,
          outputReserveTokens: budget.outputReserveTokens,
          keepMessages: budget.keepMessages,
          ...(budget.summarizeTriggerMessages !== undefined
            ? { summarizeTriggerMessages: budget.summarizeTriggerMessages }
            : {}),
        },
        results: {
          ...stats,
          tier: this.env.TIER_BUCKET ? 'sqlite+r2' : 'sqlite',
        },
        ...(sessionId
          ? { session: await this.sessionContextStatus(sessionId) }
          : {}),
        userContext: await this.userContextPrefetchStatus(sessionId),
      };
    }

    /**
     * One session's working context plus the guard's counters: what the
     * next request starts from (the messages the latest checkpoint carries,
     * a summary plus the kept tail once the history was condensed — the
     * transcript rows are never condensed and are listed separately) and
     * what earlier requests needed (pruning, a provider overflow, a
     * refusal).
     */
    private async sessionContextStatus(
      sessionId: string,
    ): Promise<SessionContextStatus | null> {
      if (!(await this.sessions!.getSession(sessionId))) return null;
      const context = await this.contextMessages(sessionId);
      const thread = await this.saver!.listThreadMessages(sessionId);
      const stats = await this.ctx.storage.get<SessionContextCounters>(
        contextStatsKey(sessionId),
      );
      return {
        id: sessionId,
        threadMessages: thread.length,
        contextMessages: context.length,
        contextSummaries: context.filter(isSummarizationMessage).length,
        contextToolMessages: context.filter((m) => m.type === 'tool').length,
        contextTokens: estimateRequestTokens({
          systemTokens: 0,
          schemaTokens: 0,
          messages: context,
        }),
        ...(stats ?? EMPTY_CONTEXT_COUNTERS),
      };
    }

    /** The messages the session's model calls start from (a summary, then the kept tail, once condensed). */
    private async contextMessages(sessionId: string): Promise<BaseMessage[]> {
      const tuple = await this.saver!.getTuple({
        configurable: { thread_id: sessionId },
      });
      const channel: unknown = tuple?.checkpoint.channel_values.messages;
      return Array.isArray(channel) ? channel.filter(isBaseMessage) : [];
    }

    /** Fold a guard event into the session's stored counters (ordered, never throws). */
    private recordContextEvent(
      sessionId: string,
      event: ContextGuardEvent,
    ): void {
      const key = contextStatsKey(sessionId);
      this.contextStatsWrites = this.contextStatsWrites
        .then(async () => {
          const prev =
            (await this.ctx.storage.get<SessionContextCounters>(key)) ??
            EMPTY_CONTEXT_COUNTERS;
          const next: SessionContextCounters = {
            ...prev,
            lastEventAt: new Date().toISOString(),
          };
          switch (event.kind) {
            case 'prune':
              next.prunes += 1;
              if (event.stage === 'hard' || event.stage === 'overflow')
                next.hardPrunes += 1;
              next.prunedResults += event.pruned;
              break;
            case 'overflow-retry':
              next.overflowRetries += 1;
              break;
            case 'refused':
              next.refusals += 1;
              break;
          }
          await this.ctx.storage.put(key, next);
        })
        .catch((err: unknown) => {
          console.warn(
            `[context] could not record a ${event.kind} event for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
    }

    /** `GET /debug/runs` — recent runs with their marks and live state. */
    async runsStatus(): Promise<RunsStatus> {
      const userDid =
        this.userDid ?? (await this.ctx.storage.get<string>(META_USER_DID));
      if (!this.db && userDid)
        await this.ready({ userDid }, { recordAccess: false });
      const store = this.runStore;
      const records = store ? await store.listRecent(50) : [];
      const runs: RunsStatus['runs'] = [];
      for (const record of records) {
        const marks = store ? await store.listMarks(record.runId) : [];
        runs.push({
          ...runSummaryOf(record),
          marks: marks.map((m) => ({
            toolCallId: m.toolCallId,
            toolName: m.toolName,
            effect: m.effect,
            startedAt: m.startedAt,
            doneAt: m.doneAt,
            outcome: m.outcome,
            attempts: m.attempts,
          })),
          segments: store ? await store.countSegments(record.runId) : 0,
          attempts: record.attempts,
          nextAttemptAt: record.nextAttemptAt,
          error: record.error,
          taskRunId: record.taskRunId,
          usage: parseUsage(record.usage),
        });
      }
      return {
        config: { ...this.runConfig },
        live: this.runs?.snapshot() ?? [],
        runs,
        claims: store ? await store.listClaims() : [],
        tools: this.toolScheduler.snapshot(),
      };
    }

    // ── turn plumbing ──────────────────────────────────────────────────────

    /**
     * Matrix media access for the attachments pipeline. The gateway is asked
     * only for the media event's small JSON (`eventMediaInfo`: it alone holds
     * the room keys); the bytes come straight from the homeserver on the
     * plugin device's token (`openMatrixMedia`) and an encrypted attachment
     * is decrypted HERE, so no media byte crosses the shared gateway object.
     * Each transfer is bounded by the attachment download deadline (and the
     * caller's signal), from opening it to the last byte, and cut off at
     * `maxBytes`.
     */
    private matrixMediaSource(): MatrixMediaSource {
      const bounded = async <T>(
        signal: AbortSignal | undefined,
        work: (signal: AbortSignal) => Promise<T>,
      ): Promise<T> => {
        const bound = boundedSignal(
          signal,
          DOWNLOAD_TIMEOUT_MS,
          'Matrix media download',
        );
        try {
          return await untilAborted(work(bound.signal), bound.signal);
        } finally {
          bound.release();
        }
      };
      return {
        downloadMxc: (mxc, maxBytes = MAX_FILE_SIZE, signal) =>
          bounded(signal, async (bound) =>
            readBytesCapped(
              await this.openMatrixMedia(mxc, bound),
              maxBytes,
              bound,
            ),
          ),
        downloadEvent: (roomId, eventId, maxBytes = MAX_FILE_SIZE, signal) =>
          bounded(signal, async (bound) => {
            const info = await this.gateway.eventMediaInfo(roomId, eventId, {
              timeoutMs: DOWNLOAD_TIMEOUT_MS,
            });
            if (!info) return null;
            const stream = await this.openMatrixMedia(info.mxc, bound);
            const plain = info.file
              ? stream.pipeThrough(createAttachmentDecryptor(info.file))
              : stream;
            return {
              bytes: await readBytesCapped(plain, maxBytes, bound),
              ...(info.mimetype ? { mimetype: info.mimetype } : {}),
              ...(info.filename ? { filename: info.filename } : {}),
            };
          }),
      };
    }

    /**
     * The media behind `mxc`, opened on the homeserver with the plugin
     * device's token; a 401 asks the gateway for fresh credentials
     * (`botCredentials({ rejected })`) and tries once more.
     */
    private async openMatrixMedia(
      mxc: string,
      signal: AbortSignal,
    ): Promise<ReadableStream<Uint8Array>> {
      const device = await untilAborted(this.pluginDevice(), signal);
      try {
        return await openHomeserverMedia(mxc, device, { signal });
      } catch (error) {
        if (!(error instanceof HomeserverUnauthorizedError)) throw error;
        const fresh = await untilAborted(
          this.pluginDevice({ rejected: device.accessToken }),
          signal,
        );
        return openHomeserverMedia(mxc, fresh, { signal });
      }
    }

    /**
     * Session-scoped attachment access for the `view_attachment` tool: a
     * reference is resolved against the attachments recorded on this
     * session's own messages (never an arbitrary media id), then downloaded
     * and routed exactly like a fresh turn would for `model`.
     */
    private async attachmentViewSurface(input: {
      sessionId: string;
      roomId: string | undefined;
      model: string;
      ambientLlm: LlmAdapter;
      platform: OpenRouterLlmAdapter;
      /** Receives the report of each extraction call. */
      onModelCall: (call: ModelCallReport) => void;
      /** The turn may not use platform models: files are not read by a model. */
      platformDenied: boolean;
      signal: AbortSignal;
      /** Attachments of the turn now running (not necessarily persisted yet). */
      turnMetas: readonly AttachmentMeta[];
      /** The links of this turn's channel files (earlier ones come from the store). */
      channelLinks: ReturnType<typeof channelTurnLinks>;
    }): Promise<AttachmentViewSurface> {
      const saver = this.saver!;
      const offloaded = await saver.hasThreadMessageMatching(input.sessionId, {
        messageType: 'human',
        contentContains: ATTACHMENT_PLACEHOLDER_PREFIX,
      });
      const findMeta = (ref: string) =>
        findPersistedAttachmentMeta(saver, input.sessionId, ref);
      const viewDeps = (): ViewAttachmentDeps => ({
        source: this.matrixMediaSource(),
        ...(this.env.IMAGES ? { images: this.env.IMAGES } : {}),
        channel: turnChannelMediaSource({
          sessionId: input.sessionId,
          turnLinks: input.channelLinks,
          store: this.channelAttachmentLinks,
          channelServiceDid: this.env.CHANNEL_SERVICE_DID,
        }),
        extraction: this.extractionProvider(
          input.ambientLlm,
          input.platform,
          input.onModelCall,
          input.platformDenied,
        ),
        caps: getModelCapabilities(input.model),
        roomId: input.roomId,
        signal: input.signal,
        logger: console,
        ...(this.attachmentTextCache
          ? { cache: this.attachmentTextCache.forSession(input.sessionId) }
          : {}),
        ingestCache: this.ingestTextLru.forSession(input.sessionId),
      });
      return createAttachmentViewSurface({
        offloaded,
        turnMetas: input.turnMetas,
        findPersisted: findMeta,
        deps: viewDeps,
      });
    }

    /**
     * Image fetch for the attachment recall middleware
     * (`core/middlewares/attachment-recall.ts`): one image of this session,
     * read through the same sources as the turn pipeline (Matrix media from
     * the homeserver, the session's channel links or their room copies,
     * http(s)), cut off at the middleware's `maxBytes` (null then), refused
     * unless the bytes are an image, downscaled for the model when the
     * oracle binds Cloudflare Images, as base64. An image the resize step
     * drops resolves null: its original never goes to the model.
     */
    private recallImageLoader(input: {
      sessionId: string;
      roomId: string | undefined;
      /** The links of this turn's channel files (earlier ones come from the store). */
      channelLinks: ReturnType<typeof channelTurnLinks>;
    }): RecallImageLoader {
      return async (meta, { signal, maxBytes }) => {
        const attachment: AttachmentInput = {
          filename: meta.filename,
          mimetype: meta.mimetype,
          ...(meta.size !== undefined ? { size: meta.size } : {}),
          ...(meta.mxcUri ? { mxcUri: meta.mxcUri } : {}),
          ...(meta.eventId ? { eventId: meta.eventId } : {}),
          ...(meta.channelRef ? { channelRef: meta.channelRef } : {}),
        };
        const name = sanitizeAttachmentFilename(attachment.filename);
        const channel = turnChannelMediaSource({
          sessionId: input.sessionId,
          turnLinks: input.channelLinks,
          store: this.channelAttachmentLinks,
          channelServiceDid: this.env.CHANNEL_SERVICE_DID,
        });
        let loaded: Awaited<ReturnType<typeof loadAttachmentBytes>>;
        try {
          loaded = await loadAttachmentBytes(
            attachment,
            input.roomId,
            this.matrixMediaSource(),
            { signal, maxBytes, channel },
          );
        } catch (error) {
          if (!(error instanceof AttachmentTooLargeError)) throw error;
          console.warn(
            `[attachments] recall: "${name}" is over the ${maxBytes}-byte recall limit`,
          );
          return null;
        }
        const { bytes, mimetype, sniffed } = loaded;
        // Bytes that are not an image never go back as an image block.
        const kind = classifyAttachment({
          mimetype,
          filename: sniffed ? '' : attachment.filename,
        });
        if (kind !== 'image')
          throw new Error(`content is ${mimetype}, not an image`);
        const sent = await resizeForModel(bytes, mimetype, this.env.IMAGES, {
          logger: console,
        });
        if (sent.dropped) {
          console.warn(
            `[attachments] recall: "${name}" not re-attached: ${sent.dropped}`,
          );
          return null;
        }
        return {
          kind: 'image',
          mimeType: sent.mimetype,
          base64: bytesToBase64(sent.bytes),
          filename: name,
        };
      };
    }

    /**
     * The helper-model provider for attachment extraction: the PLATFORM
     * adapter's config + its `vision` role, never a BYO credential (Node wires
     * `FileProcessingService` the same way).
     */
    private extractionProvider(
      ambientLlm: LlmAdapter,
      platform: OpenRouterLlmAdapter,
      onModelCall: (call: ModelCallReport) => void,
      /** The turn may not use platform models: every request is refused. */
      platformDenied = false,
    ): ExtractionProvider | null {
      const adapter = isProviderAdapter(ambientLlm) ? ambientLlm : platform;
      if (!adapter.providerConfig.apiKey) return null;
      return {
        ...adapter.providerConfig,
        model: adapter.modelForRole('vision'),
        onModelCall,
        ...(platformDenied
          ? {
              deniedReason: new PlatformModelsDeniedError('Reading this file')
                .message,
            }
          : {}),
      };
    }

    /**
     * Sandbox archive target for this user's attachments — a UCAN minted from
     * their delegation for `SANDBOX_MCP_URL`, or null when either is missing
     * (originals are then not archived; the turn still runs).
     */
    private async sandboxArchiveConfig(
      userDid: string,
    ): Promise<SandboxUploadConfig | null> {
      const sandboxMcpUrl = this.env.SANDBOX_MCP_URL;
      if (typeof sandboxMcpUrl !== 'string' || sandboxMcpUrl.length === 0)
        return null;
      const delegation = this.delegations.get(userDid);
      if (!delegation?.raw || !this.ucan) return null;
      const minted = await this.ucan.createInvocationFromDelegation(
        delegation.raw,
        sandboxMcpUrl,
        { can: '*', with: 'ixo:sandbox' },
      );
      if ('error' in minted) {
        console.warn(
          `[user-do] attachments: cannot archive to the sandbox for ${userDid}: ${minted.error}`,
        );
        return null;
      }
      return {
        sandboxMcpUrl,
        authHeaders: {
          Authorization: `Bearer ${minted.invocation}`,
          'X-Auth-Type': 'ucan',
        },
      };
    }

    /**
     * Build one attempt's agent and input (`buildTurn`). A build that fails
     * part-way leaves nothing behind: the cleanups it registered run (the
     * turn's deadline timer would otherwise keep the object resident for
     * the whole turn limit and abort a finished run later) and the session's
     * abort entry is released.
     */
    private async prepareTurn(
      req: TurnRequest,
      body: TurnBuildBody,
      run: TurnBuildRun,
    ) {
      const turnDisposables = new Set<() => void | Promise<void>>();
      try {
        return await this.buildTurn(req, body, run, turnDisposables);
      } catch (err) {
        await this.runTurnDisposables(turnDisposables);
        if (this.aborts.get(req.sessionId) === run.abortController)
          this.aborts.delete(req.sessionId);
        throw err;
      }
    }

    private async buildTurn(
      req: TurnRequest,
      body: TurnBuildBody,
      run: TurnBuildRun,
      turnDisposables: Set<() => void | Promise<void>>,
    ) {
      if (req.executionProfile && !this.taskScheduler)
        throw new Error('Task scheduler unavailable');
      await this.taskScheduler?.assertTurnProfile(req);
      const suppliedContextOnly =
        req.executionProfile === 'supplied-context-markdown';
      if (
        suppliedContextOnly &&
        (body.attachments?.length ||
          body.tools?.length ||
          body.agActions?.length)
      ) {
        throw new Error('Supplied-context task accepts plain text only');
      }
      const core = this.core;
      const baseAmbient = this.ambient!;
      // One instant per turn: the prompt's date and the message's time note.
      const turnAt = new Date();
      const saver = this.saver!;
      const sessions = this.sessions!;

      // Per-request model override, resolved BEFORE the agent build because
      // the BYO leg needs it. Platform ids are gated by the catalog
      // allow-list; `byo:` ids are validated (and bound to a connected
      // credential) inside `resolveForTurn`. An unknown id is dropped and
      // the turn falls back to the default model. (Mirrors the Node
      // runtime's AgentBuilder.)
      let requestedModel: string | undefined;
      let requestedByoModel: string | undefined;
      if (body.model) {
        if (isByoModelId(body.model)) {
          requestedByoModel = body.model;
        } else if (isAllowedModel(body.model)) {
          requestedModel = body.model;
        } else {
          console.warn(
            `[user-do] ignoring unknown model "${body.model}" — falling back to the default model.`,
          );
        }
      }

      // BYO credential resolution. An explicit *platform* model choice keeps
      // the turn platform-paid, so the lookup is skipped entirely; a `byo:`
      // choice (or no choice at all — the Matrix ingress) resolves the
      // user's connected credential. No-ops to null when BYO_LLM_ENABLED is
      // off. Best-effort: a resolution failure degrades to a platform turn.
      let byoNotice: Record<string, unknown> | undefined;
      const noteFallback = (notice: Record<string, unknown>): void => {
        byoNotice = notice;
      };
      let byoTurn: ByoTurnState | null = null;
      if (requestedModel === undefined && this.byo) {
        byoTurn = await this.byo
          .resolveForTurn({
            userDid: req.identity.userDid,
            requestedModel: requestedByoModel,
            onNotice: (notice) => noteFallback({ ...notice }),
          })
          .catch((err: unknown): ByoTurnState | null => {
            console.warn(
              `[user-do] BYO credential resolution failed: ${err instanceof Error ? err.message : String(err)}`,
            );
            noteFallback({ ...buildByoFallbackNotice('error') });
            return null;
          });
      }
      if (byoTurn) {
        console.log(
          `[user-do] BYO turn — provider=${byoTurn.provider}, model=${byoTurn.mainModelId}, did=${req.identity.userDid}`,
        );
      }
      // A gate restricted the turn to the person's own provider
      // (`TurnRequest.platformModels`): a turn that would not run on it
      // fails here, before any model is called; on a BYO turn every role the
      // provider does not serve is denied, a refused BYO model is not
      // answered by the platform, and the platform-only work around the
      // turn (title, file reading, routing, Decisions) is skipped below.
      const platformDenied = req.platformModels === 'deny';
      if (platformDenied && !byoTurn)
        throw new PlatformModelsDeniedError(
          requestedModel !== undefined
            ? `The model "${requestedModel}"`
            : 'This message',
        );
      // On a BYO turn the swapped adapter serves every role the provider
      // covers, so the whole turn runs on the user's credential; the
      // credential lives only in the adapter's closure.
      const ambient: AmbientServices = byoTurn
        ? {
            ...baseAmbient,
            llm: createByoLlmAdapter(
              platformDenied ? deniedPlatformLlm() : baseAmbient.llm,
              {
                credential: byoTurn.credential,
                mainModelId: byoTurn.mainModelId,
                chatGptBackend: byoTurn.chatGptBackend,
                streamLiveness: streamLivenessFromEnv(core.validatedEnv, 'byo'),
                ...(platformDenied ? { platformFallback: false } : {}),
              },
              console,
            ),
          }
        : baseAmbient;
      const effectiveModel = byoTurn ? byoTurn.byoModelId : requestedModel;
      // The turn's context budget, from the main model's window: the model
      // id the turn will actually run on (platform default, a per-request
      // choice, or the BYO credential's model) — see docs/plans/context-budgets.md.
      const mainModelId = byoTurn
        ? byoTurn.mainModelId
        : (requestedModel ??
          (isProviderAdapter(baseAmbient.llm)
            ? baseAmbient.llm.modelForRole('main')
            : DEFAULT_MODEL_ID));
      const windowResolution = await this.contextWindows.resolve(mainModelId, {
        ...(byoTurn ? { byoProvider: byoTurn.provider } : {}),
      });
      // The summary is written by the main model too (the `summarizer`
      // role), so the main model's window is the only one that counts.
      const contextBudget = contextBudgetFor(
        windowResolution,
        contextKnobs(this.env, console),
      );
      if (
        req.client === 'matrix' &&
        !(await sessions.getSession(req.sessionId))
      ) {
        await sessions.createSession({
          sessionId: req.sessionId,
          roomId: req.roomId,
          oracleName: core.identity.name,
          oracleDid: this.env.ORACLE_DID,
          oracleEntityDid: core.identity.entityDid,
        });
      }
      // The run coordinator already applied the session's multitask rule
      // (aborted or queued behind the previous run); this attempt's signal
      // is the run's own.
      const abortController = run.abortController;
      this.aborts.set(req.sessionId, abortController);
      // The suggestion of the reply before this turn is of no use now.
      this.abandonFollowUp(req.sessionId);
      // Every model call of this attempt, wherever it is made (the agent,
      // its files, its Decisions, its title), reported once each to
      // `onModelCall` and collected for the attempt's `onTurnUsage`.
      const { modelCalls, reportCall } = run;

      // Every turn runs inside the user's oracle room, like the Node
      // runtime's request preparer: plugins key per-room state on it and the
      // memory engine rejects calls that carry no `x-room-id` (as a generic
      // "invalid token"). Matrix-ingress turns bring the room; HTTP turns
      // take it from the session row or resolve the user↔oracle room alias.
      const sessionRoomId = suppliedContextOnly
        ? undefined
        : (req.roomId ??
          (await sessions.getSession(req.sessionId))?.roomId ??
          (
            await this.gateway
              .resolveUserRoom(req.identity.userDid)
              .catch(() => null)
          )?.roomId);
      if (!suppliedContextOnly && !sessionRoomId) {
        console.warn(
          `[user-do] no oracle room resolved for ${req.identity.userDid}; room-scoped plugins (memory) will be unavailable this turn`,
        );
      }
      if (sessionRoomId) this.sessionRooms.set(req.sessionId, sessionRoomId);

      // The delegation the whole turn reads: the prefetch's memory grant
      // here, the router's candidates and every capability check of the
      // build and its tools below.
      const ucanDelegation = await this.turnDelegation(req.identity);
      const existing = await saver.getTupleWithoutMessages({
        configurable: { thread_id: req.sessionId },
      });
      const priorState = existing?.checkpoint.channel_values ?? {};
      // A new thread, or quiet for longer than the provider's cache lives:
      // this turn pays a miss whatever it sends, so it is the one to change
      // the prefix on.
      const coldTurn =
        !existing ||
        turnAt.getTime() - Date.parse(existing.checkpoint.ts) >=
          contextBudget.cacheColdMs;
      // What the memory engine knows about the user, for the prompt's
      // context block: started now so the round-trip overlaps the rest of
      // the build, settled right before the agent is built.
      const settleUserContext = suppliedContextOnly
        ? null
        : this.startUserContextPrefetch({
            sessionId: req.sessionId,
            roomId: sessionRoomId,
            userDid: req.identity.userDid,
            delegation: ucanDelegation,
            prior: priorState.userContext,
            client: req.client,
            roomKind: req.roomKind,
            coldTurn,
          });

      // A Matrix turn with no usable delegation: ask the web app to open its
      // "authorize for Matrix" modal (throttled per user, best-effort) — the
      // Node AgentBuilder's `maybePromptReauth`.
      if (
        req.client === 'matrix' &&
        sessionRoomId &&
        !this.delegations.get(req.identity.userDid)?.raw
      ) {
        this.promptReauth(req.identity.userDid, sessionRoomId);
      }

      // Per-room user preferences (tone, language, what to call whom) —
      // hydrated BEFORE the agent is built so the system prompt sees them
      // on turn 1, exactly like the Node AgentBuilder. Best-effort: a
      // preferences read failure never fails the turn.
      const userPreferences =
        !suppliedContextOnly && sessionRoomId && this.preferences
          ? await this.preferences.get(sessionRoomId).catch((err: unknown) => {
              console.warn(
                `[user-do] could not load user preferences for ${sessionRoomId}: ${err instanceof Error ? err.message : String(err)}`,
              );
              return undefined;
            })
          : undefined;

      // Attachments — the Node MessagesService contract: route by the model's
      // native capabilities, send images/files inline when it reads them,
      // otherwise the `vision` role turns them into text on the platform key;
      // originals are archived to the user's sandbox when one is reachable.
      // A channel turn's files are read by their `channel:` reference; their
      // links stay on the server (the run request and the session's link
      // store), out of every message and note.
      const attachmentModel =
        effectiveModel && isAllowedModel(effectiveModel)
          ? effectiveModel
          : getDefaultModelId(core.validatedEnv);
      const turnLinks = channelTurnLinks(req);
      const channelMedia = turnLinks.length
        ? turnChannelMediaSource({
            sessionId: req.sessionId,
            turnLinks,
            store: this.channelAttachmentLinks,
            channelServiceDid: this.env.CHANNEL_SERVICE_DID,
          })
        : undefined;
      if (turnLinks.length && !run.resumed)
        await this.channelAttachmentLinks?.put(req.sessionId, turnLinks);
      // A channel turn's files are also posted to the session thread as
      // encrypted media events (attachments/room-media.ts), in the
      // background: the run names each by its `channel:` reference, and the
      // copies read on the way reach the pipeline instead of a second
      // download. A resumed attempt posts nothing.
      const threadCopies =
        turnLinks.length && sessionRoomId
          ? this.postChannelFilesToThread(
              req,
              sessionRoomId,
              abortController.signal,
              run.resumed,
            )
          : null;
      const attachmentInputs = turnAttachmentInputs(req, body.attachments);
      const { prepared, metas: turnMetas } = await prepareTurnAttachments({
        inputs: attachmentInputs,
        resumed: run.resumed,
        prepare: async () =>
          prepareAttachments(
            {
              text: body.message,
              attachments: attachmentInputs,
              roomId: sessionRoomId,
              model: attachmentModel,
              caps: getModelCapabilities(attachmentModel),
            },
            {
              source: this.matrixMediaSource(),
              ...(channelMedia ? { channel: channelMedia } : {}),
              ...(threadCopies ? { preloaded: threadCopies } : {}),
              extraction: this.extractionProvider(
                baseAmbient.llm,
                core.llm,
                reportCall,
                platformDenied,
              ),
              sandbox: await this.sandboxArchiveConfig(req.identity.userDid),
              ...(this.env.IMAGES ? { images: this.env.IMAGES } : {}),
              signal: abortController.signal,
              logger: console,
            },
          ),
      });
      // Copies the pipeline did not take (a file it refused) go now, not
      // with the turn.
      threadCopies?.clear();
      if (prepared) {
        console.log(
          `[user-do] attachments: ${attachmentInputs.length} attached, ${prepared.extracted.length} extracted, ${Array.isArray(prepared.content) ? prepared.content.length - 1 : 0} native`,
        );
      }

      // `view_attachment` for this session: attachment bytes are never
      // stored with the conversation (the checkpointer keeps a placeholder,
      // `src/sqlite/inline-payloads.ts`); the tool fetches one again on
      // demand.
      // Cleanups registered by tools for THIS turn (MCP clients …): run once
      // the turn ends, however it ends — see `RuntimeContext.onTurnEnd`.
      abortController.signal.addEventListener('abort', () => {
        void this.runTurnDisposables(turnDisposables);
      });
      const attachmentAccess = suppliedContextOnly
        ? undefined
        : await this.attachmentViewSurface({
            sessionId: req.sessionId,
            roomId: sessionRoomId,
            model: attachmentModel,
            ambientLlm: baseAmbient.llm,
            platform: core.llm,
            onModelCall: reportCall,
            platformDenied,
            signal: abortController.signal,
            turnMetas,
            channelLinks: turnLinks,
          });

      // Request metadata (editor room, space, session run, entity) → state,
      // by the Node agent-builder's rules (see turn-metadata.ts).
      const meta = parseTurnMetadata(
        suppliedContextOnly ? undefined : req.metadata,
      );
      const priorMeta = priorMetadataState(
        suppliedContextOnly ? {} : priorState,
      );

      const priorLoaded: ReadonlySet<string> = new Set(
        priorMeta.loadedPlugins ?? [],
      );
      this.shadowRoutes.delete(req.sessionId);
      // LangSmith: resolved before the router so its Decision, which runs
      // ahead of the graph, lands on the turn's tracer under the same
      // allowlist gate. Metadata is attached unconditionally (inert without a
      // tracer); the explicit tracer only when this turn is traced (global
      // switch or per-DID allowlist — see `resolveLangsmithTracing`).
      // A supplied-context turn is never traced: its source and output stay
      // off third-party services whatever the tracing switches say.
      const langsmithEnv = langsmithEnvFromWorkerEnv(this.env);
      const tracing: LangsmithTracingDecision = suppliedContextOnly
        ? { metadata: {} }
        : resolveLangsmithTracing({
            userDid: req.identity.userDid,
            client: req.client,
            env: langsmithEnv,
            // This object's own tracing client: one shared across the
            // isolate's objects uploads with another object's I/O.
            owner: this,
          });
      // IXO Traces: on when the Worker has a traces key and an endpoint or
      // binding (`tracesConfigFromEnv`), for the users LangSmith's rule
      // selects unless `TRACES_TRACED_DIDS` says otherwise
      // (`turnTracesUsersFromEnv`). It sends the turn once, after the reply
      // (`finish` in the turn's cleanups), and never a supplied-context
      // turn. A user it does not trace gets no tracer at all: no marker, no
      // payload, no request.
      const tracesConfig = suppliedContextOnly
        ? undefined
        : tracesConfigFromEnv(this.env, console);
      const turnTracer =
        tracesConfig &&
        isTracedUser(
          turnTracesUsersFromEnv(this.env, langsmithEnv, console),
          req.identity.userDid,
        )
          ? new TurnTracer({
              config: tracesConfig,
              waitUntil: (work) => this.ctx.waitUntil(work),
              logger: console,
              owner: this,
              threadId: req.sessionId,
              userId: req.identity.userDid,
              userText: body.message,
              oracleDid: this.env.ORACLE_DID,
              // The env schema's default.
              network: this.env.NETWORK ?? 'mainnet',
              channel: req.channel?.provider ?? req.client,
              requestId: req.requestId,
              signal: abortController.signal,
              // The calls it did not see as runs (the router's Decision,
              // attachment extraction, middleware hooks' models) count too.
              modelCalls: () => modelCalls.snapshot(),
            })
          : undefined;
      if (turnTracer) turnDisposables.add(() => turnTracer.finish());
      // Capability router: from what is left to load this turn (the build
      // works that out from the turn's tools), the plugins this message needs.
      // `on` is awaited in the build, ahead of the first model call, and the
      // plugins load on the thread like any other; `shadow` returns at once
      // and logs its verdict when it lands. A resumed attempt keeps what the
      // run started with.
      const router = this.capabilityRouter;
      const routeCapabilities =
        !suppliedContextOnly && !run.resumed && router
          ? (candidates: readonly RegisteredManifest[]) =>
              router({
                mode: capabilityRouterMode(core.validatedEnv.CAPABILITY_ROUTER),
                candidates,
                ...preloadThreshold(coldTurn, core.validatedEnv),
                text: body.message,
                recentTurns: async () =>
                  recentTurnTexts(
                    await saver.listRecentThreadMessages(
                      req.sessionId,
                      ROUTER_RECENT_ROWS,
                    ),
                    ROUTER_RECENT_TURNS,
                    ROUTER_RECENT_TURN_CHARS,
                  ),
                requestId: req.requestId,
                evaluator: platformDenied
                  ? deniedDecisions()
                  : reportingDecisions(
                      core.decisions,
                      reportCall,
                      () => 'routing',
                    ),
                signal: abortController.signal,
                trace: {
                  ...(tracing.callbacks && { callbacks: tracing.callbacks }),
                  // `thread_id` matches the graph run's, so LangSmith's thread
                  // view groups the router span with the turn.
                  metadata: {
                    ...tracing.metadata,
                    thread_id: req.sessionId,
                    request_id: req.requestId,
                  },
                },
                onShadowVerdict: (wouldPreload) =>
                  this.shadowRoutes.set(req.sessionId, {
                    requestId: req.requestId,
                    priorLoaded,
                    wouldPreload,
                  }),
              })
          : undefined;

      // Host page-context / safety-guardrail hooks, resolved against this
      // object's ambient services (see `OracleWorkerHooks`).
      const hostRoomTitle = suppliedContextOnly
        ? undefined
        : opts.hooks?.getRoomTitle;
      const hostSafetyModel = suppliedContextOnly
        ? undefined
        : opts.hooks?.safetyModel;

      // The client-declared tool surface: this body's, else the thread's
      // checkpointed one (run-request.ts).
      const surface = suppliedContextOnly
        ? clientSurfaceFor({}, {})
        : clientSurfaceFor(body, priorState);

      // Write-ahead tool marks + the resume policy (tool-marks.ts). The
      // effect and surface maps are filled from the build below; the
      // closures read them at call time, so the middleware can be created
      // before the agent.
      const toolEffects = new Map<string, ToolEffect>();
      const toolSurfaces = new Map<string, 'frontend'>();
      const subAgentToolNames = new Set<string>();
      const effectOf = (name: string): ToolEffect =>
        toolEffects.get(name) ?? toolEffectOf({ name });
      const runStore = this.runStore!;
      const marksMiddleware = createToolMarksMiddleware({
        runId: run.runId,
        store: runStore,
        effectOf,
        surfaceOf: (name) => toolSurfaces.get(name),
        continuation: run.continuation,
        logger: console,
      });
      // `ctx.markDispatched`: a frontend call reached a browser socket, so a
      // restart from here on cannot tell whether it ran. A tool's context
      // carries its own LangChain call id, which is its mark's id on the
      // main agent. A sub-agent's inner marks are scoped to the dispatch
      // (`<dispatch>/<id>`), so an inner call's report names no mark and
      // they stay unsent; that never decides a resume, since a dispatch is a
      // write and is not run again. (An inner id equal to a main-agent call
      // id would mark that call sent early: the conservative side.)
      const markDispatched = (toolCallId: string): void => {
        void runStore
          .markSent(run.runId, toolCallId)
          .catch((error: unknown) =>
            console.warn(
              `[runs] ${run.runId}: could not record that ${toolCallId} was sent: ${error instanceof Error ? error.message : String(error)}`,
            ),
          );
      };
      // The turn's budget (turn-budget.ts): model tokens are accounted (for
      // the usage line below, never limited) by the metered adapter every
      // model of this turn comes from, tool calls are charged by
      // the execution middleware below, and the deadline aborts the run
      // with the limit as the reason (the stream reports it as a terminal
      // error, not as a user abort).
      const turnLimits = turnLimitsFromEnv(core.validatedEnv);
      const budget = new TurnBudget(turnLimits);
      const meteredLlm = budgetedLlm(ambient.llm, {
        budget,
        outputReserveTokens: contextBudget.outputReserveTokens,
        signal: abortController.signal,
        logger: console,
        onModelCall: reportCall,
      });
      const deadline = setTimeout(() => {
        if (abortController.signal.aborted) return;
        console.warn(
          `[harness] turn ${req.requestId} reached its deadline (${turnLimits.durationMs} ms); aborting`,
        );
        abortController.abort(
          new HarnessLimitError(
            'budget_exhausted',
            'time',
            'The turn reached its time limit. Completed work is preserved; no further work was started.',
          ),
        );
      }, turnLimits.durationMs);
      turnDisposables.add(async () => {
        clearTimeout(deadline);
        // Heartbeats of model calls that never reported an end.
        meteredLlm.dispose();
        const usage = budget.snapshot();
        console.log(
          `[harness] turn ${req.requestId} usage: ~${usage.tokens} tokens (${usage.reportedTokens} reported over ${usage.modelCalls} model calls), ${usage.toolAttempts} tool attempts, ${usage.elapsedMs} ms`,
        );
      });
      // A dispatch waits in its session's sub-agent lane, a browser tool
      // (`surface: 'frontend'`) in its session's frontend lane whatever its
      // effect, every other tool in the user-wide lane of its effect.
      const laneOf = (name: string): ToolLane =>
        subAgentToolNames.has(name)
          ? 'subagent'
          : toolSurfaces.has(name)
            ? 'frontend'
            : effectOf(name);
      const executionMiddleware = createToolExecutionMiddleware({
        budget,
        scheduler: this.toolScheduler,
        laneOf,
        effectOf,
        runId: run.runId,
        sessionId: req.sessionId,
        claims: this.runStore!,
        signal: abortController.signal,
        logger: console,
      });
      // Every tool result above the budget's cap is saved whole and handed
      // to the model as head + tail + handle (result-cap.ts); applied to
      // sub-agents too through `toolMiddlewares`.
      const resultStore = this.resultStore;
      const resultCap = {
        capChars: contextBudget.resultCapChars,
        sessionId: req.sessionId,
        ...(resultStore ? { store: resultStore } : {}),
        exempt: new Set([READ_RESULT_TOOL_NAME]),
        logger: console,
      };
      // The middleware covers what the wrapper cannot: a sub-agent's reply,
      // which is a tool result to the main agent. Wrapped tools are capped
      // inside the wrapper (already under the cap by the time it runs).
      const capMiddleware = createResultCapMiddleware(resultCap);
      // A successful memory write drops the room's prefetched context, so
      // the next session gathers again (this thread keeps its own).
      const userContextInvalidation =
        sessionRoomId && this.userContextSettings()
          ? createUserContextInvalidationMiddleware({
              roomId: sessionRoomId,
              invalidate: (roomId) =>
                this.userContextFetcher?.invalidate(roomId),
              logger: console,
            })
          : null;

      // Chat delivery: a channel or Matrix turn replies as short messages and
      // may hand long content to `create_artifact` (bound only when artefact
      // storage is configured). The Portal streams as it always has.
      const delivery = resolveDeliveryProfile(req, core.delivery);
      const artifacts =
        delivery.kind === 'chat' && this.artifacts?.canShare
          ? this.artifacts
          : null;
      const turnTools = [
        ...(artifacts
          ? [
              {
                tool: buildCreateArtifactTool(async (input) =>
                  artifacts.create({
                    artifactId: await artifactIdFor(run.runId, input.source),
                    sessionId: req.sessionId,
                    runId: run.runId,
                    title: input.title,
                    content: input.content,
                  }),
                ),
                returnDirect: true,
              },
            ]
          : []),
        // Buttons, lists, link buttons and cards: only on a turn whose
        // gateway said what it can show (`render`).
        ...(delivery.kind === 'chat' && delivery.render
          ? buildRichMessageTools(delivery.render, delivery.surface)
          : []),
      ];

      // The prefetched user context on first contact (bounded by the cap and
      // the turn's abort); a wait past the grace tells a Portal client what
      // it waits on.
      const userContext = settleUserContext
        ? await settleUserContext(
            () => run.onProgress?.(USER_CONTEXT_PROGRESS_STEP),
            abortController.signal,
          )
        : undefined;

      // On a cold turn the thread's history shows which capabilities it has
      // moved on from. The messages are read only then, and only for a
      // thread with something to unload; the editor stays while its context
      // is active, and a resumed attempt keeps what the run started with.
      const unloadable = (priorMeta.loadedPlugins ?? []).filter(
        (plugin) =>
          plugin !== EDITOR_PLUGIN_NAME ||
          !editorContextActive(meta, priorMeta),
      );
      const capabilityExpiry =
        coldTurn &&
        !run.resumed &&
        contextBudget.pluginIdleTurns > 0 &&
        unloadable.length > 0
          ? {
              loaded: unloadable,
              maxIdleTurns: contextBudget.pluginIdleTurns,
              messages: await this.contextMessages(req.sessionId),
            }
          : undefined;

      const built = await createMainAgent({
        executionProfile: req.executionProfile,
        ...(capabilityExpiry ? { capabilityExpiry } : {}),
        registries: core.registries,
        identity: core.identity,
        config: core.validatedEnv,
        availablePlugins: core.availablePlugins,
        ...(routeCapabilities ? { routeCapabilities } : {}),
        promptCache: {
          cold: coldTurn && !run.resumed,
          ...(priorMeta.promptGuides
            ? { promptGuides: priorMeta.promptGuides }
            : {}),
          ...(priorMeta.capabilityUsage
            ? { capabilityUsage: priorMeta.capabilityUsage }
            : {}),
        },
        byoProvider: byoTurn?.provider,
        contextBudget,
        turnBudget: budget,
        delivery,
        // Observe-only domain context, on the object's shared resolver (the
        // one `refresh_domain_context` invalidates); a resumed run reads the
        // anchors it pinned.
        ...(opts.domainContext
          ? {
              domainContext: opts.domainContext,
              domainResolver: this.domainResolver,
              onDomainProvenance: (provenance: DomainContextProvenance[]) =>
                void this.reportDomainContext(req, provenance),
              ...(run.domainPins ? { domainPins: run.domainPins } : {}),
            }
          : {}),
        ambient: {
          ...ambient,
          llm: meteredLlm,
          ...(platformDenied
            ? { decisions: deniedDecisions() }
            : ambient.decisions
              ? {
                  decisions: reportingDecisions(ambient.decisions, reportCall),
                }
              : {}),
          attachments: attachmentAccess,
          onTurnEnd: (dispose) => turnDisposables.add(dispose),
          markDispatched,
        },
        hooks: {
          // Drives the Matrix `work_status` card (one step per model/tool
          // call); a no-op for turns that registered no card (HTTP, tasks).
          middlewares: this.workStatus
            ? [createWorkStatusMiddleware({ producer: this.workStatus })]
            : [],
          // Applied to the main agent AND every sub-agent: a sub-agent's
          // own tool calls are marked and capped too.
          toolMiddlewares: [
            marksMiddleware,
            capMiddleware,
            ...(userContextInvalidation ? [userContextInvalidation] : []),
          ],
          // Budget, scheduling and write claims, innermost around each tool
          // call (main agent and sub-agents alike).
          toolExecution: executionMiddleware,
          resultCap,
          turnTools,
          onContextOverflow: (error) =>
            this.contextWindows.learnFromError(mainModelId, error, {
              ...(byoTurn ? { byoProvider: byoTurn.provider } : {}),
            }),
          onContextEvent: (event) =>
            this.recordContextEvent(req.sessionId, event),
          ...(resultStore
            ? {
                readResult: (id: string, offset: number, length: number) =>
                  resultStore.read(id, offset, length),
              }
            : {}),
          ...(hostRoomTitle
            ? {
                getRoomTitle: (roomId: string) =>
                  hostRoomTitle(roomId, { ...ambient, llm: meteredLlm }),
              }
            : {}),
          ...(hostSafetyModel
            ? {
                safetyModel: hostSafetyModel({
                  ...ambient,
                  llm: purposeLlm(meteredLlm, 'safety'),
                }),
              }
            : {}),
          // The images of the newest user turns, back in each model request
          // (their bytes are not stored with the conversation).
          ...(suppliedContextOnly
            ? {}
            : {
                attachmentRecall: {
                  loadImage: this.recallImageLoader({
                    sessionId: req.sessionId,
                    roomId: sessionRoomId,
                    channelLinks: turnLinks,
                  }),
                  imageInput: getModelCapabilities(attachmentModel).image,
                  signal: abortController.signal,
                  cache: this.recallCache,
                },
              }),
        },
        requestCtx: {
          user: {
            did: req.identity.userDid,
            matrixUserId:
              req.identity.matrixUserId ??
              (await this.resolveMatrixUserId(req.identity.userDid)) ??
              '',
            ucanDelegation,
            ...billingUserFields(req.billingDelegation),
            timezone: req.identity.timezone,
            currentTime: turnAt.toISOString(),
          },
          session: {
            id: req.sessionId,
            client: req.client,
            requestId: req.requestId,
            runId: run.runId,
            ...(req.channel?.bindingRevision
              ? {
                  channel: {
                    provider: req.channel.provider,
                    bindingId: req.channel.bindingId,
                    bindingRevision: req.channel.bindingRevision,
                    ...(req.channel.attachments?.length
                      ? { attachments: req.channel.attachments }
                      : {}),
                    ...(req.channel.providerSentAt !== undefined
                      ? { providerSentAt: req.channel.providerSentAt }
                      : {}),
                    // Plugin code only: unlike `providerSentAt`, never on
                    // the human message (content or kwargs) or in a log.
                    ...(req.channel.entryPoint
                      ? { entryPoint: req.channel.entryPoint }
                      : {}),
                  },
                }
              : {}),
            roomId: sessionRoomId,
            // The app's own panel speaks HTTP: a room or channel message
            // carries no client metadata.
            ...(req.client === 'portal' && meta.hostApp
              ? { hostApp: meta.hostApp }
              : {}),
          },
          model: effectiveModel,
        },
        state: {
          ...(suppliedContextOnly ? {} : priorState),
          userPreferences,
          ...(userContext ? { userContext } : {}),
          ...metadataBuildState(meta, priorMeta),
          // The client-declared surface: the portal and AG-UI plugins turn
          // these into tools at build time (`getRequestTools` reads
          // `history.state`), so they must be here and not only in the
          // graph input.
          ...surface.state,
        },
        checkpointer: saver,
        abortSignal: abortController.signal,
      });
      const { agent, context, guideNote } = built;
      for (const [name, effect] of built.toolEffects)
        toolEffects.set(name, effect);
      for (const [name, surface] of built.toolSurfaces)
        toolSurfaces.set(name, surface);
      for (const name of built.subAgentToolNames) subAgentToolNames.add(name);

      const attachmentKwargs =
        prepared && prepared.metas.length > 0
          ? { attachment: prepared.metas[0], attachments: prepared.metas }
          : {};
      // Node's `MessagesService` metadata for room messages: who spoke
      // (the group-chat tools and prompts read it), and in a group room the
      // `[DisplayName]: ` prefix on the message itself.
      const speakerName =
        req.senderDisplayName ??
        req.identity.matrixUserId ??
        req.identity.userDid;
      const speakerKwargs =
        req.client === 'matrix'
          ? {
              senderDid: req.identity.userDid,
              ...(req.identity.matrixUserId
                ? { senderMatrixUserId: req.identity.matrixUserId }
                : {}),
              senderDisplayName: speakerName,
              threadId: req.sessionId,
              ...(req.eventId ? { eventId: req.eventId } : {}),
            }
          : {};
      const rawContent = prepared ? prepared.content : body.message;
      const spoken =
        req.client === 'matrix' && req.roomKind === 'group'
          ? prefixSpeaker(rawContent, speakerName)
          : rawContent;
      // The exact time rides on the message (outermost, after the speaker
      // prefix and the attachment blocks), so the system prompt carries the
      // date only and stays identical across the session's turns. A
      // supplied-context task's input stays exactly what was supplied.
      const timeNote = suppliedContextOnly
        ? undefined
        : renderTurnTimeNote(turnAt, req.identity.timezone);
      // A delivery notice, or an event's note, stands where the
      // person's words would be (the message is empty): readers take it off
      // with `userContent` and hide the message (`isDeliveryNoticeMessage`).
      const noticeNote =
        channelDeliveryNote(req.channel?.notice) ?? req.channel?.eventNote;
      const noticed = noticeNote
        ? withTurnTimeNote(spoken, noticeNote)
        : spoken;
      const choiceNote = channelChoiceNote(req.channel?.choice);
      const tapped = choiceNote
        ? withTurnTimeNote(noticed, choiceNote)
        : noticed;
      const replyNote = channelReplyNote(
        req.channel?.replyContext,
        channelSurfaceLabel(req.channel?.provider),
      );
      const referenced = replyNote
        ? withTurnTimeNote(tapped, replyNote)
        : tapped;
      const guided = guideNote
        ? withTurnTimeNote(referenced, guideNote.text)
        : referenced;
      const content = timeNote ? withTurnTimeNote(guided, timeNote) : guided;
      const human = new HumanMessage({
        content,
        additional_kwargs: {
          timestamp: turnAt.toISOString(),
          ...(timeNote ? { [TURN_TIME_NOTE_KWARG]: timeNote } : {}),
          ...(replyNote ? { [CHANNEL_REPLY_NOTE_KWARG]: replyNote } : {}),
          ...(choiceNote ? { [CHANNEL_CHOICE_NOTE_KWARG]: choiceNote } : {}),
          ...(req.channel?.providerSentAt !== undefined
            ? { [CHANNEL_PROVIDER_SENT_AT_KWARG]: req.channel.providerSentAt }
            : {}),
          ...(req.channel ? { [CHANNEL_REQUEST_ID_KWARG]: req.requestId } : {}),
          ...(noticeNote
            ? { [CHANNEL_DELIVERY_NOTICE_KWARG]: noticeNote }
            : {}),
          ...(guideNote
            ? {
                [TURN_GUIDE_NOTE_KWARG]: guideNote.text,
                [USAGE_CARRIED_KWARG]: guideNote.plugins,
              }
            : {}),
          oracleName: core.identity.name,
          msgFromMatrixRoom: req.client === 'matrix',
          ...speakerKwargs,
          ...(req.channel
            ? {
                'org.ixo.qi.origin': channelOrigin(req.channel),
                ...(req.channel.replyTo
                  ? { 'org.ixo.qi.reply': req.channel.replyTo }
                  : {}),
              }
            : {}),
          ...attachmentKwargs,
        },
      });
      const stateInput = {
        // Hidden attachment context (the transcript hides AI messages that
        // carry an `attachment`): native-lane notes precede the person's
        // message, extraction-lane text follows it, as on Node.
        messages: assembleTurnMessages({
          human,
          extracted: prepared?.extracted ?? [],
          nativeNotes: prepared?.nativeNotes ?? [],
          matrixRoom: req.client === 'matrix',
        }),
        config: { did: req.identity.userDid },
        client: req.client,
        // First contact's gathered context is checkpointed with the turn,
        // every slot present; later turns write nothing and keep it.
        ...(userContext ? { userContext } : {}),
        ...metadataGraphInput(meta, priorMeta),
        ...built.stateUpdate,
        ...surface.input,
      };
      const config = {
        configurable: { thread_id: req.sessionId },
        context,
        signal: abortController.signal,
        recursionLimit: turnRecursionLimit(this.env),
        metadata: tracing.metadata,
        callbacks: [
          meteredLlm.callback,
          ...(tracing.callbacks ?? []),
          ...(turnTracer ? [turnTracer] : []),
        ],
      };
      return {
        agent,
        stateInput,
        config,
        abortController,
        byoNotice,
        byoProvider: byoTurn?.provider,
        turnDisposables,
        toolOutputCapChars: contextBudget.resultCapChars,
        /** The budget's usage so far (JSON), stored with the run's end. */
        usage: (): string => JSON.stringify(budget.snapshot()),
        delivery,
        domainContext: built.domainContext,
        modelCalls,
        reportCall,
      };
    }

    /**
     * A turn's domain-context provenance: a `router_update` frame for the
     * client and the session's sockets, and a `domain_context_runs` row.
     * Diagnostics only — nothing here can fail the turn.
     */
    private async reportDomainContext(
      req: TurnRequest,
      provenance: DomainContextProvenance[],
    ): Promise<void> {
      const update: DomainContextRouterUpdate = {
        sessionId: req.sessionId,
        requestId: req.requestId,
        domainContext: provenance,
      };
      this.events.emit(EVENT_NAMES.router, { ...update });
      await this.domainContextStore?.record(
        req.sessionId,
        req.requestId,
        provenance,
      );
    }

    /**
     * Node parity (`MessagesService.sendMessage`): every HTTP/SSE turn is
     * replayed into the user's oracle room as a thread under the session's
     * root event — the user's message as `**You:**`, the reply as the
     * oracle. Fire-and-forget, exactly as on Node: the turn never waits on
     * Matrix, a failure is logged. Room-originated turns are answered in the
     * room by the gateway, and synthetic task sessions have no root event.
     */
    private replayToRoom(
      req: TurnRequest,
      text: string,
      who: 'user' | 'oracle',
      receipt = false,
    ): Promise<void> {
      const queued = this.queueReplay(req, text, who, receipt);
      // The turn's file events follow the person's text on the chain.
      if (who === 'user') this.noteChannelTextQueued(req);
      return queued;
    }

    private queueReplay(
      req: TurnRequest,
      text: string,
      who: 'user' | 'oracle',
      receipt: boolean,
    ): Promise<void> {
      if (req.client === 'matrix' && !receipt) return Promise.resolve();
      if (req.sessionId.startsWith(SYNTHETIC_SESSION_PREFIX))
        return Promise.resolve();
      // A local session id has no marker event to thread on: the user had
      // no oracle room when the session was created, so there is no room
      // transcript to mirror either.
      if (!req.sessionId.startsWith('$')) return Promise.resolve();
      if (!text.trim()) return Promise.resolve();
      const label = who === 'user' ? 'user message' : 'AI response';
      // Serialised per session, retried across a gateway restart with a fixed
      // transaction id, kept alive past the request (room-mirror.ts).
      return this.roomMirror().enqueue(
        req.sessionId,
        async () => {
          const roomId =
            (receipt ? req.roomId : undefined) ??
            this.sessionRooms.get(req.sessionId) ??
            req.roomId ??
            (await this.sessions?.getSession(req.sessionId))?.roomId ??
            (
              await retryGateway(() =>
                this.gateway.resolveUserRoom(req.identity.userDid),
              )
            )?.roomId;
          if (!roomId) throw new Error('no oracle room for this user');
          this.sessionRooms.set(req.sessionId, roomId);
          const { body, formattedBody } = formatReplay({
            message: text,
            isOracle: who === 'oracle',
            oracleName: this.core.identity.name,
          });
          return {
            roomId,
            body,
            ...(formattedBody ? { formattedBody } : {}),
            threadId: req.sessionId,
            txnId: req.channel
              ? `channel-${await channelRequestHash(JSON.stringify([req.identity.userDid, req.channel.bindingId, req.requestId, who]))}`
              : mirrorTxnId(req.sessionId, req.requestId, who),
            ...(req.channel
              ? {
                  origin: {
                    provider: req.channel.provider,
                    bindingId: req.channel.bindingId,
                    remoteMessageRef: req.channel.remoteMessageRef,
                    ...(who === 'user' && req.channel.replyTo
                      ? { replyTo: req.channel.replyTo }
                      : {}),
                  },
                }
              : {}),
          };
        },
        label,
        req.client === 'channel' || receipt,
      );
    }

    private roomMirror(): RoomMirror {
      this.mirror ??= new RoomMirror({
        sendText: (send) =>
          send.origin
            ? this.gateway.sendEvent(
                send.roomId,
                'm.room.message',
                JSON.stringify(mirrorEventContent(send)),
                { txnId: send.txnId, priority: 'background' },
              )
            : this.gateway.sendText(send.roomId, send.body, {
                threadId: send.threadId,
                ...(send.formattedBody
                  ? { formattedBody: send.formattedBody }
                  : {}),
                priority: 'background',
                txnId: send.txnId,
              }),
        sendEvent: (roomId, content, txnId) =>
          this.gateway.sendEvent(roomId, 'm.room.message', content, {
            txnId,
            priority: 'background',
          }),
        keepAlive: (work) => this.ctx.waitUntil(work),
        log: (message) => console.log(message),
        warn: (message) => console.warn(message),
      });
      return this.mirror;
    }

    /**
     * The oracle's plugin device (`botCredentials`): what channel files are
     * uploaded and Matrix media downloaded with. One gateway RPC per
     * instance, shared by concurrent callers. A caller the homeserver
     * answered 401 passes the token it used as `rejected`: the cache is
     * dropped only when it still holds that token, and the gateway
     * re-validates its device (or logs it in again) once for everyone.
     */
    private pluginDevice(
      opts: { rejected?: string } = {},
    ): Promise<BotCredentials> {
      if (
        opts.rejected &&
        this.pluginCredentials?.accessToken === opts.rejected
      )
        this.pluginCredentials = null;
      if (this.pluginCredentials)
        return Promise.resolve(this.pluginCredentials);
      this.pluginCredentialsLoad ??= this.gateway
        .botCredentials(opts.rejected ? { rejected: opts.rejected } : {})
        .then((credentials) => {
          this.pluginCredentials = credentials;
          return credentials;
        })
        .finally(() => {
          this.pluginCredentialsLoad = null;
        });
      return this.pluginCredentialsLoad;
    }

    /**
     * The mirror pass has queued the person's text of channel request
     * `req` on the session chain (or found none to queue): release the
     * request's file events waiting for it, or remember it for a turn that
     * has not asked yet. Only requests with files are tracked; entries older
     * than the wait are dropped.
     */
    private noteChannelTextQueued(req: TurnRequest): void {
      if (req.client !== 'channel' || !req.channel?.attachments?.length) return;
      const entry = this.channelTextQueued.get(req.requestId);
      if (entry?.waiter) {
        this.channelTextQueued.delete(req.requestId);
        entry.waiter();
        return;
      }
      const now = Date.now();
      for (const [requestId, noted] of this.channelTextQueued)
        if (!noted.waiter && now - noted.at > CHANNEL_MEDIA_TEXT_WAIT_MS)
          this.channelTextQueued.delete(requestId);
      this.channelTextQueued.set(req.requestId, { at: now });
    }

    /**
     * `queued` resolves once the person's text of `requestId` is queued on
     * the session chain (true), after `CHANNEL_MEDIA_TEXT_WAIT_MS` (false),
     * or with null when `cancel` is called first (nothing left to post).
     */
    private afterChannelText(requestId: string): {
      queued: Promise<boolean | null>;
      cancel: () => void;
    } {
      const noted = this.channelTextQueued.get(requestId);
      if (noted && !noted.waiter) {
        this.channelTextQueued.delete(requestId);
        return { queued: Promise.resolve(true), cancel: () => undefined };
      }
      let settle: (value: boolean | null) => void = () => undefined;
      const queued = new Promise<boolean | null>((resolve) => {
        settle = resolve;
      });
      const finish = (value: boolean | null): void => {
        clearTimeout(timer);
        if (this.channelTextQueued.get(requestId)?.waiter === waiter)
          this.channelTextQueued.delete(requestId);
        settle(value);
      };
      const waiter = (): void => finish(true);
      const timer = setTimeout(() => finish(false), CHANNEL_MEDIA_TEXT_WAIT_MS);
      this.channelTextQueued.set(requestId, { at: Date.now(), waiter });
      return { queued, cancel: () => finish(null) };
    }

    /**
     * Post a channel turn's files as encrypted media events in the session
     * thread (`attachments/room-media.ts`), off the turn's critical path.
     * Returns at once: per file the turn may read directly
     * (`channelFilesToKeep`), a promise of its verified plaintext, resolved
     * as soon as the read passes its check, or null when no copy comes (the
     * pipeline then reads the gateway as before). In the background:
     *
     * - the encryption check and the plugin device, bounded with the uploads'
     *   reads by `CHANNEL_MEDIA_TURN_TIMEOUT_MS` from now and by the run's
     *   signal; on a failure (or a room that is not Megolm-encrypted) one
     *   line is logged and nothing is posted;
     * - the uploads (`startChannelFileUploads`), kept alive by `waitUntil`;
     * - one event per file on the session's mirror chain, queued in message
     *   order right after the person's text (`afterChannelText`) at
     *   background priority, each within `CHANNEL_MEDIA_SEND_TIMEOUT_MS`;
     *   their event ids (with each event's media info) then go to the link
     *   store (`setEventIds`), whose room
     *   copies serve the files once their links expire.
     *
     * A resumed attempt posts nothing: its first attempt did, or lost the
     * uploads with the object, and the person's message is in the
     * checkpoint already.
     */
    private postChannelFilesToThread(
      req: TurnRequest,
      roomId: string,
      runSignal: AbortSignal,
      resumed: boolean,
    ): Map<string, Promise<ThreadFileCopy | null>> {
      const copies = new Map<string, Promise<ThreadFileCopy | null>>();
      const files = channelThreadFiles(req);
      const channel = req.channel;
      // A channel session is always a thread under its marker event.
      if (
        resumed ||
        !files.length ||
        !channel ||
        !req.sessionId.startsWith('$')
      )
        return copies;
      const keep = channelFilesToKeep(files);
      const pending = new Map<
        string,
        (copy: Promise<ThreadFileCopy | null> | null) => void
      >();
      for (const ref of keep)
        copies.set(
          ref,
          new Promise((resolve) => {
            pending.set(ref, resolve);
          }),
        );
      const textOrder = this.afterChannelText(req.requestId);
      const deadline = Date.now() + CHANNEL_MEDIA_TURN_TIMEOUT_MS;

      const started = (async (): Promise<ChannelFileUpload[]> => {
        const setup = boundedSignal(
          runSignal,
          CHANNEL_MEDIA_TURN_TIMEOUT_MS,
          'Preparing the channel file posts',
        );
        try {
          const [encrypted, device] = await untilAborted(
            Promise.all([this.roomIsEncrypted(roomId), this.pluginDevice()]),
            setup.signal,
          );
          if (!encrypted) {
            console.warn(
              `[attachments] channel files of ${req.sessionId} not posted to its thread: the room is not end-to-end encrypted`,
            );
            return [];
          }
          const run = startChannelFileUploads({
            files,
            sessionId: req.sessionId,
            deps: {
              origins: channelGatewayOrigins(this.env.CHANNEL_SERVICE_DID),
              homeserver: {
                baseUrl: device.baseUrl,
                accessToken: device.accessToken,
              },
              keep,
              turnTimeoutMs: Math.max(0, deadline - Date.now()),
              onUnauthorized: (token) => {
                void this.pluginDevice({ rejected: token }).catch(
                  () => undefined,
                );
              },
              log: console,
            },
          });
          this.ctx.waitUntil(run.done);
          for (const upload of run.uploads)
            pending.get(upload.file.ref)?.(upload.copy);
          return run.uploads;
        } catch (error) {
          console.warn(
            `[attachments] channel files of ${req.sessionId} not posted to its thread; the turn reads them from the channel gateway: ${error instanceof Error ? error.message : String(error)}`,
          );
          return [];
        } finally {
          setup.release();
          // A copy not handed over by now never comes (a resolved one stays).
          for (const resolve of pending.values()) resolve(null);
        }
      })();

      const origin = {
        provider: channel.provider,
        bindingId: channel.bindingId,
        remoteMessageRef: channel.remoteMessageRef,
      };
      // Nothing to post: the events need not wait for the text.
      void started.then((uploads) => {
        if (uploads.length === 0) textOrder.cancel();
      });
      const posted = textOrder.queued.then(async (afterText) => {
        if (afterText === null) return;
        if (!afterText)
          console.warn(
            `[attachments] the text of ${req.requestId} was not queued within ${CHANNEL_MEDIA_TEXT_WAIT_MS} ms; its files are queued without it`,
          );
        // Queued synchronously, one after the other: the chain keeps the
        // message order whichever upload ends first.
        // What a later `/channels/media` read needs of each posted event
        // (its mxc, `EncryptedFile` fields, type, name, size), kept with
        // the link row so that read never asks the shared gateway object.
        const postedMedia = new Map<string, EventMediaInfo>();
        const sent = await Promise.all(
          files.map(async (file): Promise<[string, string] | null> => {
            const bound = boundedSignal(
              undefined,
              CHANNEL_MEDIA_SEND_TIMEOUT_MS,
              'Posting the channel file',
            );
            try {
              const eventId = await this.roomMirror().sendMedia(
                req.sessionId,
                async () => {
                  const upload = (await started).find(
                    (entry) => entry.file.ref === file.ref,
                  );
                  // A failed upload is logged by `startChannelFileUploads`.
                  const media = await upload?.uploaded.catch(() => null);
                  if (!media) return null;
                  postedMedia.set(file.ref, roomCopyMediaInfo(media));
                  return {
                    roomId,
                    threadId: req.sessionId,
                    txnId: await channelMediaTxnId({
                      userDid: req.identity.userDid,
                      bindingId: channel.bindingId,
                      requestId: req.requestId,
                      index: file.index,
                    }),
                    origin,
                    media,
                  };
                },
                'channel file',
                bound.signal,
              );
              return eventId ? [file.ref, eventId] : null;
            } catch (error) {
              console.warn(
                `[attachments] channel file ${file.ref} not posted to thread ${req.sessionId}: ${error instanceof Error ? error.message : String(error)}`,
              );
              return null;
            } finally {
              bound.release();
            }
          }),
        );
        const eventIds = new Map(
          sent.filter((entry): entry is [string, string] => entry !== null),
        );
        await this.channelAttachmentLinks?.setEventIds(
          req.sessionId,
          eventIds,
          postedMedia,
        );
      });
      this.ctx.waitUntil(
        posted.catch((error: unknown) => {
          console.warn(
            `[attachments] channel file posts of ${req.sessionId} failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }),
      );
      return copies;
    }

    private async afterTurn(
      sessionId: string,
      messages: BaseMessage[],
      disposition: RequestDisposition = { kind: 'agent' },
      signal?: AbortSignal,
      /** The turn's model-call reporting, for the title's call. */
      reporting?: {
        observe: (call: ModelCallReport) => void;
        calls: TurnModelCalls;
        /** false: no generated title (the turn may not use platform models). */
        title?: boolean;
        /** true: write the next-prompt suggestion (a client with a composer). */
        nextPrompt?: boolean;
      },
    ): Promise<void> {
      const sessions = this.sessions!;
      await sessions.touchSession(sessionId);
      if (disposition.kind === 'agent')
        await this.compareShadowRoute(sessionId);
      const row = await sessions.getSession(sessionId);
      // The title model is the platform adapter, outside the turn's metered
      // model and budget: a supplied-context task's source and result never
      // reach it. A direct read brings its own deterministic title.
      // A generated title is a model call of its own: it runs in the
      // background, so the reply's `done` (and a Matrix answer) never waits
      // for it.
      if (
        row &&
        (!row.title || row.title === UNTITLED_SESSION) &&
        reporting?.title !== false &&
        !(await this.isRestrictedTaskSession(sessionId))
      ) {
        if (disposition.kind === 'direct-read')
          await sessions.setTitle(sessionId, disposition.title, {
            onlyIfUntitled: true,
          });
        else {
          const titled = this.titleSession(
            sessionId,
            messages,
            signal,
            reporting?.observe,
          );
          // The title's call belongs to the turn's usage report.
          reporting?.calls.track(titled);
          this.ctx.waitUntil(titled);
        }
      }
      if (
        row &&
        reporting?.nextPrompt &&
        disposition.kind === 'agent' &&
        this.nextPromptsEnabled() &&
        !sessionId.startsWith(TASK_SESSION_PREFIX)
      ) {
        const suggested = this.suggestFollowUp(sessionId, reporting.observe);
        reporting.calls.track(suggested);
        this.ctx.waitUntil(suggested);
      }
      this.markDirty();
      // Which chunks this turn touched, for the page tier's eviction policy
      // (one row write; a no-op without a tier).
      try {
        this.db?.recordAccess();
      } catch (err) {
        console.warn(
          `[user-do] tier access record failed for ${this.userDid}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    /**
     * Whether a session belongs to a supplied-context task, read from the
     * task row (never from the request). A task session with no scheduler to
     * read the row from is treated as restricted.
     */
    private async isRestrictedTaskSession(sessionId: string): Promise<boolean> {
      if (!sessionId.startsWith(TASK_SESSION_PREFIX)) return false;
      return this.taskScheduler
        ? this.taskScheduler.isRestrictedSession(sessionId)
        : true;
    }

    /**
     * Shadow-mode follow-up: once the turn has ended, compare what the router
     * would have preloaded with what `load_capability` actually added to the
     * thread. Best effort — one checkpoint read, and it never fails the turn.
     * Nothing to compare when the shadow verdict has not landed yet.
     */
    private async compareShadowRoute(sessionId: string): Promise<void> {
      const shadow = this.shadowRoutes.get(sessionId);
      if (!shadow) return;
      this.shadowRoutes.delete(sessionId);
      try {
        const tuple = await this.saver?.getTupleWithoutMessages({
          configurable: { thread_id: sessionId },
        });
        const loadedAfter = new Set(
          priorMetadataState(tuple?.checkpoint.channel_values ?? {})
            .loadedPlugins ?? [],
        );
        const { loadedDuringTurn, agree } = shadowAgreement({
          priorLoaded: shadow.priorLoaded,
          loadedAfter,
          wouldPreload: shadow.wouldPreload,
        });
        console.log(
          `[capability-router-shadow] request=${shadow.requestId} loadedDuringTurn=[${loadedDuringTurn.join(', ')}] agree=${agree}`,
        );
      } catch (err: unknown) {
        console.warn(
          `[capability-router-shadow] request=${shadow.requestId} comparison failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    /**
     * Channel-memory compaction for the gateway's group rooms
     * (`src/matrix/group-chat.ts`): the platform's small model distils a
     * batch of room messages with the Node summarizer's prompt. Needs no
     * user file — only this object's model adapter.
     */
    async summarizeGroupMessages(messages: JsonString): Promise<string | null> {
      const parsed: unknown = JSON.parse(messages);
      if (!Array.isArray(parsed) || parsed.length === 0) return null;
      // Called by the gateway; the model call goes out from a fresh
      // invocation (fresh-invocation.ts).
      const lease = await this.freshInvocations.enter('group summary');
      try {
        // Reported for the person whose object summarizes (the room's
        // latest speaker), under a request id of its own.
        const model = this.outOfTurnLlm(
          this.ambient?.llm ?? this.core.llm,
          'group-summary',
          { client: 'matrix', requestId: crypto.randomUUID(), sessionId: '' },
        ).get('session-title', { temperature: 0.2, maxTokens: 800 });
        return await summarizeObservedMessages(
          model,
          parsed as ObservedMessage[],
          console,
        );
      } finally {
        lease.end();
      }
    }

    /**
     * Title an untitled session from its first exchange, in the background:
     * bounded by `TITLE_TIMEOUT_MS` and by the turn's abort, never throws.
     * The timer is cleared however the call ends.
     */
    private async titleSession(
      sessionId: string,
      messages: BaseMessage[],
      turnSignal: AbortSignal | undefined,
      observe?: (call: ModelCallReport) => void,
    ): Promise<void> {
      const bound = new AbortController();
      const onAbort = (): void => bound.abort(turnSignal?.reason);
      if (turnSignal?.aborted) return;
      turnSignal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(
        () =>
          bound.abort(
            new Error(`session title timed out after ${TITLE_TIMEOUT_MS} ms`),
          ),
        TITLE_TIMEOUT_MS,
      );
      try {
        const title = await this.generateTitle(messages, bound.signal, observe);
        // A session deleted (or reset away) meanwhile is not titled.
        const sessions = this.sessions;
        if (!title || !sessions || bound.signal.aborted) return;
        if (await sessions.setTitle(sessionId, title, { onlyIfUntitled: true }))
          this.markDirty();
      } catch (err) {
        console.warn(
          `[user-do] no title for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        clearTimeout(timer);
        turnSignal?.removeEventListener('abort', onAbort);
      }
    }

    private nextPromptsEnabled(): boolean {
      return this.core.validatedEnv['NEXT_PROMPT_SUGGESTIONS'] === 'on';
    }

    /**
     * Write the suggestion that follows the reply just given, in the
     * background: bounded, never throws. `nextPrompt` waits for it. A newer
     * turn in the session, or its deletion, ends the call (`abandonFollowUp`).
     */
    private suggestFollowUp(
      sessionId: string,
      observe: (call: ModelCallReport) => void,
    ): Promise<void> {
      this.abandonFollowUp(sessionId);
      const abort = new AbortController();
      const isLatest = () => this.nextPromptRuns.get(sessionId)?.run === run;
      const run = (async () => {
        try {
          const thread = await this.visibleThread(sessionId);
          if (!thread || abort.signal.aborted) return;
          const answer = await this.askNextPrompt(
            reportingLlm(
              this.ambient?.llm ?? this.core.llm,
              new ModelCallReporter(observe, console),
              'next-prompt',
            ),
            followUpPrompt(thread.turns),
            abort.signal,
          );
          // A later reply's suggestion replaces this one, whichever is done
          // first; a session deleted (or reset away) meanwhile keeps nothing.
          if (!isLatest() || abort.signal.aborted) return;
          if (
            answer.kind !== 'suggestion' ||
            !(await this.sessions?.getSession(sessionId))
          )
            return;
          await this.nextPrompts?.put(sessionId, {
            replyId: thread.replyId,
            suggestion: answer.text,
          });
          this.markDirty();
        } catch (err) {
          // Abandoned on purpose: nothing went wrong.
          if (abort.signal.aborted) return;
          console.warn(
            `[next-prompt] none for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      })().finally(() => {
        if (isLatest()) this.nextPromptRuns.delete(sessionId);
      });
      this.nextPromptRuns.set(sessionId, { run, abort });
      return run;
    }

    /** End the session's suggestion still being written: its reply is no longer the latest. */
    private abandonFollowUp(sessionId: string): void {
      this.nextPromptRuns.get(sessionId)?.abort.abort();
    }

    /** A message's text as the person sees it, or null for one they do not see. */
    private readonly visibleTurnText = (message: BaseMessage): string | null =>
      !isSummarizationMessage(message) && visibleToUser(message)
        ? visibleText(message)
        : null;

    /** The thread's latest visible turns, when it ends in a reply. */
    private async visibleThread(sessionId: string) {
      return followUpTurns(
        await this.saver!.listRecentThreadMessages(sessionId, NEXT_PROMPT_ROWS),
        this.visibleTurnText,
      );
    }

    /**
     * Whether the reply is still the last thing the person sees in the
     * thread. Only rows written after it are read, so the usual answer (none)
     * decodes no message.
     */
    private async isLatestVisible(
      sessionId: string,
      replyId: string,
    ): Promise<boolean> {
      const saver = this.saver;
      if (!saver) return false;
      const anchor = await saver.findThreadMessageAnchor(sessionId, replyId);
      if (!anchor) return false;
      const newer = await saver.listThreadMessageRows(sessionId, {
        direction: 'newer',
        anchor,
        messageTypes: ['human', 'ai'],
        limit: NEXT_PROMPT_ROWS,
      });
      // A full page is not read further: that much after the reply, seen or
      // not, and its suggestion is not offered.
      return (
        newer.length < NEXT_PROMPT_ROWS &&
        !newer.some(({ message }) => this.visibleTurnText(message)?.trim())
      );
    }

    private async askNextPrompt(
      llm: LlmAdapter,
      prompt: string,
      signal?: AbortSignal,
    ): Promise<NextPromptAnswer> {
      const answer = await invokeBounded(
        llm.get('routing', NEXT_PROMPT_MODEL_PARAMS),
        prompt,
        {
          timeoutMs: NEXT_PROMPT_TIMEOUT_MS,
          label: 'next prompt',
          ...(signal ? { signal } : {}),
        },
      );
      return readNextPrompt(contentToText(answer.content));
    }

    /**
     * `GET /sessions/:id/next-prompt` — the suggestion that follows the
     * session's latest reply, waiting for one still being written. Null when
     * there is none, a newer message has made it stale, or it could not be
     * read (a suggestion is never worth an error). Undefined when the
     * deployment has the feature off.
     */
    async nextPrompt(
      identity: TurnIdentity,
      sessionId: string,
    ): Promise<string | null | undefined> {
      if (!this.nextPromptsEnabled()) return undefined;
      await this.ready(identity);
      try {
        // A reply that completes during the wait starts a run of its own.
        for (
          let writing = this.nextPromptRuns.get(sessionId);
          writing;
          writing = this.nextPromptRuns.get(sessionId)
        )
          await writing.run;
        const stored = await this.nextPrompts?.get(sessionId);
        if (!stored) return null;
        return (await this.isLatestVisible(sessionId, stored.replyId))
          ? stored.suggestion
          : null;
      } catch (err) {
        console.warn(
          `[next-prompt] none read for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return null;
      }
    }

    /**
     * `GET /next-prompt` — the suggestion for a new chat, from the person's
     * memory and their latest chats. Written on demand, outside any turn: the
     * plugins' gate is asked first, and the call is reported to them as the
     * person's own. Null when there is none or it could not be written (a
     * suggestion is never worth an error), undefined when the feature is off.
     */
    async openingNextPrompt(
      identity: TurnIdentity,
      language?: string,
    ): Promise<string | null | undefined> {
      if (!this.nextPromptsEnabled()) return undefined;
      await this.ready(identity);
      try {
        return await this.openingSuggestionFor(identity, language);
      } catch (err) {
        console.warn(
          `[next-prompt] none for a new chat: ${err instanceof Error ? err.message : String(err)}`,
        );
        return null;
      }
    }

    /**
     * The new chat's suggestion for the person's day, language and latest
     * chats: the one kept for exactly these (in storage, then in this
     * instance), else a new one. The kept answer is found with one storage
     * read and one local query. One is written at a time, and none within
     * `NEXT_PROMPT_RETRY_AFTER_MS` of a refusal or failure.
     */
    private async openingSuggestionFor(
      identity: TurnIdentity,
      language: string | undefined,
    ): Promise<string | null> {
      const kept = await this.ctx.storage.get<KeptOpeningPrompt>(
        META_OPENING_NEXT_PROMPT,
      );
      // One attempt: a gateway restart is not waited out for a suggestion.
      const roomId =
        this.mainRoomId ??
        kept?.roomId ??
        (await this.resolveMainRoomId(identity.userDid, { delaysMs: [] }));
      const recentChats = await this.recentChatTitles(roomId);
      const today = formatDateContext(
        identity.timezone,
        new Date().toISOString(),
      );
      const key = JSON.stringify([today, language ?? '', recentChats]);
      if (kept?.key === key) return kept.suggestion;
      if (this.openingSuggestion?.key === key)
        return this.openingSuggestion.suggestion;
      if (this.openingWriting || Date.now() < this.openingRetryAt) return null;
      const suggestion: Promise<string | null> = this.writeOpening(identity, {
        key,
        roomId,
        recentChats,
        today,
        language,
      })
        .catch((err: unknown) => {
          console.warn(
            `[next-prompt] none for a new chat: ${err instanceof Error ? err.message : String(err)}`,
          );
          return undefined;
        })
        .then((written) => {
          this.openingWriting = false;
          if (written !== undefined) return written;
          // Nothing to keep: the next request after the pause asks again.
          this.openingRetryAt = Date.now() + NEXT_PROMPT_RETRY_AFTER_MS;
          if (this.openingSuggestion?.suggestion === suggestion)
            this.openingSuggestion = null;
          return null;
        });
      this.openingWriting = true;
      this.openingSuggestion = { key, suggestion };
      // A client that stops waiting does not lose the answer it paid for.
      this.ctx.waitUntil(suggestion);
      return suggestion;
    }

    /**
     * Ask the gate, gather the memory, then ask the model. Undefined when
     * there is nothing to keep: the gate refused, the answer was unusable,
     * or there was nothing to go on while the memory was unreachable. An
     * answer written with the memory at hand is stored for the next request.
     */
    private async writeOpening(
      identity: TurnIdentity,
      material: {
        key: string;
        roomId: string | null;
        recentChats: Array<{ title: string; lastUpdatedAt: string }>;
        today: string;
        language: string | undefined;
      },
    ): Promise<string | null | undefined> {
      const requestId = crypto.randomUUID();
      const deletions = this.openingDeletions;
      const verdict = await this.gateTurn({
        identity,
        trigger: 'portal',
        client: 'portal',
        requestId,
        hasAttachments: false,
      });
      if (isGateRefusal(verdict) || platformModelsOf(verdict) === 'deny')
        return undefined;
      const memory = await this.openingMemory(identity, material.roomId);
      let written: string | null = null;
      if (memory.text || material.recentChats.length > 0) {
        const answer = await this.askNextPrompt(
          this.outOfTurnLlm(this.ambient?.llm ?? this.core.llm, 'next-prompt', {
            client: 'portal',
            requestId,
            sessionId: '',
          }),
          openingPrompt({
            memory: memory.text,
            recentChats: material.recentChats,
            today: material.today,
            ...(material.language ? { language: material.language } : {}),
          }),
        );
        if (answer.kind === 'unusable') return undefined;
        if (answer.kind === 'suggestion') written = answer.text;
      }
      // Written from a chat (or a database) deleted meanwhile: gone with it.
      if (deletions !== this.openingDeletions) return null;
      if (!memory.settled) return written ?? undefined;
      const keep: KeptOpeningPrompt = {
        key: material.key,
        roomId: material.roomId,
        suggestion: written,
      };
      await this.ctx.storage.put(META_OPENING_NEXT_PROMPT, keep);
      return written;
    }

    /**
     * The person's memory as a turn's prompt would render it; '' where a
     * turn would gather none (switched off, no room, no memory grant) or the
     * engine did not answer in time. `settled` is false in that last case:
     * what is written without it is not kept. Shares the first turn's cache,
     * so the chat that follows starts warm.
     */
    private async openingMemory(
      identity: TurnIdentity,
      roomId: string | null,
    ): Promise<{ text: string; settled: boolean }> {
      const none = { text: '', settled: true };
      const settings = this.userContextSettings();
      const ambient = this.ambient;
      if (!settings || !ambient || !roomId) return none;
      if (
        !ambient.ucan.hasCapability(
          await this.turnDelegation(identity),
          MEMORY_CAPABILITY.resource,
          MEMORY_CAPABILITY.action,
        )
      )
        return none;
      const fetcher = this.userContextFetcherFor(settings);
      const params: UserContextFetchParams = {
        roomId,
        userDid: identity.userDid,
        sessionId: '',
      };
      const pending = fetcher.fetch(params);
      // Joins the gather `fetch` started, as a turn does: one that outlives
      // the cap, or this request, still fills the cache.
      this.ctx.waitUntil(
        fetcher.refresh(params).catch((err: unknown) => {
          console.warn(
            `[user-context] background refresh failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }),
      );
      const outcome = await pending;
      if (outcome.kind === 'cached' || outcome.kind === 'fresh')
        return { text: buildContextBlock(outcome.context), settled: true };
      return {
        text: '',
        settled:
          outcome.kind === 'skipped' && outcome.reason !== 'recently-failed',
      };
    }

    private async recentChatTitles(
      roomId: string | null,
    ): Promise<Array<{ title: string; lastUpdatedAt: string }>> {
      const { sessions } = await this.sessions!.listSessions(
        roomId ?? undefined,
        NEXT_PROMPT_RECENT_CHATS,
        0,
        TASK_SESSION_PREFIX,
      );
      return sessions.flatMap(({ title, lastUpdatedAt }) =>
        title && title !== UNTITLED_SESSION ? [{ title, lastUpdatedAt }] : [],
      );
    }

    private async generateTitle(
      messages: BaseMessage[],
      signal: AbortSignal,
      observe?: (call: ModelCallReport) => void,
    ): Promise<string | null> {
      const human = messages.find((m) => m.type === 'human');
      const ai = [...messages].reverse().find((m) => m.type === 'ai');
      // A delivery notice is the gateway's text, not an exchange to name
      // the session after: it stays untitled until the person's next turn.
      if (!human || isDeliveryNoticeMessage(human)) return null;
      // The ambient adapter honours LLM_PROVIDER; fall back to the core's
      // OpenRouter adapter if boot has not built the ambient bag yet.
      const base = this.ambient?.llm ?? this.core.llm;
      // Reported with the turn that asked for it (purpose `title`).
      const model = (
        observe
          ? reportingLlm(base, new ModelCallReporter(observe, console), 'title')
          : base
      ).get('session-title');
      const prompt =
        'Write a 3–6 word title for this conversation. Reply with the title only, no quotes.\n\n' +
        `User: ${visibleText(human).slice(0, 500)}\n` +
        (ai ? `Assistant: ${contentToText(ai.content).slice(0, 500)}` : '');
      // Raced as well as signalled: a provider that ignores the signal
      // still cannot hold the call past it.
      const aborted = new Promise<never>((_resolve, reject) => {
        const fail = (): void =>
          reject(
            signal.reason instanceof Error
              ? signal.reason
              : new Error('session title aborted'),
          );
        if (signal.aborted) fail();
        else signal.addEventListener('abort', fail, { once: true });
      });
      const res = await Promise.race([
        model.invoke(prompt, { signal }),
        aborted,
      ]);
      const title = contentToText(res.content)
        .trim()
        .replace(/^["']|["']$/g, '')
        .slice(0, 80);
      return title || null;
    }
  };
}

/**
 * Durable KV for the BYO service over this object's storage: device-auth
 * bindings and unpersisted rotated ChatGPT tokens must survive object
 * eviction. TTLs are stored inline and enforced on read.
 */
function createByoStateStore(storage: DurableObjectStorage): ByoStateStore {
  const keyOf = (key: string): string => `byo:${key}`;
  return {
    async get(key) {
      const hit = await storage.get<{ value: string; expiresAt?: number }>(
        keyOf(key),
      );
      if (!hit) return undefined;
      if (hit.expiresAt !== undefined && hit.expiresAt <= Date.now()) {
        await storage.delete(keyOf(key));
        return undefined;
      }
      return hit.value;
    },
    async put(key, value, ttlMs) {
      await storage.put(keyOf(key), {
        value,
        ...(ttlMs !== undefined ? { expiresAt: Date.now() + ttlMs } : {}),
      });
    },
    async delete(key) {
      await storage.delete(keyOf(key));
    },
  };
}

/** Pass LangGraph events through untouched while recording the final message list. */
async function* tapMessages(
  events: AsyncIterable<unknown>,
  capture: BaseMessage[],
): AsyncIterable<unknown> {
  for await (const evt of events) {
    const e = evt as {
      event?: string;
      data?: { output?: { messages?: BaseMessage[] } };
    };
    if (e.event === 'on_chain_end' && Array.isArray(e.data?.output?.messages)) {
      capture.splice(0, capture.length, ...e.data.output.messages);
    }
    yield evt;
  }
}

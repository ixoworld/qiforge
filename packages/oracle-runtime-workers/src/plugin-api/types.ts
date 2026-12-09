import type {
  TopicActionProposal,
  TopicProposalSubject,
} from '@ixo/ixo-transaction/topic-proposals';
import type { TopicCandidate } from '../action-proposals/topic-prepare';
import type {
  ActionProposal,
  ActionProposalSubject,
} from '@ixo/ixo-transaction/action-proposals';
import type { TaskExecutionProfile } from '../core/execution-profile';
import type {
  DecisionDefinition,
  DecisionEvaluateOptions,
  DecisionEvaluation,
} from '@ixo/common/ai/decisions';
import type { z } from 'zod';
import type { CallbackManager } from '@langchain/core/callbacks/manager';
import type { BaseMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { UserPreferences } from '../core/state';
import type { AttachmentViewSurface } from '../attachments/view';
import type {
  ChannelAttachment,
  ChannelEntryPoint,
} from '../channels/contract';
import type { DeliveryConfig } from '../delivery/profile';
import type { RenderCapability } from '../delivery/types';
import type {
  HubOperationStatus,
  HubReviewStatus,
} from '../hub-actions/client';
import type {
  ActionOperationV1,
  ActionReferenceV1,
  ActionOutcomeV1,
  ActionCapabilitiesV1,
  ChainTxGroupAction,
  ChainTxMessage,
} from '@ixo/action-protocol';

/** `Omit` applied to each member of a union (plain `Omit` merges them). */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

/**
 * The owner's own identity in chain-transaction messages, which the host
 * fills and the model never names: the filer's or disputer's `agentDid`
 * (claims, reservations, disputes), an evaluation's `agentDid` and
 * `agentAddress`, a claim permission's `creatorDid`, an entity update's
 * `controllerDid` and a new entity's `ownerDid`: always `did:ixo:<signer>`,
 * or the signer for an address.
 */
export type ChainTxOwnerField =
  | 'agentDid'
  | 'agentAddress'
  | 'creatorDid'
  | 'controllerDid'
  | 'ownerDid';

/** The stake steps: their amount is IXO, written in display units. */
export type ChainTxStakeType =
  | 'cosmos.staking.delegate'
  | 'cosmos.staking.undelegate'
  | 'cosmos.staking.redelegate';

/** A bank step as the model writes it: a display amount of a listed token. */
export type ChainTxBankInput = {
  type: 'cosmos.bank.send';
  toAddress: string;
  /** A plain decimal in the token's display units ("1.5"). */
  amount: string;
  denom?: string;
};

/** A stake step as the model writes it: a display amount of IXO. */
export type ChainTxStakeInput = DistributiveOmit<
  Extract<ChainTxMessage, { type: ChainTxStakeType }>,
  'amountBaseUnits'
> & {
  /** A plain decimal in IXO ("100" or "0.5"). */
  amount: string;
};

/**
 * One action of a new group proposal (`daodao.proposal.create` `actions`)
 * as the model writes it: the protocol's action, with a bank or stake
 * action's amount in display units as at top level. The group's own
 * account is its actor, so none of them names the owner.
 */
export type ChainTxGroupActionInput =
  | ChainTxBankInput
  | ChainTxStakeInput
  | Exclude<
      ChainTxGroupAction,
      { type: 'cosmos.bank.send' | ChainTxStakeType }
    >;

/**
 * A chain-transaction message as the model writes it: the protocol's
 * message without the owner's identity (`ChainTxOwnerField`), which the
 * host fills. A bank step names a display `amount` of a token from the
 * owner's list (`denom`, absent = uixo); a stake step a display `amount` of
 * IXO. The host converts both to the protocol's `amountBaseUnits` (the
 * listed decimals; 6 for IXO), at top level and inside a new group
 * proposal's actions. Every other amount (impact tokens, a collection's
 * payments) is already in the protocol's units.
 */
export type ChainTxMessageInput =
  | ChainTxBankInput
  | ChainTxStakeInput
  | (Omit<
      Extract<ChainTxMessage, { type: 'daodao.proposal.create' }>,
      'actions'
    > & { actions: ChainTxGroupActionInput[] })
  | DistributiveOmit<
      Exclude<
        ChainTxMessage,
        {
          type:
            | 'cosmos.bank.send'
            | ChainTxStakeType
            | 'daodao.proposal.create';
        }
      >,
      ChainTxOwnerField
    >;

/**
 * Route shape returned by `OraclePlugin.getAuthExcludedRoutes()`. Paths are
 * matched against the Hono router's request path (leading slash optional).
 * This file is a verbatim port of `@ixo/oracle-runtime`'s plugin-api types —
 * the plugin contract is identical across the Node and Workers runtimes; only
 * the NestJS-specific `RequestMethod` type was replaced.
 */
export interface AuthExcludedRoute {
  /** Path under the plugin's controller, e.g. `weather/now`. Leading slash optional. */
  path: string;
  /** HTTP method (`GET`, `POST`, ...). Defaults to all methods when omitted. */
  method?:
    | 'GET'
    | 'POST'
    | 'PUT'
    | 'PATCH'
    | 'DELETE'
    | 'OPTIONS'
    | 'HEAD'
    | 'ALL';
}

/** Merged Zod-validated env vars (core schema + every loaded plugin's `configSchema`). */
export type MergedConfig = Record<string, unknown>;

/** Plugin-scoped logger. */
export interface Logger {
  log(message: unknown, ...optional: unknown[]): void;
  error(message: unknown, ...optional: unknown[]): void;
  warn(message: unknown, ...optional: unknown[]): void;
  debug?(message: unknown, ...optional: unknown[]): void;
  verbose?(message: unknown, ...optional: unknown[]): void;
  /**
   * Returns a new logger that auto-prefixes records with the given context.
   * Optional — when absent, the same logger is returned unchanged.
   */
  child?(bindings: Record<string, unknown>): Logger;
}

/** LLM role tag used by `ctx.llm.get(role)`. Aligned with current `ModelRole`. */
export type ModelRole = 'main' | 'subagent' | 'utility' | (string & {});

/** Optional fields forwarded to ChatOpenAI when materialising an LLM. */
export type ChatOpenAIFields = Record<string, unknown>;

/**
 * Options of one UCAN mint (`ctx.ucan.createInvocationFromDelegation`,
 * `ctx.ucan.mintSelfSignedInvocation`). `maxTtlSeconds` bounds the
 * invocation's lifetime. `facts` are put on the invocation before the nonce
 * fact every invocation carries: a service that binds a token to one request
 * reads them (`{ method, path }`, a body hash). Each fact is a plain JSON
 * object.
 */
export interface UcanMintOptions {
  maxTtlSeconds?: number;
  facts?: readonly Record<string, unknown>[];
}

/**
 * A call a plugin route forwards into the owner's user object
 * (`OraclePlugin.handleOwnerCallback`): `key` names what it answers (a
 * credential check's id), `body` is the request body as received.
 */
export interface OwnerCallback {
  key: string;
  body: string;
}

/**
 * What a plugin's owner callback runs with, inside the owner's object: the
 * owner, their own kv rows, the validated config and a logger. No turn, no
 * model, no delegation: the caller is not the owner.
 */
export interface OwnerCallbackContext {
  ownerDid: string;
  kv: UserKvSurface;
  config: MergedConfig;
  logger: Logger;
}

/** The HTTP answer the route sends for an owner callback. */
export interface OwnerCallbackResult {
  status: 200 | 400 | 404 | 410 | 503;
  body?: Record<string, string>;
}

/** UCAN delegation envelope. */
export interface UcanDelegation {
  readonly raw: string;
  readonly issuer?: string;
  readonly audience?: string;
  readonly capabilities?: ReadonlyArray<{ resource: string; action: string }>;
  /**
   * When the delegation stops granting anything (Unix seconds; the earliest
   * expiry across its proof chain). Capability checks compare it with the
   * clock at every check, so a delegation that lapses mid-turn grants
   * nothing from then on.
   */
  readonly expiration?: number;
}

/**
 * The billing delegation of ONE Portal turn: the `x-ucan-billing-delegation`
 * header of the request that started it. The shell accepted it only when it
 * was issued by the authenticated person (the request's invocation signer),
 * addressed to this oracle, signed, with an expiry on every UCAN of its
 * chain and at least 30 minutes of life left when the turn started; any
 * other value refused the request (`400 billing_delegation_invalid`). Its
 * revocation is not checked. The runtime does not read its facts or
 * capabilities: it validates and forwards.
 *
 * It belongs to the turn only. It is never the person's stored delegation
 * (`ucanDelegation` is unchanged by it), it survives a restart of the turn
 * (it is stored with the run and dropped when the run ends), and hooks not
 * fired for that turn (wakes, model calls outside a turn, Matrix, channel
 * and task turns, other turns of the same person) never see it.
 */
export interface BillingDelegation {
  /** The token exactly as received (base64 CAR, as `x-ucan-delegation`). */
  raw: string;
  /** The delegation's issuer: always the authenticated person's DID. */
  issuer: string;
  /** The delegation's audience: always this oracle's DID. */
  audience: string;
  /** Effective expiry (Unix seconds; the earliest across its proof chain). */
  expiration?: number;
  /**
   * The top-level delegation's facts, as JSON values (empty when it has
   * none). A fact value that is not JSON (bytes, a CID) arrives in its JSON
   * form; `raw` is the authority.
   */
  facts: ReadonlyArray<Record<string, unknown>>;
}

/** Per-room secret index. */
export type SecretIndex = Record<
  string,
  { readonly key: string; readonly version?: number }
>;

/** Snapshot of a Matrix room's state events. */
export interface RoomStateSnapshot {
  readonly roomId: string;
  readonly state: ReadonlyArray<unknown>;
}

/** A single Matrix room event. */
export interface MatrixEvent {
  readonly eventId: string;
  readonly type: string;
  readonly content: unknown;
  readonly senderId?: string;
  readonly originServerTs?: number;
}

export interface MatrixRoomInfo {
  isDirect: boolean;
  memberCount: number;
  joinedMemberIds: string[];
  /**
   * Whether the deployment runs the group-chat lane in group rooms
   * (`MATRIX_GROUP_ROOMS=gate` on the gateway). False by default: the bot
   * then never speaks in a group room and the channel-memory tools are not
   * offered.
   */
  groupLane: boolean;
}

/** One compacted batch of a group room's messages (the Node `ChannelMemoryChunk`). */
export interface ChannelMemoryChunk {
  id: string;
  roomId: string;
  summary: string;
  fromEventId: string;
  toEventId: string;
  fromTimestamp: number;
  toTimestamp: number;
  messageCount: number;
  participants: string[];
  threadIds: string[];
  tier: number;
  createdAt: number;
}

export interface PinnedRoomFact {
  id: string;
  roomId: string;
  fact: string;
  pinnedByDid: string;
  sourceEventId?: string;
  createdAt: number;
}

export interface ChannelRoomMember {
  matrixUserId: string;
  displayName: string;
  did?: string;
}

export interface ChannelMemoryRecall {
  chunks: ChannelMemoryChunk[];
  pinnedFacts: PinnedRoomFact[];
  members: ChannelRoomMember[];
}

/** Memory-enriched user context (mirrors `state.userContext`). */
export type UserContextData = Record<string, unknown>;

/** Read-only view over the LangGraph annotation state. */
export interface ReadonlyState {
  readonly messages: readonly BaseMessage[];
  readonly userContext?: UserContextData;
  readonly loadedPlugins?: ReadonlySet<string>;
  readonly [key: string]: unknown;
}

/**
 * Read accessors registered by other plugins via `getSharedState()`.
 * Forks can extend this via declaration merging (e.g. `userProfile`).
 */
export interface SharedAccessors {
  readonly [key: string]: unknown;
}

/** Which commerce persona a Matrix turn runs as. */
export type CommerceMode = 'support' | 'work';

/** Lifecycle of a thread-scoped work engagement. */
export type CommerceEngagementStatus = 'active' | 'delivered' | 'closed';

/**
 * A thread-scoped work engagement: one per Matrix thread, keyed by the thread
 * root event id (= session id). Stored in the room's state by the
 * oracle-payments plugin; surfaced read-only on `ctx.commerce.engagement`.
 */
export interface CommerceEngagement {
  status: CommerceEngagementStatus;
  serviceId: string;
  serviceName: string;
  priceUsd: number;
  collectionId: string;
  adminAddress: string;
  /**
   * DID of the user this job belongs to. The chain accepts one active claim
   * intent per (agent, user claim collection), so "is there live work?" is a
   * question about a USER, not a room — this is what lets the same engagement
   * be found again from another room or another thread. Optional because
   * engagements written before it existed are still readable.
   */
  userDid?: string;
  /** ISO timestamp of engagement start. */
  startedAt: string;
  /**
   * ISO timestamp of a user cancellation (`cancel_work`). Stamped when the
   * cancellation is requested, before its release claim reaches the chain — an
   * engagement that still reads `active` while carrying this timestamp is one
   * whose release failed and needs another `cancel_work`.
   */
  cancelledAt?: string;
  /** Free-text reason the user gave `cancel_work`, when any. */
  cancelReason?: string;
  /**
   * Escrow intent locked on-chain at engagement start. `expiresAt` is the
   * derived deadline (start + the grant's `intentDurationNs`) after which the
   * reserved amount auto-releases. Expiry is the passive cleanup; the active
   * one is a claim — submitting any claim against the intent (a delivery, or
   * the release claim `cancel_work` files) settles it immediately.
   */
  intent?: { txHash: string; submittedAt: string; expiresAt?: string };
  /** Work claim recorded by `deliver_work` (set by a later lane). */
  claim?: { cid: string; txHash?: string; submittedAt: string };
  /**
   * The evaluation outcome already reported to the user in chat, stamped by
   * the claim-status watcher. Its `status` is the raw on-chain
   * `EvaluationStatus`, so a re-evaluation (a flagged claim later resolved)
   * posts a second card while an unchanged status never re-posts.
   */
  paymentOutcome?: {
    status: number;
    outcome: CommercePaymentOutcome;
    reportedAt: string;
  };
}

/**
 * How a submitted claim was settled, as rendered on the `payment_update` card.
 * `under_review` is the chain's non-terminal FLAGGED status; `rejected` covers
 * both a rejected and an invalidated claim — either way the escrow goes back.
 */
export type CommercePaymentOutcome =
  | 'approved'
  | 'rejected'
  | 'under_review'
  | 'disputed';

/**
 * Why a work-classified turn did not start an engagement. The first four are
 * contract-gate failures (the user needs to contract or fix their contract);
 * the last four are different in kind — the contract is fine, but the user
 * already has a job running (`engagement_in_progress`), their account holds too
 * few credits to reserve the payment (`insufficient_funds`, which they fix by
 * topping up and nothing else), the on-chain payment reservation failed for
 * some other reason (`intent_failed`), or the contract could not be checked at
 * all (`contract_check_failed`, which is NOT evidence of an absent contract and
 * must never be reported as one).
 */
export type CommerceGateFailureReason =
  | 'not_contracted'
  | 'quota_exhausted'
  | 'max_amount_too_low'
  | 'service_not_contracted'
  | 'engagement_in_progress'
  | 'contract_check_failed'
  | 'insufficient_funds'
  | 'intent_failed';

/**
 * The job already running when a new one is refused with
 * `engagement_in_progress`. The chain accepts one active claim intent per
 * (agent, user claim collection), so a user can have exactly one paid job with
 * an oracle at a time — a second reservation could never be locked.
 */
export interface CommerceInProgressEngagement {
  serviceId: string;
  serviceName: string;
  /**
   * Thread root event id the running job lives in — the only thread its
   * `cancel_work` can be called from.
   */
  threadId: string;
  /**
   * The user already cancelled this job but its on-chain release did not land,
   * so the reservation is still held. Retrying `cancel_work` in that thread
   * completes the release; nothing else frees it before expiry.
   */
  releaseFailed?: boolean;
}

/** Gate-failure context attached when a work request lacked a usable contract. */
export interface CommerceGateFailure {
  reason: CommerceGateFailureReason;
  serviceId: string;
  /** Display name of the requested service, when the agent card provides one. */
  serviceName?: string;
  /**
   * What actually went wrong, in plain words — the chain's rejection text, the
   * engine's status, the numbers that did not add up. The reason alone is a
   * code; this is what lets the agent tell the user something true instead of
   * "it failed". Absent only when the reason already is the whole story.
   */
  detail?: string;
  /** The blocking job — present only for `engagement_in_progress`. */
  inProgress?: CommerceInProgressEngagement;
}

/**
 * Per-turn commerce routing outcome, produced by the Matrix message router
 * and threaded into `RuntimeContext.commerce`. Absent entirely on HTTP turns
 * and on Matrix turns where the commerce router is inert (no oracle-payments
 * plugin registered).
 */
export interface CommerceContext {
  mode: CommerceMode;
  /** The user's active engagement — present in work mode. */
  engagement?: CommerceEngagement;
  /**
   * Room the active engagement's durable record lives in. Usually the room the
   * turn arrived in, but NOT when the user continued live work from somewhere
   * else — the engagement record stays where it started, so everything that
   * settles it (`deliver_work`, `cancel_work`) must address it here rather
   * than at `ctx.session.roomId`.
   */
  engagementRoomId?: string;
  /** Thread root the active engagement's record is keyed by. Same rule. */
  engagementThreadId?: string;
  /** Present when the user asked for work but the contract gate failed. */
  gate?: CommerceGateFailure;
}

/**
 * How a plugin narrows ONE turn (`OraclePlugin.getTurnScope`). The commerce
 * front desk uses it: in support mode only its own and the memory plugin's
 * tools stay bound, so free support can never do the paid work.
 */
export interface TurnScope {
  /** Exposed to tool handlers as `ctx.commerce` for this turn. */
  commerce?: CommerceContext;
  /**
   * When set, only tools and sub-agents contributed by these plugins are
   * bound this turn, and the meta-tools (`load_capability`, …) are not.
   * Several scopes intersect.
   */
  allowPlugins?: readonly string[];
  /** Appended to the system prompt for this turn. */
  promptOverlay?: string;
}

export type ToolCallEventPayload = Record<string, unknown>;
export type ActionCallEventPayload = Record<string, unknown>;
export type RenderComponentEventPayload = Record<string, unknown>;
export type ReasoningEventPayload = Record<string, unknown>;
export type BrowserToolCallEventPayload = Record<string, unknown>;
export type RouterEventPayload = Record<string, unknown>;
export type MessageCacheInvalidationPayload = Record<string, unknown>;

import type { AgentMiddleware } from 'langchain';
export type { AgentMiddleware };

/**
 * The agent's structured interface to a plugin. Drives Tier-1 prompt
 * composition and powers `list_capabilities` discovery.
 */
export interface PluginManifest {
  /** Human-readable name. */
  title: string;

  /** One-line description shown in the Tier-1 prompt for `always` plugins. */
  summary: string;

  /** Triggers — when the agent should consider this plugin. */
  whenToUse: string[];

  /** Anti-patterns — when the agent should NOT use this plugin. */
  whenNotToUse?: string[];

  /** Few-shot examples teaching the agent how to invoke the plugin. */
  examples?: ManifestExample[];

  /** Categorization for grouping and filtering. */
  tags?: string[];
  category?:
    | 'data'
    | 'communication'
    | 'automation'
    | 'memory'
    | 'integration'
    | 'ui'
    | 'auth'
    | 'observability'
    | 'core';

  /**
   * Discovery and loading mode:
   *  - `always`    — tools bound to agent at boot; listed in Tier-1 prompt.
   *  - `on-demand` — tools NOT bound; named in the prompt's on-demand
   *                  catalogue; agent calls `load_capability(name)` to load.
   *  - `silent`    — invisible to agent; runs as middleware-only.
   *
   * Default: `on-demand`.
   */
  visibility?: 'always' | 'on-demand' | 'silent';

  /**
   * A few words (at most 60 characters) on what `load_capability` adds: the
   * line the system prompt's on-demand catalogue shows for this plugin, so
   * the model can pick it without a `list_capabilities` round trip. Falls
   * back to a clipped `summary`.
   */
  brief?: string;

  /**
   * Tools this plugin keeps out of the model's tool list until
   * `load_capability` names the plugin, while its other tools (and, for an
   * `always` plugin, its Tier-1 entry) stay in place. Names are matched at
   * request time, so MCP-sourced tools can be listed. A tool's own
   * `visibility` wins over this list. A host keeps every tool bound with
   * `manifestOverrides: { name: { onDemandTools: [] } }`.
   */
  onDemandTools?: readonly string[];
  /**
   * `false` keeps the plugin away from the capability router: it stays in the
   * catalogue and `load_capability` loads it, but no message preloads it. For
   * a plugin whose name attracts messages its gated tools do not serve, or
   * one the host loads itself when it applies.
   */
  routable?: boolean;

  /** Stability hint surfaced to the agent (`experimental` → warning footnote). */
  stability?: 'stable' | 'beta' | 'experimental';

  /**
   * UCAN capabilities the user's delegation to this oracle must grant before
   * the plugin may be used by that user (`ctx.ucan.hasCapability` semantics:
   * the action may be `*`). While one is missing, `load_capability` refuses
   * the plugin and names what is missing, `list_capabilities` marks it
   * unavailable, and its tools are neither shown to nor run by the model —
   * whatever its visibility. Omitted: no requirement.
   */
  requires?: ReadonlyArray<{ resource: string; action: string }>;
}

export interface ManifestExample {
  /** Representative user message. */
  user: string;
  /** Optional reasoning. */
  thought?: string;
  /** Tool the agent should call. */
  tool: string;
  /** Tool args. */
  args?: Record<string, unknown>;
}

/**
 * Author-provided prompt customization. Every field is optional — when absent
 * the runtime falls back to its built-in defaults. Authored once, baked into
 * the system prompt at build time.
 */
export interface OraclePromptConfig {
  /**
   * Full replacement of the identity preamble. When set, used verbatim as the
   * opening paragraph. When unset, the composer generates one from
   * `name`/`org`/`description`.
   */
  opening?: string;

  /**
   * Appended to the runtime's operating-principles section. Use for tone,
   * voice, formality, or oracle-specific behavioral hints.
   */
  communicationStyle?: string;

  /**
   * Author-written elevator pitch for what this oracle does. Rendered above
   * the plugin-derived capability list — additive, not a replacement.
   */
  capabilities?: string;

  /**
   * Free-form standing guidance injected verbatim into the system prompt under
   * a dedicated `## Custom Instructions` section. Use for house style, domain
   * rules, guardrails, or anything that doesn't fit `communicationStyle` (tone)
   * or `capabilities` (the elevator pitch). The runtime renders the section
   * only when there is content; it also routes operating guides contributed by
   * loaded on-demand capabilities (e.g. the Flow Builder guide) through the
   * same section, appended after the author's text.
   */
  customInstructions?: string;
}

/**
 * Developer-facing oracle config. Passed inline to `createOracleApp`. The
 * runtime fills in `entityDid` from the `ORACLE_ENTITY_DID` env var and
 * combines this with bundled defaults to build the internal `OracleIdentity`.
 */
export interface OracleConfig {
  /** Oracle display name. Required. */
  name: string;
  /** Sponsoring organization. Optional — composer falls back gracefully. */
  org?: string;
  /** One-line description of what this oracle is for. */
  description?: string;
  /** Optional prompt customization (opening, communicationStyle, capabilities). */
  prompt?: OraclePromptConfig;
  /**
   * Chat delivery (WhatsApp through IXO Channels, Matrix rooms): replies
   * arrive as short messages with long content moved to artefacts. Matrix
   * rooms use it only with `matrixChat: true` (or `MATRIX_CHAT_DELIVERY=true`,
   * which wins when set); otherwise a room reply stays one message.
   */
  delivery?: DeliveryConfig;
}

/**
 * Identity of the oracle running this plugin. Built by the runtime from
 * `OracleConfig` + `ORACLE_ENTITY_DID` env var. Plugins read it via
 * `PluginContext.identity` / `RuntimeContext` and should treat it as
 * read-only.
 */
export interface OracleIdentity {
  name: string;
  org: string;
  description: string;
  entityDid: string;
  /** Author-provided prompt customization. Undefined when not configured. */
  prompt?: OraclePromptConfig;
}

/**
 * Passed to plugin methods called at request build time
 * (`getTools`, `getSubAgents`, `getMiddlewares`). Lives once per request build.
 *
 * Holds no user, no session, no live socket, no request data.
 */
export interface PluginContext<TConfig = MergedConfig> {
  /** Merged Zod-validated env vars (core + all loaded plugins' configSchemas). */
  config: TConfig;

  /** Identity of this oracle. */
  identity: OracleIdentity;

  /** Set of plugin names currently loaded — drives soft-dep branching. */
  availablePlugins: ReadonlySet<string>;

  /** Plugin-scoped logger (auto-prefixed with the plugin's name). */
  logger: Logger;
}

/**
 * Passed to tool handlers, sub-agent handlers, and to plugin middlewares' hook
 * functions. Built fresh per graph invocation.
 */
/**
 * Options of a room post made through `RuntimeContext.matrix`. A plugin
 * that retries a post after a lost response should pin `txnId` (one id for
 * the whole retry loop, see `retryTxnId`): the homeserver deduplicates sends
 * by transaction id per device, so the retried post lands once. Printable
 * ASCII without `/`, at most 255 characters.
 */
export interface MatrixPostOpts {
  txnId?: string;
}

/**
 * `ctx.session.hostApp`: the app whose own chat panel sent this message,
 * from request `metadata.hostApp`. `asks`: Qi's panel inside asks.world.
 */
export type HostApp = 'asks';

/** `ctx.session.surface`: the delivery surface of the turn. */
export type SessionSurface =
  | { kind: 'stream' }
  | {
      kind: 'chat';
      surface: string;
      label: string;
      /**
       * What the channel gateway can show beyond text on this turn (reply
       * buttons, lists, link buttons, cards). Absent: text only. Build
       * rich parts against it with `linkButtonPart` / `choicesPart` /
       * `cardsPart` and return them with `withRichParts`.
       */
      render?: RenderCapability;
    };

/** What `ctx.hubActions.status` reads. */
export interface HubActionStatusRead {
  /** False when this owner object holds no action with this id (Auth Hub was not asked). */
  held: boolean;
  /**
   * Auth Hub's review status (`prepared`, `authorized`, `declined`,
   * `expired`, …) and operation status, each one the protocol lists or
   * `unknown` for anything else Auth Hub answered; null when not held.
   * With no outcome yet they tell an action still waiting from one whose
   * review lapsed.
   */
  reviewStatus: HubReviewStatus | null;
  operationStatus: HubOperationStatus | null;
  /** The latest authenticated outcome; null when there is none (yet). */
  outcome: ActionOutcomeV1 | null;
  /** For a bank-send receipt, the owner-facing line. */
  summary: string | null;
}

export interface RuntimeContext<TConfig = MergedConfig> {
  /** Authenticated user identity (validated by core auth middleware). */
  user: {
    did: string;
    /** e.g. `@did-ixo-ixo1abc:ixo.world`. */
    matrixUserId: string;
    ucanDelegation: UcanDelegation;
    /**
     * The billing delegation the Portal sent with the request that started
     * this turn (`x-ucan-billing-delegation`), on every hook fired for that
     * turn; undefined on any other turn or outside a turn
     * (`BillingDelegation`).
     */
    billingDelegation?: BillingDelegation;
    timezone?: string;
    currentTime?: string;
  };

  /** Session info from `SessionsService`. */
  session: {
    /** = `thread_id`; thread root `eventId`. */
    id: string;
    client: 'portal' | 'matrix' | 'slack' | 'channel';
    wsId?: string;
    requestId: string;
    runId?: string;
    /** Authenticated channel identity captured by the runtime for this turn. */
    channel?: {
      provider: string;
      bindingId: string;
      bindingRevision: number;
      /**
       * Files the person sent with this turn's message (a WhatsApp photo,
       * video, document or audio file), as the channel gateway serves them:
       * a capability `url` plus the `sha256` of its bytes. Absent when the
       * message carried none. The model also sees them through the
       * attachment pipeline; this is the raw list for tools that keep them.
       */
      attachments?: readonly ChannelAttachment[];
      /**
       * When the person sent this turn's message according to the provider
       * (WhatsApp's own timestamp), in epoch ms; whole seconds under both
       * WhatsApp transports. Absent when the gateway sent none (it sends it
       * only to a runtime that lists `provider_sent_at`), on an event or
       * notice turn, or when the value was implausible. The same value is on
       * the turn's human message as `additional_kwargs.channel_provider_sent_at`
       * (`CHANNEL_PROVIDER_SENT_AT_KWARG`), so history readers see it for
       * earlier messages too.
       */
      providerSentAt?: number;
      /**
       * How the person reached this chat, when the provider says so: the
       * Meta Click-to-WhatsApp ad they tapped (Meta's `referral`), checked
       * against `ChannelEntryPoint`. Absent when no ad came with this turn,
       * when the gateway sent none (it sends it only to a runtime that lists
       * `entry_point`), and on an event or notice turn.
       *
       * The gateway sends an ad once. It may hold an ad tapped before the
       * person linked (up to 7 days) and attach it to the connect turn or
       * the first later message, so `entryPoint.sentAt` is when the message
       * that carried the ad was sent, not necessarily this turn's: use
       * `entryPoint.sentAt`, never `providerSentAt`, as the ad's time.
       *
       * It reaches plugin code only on turns where the agent is built (and
       * at request admission, `RequestAdmissionContext.session.channel`): a
       * routing clarification, or a run cancelled or refused before the
       * build, never shows it to a plugin, and the ad is not sent again.
       * Request-time hooks run again on each attempt of a run (a resumed
       * attempt reads the same value), so recording it must be idempotent,
       * for example keyed on `sourceId`.
       *
       * Stored with the run: in the user's own working database, which is
       * exported to the user's owner store like all conversation data. It
       * never goes into the oracle room mirror, but it does leave the
       * runtime process that way.
       *
       * UNTRUSTED: `headline`, `body`, `welcomeMessageText` and the links
       * were written by the advertiser or Meta. Treat them as display data;
       * never give them to the model as instructions (the runtime puts none
       * of it on the model's input, the message's `additional_kwargs` or
       * the oracle room). Invisible format characters (zero-width
       * characters, tag characters) can pass validation. `ctwaClid` is
       * Meta's click id for the tap: do not log it, nor any other value
       * here.
       */
      entryPoint?: Readonly<ChannelEntryPoint>;
    };
    roomId?: string;
    /**
     * Where the reply lands. `stream` is the Portal; `chat` is a chat app
     * (WhatsApp through IXO Channels, a Matrix room) where the reply arrives
     * as short messages. Tools can keep their output compact on `chat`.
     */
    surface?: SessionSurface;
    /**
     * The app this message was sent from, when its own chat panel says so.
     * It holds for this message only: the same conversation may go on in the
     * Portal or in WhatsApp. The client sets it, so it may change what a
     * reply says and never what it may do.
     */
    hostApp?: HostApp;
  };

  /** Read-only view over the graph state's history. */
  history: {
    messages: readonly BaseMessage[];
    recent: (n: number) => BaseMessage[];
    /** Memory enrichment from existing `state.userContext`. */
    userContext: UserContextData;
    /** Typed view over `Annotation.Root`. */
    state: ReadonlyState;
  };

  /** Same merged Zod-validated env. */
  config: TConfig;

  /** Set of plugin names currently loaded (boot-fixed). */
  availablePlugins: ReadonlySet<string>;

  /** Plugins the agent has loaded for THIS thread via `load_capability`. */
  loadedPlugins: ReadonlySet<string>;

  /** Per-room secrets (JWE-encrypted, 24h cache; today's `SecretsService`). */
  secrets: {
    getIndex: () => Promise<SecretIndex>;
    getValues: (keys: string[]) => Promise<Record<string, string>>;
    /**
     * Values of every secret `getIndex` lists, read with one lookup of the
     * room's secret index — use it instead of `getIndex` followed by
     * `getValues` of every key. `{}` without a room.
     */
    getAll: () => Promise<Record<string, string>>;
  };

  /**
   * Short-TTL keyed value store for content the LLM should never relay
   * verbatim (UCAN invocation CARs, JWTs, signed envelopes, etc.). A
   * producing tool stores the value and returns a short hex blobId; a
   * consuming tool looks the value up server-side and forwards it on. Blobs
   * are namespaced by issuing user DID — cross-user reads always miss.
   */
  blobStore: {
    /** Store a value and return a fresh `blob_<16 hex>` id. TTL clamped to
     * the service's `MAX_TTL_SECONDS` (24h); defaults to `DEFAULT_TTL_SECONDS`
     * (1h) when omitted. Pass `userDid` from a trusted source — never from
     * LLM-supplied arguments. */
    put: (params: {
      userDid: string;
      name: string;
      value: string;
      ttlSeconds?: number;
    }) => Promise<string>;
    /** Retrieve a blob by id, scoped to the requesting user. Returns `null`
     * if the blob doesn't exist, has expired, or belongs to a different user. */
    get: (params: {
      userDid: string;
      blobId: string;
    }) => Promise<{ name: string; value: string } | null>;
    /** Lightweight format check (`blob_<16 hex>`). Use in tool input handlers
     * to reject malformed IDs before paying for a cache lookup. */
    isValidBlobId: (value: unknown) => value is string;
  };

  /** Matrix client, scoped operations only. */
  matrix: {
    postToRoom: (
      roomId: string,
      content: unknown,
      opts?: MatrixPostOpts,
    ) => Promise<string>;
    /**
     * Post a timeline event with a caller-chosen event type (e.g. the
     * `ixo.oracle.*` protocol events). `postToRoom` is the `m.room.message`
     * shorthand; this is the general form. Returns the new event id.
     */
    postEvent: (
      roomId: string,
      eventType: string,
      content: object,
      opts?: MatrixPostOpts,
    ) => Promise<string>;
    getRoomState: (roomId: string) => Promise<RoomStateSnapshot>;
    getEventById: (roomId: string, eventId: string) => Promise<MatrixEvent>;
    /**
     * Whether a room is a direct room or a group room — the Node
     * `MatrixManager.getRoomInfo` (`is_direct` on the create event, else
     * ≤ 2 joined members), cached by the gateway. Absent on hosts without a
     * Matrix gateway.
     */
    roomInfo?: (roomId: string) => Promise<MatrixRoomInfo>;
    /**
     * A group room's channel memory (the `matrix-group-chats` plugin's
     * tools read and write it): compacted summary chunks, pinned facts and
     * the member roster, kept by the gateway per room. Absent on hosts
     * without a Matrix gateway.
     */
    channelMemory?: {
      recall: (roomId: string, limit?: number) => Promise<ChannelMemoryRecall>;
      search: (
        roomId: string,
        query: string,
        limit?: number,
      ) => Promise<ChannelMemoryChunk[]>;
      pin: (args: {
        roomId: string;
        fact: string;
        pinnedByDid: string;
        sourceEventId?: string;
      }) => Promise<PinnedRoomFact>;
      unpin: (roomId: string, factId: string) => Promise<boolean>;
    };
    /**
     * Credentials of the oracle's own crypto-less device for plugins that run
     * their own Matrix client (editor, flows). Minted and kept by the gateway.
     * A caller whose request the homeserver answered 401 passes the token it
     * used as `rejected`: the host then re-validates the device (or logs it
     * in again) and answers with fresh credentials, so one retry can succeed.
     */
    botCredentials: (opts?: { rejected?: string }) => Promise<{
      baseUrl: string;
      userId: string;
      accessToken: string;
      deviceId: string;
    }>;
  };

  /** UCAN authorization helpers. */
  ucan: {
    requireCapability: (resource: string, action: string) => void;
    hasCapability: (resource: string, action: string) => boolean;
    mintInvocation: (
      target: { did: string; capability: string },
      opts?: { skipCache?: boolean; can?: string },
    ) => Promise<string>;
    /**
     * Resolve a downstream service URL to its did:web identifier. Returns
     * `null` when the document is missing or has no `id` — used by plugins
     * minting service-targeted UCAN invocations.
     */
    resolveServiceDid: (serviceUrl: string) => Promise<string | null>;
    /**
     * `true` once the oracle has loaded its Ed25519 signing mnemonic. Plugins
     * gate registration of mint-capable tools on this — without a key, minting
     * is a no-op and the tool should surface an error rather than pretend.
     */
    hasSigningKey: () => boolean;
    /**
     * Mint a UCAN invocation from a directly-supplied delegation CAR (rather
     * than a per-user cached one), targeted at a specific service route. For
     * callers that already hold the delegation and need a fresh single-use
     * invocation.
     */
    createInvocationFromDelegation: (
      delegationCar: string,
      serviceUrl: string,
      capability: { can: string; with: string; nb?: Record<string, unknown> },
      options?: UcanMintOptions,
    ) => Promise<{ invocation: string } | { error: string }>;
    /**
     * Mint a SELF-SIGNED invocation — issued by this oracle with NO proof
     * chain — for calling a downstream service AS THE ORACLE ITSELF (not on a
     * user's behalf). The audience is the service's DID when `serviceUrl` is
     * a DID, else the `id` of its `/.well-known/did.json`. Returns
     * `{ invocation }` on success or `{ error }` with a surfaced-verbatim
     * reason (signing key missing, did:web unreachable, etc.).
     */
    mintSelfSignedInvocation: (
      serviceUrl: string,
      capability: { can: string; with: string },
      options?: UcanMintOptions,
    ) => Promise<{ invocation: string } | { error: string }>;
    /**
     * Sign an OpenID4VP request object (a compact JWS, `typ`
     * `oauth-authz-req+jwt`) with the oracle's own Ed25519 key, for a plugin
     * that acts as a verifier: `{ jws }` or `{ error }`.
     *
     * Trust boundary: this is the only non-UCAN signature a plugin can get
     * from the oracle's key. The runtime builds the protected header itself
     * (`{ alg: 'EdDSA', typ, kid }`), refuses any other `typ`, a `kid` that is
     * not a DID URL of the oracle's DID and a payload that is not a JSON
     * object, so the signed bytes always begin with that header and can never
     * be a UCAN delegation or invocation in the oracle's name. There is no
     * raw signer on this surface. Absent on hosts without the signer.
     */
    signJws?: (input: {
      typ: 'oauth-authz-req+jwt';
      kid: string;
      payload: Record<string, unknown>;
    }) => Promise<{ jws: string } | { error: string }>;
    /**
     * The raw 32-byte Ed25519 public key the oracle signs with, or null
     * without a signing key (public; to find its verification method id).
     */
    oraclePublicKey?: () => Promise<Uint8Array | null>;
    /**
     * Fetch, from the UCAN Store Worker, a delegation the user deposited for
     * this oracle over `opts.resource`. Selects the newest active delegation
     * whose capability covers `opts.requiredAbility`. Returns `{ token, with }`
     * on success or `{ error }` — `'no-delegation'` when none satisfies the
     * request, `'store-error'` (with `detail`) for auth / network / store
     * failures.
     */
    getServiceDelegation: (
      userDid: string,
      opts: { storeUrl: string; resource: string; requiredAbility: string },
    ) => Promise<
      | { token: string; with: string }
      | { error: 'no-delegation' | 'store-error'; detail?: string }
    >;
  };

  /**
   * Bounded semantic decisions. A decision only returns structured judgment;
   * policy, authority checks, and side effects remain outside this primitive.
   */
  actionProposals?: {
    create(subject: ActionProposalSubject): Promise<ActionProposal>;
    prepareTopic?(input: {
      candidate: TopicCandidate;
      origin: TopicProposalSubject['origin'];
      evidenceRefs: string[];
    }): Promise<TopicActionProposal>;
  };

  /** Host-owned action coordinator. It accepts only runtime-derived channel context. */
  hubActions?: {
    /**
     * The Hub's capabilities for this oracle account (cached 60 s).
     * `turn`: a read on a turn's critical path (a tool list): a short
     * timeout, no new read within 30 s of a failed one, and the last
     * capabilities read while reads fail.
     */
    capabilities(opts?: { turn?: boolean }): Promise<ActionCapabilitiesV1>;
    options(input: {
      ownerDid: string;
      provider: string;
      bindingId: string;
      bindingRevision: number;
    }): Promise<import('@ixo/action-protocol').HubActionOptionsV3>;
    /**
     * One chain transaction (`ixo.chain.tx.v1`) of 1–8 messages: the host
     * adds the chain id and network (the account's), the signer (the
     * owner's address) and the owner's identity (`ChainTxOwnerField`:
     * `did:ixo:<signer>`, an evaluation's `agentAddress` = the signer) and
     * prepares it like any operation (no fee: the Hub simulates gas and
     * sets it). A bank step's display `amount` is converted to base units
     * from the owner's token list (one options read per call, only when
     * there is a bank or stake step), refused for a token not listed, more
     * digits than its decimals, zero or more than the listed balance. A
     * stake step's IXO `amount` is converted with 6 decimals; what a stake
     * takes from the wallet counts against the listed IXO balance with the
     * IXO bank steps, when the list has IXO. A new group proposal's bank and
     * stake actions are converted the same way but never checked against
     * the owner's balance: the group's own account pays them when the group
     * carries the proposal out.
     */
    chainTransaction(input: {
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
    }): Promise<ActionReferenceV1>;
    request(input: {
      ownerDid: string;
      sessionId: string;
      runId: string;
      requestId: string;
      provider: string;
      bindingId: string;
      bindingRevision: number;
      requestKey: string;
      operation: ActionOperationV1;
    }): Promise<ActionReferenceV1>;
    /**
     * A fresh, authenticated read of one of this owner's actions: Auth
     * Hub's review and operation status, the latest outcome (null: none
     * yet) and, for a transfer, its owner-facing line. An action this
     * owner object never prepared is `held: false` and Auth Hub is not
     * asked. `timeoutMs` bounds the Hub read (default 10 s). Rejects with
     * `HubActionRefused` (with `httpStatus`) when Auth Hub refuses the read,
     * for example when it must be updated first.
     */
    status(
      ownerDid: string,
      actionId: string,
      opts?: { timeoutMs?: number },
    ): Promise<HubActionStatusRead>;
  };

  decisions: {
    evaluate<TSchema extends z.ZodType>(
      definition: DecisionDefinition<TSchema>,
      input: z.input<TSchema>,
      options?: DecisionEvaluateOptions,
    ): Promise<DecisionEvaluation>;
    evaluateByName(
      name: string,
      input: unknown,
      options?: DecisionEvaluateOptions,
    ): Promise<DecisionEvaluation>;
  };

  /** LLM provider. */
  llm: {
    get: (role: ModelRole, params?: ChatOpenAIFields) => BaseChatModel;
  };

  /** Typed event emitter (today's `@ixo/oracles-events` 7 event types). */
  emit: {
    toolCall: (payload: ToolCallEventPayload) => void;
    actionCall: (payload: ActionCallEventPayload) => void;
    renderComponent: (payload: RenderComponentEventPayload) => void;
    reasoning: (payload: ReasoningEventPayload) => void;
    browserToolCall: (payload: BrowserToolCallEventPayload) => void;
    router: (payload: RouterEventPayload) => void;
    messageCacheInvalidation: (
      payload: MessageCacheInvalidationPayload,
    ) => void;
  };

  /** Plugin-scoped logger. */
  logger: Logger;

  /**
   * Host task scheduler for this user, when the runtime provides one (the
   * Workers runtime does; absent elsewhere). Used by the tasks plugin.
   */
  tasks?: OracleTasksSurface;

  /**
   * Host store for the user's per-room behavioural preferences (tone,
   * language, names). Present when the host persists room state; the
   * `set_user_preferences` tool writes through it and the turn preparer
   * hydrates `state.userPreferences` from it before the agent is built.
   */
  preferences?: UserPreferencesSurface;

  /**
   * Host key-value rows in the user's OWN database, for plugin state that
   * must outlive the in-memory plugin instance (on Workers the user's object
   * is evicted when idle and restored from the owner copy; rows written here
   * travel with that copy). Present when the host persists per-user state
   * (the Workers runtime does); absent elsewhere.
   */
  kv?: UserKvSurface;

  /**
   * The oracle's own secp256k1 chain account: signs and broadcasts IXO
   * transactions as the oracle (the AuthZ grantee its claims, intents and
   * other chain writes go out as). Present when the host has the oracle's
   * secp mnemonic and a sequence keeper (the Workers runtime does, with
   * `ORACLE_SECP_MNEMONIC` + the `SEQUENCE_MANAGER` binding); absent
   * otherwise — a plugin that needs it degrades with a clear error.
   */
  chain?: ChainSigningSurface;

  /**
   * Host bridge to the user's browser over the realtime (socket.io) channel:
   * browser tools declared by the client (`state.browserTools`) and AG-UI
   * actions (`state.agActions`) are invoked through it and awaited until the
   * browser answers. Present when the runtime terminates client sockets
   * (the Workers runtime does); absent on hosts without a realtime channel.
   */
  frontend?: FrontendCallSurface;

  /**
   * Host access to the session's attachments for the `view_attachment`
   * tool: present on hosts that offload old inline payloads (the Workers
   * runtime), absent elsewhere.
   */
  attachments?: AttachmentViewSurface;
  /**
   * Register a cleanup that runs when THIS turn ends — completed, failed or
   * aborted. For anything a tool keeps open across calls within a turn (an
   * MCP client session, a pooled connection): close it here rather than on
   * an idle timer. On Workers a pending timer keeps the user's Durable
   * Object resident (and billed) and blocks WebSocket hibernation, whereas a
   * turn-end close costs nothing.
   */
  onTurnEnd?: (dispose: () => void | Promise<void>) => void;

  /**
   * Keep un-awaited work alive past the end of the request that started it
   * (a best-effort room post retried across a gateway restart). On Workers
   * this is the Durable Object's `waitUntil`; absent on hosts where pending
   * promises run to completion on their own.
   */
  background?: (work: Promise<unknown>) => void;

  /**
   * Ask the host to wake the person's object no earlier than about `at`
   * (epoch ms) and call every plugin's `onWake` then, without a request
   * from the person (a retry of work they left pending). Several requests
   * keep the earliest; a wake fires once, so `onWake` asks again for the
   * next one. A wake does not keep an idle working copy alive: once the
   * object is evicted for idleness (days without a request) the pending
   * wake is dropped, and the plugin's next hook for the person (their next
   * turn) is where pending work resumes. Present only on hosts that run
   * `onWake` (the Workers runtime) and when a plugin defines it.
   */
  requestWake?: (at: number) => Promise<void>;

  /** Propagates from the HTTP request / graph invocation. */
  abortSignal: AbortSignal;

  /**
   * This tool call's tracing callbacks, for a model or agent the handler
   * invokes itself: pass them on (`model.invoke(input, { signal:
   * ctx.abortSignal, callbacks: ctx.callbacks })`) and its runs nest under
   * this tool call in the turn's traces (IXO Traces, LangSmith). Only the
   * runtime's tracers and meter, never the turn's event stream: the nested
   * run's tokens never reach the person's reply. Absent outside a tool call.
   */
  callbacks?: CallbackManager;

  /**
   * Commerce routing outcome for this Matrix turn (support vs work persona,
   * active engagement, gate failure, cancellation). Absent on HTTP turns and
   * whenever the commerce router is inert.
   */
  commerce?: CommerceContext;

  /** Read accessors for state owned by other plugins. */
  shared: SharedAccessors;

  /**
   * Identifier of the inbound tool call that triggered this handler, when
   * available. Undefined for direct/test invocations. Used by tools that
   * return a LangGraph `Command` and need to append a matching `ToolMessage`
   * to the state update.
   */
  toolCallId?: string;

  /**
   * Record that THIS tool call has left the object: the executor that runs
   * it outside the runtime received it (for a frontend tool, a browser
   * socket). Present when the host keeps write-ahead marks for the turn's
   * tool calls (durable runs on Workers) and the call has an id. A call
   * restarted before this was recorded is known not to have run and is
   * issued again on resume; after it, a write's outcome is unknown. A tool
   * that may wait before sending (a parked frontend call) passes it as
   * `FrontendCallParams.onDispatched`.
   */
  markDispatched?: () => void;
}

/** Lifecycle of a scheduled task. */
export type OracleTaskStatus =
  | 'active'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed';

/** How a task run is triggered. */
export type OracleTaskSchedule =
  | { kind: 'cron'; cron: string; timezone?: string }
  | { kind: 'once'; at: string }
  | { kind: 'interval'; everySeconds: number };

/** Stored task record (persisted in the user's own database → owner file). */
export interface OracleTaskRecord {
  executionProfile?: TaskExecutionProfile;
  id: string;
  title: string;
  /** Markdown intent body — what the agent should do each run. */
  intent: string;
  schedule: OracleTaskSchedule;
  status: OracleTaskStatus;
  /** `before-action` pauses each run for user approval; `never` runs freely. */
  approval: 'never' | 'before-action';
  createdAt: string;
  updatedAt: string;
  nextRunAt?: string;
  lastRunAt?: string;
  lastResult?: { ok: boolean; summary: string; at: string };
  consecutiveFailures: number;
  /**
   * Dedicated `[Task] <title>` room this task delivers into. Absent → the
   * user's main oracle room (the Node runtime's `delivery.roomId: 'main'`).
   */
  deliveryRoomId?: string;
}

export interface OracleTaskInput {
  /** Host-only closed execution profile; never exposed by model task tools. */
  executionProfile?: TaskExecutionProfile;
  title: string;
  intent: string;
  schedule: OracleTaskSchedule;
  approval?: 'never' | 'before-action';
  /**
   * Whether the task gets its own `[Task] <title>` room. `auto` (default)
   * applies the Node heuristic: sub-daily cron, long intent, or a
   * monitor/watch/track intent; `before-action` tasks always get one.
   */
  dedicatedRoom?: 'auto' | 'yes' | 'no';
}

/**
 * Bridge to the user's browser over the realtime channel. Each call is one
 * invocation with its own id, sent (`browser_tool_call` / `action_call`) to
 * ONE authenticated socket of `sessionId` that can run it; only that socket's
 * answer settles it. With no such socket the call is parked: it waits,
 * unsent, for one to join the session (the turn's abort and the park
 * deadline end the wait, rejecting the call as never sent). It resolves with
 * the browser's answer and rejects on the browser's `error` or an AG-UI
 * `success: false`. When the answer of a sent call cannot arrive — the
 * deadline passed or the socket went — it resolves with
 * `FRONTEND_OUTCOME_UNKNOWN` (`@ixo/common/ai/frontend-bridge`): the browser
 * may have performed the action, and it is never sent again.
 */
export interface FrontendCallSurface {
  callBrowserTool(params: FrontendCallParams): Promise<unknown>;
  callAgAction(params: FrontendCallParams): Promise<unknown>;
  /**
   * Whether at least one authenticated realtime client is attached to the
   * session, background executors included (see `canDispatch`).
   */
  hasClient(sessionId: string): boolean;
  /**
   * Whether a call of `kind` to `toolName` would be sent right now rather
   * than parked: an authenticated socket of the session can run it (any
   * foreground socket; a background executor only for a browser tool it
   * declared). A caller that must not park — wallet signing refuses at once
   * — checks this first.
   */
  canDispatch(
    sessionId: string,
    kind: 'browser' | 'agui',
    toolName: string,
  ): boolean;
  /** The session's oldest parked call (waiting unsent for a browser), if any. */
  parkedFor(sessionId: string): FrontendWaitingFor | null;
}

/** A frontend call waiting, unsent, for a browser of its session to join. */
export interface FrontendWaitingFor {
  kind: 'browser' | 'agui';
  toolName: string;
  /** When the call was parked (ISO 8601). */
  since: string;
}

export interface FrontendCallParams {
  sessionId: string;
  /** The caller's id; the invocation id the browser sees is `<toolCallId>:<uuid>`. */
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  /** Default 15 s (browser tools) / 10 s (AG-UI actions), as on Node. */
  timeoutMs?: number;
  /** Receives the invocation id once the call is registered (for diagnostics). */
  onInvocation?: (invocationId: string) => void;
  /**
   * The turn's abort signal (`ctx.abortSignal`). Aborted before the call is
   * sent, it rejects as not sent; after, it resolves with
   * `FRONTEND_OUTCOME_UNKNOWN` at once — the browser may already have run it.
   */
  signal?: AbortSignal;
  /**
   * Called once, when the call is sent to a socket (at once, or later when
   * a parked call is dispatched); never for a call that ends unsent. A tool
   * passes `ctx.markDispatched` here.
   */
  onDispatched?: () => void;
}

/**
 * Per-user task scheduling surface, implemented by the host runtime (on
 * Workers: a Durable-Object-alarm scheduler whose records live inside the
 * user's own SQLite file). Optional — absent when the host has no scheduler.
 */
export interface OracleTasksSurface {
  preview(
    input: OracleTaskInput,
  ): Promise<{ ok: boolean; nextRuns: string[]; problems: string[] }>;
  create(input: OracleTaskInput): Promise<OracleTaskRecord>;
  list(): Promise<OracleTaskRecord[]>;
  get(id: string): Promise<OracleTaskRecord | null>;
  update(
    id: string,
    patch: Partial<OracleTaskInput>,
  ): Promise<OracleTaskRecord>;
  pause(id: string): Promise<OracleTaskRecord>;
  resume(id: string): Promise<OracleTaskRecord>;
  cancel(id: string): Promise<OracleTaskRecord>;
  /** Resolve a pending before-action approval for the given run. */
  resolveApproval(
    taskId: string,
    decision: 'approve' | 'reject',
    note?: string,
  ): Promise<{ resolved: boolean }>;
}

export type ToolPlane = 'orchestration' | 'admin';

export interface PluginTool {
  name: string;
  description: string;
  schema: z.ZodType;
  handler: (args: unknown, ctx: RuntimeContext) => Promise<unknown>;
  /** Override visibility — by default inherits from the plugin's `manifest.visibility`. */
  visibility?: 'always' | 'on-demand' | 'silent';
  /**
   * Privilege plane. `orchestration` is the default. An `admin` tool exists
   * for a turn only when the user's delegation to the oracle grants
   * `adminToolCapability(pluginName, name)`: otherwise it is never bound or
   * listed, and the capability is checked again right before the handler.
   * That grant is the user's consent, not operator authority — a user can
   * issue it for themselves.
   */
  plane?: ToolPlane;
  /**
   * Whether calling the tool changes anything outside the conversation.
   * `'read'` tools may be executed again when a turn is resumed after a
   * runtime reset; a `'write'` (the default for undeclared tools) call that
   * was cut off mid-execution is never repeated — the model is told its
   * outcome is unknown. See `core/middlewares/tool-marks.ts`.
   */
  effect?: 'read' | 'write';
  /**
   * `true` when calling the tool again with the same arguments is a new,
   * intended action rather than a repeat — a step in the user's browser
   * such as scrolling or paging. Within one turn the repetition guard lets
   * such a tool run up to its read limit (5 identical calls) instead of once;
   * `effect` still governs retries, write claims and resume.
   */
  repeatable?: boolean;
  /**
   * `'frontend'`: the tool acts in the user's browser through the frontend
   * bridge (`ctx.frontend`). It is scheduled in the session's own
   * `frontend` lane, one call at a time per session, never in the user-wide
   * read/write lanes, so a call parked while the chat has no tab holds no
   * server slot another chat needs. The identical-write ledger still
   * applies when its `effect` is `write` (its fingerprint then includes the
   * session). Omitted: a server-side tool, scheduled by its effect.
   */
  surface?: 'frontend';
  /**
   * Billing gate. `'contracted'` marks a tool that performs paid contracted
   * work: the runtime binds it only while the turn runs inside an active work
   * engagement (`ctx.commerce.mode === 'work'`) and hides it from the model
   * otherwise — a hard code gate on top of the prompt overlay.
   */
  billing?: 'contracted';
}

export interface PluginSubAgent {
  /** Tool name the agent will see (e.g. `call_memory_agent`). */
  name: string;
  description: string;
  systemPrompt: string | ((ctx: PluginContext) => string);
  tools: PluginTool[] | ((ctx: PluginContext) => PluginTool[]);
  /** LLM role; default `subagent`. */
  model?: ModelRole;
  /** Sub-agent-scoped middleware (e.g. summarization for long conversations). */
  middlewares?: AgentMiddleware[];
  /**
   * Forward this sub-agent's internal tool calls + results into the parent
   * graph's message history so the UI renders them in the main chat.
   *
   *   - `true` → forward ALL of this sub-agent's own tools
   *   - `false` / omitted → forward nothing
   *   - `string[]` → forward only the listed tool names
   *
   * Runtime-injected passthrough tools (e.g. memory CRUD) are never
   * forwarded — they're already on the main agent.
   *
   * Forwarded messages are for the chat: they stay in the thread (the UI
   * and the transcript show them) but are left out of the parent's model
   * requests. The parent model reads the sub-agent's final reply as the
   * call's result (its last tool result when that reply is empty), so the
   * sub-agent's reply must say what it did. Forward the calls the user
   * should see (a write, its receipt), not large reads.
   */
  forwardTools?: boolean | string[];
  /** Called after sub-agent completes; can emit follow-up events. */
  onComplete?: (result: string, ctx: RuntimeContext) => Promise<void>;
  /**
   * Added to the error the model reads when the sub-agent could not run, so a
   * capability that is not loaded can still be the way forward.
   */
  failureHint?: string;
}

/**
 * Per-room user preferences as the host stores them — the same record the
 * Node runtime's `UserPreferencesService` keeps in the room's
 * `ixo.room.state`/`user_prefs` event. `set` merges: only the provided
 * fields change, and the host stamps `updatedAt`.
 */
export interface UserPreferencesSurface {
  get(roomId: string): Promise<UserPreferences | undefined>;
  set(
    roomId: string,
    partial: Partial<UserPreferences>,
  ): Promise<UserPreferences>;
}

/**
 * Bounds applied by a write to {@link UserKvSurface}. Both are optional; an
 * entry written without `idleTtlMs` never expires, and a write without
 * `maxEntries` evicts nothing. They come on top of the store's hard caps
 * (see {@link UserKvSurface}), which no option lifts.
 */
export interface UserKvWriteOptions {
  /**
   * Idle lifetime: the entry expires once this long passes without a read or
   * a write of it. Every hit slides the deadline.
   */
  idleTtlMs?: number;
  /**
   * After the write, drop the namespace's expired entries, then the least
   * recently used ones until at most this many remain. At most
   * `USER_KV_MAX_ENTRIES_PER_NAMESPACE` (10,000); a larger value is rejected
   * with a `RangeError`, not clamped.
   */
  maxEntries?: number;
}

/**
 * Key-value rows in the user's own database, grouped by namespace (a plugin
 * uses its own name as the prefix, e.g. `pod-creator/blueprints`). Namespaces
 * are a naming convention, not isolation: every plugin of the oracle sees the
 * same surface and can read or write any namespace. Plugins are trusted code
 * the operator chose to load; do not rely on namespaces to keep a plugin out
 * of another's rows. Values are
 * JSON: what goes in is serialised, what comes out is the parsed copy, so a
 * caller never shares an object with the store. Reads and writes mark an
 * entry most recently used and slide its idle deadline (LRU + idle TTL, the
 * semantics of an in-memory bounded map, but durable).
 *
 * The rows share the user's file with their checkpoints, sessions and
 * transcript, so the store enforces hard caps no plugin can opt out of:
 *
 * - one value: `USER_KV_MAX_VALUE_BYTES` (256 KiB) of UTF-8 JSON;
 * - one namespace: `USER_KV_MAX_ENTRIES_PER_NAMESPACE` (10,000) entries;
 * - all namespaces together: `USER_KV_MAX_TOTAL_ENTRIES` (50,000) entries
 *   and `USER_KV_MAX_TOTAL_BYTES` (32 MiB), counting the UTF-8 bytes of
 *   namespace, key and value JSON of every row.
 *
 * A `set` / `update` that would break one rejects with `UserKvLimitError`
 * (`limit`, `max`, `actual`, `namespace`): nothing is written and nothing
 * is evicted to make room — the previous value, if any, stays. Expired
 * entries of every namespace are swept before a write is refused, and
 * replacing an entry counts only the difference in size. Keep plugin state
 * bounded with `idleTtlMs` / `maxEntries` rather than relying on the caps.
 */
/** One protobuf-encoded message to sign (cosmjs `EncodeObject`). */
export interface ChainMessage {
  typeUrl: string;
  value: unknown;
}

/** What a broadcast returned. `code` 0 is success; anything else failed in the block. */
export interface ChainBroadcastResult {
  code: number;
  transactionHash: string;
  rawLog?: string;
  gasUsed: bigint;
}

/** `ctx.chain` — see {@link RuntimeContext.chain}. */
export interface ChainSigningSurface {
  /** The oracle account's `ixo1…` address. */
  address(): Promise<string>;
  /** Sign with the oracle account, fee "auto", and broadcast. */
  signAndBroadcast(
    messages: readonly ChainMessage[],
    memo: string,
  ): Promise<ChainBroadcastResult>;
}

export interface UserKvSurface {
  /** The stored value, or `undefined` when absent or expired. */
  get(namespace: string, key: string): Promise<unknown>;
  /**
   * Store a JSON-serialisable value. Rejects with `UserKvLimitError` when
   * the write would break a hard cap.
   */
  set(
    namespace: string,
    key: string,
    value: unknown,
    options?: UserKvWriteOptions,
  ): Promise<void>;
  /**
   * Atomic read-modify-write: `fn` receives the current value (`undefined`
   * when absent or expired) and returns the new one; returning `undefined`
   * deletes the entry. No other write to the store interleaves. `fn` must be
   * synchronous and free of side effects — the host may run it again when a
   * storage read has to be retried. Resolves with the value written; rejects
   * with `UserKvLimitError` (the entry left as it was) when the new value
   * would break a hard cap. Deleting is never refused.
   */
  update(
    namespace: string,
    key: string,
    fn: (current: unknown) => unknown,
    options?: UserKvWriteOptions,
  ): Promise<unknown>;
  delete(namespace: string, key: string): Promise<void>;
}

import {
  capabilityRouterEnvShape,
  decisionProviderEnvShape,
} from '@ixo/common/ai/decisions';
import { z } from 'zod';
import { channelRoutingEnvShape } from '../channels/routing';
import type { OraclePlugin } from '../plugin-api/oracle-plugin';
import type { Logger } from '../plugin-api/types';
import { NOOP_LOGGER } from './utils';
import { FEEDBACK_ENV_PREFIX } from '../feedback/contract';
import {
  isSecureUrl,
  MAX_ARTIFACT_SWEEP_INTERVAL_HOURS,
  MAX_ARTIFACT_TTL_DAYS,
} from '../artifacts/config';
import {
  USER_CONTEXT_BLOCKING_CAP_MS_DEFAULT,
  USER_CONTEXT_CACHE_TTL_MS_DEFAULT,
} from '../memory/user-context-fetcher';
import { CHANNEL_HISTORY_INDEX_DEBOUNCE_MS_DEFAULT } from '../memory/session-history-indexer';

/**
 * Tier-0 (core) environment for the Workers runtime. Mirrors
 * `OracleWorkerEnv` in `src/do/contracts.ts`: every key here is a Worker
 * secret or var. Plugin-owned keys are NOT declared here — each plugin's
 * `configSchema` is folded onto this base by {@link composeEnvSchema}.
 *
 * Deliberately absent versus the Node runtime's base schema: `NODE_ENV`,
 * `PORT`, `SQLITE_DATABASE_PATH`, `MATRIX_STORE_PATH`, `SECP_MNEMONIC`,
 * `RPC_URL`, `OPENAI_API_KEY`, `SESSION_TITLE_MODEL`, `ORACLE_SECRETS`,
 * `LIVE_AGENT_AUTH_API_KEY` — filesystem/process concerns that do not exist
 * on Workers or features this runtime does not carry. Optional features
 * (Nebius, LangSmith, BYO credentials, the account-room secrets key) are
 * read straight from `OracleWorkerEnv` by the code that owns them.
 *
 * Unknown keys are stripped by Zod, so the Durable Object namespaces and any
 * other non-string bindings on the Worker `env` object never reach plugins
 * through `ctx.config`.
 */
/**
 * Three times the Node runtime's hard-coded `recursionLimit: 200`. A tool-call
 * round trip costs about 6 steps with the bundled middlewares, so 600 is
 * roughly 100 chained tool calls — room for long research turns without an
 * env override.
 */
export const TURN_RECURSION_LIMIT_DEFAULT = 600;

/**
 * Liveness budgets of one model call (`src/llm/stream-liveness.ts`). The
 * headers budget is the wait for response headers. The idle budgets are the
 * longest silence between body bytes (and before the first one): OpenRouter
 * sends keep-alive comments while the upstream model works, so the platform
 * lane can be strict; a direct provider (BYO) may stay silent while a model
 * reasons, so its lane gets the Codex CLI's 300 s. Retries re-issue a call
 * that stalled before its first body byte (at most 5), clamped per lane so
 * `(retries + 1) × (headers + idle)` fits `TURN_TIMEOUT_MS`: with the
 * defaults the platform lane keeps one retry (420 s worst case) and BYO
 * lanes get none (one attempt, 420 s worst case). There is no cap on a
 * call's total duration. See docs/configuration.md.
 */
export const LLM_HEADERS_TIMEOUT_MS_DEFAULT = 120_000;
export const LLM_STREAM_IDLE_TIMEOUT_MS_DEFAULT = 90_000;
export const LLM_BYO_STREAM_IDLE_TIMEOUT_MS_DEFAULT = 300_000;
export const LLM_STREAM_RETRIES_DEFAULT = 1;
export const LLM_STREAM_RETRIES_MAX = 5;
/**
 * Most tokens one platform model call may generate, reasoning included
 * (`LLM_MAX_OUTPUT_TOKENS`; 0 = the model's own limit). Without a cap a call
 * that loops runs to the model's limit: 65,536 tokens for
 * `openai/gpt-5.6-luna`, a whole turn's budget and about 8 cents. The longest
 * normal call in two lab runs (706 calls) was 1,201 tokens.
 */
export const LLM_MAX_OUTPUT_TOKENS_DEFAULT = 16_384;
/** The turn's wall-clock deadline when `TURN_TIMEOUT_MS` is unset. */
export const TURN_TIMEOUT_MS_DEFAULT = 600_000;
/** How long a frontend call waits unsent for a browser when `FRONTEND_PARK_TIMEOUT_MS` is unset. */
export const FRONTEND_PARK_TIMEOUT_MS_DEFAULT = 300_000;
/** The longest delay `setTimeout` honours (2^31 − 1 ms); a larger one fires at once. */
export const MAX_TIMER_MS = 2_147_483_647;

/** An https URL, or http on localhost / 127.0.0.1 (local harness). */
const secureUrlSchema = z.string().refine((raw) => isSecureUrl(raw), {
  message: 'must be an https URL (http only on localhost)',
});

/**
 * An https base URL for a chain RPC or REST gateway (a path such as `/rpc/`
 * or `/rest` is fine): no credentials, query or fragment, which the
 * verifier would refuse at the first lookup otherwise. The ixo-chain
 * plugin's `CHAIN_REST_URL` uses the same rule.
 */
export const rpcOriginSchema = z.string().refine(
  (raw) => {
    try {
      const url = new URL(raw);
      return (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      );
    } catch {
      return false;
    }
  },
  { message: 'must be an https URL without credentials, query or fragment' },
);
/** The Portal origin action links point at: https, host only. */
const portalOriginSchema = z.string().refine(
  (raw) => {
    try {
      const url = new URL(raw);
      return (
        url.protocol === 'https:' &&
        url.pathname === '/' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      );
    } catch {
      return false;
    }
  },
  { message: 'must be an https origin with no path, query or fragment' },
);

export const baseEnvSchema = z.object({
  // --- action proposals (src/action-proposals, docs/action-proposals.md) ---
  ACTION_PROPOSALS_RPC_TESTNET: rpcOriginSchema.optional(),
  ACTION_PROPOSALS_RPC_DEVNET: rpcOriginSchema.optional(),
  ACTION_PROPOSALS_RPC_MAINNET: rpcOriginSchema.optional(),
  ACTION_PROPOSALS_ENABLED: z.enum(['true', 'false']).default('false'),
  ACTION_TOPIC_PROPOSALS_ENABLED: z.enum(['true', 'false']).default('false'),
  ACTION_PROPOSALS_PORTAL_ORIGIN: portalOriginSchema.optional(),
  // --- identity -----------------------------------------------------------
  ORACLE_NAME: z.string().min(1),
  /** UCAN audience — the DID users address invocations/delegations to. */
  ORACLE_DID: z.string().min(1),
  /**
   * On-chain entity DID surfaced to the agent as `identity.entityDid`. Falls
   * back to `ORACLE_DID` when unset (see `createRuntimeCore`) for rooms and
   * feedback. The memory plugin redeclares it as required
   * (`did:ixo:entity:<32 hex>`): the Memory Engine keys every space by it and
   * never receives the fallback.
   */
  ORACLE_ENTITY_DID: z.string().min(1).optional(),
  NETWORK: z.enum(['mainnet', 'testnet', 'devnet']).default('mainnet'),

  // --- auth ---------------------------------------------------------------
  /** Blocksync GraphQL endpoint used to resolve `did:ixo` verification keys. */
  BLOCKSYNC_GRAPHQL_URL: z.string().min(1),
  /**
   * Max lifetime (seconds) the oracle accepts for a user *auth* invocation.
   * Bounds the replay window server-side regardless of the TTL the client
   * declares. Default 15 minutes.
   */
  UCAN_AUTH_MAX_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  /**
   * `true` lets a bare `x-ucan-delegation` (no invocation) authenticate a
   * request — the legacy fallback, for clients that do not send a UCAN
   * invocation yet. Off by default: a delegation travels on as proof in
   * downstream invocations, so it must not also be a login credential.
   */
  UCAN_ALLOW_BARE_DELEGATION_AUTH: z.enum(['true', 'false']).optional(),

  // --- matrix -------------------------------------------------------------
  MATRIX_BASE_URL: z.string().min(1),
  MATRIX_ORACLE_ADMIN_USER_ID: z.string().min(1),
  /**
   * The bot account's password. The gateway logs its own device in with it,
   * keeps that device's token in its storage and re-logs in if the token is
   * ever rejected; plugins that need their own client (editor, flows) get a
   * second dedicated device from the gateway. No access token is ever
   * configured: a token is a device, and a device shared with any other
   * client splits its encryption state.
   */
  MATRIX_ORACLE_ADMIN_PASSWORD: z.string().min(1),
  /** SSSS recovery passphrase — lets a fresh device restore room keys. */
  MATRIX_RECOVERY_PHRASE: z.string().min(1).optional(),
  /** Matrix server name used when composing per-user room aliases. */
  MATRIX_HOMESERVER_NAME: z.string().min(1).optional(),

  // --- storage ------------------------------------------------------------
  /** Where the user-owned SQLite file lives; unset = the IXO VFS, `matrix` = legacy room media (local harness). */
  OWNER_STORE: z.enum(['matrix', 'vfs']).optional(),
  /** IXO VFS worker base URL when `OWNER_STORE=vfs` (defaults per NETWORK). */
  VFS_BASE_URL: z.string().url().optional(),
  /** UCAN store worker base URL (defaults per NETWORK). */
  UCAN_STORE_URL: z.string().url().optional(),

  /**
   * R2 page tier knobs (the bucket itself is a binding, `TIER_BUCKET`, not
   * a var). Hot-set target in bytes (or `16m`), periods of inactivity before
   * a chunk is evicted, and the period length in ms (a day; tests shorten it).
   */
  TIER_HOT_BUDGET_BYTES: z.string().min(1).optional(),
  TIER_EVICT_AFTER_PERIODS: z.coerce.number().int().min(1).optional(),
  TIER_PERIOD_MS: z.coerce.number().int().min(1000).optional(),

  // --- llm ----------------------------------------------------------------
  OPEN_ROUTER_API_KEY: z.string().min(1),
  /**
   * Default model for new chats — an OpenRouter slug. When unset the runtime
   * uses the catalog default. Lets an operator change the default per
   * deployment without a code change.
   */
  DEFAULT_MODEL: z.string().min(1).optional(),
  /**
   * Multiplier applied to raw provider prices in `GET /models` (the price the
   * user sees). Same default as the Node runtime.
   */
  MODEL_PRICE_MARKUP: z.coerce.number().positive().optional(),
  /**
   * Extended-thinking effort for the main model. Lower = faster time-to-first
   * token, at some cost to hard multi-step reasoning.
   */
  MAIN_REASONING_EFFORT: z.enum(['low', 'medium', 'high']).default('medium'),
  /**
   * Model-call liveness (see `LLM_HEADERS_TIMEOUT_MS_DEFAULT`): time to
   * response headers; silence allowed between body bytes on the platform
   * lane (OpenRouter / Nebius) and on BYO lanes; whole-request retries for a
   * call that stalled before its first byte. A stall mid-reply fails the
   * call at once. Retries are 0–5, clamped per lane to fit `TURN_TIMEOUT_MS`.
   * Parsed by `streamLivenessFromEnv` (src/core/llm.ts).
   */
  LLM_HEADERS_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(LLM_HEADERS_TIMEOUT_MS_DEFAULT),
  LLM_STREAM_IDLE_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(LLM_STREAM_IDLE_TIMEOUT_MS_DEFAULT),
  LLM_BYO_STREAM_IDLE_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(LLM_BYO_STREAM_IDLE_TIMEOUT_MS_DEFAULT),
  LLM_STREAM_RETRIES: z.coerce
    .number()
    .int()
    .min(0)
    .max(LLM_STREAM_RETRIES_MAX)
    .default(LLM_STREAM_RETRIES_DEFAULT),
  /**
   * Most tokens one platform model call may generate (see
   * `LLM_MAX_OUTPUT_TOKENS_DEFAULT`); 0 leaves it to the model.
   */
  LLM_MAX_OUTPUT_TOKENS: z.coerce
    .number()
    .int()
    .min(0)
    .default(LLM_MAX_OUTPUT_TOKENS_DEFAULT),
  /**
   * The reply model's OpenRouter fallback models (`models`), comma-separated,
   * tried in order once every provider of the requested model failed; `none`
   * sends no fallback. Unset: `OPENROUTER_MAIN_FALLBACKS` in src/core/llm.ts
   * (Gemini 3.1 Flash Lite, then Gemini 2.5 Flash Lite).
   */
  OPENROUTER_MAIN_FALLBACKS: z.string().optional(),
  /**
   * The providers OpenRouter tries first for the default model
   * (`DEFAULT_MODEL`), comma-separated provider slugs in order (`openai,azure`),
   * with the others still allowed after them; `none` sends no pin. Unset: the
   * built-in routing (GPT-6 and GPT-5.6 models pinned to `openai,azure`).
   */
  OPENROUTER_PROVIDER_ORDER: z.string().optional(),
  /**
   * The short message a channel user (WhatsApp) gets when their turn fails
   * because the model could not be reached (provider errors, the key's
   * limit, a timeout), at most once per chat per 10 minutes. A plugin's
   * `channelFailureReply` (e.g. in the person's language) comes first.
   * Unset: `CHANNEL_BUSY_REPLY_DEFAULT` (src/channels/busy-reply.ts).
   */
  CHANNEL_BUSY_REPLY: z.string().trim().min(1).max(500).optional(),
  /**
   * LangGraph `recursionLimit` for one turn — the super-steps (a model call,
   * a batch of tool calls, a middleware hook) a turn may take before it fails
   * with `GraphRecursionError`. Default 600 (the Node runtime hard-codes 200);
   * see `TURN_RECURSION_LIMIT_DEFAULT`.
   */
  TURN_RECURSION_LIMIT: z.coerce
    .number()
    .int()
    .min(1)
    .default(TURN_RECURSION_LIMIT_DEFAULT),
  /**
   * The turn budget (docs/plans/workers-harness-hardening.md): tool attempts
   * across the main agent and its sub-agents, and the wall-clock deadline.
   * Exhaustion ends the turn and keeps the work done so far. Model tokens are
   * accounted and logged per turn but never limited. Parsed by
   * `turnLimitsFromEnv`.
   */
  TURN_MAX_TOOL_CALLS: z.coerce.number().int().positive().default(120),
  TURN_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(TURN_TIMEOUT_MS_DEFAULT),
  /**
   * The repetition guard's per-turn caps on identical successful calls
   * (same tool, same arguments): a write, and a read or `repeatable` tool.
   * Parsed by `repetitionCapsFromEnv`.
   */
  TURN_MAX_IDENTICAL_WRITES: z.coerce.number().int().positive().default(1),
  TURN_MAX_IDENTICAL_READS: z.coerce.number().int().positive().default(5),
  /**
   * Time limit per plugin `getRequestAdmission` handler (ms). A handler that
   * has not answered by then counts as `pass` and the turn goes on to the
   * next handler or the agent. See docs/architecture/request-admission.md.
   */
  REQUEST_ADMISSION_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(2_000),
  /**
   * How long a browser tool / AG-UI call waits, unsent, for a socket of its
   * session that can run it (ms) before it fails as never sent. The turn's
   * own deadline (`TURN_TIMEOUT_MS`) still ends it first when sooner. At
   * most `MAX_TIMER_MS` (a timer holds it). The user object reads it
   * through this field (`frontendParkTimeoutMs`,
   * src/realtime/realtime-endpoint.ts).
   */
  FRONTEND_PARK_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .max(MAX_TIMER_MS)
    .default(FRONTEND_PARK_TIMEOUT_MS_DEFAULT),

  // --- decisions ----------------------------------------------------------
  // Bounded semantic Decision provider (`DECISION_PROVIDER`, `DECISION_MODEL`,
  // Cloudflare credentials), shared with the Node runtime and optional so
  // oracles without Decisions keep their behaviour. `openrouter-jev` reuses
  // `OPEN_ROUTER_API_KEY` (required above). On Workers `cloudflare-jev`
  // prefers the `AI` binding over the account credentials, which are only
  // needed when the binding is not declared.
  ...decisionProviderEnvShape,
  // `CAPABILITY_ROUTER` (`off` | `shadow` | `on`, default `off`): the first
  // runtime consumer of Decisions. It predicts the plugins a message needs and
  // loads them before the first model call; it needs a `DECISION_PROVIDER`.
  // `CAPABILITY_ROUTER_WARM_THRESHOLD`: the score a preload needs on a warm
  // turn, where a wrong one costs a full cache miss.
  ...capabilityRouterEnvShape,
  ...channelRoutingEnvShape,

  // --- durable runs (docs/plans/durable-runs.md) ---------------------------
  // Parsed by `runDurabilityConfig` (src/do/run-store.ts) with defaults:
  // keep-alive 20 s, segment pack every 2 s / 16 KiB, 4 recovery attempts
  // without progress at 5/15/30/60 s, 8 recoveries in all, `interrupt` as
  // the multitask rule.
  RUN_KEEPALIVE_MS: z.string().optional(),
  RUN_SEGMENT_FLUSH_MS: z.string().optional(),
  RUN_SEGMENT_BYTES: z.string().optional(),
  RUN_RECOVERY_ATTEMPTS: z.string().optional(),
  RUN_RECOVERY_TOTAL_ATTEMPTS: z.string().optional(),
  RUN_RECOVERY_DELAYS_MS: z.string().optional(),
  TURN_MULTITASK_DEFAULT: z.enum(['interrupt', 'enqueue']).optional(),

  // --- context budgets (docs/plans/context-budgets.md) ---------------------
  // Parsed by `contextWindowConfig` / `contextKnobs` / `resultStoreKnobs`.
  // The model's context window is resolved per model (override → OpenRouter
  // catalog → MODEL_CONTEXT_TOKENS default, lowered by provider errors); the
  // fractions derive every limit from it.
  MODEL_CONTEXT_TOKENS: z.string().optional(),
  MODEL_CONTEXT_OVERRIDES: z.string().optional(),
  CONTEXT_SUMMARIZE_FRACTION: z.string().optional(),
  CONTEXT_PRUNE_FRACTION: z.string().optional(),
  CONTEXT_RESULT_CAP_FRACTION: z.string().optional(),
  CONTEXT_RESULT_CAP_MAX_CHARS: z.string().optional(),
  CONTEXT_REQUEST_FRACTION: z.string().optional(),
  CONTEXT_OUTPUT_RESERVE_TOKENS: z.string().optional(),
  CONTEXT_SUMMARIZE_MESSAGES: z.string().optional(),
  CONTEXT_KEEP_MESSAGES: z.string().optional(),
  TOOL_RESULT_TTL_HOURS: z.string().optional(),
  TOOL_RESULT_R2_MIN_BYTES: z.string().optional(),

  // --- chat delivery (docs/chat-delivery.md) -------------------------------
  /**
   * `true` gives Matrix room turns the chat style (several short messages,
   * long content as artefacts); unset keeps `OracleConfig.delivery.matrixChat`,
   * which defaults to one message per reply.
   */
  MATRIX_CHAT_DELIVERY: z.enum(['true', 'false']).optional(),
  /**
   * Artefact links (the bucket is a binding, `ARTIFACT_BUCKET`): the oracle's
   * public origin, an optional shared viewer page, and the link lifetime in
   * days. Links carry the decryption key, so both URLs must be https (http
   * only on localhost).
   */
  ORACLE_PUBLIC_URL: secureUrlSchema.optional(),
  ARTIFACT_VIEWER_URL: secureUrlSchema.optional(),
  ARTIFACT_LINK_TTL_DAYS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_ARTIFACT_TTL_DAYS)
    .optional(),
  /**
   * Hours between the cron's sweeps of expired share copies in the bucket
   * (unset = 24). Only runs where `ARTIFACT_BUCKET` is bound and a cron
   * trigger is declared.
   */
  ARTIFACT_SWEEP_INTERVAL_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_ARTIFACT_SWEEP_INTERVAL_HOURS)
    .optional(),

  // --- next-prompt suggestions (src/core/next-prompt.ts) ------------------
  /**
   * The next-prompt suggestion (`core/next-prompt.ts`): one small-model call
   * after each Portal reply, and one for a new chat when a client asks. Off
   * by default, since every call is the person's to pay for.
   */
  NEXT_PROMPT_SUGGESTIONS: z.enum(['on', 'off']).default('off'),

  // --- memory prefetch (src/memory/user-context-fetcher.ts) ----------------
  /**
   * First-turn user-context prefetch: the six memory-engine queries
   * (identity, work, goals, interests, relationships, recent) that fill the
   * prompt's memory-context block. Only runs where `MEMORY_ENGINE_URL` is
   * set. `off` disables the prefetch; the memory tools keep working.
   */
  USER_CONTEXT_PREFETCH: z.enum(['on', 'off']).default('on'),
  /**
   * How long a first turn waits for the prefetch (ms) before the model call
   * goes ahead without it; the request keeps running and warms the cache.
   * `0` never waits: the prefetch always runs in the background and the
   * turn uses what is cached or checkpointed.
   */
  USER_CONTEXT_PREFETCH_CAP_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(30_000)
    .default(USER_CONTEXT_BLOCKING_CAP_MS_DEFAULT),
  /** How long a room's prefetched context is reused (ms). */
  USER_CONTEXT_CACHE_TTL_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(3_600_000)
    .default(USER_CONTEXT_CACHE_TTL_MS_DEFAULT),
  /**
   * How long a channel session must be quiet after its last finished run
   * before its new history is indexed into the memory engine (ms): a burst
   * of messages is one upload, and one prefetch-cache invalidation. `0`
   * indexes after every finished run. At most 10 min: the wait is an
   * in-memory timer that keeps the user object resident, and a Durable
   * Object keeps pending work alive for 15 min at most.
   */
  CHANNEL_HISTORY_INDEX_DEBOUNCE_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(600_000)
    .default(CHANNEL_HISTORY_INDEX_DEBOUNCE_MS_DEFAULT),

  // --- misc ---------------------------------------------------------------
  LOG_LEVEL: z.string().default('info'),
  CORS_ORIGIN: z.string().default('*'),
  /**
   * Comma-separated DIDs allowed onto the gateway-wide operator routes
   * (`/debug/matrix/*`). Unset: any authenticated caller (with
   * `ORACLE_DEBUG_ROUTES=true`). A list with an entry that is not a DID
   * admits nobody.
   */
  ORACLE_OPERATOR_DIDS: z.string().optional(),
});

export type BaseEnv = z.infer<typeof baseEnvSchema>;

export interface ComposeEnvSchemaResult {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  schema: z.ZodObject<any>;
  /**
   * Map of env field name -> the plugin that owns it. Used by
   * {@link validateEnv} to attribute Zod issues to a plugin.
   */
  pluginOwnership: Map<string, string>;
}

export interface ValidateEnvError {
  /** Plugin owning the failing field, or `'core'` if from a base schema. */
  plugin: string;
  /** Dotted field path from Zod's issue (e.g. `MEMORY_MCP_URL`). */
  field: string;
  /** Human-readable message from Zod. */
  message: string;
}

export interface ValidateEnvResult {
  valid: boolean;
  /** Parsed config object — empty when `valid` is false. */
  config: Record<string, unknown>;
  errors: ValidateEnvError[];
}

/**
 * Fold every plugin's `configSchema` into a single Zod object via
 * `.extend()`. The returned `pluginOwnership` map records which plugin
 * contributed each top-level field so {@link validateEnv} can attribute
 * Zod issues by plugin.
 *
 * Conflict policy: later wins. When two plugins declare the same field,
 * the later definition replaces the earlier one and a warning is emitted
 * via the supplied logger naming both plugins.
 */
export function composeEnvSchema(
  plugins: OraclePlugin[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  baseSchema?: z.ZodObject<any>,
  logger: Logger = NOOP_LOGGER,
): ComposeEnvSchemaResult {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let merged: z.ZodObject<any> = baseSchema ?? z.object({});
  const pluginOwnership = new Map<string, string>();

  if (baseSchema) {
    for (const key of Object.keys(baseSchema.shape)) {
      pluginOwnership.set(key, 'core');
    }
  }

  for (const plugin of plugins) {
    if (!plugin.configSchema) continue;
    const shape = plugin.configSchema.shape as Record<string, unknown>;
    for (const key of Object.keys(shape)) {
      // Runtime-only secrets (the feedback sink's Linear key and pseudonym
      // secret) must never reach a plugin's `ctx.config`.
      if (key.startsWith(FEEDBACK_ENV_PREFIX))
        throw new Error(
          `Plugin '${plugin.name}' declares env key '${key}': the '${FEEDBACK_ENV_PREFIX}' prefix is reserved for the runtime`,
        );
      const previous = pluginOwnership.get(key);
      if (previous !== undefined && previous !== plugin.name) {
        // Plugins that declare the very same schema object share the key on
        // purpose (the wallet-signing chain ids): nothing is replaced, and
        // the first declarer stays its owner.
        if (merged.shape[key] === shape[key]) continue;
        logger.warn(
          `[boot] env key '${key}' is defined by both '${previous}' and '${plugin.name}'; '${plugin.name}' wins.`,
        );
      }
      pluginOwnership.set(key, plugin.name);
    }
    merged = merged.extend(shape);
  }

  return { schema: merged, pluginOwnership };
}

/**
 * Validate `env` against the merged schema and produce structured errors
 * naming the owning plugin per failing field.
 *
 * `env` is the Worker's `env` bindings object (or any plain record) — this
 * module never reads `process.env`. On success, `config` holds the parsed
 * object (with any Zod coercions/defaults applied). On failure, `config` is
 * empty and every Zod issue is mapped through `pluginOwnership` to find the
 * owner.
 */
export function validateEnv(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  schema: z.ZodObject<any>,
  env: Record<string, unknown>,
  pluginOwnership: Map<string, string>,
): ValidateEnvResult {
  const result = schema.safeParse(env);
  if (result.success) {
    const errors = actionProposalEnvErrors(result.data);
    return errors.length
      ? { valid: false, config: {}, errors }
      : { valid: true, config: result.data, errors: [] };
  }

  const errors: ValidateEnvError[] = result.error.issues.map((issue) => {
    const topField = issue.path.length > 0 ? String(issue.path[0]) : '<root>';
    const fullField = issue.path.length > 0 ? issue.path.join('.') : '<root>';
    const plugin = pluginOwnership.get(topField) ?? 'unknown';
    return { plugin, field: fullField, message: issue.message };
  });

  return { valid: false, config: {}, errors };
}

/**
 * Switching action proposals on without the settings they run on is a
 * configuration error, not a runtime clarification: a card could be
 * prepared with no link to review it at, or signed and never verified.
 */
function actionProposalEnvErrors(
  config: Record<string, unknown>,
): ValidateEnvError[] {
  const errors: ValidateEnvError[] = [];
  const enabled = config['ACTION_PROPOSALS_ENABLED'] === 'true';
  if (enabled && !config['ACTION_PROPOSALS_PORTAL_ORIGIN'])
    errors.push({
      plugin: 'core',
      field: 'ACTION_PROPOSALS_PORTAL_ORIGIN',
      message: 'required when ACTION_PROPOSALS_ENABLED is true',
    });
  if (
    enabled &&
    !config['ACTION_PROPOSALS_RPC_DEVNET'] &&
    !config['ACTION_PROPOSALS_RPC_TESTNET']
  )
    errors.push({
      plugin: 'core',
      field: 'ACTION_PROPOSALS_RPC_TESTNET',
      message:
        'ACTION_PROPOSALS_RPC_DEVNET or ACTION_PROPOSALS_RPC_TESTNET is required when ACTION_PROPOSALS_ENABLED is true',
    });
  if (config['ACTION_TOPIC_PROPOSALS_ENABLED'] === 'true' && !enabled)
    errors.push({
      plugin: 'core',
      field: 'ACTION_TOPIC_PROPOSALS_ENABLED',
      message: 'requires ACTION_PROPOSALS_ENABLED=true',
    });
  return errors;
}

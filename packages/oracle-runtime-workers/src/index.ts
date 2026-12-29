/* eslint-disable no-console -- console IS the logger on Workers (Logs/observability). */
/**
 * @ixo/oracle-runtime-workers — QiForge oracles on Cloudflare Workers.
 *
 * An oracle is a Worker whose entry does:
 *
 *   const oracle = createOracleWorker({ config, plugins: [new WeatherPlugin()] });
 *   export const { UserOracleDO, MatrixGatewayDO } = oracle;
 *   export default oracle;   // { fetch, scheduled }
 *
 * plus a `wrangler.jsonc` declaring the two Durable Object bindings
 * (`USER_ORACLE` → `UserOracleDO`, `MATRIX_GATEWAY` → `MatrixGatewayDO`,
 * both `new_sqlite_classes`) and the crypto-wasm alias. See
 * `apps/qiforge-workers-example`.
 */
import {
  createRuntimeCore,
  listModels,
  type DecisionAdapter,
  type RuntimeCoreOptions,
  type RuntimeCore,
} from './core';
import type { OraclePlugin } from './plugin-api';
import type { OracleConfig } from './plugin-api/types';
import type { OracleWorkerEnv } from './do/contracts';
import {
  createUserOracleDO,
  type OracleWorkerHooks,
} from './do/user-oracle-do';
import { MatrixGatewayDO } from './matrix/gateway-do';
import {
  createShell,
  gateway,
  ipOverLimit,
  type ListModelsOptions,
  type PluginRoute,
} from './shell/app';
import type {
  PublicMcpHandler,
  PublicMcpPublisher,
  TaskCardMcpHandler,
} from './mcp/types';
import type { RouteExclusion } from './shell/auth';
import { artifactSweepIntervalMs } from './artifacts/config';
import { sweepExpiredArtifacts } from './artifacts/sweep';
import { feedbackConfigFromEnv } from './feedback/config';
import { LinearFeedbackSink } from './feedback/linear-sink';
import type { DomainContextOptions } from './core/domain-context';
import { removeLangChainTracingSwitches } from './core/tracing-env';

// Once per isolate, before any run: LangChain must never attach its own
// tracer from `process.env` (see `removeLangChainTracingSwitches`). Tracing
// is the runtime's, from the Worker `env`.
removeLangChainTracingSwitches();

export * from './plugin-api';
export * from './plugins';
export * from './do/contracts';
export type { OwnerStore } from './owner-store/types';
export type { ChannelAttachment } from './channels/contract';
export { MigratingOwnerStore } from './owner-store/migrating-store';
export {
  IxoVfsOwnerStore,
  VFS_OWNER_COPY_RESOURCE,
  ownerCopyCapability,
} from './owner-store/ixo-vfs-store';
export { MatrixMediaOwnerStore } from './owner-store/matrix-media-store';
export { MatrixGatewayDO } from './matrix/gateway-do';
/**
 * The IXO SDK's per-signer sequence keeper, re-exported so a host binds it as
 * `SEQUENCE_MANAGER` (Cloudflare requires the class on the Worker's own
 * exports). Turns on `ctx.chain` together with `ORACLE_SECP_MNEMONIC`.
 */
export { SequenceManagerDO } from '@ixo/impactxclient-sdk/cloudflare';
/** Claim message builders for plugins that sign through `ctx.chain`. */
export { claimIntentExec, submitClaimExec, type Coin } from './chain';
/** asks.world sign-ins, one per person; a host re-exports it under this name (`docs/asks.md`). */
export { AsksConnectionDO } from './plugins/asks/connection-do';
export {
  createUserOracleDO,
  type OracleWorkerHooks,
} from './do/user-oracle-do';
export type {
  DocumentRequest,
  DomainBriefDetail,
  DomainCapsuleInspection,
  DomainContextOptions,
  DomainContextPins,
  DomainContextProvenance,
  DomainDocumentRead,
} from './core/domain-context';
export { createShell, type ListModelsOptions } from './shell/app';
export { authenticate } from './shell/auth';
export {
  createRuntimeCore,
  createMainAgent,
  createLlmAdapter,
  buildModelListing,
  fetchOpenRouterPrices,
  listModelCatalog,
  listModels,
  MODEL_CATALOG,
  WeatherPlugin,
  SkillsPlugin,
  type RuntimeCore,
  type RuntimeCoreOptions,
} from './core';
// --- bounded semantic decisions --------------------------------------------
// `defineDecision` and the plugin-facing types come with `./plugin-api` above.
export {
  AmbiguousDecisionProviderError,
  CloudflareJevDecisionAdapter,
  DECISION_PROVIDERS,
  DecisionNotApplicableError,
  DecisionProviderNotFoundError,
  DecisionProviderRegistry,
  DecisionProviderRouter,
  DecisionProviderUnavailableError,
  DecisionRegistry,
  DecisionRuntime,
  HOST_DECISION_PROVIDER_ID,
  JevDecisionError,
  OpenRouterJevDecisionAdapter,
  StaleDecisionSubjectError,
  UNAVAILABLE_DECISION_EVALUATOR,
  WorkersAiJevDecisionAdapter,
  assertFinalDecisionSubjectUnchanged,
  canonicalizeFinalDecisionSubject,
  createDecisionAuthorityReceipt,
  createDecisionExecutionReceipt,
  decisionProviderEnvShape,
  digestFinalDecisionSubject,
  measureDecisionQuestionIsolation,
  resolveDecisionAdapter,
  type CloudflareJevAdapterOptions,
  type DecisionApplicability,
  type DecisionAuthorityReceipt,
  type DecisionCalibrationProvenance,
  type DecisionEvaluator,
  type DecisionExecution,
  type DecisionExecutionReceipt,
  type DecisionJudgmentMethod,
  type DecisionJudgmentProvenance,
  type DecisionLookup,
  type DecisionProviderConfigIssue,
  type DecisionProviderName,
  type DecisionProviderPolicy,
  type DecisionProviderProvenance,
  type DecisionProviderRegistration,
  type DecisionProviderResolution,
  type DecisionProviderSelection,
  type DecisionQuestionIsolationObservation,
  type DecisionQuestionIsolationReport,
  type DecisionRuntimeLogger,
  type FinalDecisionSubject,
  type FinalDecisionSubjectBinding,
  type FinalDecisionSubjectValue,
  type JevProviderName,
  type OpenRouterJevAdapterOptions,
  type RegisteredDecision,
  type ResolveDecisionAdapterOptions,
  type ResolveDecisionAdapterResult,
  type WorkersAiBinding,
  type WorkersAiJevAdapterOptions,
} from './core';
export {
  NEBIUS_BASE_URL,
  NEBIUS_MODEL_MAP,
  langsmithEnvFromWorkerEnv,
  llmEnvFromWorkerEnv,
  resolveLangsmithTracing,
  type LangsmithTracingDecision,
  type LangsmithTracingEnv,
  type LlmProvider,
  type ResolveLangsmithTracingArgs,
} from './core/llm';

// --- IXO Traces (turn tracer) ----------------------------------------------
export {
  RUNTIME_VERSION,
  TurnTracer,
  traceSendStats,
  tracesConfigFromEnv,
  turnTracesUsersFromEnv,
  type IngestTurn,
  type IngestTurnStart,
  type TracesConfig,
  type TurnTracerOptions,
} from './traces';
// Which users LangSmith and IXO Traces trace: one shared rule.
export {
  isTracedUser,
  langsmithTracedUsers,
  turnTracesUsers,
  type TracedUsers,
} from './core/traced-users';

// --- task adapters -----------------------------------------------------------
export {
  agentWakeFromTaskRecord,
  portableWorkFromTaskRecord,
} from './tasks/spec';

// --- per-room JWE secrets ---------------------------------------------------
export { decryptJwe, encryptJwe, parseJwk, type JWK } from './secrets/jwe';
export { decryptWithPin } from './secrets/pin-cipher';
export {
  RUNTIME_PUBLIC_KEY_ID,
  WorkersSecretsService,
  type SecretIndexEntry,
  type SecretsGateway,
  type WorkersSecretsServiceOptions,
} from './secrets/secrets-service';
export { createSecretsAdapter } from './do/secrets-adapter';

// --- Durable Object size points (docs/operations.md) ------------------------
// Any oracle's own SQLite-backed Durable Object class can report its size
// next to `UserOracleDO`'s through the same `DO_SIZE_ANALYTICS` binding.
export {
  DO_SIZE_GROWTH_BYTES,
  DO_SIZE_INTERVAL_MS,
  DoSizeReporter,
  doSizePoint,
  type DoSizeStorage,
} from './do/size-analytics';
export type { OpsAnalyticsDataset } from './channels/ops-analytics';

// --- bring-your-own-credential LLMs ----------------------------------------
export * from './llm/byo-catalog';
export { createByoLlmAdapter, type ByoTurnResolution } from './llm/byo-adapter';
export {
  ANTHROPIC_OPENAI_COMPAT_BASE_URL,
  CHATGPT_BACKEND_BASE_URL,
  DEEPSEEK_BASE_URL,
  GEMINI_OPENAI_COMPAT_BASE_URL,
  createByoChatModel,
  type CreateByoChatModelArgs,
} from './llm/byo-client';
export {
  WorkersByoService,
  type ByoCredentialMap,
  type ByoProviderStatus,
  type ByoSecretsBackend,
  type ByoStateStore,
  type ByoTurnState,
  type WorkersByoServiceOptions,
} from './llm/byo-service';
export { handleByoRequest } from './llm/byo-routes';
export {
  ByoModelFallbackChatModel,
  ByoModelFallbackState,
  type ByoModelFallbackFields,
} from './llm/byo-model-fallback';
export {
  BYO_FALLBACK_KIND,
  buildByoFallbackNotice,
  isModelUnavailableError,
  type ByoFallbackNoticeOptions,
  type ByoFallbackNoticePayload,
  type ByoFallbackReason,
} from './llm/provider-error';
export {
  CHATGPT_REDIRECT_URI,
  ChatGptOAuthError,
  DEFAULT_CHATGPT_CLIENT_ID,
  DEVICE_VERIFICATION_URL,
  TOKEN_REFRESH_SKEW_MS,
  buildAuthorizeUrl,
  createOAuthState,
  createPkcePair,
  exchangeAuthorizationCode,
  pollDeviceToken,
  refreshChatGptTokens,
  startDeviceAuthorization,
  type DeviceAuthorization,
  type DevicePollResult,
  type PkcePair,
} from './llm/chatgpt-oauth';

export interface CreateOracleWorkerOptions {
  config: OracleConfig;
  plugins?: OraclePlugin[];
  features?: RuntimeCoreOptions['features'];
  /**
   * Per-plugin manifest overrides, shallow-merged over each loaded plugin's
   * own `manifest` at boot (the Node runtime's `createOracleApp` option of
   * the same name): retune a bundled plugin's summary, hints or
   * `visibility` — e.g. `{ portal: { visibility: 'always' } }` binds the
   * Portal's browser tools on every turn instead of behind
   * `load_capability`. Keys naming no loaded plugin are logged and ignored;
   * the merged manifest is validated like an authored one.
   */
  manifestOverrides?: RuntimeCoreOptions['manifestOverrides'];
  /**
   * Single host-supplied Decision adapter, registered as provider `host`.
   * Wins over the `DECISION_PROVIDER` env configuration; without any
   * provider, every `ctx.decisions` call rejects as unavailable. Mutually
   * exclusive with `decisionProviders`.
   */
  decisionAdapter?: DecisionAdapter;
  /**
   * Host-configured Decision providers, registered beside the env-selected
   * one (id = the `DECISION_PROVIDER` value). Adapters are built once per
   * oracle, outside any `env`; a provider that needs a Worker binding comes
   * from `DECISION_PROVIDER`.
   */
  decisionProviders?: RuntimeCoreOptions['decisionProviders'];
  /**
   * Default and exact per-Decision routes over the registered providers. The
   * env-selected provider is the default unless this names another.
   */
  decisionProviderPolicy?: RuntimeCoreOptions['decisionProviderPolicy'];
  /**
   * A publisher from the optional /mcp package entry point. Serves exactly
   * /mcp, limited per client IP by `RATE_LIMIT`. A bad selection throws here
   * (module load) or when the env's core is built.
   */
  publicMcp?: PublicMcpPublisher;
  /** Signed owner-only task reader, mounted under the native action-interaction gate. */
  taskCardMcp?: TaskCardMcpHandler;
  /** Extra host routes mounted on the shell. */
  routes?: PluginRoute[];
  /** Host routes exempt from UCAN auth. */
  authExcludedRoutes?: RouteExclusion[];
  /**
   * Overrides for the model catalog exposed on `GET /models`. Default: the
   * curated catalog with live OpenRouter prices (`listModels`). The second
   * argument carries the request's `waitUntil` (for background work such as
   * a price refresh); an override may ignore it.
   */
  listModels?: (
    env: OracleWorkerEnv,
    options?: ListModelsOptions,
  ) => unknown | Promise<unknown>;
  /**
   * Host hooks for the per-turn agent build — the Node runtime's
   * `opts.hooks.getRoomTitle` / `safetyModel`, resolved per turn against the
   * user object's ambient services.
   */
  hooks?: OracleWorkerHooks;
  /**
   * Observe-only domain context: the oracle's and the selected subject's
   * anchored domain documents, verified by CID and handed to the model as
   * retrieved data. Default off. See docs/configuration.md.
   */
  domainContext?: DomainContextOptions;
}

export interface OracleWorker {
  fetch: (
    request: Request,
    env: OracleWorkerEnv,
    ctx: ExecutionContext,
  ) => Promise<Response>;
  scheduled: (
    event: ScheduledController,
    env: OracleWorkerEnv,
    ctx: ExecutionContext,
  ) => Promise<void>;
  UserOracleDO: ReturnType<typeof createUserOracleDO>;
  MatrixGatewayDO: typeof MatrixGatewayDO;
  /** Resolve (and memoize per isolate) the runtime core for an env. */
  core: (env: OracleWorkerEnv) => RuntimeCore;
}

export function createOracleWorker(
  opts: CreateOracleWorkerOptions,
): OracleWorker {
  // One core per isolate per env object. Isolates are reused across requests
  // (cheap), evicted under pressure (rebuilt on demand) — same lifetime the
  // Node runtime's boot caches had, minus the process.
  // The public /mcp selection is checked against the plugins at module load,
  // so a bad one fails the deploy; what needs the env waits for its core.
  opts.publicMcp?.check(opts.plugins ?? [], opts.manifestOverrides);
  const cores = new WeakMap<
    object,
    { core: RuntimeCore; publicMcp?: PublicMcpHandler }
  >();
  const bootFor = (env: OracleWorkerEnv) => {
    let boot = cores.get(env);
    if (!boot) {
      const core = createRuntimeCore({
        config: opts.config,
        plugins: opts.plugins ?? [],
        features: opts.features,
        manifestOverrides: opts.manifestOverrides,
        env,
        decisionAdapter: opts.decisionAdapter,
        decisionProviders: opts.decisionProviders,
        decisionProviderPolicy: opts.decisionProviderPolicy,
        logger: console,
      });
      // Built with the core: a selected tool its plugin does not offer fails
      // the boot like any other core error, not each /mcp request alone.
      boot = opts.publicMcp
        ? { core, publicMcp: opts.publicMcp.publish(core) }
        : { core };
      cores.set(env, boot);
    }
    return boot;
  };
  const coreFor = (env: OracleWorkerEnv): RuntimeCore => bootFor(env).core;

  const apps = new WeakMap<object, ReturnType<typeof createShell>>();
  const appFor = (env: OracleWorkerEnv) => {
    let app = apps.get(env);
    if (!app) {
      const core = coreFor(env);
      // Validated with the core: half-configured feedback fails the boot.
      const feedback = feedbackConfigFromEnv(env);
      // Not fatal (the rest of the oracle works), but every task-card MCP
      // request would quietly get the action-interactions gate's 404.
      if (opts.taskCardMcp && env.ACTION_INTERACTIONS_ENABLED !== 'true')
        console.warn(
          '[shell] taskCardMcp is set but ACTION_INTERACTIONS_ENABLED is not "true": POST /action-interactions/mcp answers 404 until it is enabled',
        );
      app = createShell({
        taskCardMcp: opts.taskCardMcp,
        routes: [...core.pluginRoutes, ...(opts.routes ?? [])],
        authExcludedRoutes: [
          ...core.authExcludedRoutes,
          ...(opts.authExcludedRoutes ?? []),
        ],
        listModels: opts.listModels ?? ((e, options) => listModels(e, options)),
        banner: {
          name: opts.config.name,
          description: opts.config.description,
        },
        feedback: feedback && {
          config: feedback,
          sink: new LinearFeedbackSink(feedback.linear),
        },
      });
      apps.set(env, app);
    }
    return app;
  };

  const UserOracleDO = createUserOracleDO({
    core: coreFor,
    ...(opts.hooks ? { hooks: opts.hooks } : {}),
    ...(opts.domainContext ? { domainContext: opts.domainContext } : {}),
  });

  return {
    UserOracleDO,
    MatrixGatewayDO,
    core: coreFor,
    fetch: async (request, env, ctx) => {
      const publicMcp =
        opts.publicMcp && new URL(request.url).pathname === '/mcp'
          ? bootFor(env).publicMcp
          : undefined;
      if (publicMcp) {
        // Anonymous, so limited per client IP like the shell's other public
        // routes (`<ORACLE_DID>|mcp|<ip>` in `RATE_LIMIT`).
        if (
          await ipOverLimit(
            env,
            'mcp',
            request.headers.get('cf-connecting-ip') ?? undefined,
          )
        )
          return new Response('Too many requests', { status: 429 });
        return publicMcp(request);
      }
      // Make sure the Matrix bot is running; the call is idempotent and cheap
      // once started. Done in the background so it never delays a request.
      ctx.waitUntil(
        gateway(env)
          .ensureStarted()
          .catch((err) => console.error('[matrix] ensureStarted failed', err)),
      );
      return appFor(env).fetch(request, env, ctx);
    },
    scheduled: async (_event, env) => {
      // Cron safety net: if the gateway's keep-alive loop ever died, this
      // restarts it. Declare a `triggers.crons` entry (e.g. every 5 minutes).
      // A failed keep-alive must not stop the sweep, and is rethrown after it
      // so the cron invocation still reports the failure.
      let keepAlive: { error: unknown } | undefined;
      try {
        await gateway(env).ensureStarted();
      } catch (error) {
        keepAlive = { error };
      }
      // The sweep throttles itself to one R2 read per tick between sweeps and
      // contains its own errors (it logs them and never throws).
      if (env.ARTIFACT_BUCKET)
        await sweepExpiredArtifacts({
          bucket: env.ARTIFACT_BUCKET,
          intervalMs: artifactSweepIntervalMs(env, (message) =>
            console.warn(message),
          ),
          log: console,
        });
      if (keepAlive) throw keepAlive.error;
    },
  };
}

import type { TaskExecutionProfile } from '../core/execution-profile';
import type { ContextBudget } from './context-budget';
import type { AttachmentRecallMiddlewareOptions } from './middlewares/attachment-recall';
import type { ContextGuardEvent } from './middlewares/context-guard';
import type { ResultCapConfig } from './middlewares/result-cap';
import type { ReadResultOutcome } from '../do/result-store';
import type { AgentMiddleware } from 'langchain';
import type { TurnBudget } from './turn-budget';
import type { PromptCacheState } from './operating-guides';
import type { RegisteredManifest } from './registries';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { BaseMessage } from '@langchain/core/messages';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import type {
  AgentTypeConfig,
  AnyAnnotationRoot,
  ReactAgent,
  ResponseFormatUndefined,
} from 'langchain';
import type { ClientTool, ServerTool } from '@langchain/core/tools';
import type { capabilityGateState } from './middlewares/capability-gate';
import { z } from 'zod';
import { ChannelAttachment, ChannelEntryPoint } from '../channels/contract';
import type {
  BillingDelegation,
  ChatOpenAIFields,
  MergedConfig,
  ModelRole,
  OracleIdentity,
  PluginTool,
} from '../plugin-api/types';
import type { DeliveryProfile } from '../delivery/types';
import type {
  DomainContextOptions,
  DomainContextPins,
  DomainContextProvenance,
  DomainContextResolver,
} from './domain-context';
import type { Registries } from './registries';
import type { AmbientServices, RunConfigContext } from './runtime-context';
import type { TMainAgentGraphState } from './state';

/** The 6 internal registries the runtime composes. */
export type MainAgentRegistries = Registries;

export const mainAgentRequestContextSchema = z.object({
  user: z.object({
    did: z.string(),
    matrixUserId: z.string(),
    ucanDelegation: z.any(),
    billingDelegation: z.custom<BillingDelegation>().optional(),
    timezone: z.string().optional(),
    currentTime: z.string().optional(),
  }),
  session: z.object({
    id: z.string(),
    client: z.enum(['portal', 'matrix', 'slack', 'channel']),
    requestId: z.string(),
    runId: z.string().optional(),
    channel: z
      .object({
        provider: z.string(),
        bindingId: z.string(),
        bindingRevision: z.number().int().positive(),
        attachments: z.array(ChannelAttachment).optional(),
        entryPoint: ChannelEntryPoint.optional(),
      })
      .optional(),
    wsId: z.string().optional(),
    roomId: z.string().optional(),
    hostApp: z.enum(['asks']).optional(),
  }),
  history: z
    .object({
      userContext: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
  /**
   * Per-request model override, already validated against the catalog
   * allow-list (`isAllowedModel`). Absent → the agent uses the default
   * `main` model.
   */
  model: z.string().optional(),
});

/** Per-request shape — exposes only what the main-agent build needs. */
export type MainAgentRequestContext = z.infer<
  typeof mainAgentRequestContextSchema
>;

/**
 * Optional hooks the consuming host provides to keep host-specific behaviour
 * (model selection, prompt section snippets) out of the runtime.
 */
export interface MainAgentHooks {
  /** Optional model resolver. Default: `ambient.llm.get`. */
  resolveModel?: (
    role: ModelRole,
    params?: ChatOpenAIFields,
  ) => ReturnType<AmbientServices['llm']['get']>;
  /** Look up a human-readable page title for the page-context middleware. */
  getRoomTitle?: (roomId: string) => Promise<string | undefined>;
  /** Cheap classification model used by the safety-guardrail middleware. */
  safetyModel?: BaseChatModel;
  /** Tool names whose `ToolMessage` outputs should be stripped between turns. */
  validationSkipToolNames?: string[];
  /** Operational-mode block — overridden when a richer mode applies. */
  operationalMode?: string;
  /** Degraded-services notice appended to the system prompt body. */
  degradedServicesBlock?: string;
  /**
   * Host middlewares appended after the always-on stack and the plugins'
   * (e.g. the Matrix `work_status` card driver, which needs a per-object
   * producer the core cannot construct).
   */
  middlewares?: AgentMiddleware[];
  /**
   * Middlewares applied to the main agent AND to every sub-agent's inner
   * graph (a sub-agent's own tool calls go through them too): the
   * write-ahead tool marks of durable runs and the result cap live here.
   */
  toolMiddlewares?: AgentMiddleware[];
  /**
   * The tool-execution middleware (budget, scheduling, write claims). It
   * must see a tool's own thrown error, so on the main agent it is placed
   * innermost — inside the retry middlewares, which turn a thrown error into
   * an error ToolMessage — and each retry attempt passes through it. Every
   * sub-agent gets it after `toolMiddlewares`.
   */
  toolExecution?: AgentMiddleware;
  /**
   * The turn's result cap (result-cap.ts), applied inside every wrapped
   * tool — plugin, meta and sub-agent inner tools — so a large result is
   * truncated and saved before it becomes a ToolMessage or an SSE frame.
   */
  resultCap?: ResultCapConfig;
  /**
   * The provider rejected a request as too long (context-guard.ts): learn
   * the limit it named. Resolves to the new window when there is one.
   */
  onContextOverflow?: (error: unknown) => Promise<number | undefined>;
  /**
   * What the context guard did to a request (a prune, an overflow retry, a
   * refusal): the host keeps per-session counters for diagnostics.
   */
  onContextEvent?: (event: ContextGuardEvent) => void;
  /**
   * Pages through a tool result the result cap saved whole; when present
   * the model gets the `read_result` tool.
   */
  readResult?: (
    id: string,
    offset: number,
    length: number,
  ) => Promise<ReadResultOutcome>;
  /**
   * Tools the host binds for this turn only, outside every plugin and the
   * capability gate (chat delivery's `create_artifact`). `returnDirect` ends
   * the run once the tool has answered, without another model call; a call
   * that failed (an error `ToolMessage`) goes back to the model instead.
   */
  turnTools?: Array<{ tool: PluginTool; returnDirect?: boolean }>;
  /**
   * Puts the images of the newest user turns back into each model request
   * (attachment-recall.ts): attachment bytes are never stored with the
   * conversation, so a message loaded from the checkpoint carries a
   * placeholder instead. Absent = no recall.
   */
  attachmentRecall?: Omit<AttachmentRecallMiddlewareOptions, 'logger'>;
}

export interface MainAgentArgs {
  executionProfile?: TaskExecutionProfile;
  registries: MainAgentRegistries;
  identity: OracleIdentity;
  config: MergedConfig;
  requestCtx: MainAgentRequestContext;
  ambient: AmbientServices;
  state: Partial<TMainAgentGraphState>;
  availablePlugins: ReadonlySet<string>;
  /**
   * The capability router, for a turn it may preload on: given what is left
   * to load this turn, the plugins to load before the first model call. A
   * preload is a normal load: it comes back in
   * `MainAgentBuildResult.stateUpdate` for the caller's graph input and stays
   * until a cold turn unloads it (`capability-expiry.ts`).
   */
  routeCapabilities?: (
    candidates: readonly RegisteredManifest[],
  ) => Promise<ReadonlySet<string>>;
  /**
   * What the thread records about its prompt and whether the prompt may
   * change, which decides where operating guides and usage go
   * (`operating-guides.ts`). Omitted, every turn counts as cold.
   */
  promptCache?: PromptCacheState;
  /**
   * Set on a cold turn: the loaded plugins that may leave the thread and the
   * finished turns that show which ones it has moved on from
   * (`capability-expiry.ts`). The ones that leave are out of
   * `MainAgentBuildResult.stateUpdate`, for the caller's graph input.
   */
  capabilityExpiry?: {
    loaded: readonly string[];
    maxIdleTurns: number;
    messages: readonly BaseMessage[];
  };
  /**
   * Checkpointer for the user's thread state. On Workers the Durable Object
   * owns it (SQLite over DO storage) and passes it in per turn; omit for a
   * stateless build (tests).
   */
  checkpointer?: BaseCheckpointSaver;
  /**
   * The turn's abort signal. Forwarded to the request-time plugin hooks
   * (`getRequestTools` / `getRequestSubAgents`) through their `RuntimeContext`
   * so a cancelled turn also cancels the network calls those hooks make. The
   * caller still passes the same signal to `agent.invoke` / `agent.stream`.
   */
  abortSignal?: AbortSignal;
  /** Provider of a BYO turn (`runtime.context.byo`); absent on platform turns. */
  byoProvider?: string;
  /**
   * The turn's context budget (context-budget.ts): drives when the history
   * is summarized, how large a request may be, and the `read_result` chunk
   * size. Omitted → the legacy fixed thresholds (tests, stateless builds).
   */
  contextBudget?: ContextBudget;
  /**
   * The turn's resource budget (turn-budget.ts). Model calls are charged by
   * the metered LLM adapter and tool calls by the host's tool-execution
   * middleware; the build itself only uses it to skip a summary after the
   * deadline. Omitted → unbudgeted (tests, stateless builds).
   */
  turnBudget?: TurnBudget;
  /**
   * Where the reply lands (chat delivery). A `chat` profile adds the surface
   * section to the prompt; tools see it as `ctx.session.surface`. Omitted →
   * a Portal turn.
   */
  delivery?: DeliveryProfile;
  hooks?: MainAgentHooks;
  /**
   * Observe-only domain context. Loaded only when `mode` is `observe` and a
   * resolver is given; absent or `off` leaves the build unchanged.
   */
  domainContext?: DomainContextOptions;
  /** The anchor cache, one per user object and shared by its sessions. */
  domainResolver?: DomainContextResolver;
  /** Anchors a resumed durable run started with: the same revisions again. */
  domainPins?: DomainContextPins;
  /**
   * Called with the turn's updated provenance when `read_domain_document`
   * reads a document the turn had not read yet.
   */
  onDomainProvenance?: (provenance: DomainContextProvenance[]) => void;
}

/**
 * The compiled main agent. Its state is the capability gate's channels (what
 * `stateUpdate` writes); the middlewares' own channels are not in the type,
 * since the middleware list is assembled per turn.
 */
export type CompiledMainAgent = ReactAgent<
  AgentTypeConfig<
    ResponseFormatUndefined,
    typeof capabilityGateState,
    AnyAnnotationRoot,
    readonly AgentMiddleware[],
    readonly (ClientTool | ServerTool)[]
  >
>;

/** What `createMainAgent` resolves to. */
export interface MainAgentBuildResult {
  /** The compiled LangChain agent — call `invoke` / `stream` on it. */
  agent: CompiledMainAgent;
  /** The composed system prompt the agent was built with (diagnostics). */
  systemPrompt: string;
  /** Names of every tool bound to the agent, in binding order. */
  boundToolNames: string[];
  /**
   * The effect of every bound tool (`read` may run again on a resumed
   * turn, `write` never does). Declared by the plugin, else by name.
   */
  toolEffects: Map<string, 'read' | 'write'>;
  /**
   * The plugin tools the turn can run that act in the user's browser
   * (`PluginTool.surface`), a sub-agent's inner tools included: scheduled
   * in their session's `frontend` lane. A tool absent from the map (meta,
   * domain and dispatch tools, every server-side tool, and a name two tools
   * disagree on) is scheduled by its effect.
   */
  toolSurfaces: Map<string, 'frontend'>;
  /** Names of the sub-agent dispatch tools (`call_*_agent`): scheduled in their own lane. */
  subAgentToolNames: ReadonlySet<string>;
  /**
   * What the caller writes to the graph with the turn's input: `loadedPlugins`
   * when the turn preloaded or unloaded a plugin, `promptGuides` when the set
   * of guides in the system prompt was (re)decided, `capabilityUsage` when
   * what the thread carries changed.
   */
  stateUpdate: {
    loadedPlugins?: string[] | { replace: string[] };
    promptGuides?: string[];
    capabilityUsage?: string[] | { replace: string[] };
  };
  /**
   * Usage and operating guides of loaded plugins the thread does not carry:
   * the caller puts `text` on the turn's message and records `plugins` on it
   * (`operating-guides.ts`).
   */
  guideNote?: { plugins: string[]; text: string };
  /**
   * The request's `{ user, session }` channel. Tools already fall back to it,
   * but pass it as `context` in the `invoke` / `stream` config so LangChain
   * middlewares and sub-agents see the same channel the Node runtime provides.
   */
  context: RunConfigContext;
  /**
   * What the turn was given as domain context (present when it loaded):
   * the provenance to emit and record, and the anchors to pin on the run.
   */
  domainContext?: {
    provenance: DomainContextProvenance[];
    pins: DomainContextPins;
  };
}

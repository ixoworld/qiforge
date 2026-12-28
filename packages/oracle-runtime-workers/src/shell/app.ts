import {
  ActionInteractionError,
  CheckClaimDispatchSchema,
  CheckDispatchSchema,
} from '@ixo/action-interactions';
import { ZodError } from 'zod';
import {
  interactionStatus,
  parseInteractionCommand,
  parseInteractionRead,
} from '../action-interactions/routes';
import {
  ActionProposalWireSchema,
  TopicReceiptReferencesSchema,
  BeginTopicStepSchema,
  BeginTopicStepResultSchema,
} from '@ixo/ixo-transaction/topic-proposals';
import {
  ActionProposalClaimSchema,
  ActionProposalIdSchema,
  ActionProposalReconcileSchema,
} from '@ixo/ixo-transaction/action-proposals';
import { ActionProposalConflict } from '../action-proposals/store';
import {
  authenticateChannel,
  authenticateChannelHistory,
  authenticateChannelMedia,
  assertActiveChannelBinding,
  assertActiveChannelBindingCached,
  channelAuthConfig,
  parseChannelServiceDids,
} from '../channels/auth';
import {
  CHANNEL_HISTORY_BODY_MAX_BYTES,
  CHANNEL_HISTORY_LIMIT_DEFAULT,
  ChannelError,
  channelErrorBody,
  ChannelHistoryBody,
  ChannelTurnBody,
  ChannelControlBody,
  channelRequestHash,
  readChannelBody,
} from '../channels/contract';
import { assertChannelControlAllowed } from '../channels/turns';
import {
  CHANNEL_MEDIA_BODY_MAX_BYTES,
  CHANNEL_MEDIA_RATE_LIMIT_RETRY_AFTER_SECONDS,
  ChannelMediaBody,
  channelMediaErrorResponse,
  channelMediaResponse,
} from '../channels/media';
import {
  channelRouteName,
  finishChannelOp,
  noteChannelOp,
  startChannelOp,
  thrownClass,
  timedObjectCall,
  type ChannelRequestOp,
} from '../channels/ops-analytics';
/* eslint-disable no-console -- console IS the logger on Workers (Logs/observability). */
/**
 * The HTTP shell — a Hono app that speaks the same wire protocol as the Node
 * runtime's NestJS modules (`/sessions`, `/messages`, `/delegation`,
 * `/health`, `/models`) so the Portal, the CLI and `@ixo/oracles-client-sdk`
 * work unchanged. Every authenticated route resolves the caller's
 * `UserOracleDO` and forwards to it; streaming turns are proxied byte-for-byte.
 */
import { FRONTEND_BRIDGE } from '@ixo/common/ai/frontend-bridge';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import {
  TopicOperationId,
  TopicDeliverableRequestSchema,
  TOPIC_DELIVERABLE_BODY_BYTES,
  type TopicDeliverableCommand,
} from '../tasks/topic-deliverables';
import {
  PRIVATE_TESTING_REPORT_BODY_BYTES,
  PRIVATE_TESTING_REPORT_GRANT_HEADER,
  PrivateTestingReportOperationId,
  PrivateTestingReportRequestSchema,
  PrivateTestingReportStatusSchema,
  type PrivateTestingReportCommand,
} from '../private-testing-reports/contract';
import { parseTranscriptPageQuery } from '../do/transcript';
import { Hono, type Context } from 'hono';
import type { TaskCardMcpHandler } from '../mcp/types';
import { routePath } from 'hono/route';
import { cors } from 'hono/cors';
import type { OracleWorkerEnv, TurnIdentity } from '../do/contracts';
import {
  parseOwnerCopyFailure,
  type OwnerCopyErrorCode,
  type OwnerCopyFailure,
} from '../owner-store/owner-copy-errors';
import { userObjectName } from '../do/contracts';
import { ROUTED_USER_HEADER } from '../realtime/realtime-endpoint';
import {
  decodeRoomStateContent,
  encodeRoomStateContent,
} from '../matrix/room-state-codec';
import {
  listDelegationCapabilities,
  type DelegatedCapability,
} from '../do/ucan-service';
import {
  authConfigFromEnv,
  authenticate,
  BILLING_DELEGATION_HEADER,
  BILLING_DELEGATION_INVALID,
  BILLING_DELEGATION_RETRY_AFTER_SECONDS,
  BILLING_DELEGATION_UNAVAILABLE,
  isExcluded,
  validateBillingDelegation,
  validateDelegation,
  type AuthResult,
  type RouteExclusion,
} from './auth';
import { TURN_BILLING_DELEGATION_HEADER } from '../do/billing-delegation';
import type { BillingDelegation } from '../plugin-api/types';
import { MAX_TURN_BODY_BYTES } from './turn-body-cap';
import {
  artifactDataResponse,
  artifactPageResponse,
} from '../artifacts/routes';
import { ARTIFACT_ID_RE } from '../artifacts/store';
import { FEEDBACK_BODY_MAX_BYTES } from '../feedback/contract';
import {
  feedbackFailure,
  submitFeedback,
  withFeedbackCapability,
  type FeedbackShellOptions,
} from '../feedback/submit';
import { z } from 'zod';
import { parseOutcome } from '@ixo/action-protocol';
import { verifyHubOutcomeCallback } from '../hub-actions/outcome-signature';

const DebugEventBody = z.object({
  type: z
    .string()
    .min(1)
    .max(255)
    .refine((t) => t !== 'm.room.redaction', 'redactions are not events'),
  content: z.record(z.string(), z.unknown()).default({}),
  txnId: z.string().min(1).max(255).optional(),
});

export interface PluginRoute {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'ALL';
  path: string;
  /**
   * `ctx.auth` carries the validated caller identity for routes that are NOT
   * auth-excluded; it is null on excluded routes. Handlers may ignore it.
   */
  handler: (
    request: Request,
    env: OracleWorkerEnv,
    ctx: { auth: AuthResult | null },
  ) => Response | Promise<Response>;
}

/** `Access-Control-Max-Age` of the shell's CORS preflight answers. */
export const CORS_PREFLIGHT_MAX_AGE_SECONDS = 7200;

/** `Cache-Control` of `GET /models` (the same catalog for every caller). */
export const MODELS_CACHE_CONTROL =
  'public, max-age=300, stale-while-revalidate=3600';

/** What `GET /models` hands its payload provider besides the env. */
export interface ListModelsOptions {
  waitUntil?: (work: Promise<unknown>) => void;
}

/**
 * The request's `waitUntil`, or undefined when the app runs without an
 * execution context (Hono's `executionCtx` getter throws then).
 */
function executionWaitUntil(c: {
  readonly executionCtx: { waitUntil(work: Promise<unknown>): void };
}): ((work: Promise<unknown>) => void) | undefined {
  let ctx: { waitUntil(work: Promise<unknown>): void };
  try {
    ctx = c.executionCtx;
  } catch {
    return undefined;
  }
  return (work) => ctx.waitUntil(work);
}

export interface ShellOptions {
  taskCardMcp?: TaskCardMcpHandler;
  /** Routes contributed by plugins (`getRoutes`) and the host. */
  routes?: PluginRoute[];
  /** Auth exclusions contributed by plugins and the host. */
  authExcludedRoutes?: RouteExclusion[];
  /**
   * `GET /models` payload provider (may fetch live prices). `waitUntil`
   * keeps work it starts in the background (a price refresh) alive past the
   * response; absent when the request has no execution context.
   */
  listModels?: (
    env: OracleWorkerEnv,
    options?: ListModelsOptions,
  ) => unknown | Promise<unknown>;
  /** Version banner for `GET /`. */
  banner?: { name: string; description?: string };
  /**
   * Anonymous Agent-response feedback (`src/feedback/`). Absent = off: the
   * route answers 404 and transcripts do not advertise the capability.
   */
  feedback?: FeedbackShellOptions | null;
}

type Variables = { auth: AuthResult; channelOp?: ChannelRequestOp };

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Longest error message an unexpected channel failure logs. */
const CHANNEL_FAILURE_LOG_CHARS = 300;

/** `<name>: <message>` of an unexpected channel failure, the message bounded. */
function describeChannelFailure(err: unknown): string {
  const name = err instanceof Error ? err.name : typeof err;
  const message = errorText(err);
  return `${name}: ${
    message.length > CHANNEL_FAILURE_LOG_CHARS
      ? `${message.slice(0, CHANNEL_FAILURE_LOG_CHARS)}…`
      : message
  }`;
}

/** The rejection an in-flight RPC gets when `ctx.abort()` resets its object. */
function isAbortRejection(err: unknown): boolean {
  return /debug reset requested|reset requested by the debug route|durable object reset|no longer active|aborted/i.test(
    errorText(err),
  );
}

/**
 * Routes that answer without a UCAN invocation: the banner, liveness
 * probes, the model list, and the gateway's status/start that monitors and
 * the drills poll. Every one of them is read-only or idempotent; nothing
 * that changes state for other users is here (the debug routes included —
 * they authenticate like every other route).
 */
export const BUILTIN_EXCLUSIONS: readonly RouteExclusion[] = [
  { path: '/', method: 'GET' },
  { path: '/health', method: 'ALL' },
  { path: '/health/*', method: 'ALL' },
  { path: '/models', method: 'GET' },
  { path: '/matrix/status', method: 'GET' },
  { path: '/matrix/start', method: 'POST' },
];

// Body caps of the built-in routes (a turn's is `MAX_TURN_BODY_BYTES`).
/** `POST /messages/abort`: a session id. */
export const ABORT_BODY_BYTES = 4 * 1024;
/** `POST /delegation`: one serialized delegation (a base64 CAR with its proof chain). */
export const DELEGATION_BODY_BYTES = 64 * 1024;
/** `/byo-llm/*`: provider credentials and OAuth exchanges. */
export const BYO_LLM_BODY_BYTES = 64 * 1024;
/** `/debug/*`: operator drills (the largest is one Matrix event, itself capped at 64 KiB). */
export const DEBUG_BODY_BYTES = 64 * 1024;

/** A body cap enforced before the body is buffered: over it, 413 and the handler never runs. */
/**
 * The audience a signed Hub outcome callback must be signed for: the origin
 * of `ORACLE_PUBLIC_URL` when it is set, else the origin of the request URL.
 * An unparsable public URL yields '' (which never verifies).
 */
export function callbackAudience(
  publicUrl: string | undefined,
  requestUrl: string,
): string {
  try {
    return new URL(publicUrl || requestUrl).origin;
  } catch {
    return '';
  }
}

function limitBody(maxSize: number) {
  return bodyLimit({
    maxSize,
    onError: (c) =>
      c.json({ statusCode: 413, message: 'request entity too large' }, 413),
  });
}

const DID_SEGMENT = String.raw`(?:[A-Za-z0-9._-]|%[0-9A-Fa-f]{2})+`;
/** A W3C DID (`did:<method>:<method-specific-id>`), bounded in length. */
const DID_RE = new RegExp(`^did:[a-z0-9]+:${DID_SEGMENT}(?::${DID_SEGMENT})*$`);
const MAX_DID_LENGTH = 512;

export function isDidShaped(value: string): boolean {
  return value.length <= MAX_DID_LENGTH && DID_RE.test(value);
}

/**
 * The key of one rate-limit budget. Prefixed with the oracle's DID: rate
 * limiter bindings that share a `namespace_id` share their counters, even
 * across Workers, so two oracles on one account would otherwise share every
 * user's budget.
 */
export function rateLimitKey(
  env: Pick<OracleWorkerEnv, 'ORACLE_DID'>,
  scope:
    | 'user'
    | 'card-read'
    | 'card-write'
    | 'card-dispatch'
    | 'poll'
    | 'channel'
    | 'channel-control'
    | 'channel-history'
    | 'channel-media'
    | 'action'
    | 'artifact'
    | 'socket'
    | 'status'
    | 'start'
    | 'credentials-response'
    | 'credentials-check'
    | 'mcp',
  subject: string,
): string {
  return `${env.ORACLE_DID}|${scope}|${subject}`;
}

/**
 * Whether an unauthenticated caller (keyed by its IP) is over its budget.
 * No binding or no client IP (local runs, tests): never limited. `limiter`
 * is the shared `RATE_LIMIT` unless a route has its own (a route the Hub
 * answers from shared egress addresses needs a larger budget).
 */
export async function ipOverLimit(
  env: OracleWorkerEnv,
  scope:
    | 'artifact'
    | 'socket'
    | 'status'
    | 'start'
    | 'credentials-response'
    | 'mcp',
  ip: string | undefined,
  limiter: RateLimit | undefined = env.RATE_LIMIT,
): Promise<boolean> {
  if (!ip || !limiter) return false;
  const { success } = await limiter.limit({
    key: rateLimitKey(env, scope, ip),
  });
  return !success;
}

/**
 * The operators allowed onto the gateway-wide debug routes
 * (`ORACLE_OPERATOR_DIDS`, comma-separated DIDs): null when the variable is
 * unset, an empty set when it is malformed (fail closed — nobody, and an
 * error in the log). Parsed once per distinct value.
 */
let operatorList: { raw: string; dids: ReadonlySet<string> } | null = null;

function operatorDids(env: OracleWorkerEnv): ReadonlySet<string> | null {
  const raw = env.ORACLE_OPERATOR_DIDS;
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  if (operatorList?.raw === raw) return operatorList.dids;
  const entries = raw
    .split(',')
    .map((did) => did.trim())
    .filter(Boolean);
  const malformed = entries.filter((did) => !isDidShaped(did));
  if (malformed.length > 0)
    console.error(
      `[shell] ORACLE_OPERATOR_DIDS has entries that are not DIDs (${malformed.join(', ')}); no caller is let onto /debug/matrix/*`,
    );
  operatorList = {
    raw,
    dids: new Set(malformed.length > 0 ? [] : entries),
  };
  return operatorList.dids;
}

/** What `GET /health/matrix` answers: the gateway's in-memory `running` flag. */
async function gatewayRunning(env: OracleWorkerEnv): Promise<boolean> {
  const res = await gateway(env).fetch('https://matrix-gateway/health');
  if (!res.ok) return false;
  const body: unknown = await res.json();
  return (
    typeof body === 'object' &&
    body !== null &&
    'running' in body &&
    body.running === true
  );
}

export function createShell(
  opts: ShellOptions = {},
): Hono<{ Bindings: OracleWorkerEnv; Variables: Variables }> {
  const app = new Hono<{ Bindings: OracleWorkerEnv; Variables: Variables }>();
  const exclusions = [
    ...BUILTIN_EXCLUSIONS,
    ...(opts.authExcludedRoutes ?? []),
  ];

  // --- realtime (socket.io) --------------------------------------------------
  // Registered before every middleware on purpose: a WebSocket upgrade
  // carries no auth headers (browsers cannot set them), so the UCAN material
  // travels in the socket.io CONNECT packet and the user object validates it
  // — the shell only routes on `?userDid`, and the object refuses a token
  // that does not belong to that DID. The 101 response must also reach the
  // client untouched (no CORS header rewriting on an upgraded response).
  // Unauthenticated until CONNECT, so before any object is addressed the
  // DID must at least look like one and the caller's IP must be within its
  // budget: each upgrade costs a user object a request and a held socket.
  app.all('/socket.io/*', async (c) => {
    const userDid = c.req.query('userDid');
    if (!userDid) {
      return c.json(
        { code: 3, message: 'userDid query parameter is required.' },
        400,
      );
    }
    if (!isDidShaped(userDid)) {
      return c.json(
        { code: 3, message: 'userDid query parameter is not a DID.' },
        400,
      );
    }
    if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') {
      return c.json(
        {
          code: 3,
          message:
            'Expected a WebSocket upgrade: this runtime serves socket.io over the websocket transport only (connect with transports: ["websocket"]).',
        },
        426,
      );
    }
    if (await ipOverLimit(c.env, 'socket', c.req.header('cf-connecting-ip')))
      return c.json({ code: 3, message: 'Too many requests.' }, 429);
    const target = new URL(c.req.url);
    target.protocol = 'https:';
    target.host = 'user-oracle';
    const forwarded = new Request(target, c.req.raw);
    forwarded.headers.set(ROUTED_USER_HEADER, userDid);
    return userStub(c.env, userDid).fetch(forwarded);
  });

  // --- artefact links (public) -----------------------------------------------
  // Also ahead of CORS and auth: a link is opened by whoever holds it, and
  // the data route answers any origin itself (a shared viewer on another
  // host fetches it). Both serve only what is safe without the key, which
  // stays in the link's fragment: a static page and ciphertext.
  app.get('/a/:artifactId', (c) =>
    artifactPageResponse(c.env, c.req.param('artifactId')),
  );
  app.get('/a/:artifactId/data', async (c) => {
    if (await ipOverLimit(c.env, 'artifact', c.req.header('cf-connecting-ip')))
      return c.text('Too many requests', 429, {
        'access-control-allow-origin': '*',
      });
    return artifactDataResponse(c.env, c.req.param('artifactId'));
  });

  app.use('*', async (c, next) => {
    const origin = c.env.CORS_ORIGIN ?? '*';
    return cors({
      origin,
      credentials: origin !== '*',
      allowHeaders: [
        ...(c.env.NETWORK === 'devnet' &&
        c.env.PRIVATE_TESTING_REPORTS_ENABLED === 'true' &&
        c.req.path.startsWith('/private-testing-reports/')
          ? [PRIVATE_TESTING_REPORT_GRANT_HEADER]
          : []),
        'content-type',
        'authorization',
        'x-auth-type',
        'x-ucan-delegation',
        BILLING_DELEGATION_HEADER,
        'x-did',
        ...(opts.taskCardMcp && c.req.path === '/action-interactions/mcp'
          ? ['mcp-protocol-version', 'mcp-method', 'mcp-name']
          : []),
        'x-timezone',
        'x-request-id',
        'x-matrix-access-token',
        'accept',
      ],
      exposeHeaders: ['x-request-id'],
      // Lets the browser reuse a preflight for two hours (Chrome's cap is
      // 7200 s, Firefox's 86400 s). Without it every authenticated request,
      // the 30 s `/runs/active` poll included, costs a second round trip.
      maxAge: CORS_PREFLIGHT_MAX_AGE_SECONDS,
    })(c, next);
  });

  // --- public ----------------------------------------------------------------
  app.get('/', (c) =>
    c.json({
      status: 'ok',
      message: `${opts.banner?.name ?? c.env.ORACLE_NAME ?? 'QiForge oracle'} is running on Cloudflare Workers`,
      ...(opts.banner?.description && { description: opts.banner.description }),
      timestamp: new Date().toISOString(),
    }),
  );
  // `frontendTools` is the frontend bridge version: the Portal enables
  // conversational writes only against a runtime that advertises it. A
  // version signal, not proof the deployment behaves (see frontend-bridge.md).
  app.get('/health', (c) =>
    c.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      frontendTools: FRONTEND_BRIDGE,
      ...(c.env.ACTION_INTERACTIONS_ENABLED === 'true'
        ? {
            actionInteractions: {
              version: 1,
              owners: [
                'flow-claim',
                'flow-claim-block',
                'flow-bid',
                'owner-reference',
                'approval',
                'task',
                'question',
                'artifact',
              ],
              operations: [
                'prepare',
                'read',
                'update',
                'reserve',
                'observe',
                'dispatch',
                'read-task',
                'repeat',
              ],
            },
          }
        : {}),
    }),
  );
  // A liveness probe: the gateway's in-memory flag, no storage read. The
  // full picture is `/matrix/status`.
  app.get('/health/matrix', async (c) => {
    const running = await gatewayRunning(c.env).catch((err: unknown) => {
      console.warn(`[shell] gateway health check failed: ${errorText(err)}`);
      return false;
    });
    return c.json({ running }, running ? 200 : 503);
  });
  // Public (monitors and the drills poll it), so limited per IP; the
  // gateway serves the storage-scanning part from a short cache.
  app.get('/matrix/status', async (c) => {
    if (await ipOverLimit(c.env, 'status', c.req.header('cf-connecting-ip')))
      return c.json({ statusCode: 429, message: 'Too many requests' }, 429);
    return c.json(await gateway(c.env).status());
  });
  app.post('/matrix/start', async (c) => {
    if (await ipOverLimit(c.env, 'start', c.req.header('cf-connecting-ip')))
      return c.json({ statusCode: 429, message: 'Too many requests' }, 429);
    return c.json(await gateway(c.env).ensureStarted());
  });
  app.get('/models', async (c) => {
    const waitUntil = executionWaitUntil(c);
    // The catalog is the same for every caller (deployment config plus
    // OpenRouter prices the isolate already caches for an hour), so browsers
    // and shared caches may keep it for a few minutes.
    c.header('Cache-Control', MODELS_CACHE_CONTROL);
    return c.json(
      (await opts.listModels?.(c.env, waitUntil ? { waitUntil } : {})) ?? {
        models: [],
        // Node's `ModelListing` shape (`{ models, default }`); the client SDK
        // reads `default`.
        default: c.env.DEFAULT_MODEL ?? null,
      },
    );
  });

  // One Analytics Engine point per channel request (`OPS_ANALYTICS`, when
  // bound) and one `[channel-request]` log line per refusal or failure; the
  // routes add the provider, the refusal code and their timings
  // (src/channels/ops-analytics.ts).
  app.use('/channels/*', async (c, next) => {
    const route = channelRouteName(c.req.method, c.req.path);
    if (!route) return next();
    const op = startChannelOp(route);
    c.set('channelOp', op);
    await next();
    finishChannelOp(op, c.res.status, c.env.OPS_ANALYTICS);
  });

  app.post('/channels/control', async (c) => {
    const op = c.get('channelOp');
    try {
      if (parseChannelServiceDids(c.env.CHANNEL_SERVICE_DID).length === 0)
        throw new ChannelError(
          503,
          'Channels are not configured',
          'not_configured',
        );
      const raw = await readChannelBody(c.req.raw);
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        throw new ChannelError(400, 'Invalid JSON request', 'invalid_request');
      }
      const parsed = ChannelControlBody.safeParse(json);
      if (!parsed.success)
        throw new ChannelError(
          400,
          'Invalid channel control',
          'invalid_request',
        );
      noteChannelOp(op, { provider: parsed.data.provider });
      // The web chat keeps one conversation, and its earlier messages are
      // read only through `/channels/history` under a grant the person's
      // own browser proved: no control reaches a web binding's sessions.
      assertChannelControlAllowed(parsed.data.provider);
      const identity = await authenticateChannel(
        c.req.raw.headers,
        raw,
        parsed.data,
        channelAuthConfig(c.env, executionWaitUntil(c)),
      );
      if (
        c.env.RATE_LIMIT &&
        !(
          await c.env.RATE_LIMIT.limit({
            key: rateLimitKey(c.env, 'channel-control', identity.userDid),
          })
        ).success
      )
        throw new ChannelError(429, 'Too many requests', 'rate_limited');
      await assertActiveChannelBindingCached(identity, c.env);
      const requestHash = await channelRequestHash(raw);
      const outcome = await timedObjectCall(op, async () =>
        userStub(c.env, identity.userDid).channelControl(
          identity,
          parsed.data,
          requestHash,
        ),
      );
      if (!outcome.ok) noteChannelOp(op, { code: outcome.code });
      return outcome.ok
        ? c.json(outcome.result)
        : c.json(channelErrorBody(outcome), outcome.status);
    } catch (error) {
      if (error instanceof ChannelError) {
        noteChannelOp(op, { code: error.code });
        return c.json(channelErrorBody(error), error.status);
      }
      noteChannelOp(op, { thrown: thrownClass(error) });
      console.error(
        `[channels] control failed: ${describeChannelFailure(error)}`,
      );
      return c.json(
        {
          code: 'unavailable',
          message: 'Channel control is temporarily unavailable',
        },
        503,
      );
    }
  });

  app.use('/api/internal/actions/outcomes', limitBody(64 * 1024));
  // Auth Hub's signed outcome callbacks: on whenever Hub actions are
  // configured. The signature is checked against the Hub's own did:web key
  // (from AUTH_HUB_URL) for this oracle's origin, then the owner object
  // confirms the outcome through Auth Hub's authenticated status API.
  app.post('/api/internal/actions/outcomes', async (c) => {
    if (
      c.env.HUB_ACTIONS_ENABLED !== 'true' ||
      !c.env.AUTH_HUB_URL ||
      !c.env.AUTH_HUB_CHANNEL_SERVICE_KEY
    )
      return c.json({ code: 'unauthorized' }, 401);
    const body = await c.req.raw.text();
    if (body.length > 64_000) return c.json({ code: 'request_too_large' }, 413);
    if (
      !(await verifyHubOutcomeCallback({
        hubUrl: c.env.AUTH_HUB_URL,
        rawBody: body,
        headers: c.req.raw.headers,
        // The origin the Hub signs for: the configured public URL when
        // set (a Worker reachable under several hostnames), else the
        // origin this request came in on.
        audience: callbackAudience(c.env.ORACLE_PUBLIC_URL, c.req.url),
        ...(c.env.AUTH_HUB ? { fetcher: c.env.AUTH_HUB } : {}),
      }))
    )
      return c.json({ code: 'unauthorized' }, 401);
    try {
      const outcome = parseOutcome(JSON.parse(body));
      await userStub(c.env, outcome.ownerDid).recordHubActionOutcome(outcome);
      return c.json({
        accepted: true,
        eventId: outcome.eventId,
        accountId: outcome.reference.accountId,
        actionId: outcome.reference.id,
        revision: outcome.authorizedRevision,
        digest: outcome.authorizedDigest,
        sequence: outcome.sequence,
      });
    } catch (error) {
      console.warn(
        `[hub-actions] outcome refused: ${error instanceof Error ? error.message : String(error)}`,
      );
      return c.json({ code: 'outcome_refused' }, 409);
    }
  });

  app.post('/channels/turn', async (c) => {
    const op = c.get('channelOp');
    try {
      if (parseChannelServiceDids(c.env.CHANNEL_SERVICE_DID).length === 0)
        throw new ChannelError(
          503,
          'Channels are not configured',
          'not_configured',
        );
      const raw = await readChannelBody(c.req.raw);
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        throw new ChannelError(400, 'Invalid JSON request', 'invalid_request');
      }
      const parsed = ChannelTurnBody.safeParse(json);
      if (!parsed.success)
        throw new ChannelError(400, 'Invalid channel turn', 'invalid_request');
      noteChannelOp(op, { provider: parsed.data.provider });
      const identity = await authenticateChannel(
        c.req.raw.headers,
        raw,
        parsed.data,
        channelAuthConfig(c.env, executionWaitUntil(c)),
      );
      // Limited as soon as the user is proven, before the Auth Hub round
      // trip: a flood or a tight poll must not cost one call there each.
      // Channel traffic has its own budget (`channel` scope), apart from
      // the user's Portal requests: polls never push the Portal into 429,
      // nor the other way round.
      if (
        c.env.RATE_LIMIT &&
        !(
          await c.env.RATE_LIMIT.limit({
            key: rateLimitKey(c.env, 'channel', identity.userDid),
          })
        ).success
      )
        throw new ChannelError(429, 'Too many requests', 'rate_limited');
      const stub = userStub(c.env, identity.userDid);
      const requestHash = await channelRequestHash(raw);
      // A poll of a run that exists is answered by the (warm) object with no
      // Auth Hub call; anything else is checked with the Auth Hub (an
      // "active" verdict is cached per isolate for 60 s) and admitted.
      let outcome = await timedObjectCall(op, async () =>
        stub.channelPoll(identity, parsed.data, requestHash),
      );
      noteChannelOp(op, { phase: outcome ? 'poll' : 'admit' });
      if (!outcome) {
        await assertActiveChannelBindingCached(identity, c.env);
        outcome = await timedObjectCall(op, async () =>
          stub.channelTurn(identity, parsed.data, requestHash),
        );
      }
      if (!outcome.ok) {
        noteChannelOp(op, { code: outcome.code });
        return c.json(channelErrorBody(outcome), outcome.status);
      }
      const result = outcome.result;
      if (result.actionOutcomes?.length || result.hubActionOutcomes?.length)
        await assertActiveChannelBindingCached(identity, c.env);
      return c.json(
        result,
        ['queued', 'running', 'recovering'].includes(result.status) ? 202 : 200,
      );
    } catch (error) {
      if (error instanceof ChannelError) {
        noteChannelOp(op, { code: error.code });
        return c.json(channelErrorBody(error), error.status);
      }
      noteChannelOp(op, { thrown: thrownClass(error) });
      // The cause only, never the request or its tokens: a 503 the gateway
      // retries must leave a trace of why it happened.
      console.error(
        `[channels] turn failed unexpectedly: ${describeChannelFailure(error)}`,
      );
      return c.json(
        {
          code: 'unavailable',
          message: 'Channel turn is temporarily unavailable',
        },
        503,
      );
    }
  });

  // A web chat binding's conversations, page by page. Verified exactly like
  // a turn, with its own capability and the exact query the person's device
  // signed (`authenticateChannelHistory`); the binding is checked with the
  // Auth Hub on every read (never cached: a read is rare, and a signed-out
  // or disconnected browser must stop reading at once). No replay store:
  // the invocation lives 60 s, names this exact body, and the Hub refuses a
  // device signature's nonce twice. Limited per binding.
  app.post('/channels/history', async (c) => {
    const op = c.get('channelOp');
    try {
      if (parseChannelServiceDids(c.env.CHANNEL_SERVICE_DID).length === 0)
        throw new ChannelError(
          503,
          'Channels are not configured',
          'not_configured',
        );
      const raw = await readChannelBody(
        c.req.raw,
        CHANNEL_HISTORY_BODY_MAX_BYTES,
      );
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        throw new ChannelError(400, 'Invalid JSON request', 'invalid_request');
      }
      const parsed = ChannelHistoryBody.safeParse(json);
      if (!parsed.success)
        throw new ChannelError(
          400,
          'Invalid channel history request',
          'invalid_request',
        );
      noteChannelOp(op, {
        provider: parsed.data.provider,
        limit: parsed.data.query.limit ?? CHANNEL_HISTORY_LIMIT_DEFAULT,
        requestId: parsed.data.requestId,
      });
      const identity = await authenticateChannelHistory(
        c.req.raw.headers,
        raw,
        parsed.data,
        channelAuthConfig(c.env, executionWaitUntil(c)),
      );
      if (
        c.env.RATE_LIMIT &&
        !(
          await c.env.RATE_LIMIT.limit({
            key: rateLimitKey(c.env, 'channel-history', parsed.data.bindingId),
          })
        ).success
      )
        throw new ChannelError(429, 'Too many requests', 'rate_limited');
      await assertActiveChannelBinding(identity, c.env);
      const outcome = await timedObjectCall(op, async () =>
        userStub(c.env, identity.userDid).channelHistory(identity, parsed.data),
      );
      if (!outcome.ok) {
        noteChannelOp(op, { code: outcome.code });
        return c.json(channelErrorBody(outcome), outcome.status);
      }
      noteChannelOp(op, { items: outcome.items, plans: outcome.plans });
      return c.body(outcome.json, 200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
    } catch (error) {
      if (error instanceof ChannelError) {
        noteChannelOp(op, { code: error.code });
        return c.json(channelErrorBody(error), error.status);
      }
      noteChannelOp(op, { thrown: thrownClass(error) });
      console.error(
        `[channels] history failed unexpectedly: ${describeChannelFailure(error)}`,
      );
      return c.json(
        {
          code: 'unavailable',
          message: 'Channel history is temporarily unavailable',
        },
        503,
      );
    }
  });

  // A file the person sent or a document the oracle made, in a web chat
  // binding's history (`channels/media.ts`). Authorized like a history
  // read but under its own `ixo:channel/media` grant (a history grant never
  // reads media), for this exact media query (`authenticateChannelMedia`,
  // `canonicalMediaQuery`); the binding is checked with
  // the Auth Hub on every read (never cached). Limited per binding, then one
  // read at a time per person's object. Every refusal is `{ "error": code }`.
  app.post('/channels/media', async (c) => {
    const op = c.get('channelOp');
    const refuse = (status: number, error: string, retryAfter?: number) => {
      noteChannelOp(op, { code: error });
      return channelMediaErrorResponse({
        status,
        error,
        ...(retryAfter !== undefined ? { retryAfter } : {}),
      });
    };
    try {
      if (parseChannelServiceDids(c.env.CHANNEL_SERVICE_DID).length === 0)
        return refuse(503, 'not_configured');
      const raw = await readChannelBody(
        c.req.raw,
        CHANNEL_MEDIA_BODY_MAX_BYTES,
      );
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return refuse(400, 'invalid_request');
      }
      const parsed = ChannelMediaBody.safeParse(json);
      if (!parsed.success) return refuse(400, 'invalid_request');
      noteChannelOp(op, {
        provider: parsed.data.provider,
        mediaKind: parsed.data.query.kind,
      });
      const identity = await authenticateChannelMedia(
        c.req.raw.headers,
        raw,
        parsed.data,
        channelAuthConfig(c.env, executionWaitUntil(c)),
      );
      if (
        c.env.RATE_LIMIT &&
        !(
          await c.env.RATE_LIMIT.limit({
            key: rateLimitKey(c.env, 'channel-media', parsed.data.bindingId),
          })
        ).success
      )
        return refuse(
          429,
          'rate_limited',
          CHANNEL_MEDIA_RATE_LIMIT_RETRY_AFTER_SECONDS,
        );
      await assertActiveChannelBinding(identity, c.env);
      const outcome = await timedObjectCall(op, async () =>
        userStub(c.env, identity.userDid).channelMedia(identity, parsed.data),
      );
      if (!outcome.ok) noteChannelOp(op, { code: outcome.error });
      return channelMediaResponse(outcome);
    } catch (error) {
      if (error instanceof ChannelError)
        return refuse(error.status, error.code);
      noteChannelOp(op, { thrown: thrownClass(error) });
      console.error(
        `[channels] media read failed unexpectedly: ${describeChannelFailure(error)}`,
      );
      return channelMediaErrorResponse({ status: 503, error: 'unavailable' });
    }
  });

  // --- auth ------------------------------------------------------------------
  app.use('*', async (c, next) => {
    if (isExcluded(c.req.method, c.req.path, exclusions)) return next();
    const outcome = await authenticate(
      c.req.raw.headers,
      authConfigFromEnv(c.env),
    );
    if (!outcome.ok)
      return c.json(
        { statusCode: outcome.status, message: outcome.error },
        outcome.status as 401,
      );
    if (outcome.auth.via === 'delegation')
      console.warn(
        `[auth] ${c.req.method} ${loggedRoute(c)}: ${outcome.auth.userDid} authenticated with a bare delegation (UCAN_ALLOW_BARE_DELEGATION_AUTH); the client must send a UCAN invocation before the fallback is turned off`,
      );
    c.set('auth', outcome.auth);
    return next();
  });

  // --- rate limit (per authenticated user DID) -------------------------------
  // Cloudflare's native limiter; the limit/period live on the binding in
  // wrangler.jsonc. Keyed by DID rather than IP so co-located users (one
  // NAT/proxy) never share a bucket and a single leaked token can't burn
  // unbounded LLM spend; the key carries the oracle's DID (`rateLimitKey`).
  // Auth-excluded routes (health/models/matrix status) ran `next()` above
  // and never reach here. Absent binding = no limiting (local harness / tests).
  // The chat lists' status poll (`GET /runs/active`) spends its own budget
  // (`poll` scope, same binding): a tab polling every 4 s never pushes the
  // user's messages into 429, nor the other way round.
  app.use('*', async (c, next) => {
    const limiter = c.env.RATE_LIMIT;
    if (!limiter) return next();
    const auth = c.get('auth') as AuthResult | undefined;
    if (!auth) return next();
    // The chat lists' status poll, the card routes (Portal's review page) and
    // action-card reads, writes and dispatch checks each have their own bucket:
    // polling or typing in a card while chatting must not push turns into 429,
    // and neither chat nor card edits can use up the dispatch check, whose 429
    // the Portal treats as "could not ask" and lets the submission through.
    const isGet = c.req.method === 'GET';
    const path = c.req.path;
    const card = path.startsWith('/action-interactions');
    const scope =
      isGet && path === '/runs/active'
        ? 'poll'
        : path.startsWith('/action-proposals/')
          ? 'action'
          : card && (isGet || path === '/action-interactions/mcp')
            ? 'card-read'
            : path === '/action-interactions/dispatch' ||
                path === '/action-interactions/claim-dispatch'
              ? 'card-dispatch'
              : card
                ? 'card-write'
                : 'user';
    const { success } = await limiter.limit({
      key: rateLimitKey(c.env, scope, auth.userDid),
    });
    if (!success)
      return c.json(
        {
          statusCode: 429,
          message:
            'Rate limit exceeded — too many requests. Please slow down and try again shortly.',
        },
        429,
      );
    return next();
  });

  // These routes own private proposals, never action execution. No route is a
  // model tool; host reservation requires the authenticated signed invocation.
  app.use('/action-interactions*', async (c, next) => {
    if (
      c.env.ACTION_INTERACTIONS_ENABLED !== 'true' &&
      c.req.path !== '/action-interactions/claim-dispatch' &&
      c.req.path !== '/action-interactions/dispatch'
    )
      return c.json(
        { code: 'unavailable', message: 'Action interactions are disabled' },
        404,
      );
    if (c.get('auth')?.via !== 'invocation')
      return c.json(
        {
          code: 'invocation_required',
          message: 'A signed invocation is required',
        },
        401,
      );
    return next();
  });
  const interactionBodyLimit = (maxSize: number) =>
    bodyLimit({
      maxSize,
      onError: (c) =>
        c.json({ code: 'too_large', message: 'Request is too large' }, 413),
    });
  const smallInteractionBody = interactionBodyLimit(96 * 1024);
  // Only a prepare can carry a domain-write approval (up to 2 MiB).
  const preparedInteractionBody = interactionBodyLimit(2 * 1024 * 1024);
  app.use('/action-interactions*', (c, next) =>
    c.req.method === 'POST' && c.req.path === '/action-interactions'
      ? preparedInteractionBody(c, next)
      : smallInteractionBody(c, next),
  );
  async function readOwnerTaskCard(
    c: Context<{ Bindings: OracleWorkerEnv; Variables: Variables }>,
    sessionId: string,
    taskId: string,
  ) {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const result = await userStub(
      c.env,
      identity.userDid,
    ).readActionInteractionTask(identity, sessionId, taskId);
    if (result.ok)
      return new Response(result.value, {
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        },
      });
    return c.json({ code: result.code, message: result.message }, 404);
  }
  app.get('/action-interactions/tasks/:taskId', async (c) => {
    const sessionId = c.req.query('sessionId');
    if (!sessionId)
      return c.json(
        { code: 'invalid_request', message: 'sessionId is required' },
        400,
      );
    return readOwnerTaskCard(c, sessionId, c.req.param('taskId'));
  });
  const taskCardMcp = opts.taskCardMcp;
  if (taskCardMcp) {
    app.post('/action-interactions/mcp', async (c) => {
      // A supplied delegation must still belong to this owner and be current.
      // The native owner read itself only needs the signed invocation.
      if (c.req.header('x-ucan-delegation') && !c.get('auth').delegation)
        return c.json(
          { code: 'invalid_delegation', message: 'Invalid delegation' },
          401,
        );
      // One id per HTTP request: every log line and tool error of this
      // request (each call of a batch included) carries it.
      const requestId = errorRequestId(c.req.header('x-request-id'));
      const response = await taskCardMcp(
        c.req.raw,
        async (sessionId, taskId) => {
          try {
            // Parsing the MCP request may have outlasted its credentials.
            const current = await authenticate(
              c.req.raw.headers,
              authConfigFromEnv(c.env),
            );
            if (
              !current.ok ||
              current.auth.via !== 'invocation' ||
              current.auth.userDid !== c.get('auth').userDid ||
              (c.get('auth').delegation && !current.auth.delegation)
            )
              return Response.json(
                {
                  code: 'unauthorized',
                  message:
                    'The signed invocation or delegation is no longer valid for this owner. Send fresh credentials and try again.',
                },
                { status: 401 },
              );
            return await readOwnerTaskCard(c, sessionId, taskId);
          } catch (err) {
            // Logged and classified like `app.onError` does for the native
            // GET; the tool error carries a fixed message, never the
            // exception text.
            return taskCardReadFailure(
              logShellFailure('POST /action-interactions/mcp', requestId, err),
              requestId,
            );
          }
        },
        (error) =>
          console.warn(
            `[shell] POST /action-interactions/mcp: MCP request refused or failed (request ${requestId}): ${errorText(error)}`,
          ),
      );
      c.header('Cache-Control', 'private, no-store');
      return response;
    });
  }
  app.post('/action-interactions/dispatch', async (c) => {
    const parsed = CheckDispatchSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      return c.json(
        { code: 'invalid_request', message: 'Invalid dispatch binding' },
        400,
      );
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const result = await userStub(c.env, identity.userDid).checkDispatch(
      identity,
      parsed.data,
    );
    if (result.ok)
      return new Response(result.value, {
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        },
      });
    return c.json(
      { code: result.code, message: result.message },
      result.status === 403 ? 403 : 409,
    );
  });
  app.post('/action-interactions/claim-dispatch', async (c) => {
    const parsed = CheckClaimDispatchSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      return c.json(
        { code: 'invalid_request', message: 'Invalid claim dispatch binding' },
        400,
      );
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const result = await userStub(c.env, identity.userDid).checkClaimDispatch(
      identity,
      parsed.data,
    );
    if (result.ok)
      return new Response(result.value, {
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        },
      });
    return c.json(
      { code: result.code, message: result.message },
      result.status === 403 ? 403 : 409,
    );
  });
  app.on(
    ['GET', 'POST', 'PATCH'],
    [
      '/action-interactions',
      '/action-interactions/:id',
      '/action-interactions/:id/:operation',
    ],
    async (c) => {
      try {
        // Every request is parsed before a user object is addressed.
        const identity = identityOf(c.get('auth'), c.req.raw.headers);
        if (c.req.method === 'GET') {
          const read = parseInteractionRead(
            c.req.query('sessionId'),
            c.req.param('id'),
            c.req.param('operation'),
          );
          const result = await userStub(
            c.env,
            identity.userDid,
          ).readActionInteraction(
            identity,
            read.sessionId,
            read.id,
            c.req.query('view') === 'references',
          );
          if (result.ok)
            return new Response(result.value, {
              headers: {
                'content-type': 'application/json',
                'cache-control': 'no-store',
              },
            });
          return c.json(
            { code: result.code, message: result.message },
            interactionStatus(result.status),
          );
        }
        const command = await parseInteractionCommand(
          c.req.raw,
          c.req.param('id'),
          c.req.param('operation'),
        );
        const result = await userStub(
          c.env,
          identity.userDid,
        ).actionInteraction(identity, command);
        if (result.ok)
          return new Response(result.value, {
            headers: {
              'content-type': 'application/json',
              'cache-control': 'no-store',
            },
          });
        return c.json(
          { code: result.code, message: result.message },
          interactionStatus(result.status),
        );
      } catch (error) {
        if (error instanceof ZodError)
          return c.json(
            { code: 'invalid_request', message: 'Invalid interaction request' },
            400,
          );
        if (error instanceof ActionInteractionError)
          return c.json(
            { code: error.code, message: error.message },
            interactionStatus(error.status),
          );
        throw error;
      }
    },
  );

  // What the owner object answers a proposal command with: the card; a
  // conflict (the card or the authority it was sealed on changed: the Portal
  // re-reads and retries, 409); or an authority read that failed and may
  // succeed later (503, with a generic message).
  const ProposalReply = z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), proposal: ActionProposalWireSchema }),
    z.object({
      ok: z.literal(false),
      error: z.string(),
      kind: z.enum(['conflict', 'unavailable']).default('conflict'),
    }),
  ]);
  const refusalStatus = (kind: 'conflict' | 'unavailable') =>
    kind === 'unavailable' ? 503 : 409;

  app.get('/action-proposals/:proposalId', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('Vary', 'Authorization');
    const parsed = ActionProposalIdSchema.safeParse(c.req.param('proposalId'));
    if (!parsed.success) return c.json({ error: 'Invalid proposal ID' }, 400);
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const proposal = await userStub(c.env, identity.userDid).actionProposal(
      identity,
      parsed.data,
    );
    if (!proposal) return c.json({ error: 'Proposal not found' }, 404);
    const result = ProposalReply.parse(JSON.parse(proposal));
    return result.ok
      ? c.json({ proposal: result.proposal })
      : c.json({ error: result.error }, refusalStatus(result.kind));
  });
  for (const operation of ['claim', 'reject', 'revoke', 'reconcile'] as const) {
    app.post(
      `/action-proposals/:proposalId/${operation}`,
      limitBody(4096),
      async (c) => {
        c.header('Cache-Control', 'private, no-store');
        c.header('Vary', 'Authorization');
        const id = ActionProposalIdSchema.safeParse(c.req.param('proposalId'));
        const body = await c.req.json().catch(() => null);
        const parsed = (
          operation === 'reconcile'
            ? z.union([
                ActionProposalReconcileSchema,
                TopicReceiptReferencesSchema,
              ])
            : ActionProposalClaimSchema
        ).safeParse(body);
        if (!id.success || !parsed.success)
          return c.json({ error: 'Invalid proposal command' }, 400);
        const identity = identityOf(c.get('auth'), c.req.raw.headers);
        try {
          const command =
            operation === 'reconcile'
              ? 'v' in parsed.data
                ? {
                    kind: 'topic-reconcile' as const,
                    input: TopicReceiptReferencesSchema.parse(parsed.data),
                  }
                : {
                    kind: operation,
                    ...ActionProposalReconcileSchema.parse(parsed.data),
                  }
              : {
                  kind: operation,
                  ...ActionProposalClaimSchema.parse(parsed.data),
                };
          const proposal = await userStub(
            c.env,
            identity.userDid,
          ).actionProposal(identity, id.data, command);
          if (!proposal) return c.json({ error: 'Proposal not found' }, 404);
          const result = ProposalReply.parse(JSON.parse(proposal));
          return result.ok
            ? c.json({ proposal: result.proposal })
            : c.json({ error: result.error }, refusalStatus(result.kind));
        } catch (error) {
          if (
            error instanceof ActionProposalConflict ||
            (error instanceof Error && error.name === 'ActionProposalConflict')
          )
            return c.json({ error: error.message }, 409);
          throw error;
        }
      },
    );
  }

  app.post(
    '/action-proposals/:proposalId/begin-step',
    limitBody(4096),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      c.header('Vary', 'Authorization');
      const id = ActionProposalIdSchema.safeParse(c.req.param('proposalId'));
      const body = BeginTopicStepSchema.safeParse(
        await c.req.json().catch(() => null),
      );
      if (!id.success || !body.success)
        return c.json({ error: 'Invalid topic step command' }, 400);
      const identity = identityOf(c.get('auth'), c.req.raw.headers);
      const raw = await userStub(c.env, identity.userDid).beginTopicStep(
        identity,
        id.data,
        body.data,
      );
      if (!raw) return c.json({ error: 'Proposal not found' }, 404);
      const response = z
        .discriminatedUnion('ok', [
          z.object({ ok: z.literal(true), result: BeginTopicStepResultSchema }),
          z.object({
            ok: z.literal(false),
            error: z.string(),
            kind: z.enum(['conflict', 'unavailable']).default('conflict'),
          }),
        ])
        .parse(JSON.parse(raw));
      return response.ok
        ? c.json(response.result)
        : c.json({ error: response.error }, refusalStatus(response.kind));
    },
  );

  // --- sessions ----------------------------------------------------------------
  app.post('/sessions', async (c) => {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const session = await userStub(c.env, identity.userDid).createSession(
      identity,
    );
    return c.json(session, 201);
  });
  app.get('/sessions', async (c) => {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const limit = c.req.query('limit')
      ? Number(c.req.query('limit'))
      : undefined;
    const offset = c.req.query('offset')
      ? Number(c.req.query('offset'))
      : undefined;
    const { sessions, total } = await userStub(
      c.env,
      identity.userDid,
    ).listSessions(identity, { limit, offset });
    // Node's `ListChatSessionsResponseDto`: `{ sessions, total }`.
    return c.json({ sessions, total });
  });
  app.delete('/sessions/:sessionId', async (c) => {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const ok = await userStub(c.env, identity.userDid).deleteSession(
      identity,
      c.req.param('sessionId'),
    );
    return ok
      ? c.json({ message: 'Session deleted successfully' })
      : c.json({ message: 'Session not found' }, 404);
  });

  app.use('/private-testing-reports/*', async (c, next) => {
    c.header('cache-control', 'no-store');
    if (
      c.env.NETWORK !== 'devnet' ||
      c.env.PRIVATE_TESTING_REPORTS_ENABLED !== 'true'
    )
      return c.json({ code: 'not_found' }, 404);
    if (c.get('auth')?.via !== 'invocation')
      return c.json({ code: 'invocation_required' }, 401);
    return next();
  });
  app.use(
    '/private-testing-reports/*',
    bodyLimit({
      maxSize: PRIVATE_TESTING_REPORT_BODY_BYTES,
      onError: (c) => c.json({ code: 'request_too_large' }, 413),
    }),
  );
  app.on(
    ['PUT', 'GET', 'POST'],
    [
      '/private-testing-reports/:operationId',
      '/private-testing-reports/:operationId/cancel',
      '/private-testing-reports/:operationId/result',
    ],
    async (c) => {
      const cancelling =
        c.req.routePath === '/private-testing-reports/:operationId/cancel';
      const result =
        c.req.routePath === '/private-testing-reports/:operationId/result';
      if (
        cancelling !== (c.req.method === 'POST') ||
        (result && c.req.method !== 'GET')
      )
        return c.json({ code: 'not_found' }, 404);
      const operationId = PrivateTestingReportOperationId.safeParse(
        c.req.param('operationId'),
      );
      if (!operationId.success) return c.json({ code: 'invalid_request' }, 400);
      let command: PrivateTestingReportCommand;
      if (c.req.method === 'PUT') {
        const parsed = PrivateTestingReportRequestSchema.safeParse(
          await c.req.json().catch(() => null),
        );
        if (!parsed.success) return c.json({ code: 'invalid_request' }, 400);
        command = { action: 'start', request: parsed.data };
      } else {
        command = {
          action: cancelling ? 'cancel' : result ? 'read-result' : 'read',
        };
      }
      const { userDid } = c.get('auth');
      const grant = c.req.header(PRIVATE_TESTING_REPORT_GRANT_HEADER);
      if (!grant) return c.json({ code: 'forbidden' }, 403);
      try {
        const response = await userStub(c.env, userDid).privateTestingReport(
          userDid,
          operationId.data,
          command,
          grant,
        );
        if (!response.ok)
          return c.json({ code: response.code }, response.status);
        if (result) {
          return 'receipt' in response
            ? c.json(response.receipt)
            : c.json({ code: 'unavailable' }, 503);
        }
        const status =
          'snapshot' in response &&
          PrivateTestingReportStatusSchema.safeParse(response.snapshot.status);
        return status && status.success
          ? c.json({ operationId: operationId.data, status: status.data })
          : c.json({ code: 'unavailable' }, 503);
      } catch {
        return c.json({ code: 'unavailable' }, 503);
      }
    },
  );

  app.use('/topic-deliverables/*', async (c, next) => {
    if (c.env.TOPIC_DELIVERABLES_ENABLED !== 'true')
      return c.json({ message: 'Not found.' }, 404);
    if (c.get('auth')?.via !== 'invocation')
      return c.json({ message: 'A signed invocation is required.' }, 401);
    return next();
  });
  app.use(
    '/topic-deliverables/*',
    bodyLimit({
      maxSize: TOPIC_DELIVERABLE_BODY_BYTES,
      onError: (c) => c.json({ message: 'Request is too large.' }, 413),
    }),
  );
  app.on(
    ['PUT', 'GET', 'POST'],
    [
      '/topic-deliverables/:operationId',
      '/topic-deliverables/:operationId/cancel',
    ],
    async (c) => {
      const cancelling =
        c.req.routePath === '/topic-deliverables/:operationId/cancel';
      if (cancelling !== (c.req.method === 'POST'))
        return c.json({ message: 'Not found.' }, 404);
      const operationId = TopicOperationId.safeParse(
        c.req.param('operationId'),
      );
      if (!operationId.success)
        return c.json({ message: 'Invalid operation ID.' }, 400);
      let command: TopicDeliverableCommand;
      if (c.req.method === 'PUT' || cancelling) {
        const parsed = TopicDeliverableRequestSchema.safeParse(
          await c.req.json().catch(() => null),
        );
        if (!parsed.success)
          return c.json({ message: 'Invalid deliverable request.' }, 400);
        command = {
          action: cancelling ? 'cancel' : 'start',
          request: parsed.data,
        };
      } else {
        command = { action: 'read' };
      }
      const auth = c.get('auth');
      const result = await userStub(c.env, auth.userDid).topicDeliverable(
        identityOf(auth, c.req.raw.headers),
        operationId.data,
        command,
      );
      return result.ok
        ? c.json(result.snapshot)
        : c.json({ message: result.message }, result.status);
    },
  );

  // --- artefacts (owner) ---------------------------------------------------------
  app.get('/artifacts/:artifactId', async (c) => {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const artifactId = c.req.param('artifactId');
    const artifact = ARTIFACT_ID_RE.test(artifactId)
      ? await userStub(c.env, identity.userDid).artifact(identity, artifactId)
      : null;
    return artifact
      ? c.json(artifact)
      : c.json({ statusCode: 404, message: 'Artefact not found' }, 404);
  });
  app.delete('/artifacts/:artifactId', async (c) => {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const artifactId = c.req.param('artifactId');
    const revoked =
      ARTIFACT_ID_RE.test(artifactId) &&
      (await userStub(c.env, identity.userDid).revokeArtifact(
        identity,
        artifactId,
      ));
    return revoked
      ? c.json({ revoked: true })
      : c.json({ statusCode: 404, message: 'Artefact not found' }, 404);
  });

  // --- messages ----------------------------------------------------------------
  app.post('/messages/abort', limitBody(ABORT_BODY_BYTES), async (c) => {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const body = (await c.req.json().catch(() => ({}))) as {
      sessionId?: string;
    };
    if (!body.sessionId)
      return c.json({ message: 'sessionId is required' }, 400);
    const success = await userStub(c.env, identity.userDid).abortTurn(
      body.sessionId,
      identity,
    );
    return c.json({ success });
  });
  app.get('/messages/:sessionId', async (c) => {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const messages = await userStub(c.env, identity.userDid).listMessages(
      identity,
      c.req.param('sessionId'),
    );
    return new Response(
      withFeedbackCapability(`{"messages":${messages}}`, !!opts.feedback),
      { headers: { 'content-type': 'application/json' } },
    );
  });
  // Anonymous feedback on one completed Agent reply (src/feedback/submit.ts).
  app.post(
    '/messages/:sessionId/:messageId/feedback',
    bodyLimit({
      maxSize: FEEDBACK_BODY_MAX_BYTES,
      onError: (c) =>
        c.json({ statusCode: 413, message: 'request entity too large' }, 413),
    }),
    async (c) => {
      if (!opts.feedback) {
        const off = feedbackFailure(
          404,
          'FEEDBACK_DISABLED',
          'Anonymous feedback is not enabled on this oracle',
        );
        return c.json(off.body, off.status);
      }
      const identity = identityOf(c.get('auth'), c.req.raw.headers);
      const result = await submitFeedback({
        options: opts.feedback,
        user: userStub(c.env, identity.userDid),
        identity,
        sessionId: c.req.param('sessionId'),
        messageId: c.req.param('messageId'),
        body: await c.req.json<unknown>().catch(() => undefined),
        clientIp: c.req.header('cf-connecting-ip'),
        ipLimiter: c.env.FEEDBACK_RATE_LIMIT ?? c.env.RATE_LIMIT,
        log: console,
      });
      return c.json(result.body, result.status);
    },
  );
  // One turn-aligned page of the transcript (docs/plans/transcript-paging.md):
  // the newest `limit` turns, the turns `before=` a cursor, or what came
  // `after=` one. The legacy listing above stays the whole transcript.
  app.get('/sessions/:sessionId/messages', async (c) => {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const parsed = parseTranscriptPageQuery(c.req.query());
    if (!parsed.ok)
      return c.json({ statusCode: 400, message: parsed.message }, 400);
    const page = await userStub(c.env, identity.userDid).listMessagesPage(
      identity,
      c.req.param('sessionId'),
      parsed.options,
    );
    if (!page.ok)
      return c.json({ statusCode: page.status, message: page.message }, 400);
    return new Response(withFeedbackCapability(page.json, !!opts.feedback), {
      headers: { 'content-type': 'application/json' },
    });
  });

  // --- durable runs (docs/plans/durable-runs.md) -------------------------------
  // The session's active run, if any: a client that reloads asks this first,
  // then re-joins the run's stream.
  app.get('/sessions/:sessionId/run', async (c) => {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const run = await userStub(c.env, identity.userDid).sessionRun(
      identity,
      c.req.param('sessionId'),
    );
    return c.json({ run });
  });
  // Every active run of the caller's chats (task runs excluded, no
  // `partialText`), oldest first: a client's chat lists poll it to show
  // which chats are busy. Registered before `/runs/:runId`, which would
  // otherwise take `active` for a run id.
  app.get('/runs/active', async (c) => {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const runs = await userStub(c.env, identity.userDid).activeRuns(identity);
    return c.json({ runs });
  });
  // Re-join a run's SSE stream after a cursor (`?after=<seq>`, the `id:` of
  // the last frame the client saw). Frames after it are replayed, then the
  // live tail until `done`. A run that ended replays and closes at once.
  app.get('/runs/:runId', async (c) => {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const after = c.req.query('after') ?? '0';
    const res = await userStub(c.env, identity.userDid).fetch(
      `https://user-oracle/runs/${encodeURIComponent(c.req.param('runId'))}?after=${encodeURIComponent(after)}`,
      { headers: { 'x-identity': JSON.stringify(identity) } },
    );
    const headers = new Headers(res.headers);
    headers.set(
      'access-control-expose-headers',
      'x-request-id, x-run-id, x-run-status',
    );
    return new Response(res.body, { status: res.status, headers });
  });
  // The cap bounds the memory one request can pin (see turn-body-cap.ts); it
  // is enforced before the body is read, with the status and message Node's
  // body parser uses.
  app.post(
    '/messages/:sessionId',
    limitBody(MAX_TURN_BODY_BYTES),
    async (c) => {
      const identity = identityOf(c.get('auth'), c.req.raw.headers);
      // Who pays for this turn, when the client says so: checked here, and a
      // bad one refuses the turn (never "no billing delegation"). It goes to
      // the user object beside the identity, never inside it, so it can only
      // reach this turn and is never stored as the person's delegation.
      const billingHeader = c.req.raw.headers.get(BILLING_DELEGATION_HEADER);
      let billing: BillingDelegation | undefined;
      if (billingHeader !== null) {
        const checked = await validateBillingDelegation(
          billingHeader,
          c.get('auth'),
          authConfigFromEnv(c.env),
        );
        // Our resolver could not check it: a retryable 503, never the
        // token's fault and never "absent".
        if (!checked.ok && checked.unavailable)
          return c.json(
            {
              statusCode: 503,
              code: BILLING_DELEGATION_UNAVAILABLE,
              message: `The billing delegation could not be checked right now; try again shortly (${checked.error})`,
              retryable: true,
              details: {
                retryAfterSeconds: BILLING_DELEGATION_RETRY_AFTER_SECONDS,
              },
            },
            503,
            { 'Retry-After': String(BILLING_DELEGATION_RETRY_AFTER_SECONDS) },
          );
        if (!checked.ok)
          return c.json(
            {
              statusCode: 400,
              code: BILLING_DELEGATION_INVALID,
              message: `Invalid billing delegation: ${checked.error}`,
            },
            400,
          );
        billing = checked.delegation;
      }
      const sessionId = c.req.param('sessionId');
      const body = await c.req.text();
      // Node accepts a client-supplied `requestId` (correlates the SSE events
      // with the client's own bookkeeping); fall back to a fresh UUID.
      const requestId = clientRequestId(body) ?? crypto.randomUUID();
      // The user object owns the turn; it returns either an SSE stream or JSON.
      // We pass the raw body through so attachments/tools/agActions survive.
      const res = await userStub(c.env, identity.userDid).fetch(
        `https://user-oracle/turn/${encodeURIComponent(sessionId)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-request-id': requestId,
            'x-identity': JSON.stringify(identity),
            ...(billing
              ? { [TURN_BILLING_DELEGATION_HEADER]: JSON.stringify(billing) }
              : {}),
          },
          body,
        },
      );
      const headers = new Headers(res.headers);
      headers.set('x-request-id', requestId);
      headers.set('access-control-expose-headers', 'x-request-id');
      return new Response(res.body, { status: res.status, headers });
    },
  );

  // --- delegation (room-state persisted, for header-less Matrix turns) -----------
  app.post('/delegation', limitBody(DELEGATION_BODY_BYTES), async (c) => {
    const auth = c.get('auth');
    const body = (await c.req.json().catch(() => ({}))) as { raw?: string };
    const raw = body.raw ?? auth.delegation;
    if (!raw) return c.json({ message: 'raw delegation is required' }, 400);
    // What is stored here authorizes header-less turns long after this
    // request, so it gets the header's checks: for this oracle, issued by
    // the caller, with a bounded expiry — and that expiry is the token's,
    // never a value the client states beside it.
    const checked = await validateDelegation(raw, authConfigFromEnv(c.env));
    if (!checked.ok)
      return c.json(
        { message: `Invalid UCAN delegation: ${checked.error}` },
        400,
      );
    if (checked.userDid !== auth.userDid)
      return c.json(
        { message: 'The delegation was not issued by the authenticated user' },
        403,
      );
    const room = await gateway(c.env).resolveUserRoom(auth.userDid);
    if (!room) return c.json({ message: 'No oracle room for this user' }, 404);
    const { expiration } = checked;
    // The Node runtime's `DelegationStore` record, in its compressed
    // room-state envelope, so a user can move between runtimes without
    // re-authorising (`updatedAt` is required by Node's schema).
    await gateway(c.env).sendStateEvent(
      room.roomId,
      'ixo.room.state',
      JSON.stringify(
        await encodeRoomStateContent({
          raw,
          issuer: auth.userDid,
          audience: c.env.ORACLE_DID,
          expiration,
          updatedAt: new Date().toISOString(),
        }),
      ),
      'ucan_delegation',
    );
    // The user's object caches the delegation for header-less (Matrix)
    // turns; hand it the new one so it takes effect immediately rather
    // than when the cached copy expires (Node's cacheDelegation semantics).
    await userStub(c.env, auth.userDid)
      .setDelegation(auth.userDid, raw, expiration)
      .catch((err: unknown) => {
        console.warn(
          `[shell] could not push the deposited delegation to ${auth.userDid}'s object: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    return c.json({ ok: true, expiration });
  });
  app.get('/delegation', async (c) => {
    const auth = c.get('auth');
    const room = await gateway(c.env).resolveUserRoom(auth.userDid);
    if (!room) return c.json({ authorized: false });
    const raw = await gateway(c.env).getRoomStateEvent(
      room.roomId,
      'ixo.room.state',
      'ucan_delegation',
    );
    const state = raw
      ? ((await decodeRoomStateContent(JSON.parse(raw) as unknown)) as {
          raw?: string;
          expiration?: number;
        } | null)
      : null;
    const exp =
      typeof state?.expiration === 'number' ? state.expiration : undefined;
    const authorized =
      Boolean(state?.raw) &&
      (exp === undefined || exp > Math.floor(Date.now() / 1000));
    // The stored delegation's capabilities, so a client can tell an older
    // delegation (minted before a capability existed — e.g. the file-storage
    // grant the owner copy needs) from a current one and re-authorize.
    let capabilities: DelegatedCapability[] | undefined;
    if (authorized && state?.raw) {
      try {
        capabilities = await listDelegationCapabilities(state.raw);
      } catch (err) {
        console.warn(
          `[shell] stored delegation for ${auth.userDid} could not be parsed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return c.json({
      authorized,
      ...(exp !== undefined && { expiration: exp }),
      ...(capabilities !== undefined && { capabilities }),
    });
  });
  app.delete('/delegation', async (c) => {
    const auth = c.get('auth');
    const room = await gateway(c.env).resolveUserRoom(auth.userDid);
    if (room)
      await gateway(c.env).sendStateEvent(
        room.roomId,
        'ixo.room.state',
        JSON.stringify(await encodeRoomStateContent({})),
        'ucan_delegation',
      );
    // Node's revokeDelegationForUser clears the cache so downstream minting
    // stops NOW, not at the cache TTL. Same here: drop the object's copy.
    await userStub(c.env, auth.userDid)
      .clearDelegation(auth.userDid)
      .catch((err: unknown) => {
        console.warn(
          `[shell] could not clear ${auth.userDid}'s cached delegation: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    return c.json({ ok: true });
  });

  // --- byo-llm (bring-your-own-credential LLMs) --------------------------------
  // The user's object owns the credentials (secrets service, refresh state),
  // so every route is proxied there — same pattern as streaming turns. The
  // shell only short-circuits the disabled case so stray requests never boot
  // a Durable Object.
  app.use('/byo-llm/*', limitBody(BYO_LLM_BODY_BYTES));
  app.all('/byo-llm/*', async (c) => {
    if (c.env.BYO_LLM_ENABLED !== 'true') {
      return c.req.method === 'GET' && c.req.path === '/byo-llm/status'
        ? c.json({ enabled: false, providers: [] })
        : c.json(
            {
              statusCode: 404,
              message:
                'Bring-your-own-credential LLMs are not enabled on this oracle',
            },
            404,
          );
    }
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    const url = new URL(c.req.raw.url);
    const method = c.req.method.toUpperCase();
    const init: RequestInit = {
      method,
      headers: {
        'content-type': 'application/json',
        'x-identity': JSON.stringify(identity),
      },
    };
    if (method !== 'GET' && method !== 'HEAD') init.body = await c.req.text();
    const res = await userStub(c.env, identity.userDid).fetch(
      `https://user-oracle${url.pathname}${url.search}`,
      init,
    );
    return new Response(res.body, { status: res.status, headers: res.headers });
  });

  // --- debug / operator routes (enabled with ORACLE_DEBUG_ROUTES=true) -------------
  app.use('/debug/*', async (c, next) => {
    if (c.env.ORACLE_DEBUG_ROUTES !== 'true')
      return c.json({ statusCode: 404, message: 'Not found' }, 404);
    return next();
  });
  app.use('/debug/*', limitBody(DEBUG_BODY_BYTES));
  // The gateway-wide routes act on the one gateway every user depends on
  // (stop, restart, reset, rotate, every user's outbox). With
  // ORACLE_OPERATOR_DIDS set only those DIDs may call them; unset, any
  // authenticated caller may (local and devnet drills).
  app.use('/debug/matrix/*', async (c, next) => {
    const operators = operatorDids(c.env);
    if (operators && !operators.has(c.get('auth').userDid))
      return c.json(
        { statusCode: 403, message: 'Operator routes are restricted' },
        403,
      );
    return next();
  });
  app.get('/debug/storage', async (c) =>
    c.json(await userStub(c.env, c.get('auth').userDid).storageStatus()),
  );
  app.post('/debug/storage/flush', async (c) =>
    c.json(await userStub(c.env, c.get('auth').userDid).flushToOwnerStore()),
  );
  app.post('/debug/storage/tier-flush', async (c) => {
    const body: unknown = await c.req.json().catch(() => ({}));
    const rec = typeof body === 'object' && body !== null ? body : {};
    const force = Reflect.get(rec, 'force') === true;
    const max = Number(Reflect.get(rec, 'maxSegments'));
    return c.json(
      await userStub(c.env, c.get('auth').userDid).tierFlush({
        force,
        ...(Number.isInteger(max) && max > 0 && { maxSegments: max }),
      }),
    );
  });
  app.post('/debug/storage/reset', async (c) =>
    c.json(
      await userStub(c.env, c.get('auth').userDid).resetWorkingCopy(
        identityOf(c.get('auth'), c.req.raw.headers),
      ),
    ),
  );
  app.post('/debug/object/abort', async (c) => {
    try {
      await userStub(c.env, c.get('auth').userDid).debugAbortObject();
    } catch (err) {
      // The abort tears the object down under the call: that rejection is
      // the expected signal. Anything else (an older build without the
      // method, a transport error) is a real failure.
      if (!isAbortRejection(err))
        return c.json({ aborted: false, error: errorText(err) }, 500);
    }
    return c.json({ aborted: true });
  });
  app.get('/debug/memory-schema', async (c) => {
    const userDid = c.get('auth').userDid;
    return c.json(await userStub(c.env, userDid).debugMemorySchema(userDid));
  });
  app.get('/debug/sessions/:sessionId', async (c) => {
    const userDid = c.get('auth').userDid;
    const row = await userStub(c.env, userDid).debugSession(
      userDid,
      c.req.param('sessionId'),
    );
    return row
      ? c.json(row)
      : c.json({ statusCode: 404, message: 'Session not found' }, 404);
  });
  app.get('/debug/tasks', async (c) =>
    c.json(
      await userStub(c.env, c.get('auth').userDid).tasksStatus(
        c.get('auth').userDid,
      ),
    ),
  );
  app.get('/debug/realtime', async (c) =>
    c.json(await userStub(c.env, c.get('auth').userDid).realtimeStatus()),
  );
  app.get('/debug/runs', async (c) =>
    c.json(await userStub(c.env, c.get('auth').userDid).runsStatus()),
  );
  // The context budget a model gets on this user's object (window origin,
  // thresholds, saved-result store stats). `?model=` defaults to the
  // deployment's main model; `?byoProvider=` resolves a BYO-native id.
  app.get('/debug/context', async (c) => {
    const identity = identityOf(c.get('auth'), c.req.raw.headers);
    return c.json(
      await userStub(c.env, identity.userDid).contextStatus(
        identity,
        c.req.query('model') || undefined,
        c.req.query('byoProvider') || undefined,
        c.req.query('session') || undefined,
      ),
    );
  });
  app.post('/debug/reauth-prompt/reset', async (c) => {
    await userStub(c.env, c.get('auth').userDid).debugResetReauthThrottle();
    return c.json({ reset: true });
  });
  app.get('/debug/delegation', async (c) =>
    c.json(
      await userStub(c.env, c.get('auth').userDid).delegationStatus(
        c.get('auth').userDid,
      ),
    ),
  );
  app.post('/debug/matrix/rotate-device', async (c) =>
    c.json(await gateway(c.env).rotateDevice('operator')),
  );
  app.get('/debug/matrix/outbox', async (c) =>
    c.json({ rows: await gateway(c.env).listOutbox() }),
  );
  // Drill: post a custom event into the caller's own room under a
  // caller-pinned transaction id. The same id twice returns the same event
  // (the homeserver deduplicates per device), which is what makes a
  // best-effort post retried across a gateway restart land once.
  app.post('/debug/matrix/event', async (c) => {
    const parsed = DebugEventBody.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      return c.json(
        { error: 'expected { type: string, content: object, txnId?: string }' },
        400,
      );
    const room = await gateway(c.env).resolveUserRoom(c.get('auth').userDid);
    if (!room) return c.json({ error: 'no room for this user' }, 404);
    const { type, content, txnId } = parsed.data;
    const eventId = await gateway(c.env).sendEvent(
      room.roomId,
      type,
      JSON.stringify(content),
      txnId === undefined ? {} : { txnId },
    );
    return c.json({ roomId: room.roomId, eventId });
  });
  app.post('/debug/matrix/abort', async (c) => {
    try {
      await gateway(c.env).debugAbortObject();
    } catch (err) {
      if (!isAbortRejection(err))
        return c.json({ aborted: false, error: errorText(err) }, 500);
    }
    return c.json({ aborted: true });
  });
  app.post('/debug/matrix/restart', async (c) =>
    c.json(await gateway(c.env).restart()),
  );
  app.post('/debug/matrix/stop', async (c) => {
    await gateway(c.env).stop();
    return c.json({ stopped: true });
  });

  // --- plugin / host routes ------------------------------------------------------
  for (const route of opts.routes ?? []) {
    const path = route.path.startsWith('/') ? route.path : `/${route.path}`;
    const handler = async (c: {
      req: { raw: Request };
      env: OracleWorkerEnv;
      get: (key: 'auth') => AuthResult | undefined;
    }) => route.handler(c.req.raw, c.env, { auth: c.get('auth') ?? null });
    if (route.method === 'ALL') app.all(path, handler);
    else app.on(route.method, path, handler);
  }

  app.notFound((c) =>
    c.json(
      { statusCode: 404, message: `Cannot ${c.req.method} ${c.req.path}` },
      404,
    ),
  );
  app.onError((err, c) => {
    // Thrown on purpose with a status and a message meant for the client.
    if (err instanceof HTTPException) return err.getResponse();
    if (err instanceof ChannelError)
      return c.json(channelErrorBody(err), err.status);
    const requestId = errorRequestId(c.req.header('x-request-id'));
    // A cold boot that could not read the user's owner copy changed nothing.
    // Say precisely why: 503 + retryable for a transient store/VFS failure
    // (the object already retried with backoff), 403 for a missing
    // `ixo:filesystem` delegation or rejected credentials, where retrying
    // cannot help and the client must act.
    const failure = logShellFailure(
      `${c.req.method} ${loggedRoute(c)}`,
      requestId,
      err,
    );
    if (failure) {
      return c.json(
        {
          statusCode: failure.httpStatus,
          code: failure.code,
          message: failure.message,
          retryable: failure.retryable,
        },
        failure.httpStatus,
      );
    }
    // Anything else may carry internals (SQL, homeserver or Blocksync error
    // text, room ids): the client gets a generic message and the id that
    // finds the details in the log.
    return c.json(
      { statusCode: 500, message: 'Internal server error', requestId },
      500,
      {
        'x-request-id': requestId,
        'access-control-expose-headers': 'x-request-id',
      },
    );
  });

  return app;
}

/**
 * Logs an unexpected route failure (`route` is the method and route
 * pattern, never the concrete path) with its request id and reads back an
 * owner-copy failure, if that is what it was. The user object throws those
 * as an RPC envelope (a plain Error on this side); `parseOwnerCopyFailure`
 * reads the class, the envelope or the raw store errors alike.
 */
function logShellFailure(
  route: string,
  requestId: string,
  err: unknown,
): OwnerCopyFailure | null {
  console.error(`[shell] ${route} failed (request ${requestId}):`, err);
  return parseOwnerCopyFailure(err);
}

/** Fixed texts for an MCP tool error: the owner-copy messages carry store details. */
const OWNER_COPY_TOOL_MESSAGES: Record<OwnerCopyErrorCode, string> = {
  NO_VFS_DELEGATION:
    'Your oracle data cannot be loaded because your authorization for this oracle does not include file storage. Authorize the oracle again, then try again. Nothing was changed.',
  VFS_AUTH_FAILED:
    "Your oracle data cannot be loaded because your file storage rejected the oracle's credentials. Nothing was changed.",
  OWNER_COPY_UNAVAILABLE:
    'Your oracle data could not be loaded from your file storage. Nothing was changed; please try again in a moment.',
};

/**
 * The MCP task-card tool's answer to a read that threw: the same code,
 * status and retryable distinction as the native route's `app.onError`
 * answer, a fixed message and the request id that finds the log line.
 */
function taskCardReadFailure(
  failure: OwnerCopyFailure | null,
  requestId: string,
): Response {
  if (failure)
    return Response.json(
      {
        code: failure.code,
        message: OWNER_COPY_TOOL_MESSAGES[failure.code],
        retryable: failure.retryable,
        requestId,
      },
      { status: failure.httpStatus },
    );
  return Response.json(
    { code: 'internal_error', message: 'Internal server error', requestId },
    { status: 500 },
  );
}

const REQUEST_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

/** The client's `x-request-id` when it is a sane opaque token, else a fresh one. */
function errorRequestId(header: string | undefined): string {
  return header && REQUEST_ID_RE.test(header) ? header : crypto.randomUUID();
}

/** The body's `requestId` when it is a sane opaque token; null otherwise. */
function clientRequestId(rawBody: string): string | null {
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (parsed && typeof parsed === 'object') {
      const id = (parsed as { requestId?: unknown }).requestId;
      if (typeof id === 'string' && REQUEST_ID_RE.test(id)) return id;
    }
  } catch {
    // not JSON — the user object reports the malformed body
  }
  return null;
}

/**
 * The route pattern a request matched (`/messages/:sessionId`), never the
 * concrete path: a path carries session and message ids, and a log line
 * that pairs them with the caller's DID could tie an anonymous feedback
 * submission to its author. In a middleware `c.req.routePath` is the
 * middleware's own `*`, so the handler's pattern (the last match) is used.
 */
function loggedRoute(c: Parameters<typeof routePath>[0]): string {
  return routePath(c, -1) || '(unmatched)';
}

function identityOf(auth: AuthResult, headers: Headers): TurnIdentity {
  return {
    userDid: auth.userDid,
    ucanDelegation: auth.delegation,
    ucanDelegationExpiration: auth.delegationExpiration,
    timezone: headers.get('x-timezone') ?? undefined,
  };
}

export function userStub(env: OracleWorkerEnv, userDid: string) {
  const id = env.USER_ORACLE.idFromName(
    userObjectName(userDid, env.ORACLE_DID),
  );
  return env.USER_ORACLE.get(id);
}

export function gateway(env: OracleWorkerEnv) {
  const id = env.MATRIX_GATEWAY.idFromName(env.ORACLE_DID);
  return env.MATRIX_GATEWAY.get(id);
}

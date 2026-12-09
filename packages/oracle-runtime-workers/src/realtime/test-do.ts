/**
 * Test-only Durable Object driving `RealtimeEndpoint` inside workerd: real
 * Hibernatable WebSockets (`acceptWebSocket`, `webSocketMessage`, …), the
 * real `SessionEventRouter` fan-out, and a scripted authenticator. Bound as
 * `REALTIME_TEST` by `test/wrangler.test.jsonc`. Not part of the runtime.
 */
import { DurableObject } from 'cloudflare:workers';
import { SessionEventRouter } from '../do/ambient';
import type {
  FrontendCallParams,
  FrontendWaitingFor,
} from '../plugin-api/types';
import type { AuthOutcome } from '../shell/auth';
import {
  RealtimeEndpoint,
  socketAttachmentBytes,
  type RealtimeStatus,
} from './realtime-endpoint';

export const TEST_GOOD_TOKEN = 'good-token';
/** Holds this handshake open until the test releases authentication. */
export const TEST_HELD_TOKEN = 'held-token';
/** A CONNECT carrying only this delegation authenticates as the bare-delegation fallback does. */
export const TEST_BARE_DELEGATION = 'bare-delegation';
/** As long as a real `did:ixo:ixo1…` (51 characters): the attachment budget test depends on it. */
export const TEST_USER_DID = `did:ixo:ixo1${'realtimeuser'.padEnd(38, '0')}`;
export const TEST_MISSING_SESSION = 'missing-session';
/** A session whose ownership lookup fails (the user's database is unavailable). */
export const TEST_BROKEN_SESSION = 'broken-session';

export type CallOutcome =
  | { ok: true; value: unknown }
  | {
      ok: false;
      error: string;
      /** The error class's name when it is not a plain `Error` (e.g. `FrontendCallNotSentError`). */
      errorName?: string;
    };

async function outcomeOf(call: Promise<unknown>): Promise<CallOutcome> {
  try {
    return { ok: true, value: await call };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      ...(err instanceof Error && err.name !== 'Error'
        ? { errorName: err.name }
        : {}),
    };
  }
}

export class RealtimeTestDO extends DurableObject {
  private endpoint: RealtimeEndpoint | null = null;

  private readonly router = new SessionEventRouter();

  private readonly requestedAlarms: number[] = [];

  private readonly drained: Array<{ sessionId: string; userDid: string }> = [];

  private readonly warnings: string[] = [];

  private readonly sseFrames: Array<{
    eventName: string;
    payload: Record<string, unknown>;
  }> = [];

  /** Caller ids whose call reported its dispatch (`onDispatched`), in order. */
  private readonly dispatchReports: string[] = [];

  private authentications = 0;
  private releaseAuthentication!: () => void;
  private readonly heldAuthentication = new Promise<void>((resolve) => {
    this.releaseAuthentication = resolve;
  });

  /** The endpoint's park deadline (`configure`); the runtime default when unset. */
  private parkTimeoutMs: number | undefined;

  private get realtime(): RealtimeEndpoint {
    this.endpoint ??= new RealtimeEndpoint({
      ctx: this.ctx,
      ...(this.parkTimeoutMs !== undefined
        ? { parkTimeoutMs: this.parkTimeoutMs }
        : {}),
      requestAlarm: (at) => {
        this.requestedAlarms.push(at);
      },
      onSessionDrained: (sessionId, userDid) => {
        this.drained.push({ sessionId, userDid });
      },
      authenticate: async (auth): Promise<AuthOutcome> => {
        this.authentications += 1;
        if (auth.invocation === TEST_HELD_TOKEN) {
          await this.heldAuthentication;
          return {
            ok: true,
            auth: { userDid: TEST_USER_DID, via: 'invocation' },
          };
        }
        return auth.invocation === TEST_GOOD_TOKEN
          ? { ok: true, auth: { userDid: TEST_USER_DID, via: 'invocation' } }
          : !auth.invocation && auth.ucanDelegation === TEST_BARE_DELEGATION
            ? {
                ok: true,
                auth: {
                  userDid: TEST_USER_DID,
                  delegation: TEST_BARE_DELEGATION,
                  via: 'delegation',
                },
              }
            : {
                ok: false,
                status: 401,
                error: 'Invalid UCAN invocation: nope',
              };
      },
      sessionExists: (_userDid, sessionId) =>
        sessionId === TEST_BROKEN_SESSION
          ? Promise.reject(new Error('user database unavailable'))
          : Promise.resolve(sessionId !== TEST_MISSING_SESSION),
      router: this.router,
      logger: {
        log: () => undefined,
        warn: (msg: string) => {
          this.warnings.push(msg);
        },
      },
    });
    return this.endpoint;
  }

  override fetch(request: Request): Promise<Response> {
    return Promise.resolve(
      this.realtime.handleUpgrade(request, new URL(request.url)),
    );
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

  override async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    this.realtime.onError(ws, error);
  }

  // ── test surface ─────────────────────────────────────────────────────────

  /** Set the park deadline; call before anything else touches the endpoint. */
  async configure(o: { parkTimeoutMs: number }): Promise<void> {
    if (this.endpoint)
      throw new Error('configure before the endpoint is built');
    this.parkTimeoutMs = o.parkTimeoutMs;
  }

  async parkedFor(sessionId: string): Promise<FrontendWaitingFor | null> {
    return this.realtime.frontend.parkedFor(sessionId);
  }

  /** Each socket's persisted attachment, measured as the endpoint's budget measures it. */
  async attachmentSizes(): Promise<number[]> {
    return this.realtime.hub.entries().map(({ socket, attachment }) => {
      const persisted: unknown = socket.deserializeAttachment();
      if (JSON.stringify(persisted) !== JSON.stringify(attachment))
        throw new Error('persisted attachment differs from the hub');
      return socketAttachmentBytes(attachment);
    });
  }

  /** Emit a runtime event the way `ctx.emit.*` does (through the router). */
  async emitForSession(
    sessionId: string,
    eventName: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    this.router.emit(eventName, { ...payload, sessionId });
  }

  /**
   * Outcome objects rather than rejections: a promise rejected inside the
   * object is reported by the test pool as an unhandled error even when the
   * test awaits it.
   */
  async callBrowserTool(params: FrontendCallParams): Promise<CallOutcome> {
    return outcomeOf(this.realtime.frontend.callBrowserTool(params));
  }

  async callAgAction(params: FrontendCallParams): Promise<CallOutcome> {
    return outcomeOf(this.realtime.frontend.callAgAction(params));
  }

  /** A browser tool call that records when it reports its dispatch. */
  async callBrowserToolReporting(
    params: FrontendCallParams,
  ): Promise<CallOutcome> {
    return outcomeOf(
      this.realtime.frontend.callBrowserTool({
        ...params,
        onDispatched: () => this.dispatchReports.push(params.toolCallId),
      }),
    );
  }

  async dispatched(): Promise<string[]> {
    return [...this.dispatchReports];
  }

  /**
   * A browser tool call whose turn aborts — `before` it is made, right
   * `after` it was made (sent, or parked when no socket can run it; the
   * send is synchronous inside the call), or `afterMs` later. An
   * AbortSignal cannot cross the RPC boundary, so the controller lives here.
   */
  async callBrowserToolAborted(
    params: FrontendCallParams,
    when: 'before' | 'after' | { afterMs: number },
  ): Promise<CallOutcome> {
    const controller = new AbortController();
    if (when === 'before') controller.abort();
    const call = this.realtime.frontend.callBrowserTool({
      ...params,
      signal: controller.signal,
    });
    if (when === 'after') controller.abort();
    else if (typeof when === 'object')
      setTimeout(() => controller.abort(), when.afterMs);
    return outcomeOf(call);
  }

  /** Record what the session's SSE sinks receive (an in-flight turn's stream). */
  async watchSse(sessionId: string): Promise<void> {
    this.router.register(sessionId, {
      emit: (eventName, payload) => {
        this.sseFrames.push({ eventName, payload });
      },
    });
  }

  /** Event name and `toolCallId` of each frame the SSE sinks received. */
  async sseEvents(): Promise<
    Array<{ eventName: string; toolCallId: string | null }>
  > {
    return this.sseFrames.map(({ eventName, payload }) => ({
      eventName,
      toolCallId:
        typeof payload.toolCallId === 'string' ? payload.toolCallId : null,
    }));
  }

  async hasClient(sessionId: string): Promise<boolean> {
    return this.realtime.frontend.hasClient(sessionId);
  }

  async canDispatch(
    sessionId: string,
    kind: 'browser' | 'agui',
    toolName: string,
  ): Promise<boolean> {
    return this.realtime.frontend.canDispatch(sessionId, kind, toolName);
  }

  async status(): Promise<RealtimeStatus> {
    return this.realtime.status();
  }

  /** One alarm-driven heartbeat round; returns when the next one is due. */
  async pingTick(): Promise<number | null> {
    return this.realtime.pingTick();
  }

  /**
   * Simulate the object waking from hibernation: the endpoint instance is
   * gone, the next use rebuilds it from `ctx.getWebSockets()` and the
   * attachments — exactly what a real wake does.
   */
  async simulateWake(): Promise<number> {
    this.endpoint = null;
    return this.realtime.status().sockets;
  }

  /**
   * Age every socket's heartbeat bookkeeping by `ms` (rewrites the
   * attachment), so a tick sees it as if that much time had passed.
   */
  async ageSockets(ms: number): Promise<void> {
    for (const { socket, attachment } of this.realtime.hub.entries()) {
      this.realtime.hub.update(socket, {
        lastPongAt: attachment.lastPongAt - ms,
        ...(attachment.lastPingAt !== undefined
          ? { lastPingAt: attachment.lastPingAt - ms }
          : {}),
      });
    }
  }

  /**
   * Move every socket's open time `ms` into the past (rewrites the
   * attachment), as if the handshake had started that much earlier.
   */
  async ageOpenedAt(ms: number): Promise<void> {
    for (const { socket, attachment } of this.realtime.hub.entries())
      this.realtime.hub.update(socket, { openedAt: attachment.openedAt - ms });
  }

  /** The alarm requests the endpoint made (next heartbeat deadlines). */
  async alarmRequests(): Promise<number[]> {
    return [...this.requestedAlarms];
  }

  async finishHeldAuthentication(): Promise<void> {
    this.releaseAuthentication();
  }

  /** How many times the endpoint asked the authenticator to validate a CONNECT. */
  async authenticationCount(): Promise<number> {
    return this.authentications;
  }

  /** Every warning the endpoint logged, in order. */
  async loggedWarnings(): Promise<string[]> {
    return [...this.warnings];
  }

  /** Sessions whose last authenticated socket went away, in order. */
  async drainedSessions(): Promise<
    Array<{ sessionId: string; userDid: string }>
  > {
    return [...this.drained];
  }
}

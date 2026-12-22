# Operations

What an operator needs to run an oracle: the routes, what the status fields
mean, how the gateway and the user objects behave over their lifetime, and
the runbook for the failures we have seen.

## Routes

Public (UCAN-authenticated unless noted):

| Route                                                                           | Purpose                                                                                                                             |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`, `GET /`                                                          | Liveness (no auth). `/health` also advertises `frontendTools`, the [frontend bridge](frontend-bridge.md) version.                   |
| `GET /health/matrix`                                                            | No auth. `{ running }` from the gateway's memory: 200 when true, 503 otherwise. Reads no storage.                                   |
| `GET /matrix/status`, `POST /matrix/start`                                      | No auth, each rate-limited per client IP. Gateway status; start the sync loop (idempotent).                                         |
| `GET /models`                                                                   | Priced platform models (no auth; `Cache-Control: public, max-age=300, stale-while-revalidate=3600`).                                |
| `POST/GET /sessions`, `DELETE /sessions/:id`                                    | Sessions; a `GET` row carries `activeRun` while the session has an active run.                                                      |
| `POST /messages/:id` (SSE or JSON), `GET /messages/:id`, `POST /messages/abort` | Turns and transcripts.                                                                                                              |
| `GET /sessions/:id/messages`                                                    | One turn-aligned page of a transcript ([paging](#transcript-paging)).                                                               |
| `GET /sessions/:id/run`, `GET /runs/:runId?after=<seq>`                         | Whether a session has an active run; re-join a run's frames after a cursor ([durable runs](#turns-durable-runs)).                   |
| `GET /sessions/:id/next-prompt`, `GET /next-prompt?language=<tag>`              | The message the person is likely to send next, for an empty composer ([next-prompt suggestions](#next-prompt-suggestions)).         |
| `GET /runs/active`                                                              | Every active run of the caller's chats, for a chat list's live status ([durable runs](#turns-durable-runs)).                        |
| `POST /channels/turn`                                                           | IXO Channels ingress, own channel UCAN policy; refusals carry a `code` ([channels](channels.md#errors)).                            |
| `PUT/GET /topic-deliverables/:operationId`, `POST …/:operationId/cancel`        | Owner-only Topic deliverables (`TOPIC_DELIVERABLES_ENABLED=true`, else 404; [architecture](architecture.md#topic-deliverable-api)). |
| `POST /action-interactions/mcp`                                                 | MCP tool `get_task_card` ([`taskCardMcp`](action-interactions.md#owner-task-cards-over-mcp), `ACTION_INTERACTIONS_ENABLED`).        |
| `POST/GET/DELETE /delegation`                                                   | The user's deposited UCAN delegation.                                                                                               |
| `GET /socket.io/*`                                                              | The realtime channel (websocket transport only).                                                                                    |
| `/byo-llm/*`                                                                    | Bring-your-own-credential lane (`BYO_LLM_ENABLED`).                                                                                 |
| `GET /user-preferences`                                                         | The user's stored preferences.                                                                                                      |
| `GET /a/:id`, `GET /a/:id/data`                                                 | Artefact links (no auth): the viewer page and the ciphertext.                                                                       |
| `GET /artifacts/:id`, `DELETE /artifacts/:id`                                   | The caller's artefact: its canonical copy; revoke its link.                                                                         |
| `POST /messages/:sessionId/:messageId/feedback`                                 | Anonymous feedback on one completed Agent reply (when configured).                                                                  |

Every other route needs a UCAN invocation (`src/shell/auth.ts`), and each
authenticated request then spends one unit of the caller's `RATE_LIMIT`
budget (see [configuration](configuration.md#wrangler-config)); the
`GET /runs/active` poll spends a budget of its own (`poll` key), and so do
the two next-prompt routes (`suggest` key).

- **Body caps.** The shell refuses an oversized body with 413 before it
  reads it (`bodyLimit`): `POST /messages/:id` 256 KiB
  (`MAX_TURN_BODY_BYTES`), `POST /delegation`, `/byo-llm/*` and `/debug/*`
  64 KiB each, `POST /messages/abort` 4 KiB. `POST /messages/:id` also
  type-checks every body field it reads; a wrong type is a 400
  (`src/do/turn-body.ts`), and `null` in an optional top-level field counts
  as absent (`message` is still required).
- **Errors.** An unexpected failure answers 500 with
  `{ statusCode: 500, message: 'Internal server error', requestId }` and the
  same id in `x-request-id`. The detail is only in the log line
  `[shell] <method> <path> failed (request <id>): …`. The id is the
  client's `x-request-id` when that header is a plain token of 1–128
  characters, else a fresh UUID. Owner-copy failures keep their own codes
  (see [user objects](#user-objects-and-the-owner-copy)), and so do errors a
  route throws on purpose with a status.
- **Refused credentials.** The shell authenticates before the request
  reaches the user object, so a 401 from it means nothing was processed;
  the owner-copy 403s (`NO_VFS_DELEGATION`, `VFS_AUTH_FAILED`) are refused
  before anything is written too. With a valid invocation, a delegation
  that fails validation is ignored rather than refused (the request goes
  on without it). `@ixo/oracles-client-sdk` repeats a refused request in
  two stages — a fresh invocation, then a fresh delegation and invocation —
  including a turn's `POST /messages/:id` (never repeated once accepted)
  and the socket CONNECT; it does not renew for `VFS_AUTH_FAILED`. A new
  delegation seen in `x-ucan-delegation` replaces the user object's stored
  copy (`meta:delegation`), which header-less turns mint from.
- **Billing delegation of a turn.** `POST /messages/:sessionId` accepts an
  optional `x-ucan-billing-delegation`: a UCAN delegation (base64 CAR, the
  `x-ucan-delegation` encoding) whose facts say who pays for that turn (the
  Companion's billing plugin reads `billTo`; the runtime never reads facts
  or capabilities). Absent, nothing changes. Present, the shell checks it
  like `x-ucan-delegation` (signatures of the whole chain, this oracle as
  audience, chain bounds, an effective expiry that is required and not
  passed) and also requires that the request was authenticated by a signed
  invocation whose signer issued it, an expiry on EVERY UCAN of the chain
  (the billing engine refuses a source token without one), at least 30
  minutes of life left when the turn starts
  (`MIN_BILLING_DELEGATION_LIFETIME_SECONDS`; nothing re-checks it later and
  the engine refuses an expired token, so a turn admitted on a nearly dead
  one could never be billed; the Companion billing plugin enforces the same
  30 minutes), and at most 16 KiB of token. Revocation is NOT checked: no
  revocation checker is configured, as for `x-ucan-delegation`; the expiry
  is what bounds the token. The Portal should mint it for days and renew it
  when under an hour is left. A bad one refuses the turn before the user
  object is asked:
  `400 {"statusCode":400,"code":"billing_delegation_invalid","message":"Invalid billing delegation: <reason>"}`
  — never "no billing delegation", and a 400 so clients do not renew their
  credentials for it. A DID of its chain that cannot be resolved right now
  (Blocksync down, timing out or answering an error: `@ixo/ucan`'s
  `DID_RESOLUTION_UNAVAILABLE`) is our outage, not a bad token:
  `503 {"statusCode":503,"code":"billing_delegation_unavailable","message":"The billing delegation could not be checked right now; try again shortly (<reason>)","retryable":true,"details":{"retryAfterSeconds":5}}`
  with `Retry-After: 5`; the same message can be sent again. Concurrent
  requests with one token on a cold cache each verify the chain (a running
  verification is never shared between requests); only the verdict is
  cached. A
  valid one rides on that turn's request only: it is
  never written to `meta:delegation` and never changes
  `ctx.user.ucanDelegation`; plugins see it as `ctx.user.billingDelegation`
  (`{ raw, issuer, audience, expiration, facts }`) on the turn gate, request
  admission, the agent's tools and middlewares, `onModelCall` and
  `onTurnUsage` of that turn, and nowhere else (other turns of the person,
  Matrix, channel and task turns, wakes and model calls outside a turn).
  It is stored with the run, so a queued attempt or one resumed after the
  object restarts keeps it, and it is taken out of the run row in the
  transaction that closes the run (also for a run closed as interrupted;
  a close whose write failed leaves the row active, and the recovery that
  closes it on the next boot takes the token out then). While a run is
  open its row (`turn_runs.request`) holds the raw token, and the user's
  SQLite file is what the daily owner copy exports: the owner-copy export
  has no per-table or per-column exclusion (it is the whole database file),
  so an owner copy written while a team turn runs contains that token. It
  is the person's own token, in their own encrypted copy, next to the
  personal delegation the same rows already carry (`turn.identity`), and it
  expires. Other routes ignore the header.
- **Socket upgrades.** `GET /socket.io/*` is unauthenticated until the
  socket.io CONNECT packet. Before any user object is addressed, the shell
  requires `userDid` to be a W3C DID of at most 512 characters (else 400)
  and limits upgrades per client IP (429). The rest is in
  [Realtime channel](#realtime-channel).

Operator routes, enabled by `ORACLE_DEBUG_ROUTES=true` (otherwise 404).
Every one of them needs a UCAN invocation. The per-user routes act on the
caller's own user object. The `/debug/matrix/*` routes act on the one
gateway every user shares (stop, restart, abort, rotate-device, outbox,
event): with `ORACLE_OPERATOR_DIDS` set, a caller whose DID is not on that
list gets `403 Operator routes are restricted` before the gateway is
addressed; unset, any authenticated caller may use them. Set it wherever
`ORACLE_DEBUG_ROUTES=true` is not a private test deployment (see
[configuration](configuration.md#ops-and-misc)).

| Route                                                                          | Purpose                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /debug/storage`, `POST /debug/storage/flush`, `POST /debug/storage/reset` | The caller's working copy: sizes, generations, flush state, chunk cache, the R2 page tier (`tier`); force a flush (an evicted object boots first); wipe and reload (an object that never booted is booted for the caller first).                     |
| `POST /debug/storage/tier-flush`                                               | Run one R2 page-tier eviction pass now; body `{ "force": true }` evicts every clean chunk regardless of recency, `{ "maxSegments": n }` caps the pass.                                                                                               |
| `GET /debug/sessions/:id`                                                      | Raw session row (`lastProcessedCount` included) plus `threadMessages` / `summaryMessages` / `toolMessages` — whether the thread's agent context was condensed.                                                                                       |
| `GET /debug/tasks`                                                             | The caller's task records, the open (unfinished) runs and the object's current alarm.                                                                                                                                                                |
| `GET /debug/runs`                                                              | Recent durable runs with their tool marks, segment counts, attempts and live state, the write claims and the tool lanes' occupancy ([durable runs](#turns-durable-runs)).                                                                            |
| `GET /debug/context?model=<id>&session=<id>`                                   | The context-window resolution and derived thresholds for a model; with `session`, that session's context counters ([context budgets](#turns-context-budgets)); always a `userContext` block ([user-context prefetch](#turns-user-context-prefetch)). |
| `GET /debug/realtime`                                                          | Sockets, heartbeat deadline, pending browser calls, parked calls, live timers with creation stacks.                                                                                                                                                  |
| `GET /debug/delegation`, `GET /debug/memory-schema`                            | What header-less turns mint from; the memory engine's tool schema as delivered.                                                                                                                                                                      |
| `POST /debug/matrix/restart`, `POST /debug/matrix/stop`                        | Gateway stop / restart.                                                                                                                                                                                                                              |
| `POST /debug/matrix/rotate-device`                                             | Log the bot in as a new device (old one retired).                                                                                                                                                                                                    |
| `GET /debug/matrix/outbox`                                                     | Pending durable sends without bodies (thread id, sizes, attempts).                                                                                                                                                                                   |
| `POST /debug/matrix/event`                                                     | Post `{ type, content, txnId? }` into the caller's own room; the same `txnId` twice returns the same event id. For transaction-id drills.                                                                                                            |
| `POST /debug/object/abort`                                                     | Reset the caller's user object the way a platform host drain does (in-flight turns die, storage survives). For reset-safety tests.                                                                                                                   |
| `POST /debug/reauth-prompt/reset`                                              | Forget when the last `delegation_required` prompt was posted (the 6 h throttle), so a drill can trigger the next one.                                                                                                                                |
| `POST /debug/matrix/abort`                                                     | Reset the gateway object the same way (sync loop and in-flight turns die; outbox, inbox and crypto snapshot survive). For reset-safety tests.                                                                                                        |

## The gateway

### Lifecycle

The gateway starts lazily on the first request (or `POST /matrix/start`) and
stays loaded: the SDK's keep-alive alarm holds the object while it is active
and re-arms itself, and the cron trigger is the safety net. A deploy
replaces the object; the next request boots the new one. Boot timings on
devnet (42 rooms): a fresh device 1.2 s (crypto init plus 100 one-time-key
uploads), a restart that resumes from the persisted sync token 0.23 s.

There is no initial sync. The first start of an account on an object lists
`/joined_rooms` and syncs with a filter that excludes every room; later
starts send `since=<token>`. A room that had more events than one sync
carries is caught up through `/messages` with a durable cursor, so messages
sent while the gateway was down are answered after the restart (the matrix
step "gateway restart: … catch-up" pins it). `MATRIX_BACKFILL_MAX_EVENTS`
caps that replay per room when an oracle should not answer a long backlog.

### Status fields worth watching

`GET /matrix/status` is the SDK's `BotStatus` plus the gateway's own turn
bookkeeping. The part that scans the gateway's storage (rooms, outbox,
catch-up and crypto counts, channel memory, the inbox) is cached for 5 s,
and the cache is dropped when the bot starts or stops. `turns` and
`ingestPending` are always live. The route has no auth, so the shell limits
it per client IP:

| Field                                                                                             | Meaning                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `running`, `syncState`, `lastSyncAt`, `syncs`, `syncFailures`, `syncLoops`                        | The sync loop. `syncFailures` climbing = homeserver trouble. `syncLoops` is 1 while running (2 only during a device rotation); more is a leaked loop (fixed in bot SDK 0.7.1).                                                                  |
| `deviceId`, `deviceRotations`, `resumedSync`                                                      | The current device; rotations since the object was created; whether this start resumed from a token.                                                                                                                                            |
| `instanceId`, `instanceUptimeMs`                                                                  | A changing instance id with a short uptime means the object was killed or redeployed (see below).                                                                                                                                               |
| `lastStart` (`restoreMs`, `cryptoInitMs`, `syncMs`, `totalMs`)                                    | Timings of the last boot.                                                                                                                                                                                                                       |
| `joinedRooms`, `invitedRooms`, `hotRooms`, `hotRoomEvictions`                                     | Rooms known; rooms fully built in memory (≤ `MATRIX_HOT_ROOMS`).                                                                                                                                                                                |
| `cryptoReady`, `secretStorageUnlocked`, `crossSigningReady`, `keyBackupVersion`                   | E2EE state; the backup version must be set for a fresh device to read history.                                                                                                                                                                  |
| `oneTimeKeys` (`uploads`, `keysUploaded`, `serverCount`)                                          | A healthy client tops up to ~50–100 at boot and then idles; continuous uploads = the runaway described below.                                                                                                                                   |
| `cryptoStoreBytes`, `cryptoStoreTransactions`, `wasmHeapBytes`                                    | Store size; retained fake-indexeddb transactions (a handful at most); crypto WASM heap.                                                                                                                                                         |
| `sendQueue` (`inFlight`, `waiting`, `durableRows`, `sendsSinceBoot`)                              | Encryption gate occupancy; outbox rows still pending; sends since this instance booted.                                                                                                                                                         |
| `sendScheduler` (`queued`, `inFlight`, `rooms`, `sent`, `failed`, `rateLimited`, `effectiveRate`) | The per-room scheduler; `rateLimited` must stay 0 under load.                                                                                                                                                                                   |
| `catchup` (`rooms`, `gaps`, `queuedEvents`, `activeRooms`), `backfilledEvents`                    | Catch-up work outstanding / done.                                                                                                                                                                                                               |
| `turns` (`inFlight`, `waiting`), `ingestPending`                                                  | Room turns running in user objects; debounce buffers about to become turns.                                                                                                                                                                     |
| `keepAlive` (`fuseMs`, `holding`, `fuseRearmsSinceBoot`, `fuseRearmFailuresSinceBoot`)            | The keep-alive fuse (`MATRIX_KEEPALIVE_FUSE_MS`): re-arm failures climbing means the alarm could not be kept ahead of a host drain.                                                                                                             |
| `unexpectedResets`, `lastUnexpectedReset`                                                         | Starts that followed a reset without a clean `stop()` (a deploy, an eviction, the isolate over 128 MB), with the previous instance's id and last liveness stamp.                                                                                |
| `interruptedFlushes`                                                                              | Crypto-store snapshot flushes a reset cut short (the next flush repeats them); `0` on a healthy object.                                                                                                                                         |
| `syncShrinks`, `pagesRefused`, `oversizedEvents`, `oversizedDecrypts`                             | Memory guards firing: `/sync` responses over `MATRIX_SYNC_BYTES_CAP`, catch-up pages over `MATRIX_PAGE_BYTES_CAP`, events skipped because they alone exceed the page cap, events refused by `MATRIX_MAX_DECRYPT_BYTES`. All `0` on a quiet bot. |
| `backupBulkRestore` (`version`, `total`, `imported`, `skipped`)                                   | Only with `MATRIX_BACKUP_BULK_RESTORE=true`: the first start imports the backup, later starts report `skipped: 'already-restored'`.                                                                                                             |
| `lastError`                                                                                       | The last start or sync error, if any.                                                                                                                                                                                                           |

### Sends: scheduling, outbox, poison rows

Outgoing messages go through the SDK's `PrioritySendScheduler`: one FIFO per
room, rooms in parallel (`MATRIX_SEND_CONCURRENCY`), `interactive` (session
markers, room replies, notices) before `background` (HTTP-turn replays), a
token bucket at the homeserver's per-sender limit (`MATRIX_SEND_RATE_PER_SECOND`,
`MATRIX_SEND_BURST`), 429s honoured with `retry_after_ms` and an adaptive
back-off. An encryption gate ahead of the scheduler bounds how many events
are being encrypted at once (memory). Configuring the rate is described in
[configuration](configuration.md#the-bots-send-rate).

Every send that is not consumed synchronously by its caller — replays, room
replies, notices, task deliveries — is written to the SQLite `send_queue`
table before it is scheduled and deleted on acknowledgement; on boot the
survivors are re-issued with their original transaction id, so a send whose
response was lost is deduplicated by the homeserver, never repeated. Rows
are never aged out: an outage of any length only delays them. Session
markers are the exception — their event id becomes the session id, so they
are not replayed; the user object retries the marker with the same
transaction id for ~30 s (`src/do/gateway-retry.ts`) instead, and if every
attempt fails the create fails.

### Best-effort room posts

Three posts the user object makes are best-effort by design (Node fires and
forgets them too): the room mirror of every HTTP turn (the user message and
the reply, threaded under the session's marker), the `ixo.action.log` audit
event of every browser tool / AG-UI action (identifiers and status only —
never the arguments or the result body, see
[frontend bridge](frontend-bridge.md)), and the `delegation_required`
prompt a Matrix turn posts when the user has no usable delegation. On Workers
the gateway object is replaced on every deploy and can be drained mid-turn,
so each of these is now retried across a restart for ~30 s
(`src/do/gateway-retry.ts`) and kept alive past the request under
`waitUntil`. The mirror is serialised per session and sent with the
transaction id `replay-<session>-<request>-<u|o>`, so a response lost to a
reset is deduplicated by the homeserver and a reply never overtakes the
message it answers (`src/do/room-mirror.ts`). The two custom events are sent
under a transaction id minted once per post and kept for the life of the
retry loop (`sendEvent` takes one since `@ixo/matrix-bot-workers-sdk` 0.4.0),
so a response lost between the homeserver's ack and the reply to the gateway
is deduplicated as well — a retried post lands once.

The prompt's 6-hour throttle (`UCAN_REAUTH_PROMPT_THROTTLE_SECONDS`) is
stamped only after the homeserver accepted the event
(`src/do/reauth-prompt.ts`); a prompt lost to a restart is therefore posted
on the user's next message instead of being suppressed for the whole window.
`POST /debug/reauth-prompt/reset` forgets the stamp for drills.

A turn that dies mid-way (an object reset, a provider error, the user's
stop) leaves committed checkpoint steps with no dirty mark — the mark is set
at the end of a turn. On boot the object compares the file's write
generation with the generation it last uploaded and marks the copy dirty when
the file moved on (`src/do/boot-dirty.ts`, one batched storage read per
boot), so the next flush carries those steps and a later reload from the
system of record cannot drop them. A copy that was never uploaded is left to
its first completed turn.

### Turns: what is and is not on the wire

Three things the SSE stream (`src/do/sse-stream.ts`) decides per event:

- model events tagged `lc_source: 'summarization'` (the summarization
  middleware condensing the thread) or `internal` (a sub-agent's inner
  turn) are dropped — neither their text nor their reasoning is a
  `message` / `reasoning` frame; only the outermost agent's model output
  streams;
- a tool call whose arguments failed the tool's schema comes back from
  LangChain's `toolRetryMiddleware` as an error `ToolMessage` (not as
  `on_tool_error`): it is forwarded as `tool_call` with `status: 'error'`
  and `error: <message>`, and logged as `[tool-retry] tool call rejected by
the tool schema: …` — grep the tail for it when a model keeps "creating"
  things that never appear;
- a tool that threw is `status: 'error'` from `on_tool_error`, as before.

A `tool_call` / `action_call` frame's `args` are the tool's own arguments as
the model sent them (`tool_call` adds `toolName`), e.g.
`{ city: 'Paris', toolName: 'get_weather' }`. Before `@langchain/core` 1.2.12
they arrived as `{ input: '<arguments as a JSON string>', toolName }`.

`GET /messages/:id` lists the thread's full history from the saver, not the
agent's live context: after the summarization middleware condensed the
context, every earlier message still lists (Node parity) and only the
summary message itself is hidden. `GET /debug/sessions/:id` reports the
counts.

Every listed message (both routes) carries `createdAt`, ISO 8601: the
saver's first-save stamp (`additional_kwargs.timestamp`, the value the
listing is ordered by). For the user's message that is the turn's admission
time — on a Matrix turn, after the inbox debounce, not the event's
`origin_server_ts`; for a reply it is the time its model step was first
checkpointed, so a reply's time is its own and later saves never move it.
Messages imported from a Node owner copy written before August 2026 can
share one time: that saver re-stamped every message on every save.

### Turns: threads are sessions

A room message is answered inside a thread, never in the main timeline, and
the thread is the session — the Node runtime's rule, kept exactly:

- A bare message roots a thread at itself; the reply opens the thread and
  the session id is the message's event id. The next bare message is a new
  thread and a new session.
- A message inside a thread continues the thread's session. A quote-reply
  from a client without native threads (`m.in_reply_to` only) is resolved up
  the reply chain to its thread root (`src/matrix/reply-chain.ts`; an
  unreachable ancestor ends the walk at the last event reached, as on Node).
- A Portal session's id is its marker event, its turns are mirrored into the
  marker's thread, and a reply typed inside that thread continues the Portal
  session. An HTTP turn on a room-born session is mirrored into its thread
  the same way. Nothing is mirrored into the main timeline.
- `GET /sessions` is scoped to the user's main oracle room (the room the
  alias names, resolved once per object instance): Portal sessions and the
  threads opened there. Threads in dedicated task rooms and in any other
  room the bot answers in stay out of the list, and task runs (`task:<id>`)
  are hidden wherever they deliver. A user without an oracle room sees every
  session.
- An earlier build of this runtime kept a room's main timeline as one
  session (`matrix:<roomId>`) and keyed threads as `thread:<root>`. On every
  boot the user object renames `thread:<root>` rows to `<root>` across the
  session-keyed tables (`src/do/session-id-migration.ts`, `[session-ids] …`
  log line; a root that already names a session — the Portal session the
  thread was mirrored from — keeps the old row as it is). `matrix:<roomId>`
  rows are left alone: their transcript stays readable, new room messages no
  longer continue them.

### Turns: the inbox

The outbox only exists once a reply exists. Between the SDK marking a room
message processed and the user object finishing the LLM turn there was
nothing durable, so a gateway reset in that window (a platform host drain,
observed nine times in 37 h on a 1,186-room gateway) lost the reply silently.
The gateway now writes every accepted message to the SQLite `turn_inbox`
table before anything waits on the network and deletes the row when the turn
ends: reply written to the outbox, empty reply, superseded, or the "try
again" notice posted. Every start that brings the bot up re-dispatches the
surviving rows through the ingest pipeline (`inbox replay: …` log line);
each replay is charged to the row and a row replayed `MAX_TURN_REPLAYS`
times gets the notice instead, so a message that kills the instance cannot
loop. `status.inbox` counts pending rows. A replay skips a row whose
message is still in the debounce window or already in a turn, so a start
in place (a device rotation starts the new device without a `stop()`)
does not offer it twice; a `stop()` drops the debounce buffers, so those
rows are replayed on the next start.

A replay never runs a turn twice. Room replies are sent with the transaction
id `reply-<event id>`, so a reply the dead incarnation had already handed to
the outbox or the homeserver is deduplicated server-side. The user object
keeps a ledger per Matrix event (`matrix_turns` in the user's SQLite):
an event it already answered returns the stored text without a model call,
one whose turn is still running attaches to it, and one it lost in a reset
of its own (tools may have run) is refused with a warning — the gateway posts
the notice and the user resends, exactly as before this change.

### Turns: durable runs

Every turn — HTTP, Matrix room, scheduled task — is a **run** the user
object records in its own SQLite before the first model call
(`turn_runs`), keeps notes on while it executes, and can pick up again
after a platform reset. The design is in `docs/plans/durable-runs.md`; what
an operator sees:

- **A run outlives its connection.** A browser that closes the tab does not
  stop the turn; only `POST /messages/abort`, a superseding message on
  the same session (`multitask: 'interrupt'`, the default; with
  `multitask: 'enqueue'` the new message waits its turn) or deleting the
  session does. The reply lands in the transcript either way.
- **One admission at a time per session.** The coordinator admits the
  messages of one session one after another, so two messages that arrive
  together never start two graph runs on one thread. A message that a later
  `interrupt` message supersedes while it waits is recorded `aborted` and
  never runs; its stream ends with its `done` frame. A superseded run gets
  5 s to wind down. A run still executing after that grace keeps running,
  and the new message is queued behind it instead of running beside it.
  Deleting a session first ends every run of it
  (`RunCoordinator.abortAllForSession`): the executing attempt is aborted,
  queued and recovering runs and messages still being admitted are closed
  `aborted`, and the rows are deleted once the attempt ended or the grace
  passed.
- **Stop.** `POST /messages/abort` stops the session's current message: its
  active run, a message still waiting in admission, and a message queued
  only because the run it superseded outlived the grace — each ends
  `aborted`. Messages sent with `multitask: 'enqueue'` behind the active
  run still start after it.
- **Every ending sends its frames.** A run that closes without its own
  `done` (an attempt that crashed, a recovering run that was aborted, a run
  whose deferrals used up the recovery cap) gets an `error` frame when it
  failed, then `done`, and its response streams close. A run counts as
  `aborted` only when its own abort signal fired: a provider or tool error
  that mentions "abort" or a timeout is a failure with an `error` frame.
- **Re-join.** Every SSE frame carries its sequence number as the `id:`
  field and the first frame is `run` `{ runId }` (also the `x-run-id`
  response header). `GET /runs/:runId?after=<seq>` replays the frames after
  the cursor from the packed segments (`turn_run_segments`, one row per
  ~2 s of output, deleted when the run ends) and stays attached until
  `done`. Frames whose segment write has not settled yet are served from
  memory, so a re-join that reads the store during a write misses nothing. `GET /sessions/:id/run` tells a reloading client whether a run is
  active. The `done` frame carries `runId`, `messageId` and, for a run that
  ended early, `aborted` / `interrupted` / `failed` and `partialText` — the
  reply text the runtime kept, which a client shows in place of whatever it
  had streamed. A re-join whose run ends while it reads the stored frames
  is answered as for an ended run: the frames read, the buffer's remaining
  frames without their `done`, and the trailer built from the closed row
  (status, `messageId`, `partialText`).
- **Which chats are busy.** `GET /runs/active` answers
  `{ runs: RunSummary[] }`: every queued, running or recovering run of the
  chats `GET /sessions` lists, oldest first (`startedAt`, then run id),
  whichever client sent the message (Portal, Matrix room, channel).
  - **Same chats as the session list.** Task runs (`task:<id>` sessions)
    are left out, and with a main oracle room only sessions in that room
    count (one `SELECT … WHERE session_id IN (…)` over the active runs'
    sessions). A run whose session has no row yet (a Matrix thread is
    recorded inside its first attempt) is placed by the room its stored
    request names; a Portal run without a row is listed. A user without a
    main room sees every chat, as `GET /sessions` lists every session then.
  - **Live state, no SQL.** The boot recovers every run a previous
    incarnation left (`recoverOrphans`), so afterwards every active row is
    a live run, and the coordinator's records are the answer: a run leaves
    the live map before its row is closed, so a just-ended (stopped,
    superseded) run never shows from a row that still says `running`. Only
    when the boot's recovery scan failed are the stored rows
    (`RunStore.listActive()`) merged in, live records winning.
  - **The summaries.** No `partialText` (it can be large; the session's own
    route still has it). `startedAt` is when the run's row was created and
    does not move when a queued run starts, so a dequeued run's elapsed
    time includes its wait. `lastSeq` is the row's, written when a run
    ends: not a live cursor. A session can have more than one entry (a
    running run and messages enqueued behind it).
  - **Waiting on the browser.** A running or recovering run whose turn has
    a browser tool or AG-UI action parked (no browser of the chat that can
    run it is connected, see [Realtime channel](#realtime-channel)) carries
    `waitingFor: { kind: 'browser' | 'agui', toolName, since }` — the
    session's oldest parked call, `since` when it was parked. It is the
    object's live realtime state, never stored, and is absent otherwise
    (never `null`); a queued run, or one that is over, never has it. The same field is on
    `GET /sessions/:id/run` and on `activeRun` of a session row. Opening
    the chat (its socket passing CONNECT) sends the call, and the next
    poll no longer shows it. Answering a listing never builds the realtime
    endpoint.
  - **On session rows.** The rows of `GET /sessions` carry the same summary
    as `activeRun` — the running or recovering run of the session, else
    its oldest queued one, the run `GET /sessions/:id/run` reports — from
    the live records once per page; the key is absent when the session has
    none.
  - **Cold objects.** `meta:runsMaybeActive` is written `false` by a boot
    that found nothing in flight and `true` before the first run row an
    instance creates (one write per instance, not per turn). A cold object
    whose flag is `false` answers `{ runs: [] }` without booting (no
    SQLite open, no owner-copy import) and without counting as access for
    the idle eviction; otherwise the poll boots the object like any
    request, and every poll of a booted object counts as access, so a tab
    left open keeps a busy user's object warm.
  - **Rate limit.** Polls spend their own budget on the `RATE_LIMIT`
    binding (key `<ORACLE_DID>|poll|<userDid>`), apart from the user's
    other requests, so a polling tab never pushes the user's messages into
    `429`. Clients poll at most every ~4 s while something runs and the
    tab is visible, every ~30 s otherwise, and not at all while it is
    hidden (100 requests per 60 s on the Companion: one busy tab spends 15
    a minute). `@ixo/oracles-client-sdk`'s `useActiveRuns` does this; on an
    older runtime, where the path reaches `GET /runs/:runId` and answers
    404 `Run active not found`, it probes again every 10 min.
  - **Stop.** A row's Stop is `POST /messages/abort` with its session id.
    The route boots the object first (so a run only the store knew after a
    reset is recovered, then stopped) and answers once the runs it stopped
    have ended — out of the live records, rows closed — or after the 5 s
    supersede grace, so the client's next poll sees the chat idle.
- **What a client does with a resumed attempt.** A recovered attempt is
  announced with `run` `{ resumed: true, attempt, partialLength }`. The
  frames of each attempt live in their own sequence space (attempt _n_
  numbers from _n_ × 2³², `turn_runs.generation`), so a cursor from before
  the reset — even one pointing at frames that were streamed but never
  packed — is below everything the new attempt emits and a re-join misses
  nothing. Those unpacked frames are the one thing a reset loses (at most
  `RUN_SEGMENT_FLUSH_MS` of text): the model continues from what was
  packed, so the client cuts the text it shows back to `partialLength`
  characters before appending the continuation. `@ixo/oracles-client-sdk`
  does this (`streamRun`, `useChat().run`); a plain SSE consumer that
  ignores `partialLength` may show a repeated fragment after a restart.
- **Reset mid-turn.** A reset leaves the row `running`. The next boot — the
  next request, or the keep-alive alarm the run re-arms every ~15 s —
  schedules a recovery attempt (5 s, then 15 s, 30 s, 60 s), restores the
  partial output, and resumes the graph from the last checkpoint with no new
  input. A checkpoint newer than the one seen at the previous attempt counts
  as progress and resets the counter; four attempts without progress close
  the run as `interrupted` with the friendly "try again" notice and the
  partial text kept on the row. The tail shows `[runs] <id> attempt N in
S s`, `resuming`, and the terminal `finished|aborted|interrupted|failed`.
- **Recoveries in all.** Progress resets only that counter. A run is
  recovered at most 8 times in all (`RUN_RECOVERY_TOTAL_ATTEMPTS`, counted
  by the row's `generation`, which nothing resets); the boot after the
  eighth closes it `interrupted` the same way
  (`[runs] <id>: recovered 8 time(s) in all (cap 8); closing as
interrupted`). This ends the loop of a turn that resets the isolate on
  every step: one checkpoint, then the next model call exceeds the memory
  limit, so every attempt counts as progress and the run would otherwise be
  resumed until its client gave up. At about 55 s per reset the cap is
  reached in about 8 minutes, inside the channel gateway's 10-minute run
  deadline. Every surface then gets a clean failure: the channel `turn`
  answer says `status: 'interrupted'` with no text, and the gateway sends
  its failure message ("Something went wrong and I couldn't answer that.
  Please try again in a few minutes."); a Matrix room gets the "interrupted,
  try again" notice; the Portal stream ends with an `error` frame
  (`kind: 'interrupted'`) and `done` with `interrupted: true`. A run that
  resumes a few times still finishes. Deferred attempts
  (`RunAttemptDeferred`) do not restart the object and are not counted.
- **Side effects run at most once.** `turn_tool_marks` records every tool
  call before it executes (`started`) and when it returns (`done`). On a
  resumed attempt a started, unfinished **write** call is not executed
  again: the model gets "outcome unknown, verify before repeating".
  **Read** calls (declared `effect: 'read'` by the plugin or, for a browser
  tool, by the client's declaration, MCP `readOnlyHint`, or the
  `list/get/find/search/read/preview/…` naming convention, snake case
  `get_entity` or camel case `getEntity`) run again. Undeclared tools are
  writes. A sub-agent's inner tool calls are marked too; the sub-agent call
  itself is a write. A browser tool or AG-UI action also records in its
  mark when the call reached a browser socket (`sent_at`): one still
  parked when the object reset never left it, so it runs again whatever
  its effect (`[tool-marks] <tool> (<id>) was parked and never sent to a
browser …; running it again`). A sent one follows the read / write rule
  ([frontend bridge](frontend-bridge.md#on-workers-restarts-and-hibernation)).
  Marks written before the column existed count as sent.
- **Finished calls keep their result.** The main agent runs each tool call
  of a step as its own graph task (`createAgent` `version: 'v2'`, as the
  sub-agents do), so a call's result is checkpointed as a pending write as
  soon as it returns. A step reset after some of its calls finished resumes
  with only the unfinished ones: a finished write keeps its real result (no
  "outcome unknown"), a finished read is not run again; the marks above
  apply to the calls that were in flight. Each task carries only its tool
  call, not a copy of the state (measured: 3 compact task packets of
  ~310 bytes each and about 2 KB more written per three-call turn than with
  one task for all calls, the same heap). A step checkpointed by a build
  with one tools task for every call (`v1`) and resumed on this one still
  runs as one task, under the marks alone.
- **Task runs.** A scheduled run cut off by a reset is resumed like any
  other and its result delivered once by the scheduler
  (`completeRecoveredRun`); it is closed as interrupted only after the
  recovery cap.
- **Request admission.** Before the agent is built, a fresh run records
  the disposition `admitting` in its stored request and offers the turn to
  the plugins' admission handlers
  ([architecture](architecture.md#useroracledo--one-per-user-did)); the
  answer is stored as `direct-read` (text, title, message id) or `agent`.
  A reset during admission recovers as a fresh attempt with the turn's
  input; a recorded direct read is replayed, not asked again. A handler
  that throws or answers invalidly ends the run `failed`: an `error` frame
  with `kind: 'request_admission'`, `source: 'platform'`,
  `retryable: true` and a generic message, then `done` with
  `failed: true`; the user's message is not written to the transcript. The
  log line is `[user-do] turn <requestId>: admission failed: <message>`
  (`direct read failed` when a stored direct read could not be delivered);
  a handler over `REQUEST_ADMISSION_TIMEOUT_MS` logs
  `[user-do] request admission by <plugin> timed out after N ms; continuing as pass`.
- **Ordering.** A message sent with `multitask: 'enqueue'` waits behind
  the session's running turn _and_ behind one that is waiting for its
  recovery attempt; the session's turns never interleave. Each attempt
  records how it started (`LiveRun.attemptSource`: `begin` for a message
  just admitted, `dequeue`, or `recovery`); a queued or recovering run that
  is aborted while it is being started is closed instead of attempted.
- **Diagnostics.** `GET /debug/runs` lists recent runs with their marks,
  segment counts, attempts and the live state — per live run its
  `generation`, `lastSeq`, `packedSeq` (what a reset would keep) and
  subscriber count — the outstanding write claims (`claims`) and the
  object's tool lanes (`tools`, see
  [write claims](#write-claims-and-turn-usage)) (`ORACLE_DEBUG_ROUTES=true`). `POST /debug/object/abort`
  resets the object mid-turn; it is what the durable-runs drill uses.
- **Cost.** Rows written per turn: the run row and one update when it
  ends, which also stores the turn's usage; the end is one transaction
  (`RunStore.close`: the terminal update and the segment delete) and the
  coordinator keeps the record it wrote in memory instead of reading it
  back; one segment per `RUN_SEGMENT_FLUSH_MS` (2 s) of output plus one per
  settled tool result (a tool's start frame, the `run`, `router.update` and
  `error` frames and the text all ride the timer; `done` closes the last
  pack), each deleted at cutover; one mark and one update per tool call
  (a re-run read adds an update). A 10 s reply with four tool calls is
  ~25 rows. Alarms: the keep-alive re-arms the object's single alarm once
  per ~15 s of active turn (coalesced across runs and multiplexed with the
  scheduler, tier and idle alarms); the segment timer is in-memory. No
  loaded-time change: the model wait still happens inside the object. The
  boot pruning of ended runs and old write claims reads through
  `idx_turn_runs_updated` and `idx_turn_write_claims_started` (created with
  `CREATE INDEX IF NOT EXISTS` on the first boot that has them), at one
  index entry per run-row update.

### Turns: the loop limit

Cloudflare refuses a call once a request chain has looped back into the
Workers runtime 16 times. The refusal is the error `Subrequest depth limit
exceeded. This request looped back into the Workers runtime too many times.`
on a Durable Object RPC, and an HTTP `503` with the body `error code: 1019`
on a fetch to a Worker-backed host (OpenRouter, the memory engine). A Durable
Object's outgoing calls are charged to its newest in-flight incoming request,
so the gateway and a user object that keep calling each other ratchet each
other down. Measured on devnet (runtime 0.51.1, a user sending a message a
few seconds after each reply in one thread): the budget left when a turn
reached the user object went 13 → 9 → 14 (a user-object alarm happened to
be the newest request) → 10 → 6 → 2 → 0, four hops per turn (dispatch,
the turn's status-card post, closing the card gateway → user, its post back);
from then on every turn's gateway calls, memory lookup and model call were
refused in milliseconds and the user got `Sorry — something went wrong…`.
Mainnet hit it in Matrix rooms only (Nov 9–13 2026, three users, about 90
turns), never on Portal turns, which start from a browser request.

Since the fix, work the gateway hands to a user object — a room turn
(`runTurn` with an event id), closing a status card (`finishWorkStatus`), a
group summary (`summarizeGroupMessages`) — waits until an alarm invocation
of the user object has been delivered (`src/do/fresh-invocation.ts`): the
alarm is a top-level event with the full budget, and from then on the
work's calls are charged to it. The alarm hands the work a lease and keeps
itself open (`waitUntil`) until the lease ends. A wake armed only for the
gate re-arms the pending deadline and skips the full housekeeping tick (and
never boots a bare object). The room turn is claimed by event id before it
waits, so a gateway replay of the same message attaches to it.
`finishWorkStatus` answers the gateway at once and makes the card's closing
post in the background, so it never holds one of the gateway's turn slots.
The wait is normally a few milliseconds (devnet: the budget at the turn's
first call out was 16 on every turn, against 13 → 0 before).

Known limits:

- While an alarm handler of the object is running (a scheduled task's turn,
  a flush upload) no new alarm can be delivered: gateway work then runs
  where it is at once and logs `[loop-limit] an alarm handler is running; …`.
  If the alarm cannot be armed or does not come within 3 s it logs
  `[loop-limit] no alarm within 3000 ms for …` and also runs where it is.
- Between the gateway's call arriving and the alarm (milliseconds) that call
  is the object's newest request, so other work the object does in that
  window is charged to it. A Stop from the Portal for a room turn still
  waiting for its alarm finds no run to stop.

Safety nets and what the logs say:

- `[loop-limit] gateway.<method> was refused by Cloudflare's loop limit;
retrying once from a fresh invocation` — a user object → gateway call was
  refused and retried once after a new alarm. Only reads and sends that
  carry a transaction id (the homeserver deduplicates them) are retried: the
  same refusal can come back from a call the gateway itself made after it
  had started work. Calls that carry a stream are never retried.
- `[loop-limit] turn <requestId> (<client>) failed: …` — a turn still failed
  on a refusal (either form); the gateway posts the "Sorry — something went wrong…" notice
  in the thread and the gateway log line `turn <requestId> failed: <reason>`
  now carries the reason.
- Any other `Subrequest depth limit exceeded` / `error code: 1019` in the
  logs means a new call path back into the gateway or the user object that
  bypasses the gate: find who called whom (the gateway's `[matrix-bot] turn
…` line is logged inside the request it was charged to) and route the work
  through the gate.

### Next-prompt suggestions

With `NEXT_PROMPT_SUGGESTIONS=on` (default `off`) the small `routing` model
writes the one message the person is most likely to send next. Both routes
answer `{ "suggestion": string | null }` and are a 404 while the feature is
off, as on a runtime without them. A client offers the text as a draft in an
empty composer; nothing here sends it, and null is a normal answer.

- **After a reply** (`GET /sessions/:id/next-prompt`). Written in the
  background when a `portal` turn completes, from the thread's last 8 visible
  messages, and stored with the id of the reply it follows. The route waits
  for one still being written (10 s at most) and answers null once a newer
  message has made it stale. Reading it never calls a model. Task sessions,
  failed or aborted turns and turns that may not use platform models get none.
  A new turn in the session, or its deletion, ends a call still running.
- **In a new chat** (`GET /next-prompt`). Written when asked, from the
  person's memory context (the [first-turn prefetch](configuration.md#first-turn-memory-prefetch)
  and its cache) and their latest 6 chat titles. `language` is the language of
  the app: a BCP 47 tag of at most 35 characters, of which only the language,
  script and region are used (anything else is a 400). The answer is kept in
  the user object's storage for the person's day (their `x-timezone`), the
  language and the chat list it was written for, so a repeat request, on a
  sleeping instance too, costs one storage read and one local query: no
  gateway, memory engine, gate or model. It is written anew when the day, the
  language or the chat list changes, not when only the memory does. On a miss
  the gate is asked first, then the memory, then the model. One is written at
  a time; after a refusal or a failure the route answers null for 60 s without
  trying again. An answer written while the memory engine did not respond is
  offered but not kept.
- **What is never suggested.** The instruction forbids agreeing to anything
  that pays, signs, approves, sends or deletes, and answering for the person;
  that part is an instruction to a model, not a guarantee. The runtime itself
  drops any answer that is not one plain line of at most 160 characters, and
  any that carries a URL (with its scheme, a host opening with `www.`, or a
  host followed by a port, path, query or fragment), a markdown link or
  image, an email address, a Matrix id, a DID, a wallet address, a
  credential, a control, invisible or bidi character, or a joiner beside a
  Latin letter or a digit; these are looked for as written and with
  fullwidth forms folded and format characters removed. A bare host
  with nothing after it (`example.com`) is not told apart from a file name
  (`budget.xlsx`) and passes. A
  suggestion being written for a new chat while a chat is deleted is
  neither offered nor kept. Every message, memory and chat title is given to the
  model as one quoted string, so text in them cannot end its block or speak
  as another turn. A client must still treat the suggestion as untrusted
  text: put it in the composer for the person to read and edit, and never
  send it for them.
- **Errors.** Neither route answers an error for a suggestion that could not
  be read or written (gateway, memory engine, gate or model): the answer is
  `{ "suggestion": null }` and one `[next-prompt]` warning is logged.
- **Limits.** Both routes spend the `suggest` rate-limit budget, not the one
  chat turns use, and answer `Cache-Control: private, no-store`.
- **Cost.** One call per Portal reply, reported with that turn and paid by
  whoever pays for the turn (a team included); one per new chat, reported on
  its own and always the person's, never a team's ([usage metering](usage-metering.md)),
  purpose `next-prompt`. A person who chats on their own provider still gets
  this platform call after each Portal reply unless the gate answers
  `platformModels: 'deny'`.

### Transcript: paging

`GET /sessions/:id/messages?limit=20&before=<cursor>&after=<cursor>` reads a
session's transcript one turn-aligned page at a time
(`docs/plans/transcript-paging.md`); `GET /messages/:id` still returns the
whole transcript for older clients. A turn is a user message with everything
the agent did until the next one, so a tool result never lands in a different
page from the reply that called it. Cursors are message ids resolved to their
row position at query time (rowids move when a checkpoint rewrites the
thread's rows); an unknown cursor is a 400, an unknown session an empty page,
`limit` is clamped to 100. `after=` re-sends the turn the cursor split so a
client can fold the page in by message id. Cost: one indexed range read per
80 rows plus one lookup per cursor; nothing is written.

### Isolate memory: minify the bundle

Every Durable Object of a script shares that script's isolate, and the
isolate has 128 MB of heap. A large part of it is taken before any turn
runs, and it grows with the bundle: the runtime ships TypeScript source and
each oracle's own `wrangler deploy` bundles it, unminified unless the
oracle's config says otherwise. Every oracle should
set `"minify": true` in each of its wrangler configs (oracle and gateway
script); the package cannot set it for them. The reference configs in
`apps/qiforge-workers-example` do. Measured with wrangler 4.125.0:

| Script                                    | Upload, unminified      | Upload, minified        |
| ----------------------------------------- | ----------------------- | ----------------------- |
| Oracle (`wrangler.devnet.jsonc`)          | 34,400 KiB (gzip 7,113) | 20,965 KiB (gzip 5,588) |
| Gateway (`wrangler.gateway.devnet.jsonc`) | 11,633 KiB (gzip 2,821) | 9,429 KiB (gzip 2,519)  |

The oracle script's JS heap after boot and one `GET /health` in local
workerd (`wrangler dev`, read over the inspector with
`Runtime.getHeapUsage`, two runs each) went from 92.5–95.8 MB unminified to
64.8–64.9 MB minified. On the Companion oracle the same change took the
upload from 35 to 21 MB and the boot heap from about 87 to about 54 MB; a
WhatsApp thread of more than 90k tokens that had reset the isolate
(`Durable Object's isolate exceeded its memory limit and was reset`) then
compacted with no reset on devnet. The context budgets below bound what a
turn adds on top; minifying is what leaves them room.

Keep `"keep_names": true` (wrangler's default for `deploy` and `dev`; the
example configs state it explicitly). Minifying renames classes and
functions; `keep_names` restores their `.name`. LangChain's
`Serializable.lc_name()` falls back to the class name for classes that do
not override it, and the checkpoint serializer
(`src/sqlite/serialization.ts`) stores an `Error` subclass by its
`constructor.name`, so mangled names would end up in traces and in stored
checkpoints, and change from one deploy to the next. The exported Durable
Object classes keep their binding names either way (ES module exports are
never renamed). Turning `keep_names` off would save 417 KiB of upload and
about 2.5 MB of heap (62.4–62.8 MB): not worth the risk.

V8 keeps the bundle's source text in the isolate for as long as it runs,
and stores it with two bytes per character as soon as one character is
above U+00FF. The runtime's comments use such characters (`—`, `→`, `×`),
so an unminified bundle (27.3M characters, 2,966 of them wide) costs about
52 MiB of heap for its source alone, a minified one (13.3M characters) about
25 MiB. The runtime keeps its string and regex literals Latin-1 (an escape
such as `☐` instead of the character), so a minified bundle's source is
stored with one byte per character (about 13 MiB). Check a build with
`wrangler deploy --dry-run --outdir dist` and count the characters above
U+00FF in `dist/index.js`: with `minify` there should be none.

### Isolate memory: long threads and tool turns

What a turn holds grows with its thread. Three things used to make a turn
with tool calls cost several times what a plain reply costs, and on a
thread of about 480–540k tokens they reset a Companion user object
(`Durable Object's isolate exceeded its memory limit and was reset`, always
in the checkpoint write after the turn's last model call):

- **One task per tool call.** `createAgent` used to send each tool call to
  the tools node as its own graph task carrying a copy of the whole state,
  serialized into the checkpoint writes and into every traced tools-node
  run. For a while the main agent ran every call of a message in one tools
  node (`version: 'v1'`) for that reason. Since langchain 1.5.19 a task
  carries only its tool call (`{ lg_tool_call }`) and the tool reads the
  state from the graph, so the main agent is back on one task per call
  (`version: 'v2'` in `src/core/main-agent.ts`) for per-call checkpoints
  (see "Finished calls keep their result" under durable runs); on a
  1.2 MB, 183-message thread a three-call turn measured the same retained
  heap and peak as `v1` within 1.4 MiB.
- **Traces.** Every traced graph, node and middleware run carried the whole
  thread, and the LangSmith client serialized each one for upload, in
  batches of up to 24 MiB from a queue of up to 1 GiB. A trace now keeps the
  newest `TRACE_STATE_TAIL_MESSAGES` (4) messages of such a run's state and
  a `messagesOmitted` count; a chat model's run keeps its whole prompt.
  Upload batches are at most 4 MiB; the queue keeps the library default, so
  no run is dropped (`src/core/llm.ts`).
- **Message rows.** Every checkpoint `put` serialized every message of the
  thread again to prove it unchanged, and kept that JSON for each message
  (a second copy of the thread). The saver now compares a fingerprint (the
  identity of each large field and the JSON of the normalized
  `additional_kwargs`), seeded when a checkpoint's messages are loaded, and
  re-keys unchanged rows to the new checkpoint in one statement
  (`src/sqlite/sqlite-saver.ts`).

### Turns: context budgets

Every context limit of a turn is a fraction of the model's own context
window, resolved per model (`docs/plans/context-budgets.md`). What an
operator sees:

- **The window.** On every turn:

  ```
  [context] model=openai/gpt-5.6-luna window=1050000 (catalog) summarizeAt=200000 pruneAt=100000 staleTurns=2 coldMs=2100000 pluginIdle=3 resultCap=64000c requestCap=989500 reserve=8000 summaryInput=985500
  ```

  `origin` (in brackets) is the source that answered, first hit wins:
  `learned` (a provider's "too long" error named a smaller limit; kept in
  the object's KV as `ctxwin:<model>`), `override`
  (`MODEL_CONTEXT_OVERRIDES`, optional), `catalog` (the live OpenRouter
  `/models` listing, BYO-native ids under their vendor prefix), `builtin`
  (the runtime's own table, `BUILTIN_CONTEXT_WINDOWS` in
  `src/core/llm.ts`), or `default` (`MODEL_CONTEXT_TOKENS`, 100k).
  `GET /debug/context?model=<id>` shows the resolution (and the id that
  answered, `catalogId`) and every derived threshold; the resolver logs the
  answering source at debug level too.

- **`builtin` instead of `catalog`** means the live listing did not answer
  for that model: the fetch failed or timed out (3 s; a failure is retried
  after 60 s, see _Catalog fetch_ below), or OpenRouter does not list the
  id (Nebius ids, `claude-haiku-4-5` and other provider-native BYO ids
  OpenRouter spells differently). The window is still the model's own, so
  nothing needs doing; if it persists for an OpenRouter model, check the
  `[context] model catalog unavailable` warnings. `default` means nobody
  knows the model: every threshold is then a fraction of 100k, so add the
  id to the built-in table (or pin it in `MODEL_CONTEXT_OVERRIDES`).
- **New models.** A new selectable model goes into the runtime's
  allow-list, `MODEL_CATALOG` in `src/core/llm.ts`, with its
  `contextTokens` (required: the compiler refuses an entry without it; take
  OpenRouter's `context_length`) and its entry in `MODEL_INPUT_CAPS`
  (`src/core/llm.test.ts` requires one per catalog id, unique ids, exactly
  one default and a positive window). A model id the runtime sends outside
  the catalog (a role map, Nebius, a BYO model) goes into
  `NON_CATALOG_CONTEXT_WINDOWS` next to it; the same test fails when one is
  missing. Check `origin` on `/debug/context` afterwards. The live catalog
  still wins over the table, so a window OpenRouter changes is picked up at
  the next refresh (once per isolate-hour) without a release.
- **Token estimates** are chars/4 of a message's content everywhere the
  runtime sizes a request (summarization, pruning, the request cap, the
  budgeted adapter), except image blocks: each counts a flat
  `IMAGE_BLOCK_TOKENS` (3,300, the most a 1568 px image costs on any
  provider) instead of its base64, which made one resized photo look like
  ~128k tokens (`src/core/context-budget.ts`). Native document blocks still
  count by size.
- **Summarization** fires at 60% of the main model's window (tokens,
  chars/4; at most `CONTEXT_SUMMARIZE_MAX_TOKENS`, 200,000; never above the
  request cap nor above what the summarizer reads), keeps the last 10
  messages, and no longer counts messages (set `CONTEXT_SUMMARIZE_MESSAGES`
  to add that trigger back). A 1,050,000-token window summarizes at
  200,000, a 128k one at 76,800. The summary is written by the turn's own
  model (the `summarizer` role: the same model id and lane as `main` — the
  platform default, a per-request choice, or the BYO model on the user's
  own key; on OpenRouter at `medium` reasoning effort), so no second, smaller window
  bounds it. The summarizer reads at most `summaryInput` (the request cap
  less 4000 tokens for its prompt; LangChain keeps the newest part), so
  the trigger never exceeds `summaryInput`: summarizing starts before the
  earlier summary could be dropped unread, and the thread's memory is
  carried forward. This only binds below a window of about 34.3k tokens
  (the 32k drill pin summarizes at 18,400 instead of 19,200; a low
  `MODEL_CONTEXT_TOKENS` or a window learned small from a provider error
  behaves the same) or with a raised `CONTEXT_SUMMARIZE_FRACTION`; every
  window in the built-in table (128k and up) gets the plain 60% under the
  ceiling.
- **Spend envelope.** There is no per-turn token limit any more. On a
  1,050,000-token window a single request can reach about 200,000 input
  tokens before the history is summarized (and up to the request cap,
  989,500, while one turn grows past the trigger). The only per-turn
  bounds left are `TURN_MAX_TOOL_CALLS` (120 tool attempts) and
  `TURN_TIMEOUT_MS` (600 s), so the worst case is roughly 120 model calls
  × ~630k input tokens in one turn. A summary now runs on the main model
  too: at the trigger it reads ~630k input tokens on the turn's model,
  where it used to read ~112k on `openai/gpt-oss-120b`. BYO users pay all
  of this on their own key, and a long thread can hit their provider's
  per-minute input-token limits (a rate-limit error on their account).
  Watch the `[harness] turn … usage` line and `turn_runs.usage` for it.
  A mid-turn summary's record of the turn's calls (`turn_carry`) survives
  the checkpoint save, keeping the newest calls that fit 64 KiB of JSON
  (`TURN_CARRY_MAX_CHARS`). A failed
  summary keeps the history (`[summarization] summary failed; keeping the
full history for the rest of this turn`); it never replaces the
  conversation with an error, and it is not attempted again in the same
  turn — the next turn tries again. A summary written in the middle of a
  turn carries the turn's earlier tool calls, so the repetition guard still
  refuses an identical write after it.
- **Capped tool results.** A result above 12% of the window (×4 chars, at
  most 64,000 chars — `CONTEXT_RESULT_CAP_MAX_CHARS`) is stored whole and
  the model sees the first 40% and last 60% of the visible budget with a
  footer naming the saved id; `read_result` pages it back by
  byte range. `[result-cap] <tool>: N chars > cap …; saved as … (sqlite|r2)`.
  The footer says to read a part only when the task needs it, and never to
  read a result back to check that a call worked; `read_result`'s own
  description says the same. A turn may make at most six reads
  (`READ_RESULT_CALLS_PER_TURN`, counted on the model's own calls, so a
  batch of parallel reads counts each one); a later read is not run and its
  result says why. A read is at least 2,000 characters
  (`READ_RESULT_MIN_CHARS`) and by default the largest chunk (at most
  16,000). Before these limits, a model that distrusted its sub-agents'
  results paged through an 87,000-character saved result 300 characters at
  a time: 48 reads and about 2 million tokens in one turn.
  Results under 1 MB live in `tool_results` in the object's SQLite; larger
  ones in the tier bucket as `<object id>/results/<id>`. Rows expire after
  24 h (swept at boot), and identical results share one row.
  `tool_result_sessions` records every session that holds a result, so a
  result shared by two sessions survives the deletion of one of them and
  goes with the last. Writes to the store (puts, sweeps, session deletes,
  a read's removal of an expired row) run one at a time, so a result stored
  again while its last session is being deleted survives. A put reuses only
  a row that has not expired; identical content whose row has expired is
  uploaded again. When an R2 delete fails, only the rows of that 1,000-key
  batch stay, marked expired, until a later sweep or read deletes the
  object. Pages
  end on UTF-8 character boundaries; `offset`, `length` and `next` say
  where a page really ended. Optionally add an R2 lifecycle rule on the
  `results/` prefix as a belt on top of the sweep.
- **Prompt caching.** OpenAI models cache a repeated prompt prefix on their
  own; their requests, and those of every other non-Anthropic model, carry
  no caching field. Anthropic models cache only when asked, so every call
  to an `anthropic/…` id on OpenRouter (`anthropic/claude-sonnet-5`,
  `anthropic/claude-opus-4.8`; the deployment default or a per-request
  choice, on any role) carries one top-level
  `cache_control: {"type": "ephemeral"}` (`openRouterPromptCacheKwargs`,
  `src/core/llm.ts`): OpenRouter caches the longest stable prefix (tools,
  system message, history) and moves the breakpoint forward as the thread
  grows. Anthropic's cache lives 5 minutes. A cache write costs 1.25 times
  the input price and a read 0.1 times, so a cold turn with a single model
  call pays about 25% more for its prompt, and the calls after it within
  5 minutes about a tenth (Sonnet 5, a 14k-token prefix: $0.028 a call
  uncached, $0.035 writing, $0.003 reading). OpenRouter reports the tokens
  as `cached_tokens` and `cache_write_tokens`, both inside `prompt_tokens`.
  When OpenRouter falls back from an Anthropic `main` model, the fallback
  gets the same body and accepts the field. A BYO Anthropic key talks to
  Anthropic's OpenAI-compatible endpoint, which does not support prompt
  caching, and gets no `cache_control`. `CONTEXT_CACHE_COLD_MS` (35
  minutes) was measured on OpenAI: an Anthropic thread idle for 5 to 35
  minutes has lost its cache but still counts as warm.
- **Provider routing.** Every call to a GPT-6 or GPT-5.6 model on
  OpenRouter (`openai/gpt-6-luna`, `-sol`, `-astra`,
  `openai/gpt-5.6-luna`, `-terra`, `-sol`;
  `OPENROUTER_OPENAI_GPT_PINNED_IDS`), on any role (`main`, and the
  summarizer, skills and sub-agent roles that run `openai/gpt-6-luna` by
  default, or any role given one of these ids), carries
  `provider: {"order": ["openai", "azure"], "allow_fallbacks": true}`
  (`openRouterProviderRouting`, `src/core/llm.ts`). Any other model's `main`
  call carries `provider: {"sort": "latency"}`; its calls on the other roles
  (session titles and the guard on Llama, vision on Gemini, routing on
  gpt-oss) carry no `provider` field and get OpenRouter's default routing.
  Attachment extraction's raw request uses the fixed `vision` model and
  carries none either. Latency sorting sent `gpt-5.6-luna` to Amazon
  Bedrock, where a repeat of an 8.3k-token prefix seconds later hit the
  cache on 0 of 5, 2 of 10, 6 of 12 and 5 of 5 calls in four runs, against
  every call on OpenAI and on Azure (Nov 9 2026); a miss costs about 11
  times a hit ($0.0021 against $0.00019). GPT-6 Luna has the same
  providers (OpenAI, Azure, Bedrock, plus Google Vertex) and the same
  pin. OpenAI
  adds about 0.1 s to a non-streamed call and 0.4 s to the first streamed
  token against Bedrock; Azure adds 1.3 s, so it is second. `terra` and
  `sol` already went to OpenAI under latency sorting. With
  `allow_fallbacks`, a call goes to the model's other providers (Bedrock,
  without the cache) when OpenAI and Azure are both down, and then to the
  `models` fallback list. `order` names no provider of the fallback models,
  and OpenRouter ignores `sort` when `order` is set, so a fallback model is
  routed by OpenRouter's default routing (load balancing by price and
  uptime). The base slugs `openai` and `azure` leave out OpenAI's `flex`
  and `fast` tier endpoints and the regional Azure endpoints, which cost 10%
  more. Calls do not set OpenRouter's `provider.require_parameters`: it
  would refuse every GPT-6 and GPT-5.6 call with a 404, because no
  endpoint of these models accepts `temperature`.
- **Stale results.** On a cold turn (one that opens at least
  `CONTEXT_CACHE_COLD_MS` after the turn before it) tool results older than
  the last `CONTEXT_STALE_RESULT_TURNS` finished turns become one-line stubs,
  on the request only: the checkpoint and the transcript keep them whole, and
  `read_result` reads one back from the thread by its tool call id (a capped
  result by its saved id). The line stays put until the next cold turn, and
  it is computed from the messages alone, so every call of a warm stretch and
  a resumed attempt send the same bytes. A warm thread is never trimmed: on
  the Bedrock route of `gpt-5.6-luna` rewriting one old message drops the
  whole cached prefix, on the OpenAI route everything after it, and a miss
  costs 12.5 times a cached read.
  `[context] stale results: trimmed N tool result(s), ~A → ~B tokens` once per
  turn; each counts in `prunes` and `prunedResults`, not in `hardPrunes`.
- **Pruning under pressure.** Above 35% of the window (at most
  `CONTEXT_PRUNE_MAX_TOKENS`, 100,000), tool results outside the kept tail
  become one-line placeholders (a capped one keeps its handle) and results
  identical to a later one become back-references — on the request only,
  never in the checkpoint or the transcript. The tail moves with every
  message, so past this point every call is a cache miss: it is a size
  guard, not a saving.
  `[context] over the prune threshold: pruned N tool result(s), ~A → ~B tokens`.
- **Refusal and recovery.** A request still above 95% of the window (minus
  the reply reserve) after a hard prune fails with "The conversation no
  longer fits the model's context window …". A provider overflow lowers the
  window when the error names a limit (`[context] <model>: window lowered
A → B`), prunes hard and retries once.
- **Per-session counters.** `GET /debug/context?session=<id>` adds a
  `session` block: the working context the latest checkpoint carries into
  the next request (`contextMessages`, `contextSummaries`,
  `contextToolMessages`, `contextTokens` — one summary plus the kept tail
  once the history was condensed, while `threadMessages` counts the
  transcript rows, which are never condensed) and what the guard did across
  the session's turns (`prunes`, `hardPrunes`,
  `prunedResults`, `overflowRetries`, `refusals`, `lastEventAt`; kept in the
  object's KV as `ctxstats:<session>`, dropped with the session). This is
  what the context drill asserts on; a deployed oracle has no harness log to
  read, and `wrangler dev` does not forward the worker's `console.log` lines
  to a parent process (only `warn`/`error`/`debug`), so never gate a test on
  a `[context]` or `[summarization]` line.
- **Catalog fetch.** The `/models` fetch times out after 3 s
  (`OPENROUTER_FETCH_TIMEOUT_MS`), an expired listing is served while a
  fresh one loads in the background (kept alive with the request's
  `waitUntil`, which `GET /models` and turns both hand it), and after a
  failure the next attempt waits 60 s (`OPENROUTER_FAILURE_TTL_MS`). A
  running fetch is never shared between callers (on Workers a request
  cannot wait on a promise another request started): each caller that
  needs one runs its own, only the finished listing is shared, and no
  caller waits longer than the timeout plus 1 s
  (`OPENROUTER_INFLIGHT_MARGIN_MS`).
- **Cost.** One `/models` fetch per isolate-hour (shared with prices); a KV
  read per model per boot; one row (or one R2 put plus an index row) per
  capped result, one delete at expiry. Pruning and guarding write nothing.

### Turns: user-context prefetch

The first turn of a conversation is pre-loaded with the user's memory: the
object fetches the six context slots (`identity`, `work`, `goals`,
`interests`, `relationships`, `recent`) from the memory engine with one
`POST /search-enhanced-batch` and the prompt composer renders them, so the
agent does not have to call `search_memory_engine` to know who it is talking
to. The request carries the user's UCAN invocation, the oracle room
(`x-room-id`) and the oracle's domain entity (`x-oracle-entity-did:
<ORACLE_ENTITY_DID>`, also every query's `oracle_dids`), which the engine
keys the user's space and the shared knowledge by
([memory engine contract](configuration.md#memory-engine-contract)).
Settings and the measured latencies are in
[configuration](configuration.md#first-turn-memory-prefetch).

- **Waiting.** A thread with no checkpointed `userContext` (first contact)
  waits for the result for at most 4 s (`USER_CONTEXT_PREFETCH_CAP_MS`);
  after that the turn runs without it and the request keeps going in the
  background, so the room's cache has it for the next session. The thread
  that missed it stays on first contact and asks again on its next turn (a
  cache hit or a negative-cache skip answers at once). A thread that already
  carries a checkpointed context never waits and never changes: its later
  turns only refresh the room's cache (`refresh()`, a no-op while the cache
  is fresh, and it records no `skipped` outcome), and the refreshed answer
  reaches the user's next session. A cold engine space (the first request
  after 120 s idle) costs about 2.2 s, so a user who comes back after a
  pause can see the first answer delayed by that much, and a slower cold open
  misses the first answer. An aborted turn stops waiting at once; its gather
  continues in the background.
- **Progress step.** A Portal turn that is still waiting 300 ms into first
  contact sends a `router.update` frame with the step `Recalling your
memories…`. The client SDK does not render `router.update` frames yet, so
  users see nothing until it does; other surfaces (Matrix, Channels) get no
  step.
- **Group rooms** (a Matrix turn in a group room) never prefetch; the
  first-contact line reads `outcome=skipped reason=group-room`.
- **Cache life.** 5 minutes per room (`USER_CONTEXT_CACHE_TTL_MS`), but an
  answer with no memories at all lives 30 s, so a user who has just started
  using memory is not shown "nothing" for 5 minutes. The room's entry is
  dropped (and any gather still running is detached from it) after a
  successful `add_memory`, `delete_episode`, `delete_edge`, `clear` or
  `add_oracle_knowledge` memory-engine tool call, and after a session-history upload to
  the engine completes. The engine caches identical queries for 15 s and
  cognifies asynchronously, so a gather right after a write can still come
  back without it.
- **Log lines** (prefix `[user-context]`, never user content):
  `first contact room=… session=… outcome=<cached|fresh|timeout|failed|skipped|aborted> [reason=…] waited=Nms`
  (warn, once per thread: what its first-contact turn was given and how long
  it waited; the one line to grep when reading logs at warn level and above.
  A first contact that fetches nothing prints it too, with `waited=0ms` and
  the reason: `no-room`, `disabled` (`USER_CONTEXT_PREFETCH=off` or no
  `MEMORY_ENGINE_URL`), `not-booted`, `group-room`, `no-memory-grant`, or the
  fetcher's `no-entity`, `no-signing-key`, `no-invocation`, `recently-failed`; a `failed`
  outcome carries its reason the same way. Task-run and supplied-context
  turns print nothing, and a thread that already holds a context prints
  nothing on its later turns),
  `cache hit room=… age=…ms keys=N` (served from the room's cache, no
  request), `fetched in N ms for room=… (identity=f12/e8/p3/c1, work=…,
recent=missing)` (per slot: rendered fact, entity, episode and community
  counts; `missing` is a slot the engine did not return or that failed),
  `exceeded Nms cap for room=…; continuing in the background`,
  `slot <label> failed (<status_code>)` (warn: one slot of the batch failed,
  the others are used; the engine's detail text is not logged at this
  level), `gather for room=… unsettled after Nms; starting a new one`
  (warn: a gather was still unsettled 5 s past its own 30 s request timeout,
  so it was abandoned and a new one started; its late answer, if any, is
  dropped. It should not happen and is worth a look),
  `failed for room=…: <reason> (not retried for 60s)` and the fetcher's own
  `skipped: …` (no engine URL, no signing key, no invocation, a recent
  failure; a missing or malformed `ORACLE_ENTITY_DID` is warned about once
  per user object, `skipped: ORACLE_ENTITY_DID is not a domain entity DID …`,
  and every first contact then reads `reason=no-entity`). The session-history
  indexer logs the same condition once as `[history-indexer] ORACLE_ENTITY_DID
  is not a domain entity DID …` and uploads nothing. A user with no `ixo:memory` delegation gets
  `first contact … outcome=skipped reason=no-memory-grant` on every first
  turn and is not slowed. If every one of the six slots fails the batch
  counts as `failed` (`every slot failed`), not as an empty answer.
- **`GET /debug/context?session=<id>`** carries `userContext` for the
  session's room (the user room when `session` is absent): `enabled`,
  `room`, `cached`, `ageMs` (of the cached result), `inFlight`,
  `lastOutcome` (`cached`, `fresh`, `timeout`, `failed` or `skipped`),
  `lastReason` (with `failed` and `skipped`; for an HTTP failure
  `memory engine answered <status>`, never the engine's body), `lastMs` and
  `lastSlots` (the per-slot counts of the last fetch; present only while the
  last outcome is `fresh`) and `lastAt`. `lastOutcome: timeout` right after
  a first turn is the cap being hit, not an error. The block is always
  present; `enabled` is true only when `USER_CONTEXT_PREFETCH` is not `off`
  and `MEMORY_ENGINE_URL` is set (a task session or a missing delegation
  does not change it; those turns just make no request).
- **`failed` versus `skipped`.** `failed` is a request that went wrong (HTTP
  error, network error, abort, a malformed answer, every slot failing); the
  room is then skipped for 60 s (`lastOutcome: failed`, then `skipped` with
  `recently-failed`) instead of paying the cap on every turn. `skipped`
  makes no request at all.
- **Stored size.** Every stored string is cut to 400 characters, and a
  context over 16 KB loses episodes (then entity summaries) until it fits.
  The prompt block is capped at 2000 characters, so normal data renders as
  before.

### Turns: attachments

The attachment pipeline (`src/attachments/`) routes each file of a turn to
the model natively or through the helper model's extraction:

- **One budget per turn.** Both lanes share one 50 MB download budget
  (`MAX_TOTAL_SIZE`; 25 MB per file, `MAX_FILE_SIZE`). A file's declared
  size is checked against what is left before it is downloaded, and each
  download is cut off at what is left. A file the native lane refuses (over
  the budget, empty, or content that is not what it claims) is noted for
  the model, never downloaded a second time. Usage of paid extractions is
  counted even when a later file is refused.
- **Deadlines.** Every download, http(s) or Matrix media, has a 60 s
  deadline (`DOWNLOAD_TIMEOUT_MS`) from the request to the last byte, and
  the turn's abort ends it. Matrix media is read by the user object itself
  (below), so both apply on its side; the gateway's `eventMediaInfo`
  carries the deadline across the RPC (an `AbortSignal` cannot cross a
  Durable Object RPC). A redirect without a `Location` header is reported
  as such.
- **Type.** The content's magic bytes are checked against the declared
  type. A container format whose bytes are consistent with the claim keeps
  the claimed type (`containerMatchesClaim`, `src/attachments/magic.ts`):
  a zip for an Office Open XML, OpenDocument or EPUB file, OLE2 for
  `.xls`/`.ppt`, ISO-BMFF `ftyp` for HEIC/HEIF/AVIF, M4A, QuickTime and
  3GPP, RIFF for WAV/AVI, EBML for WebM audio and Matroska — so Office
  documents and HEIC/AVIF photos go to the model natively. A file whose
  bytes contradict its claim (a PDF named `.png`) is never sent as a
  native block, by a turn or by `view_attachment`: the turn hands the bytes
  it already downloaded to the extraction lane, whose content check notes
  the mismatch.
- **Documents are routed by size, images are downscaled.** The same rule
  for every source (Portal, Matrix rooms, chat channels;
  `src/attachments/route.ts`): an image goes to the model natively whenever
  it reads images, downscaled to at most 1568 px on its long edge when the
  oracle binds Cloudflare Images (`IMAGES`, `configuration.md`; without the
  binding the original bytes go as they are); a document goes natively
  only when the model reads files and its downloaded length is at most
  `NATIVE_DOCUMENT_MAX_BYTES` (20 KiB, about 7k tokens as a base64 block;
  providers charge a native PDF per page, so this keeps one to a few
  pages), a declared size over that skips the download, and a larger
  document always takes the extraction lane: the helper model's text (cut at 50k characters), a
  sandbox copy and a 500-character inline excerpt with the sandbox path.
  Log line: `[attachments] "<name>" (<type>) kind=<kind> size=<bytes>
model=<model> → <lane>`.
- **Bytes are never stored.** A file the model reads natively is inline,
  as base64, only in the turn's in-memory state. The checkpointer writes
  every human message that carries such blocks (the person's message and
  the re-attachment message `view_attachment` adds) with the blocks
  replaced by one placeholder text, `[attachment offloaded] The attachment
bytes of this message are not stored with the conversation. …`, that
  lists each attachment with its reference (`src/sqlite/inline-payloads.ts`;
  message rows, checkpoint blobs and pending writes, `Send` packets
  included). The `attachment(s)` metadata is kept, so transcripts still
  show the file chips. Every later turn loads the placeholder, and so does
  a durable run resumed after a reset in the middle of its turn: from then
  on the turn's own file comes back like an earlier one (below). Rows
  stored with their bytes before this rule (the newest 2 user turns of a
  session kept them, and rows summarised out of the state never get
  written again) are rewritten once per thread, on the thread's first load
  (the turn, the transcript): the human rows whose `message_content` holds
  `"source_type":"base64"` are rewritten in place as their placeholder, 8
  per transaction, and the thread is recorded in
  `attachment_payload_sweeps`, so it is never scanned again. Log line:
  `[sqlite-saver] thread <id>: N of M stored human message(s) with inline
attachment bytes rewritten as their placeholder` (only when a row
  matched); a failed sweep is logged as a warning and runs again on the
  next load. A session that is never opened again keeps its old bytes in
  the owner copy. **Limit:** only human messages are stripped. A tool or AI
  message that carries base64 (an MCP tool's screenshot) is stored and
  replayed as it is, since nothing could fetch its bytes again. Every write
  whose serialized form still holds an inline payload — such a message, or
  a human message in a shape the stripping does not reach (a plain
  `{ role, content }` object, a `Map`, a value nested deeper than 12
  levels) — logs one warning per write: `[sqlite-saver] a pending write of
thread <id> (task <id>, channel <names>) still holds inline base64 after
attachment stripping: …` or `[sqlite-saver] the checkpoint of thread <id>
still holds inline base64 …`.
- **Recent images are recalled per model call.** Right before each model
  call, the images of the newest 2 user turns (a re-attachment message
  counts with the turn before it) whose message holds the placeholder are
  downloaded again from their source (Matrix media, the session's channel
  links, http(s)), refused unless the bytes are an image, downscaled when
  the oracle binds `IMAGES`, and put back into that request only
  (`src/core/middlewares/attachment-recall.ts`). Limits: at most 4 per
  request, newest first, fetched one at a time with a 15 s deadline each
  (`ATTACHMENT_RECALL_TIMEOUT_MS`); an image whose recorded size is over
  5 MiB (`ATTACHMENT_RECALL_MAX_IMAGE_BYTES`) is not fetched, one of unknown
  size is cut off at 5 MiB and skipped; the recalled images of one request
  hold at most 10 MiB of base64 together
  (`ATTACHMENT_RECALL_MAX_TOTAL_BYTES`), an image that would pass it is
  left out. An image the request already carries as bytes (the turn's own
  message, a re-attachment) is not recalled, nor the same file twice (a
  channel photo sent again matches by its channel reference). An image the
  resize step reports `dropped` (malformed, too large, transformation
  failed; `configuration.md`) is not recalled. The finished images
  (resized, base64) are kept in a least-recently-used cache of the user
  object (8 images, 10 MiB of base64), so the next turns neither download
  nor transform them again; a failure is not cached across turns. When the
  provider refuses a request carrying recalled images with a 4xx client
  error that is not a context overflow, a credential, billing, timeout or
  rate-limit status (401, 402, 403, 408, 429), the call is made once more
  with the request as it came in, without the recalled images, and those
  images are not recalled again in that run. Nothing is recalled when the
  turn's model does not read images. Documents and older images are never
  recalled: the model calls `view_attachment` with the reference the
  placeholder lists. Log lines: `[attachments] recall: <ref> re-attached
(<mimetype>, N base64 chars, N ms)` on each fetch (none on a cache hit);
  warnings, once per reference per run, with the placeholder left in the
  request: `[attachments] recall: <ref> failed (<reason>); the placeholder
stays`, `[attachments] recall: <ref> is not available; the placeholder
stays`, `[attachments] recall: <ref> is N bytes, over the N-byte recall
limit; the placeholder stays`; `[attachments] recall: <ref> left out (…)`
  when the request's total is reached; and `[attachments] recall: the
provider refused a request with N recalled image(s) (<status>: <message>);
retrying once without them, not recalled again this run: <refs>`. The
  recalled images are added inside the context guard, which therefore
  neither counts them nor sees the refusal that the retry answered.
- **`view_attachment`** keeps the text it extracted in the user's SQLite
  (`attachment_text_cache`, per session, attachment and extraction model,
  at most 65,536 characters per entry, `VIEW_CACHE_MAX_CHARS`), so a second
  view of the same file costs neither a download nor a helper-model call.
  Only Matrix media references are cached (what an http(s) URL serves can
  change); an entry expires after 30 days (`VIEW_CACHE_MAX_AGE_MS`), a
  session keeps its newest 50 (`VIEW_CACHE_MAX_PER_SESSION`), and the cache
  goes with its session. An unsupported file type is reported without a
  download.
- **Channel files in the session thread** (`src/attachments/room-media.ts`,
  [channels](channels.md#request)). Alongside a channel turn, the user
  object streams each file once from the gateway's link to the homeserver
  (encrypted, no name or type on the upload, with the oracle's plugin
  device) and later posts it as a media event in the session thread, after
  the person's text, at background priority; the Matrix gateway object only
  sends the event. The turn never waits for the homeserver or the room: it
  names the files by their `channel:` reference and takes the plaintext of
  an image (at most 25 MB) or a small document (at most 20 KiB) the moment
  its read passes the size and digest check, up to 16 MiB per turn
  (`CHANNEL_MEDIA_KEEP_TOTAL_BYTES`); every other file is read from the
  gateway by the extract lane as before. Limits: 3 files read at a time
  (`CHANNEL_MEDIA_CONCURRENCY`), 60 s per read from opening the link to the
  check (`DOWNLOAD_TIMEOUT_MS`), 120 s for all of a turn's reads and the
  setup before them (`CHANNEL_MEDIA_TURN_TIMEOUT_MS`), then 60 s for the
  homeserver's answer (`CHANNEL_MEDIA_UPLOAD_TIMEOUT_MS`) and 300 s per
  event in the background (`CHANNEL_MEDIA_SEND_TIMEOUT_MS`); the events wait
  up to 60 s for the person's text to be queued first
  (`CHANNEL_MEDIA_TEXT_WAIT_MS`). Only a Megolm-encrypted room gets a file.
  The lines:
  - `[attachments] uploaded <n>/<m> channel file(s) of thread <session> in <ms> ms`
    — one per channel turn whose uploads started (not on a resumed attempt).
  - `[attachments] channel file channel:<16 hex> (<kind>, <bytes> bytes) not posted to thread <session>: <reason>`
    — one per file that was not uploaded; the reason never carries the link.
    `its bytes do not match the digest the channel sent` / `it is larger
(smaller) than the channel announced`: the gateway served another file
    (the upload never completed); `the homeserver refused the upload:
<status> …`: a `413` is the homeserver's upload limit, a `401` makes the
    user object report the token to the gateway (`botCredentials({ rejected
})`), which re-validates its plugin device or logs it in again once; a
    `429` also skips the turn's remaining files (`the homeserver
rate-limited this turn`); `Reading the channel file timed out after 60 s`
    / `Reading the turn's channel files timed out after 120 s` /
    `Uploading the file to the homeserver timed out after 60 s`: a
    deadline. The turn goes on as before this feature: a file whose copy
    did not come is read from the gateway.
  - `[attachments] channel files of <session> not posted to its thread; the turn reads them from the channel gateway: <reason>`
    — the room's encryption check or the plugin device lookup
    (`botCredentials`) failed or outlived the turn's deadline;
    `… not posted to its thread: the room is not end-to-end encrypted`.
  - `[attachments] the text of <request> was not queued within 60000 ms; its files are queued without it`
    — the session's text mirrors are backing off; the room may show the
    files before the text.
  - `[user-do] Matrix replay (channel file) → <event id> in thread <session>`
    and `… send failed (attempt n) — retrying …`: the event send, on the
    same per-session chain as the text mirrors;
    `[attachments] channel file channel:<16 hex> not posted to thread <session>: <reason>`
    when it failed or ran out of its 300 s.
  - `[attachments] could not keep the thread events of <session>'s channel files: …`
    — the event ids were not stored next to the links; those files are
    then served by their links alone, and not after the links expire.
- **One account sends every mirror and file event.** The deployment's
  oracle account sends the room mirrors of every Portal and channel turn,
  every channel file event and every reply, through one gateway object.
  Synapse's stock `rc_message` is 0.2 messages per second with a burst of
  10 per user; the bot SDK paces the account's sends with its own token
  bucket, 5/s with a burst of 20 by default (`MATRIX_SEND_RATE_PER_SECOND`,
  `MATRIX_SEND_BURST`), which assumes the homeserver's limit was raised for
  the bot and trims itself on `429`; and the gateway holds background sends
  (mirrors, file events) to two at a time ahead of replies
  (`BACKGROUND_SEND_CONCURRENCY`). A deployment that expects channel
  traffic at volume (each file turn is one text event, one event per file
  and one reply) needs a per-user override for the oracle account on the
  homeserver (Synapse admin API `POST
/_synapse/admin/v1/users/<user id>/override_ratelimit` with
  `messages_per_second` and `burst_count`, or `0` / `0` for none) and a load
  test at the expected rate before it relies on the room copy: past the
  limit the homeserver answers `429`, the SDK backs off and the background
  events fall behind their 300 s bound (logged, not retried).

### Tasks: the run ledger

A scheduled run used to be invisible to storage until it was over: the
schedule advanced only after the result was delivered. Durable Object alarms
are at-least-once, so a user-object reset anywhere inside a run made the
retried alarm find the task still due and run it again, tools included; and
a delivery whose RPC response was lost (a gateway reset in the second the
send takes, or a dropped connection) marked a delivered one-shot `failed`
with a failure notice next to its result.

Every run now has a row in `task_runs` that moves `running` → `delivering`
→ `delivered` (three single-row writes per run; the turn's own checkpoints
cost far more). `running` is written before the turn starts; `delivering`
stores the result text and advances the schedule in one transaction, before
the send; `delivered` closes it. The scheduler keeps the run ids it is
executing in memory, which is what tells a long live run from a dead one —
memory is per instance and empty after any reset, so a row in `running` or
`delivering` whose id is not in memory belongs to an incarnation that died.
On every alarm, before the due scan:

- `delivering` rows are re-sent from the stored result under the run's fixed
  transaction id `task-<runId>` (server-side dedupe, so a copy the dead
  incarnation got out is not repeated), with no model call;
- `running` rows are closed as `interrupted` and never re-run: a one-shot
  task fails with the notice, a recurring task skips the occurrence and
  counts one failure toward the stop threshold.

Delivery itself is retried across a gateway restart (`retryGateway`, same
transaction id). A round that still fails parks the run with `retry_at` and
re-arms the alarm (1, 2, 4, 8 minutes between rounds); after five rounds the
task fails. A partial index (`idx_task_runs_retry`) serves the query for
the next parked round. `GET /debug/tasks` lists the open runs; the log
lines are `[tasks] run … re-delivering`, `… never finished … closing it as
interrupted`, `… delivery round N failed`. A delivered row records its own
run's output.

- **Concurrency.** One alarm tick runs up to `MAX_CONCURRENT_TASK_RUNS` (3)
  due tasks at a time, so a slow task does not hold back the others. Each
  task is claimed before anything is awaited, so none runs twice. The tick
  still waits for all of its runs before it returns.
- **Approvals.** `resolve_task_approval` does not run the task inside its
  own tool call (the run's write tools would wait for the user-wide write
  slot that call holds). It stores the approval on the task (`approved_at`,
  `approval_note`) and arms the alarm for now; the alarm runs it once.
  Claiming the approval and opening the run row are one transaction, so a
  reset before the alarm still runs it once and a reset after it started
  never runs it again. Pausing or cancelling the task drops a pending
  approval. The tool tells the model the run is starting. The approval
  request is posted to the room under one transaction id per occurrence
  (`task-approval-<task>-<nextRunAt>`), retried across a gateway restart,
  so a request sent just before a reset is not posted again by the next
  tick. A user's yes/no reply is read under the turn-time note, so a
  noted reply still decides.
- **Recovery.** While a task's turn is being recovered after a reset, the
  scheduler leaves that task out of its next wake (no re-arm every second);
  the end of the recovered run re-arms the alarm.
- **History.** Each task keeps its newest 50 run rows
  (`MAX_RUNS_KEPT_PER_TASK`) plus every open one. A closed ordinary run
  keeps no result text; Topic deliverables keep theirs.
- **Schedules.** The minimum interval between runs is checked when a task
  is created or updated as the shortest gap between consecutive fire times:
  across midnight, weekday and month-end boundaries, and across the DST
  changes of the task's timezone in the coming year. An irregular pattern
  such as `0,30-34 * * * *` is refused when any gap is below the floor.
  Around each clock change only the fires near it are examined (the change
  is found to the minute by bisection). Deciding whether a task gets a
  dedicated `[Task]` room (the `auto` rule) uses the clock cadence without
  the timezone, so a daily task in a DST zone counts as daily and gets
  none.
- **Idle tick.** An alarm tick with nothing due issues 4 SQL statements.
  `onAlarm` arms nothing itself: it returns the next wake, and the user
  object arms the alarm for it (at least 1 s out) with its other deadlines.

What the user sees is plain language only — "could not be completed",
"has been stopped after N unsuccessful runs", or, for a one-shot whose
result could not be delivered, "ran, but its result could not be delivered
here" without a prompt to run it again — and `lastResult.summary` (what the
task tools relay) says the same; the technical reason is in the log line
and the run row's `detail`. A Topic deliverable posts no room notice for an
undelivered result; its result stays readable through its API.

A turn that names a task run (`taskRunId`, original or recovered) runs only
while that run's row is still open on the task's own session. Once the row
is closed — reported as interrupted, or its result dropped — the recovered
turn attempt fails instead of executing again: its result could no longer be
delivered and its tools would only run a second time.

Supplied-context tasks (see
[architecture](architecture.md#supplied-context-tasks)) are one-shot,
immutable attempts: `pause` / `resume` / `update` are refused, `cancel`
works, and the task tools show metadata only. Their `task:<id>` session is
never titled by the title model, never indexed into the memory engine and
never traced to LangSmith. A task row whose `execution_profile` this runtime
does not know is skipped with a `[tasks] task … has an execution profile
this runtime does not support` warning on each read (it is not in
`GET /debug/tasks` either); roll forward, or cancel such tasks from the
newer runtime before rolling back.

A send the crypto WASM cannot encrypt does not fail cleanly: the machine
panics, later crypto calls throw `null pointer passed to rust`, and the
stuck send would hold a gate slot forever. The SDK's 45 s send watchdog
resets the object, charges one attempt to the row that hung (rows merely
waiting behind it are untouched) and drops it after three attempts with an
`outbox: dropping …` line. `GET /debug/matrix/outbox` lists the rows without
bodies, which is how such rows are found. The one cause we hit — a replay
threaded on a session id that was not an event id — is closed on both
sides: `sendText` rejects a thread id that is not an event id, and room
resolution fails a request instead of minting a local session id on a
transient error.

### Instance changes, memory, recycle

The gateway shares its isolate's 128 MB with the crypto WASM and every event
being encrypted, and a crypto WASM's linear memory only grows inside one
isolate. The encryption gate plus `MATRIX_TURN_CONCURRENCY` bound concurrent
encryption sources, and the SDK prunes fake-indexeddb's finished transactions
(the ~250 KB per encrypted send that once killed the object every 300 sends);
`cryptoStoreTransactions` in `/matrix/status` is the guard and stays at a
handful whatever the number of sends.

The planned recycle after `MATRIX_RECYCLE_AFTER_SENDS` sends is **off by
default** (0). It restarts the bot in the same isolate, so it returns none of
the crypto WASM's memory, and under steady load (300 sends every few minutes)
it cancelled sends still waiting in the scheduler and held every gateway call
until the bot was back, sometimes for minutes. With it off, a local gateway
carried 2,000 encrypted sends in one instance with `cryptoStoreTransactions`
at 0 and no growth in the worker's memory. Set a positive count only to bring
it back on purpose; it then waits until nothing is in flight and no message
arrived for 15 s, or forces itself at five times the count. The log line
`planned recycle: N sends since boot` precedes such a restart; any other
instance change (`/matrix/status` `instanceId`) is a reset or a kill worth
investigating. Cloudflare's GraphQL analytics
(`durableObjectsInvocationsAdaptiveGroups`, dimension `status`) show
`exceededMemory` counts per five minutes and are the acceptance check after
any change to these numbers; a kill is lossless thanks to the outbox and the
catch-up, but it stalls sends for ~30 s.

### Devices and rotation

- The gateway's own device is logged in with the password and its id is
  pinned in storage; the token is verified with `/account/whoami` on every
  boot and re-minted for the same device id when rejected.
- Plugins that run their own client (editor, flows) and the user objects'
  own media transfers (channel file uploads, Matrix media downloads) use a
  second, crypto-less device (`identity:bot-client` in gateway storage,
  display name "QiForge oracle plugins (…)"), minted on first use and
  cached by the gateway after one `/account/whoami`; concurrent first
  callers share one lookup. The gateway does not notice a deleted device on
  its own: a caller whose request was answered `401` reports the token
  (`botCredentials({ rejected })`, which the user objects do for media), the
  gateway drops its cache when that is still the cached token and
  re-validates or logs the same device id in again, once for every caller
  waiting. Plugins that do not report it see `401 Invalid access token`
  until the gateway object restarts or a media transfer reports the token;
  the editor's Matrix client is rebuilt whenever the gateway hands out a
  different access token or homeserver, so the next turn uses the new
  token without an isolate restart.
- **One-time-key conflicts.** If a restored crypto store is behind the
  server, every `/keys/upload` fails with `One time key … already exists`,
  matrix-js-sdk retries forever and all other outgoing requests (room-key
  shares) queue behind it, so new E2EE sessions silently stop. The SDK's
  conflict detector then rotates the device: a fresh password login with no
  `device_id`, the old snapshot discarded, room keys restored from the
  account backup, the old device drained and logged out. Each rotation costs
  a fresh boot with a backup restore. `POST /debug/matrix/rotate-device`
  does it on demand. A rotation requested while the bot is still starting
  waits for that start and then rotates (bot SDK 0.7.2); before, it left
  the old device on the homeserver with its keys. After a rotation the
  account's device list should hold one gateway device (plus the plugin
  device).
- **Media never sits in the gateway.** Attachment media (Portal and Matrix
  files, channel files' room copies, image recall) never crosses it: the
  gateway answers only the media event's small JSON (`eventMediaInfo`: the
  `mxc://` and the `EncryptedFile` fields, decrypted from the event with
  the room keys), and the user object downloads the media from the
  homeserver itself with the plugin device's token
  (`/_matrix/client/v1/media/download`, `/_matrix/media/v3/download` on a
  `404`; a `401` makes it report the token and retry once), decrypts it
  (`createAttachmentDecryptor`) and enforces the size caps chunk by chunk.
  Snapshots (the legacy owner copy) still cross the RPC as a stream
  (`downloadUserSnapshotStream`), as stored, and are decrypted the same
  way. The SDK's whole-buffer download decrypted inside the crypto WASM and
  grew its heap for good (a buffered 10 MiB round trip took it from 7 to
  41 MB); reading media in the user object and streaming the snapshot keep
  the gateway's memory flat whatever the file size. **Two-script
  deployments:** this changed the RPC between the scripts, so deploy both
  from the same release back to back, the oracle script first. An older
  gateway script has no `eventMediaInfo`, so until it is deployed a file
  referenced by its Matrix event (a Matrix room attachment, a channel
  file's room copy) cannot be read and is noted for the model, while one
  referenced by its `mxc://` URI is read directly as before; an older
  oracle script reads every Matrix file through the download stream RPCs
  (`downloadEventMediaStream`, `downloadMxcMediaStream`) that the new
  gateway no longer has.
- **Shared bot account.** Every extra client logged in as the oracle user is
  a separate device that also answers room messages and that every peer has
  to encrypt to. Keep the device list short: the gateway device (`deviceId`
  in `/matrix/status`), the plugins device, and whatever the operator's own
  tooling needs. Prune with `POST /_matrix/client/v3/delete_devices`
  (password UIA). `POST /debug/matrix/rotate-device` logs out only the
  previous device of this runtime.
- `/login` answers 429 with `retry_after_ms` when many objects log in through
  the Worker's shared egress addresses; both logins retry three times.

### Rooms: group chats

The bot joins every room it is invited to (the SDK's autojoin, as on Node).
A room is direct when its verified canonical alias (see
[Rooms and aliases](#rooms-and-aliases)) is a user↔oracle alias of this
oracle, when its `m.room.create` event carries `is_direct`, or when it has
≤ 2 joined members; every other room is a group room. An alias lookup that
fails counts as no alias for this decision. The alias rule is
this runtime's addition to Node's two: a real user↔oracle room holds the
rooms appservice bot and the memory-engine bot as well (four members on
devnet), and counting them would have silenced the oracle in the one room
it must always answer in.

What happens in a group room is the gateway's `MATRIX_GROUP_ROOMS` policy:

- `silent` — **the default**: the bot never speaks in a group room and
  captures nothing there; no typing indicator, no turn, no user object woken,
  one `not answered (group-rooms-off)` log line per message. The bot only
  ever talks in direct rooms: the user↔oracle room and the task rooms it
  creates. Pick this unless the Node group-chat lane below has been
  reviewed for the deployment.
- `gate` — the Node group-chat lane, described next.
- `answer` — every room is treated as direct (Node without the plugin).

With `gate` the gateway runs the Node group-chat gate before a message
becomes a turn (`src/matrix/group-chat.ts`):

- It answers a message that mentions the bot (`m.mentions.user_ids`), one
  that quote-replies a message the bot sent, or one inside a thread the bot
  answered in within `GROUP_CHAT_ACTIVE_THREAD_TTL_MS` (30 min; the map is
  in memory and mirrored in the durable `group_bot_threads` table, so a
  restart forgets nothing). Everything else is ignored: no typing, no turn,
  no user object woken, one `not answered (ignored)` log line.
- An answer is skipped (`power-level` in the log) when the bot's power
  level is below the room's `m.room.message` threshold or
  `GROUP_CHAT_REQUIRE_POWER_LEVEL`.
- Every group message, answered or not, is captured into the room's
  channel memory: a durable per-room buffer (`group_message_buffer`) that is
  compacted at 20 messages, and just in time before an answer when ≥ 5 are
  waiting (bounded to 3 s so the reply is not held up), into a summary chunk
  (`group_memory_chunks`, FTS5-indexed). The summary is produced by the
  speaker's user object with the platform's small model and the Node
  prompt (`summarizeGroupMessages`) — the gateway script holds no model
  keys. One chunk covers at most the 50 oldest buffered messages. A failed
  summary leaves the batch buffered; automatic compaction of that room then
  backs off for 1 minute, doubling up to 30 minutes.
- The turn the gate lets through carries `roomKind: 'group'` and the
  speaker's display name (the room's member event, else the profile, else
  the user id; cached `GROUP_CHAT_ROOM_INFO_TTL_MS`): the user object
  stores the message as `[DisplayName]: …` with `senderDid` /
  `senderMatrixUserId` / `senderDisplayName` / `threadId` / `eventId` in
  the message's `additional_kwargs`, and the `matrix-group-chats` plugin
  offers `recall_channel_memory`, `search_channel_memory`, `pin_room_fact`
  and `unpin_room_fact` (all backed by the gateway's tables) — in group
  rooms only. A room message that names the bot's user id reaches the
  model as `(USER MENTIONED YOU @AI_AGENT)`, the Node bridge's rewrite.
- `status.groupChat` counts buffered messages, chunks and facts.
- A member whose messages the gate lets through still needs a user object
  that can boot; on a VFS-backed deployment that means a delegation to this
  oracle. A member without one is answered with the "try again" notice
  (the turn fails to load an owner copy), exactly as their 1:1 room would.

### Rooms and aliases

- **Which alias a room has.** A room's `m.room.canonical_alias` is
  ordinary room state that any member with the power level can set, and a
  homeserver does not check an alias that lives on another server. The
  gateway therefore counts a canonical alias only when it is a user↔oracle
  alias of this oracle _and_ the alias's own server resolves it to this
  very room (`src/matrix/room-alias.ts`). An alias that resolves to another
  room or to nothing means the room has no alias. Verdicts are kept in
  memory per room for 30 minutes (at most 5,000 rooms) and dropped when an
  `m.room.canonical_alias` event arrives; the alias a message was verified
  with is the one it is attributed with, even when such an event lands
  while the check runs. The thread a message belongs to is resolved
  alongside the alias and homeserver lookups, not after them. A lookup
  that fails is no
  verdict: the message keeps its inbox row
  (`ingest: could not prepare … keeping it in the inbox for a replay`) and
  is replayed 60 s later; every replay is charged to the row.
- **Who a room message belongs to.** A DID-shaped sender
  (`@did-ixo-…:server`) is that DID. A non-DID sender in a user↔oracle
  room is the room's owner, named by its verified alias, but only when the
  sender's server is the alias's server; anyone else there is unmapped and
  wakes no user object. Either way the server the identity came from (the
  sender's, or the alias's) must be the user's registered homeserver: the
  MatrixHomeServer service of their DID document, resolved through
  Blocksync (each lookup bounded at 5 s) and cached six hours, in storage
  and in an in-memory memo in front of it. Anyone can
  register `@did-ixo-<someone>` on a server of their own, so a message
  whose server does not match is dropped before any user object is woken
  (`ingest dropped … : foreign`, a warning). A DID document that names no
  homeserver falls back to the oracle's own server (`MATRIX_HOMESERVER_NAME`,
  else the bot's), and that answer is cached for 5 minutes only
  (`UNREGISTERED_CACHE_TTL_MS`), so a homeserver registered since is
  picked up soon: senders on it are accepted, senders anywhere else are
  not. A DID Blocksync has no record of yet also gets the oracle's own
  server, and nothing is cached for it. A Blocksync that cannot be reached is no verdict: the last cached
  server is used even when its six hours are up (a registration rarely
  moves; a stale entry is logged `using the expired cached …`), and with
  nothing cached the message is neither dropped nor run — its inbox row
  stays (`ingest: no homeserver verdict for … keeping …`, a warning) and it
  is replayed 60 s later, and again on the next start. Each replay is
  charged to the row, so an outage longer than its replays ends in the "try
  again" notice, never a silent drop. Two members writing in one thread of
  a group room are two turns, each in its own user object.
- The user ↔ oracle room alias is
  `#<userDid>_<oracleENTITYDid>:<the USER's homeserver>` — the entity DID
  (`ORACLE_ENTITY_DID`), not the account DID, and the user's homeserver from
  their DID document's MatrixHomeServer service (resolved through Blocksync,
  cached six hours; when Blocksync fails, the expired cached server, else
  the oracle's own — a wrong guess there only misses the room), exactly as
  the Node runtime builds it. A decoupled
  deployment (users on one homeserver, the bot on another) resolves nothing
  otherwise. Room ids are cached per user for 30 minutes.
- Room state right after an invite: `getRoomState`, `getRoomStateEvent` and
  `sendStateEvent` answer a 403 (not yet a member) by accepting the pending
  invite and retrying for up to 5 s, so a membership check, or the
  delegation a new user's Hub deposit writes (`POST /delegation`), that
  lands before the sync loop has joined a just-created room does not fail.
  This happens while the bot restarts: an invite seen in the restart's first
  sync is tried four times in about 3.5 s before the client is marked
  running, gives up, and is joined only when the start finishes (the start
  joins pending invites last), and a start sometimes takes 30 to 250 s after
  its first sync (mainnet Yo, 14 Nov 2026: 194 starts in 10 h, median 1.3 s,
  slowest 248 s). A call that still fails logs a warning
  `[matrix-bot] <call> in <room> failed: <homeserver message>`; a join made
  this way logs `[matrix-bot] <call>: joined <room> and trying again`.
- Dedicated task rooms are created by the gateway (`createDedicatedRoom`:
  private, the user invited, a summary posted) for `before-action` tasks,
  on the `auto` heuristic or `dedicatedRoom: 'yes'`; replies there reach the
  user's object like the main room. Leave rooms that are finished with
  rather than letting the bot accumulate hundreds.
- The memory engine needs `x-room-id` (a generic `invalid_token` otherwise);
  every turn therefore runs inside the user's oracle room — Matrix turns
  bring it, HTTP turns take it from the session row or resolve the alias.
- Replies go into threads, one session per thread
  ([above](#turns-threads-are-sessions)).

## User objects and the owner copy

- **Boot.** A warm object opens its working copy directly. A cold object (no
  working copy) loads the user's VFS file, retrying transient failures three
  times (1 s / 2 s / 4 s); if it still fails, the request fails instead of
  opening an empty database — an empty start would hide the user's history
  and, once dirtied, be flushed over the real copy. The shell answers with an
  honest code (`owner-store/owner-copy-errors.ts`): 503
  `OWNER_COPY_UNAVAILABLE` (`retryable: true`) for a transient failure; 403
  `NO_VFS_DELEGATION` when the user's delegation to the oracle (or the lack
  of one) carries no `ixo:filesystem` capability over `/.oracles`; 403
  `VFS_AUTH_FAILED` when the VFS rejected the oracle's credentials. Only a successful listing with no file yields an empty
  working copy. An owner copy that loads but is not a database (a short or
  truncated file passes the import's header check) fails the boot and
  leaves the cold object empty again, so the next request retries instead
  of opening a broken file on every boot. A boot that fails after the
  database was opened closes every connection and forgets its in-memory
  state; the next request or alarm boots afresh.
- **What a boot costs.** A boot checks for local turns with one
  `SELECT 1 … LIMIT 1` (the boot log reads `turns=yes` or `turns=none`). It
  hashes the whole working copy only while a legacy Matrix copy may still
  need removing (the store can remove one, `legacyCleared` is unset, and
  the copy holds turns). A zero-turn copy probes the gateway for a legacy
  copy: a probe that proves there is none, or finds a copy without turns,
  is remembered (`meta:legacyUnusable`) and later boots skip it. A legacy
  read that fails (Matrix unreachable, a failed download) is no answer: it
  is logged as a warning, does not fail the boot, and the next boot probes
  again. Adopting a legacy copy clears the marker.
- **Never wipe on a failed check.** A `head()` that fails (a VFS error), or
  that lands in the flush's own window between its two moves (see below),
  is UNKNOWN, never a deletion. Even a
  proven upstream absence never auto-wipes a working copy that holds turns;
  it is re-uploaded on the next flush. Only a zero-turn copy is dropped; a
  genuine "forget me" goes through the explicit `remove()` path. A file
  that changed upstream (a new etag) is re-imported only when every local
  write was already uploaded; over local writes that are not uploaded yet
  the local copy is kept, marked dirty and replaces the upstream file on
  the next flush (`owner copy … changed upstream … keeping the local copy`,
  a warning).
- **Flush.** The first write after an upload records a deadline 24 h out
  (`meta:flushAt`, `FLUSH_DEBOUNCE_MS`) and arms the alarm for it; later
  writes never push it back. The alarm is shared with the realtime
  heartbeat, the durable-run keep-alive, task runs, compaction and the R2
  tier, so a wake alone never uploads: the tick consults the deadline
  (`do/flush-schedule.ts`) and a dirty copy waits until it is due. The only
  early uploads are the explicit ones (`POST /debug/storage/flush`, a new
  delegation only while a flush failure is recorded — a user who
  alternates two clients' delegations does not upload per request — the
  legacy migration, a reset) and the one before an idle eviction. The dirty
  mark and the deadline are written once per debounce window, not per
  turn. A copy dirtied
  by an older build with no deadline on disk uploads once, then the
  debounce applies. A failed upload replaces the deadline with the
  10-minute retry, so a failing store is retried on that clock and not on
  every wake. The
  export pins a snapshot of the chunk VFS and reads it exactly twice: one
  streamed pass computes the hash (the change gate) and the gzipped length
  the upload needs (`owner-store/measure.ts`), and, only when the bytes
  changed, a second pass streams gzip → tus upload in 5 MiB parts (files
  ≤ 5 MiB in one `POST`) → a temp path (`.uploading-<ts>`). The swap is
  moves only (`src/owner-store/ixo-vfs-store.ts`): `batch/move` of the old
  file aside to `.replaced-<ts>`, `batch/move` of the temp into place, and
  only then `batch/delete` of the old copy and of leftovers of earlier
  flushes (`.uploading-` and `.replaced-` files). The path is empty only
  between the two moves. When the move into place fails for good, the old
  file is moved back before the flush fails; when that restore fails too,
  the log says `… is empty: the previous copy stays at <path>.replaced-…`
  and the next good flush cleans it up. While the path is empty after such
  a failed swap, `head()` and `load()` use the newest `.replaced-<ts>`
  copy (never an `.uploading-` temp, whose swap did not finish), so a boot
  or reset in that state loads the previous copy instead of nothing. A
  "Destination occupied" answer (409) moves the occupant aside as well. A
  move whose response was lost but which the VFS committed answers its
  retry with a per-item 409 ("File changed concurrently"); when the file
  being moved is then already at its destination, the move counts as
  done. Two passes, not three, because
  with the R2 page tier every pass over a cold file is one R2 GET per
  1 MiB segment. Every request is retried 3× (2 s / 5 s / 15 s; parts
  resume from `HEAD`); a flush that still fails leaves the copy dirty and
  retries after 10 min, logged at error from the third consecutive failure.
  A leftover may be the only complete copy, so none is deleted before a
  new file has landed. Nothing is ever written to Matrix media.
- **Idle eviction.** After five days without a request from the user
  (`IDLE_EVICT_MS`) the working copy is wiped — only after a flush and a
  check that the upstream copy is current (generation + hash); otherwise it
  stays and the check repeats. The object's own wakes do not count as
  access: the alarm, flushes (scheduled or `POST /debug/storage/flush`),
  the tier flush, a reset, the task and run status reads
  (`GET /debug/tasks`, `GET /debug/runs`) and the
  `GET /debug/sessions/:id` and `GET /debug/memory-schema` reads boot it
  with `ready(…, { recordAccess: false })`. The last access is kept in memory
  and written to storage (`meta:lastAccessAt`) on an instance's first
  request, then at most hourly, and before every idle decision; an instance
  that unloads can therefore lose up to an hour of it. A scheduled task or
  any other pending deadline (a flush retry, a run, compaction) keeps the
  copy; the R2 tier's next pass does not, because the wipe deletes the
  object's R2 prefix with the working copy, and the idle decision runs
  before the tier pass. A request can arrive while that check awaits (the hash reads the
  whole file, from R2 for tiered pages), so idleness is read again after it
  (last access, dirty flag, runs, a flush in flight); activity keeps the
  copy (`became active during the idle check`). The object drops its handles
  before the wipe starts, and a request arriving during the wipe waits for
  it and boots afresh from the owner copy (`src/do/idle-eviction.ts`).
  Every deadline armed between ticks (a flush or its retry, a task,
  compaction, a run's keep-alive or recovery) also lowers the stored
  housekeeping deadline (`meta:housekeepingAt`), which the heartbeat-only
  fast path trusts, so an attached socket never delays them; a run's
  keep-alive deadline is what boots a reset object to recover its runs. `GET /debug/storage` shows `writeGeneration` /
  `uploadedGeneration`, `dirty`, `nextFlushAt` (the deadline, absent when
  clean), `lastFlushAt`, `flushFailures`, `flushWaitsForDelegation`,
  `lastVacuumAt`, `legacyCleared`, `indexingInFlight`, `flushInFlight` and
  the alarm.
- **A user without a delegation.** The owner copy is written with the user's
  delegation to the oracle (`ixo:filesystem` on `/.oracles`). When an upload
  fails because there is none, or it carries no such capability
  (`VfsNoDelegationError`), the copy is not retried every 10 min: the object
  logs once (`owner copy for <did> waits for a delegation — working copy
kept, no retry until one arrives`), drops the flush deadline and records
  `meta:flushWaitsForDelegation` (`flushWaitsForDelegation` in
  `/debug/storage`). The working copy stays in Durable Object storage and is
  never evicted while it waits. The next delegation the object receives —
  `POST /delegation`, a request's delegation header, or the room-state
  deposit a header-less turn reads — clears the wait and uploads at once
  (`has a delegation again — uploading the owner copy that waited for it`).
  Before this, such users were retried every 10 min indefinitely (thousands
  of `owner-store flush failed (N in a row)` lines each).
- **Session titles** are generated in the background (`ctx.waitUntil`),
  bounded by a 15 s timeout and by the turn's abort, so `done` and the
  Matrix reply never wait for them. Restricted task sessions get no title.
- **Expired plugin blobs** (`blob:` keys in the object's KV) are swept one
  page of 128 keys per alarm tick, resuming from an in-memory cursor; a
  new sweep starts at most once an hour per object instance
  (`BLOB_SWEEP_INTERVAL_MS`), and the follow-up tick is armed after the
  idle decision, so it never keeps an idle copy alive. A failing sweep is
  logged and does not fail the tick.
- **VACUUM** runs on a quiet object (no turn for 10 min, not dirty, no flush
  in progress, file ≥ 4 MB with > 20 % free pages, at most once per 6 h,
  2× the file below the 10 GB cap; `src/sqlite/vacuum-policy.ts`) through
  `VACUUM INTO` a spill file swapped in atomically, so a rebuild of a
  multi-hundred-MB file needs constant memory.
- **R2 page tier** (`TIER_BUCKET` bound; [architecture](architecture.md#r2-page-tier)).
  The housekeeping alarm runs an eviction pass at most every six hours
  (after the owner-store flush and the idle decision, never over a flush in
  flight or while a run executes): chunks untouched for `TIER_EVICT_AFTER_PERIODS` days go to R2 in
  rewritten 1 MiB segments, at most 64 segments per pass (the rest re-arms
  in a minute). A pass holds the database lock only for its storage steps
  (planning, reading one segment's rows, committing that segment), never
  across an R2 upload, so a turn that starts mid-pass is not blocked. When
  the file changed under a segment (a truncation, an import, a rename or
  delete, a snapshot opened), the pass stops, its upload is queued for
  deletion, and the next pass starts over. The orphan sweep (R2 objects the
  map no longer references) runs from a persisted schedule: at most weekly,
  one R2 listing page (1,000 keys) per step, resuming where it stopped,
  never while a pass has uploads in flight. It deletes only keys shaped like
  tier segments (`<object id>/<file>/<segno>.<gen>`), so the result store's
  `<object id>/results/…` objects in the same bucket are left alone. The log line
  reads `tier pass for <did>: N chunks → R2 in S segment(s), H hot rows
(M MB) kept, P segment(s) pending`. `GET /debug/storage` → `tier` shows
  `hotRows`/`hotBytes`, `coldSegments`/`coldBytes`, the R2 op counters,
  `coldMisses` / `missResolutions` / `retries` (how often a turn had to
  fetch), `pendingDeletes` and `lastPassAt`. A `tier segment … missing in
R2` error means the bucket lost an object the map references — the
  user's VFS file is intact; `POST /debug/storage/reset` reloads from it.
  The idle wipe deletes the object's R2 prefix along with the working copy.
- **Chunk cache.** `CHUNK_CACHE_BYTES` (default 4 MiB) sizes the per-object
  LRU of clean chunks. Measured on devnet with a 28 MB file, 8 MiB was
  indistinguishable in turn latency (the LLM round-trip dominates), so the
  default stays small; `8m` is the knob for unusually large working sets.
  An idle user object is unloaded by the platform within ~10–15 s of its
  last request; the next request re-opens the file (~200–400 chunk rows).
- **Legacy Matrix copies** of migrated users are redacted once the VFS is
  confirmed to hold the file (`removeLegacyCopy`, logged as `legacy Matrix
copy removed`; `legacyCleared` in `/debug/storage`).
  The import itself is streamed (see [architecture](architecture.md#self-sovereign-storage)):
  decrypt → gunzip → header check → chunk VFS, then the flush to the VFS
  from a snapshot; a legacy file of any size costs a few chunks of memory,
  and a failed VFS write after the import keeps the working copy dirty and
  retried every 10 min while the object serves the imported history. The
  boot log reads `imported N bytes from legacy Matrix media` followed by
  `migrated N bytes from legacy Matrix media to vfs (<etag>)`. When the VFS
  holds no file, a legacy read that fails (Matrix unreachable, a forbidden
  or failed media download) fails the boot like any owner-copy load, and the
  next request retries; it never starts an empty history. Only a legacy
  copy proven unusable (its whole header arrived and is not SQLite) counts
  as absent, logged at error as `legacy Matrix copy is unusable`; and a
  legacy copy whose room key is provably gone lets the user start empty
  (next section). A legacy copy is redacted only when a fresh check says it
  can be decrypted right now: a copy that cannot be read was never imported,
  so it is kept (`legacy Matrix copy … kept`).

### Old history whose key is missing

A user who comes from the Node runtime has their history in one encrypted
Matrix media event of their room (`m.ixo.media_state` points at it). If the
oracle account's key backup no longer holds the room key of that event, no
retry can ever read it. Such a user is started with an **empty** history
instead of being refused for good, under one rule and no other:

- **The only trigger** is the gateway answering `key-missing-from-backup`
  (`MatrixGatewayObject.checkUserSnapshotKey`, on
  `MatrixBotDO.checkHistoricalKey` of `@ixo/matrix-bot-workers-sdk`). It
  answers that only when, in one call: the event exists and is megolm; this
  device cannot decrypt it and the failure is exactly
  `HISTORICAL_MESSAGE_WORKING_BACKUP`; the server's current backup version
  is the one the device has active; `GET /room_keys/keys/{room}/{session}`
  for that version returned 404 `M_NOT_FOUND`; the backup read again
  afterwards has the same version, etag and key count; the pointer still
  names the same event; and the event still does not decrypt.
- **Everything else refuses as before** (503 `OWNER_COPY_UNAVAILABLE`,
  retryable): a network error, a timeout, a 5xx, a 429, a backup that is not
  active, is being replaced or changed during the check, a key that IS in
  the backup, any other decryption failure, an unreachable gateway, a
  gateway build without the check, and a VFS that could not be read (no
  delegation). Nothing is concluded from an error message, from a count of
  attempts or from elapsed time.
- **Recorded first.** Before the user starts, a record is written to the
  user object's storage (`meta:legacyKeyMissing`) and read back; if that
  fails the user is refused (503, "…the record that keeps it recoverable
  could not be saved…"). The record holds the room, the event id, the
  pointer content as found, the megolm session id, the sending user and
  device, the backup version, etag and key count that were checked, the
  times and the runtime version. No key material and no message content.
  It is copied into the user's database (`user_kv`, namespace
  `runtime.legacy-history`, key `key-missing`), which goes to their VFS with
  the next save.
- **Nothing is deleted.** The event, its media and the pointer stay in the
  room. The runtime writes nothing to Matrix on this path, and the cleanup
  that redacts a migrated copy skips a copy it cannot decrypt.
- **Slack.** One alert per user and checkpoint (`SLACK_ALERT_WEBHOOK_URL`),
  sent after the boot and starting with the network, like every runtime
  alert (`[testnet] …`). A failed or unconfigured send is logged at error and
  tried again on every boot until Slack has accepted it once. Workers Logs
  carry one line: `[legacy-key] {"event":"legacy_history_key_missing",…}`.

**What happens later.**

- _The user has not chatted since._ Every boot asks the key check again
  (a few requests). The day it stops confirming the key missing, the legacy
  copy is read as for anybody else, imported, saved to the VFS and then
  redacted as an ordinary migrated copy. A second alert says so
  (`Old chat history recovered and imported`).
- _The user has chatted since._ Nothing is probed and nothing is imported:
  two histories cannot be merged, and the new one is the user's. The old
  copy stays in the room.

**Restoring an old history by hand** (the user has chatted since and wants
the old history instead of the new one):

1. Put the room key back into the oracle account's backup. The alert names
   the megolm session; the room bot's backup, or the user's own, may still
   hold it. The gateway fetches a key from the backup the first time it
   needs it; nothing has to be restarted.
2. Keep the new history: download the user's
   `/.oracles/<oracleDid>/state.db.gz` from their VFS and store it aside.
3. Remove that file from the VFS, then `POST /debug/storage/reset` for the
   user. The object boots cold, finds no VFS file, reads the legacy copy and
   imports it.
4. Confirm with `GET /debug/storage` (turns present) and the boot log
   (`imported N bytes from legacy Matrix media`).

There is no step that merges the two. Until step 3 nothing is lost: both
copies exist.

## Realtime channel

The engine.io heartbeat runs from the object's alarm, not from a timer: a
wake every 180 s (`PING_INTERVAL_MS`) sends the ping and closes sockets that
missed interval + timeout (240 s), then the object hibernates again. A wake
that is only due for the heartbeat re-arms without opening the database.
Sockets and their ping/pong bookkeeping live on the socket attachments and
are re-adopted from `ctx.getWebSockets()` on every wake. Pending browser
calls do not survive a restart (neither does the turn that made them).
A socket joins only a session of the user its CONNECT token proves; a
session lookup that fails refuses it. Browser tools and AG-UI actions follow
the [frontend bridge](frontend-bridge.md) contract: each invocation has its
own id, goes to one socket of its session that can run it and settles only
from that socket; a result from another socket, with a different
`sessionId`, or for an invocation already settled is rejected with a
`[realtime] … rejected:` warning that names ids only. The executor is a
foreground socket (a tab showing the chat: the one with the latest client
event, else the one that connected last), else, for a browser tool, a
background executor that declared it in its CONNECT (`executor: 'background'`, `tools`: at
most 24 valid names, cut further only when the 2 KiB socket attachment
would not hold them, with one `[realtime] background executor …` warning
that counts the dropped names). A background executor gets no fan-out and
never counts for the session's drain (history indexing runs when the last
foreground socket goes).

A call no socket can take is parked, not failed: it waits, unsent, until a
socket of its session that can run it passes CONNECT, which receives every
parked call it can run, oldest first, right after its `connected` event
(`[realtime] … parked: …` and `[realtime] parked … sent to …` log lines,
identifiers only). A parked call ends as never sent when the turn aborts
(`… was not sent: the turn was aborted`) or when the park deadline passes
(`FRONTEND_PARK_TIMEOUT_MS`, default 300 s, at most 2147483647:
`<Browser tool|AG-UI action> <name> was not sent: no browser joined session <id> within <n> s. Ask the user to open this chat; do not retry on your own.`);
both are definite failures (`FrontendCallNotSentError`), so a write tool's
claim is released, even on an aborted turn. After a park deadline the
session's later calls fail at once (`… was not sent: no browser has joined
session <id> since an earlier call waited <n> s for one. …`) until a socket
of the session passes CONNECT; the mark is in memory and lost when the
object hibernates. The turn's own deadline (`TURN_TIMEOUT_MS`) ends the
wait first when it is sooner. Parked calls count toward the 256 calls in
flight per user (`MAX_PENDING_FRONTEND_CALLS`); past it new calls are
refused as never sent. Wallet signing (`sign_ixo_transaction`,
`request_pod_signature`) never parks: it is refused at once
(`unavailable`) unless a socket can run the action now
(`ctx.frontend.canDispatch`: a foreground tab, since a background executor
never runs an AG-UI action).
A sent call whose answer misses its deadline or whose socket goes resolves
with `FRONTEND_OUTCOME_UNKNOWN` and is never re-sent. `GET /debug/realtime`
shows `pendingCalls` (each with `parked`, and the executing socket's
`executorSid` once sent), `parkedCalls`, `completedCalls`, and per socket
`executor` (`foreground` / `background`, with the kept `tools` count). A
dead connection is noticed by either side after up to four minutes; the
client SDK's reconnect then restores it. `socket.io-client` must use
`transports: ['websocket']`.

Until its CONNECT is accepted a socket is unauthenticated, and it is
bounded accordingly (`src/realtime/realtime-endpoint.ts`): it must
authenticate within 10 s (`HANDSHAKE_DEADLINE_MS`) or is closed with 4408,
and a socket restored after a restart gets only the rest of that window.
One CONNECT per socket is validated at a time (a second one meanwhile is
ignored). No heartbeat alarm is armed for it, and `nextPingAt` counts only
authenticated sockets. A text frame over `MAX_PAYLOAD_BYTES` (1,000,000
bytes of UTF-8, the limit the OPEN handshake advertises) closes the socket
with 1009 before it is parsed.

Turn events reach the sockets too, mirrored through the event router's
taps on the Node runtime's wire: the socket event `event` carrying
`{ eventName, payload }` (`tool_call`, `render_component`, `router_update`,
`message_cache_invalidation`, …), which is the envelope the client SDK
validates before it dispatches, to the session's foreground sockets only.
`browser_tool_call` and `action_call` are
not mirrored: they reach a socket only as a dispatched invocation, by name
with the raw payload, because the SDK executes them. `message` / `done`
chunks stay SSE-only.

Background work is bounded: the session-history indexer runs under
`ctx.waitUntil` with at most two attempts, 3 s apart, each with a 20 s
timeout on the memory-engine request; see
[Session history uploads](#session-history-uploads-to-the-memory-engine)
for the request rules, refusals and the catch-up. Task-run sessions
(`task:<id>`) are never indexed: a session create indexes the user's most
recent conversation, skipping task runs.

### Session history uploads to the memory engine

`src/memory/session-history-indexer.ts` sends a session's messages after its
`last_processed_count` to `POST <MEMORY_ENGINE_URL>/messages` (triggers: a
session create indexes the previous session, a delete, the last realtime
disconnect, a channel session quiet for `CHANNEL_HISTORY_INDEX_DEBOUNCE_MS`,
and the housekeeping catch-up below).

Request rules (the engine's, `memory-engine-workers` docs/API.md): at most
**50 messages per request, counted after the conversation filter**
(`MEMORY_UPLOAD_MAX_MESSAGES`; tool results and flagged replies are not
sent), at most 16 KiB of content per message
(`MEMORY_UPLOAD_MAX_MESSAGE_BYTES`) and a body of at most 512 KiB (half the
engine's 1 MiB cap). A longer backlog goes up as consecutive requests
("parts"), oldest first; a part always holds whole transcript messages and
the count advances after each accepted part, so a failure in part N keeps
parts 1..N-1 and the next pass resumes at N. A message over 16 KiB is split
into pieces marked `[part i/n] `; past 8 pieces (about 128 KiB) the rest is
cut and the last piece ends `[message cut here: N more bytes not stored]`.
Labels are cut to the engine's 500 characters. Every message carries a
`uuid` (UUIDv8 over the session, the message's position and its text): a
part sent again after a lost answer is stored once by the Workers engine,
which deduplicates on it (the old engine ignores it).

Before this fix a part was 200 transcript messages counted before the filter:
any chat that passed about 50 messages without a quiet period was refused
whole (`422 MESSAGES_INVALID` "Array must contain at most 50 element(s)"),
retried, never advanced, and every later message of that session stayed out
of memory (mainnet Yo, Nov 13–15 2026: 555 refusals, 222 sessions).

Refusals follow the engine's error contract (`retryable`, `retry_after_ms`,
and `reason` / `index` / `limit` when the engine sends them):

| Refusal                                                                                            | What the indexer does                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| count rule (`reason` `too_many:messages`, or "at most N element(s)/items")                         | sends at most N (else half) per request from then on (for the object's life) and goes on                                                                                                                                                                                                                                                                                                                         |
| 413 `BODY_TOO_LARGE` / `body_too_large`                                                            | lowers the body size (strictly, by a tenth at least) and goes on                                                                                                                                                                                                                                                                                                                                                 |
| 413 `EPISODE_TOO_LARGE` / `too_large:messages[].content`                                           | splits messages at the engine's limit (strictly smaller, by a tenth at least) and goes on                                                                                                                                                                                                                                                                                                                        |
| other content refusal (422 `MESSAGES_INVALID` / `BODY_INVALID`, 400 `BAD_JSON`, code-less 422/413) | narrows down to the message (the one `index` names, else by halving) and **skips it with a warning** and advances, so it cannot block the session — but only with evidence that the refusal is about that message: a request accepted since the last skip, else the messages after it accepted in one request. Otherwise (an engine refusing every request for a shared reason) the pass stops and skips nothing |
| `retryable: true`, a 429 (`QUEUE_FULL`, `USER_RATE_LIMITED`, `BUDGET_EXCEEDED`, …)                 | waits `retry_after_ms` / `Retry-After` (else 1 s, 2 s) and resends the same part: ≤ 3 tries, ≤ 10 s a wait, ≤ 30 s a pass; a longer wait ends the pass with that wait as the backoff floor                                                                                                                                                                                                                       |
| plain 5xx, network error, timeout                                                                  | the pass's two attempts (3 s apart), resending the same part                                                                                                                                                                                                                                                                                                                                                     |
| anything else non-retryable (401/403 auth, 400 entity headers, 404, 507, 508 `CALLER_DEPTH`, …)    | stops the pass at once: the same request is not retried, nothing is skipped, the count stays                                                                                                                                                                                                                                                                                                                     |
| the engine's DID document cannot be read (engine down)                                             | a failed pass (backoff, backlog kept), not a skip; only a missing delegation (the mint fails) is a skip                                                                                                                                                                                                                                                                                                          |

A pass also stops starting requests after 100 requests or 60 s; the rest
follows on the next pass. After a failed pass the session backs off (1 min
doubling to 1 h; a pass that moved the count starts again at 1 min).

**Catch-up.** Every trigger writes `history:backlog:<sessionId>` to the
object's storage before its pass; a pass that leaves a backlog (failed,
deferred, out of budget) keeps it with a next time (5 min after progress,
else doubling from 10 min to 6 h, never sooner than the engine's
`retry_after_ms`) and arms the housekeeping alarm for it; a pass that
reaches the end removes it. Each full housekeeping tick starts one
background run (never two at once) over up to 3 due sessions (a session
with a run in progress waits) and keeps the recorded deadline, at least a
minute out, so an idle copy is not evicted before its history is uploaded.
Taking a session counts as an attempt, so a pass that never reports (the
isolate died, a call hung) counts too; after 8 attempts in a row without
progress the session is dropped from the record (`… dropping it from the
catch-up`): about a day at most. Its count stays, and its next trigger
uploads from there. The first full tick after the upgrade records the 5
most recent conversations updated in the last 14 days once
(`meta:historyBacklogSeeded`), so sessions stuck before the fix are uploaded
even if the person never writes again. A session with nothing new sends
nothing, but on a fresh instance its pass reads the transcript from the
start (the resume cursor lives in memory only). An evicted object is never
woken for it: the catch-up runs on ticks the object has anyway or that a
pass armed.

Recovery of a stuck session: its count is where the refusals left it, so the
next pass — the person's next message (after the quiet period), a session
create or end, or the catch-up (the first full tick after the upgrade: a
recently active user's daily flush, at the latest the idle-eviction tick
5 days after their last message) — uploads the whole backlog in parts of 50.

Log lines (counts and sizes only, never content; the engine's `detail` only
from a body with a `code`):

- `[history-indexer] session <id>: part <k> accepted (<n> messages from <m> transcript messages, <bytes> bytes; lastProcessedCount → <count>)`
- `[history-indexer] session <id>: backlog done, <n> messages in <k> parts[, <s> transcript messages skipped] (lastProcessedCount <from> → <to>)` — info, when a pass that needed more than one part reaches the end; a one-part pass logs `indexed session <id> into the memory engine (lastProcessedCount <from> → <to>)`.
- `[history-indexer] memory engine refused an upload for session <id> (<status> <code> reason=… retryable=… retry_after_ms=… detail="…"; rule=<count|body|message|invalid|retry|stop>): <n> messages from <m> transcript messages, <bytes> bytes, largest message <b> bytes; <what happens next>` — warn.
- `[history-indexer] stopping the pass for session <id>: …` and `giving up on session <id> … (lastProcessedCount <from> → <to>, <k> parts accepted this pass); next try in <s>s at the earliest` — the pass ended with a backlog.
- `[history-indexer] session <id>: pass budget spent (…); the rest follows on the next pass`.
- `[history-indexer] <userDid>: looking at the <n> most recent conversations once …` — the one-time seed.

Known limits: a message split into pieces gets piece ids that depend on the
limits in force, so if the engine's answer to such a part is lost and the
part is sent again after the indexer learned a lower limit (or on a fresh
instance), its pieces can be stored twice. The memory-echo filter
(`conversationReader`) starts afresh on each page the live path reads, so a
reply that repeats a memory search can still be sent when a page boundary
falls inside its turn.

## Anonymous response feedback

`POST /messages/:sessionId/:messageId/feedback` turns one user's free-text
feedback about one completed Agent reply into one Linear issue, in the team
and project from [configuration](configuration.md#anonymous-response-feedback)
(default: Studio, "User Feedback from Portal"). With the feature off the route
answers `404` and the transcripts carry no `capabilities` field, so the
Portal never shows the control.

Body: `{ submissionId, feedback, context }` — a client UUID v4 reused on
retry, 1–2000 characters, and the allowlisted context: `surface`, `locale`
(a language with an optional region only, such as `en`, `en-GB`, `es-419`),
`theme`, `deviceClass`, `viewportBucket`, `network`, and an optional
`portalBuildVersion` (a release such as `1.4.0` / `1.5.0-rc.2` /
`1.4.0+4f2ea36`, or a 7–40 character commit sha). Any other field or shape is
a `400`.

Every refusal carries `{ statusCode, code, message, retryable }`; the SDK
copies `code` and `retryable` onto its `RequestError`. `retryable: true`
means: send the same submission (same `submissionId`) again later.

| Status | `code`                            | Retryable | When                                                                                                                                     |
| ------ | --------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 200    |                                   |           | Delivered; or a replay of the delivered submission (same `submissionId`, same `submittedAt`, no second issue).                           |
| 400    | `FEEDBACK_INVALID`                | no        | Body not in the contract.                                                                                                                |
| 400    | `FEEDBACK_EMPTY`                  | no        | Empty after normalising and trimming.                                                                                                    |
| 401    |                                   |           | No valid UCAN invocation.                                                                                                                |
| 404    | `FEEDBACK_DISABLED`               | no        | The feature is off.                                                                                                                      |
| 404    | `FEEDBACK_TARGET_NOT_FOUND`       | no        | No such session or message in the caller's own database; a user message; a reply of the turn still running or recovering in the session. |
| 409    | `FEEDBACK_IN_FLIGHT`              | yes       | This same submission is being delivered right now (a client retrying after a timeout).                                                   |
| 409    | `FEEDBACK_ALREADY_SUBMITTED`      | no        | Different feedback for the message was delivered or is being delivered.                                                                  |
| 413    |                                   |           | Body over 16 KiB.                                                                                                                        |
| 422    | `FEEDBACK_CONTAINS_PERSONAL_DATA` | no        | The text holds an email, Matrix id, DID, wallet address, phone number, credential or secret-bearing URL.                                 |
| 429    | `FEEDBACK_RATE_LIMITED`           | yes       | More than 3 new submissions a minute from the user, or the per-IP limit (see configuration).                                             |
| 502    | `FEEDBACK_DELIVERY_FAILED`        | yes       | Linear did not confirm the issue after bounded retries; the reservation is released, so the user can send again.                         |

The text is screened after Unicode NFKC normalisation with invisible format
characters (zero-width spaces and joiners, bidi marks) removed, and that
normalised text is what is sent. Dates (`2026-10-05`), year ranges and
grouped amounts (`1 000 000`) are not taken for phone numbers.

The flow: the shell validates and screens the text, then asks the user's
object to check the target and reserve a marker (`message_feedback_markers`:
session id, message id, submission id, the submission it took over if any,
status, timestamps — one row per message, removed with its session; a table
an older build created gains the newer columns in place when the object
opens). The
shell then calls Linear: it looks for an issue whose description holds the
message's pseudonym and creates one only if there is none, at most three
attempts each with 250/500 ms backoff. Only a rate limit (HTTP 429 or
GraphQL `RATELIMITED`) waits for Linear's `X-RateLimit-*-Reset` (epoch ms)
instead — Linear sends those headers on every response, so they are not a
retry hint otherwise — and the sink gives up rather than wait more than 2 s.

A reservation the shell never settled (its isolate died) is reclaimed after
2 minutes. Taken over by the same submission, the pseudonym lookup finds the
issue it may already have created and the answer is `200`. Taken over by a
different submission, the issue that exists is the earlier one's: the new
text is not sent, the marker is settled under the earlier submission, and the
answer is `409 FEEDBACK_ALREADY_SUBMITTED` — never a `200` for text that went
nowhere.

**What the issue holds**: a neutral title (`[Agent feedback] <surface> ·
<UTC time>`), the screened feedback text, the submission id, keyed
pseudonyms of the user, session and message (`user_<hmac>`, …), the oracle's
entity DID and name, the deployment's default model and provider, the
allowlisted context, the QiForge build and the time.

**What never leaves the oracle, and what is never kept**: the prompt, the
reply, reasoning, tool calls or results, attachments, the user's DID, raw
session and message ids, the IP address (only its pseudonym keys the rate
limit), the user agent, URLs, payment data and location. The feedback text
is held only for the request: it is not written to the user's database or
the owner copy, and no log line carries it, the DID or the ids. The
feedback log lines are `[feedback] issue delivered`, `[feedback] an earlier
submission already delivered the issue`, `[feedback] delivery failed:
<status/code>` and the settle warnings. The shell's own lines that name a
caller — the bare-delegation `[auth]` warning and the `[shell] … failed`
error — log the matched route pattern (`/messages/:sessionId/:messageId/feedback`),
never the concrete path with its ids.

Pseudonyms are HMAC-SHA256 under `FEEDBACK_HMAC_SECRET`: whoever holds the
secret and a user's DID can recompute that user's pseudonym, so treat the
secret like the Linear key. Linking an issue to a user otherwise needs both
the Linear workspace and Cloudflare's own request logs (Workers Logs and
Logpush can record the request URL, and with it the raw session and message
ids, outside the runtime's control).

## Bundled plugins: what they refuse

The constants named here are listed in
[configuration](configuration.md#built-in-limits).

- **External MCP skills** (the opt-in `ExternalSkillsPlugin`): a supplier
  that cannot be reached leaves every approval as it was (the tool says so,
  the owner routes answer `503`); only a definite refusal, a changed manifest
  or a failed verification ends one. A run stops at its first limit and
  names it. Each refusal is logged under `[external-skills]` as `transient`
  or `refused`, without the owner's DID, the task or the answer. Details and
  values in [external MCP skills](external-mcp-skills.md).

- **Asks skills**: the model reads only the bundled release; the hosted
  connector is compared in the background, once per isolate and network
  folder, and a failed check is retried after `SKILLS_DRIFT_RETRY_MS`. A
  difference is one `[asks] skills drift: …` warning naming the folder and
  each path as `missing`, `extra` or `different`. A check that could not be
  completed is one `[asks] skills drift check for <folder> could not be
completed …` warning with the error's class, code and first line. A match
  logs nothing. Details and how to promote a release:
  [external MCP skills](external-mcp-skills.md#asks-and-ixo-capsules).

- **VFS file tools** act only on the file whose path equals the one given:
  `*` and `?` are not wildcards there (a real file whose name contains them
  still resolves), and a path that matches two files is refused.
  `vfs_share` refuses a wildcard path that is not a file. `vfs_move` and
  `vfs_delete` take files only and point the model at `vfs_glob` for a
  folder's files. `vfs_delete` takes at most 50 paths
  (`VFS_DELETE_MAX_PATHS`), looked up 6 at a time, each repeated path once.
  `vfs_read` answers with a metadata stub, without downloading, for an
  image or document over 10 MB and for a binary type it would not render.
  A path containing `*` or `?` is looked up through `/glob` in pages of 200
  until the page holding the exact path, at most 25 pages (5,000 matches);
  past that the tool refuses and asks for the file to be renamed rather
  than answering "not found". `VFS_REQUEST_TIMEOUT_MS` (default 20,000) and
  the turn's abort hold until the response body has been read; a stalled
  body fails as `Filesystem request timed out.` and is not retried.
- **Sandbox ↔ VFS transfers** are capped at 10 MB
  (`MAX_SANDBOX_TRANSFER_BYTES`): `sandbox_to_vfs` checks the size inside
  the sandbox before encoding, `vfs_to_sandbox` before downloading, and it
  always sends base64, so text in any encoding arrives byte for byte.
  `sandbox_write_blob` reports `success: false` for a failed write. A
  sandbox connect reads the user's secrets with one room-state read
  (`ctx.secrets.getAll()`).
- **Memory.** The Memory Engine keys everything by the oracle's domain
  entity: every request names it in `x-oracle-entity-did`
  (`ORACLE_ENTITY_DID`), the user's personal space is per (user, entity)
  and the shared knowledge is the entity's. The engine refuses a request
  without the header (`400 ENTITY_HEADER_MISSING` / `ENTITY_HEADER_INVALID`),
  an entity whose on-chain document does not list the oracle's agent
  account (`ORACLE_DID`) as a `linkedEntity` with `service: matrix` and
  `relationship: admin` (`403 ENTITY_NOT_VOUCHED`), and, fail closed, an
  entity it could not read from Blocksync with nothing usable cached
  (`403 ENTITY_UNVERIFIED`); there is no fallback to the agent DID. The
  runtime refuses to boot the memory plugin without a well-formed
  `ORACLE_ENTITY_DID` (`did:ixo:entity:` followed by 32 lower-case hex
  characters), and the prefetch and the
  history upload send nothing without one
  ([memory engine contract](configuration.md#memory-engine-contract)).
  `memory-engine__add_oracle_knowledge` is in the default tool surface, so
  every user's agent lists it, and the Memory Engine decides who may use
  it: the call is refused (`Forbidden: …`) unless the calling user is a
  domain member of the oracle's entity itself: a `controller` or the
  `owner` of that entity, the `id` of one of its `linkedEntity` items with
  `service: matrix` and `relationship: admin` (not `support`), or a member
  with positive voting power of a DAO group (`did:ixo:wasm:…`) among those;
  legacy `did:x:zQ3…` keys count as their `did:ixo:<address>` account. The
  engine caches the entity's document (members and vouched agents) for
  5 min and refuses while Blocksync is unreachable and nothing cached is
  usable. Because of that cache, an agent removed from the entity's
  `matrix` / `admin` links keeps access for up to 5 minutes, and for up to
  15 minutes during a Blocksync outage (the stale entry is served while
  Blocksync cannot be read). The call is also refused without
  `confirmed_insertion_from_user: true`. The agent has to confirm the scope
  with the user first: `public` knowledge is read by every user of the
  oracle, `private` by its domain members only. A fork that does not want
  the tool passes `selectedTools` without it.
- **Oracle documents.** `add_oracle_document`, `list_oracle_documents`
  and `delete_oracle_document` are native tools of the memory plugin (on
  unless `new MemoryPlugin({ documentTools: false })`), listed only next to
  the upstream memory tools, so a user without an `ixo:memory` delegation
  sees none of them. They call the engine's `/knowledge/documents` routes
  with the same UCAN invocation as the prefetch plus
  `x-oracle-entity-did` (`ORACLE_ENTITY_DID`, as on every engine path; never the `ORACLE_DID` fallback); the engine
  decides who may write (the same domain-member rule as
  `add_oracle_knowledge`) and the tool turns its refusals into plain
  sentences (`DOMAIN_ACCESS_DENIED`, `DOCUMENT_EXISTS`,
  `EPISODE_TOO_LARGE`, `DOCUMENT_TOO_LARGE`, `DOCUMENT_LIMIT`, 429
  queue/backlog/budget/rate with the retry hint). The source is a chat attachment (`source.kind` `attachment`, whose
  `ref` is the `[source: …]` value of the attached file) or a Library file (kind `vfs`, `ref` the path); one field pair, because a
  model asked to fill two optional source fields fills both. `group_as_document` is required with no default: `true` keeps the
  file as one document under a document id (listable, replaced by adding the
  same `document_id` again, removed whole; a replace or delete is accepted while the old text is still ingesting and finishes in the background), `false` stores each part as an
  ordinary knowledge episode with no document (found by search, removed
  one by one with `delete_episode`). The tool description tells the model to
  group a coherent record (a board resolution, a contract, a report), to store a file of unrelated facts as loose facts, and to ask
  the person when it cannot tell. It also refuses to write until
  `confirmed_insertion_from_user` is `true`, and `delete_oracle_document`
  until `confirmed_deletion_from_user` is. The text is read at most
  `MEMORY_DOCUMENT_MAX_CHARS` (default parts × part size, 768,000
  characters) and cut into parts of at
  most `MEMORY_DOCUMENT_CHUNK_BYTES` (12,000 bytes) on paragraph, line, then
  sentence boundaries, at most `MEMORY_DOCUMENT_MAX_CHUNKS` (64) parts; the
  product never exceeds the engine's 900,000-byte document cap. A part that
  would only name a page (`--- page 4 ---`) or hold only whitespace is
  never sent. A
  file needing more, or cut by the character cap, is refused with its size
  and nothing is written, unless the call passes `allow_truncation: true`
  (only the first parts are kept). A file without text is refused. A text-layer PDF or a text file may be up to 25 MB; a scanned PDF, an image or an Office file goes to the helper model only up to 10 MB, and a helper transcription the model cut off (`finish_reason: length`) counts as truncated. A PDF is read page by page and stops at the character cap. The extracted text is kept in memory for 10 minutes (4 files per user object), so the confirm-then-call round trip and a retry with `allow_truncation` do not download or parse the file again. A Library file needs the Files plugin on this oracle. After a
  successful add or delete the room's prefetch cache is dropped, like any
  memory write. The result string of a refused write is not an error
  result, so a refused call also drops the cache; that only costs one
  extra gather.
  - **Tool choice.** The memory manifest says the oracle-knowledge line is
    for knowledge typed in the chat, and that a file the person attached or
    a Library file always goes to `add_oracle_document`, never to
    `add_oracle_knowledge`, even when its text is visible in the
    conversation; the tool description opens with the same rule and the
    document tools are listed before the upstream ones.
  - **Ids and retries.** A grouped write without `document_id` gets one
    derived from the title (lowercase `[a-z0-9.-]`, at most 80 characters)
    plus the first 8 hex digits of the SHA-256 of the part contents, and the
    result reports it, so repeating the call after a timeout replaces
    instead of duplicating. After a timeout a grouped write is told to call
    again with the same id; a loose write is told not to retry and to search
    for what landed. `PARTIAL_QUEUE` reports how many parts were stored
    (grouped: call again with the same id; loose: do not retry). A 429
    carries the engine's `Retry-After`. In loose mode `document_id`,
    `if_exists` and `source_description` are ignored and the result lists
    them under `ignored_in_loose_mode`. A `delete_failed` document shows the
    engine's `delete_error` in `list_oracle_documents`, which also takes a
    `status` filter and a `limit` (default 100, at most 500); calling
    `delete_oracle_document` again retries it.
  - **Trade-offs.** There is no two-turn confirmation gate: like `clear`
    and `delete_episode`, a write or delete proceeds when the model passes
    `confirmed_insertion_from_user` / `confirmed_deletion_from_user` true,
    and the description tells it to ask the person first; a model that sets
    the flag unasked defeats it, and the engine's domain-member check is the
    real gate. A write holds the turn's write slot until the engine has
    queued every part (up to the 30 s client timeout, longer when a large
    file is read first), so another write tool of the same turn waits for
    it. A refused call (the string is not an error result) still drops the
    room's prefetch cache; that costs one extra gather.
- **MCP call timeouts.** Sandbox, memory-engine and Firecrawl tools are
  MCP tools; each call carries its timeout as the MCP request's own
  (`metadata.timeoutMs`, which the MCP SDK clears when the response
  arrives; without it the SDK cuts a call at 60 s): sandbox 180 s
  (`SANDBOX_MCP_TIMEOUT_MS`, the plugin and the VFS bridge), memory 420 s,
  Firecrawl 120 s. Each call also races the runtime's own always-cleared
  timer (`withCallTimeout`), which closes the client when it fires. No
  LangChain tool timeout is ever set (see the workerd rules in
  [architecture](architecture.md#rules-of-the-road-on-workerd)).
- **Composio** tools are not MCP tools and take no signal: each call is
  raced against 190 s (`COMPOSIO_TOOL_TIMEOUT_MS`) and the turn's abort,
  and the request is abandoned, not cancelled. The Composio client itself
  gives each HTTP attempt 60 s and retries a timed-out or 5xx `execute`
  up to twice, so a side-effecting Composio action can run more than once;
  the client exposes no option to turn that off.
- **User preferences.** `set_user_preferences` fails when the stored
  preferences could not be read, instead of overwriting them; a room with no
  preferences event yet still gets one. `tone` is at most 120 characters
  (`MAX_TONE_LENGTH`); a longer stored tone is cut to 120 when read.
- **Editor.** `delete_block` and `move_block` refuse a `secrets` or `skills`
  block, or a block with one nested inside it (`prop_not_editable`). One
  `call_editor_agent` run opens its document once, on the first content-tool
  call, and closes it when the run ends however it ends; the inner agent
  gets the turn's abort signal. A document write is sent at most
  `DOC_WRITE_MAX_ATTEMPTS` (4) times within `DOC_WRITE_RETRY_BUDGET_MS`
  (15 s), with back-off from `DOC_WRITE_BASE_BACKOFF_MS` (250 ms) and
  `retry_after_ms` honoured; only 408, 429, 5xx and network failures are
  retried (a 400, 401 or 413 abandons the write at once). A caller
  waits at most `DOC_FLUSH_TIMEOUT_MS` (20 s) for pending changes. The
  outcome of a write the guard gave up on is one of three codes: a write
  the homeserver forbade (`M_FORBIDDEN`) is `needs_access`; one it refused
  outright (a 400, 401 or 413) is `error` — nothing was stored and the
  same change must not be resent unchanged; one that was never
  acknowledged is `write_not_saved` — it may or may not have landed, so the
  document is re-read before retrying. A document that fails to load fails
  the tool within its retry budget instead of hanging; disposing it ends a
  load's back-off and availability wait at once. A client skips
  `POST /join` for a room it joined in the last 60 s
  (`JOIN_REUSE_WINDOW_MS`); a write refused with `M_FORBIDDEN` forgets
  that join, and a load
  refused with 403 after a skipped join joins and retries once.
- **Flows.** Flow writes go through the same guard and report the same
  three codes (`needs_access`, `error`, `write_not_saved`).
  The tools bind their schemas without limits and patterns, and only
  `create_template` carries a step's field descriptions (all 27 are bound
  together); each handler parses the strict schema first, so a size limit, a
  step id with a space or a secret literal comes back as `validation_failed`
  with the schema's message.
  `create_template` refuses a room that already holds a flow
  (`validation_failed`) and points at the edit tools. `add_step` keeps the
  flow's title, owner and step order and refuses a step id that already
  exists. `update_step` and `add_step` check every part of the change
  before the first write, so an invalid change writes nothing. Assigning a
  step authorises that DID to run it, so the assignee must be a `did:`
  value. Secret inputs — every input port the action catalogue flags
  `secret` (`src/plugins/flows/action-metadata.ts`: PINs, mnemonics, Matrix
  access tokens, passwords and recovery phrases, a plaintext OpenRouter
  key, deploy `secrets` maps), matched by name on every action — accept
  only a `{{<step>.output.<field>}}` reference to a step of the same flow,
  at any depth; a literal value, or anything else in braces, is refused.
  `fill_form` refuses any secret-named answer and a form that is running,
  completed or awaiting read-back. Authored flows are bounded
  (`src/plugins/flows/input-policy.ts`): 30 steps, 16,000 bytes of UTF-8
  per flow, 12,000 per step, 40 inputs and 8,000 bytes of inputs per step,
  8,000 bytes of form answers, plus caps on ids, names, descriptions,
  conditions, skills and form questions; a larger input is
  `validation_failed` naming the limit.
- **Browser tools and AG-UI actions** a request declares are checked per
  request (`src/plugins/portal/declared-tools.ts`): a name must match
  `^[A-Za-z0-9_-]{1,64}$`, a later duplicate is dropped, a description over
  2,048 characters or a schema over 16,384 drops the tool, and at most 64
  are kept. A request's dropped declarations are logged as one warning
  naming at most five of them
  (`Ignoring N declared browser tools: "<name>" (<reason>), … and M more`;
  `AG-UI actions` for the AG-UI plugin). A declared name
  equal to a server tool's name is not caught here: the plugins pass no
  reserved names.

## Artefact sweep

Expired artefact share copies (`art/<id>` in `ARTIFACT_BUCKET`) are deleted
by the cron tick of the script that binds the bucket (`src/artifacts/sweep.ts`),
so copies nobody opens again do not stay in the bucket. It needs a cron
trigger on that script: the single-script layout's `*/5 * * * *` keep-alive
cron covers it; in a gateway split, give the oracle script its own (the
example's devnet config uses `0 3 * * *`). The gateway script's cron never
sweeps. The keep-alive runs first; a failed keep-alive does not stop the
sweep and still fails the cron invocation afterwards.

- **State.** One JSON object, `artifact-sweep/state` (outside `art/`, so a
  lifecycle rule on `art/` never removes it):
  `{ v: 1, sweptAt, cursor }`. `sweptAt` is when the last full sweep ended;
  `cursor` is set while a sweep is unfinished. A missing or unreadable state
  counts as "never swept"; deleting it forces a full sweep on the next tick.
- **Throttle.** A tick with no unfinished sweep and a `sweptAt` younger than
  `ARTIFACT_SWEEP_INTERVAL_HOURS` (default 24) reads the state and stops.
  It logs nothing.
- **Bounded work.** A tick lists at most 20 pages of up to 1,000 objects
  (`include: ['customMetadata']`, never a per-object read) and deletes the
  copies whose `expiresAt` has passed, up to 1,000 keys per delete. A copy
  without a readable `expiresAt` is left alone. A larger bucket is finished
  over the next ticks from the stored cursor, whatever the interval.
- **Logs.** One line per tick that did work:
  `[artifacts] sweep finished: pages=… seen=… deleted=… unknown=… resumed=… elapsedMs=…`
  (`sweep paused, resumes next tick:` while pages remain). `unknown` counts
  objects without a readable `expiresAt`; a steady non-zero value means
  something else writes under `art/`. A failure logs
  `[artifacts] sweep failed: <error> (…counters)` once, writes no state, and
  the next tick retries from the last stored cursor. Two overlapping ticks
  are harmless: the second only re-deletes deleted keys.
- **Cost.** Per tick between sweeps: one Class B read (the state). Per sweep:
  one Class A list per page (up to 1,000 objects; R2 may return fewer per
  page when it includes metadata), one Class A write per tick the sweep
  spans (one for a bucket under 20,000 objects), one Class B read per tick,
  and free deletes. With the 5-minute cron that is 288 reads a day plus the
  daily sweep.
- **Stuck cursor.** A resume whose first list fails (`sweep failed` with
  `resumed=true pages=0`) drops the stored cursor and logs
  `sweep dropped its stored cursor`; the next tick starts a fresh sweep. A
  transient R2 error at that point costs the same restart. To force a fresh
  sweep by hand, delete the state object
  (`wrangler r2 object delete <bucket>/artifact-sweep/state --remote`).

## ChatGPT-subscription lane needs a proxy

`chatgpt.com` (the Codex backend the subscription lane talks to) answers
Cloudflare Workers egress with an HTML 403 before any authentication; the
API-key providers (OpenAI, Anthropic, Gemini, DeepSeek) and `auth.openai.com`
(device flow, token refresh) answer normally from a Worker. Without a proxy
the runtime probes once per 10 min and falls back to the platform model with
an `unreachable` notice. With one it works: set `BYO_CHATGPT_BACKEND_URL` to
a transparent proxy on a non-Cloudflare host (optionally gated with
`BYO_CHATGPT_PROXY_AUTH_TOKEN`, sent as `X-Proxy-Auth`); only the model
requests of that lane go through it, byte for byte, the OAuth flow stays
direct.

The devnet deployment uses `ixo-proxy-app` (`ghcr.io/ixoworld/ixo-proxy-server`,
one container per upstream, `UPSTREAM=https://chatgpt.com/backend-api/codex`,
no gate) behind nginx on `chatgpt.proxy.ixo.earth` (Vultr host, DNS-only
record) with `proxy_buffering off` and 10-minute idle timeouts — the limit is
silence between two chunks, the same 10 minutes the OpenAI client library
allows before the first byte. The vhost empties every caller-identifying
request header (`CF-*`, `X-Forwarded-*`, `X-Real-IP`, `True-Client-IP`,
`Forwarded`, `Via`, `CDN-Loop`): OpenAI's WAF blocks on `CF-Worker` and
`CF-Connecting-IP`, which Cloudflare stamps on a Worker's outbound requests.
Proven end to end: device-flow sign-in, a JSON turn answered with a
Responses-API id, a streaming turn delivering chunks as they are produced.

## BYO model the provider refuses

The pre-turn checks (credential present, token fresh, backend reachable)
cannot tell whether the user's provider serves the selected model, and the
account's model listing (below) is advisory: it can lag the provider. Every
BYO model the adapter hands out (`createByoLlmAdapter`) is wrapped in
`ByoModelFallbackChatModel` (`src/llm/byo-model-fallback.ts`), which turns a
refusal that names the model into a fallback instead of a failed turn.

**Which models the picker offers.** `GET /byo-llm/status` lists, per connected
provider, the curated models (`BYO_PROVIDER_MODELS`) narrowed to the ones the
account's own listing contains: `GET https://api.openai.com/v1/models` for an
OpenAI key, `GET <backend>/models?client_version=0.167.0` for a ChatGPT
subscription (the Codex client's catalog call, through the same proxy as the
model calls; the backend filters by plan and by `minimal_client_version`).
The listing is read when the credential is connected, and again by `status`
when none is kept (24 h) or with `?refresh=true`; it is kept per user and
provider in the object's storage (`models:<provider>:<did>`), not inside the
credential secret, whose shape is shared with the Portal. When it cannot be
read (provider unreachable, HTTP error, unexpected shape, expired
subscription) or the provider has none (Anthropic, Gemini, DeepSeek), the
curated list is shown unchecked: `modelSource: 'catalog'` and a
`modelSourceNote` say why, and a failure is retried after 5 minutes. With a
listing, `modelSource: 'account'`; a provider whose list holds none of the
curated models shows none. The ChatGPT endpoint was read from the Codex source,
not yet exercised against a live subscription from this runtime.

- **Long tool call ids.** The Responses API rejects a `call_id` over 64
  characters, and stored history can hold longer ones: another provider's
  id, or a sub-agent's forwarded call, which the runtime renames
  `<parent call id>_<call id>` (`filterForwardedMessages`). The ChatGPT
  lane's fetch (`byo-call-ids.ts`) replaces each over-long `input[].call_id`
  in the outgoing body with `call_` + the base64url SHA-256 of the id
  (48 characters, identical on every send, one per distinct id so a call and
  its output still match). The stored messages, tool marks and transcript
  keep the original id; a request where the replacement would equal another
  call id is refused. Before this, such a 400 was shown as "doesn't offer
  this model".
- **When it fires.** A BYO model call fails before the provider produced any
  output (text, reasoning or a tool call) with an error
  `isModelUnavailableError` (`src/llm/provider-error.ts`) accepts: an explicit
  `model_not_found` / `unsupported_model` code or a "does not exist", "is not
  supported", "unsupported model", "not available" text naming the model, on a
  400/403/404 or status-less error. A bare HTTP 400/404, an empty body, or a
  body about something else (a field too long, a context overflow, a
  tool-result history, billing, auth, rate limit) is not a refusal: the turn
  fails as before. `@langchain/openai` appends "Troubleshooting URL: …/
  MODEL_NOT_FOUND/" to every 404; it is cut off before matching. A failure
  after output keeps the old behaviour (`error` frame, `done { failed: true }`).
- **What the client sees.** The same `error`-channel notice the pre-turn
  fallbacks send — `kind: 'byo_fallback'`, `reason: 'model_unavailable'`,
  `source: 'byo'`, `retryable: false`, plus `model` (the refused id) and the
  provider's `status` and `code` — e.g.
  "Your ChatGPT subscription doesn't offer GPT-5.6 Terra, so this reply used
  the platform model instead. Pick another model in your Personal Agent
  settings." (API-key providers: "Your OpenAI API account doesn't offer …";
  the catalog label when the id is catalogued, else the id). The wrapper
  raises it as a LangChain custom event (`byo_fallback`); `runTurnFrames`
  writes it as an `error` frame in stream order, ahead of the platform
  model's reply, which answers the very same call; the turn ends with a plain
  `done`. The client SDK treats an `error` frame as a callback only, so the
  run continues.
- **Scope.** The refusal is remembered per model id for the rest of the turn
  (the adapter is per turn): later calls to that id — the main agent's next
  steps, sub-agents and helpers asking for the same id — go to the platform
  model directly. Other BYO ids of the turn (the helper roles' models) stay
  on the user's account. Nothing is persisted: the next turn on that model
  tries the provider again and falls back again, with the same notice.
- **Logs.** One `[byo] <provider> refused model "<id>" (HTTP <status>): …`
  warning per refused id per turn.
- **Errors after the fallback.** A failure of the platform model answering
  for the refused one is classified as a platform failure (and an operator
  auth/billing fault is redacted), not blamed on the user's account.
- **Limits.** The turn's context budget was sized from the BYO model's
  window, and `runtime.context.byo` still reports the turn as BYO (the
  history sanitizer and anything else reading it see a BYO ChatGPT turn). A
  refusal on a model call made outside the streamed graph (attachment
  extraction while the turn is prepared) still falls back, but the notice has
  no stream to ride and is dropped.

## Action cards

What an operator sees of [action proposals](action-proposals.md) once
`ACTION_PROPOSALS_ENABLED` is on:

- **Boot** refuses the Worker when the feature is on without
  `ACTION_PROPOSALS_PORTAL_ORIGIN` and a devnet or testnet RPC, or with an
  `http`, credentialed or query-bearing URL (`validateEnv`, attributed to
  `core`).
- **Refusals** are one warn line each, `[action-proposals] preparation
refused: <ErrorName>: <reason>`; the user gets a clarification. Policy
  refusals (`Mainnet action proposals are disabled`, `Action cards are
prepared in direct chats only`, chain id or signer mismatch) show the
  reason to the user as well.
- **Verification** of a signed card runs in the owner object's alarm with a
  doubling cooldown (30 s → 10 min, ten attempts); each miss logs
  `[action-proposals] verification of <id> pending: <reason>` (indexing lag,
  `Chain verification unavailable`, `Transaction memo mismatch`, …). After
  the tenth attempt the alarm stops; a Portal reconcile still verifies.
  `[action-proposals] <id> execution blocked: Transaction subject mismatch`
  means the recorded transaction carries the card's memo with other
  messages: the card stays `unknown` with the hash listed and takes only a
  revoke; the owner prepares another card.
- **Receipts** into the originating Matrix thread or channel retry with the
  same cooldown up to an hour apart and are `abandoned` after twelve
  attempts; a row this build cannot read is `quarantined` with an error
  line. Both states are visible in the owner copy's
  `action_proposal_receipts` table and never wake the object again.
- **Retention**: finished cards older than 90 days are deleted at the next
  tick; a `/a/<id>` link then answers 404.
- The alarm tick is guarded: an action-card failure logs
  `[user-do] action proposal tick failed …` and re-arms in a minute; runs,
  flush and tasks still run in the same tick. A row the build cannot read is
  quarantined the first time it is met, so one bad row does not repeat the
  failure every minute.
- **Topic cards** (`ACTION_TOPIC_PROPOSALS_ENABLED`): a claim or step
  request answers `409` when the card or the authority it was sealed on
  changed, and `503 Topic authority is unavailable` when a room, DID or
  chain read failed (reason in `[topic-actions] <id> authority
unavailable: …`). Steps may start until an hour after the claim; a
  started step with no reference is re-permitted to the same executor.
  Other lines to know: `[topic-actions] authority content rejected …`
  (room or chain content the contract refused, answered 409),
  `[topic-actions] <id> <step> reference set aside …` (a hash proved to
  be another card's transaction; the owner may record the right one),
  `[topic-actions] <id> execution blocked: …` (a transaction with the
  card's memo and other messages; the card stays `unknown` with the hash
  listed and the owner should revoke it), `[topic-actions] verification of
<id> quarantined: …` (a row this build cannot read; it leaves the
  schedule), `[topic-actions] rebuilding pre-release … tables` (a
  pre-release shape found at boot). A store that fails to open is logged
  at boot and its routes answer `503` (`Action cards are unavailable` for
  transfers, one `[action-proposals] <id> refused: card store unavailable`
  line per request) while the other store keeps working.
  See [topic-action-proposals](topic-action-proposals.md).

## Known limits

- The per-DID rate limit (100 requests / 60 s in the example config) is the
  first ceiling a single client hits, not the object. A channel request
  spends a budget of the same size under its own key
  (`<ORACLE_DID>|channel|<userDid>`), checked before the Auth Hub call, so
  channel polls and the user's Portal requests never limit each other.
- Anonymous feedback: the identifier screen is pattern-based (it catches
  emails, Matrix ids, DIDs, wallet addresses, phone numbers and credential
  shapes, not names or street addresses); a user can send one feedback per
  Agent reply; the per-IP limit uses Cloudflare's rate-limit binding, which
  counts per Cloudflare location, not globally.
- Session creation waits for the marker send, so it scales with the number
  of simultaneous creators across all users (the one bot's send budget), not
  with load on one user; see [load tests](load-tests.md).
- `search_memory_engine` failing with `Error code: 404 — No endpoints found
that can handle the requested parameters` is the memory engine's own
  OpenRouter call, not this runtime; recall quality on an account with a
  long history is the engine's ranking.
- The memory engine replays identical queries from a 15 s result cache, so
  a new session opened right after another one of the same user is served
  from the engine's cache and a memory stored in between may not appear in
  its pre-loaded context; the object's own cache (5 min by default) has the
  same effect for later sessions, and `search_memory_engine` always asks the
  engine.
- MCP tool input schemas reach the model as the server declares them
  (`@langchain/mcp-adapters` 2 no longer simplifies them), so optional
  parameters keep their enums. Zod cannot express `not`, `if`/`then`/`else`
  or `unevaluatedProperties`, so `mcpToolZodSchema` drops them (the
  properties a `then` or `else` declares join the schema as optional ones)
  and the model sees every property; the adapter still validates the
  arguments against the full schema. A schema that still cannot be
  converted falls back to a permissive one and logs a
  `schema not convertible to Zod` warning. `GET /debug/memory-schema` shows
  the memory schema as delivered.
- Firecrawl: the IXO-hosted server serves Streamable HTTP at `/v2/mcp`;
  `/mcp` is a plain 404 from the ingress.
- Crypto snapshots are not transactional with Olm ratchet advances (a hard
  crash can replay pre-key state — recovered by the conflict detector).

## Runbook

| Symptom                                                                                                   | Check                                                                                                                                 | Action                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/matrix/status` `instanceId` changes without a `planned recycle` log line                                | Cloudflare analytics `exceededMemory`; `sendQueue.inFlight` at the time                                                               | Lower `MATRIX_SEND_CONCURRENCY` / `MATRIX_TURN_CONCURRENCY`; check `cryptoStoreTransactions` stays a handful.                                                                                                |
| `oneTimeKeys.uploads` climbing continuously, `One time key … already exists` in the log                   | `deviceRotations`                                                                                                                     | The SDK rotates by itself; if it loops, `POST /debug/matrix/rotate-device` once and prune stale devices.                                                                                                     |
| Sends stall, `sendQueue.durableRows` grows, `null pointer passed to rust` in the log                      | `GET /debug/matrix/outbox` for rows with a bad thread id or high attempts                                                             | The watchdog drops the row after three attempts; nothing to do unless the same row keeps coming back — then find who produced it.                                                                            |
| `GET /sessions` empty for a migrated user, `HISTORICAL_MESSAGE_NO_KEY_BACKUP`                             | `keyBackupVersion`, `secretStorageUnlocked`                                                                                           | Provision the key backup and `MATRIX_RECOVERY_PHRASE` (see configuration → first-time setup).                                                                                                                |
| Page edits fail with `401 Invalid access token`                                                           | Device list of the bot account                                                                                                        | The plugins device was deleted; the gateway re-logs it in on the next use and the next turn's editor client uses the new token — do not delete `identity:bot-client`'s device again.                         |
| A 500 `Internal server error` with a `requestId`                                                          | The log line `[shell] <method> <path> failed (request <requestId>)`                                                                   | The response body never carries the cause; the log line does.                                                                                                                                                |
| A user object never unloads (`instanceUptimeMs` grows while idle)                                         | `GET /debug/realtime` → `pendingTimers`; `activeTurns`, `indexingInFlight`, `flushInFlight` in `/debug/storage`                       | A leaked timer or an open MCP stream — see the workerd rules in [architecture](architecture.md#rules-of-the-road-on-workerd).                                                                                |
| Requests fail 503 `OWNER_COPY_UNAVAILABLE`                                                                | VFS health                                                                                                                            | Transient by definition; the client retries. 403 `NO_VFS_DELEGATION` means the user must deposit a grant.                                                                                                    |
| Channel turns answer `428 delegation_required`                                                            | `GET /debug/delegation` (`present`, `expiration`)                                                                                     | No delegation, under 900 s left, or no file-storage grant; the user re-authorizes ([channels](channels.md#errors)).                                                                                          |
| Channel turns answer `503 unavailable`                                                                    | Log line `[channels] turn failed unexpectedly: …`                                                                                     | An unexpected failure; the gateway retries it as transient.                                                                                                                                                  |
| Channel turns answer `409 room_unavailable` or `403 storage_unauthorized`                                 | The homeserver refused the bot in the user's room; the VFS rejected the oracle (`[user-do] owner copy load failed … VFS_AUTH_FAILED`) | Final refusals: fix the room membership or the storage credentials; the gateway does not retry them ([channels](channels.md#errors)).                                                                        |
| Qi.Space lags or misses WhatsApp messages                                                                 | Log lines `[channels] channel_mirror_failed=1 …` and `[channels] channel_mirror_abandoned=1 …`                                        | Room mirrors are sent in the background and retried from the alarm for about 3 hours, abandoned at once on `M_FORBIDDEN` ([channels](channels.md#matrix-continuity)). The WhatsApp reply is never held back. |
| A plugin with `requires` is refused although the user authorized it; `[UCAN] the delegation expired at …` | `GET /debug/delegation` (the stored delegation's expiry)                                                                              | Validity is checked at use: an expired stored delegation grants nothing even while the object stays warm. The user re-authorizes (a new delegation).                                                         |
| An admin tool (or its whole plugin) is missing for a user; `[main-agent] admin tools withheld from <did>` | `GET /debug/delegation`; the grants the user issued                                                                                   | Expected without the grant: the user delegates `admin-tool/invoke` on `ixo:qiforge:admin-tool/<plugin>[/<tool>]` (architecture → Admin-plane tools).                                                         |
| `Network connection lost` on a gateway RPC                                                                | Gateway just restarted                                                                                                                | Expected once per restart; waited sends retry by themselves.                                                                                                                                                 |
| `Subrequest depth limit exceeded` or `error code: 1019` in a turn                                         | `[loop-limit]` lines; which request the failing call was charged to                                                                   | Cloudflare's loop limit; see [the loop limit](#turns-the-loop-limit). Route the new call path through the fresh-invocation gate.                                                                             |

## Model calls: liveness and the call trace

Every model call is traced (`src/core/budgeted-llm.ts`) and runs behind the
stream liveness guard ([configuration](configuration.md#model-call-liveness)).
The trace never carries message content, tokens or credentials — only the
role, the model id, the tags and timings.

| Line                                                                                                                  | Level | Meaning                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------- |
| `[llm] start role=<role> model=<id> tags=<tags>`                                                                      | debug | A call admitted by the turn budget.                                                                                   |
| `[llm] end role=… model=… in N ms` / `[llm] error role=… model=… in N ms`                                             | debug | The call returned or failed.                                                                                          |
| `[llm] role=… model=… still running after N s`                                                                        | info  | Every 60 s while a call is open. A working long call shows it too: pair it with the absence of a stall line below.    |
| `[llm] <label>: first byte after N ms`                                                                                | debug | Time to the first body byte (`<label>` is `<lane> <role> <model>`, e.g. `openrouter subagent openai/gpt-5.6-luna`).   |
| `[llm] <label>: no response for N s, retrying (attempt k)` / `no bytes for N s, retrying (…)`                         | warn  | A stall before anything reached the caller; the identical request is re-sent.                                         |
| `[llm] <label>: no response/no bytes for N s; giving up after k attempts`                                             | warn  | The retries are spent; the call fails (`kind: timeout`, "The model did not start responding").                        |
| `[llm] <label>: no bytes for N s after B bytes (… s into the call); failing it — …`                                   | warn  | A stall mid-reply. Never retried: the call fails at once (`kind: timeout`, "The model stopped responding mid-reply"). |
| `[tool-execution] <tool> (<callId>): ok in N ms` / `returned an error in N ms`                                        | debug | A tool call (a sub-agent's inner tools included) completed, timed from when it got its slot.                          |
| `[tool-execution] <tool> (<callId>): threw after N ms[ (turn aborted)]: <first line>`                                 | warn  | A tool call threw (an MCP `isError` result arrives this way). An outer layer usually hands the error to the model.    |
| `[tool-error] <sub-agent>: <tool> (<callId>) threw; the error is its result[ (write, outcome unknown)]: <first line>` | info  | Inside a sub-agent: the thrown error became the call's error result; the sub-agent carries on (see below).            |
| `<sub-agent>: the sub-agent failed: <first line>`                                                                     | warn  | The sub-agent itself failed (its model call, its setup); the parent reads `Error running <name>: …` + its hint.       |

A tool that throws never ends its agent. On the main agent the outer
`toolRetryMiddleware` turns the error into an error result; inside a
sub-agent `createToolErrorResultMiddleware` does (LangChain's
`toolErrorMiddleware`, the outermost tool layer of each dispatch, so the
marks, the repetition guard and the write claims see the thrown error
first). Both let a turn out of budget and LangGraph's interrupt / drain /
parent command through; the sub-agent layer lets the turn's abort through
too (on the main agent the aborted turn stops at its next model call). A
schema rejection reads `Invalid arguments for <tool>: <reason>` on both. A
sub-agent's write whose failure leaves its outcome unknown (timeout,
dropped connection, 5xx) says so in its result and keeps its claim. So one
failed fetch (a site that refuses a Firecrawl scrape) leaves the sub-agent
its other results. Log lines carry an error's first line, cut to 300
characters, and a schema rejection without its arguments.

A stall looks like this in the tail: `[llm] start …`, one or more `still
running` heartbeats, then a `no bytes` warning and `[llm] error … in N ms`
— and the client gets an `error` frame with `kind: timeout`,
`retryable: true`. A healthy long call shows the heartbeats and then
`[llm] end`. Before these budgets existed a silent stream ran to the
600 s turn deadline (`kind: budget_exhausted`); now it fails within one idle
budget once bytes have flowed, or after `(retries + 1)` waits before that
(retries clamped to fit the turn deadline: with the defaults one retry on
the platform lane, none on BYO lanes; see
[configuration](configuration.md#model-call-liveness)).
The client may resubmit; nothing is resubmitted for it. A tool whose own
model call stalls fails with an outcome treated as unknown, so a write it
was making keeps its claim (below).

## Model calls: routing record, fallbacks and analytics

Every platform model call (OpenRouter or Nebius, any role) logs one line when
it ends or fails (`src/llm/platform-chat-model.ts`, `src/llm/model-call.ts`):

```
[llm-call] {"role":"main","requestedModel":"openai/gpt-5.6-luna","servedModel":"openai/gpt-5.6-luna","provider":"OpenAI","generationId":"gen-…","fallback":false,"modelFallback":false,"providerFallback":false,"promptTokens":37000,"cachedTokens":31500,"cacheWriteTokens":0,"outputTokens":105,"reasoningTokens":30,"costUsd":0.0021,"durationMs":2400,"ok":true,"finishReason":"stop"}
```

- `servedModel` / `provider` are what OpenRouter reports on the stream (the
  model and upstream provider that answered). `modelFallback` is true when a
  model of the `models` list answered (`OPENROUTER_MAIN_FALLBACKS`),
  `providerFallback` when the requested model answered from a provider other
  than the first of `provider.order` (e.g. Amazon Bedrock after OpenAI and
  Azure); `fallback` is either.
- A failed call logs the same line at `warn`, with `ok: false`, `errorKind`
  (`rate_limit`, `billing`, `auth`, `timeout`, `server`, `network`,
  `unknown`), `errorStatus`, `errorCode` and `detail` (the provider's message,
  cut to 300 characters).
- After a fallback or a failure that has a generation id, the turn reads
  OpenRouter's generation record in the background (`waitUntil`, 3 s and 7 s
  after the call, never delaying the reply) and logs each provider OpenRouter
  tried:
  `[llm-call-attempts] {"generationId":"gen-…","attempts":[{"provider":"OpenAI","status":400,…},{"provider":"Azure","status":400,…},{"provider":"Amazon Bedrock","status":200,…}]}`.
  A `400` on the first providers is a request the provider refuses (our bug);
  a `429` or `5xx` is capacity.
- The stored reply carries the record as `response_metadata.model_call`
  (LangSmith shows it on the run), and `response_metadata.usage` is the
  provider's usage once. Before 0.52.0 it was exactly twice the real value
  (tokens and cost): OpenRouter's last streamed chunk carries the usage with
  a choice, and LangChain added it to the message twice. `usage_metadata`
  was always right.
- Plugins get each record through `OraclePlugin.onModelCall(call, ctx)`, in
  the background, with `purpose`, `paidBy` (`platform` or `user` for a BYO
  call), `callId` and `startedAt` added; every model call the runtime makes
  for a person is reported this way, attachment extraction, titles, group
  summaries and Decisions included, and each turn attempt's calls once more
  through `onTurnUsage` ([usage-metering](usage-metering.md)). The record
  holds no message content, tool arguments or user ids.
- A turn a plugin's `gateTurn` refused logs
  `[turn-gate] refused {"plugin","trigger","requestId","status","code","ms"}`;
  a gate that threw or timed out logs `[turn-gate] {…,"failure","policy"}`
  at `warn`; a refusal status other than 402/403/429/503 answered as 403
  logs `[turn-gate] {…,"status","answeredAs":403}`. A refused task run's
  ledger detail reads `refused before it started (<status> <code>):
<message>`; a refusal that ends the task posts `🛑 **<title>** could not
run: <message>` in its room.
- A turn a gate restricted to the person's own provider
  (`platformModels: 'deny'`) that would not run on it fails with
  `PlatformModelsDeniedError` before any model call; a channel request so
  restricted is never classified (routing reason `platform-models-denied`).
- A platform streamed call cut off after output started logs its
  `[llm-call]` line with `"usageEstimated":true` and chars/4 token counts.
- A plugin's wake (`ctx.requestWake`) is `meta:pluginWakeAt` in DO storage,
  served by the housekeeping tick; `[user-do] plugin <name>: onWake failed:
…` at `warn`. Deleted with an evicted idle copy.

### Tool schemas OpenAI refuses

OpenAI and Azure compile each function parameter's `pattern` with Python's
`re` and refuse the whole request when one does not compile (HTTP 400
`invalid_function_parameters`, "… is not a 'regex'"): a Unicode property
escape (`\p{L}`, from a zod `.regex(/…/u)`), a JavaScript named group
(`(?<name>…)`), `\k<name>`, `\cX`, `[^]`, a variable-width look-behind, a
`\u{…}` escape. On OpenRouter the call then goes to the model's other
providers and its fallback models. The platform model leaves such a pattern
out of the schema the model is shown (the tool still checks its arguments
against its own schema, the pattern included) and logs once per isolate:

`[tool-schema] tool "set_chat_language": the pattern of properties.language is not shown to the model (bad escape \p; OpenAI and Azure refuse the whole request for it); the tool still checks it when called. Pattern: …`

A pattern Python compiles is sent unchanged. The rules were measured on
79 patterns against OpenAI and Azure (`src/llm/python-regex.test.ts`).

### Reasoning and tool output never reach a chat

A chat reply (WhatsApp, Matrix) never carries text inside `<think>`,
`<thinking>` or `<reasoning>` tags, before an unmatched closing tag or
after an unclosed opening one, and a model step whose text quotes a JSON tool
result of the thread verbatim is not delivered at all (`src/delivery/leak-guard.ts`;
`[delivery] run …: N model step(s) not delivered: …`). On 13 Nov 2026 a
fallback model's provider split its stream wrongly and its thinking, quoting
the turn's tool result, went to a person as the reply.

### Channel turns the model could not answer

When a channel turn fails because its model call failed (every provider and
fallback failed, the key's limit `402`/`403`, a timeout), the person gets one
short message instead of silence (`src/channels/busy-reply.ts`): a plugin's
`channelFailureReply` (in the person's language), else `CHANNEL_BUSY_REPLY`,
else "Sorry, I'm a bit busy right now. Please try again in a few minutes."
At most one per chat (channel binding) per 10 minutes; a failure inside that
time ends the run with nothing to send (and no gateway failure reply). The
run ends `finished` with the message as its plan, its row keeps the error,
and nothing is retried. Lines: `[channels] run …: the model could not answer
(<kind> <status>); sent the busy reply` or `…; a busy reply went to this chat
N s ago, so nothing is sent`. An event turn reaches the oracle only while the
person's WhatsApp window is open, and the gateway checks the window again
before sending. A tool or runtime failure keeps the run `failed`.

### Channel turns whose reply came out empty

A channel turn (a message, a tap or an event) whose model run ended with
nothing to send (no text, no rich part, no file: the model answered a tool
result with an empty message; three such turns on the Yo mainnet oracle on
13 Nov 2026, one person waited 40 minutes) is never left silent
(`src/channels/busy-reply.ts`). The model is asked once more on the same
thread with a hidden note (a delivery notice: the transcript, memory and
session titles skip it), and its answer is sent. When that answer is empty
too, the person gets the oracle's short line: a plugin's
`channelFailureReply` told `kind: "empty_reply"`, else `CHANNEL_BUSY_REPLY`,
else "Sorry, I couldn't finish my reply just now. Please send your message
again." There is no cooldown: it is one line per turn. Lines: `[channels]
run …: the model's reply was empty (empty_reply); asking it once more` and
`…: the model's reply was empty after a retry (empty_reply); sent the
fallback line`. An event turn reaches the oracle only while the person's
WhatsApp window is open, and the gateway checks the window again before
sending.

### Tracing clients are per Durable Object

Each user object has its own LangSmith client (`resolveLangsmithTracing`
with `owner`). Workers runs several Durable Objects in one isolate, and a
client shared between them uploaded one object's runs with I/O another
object created: `Cannot perform I/O on behalf of a different Durable Object
… (I/O type: Writable)` and `Error queueing run for tracing` (22 lines in one
turn on the Yo mainnet oracle, 13 Nov 2026 15:56Z; the reply was delivered,
only that trace was incomplete).

### Turn traces (IXO Traces) are per Durable Object too

The turn tracer (`TRACES_API_KEY` + `TRACES` / `TRACES_ENDPOINT`, see
[configuration](configuration.md#ixo-traces-turn-tracer)) is created per turn
inside the user object, and its requests run in that object's own lane, one
at a time, so no request is ever read by another object. A turn that does not
arrive in the store shows in the logs as `[traces] turn <id>… not stored`,
`refused` (with the service's error code and first issue path),
`conflict: HTTP 409`, `dropped: HTTP 429` or `not sent`, with the count so
far; a turn whose object died mid-turn has only its start marker, which the
store shows as interrupted after 10 minutes. `[traces] the traces service
does not accept contract version 1 …: turn traces of this isolate paused
for 10 min` means the service was changed or rolled back to one that does
not take this runtime's turns: nothing is sent from that isolate for 10
minutes, then it tries again.

### A gateway reset can leave the old instance running: it stands down

A Durable Object reset with unchanged code (a `wrangler tail` or dashboard
live log attaching, detaching or reconnecting; a platform reset) builds the
new gateway instance in the same isolate while the old one runs on for
seconds: Cloudflare lets its in-flight work finish as long as it stays away
from storage. Until bot SDK 0.7.3 the old instance's 30 s crypto flush could
run once after the new instance had restored the crypto store and attach
itself to the new instance's store; every later crypto write then tried to
save through the dead instance's storage handle: `[matrix-bot] flush(dirty)
failed: Cannot perform I/O on behalf of a different Durable Object … (I/O
type: ActorCacheInterface)`, every two seconds until the next reset (2,525
lines in a week on four gateways, 8–15 Nov 2026). The live instance's own
saves were not affected; the refused ones wrote nothing.

From 0.7.3 a replaced instance stands down: one `warn` line, `[matrix-bot]
instance <id> stood down: superseded by instance <id> of this Durable
Object. It saves nothing more and has stopped syncing.` It ends its sync
loop and timers, closes its crypto machine, and never writes the crypto
store, the sync token or the alarm again. The gateway's own timers go with
it (`onSuperseded`): debounce buffers, the sender-check retry, the typing
refresh. A turn that was in flight on it sends no reply and no failure
notice and keeps its inbox row; the live instance replays the row and the
user's object serves the finished reply from its ledger (`turn …: this
gateway instance was replaced while the turn ran; the live instance
delivers the reply`).

Do not keep `wrangler tail` running on a gateway: every attach, detach and
reconnect is a reset about five minutes later (deferred code updates). Read
the stored Workers Logs instead.

## Channel request metrics

Every request to `POST /channels/turn`, `/channels/control`,
`/channels/history` and `/channels/media` writes one Workers Analytics Engine data point when the
oracle binds the optional `OPS_ANALYTICS` dataset
([configuration](configuration.md#ops-and-misc)), and every request the route
refused or failed (status 400 or more) logs one line, bound or not
(`src/channels/ops-analytics.ts`, the `/channels/*` middleware in
`src/shell/app.ts`).

- **Layout:** the IXO ops datasets' layout (`ixo_yo_ops`: Yo Rewards
  `yo-rewards`, Yo Referrals `yo-referrals`, the Yo plugins `yo-agent`), under
  the runtime's own index `oracle-runtime`. Bind it to the dataset the oracle
  already writes, or to one of its own.
- **Never in the way:** `writeDataPoint` is not awaited and is in a `try`;
  the object calls are timed in a thunk (`timedObjectCall(op, async () =>
stub.channelTurn(…))`), never through a Proxy around the stub.
- **Nothing personal:** fixed names and codes only. Never a DID, binding id,
  device id, session id, message text, cursor, URL or error message. A code
  that does not look like one (`^[A-Za-z][A-Za-z0-9_.:-]{0,47}$`) is written
  empty; a provider id other than `web`, `whatsapp` and `telegram` is
  `other`. The log line carries a history read's request id only when it is
  the gateway's `web-history:<uuid>`.
- **Limits** ([Analytics Engine limits](https://developers.cloudflare.com/analytics/analytics-engine/limits/)):
  one point per request (at most 250 per invocation), 9 short blobs, 6
  doubles, one index; kept three months.

| Column    | Meaning                                                                                                                                                                                                                     |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index1`  | `oracle-runtime`                                                                                                                                                                                                            |
| `blob1`   | Kind: `http`                                                                                                                                                                                                                |
| `blob2`   | Route: `POST /channels/turn`, `POST /channels/control`, `POST /channels/history`, `POST /channels/media`                                                                                                                    |
| `blob3`   | Outcome: `ok`, `client_error` (4xx), `server_error` (5xx), `exception` (an error the route did not expect; it answered 503 `unavailable`)                                                                                   |
| `blob4`   | HTTP status                                                                                                                                                                                                                 |
| `blob5`   | The refusal code (`ChannelErrorCode`: `session_conflict`, `control_not_supported`, `invalid_cursor`, `binding_inactive`, `rate_limited`, …) or, for `exception`, the error's class name                                     |
| `blob6`   | Empty (campaign, Yo Rewards only)                                                                                                                                                                                           |
| `blob7`   | Caller: `gateway`                                                                                                                                                                                                           |
| `blob8`   | Channel: `web`, `whatsapp`, `telegram`, `other`; empty when the body did not parse                                                                                                                                          |
| `blob9`   | Turn phase (`/channels/turn` only): `poll` (a warm object answered a poll of an existing run), `admit` (checked with the Auth Hub and admitted); for `/channels/media` what was asked for: `file` or `artifact`; else empty |
| `double1` | Duration in milliseconds (the Workers clock moves on I/O only)                                                                                                                                                              |
| `double2` | 1                                                                                                                                                                                                                           |
| `double3` | History: items on the page (messages and dividers)                                                                                                                                                                          |
| `double4` | History: items carrying a Reply Plan                                                                                                                                                                                        |
| `double5` | History: turns asked for (`limit`, default 20)                                                                                                                                                                              |
| `double6` | Milliseconds waiting on the person's object (its RPC calls); the rest of `double1` is the invocation check, the Auth Hub and the limiter                                                                                    |

The log line, `warn` for 4xx and `error` for 5xx (an unexpected failure also
keeps its `[channels] … failed unexpectedly: <cause>` line):

```
[channel-request] {"event":"channels.history","status":400,"outcome":"client_error","code":"invalid_cursor","provider":"web","ms":41,"objectMs":12,"limit":20,"requestId":"web-history:5b0c4f2e-…"}
```

Events: `channels.turn`, `channels.control`, `channels.history`. Search Workers
Logs for `[channel-request]` and the event. A web control is always refused
(`control_not_supported`, 403) and a turn naming a session its binding does
not hold is `session_conflict` (409).

Alerts: the runtime has no alert for these routes. The channel gateway alerts
when the oracle is unreachable or answers 5xx, for turns and history reads;
the runtime's Slack alerts (`SLACK_ALERT_WEBHOOK_URL`) are the storage
watermark and the old history whose key is missing. Every one starts with
the oracle's `NETWORK` in brackets, e.g. `[testnet] :warning: *Oracle user
storage crossed 1 GB*` (no prefix when `NETWORK` is unset), so a single Slack
channel can be shared by all networks.

Queries ([SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/);
counts are `SUM(_sample_interval)`, percentiles
`quantileExactWeighted(q)(doubleN, _sample_interval)`; replace `ixo_yo_ops`
with the dataset the oracle binds):

History latency and page size, per day:

```sql
SELECT toStartOfDay(timestamp) AS day, SUM(_sample_interval) AS reads,
  quantileExactWeighted(0.5)(double1, _sample_interval) AS p50_ms,
  quantileExactWeighted(0.95)(double1, _sample_interval) AS p95_ms,
  quantileExactWeighted(0.95)(double6, _sample_interval) AS p95_object_ms,
  round(SUM(double3 * _sample_interval) / SUM(_sample_interval), 1) AS mean_items,
  round(SUM(double4 * _sample_interval) / SUM(_sample_interval), 1) AS mean_plans
FROM ixo_yo_ops
WHERE index1 = 'oracle-runtime' AND blob2 = 'POST /channels/history' AND blob3 = 'ok'
  AND timestamp > NOW() - INTERVAL '7' DAY
GROUP BY day
ORDER BY day DESC
```

History failures by code:

```sql
SELECT blob3 AS outcome, blob4 AS status, blob5 AS code,
  SUM(_sample_interval) AS reads, toUnixTimestamp(max(timestamp)) AS last_seen
FROM ixo_yo_ops
WHERE index1 = 'oracle-runtime' AND blob2 = 'POST /channels/history' AND blob3 != 'ok'
  AND timestamp > NOW() - INTERVAL '7' DAY
GROUP BY outcome, status, code
ORDER BY reads DESC
```

Refusals by kind and channel (web controls, session conflicts, and every
other code):

```sql
SELECT blob2 AS route, blob8 AS channel, blob5 AS code, blob4 AS status,
  SUM(_sample_interval) AS requests
FROM ixo_yo_ops
WHERE index1 = 'oracle-runtime' AND blob3 != 'ok' AND timestamp > NOW() - INTERVAL '1' DAY
GROUP BY route, channel, code, status
ORDER BY requests DESC
```

Requests, failures and latency per route and channel:

```sql
SELECT blob2 AS route, blob8 AS channel, blob9 AS phase,
  SUM(_sample_interval) AS requests,
  SUM(IF(blob3 = 'client_error', _sample_interval, 0)) AS refused,
  SUM(IF(blob3 IN ('server_error', 'exception'), _sample_interval, 0)) AS failed,
  quantileExactWeighted(0.5)(double1, _sample_interval) AS p50_ms,
  quantileExactWeighted(0.95)(double1, _sample_interval) AS p95_ms
FROM ixo_yo_ops
WHERE index1 = 'oracle-runtime' AND timestamp > NOW() - INTERVAL '1' DAY
GROUP BY route, channel, phase
ORDER BY requests DESC
```

The rich-message tools log, for each set that did not go out as asked, counts
and the rule only: `[delivery] offer_choices as text: 4 options, longest title
31, descriptions no` and `[delivery] send_cards as text (3 cards, whatsapp):
card 2: title and text together must stay within 157 characters in a
carousel`. A quoted link label is cut to `"…"`; never a title, a text or a
link.

## Durable Object size points

Every Durable Object has a 10 GB storage cap of its own, and Cloudflare keeps
no per-object size anywhere central: a namespace total says nothing about
the largest object in it. So each `UserOracleDO` writes its own size to
Workers Analytics Engine when the oracle binds the optional
`DO_SIZE_ANALYTICS` dataset ([configuration](configuration.md#ops-and-misc)),
and ixo-monitor alerts on the largest one (`src/do/size-analytics.ts`).

- **What is measured:** `ctx.storage.sql.databaseSize`, the object's whole
  SQLite database: the working copy's chunks, the `ctx.storage` keys and
  everything else the object keeps. That is the number the 10 GB cap
  applies to. The Slack watermark alerts (`SLACK_ALERT_WEBHOOK_URL`,
  [configuration](configuration.md#ops-and-misc)) measure the working-copy
  file only and are unchanged.
- **When:** from `ready()` (the boot's point, then later requests), from
  `markDirty()` (every write to the working copy) and from the owner-copy
  flush. Throttled in memory per live instance: at most one point an hour,
  unless the database grew by 100 MB (104,857,600 bytes) or more since the
  last point. A new instance (after an unload) writes its first point at
  boot. No storage reads or writes of its own, no alarms, and it never
  wakes an object: an object can only grow while it runs, and then it
  reports. Writes made outside the working copy (`ctx.storage` keys:
  action-card drafts, history backlog, short-lived blobs) are measured by
  the next call.
- **Never in the way:** `writeDataPoint` is not awaited and is in a `try`;
  nothing here throws. Unbound: nothing is read, written or logged.
- **Nothing personal:** the class name and the object id only (the
  64-hex `ctx.id.toString()`, which Cloudflare derives from the object's
  name and which does not contain it). Never a DID, user id, name or any other personal value; a class
  name or object id that does not look like one turns the reporter off.

**Dataset name: one per Worker script**, `do_sizes_` + the script name
(`name` in its wrangler file) with every `-` replaced by `_`. Script
`ixo-companion-mainnet` → dataset `do_sizes_ixo_companion_mainnet`. There
is no other setting: the monitor derives the same name from the namespace's
script, and a dataset under any other name makes it say "cannot check",
never go quiet. In a split deployment, bind it in the script that holds
`UserOracleDO` (the oracle script, not the gateway script).

| Column    | Meaning                                                                                                |
| --------- | ------------------------------------------------------------------------------------------------------ |
| `index1`  | The class name: `UserOracleDO` (constant per class; never the object id, which would degrade sampling) |
| `blob1`   | `size`                                                                                                 |
| `blob2`   | The class name again                                                                                   |
| `blob3`   | The object id, `ctx.id.toString()` (64 hex characters)                                                 |
| `blob4`   | Layout version: `v1`                                                                                   |
| `double1` | `ctx.storage.sql.databaseSize` in bytes                                                                |
| `double2` | 1                                                                                                      |

An oracle's own SQLite-backed Durable Object classes (the Yo oracle's
`YoTrackingDO`, `GenuGrantLedgerDO`) write to the same binding with the
exported helper, one reporter per live instance:

```ts
import { DoSizeReporter } from '@ixo/oracle-runtime-workers';

export class YoTrackingDO extends DurableObject<Env> {
  private readonly sizeReporter = new DoSizeReporter(
    this.env.DO_SIZE_ANALYTICS,
    'YoTrackingDO', // the class_name in wrangler
    this.ctx.id,
    this.ctx.storage,
  );
  // …then, once the object is ready and after work that can grow storage:
  //   this.sizeReporter.report();
}
```

Largest objects of a script in the last 48 hours (the latest size of each;
replace the dataset and class):

```sql
SELECT blob3 AS object_id,
  argMax(double1, timestamp) AS bytes,
  round(argMax(double1, timestamp) / 1073741824, 2) AS gb,
  max(timestamp) AS last_seen
FROM do_sizes_ixo_companion_mainnet
WHERE index1 = 'UserOracleDO' AND blob1 = 'size' AND blob4 = 'v1'
  AND timestamp > NOW() - INTERVAL '2' DAY
GROUP BY object_id
ORDER BY bytes DESC
LIMIT 20
```

To find whose object it is, an operator with the user's DID compares
`USER_ORACLE.idFromName(userObjectName(userDid, ORACLE_DID)).toString()`
with `object_id`; the dataset
itself cannot name anyone. Kept three months, like every Analytics Engine
dataset.

## Write claims and turn usage

`turn_write_claims` (in the user's run ledger, next to `turn_runs` and
`turn_tool_marks`) holds one row per write whose outcome is not known:
the SHA-256 of the tool name and canonical arguments, the tool name, the
run and session that started it, when, and a state. Never the arguments.

- A returned outcome — success, or a failure the service reported (a 4xx,
  a validation error) — releases the row.
- An abort, the turn deadline, a dropped connection or a 5xx keeps it
  (`pending`) — thrown, or returned by a tool that catches its failures
  (an error-status result, a JSON `ok`/`success`/`successful: false`,
  `isError` or `error` body, or text opening with `Error` / `Failed`, whose
  cause is a timeout, a transport failure or a server error:
  `[tool-execution] <tool>: returned a failure that leaves its outcome
unknown (…)`). The cause is read from how such failures are reported — a
  transport error code (`ECONNRESET`, `ETIMEDOUT`, `UND_ERR_…`), `fetch
failed`, `socket hang up`, `Network connection lost`, `timed out`, an
  `AbortError` / `TimeoutError` name, the editor's and flows'
  `write_not_saved` (a document write that may or may not have landed), a
  5xx
  status or reason phrase — never a bare word, so a refusal such as
  `network 'base' not supported` releases the row. A returned failure of
  any other kind is a reported one.
- A frontend call that was never sent (parked until the turn aborted or
  its park deadline passed) releases the row: no browser saw it.
- An identical write attempted while a row stands is not run. The model
  gets an error tool message asking it to verify with a read and tell the
  user. A row of this run, or of a run that is over, becomes `warned` and
  is owned by the run that asked, which stays blocked; a `pending` row of
  another run that is still active (queued / running / recovering) is left
  as it is, so its owner's release still deletes it. A later turn that
  asks for the same write again after a warning runs it: the user was told
  and asked again.
- Rows are per user object (every session of the user), whatever lane the
  tool runs in, and are dropped with the run retention (7 days) at the
  next setup. A write is claimed by its effect, a browser write too; a
  browser write's fingerprint also names its session (the same browser
  action in two chats is two actions).

Tool concurrency (`src/core/tool-scheduler.ts`): server-side writes run one
at a time across every session (`write`), reads up to four at a time
(`read`); every tool that acts in the browser (`surface: 'frontend'`: the
Portal's browser tools and AG-UI actions, reads and writes alike) runs in
its session's own `frontend:<sessionId>` lane, one call at a time, never in
the user-wide lanes, so a call parked for minutes in one chat holds no slot
another chat needs; sub-agent dispatches run up to four per session
(`subagent:<sessionId>`), so a sub-agent waiting on a parked inner call
holds only its own chat's slots. A wallet signature (`sign_ixo_transaction`,
`request_pod_signature`) is a server-side write: it still holds every chat's
writes while it waits for the user, but it is only sent when a tab can run
it (see [Realtime channel](#realtime-channel)). The per-session lanes are created
on demand and dropped once idle. `GET /debug/runs` reports the occupancy
as `tools`: `read`, `write`, `frontend` and `subagent` (the last two summed
over sessions) and `sessionLanes` (each busy per-session lane by key). See
[configuration](configuration.md) for how a tool's effect is classified.

To inspect, use the existing storage inspection route and read
`turn_write_claims`. To clear one by hand after reconciling the external
receipt, delete its row; do not clear rows merely to make a retry pass.

`turn_runs.usage` carries the turn's usage once the run ended: estimated
and provider-reported tokens, model calls, tool attempts and elapsed time
(`[harness] turn <requestId> usage: …` in the logs). Estimates, not an
invoice. Tokens are reported only: no token count ends a turn (there is no
token limit; `TURN_MAX_TOKENS` is gone and ignored if still set), so a
large figure here is a long thread re-sent on every model call, not a
failure. Rows written by an older runtime still carry `limits.tokens`;
`/debug/runs` ignores it.

A turn that ends on its tool-attempt cap or deadline shows on the wire as an `error`
frame with `kind: budget_exhausted`, `limit: tools | time` and `retryable: false`, then `done`
with `failed: true`. The client SDK reports it as a failed run; it never
resubmits a POST by itself. Before raising a limit, check the run's usage
and the tool marks for the loop that spent it.

## Domain-context rollout diagnostics

With `domainContext.mode: 'observe'` ([configuration](configuration.md#domain-context-observe-only-rollout)),
every agent turn reports what domain context it was given, in two places:

- a `router_update` frame (`router.update` on the SSE stream, mirrored to
  the session's sockets) carrying `{ sessionId, requestId, domainContext }`
  (`DomainContextRouterUpdate`), sent once the attempt starts streaming and
  again when `read_domain_document` reads a document the turn had not read;
- a row in the user's SQLite table `domain_context_runs` (`request_id`,
  `session_id`, `provenance` JSON, `created_at`), one per request: a resumed
  attempt or a later read replaces it. Deleting the session deletes its rows.

`domainContext` lists one entry per domain, the oracle's first:

| Field           | Meaning                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `did`           | The domain (the oracle's entity DID, or the subject).                                                                                                              |
| `status`        | `verified`, `missing` (no `#dom` anchor), `unavailable` (lookup or read failed) or `invalid` (checks failed).                                                      |
| `stale`         | The anchor is the last verified one, reused because a refresh failed.                                                                                              |
| `cid`, `source` | The index CID and where the anchor came from: the Blocksync URL, or `durable-run-pin` on a resumed run (`source` is left out of the prompt block).                 |
| `resolvedAt`    | When the anchor was resolved (ms). Left out of the prompt block, so the block stays cacheable.                                                                     |
| `findings`      | Stable codes: validator findings, `unresolved:<check>`, resolver and pass-1 outcomes. Each code once, at most 32 entries; a cut list ends in `findings-truncated`. |
| `capsule`       | A capsule manifest's static inspection, always `inspected-not-activated` when valid.                                                                               |
| `documentsRead` | `{ id, cid }` of every linked document the turn read.                                                                                                              |
| `assurance`     | Always `integrity-and-static-validation-only`: no live authority, time or revocation was checked.                                                                  |

The record holds DIDs, CIDs, statuses and finding codes; never document
bodies, credentials or reasoning (the run row's `domainPins` add the
anchors' URIs). Common
findings: `anchor-missing`, `anchor-stale`, `iid-unavailable`,
`invalid-anchor-ambiguous`, `invalid-anchor-resources` (a malformed `#dom`
resource, a `proof` that is not a CID or is over 128 characters, or a
`serviceEndpoint` over 2,048 characters), `cid-mismatch`,
`domain-identity-mismatch`, `unanchored-profile`, `index-too-large` (over
64 KiB of frontmatter, a frontmatter list of more than 64 items at any depth,
or nesting deeper than 16 levels; refused without linting), `resolution-timeout`,
`pass1-timeout`, `pass1-document-unavailable`, `brief-over-budget`,
`additional-pass1-documents-require-read`, `pinned-revision-unavailable`,
`findings-truncated`. The read errors `document-origin-denied`,
`document-redirect-refused` (a 3xx answer: redirects are never followed),
`private-reader-unavailable`, `invalid-ipfs-uri` and the like surface as
findings only for the anchor's own index read; a pass-1 or linked document
that fails for any reason is reported as `pass1-document-unavailable` (or,
from `read_domain_document`, as an unavailable document) without the
underlying code. The validator's `cid-verification` check is never listed as
`unresolved:`: the runtime verifies the index and every linked document
against its CID itself.

A resolution that fails outside that vocabulary — a thrown `TypeError`, a
provider's own message — is reported as `resolution-failed` and the cause
goes to the log as `[domain-context] resolution of <did> failed: <message>`
(the provenance frame never carries it). A failure to write the row or to
pin the run's anchors is logged as
`[domain-context] …` and never fails the turn; neither does any domain
failure: the turn runs with whatever verified context there is, under the
existing capability checks.

Before enabling observe mode for an oracle:

- anchor a conforming `domain.md` at the oracle IID's `#dom` linked resource
  (until then every turn reports the oracle domain as `missing`);
- list the document hosts in `allowedOrigins`, and supply
  `readPrivateDocument` if any private document lives outside the VFS;
- keep in mind that Blocksync is trusted as the read projection of the
  chain, and that a verified status is integrity and static validation,
  not proof of live authority or constitutional adoption.

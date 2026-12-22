# Parity with the Node runtime

The Workers runtime is a port of `@ixo/oracle-runtime`, not a rewrite of its
behaviour: the plugin API, the wire protocol, the auth model and the on-disk
formats are the same, so a user can move between the runtimes. This page is
the contract — what is identical, what is ported with a different
implementation, and what is deliberately left out.

The Node runtime is deprecated (October 2026, pull request 330): nothing new
is built there and no parity work is done. Features added to the Workers
runtime since then exist only here; they are listed under
[Workers only](#workers-only) rather than as divergences.

## Identical

- **Plugin API**: `OraclePlugin` / `defineOraclePlugin` / `tool()`,
  manifests, `configSchema`, `autoDetect`, boot/request tools, sub-agents
  (with `forwardTools`), middlewares, shared state, auth-excluded routes.
  `getNestModules` is replaced by `getRoutes(ctx)` (plain `fetch` handlers).
  `createOracleWorker({ features, manifestOverrides })` are Node's
  `createOracleApp` options with the same semantics: overrides are
  shallow-merged over a loaded plugin's manifest at boot (e.g.
  `{ portal: { visibility: 'always' } }`), unknown names are logged and
  ignored, the merged manifest is validated like an authored one.
- **Decisions**: `getDecisions(ctx)`, `ctx.decisions.evaluate` /
  `evaluateByName`, the seventh registry (`DecisionRegistry`, collision-checked
  in `warm()`), `createOracleWorker({ decisionAdapter })` = Node's
  `createOracleApp({ decisionAdapter })`, and the same `DECISION_PROVIDER` /
  `DECISION_MODEL` env (`openrouter-jev` reusing `OPEN_ROUTER_API_KEY`). The
  one Workers difference: `cloudflare-jev` runs through the Worker's `AI`
  binding when one is declared, so no Cloudflare account credentials are
  needed there. Workers-only: multi-provider routing
  (`createOracleWorker({ decisionProviders, decisionProviderPolicy })`, the
  env provider registered beside host providers as the default, `providerId`
  and selection provenance on evaluations), applicability gating
  (`DecisionNotApplicableError`), judgment-method provenance, Final Decision
  Subject receipts and the isolation probe, all from `@ixo/common`. The Node
  runtime constructs `DecisionRuntime` with a single adapter and gets the
  shared applicability and provenance behaviour, but not the host options. The capability router (`CAPABILITY_ROUTER=off|shadow|on`,
  `src/core/capability-router.ts`) is the first runtime consumer of Decisions
  on both runtimes. On both, `shadow` logs what it would have preloaded and
  every failure preloads nothing. They differ in the prediction and the
  preload: Node's `capabilityRouteDecision` picks one plugin from the message
  alone and preloads it for that turn only; Workers' `capabilityPreloadDecision`
  picks every plugin a message needs, from the message and the thread's latest
  turns, and a preload is a load on the thread, with a higher bar on a turn the
  provider's cache still holds.
- **Room threads are sessions**: a bare room message roots a thread, the
  reply is posted inside it, and the thread root's event id IS the session
  id (`src/matrix/ingest.ts`, `src/matrix/reply-chain.ts`) — Node's
  listener bridge rule. Messages inside the thread and quote-replies to it
  (resolved up the reply chain) continue that session; a reply typed inside
  a Portal session's thread continues the Portal session, whose id is its
  marker event. The main timeline of a room never carries a reply and is
  never a session, so a shared room stays readable and every conversation
  has its own transcript. `GET /sessions` lists the user's main oracle room
  only (Portal sessions and the threads opened there), as Node's
  `SessionsService.listSessions` does; threads in dedicated task rooms and
  task runs stay out of it. Files from the build that keyed room sessions as
  `matrix:<roomId>` / `thread:<root>` are renamed on boot
  (`src/do/session-id-migration.ts`).
- **Matrix group rooms** (`matrix-group-chats`, opt-in with
  `MATRIX_GROUP_ROOMS=gate` on the gateway — the default `silent` keeps the
  bot out of group rooms entirely): in a room with more than
  two members the oracle answers only when it is mentioned
  (`m.mentions`), quote-replied, or already in a thread it answered in
  within the last 30 minutes, and only when its power level lets it post;
  every message is still captured into the room's channel memory, which
  is compacted with the Node summarizer prompt into searchable chunks
  (FTS5, porter stemming, LIKE fallback) alongside pinned facts and the
  member roster; the four tools (`recall_channel_memory`,
  `search_channel_memory`, `pin_room_fact`, `unpin_room_fact`) are offered
  only in such rooms; a group message reaches the model as
  `[DisplayName]: …`. Node ran the gate as an agent middleware and kept
  the memory in a per-room SQLite file synced as room media; here the gate
  and the memory live in the gateway — see the divergences below, the
  plugin's own status and parity table
  (`src/plugins/matrix-group-chats/README.md`) and
  [operations](operations.md#rooms-group-chats).
- **Wire protocol**: `POST/GET /sessions`, `POST /messages/:id` (SSE events
  `message` / `reasoning` / `tool_call` / `action_call` / `error` / `done`),
  `GET /messages/:id`, `/messages/abort`, `/delegation`, `/health`,
  `/models`, and the socket.io realtime channel on `/socket.io/`. The SSE
  `error` payload carries Node's classification (`kind` / `source` /
  `provider` / `status` / `retryable` / `detail`), with platform-side billing
  and auth faults redacted before the wire.
- **Request validation** on `POST /messages/:id` mirrors Node's
  `ValidationPipe` and body parser: malformed JSON → 400, unknown top-level
  fields → 400, empty `message` → 400, oversized bodies → 413, unknown
  session → 404, transcript of an unknown session → `{ messages: [] }`. The
  body cap itself differs: 256 KiB here (`src/shell/turn-body-cap.ts`) against
  Express body-parser's 100 kb on Node. A Portal turn carries the browser-tool
  catalogue and the AG-UI action schemas (~92–98 KiB before the message
  text), so Node's default refuses ordinary turns; the Workers cap exists to
  bound memory per request, not to match Node.
- **Request metadata → agent state**: `metadata.editorRoomId`, `spaceId`,
  `sessionRunId` and `currentEntityDid` apply to the turn that carries them
  (`src/do/turn-metadata.ts`): a request that names the editor room also
  defines its session run, an active editor context seeds the editor plugin
  into `loadedPlugins`. The Node runtime kept them on the thread; here the
  agent's state declares none of them, so the checkpoint never holds one and
  a turn that omits a field has none. The same holds for the browser tools
  and AG-UI actions a request declares.
- **Request metadata → the session**: `metadata.hostApp` (`asks`) names the app
  whose chat panel sent the message. It is not state: plugins read it as
  `ctx.session.hostApp` for that message only. Workers only.
- **Auth**: UCAN invocation (`Authorization: Bearer` + `X-Auth-Type: ucan`);
  DID keys resolved through Blocksync. **A bare `x-ucan-delegation` does not
  authenticate** (Node accepts it as a fallback): a delegation travels on as
  proof in the invocations the runtime mints for other services, so it must
  not double as a login. It is refused with a 401 asking for an invocation,
  on HTTP and on the socket CONNECT alike, unless the deployment sets
  `UCAN_ALLOW_BARE_DELEGATION_AUTH=true` for clients that do not send one yet
  (each such request logs `[auth] … authenticated with a bare delegation`).
  Sent beside an invocation, the delegation is still the authorization for
  downstream calls.
  Header-less turns mint plugin invocations from the delegation deposited via
  `POST /delegation`, cached in the object; `POST`/`DELETE /delegation`
  update the object at once. `GET /delegation` additionally returns the
  stored delegation's `capabilities` (Node returns `authorized` and
  `expiration` only). **A delegation must expire**, here and not on Node: an
  `x-ucan-delegation` header, or a delegation deposited with
  `POST /delegation`, with no expiry anywhere in its chain is refused (401
  for a header that is the only credential under the legacy fallback; beside
  a valid invocation it is dropped, not carried downstream; 400 at
  `POST /delegation`).
  `POST /delegation` also validates what it stores (this oracle's audience,
  issued by the caller, else 403) and stores the token's own expiry, never
  an `expiration` sent in the body.
  `x-ucan-billing-delegation` on `POST /messages/:sessionId` (a per-turn
  payer, `ctx.user.billingDelegation`; invalid = `400
billing_delegation_invalid`) is Workers only; Node ignores the header
  ([operations](operations.md#routes)).
- **`GET /models`**: Node's `ModelListing` shape, priced from live OpenRouter
  list prices (cached an hour, catalog baselines on failure) times
  `MODEL_PRICE_MARKUP`. A host override, `createOracleWorker({ listModels })`,
  is called as `listModels(env, { waitUntil? })` (`ListModelsOptions`,
  exported from the package root): `waitUntil` is the request's, for
  background work such as a price refresh, and is absent when the request
  has no execution context; an `(env) => …` override keeps working.
- **Agent**: same graph state (including `loadedPlugins`), meta-tools
  (`load_capability` / `list_capabilities`), the ChatGPT-subscription history
  sanitizer, the summarization / capability-gate / tool-validation /
  repetition-guard middlewares, the host-gated page-context and
  safety-guardrail middlewares (`createOracleWorker({ hooks })` takes Node's
  `getRoomTitle` / `safetyModel` pair), OpenRouter per-role models.
- **Storage format**: `@ixo/sqlite-saver`'s exact schema — a `.db` written by
  the Node runtime loads here (tested against a legacy fixture). This
  runtime adds one column, `writes.task_path` (migration 004, default `''`).
- **Room state**: every `ixo.room.state` key this runtime touches
  (`ucan_delegation`, `user_prefs`) is written and read in the Node codec —
  `{ data: base64(zlib-deflate(superjson)) }` (`src/matrix/room-state-codec.ts`,
  proven against payloads from `@ixo/matrix`'s `MatrixStateManager`). Reads
  also accept the uncompressed legacy form.
- **Room replay of HTTP chats**: every HTTP/SSE turn is replayed into the
  user's oracle room as a thread under the session's root event, the user
  message as `**You:**`, the reply prefixed with the oracle name, markdown
  rendered like `@ixo/matrix`'s `formatMsg` (`src/matrix/replay-format.ts`).
  The turn never waits on it, as with Node's `MessagesService`; unlike Node
  it is queued per session and retried across a gateway restart (see the
  divergences below). Room-originated turns are answered in the room by the
  gateway; synthetic `$task-` sessions are skipped.
- **Session history → memory**: the previous session's transcript goes to
  the memory engine when a session is created and when a session is deleted;
  the watermark is the same `last_processed_count` column. A second trigger
  matches Node's `WsService.removeClientConnection`: the last authenticated
  socket of a session going away.
- **First-turn user context**: the six memory slots (`identity`, `work`,
  `goals`, `interests`, `relationships`, `recent`) are fetched with one
  `POST /search-enhanced-batch` (the same six queries, limits and filters as
  Node, `recent` limited to the last 90 days), keyed by room in a 5-minute
  cache, awaited for at most 4 s (Node: 3 s) on a thread with no checkpointed context,
  and stale-while-revalidate: later turns of a thread never wait and never
  adopt a refreshed answer. The differences are under the divergences below.
- **Per-room secrets**: the JWE scheme byte-compatible with
  `oracles-chain-client` (`ECDH-ES+A256KW` + `A256GCM`, PIN-locked account
  room key), served to plugins through the same secrets surface
  (`ctx.secrets.getIndex` / `getValues`, plus `getAll()`: the values of
  every listed secret from one read of the room's secret index), minus the
  runtime's own LLM credentials. Every secret named `BYO_LLM_*` (the BYO
  API keys and the ChatGPT OAuth tokens, refresh token included) is
  neither listed nor read for a plugin (`src/do/secrets-adapter.ts`). Node
  serves them to plugins like any other secret, so its sandbox forwards
  them as `x-us-*` headers to code the model writes. The user's other
  secrets and the operator's `ORACLE_SECRETS` still reach the sandbox,
  which is what they are stored for.
- **Matrix liveness**: the `work_status` card (`ixo.oracle.component`, edited
  in place: routing → Step n · … → delivering → done / superseded), quote-reply
  chains resolved to their thread (`src/matrix/reply-chain.ts`), and the
  throttled `ixo.oracle.delegation_required` room event when a Matrix turn
  has no usable delegation.

## Ported with a different implementation

| Surface                            | Node                                 | Workers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bundled plugins                    | `BUNDLED_PLUGINS`                    | `BUNDLED_WORKERS_PLUGINS` (`src/plugins/`): memory, sandbox, firecrawl, domain-indexer, composio, vfs, tasks, editor, user-preferences, ixo-transaction (Workers-only, Portal turns only, [ixo-transaction](ixo-transaction.md)), pod-creator; `FlowsPlugin` exported for opt-in wiring. MCP plugins drive the real `MCPAdapter` inside workerd with per-user UCAN headers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Tasks                              | BullMQ / Redis                       | DO alarms; records live in the user's SQLite file; runs re-enter the agent as background sessions and deliver to the room, same preview → confirm → create and approval-gate contract; dedicated `[Task] <title>` rooms as on Node. Runs are at-most-once per occurrence (a run ledger in the user's file; Node's BullMQ jobs re-run after a worker restart) and deliveries are idempotent (fixed transaction id, retried across a gateway restart).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Editor / flows                     | JSDOM                                | linkedom DOM shim; the heavy chain is lazy-imported; a second, crypto-less bot device from the gateway (`ctx.matrix.botCredentials()`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Attachments                        | `src/attachments/` pipeline          | Same pipeline (classify → route by modality → native blocks or the helper model; SSRF blocklist, 25 MB per file / 50 MB per turn, the 50 MB shared by the native and extraction lanes), except two Workers-only rules: a document goes natively only when its downloaded length is at most 20,480 bytes (20 KiB, `NATIVE_DOCUMENT_MAX_BYTES`; a declared size over it skips the native download), otherwise through the helper model, where Node sends any document natively to a file-reading model; and with the optional `IMAGES` binding an image with a side over 1568 px is downscaled to fit 1568 × 1568 px as a JPEG before the model sees it (`src/attachments/resize.ts`). Chat attachments use no local PDF/office parser on workerd (those go to the helper model). Document ingestion (`add_oracle_document`) reads a PDF's text layer locally with `unpdf`, one page at a time, stopping at the character cap or 2,000 pages; a PDF whose pages average under 50 non-whitespace characters is treated as scanned and goes to the helper model, which takes scanned or binary files up to 10 MB only. Mixed PDFs (text pages plus scanned pages) are a known limitation: the scanned pages inside a mostly-text PDF come back empty, because Workers cannot render pages to images; split such a file or attach the scanned pages separately. The hidden `[source: …]` note that names a natively read attachment sits before the person's message, so a turn never ends with an assistant message. |
| Oracle documents                   | none                                 | Workers only: `add_oracle_document` / `list_oracle_documents` / `delete_oracle_document` in the memory plugin write a chat attachment or a Library file to the engine's `/knowledge/documents` routes, grouped under a document id or as loose knowledge. Text comes from plain-text decoding, pdf.js text extraction (`unpdf`) for PDFs that carry text, and the helper model for scanned PDFs, images and Office files. The Node runtime has no equivalent and will not get one. `unpdf` is pinned at 1.8.1 (1.9.x is too new to adopt yet). The pdf.js range it bundles is affected by CVE-2026-16633, which needs script or DOM execution; neither runs here (text extraction only, no scripting), so it is not reachable. Plan the bump to 1.9.x after 2026-11-02.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Realtime channel                   | socket.io server                     | socket.io v4 wire protocol over Hibernatable WebSockets, one socket per tab, addressed by session; heartbeat from the object's alarm so an idle tab lets the object hibernate; websocket transport only (a polling handshake gets a 426). Chat events use Node's wire envelope (`event` → `{ eventName, payload }`); `browser_tool_call` / `action_call` are raw by name and sent only to the one socket executing the invocation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Portal browser tools / AG-UI       | portal + agui plugins                | Same contract over the realtime channel (`ctx.frontend.callBrowserTool` / `callAgAction`, 15 s; `mutate_topic` 120 s), version 2 of the [frontend bridge](frontend-bridge.md): unique invocation ids, one executing socket, `FRONTEND_OUTCOME_UNKNOWN` on a deadline; proven live with the Portal's `create_page_room`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| User preferences                   | `user_prefs` room state              | Same envelope; hydrated into `state.userPreferences` before every agent build (5-minute read cache, invalidated by the tool's own write).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Matrix user id on non-Matrix turns | `didToMatrixUserId(did, homeServer)` | Same derivation (homeserver from the DID document via Blocksync, fallback to the oracle's server), cached in object storage (`meta:matrixUserId`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Session creation                   | marker event id = session id         | Same; the marker send is retried with the same transaction id across a gateway restart (`src/do/gateway-retry.ts`), never replayed blindly. If every attempt fails the create fails — no silent local id when the user has an oracle room.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| LLM                                | OpenRouter                           | OpenRouter or Nebius (`LLM_PROVIDER`), optional LangSmith tracing, the full BYO-LLM lane (catalog, per-user keys, ChatGPT OAuth — see the proxy note in [operations](operations.md#chatgpt-subscription-lane-needs-a-proxy)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## Deliberate divergences

- **First-turn user context.** What differs from Node (the identical part is
  listed above):
  - Matrix group rooms never prefetch. The reply is posted to every member
    and the runtime already refuses direct memory reads there. The Node
    fetcher has no such rule.
  - A thread whose first contact got nothing (timeout, failure, skip) is
    still "first contact" and tries again on its next turn, where a cache
    hit or a negative-cache skip answers at once. Once a thread holds a
    context, later turns only warm the room's cache for the next session
    (as on Node).
  - A request that fails (HTTP error, network error, abort, or every slot
    failing) is negative-cached for 60 s and the room is skipped; Node cached
    an empty context for 5 minutes. A missing delegation is not cached: the
    next turn checks again. Node negative-cached a failed UCAN mint for 60 s;
    Workers checks the delegation before any request and skips without one.
  - An answer with no memories is cached for 30 s only (the cache is
    otherwise 5 min), a memory write (`add_memory`, `delete_episode`,
    `delete_edge`, `clear`, `add_oracle_knowledge`) and a finished history upload
    invalidate the room's entry; Node had neither.
  - Stored slots are trimmed to what the prompt renders, every string is
    capped at 400 characters and the whole context at 16 KB; Node
    checkpoints the engine's whole response.
  - The cap is configurable (`USER_CONTEXT_PREFETCH_CAP_MS`, 0 to 30000),
    `USER_CONTEXT_PREFETCH=off` turns the feature off, and the wait ends at
    once when the turn is aborted. The cache lives in the user's object (LRU
    of 64 rooms, lost on eviction), not in a process-wide cache.
  - The "Recalling your memories..." note is a `router.update` step
    (`Recalling your memories…`), sent only to Portal turns that wait past
    300 ms on first contact; Node sent a reasoning chunk. The client SDK
    ignores `router.update` frames today, so nothing is shown until it
    renders them.
  - The memory block in the prompt carries a one-line framing note (context,
    not instructions).
    See [configuration](configuration.md#first-turn-memory-prefetch).
- **`add_oracle_knowledge` is a default memory tool.** Node's memory plugin
  listed search, add, delete-episode and clear by default and left the
  oracle-knowledge write to forks that passed `selectedTools`; no deployed
  oracle did, so an oracle's controllers had no way to grow its shared
  knowledge from chat. The Workers default surface includes the tool. The
  Memory Engine, not the runtime, gates it: a caller that is not a domain
  member of the oracle's domain entity (controller, owner, `matrix` /
  `admin` linked entity, or a member of its DAO groups) is refused on chain,
  and the tool needs the user's explicit confirmation. See
  [operations](operations.md#bundled-plugins-what-they-refuse).
- **Memory is keyed by the domain entity.** The Node runtime sent the
  memory engine its agent DID (`ORACLE_DID`, the UCAN invoker) and the
  engine derived the user's space and the shared knowledge from it. The
  Workers runtime names the oracle's domain entity on every engine request
  (`x-oracle-entity-did: <ORACLE_ENTITY_DID>`, and
  `oracle_dids: [ORACLE_ENTITY_DID]` in the prefetch batch), so memory is
  kept per (user, entity) and survives a change of the oracle's agent
  account. The memory plugin requires `ORACLE_ENTITY_DID` (`did:ixo:entity:`
  followed by 32 lower-case hex characters) and the boot fails without it; the core's fallback of the entity to `ORACLE_DID`
  (rooms, feedback) is never sent to the engine. The engine accepts the
  entity only when its on-chain document lists the agent account as a
  `matrix` / `admin` linked entity. The Node runtime sends no entity
  header, and an entity-keyed engine refuses such requests, so a Node
  oracle gets no memory from it. See
  [configuration](configuration.md#memory-engine-contract).
- **Anonymous response feedback.** Ported from the Node implementation
  proposed in qiforge pull request 224 (never merged into the Node runtime).
  One feedback per user per Agent reply:
  the user object keeps a marker per message, a replay of the delivered
  submission is answered again and other feedback for the message is a
  `409` (Node accepted any number of submissions, deduplicated per
  submission id). The Linear marker is the message pseudonym instead of the
  submission id. The route answers `404` while the feature is off and for a
  target that is not a completed Agent reply (Node: `503` and `400`), `422`
  for identifiers in the text (Node: `400`) and `502` when Linear fails
  (Node: `503`). The per-user limit lives in the user's object; the per-IP
  limit is a Cloudflare rate-limit binding (see
  [configuration](configuration.md#anonymous-response-feedback)). The issue
  names the deployment's default model, not the model of the reply. Every
  refusal carries a `code` and `retryable` (Node: messages only); a retry
  of a submission still being delivered is `409 FEEDBACK_IN_FLIGHT`. The
  screen normalises the text (NFKC, invisible format characters removed)
  first and no longer takes dates or grouped amounts for phone numbers;
  `locale` and `portalBuildVersion` accept only a language-region tag and a
  release or commit shape (Node: any tag-like or build-like string). Linear
  retries back off on 5xx; only a rate limit waits for Linear's reset
  headers (Node read them on every failure and so never retried).
- **POD Creator state.** Node held blueprints and create sessions in process
  memory on the plugin instance (lost on restart); Workers keeps them in the
  user's own SQLite through `ctx.kv`, bounded per user with the same limits,
  and AG-UI signing goes through `ctx.frontend`. The full list is in
  [pod-creator](pod-creator.md#differences-from-the-node-implementation-pull-request-210).

- **Attachment bytes are never stored.** Node keeps the inline base64
  blocks of a natively sent file in the session's messages for good and
  replays them to the model on every later turn. Here the checkpointer
  stores every such message with its blocks replaced by a text placeholder
  that lists the attachments and their references
  (`src/sqlite/inline-payloads.ts`), in message rows, checkpoint blobs and
  pending writes alike; the transcript metadata is unchanged. The turn that
  posted a file reads it inline; later model calls get the images of the
  newest 2 user turns back from their source (at most 4 per request,
  `src/core/middlewares/attachment-recall.ts`), and anything else through
  the `view_attachment` tool (offered in sessions with a placeholder).
  Human message rows stored with their bytes before this rule are
  rewritten to the placeholder once per thread, on its first load. Only
  human messages are stripped: a tool or AI message that carries base64
  (an MCP tool's screenshot) is stored and replayed as it is, like Node,
  since nothing could fetch its bytes again; the saver logs such a write.
- **Owner copies are never written to Matrix.** The IXO VFS is the system of
  record; Matrix media is read once as legacy — streamed, never held whole,
  where Node buffered the file — and then redacted (see
  [architecture](architecture.md#self-sovereign-storage)). The user's
  delegation to the oracle therefore needs one capability Node never asked
  for: `{ can: '*', with: 'ixo:filesystem/.oracles', nb: { hidden: ['/.oracles'] } }`.
- **Blob compression.** A file written by this runtime is not readable by
  the Node runtime; the reverse direction works.
- **Per-turn step budget.** LangGraph `recursionLimit` is 600 here
  (`TURN_RECURSION_LIMIT`), three times Node's hard-coded 200: a tool-call round
  trip costs about 6 steps with the bundled middlewares, and long research
  turns were dying at the smaller budget.
- **Room turns survive a gateway reset.** Node keeps the inbound message in
  process memory for the length of the turn; here the gateway keeps a durable
  inbox row until the reply is in the outbox and re-dispatches survivors on
  the next start, replies carry an event-derived transaction id, and the user
  object's turn ledger makes a re-dispatch return the stored reply, attach to
  the running turn, or refuse — a turn never runs twice for one event
  ([operations](operations.md#turns-the-inbox)).
- **Best-effort room posts are retried.** The room mirror of HTTP turns, the
  `ixo.action.log` audit event and the `delegation_required` prompt are
  fire-and-forget on Node; here they are retried across a gateway restart,
  each under a fixed transaction id so a post whose response was lost lands
  once (the mirror's derived from session and request and serialised per
  session, the two custom events' minted once per post), the
  prompt's throttle is stamped only after a successful post, and a working
  copy left ahead of its last upload by an interrupted turn is marked dirty
  on boot ([operations](operations.md#best-effort-room-posts)).
- **Interrupted tool calls are answered.** A turn that dies between a
  tool call and its result (the user's abort, an object reset) leaves the
  checkpoint with an assistant message whose `tool_calls` have no
  `ToolMessage`. OpenRouter chat completions tolerate that; the
  ChatGPT-subscription lane (Responses API) rejects every later turn on the
  session with `400 No tool output found for function call …`. The
  `DanglingToolCallRepair` middleware (main agent and sub-agents) answers
  each such call, for the model request only, with a result saying it was
  interrupted; the checkpoint is untouched. A call whose result arrived
  later in the turn is not interrupted: a sub-agent with `forwardTools`
  hands back its forwarded messages before the parent call's own result
  (with parallel calls, also before the other calls' results), and the
  middleware moves that result up to its call instead. Before that, every
  call of a forwarding sub-agent read as "interrupted … nothing from it was
  recorded, call it again", and a model re-ran POD specialists that had
  recorded their sections. The forwarded messages themselves (marked
  `forwardedFrom` in `additional_kwargs`) are left out of the parent's model
  requests: they are for the chat UI, and the parent reads the call's own
  result. Shown to the model, a forwarded call read as one of its own (it
  called a specialist's `submit_section` itself) and its arguments, a whole
  POD section, were sent on every later model call. Node has no equivalent.
- **Task schedule at the tool boundary.** `preview_task` / `create_task` /
  `update_task` take the schedule as one flat object (`kind` enum plus the
  optional per-kind fields) and convert it to the scheduler's discriminated
  union on parse (`src/tasks/schedule-input.ts`). Node exposes the union
  itself, which LangChain renders as JSON-schema `oneOf` + `const`; Gemini
  models answer that shape with a bare timestamp string, so every task
  creation failed on the default platform model. The store, the spec
  frontmatter and the scheduler are unchanged. `preview_task` carries the
  field descriptions; `create_task` and `update_task` bind the same fields
  without them, and their handlers parse the full schema.
- **Internal model calls stay off the wire.** The summarization
  middleware's model and a sub-agent's inner turn stream through the same
  `streamEvents` pipe as the reply; the SSE stream drops model events
  tagged `lc_source: 'summarization'` or `internal` (and the summarizer's
  model is created with streaming off), so the condensed history never
  appears in a user's reply. Node's `sse-stream-runner` has the same gap.
- **Rejected tool calls are visible.** A call whose arguments fail the
  tool's schema is not retried (a `ToolInvocationError` gives the same
  answer every time), is logged (`[tool-retry] tool call rejected by the
tool schema: …`), and reaches the client as a `tool_call` frame with
  `status: 'error'` and the message, so the Portal renders it as failed
  instead of as a finished call.
- **A turn survives an isolate reset.** Every turn is a durable run: a reset
  mid-turn is recovered from the last checkpoint on the next boot, a started
  write tool is not run again (the model is told its outcome is unknown),
  and a client re-joins the run's frames with a cursor
  ([operations](operations.md#turns-durable-runs)). Node has no
  equivalent, nor of `GET /runs/active` and the `activeRun` field on
  `GET /sessions` rows (absent there; clients treat a missing field and a
  404 as "unknown").
- **Suggested next messages.** `GET /sessions/:id/next-prompt` and
  `GET /next-prompt` exist here only
  ([operations](operations.md#next-prompt-suggestions)); clients treat a 404
  as "no suggestions".
- **A room message's sender is checked against the DID's homeserver.**
  Node maps `@did-ixo-<id>:<any server>` to `did:ixo:<id>`; here the
  sender's server (or, for a non-DID sender, the room alias's) must be the
  homeserver the DID document registers, or the message is dropped
  (`operations.md`, "Rooms and aliases"). A room's canonical alias counts
  only when its own server resolves it to that room, and a non-DID sender
  is attributed to the alias's user only from the alias's server.
- **Frontend calls run on one socket and end unknown, not failed.** Each
  browser-tool / AG-UI invocation has its own id, goes to one socket of its
  session that can run it (the most recently active foreground tab, else a
  background executor that declared the tool), and settles only from that
  socket (the Node runtime broadcasts to every socket of the session, and
  has no background executors). With no such socket the call is parked
  until one connects, up to `FRONTEND_PARK_TIMEOUT_MS`, and fails as never
  sent past it. An
  invocation whose socket goes, or whose turn aborts after it was sent,
  resolves with `FRONTEND_OUTCOME_UNKNOWN` at once instead of at its
  deadline, and the SSE stream's own `action_call` frames never reach a
  socket. A client tool that shadows a server tool is dropped for the turn
  with a warning. See [frontend bridge](frontend-bridge.md).
- **The capability gate also guards execution.** Node's gate only trims the
  tools advertised to the model, and every on-demand tool is bound, so a
  call to a hidden tool still runs there. Here the gate checks each tool
  call against the same rule and answers a hidden one with an error instead
  of running it (`architecture.md`, "Capability gate").
- **A plugin can require delegated capabilities.** Node has no
  `manifest.requires`, and its `ctx.ucan.hasCapability` matches resource and
  action exactly. Here a plugin whose `requires` the user's delegation does
  not grant cannot be loaded or used, the turn's delegation (the stored one
  on a Matrix turn too) carries every capability parsed from the token, and
  a grant covers child resources and namespaced abilities (`architecture.md`,
  "Plugin requirements"). The memory, sandbox and composio plugins require
  their `ixo:memory` / `ixo:sandbox` grants; on Node they simply have no
  tools without them.
- **Admin-plane tools are named by plugin and tool.** Node checks
  `invoke` on `ixo:qiforge:admin-tool:<toolName>` with its exact matcher.
  Here the capability is `admin-tool/invoke` on
  `ixo:qiforge:admin-tool/<pluginName>/<toolName>`, so a plugin-level or
  root grant covers it and two plugins' tools of the same name differ;
  sub-agent tools, manifest examples and the capability router are filtered
  too (`architecture.md`, "Admin-plane tools").
- **The repetition guard works per turn.** Node's guard blocks an identical
  call that failed within the last 20 messages, whatever the turn, so a
  user who fixed the cause and asked again was still refused, and a failure
  more than 20 messages back in a long turn was missed. Here it covers the
  whole current turn (from the latest human message; the summarizer's
  summary starts none) and nothing before it. It also caps identical calls
  that succeeded: a write runs once per turn with the same arguments (an
  identical call in the same model response counts), a read five times;
  Node has no such cap.
- **A user↔oracle room is always direct.** Node classified a room by the
  `is_direct` flag and the joined-member count alone; a user↔oracle room on
  an ixo homeserver also holds the rooms appservice bot and the
  memory-engine bot, so that rule would gate the oracle's own conversation
  with its user. Here a room whose verified canonical alias is a
  user↔oracle alias of this oracle is direct whatever its member count; the
  two Node rules apply to every other room.
- **Group rooms are gated in the gateway, not in a middleware.** Node
  dispatched every group-room message as a turn and let the plugin's
  `beforeAgent` middleware end it silently; here the gateway decides before
  a turn exists, so an ignored message never wakes the speaker's user
  object (and never fails a turn for a member who has no delegation). Two
  consequences: an ignored message is not appended to the speaker's own
  thread state (Node's per-user checkpoint kept it; cross-user context came
  from channel memory on both runtimes), and the "bot spoke in this thread"
  fallback after a restart reads the gateway's durable `group_bot_threads`
  table instead of scanning the room's last 100 messages. Channel memory is
  the gateway's SQLite (Durable Object storage survives deploys) rather
  than a per-room database uploaded to the room as media, so a Node-era
  `qiforge.channel_memory.v1` snapshot is not imported; the schema is
  Node's, so an importer is a small addition. Compaction runs at the 20-
  message threshold and just in time before an answer (3 s cap), as on
  Node; Node's 5-minute idle compaction has no equivalent — the buffer is
  durable, so a quiet room's messages are compacted at its next engagement.
  Node's weekly/monthly tier rollups were never scheduled on Node either
  and are not ported (the `tier` column stays at 1).

## Workers only

Built on the Workers runtime with no Node counterpart; none will be added to
the deprecated Node runtime:

- **IXO Channels ingress** (`POST /channels/turn`) — [channels](channels.md).
- **Chat delivery and artefacts** (Reply Plans, `create_artifact`, the
  `/a/:id` links, the R2 sweep) — [chat delivery](chat-delivery.md).
- **Request admission** (`getRequestAdmission`, `getRequestMiddlewares`) —
  [architecture](architecture.md#useroracledo--one-per-user-did).
- **Supplied-context tasks and the Topic deliverable API** —
  [architecture](architecture.md#tasks).
- **Plugin state in the user's file** (`ctx.kv`) —
  [architecture](architecture.md#plugin-state-in-the-users-file-ctxkv).
- **The `IxoTransactionPlugin`** — [ixo-transaction](ixo-transaction.md).
- **Model-call liveness** — the stream guard on every model call
  (`LLM_HEADERS_TIMEOUT_MS`, `LLM_STREAM_IDLE_TIMEOUT_MS`,
  `LLM_BYO_STREAM_IDLE_TIMEOUT_MS`, `LLM_STREAM_RETRIES`) and the `[llm]`
  call trace; Node relied on the SDK's headers-only timeout and the turn
  deadline — [configuration](configuration.md#model-call-liveness).
- **IXO Traces** (the turn tracer, `TRACES_API_KEY` with a `TRACES` binding
  or `TRACES_ENDPOINT`); Node has LangSmith only — [tracing](tracing.md).

The portable-work and AgentWake adapters exist on both runtimes, over each
runtime's own task shape (`portableWorkFromTaskRecord` /
`agentWakeFromTaskRecord` here, `portableWorkFromTaskSpec` /
`agentWakeFromTaskSpec` on Node); the admin tool plane exists on both with
the naming difference above.

## Not ported

Measured against the Node runtime's `BUNDLED_PLUGINS` (Sep 2026):

- **Slack transport** (retired internally) and the **commerce lane**
  (oracle-payments).
- (Matrix group chats were ported in September 2026 — see
  [Identical](#identical).)

Everything else in the bundled set is here and exercised live against the
deployed devnet worker by the feature matrix described in
[testing](testing.md).

# @ixo/oracle-runtime-workers

## 0.70.1

### Patch Changes

- Updated dependencies [[`9f7f587`](https://github.com/ixoworld/qiforge/commit/9f7f5876bfa01423e277eef33d786b69c0a8fcbf)]:
  - @ixo/ucan@2.6.0
  - @ixo/common@1.8.7
  - @ixo/ixo-transaction@0.4.0

## 0.70.0

### Minor Changes

- [#604](https://github.com/ixoworld/qiforge/pull/604) [`5f8906a`](https://github.com/ixoworld/qiforge/commit/5f8906a1d9260e9b46d1e39aea1188054f84da3f) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Durable Object size points. With the new optional `DO_SIZE_ANALYTICS` binding (a Workers Analytics Engine dataset named `do_sizes_` + the script name with `-` as `_`), each `UserOracleDO` writes its own SQLite size (`ctx.storage.sql.databaseSize`) when ready, after writes to its working copy and on the owner-copy flush, at most once an hour per live instance unless it grew by 100 MB. The point carries the class name and the object id only (index `UserOracleDO`, blobs `size` / class / object id / `v1`, doubles bytes / 1), so a monitor can alert on the largest object against the 10 GB cap. The exported `DoSizeReporter` lets an oracle's own SQLite-backed Durable Object classes report through the same binding. Unbound: nothing is written. See docs/operations.md ("Durable Object size points") and docs/configuration.md.

## 0.69.3

### Patch Changes

- [#602](https://github.com/ixoworld/qiforge/pull/602) [`a25091f`](https://github.com/ixoworld/qiforge/commit/a25091f14fb1100ddfb53ac6d9c54f6fc95797a2) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Fewer bytes and round trips for browser clients. `@ixo/oracles-chain-client` adds the `GetEntityByIdLean` query (`id`, `service`, `linkedResource`), used by the settings-resource lookup (authz config, pricing, agent card); `@ixo/oracles-client-sdk`'s `useOraclesConfig` reads the oracle's services with it instead of the full entity document. `Entities.getEntityById` and `GetEntityById` are unchanged. The Workers shell answers CORS preflights with `Access-Control-Max-Age: 7200`, and `GET /models` is sent with `Cache-Control: public, max-age=300, stale-while-revalidate=3600`.

- [#602](https://github.com/ixoworld/qiforge/pull/602) [`a25091f`](https://github.com/ixoworld/qiforge/commit/a25091f14fb1100ddfb53ac6d9c54f6fc95797a2) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Require `@ixo/impactxclient-sdk` `^3.2.0` (tree-shakable namespaces; the version `@ixo/ixo-transaction` and `@ixo/oracles-chain-client` now need), so an oracle resolves one SDK copy. `@ixo/oracle-runtime-workers` also requires `@ixo/matrix-crdt` `^1.3.4` (side-effect-free build, WebRTC sync loaded on demand).

- Updated dependencies [[`a25091f`](https://github.com/ixoworld/qiforge/commit/a25091f14fb1100ddfb53ac6d9c54f6fc95797a2), [`a25091f`](https://github.com/ixoworld/qiforge/commit/a25091f14fb1100ddfb53ac6d9c54f6fc95797a2), [`a25091f`](https://github.com/ixoworld/qiforge/commit/a25091f14fb1100ddfb53ac6d9c54f6fc95797a2)]:
  - @ixo/ixo-transaction@0.4.0
  - @ixo/common@1.8.6

## 0.69.2

### Patch Changes

- [#599](https://github.com/ixoworld/qiforge/pull/599) [`28b1a60`](https://github.com/ixoworld/qiforge/commit/28b1a6064439a56497ed9ec625f7c19fca4782e8) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Never share a running lookup between requests. On Cloudflare Workers a request cannot wait on a promise another request started: once that request ends, the waiting one fails with "This promise was created by a request that has since ended, so it can never settle" (workerd since v1.20261113.1), and the shared entry's cleanup never runs, so every later request on the isolate failed the same way. Each request now runs its own lookup when the cache misses, and only the finished answer is shared through the cache: the did:web / did:ixo resolution cache (`cacheTtlMs`) in `@ixo/ucan`, and in the runtime the shell's UCAN invocation and delegation verification (`x-ucan-delegation` and `x-ucan-billing-delegation`), the channel key lookups, the OpenRouter `/models` listing and the Auth Hub outcome-callback key read (its once-a-minute read limit now counts from a finished read). Since concurrent lookups of one DID can now finish out of order, the caches of keys (the `@ixo/ucan` resolution cache, the channel key cache and the Hub key cache) keep an answer only when no lookup that started later has already stored one, and age it from when its lookup started, so a key just rotated out never comes back for another cache period.

- Updated dependencies [[`28b1a60`](https://github.com/ixoworld/qiforge/commit/28b1a6064439a56497ed9ec625f7c19fca4782e8)]:
  - @ixo/ucan@2.5.1
  - @ixo/common@1.8.5
  - @ixo/ixo-transaction@0.3.0

## 0.69.1

### Patch Changes

- [#597](https://github.com/ixoworld/qiforge/pull/597) [`cbacd87`](https://github.com/ixoworld/qiforge/commit/cbacd87921d8e1d163176a006efb68f28b93ca6a) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Every runtime Slack alert (the storage watermark and both old-history alerts) now starts with the oracle's network in brackets, e.g. `[testnet] :warning: *Oracle user storage crossed 1 GB*`, so one Slack channel can take the alerts of every network. The old-history alerts drop their trailing `(network)`. With `NETWORK` unset an alert names no network, and the old-history recovery record stores `network: null` instead of the `devnet` VFS fallback.

## 0.69.0

### Minor Changes

- [#595](https://github.com/ixoworld/qiforge/pull/595) [`4920117`](https://github.com/ixoworld/qiforge/commit/49201171f6580831c2fc4bf85ea67d58316eeb39) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Accept an optional per-turn billing delegation on `POST /messages/:sessionId`: the `x-ucan-billing-delegation` header carries a UCAN delegation (the `x-ucan-delegation` encoding) from the person to this oracle whose facts name who pays for that turn. The shell validates it like `x-ucan-delegation` and more strictly (signed invocation required, issuer = its signer, audience = this oracle, an expiry on every UCAN of the chain with at least 30 minutes left (`MIN_BILLING_DELEGATION_LIFETIME_SECONDS`), signatures of the whole chain, at most 16 KiB; revocation is not checked) and refuses anything else with `400` and `code: 'billing_delegation_invalid'`; a chain whose DIDs cannot be resolved right now answers `503` with `code: 'billing_delegation_unavailable'`, `retryable: true`, `details.retryAfterSeconds` and `Retry-After` (needs `@ixo/ucan` with `DID_RESOLUTION_UNAVAILABLE`); the header is listed in the CORS allowed headers. A valid one rides on that turn only and plugins see it as the new optional `ctx.user.billingDelegation` (`BillingDelegation`: `raw`, `issuer`, `audience`, `expiration`, `facts`) on `TurnGateContext` and on the runtime context of the turn's request admission, agent, `onModelCall` and `onTurnUsage`. It is never stored as the person's delegation and never changes `ctx.user.ucanDelegation`, survives a queued or resumed attempt (stored with the run), is removed from the run row when the run ends, and is undefined on every other turn and outside turns.

### Patch Changes

- Updated dependencies [[`4920117`](https://github.com/ixoworld/qiforge/commit/49201171f6580831c2fc4bf85ea67d58316eeb39)]:
  - @ixo/ucan@2.5.0
  - @ixo/ixo-transaction@0.3.0
  - @ixo/common@1.8.4

## 0.68.0

### Minor Changes

- [#593](https://github.com/ixoworld/qiforge/pull/593) [`02b3161`](https://github.com/ixoworld/qiforge/commit/02b3161ec8f68a7c14d0362a862394546ec8d552) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - A user whose legacy (Node-era) Matrix checkpoint can no longer be decrypted because its room key is provably gone from the oracle account's key backup is started with an empty history instead of being refused for good. The only trigger is the gateway's new `checkUserSnapshotKey` answering `key-missing-from-backup` (a fresh 404 `M_NOT_FOUND` from the backup for the event's session, with the backup unchanged before and after); every other failure refuses as before with 503 `OWNER_COPY_UNAVAILABLE`. Before the user starts, a recovery record is written to the user object's storage (`meta:legacyKeyMissing`) and read back; nothing is written to Matrix, and a legacy copy that cannot be decrypted is no longer redacted after a save. One Slack alert per user and checkpoint goes to `SLACK_ALERT_WEBHOOK_URL`, retried on every boot until delivered. Needs `@ixo/matrix-bot-workers-sdk` with `checkHistoricalKey`; with an older gateway build the check answers `not-confirmed` and nothing changes.

## 0.67.0

### Minor Changes

- [#589](https://github.com/ixoworld/qiforge/pull/589) [`266e49d`](https://github.com/ixoworld/qiforge/commit/266e49d627794a218bad31658a74b65ed013371b) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Expose an opt-in MCP tool for reading the signed caller's task card through the Workers oracle's native owner and session checks: `createOracleWorker({ taskCardMcp: publishTaskCardMcp({ origins }) })` with `ACTION_INTERACTIONS_ENABLED=true` serves `get_task_card` at `POST /action-interactions/mcp`. A read that fails comes back as a fixed tool error with its code and request id and is logged, as are the MCP SDK's own refusals; the option without the flag logs a warning.

## 0.66.0

### Minor Changes

- [#588](https://github.com/ixoworld/qiforge/pull/588) [`18d0276`](https://github.com/ixoworld/qiforge/commit/18d0276954babeffdfb161d4824934ab945f85ed) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Serve the Asks skills and their reference files from one reviewed release per network (`asks` on mainnet, `asks-testnet` on testnet and devnet), bundled with the runtime; a read never waits on the network. In the background, once per isolate, the bundle is compared with the hosted Asks connector's manifest, and a difference or a check that could not be completed is logged as one `[asks]` warning. Registry capsule results carry a `skillUri` when the external skills plugin would show it, and `capsuleSkillConnection` is exported as an optional, not yet enabled building block for owner-authorized capsule manifests; native CID execution is unchanged.

- [#587](https://github.com/ixoworld/qiforge/pull/587) [`bf5addb`](https://github.com/ixoworld/qiforge/commit/bf5addb0bbf534def17556fa3739bb5d6b3544da) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Add an opt-in plugin for discovering external MCP skills and running owner-approved revisions on Cloudflare Workers. A skill run has bounded steps, tool calls, tokens, time and supplier responses; a supplier outage leaves approvals as they are; the run is logged and traced with its turn.

- [#586](https://github.com/ixoworld/qiforge/pull/586) [`c27e7aa`](https://github.com/ixoworld/qiforge/commit/c27e7aa6dbf759b4da7e74c27db70f2541a6b0a8) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Publish selected bundled skills and public read tools over MCP. The Weather example serves a forecast brief, its format reference and the forecast lookup. `/mcp` is rate limited per client IP through `RATE_LIMIT`, and a bad selection fails at boot.

## 0.65.0

### Minor Changes

- [#583](https://github.com/ixoworld/qiforge/pull/583) [`b27c225`](https://github.com/ixoworld/qiforge/commit/b27c22543ed14e45819518e2d9d6ae24e8ae8281) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - GPT-6 Luna (`openai/gpt-6-luna`) is the platform default model: a fresh chat, the summarizer, and the `skills` and `subagent` roles run on it unless the deployment sets `DEFAULT_MODEL`. It is in the model catalog (images and files in, 1,050,000-token window, fallback list price $0.10 / $0.50 per million input / output tokens). GPT-5.6 Luna stays selectable; its fallback list price is corrected from $1.00 / $6.00 to OpenRouter's $0.20 / $1.20. Every call to a GPT-6 model (`openai/gpt-6-luna`, `-sol`, `-astra`) is pinned to OpenAI, then Azure, on every role, like the GPT-5.6 models, so repeated prompt prefixes stay cached (`OPENROUTER_GPT_5_6_IDS` is now `OPENROUTER_OPENAI_GPT_PINNED_IDS`, internal).

## 0.64.1

### Patch Changes

- [#581](https://github.com/ixoworld/qiforge/pull/581) [`661cdc0`](https://github.com/ixoworld/qiforge/commit/661cdc0e6abff8e448a6c27200096a37568b820c) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - IXO Traces: the turn's model (`served_model` in the turn metadata) now comes from the main agent's own model calls only (purpose `reply`, not inside a sub-agent), never from a routing, attachment, plugin, summary, safety or sub-agent call. Before, a turn whose reply call failed before the provider named a model got the capability router's model, because the router's call was the only one that reported one. Now the turn carries the model that served the latest reply call that reported one; when none did (the reply call failed first), the model the latest reply call asked for (its call record, else the run's invocation params or `ls_model_name`); with no reply call at all, no `served_model`. The contract has no turn-level "requested" key, so a requested model is sent as `served_model`; the failed LLM run itself still shows `ls_model_name` without `served_model`.

## 0.64.0

### Minor Changes

- [#579](https://github.com/ixoworld/qiforge/pull/579) [`38f7f9e`](https://github.com/ixoworld/qiforge/commit/38f7f9ec855d8a8c5e515aa69e5bf3f8457972d1) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - IXO Traces now traces the same users as LangSmith instead of every user: one shared rule (`src/core/traced-users.ts`, exported as `langsmithTracedUsers`, `turnTracesUsers`, `isTracedUser`) decides for both. LangSmith is unchanged: `LANGSMITH_TRACING=true` traces everyone, else the `LANGSMITH_TRACED_DIDS` list (entries trimmed, `*` = everyone, a DID matches only exactly), else no one. IXO Traces follows that selection, traces everyone when neither LangSmith variable is set, and takes its own users from the new `TRACES_TRACED_DIDS` when set (`*` = everyone, or a DID list with the same parsing and matching), so an oracle can trace everyone on IXO Traces while LangSmith keeps a short list. A user who is not traced gets no turn tracer at all: no start marker, no payload, no request, no per-turn log line. The first traced-config turn of an isolate logs the mode once (`[traces] turn traces: …`, the list size, never a DID). An oracle whose LangSmith list is set and that must keep tracing everyone on IXO Traces sets `TRACES_TRACED_DIDS=*`.

## 0.63.1

### Patch Changes

- [#577](https://github.com/ixoworld/qiforge/pull/577) [`3b69224`](https://github.com/ixoworld/qiforge/commit/3b692247f7c6523f433d82032d3ed9dbb151b42c) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Docs: a tracing guide (`docs/tracing.md`) for LangSmith, IXO Traces hosted by IXO, your own IXO Traces instance, or both at once (setup, cost, what one turn sends, size and retry rules, privacy, checks, troubleshooting by status code), linked from the package README. The traces service binding is `ixo-langsmith-traces`. A user-object test proves IXO Traces and LangSmith on the same turn: same runs, usage counted once, no extra model call. No runtime code change.

## 0.63.0

### Minor Changes

- [#575](https://github.com/ixoworld/qiforge/pull/575) [`9f165fb`](https://github.com/ixoworld/qiforge/commit/9f165fbad0d0e0ad77cf971239c4c96d4edcd452) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - IXO Traces: sub-agents nest under their tool call (in IXO Traces and LangSmith) and count in the turn's usage once; calls outside the graph (router, attachments, summarizer, safety) are sent as runs and counted once; the turn is always accepted (15 MiB inflated UTF-8 / 7.5 MiB gzip under the service's 16 / 8 MiB caps, every value serializable, nesting and the `$blob` key handled, numbers, times and ids clamped); delivery retries a 429 after Retry-After (at most 30 s), a 5xx/408/timeout once with jitter, takes 202 as sent, counts a 409 as a conflict, drops a 410 `gone` (and 404 `not_found`) and pauses that write key for 10 minutes, never retries other 4xx, never sends a run or trace id that is not a UUID, sends the contract version and pauses an isolate's sends for 10 minutes when the service refuses it; markers have their own lane. Plugin tools get `ctx.callbacks` for the models and agents they invoke.

## 0.62.0

### Minor Changes

- [#573](https://github.com/ixoworld/qiforge/pull/573) [`da5d053`](https://github.com/ixoworld/qiforge/commit/da5d053f248b993e894f4251ad9a1a44f92896be) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Channels: web chat history names the files the person sent (`files: [{ ref, name, mime, size? }]` on a `role: "user"` item, from the message row alone), and `POST /channels/media` serves them after the gateway's 31 days, plus the documents the oracle made. Its own capability `ixo:channel/media` (an `ixo:channel/history` grant is refused, and the other way round), for the exact media query (`authenticateChannelMedia`, `canonicalMediaQuery`: alphabetical keys, no spaces; needs the Auth Hub that mints media grants), the Auth Hub binding check on every read, a per-binding budget (`<ORACLE_DID>|channel-media|<bindingId>`, `429 rate_limited` + `Retry-After: 60`), every refusal as `{ "error": code }` (503s with `Retry-After: 5`), and a channel request point (`blob9` = the kind). A person's file comes from its encrypted copy in the session thread, fetched and decrypted in the user's object and streamed on demand, size and SHA-256 checked, the last chunk held back until both match; the room copy's media info is now kept with its link row (`channel_attachment_links.media_json`, added at startup), so the read never calls the Matrix gateway object (one 15 s `eventMediaInfo` lookup only for rows written before). A document comes from the user's `artifacts` row as its share envelope (no share link read, made or extended). One read per object at a time (`429 busy`), 25 MiB cap, 35 s until the answer's headers (`504 timeout`, the slot freed at once) and 50 s for the whole read, the slot freed on every path, one log line per read. `openHomeserverMedia` now throws `HomeserverMediaError` (with `status`) for a refused download; its message is unchanged.

## 0.61.0

### Minor Changes

- [#569](https://github.com/ixoworld/qiforge/pull/569) [`0e17d5c`](https://github.com/ixoworld/qiforge/commit/0e17d5c6172568663c529ae942845d766b59c524) Thanks [@peter-ixo](https://github.com/peter-ixo)! - A chat panel inside another app can say so: request `metadata.hostApp` (`asks` today; anything else is ignored) reaches plugins as `ctx.session.hostApp` (type `HostApp`), for that message only, never checkpointed and never on a room or channel message. The client sets it, so it may change what a reply says and never what it may do.

  asks: inside asks.world the app opens what needs the person's tap and connects Qi itself, from the links in these tools' answers. There `asks_connect`, an answer that hands over a `/pay/` or `/do/` link, a sign-in that ended, `asks_status` and the skills' note tell the model to leave the link and the sign-in out of its message and not to ask the person to say when it is done. Everywhere else the answers are unchanged; the operating guide has one more line.

## 0.60.0

### Minor Changes

- [#570](https://github.com/ixoworld/qiforge/pull/570) [`7f79c0b`](https://github.com/ixoworld/qiforge/commit/7f79c0bedd0565b6b99c987d705902671aaee7de) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - IXO Traces turn tracer: with `TRACES_API_KEY` and a `TRACES` service binding (or `TRACES_ENDPOINT`), every agent turn is collected through LangChain's `BaseTracer` and sent once, gzipped, to IXO Traces after the reply (`ctx.waitUntil`), with a start marker when it begins. Adds `oracle_did`, `network`, `channel`, `runtime_version`, `request_id`, the served model and a fallback flag; usage comes from the same call records as `onModelCall`. Never blocks or fails a turn; failures are counted and logged without content. Off when not configured; LangSmith tracing is unchanged and independent.

## 0.59.0

### Minor Changes

- [#567](https://github.com/ixoworld/qiforge/pull/567) [`e0f2e7e`](https://github.com/ixoworld/qiforge/commit/e0f2e7e7a4448bfc18ec7fc18857e401ab436d5b) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Channels: the web chat. `POST /channels/history` returns a `web` binding's conversations page by page (every session it owns, oldest first, a divider before each later session, turns paged across sessions from person and agent rows only, the Reply Plan on the final message of each run still kept, and a reply that has no message of its own, such as the busy line, as a `run:` item), authorized like a turn with its own capability `ixo:channel/history` (the grant names the exact query the person's browser signed, `nb.queryHash`), checked with the Auth Hub on every read and limited per binding, with distinct refusal codes (`expired`, `provider_not_supported`, `revision_mismatch`). Only the person's own messages are listed as theirs: channel user messages now record their turn's request id (`channel_request_id`), and gateway-composed inputs are left out. A `web` binding keeps its sessions across consent revisions for history and its own turns; session controls are refused for `web` (`403 control_not_supported`), and a web turn may name only a session its binding holds. WhatsApp and Telegram are unchanged. `web` gets its own delivery profile ("a web chat"), the `[Web chat reply: …` quote note, and the credentials plugin's tools accept a `web` binding.

  Channel request metrics: with the optional `OPS_ANALYTICS` Analytics Engine binding, every `POST /channels/turn`, `/channels/control` and `/channels/history` request writes one data point (index `oracle-runtime`, the IXO ops layout: route, outcome, status, refusal code or error class, channel `web`/`whatsapp`/`telegram`, turn phase, duration, time in the user object, and for history the page size, plans attached and limit), and every refused or failed channel request logs one `[channel-request]` line with fixed fields only. Unbound, nothing is written. The `send_cards as text` log line now cuts a quoted link label whole.

### Patch Changes

- [#567](https://github.com/ixoworld/qiforge/pull/567) [`e0f2e7e`](https://github.com/ixoworld/qiforge/commit/e0f2e7e7a4448bfc18ec7fc18857e401ab436d5b) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Channels: Telegram turns. The quoted-reply note names the turn's channel (`[Telegram reply: …` for `telegram`, `[Chat reply: …` for a provider without a name of its own; WhatsApp's note is unchanged, byte for byte), and the credentials plugin's tools accept a `telegram` binding as well as a `whatsapp` one (`channelBinding`, `CARD_CHANNEL_PROVIDERS`; `whatsAppBinding` stays exported as the same function). The docs show a `CHANNEL_SERVICE_DID` listing two gateways, served by the oracle's one `AUTH_HUB_CHANNEL_SERVICE_KEY`.

## 0.58.0

### Minor Changes

- [#565](https://github.com/ixoworld/qiforge/pull/565) [`6910777`](https://github.com/ixoworld/qiforge/commit/691077737bb907bb6e44050dea70a51eb05f1fb3) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Plugin hooks for usage metering and gating.

  - `OraclePlugin.gateTurn(ctx)` (with `turnGate: { onFailure, timeoutMs }`) refuses a turn before anything of it exists, on every entry: a Portal request is answered with the refusal's status (e.g. 402) and `{ statusCode, message, code?, details?, requestId, refused: true }` (`TurnRefusalBody`; `refused: true` marks a gate's refusal, never an auth failure, so a client does not renew credentials on a refused 403), a Matrix room gets the message as a notice, a channel request a `turn_refused` refusal, a task run is skipped with the reason recorded (no failure counted). Gates run concurrently; the first refusal in plugin order wins; a gate that throws or times out fails open unless it declares `closed` (`503 turn_gate_unavailable`).
  - `onModelCall` now receives a `ModelCallReport` for every model call the runtime makes for a person: `purpose` (`reply`, `summarization`, `subagent`, `plugin`, `attachment`, `title`, `group-summary`, `routing`, `decision`, `safety`, `other`), `paidBy` (`platform` or `user` for a bring-your-own-LLM call), `callId` and `startedAt`. Attachment extraction, `view_attachment`, memory document ingest, session titles, group summaries, the capability router, channel routing, `ctx.decisions` and BYO calls are reported now; before, only platform chat-model calls through the turn's adapter were.
  - `OraclePlugin.onTurnUsage(usage, ctx)`: once per turn attempt, after its calls went through `onModelCall`, with the calls and the platform cost total.
  - A gate may allow a turn on the person's own provider only: `{ allow: true, platformModels: 'deny' }` (the most restrictive allowance of several gates wins; stored with the run). That turn never touches the platform's model key: no platform fallback for a refused BYO model, roles the person's provider does not serve fail, no session title, files are not sent to the extraction model, no capability-router or channel-routing Decision, `ctx.decisions` unavailable; a turn that would not run on the person's provider fails before any model call.
  - A refusal is answered with 402, 403, 429 or 503; any other status is answered as 403 (logged). A refused task run that ends its task (a one-shot) posts one notice in the task's room.
  - `TurnRefusal.details` has two documented fields shown on every surface: `retryAfterSeconds` (1 to 86,400) and `action: { label, url }` (one call to action, https, label at most 40 characters); an invalid one is dropped from the refusal and logged. Portal answers carry `Retry-After` when `retryAfterSeconds` is set. A channel refusal is `{ code: "turn_refused", reason, message, retryAfterSeconds?, action? }` (`reason` = the plugin's `code`). A Matrix room gets one `m.notice` with the action as a link (`formatted_body`), in the message's thread; in a group room it mentions the refused person (`m.mentions`, matrix.to pill); at most one per (room, person, code) in 10 minutes, kept in the gateway's SQLite and cleared by an allowed turn. A task's refusal notice carries the action link too.
  - A platform streamed call cut off after output started (an abort or an error before the provider's usage arrived) is reported with an estimate: `usageEstimated: true`, chars/4 prompt and output tokens, no cost. An abort no longer leaves a streamed call unreported.
  - `onTurnUsage` also fires for an attempt that made calls without building the agent (an event turn a plugin decided, a build that failed after reading a file): every call with a run is in exactly one `onTurnUsage`, except for an attempt the object stops mid-way.
  - `ctx.requestWake(at)` and `OraclePlugin.onWake(ctx)`: a plugin can have the person's object woken later (the housekeeping alarm) to finish pending work without a request; a pending wake is dropped when the idle copy is evicted.
  - `ModelCallRecord` gains `paidBy` and `usageEstimated`. Exported types: `TurnGateContext`, `TurnGateResult`, `TurnGatePolicy`, `TurnRefusal`, `TurnTrigger`, `PlatformModelsPolicy`, `ModelCallReport`, `ModelCallPurpose`, `ModelCallPayer`, `TurnModelUsage`, `MODEL_CALL_PURPOSES`. See `docs/usage-metering.md`.

### Patch Changes

- Updated dependencies []:
  - @ixo/ixo-transaction@0.3.0

## 0.57.0

### Minor Changes

- [#563](https://github.com/ixoworld/qiforge/pull/563) [`7bb1fa4`](https://github.com/ixoworld/qiforge/commit/7bb1fa4bb049d9771399607af7c821a3e0caf4ff) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Channel turns can carry the ad the person tapped to reach the chat
  (`entryPoint`: Meta's Click-to-WhatsApp `referral`, every field mapped to
  camelCase) and every turn result lists the new feature `entry_point`, so the
  channel gateway sends it only to runtimes that take it. The runtime checks it
  against the strict `ChannelEntryPoint` schema with the gateway's caps (ad id
  digits, `https:` links of at most 2,048 characters, text caps in code points,
  no control or bidi characters) and refuses a turn that breaks them, or that
  carries it with a notice or an event.

  Plugins read it as `ctx.session.channel.entryPoint` (type `ChannelEntryPoint`,
  exported from the package) on turns where the agent is built, and at request
  admission (`RequestAdmissionContext.session.channel`, now with the turn's
  binding), so a handler that answers the turn itself can still record it. A
  routing clarification, or a run cancelled or refused before either, never
  shows it to a plugin, and the gateway sends an ad only once. The gateway may
  attach an ad tapped before the person linked to a later message, so the ad's
  time is `entryPoint.sentAt`, not the turn's. Hooks run again on a resumed
  attempt: record it idempotently (keyed on `sourceId`). Oracles need no
  configuration beyond this version; `docs/channels.md#ad-entry-point` has a
  copy-paste plugin that records the ad in `ctx.kv`.

  It is stored with the run in the user's working database (exported to the
  owner store like all conversation data) and never put on the model's input,
  the message's `additional_kwargs`, the oracle room, trace metadata or a log.
  It is untrusted advertiser text, invisible format characters included, and the
  click id (`ctwaClid`) must not be logged.

  Action and topic receipts now keep only the channel fields their replay into
  the oracle room reads (provider, binding, binding revision, message ref)
  instead of the whole turn channel.

## 0.56.4

### Patch Changes

- [#561](https://github.com/ixoworld/qiforge/pull/561) [`ac41f6b`](https://github.com/ixoworld/qiforge/commit/ac41f6b5b0d130b741e066e4f3e4f497d099efbf) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - A first turn now waits up to 4 s for the memory prefetch (`USER_CONTEXT_PREFETCH_CAP_MS`, default 3000 before). The memory engine now lets its reranker use 2 s inside a prefetch batch instead of 1.5 s, because a slow reranker call is late, not lost, so a slow batch can take half a second longer. Only a slow prefetch waits longer: on mainnet 15 of 4,718 first turns in four days reached the 3 s cap, and 13 of those prefetches finished within 4 s. An oracle that sets `USER_CONTEXT_PREFETCH_CAP_MS` keeps its own value.

## 0.56.3

### Patch Changes

- [#559](https://github.com/ixoworld/qiforge/pull/559) [`98afa62`](https://github.com/ixoworld/qiforge/commit/98afa62be3c6f8099ea62ffa02d8d59b7c264ba5) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - A gateway instance that was replaced by a newer one never saves, sends or dispatches again. After a Durable Object reset with unchanged code (a `wrangler tail` or live log attaching, a platform reset) Cloudflare builds the new instance in the same isolate while the old one runs on for seconds. With bot SDK 0.7.3 the old instance stands down the moment it sees it was replaced, and its crypto saves can no longer go through the wrong instance (the `Cannot perform I/O on behalf of a different Durable Object` errors: 2,525 in a week across four gateways). In the gateway itself the old instance's own timers end with it: debounce buffers, the sender-check retry and the typing refresh of a turn in flight. A turn that was in flight on the old instance sends no reply and no failure notice and leaves its inbox row in place; the live instance replays it, and the user's object serves the finished reply from its ledger. Bumps `@ixo/matrix-bot-workers-sdk` to 0.7.3.

- [#558](https://github.com/ixoworld/qiforge/pull/558) [`c8aac67`](https://github.com/ixoworld/qiforge/commit/c8aac670e5a70d9543fcfe2f5aca4616c0d28567) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Session history uploads never send the memory engine a request it refuses. A part holds at most 50 messages counted after the conversation filter (was 200 transcript messages counted before it, so any chat past about 50 messages without a quiet period was refused whole with `422 MESSAGES_INVALID` and stayed out of memory), at most 512 KiB of body, and no message over 16 KiB (longer ones are split into marked pieces, cut with a marker past 8). The count advances after each accepted part, and every message carries a stable `uuid`, so a resend is stored once. Refusals follow the engine's error contract: a count or size rule shrinks the parts and goes on, a message the engine refuses on its own is skipped with a warning instead of blocking the session (only when other messages are accepted, so an engine that refuses everything never causes skips), `retryable: true` / 429 waits as told within a bounded budget, and anything else non-retryable stops the pass without retrying the same request. A durable per-session record lets the housekeeping alarm upload backlogs no live trigger comes for (bounded: one run of up to 3 sessions at a time, dropped after 8 attempts without progress), and the first tick after the upgrade looks once at the 5 most recent conversations, so sessions stuck before the fix recover even if the person does not write again.

## 0.56.2

### Patch Changes

- [#556](https://github.com/ixoworld/qiforge/pull/556) [`b4f52b6`](https://github.com/ixoworld/qiforge/commit/b4f52b6638a883510601e984a6e2614624c00fce) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Matrix gateway: bot SDK 0.7.2. A device rotation (one-time-key conflict loop, store-size limit, `POST /debug/matrix/rotate-device`) requested while the gateway bot was still starting took the half-started device apart and waited for that same start; the start finished on the old device, the rotation reported it as both retired and serving, and the real new device came up later with nothing left to log the old one out, so the old device stayed on the homeserver with its keys (IXO-6553). A rotation now waits for a start or stop in progress and then rotates the started device.

## 0.56.1

### Patch Changes

- [#550](https://github.com/ixoworld/qiforge/pull/550) [`146f6f3`](https://github.com/ixoworld/qiforge/commit/146f6f3f8f246087392b83cbb734ad17a1fa0892) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Matrix gateway: bot SDK 0.7.1. A restart of the gateway bot (planned recycle, send watchdog, token rejection) that a gateway call raced used to start a second bot beside the stop and leave its sync loop running for the life of the isolate, each with its own Matrix client and crypto machine. On the Yo mainnet gateway 9–15 of them piled up per isolate and it was killed four times for exceeding the 128 MB memory limit (IXO-6552). Starts and stops are now serialised in the SDK, a second loop is never left running, and `/matrix/status` shows `syncLoops` (1 while running).

## 0.56.0

### Minor Changes

- [#548](https://github.com/ixoworld/qiforge/pull/548) [`0b12cf0`](https://github.com/ixoworld/qiforge/commit/0b12cf070303e910e48f79d3e7508cdd242c438b) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Matrix gateway: the planned recycle after a number of sends is off by default (`MATRIX_RECYCLE_AFTER_SENDS` default 0, was 300). It was added against a fake-indexeddb leak of ~250 KB per encrypted send, which the bot SDK has pruned since its first release (`cryptoStoreTransactions` in `/matrix/status` stays at a handful). The recycle restarts the bot in the same isolate, so it never returned the crypto WASM's memory, and under steady load it fired every few minutes, cancelling sends still waiting in the scheduler and holding every gateway call until the bot was back. Set `MATRIX_RECYCLE_AFTER_SENDS` to a positive count to opt back in; other restarts (send watchdog, device rotation, Cloudflare resets) are unchanged.

## 0.55.0

### Minor Changes

- [#546](https://github.com/ixoworld/qiforge/pull/546) [`c5c7693`](https://github.com/ixoworld/qiforge/commit/c5c7693d64b0e5b0a48bd1ec5ba61a7b5e367766) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Channel turns can carry the provider's send time of the person's message
  (`providerSentAt`, epoch ms) and every turn result lists the new feature
  `provider_sent_at`, so the channel gateway sends it only to runtimes that take
  it. A value more than 5 minutes ahead or more than 48 hours old is ignored, not
  refused; it is refused with a notice or an event. Plugins read it as
  `ctx.session.channel.providerSentAt` and on the turn's human message as
  `additional_kwargs.channel_provider_sent_at`, which the checkpoint save keeps.
  An oracle can then tell a message sent before its last reply went out (two
  messages in a row) from an answer to that reply.

  `getRoomStateEvent` and `sendStateEvent` now join a room they are refused in as
  not joined and try again for up to 5 s, as `getRoomState` already did. A new
  user's delegation deposit (`POST /delegation`) failed with 500 when the bot had
  not yet joined the user's fresh room, which happens while the bot restarts
  (mainnet, 14 Nov 2026: 12 of about 1,024 deposits). A state call that still
  fails logs the homeserver's message.

## 0.54.0

### Minor Changes

- [#544](https://github.com/ixoworld/qiforge/pull/544) [`58efe2a`](https://github.com/ixoworld/qiforge/commit/58efe2a1d67bf1a1b5f4d85b888b57b728612eea) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Credentials plugin: Self's identity-check start limit is told kindly and truthfully. A new link refused with `429 daily_limit` now says when the person can try again as a friendly duration computed at the time of speaking ("You've used your 3 tries for now. You can try again in about 5 hours. Just message me then and I'll send you a new link."), from `resetsAt`, else `retryAfterSeconds` / `Retry-After`, else "later today", never the generic "Too many requests right now. Please try again in a minute." The answer carries `limit` (resetsAt, retryAfterSeconds, tryAgain, startsLeft 0, startsMax, windowHours) and a hint never to offer a new link before then. A failed check says the tries left ("You can try 2 more times.") or, with none left, the wait instead of "ask me for a new link"; an unstarted link whose start Self refused is not sent again. New failure `too_many_photos` (Self's `failureReason`) has its own words. The failed `identity_check_updated` reply carries the structured facts as `facts` for a plugin that words it itself; `ChannelEventResult`'s `reply` gains the optional `facts`. Exports: `failedAnswer`, `friendlyWait`, `startsLeftSentence`, `limitSentence`, `limitWait`, `startsOf`, `limitAnswer`, `limitHint`, `START_LIMIT_CODE` and their types.

## 0.53.0

### Minor Changes

- [#542](https://github.com/ixoworld/qiforge/pull/542) [`a561e69`](https://github.com/ixoworld/qiforge/commit/a561e6935b976e6e291585d2180f3fa9943b4a88) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Identity checks and channel turns on WhatsApp, from the Yo mainnet review of 13 Nov 2026.

  - `credentials_request_action` (`self.identity-check`) is state-aware: it reads the person's newest link at Self first and makes a new one only when that one ended (passed, failed, expired, stopped), is about to end, or cannot be read. While it is open it answers it instead: the same link and button again while nobody opened it (`status: "sent"`, `again: true`), "go back to the page you opened" once it was opened, or the check's progress. Both tool descriptions point "is it done?" and "how is it going?" at `credentials_action_status`, whose `ref` may now be left out for the newest link. The link is created with an optional `channel` field (`whatsapp` on a WhatsApp turn) so Self's pages can say "go back to your chat" only for chat links; a Self that does not read it ignores it.
  - A person who asks again while their check is in review is told it is still being checked, that there is nothing more to do and that a person looks at it within 48 hours, instead of the first "Thanks, your identity check is sent" notice again.
  - A channel turn whose reply came out empty (no text, no rich part) is never silent: the model is asked once more with a hidden note, and if that is empty too the person gets the oracle's short line (`channelFailureReply` told `kind: "empty_reply"`, else `CHANNEL_BUSY_REPLY`, else a default), logged as `empty_reply`.
  - Each user Durable Object gets its own LangSmith client (`resolveLangsmithTracing` takes an optional `owner`): a client shared across the isolate's objects failed with "Cannot perform I/O on behalf of a different Durable Object" and lost that turn's trace.

## 0.52.0

### Minor Changes

- [#540](https://github.com/ixoworld/qiforge/pull/540) [`2f812c9`](https://github.com/ixoworld/qiforge/commit/2f812c9a98e19a102f3137e3f18a3574d101ac5a) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Model calls that OpenAI accepts, cheaper fallbacks, a record per call, and no silence when the model fails.

  - **Tool-schema guard.** OpenAI and Azure compile every function parameter's `pattern` with Python's `re` and refuse the whole request when one does not compile (a Unicode property escape `\p{L}` from a zod `.regex(/…/u)`, a JavaScript named group, `\k<…>`, `[^]`, …). The platform model now leaves such a pattern out of the schema the model is shown (the tool still validates its arguments against its own schema), and warns once per isolate naming the tool and field. Accepted patterns are sent unchanged. The rules were measured on 79 patterns against OpenAI and Azure.
  - **Fallbacks.** The `main` role's OpenRouter fallbacks are now `google/gemini-3.1-flash-lite`, then `google/gemini-2.5-flash-lite` (was Qwen3-235B Thinking, uncached on its one provider at ~10× the cost). Per oracle: `OPENROUTER_MAIN_FALLBACKS` (comma list or `none`) and `OPENROUTER_PROVIDER_ORDER` (provider slugs for the default model, or `none`).
  - **No reasoning or raw tool output in a chat reply.** Text inside `<think>`/`<thinking>`/`<reasoning>` tags (or before an unmatched closer) is removed, and a model step whose text quotes a JSON tool result verbatim is not delivered.
  - **Per-call routing record.** One `[llm-call] {…}` line per platform model call: generation id, requested and served model, provider, fallback (model or provider), prompt / cached / cache-write / output / reasoning tokens, cost, duration, error class. After a fallback or an error, `[llm-call-attempts] {…}` lists every provider OpenRouter tried (read in the background). The record is on the reply as `response_metadata.model_call` and is handed to the new `OraclePlugin.onModelCall(call, ctx)` hook for analytics.
  - **Usage counted once.** A streamed reply's `response_metadata.usage` (tokens and cost) was exactly twice the real value; it is now the provider's own.
  - **Busy reply on channel turns.** When a channel turn fails because the model could not be reached (provider errors, key limit 402/403, timeout), the person gets one short message (`channelFailureReply` plugin hook, else `CHANNEL_BUSY_REPLY`, else an English default), at most once per chat per 10 minutes, with the cause logged.

### Patch Changes

- [#538](https://github.com/ixoworld/qiforge/pull/538) [`7859803`](https://github.com/ixoworld/qiforge/commit/785980349fd34a693a5c080b4a90d33bed09353a) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - A tapped WhatsApp button is read as the option the person chose again. The
  turn marks the person's message with the tapped-choice note
  (`channel_choice_note`), but saving the turn's first checkpoint dropped it:
  the message serializer keeps only an allowlist of `additional_kwargs` and
  writes the result back onto the live message, so every tool afterwards saw
  the note and the title as one text and rejected the answer. The note is now
  on the allowlist (broken since 0.50.0, when button taps arrived).

  `userContent` also takes the notes off in the reverse of the order the turn
  adds them: a tap that quotes the message it was on carries the quoted-reply
  note outside the choice note, and the choice note stayed in the person's
  words.

  Two other markers the runtime sets and reads after a checkpoint were dropped
  the same way and are kept now: `forwardedFrom` on a sub-agent's forwarded
  calls (since 0.41.3 the parent model saw them again from the next step on)
  and `capped` on a capped tool result (a pruned result pointed `read_result`
  at the tool call id instead of the saved result).

- [#539](https://github.com/ixoworld/qiforge/pull/539) [`fcaf7b9`](https://github.com/ixoworld/qiforge/commit/fcaf7b97a3d4188fef44855e05b06e9c4bce8213) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Matrix room turns no longer run out of Cloudflare's loop budget ("Subrequest depth limit exceeded"). A Durable Object's outgoing calls are charged to its newest incoming request, so the gateway and a user object calling each other spent about four hops per room turn until a user chatting in a room had their model, memory and gateway calls refused. Work the gateway hands to a user object (a room turn, closing the status card, a group summary) now starts from an alarm invocation of the user object, which carries the full budget; a gateway read or transaction-pinned send that is still refused is retried once from a fresh invocation, and a turn that fails on the limit logs a `[loop-limit]` warning (the gateway's failure log now includes the reason).

## 0.51.1

### Patch Changes

- [#536](https://github.com/ixoworld/qiforge/pull/536) [`2977207`](https://github.com/ixoworld/qiforge/commit/2977207ff9a5ef549332bd97920b8f0970e18e9c) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - A tool that throws inside a sub-agent no longer ends the sub-agent. Its error
  becomes the call's result (an error `ToolMessage`), so the sub-agent can try
  another source or answer from what it already has; the main agent already
  worked this way. Before, one failed fetch (an MCP tool's `isError`, e.g. a site
  that answers Firecrawl's scrape with a 403) threw the whole Firecrawl Agent away,
  its good searches included, and the parent read "Web search is unavailable".

  - New `createToolErrorResultMiddleware` (LangChain's `toolErrorMiddleware` with
    the runtime's rules), the outermost tool layer of every sub-agent dispatch,
    right after the dangling-call repair. It still lets through an aborted turn, a
    turn out of budget, and LangGraph interrupts / drains / parent commands. A
    schema rejection reads `Invalid arguments for <tool>: <reason>`, as on the
    main agent, now without the inner error's stack. All tools are covered,
    writes too: a write whose failure leaves its outcome unknown says so in its
    result and keeps its run-ledger claim, and the repetition guard refuses the
    identical failed call. Sub-agents get their inner tools' effects from the main
    agent for this.
  - Forwarded sub-agent calls keep their error status in the parent's history.
  - The tool-execution middleware logs a warning whenever a tool throws, and a
    sub-agent that fails logs one too (both were silent). Error log lines are
    capped at 300 characters, and a schema rejection is logged without its
    arguments.
  - The Firecrawl Agent's failure hint no longer says web search is unavailable;
    its prompt says how to carry on after one page fails.

## 0.51.0

### Minor Changes

- [#534](https://github.com/ixoworld/qiforge/pull/534) [`220f694`](https://github.com/ixoworld/qiforge/commit/220f69409dfbd0815962ecbcb8d14e0f13bcce58) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Rich messages on channel event turns: an event turn (a permission card answered, an identity check updated) may now carry `render`, and its run gets exactly what a message turn with `render` gets: `offer_choices`, `send_link_button`, `send_cards`, plugin rich parts through `renderOf(ctx)` / `withRichParts` (the credentials plugin's Allow and Start check buttons), the same plan parts, and taps on choices it offers. Turn results list the new `rich_events` feature so a gateway can tell this runtime from 0.50.0, which refuses `render` with an event. `choice` stays refused on an event turn.

## 0.50.0

### Minor Changes

- [#531](https://github.com/ixoworld/qiforge/pull/531) [`64db1c3`](https://github.com/ixoworld/qiforge/commit/64db1c3e857447271a4a51e7625ff196883aa638) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Rich WhatsApp messages for every oracle: `offer_choices` (reply buttons or a list menu), `send_link_button` and `send_cards` (an image card or a carousel), offered only on channel turns whose gateway sends a `render` object, with a channel-neutral text version on every other surface. Turn results list the new `rich_messages` feature; channel turns accept `render` and `choice` (a tapped option, checked against the choices offered in the session in the last 24 hours). New plan parts `choices`, `link_button` and `cards`. Plugin helpers `linkButtonPart`, `choicesPart`, `cardsPart`, `renderOf` and `withRichParts`; the credentials plugin sends its permission card and identity-check link as Allow and Start check buttons where the chat can show them. Links are parsed once and only their normalised href is sent.

## 0.49.0

### Minor Changes

- [#529](https://github.com/ixoworld/qiforge/pull/529) [`7a246d9`](https://github.com/ixoworld/qiforge/commit/7a246d95830a1d5bb5dee9150e0e059b0a2382d1) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Every LangChain package moves to its current release: `@langchain/core` 1.3.4, `langchain` 1.6.1, `@langchain/langgraph` 1.6.1, `@langchain/langgraph-checkpoint` 1.2.2, `@langchain/openai` 1.8.0 (`openai` 7.50), `@langchain/mcp-adapters` 2.0.2 (`@modelcontextprotocol/client` 2.4), `langsmith` 0.11.8, and in `@ixo/common` `@langchain/anthropic` 1.6.0, `@langchain/langgraph-checkpoint-sqlite` 1.1.0, `@langchain/textsplitters` 1.0.2.

  Workers runtime:

  - Platform models and the API-key BYO lanes use `ChatOpenAICompletions`. `ChatOpenAI` 1.5.14+ sends every `gpt-5.6` model id to the Responses API, which would have moved OpenRouter calls to `/responses`. The request body is the same as before the upgrade.
  - MCP plugins use `MCPAdapter` in legacy mode, with no SSE fallback. Tool names are unchanged. A result reaches the model once; a result that is only structured content now arrives as its JSON. Images, audio and files in a tool result arrive as one line of text naming them, because a tool message carries text only. The pnpm patch for the JSON-schema validator is gone: the MCP client picks a validator without code generation on Workers.
  - The checkpoint saver stores each pending write's task path and returns writes in task-path order (migration 004 adds one column and rewrites no rows).
  - A conversation summary gets an id of its own. Upstream now gives it the id of the first message it condenses, which would have replaced that message's row in the transcript.
  - `create_artifact` returns a failed result when the store fails twice, so the reply still ends there. A return-direct tool that throws now gives the model another call.
  - The context guard reads the loaded plugins from the graph state, so it keeps a load result while its plugin is loaded, as documented.
  - Tool cards (`tool_call` and `action_call` frames) carry the call's real arguments. Core used to hand the stream one JSON string under `input`.
  - Tracing: the runtime removes LangChain's tracing switches from `process.env` at start, so only its own redacting tracer ever runs; a restricted turn is never traced. Errors and metadata are redacted too, and model headers are no longer uploaded.
  - The BYO OpenAI lane sets its base URL, so no environment variable can redirect a user's key.
  - File attachments reach the model under their own name, not `LC_AUTOGENERATED`.
  - A read tool is not run again after an error marked as not retryable; a gateway error on an MCP write is treated as an unknown outcome; the asks plugin detects an expired token from the error's status.
  - Tool validation no longer writes the whole message list back before every model call.
  - The main agent runs each tool call of a step as its own graph task again (`createAgent` `version: 'v2'`): a call's result is checkpointed when it returns, so a durable run resumed after a reset in the middle of a step no longer re-runs the reads that had finished or reports the writes that had finished as "outcome unknown". langchain 1.5.19+ no longer copies the whole state into each task, which was why the main agent had one task for all calls.
  - A call to an Anthropic model on OpenRouter (`anthropic/…`) sends a top-level `cache_control: { type: 'ephemeral' }`, so Anthropic caches the prompt prefix for 5 minutes. Requests to every other model are unchanged; the BYO Anthropic lane sends nothing new.
  - Every call to a GPT-5.6 model on OpenRouter (`openai/gpt-5.6-luna`, `-terra`, `-sol`), on any role, asks for OpenAI, then Azure (`provider.order`, fallbacks allowed). For `gpt-5.6-luna`, the reply model used to go to the lowest-latency provider (Amazon Bedrock) and the helper roles to OpenRouter's default routing, and Bedrock often lost the prompt cache between repeated calls. Other models are routed as before: `provider.sort: 'latency'` on the reply model, OpenRouter's default routing on helper roles.
  - OpenRouter requests no longer carry a top-level `require_parameters: true`. It is not an OpenRouter request field and had no effect.
  - BYO models (ChatGPT subscription, OpenAI key): the picker offers the models the user's account has. On connect (and on `GET /byo-llm/status?refresh=true`, or when none is kept) the runtime reads the provider's own listing (`GET /v1/models`; the ChatGPT backend's `GET /models?client_version=`), keeps it per user in the object's storage and narrows the curated list to it. `status` reports `modelSource` (`account` or `catalog`) and, when the list could not be read or the provider has none, `modelSourceNote`.
  - A BYO model call is taken as a refused model only when the provider says so (`model_not_found`, `unsupported_model`, "does not exist", "is not supported" …). A bare HTTP 400 or 404, an empty body, or a 400 about another field (for example `call_id` longer than 64 characters) is an ordinary failed turn, no longer a silent switch to the platform model with a "doesn't offer this model" notice. LangChain's own "Troubleshooting URL … MODEL_NOT_FOUND" suffix on every 404 is ignored. The notice carries the provider's `status` and `code`.
  - The ChatGPT lane no longer fails a replayed thread whose stored tool call id is longer than the backend's 64 characters (for example a sub-agent's forwarded call, renamed `<parent id>_<id>`, or another provider's id). The outgoing request carries `call_` + the base64url SHA-256 of the id (48 characters, the same every time, one per distinct id, a call and its output alike); the stored message, tool marks and transcript keep the original. A request in which that would equal another call id is refused.

  `@ixo/common` moves to `openai` 7, so the workspace resolves one copy of each LangChain package.

  Tested on a devnet oracle: platform models (GPT-5.6, Anthropic), MCP tools, the sandbox and the BYO ChatGPT lane. The BYO OpenAI-key lane was not tested live (unit tests only).

### Patch Changes

- Updated dependencies [[`7a246d9`](https://github.com/ixoworld/qiforge/commit/7a246d95830a1d5bb5dee9150e0e059b0a2382d1)]:
  - @ixo/common@1.8.3

## 0.48.1

### Patch Changes

- [#527](https://github.com/ixoworld/qiforge/pull/527) [`6e1c7fb`](https://github.com/ixoworld/qiforge/commit/6e1c7fbbad9bcc42a7c836ffe9dbb83a6e26f1f8) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Channel turns no longer fail with `401` because one DID key lookup was slow on a fresh isolate. The channel route keeps the keys it fetched per isolate: fresh for 60 s; when a later lookup fails or times out, the last good keys of that DID stand in for at most 10 minutes since they were fetched (never for a DID not yet resolved in the isolate). The oracle's own DID is refreshed in the background once its keys pass 60 s, and concurrent turns share one lookup per DID. A lookup with nothing to fall back on is retried once at once when the failure can be transient (timeout, network, HTTP 5xx). Every failed lookup logs one `[channels] key lookup failed` line (role, shortened DID, source, failure kind, attempts, elapsed ms, whether stale keys were used, whether the turn was refused); a refusal whose keys all resolved logs `[channels] invocation refused` instead. Signatures are still verified against keys from the DID document, and a failed lookup with no usable keys still answers `401`.

## 0.48.0

### Minor Changes

- [#525](https://github.com/ixoworld/qiforge/pull/525) [`e27fea9`](https://github.com/ixoworld/qiforge/commit/e27fea9548b86b4b36ac942785078f8cbf144cad) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Standalone messages: a plugin tool can hand the chat reply text that must arrive as a message of its own (a dial code, a PIN), without changing the default grouping of any other reply.

  - New `withStandaloneMessages(ctx, { name, content, messages })` (package root and `plugin-api`): returns a `ToolMessage` whose `content` is what the model reads and whose `artifact` carries `messages` under `standaloneMessages` (`STANDALONE_MESSAGES_KEY`); `standaloneMessagesOf(artifact)` reads it back. 1 to `MAX_STANDALONE_MESSAGES` (4) non-blank strings of at most `MAX_STANDALONE_MESSAGE_CHARS` (1,024) characters; the helper throws a `TypeError` otherwise.
  - The Reply Plan delivers them verbatim after the whole reply, in call order, each as its own text part: the shaper never sees them and the run cap (`maxPartsPerRun`) never merges them. The same text twice in a run is delivered once; past four, the rest are joined to the fourth; a message over `bubbleMax` is split like any text. Every chat surface (IXO Channels, Matrix rooms in the chat style) delivers them alike; the Portal and other stream surfaces have no plan and do not deliver them (check `ctx.session.surface`).
  - They survive a reset (the checkpoint keeps the artifact) and a mid-turn summary (`turn_carry` carries the call, as for `send_file`). The model never receives them, so a secret stays out of its context.
  - Replies with no standalone messages are unchanged: same shaper, same profile limits, same plan. The Reply Plan wire format is unchanged, so gateways need no update.

## 0.47.2

### Patch Changes

- [#523](https://github.com/ixoworld/qiforge/pull/523) [`c74978e`](https://github.com/ixoworld/qiforge/commit/c74978e12cd68bf71b4a903c45e554e4c0d63946) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Credentials: a failed identity check now says why when Self says so. Self's optional `failure` beside `status: "failed"` is read leniently (only `"error"` or `"too_many_attempts"` count; absent, any other value or type, or any other status keep today's words, never a parse error), kept in the short-term status cache, and answered with fixed words on `credentials_action_status` and the `identity_check_updated` event: `error` -> "Sorry, something went wrong with your identity check. Please ask me for a new link to try again."; `too_many_attempts` -> "Your identity check ran out of tries. Please ask me for a new link to try again."; absent -> "Sorry, your identity check didn't pass." `IDENTITY_FAILED_WORDING` and the `LinkFailure` type are exported.

## 0.47.1

### Patch Changes

- [#521](https://github.com/ixoworld/qiforge/pull/521) [`60058e0`](https://github.com/ixoworld/qiforge/commit/60058e092965e7d75441beb5560011fe0db6c95a) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - credentials: no unasked identity proof check after a card is allowed, Self's "passed, proof being saved", and the Hub's refusal reasons.

  - `already_verified` (`credentials_request_action`) now means: the person is verified, go on with the task you were doing; a next step an event note or another plugin gave comes first; call `credentials_check` only when this oracle itself needs to read a claim from the credential for its own decision and no next step was given (it used to say "use credentials_check instead", which made the model share `age_over_18` unasked after an allowed Yo Rewards card). The `passed` link status, the `already_allowed` hint, the operating guide and the identity-check event note follow the same rule.
  - A permission or identity-check event note with another plugin's `next` / `verifiedNext` (from `rememberPermissionCard`) names it as the ONLY next step ("do exactly this next step ... and nothing before it ... do not add credentials_check or any other call it does not name"), and every agent event note says to use the tools already bound and call `load_capability` only for a missing one.
  - Self's optional `saving: true` beside `status: "in_progress"` (approved, the proof not saved yet) is read leniently, kept in the 5 s status cache beside `review`, and answered on `credentials_action_status` and the `409 link_active` refusal with "You passed your identity check. Your proof is being saved; this can take a minute. Please ask me again shortly." Events are unchanged.
  - The Hub's `reason` beside `400 unnamed_service` is read leniently and logged (`reason=<code>`); `oracle_not_linked` keeps the person's sentence and gives the operator hint that the oracle's entity must list the oracle's signing account as a linked entity with service `matrix` and relationship `admin`. `isSaving` and `hubReasonOf` are exported.

## 0.47.0

### Minor Changes

- [#519](https://github.com/ixoworld/qiforge/pull/519) [`a2206d2`](https://github.com/ixoworld/qiforge/commit/a2206d24a4841b5041e6e8ca7359b88d87d4b61c) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Credentials plugin: fixed, friendlier wording (card sentences chosen by catalogue action id, "Something changed, so I need your OK again", the identity link with a new optional `context: "next_step" | "standalone"` on `credentials_request_action`, the bridge "Thanks, that's allowed.", every link status), Self's in-review status (`review: true` beside `in_progress`) with its own words, never promising a later message, and cards that wait one hour instead of a day. New `permission_answered` event turns from the channel gateway (`features: ["delivery_notice", "permission_event"]`): `OraclePlugin.handleChannelEvent`, handled by the credentials plugin after it reads the card at the Auth Hub; other plugins record their cards with `rememberPermissionCard`. The same event turn also carries `identity_check_updated` (Self's link went into review, passed or failed; same `permission_event` capability): the credentials plugin reads the link at Self first and answers in fixed words ("Your identity check is done. You are verified." then the task goes on, with another plugin's `verifiedNext`).

## 0.46.5

### Patch Changes

- [#517](https://github.com/ixoworld/qiforge/pull/517) [`46b7b5f`](https://github.com/ixoworld/qiforge/commit/46b7b5f3d22aebb94fbc93a1ee55ac4a3fcda48c) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - credentials: the Auth Hub first, before any grant is used.

  - `credentials_request_action` (the Self identity link) and `credentials_action_status` read the person's live cards from the Auth Hub (the list, once per tool call) before they use any grant, and only the Hub's answer decides. An allowed, current item with running grants: its grants are used and the kv's copy is refreshed from them. Anything else (stopped, ended, `current: false`, still waiting): the kv's card in use and its kept grants are dropped and no service is called; the answer is "not answered yet", "once more" (the card is sent again, as in 0.46.4), "ended" or "ask for permission".
  - The kept grants are only a fallback for when the list cannot be read (the Hub down, slow, 429/5xx, an older Hub without the route, the per-person cap of 6 reads a minute): the tool then goes on from the kv as before, so a Hub outage never blocks the person, and logs `hub_unread (<reason code>)` as a warning.

## 0.46.4

### Patch Changes

- [#515](https://github.com/ixoworld/qiforge/pull/515) [`40288da`](https://github.com/ixoworld/qiforge/commit/40288daf64cb99889abd48b664f2352f8120b8b8) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - credentials: honour the Auth Hub's per-item `current` flag and export the time wording.

  - `HubPermissionsClient` parses `current: boolean` (optional) on every item of the single view and the list, and passes it through (`PermissionItemState`, `ListedPermission`, the person's cached card status). Absent (an older Hub) is unknown and read as current; `isOutdatedItem(item)` is true only for an explicit `false`.
  - An allowed item marked `current: false` is never reused: it covers nothing in the request tools, its action stops being the card in use or the one waiting, its kept grants are dropped, and the person is asked again on ONE card: "I need your OK once more for this. Please tap Allow here: <link>". `credentials_request_action` sends that card by itself; `credentials_permission_status` shows the item with `current: false` and no grants; `credentials_action_status` answers `permission_outdated`.
  - `relativeTime`, `whenItEnds`, `SelfTime` and `selfTimeSeconds` are exported from the package root so other plugins use the same words ("in 15 minutes", "in about 2 hours").

## 0.46.3

### Patch Changes

- [#513](https://github.com/ixoworld/qiforge/pull/513) [`7e04752`](https://github.com/ixoworld/qiforge/commit/7e047527928d6fb885b9196c1f245770eb768808) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - credentials: three fixes from the first real WhatsApp test. Self's ISO 8601 link times are accepted (a successful `POST /identity/v1/links` was refused as `invalid_response`), and Self's nested error code is read (`{ error: { code, message, retryable } }`; before, every Self refusal was `http_<status>`, so `link_active`, `already_verified` and `rate_limited` were never recognised). The verifier calls the global `fetch` as a plain function (workerd's "Illegal invocation" made every `credentials_check` answer `verification_unavailable`); the same pattern is fixed in the Self/Hub transport and the Topic chain reader. An end the person reads is relative to now when their time zone is unknown, as on WhatsApp ("It works once and ends in 15 minutes"), their local time when it is known, never "UTC", and left out once it has passed. Refusals that are not the person's doing (`not_available`, `verification_unavailable`, `answer_lost`, service errors) are logged with a reason code and the error class, never a message, DID or token.

## 0.46.2

### Patch Changes

- [#511](https://github.com/ixoworld/qiforge/pull/511) [`5125c34`](https://github.com/ixoworld/qiforge/commit/5125c348a696a4f892087083a30e7a257cb315d1) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - credentials: the Auth Hub is the source of truth for a person's permissions and the kv only a cache. Before a card is sent, and when the kv holds no usable card or grant, the plugin reads the person's live cards from the Hub (`GET /api/internal/permissions?bindingId=…&bindingRevision=…`, at most once per tool call and 6 times a minute per person): an allowed card that covers the request is used again (`already_allowed`, grants restored), a waiting card is handed back instead of a second one, and a grant Self refuses is refreshed once. A Hub without the list (404/405), or one that is down, leaves the behaviour as it was.

## 0.46.1

### Patch Changes

- [#509](https://github.com/ixoworld/qiforge/pull/509) [`ad7457c`](https://github.com/ixoworld/qiforge/commit/ad7457c3ed8d8f8e5e7f0f11a92967dfef56e591) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - credentials: accept the Hub's `stopping` item state and unknown states without throwing

## 0.46.0

### Minor Changes

- [#507](https://github.com/ixoworld/qiforge/pull/507) [`8883f5e`](https://github.com/ixoworld/qiforge/commit/8883f5ea7b4c66b81468702c17768506f24db08e) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - credentials plugin: one permission card for everything (`credentials_request_permissions` with 1-5 items, per-item status, any Hub catalogue entry id, identity flow needs only one card).

## 0.45.0

### Minor Changes

- [#505](https://github.com/ixoworld/qiforge/pull/505) [`e14cc77`](https://github.com/ixoworld/qiforge/commit/e14cc77a976662d71803f986f9ca843a5b476fb8) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - A bundled `credentials` plugin: credential checks and the Auth Hub's two permission cards, WhatsApp only, off unless `CREDENTIALS_ENABLED=true` and `AUTH_HUB_CHANNEL_SERVICE_KEY` are set.

  - Six tools for any credential type and fields, against the issuers the operator trusts (`CREDENTIALS_TRUSTED_ISSUERS`, default Self's IdentityLevel1 issuer of the network; the model may only narrow it), plus the Hub's catalogued actions: `credentials_request_check_permission`, `credentials_permission_status`, `credentials_check`, `credentials_request_action_permission`, `credentials_request_action` and `credentials_action_status` (`self.identity-check` links from Self).
  - `credentials_check` makes the oracle an OpenID4VP verifier with `@ixo/credentials-kit` 0.1.1: its catalog entry, a signed request at the Credentials worker, the encrypted answer at `POST /credentials/response/:token`, verified in the person's own object (the plugin's `handleOwnerCallback`, via the user object's `ownerCallback`), which stores only a verified answer, once; `pending` with the wallet link when no standing consent answers within the tool's 25 s deadline. Every result carries `message` (second person, ready to send) and `hint` (for the agent); the grants of an allowed card and a link's status are kept in the person's kv; invocations to Self and the Credentials worker carry a `body_sha256` fact; `CREDENTIALS_PURPOSES` sets why the oracle asks (never model text) and `CREDENTIALS_RATE_LIMIT` is the optional per-IP binding of the response endpoint.
  - `ctx.ucan.createInvocationFromDelegation` and `ctx.ucan.mintSelfSignedInvocation` take `facts` (put before the nonce, for services that bind a token to one request); `mintSelfSignedInvocation` takes a DID audience; `ctx.ucan.signJws` signs an OpenID4VP request object (`typ` `oauth-authz-req+jwt` only; the runtime builds the header) with the oracle's own key and `ctx.ucan.oraclePublicKey` returns its public key; there is no raw signer.
  - Owner callbacks: a plugin may define `handleOwnerCallback(call, ctx)`, run in the owner's user object (with their kv) when a public plugin route forwards a reply only that object can check, through the object's `ownerCallback`.

## 0.44.0

### Minor Changes

- [#503](https://github.com/ixoworld/qiforge/pull/503) [`6a05f6f`](https://github.com/ixoworld/qiforge/commit/6a05f6ff8536cec363b614ca035f428045b35788) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Create DAO DAO groups, give a POD a governance group, and act on group proposals from a Portal chat.

  The IXO Transaction plugin is now in `BUNDLED_WORKERS_PLUGINS`, so every oracle that uses the bundle has it. Its tools appear only in Portal chats, where the user's wallet can sign; Matrix, WhatsApp and other channel chats do not see it, and chain steps there still go through Auth Hub. Mainnet signing stays off unless `IXO_TRANSACTION_ALLOW_MAINNET=true`. An oracle that added `new IxoTransactionPlugin()` itself can drop it (listed twice, one instance is loaded: the last).

  New in that plugin: `create_dao_group` creates a DAO DAO group of its own (not tied to a POD) from the user's account, with one wallet signature. Asking the oracle to "create a DAO DAO group with members X and Y, threshold 1, 1-hour voting, no vote changes" now works: the oracle no longer has to write the contract message and its code ids itself. The user must be one of the members (a group its creator is not in is refused, since they could not propose or vote in it); up to 12 members, a threshold of 1 to the number of members, a name, an optional description, and the two voting rules (how long voting lasts, 1 hour to 30 days, default 7 days; whether votes can be changed, default yes), which the oracle asks about when the user did not say, explaining the difference. As with the proposal steps, the first call sends nothing and shows the exact group (name, every member, threshold, voting rules) and its risks, and the group is signed only once the user confirms in a later message. The same group is created once per conversation: asking for it again is refused while it is being signed, after it was created, and after the wallet's answer was lost until `chain_lookup daos` or its transaction hash shows what happened; once signed, the oracle reads the transaction back and returns the new group's address with its proposal list and intake, ready for the proposal tools. For a POD created in the same conversation, the oracle uses the POD Creator's `create_pod_group` instead, which also links the group to the POD.

  Also new in that plugin: `link_dao_group` makes an existing DAO DAO group govern a POD (or any other entity) the user can change, after the fact: a POD made earlier, elsewhere or in the Portal, or a group just made with `create_dao_group` ("make my existing POD a DAO" is the two in turn). One wallet signature sends what the Portal sends for a POD's group: the group linked as the POD's governing group, and added as a controller of its identity, which gives it full control. Before showing it and again before signing, the oracle reads the chain: the user's account must be one the POD's identity lists for authentication (the chain refuses anyone else), the address must be a DAO DAO group (not another contract, not one of its modules), and a POD another group already governs is refused (replacing a group is a separate change, made in the Portal); a POD this group already governs is refused too, and after a partial link only the missing half is sent. The preview shows the group's name, its members and how its proposals pass, and says when the user is not a member (allowed: a board need not include the POD's owner, but they then have no say in its decisions) or when the entity is not a type the Portal shows a Decisions tab for. As with the other group tools, the first call sends nothing, signing needs the risks quoted in a later message, and the same link is sent once per conversation; once signed, the oracle reads the transaction back and answers `linked` with the POD's Decisions link only when it went through. The POD Creator now points to it for a POD made earlier or an existing group.

  Also in that plugin: `create_dao_proposal`, `vote_on_dao_proposal`, `execute_dao_proposal` and `close_dao_proposal`, one wallet signature each, for a DAO DAO group such as a POD's governance group. The first call sends nothing and returns the summary and risks to show the user; the second, with the risks the user accepted and only in a later message than the first, asks the wallet. The summary names what a proposal would do with its values (for example the recipient and amount of a payment from the group), and the risks include each of those actions' risks; before a proposal is carried out, the oracle reads its actions from the chain and lists them, saying plainly when one cannot be read. Before voting, carrying out or closing, both calls read the proposal from the chain and refuse a step that cannot succeed, saying why: its status, the votes against what it needs, and when voting closes. For example, in a group that lets members change their votes a proposal stays open until voting closes even with enough yes votes, so carrying it out early is refused with when it can be carried out. When the wallet or the chain still refuses a step (for example a vote from someone who is not a member, or a proposal that has not passed), the chain's own reason now reaches the oracle with a plain explanation, instead of only "could not be started"; a chain error is no longer mistaken for the user declining.

  New in the POD Creator: after a POD is created, the oracle offers a governance group (from the design when it names one, otherwise as a question; never unasked, and with members the user gives). `create_pod_group` shows the exact group (name, every member, how many yes votes pass a proposal, how long voting lasts and whether votes can be changed) and creates it once the user confirms in a later message; the oracle asks the user for those two voting rules (default: the Portal's 7 days and vote changes allowed), explaining that with vote changes a proposal passes only when voting closes and without them as soon as enough members vote yes; `link_pod_group` then links it to the POD so the Portal's Decisions tab and the POD's rooms use it, and returns the Decisions link. Each is one wallet signature, once per POD; mainnet still needs `POD_CREATOR_ALLOW_MAINNET`.

  Reading a transaction back by its hash now refuses anything that is not a 64-character hex hash without contacting the chain.

  `chain_lookup` now shows an entity's `governingGroup`, and each proposal list in `daos` its `intake` (where new proposals are sent). A contract read of an address with no contract on it is now answered as that, not as the chain being unavailable.

  A fork with its own POD Creator `ChainGateway` must add `findPodGroup`, which reads the new group's address from its transaction.

### Patch Changes

- Updated dependencies [[`6a05f6f`](https://github.com/ixoworld/qiforge/commit/6a05f6ff8536cec363b614ca035f428045b35788)]:
  - @ixo/ixo-transaction@0.3.0
  - @ixo/common@1.8.2

## 0.43.0

### Minor Changes

- [#500](https://github.com/ixoworld/qiforge/pull/500) [`8a264d6`](https://github.com/ixoworld/qiforge/commit/8a264d63557106fda1b401248c0feecc30dc21f2) Thanks [@mykhailopronka](https://github.com/mykhailopronka)! - Action card lifetimes come from a policy table per owner kind, owned by the runtime.

  - Claim, Claim block, bid and approval cards keep their 7-day action window, and lose their values 30 days after it.
  - Question, artifact, task and owner-reference cards have no action window: their `expiresAt` is the new exported `NO_ACTION_WINDOW`, and they live with their chat, outside retention.
  - The weekly cap of 200 cards per chat counts kinds with and without an action window apart, so a chat full of charts can still prepare a claim.
  - A claim step takes many claims. A reported claim no longer closes the step: the ordinary form may submit again, and a prepare with the new `repeat` field starts another card (`/health` lists the `repeat` operation). Without `repeat`, the step returns its submitted card in its own chat and 409 `repeat_required` elsewhere. A claim sent from the ordinary form leaves no outcome in the runtime, so after it a card needs `repeat` even while that claim may still be on its way; only the person's request for another claim may set it. Bids stay one per role.
  - The Portal plugin's guidance covers every card the person sees, answers, reviews or signs.
  - Asking the person (`ask_question_card`, or `ask_user_question` where a chat has no cards) is bound on every turn that declares it, instead of waiting for the Portal capability to load; every other browser tool stays on demand.

### Patch Changes

- Updated dependencies [[`8a264d6`](https://github.com/ixoworld/qiforge/commit/8a264d63557106fda1b401248c0feecc30dc21f2)]:
  - @ixo/action-interactions@0.2.0
  - @ixo/ixo-transaction@0.2.0

## 0.42.1

### Patch Changes

- [#498](https://github.com/ixoworld/qiforge/pull/498) [`1e0203e`](https://github.com/ixoworld/qiforge/commit/1e0203eb8fda7f17bf266a0e99c1f3a39326a783) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Pick up `@ixo/ucan` 2.4.0, which refuses re-labelled UCANs. A UCAN archive's block CIDs are written by its sender and no signature covers them, so one signed invocation or delegation could be re-sent under another CID (a sha2-512 CID over the same bytes, its JWT form, a CBOR block with an empty nonce) and slip past a replay store or revocation check keyed on that CID. `validate()` and `validateDelegation()` now refuse with `INVALID_FORMAT` any archive whose UCANs do not sit under the CID derived from their signed form, and refuse JWT-form UCANs. The runtime's HTTP shell, the deposited-delegation check and the IXO Channels ingress all validate through the library, so they refuse such tokens too. These packages pinned `@ixo/ucan` 2.3.0 (directly, or through `@ixo/oracles-chain-client`); they now pin 2.4.0.

- Updated dependencies [[`1e0203e`](https://github.com/ixoworld/qiforge/commit/1e0203eb8fda7f17bf266a0e99c1f3a39326a783)]:
  - @ixo/common@1.8.1
  - @ixo/ixo-transaction@0.2.0

## 0.42.0

### Minor Changes

- [#492](https://github.com/ixoworld/qiforge/pull/492) [`95139d3`](https://github.com/ixoworld/qiforge/commit/95139d36d67a74e358d7577256094f944ce51593) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - POD Creator now creates a finished POD on chain. The bundled plugin uses a real chain gateway by default: `prepare_pod_transaction` takes the POD's name (and an optional description, at most 600 characters) from the design, checks that the user's identity is on chain and lists their account (the chain refuses the POD otherwise), reads their public key, reserves the POD's public profile on the oracle's homeserver and prepares one `MsgCreateEntity` owned by the user, with the relayer node of the network's Portal (`POD_CREATOR_RELAYER_NODE_DID` overrides it). The summary the user approves quotes the exact name and description. The profile is published only after the user approves, right before their own Portal wallet is asked to sign; if the homeserver is down the approval is kept. `confirm_pod_creation` looks the transaction up on chain for up to 20 seconds, keeping on through brief chain outages, checks that it is the batch this conversation sent and that the POD belongs to the user, and returns the new POD's DID and its Portal link (`POD_CREATOR_PORTAL_URL` overrides the default). When the POD is not on chain yet it says so and can be asked again with the same hash, in the same turn or later. A new tool, `add_pod_domain_card`, then adds the POD's public domain card as the Portal does (one more wallet signature, once per POD) and asks the domain indexer to index it. Expected refusals of every step come back as results the model can explain, not errors. In the design pipeline, a stage passed during a turn now hands over to the next stage's specialists on the very next model call (every specialist is bound once a design exists and the model is shown only the current stage's; a call to another stage's is refused with the next step). Before, the next stage's specialists were missing for the rest of the turn, and a model that called them went on telling the user they did not exist. Within one turn, a gate specialist that failed is not offered again until the user's next message, and the design cannot be restarted once a specialist ran (a model otherwise re-ran failed checks and restarted the design unasked). Each step's result says which stage and specialists come next, and a specialist of a stage already passed no longer overwrites its section. Plugins can now tell `ctx.matrix.botCredentials({ rejected })` that the homeserver refused a token and get fresh credentials. Mainnet still needs `POD_CREATOR_ALLOW_MAINNET=true`. A fork can still pass its own gateway, or `notConfiguredChainGateway` to keep creation off. A POD created here has no governance group yet (the Portal adds one through a contract message the transaction catalog does not support).

## 0.41.3

### Patch Changes

- [#488](https://github.com/ixoworld/qiforge/pull/488) [`5c6c4db`](https://github.com/ixoworld/qiforge/commit/5c6c4db488a7c2d8422cfee197a02574dae59b45) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Sub-agent results are no longer reported to the model as interrupted, and `read_result` no longer invites reading a saved result to the end.

  - A sub-agent with `forwardTools` hands back its forwarded messages before the parent call's own result (with parallel calls, also before the other calls' results). The dangling-call repair only looked at the results right after a call, so it answered every such call with "was interrupted … nothing from it was recorded. Call it again", and a model re-ran POD specialists that had already recorded their sections. The repair now moves a result that arrived later in the turn up to its call; only a call with no result anywhere in the turn is still answered as interrupted.
  - Messages a sub-agent forwards into the chat (`forwardTools`) are now marked (`forwardedFrom`) and left out of the parent's model requests: they are for the UI. Shown to the model, a forwarded call read as one of its own (a model called a specialist's `submit_section` itself) and its arguments were resent on every model call.
  - A sub-agent that ends on an empty reply now hands the parent its last tool result, labelled as such (at most 2,000 characters), instead of an empty string.
  - POD Creator specialists forward only `submit_section`: their full-section `read_blueprint` reads (often over 60 KB) no longer land in the conductor's thread to be capped and paged through.
  - The result-cap footer and `read_result`'s description now say to read only the part a task needs and never to read a result back to check that a call worked. A turn may make at most six `read_result` reads (parallel reads each count); a read is at least 2,000 characters and by default the largest chunk.

## 0.41.2

### Patch Changes

- [#480](https://github.com/ixoworld/qiforge/pull/480) [`e77aa6e`](https://github.com/ixoworld/qiforge/commit/e77aa6e7bfe47cde9006fdbe5e7b722fb81ce715) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Hub actions: the tools that prepare an Auth Hub action (`hub_action_capabilities`, `hub_action_options`, `request_hub_action`, `describe_chain_messages` and `request_chain_transaction`) are offered on channel turns only, as request-time tools. On a Portal, Matrix or other turn they could only refuse, and a model that was offered them read the bare `{status: 'unavailable'}` as an Auth Hub outage (it told a Portal user that Auth Hub was unavailable when the Hub was never called). Those turns now get `hub_action_status` alone, whose description says Hub actions are prepared only in a channel chat (such as WhatsApp) and never to call that an outage. Every refusal now carries a reason: off a channel turn, "Auth Hub was not contacted and nothing was prepared or sent; ask in the channel chat"; with Hub actions off, "not enabled for this oracle"; a status read without a valid id names the `actionId` it needs.

## 0.41.1

### Patch Changes

- [#478](https://github.com/ixoworld/qiforge/pull/478) [`70220f9`](https://github.com/ixoworld/qiforge/commit/70220f94e729eac71929ef6f7ec70d90e7f3eaf6) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - asks: the skills list now comes from `plugins/<folder>/skills/index.json` on raw.githubusercontent.com instead of GitHub's API, which answered 403 on Cloudflare's shared IPs, so new asks skills reached no oracle. Until that file is on ixo-plugins `main`, the plugin keeps its bundled skills, as before.

- [#477](https://github.com/ixoworld/qiforge/pull/477) [`eb56a2d`](https://github.com/ixoworld/qiforge/commit/eb56a2dc37d5e9eeb397c8c57a3de944f7f6edc6) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - asks: a turn never waits for asks.world's tool list. With nothing cached yet, the plugin answers at once with its own asks tools, tells the model the rest are loading, and fetches the list in the background, so the full set is there from the next message. A sign-in that ended is still noticed in that background fetch. Hosts without `background` wait for the list as before.

## 0.41.0

### Minor Changes

- [#474](https://github.com/ixoworld/qiforge/pull/474) [`88085bb`](https://github.com/ixoworld/qiforge/commit/88085bbf2043fe889b499e6415bfde7442a3f848) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - asks.world plugin (`AsksPlugin`), moved from IXO Companion without changing its behaviour, and added to `BUNDLED_WORKERS_PLUGINS`. It is off unless `ASKS_TOKEN_KEY` and `ORACLE_PUBLIC_URL` are set. `NETWORK` picks the connector (mainnet `asks.world`, testnet `test.asks.world`, devnet `dev.asks.world`); when `NETWORK` is missing or unknown, the plugin stays off and logs why. `ASKS_WHATSAPP_RETURN_URL` and `ASKS_ALLOWED_DIDS` are optional. Each person's sign-in lives in `AsksConnectionDO`, which the package now exports. An oracle that turns the plugin on binds it as `ASKS_CONNECTIONS`, adds a `new_sqlite_classes` migration and re-exports the class from its worker entry. The sign-in routes are under `/asks/oauth/*`, without auth. The client name asks shows comes from `ORACLE_NAME`. See `docs/asks.md`.

## 0.40.1

### Patch Changes

- Updated dependencies [[`86d7813`](https://github.com/ixoworld/qiforge/commit/86d7813cc08706f2f4471fc869b3ea46de6e6c1e)]:
  - @ixo/action-interactions@0.1.1
  - @ixo/ixo-transaction@0.2.0

## 0.40.0

### Minor Changes

- [#377](https://github.com/ixoworld/qiforge/pull/377) [`5d9690f`](https://github.com/ixoworld/qiforge/commit/5d9690f40aeba01cccdd30397b891ace1cf7f3e6) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Add private, revision-bound Companion action interaction drafts. `@ixo/action-interactions` is the portable wire contract and client (published as compiled JavaScript; stored records and responses parse leniently, requests strictly). The Workers runtime stores drafts per user behind `ACTION_INTERACTIONS_ENABLED`, reserves one reviewed claim operation and checks every claim dispatch without booting the user object. A manual form submission supersedes a card whose operation never reached the claim service and closes the step to new cards; a host can report `not-submitted` to release a step the executor refused before sending; an undispatched reservation can be cancelled. Drafts are indexed per session, removed with a deleted chat, and retained for 30 days after expiry (pruned on new drafts and on the housekeeping alarm). Card reads use their own rate-limit bucket. The client SDK re-exports the contract at `@ixo/oracles-client-sdk/action-interactions`.

### Patch Changes

- Updated dependencies [[`5d9690f`](https://github.com/ixoworld/qiforge/commit/5d9690f40aeba01cccdd30397b891ace1cf7f3e6)]:
  - @ixo/action-interactions@0.1.0
  - @ixo/ixo-transaction@0.2.0

## 0.39.0

### Minor Changes

- [#468](https://github.com/ixoworld/qiforge/pull/468) [`d9d488a`](https://github.com/ixoworld/qiforge/commit/d9d488acdddce680af7ce159b1744c5fbcdda3b6) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - The capability router preloads every plugin a message needs, and a preload is now a normal load on the thread. It asks one yes/no question per candidate over the message and the thread's latest turns, describes plugins by `summary` plus `whenToUse`, uses a one-second budget, and logs the top scores of every evaluated turn. The message's recent turns, as the user sees them in the transcript, now go to the Decision provider. The tool list changes once and stays until a cold turn unloads the plugin. It runs inside the build, so it is offered exactly what `load_capability` could load this turn, `always` plugins with `onDemandTools` included. A turn the provider's cache still holds asks for a higher score (`CAPABILITY_ROUTER_WARM_THRESHOLD`, default 0.8), since a wrong preload there costs a full cache miss; a cold turn asks for 0.7 (`CAPABILITY_ROUTER_COLD_THRESHOLD`). `manifest.routable: false` keeps a plugin away from the router; `memory` and `editor` set it.

- [#468](https://github.com/ixoworld/qiforge/pull/468) [`d9d488a`](https://github.com/ixoworld/qiforge/commit/d9d488acdddce680af7ce159b1744c5fbcdda3b6) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Much cheaper turns. The prompt and the first call shrink, and the prefix changes only when it has to, because any change to the tool list or the system message costs a full cache miss.

  - **Selective discovery.** Every plugin with something to load is named in a one-line catalogue (`manifest.brief`), so reaching one takes one `load_capability`. `sandbox` and all of `vfs` are on-demand now; `manifest.onDemandTools` holds tools back inside an `always` plugin, and `memory`, `skills` and `user-preferences` use it. Hosts undo any of it with `manifestOverrides`.
  - **The cold-turn rule.** Idle plugins (`CONTEXT_PLUGIN_IDLE_TURNS`), stale tool results (`CONTEXT_STALE_RESULT_TURNS`) and the operating guides in the system prompt only change on a new thread or after `CONTEXT_CACHE_COLD_MS` of quiet.
  - **Operating guides and usage.** A plugin's usage and guide reach the model at the tail of the messages, in the load result or as a note on the turn's message, and a guide enters the system prompt on the next cold turn. The thread records what its messages carry, so a summary only costs a note. The sandbox's storage rules moved from its `summary` to a guide.
  - **Cleaner memory.** The history indexer sends only the conversation: what the user said and the oracle's replies. Tool results, status lines before a tool call, extracted file text, JSON-shaped assistant text and the reply to a turn that read memory no longer become evidence.
  - **Facts first in the memory block.** Past its cap the user-context block keeps every bucket's facts before entities, topic clusters and raw episodes, instead of cutting the text after the early buckets.
  - **One copy of every MCP result.** A result sent with a structured copy of its text is sent once.
  - **Domain context.** `detail: 'compact'` by default, with `pass1.excerptChars` for the excerpts.
  - **Fixes.** `load_capability` no longer fails a whole batch on an unknown name; it refuses that name and loads the rest. `read_result` reads the newest result of a reused call id. `loadedPlugins` kept only the last value because `createAgent` ignored the reducer on `MainAgentGraphState`; the browser-tool section of the prompt changed when the portal capability loaded; `new AbortController()` at module scope stopped `wrangler dev` on workerd before 1.20260825.

  `MainAgentArgs.preloadedPlugins` is replaced by `routeCapabilities`, `MainAgentBuildResult` gains `stateUpdate` and `guideNote`, and `CapabilityRouteTurn` takes `candidates`.

- [#468](https://github.com/ixoworld/qiforge/pull/468) [`d9d488a`](https://github.com/ixoworld/qiforge/commit/d9d488acdddce680af7ce159b1744c5fbcdda3b6) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Platform model calls are capped at 16,384 output tokens, reasoning included (`LLM_MAX_OUTPUT_TOKENS`; 0 leaves it to the model). A call that loops no longer runs to the model's own limit, which for `openai/gpt-5.6-luna` is 65,536 tokens and about 8 cents. BYO lanes are not capped.

### Patch Changes

- [#468](https://github.com/ixoworld/qiforge/pull/468) [`d9d488a`](https://github.com/ixoworld/qiforge/commit/d9d488acdddce680af7ce159b1744c5fbcdda3b6) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - The Flow Builder resolves every action `list_actions` offers. `@ixo/editor`'s type-to-ability table leaves out 13 of its own registry's actions (`qi/form.submit`, the oracle deploy steps, the carbon and collection actions and others), so `validate_flow` and `create_template` refused them as unknown; the action's registry definition now answers when the table does not, in both directions.

- [#466](https://github.com/ixoworld/qiforge/pull/466) [`09bec29`](https://github.com/ixoworld/qiforge/commit/09bec29e08b3a5969f494a7702a7c88d84bf1b36) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Image blocks count a flat 3,300 tokens in every request-size estimate instead of their base64 at chars/4. One resized phone photo looked like ~128k tokens, so on a model with a smaller window the context guard could refuse a turn with a photo. Native document blocks still count by size.

- [#468](https://github.com/ixoworld/qiforge/pull/468) [`d9d488a`](https://github.com/ixoworld/qiforge/commit/d9d488acdddce680af7ce159b1744c5fbcdda3b6) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Smaller tool definitions with the same behaviour: `chain_lookup` names its kinds' arguments and a refusal lists a kind's valid keys, so a guessed key is fixed without another call; the Flow Builder, `request_hub_action`, `prepare_action` and the task tools bind their schemas without limits and repeated descriptions while their handlers keep parsing the strict ones; the oracle document, preferences, skills and `sandbox_write_blob` texts are shorter.

- Updated dependencies [[`d9d488a`](https://github.com/ixoworld/qiforge/commit/d9d488acdddce680af7ce159b1744c5fbcdda3b6), [`c038de5`](https://github.com/ixoworld/qiforge/commit/c038de5836ca44568162240087b6eea1d1d9cb18)]:
  - @ixo/common@1.8.0

## 0.38.0

### Minor Changes

- [#464](https://github.com/ixoworld/qiforge/pull/464) [`c0b81ab`](https://github.com/ixoworld/qiforge/commit/c0b81ab6a042ef1bf7b70c12077a53e1f0d3d902) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Attachment bytes are no longer stored with the conversation. A file the model reads natively stays inline, as base64, only in the turn's in-memory state; the checkpointer stores every message that carries such blocks (the person's message and the `view_attachment` re-attachment) with one placeholder text in their place, listing each attachment with its reference, in message rows, checkpoint blobs and pending writes alike. The attachment metadata is kept, so transcripts are unchanged. Before, the bytes sat in the checkpoint and were replayed on every model call until a turn completed and the retention pass rewrote turns older than the newest two; a large file could reset the user's Durable Object mid-turn, before that pass ever ran. The retention pass is removed. Human message rows stored with their bytes before this version are rewritten to the placeholder once per thread, on the thread's first load (recorded in a new `attachment_payload_sweeps` table). Tool and AI messages that carry base64 (an MCP screenshot) are still stored as they are; the saver logs every write whose serialized form still holds an inline payload.

  Images of the newest two user turns are put back into each model request at call time, from their source (Matrix media, channel links, http(s)), downscaled when the oracle binds `IMAGES`: at most 4 per request, fetched one at a time with a 15 s deadline each, none over 5 MiB, at most 10 MiB of base64 per request, never an image the request already carries or the same file twice; finished images are kept in a small per-object cache so later turns neither fetch nor transform them again; a failed fetch leaves the placeholder. When the provider refuses a request with recalled images (a 4xx that is not a context overflow, credential, billing, timeout or rate limit), the call is retried once without them and they are not recalled again in that run. Documents and older images come back through `view_attachment`. A durable run resumed mid-turn sees the placeholder for its own files and recalls its images the same way.

- [#464](https://github.com/ixoworld/qiforge/pull/464) [`c0b81ab`](https://github.com/ixoworld/qiforge/commit/c0b81ab6a042ef1bf7b70c12077a53e1f0d3d902) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Attachments now reach the model by size, the same for Portal, Matrix and channel files. A document (PDF, Office) is sent as a native file block only when the model reads files and its downloaded length is at most 20,480 bytes (20 KiB, `NATIVE_DOCUMENT_MAX_BYTES`: about 7k tokens as base64, and a few pages, since providers charge a native PDF per page); a declared size over the limit skips the native download, and a wrong or missing declared size cannot slip a large file through. A larger document always goes through the extract lane: helper-model text, a sandbox copy, and a 500-character excerpt with the sandbox path. Before, any document went natively to a file-reading model, so a 600 KB PDF became ~200k tokens on every model call and could reset the user's Durable Object. `view_attachment` follows the same rule.

  Images still go natively to a vision model. With the new optional Cloudflare Images binding (`"images": { "binding": "IMAGES" }`), an image with either side over 1568 px is downscaled to fit 1568 × 1568 px (long edge 1568 px) as a JPEG at quality 82 before the model sees it; the sandbox keeps the original. Without the binding, for a type the binding does not take (SVG, BMP, TIFF, HEIC, …), or when the binding cannot read an image's dimensions for another reason, images are sent unchanged. An image the binding reports as malformed, one over 12,000 px a side or 50 megapixels, and one over 1568 px whose transformation fails are never sent natively: the turn and `view_attachment` hand them to the helper model instead, and the image recall leaves them out. Cloudflare bills $0.50 per 1,000 unique transformations after 5,000 free a month.

- [#464](https://github.com/ixoworld/qiforge/pull/464) [`b123d44`](https://github.com/ixoworld/qiforge/commit/b123d443c29e21801f59df113b0124db75b27f68) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Files a person sends on an IXO Channels turn (a WhatsApp photo, video, audio file or document) now appear in Qi.Space: alongside the run, the user's object posts each one as an encrypted media event of the oracle in the session's thread, after the message's text and before the reply. Nothing of it is on the turn's critical path: the run names each file by its `channel:` reference as before and never waits for the homeserver or the room.

  - Each file is streamed once from the gateway's link to the homeserver with the oracle's plugin device, encrypted chunk by chunk, with no name or type on the upload, and checked against the gateway's size and SHA-256 on the way (a mismatch never completes an upload). For an image or a document of at most 20 KiB, up to 16 MiB per turn, that same read hands the turn its verified bytes, so the model lane does not download the file a second time; any other file and a file whose read did not finish within its deadlines (60 s per file, 120 s per turn) are read from the gateway by the pipeline as before. A resumed attempt posts and downloads nothing (its message and files are in the checkpoint).
  - The events are sent in the background, in message order, at background priority through a small gateway lane (the SDK's `sendEvent` sends every event as interactive), each within 300 s; their type and `msgtype` come from the file's own bytes. Only a Megolm-encrypted room gets a file, and the gateway refuses to send an attachment key into a room it does not see as encrypted. The event ids are kept with the links (`channel_attachment_links.event_id`, added at startup), and that room copy serves `view_attachment` and image recall once the gateway's 30-day link has expired.
  - A homeserver `429` on an upload skips the turn's remaining files. Any failure is logged without the link and the turn reads the file from the gateway as before.
  - Matrix media for every source (Portal, Matrix rooms, room copies) is now read from the homeserver by the user's object with the plugin device's token and decrypted there: the gateway object only answers the media event's small JSON (`eventMediaInfo`). `botCredentials({ rejected })` lets a caller that got a `401` have the gateway re-validate or re-log the plugin device once, and concurrent first callers share one login.
  - In a two-script deployment (oracle script + gateway script) this changes the RPC between them: deploy both from this release back to back, the oracle script first. Until the gateway script is on this release, a file referenced by its Matrix event cannot be read (a file referenced by `mxc://` is read as before); an older oracle script cannot read Matrix media from the new gateway at all.
  - A channel file declared over 25 MB is noted without being read: no model reads it and the sandbox archive refuses files over 25 MB, so it was downloaded only to be refused.
  - Attachment file names are cleaned of control, format and bidi characters and reduced to their last path segment before they reach the model, a log line or a room event. The ingest pipeline also drops the oracle's own messages explicitly (`own`).

## 0.37.2

### Patch Changes

- [#462](https://github.com/ixoworld/qiforge/pull/462) [`9ef81ca`](https://github.com/ixoworld/qiforge/commit/9ef81caa9439b60a7a9f63508d87957fe7ccb358) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - A user object whose owner-copy upload fails because the user has no delegation to the oracle (or one without `ixo:filesystem` on `/.oracles`) no longer retries every 10 minutes. It logs once, keeps the working copy (never evicted while it waits) and uploads as soon as a delegation arrives: `POST /delegation`, a request's delegation header, or the room-state deposit a header-less turn reads. `GET /debug/storage` shows `flushWaitsForDelegation`. Before, such users were retried indefinitely: thousands of `owner-store flush failed (N in a row)` errors each on mainnet.

## 0.37.1

### Patch Changes

- [#460](https://github.com/ixoworld/qiforge/pull/460) [`0c563ee`](https://github.com/ixoworld/qiforge/commit/0c563ee3b69e10779799ab115869a573c0644302) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Chat file safety prompt: name live-data formulas among what the gateway blocks, ask for fetched values instead, and never call a file "ready"; a delivery notice now asks for a corrected file that still gives the user what they asked for, with live data written in as values.

## 0.37.0

### Minor Changes

- [#457](https://github.com/ixoworld/qiforge/pull/457) [`290240a`](https://github.com/ixoworld/qiforge/commit/290240a43da72202891f6644f0c994588a3fb6cd) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Blocked files: the oracle learns why a chat gateway blocked a file it sent, and sends a corrected one.

  - Every channel turn result (submit and every poll, whatever the status) carries `features: ["delivery_notice"]`.
  - `ChannelTurnBody.notice` (`{ kind: "file_blocked", partId, filename, reason, detail, originalRequestId }`) is a turn the gateway sends in place of a message when it blocked a file for a content reason. It needs `sessionId` and `sessionPolicy: "continue"`, refuses `attachments` and `replyTo`, and is otherwise a turn: same admission, idempotent by `requestId`, same queue, recovery and Reply Plan. The model reads it as a note that is clearly not from the user, with the gateway's filename and detail quoted as data. The note is hidden wherever user messages are shown (Portal transcript and pages, history indexing, `topics` last lines, titles, quotes, routing, the oracle room mirror). The runtime downloads and checks no file.
  - Where a gateway delivers the file, the `send_file` description, its result and the chat surface bullet say what the gateway blocks and tell the model to say it is sending the file, never that it is attached or delivered. The Portal, scheduled tasks and Matrix rooms are unchanged.

### Patch Changes

- [#459](https://github.com/ixoworld/qiforge/pull/459) [`d89e9f6`](https://github.com/ixoworld/qiforge/commit/d89e9f68fe121214c2853e4dbaadde85e37f832c) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Keep long threads from resetting the user object's 128 MB isolate on turns with tool calls: the main agent runs a message's tool calls in one tools node instead of one full-state graph task per call, LangSmith traces keep only the newest messages of a graph or middleware run's state (a model's prompt stays whole) and upload in batches of at most 4 MiB (no run is dropped), the checkpoint saver re-keys unchanged message rows without serializing them again, and the runtime's literals are Latin-1 so a minified bundle's source is stored at one byte per character.

## 0.36.1

### Patch Changes

- [#453](https://github.com/ixoworld/qiforge/pull/453) [`b7dd124`](https://github.com/ixoworld/qiforge/commit/b7dd124e3bc4f5522713a7de4e76f3c651e8ba98) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Reverts [#449](https://github.com/ixoworld/qiforge/issues/449) (chat-channel files sent to the model as text instead of raw bytes), which went out in 0.36.0 before review. Channel attachments behave as in 0.35.1 again. The change is reopened as its own PR for review.

- [#451](https://github.com/ixoworld/qiforge/pull/451) [`93be63d`](https://github.com/ixoworld/qiforge/commit/93be63db8043fae1d7797b400e488dabe83f235c) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - `send_file` sends only the types the channel gateway delivers: PDF, Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), text, CSV, Markdown, PNG and JPEG.

  - Any other extension, the legacy `.doc`, `.xls` and `.ppt` included, fails the call before the file is signed, with an error that names the types and tells the model to convert the file or describe its contents.
  - The tool description and the chat surface bullet for `send_file` name the same types, and tell the model to build the file in the sandbox rather than send a file downloaded from the internet, unless the user asked for that exact file. The Portal and non-chat surfaces are unchanged.

## 0.36.0

### Minor Changes

- [#446](https://github.com/ixoworld/qiforge/pull/446) [`8de7258`](https://github.com/ixoworld/qiforge/commit/8de7258904ffff532c0f807de4887e7460d3f2ce) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - An oracle on a chat surface now delivers a file it made as an attachment instead of pasting a signed download link.

  - New `send_file` tool (`{ path, caption? }`), bound only on chat surfaces and only when the sandbox can sign links. It signs the stored file through the sandbox's `artifact_get_presigned_url` and returns a new Reply Plan part, `{ partId, kind: 'file', file: { url, filename, mimetype, bytes?, caption?, expiresAt? } }`, in the place of the call. It is `effect: 'read'`: a resumed run may run it again.
  - The model never receives the link: it travels in `ToolMessage.artifact`, which the checkpoint keeps and no provider is sent. A quote of the reply, the room mirror and the transcript name the file instead, and traces lose the signature of any signed storage link.
  - A file sent twice in one reply, even under another path alias, is delivered once. A link over 3,800 characters or with credentials fails the call, with an error for the model.
  - On chat surfaces `artifact_get_presigned_url` is not offered, and URL fields are removed from `artifact_get_by_path`, `artifact_list` and `artifact_get_by_cid` results before the model sees them. The Portal and every non-chat surface keep the upstream tools unchanged.
  - `capParts` never drops a file part, and several files stay in order. A file already sent survives a reset and a mid-turn summary. A chat run that fails after sending files ends as `finished`, with those files and a line saying the rest is missing; its row keeps the error.
  - A gateway that cannot read a `file` part drops the plan and sends `text`, which carries the file as a Markdown link line with its caption. Matrix rooms post the file as its name and an "Open file" link, valid until the link expires, and the prompt says so instead of promising an attachment.
  - `renderSurfaceSection` takes a third, required argument, `files`: whether `send_file` is bound this turn.
  - A turn's steps now start at the turn's real opening message, so a human message the runtime writes itself (`view_attachment`) no longer cuts earlier steps out of the Reply Plan.

- [#447](https://github.com/ixoworld/qiforge/pull/447) [`ea2c08d`](https://github.com/ixoworld/qiforge/commit/ea2c08df7417708a571f6a0bae8af07a141d0e10) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Long threads no longer reset the user object's isolate in a loop.

  - **A run is recovered at most 8 times in all** (`RUN_RECOVERY_TOTAL_ATTEMPTS`, new; counted by the row's `generation`). Progress still resets the consecutive no-progress counter, but a turn that checkpoints once and resets the isolate again is no longer resumed until its client gives up: it ends `interrupted`, and the channel gateway, the Matrix room and the Portal stream each get their failure notice.
  - **`redactSignedLinks`** walks a run's payload and serializes it only when a signed link can be in it.

- [#444](https://github.com/ixoworld/qiforge/pull/444) [`0282be6`](https://github.com/ixoworld/qiforge/commit/0282be67bb192bf929d28bf7ce5f8b7f72bc88cc) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Chat delivery is WhatsApp-first: an ordinary answer stays in the conversation instead of becoming a link, because many users read on a WhatsApp-only data plan with no browser. The surface prompt, the `create_artifact` description and the shaper now state the same policy.

  - The shaper spills a step to an artefact only when it is document-length: rendered text (blocks joined by blank lines) over `spillChars`, a list or table with more than `maxListItems` items or rows, or a code block over `maxCodeLines` lines. A small table stays in chat as one line per row, and the number of messages a step packs into no longer spills it.
  - **`maxBubbles` changed meaning.** It is no longer a spill trigger: a per-oracle `delivery.limits.<surface>.maxBubbles` override now sets how many messages the prompt asks for and the shaper groups toward (paragraphs filled left to right up to `bubbleTarget`, then up to `bubbleMax`; a code block of at least `minBubble` characters keeps its own message). An oracle that lowered it to send fewer messages before an artefact now gets fewer, fuller messages and no artefact.
  - No message, spill lead or closing is longer than `bubbleMax`: a heading or "…:" lead-in that would pass it with the next block is sent on its own, and a short fragment merges forward only when the result fits.
  - A spill keeps more in chat: its first block whole when it fits `bubbleMax` (a longer paragraph cut at a sentence; a list or table previewed), and after the link its closing list or table previewed, or its last paragraph (with the paragraph before it when both fit), whether or not it is a question.
  - A header-only table renders as its header line, an empty first cell no longer renders as `- ****`, the hard split never cuts an emoji, and sentence splitting uses a pinned `en` locale.
  - New defaults: `spillChars` 4,500 (Slack 6,000, Matrix 8,000), `maxListItems` 15, `maxCodeLines` 40, `maxPartsPerRun` 8, `maxBubbles` 3 on every surface (WhatsApp and Telegram were 4). Matrix group rooms get `maxBubbles: 2, maxPartsPerRun: 3, spillChars: 2400`. Per-oracle `delivery.limits` overrides work as before.
  - The prompt asks for two or three messages (a blank line marks where a message may break; short paragraphs are grouped), more when the answer needs them, states the list and code sizes that stay in chat, keeps comparisons and short plans in chat, and reserves `create_artifact` for a document or file the user asked for or genuinely document-length output, with the conclusions, decisions and next actions in its message.
  - `create_artifact`'s `message` now takes up to 1,000 characters (was 600) to hold those conclusions. It is delivered as its own text part before the link, never inside the link card.

### Patch Changes

- [#449](https://github.com/ixoworld/qiforge/pull/449) [`3f988c5`](https://github.com/ixoworld/qiforge/commit/3f988c5fd4b29fe770233017998bc953cb3b10ec) Thanks [@Zach-ixo](https://github.com/Zach-ixo)! - Files from a chat channel (WhatsApp) are never sent to the model as raw bytes. Photos, documents and videos go through the helper model and the turn's model gets their text, whatever it can read natively; `view_attachment` returns them as text too. A native block kept the whole file as base64 in a message that is replayed on every later turn and stored in the checkpoint: a 600 KB PDF counted as about 200,000 tokens and reset the user object's 128 MB isolate on every attempt, leaving the chat stuck until `/new`. Tools still read the file itself through `ctx.session.channel.attachments`, so claim evidence is unchanged. Portal and Matrix files are routed as before.

- [#450](https://github.com/ixoworld/qiforge/pull/450) [`8048724`](https://github.com/ixoworld/qiforge/commit/8048724b7460eb965559d39658ba91aca6eac8b3) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Long threads use far less of the user object's memory. The checkpointer gzipped and gunzipped every message row through its own `CompressionStream` / `DecompressionStream` on every checkpoint read and write, and each stream holds its zlib state outside the JS heap until it is garbage collected, so a turn on a few hundred messages held tens of MiB of zlib state (a devnet test oracle reset at about 120k tokens). Rows are now gzipped with node:zlib's one-shot `gzipSync` / `gunzipSync` (the same gzip format, so existing files read back unchanged). Measured on a deployed oracle: a turn on a 200-message thread kept 50 MiB of headroom instead of 6 MiB.

## 0.35.1

### Patch Changes

- Updated dependencies []:
  - @ixo/common@1.7.2
  - @ixo/ixo-transaction@0.2.0

## 0.35.0

### Minor Changes

- [#440](https://github.com/ixoworld/qiforge/pull/440) [`f03b2dd`](https://github.com/ixoworld/qiforge/commit/f03b2ddc9506262618cfd9d8161c64409566a057) Thanks [@Zach-ixo](https://github.com/Zach-ixo)! - Yoma plugin: `botOnlyJobs` option, strictly for testing on a production collection without affecting partners' and opportunity providers' listings or results. A host lists test collections (`{ programme, collectionId }`) to offer in chat but not on jambo.yoma.world; their programmes come after Jambo's, show only those jobs, and Jambo's hide list does not apply to them.

## 0.34.1

### Patch Changes

- [#438](https://github.com/ixoworld/qiforge/pull/438) [`b3f1152`](https://github.com/ixoworld/qiforge/commit/b3f11528cedfbfb67aae716c28fc11ebf4c44f23) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - `ixo-chain` names wait up to 6 s instead of 4 s, and a slow batch now keeps the names that were ready. Each request sends the IXO Names worker's `options.budgetMs` (5 s): the worker answers with what it has, the rest come back `partial`, and it finishes them in the background for the next call. Before, a batch that took longer than the wait got no names at all.

## 0.34.0

### Minor Changes

- [#435](https://github.com/ixoworld/qiforge/pull/435) [`4085175`](https://github.com/ixoworld/qiforge/commit/40851750dab2746d4105d4efd46857b399aa8c86) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - The `ixo-chain` tools call people and things by name, from the shared IXO Names worker.

  - **One `names` map per answer.** `get_account_balances`, `get_account_overview` and `chain_lookup` keep every raw address and DID and add `names: { [id]: { name, source, selfChosen } }` for the identifiers in the answer (`ixo1…` account and contract addresses, `did:ixo:ixo1…`, `did:ixo:wasm:ixo1…`, entity DIDs, `ixovaloper1…`, and claim collection ids as `collection:<id>`); at most 40 per answer, never the user's own. An answer with nothing named has no `names`.
  - **The model is told** (operating guide and `chain_lookup` description): call people and things by their `names` entry; give an address or DID only when asked; beside a `selfChosen` name the user did not pick, also give the short address (first 12 … last 6 characters).
  - **Bounded.** Names wait at most 4 s per call, never into the last 1 s of its 20 s budget; misses of concurrent calls are batched per isolate (10 ms window, at most 40 ids per POST, an id in flight never asked twice), answers are memoised per isolate for up to 10 min, and a 429 or 5xx pauses names requests for the worker's `Retry-After` (at most 5 min). Any failure leaves the answer without names. `names` counts toward the 12,000-character cap: rows are cut first.
  - **Survives a dead actor.** State shared across Durable Objects (name batches, shared chain, denom and overview reads, read permits) recovers by age, noticed by the next caller, and a call that joined a read which died stops at its own deadline.
  - **Config.** `IXO_NAMES_URL` (optional https origin; defaults per `NETWORK`) and `IXO_NAMES` (`on` by default, `off` disables names).

## 0.33.2

### Patch Changes

- [#433](https://github.com/ixoworld/qiforge/pull/433) [`566a90b`](https://github.com/ixoworld/qiforge/commit/566a90ba42f52191059f1a226f6321f98547f9c8) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - When Auth Hub cannot prepare a card because another card is still waiting for the owner's review (409 `sequence_reserved`), the model is told to say "You already have another card waiting for your review. Approve or decline that one first, then I can prepare this." and never to mention sequences; a sequence race (409 `sequence_mismatch`) is described by its effect instead of its code.

## 0.33.1

### Patch Changes

- [#431](https://github.com/ixoworld/qiforge/pull/431) [`b08bd20`](https://github.com/ixoworld/qiforge/commit/b08bd209eaaef77f7da0dde94ee756d1b413b6cc) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Coins and impact tokens can go to a group's own address (`@ixo/action-protocol` 0.9.1): `cosmos.bank.send` `toAddress` and `ixo.token.transfer` `recipient` accept a 32-byte contract address as well as an account, at top level and inside a group proposal's actions, and the send rule tells the model to find the group's address with `chain_lookup daos` or `dao_proposals` ("Send 2 IXO to the Auth Hub drill group."). Deploy after Auth Hub is on 0.9.1: an Auth Hub on 0.9.0 refuses such a recipient with the field named.

- [#431](https://github.com/ixoworld/qiforge/pull/431) [`b08bd20`](https://github.com/ixoworld/qiforge/commit/b08bd209eaaef77f7da0dde94ee756d1b413b6cc) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Calmer group wording from the devnet test: the `daos` and `dao_proposals` lookups tell the model to leave self-chosen group names and admin-added members out of an ordinary answer (one short note only when it matters, such as "Group names are chosen by the group itself.", and never a suggestion that the person did not join), and carrying out a proposal with no actions is described as "This just marks it as carried out; nothing else happens."

- [#431](https://github.com/ixoworld/qiforge/pull/431) [`b08bd20`](https://github.com/ixoworld/qiforge/commit/b08bd209eaaef77f7da0dde94ee756d1b413b6cc) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Only the capabilities read decides the Hub protocol version. An options or status read that Auth Hub refuses at the settled version no longer walks 7 → 6 → 5 and remembers the lower version (which sent the next prepare at version 5 on devnet when the options route refused 7 and 6): the capabilities read settles the version again, the read is retried once only if that changed it, and otherwise the read fails on its own in plain words.

## 0.33.0

### Minor Changes

- [#429](https://github.com/ixoworld/qiforge/pull/429) [`d7268c1`](https://github.com/ixoworld/qiforge/commit/d7268c16e937e50a588249cbe78453fc49e23563) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Chain transaction cards for groups (`@ixo/action-protocol` 0.9.0, Hub protocol version 7). `request_chain_transaction` can now vote on a proposal of a group (DAO DAO, single choice) the owner belongs to, carry out a passed proposal, close one that did not pass, and put a new proposal to a group: agreement only, or up to 4 things the group's own account then does (coin sends, impact tokens, staking, a network vote, claim collection changes, entity accounts and permissions), each written like that type's own message. A group step goes alone on its card. The rules tell the model never to vote or propose unasked, to name the proposal and when voting closes first, that a proposal's deposit may be lost if it fails, that carrying out may be refused while its actions would fail, and that closing does not return the deposit. A new proposal's coin sends and stakes are display amounts converted like the owner's own, never checked against the owner's balance. `chain_lookup dao_proposals` adds `allowRevoting`, `canRun` and `canClose`, and `daos` adds each group's `proposalLists` (who may propose, the deposit and its refund rule, the voting time). Group refusal codes have their own plain words.

  Deploy after Auth Hub and the channel gateways move to protocol 0.9.0. Against an Auth Hub on version 6 the runtime speaks version 6 (the 33 types keep working, the group steps are not offered), against one on version 5 it speaks version 5, and it asks for 7 again every 10 minutes.

## 0.32.0

### Minor Changes

- [#428](https://github.com/ixoworld/qiforge/pull/428) [`c7b67dd`](https://github.com/ixoworld/qiforge/commit/c7b67dd3d7d36d410271c55da34959608248abd4) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Chain transaction cards: 29 more message types (`@ixo/action-protocol` 0.8.0, Hub protocol version 6). `request_chain_transaction` can now prepare staking (stake, unstake, move stake, claim rewards), a governance vote, retiring impact tokens, claim reservations and disputes, claim collection changes and permissions, creating a collection, entity accounts, updates, permissions and creation, and identity-record links. Stake amounts are given in IXO and converted with 6 decimals (a stake counts against the listed IXO balance); the owner's own DID is filled into every message that needs it. The tool is built per turn from the types the account may use (four on a level-5 Hub, all 33 on a level-6 one), and every type's rules tell the model to describe the card in plain everyday words.

  Deploy after Auth Hub and the channel gateways move to protocol 0.8.0. Against an Auth Hub still on version 5 the runtime speaks version 5 (every Hub action keeps working; only the 0.6.0 chain types are offered) and asks for 6 again every 10 minutes. The chain transaction tool's capabilities read on a turn has a 3 s timeout, is not repeated within 30 s of a failure, and falls back to the last good answer; with none, the tool is not offered. A new `validators` chain lookup lists the validators someone can stake with, so a person can name one in words.

### Patch Changes

- [#426](https://github.com/ixoworld/qiforge/pull/426) [`5cb5776`](https://github.com/ixoworld/qiforge/commit/5cb5776e39b40007f60352a63eaa0cb72995d12b) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Yoma plugin: load `survey-core` on the first Yoma tool call instead of at Worker startup. Its module body (every SurveyJS question class registered as it runs) no longer counts against the Workers startup-time limit, which an oracle with the plugin was close to exceeding (deploy error 10021).

## 0.31.0

### Minor Changes

- [#422](https://github.com/ixoworld/qiforge/pull/422) [`cd9179f`](https://github.com/ixoworld/qiforge/commit/cd9179fedbe055c5b6fa65285dc5c8a617f09095) Thanks [@Zach-ixo](https://github.com/Zach-ixo)! - Channel turns can carry files. `POST /channels/turn` accepts an optional `attachments` list (at most 10): each a WhatsApp photo, video, document or audio file the gateway serves from its own signed link, with `filename`, `mimetype`, `size` (at most 50 MiB, the gateway's bound), `sha256` and `kind`. A filename never refuses a turn: one over 200 code points is cut, an empty one is named by its kind. `message` still carries the caption or a placeholder. The model sees the image or the extracted text, but never the link: it, the hidden notes and the stored message metadata name a file as `channel:<16 hex of its sha256>`, resolved server-side (the run's request, then the session's `channel_attachment_links` table until the link expires). Links are fetched only from the gateway host of `CHANNEL_SERVICE_DID` under `/media/<binding>/`, without redirects, and the bytes are used only when their SHA-256 matches; they go to models as bytes, never by URL. A file that cannot be fetched, does not fit the turn's 50 MB budget or is over 25 MB (archived to the sandbox only) becomes a note; the turn always runs. Channel files are archived as `<name>-<12 hex>.<ext>`. A resumed attempt does not download them again. With semantic routing on, a placeholder-only file message stays in the current conversation and a message with files is never answered with a clarifying question. Tools read the raw list as `ctx.session.channel.attachments` (for example as claim evidence).

  `@ixo/action-protocol` 0.7.0, Hub protocol level 5 on every Hub call (options still answer as level 3). **This runtime requires Auth Hub PR 86 (protocol version 5) deployed on every network first.** An older Auth Hub answers `?version=5` with `400 invalid_request`; the runtime then refuses Hub actions in plain words ("Auth Hub must be updated …") and keeps every held action and outcome (polls answer from SQLite; callbacks are refused with 409 so Auth Hub retries them). The application card `ixo.bid.submit.v1` and the claim card `ixo.claim.submit.v1` are built by the plugin that runs the claim collection through `ctx.hubActions.request`; the generic `request_hub_action` refuses them and leaves their schemas out of its prompt. Their outcomes (`authorized` → `submitted` → `succeeded` with `ixo.bid.submission.v1` / `ixo.claim.submission.v1`, or `failed` with `ixo.submission.failed.v1`; a claim may sit at `unknown` until settled) come back as outcomes. Auth Hub text given to the model (a failure `message`, a refusal `reason`) is quoted and labelled as data; a failure's technical `detail` is never given to the model (stored outcomes and the gateway relay keep receipts exactly as Auth Hub signed them, since the gateway compares whole receipts). Chain-transaction cards (`ixo.chain.tx.v1`) are unchanged.

- [#423](https://github.com/ixoworld/qiforge/pull/423) [`9240425`](https://github.com/ixoworld/qiforge/commit/92404254b2bf6cac6f6943db803ee74c82483c46) Thanks [@Zach-ixo](https://github.com/Zach-ixo)! - New opt-in `YomaPlugin` (`@ixo/oracle-runtime-workers/plugins/yoma`): Yoma's programmes and jobs as jambo.yoma.world shows them, applying and logging work through each job's own SurveyJS form one question at a time, and whether logged work was approved and paid. Two tools, `yoma_lookup` (1–6 batched requests) and `yoma_form` (one action per call), `on-demand` by default. Reads go through ixo-chain's bounded HTTP policy and never throw. Applications go out as the Auth Hub's application card `ixo.bid.submit.v1` and logged work as its one-tap claim card `ixo.claim.submit.v1` (files uploaded, answers signed, claim saved and submitted on chain as the person), each when the Hub offers it to the account (`@ixo/action-protocol` 0.7.0, Hub protocol level 5). Sending needs the person's yes in a later message than the full read-back, and what is read back, shown on the card and sent is the same: one card row per answer of the sent data, as Auth Hub checks it (hidden answers cleared, nothing cut); a card in flight (`authorized`, `submitted`, `unknown`) is never cleared or sent again; each send has its own request key; a sent claim makes room for the next one on the same job. Files need the runtime release that passes WhatsApp attachments (`ctx.session.channel.attachments`). Not in `BUNDLED_WORKERS_PLUGINS`, so `survey-core` only lands in oracles that import it. ixo-chain's HTTP helpers take a log tag and two more sources (`job-list`, `document`).

### Patch Changes

- [#425](https://github.com/ixoworld/qiforge/pull/425) [`3855929`](https://github.com/ixoworld/qiforge/commit/38559290521520e4eac3e933ddb809dcd0f06150) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Yoma: a prepared application or claim card now reaches the person on WhatsApp. `yoma_form` returns the Auth Hub `actionReference` (and, on a chat surface, the same card note as `request_hub_action`), and the Reply Plan turns a prepared `yoma_form` result into the review card, as it does for `request_hub_action` and `request_chain_transaction`. Before this, the Hub created the review but the person saw no button or link.

## 0.30.0

### Minor Changes

- [#420](https://github.com/ixoworld/qiforge/pull/420) [`91c5c49`](https://github.com/ixoworld/qiforge/commit/91c5c4998384ac12f2d2d3697a7d6c624235072a) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - The `ixo-chain` tools discover their data progressively, and know far more about an account.

  - **`chain_lookup` request shape changed.** Each request is now `{ kind, args }`: the kind's fields go inside `args` instead of sitting flat beside `kind` (`{ kind: 'claims', args: { collectionId: '8250' } }`, not `{ kind: 'claims', collectionId: '8250' }`). The tool schema names the kinds only in an enum, so it stays the same size however many kinds exist; each kind validates its own `args`, and a wrong argument refuses only that request (`invalid_input`, pointing to `describe_chain_kinds`) instead of the whole call. Results carry `source` (`chain` live, `blocksync` the index), and a failed Blocksync POST fails only the Blocksync requests.
  - **New `describe_chain_kinds { kinds? }`**: without names, the catalogue of every kind (name, source, one-line summary); with up to 8 names, each kind's arguments as JSON schema, an example request and what its result means.
  - **New `get_account_overview { address?, sections? }`**: one call for "tell me about my account". Ten sections (balances, fee grants, authz, smart account, account type, staking, liquid staking, claims, governance, DAOs), each from the existing kinds in one lookup call (one Blocksync POST, the 20 s budget): counts, the top 3 rows and `more`, the request for the rest; a failing section or part answers on its own. Parts read shared data once: the DAOs and their open proposals come from one membership read, and with balances also asked the liquid staking holdings come from the balances page. Fee grants given are left out by default (the chain scans every fee grant for them) and named in the section's `notRead`; claims are counted from `hasNextPage`, not a full `totalCount`; `notVoted` leaves out DAO proposals whose voting time is over. Only a complete answer (no failed part, no `…Unavailable` read inside one) is kept 20 s per isolate (at most 200); a call joining one in flight throws only its own turn's abort, and reads again itself after the other turn's abort or a timeout of the other call's budget.
  - **New knowledge areas** as `chain_lookup` kinds: fee grants, authz grants (bank, cw20 and cw1155 caps of the ixo claims authorizations), smart-account authenticators, account type, staking (delegations, unbonding, rewards), spendable vs locked balances, liquid staking (each PAY-like token valued as the keeper unstakes it: `valueInIxo` and a 6-decimal `rate` from the pool's net amount and supply; the chain's truncated rates only as `chainStakeRate`/`chainUnstakeRate`), network economics, governance proposals with a voter's vote (`voter`, default the user) and, in voting, `yesShare`, `vetoShare`, `turnout` and `passingNow` by the chain's tally rule, claim intents (read from the account's own key onwards) and collection membership from the chain; token history, evaluations (by `claimId`, `collectionId` or `evaluator`, with bank, cw20 and cw1155 payments and `defaultPayment` when the collection's default applies), member budgets, agent deposits (with `lockEnded`), disputes, DAOs (`addedByGroupAdmin` on cw4 group memberships, `nameIsSelfChosen` on DAO names) and DAO proposals (with `yourVote`, `notVoted`, or `voteUnknown` for proposals older than the index's vote history), and liquid-stake history from Blocksync. A partly failed read keeps what answered, marked (`rewardsUnavailable`, `stateUnavailable`, `tallyUnavailable`, `voteUnavailable`, `contractInfoUnavailable`).
  - **Bank coins read the same everywhere** outside the core kinds: `{ denom, symbol, amount, amountBaseUnits, verified, origin?, trace?, metadataUnavailable? }` with `amount` in display units (`upay` reads as PAY with 6 decimals), shown with the oracle's IBC table, so `IXO_CHAIN_IBC_DENOMS` now applies to every chain and indexed kind and the overview, not only `get_account_balances`. A row's one coin is `coin`, several are `coins`; budgets are `spendLimit`/`spent`/`resetAt` and deposits `coin`/`lockEnded` in both the chain and the indexed kinds; an empty amount says what the chain does with it (`"unlimited"`, `"any"`, `"none allowed"`, `"none"`), never `[]`. The core kinds still give `{ denom, amountBaseUnits }`; cw20 and cw1155 amounts stay base or whole units.
  - In one call, Blocksync kinds share one GraphQL document, all inside the existing 20 s budget and 12,000-character answer cap (at most 20 distinct denom lookups per request). Every read attempt of a user — chain REST, denom lookups and Blocksync POSTs, across all of that user's calls, `get_account_balances` included — takes one of 5 per-user permits per isolate. Transport: 429, 502, 503, 504 and network errors mark an upstream unhealthy for 10 s; a `Retry-After` over 5 s is not waited for (`rate_limited`, with the wait); no attempt starts with under 1 s of budget, and running out says the tool's time budget ran out; a 400 counts as "none" only for a gRPC code 3 or 5; Blocksync database-pool errors are transient; account arguments verify the bech32 checksum; logs carry error classes, never messages. Fee and authz grants are read without `count_total` and kept 30 s; governance lists and tallies are kept 60 s.
  - `get_account_balances` answers as before. The operating guide now opens with "Start with `get_account_overview` for broad account questions; for one fact use `get_account_balances` or `chain_lookup`", the read-only rule again says the Hub applies the account's limits, and the untrusted-text rule covers titles and labels and says the chain is public.

## 0.29.1

### Patch Changes

- [#418](https://github.com/ixoworld/qiforge/pull/418) [`b9595f6`](https://github.com/ixoworld/qiforge/commit/b9595f6a3837d3491098cb4deac92dab490511f8) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - `request_chain_transaction`: the model-facing schema now declares each message type's field names and basic types (derived from the catalogue, without descriptions, patterns or limits). In 0.29.0 each message declared only `type` with no other properties allowed, so a model provider dropped the other fields (`toAddress`, `amount`, …) and every call was refused as incomplete. Each per-type object stays open, so a field a type does not have still reaches the handler, which names it; formats and limits are still checked by the handler against the full catalogue schema. Per-request cost of the two chain tools is about 3.4 KB.

## 0.29.0

### Minor Changes

- [#416](https://github.com/ixoworld/qiforge/pull/416) [`1c94029`](https://github.com/ixoworld/qiforge/commit/1c94029e203f24c6b7e5f93bfa6e7f4a437eadbe) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Chain-transaction action cards: `request_chain_transaction` prepares one `ixo.chain.tx.v1` review in Auth Hub of 1 to 8 messages executed as one transaction (`cosmos.bank.send`, `ixo.claims.submit`, `ixo.claims.evaluate`, `ixo.token.transfer`; all succeed or none do). The model gives only the messages and an optional memo; the runtime adds the chain id, the account's network, the owner's address as signer and the owner's identity in claims messages (`agentDid` = `did:ixo:<signer>`, an evaluation's `agentAddress` = the signer: the evaluator, never the claimant), and Auth Hub sets the fee. The model cannot supply `agentDid` or `agentAddress` at all.

  Discover, then request: the new read-only `describe_chain_messages` tool (`{types}`, 1 to 8 distinct types) returns each requested type's full rules (purpose, every field with its meaning, format and limits as JSON Schema, what the runtime fills, chain caveats), the rules all types share, and `availableTypes` (the catalogue filtered by the account's `chainTx.messageTypes`; the whole catalogue when the capabilities cannot be read). `request_chain_transaction`'s description is a few sentences plus one summary line per type, and its schema is constant in size (`messages: [{type, ...}]`, `memo`), so the per-request cost no longer grows with the catalogue: about 2.4 KB for both tools against about 7.6 KB before (the per-type schema and description plus the removed send tool); a new type adds one summary line and one enum value. The catalogue is one structure (`CHAIN_TX_CATALOG`: summary, rules and a strict zod schema per type). The handler checks each message strictly against its type (20-byte `ixo1…` addresses, ids in `[A-Za-z0-9:._/-]`, proofs up to 300 characters, `%xx` DID escapes, collection ids without leading zeros, a memo without control, invisible or text-direction characters, no field a type does not have) and refuses before any Hub call, naming each field (`messages[1].toAddress: …`); on a model turn LangChain still refuses the batch shape, unknown types and the memo with zod's paths first.

  BREAKING for prompts and plugins: `request_hub_transfer` is removed, and so is the host's `ctx.hubActions.transfer`. A coin send, single or in a batch, is a `cosmos.bank.send` message of `request_chain_transaction` with a display `amount` (`"1.5"`) and an optional `denom` from `hub_action_options` `transfer.tokens` (default uixo). With at least one bank step the owner object reads the owner's options once per call, fresh (protocol version 4), refuses a token not in the list, more digits than its decimals, zero, and bank steps of one token above its listed balance together, converts with exact integer arithmetic and sends the protocol's `amountBaseUnits`; a transaction without a bank step reads no options. Auth Hub lists the tokens while `ixo.bank.send.v1` or `ixo.chain.tx.v1` is enabled for the account (Auth Hub PR 84); without a token list a bank step is refused. `request_hub_action` refuses `ixo.bank.send.v1` and `ixo.chain.tx.v1` with a pointer to `request_chain_transaction`. Auth Hub still serves the older `ixo.bank.send.v1` card for older runtimes; this runtime no longer prepares it but still reads such a card's outcome (`hub_action_status` summary line, the 0.4.1 receipt shape on channel polls). A chain-transaction review is now a Reply Plan `hub-action` card on chat surfaces like any other Hub review.

  Auth Hub's prepare refusals (`operation_not_registered` with the field it refused, `not_authorized`, `insufficient_funds`, `fee_above_ceiling`, `simulation_failed`) reach the model in plain words; refusals the model cannot fix (`kind_disabled`, `invalid_operation: signer|network|chainId`, `protocol_version_required`, `invalid_request`, 404, the runtime's own "Invalid signer") say retrying or changing the fields will not help, and a 429 says to try again later. A chain-transaction prepare has a 15 s timeout (Auth Hub answers a slow chain with 503 at about 8 s). `hub_action_capabilities` returns the Hub's `chainTx` entry; outcomes with the new receipt (`steps`) are stored and relayed to the gateway unchanged. The runtime declares protocol version 4 on every Hub call and depends on `@ixo/action-protocol` 0.6.0. `prepublishOnly` now also refuses a `file:` dependency of the package being published.

  Deploy order: Auth Hub (accepts version 4) → channel gateways on `@ixo/action-protocol` 0.6.0 → runtimes.

## 0.28.2

### Patch Changes

- [#414](https://github.com/ixoworld/qiforge/pull/414) [`15d7641`](https://github.com/ixoworld/qiforge/commit/15d76414bae6b699f0163ac80b538c1ba77ad1dc) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - An unverified IBC balance stays named by its full `ibc/…` denom: its denom trace is returned beside it as `trace: { baseDenom, claimedChain, path }`, which the tool tells the model is self-reported by the sending chain, and `origin` is set only for tokens verified by the IBC table. A light client can claim any chain id, so a trace must never make an arbitrary token read as, say, USDC from Noble.

## 0.28.1

### Patch Changes

- [#412](https://github.com/ixoworld/qiforge/pull/412) [`911e637`](https://github.com/ixoworld/qiforge/commit/911e637ee855199c42439842f85ccb74d424f732) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - IBC balances show their source token and chain (`origin`); USDC from Noble and Injective show as USDC with 6 decimals on mainnet; `IXO_CHAIN_IBC_DENOMS` adds more.

## 0.28.0

### Minor Changes

- [#410](https://github.com/ixoworld/qiforge/pull/410) [`bdb1dd8`](https://github.com/ixoworld/qiforge/commit/bdb1dd8c39cd1bc3808f067787843b73d4115314) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - User identity in the system prompt; new bundled `ixo-chain` read-only chain tools.

  - Every system prompt, and every sub-agent prompt, now names the user's DID and their IXO account address (the suffix of a `did:ixo:ixo1…` DID, or none for a `did:key:` / `did:web:` user) and says that the oracle's own DIDs are never the user's.
  - `hub_action_options` also returns `ownerAddress`, the user's IXO account address beside `ownerDid`.
  - `IxoChainPlugin` (in `BUNDLED_WORKERS_PLUGINS`, on-demand, left out with `IXO_CHAIN_TOOLS=off`) adds `get_account_balances` (live bank balances from the chain REST gateway, each denom shown through the chain's own bank metadata: `uixo` as IXO, any other denom verified only when its metadata lists its display unit) and `chain_lookup` (up to 8 claim, collection, entity, DID document, 1155 token balance and transaction reads in one Blocksync request, each answering on its own). Account fields default to the user's own address; failures come back as results with a reason and whether to retry. New optional `CHAIN_REST_URL` (defaults per `NETWORK`).

## 0.27.0

### Minor Changes

- [#394](https://github.com/ixoworld/qiforge/pull/394) [`a70f6e2`](https://github.com/ixoworld/qiforge/commit/a70f6e2e0c27e4938352d6e496fb648d804f91ce) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Channel conversations: `POST /channels/control` (stop, status, new, resume, topics, rename) with durable control receipts and cancellation reservations keyed by binding; a stop signals every named run and waits one shared grace, and a request whose run already finished still answers from it. `/resume` is bounded to the sessions the binding used at its current consent revision. Quoted WhatsApp replies reach the model as a note next to the person's words, never as their words: the note is stripped from transcripts, memory indexing and the action-proposal evidence, and says when the quoted message is from another conversation.

  Channel sessions are indexed into the memory engine once quiet (`CHANNEL_HISTORY_INDEX_DEBOUNCE_MS`, default 3 min), reading only the unindexed tail in bounded chunks with a per-session backoff; a channel turn adopts a refreshed context only when the room cache is warm and never waits for one.

  Opt-in, channel-only semantic routing (`CHANNEL_SEMANTIC_ROUTING=off|shadow|on`, default off) with binding allowlists and durable assignments; a classifier outage keeps the message in the current conversation, and an explicit `/new` or `/resume` that lands while a message is classified wins without cancelling it. Controls have their own rate-limit scope (`channel-control`).

  Controls also list and name topics: `topics` returns the binding's sessions (title, times, last user line and last reply) and is read-only for the conversation, dropping only the bookkeeping rows of deleted sessions; `rename` sets the bound session's title (the placeholder `Untitled` is refused). Titles and lines are normalised to one plain line and every length is in Unicode code points. Every control result carries `title`, and every turn response carries `sessionTitle`, so a gateway can name the session it picked or switched to.

## 0.26.0

### Minor Changes

- [#406](https://github.com/ixoworld/qiforge/pull/406) [`d045644`](https://github.com/ixoworld/qiforge/commit/d04564404dcde57848ecba0a86f05c64768baf85) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Memory plugin: `add_oracle_document`, `list_oracle_documents` and `delete_oracle_document`. An oracle can turn a chat attachment or a Library file into domain knowledge through the Memory Engine's `/knowledge/documents` routes, either grouped under one document id (a board resolution, a contract, a policy, a report) or as loose knowledge (a file of unrelated facts); the model is told to ask the person when it cannot tell and to confirm the public or private space first. New `documentTools` plugin option (default true) and `MEMORY_DOCUMENT_CHUNK_BYTES`, `MEMORY_DOCUMENT_MAX_CHUNKS`, `MEMORY_DOCUMENT_MAX_CHARS` settings; requests send `x-oracle-entity-did` (`ORACLE_ENTITY_DID`) like every other engine path. Needs a Memory Engine with the `/knowledge/documents` routes (Memory Engine 2.3.0 or later).

## 0.25.0

### Minor Changes

- [#402](https://github.com/ixoworld/qiforge/pull/402) [`e24e59d`](https://github.com/ixoworld/qiforge/commit/e24e59d2551c05e4ac247a7fe02d8718963c9148) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Hub actions on `@ixo/action-protocol` 0.5.0:

  - Any-token bank sends: the new `request_hub_transfer` tool prepares an `ixo.bank.send.v1` review from a token the owner's `hub_action_options` (`ixo.auth-options/3`, `transfer.tokens`) lists and a decimal display amount. The runtime converts to base units with the listed decimals (unverified tokens: base units), refuses a denom that is not listed, too many decimals, zero, an amount above the balance or above the per-denom capability cap, and sends no fee (Auth Hub simulates it). `request_hub_action` no longer takes bank sends. Auth Hub's `simulation_failed`, `fee_above_ceiling` and `insufficient_funds` refusals reach the model in plain words, and `hub_action_status` adds an owner-facing `summary` line for bank receipts (symbol for verified tokens, full denom and an "unverified token" marker otherwise). Channel polls keep handing the gateway the 0.4.1 bank receipt shape.
  - On a chat surface a `prepared` result of `request_hub_action` and `request_hub_transfer` carries a `note`: the user already gets the review as a card with its title and a review button, so the model does not repeat the link or the title, does not say it has not executed or signed anything, and replies with one short line or nothing.
  - Every Hub operation call (capabilities, prepare, status, options) declares protocol version 3.
  - Signed outcome callbacks: `/api/internal/actions/outcomes` verifies the Hub's `#key-0` Ed25519 signature from `${AUTH_HUB_URL}/.well-known/did.json` (cached one hour) for this oracle's request origin, and is on whenever `HUB_ACTIONS_ENABLED`, `AUTH_HUB_URL` and `AUTH_HUB_CHANNEL_SERVICE_KEY` are set. **Breaking for operators:** `AUTH_HUB_ACTION_OUTCOME_KEY` is removed; an `x-auth-hub-outcome-key` header is ignored.
  - No per-user usage caps: the Hub-action caps (2 per run, 5 per hour, 10 per day) and the action-proposal caps (8 per run, 16 open per owner) are removed. Hub actions still need a run started by an inbound channel message, and one Gmail send stays in flight per mailbox.
  - Hardening: a signed callback's cheap checks (headers, key id, ±300 s timestamp, 64-byte signature) run before any Hub read; the Hub DID document is read at most once a minute per isolate whatever the outcome, concurrent callbacks share one read, and only a document that passes the id and key checks is cached. The callback audience is the origin of `ORACLE_PUBLIC_URL` when set. A replayed, already stored outcome is acknowledged without a Hub read, and callbacks for actions prepared at protocol version 2 are confirmed against version-3 status reads. Hub `409 sequence_mismatch` / `503 transfer_unavailable` read as temporary, any other `409` as not available for the account. The Gmail connection check reads options at version 2 (no balance read). A `uixo` receipt without a stored token still reads as IXO.

## 0.24.0

### Minor Changes

- [#403](https://github.com/ixoworld/qiforge/pull/403) [`375c6ee`](https://github.com/ixoworld/qiforge/commit/375c6ee0ab17941febe1e8863daff83893020061) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Memory is keyed by the oracle's domain entity (Memory Engine 2.0.0, live on testnet and mainnet; devnet from `1.0.0-develop.10`). Every Memory Engine request (the memory plugin's MCP tools, the first-turn prefetch, the session-history upload and `GET /debug/memory-schema`) now carries `x-oracle-entity-did: <ORACLE_ENTITY_DID>`, and the prefetch batch sends `oracle_dids: [ORACLE_ENTITY_DID]` instead of the agent DID. The value is always the configured `ORACLE_ENTITY_DID`, never the core's fallback to `ORACLE_DID`, which stays for room aliases and feedback only. Without a well-formed entity the prefetch and the history indexer send nothing and each log one warning per user object (prefetch skip reason `no-entity`), and the debug route answers with an error.

  **Breaking for oracles without `ORACLE_ENTITY_DID`.** The memory plugin's `configSchema` now requires `ORACLE_ENTITY_DID` shaped `did:ixo:entity:` followed by 32 lower-case hex characters: an oracle that sets `MEMORY_MCP_URL` but no entity (or an account DID such as `did:ixo:ixo1…` in its place) fails at boot with `Plugin 'memory' env validation failed for 'ORACLE_ENTITY_DID': …`. Set it to the oracle's domain entity, and make sure that entity's on-chain document lists the oracle's agent account (`ORACLE_DID`) as a `linkedEntity` with `service: 'matrix'` and `relationship: 'admin'`; the entity-keyed Memory Engine refuses requests from an agent its entity does not list. `qiforge-cli create-entity` already writes the oracle account as a `matrix` / `admin` linked entity on the entity it creates, so a new oracle is vouched for without a manual step; an entity created another way needs that link added by one of its controllers. Oracles that do not load the memory plugin are unaffected. API changes for forks: `buildMemoryHeaders(runCtx, memoryMcpUrl, entityDid)` and `createDefaultMemoryMcpFactory(memoryMcpUrl, entityDid)` take the entity as a new required argument, and a custom `MemoryPluginOptions.mcpFactory` receives it as its second argument. `MEMORY_ENTITY_HEADER` and `ORACLE_ENTITY_DID_PATTERN` are exported.

## 0.23.0

### Minor Changes

- [#381](https://github.com/ixoworld/qiforge/pull/381) [`02f293c`](https://github.com/ixoworld/qiforge/commit/02f293cc55da175cbc50d9de9939bad007306ed2) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Add `hub_action_options` (service-tagged v2 discovery of the owner's
  connections and targets) and prepare Gmail connect, disconnect and one
  plain-text email send, plus signed-statement, Calendar, document-access-request
  and private-text operations, from verified channel turns. Derive the tool
  schema from action-protocol 0.4.1 (declaring protocol version 2 to Auth Hub;
  `ixo.auth-outcome/2` with terminal `expired` / `cancelled`) and retain the original-turn outcome and
  owner review boundaries. Only one Gmail send per mailbox is in flight at a time
  (authorized, submitted or unconfirmed), and a Gmail operation must name one of the
  owner's listed connections.

  Depend on the published `@ixo/action-protocol` 0.4.1 and
  `@ixo/topic-protocol` 1.0.0-rc.8 (Worker-safe validators) from npm in both
  consumers; no vendored archive or workspace override remains.

- [#380](https://github.com/ixoworld/qiforge/pull/380) [`b964fdc`](https://github.com/ixoworld/qiforge/commit/b964fdc6a208da4933a52715c4cc0f46df933d7b) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Add an opt-in Auth Hub action plugin for authenticated channel turns. It binds
  requests to runtime-owned channel identity, projects typed review references into
  Reply Plans, and recovers typed outcomes on the originating run.
  Channel polls answer Hub outcomes from SQLite and refresh at most one
  non-terminal action per poll with backoff; prepares are capped per run, hour
  and day and only allowed in runs a user message started.

- [#362](https://github.com/ixoworld/qiforge/pull/362) [`5bac08b`](https://github.com/ixoworld/qiforge/commit/5bac08bdf4707f36544a4b94cb02931ae9517610) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Add an opt-in durable action proposal contract and owner lifecycle for conversational token transfers. Bind Portal consent to immutable values, deliver friendly channel action links and scoped verified outcomes, and reuse one canonical Decision-subject hashing implementation across browser and Workers consumers.

  The card's id is the transaction memo (`inputs.memo`, required by the contract) and chain verification accepts no other memo, so one signed transaction confirms exactly one card; a hash is recorded for one card per owner. The owner object enforces the card policy itself (owner, signer, non-mainnet, configured chain id, 15-minute expiry) and refuses cards asked for in group rooms. Evidence checks match whole addresses, amounts with their unit and whole token ids, and ignore the turn-time note. Unconfirmed transactions are re-verified from the alarm with a doubling cooldown, receipts back off and are abandoned or quarantined instead of retrying for ever, finished cards are pruned after 90 days, and the action-card settings are validated at boot. A recorded hash the verifier proved is another transaction may be replaced; a transaction carrying the card's memo with other messages blocks the card (`lifecycle.executionBlockedAt` on the `unknown` card; revoke is the one command it still takes). The field is additive, but the lifecycle schema is strict: a consumer pinned to an earlier build rejects a blocked card, so the Portal must pin a build with this field (this branch or the published 0.2.0) before a runtime with this change serves its cards. `MsgSend` joins the shared message catalogue.

  Topic cards (`ACTION_TOPIC_PROPOSALS_ENABLED`, v2 contract): discussion drafts and claim-access grants run as step journals with one-use permits. The switch gates claims and permits, not reads. The card expiry bounds the first step only and an hour-long execution window after the claim bounds the rest; a started step with no reference is re-permitted to the same executor; a second grant for the same account while one is in flight is refused; a grant is merged into an existing authorization only under its existing expiry; authority fingerprints cover the contract head, the pinned body and room policy, not thread activity; changed authority answers 409 and an unavailable read 503 (every authority read is typed on leaving its budget; 409 bodies carry the runtime's sentences, never schema dumps); a grant reference the verifier proved is another transaction is set aside so the right hash can replace it, while a transaction carrying the card's memo with other messages blocks the card; an object whose topic store failed to open still serves transfer cards, turns and the alarm; unreadable reference rows are quarantined, never retried every second; grant reads run in parallel. Step records and permits carry the identity-only executor (`TopicExecutorIdentitySchema`); the begin-step request adds `deviceId`. `@ixo/ixo-transaction` no longer bundles the chain SDK (peer dependency). The runtime requires a `@ixo/topic-protocol` build with precompiled validators (1.0.0-rc.8 or later); `src/core/topic-protocol-runtime.test.ts` fails the suite on a build that would generate code on Workers.

### Patch Changes

- Updated dependencies [[`02f293c`](https://github.com/ixoworld/qiforge/commit/02f293cc55da175cbc50d9de9939bad007306ed2), [`16fe4e6`](https://github.com/ixoworld/qiforge/commit/16fe4e65f97d57c064e6615e18dfe4ea7527bf25), [`5bac08b`](https://github.com/ixoworld/qiforge/commit/5bac08bdf4707f36544a4b94cb02931ae9517610)]:
  - @ixo/ixo-transaction@0.2.0
  - @ixo/common@1.7.1

## 0.22.0

### Minor Changes

- [#382](https://github.com/ixoworld/qiforge/pull/382) [`5135b53`](https://github.com/ixoworld/qiforge/commit/5135b5332d48baaf85f6a2ae4e6c3cdbad269282) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - `GET /runs/active` and `activeRun` on session rows. `GET /runs/active` answers `{ runs: RunSummary[] }`: every queued, running or recovering run of the chats `GET /sessions` lists, oldest first (`startedAt`, then run id), whichever client sent the message (Portal, Matrix room, channel). It follows the session list's rules: task runs (`task:<id>` sessions) are left out, and a user with a main oracle room sees only the runs of sessions in that room (a session without a row yet is placed by its stored request's room; a Portal run without one is listed). The answer comes from the coordinator's live runs with no SQL — the boot recovers every orphaned run first, and a run leaves the live map before its row is closed, so a just-stopped run never shows as running — and reads the stored rows only after a failed recovery scan. The summaries carry no `partialText` (`runSummaryOf(record, { withPartialText: false })`); the per-session route keeps it. Each `GET /sessions` row now carries `activeRun` (the same summary: the session's running or recovering run, else its oldest queued one) when the session has an active run; the key is absent otherwise, so older clients see the rows they always did.

  A cold user object that has created no run since a boot that found none (`meta:runsMaybeActive` `false`) answers `{ runs: [] }` without booting. Polls spend their own `RATE_LIMIT` budget (key `<ORACLE_DID>|poll|<userDid>`, same binding), so a polling tab never pushes the user's messages into 429; clients should poll at most every ~4 s while something runs and the tab is visible, ~30 s otherwise, and not while the tab is hidden. A runtime without the route answers 404 `Run active not found` (from `GET /runs/:runId`).

  `POST /messages/abort` now boots the user object before stopping (a run only the store knew after a reset is recovered and stopped instead of answering `success: false` and running on) and answers once the runs it stopped have ended, at most after the 5 s supersede grace. `RunStore.listActive()` orders ties on `started_at` by run id.

- [#382](https://github.com/ixoworld/qiforge/pull/382) [`5135b53`](https://github.com/ixoworld/qiforge/commit/5135b5332d48baaf85f6a2ae4e6c3cdbad269282) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Parked frontend calls. A browser tool or AG-UI action whose session has no socket that can run it is no longer refused (`… was not sent: no browser is connected to session …` is gone): it is parked, unsent, and sent to the first socket of that session that passes CONNECT, oldest first and right after its `connected` event; from then it runs under its own deadline as before. A parked call ends as never sent when the turn aborts (`… was not sent: the turn was aborted`) or when the new park deadline passes: `FRONTEND_PARK_TIMEOUT_MS` (whole ms from 1 to 2147483647, default `300000`, bounded in practice by `TURN_TIMEOUT_MS`; validated by the base env schema, whose field is the only parser), with `<Browser tool|AG-UI action> <name> was not sent: no browser joined session <id> within <n> s. Ask the user to open this chat; do not retry on your own.` Both reject with the new `FrontendCallNotSentError` (`src/realtime/frontend-call-registry.ts`; `reason` `aborted`, `park-deadline`, `no-browser` or `table-full`, the last for a full table of 256 calls, parked ones included): a definite failure, for which `isUncertainOutcome` is false before it looks at the turn's aborted signal, so a write's claim is released even on an aborted turn. After a park deadline the session's later calls fail at once (`… no browser has joined session <id> since an earlier call waited <n> s for one. …`) until a socket of the session passes CONNECT. `FrontendCallRegistry.open()` takes `parkTimeoutMs` (the undispatched call's clock; `dispatched()` restarts it with the call's `timeoutMs`), gains `isParked()`, loses `fail()`, and removes its listener from the turn's abort signal however the call ends. The SSE mirror of a browser-tool invocation is emitted when the call is sent, not when it is parked. The Portal and AG-UI plugins no longer throw when `hasClient` is false. `FrontendCallSurface.canDispatch(sessionId, kind, toolName)` says whether a call would be sent now rather than parked; wallet signing (`wallet-signing.ts`: `sign_ixo_transaction`, `request_pod_signature`) uses it instead of `hasClient`, so with only a background executor connected it is `unavailable` at once, nothing sent, instead of parking in the user-wide write lane. `FrontendCallSurface.parkedFor(sessionId)` returns the session's oldest parked call as `{ kind, toolName, since }`, and the user object sets it as `RunSummary.waitingFor` (live, never persisted) on the running or recovering run in `GET /runs/active`, `GET /sessions/:id/run` and `activeRun` on `GET /sessions` rows. `GET /debug/realtime` marks each pending call `parked` and adds `parkedCalls`, and each socket's `executor` (with the kept `tools` count for a background one).

  Socket executor kinds. The CONNECT auth payload may carry `executor: 'background'` and `tools: string[]`: only that exact value makes a background executor, whose tools are the valid names (`DECLARED_TOOL_NAME_PATTERN`), de-duplicated, at most 24 (`MAX_BACKGROUND_EXECUTOR_TOOLS`), cut further only when the Hibernatable WebSocket attachment (where the kind and tools are stored; Workers caps it at 2,048 bytes) would exceed a 2,000-byte JSON budget (`SOCKET_ATTACHMENT_BUDGET_BYTES`), with one warning counting the dropped names; only the first 96 entries of `tools` are read, the rest counted as over the cap. The `connected` event carries `executor: 'foreground' | 'background'`, the kind the runtime accepted. `SessionSocketHub.executorFor(sessionId, kind, toolName)` replaces `executorForSession`: the most recently active foreground socket, else, for a browser tool, a background executor that declared it (never for an AG-UI action), else none (the call parks). Fan-out (`emitToSession`) skips background executors and encodes an event only when a foreground socket of the session takes it, and a session drains (history indexing) when its last foreground socket goes; `hasClient`, the socket counts and the `status` event count every authenticated socket.

  Frontend and per-session lanes for the tool scheduler. `PluginTool.surface?: 'frontend'` (also on the `tool()` helper) marks a tool that acts in the user's browser through the frontend bridge: it runs in its session's own `frontend:<sessionId>` lane, one call at a time per session, never in the user-wide read or write lanes, so a call parked while its chat has no tab holds no slot another chat needs. The Portal's browser tools and AG-UI actions declare it, reads and writes alike; every other bundled tool is server-side and keeps its lane by effect. Sub-agent dispatches run in a lane per session too (`subagent:<sessionId>`, four at a time), so a sub-agent waiting on a parked inner call holds only its own chat's slots. User-wide, writes still run one at a time and reads four at a time. `ToolScheduler.run(lane, signal, action, sessionId?)` takes the lanes `read`, `write`, `frontend` and `subagent` (the last two need the session id, keyed by `sessionLaneKey`, created on demand and dropped once idle); `snapshot()` reports `read`, `write`, `frontend` and `subagent` (the last two summed) and `sessionLanes` (only the busy ones), and `GET /debug/runs` now includes it as `tools`. `createToolExecutionMiddleware` takes `laneOf(toolName): ToolLane` and a new `effectOf(toolName)`: a write is claimed in the ledger by its effect, whatever its lane, and a frontend write's fingerprint (`operationKey(name, args, sessionId)`) names its session, so the same browser action in two chats is two actions. `RunStore.claimWrite` never takes over a `pending` claim of another run that is still active: it answers `blocked` and leaves the row, so the owner's release still deletes it. `MainAgentBuildResult.toolSurfaces` lists the browser tools, a sub-agent's inner tools included (a name two tools disagree on stays server-side).

  Parked calls across a restart, and declared browser-tool effects. `turn_tool_marks` gains a nullable `sent_at` (added to an existing table, whose marks count as sent), set by `RunStore.markSent(runId, toolCallId)` when a frontend call reaches a socket and cleared by `bumpMark`: `FrontendCallRegistry.open()` takes `onDispatched`, called once from `dispatched()` and never for a call that ends unsent, `FrontendCallParams.onDispatched` forwards it, and the Portal and AG-UI tools pass the new `RuntimeContext.markDispatched` (present when the host keeps tool marks and the call has an id). On resume, a started, unfinished mark of a frontend tool (`createToolMarksMiddleware`'s new `surfaceOf`) with no `sent_at` was parked and never sent, so it runs again whatever its effect, instead of getting the unknown-outcome result; a sent one keeps the read / write rule. `toolEffectOf` reads the camelCase forms of its read verbs (`getEntityProfileDomain`, `listRooms`) and adds `find` (`find_…`, `findEntity`). A browser tool declaration in the turn body may carry `effect: 'read' | 'write'` (any other value is ignored, the tool kept; `declaredToolEffect`), which the Portal tool takes as its effect, except the human-decision tools, which stay writes.

### Patch Changes

- Updated dependencies []:
  - @ixo/ixo-transaction@0.1.0

## 0.21.2

### Patch Changes

- [#375](https://github.com/ixoworld/qiforge/pull/375) [`f2f3bb8`](https://github.com/ixoworld/qiforge/commit/f2f3bb8063f5ff5b647ab757d8c5f5600ab31c31) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Portal questions and approval requests (`ask_user_question`, `propose_domain_creation`, `write_domain_files`, `publish_recipe_release`) are non-repeatable writes for the per-turn repetition guard, so an identical pending human decision is issued once per turn instead of up to five times. Navigation and read browser tools stay repeatable.

## 0.21.1

### Patch Changes

- [#372](https://github.com/ixoworld/qiforge/pull/372) [`05f89db`](https://github.com/ixoworld/qiforge/commit/05f89dbb5b3d48157c2f73e645628425647cfd3a) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - The first-contact prefetch line (`[user-context] first contact room=… session=… outcome=… waited=…ms`) is now printed for every first contact, including the ones that fetch nothing: a turn with no oracle room, the prefetch switched off or no `MEMORY_ENGINE_URL`, a Matrix group room, or a user whose delegation has no `ixo:memory` grant print `outcome=skipped reason=<no-room|disabled|not-booted|group-room|no-memory-grant> waited=0ms`; a `failed` or fetcher-level `skipped` outcome carries its reason the same way. The two info-level lines those cases printed before (`skipped: group room`, `skipped: the delegation grants no ixo:memory memory/*`) are replaced by it. Found on mainnet after 0.20.1, where the first turns after the deploy were users without a memory grant and showed no first-contact line at warn level. Task-run and supplied-context turns still print nothing.

## 0.21.0

### Minor Changes

- [#370](https://github.com/ixoworld/qiforge/pull/370) [`2ba3670`](https://github.com/ixoworld/qiforge/commit/2ba36708570a613284369adcbd5e16ac8d86e5dc) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - The memory plugin's default tool selection now includes `memory-engine__add_oracle_knowledge`, so the controllers and owners of any oracle can grow its shared knowledge from chat ("save this as oracle knowledge") without a per-oracle code change. The Memory Engine, not the runtime, decides who may use it: a caller whose DID is not a `controller` or `owner` of an entity linked to the oracle DID is refused on chain, and the tool needs the user's explicit confirmation of the scope (`public`: every user of the oracle reads it; `private`: its controllers and owners only). OAuth callers of the engine never get the tool. A fork that wants the previous surface passes `selectedTools` without it. The plugin manifest tells the agent when to store oracle knowledge instead of a memory about the user.

## 0.20.1

### Patch Changes

- [#368](https://github.com/ixoworld/qiforge/pull/368) [`8cd25f9`](https://github.com/ixoworld/qiforge/commit/8cd25f9e1534b63c6ed300cb66d9b75b74fde2ae) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - The user-context prefetch now logs one warn line per first contact, `[user-context] first contact room=<room> session=<session> outcome=<cached|fresh|timeout|failed|skipped|aborted> waited=<N>ms`: what the thread's first turn was given and how long it waited for it, the one line to read when logs are filtered to warn and above. It was added after a live testnet first turn: a cold engine gather took 4.8 s, filled the room's cache 1.8 s after the 3 s cap, and the user's next session got the block in 269 ms.

  A gather that is still unsettled 5 s past its request timeout is abandoned instead of being joined by every later turn of the room: the next turn logs `[user-context] gather for room=<room> unsettled after <N>ms; starting a new one` and gathers again, and a late answer from the abandoned gather does not overwrite the room's cache.

  The MCP end-to-end drill (`pnpm test:e2e:mcp`) now covers the slow-engine path: the mock's batch endpoint answers 5 s late, the first contact ends with `timeout`, the background gather fills the room's cache, and the next session's first turn is served from it.

## 0.20.0

### Minor Changes

- [#366](https://github.com/ixoworld/qiforge/pull/366) [`a4ab77b`](https://github.com/ixoworld/qiforge/commit/a4ab77b9bd283119c4899e6c5f3c35b002919626) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - The first turn of a conversation is pre-loaded with the user's memory again, as on the Node runtime. `state.userContext` was read by the prompt composer but nothing filled it, so memory was recalled only when the agent called `search_memory_engine`. The user object now sends one `POST {MEMORY_ENGINE_URL}/search-enhanced-batch` with the six slot queries (`identity`, `work`, `goals`, `interests`, `relationships`, `recent`; the Node queries, limits and filters, including the 90-day window on `recent`), authorized with a per-user UCAN invocation for `ixo:memory` / `memory/*` and the oracle room in `x-room-id`. The result is stored trimmed to what the prompt renders (entity names, labels and summaries, fact text, episode content, community names and summaries), every stored string capped at 400 characters and the whole context at 16 KB, and appears in the system prompt as before under a one-line note that it is background, not instructions. The fetch starts as soon as the room is known, so it overlaps the preferences read, attachment handling and the capability router (request admission runs before the build and is not part of the overlap), and the turn waits for it at most `USER_CONTEXT_PREFETCH_CAP_MS`, stopping at once if the turn is aborted; a gather that outlives the cap keeps running in the background and warms the cache.

  A thread's context is stable for the thread's life: it is written once, on the first turn that gets an answer, and later turns never wait for or adopt a cached or refreshed answer. They only refresh the room's cache in the background, which the user's next session benefits from. A thread that got nothing on its first turn (cap hit, failure, skip) asks again on its next turn. Results are cached per room for `USER_CONTEXT_CACHE_TTL_MS`, except an answer with no memories at all, which is cached for 30 s so a first memory shows up quickly. The room's cache entry is dropped after a successful memory write (`add_memory`, `delete_episode`, `delete_edge`, `clear`, `add_oracle_knowledge`) and after a session-history upload to the engine completes. The engine's own 15 s result cache and asynchronous cognify can still return a just-written memory late. A request that fails (HTTP error, network error, timeout, a malformed answer, or all six slots failing) is not cached as an empty result: the room is skipped for 60 s. A user without an `ixo:memory` delegation, an oracle without `MEMORY_ENGINE_URL`, supplied-context and task sessions, and Matrix group rooms (the reply goes to every member) make no request.

  A Portal turn that is still waiting 300 ms into its first contact sends a `router.update` step, `Recalling your memories…`. The client SDK does not render `router.update` frames yet, so nothing is shown until it does.

  New environment variables:

  - `USER_CONTEXT_PREFETCH`: `on` (default) or `off`. `off` makes no prefetch; the memory tools still work.
  - `USER_CONTEXT_PREFETCH_CAP_MS`: how long the first turn waits, default `3000`, 0 to 30000. `0` never waits: the gather runs in the background and the turn uses the room's cached answer if there is one.
  - `USER_CONTEXT_CACHE_TTL_MS`: how long a room's result is reused, default `300000`, 1000 to 3600000.

  Measured on devnet (engine 1.0.0-develop.8, a user space of 345 episodes plus the Companion's public knowledge, uncached, from inside the cluster): the six-query batch takes p50 439 ms and p95 550 ms (a space of 183 episodes: p50 362 ms); 648 ms p50 from outside over the public URL; a cold open after the engine evicted an idle space (120 s) takes 2.2 s. The 3 s default cap covers a warm engine with margin and a cold open narrowly; a slower one continues in the background and is served to the next session.

  `GET /debug/context?session=<id>` gains a `userContext` block (`enabled`, `room`, `cached`, `ageMs`, `inFlight`, `lastOutcome`, `lastReason`, `lastMs`, `lastSlots`, `lastAt`); `lastMs` and `lastSlots` are present only while the last outcome is `fresh`, and `lastReason` (with `failed` and `skipped`) never carries an engine response body. The runtime logs `[user-context]` lines for cache hits, the per-slot counts of each fetch, cap overruns, skips and failures; never user content. Divergences from Node are listed in `docs/node-parity.md`.

## 0.19.0

### Minor Changes

- [#360](https://github.com/ixoworld/qiforge/pull/360) [`c801480`](https://github.com/ixoworld/qiforge/commit/c801480062aaae79071825acb3213626c15f314f) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Channels ingress serves any oracle, not only the Companion. `POST /channels/turn`
  accepts any provider id matching `^[a-z][a-z0-9_-]{0,31}$` (was `whatsapp`
  only; an unknown provider uses the generic delivery profile) and
  `context.kind` of `oracle` or `companion` (was `companion` only).
  `CHANNEL_SERVICE_DID` may be a comma-separated list of channel service DIDs:
  any listed service can invoke, and a user grant must be addressed to the
  service that signs the invocation; an empty list still answers
  `503 not_configured`. Error messages no longer name the Companion (for
  example `Delegation required: the user must authorize this oracle again`,
  `The user's oracle room is not ready`); error codes are unchanged.

### Patch Changes

- Updated dependencies [[`d1cb066`](https://github.com/ixoworld/qiforge/commit/d1cb066421afd12e7451180020e1bb43485613e2)]:
  - @ixo/common@1.7.0

## 0.18.0

### Minor Changes

- [#357](https://github.com/ixoworld/qiforge/pull/357) [`cfb6589`](https://github.com/ixoworld/qiforge/commit/cfb658988405296942191532518e99e86bc3e039) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Channel turns (`POST /channels/turn`) no longer wait on Matrix: a finished run is answered at once, and the Companion room mirrors (user message, then reply) are owed by the request's receipt, sent in the background, retried from the alarm with backoff and abandoned on `M_FORBIDDEN`; the admission lock is never held across a Matrix call.
  A new request naming a deleted session drops its receipt and answers `409 session_conflict` (resend the same request ID without `sessionId`); the 900 s delegation margin applies only to new requests and run starts, never to polls, and a held delegation inside the margin re-reads the deposited room state.
  Polls of an existing run are answered by the warm object without an Auth Hub call; active binding verdicts are cached per isolate for 60 s; channel requests have their own rate-limit key (`<oracle>|channel|<did>`).
  New final refusals `409 room_unavailable` (homeserver refuses the oracle) and `403 storage_unauthorized` (VFS 401/403); receipts that never started a run and run tombstones are pruned after 7 days; the room-encryption check is cached; manifest lint logs one summary line unless `BOOT_LINT_VERBOSE=true`.

## 0.17.1

### Patch Changes

- [#355](https://github.com/ixoworld/qiforge/pull/355) [`07fc091`](https://github.com/ixoworld/qiforge/commit/07fc091f99d9d279d840b6f63e9ee9b021b9eecd) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Domain context resolved every anchor as `unavailable` / `resolution-failed` on Cloudflare: the transport asked `fetch` for `redirect: 'error'`, which workerd refuses with a TypeError before any network call. Requests are now made with `redirect: 'manual'` and a 3xx answer is refused by the transport itself (`iid-unavailable` for the Blocksync lookup, the new `document-redirect-refused` for a document read), so redirects are still never followed. A resolution failure that is not a finding code is now logged as `[domain-context] resolution of <did> failed: <message>`. The transport accepts an injected `fetch`, and a workerd test drives it through a loopback service binding so the request options reach the real runtime.

## 0.17.0

### Minor Changes

- [#348](https://github.com/ixoworld/qiforge/pull/348) [`0ca9a05`](https://github.com/ixoworld/qiforge/commit/0ca9a05a7a7e67f7bba5e7d441b933ef02f40562) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Add observe-only domain context, off by default (`createOracleWorker({ domainContext: { mode: 'observe', … } })`). A turn resolves the oracle's and the selected subject's `domain.md` from their IID `#dom` anchors on Blocksync, verifies them by CID and static validation, and appends one `<verified_domain_context>` block to the system prompt of the main agent and its sub-agents, with the `read_domain_document` and `refresh_domain_context` tools. Anchors, public bytes and parsed indexes are cached per user object; pass-1 documents load in parallel under a 3 s budget; a durable run keeps the anchors it started with on resume. Provenance goes out on `router_update` and into the user's `domain_context_runs` table (deleted with the session). Nothing grants a capability or activates a capsule. Request metadata `currentEntityDid: null` now clears the selected subject; omitting it keeps the previous one.

- [#350](https://github.com/ixoworld/qiforge/pull/350) [`00cbd28`](https://github.com/ixoworld/qiforge/commit/00cbd28d57942853f79757597ecb79ebc64b7dae) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Bound every model call by stream liveness instead of the turn deadline. A `fetch` guard on every platform (OpenRouter, Nebius) and BYO model watches the raw response bytes: no headers within `LLM_HEADERS_TIMEOUT_MS` (120 s) or no first byte within the idle budget re-sends the identical request up to `LLM_STREAM_RETRIES` times (default 1, at most 5, clamped per lane so every attempt fits `TURN_TIMEOUT_MS`: with the defaults the platform lane keeps one retry and BYO lanes get none); silence after bytes were forwarded fails the call at once. The idle budget is `LLM_STREAM_IDLE_TIMEOUT_MS` (90 s) on the platform lane, whose provider sends keep-alive comments, and `LLM_BYO_STREAM_IDLE_TIMEOUT_MS` (300 s) on BYO lanes; there is no cap on a call's total duration. A stall reaches the client as `kind: timeout` ("The model stopped responding mid-reply" / "did not start responding") and counts as an unknown outcome for write claims; LangChain no longer retries a stall the guard gave up on, and the OpenAI SDK timeout becomes a backstop behind the guard instead of its 10-minute default. Model calls now log `[llm] start` / `end` (debug) and a `still running` heartbeat every 60 s; completed tool calls log `[tool-execution] <tool> (<id>): ok in N ms` (debug). Firecrawl's `firecrawl_search` and `firecrawl_scrape` are declared `effect: 'read'`, so they are no longer scheduled, claimed and capped as writes.

- [#353](https://github.com/ixoworld/qiforge/pull/353) [`2565b32`](https://github.com/ixoworld/qiforge/commit/2565b32441055e4531371009e1318cf0cb486d39) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Every message in the chat history (`GET /messages/:id` and the paged `GET /sessions/:id/messages`) now carries `createdAt`: the ISO 8601 time the message was first saved (the saver's `additional_kwargs.timestamp`, also the listing's order key) — the turn's admission time for the user's message, the time its step was first checkpointed for a reply, unchanged by later saves. The client SDK's `IMessage` declares the optional field; the history path already passed it through.

- [#352](https://github.com/ixoworld/qiforge/pull/352) [`b51dc14`](https://github.com/ixoworld/qiforge/commit/b51dc14279ba72052cb9e1805ef25d17e91aa84f) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - A turn no longer fails on its token count. The turn budget still accounts every model call (estimate reserved, settled to reported usage) and logs `[harness] turn … usage: ~N tokens (…)` and `turn_runs.usage`, but the tokens limit is gone: `TURN_MAX_TOKENS` is removed (a deployment that still sets it is unaffected), `HarnessLimitError['limit']` is `'tools' | 'time'`, and `TurnLimits` has no `tokens`. The tool-attempt cap (`TURN_MAX_TOOL_CALLS`) and the deadline (`TURN_TIMEOUT_MS`) remain the safeguards. History is now summarized by the turn's own model: the new `summarizer` model role resolves to the same model id and lane as `main` everywhere (platform default or per-request choice on OpenRouter, the Nebius main model, the user's own model and key on a BYO turn; on OpenRouter at the helper calls' `medium` reasoning effort), while `routing` stays the helper for the capability router. Summarization fires at 60% of the main model's window whatever its size (`CONTEXT_SUMMARIZE_FRACTION` default 0.5 → 0.6; never above what the summarizer reads, which only binds below a ~34.3k window) and is no longer capped by the routing model's window; `contextBudgetFor` loses its `summarizer` argument and `ContextBudget.summaryWindowTokens`, and the `[context]` line drops `(summarizer window N)`. Context windows resolve learned → `MODEL_CONTEXT_OVERRIDES` (optional) → live OpenRouter catalogue → a new built-in table (`BUILTIN_CONTEXT_WINDOWS`: a required `contextTokens` on every `MODEL_CATALOG` entry plus the role-map, Nebius and BYO model ids; origin `builtin`) → the 100k default only for a model nobody knows.

### Patch Changes

- Updated dependencies []:
  - @ixo/ixo-transaction@0.1.0

## 0.16.0

### Minor Changes

- [#346](https://github.com/ixoworld/qiforge/pull/346) [`e0d4737`](https://github.com/ixoworld/qiforge/commit/e0d47377a9a4bd9953942e125b913c5861cb54dd) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - `POST /channels/turn` refusals now carry a machine-readable `code` next to `message` (`{ code, message }`); `delegation_required` and `room_not_ready` answer `428` instead of `409`.
  A channel turn's delegation is checked before the user object boots: it must exist and have more than 900 s left, and a boot failing with `NO_VFS_DELEGATION` also answers `428 delegation_required` instead of a retried `503`.
  Any other failure still answers `503`, now with `code: 'unavailable'`, and is logged as `[channels] turn failed unexpectedly: <name>: <message>`.

## 0.15.0

### Minor Changes

- [#329](https://github.com/ixoworld/qiforge/pull/329) [`8efad56`](https://github.com/ixoworld/qiforge/commit/8efad567fc8dfdcf996d3b16cecadf9aa231bae5) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Split agent-facing tools into an `orchestration` plane (the default) and an `admin` plane (`tool(handler, { …, plane: 'admin' })`).

  Workers runtime: an admin tool requires `admin-tool/invoke` on `ixo:qiforge:admin-tool/<pluginName>/<toolName>` (`adminToolCapability`), checked by the same matcher as `manifest.requires`: a grant on `ixo:qiforge:admin-tool/<pluginName>` covers that plugin's admin tools, `ixo:qiforge:admin-tool` all of them, `*` everything, and an expired delegation grants nothing. Admin tools the turn's delegation does not grant are hidden entirely — never bound (main agent and sub-agents, including `forwardTools`), never in the Tier-1 prompt or a manifest example, never in `load_capability`'s tool list; a plugin left with no usable tool is not listed by `list_capabilities` (not even as unavailable), is refused by `load_capability` like an unknown name, and is not offered to the capability router. The capability gate refuses a call naming a withheld tool, and `wrapPluginTool` re-checks the capability right before the handler. The delegation checked is the one the user issued to the oracle (on a Matrix turn, the stored one), so an admin grant records the user's consent for their own turns, not operator authority: a user can issue it to themselves.

  Node runtime (deprecated): admin tools require `invoke` on `ixo:qiforge:admin-tool:<toolName>`.

- [#224](https://github.com/ixoworld/qiforge/pull/224) [`6031b56`](https://github.com/ixoworld/qiforge/commit/6031b56ce57c14cd0f464019daeef997664837da) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Anonymous feedback on a completed Agent reply. The runtime adds `POST /messages/:sessionId/:messageId/feedback`: the text is screened for direct identifiers and secrets, the message is checked in the caller's own database, and one Linear issue per reply is created with keyed pseudonyms and allowlisted coarse context only — never the prompt, the reply, tool data, the DID, raw ids, the IP or the user agent, and the text is neither stored nor logged. Per-user and per-IP limits, idempotent retries and bounded Linear retries are built in. Off until `FEEDBACK_LINEAR_API_KEY` and `FEEDBACK_HMAC_SECRET` are set; the transcript routes then advertise `capabilities.anonymousMessageFeedback`. The SDK's `useChat` gains `submitMessageFeedback`, `isAnonymousMessageFeedbackSupported`, `submittingFeedbackMessageId` and `messageFeedbackError`; the control stays hidden against runtimes that do not advertise the capability, and submitting never changes or refetches the messages. Every refusal carries a machine-readable `code` and a `retryable` flag (e.g. `FEEDBACK_IN_FLIGHT`, `FEEDBACK_ALREADY_SUBMITTED`), which the SDK's `RequestError` now exposes as `code` and `retryable` for any runtime error body that has them.

- [#322](https://github.com/ixoworld/qiforge/pull/322) [`7d25033`](https://github.com/ixoworld/qiforge/commit/7d2503397f6834c9d510cfab537a842f594265ab) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Chat-native delivery for IXO Channels and Matrix rooms.

  - **Chat replies.** Chat turns get a prompt section that tells the model where it is replying. A finished chat turn becomes a Reply Plan: short messages in order, and artefact links for anything long. The plan is stored with the run, returned as `plan` on finished `/channels/turn` responses, and posted to Matrix rooms as one event per part. `TurnResult.text`, the run record and the Matrix ledger keep the model's own text; the plan is stored next to it. A finished `/channels/turn` response's `text` is the plan as one message, for older gateways. Portal turns and scheduled task runs are unchanged: a task run keeps the stream profile on every surface, so its stored result is the model's whole text.
  - **Artefacts.** A `create_artifact` tool (return-direct, chat turns only) and automatic spill of long steps. Documents are stored in the user's database and as AES-256-GCM ciphertext in R2 (`ARTIFACT_BUCKET`), with the key in the link's fragment. R2 and the viewer host never see the key; the operator does (it is stored in the user's database, the stored plans, the Matrix ledger, the checkpointed tool result that is resent to the model provider, and the channel response).
  - **Viewer.** A built-in viewer at `/a/:id`, or a shared one through `ARTIFACT_VIEWER_URL`.
  - **Links** expire after `ARTIFACT_LINK_TTL_DAYS` (30 by default, 1 to 365; `ORACLE_PUBLIC_URL`, `ARTIFACT_VIEWER_URL` and the TTL are validated at boot). The owner reads an artefact with `GET /artifacts/:id` and revokes its link with `DELETE /artifacts/:id`. Deleting a session deletes its artefacts. Both keep working while the bucket is bound, also after `ORACLE_PUBLIC_URL` is removed. Revoking a channel binding does not revoke the links already sent through it.
  - **Matrix rooms** keep one plain message per reply, exactly as before, unless `MATRIX_CHAT_DELIVERY=true` (or `OracleConfig.delivery.matrixChat: true`) turns the chat style on. With it on, raw HTML from the model is escaped in `formatted_body`.
  - **Shaping**: raw HTML is reduced to text only where the Markdown lexer found HTML (never inside code, and `Promise<string>` stays); reference links are written inline; a short line with a tool call is dropped as narration only when the reply goes on after it; a part of only zero-width characters is not sent; a resumed run's leftover text lands after the last kept step, and a resumed run with no new step still delivers it.
  - `RuntimeContext.session.surface` tells plugins where a turn is replying.

- [#321](https://github.com/ixoworld/qiforge/pull/321) [`f3e0da2`](https://github.com/ixoworld/qiforge/commit/f3e0da21f2608a837224479c3eb19a8ca7582315) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Add Decision provider routing, applicability gating, judgment provenance and Final Decision Subject binding to the shared Decision module, and wire them into the Workers runtime.

  `@ixo/common/ai/decisions` adds `DecisionProviderRegistry` and `DecisionProviderRouter` (deterministic selection: caller `providerId`, exact per-Decision route, configured default, sole provider; an unresolvable multi-provider configuration is refused with `AmbiguousDecisionProviderError` instead of picking by registration order; no fallback or retry). `DecisionRuntime` accepts a router or a single adapter, refuses a request whose `applicability` declares it inapplicable or evidence-incomplete with `DecisionNotApplicableError` before any provider is called, and records `providerId`, `providerSelection`, `applicability` and a `judgment` block (method, optional calibration, `questionSetVersion`) on every evaluation. Adapter `provenance` is validated like the answers. A bare adapter is registered as the default provider `HOST_DECISION_PROVIDER_ID` (`host`), the same id the Workers runtime gives `decisionAdapter`. The Cloudflare-hosted Jev adapters declare `provider-native` / `typesafe-system-one` with no calibration claim when running the default `typesafe/jev` model, plain `provider-native` for any other model, in a fresh object per result. New: `canonicalizeFinalDecisionSubject` (`ixo-json-v1`; single read of the input, cycles and non-plain values rejected), SHA-256 `digestFinalDecisionSubject`, `createDecisionAuthorityReceipt`, `assertFinalDecisionSubjectUnchanged`, `createDecisionExecutionReceipt` (returns `{ receipt, subject }`, where `subject` is the deeply frozen value decoded from the hashed bytes; the side effect must run from it) and `StaleDecisionSubjectError` (asynchronous, on Web Crypto), and the `measureDecisionQuestionIsolation` conformance probe. The new `DecisionEvaluation` fields are optional in the type so existing hand-built evaluations still compile.

  `createOracleWorker` takes `decisionProviders` and `decisionProviderPolicy`. The `DECISION_PROVIDER` provider is registered under that id beside host providers and is the default unless the policy names another. A policy naming an unknown provider, a duplicate id, or `decisionProviders` together with `decisionAdapter` fails the boot; `decisionAdapter` alone is registered as provider `host`. The capability router treats an ambiguous configuration like a missing provider (preloads nothing, warns once) and names the error in its warning.

- [#316](https://github.com/ixoworld/qiforge/pull/316) [`1784717`](https://github.com/ixoworld/qiforge/commit/178471743ffb29423b4acd4b6ee58dc9881ffcc2) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Frontend bridge version 2: browser tools and AG-UI actions are scoped to one invocation, one socket and one result, and a missing answer is reported as an unknown outcome instead of a failure.

  - **Workers runtime.** Each call gets its own invocation id (`<caller id>:<uuid>`) and goes to one authenticated socket of its session, not to every tab: the tab with the latest client event, else the one that connected last. Only that socket's answer settles it: results from another tab, a reconnected tab, another session, or with a different `sessionId` are rejected. Duplicate and late results are rejected against a bounded record of finished calls (1,024 entries, 30 minutes). Pending calls are never evicted; past 256 in flight a new call is refused.
  - **Unknown outcomes.** When the deadline passes, or the executing socket goes, the call resolves with `{ success: false, code: 'FRONTEND_OUTCOME_UNKNOWN', outcome: 'unknown', invocationId, message }` and is never sent again. A call no socket can take fails at once. `mutate_topic` waits 120 s.
  - **Write claims.** An unknown outcome keeps the write claim, so an identical write in the same run is not repeated unverified.
  - **Abort.** The turn's abort signal reaches frontend calls (`FrontendCallParams.signal`): aborted before the call is sent, it is rejected as not sent; after, it resolves unknown at once.
  - **SSE.** An AG-UI action with an unknown outcome ends on the SSE stream as `action_call` `done` (not `error`). The AG-UI invocation frame is no longer copied to the SSE stream, so the stream shows no second card that spins forever.
  - **No socket relay.** The SSE stream's `action_call` frames and one-way `browser_tool_call` / `action_call` emits are no longer relayed to sockets.
  - **Ownership check.** A socket whose session ownership lookup fails is refused.
  - **Tool name collisions.** A request-time tool that shadows another tool of the turn is dropped for that turn with one warning, and duplicate names in `tools[]` / `agActions[]` keep their first descriptor.
  - **Logs.** The `ixo.action.log` room event records identifiers and status only, never arguments or result bodies.
  - **`GET /health`.** It now advertises `frontendTools: { protocolVersion: 2, execution: 'single-socket', timeoutOutcome: 'unknown' }`. See `docs/frontend-bridge.md`.
  - **`@ixo/common`.** The new `@ixo/common/ai/frontend-bridge` export holds the wire contract (`FRONTEND_BRIDGE`, `frontendOutcomeUnknown`, `frontendInvocationId`, `reportsUnknownOutcome`, `summarizeFrontendResult`). `callFrontendTool` uses it for the same behaviour: a unique invocation id, a listener attached before dispatch, results matched on session and invocation, and an unknown outcome on timeout. `callBrowserTool` / `callAgAction` accept `onInvocation`, and the parser tools' action logs drop raw arguments and results.
  - **`@ixo/oracles-client-sdk`.** `useWebSocketEvents` runs `browser_tool_call` / `action_call` only for its current session and connection, and runs AG-UI calls only while their status is `isRunning`. Browser tools registered after the socket connected are now honoured.

- [#212](https://github.com/ixoworld/qiforge/pull/212) [`a79a670`](https://github.com/ixoworld/qiforge/commit/a79a6700f037f5591ae82f104365d8a22ea6152e) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - Add `IxoTransactionPlugin`: the agent prepares and strictly validates IXO chain transactions, and the user signs them in their Portal wallet. The oracle never signs, broadcasts or holds a key.

  - **Workers runtime.** The plugin ships with the runtime and is exported, but is opt-in: add `new IxoTransactionPlugin()` to the oracle's plugins (it is not in `BUNDLED_WORKERS_PLUGINS`). It is on-demand. Four tools: `list_ixo_transaction_routes`, `classify_ixo_transaction_intent`, `validate_ixo_transaction_draft` (reads) and `sign_ixo_transaction` (a write), which sends the hidden `sign_transaction` AG-UI action over the realtime channel (`ctx.frontend.callAgAction`) and returns `signed`, `failed` (included in a block with a non-zero code; hash and code kept), `rejected`, `error`, `timeout` (outcome unknown, so the write claim stays and the same request is not sent again), `validation_error` or `unavailable`. Every request names its chain id. Risks must be accepted word for word.
  - **Configuration.** `IXO_TRANSACTION_ALLOW_MAINNET` (`'false'` by default: mainnet drafts are refused; when `'true'`, a mainnet draft must cite the receipt the plugin recorded when the same message was signed on testnet by the same user, within 24 hours; there is no override), `IXO_TRANSACTION_CHAIN_ID_DEVNET` / `_TESTNET` / `_MAINNET` (`devnet-1`, `pandora-8`, `ixo-5`) and `IXO_TRANSACTION_SIGN_TIMEOUT_MS` (120 000 by default, at most 300 000). See `docs/ixo-transaction.md`.
  - **`@ixo/ixo-transaction`** (new package). The root export is runtime-neutral (`zod` only): the message catalog for entity, iid, claims, token and smart-account, checked against `@ixo/impactxclient-sdk@3.0.0`; intent routing from slash commands, Msg names, typeUrls and natural language; strict validation with the risk and mainnet gates; the `sign_transaction` action contract. Every nested message has a strict schema; entity-account grants take only allowlisted authorizations (generic, bank send) as structured JSON. `@ixo/ixo-transaction/react` has `useIxoTransactionSigningAction({ chainId })` for the Portal: it registers the hidden action, re-validates the message against the catalog, refuses a request for another chain than the wallet's, decodes proto-JSON with the SDK's `fromJSON` (encoding the authorization into its `Any`) and returns a JSON-safe result, reporting an included-but-failed transaction with its hash and code.

- [#210](https://github.com/ixoworld/qiforge/pull/210) [`533e6db`](https://github.com/ixoworld/qiforge/commit/533e6db1c0dca5ebe01eedadb2ef86513b90653a) Thanks [@ig-shaun](https://github.com/ig-shaun)! - POD Creator plugin and `ctx.kv`, durable per-user plugin state.

  - **POD Creator** (`pod-creator`, bundled, on-demand, experimental). Designs an IXO Programmable Organisational Domain through twelve stage-gated specialist sub-agents (qualify → architect → build → evaluate → package → gate), with conductor tools `start_pod_design`, `get_blueprint`, `compute_readiness` and `assemble_blueprint`. Once the launch gate passes, the create path prepares an UNSIGNED transaction batch through an injected `ChainGateway`, binds the user's approval to that exact batch, spends the approval on one `sign_transaction` request to the user's wallet over the realtime channel, and confirms the created POD. Approval is refused in the turn that prepared the batch, the launch gate is re-checked before the signature request, and restarting a design discards its prepared batch. The oracle never signs. The bundled instance has no chain gateway, so it reports on-chain creation as unavailable. No specialists are built before a design is opened, so the plugin costs one local read per turn for users who never use it. Specialists run on built-in prompts unless a fork passes `createRegistryInstructionsFetcher()`, which reads `GET /skills/{name}/instructions` from the capsules registry (64 KB cap, failures cached for 5 minutes). Keep it off until the `design-pod-*` registry names are owned: whoever publishes under them controls the specialist prompts.
  - **Mainnet opt-in.** `POD_CREATOR_ALLOW_MAINNET` (default `false`) must be `'true'` before a mainnet batch is prepared or sent for signing. `NETWORK` defaults to `mainnet`, so an oracle that sets neither gets a refusal.
  - **`ctx.kv`.** New optional `RuntimeContext` surface (`UserKvSurface`): JSON rows by namespace in the user's own SQLite file (`user_kv` table). The rows travel with the owner copy, so they survive eviction and a cold start. They support an idle TTL, a per-namespace LRU cap and an atomic `update`. The Workers host always provides it; an in-memory implementation for tests sits in `src/core/user-kv.ts`.

- [#343](https://github.com/ixoworld/qiforge/pull/343) [`b76ae15`](https://github.com/ixoworld/qiforge/commit/b76ae153427cd88498917747d7c471f89bc8c065) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - The POD Creator signs through the ixo-transaction `sign_transaction` contract, so one Portal handler (`useIxoTransactionSigningAction` from `@ixo/ixo-transaction/react`) serves both wallet-signing plugins.

  - **`ChainGateway` (breaking for gateway authors).** `prepareUnsignedPodBatch` → `preparePodBatch`, returning `{ messages, summary, estimatedCost? }`: proto-JSON messages, never encoded bytes (`messageCount` is gone; it is the number of messages). Both methods take `network` as `'devnet' | 'testnet' | 'mainnet'`. `prepare_pod_transaction` validates every message against the `@ixo/ixo-transaction` catalog and refuses a batch that is not a POD batch (`POD_BATCH_TYPE_URLS`: `MsgCreateEntity` first and once, then entity accounts, claim collections, claim authorizations and entity-account grants); it stores the messages (blob `pod-batch-messages`) and shows the model their names and every risk, never their values.
  - **Approval.** `approve_pod_transaction` takes `riskConfirmation` quoting every risk of every message word for word, as `sign_ixo_transaction` requires of one message.
  - **`request_pod_signature`.** Sends the batch form of `sign_transaction` (chain id per network, the turn's abort signal) and reads the answer through the ixo-transaction result contract: `signed` (`txHash` for `confirm_pod_creation`), `failed` (included with a non-zero code: nothing created; code and hash kept), `rejected`, `error`, `timeout` (`outcome: 'unknown'`: the write claim stays and the same request is not sent again) or `unavailable`. With no Portal browser connected nothing is sent and the approval is kept. The old `{ blobId, unsignedTx, network }` → `{ txHash }` exchange is removed.
  - **Configuration.** The POD Creator declares `IXO_TRANSACTION_CHAIN_ID_DEVNET` / `_TESTNET` / `_MAINNET` (defaults `devnet-1`, `pandora-8`, `ixo-5`) with the same schema objects as `IxoTransactionPlugin`; the env composition treats one schema object declared by two plugins as shared, so loading both logs no collision. Mainnet still needs `POD_CREATOR_ALLOW_MAINNET`.
  - **Tests.** The pod-creator suites now run in the workerd pool (`pnpm test`), with a new `request-pod-signature.test.ts` over the real `FrontendCallRegistry`.

- [#323](https://github.com/ixoworld/qiforge/pull/323) [`e40dc1c`](https://github.com/ixoworld/qiforge/commit/e40dc1cfa5efd5c099b424ee10f8c9a30eddbf50) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Add authenticated request admission before agent preparation, durable direct-read disposition, deterministic titles, and request-scoped agent middleware. Preserve direct read transcripts and normal SSE and Matrix output without generative preparation. Require explicit sources for newly authored flow conditions and support a separate versioned semantic gate. Combine request and caller Decision cancellation and reject late provider success after cancellation.

  A refused or failed request admission now ends the run with an `error` frame (`kind: request_admission`, generic message) and `done`, and a user abort during admission ends it as `aborted`. Admission handlers receive a config without core credentials or other plugins' keys, the Matrix `roomKind`, `eventId` and `threadId`, and a per-handler time limit (`REQUEST_ADMISSION_TIMEOUT_MS`, default 2000 ms; a timeout counts as `pass`). Matrix group-room turns and scheduled task runs are never offered to admission handlers. A run recovered while its admission was in progress now runs the agent with the user's message instead of an empty graph input. `update_step` clears a semantic gate with `semanticGate: null`. Stored flow conditions without a source are read as `runtime_output`, so a read step is valid update input.

- [#326](https://github.com/ixoworld/qiforge/pull/326) [`42999d5`](https://github.com/ixoworld/qiforge/commit/42999d5d0770ecb41173fa8de3b1cf68afe5f226) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Add an immutable supplied-context Markdown execution profile for one-shot tasks. The existing durable task path excludes tools and unrelated context, preserves the profile on recovery, and retains model budgets and checkpoints. Around the turn, a restricted task's session is never titled by the title model, indexed into the memory engine or traced to LangSmith; the task tools show it as restricted with metadata only and refuse to edit, pause or resume it (cancel still works). The one-shot, no-approval policy is re-checked on every turn, not only at creation. Task-run sessions are no longer sent to the memory engine at all; a session create indexes the latest conversation instead. A task row with an execution profile this runtime does not know is skipped instead of failing the whole task store. Cancel or drain restricted tasks before rollback to an older runtime.

- [#319](https://github.com/ixoworld/qiforge/pull/319) [`6c8236c`](https://github.com/ixoworld/qiforge/commit/6c8236cb023a50a93fc444fdc72be28b32969552) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Add a dedicated channel ingress with user-rooted UCAN authorization, Auth Hub binding validation, durable turn receipts, and encrypted Matrix provenance. Channel retries reuse the same Companion session and run.

  A finished channel run now keeps its reply and mirrors it into the encrypted Companion room, so polls return the answer instead of empty text. A channel attempt that finds Auth Hub unavailable is retried on the recovery backoff instead of failing; a revoked binding still ends the run. Deleting a channel's Companion session releases the binding, so the next message opens a new session instead of failing with 404. The assistant reply is mirrored once and recorded in the request receipt, so repeated polls no longer resend it. Channel receipts are dropped once their run is tombstoned, and any request for a pruned run returns 410. A new channel turn for a user without a stored delegation is refused with an explicit 409 instead of running without tool authority.

- [#327](https://github.com/ixoworld/qiforge/pull/327) [`2be6e43`](https://github.com/ixoworld/qiforge/commit/2be6e43d7785f49f453e9bd8921f2a6800a5e730) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Add a default-off (`TOPIC_DELIVERABLES_ENABLED`), signed-invocation-only Topic deliverable API using the existing Workers task scheduler. Start retries bind to one immutable request (the JSON of the parsed body, keys in schema order, no Unicode normalization), reads return exact persisted Markdown with a digest, and cancellation is accepted only until execution finishes: once the result is stored, cancel returns `409`, the result is final and delivery continues. Late work after a cancellation never becomes ready. Cancellation requires the same full request and durably prevents a delayed Start from creating active work, even when cancellation arrives first.

  - One operation ID is one attempt: a reset mid-turn is recovered by the durable run, a turn that ends without a result leaves the deliverable `failed` and is never retried.
  - The turn runs without a room and its result is stored first; delivery to the user's main room is best-effort in the scheduler's delivery rounds, so a gateway outage delays only the delivery.
  - Topic tasks are hidden from the generic task surface (`list_my_tasks`, `get_task`); `cancel_task` refuses them and names the dedicated cancel route; pause, resume and edits stay refused for them.
  - Start and cancel mark the owner copy dirty, so their writes are uploaded and the object can still evict; the RPC waits for an idle eviction in progress like any request.
  - Known limit: the invocation (`can: '*'` on `ixo:oracle`) is not bound to method, path or body and replay tracking is per isolate, so a captured invocation can read the Markdown within its lifetime.

- [#338](https://github.com/ixoworld/qiforge/pull/338) [`954aba7`](https://github.com/ixoworld/qiforge/commit/954aba7fbc8e4a554a57aa811f8c6a94b8aa44a1) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Hard storage caps on `ctx.kv`, the plugin key/value rows kept in the user's own SQLite file next to their checkpoints, sessions and transcript (and exported with it as the owner copy).

  - **Caps.** One value at most `USER_KV_MAX_VALUE_BYTES` (256 KiB of UTF-8 JSON); one namespace at most `USER_KV_MAX_ENTRIES_PER_NAMESPACE` (10,000) entries; all namespaces together at most `USER_KV_MAX_TOTAL_ENTRIES` (50,000) entries and `USER_KV_MAX_TOTAL_BYTES` (32 MiB), counting the UTF-8 bytes of namespace, key and value JSON of every row, so long names cannot carry data past the cap. No write option lifts them, and both the SQLite store and `createMemoryUserKv()` enforce them.
  - **Refusal.** A `set` / `update` that would break a cap rejects with the new exported `UserKvLimitError` (`limit`: `value`, `namespace-entries`, `entries` or `bytes`; `max`; `actual`; `namespace`). Nothing is written and nothing is evicted to make room: the previous value stays. Expired entries of every namespace are swept before a write is refused, a write's own `maxEntries` trim counts toward making room, and replacing a key counts only the difference in size. A store already above a cap can still shrink, replace in place and delete; deleting is never refused.
  - **Breaking for out-of-range options.** A `maxEntries` above 10,000 now rejects with a `RangeError` instead of being accepted.
  - **Schema.** `user_kv` gains a `bytes` column with the indexes `idx_user_kv_bytes` and `idx_user_kv_expiry`. Existing tables are upgraded in place on first use (column added and backfilled from the stored namespace, key and JSON in one transaction); no manual migration.

- [#297](https://github.com/ixoworld/qiforge/pull/297) [`d38f90a`](https://github.com/ixoworld/qiforge/commit/d38f90a06efaf641ae73d1e75e51464c187e3751) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Turn budgets and hardened tool execution. Every turn now runs under a shared budget (`TURN_MAX_TOKENS`, `TURN_MAX_TOOL_CALLS`, `TURN_TIMEOUT_MS`) covering the main agent, its sub-agents and the helper models; exhaustion ends the turn with a terminal `error` frame (`kind: budget_exhausted`) and keeps the work done so far. Tool calls are scheduled per user object (writes one at a time, reads and sub-agents in bounded lanes), a write whose outcome is unknown is claimed in the run ledger so an identical call is not repeated blindly, and only read-only tools are retried after a transient failure. Sub-agents inherit the abort signal, await their completion hook, and no longer get an "authorization override" retry after a refusal. The context guard never resends an unchanged request after a provider overflow. `@ixo/oracle-runtime-workers/prompt` exposes the prompt composer for contract tests.

- [#324](https://github.com/ixoworld/qiforge/pull/324) [`954af88`](https://github.com/ixoworld/qiforge/commit/954af88ccb7b97cc0e651ca838a4aa2ec3b3de25) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Identity, ownership, delegation and harness checks. A Matrix room message is dropped unless the sender's server (or, for a non-DID sender, the room alias's) is the homeserver the DID document registers, and the debounce buffer is keyed per speaker. A browser-tool / AG-UI result settles only a call of its own socket's session. The capability gate also refuses a call to a hidden on-demand tool instead of running it. A bare `x-ucan-delegation` no longer authenticates a request — clients must send a UCAN invocation (the delegation still travels beside it as downstream authorization); `UCAN_ALLOW_BARE_DELEGATION_AUTH=true` restores the legacy fallback during migration, logged per request. A delegation must expire: an unbounded `x-ucan-delegation` is refused, and `POST /delegation` validates what it stores (audience, issuer, bounded expiry) and stores the token's own expiry. A write's claim is kept when the tool returns (rather than throws) a timeout, transport or 5xx failure. The repetition guard works per turn and caps identical successful calls — a write once, a read five times (`TURN_MAX_IDENTICAL_WRITES`, `TURN_MAX_IDENTICAL_READS`); the new `PluginTool.repeatable` flag (set by the Portal's browser tools and AG-UI actions) caps a UI step like a read. A manifest can declare `requires`, the UCAN capabilities the user's delegation must grant: `load_capability` refuses such a plugin (reporting what is missing), `list_capabilities` marks it unavailable, and the gate hides and refuses its tools. `ctx.ucan.hasCapability` now reads the capabilities of the turn's delegation (previously never filled in on Workers) and treats a parent resource and a namespaced ability (`fs/*`) as covering; a narrower resource no longer covers a broader one. The bundled memory plugin requires `memory/*` on `ixo:memory`, and the sandbox and composio plugins `sandbox/*` on `ixo:sandbox` — the grants they already minted from; the rest declare nothing. `load_capability` always returns JSON text, never a bare array. Persistence: when the VFS holds no file, a failed legacy Matrix read fails the boot (retried) instead of starting an empty history that a flush would then make the system of record — only a copy proven not to be SQLite counts as absent; and the idle eviction re-checks idleness after its awaited owner-copy check, drops its handles before the wipe, and holds a request that arrives mid-wipe until it can boot afresh. Secrets: plugins no longer see the runtime's own LLM credentials — every room secret named `BYO_LLM_*` (BYO API keys, the ChatGPT OAuth tokens with their refresh token) is left out of `ctx.secrets`, so the sandbox no longer forwards them as `x-us-*` headers. A Matrix sender whose homeserver cannot be looked up (Blocksync down, nothing cached) is no longer dropped as foreign: the last cached server is used even past its six hours, and with none the message stays in the inbox and is replayed (60 s later, and on the next start) until it gets a verdict or its replays run out. A human message a tool injects mid-turn (`view_attachment`'s re-attachment) no longer opens a turn, so it no longer resets the per-turn write cap and failed-call memory. An expired (or not-yet-valid) delegation grants no capabilities: `withCapabilities` checks the validity window at every call and the turn's delegation carries `expiration` (new optional field on `UcanDelegation`), so a stored delegation that lapses while the object stays warm no longer satisfies `requires`, `ctx.ucan.hasCapability` or `load_capability`. `getServiceDelegation` picks a UCAN-store grant only when its resource covers the requested one (the same or a parent, never a prefix-sharing sibling or a narrower grant). A write's claim is kept only for a genuinely uncertain failure (a transport error code, `fetch failed`, `timed out`, an abort or timeout error, `flush_timeout`, a 5xx) — a refusal that merely mentions "network" or "timeout" releases it. A socket CONNECT authenticated by the bare-delegation fallback is logged like an HTTP request (`[auth] socket CONNECT … authenticated with a bare delegation`).

### Patch Changes

- [#333](https://github.com/ixoworld/qiforge/pull/333) [`200b4a0`](https://github.com/ixoworld/qiforge/commit/200b4a01eaf053be640fb94e408e43ab6b765f8b) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Expired artefact share copies are swept from R2 by the cron.

  - **Sweep.** The cron tick of the script that binds `ARTIFACT_BUCKET` deletes share copies under `art/` whose `expiresAt` has passed, including the ones nobody opens again. It lists with custom metadata (no per-object read), deletes up to 1,000 keys per call, and lists at most 20 pages per tick; a larger bucket is finished over the next ticks from a stored cursor. Copies without a readable `expiresAt` are left alone.
  - **Throttle.** A full sweep starts every `ARTIFACT_SWEEP_INTERVAL_HOURS` (24 by default, 1 to 168, validated at boot). Between sweeps a tick costs one R2 read and logs nothing; a sweep logs one summary line per tick. State lives in `artifact-sweep/state`, outside `art/`.
  - **Cron.** The sweep needs a cron trigger on the script that binds the bucket. The single-script layout's keep-alive cron covers it; in a gateway split, give the oracle script one (daily is enough). The keep-alive still runs first, and a failed keep-alive no longer skips the sweep.
  - An R2 lifecycle rule on `art/` is now optional. If you keep one, set it to `ARTIFACT_LINK_TTL_DAYS + 1` days.

- [#344](https://github.com/ixoworld/qiforge/pull/344) [`16cbaa0`](https://github.com/ixoworld/qiforge/commit/16cbaa0f9dc2706777cc4d024d10d878ffd302f7) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - A BYO model the user's provider refuses (the ChatGPT backend's immediate empty `400` for a model the subscription does not serve, an API provider's `404 model_not_found`) no longer fails the turn with a generic error: before any output, the call is answered by the platform model behind a `byo_fallback` notice with the new reason `model_unavailable` ("Your ChatGPT subscription doesn't offer <model>, so this reply used the platform model instead. …"), and the rest of the turn uses the platform model for that model id. `createByoLlmAdapter` now hands out `ByoModelFallbackChatModel` wrappers; `isModelUnavailableError` is exported.

- [#230](https://github.com/ixoworld/qiforge/pull/230) [`cc5dfb6`](https://github.com/ixoworld/qiforge/commit/cc5dfb65beacfca01ad9b2c7c79b4334b5208e06) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Prune expired Composio tool-definition cache entries on every lookup, not only after a successful write, so one-off tenants' schemas no longer stay resident when the replacement session open fails.

- [#339](https://github.com/ixoworld/qiforge/pull/339) [`77012a8`](https://github.com/ixoworld/qiforge/commit/77012a8ef4ba6f2c5b7403635a1e6d232510cc69) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Turn-building hardening in the runtime core:

  - The summarizer reads no more history than its own model's window allows (`contextBudgetFor` takes the summarizing model's window). A failed summary is not attempted again in the same turn, and its token reservation is given back to the turn budget.
  - A summary written in the middle of a turn records the turn's earlier tool calls, so an identical write after it is still refused and an earlier failure is still remembered.
  - The system prompt shows the date and timezone only (`**Current date:**`), so it stays byte-identical across the turns of a day and the provider's prompt cache reaches past it. `renderTurnTimeNote` renders the exact time for the turn's own message; `formatDateContext` is exported.
  - `load_capability` lists the tools the current turn collected; the shared tool and sub-agent registries no longer keep request-time tools from any turn.
  - The "GPT-5.4 Nano" catalogue entry now has the id `openai/gpt-5.4-nano` and runs that model. Catalogue ids are unique and exactly one model is the default (GPT-5.6 Luna, unchanged).
  - The OpenRouter `/models` fetch times out after 3 seconds, is shared by concurrent callers, serves an expired listing while it refreshes in the background, and waits 60 seconds after a failure before trying again.
  - Sub-agents get the same identical-call caps as the main agent, and each dispatch's tool marks are kept apart, so two dispatches whose models reuse a call id both run.
  - A plugin refused for unmet `requires` no longer shows manifest examples that name withheld tools.
  - The capability router does not offer plugins whose `requires` the delegation does not grant, and computes hidden plugins only when it actually evaluates.
  - Page titles in the page-context block are rendered as quoted single-line text and looked up once per room per turn.
  - Per-message token estimates are memoised, so a long history is not re-serialised on every model step. The estimates are unchanged.
  - The turn budget ignores non-finite token estimates instead of corrupting its counter.
  - Plugins can declare an `operatingGuide` (a plain string on the plugin, outside the manifest). `load_capability` returns it, once per turn, when it loads the plugin or the capability router preloaded it, and the system prompt carries it under `## Capabilities in use`, after every other section and in plugin-name order, on turns that start with the plugin loaded on the thread or `always` visible (a one-turn router preload never enters the prompt, so the prompt cache survives it), and only when the user's delegation can use the plugin. Turns that do not use the plugin pay nothing for it. Boot logs each guide's size and warns above `OPERATING_GUIDE_WARN_TOKENS` (3,000).
  - The flows plugin's operating guide (`FLOWS_OPERATING_GUIDE`) now reaches the model; before, nothing delivered it.
  - Summarizing starts no later than the summarizer's own input limit (the history is condensed at the smaller of half the main window and what the summarizing model can read), so the summarizer never silently drops the oldest history or the earlier summary. With a 400k main model and a 131k summarizer this moves the trigger from 200k to about 112k tokens.
  - A shared `/models` fetch that never settles is abandoned after its timeout plus one second, and every caller waiting on it is released by its own timer. `listModels(env, { waitUntil })` accepts the request's `waitUntil` for the background refresh.
  - Tool-schema sizes in the context guard are kept across turns per schema object, name and description.

- [#318](https://github.com/ixoworld/qiforge/pull/318) [`9bb456a`](https://github.com/ixoworld/qiforge/commit/9bb456a87f161d4fd787f91b16ea6cda13226a1c) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - Dependency updates. The LangGraph stack moves to `@langchain/langgraph` 1.4.17, `@langchain/langgraph-checkpoint` 1.1.5, `@langchain/langgraph-checkpoint-sqlite` 1.0.4, `@langchain/langgraph-checkpoint-validation` 1.1.1 and `@langchain/mcp-adapters` 1.1.4. Both SQLite checkpoint savers now accept the `counters_since_delta_snapshot` metadata key that `langgraph-checkpoint` 1.1.5 adds for delta channels. Also updates `@tavily/core` 0.7.12, `mammoth` 1.12.3, `@digitalbazaar/http-client` 4.4.0, `@changesets/changelog-github` ^0.7.0, and lockfile-only bumps for `jose`, `@ixo/matrix-crdt`, `@nestjs/swagger` and `vitest`.

- [#339](https://github.com/ixoworld/qiforge/pull/339) [`77012a8`](https://github.com/ixoworld/qiforge/commit/77012a8ef4ba6f2c5b7403635a1e6d232510cc69) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Flows, AG-UI and Portal plugin hardening, and bounded document writes for the editor provider.

  - `create_template` refuses a room that already holds a flow (`validation_failed`) instead of replacing it and its run state; change an existing flow with the edit tools.
  - `add_step` keeps the flow's title, owner and step order, places the new step where asked, and refuses a step id that already exists without changing anything.
  - A flow write the homeserver refuses now fails the tool with `needs_access`; a write that cannot be delivered fails with `error` after a bounded number of sends (honouring `retry_after_ms`) instead of being re-sent every 10 ms forever.
  - A flow or editor document that fails to load now fails the tool within the retry budget instead of hanging; client errors and unreadable snapshots are not retried, and each load attempt has one overall deadline.
  - Opening a document no longer waits a fixed 500 ms, and closing it aborts matrix-crdt's `/events` long-poll.
  - `create_template` / `add_step` load the flow once for all post-compile passes (three loads per call instead of up to six).
  - Authored flows have size limits (30 steps, 16 000 UTF-8 bytes of JSON per flow, 12 000 per step, 8 000 per step's inputs and per form pre-fill, plus caps on names, descriptions, conditions, skills and form questions); bytes, not characters, so CJK and emoji text cannot push a write past the homeserver's 64 KiB event limit. A too-large input is a `validation_failed` error naming the limit.
  - Assigning a step is described as what it is — it authorises that DID to run the step — and the assignee must be a `did:` value.
  - Secrets are never stored in a flow: inputs named like any action's secret port (`pin`, `mnemonic`, `matrixPassword`, `matrixAccessToken`, `matrixRecoveryPhrase`, `openRouterApiKeyPlaintext`, deploy `secrets`) accept only a `{{step.output.field}}` reference to a step of the same flow — a value merely wrapped in braces is refused — and form pre-fills refuse them outright. The PIN requirements and the operating guide say the portal collects these at run time.
  - `{{ … }}` references are scanned in linear time (no regex backtracking on hostile document content), "{{a}} and {{b}}" is two references rather than one, and removing a step checks references nested inside maps and arrays.
  - `remove_step` deletes the removed step's edges; `reorder_step` moves the step's block next to its neighbouring steps, so headings and notes no longer shift it out of place.
  - `fill_form` refuses a form that is running, completed or awaiting read-back.
  - `set_step_conditions` and `validate_flow` reject a condition on a step the flow does not have.
  - `list_actions` applies its `category` filter (the action name's namespace) and reports each action's category; the three DAO governance proposal actions have catalogue entries, and conditionally required inputs are no longer marked always required.
  - Browser tools and AG-UI actions declared in a request are validated per request: invalid or duplicate names and oversized descriptions or schemas are dropped, and at most 64 are kept.
  - A flows write the homeserver did not acknowledge (server errors, a network failure, or the flush wait running out) now returns the `write_not_saved` code with a message that the change may or may not have been saved and the flow must be re-read before retrying, so the runtime keeps the write's claim instead of letting an identical retry duplicate it. A write refused with a client error (413, 400, 401) is still a plain `error`, and a forbidden write is still `needs_access`.
  - Disposing a document after a flush has already timed out no longer waits for the flush a second time.
  - `update_step` and `add_step` validate every part of a change before writing any of it, so a refused change no longer leaves half of it (or the new step) in the flow.
  - Opening a document skips `POST /join` when the same Matrix client joined that room in the last 60 seconds, so a burst of tool calls shares one join. A write refused with `M_FORBIDDEN` forgets the room so the next load joins again, and a load refused because the oracle lost its membership joins again and retries once. An oracle removed from a room therefore gets a clear "room not accessible" error within a minute instead of the history up to its removal.
  - Disposing a document while it is loading ends the retry back-off and the availability wait at once.
  - Dropped AG-UI / Portal tool declarations are logged as one summary line per request.

- [#339](https://github.com/ixoworld/qiforge/pull/339) [`77012a8`](https://github.com/ixoworld/qiforge/commit/77012a8ef4ba6f2c5b7403635a1e6d232510cc69) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Matrix gateway, realtime socket and HTTP shell hardening.

  - A room's `m.room.canonical_alias` identifies its user only when the alias is a user↔oracle alias of this oracle and resolves to that room. Verdicts are kept per room for 30 minutes and dropped when the alias event changes. A non-DID sender is attributed to the alias's user only when it is on the alias's homeserver; otherwise the message is unmapped and wakes no user object. A homeserver lookup error keeps the inbox row and retries it after 60 s. A message still waiting in the debounce window is no longer replayed a second time when the bot starts in place (a device rotation).
  - A failed turn preparation retries after 60 s instead of losing the message, and a failing typing notice no longer fails the turn. A turn counts as in flight before it waits for a slot.
  - Realtime sockets: `userDid` must be a W3C DID of at most 512 characters, upgrades are rate-limited per IP, one CONNECT is validated at a time per socket, no alarm is armed before CONNECT succeeds, and a frame over the payload limit closes the socket with 1009.
  - Every debug route, including Matrix stop and restart, needs UCAN authentication. With the new optional `ORACLE_OPERATOR_DIDS` (comma-separated DIDs) set, every `/debug/matrix/*` route answers 403 to any other caller; a list with an entry that is not a DID admits nobody. Unset, any authenticated caller may use them, as before.
  - Request bodies are capped before they are read: 256 KiB for `POST /messages/:sessionId`, 64 KiB for `POST /delegation`, `/byo-llm/*` and `/debug/*`, 4 KiB for `POST /messages/abort`.
  - `/health/matrix` answers `{running}` from memory. `/matrix/status` and `POST /matrix/start` are rate-limited per IP, and the status's storage counts may be up to 5 s old.
  - An unexpected error returns a generic 500 body with a `requestId` (also in `x-request-id`); the detail is in the log under that id.
  - Blocksync homeserver lookups are bounded at 5 s; a DID whose document names no homeserver is cached for 5 minutes (a DID Blocksync has no record of is not cached), and the gateway memoises its `hs:` and `alias:` keys in memory.
  - Group-chat automatic compaction backs off after a failed summary (1 minute, doubling up to 30) and summarises at most the 50 oldest messages per chunk.
  - Room replays use the HTML-escaping renderer, and in every room message a link or image whose URL is not http(s), mailto or mxc is shown as its text.
  - Every `RATE_LIMIT` key is prefixed with the oracle DID (`<ORACLE_DID>|<scope>|<subject>`). The channel turn is rate-limited right after its invocation is validated, before the Auth Hub call.
  - The gateway's media downloads (`downloadEventMediaStream`, `downloadMxcMediaStream`) take an optional `{ timeoutMs, signal }` and are bounded to 60 s by default, from the request to the last byte.
  - The `listModels` option of `createOracleWorker` / `createShell` receives a second, optional argument `{ waitUntil }` (type `ListModelsOptions`, exported): `GET /models` hands over the request's `waitUntil` so a background price refresh outlives the response. Overrides that take only `env` keep working.

- [#339](https://github.com/ixoworld/qiforge/pull/339) [`77012a8`](https://github.com/ixoworld/qiforge/commit/77012a8ef4ba6f2c5b7403635a1e6d232510cc69) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Bundled-plugin hardening (VFS, sandbox, user preferences, editor).

  - **VFS paths resolve exactly.** `vfs_share`, `vfs_delete`, `vfs_edit`, `vfs_move`, `vfs_write` (overwrite), `vfs_read` and `vfs_to_sandbox` act only on the file whose path equals the one given. `*` and `?` are no longer wildcards there: a pattern that matches other files resolves to nothing, a real file whose name contains `*` or `?` still resolves, and a path that matches two files is refused. `vfs_share` refuses a wildcard path that is not a file instead of publishing it as a folder.
  - **Wildcard-character file names page through matches.** Resolving a file whose name contains `*` or `?` reads its pattern's matches in 200-entry pages until the file or a short page, up to 5,000 matches; past that the path is refused rather than reported missing.
  - **`vfs_move` and `vfs_delete` take files only.** Their descriptions and their not-found replies now say so and point at `vfs_glob` for a folder's files (they never worked on folders).
  - **`vfs_delete` is bounded.** At most 50 paths per call (was 1,000), looked up 6 at a time, with repeated paths looked up once.
  - **VFS size caps.** `vfs_read` returns a metadata stub without downloading an image or document larger than 10 MB, or a binary type it would not render; downloads stop at the cap even when the stored size is wrong. `vfs_to_sandbox` refuses files over 10 MB before downloading.
  - **VFS request timeout covers the body.** `VFS_REQUEST_TIMEOUT_MS` and turn cancellation now apply until the response body has been read, not only until the headers arrive.
  - **Sandbox bridge.** `sandbox_to_vfs` / `vfs_to_sandbox` no longer hand the MCP client a tool timeout (which kept the user's Durable Object resident after `close()`); each call is bounded by its own 180 s timer that closes the client on expiry. `sandbox_to_vfs` checks the file size inside the sandbox and refuses files over 10 MB before encoding them. `vfs_to_sandbox` always sends bytes as base64, so text files in encodings other than UTF-8 arrive byte for byte.
  - **MCP call timeouts reach the MCP request.** Sandbox (180 s), Memory Engine (420 s) and Firecrawl (120 s) tool calls pass their timeout to the MCP SDK as the request's own timeout (`metadata.timeoutMs`), which the SDK clears when the response arrives; without it every call was cut at the SDK's 60 s default.
  - **`sandbox_write_blob`** reports `success: false` when the sandbox returns a failed write instead of throwing, and `bytesWritten` counts UTF-8 bytes.
  - **User preferences.** `set_user_preferences` no longer overwrites the stored preferences when they could not be read (a gateway failure now fails the call; a missing event still writes). `tone` is limited to 120 characters on write, and a longer stored tone is cut to 120 characters when read, so it cannot inflate every prompt.
  - **Editor.** `delete_block` and `move_block` refuse a `secrets` or `skills` block, or a block with one nested inside it (`prop_not_editable`). One `call_editor_agent` run opens its document once, on the first content-tool call, and closes it when the run ends, succeeds, fails or is cancelled (each tool call used to reopen it). The inner agent receives the turn's abort signal, so cancelling a turn stops its model calls and writes. The editor's Matrix client is rebuilt when the gateway hands out a different access token or homeserver, so edits stop failing with 401 after the gateway re-mints its device token. An editor write's outcome now comes from the provider's bounded flush: a write the homeserver forbids is still `needs_access`, while one that could not be delivered (server errors until the retry budget runs out, or an oversized change) is the new `write_not_saved` failure when it may still have landed, and an `error` that says nothing was stored when the homeserver refused it outright (413, 401, 400) (the `flush_timeout` code is gone), and later writes in the same run return the same failure without sending.
  - **`ctx.secrets.getAll()`** (plugin API, additive): the values of every secret `getIndex` lists, from one read of the room's secret index. The sandbox uses it, so a sandbox connect reads room state once instead of twice; BYO credentials are likewise read with one room-state read. `SecretsAdapter.getAll` is optional; an adapter without it is served by `getIndex` + `getValues`. `ByoSecretsBackend` gains an optional `getValuesFor(roomId, entries)` (implemented by `WorkersSecretsService`); a backend without it keeps working through `getValues`.
  - **Composio tool calls are bounded.** Each call gives up after 190 s and stops waiting as soon as the turn is cancelled; the SDK's own 60 s-per-attempt timeout stops at the response headers, so a stalled body used to be waited on forever.

- [#328](https://github.com/ixoworld/qiforge/pull/328) [`dc0950a`](https://github.com/ixoworld/qiforge/commit/dc0950a28ba704af22fe3e127584845bba87b07d) Thanks [@ig-shaun](https://github.com/ig-shaun)! - Add provider-neutral PortableWorkDefinition and AgentWake contracts. Task adapters in both runtimes now expose reusable definition-only work and stable notify-only wake envelopes without carrying authority, approvals, credentials, or execution state. Portable definitions reject duplicate list entries and reserved authority, credential and execution-state keys in `configurationDefaults` (exported as `PORTABLE_WORK_RESERVED_CONFIGURATION_KEYS`, matching the Topic Protocol schema), and the Workers adapters validate their output with the schemas before returning it.

- [#339](https://github.com/ixoworld/qiforge/pull/339) [`77012a8`](https://github.com/ixoworld/qiforge/commit/77012a8ef4ba6f2c5b7403635a1e6d232510cc69) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Durable runs, channels, delivery and artefacts hardening:

  - Messages of one session are admitted one at a time, so two messages arriving together can no longer start two graph runs on the same thread. A message superseded by a later one while it waited ends `aborted` without running; a run that does not wind down within the supersede grace keeps the new message queued behind it instead of running beside it.
  - New `RunCoordinator.abortAllForSession(sessionId)`: ends the session's running, queued and recovering runs (and messages still being admitted) as `aborted`, and resolves once the running attempt ended or the grace elapsed.
  - Every run now ends with the frames its subscribers need: an attempt that crashes, a recovering run that is aborted, or a run whose deferrals exhaust the recovery cap sends an `error` frame (for failures) and a `done` frame, and the response stream closes. A buffer that closes always ends its streams.
  - A re-join no longer misses frames that were being written to a segment while it read the stored ones.
  - A recovering or queued run aborted while it was being started is closed instead of attempted.
  - Each attempt now says whether it was just admitted, dequeued or a recovery (`LiveRun.attemptSource`).
  - A provider or tool error that mentions "abort" (a timeout) is reported as a failure with an `error` frame; only the turn's own abort signal makes a run `aborted`.
  - Boot pruning of ended runs is set-based in one transaction, with the same retention (tombstones kept, receipts of tombstoned runs dropped, 410 for pruned ids), and no longer scans the whole tombstone table.
  - `read_result` pages on UTF-8 character boundaries, so non-ASCII results page back exactly; `length` and `next` report where a page really ended.
  - A stored result shared by two sessions survives the deletion of one of them (references in `tool_result_sessions`, migrated from existing rows on first boot).
  - A result row whose R2 object could not be deleted is kept (marked expired) until a later sweep deletes the object, instead of leaking it.
  - A channel poll of an admitted request no longer marks the database dirty or re-checks the session; the session is checked when a request is bound to it and before a request starts a run.
  - The legacy transcript listing folds tool results in linear time.
  - The artefact viewer parses headings, tables and inline Markdown in linear time; a crafted line can no longer freeze the reader's tab. A heading's closing `#`s are only dropped when a space sets them apart (`# C#` stays `C#`). The page script is one static text, so the bundled Worker serves exactly the script the CSP hash pins.
  - New `sweepExpiredBlobs` deletes expired plugin blobs a bounded page at a time.
  - Concurrent `getServiceDelegation` calls for the same user, resource and ability share one UCAN store look-up; a failed look-up is retried by the next call.
  - `RunOutcome.usage` is stored with the run's terminal status in the same row update.
  - The transcript (`GET /messages`, paged transcripts) shows a user message without the turn-time note the model was given with it; `visibleContent` / `visibleText` give other readers the same text.
  - Stop (`POST /messages/abort`) also ends a message still waiting for the run it superseded, and one queued behind a run that outlived the supersede grace; messages enqueued behind the active run still start after it.
  - A re-join that arrives as its run ends is answered like a re-join of an ended run (the stored status, reply and partial text in the closing frame) instead of a bare `done`.
  - A run's end is one transaction (terminal row and segment cutover), and the coordinator no longer reads back rows it just wrote.
  - Boot pruning of ended runs and old write claims uses new indexes on `turn_runs.updated_at` and `turn_write_claims.started_at` (built once, on the first boot after the upgrade).
  - Storing and removing tool results is serialised, so a result stored again while it is being removed stays readable; an expired result is stored afresh rather than revived, and a failed R2 delete keeps only the rows of the failed batch.
  - did.json and UCAN store look-ups time out after 10 s, so one hung look-up no longer holds every caller waiting on it.

- [#339](https://github.com/ixoworld/qiforge/pull/339) [`77012a8`](https://github.com/ixoworld/qiforge/commit/77012a8ef4ba6f2c5b7403635a1e6d232510cc69) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Runtime wiring for the hardened `@ixo/ucan` and the cross-component fixes.

  - UCAN authentication (the shell and the channel route) reuses one did:ixo resolver per Blocksync URL per isolate, with a 60 s resolution cache and the library's default lookup timeout, so repeated invocations from one user no longer query Blocksync each time. A key rotated out of, or removed from, a DID document on-chain stays trusted for up to 60 s.
  - The shell keeps no replay marks: an auth invocation is a bearer token reusable until it expires, so concurrent requests carrying one token all authenticate (they share one verification) and a token whose cached verdict was evicted re-validates. The channel route caches its did:web service identity for 60 s, failures excluded.
  - The channel route keeps accepting identical concurrent retries of one request: a poll may reuse its invocation, and the durable receipt keeps every repeat on one run.
  - A user object passes the 60 s attachment download deadline to the gateway's Matrix media downloads (`MatrixGatewayObject.downloadEventMediaStream` / `downloadMxcMediaStream` take an optional `{ timeoutMs }`). An aborted turn cancels the media stream it is reading, which stops the gateway's download.
  - A request-time tool or sub-agent whose name is already taken this turn (a boot-time tool or sub-agent, a meta-tool, `read_result`, a runtime turn tool, or an earlier request-time entry) is dropped with a warning. A browser-declared tool or AG-UI action can no longer shadow a server tool, overwrite its effect classification or make it repeatable. The "Browser tools this turn" prompt block names only the browser tools actually bound.
  - A tool result with the editor's `write_not_saved` code counts as an uncertain write, so its claim is kept and an identical write is not run again in the same turn. The stale `flush_timeout` code is no longer listed.

- [#339](https://github.com/ixoworld/qiforge/pull/339) [`77012a8`](https://github.com/ixoworld/qiforge/commit/77012a8ef4ba6f2c5b7403635a1e6d232510cc69) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Storage hardening for the user database, the R2 page tier and the owner copy.

  - A cold-page read whose R2 response arrives after an eviction pass rewrote that segment now fetches the generation the map points at, instead of serving (and later persisting) stale or zeroed pages.
  - Statements issued outside `transaction()` now wait for another chain's open transaction to commit or roll back instead of running inside it, so a rollback (including the retry after a cold miss) can no longer discard a write its caller already saw succeed. Nested transactions stay savepoints; `transaction()` inside `withoutTransactions()` no longer deadlocks; a failed COMMIT no longer corrupts the transaction depth.
  - An eviction pass holds the database lock only for its short storage steps, never across R2 uploads, so a turn that starts mid-pass is no longer blocked for the rest of it. A segment is committed only if nothing changed under it (truncation, import, rename, delete, a snapshot opened); otherwise the pass stops and the next one starts over.
  - Reading pages that a partial hot row already holds no longer goes to R2.
  - The orphan sweep is scheduled from persisted state (at most weekly, one listing page per run), never runs while a pass has uploads in flight, and only deletes keys shaped like tier segments — it no longer deletes the result store's `<object id>/results/…` objects that share the prefix.
  - Object deletes wait while a whole-file export or checksum is reading.
  - The legacy-blob compactor bounds each step by bytes (8 MiB by default, always at least one row) as well as rows; the end result is unchanged.
  - The checkpointer updates unchanged message rows in place (stable rowids) and reuses the compressed blob of a message object whose JSON did not change; a checkpoint's messages are still read back in array order, including after a summary is placed before the history it kept.
  - Migration 002 drops the `idx_messages_thread_id` and `idx_messages_checkpoint_id` indexes; the one query that used the former runs the same `thread_id` range search on a remaining index.
  - `SessionsStore.listSessions` reports the real total for a page past the last session (it reported 0).
  - The VFS owner copy is replaced by moving the old file aside, moving the upload into place and only then deleting the old copy and leftovers of earlier flushes; when the move into place fails, the old file is moved back. Leftovers that may be the only complete copy are no longer deleted before a new file has landed.
  - When the owner copy's path is empty because a swap failed after moving the previous file aside, `head()` and `load()` use the newest `.replaced-` copy instead of reporting no file. A retried move that the VFS already committed (its answer lost, the retry refused with 409) now counts as done.
  - The compactor reads one legacy row at a time, so a step no longer loads every remaining candidate.
  - A mid-turn summary's `turn_carry` (the tool calls of the turn it condensed) is kept when the checkpoint is saved, newest calls first up to 64 KiB.

- [#339](https://github.com/ixoworld/qiforge/pull/339) [`77012a8`](https://github.com/ixoworld/qiforge/commit/77012a8ef4ba6f2c5b7403635a1e6d232510cc69) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Tasks and attachments hardening.

  - Approving a `before-action` task no longer runs the task inside the `resolve_task_approval` tool call, where the run's own write tools waited on the write slot the approval call was holding until the turn timed out. The approval is stored with the task and the next alarm, armed for right away, runs it once, including after a reset. The tool now says the run is starting rather than that it has finished.
  - Task specs are parsed and rendered without gray-matter's module-wide content cache, which grew with every task save for the life of the isolate.
  - The run history keeps the newest 50 rows per task (plus any still open). A closed ordinary run no longer keeps its result text; Topic deliverables keep theirs. A new partial index serves the next-delivery-round query, so it no longer scans the history.
  - While a task's turn is being recovered after a reset, the alarm no longer re-arms every second; the end of the recovered run re-arms it.
  - The minimum interval between cron runs is checked over every pair of consecutive fire times, including across midnight, weekday and month-end boundaries and the task timezone's DST changes in the coming year. Irregular patterns such as `0,30-34 * * * *` are now refused.
  - An alarm tick runs up to 3 due tasks at a time instead of one after another, so one slow task no longer holds back the others. No task runs twice.
  - An approval request is retried across a gateway restart under a transaction id fixed per occurrence, so neither a lost send response nor a reset right after the send makes the user see the request twice or fails the task.
  - A delivered run's history row records that run's own output, not the previous run's.
  - A one-shot task whose result could not be delivered says so, without asking the user to run it again. A Topic deliverable posts no room notice for it and stays readable through its API.
  - An idle alarm tick issues 4 SQL statements, and `onAlarm` returns the next wake it computed so the host does not need to query it again.
  - Attachments share one 50 MB download budget across the native and extraction lanes. A file's declared size is checked against what is left before it is downloaded, and each download is cut off at what is left. A file over the budget or an empty file is noted instead of being downloaded a second time. Usage of paid extractions is always counted. A file whose bytes contradict its claimed type (a PDF named `.png`) is never sent to the model as a native block, in a turn or through `view_attachment`; it goes through extraction, which notes the mismatch. Container formats keep their claimed type: `.docx`/`.xlsx`/`.pptx` (zip), HEIC/AVIF (ISO-BMFF) and the like are sent natively as before, and HEIC/AVIF photos now also pass the extraction lane's content check.
  - Matrix media downloads have the same 60 s deadline as http downloads and stop when the turn is aborted (`MatrixMediaSource` methods accept an optional `AbortSignal`, and `readBytesCapped` cancels the stream when it fires).
  - A redirect without a `Location` header reports that error instead of "Too many redirects".
  - `view_attachment` can cache extracted text per session, attachment and extraction model (`AttachmentTextCacheStore`), so repeated views skip the download and the helper-model call. Only Matrix media is cached (what an http(s) URL serves can change); entries expire after 30 days and a session keeps its newest 50. An unsupported file type is no longer downloaded just to report that it is unsupported.
  - The tasks plugin drops a user's task surface when their turn ends, so it no longer keeps evicted user objects' schedulers reachable.
  - The ChatGPT reachability probe at the start of a ChatGPT turn gives up after 5 s (counted as reachable), and a "check my key" call after 10 s, instead of waiting on a stalled provider.
  - The task-approval hint recognises a plain "yes" or "no" again when the message carries the turn time note.

- [#339](https://github.com/ixoworld/qiforge/pull/339) [`77012a8`](https://github.com/ixoworld/qiforge/commit/77012a8ef4ba6f2c5b7403635a1e6d232510cc69) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - User object hardening:

  - The five-day idle wipe now runs. The alarm, flushes and debug or operator calls no longer count as user activity, and the R2 tier's next pass no longer keeps an idle, clean, verified copy alive (the wipe deletes the R2 prefix too).
  - Flush, flush-retry, task, compaction and run deadlines armed between alarm ticks now lower the stored housekeeping deadline, so the heartbeat fast path no longer skips them while a socket is attached. A run's keep-alive deadline also boots the object after a reset to recover its runs.
  - A boot no longer hashes the whole working copy unless a legacy Matrix copy may still need removing, and it checks for local turns with one existence query instead of repeated counts.
  - A changed upstream file is no longer re-imported over local turns that were not uploaded yet. The local copy is kept and uploaded on the next flush.
  - A new delegation flushes early only after a recorded flush failure. Two clients alternating their delegations no longer upload on every turn.
  - A boot that fails after opening the database closes it and leaves the object re-bootable: one connection, and the alarm boots again. An owner copy that is not a database leaves the object empty instead of bricking it.
  - Session titles are generated in the background, bounded by a 15 s timeout and by the turn's abort, so `done` and the Matrix reply no longer wait for them.
  - Fewer storage writes per request and per turn. The last access is kept in memory and persisted at most hourly (the idle check reads both), the delegation is stored only when it changes, the dirty mark and flush deadline are written once per debounce window, and the user's Matrix id is cached in memory.
  - A turn build that fails part-way no longer leaves its 10-minute deadline timer or an abort entry behind.
  - Runs that no admission handler can see are recorded as agent turns from the start. The two run-row rewrites per turn are gone.
  - The Blocksync homeserver lookup is bounded at 3 s.
  - A channel direct read no longer mirrors from the object, so a gateway failure no longer surfaces as an unhandled rejection.
  - A zero-turn copy remembers that no usable legacy copy exists, so later boots skip the gateway round trips.
  - Deleting a session ends its running, queued and recovering runs before the rows go.
  - Blob compaction marks the copy dirty when its closing vacuum rewrote the file.
  - `POST /messages` validates the type of every field it reads (a wrong type is a 400, not a failed turn).
  - The exact turn time rides on the user's message (recorded under `turn_time_note`) and the system prompt carries only the date. A supplied-context task's input stays exactly as supplied. Session titles and memory indexing read the user's own words without the note.
  - The summariser's budget is bounded by its own (routing) model's window, the capability router gets its hidden set lazily plus the turn's capability check, and the OpenRouter catalogue refresh is kept alive with `waitUntil`.
  - The alarm uses the next wake time the task tick reports. A failed recovery start on the heartbeat path no longer rejects the alarm, and expired `blob:` entries are swept a page per tick without delaying an idle wipe.
  - Matrix media downloads stop when the turn's signal aborts. Text that `view_attachment` extracted is cached per session and deleted with the session.
  - A channel turn no longer checks its binding twice, and only queued or recovered channel attempts check it again.
  - A turn's usage is written with the run's terminal status, so a turn writes its run row twice: when it starts and when it ends.
  - A legacy Matrix copy that could not be read is looked for again on the next boot instead of being recorded as absent.
  - The expired-blob sweep starts at most hourly per object (it keeps paging while a sweep is under way).
  - `POST /messages` treats `null` in an optional field as absent.
  - `POST /debug/storage/reset` boots a user object that never booted, for the authenticated caller and with the delegation the request carries.

- Updated dependencies [[`77012a8`](https://github.com/ixoworld/qiforge/commit/77012a8ef4ba6f2c5b7403635a1e6d232510cc69), [`f3e0da2`](https://github.com/ixoworld/qiforge/commit/f3e0da21f2608a837224479c3eb19a8ca7582315), [`9bb456a`](https://github.com/ixoworld/qiforge/commit/9bb456a87f161d4fd787f91b16ea6cda13226a1c), [`1784717`](https://github.com/ixoworld/qiforge/commit/178471743ffb29423b4acd4b6ee58dc9881ffcc2), [`b76ae15`](https://github.com/ixoworld/qiforge/commit/b76ae153427cd88498917747d7c471f89bc8c065), [`a79a670`](https://github.com/ixoworld/qiforge/commit/a79a6700f037f5591ae82f104365d8a22ea6152e), [`dc0950a`](https://github.com/ixoworld/qiforge/commit/dc0950a28ba704af22fe3e127584845bba87b07d), [`e40dc1c`](https://github.com/ixoworld/qiforge/commit/e40dc1cfa5efd5c099b424ee10f8c9a30eddbf50), [`3d8ad32`](https://github.com/ixoworld/qiforge/commit/3d8ad32de0a7040595f32298de442cd811bfc4ba), [`77012a8`](https://github.com/ixoworld/qiforge/commit/77012a8ef4ba6f2c5b7403635a1e6d232510cc69)]:
  - @ixo/common@1.6.0
  - @ixo/ixo-transaction@0.1.0
  - @ixo/ucan@2.2.1

# Configuration and deployment

The complete, runnable reference is
[`apps/qiforge-workers-example`](../../../apps/qiforge-workers-example):
`wrangler.jsonc` (single-script layout, local harness),
`wrangler.devnet.jsonc` + `wrangler.gateway.devnet.jsonc` (the two-script
layout of the devnet oracle) and `.dev.vars.example`.

## Wrangler config

Both scripts need:

- `compatibility_flags: ["nodejs_compat"]`, a `compatibility_date` of
  2026-07-15 or later, `observability.enabled`.
- `"minify": true` and `"keep_names": true`. The runtime ships TypeScript
  source and the oracle's own `wrangler deploy` bundles it, so only the
  oracle's config can minify it. Unminified, the isolate's heap is already
  at 92–96 MB of its 128 MB after boot, before the first turn (the
  example's oracle script in local workerd; 65 MB minified), and long
  threads reset the isolate. `keep_names` is wrangler's default; keep it, because LangChain
  and the checkpoint serializer read class names. Numbers and details:
  [operations.md, "Isolate memory"](./operations.md#isolate-memory-minify-the-bundle).
- `alias`: `@matrix-org/matrix-sdk-crypto-wasm` →
  `@ixo/matrix-bot-workers-sdk/crypto-wasm-shim` (the crate's stock entry
  points cannot load on workerd; the shim imports the `.wasm` as a build-time
  `CompiledWasm` module and matrix-js-sdk resolves through it). The oracle
  script also aliases `jsdom` to the runtime's linkedom shim
  (`src/plugins/editor/jsdom-shim.ts`) for the editor plugin.
- `limits.cpu_ms: 300000` on the gateway script: the SDK's keep-alive alarm is
  one long invocation (a 5-minute hold while active) and a first boot runs
  the crypto init; both exceed the default 30 s DO CPU cap.
- Durable Object bindings `USER_ORACLE` (`UserOracleDO`) and `MATRIX_GATEWAY`
  (`MatrixGatewayDO`), both SQLite-backed (`new_sqlite_classes`).
- A cron trigger (`*/5 * * * *`) on whichever script hosts the gateway: the
  keep-alive safety net for its sync loop.
- With `ARTIFACT_BUCKET` bound, a cron trigger on the script that binds it
  (the oracle script in a gateway split; daily is enough): its tick sweeps
  expired artefact share copies. In the single-script layout the gateway's
  cron already covers it. The gateway script's cron never sweeps.
- A Cloudflare `ratelimits` binding named `RATE_LIMIT` on the oracle script
  (the example uses 100 requests / 60 s). The shell enforces it per
  authenticated user DID, so co-located users never share a bucket and a
  leaked token cannot burn unbounded LLM spend; a channel turn is counted
  as soon as its invocation proves the user, before the Auth Hub call. The
  unauthenticated routes that cost work are limited per client IP
  (`cf-connecting-ip`): the artefact data route, socket.io upgrades,
  `GET /matrix/status`, `POST /matrix/start` and, when the oracle publishes
  it, the anonymous `/mcp` endpoint (every request, before the origin check;
  over the limit it answers `429`). Every key is
  `<ORACLE_DID>|<scope>|<subject>` (`rateLimitKey`, scopes `user`,
  `artifact`, `socket`, `status`, `start`, `mcp`), and the
  binding's `namespace_id` must be unique per oracle on the account:
  bindings that share a `namespace_id` share their counters, even across
  Workers. No binding = no limiting (local harness). Pair it with a WAF
  rate-limiting rule at the edge for unauthenticated flood protection.
- Optionally a Workers AI binding named `AI` (`"ai": { "binding": "AI" }`)
  when the oracle uses [Decisions](#decisions) with
  `DECISION_PROVIDER=cloudflare-jev`: the binding authenticates implicitly, so
  no Cloudflare account credentials are needed. Leave it off otherwise.
- Optionally a Cloudflare Images binding named `IMAGES`
  (`"images": { "binding": "IMAGES" }`, on the oracle script in a gateway
  split): an image sent natively to a model (in the turn, through
  `view_attachment` and by the attachment recall) with either side over
  1568 px is first downscaled to fit 1568 × 1568 px (aspect ratio kept, so
  the long edge is 1568 px) as a JPEG at quality 82
  (`src/attachments/resize.ts`), so a phone photo or a tall screenshot rides
  in the request at a few hundred KB instead of several MB. Its dimensions
  are read with the binding's `info()` (not billed); only a larger image is
  transformed, and `scale-down` never enlarges. JPEG, PNG, WebP and GIF
  (first frame) are resized; SVG, BMP, TIFF, HEIC and the rest are sent as
  they are, and the sandbox always keeps the original. An image the binding
  reports as malformed (errors 9412, 9520, 9523), one over 12,000 px a side
  or 50 megapixels (never transformed), and one over 1568 px whose
  transformation fails come back `dropped` (one warning per image) and are
  not sent natively. Without the binding, or when `info()` fails for another
  reason (dimensions unknown), the image is sent unchanged. Cost:
  Cloudflare Images bills $0.50 per 1,000 unique transformations a month
  after the first 5,000, which are free; each resized image is one (a
  recalled image is kept transformed for the next turns, see
  [operations](operations.md)). `wrangler dev` runs a low-fidelity local
  version of the binding (no charges); `wrangler dev --remote` matches
  production.
- Optionally a Workers Analytics Engine dataset named `DO_SIZE_ANALYTICS`
  on the script that holds `UserOracleDO` (the oracle script in a gateway
  split): each user object writes its own SQLite size, so the monitor can
  alert on the largest object against the 10 GB cap
  ([operations](operations.md#durable-object-size-points)). The dataset is
  named after the script: `do_sizes_` + its `name` with every `-` as `_`.
  For a script named `ixo-companion-mainnet`:

  ```jsonc
  "analytics_engine_datasets": [
    { "binding": "DO_SIZE_ANALYTICS", "dataset": "do_sizes_ixo_companion_mainnet" },
  ],
  ```

  A script that already binds `OPS_ANALYTICS` adds the entry to the same
  array. The dataset is created on its first write. On a Cloudflare account
  where Analytics Engine is not enabled, `wrangler deploy` of a script with
  any `analytics_engine_datasets` binding fails with
  `[code: 10089] You need to enable Analytics Engine`
  ([workers-sdk#9312](https://github.com/cloudflare/workers-sdk/issues/9312));
  enable it in the dashboard first. Unbound: nothing is written.

- The other optional bindings are described with their feature below: the
  R2 buckets `TIER_BUCKET` ([storage](#storage)) and `ARTIFACT_BUCKET`
  ([chat delivery](#chat-delivery-and-artefacts)), the `FEEDBACK_RATE_LIMIT`
  rate limiter ([feedback](#anonymous-response-feedback)) and the `AUTH_HUB`
  service binding ([channels](#channels-ingress)).

### Two scripts and migrations

The gateway's own script binds `MATRIX_GATEWAY` locally and `USER_ORACLE`
with `script_name: <oracle script>`; the oracle script binds `MATRIX_GATEWAY`
with `script_name: <gateway script>` and must not declare the gateway class
itself. Deploy order on a fresh deployment: gateway script, its secrets,
then the oracle script. An upgrade that changes the RPC between the two
scripts says so in its changeset and in [operations](operations.md) (the
Matrix media reads, for example, need both scripts from the same release:
see "Media never sits in the gateway").

Two migration histories exist in the devnet config and both matter when
reusing it:

1. **Splitting a single-script deployment.** The gateway script's first
   migration is a `transferred_classes` entry (`from_script: <oracle
script>`), which moves the existing `MatrixGatewayDO` namespace — crypto
   snapshot, device identity, caches — into the new script, so the bot keeps
   its device. The oracle script keeps its `new_sqlite_classes` migration as
   history.
2. **Re-creating the gateway namespace.** Moving the gateway onto
   `@ixo/matrix-bot-workers-sdk` changed the object's storage layout, so the
   devnet gateway was wiped through a `v2` `deleted_classes` + `v3`
   `new_sqlite_classes` pair. Cloudflare refuses `deleted_classes` while any
   binding still references the class, including the oracle script's
   cross-script one, so it takes four deploys: the oracle script without the
   `MATRIX_GATEWAY` binding, the gateway script with the delete migration
   (its own binding removed), the gateway script with the new-class
   migration and binding, then the oracle script with its binding restored.
   The bot boots as a fresh device; retire the previous devices by hand
   (see [operations](operations.md#devices-and-rotation)). Any other
   deployment that still carries pre-SDK gateway objects needs the same
   sequence.

## Dependencies

The editor chain (`@ixo/editor`, `@ixo/matrix-crdt`, `@blocknote/*`,
`y-prosemirror`, `y-protocols`) and the runtime's own editor and flows
plugins hand `Y.Doc`s to each other, so a Workers bundle must contain exactly
one copy of `yjs`. A second copy makes yjs log `Yjs was already imported` at
isolate boot and breaks the `instanceof` checks the CRDT libraries rely on.
`@ixo/editor` 6.0.1 pins `yjs` 13.6.27 exactly while everything else resolves
to 13.6.32, which is enough to split the bundle. This repo collapses it with a
pnpm override (`pnpm-workspace.yaml` → `overrides.yjs`) and the runtime
declares the same exact version. **Every app built on the runtime has to
carry the same override** until `@ixo/editor` widens its pin — pnpm does not
inherit overrides from a dependency:

```yaml
# pnpm-workspace.yaml (or "pnpm": { "overrides": { … } } in package.json)
overrides:
  yjs: '13.6.32'
```

Verify after `pnpm install`: the bundle from
`wrangler deploy --dry-run --outdir <dir>` must contain the string
`Yjs was already imported` exactly once (yjs embeds it once per copy).
`lib0`, `y-protocols` and `@ixo/matrix-crdt` already resolve to single
copies.

LangSmith before 0.6.0 can trust public prompt pulls implicitly
(CVE-2026-45134). The runtime and `@ixo/common` depend on `langsmith`
`^0.11.8`, and this repo also forces every other path (LangChain's own
dependency on it) onto the patched line with a second override. pnpm does
not inherit it either, so an app that wants the same guarantee for its
transitive copies carries it too, and checks with `pnpm why langsmith`:

```yaml
overrides:
  'langsmith@<0.6.0': '^0.6.0'
```

## Environment

Non-secret values go in `vars`; secrets through `wrangler secret put` (or
`.dev.vars` under `wrangler dev`). The gateway script needs only the
identity, auth and Matrix groups plus `LOG_LEVEL`. Plugins read their own
variables (e.g. `MEMORY_MCP_URL`, `FIRECRAWL_MCP_URL`, `SANDBOX_MCP_URL`,
`DOMAIN_INDEXER_URL`, `SKILLS_CAPSULES_BASE_URL`, `COMPOSIO_*`,
`IXO_TRANSACTION_*`, `IXO_CHAIN_TOOLS`, `CHAIN_REST_URL`, `IXO_CHAIN_IBC_DENOMS`, `IXO_NAMES_URL`, `IXO_NAMES`) through the same
object; each plugin's `configSchema` is
the reference. Two plugin keys gate money: `POD_CREATOR_ALLOW_MAINNET`
(default `false`) must be `'true'` before the POD Creator plugin prepares a
mainnet creation batch — with `NETWORK` at its `mainnet` default and the flag
unset, the create path refuses ([pod-creator](pod-creator.md)). The POD
Creator also reads `POD_CREATOR_RELAYER_NODE_DID` (optional entity DID
`did:ixo:entity:<32 hex>`: the relayer node a created POD names; default the
relayer each network's Portal names on the domains it creates — mainnet
`did:ixo:entity:47d9c64891e77cb8e588d33b83ab3042`, testnet
`did:ixo:entity:3d079ebc0b332aad3305bb4a51c72edb`, devnet
`did:ixo:entity:ac12c6f8f299071eb24f2a10591d7ab7`; the mainnet Portal lists
only entities of its relayer), `POD_CREATOR_PORTAL_URL` (optional URL: the
Portal a confirmed POD is linked in, `<url>/domain/<did>/overview`; default
devnet `https://dev.portal.qi.space`, testnet `https://test.portal.qi.space`,
mainnet `https://portal.qi.space`) and, as siblings, `CHAIN_REST_URL` and
`DOMAIN_INDEXER_URL` (the indexer asked to index a POD's domain card); the opt-in
wallet-signing plugin's variables, including `IXO_TRANSACTION_ALLOW_MAINNET`,
are described in [ixo-transaction](ixo-transaction.md#configuration). The
`IXO_TRANSACTION_CHAIN_ID_DEVNET` / `_TESTNET` / `_MAINNET` chain ids are
declared by both wallet-signing plugins (the same schema objects, so the
boot does not report them as a collision): one set of variables names the
chain for `sign_ixo_transaction` and for the POD Creator's
`request_pod_signature`, whichever plugins the oracle loads.

### Identity and auth

| Variable                              | Required   | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ORACLE_NAME`                         | yes        | Display name (device names, replies).                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `ORACLE_DID`                          | yes        | UCAN audience — the DID users address invocations and delegations to; routes user objects.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `ORACLE_ENTITY_DID`                   | for memory | The oracle's on-chain domain entity DID (`did:ixo:entity:` followed by 32 lower-case hex characters). Forms the oracle half of the user ↔ oracle room alias and names the oracle in feedback and room events (those fall back to `ORACLE_DID`). Required when the memory plugin is loaded: the Memory Engine keys every memory space by it, so the boot fails without a well-formed one, and the engine never receives the `ORACLE_DID` fallback. See [Memory engine contract](#memory-engine-contract). |
| `NETWORK`                             | no         | `mainnet` / `testnet` / `devnet`; picks defaults for the VFS and UCAN store URLs.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `BLOCKSYNC_GRAPHQL_URL`               | yes        | Blocksync GraphQL endpoint for `did:ixo` key resolution and users' homeserver lookup.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `UCAN_AUTH_MAX_TTL_SECONDS`           | no         | Maximum lifetime accepted for a user auth invocation (default 900).                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `UCAN_ALLOW_BARE_DELEGATION_AUTH`     | no         | `true` lets an `x-ucan-delegation` without an invocation authenticate (the legacy fallback, logged per HTTP request and per socket CONNECT as `[auth] … authenticated with a bare delegation`). Off by default: requests must carry a UCAN invocation.                                                                                                                                                                                                                                                   |
| `UCAN_REAUTH_PROMPT_THROTTLE_SECONDS` | no         | Minimum time between two `delegation_required` prompts a Matrix turn posts for one user without a usable delegation (default 21600 = 6 h; anything not a positive number keeps the default). See [operations](operations.md#best-effort-room-posts).                                                                                                                                                                                                                                                     |
| `ORACLE_SIGNING_MNEMONIC`             | no         | Ed25519 mnemonic the oracle signs downstream UCAN invocations with (secret). Unset = read from the account room like the Node runtime (needs `MATRIX_ACCOUNT_ROOM_ID` + `MATRIX_VALUE_PIN`; see first-time setup).                                                                                                                                                                                                                                                                                       |

### Matrix

| Variable                          | Required | Meaning                                                                                                                                                                                                                                            |
| --------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MATRIX_BASE_URL`                 | yes      | Homeserver base URL of the bot account.                                                                                                                                                                                                            |
| `MATRIX_ORACLE_ADMIN_USER_ID`     | yes      | The bot's Matrix user id.                                                                                                                                                                                                                          |
| `MATRIX_ORACLE_ADMIN_PASSWORD`    | yes      | The bot's password (secret). The gateway logs its own device in with it and mints a second, crypto-less device for plugins. No access token.                                                                                                       |
| `MATRIX_RECOVERY_PHRASE`          | no       | SSSS recovery passphrase (secret): lets a fresh device restore room keys from the account's key backup. The literal value `secret` is unset.                                                                                                       |
| `MATRIX_HOMESERVER_NAME`          | no       | Server name for room aliases when a user's DID document names none (default: the bot user id's server).                                                                                                                                            |
| `MATRIX_ACCOUNT_ROOM_ID`          | no       | The oracle's account room, where the CLI published the P-256 encryption key; needed for per-room secrets.                                                                                                                                          |
| `MATRIX_VALUE_PIN`                | no       | PIN the published private key is encrypted with (secret).                                                                                                                                                                                          |
| `MATRIX_SEND_RATE_PER_SECOND`     | no       | Outgoing-message pacing, see below (SDK default 3).                                                                                                                                                                                                |
| `MATRIX_SEND_BURST`               | no       | Token-bucket burst (SDK default 40; keep below the server's `burst_count`).                                                                                                                                                                        |
| `MATRIX_SEND_CONCURRENCY`         | no       | Parallel sends across rooms and the encryption gate (SDK default 4; devnet 6).                                                                                                                                                                     |
| `MATRIX_TURN_CONCURRENCY`         | no       | Room turns in flight at once in the gateway (default 4).                                                                                                                                                                                           |
| `MATRIX_RECYCLE_AFTER_SENDS`      | no       | Opt-in planned restart of the gateway bot after this many sends, once idle (default 0 = off; see [operations](operations.md#instance-changes-memory-recycle)).                                                                                     |
| `MATRIX_HOT_ROOMS`                | no       | Rooms kept fully built in memory (SDK default 64; idle rooms are released after 10 minutes).                                                                                                                                                       |
| `MATRIX_BACKFILL_MAX_EVENTS`      | no       | Cap on events replayed per room after a restart (SDK default 0 = unbounded).                                                                                                                                                                       |
| `MATRIX_SYNC_TIMELINE_LIMIT`      | no       | Gateway memory guard: events per room per `/sync` batch (SDK default 30).                                                                                                                                                                          |
| `MATRIX_SYNC_BYTES_CAP`           | no       | Gateway memory guard: largest `/sync` response held in memory (SDK default 16 MiB; `0` = no cap). Over it the batch is re-requested at timeline limit 1 and busy rooms catch up through `/messages`.                                               |
| `MATRIX_CATCHUP_PAGE_SIZE`        | no       | Gateway memory guard: events per catch-up `/messages` page (SDK default 100).                                                                                                                                                                      |
| `MATRIX_PAGE_BYTES_CAP`           | no       | Gateway memory guard: largest catch-up page held in memory (SDK default 10 MiB; `0` = no cap); a bigger page is refused unread and fetched again smaller, down to one event.                                                                       |
| `MATRIX_MAX_DECRYPT_BYTES`        | no       | Gateway memory guard: refuse to decrypt an event whose ciphertext is larger than this (SDK default 0 = off).                                                                                                                                       |
| `MATRIX_BACKUP_BULK_RESTORE`      | no       | `true`: on a device's first start restore every room key the key backup holds in one go, capped by `MATRIX_BACKUP_BULK_RESTORE_MAX_KEYS` (SDK default 5,000; a larger backup is skipped). Default off: keys are fetched from the backup on demand. |
| `MATRIX_KEEPALIVE_FUSE_MS`        | no       | Gateway keep-alive fuse: the alarm is re-armed this far ahead while the object works, so a host drain brings it back within the fuse (SDK default 10 s, floor 2 s, `0` = off).                                                                     |
| `MATRIX_GROUP_ROOMS`              | no       | Gateway: what the bot does in a room with more than two members — `silent` (default: never speaks there), `gate` (the Node group-chat lane), `answer` (every room is direct). See [operations](operations.md#rooms-group-chats).                   |
| `GROUP_CHAT_ACTIVE_THREAD_TTL_MS` | no       | Gateway: how long a thread the bot answered in stays "active" (default 30 min, min 1 min).                                                                                                                                                         |
| `GROUP_CHAT_REQUIRE_POWER_LEVEL`  | no       | Gateway: extra minimum power level the bot needs before posting in a group room (default 0 = the room's own threshold).                                                                                                                            |
| `GROUP_CHAT_ROOM_INFO_TTL_MS`     | no       | Gateway: how long room membership, the direct-room flag and display names stay cached (default 30 min, min 1 min).                                                                                                                                 |

### Storage

| Variable                   | Required | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OWNER_STORE`              | no       | Unset = the IXO VFS is the system of record (Matrix media read once as legacy). `matrix` forces legacy room-media storage — local harness only.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `VFS_BASE_URL`             | no       | IXO VFS worker (defaults per `NETWORK`). Setting it explicitly also activates the vfs plugin.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `UCAN_STORE_URL`           | no       | UCAN store worker the vfs plugin's file tools read their grant from (defaults per `NETWORK`). The owner copy never uses it — it mints from the user's delegation.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `CHUNK_CACHE_BYTES`        | no       | Per-object budget of clean 64 KiB chunks kept in memory (default 4 MiB, 1–64 MiB, `8m` / `8192k` accepted); `GET /debug/storage` reports hit/miss counters.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `TIER_BUCKET`              | no       | **Binding**, not a var: `"r2_buckets": [{ "binding": "TIER_BUCKET", "bucket_name": "<oracle>-tier" }]`. Turns on the [R2 page tier](architecture.md#r2-page-tier): chunks no turn touched for two days move out of DO storage into 1 MiB R2 segments under the object's id, and the per-user size limit becomes R2's (none in practice). **Absent = the pre-tier behaviour: every chunk stays in the object's SQLite, with Durable Objects' 10 GB cap per user.** Create the bucket once (`wrangler r2 bucket create <name>`); never share one bucket between oracles that could carry the same object ids. |
| `TIER_HOT_BUDGET_BYTES`    | no       | Soft target for hot bytes per user object (default `16m`, 1 MiB–1 GiB); logged when a pass cannot get under it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `TIER_EVICT_AFTER_PERIODS` | no       | Periods a chunk must go untouched before eviction (default 2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `TIER_PERIOD_MS`           | no       | Length of one access-tracking period (default one day; ≥ 1000). Tests shorten it; production keeps the day.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

### Channels ingress

`POST /channels/turn` lets IXO Channels (WhatsApp, Telegram) submit a turn to the
user's oracle session; the authorization model, retries and replies are in
[channels](channels.md). Set these on the script that serves HTTP (the
oracle script in a gateway split).

| Binding or variable            | Required         | Meaning                                                                                                                                                                                                                                                                                            |
| ------------------------------ | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CHANNEL_SERVICE_DID`          | to enable        | The channel service DID allowed to invoke this deployment, or a comma-separated list of them (trimmed, empties dropped, duplicates removed). Unset or empty = the route answers `503 Channels are not configured`.                                                                                 |
| `AUTH_HUB_CHANNEL_SERVICE_KEY` | with the route   | Dedicated credential (secret) sent as `x-channels-service-key` when the runtime asks Auth Hub whether a channel binding is active. Never an operator credential.                                                                                                                                   |
| `AUTH_HUB`                     | one of these two | **Binding**, not a var: a Cloudflare service binding to Auth Hub (`"services": [{ "binding": "AUTH_HUB", "service": "<auth hub worker>" }]`). Used in preference to `AUTH_HUB_URL` when both are set.                                                                                              |
| `AUTH_HUB_URL`                 | one of these two | Auth Hub's origin when there is no service binding. Must be `https`.                                                                                                                                                                                                                               |
| `HUB_ACTIONS_ENABLED`          | no               | Set to `true` on the oracle script to enable Auth Hub action preparation (any-token bank sends included), status recovery, and the signed outcome callback route. Needs `AUTH_HUB_URL` and `AUTH_HUB_CHANNEL_SERVICE_KEY` as well (the `AUTH_HUB` binding alone is not enough). Unset is disabled. |

An oracle reached on two channels lists both gateway DIDs, for example
WhatsApp and Telegram on devnet:

```jsonc
"vars": {
  "CHANNEL_SERVICE_DID": "did:web:channels-test.dev.ixo.earth,did:web:channels-test-telegram.dev.ixo.earth"
}
```

The one `AUTH_HUB_CHANNEL_SERVICE_KEY` secret (the oracle account's Hub key)
serves every channel of the oracle; there is no key per channel.

Auth Hub signs its outcome callbacks (`POST /api/internal/actions/outcomes`)
with the `#key-0` Ed25519 key of its did:web document; there is no shared
callback secret (`AUTH_HUB_ACTION_OUTCOME_KEY` is gone, and an
`x-auth-hub-outcome-key` header the Hub still sends during the transition is
ignored). The Hub DID is derived from `AUTH_HUB_URL` (`did:web:<host>`), and
its document is read from `${AUTH_HUB_URL}/.well-known/did.json` (through
`AUTH_HUB` when bound), cached for an hour per isolate and read at most once
a minute. The signature must be for this oracle's own origin, within 300 s:
the origin of `ORACLE_PUBLIC_URL` when it is set, else the origin of the
request URL. Either way it must be the origin of the https oracle URL
registered on the Hub channel account; set `ORACLE_PUBLIC_URL` when the
Worker is reachable under more than one hostname.

Without the key, or without both `AUTH_HUB` and `AUTH_HUB_URL`, binding
validation is "not configured": a new channel turn gets `503` and nothing is
recorded, and an admitted run waits on the recovery backoff
([channels](channels.md#authorization)). Channel requests count against
`RATE_LIMIT` under the user's DID in their own budget (key
`<ORACLE_DID>|channel|<userDid>`), apart from the user's Portal requests
(`<ORACLE_DID>|user|<userDid>`); the chat lists' `GET /runs/active` poll
has a third budget (`<ORACLE_DID>|poll|<userDid>`). All use the binding's
limit.

### Chat delivery and artefacts

Turns from IXO Channels reply in chat style: a few short messages, with a browser document for anything long. Matrix rooms do so only when `MATRIX_CHAT_DELIVERY=true`. The Portal and scheduled tasks keep the whole reply. See [chat delivery](chat-delivery.md). New artefacts need a bucket and a public origin. Without them, long chat replies are split into messages, and `create_artifact` is not offered. The env schema rejects a malformed or insecure URL, a lifetime outside 1–365 days and a sweep interval outside 1–168 hours at boot; the user object also logs a warning when the bucket is bound without `ORACLE_PUBLIC_URL` (or the other way round).

| Variable                        | Required      | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MATRIX_CHAT_DELIVERY`          | no            | `true` gives Matrix room turns the chat style (one event per part, artefacts for long content). Unset = `OracleConfig.delivery.matrixChat`, which defaults to off: one plain message per reply, as before. Set it on the script that runs `UserOracleDO` (the oracle script in a gateway split). When set, it wins over the code setting.                                                                                   |
| `ARTIFACT_BUCKET`               | no            | **Binding**, not a var: `"r2_buckets": [{ "binding": "ARTIFACT_BUCKET", "bucket_name": "<oracle>-artifacts" }]`. Holds the encrypted share copies under `art/`. It never holds plaintext.                                                                                                                                                                                                                                   |
| `ORACLE_PUBLIC_URL`             | with a bucket | The oracle script's public origin, for example `https://companion.devnet.ixo.earth`. Links are `<origin>/a/<id>#k=<key>`. It must be `https`; `http` is allowed only for `localhost` and `127.0.0.1` (anything else fails boot). Without it no new artefact is made, but stored ones stay readable (`GET /artifacts/:id`, no `url`), revocable and deleted with their session.                                              |
| `ARTIFACT_VIEWER_URL`           | no            | A shared viewer page that opens links instead of the oracle's own page: the Portal's `/artifact` page on Qi.Space (`https://<portal host>/artifact`). Links become `<viewer>#a=<source>&k=<key>`; the viewer fetches `<source>/data` and decrypts in the browser. The Portal fetches only from hosts in its `NEXT_PUBLIC_ARTIFACT_SOURCE_HOSTS` (default `ixo.earth`). Unset = the built-in page, which needs nothing else. |
| `ARTIFACT_LINK_TTL_DAYS`        | no            | Link lifetime in whole days, 1 to 365 (default 30; a value outside the range fails boot). Links are bearer links until they expire: see the [link policy](../../../README.md#artefact-link-policy).                                                                                                                                                                                                                         |
| `ARTIFACT_SWEEP_INTERVAL_HOURS` | no            | Hours between full sweeps of expired share copies, 1 to 168 (default 24; a value outside the range fails boot). The sweep runs on the cron tick of the script that binds `ARTIFACT_BUCKET`; between sweeps a tick costs one R2 read.                                                                                                                                                                                        |

The runtime removes share copies nobody opened itself: the cron tick of the script that binds the bucket sweeps `art/` and deletes every copy whose `expiresAt` has passed (see [operations](operations.md#artefact-sweep)). That needs a cron trigger on that script. The data route already refuses expired copies in between. Create the bucket once:

```bash
wrangler r2 bucket create <oracle>-artifacts
```

A lifecycle rule on `art/` is now optional, as belt and braces. If you add one, set it to `ARTIFACT_LINK_TTL_DAYS + 1` days, so it never removes a copy whose link still works (31 for the default 30), and raise it whenever you raise the TTL:

```bash
wrangler r2 bucket lifecycle add <oracle>-artifacts artefact-expiry art/ --expire-days 31
```

`OracleConfig.delivery` tunes the behaviour: `matrixChat: true` gives Matrix rooms the chat style in code (`MATRIX_CHAT_DELIVERY` overrides it when set), and `limits` overrides the per-surface limits.

### LLM, tracing, BYO

| Variable                                                                                                                                                                                                                                                                                              | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OPEN_ROUTER_API_KEY` (secret), `DEFAULT_MODEL`, `MODEL_PRICE_MARKUP`, `MAIN_REASONING_EFFORT`, `OPENROUTER_MAIN_FALLBACKS`, `OPENROUTER_PROVIDER_ORDER`                                                                                                                                              | Platform model configuration; `LLM_PROVIDER=nebius` with `NEBIUS_API_KEY` for self-hosted models. Platform models and the API-key BYO lanes always call Chat Completions (`ChatOpenAICompletions`), whatever the model id: `ChatOpenAI` would send any id containing `gpt-5.6` to the Responses API. Only the ChatGPT-subscription lane uses the Responses API. Each model call asks for a role (`OPENROUTER_MODEL_MAP` / `NEBIUS_MODEL_MAP` in `src/core/llm.ts`, `BYO_ROLE_MODELS` for BYO turns): `main` is the reply model (`DEFAULT_MODEL`, a per-request choice, or the BYO model; `MAIN_REASONING_EFFORT` applies to it alone; on OpenRouter it carries the fallback list `OPENROUTER_MAIN_FALLBACKS` (default `google/gemini-3.1-flash-lite`, then `google/gemini-2.5-flash-lite`, both 1,048,576-token windows; set the env var to a comma-separated list, or `none`) and, for a model that is not GPT-5.6, `provider.sort: 'latency'`. Every call to a GPT-5.6 model, on any role, goes to OpenAI, then Azure (`OPENROUTER_PROVIDER_ORDER`, a comma-separated list of provider slugs or `none`, replaces this for the deployment's default model), which keep the prompt cache ([operations](operations.md#turns-context-budgets)); `summarizer`, which condenses a long history, is always that same model on the same lane, so a BYO turn's history is summarized on the user's own provider and key (on OpenRouter it gets the helper calls' `medium` reasoning effort, not `MAIN_REASONING_EFFORT`); `routing` stays the cheap helper for the capability router and other one-shot helper calls: `openai/gpt-oss-120b` on OpenRouter, `Qwen/Qwen3-30B-A3B-Instruct-2507` on Nebius, and the provider's `BYO_ROLE_MODELS` entry on a BYO turn. A call to an `anthropic/…` model on OpenRouter also carries a top-level `cache_control` that turns on Anthropic's prompt cache ([operations](operations.md#turns-context-budgets)). |
| `CHANNEL_BUSY_REPLY`                                                                                                                                                                                                                                                                                  | The short message a channel user (WhatsApp) gets when their turn failed because the model could not be reached, at most once per chat per 10 minutes ([operations](operations.md#channel-turns-the-model-could-not-answer)). A plugin's `channelFailureReply` comes first (e.g. in the person's language). Default: "Sorry, I'm a bit busy right now. Please try again in a few minutes."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `TURN_RECURSION_LIMIT`                                                                                                                                                                                                                                                                                | LangGraph steps one turn may take (a model call, a batch of tool calls, a middleware hook each count) before it fails with `GraphRecursionError`. Default 600, three times the Node runtime's hard-coded 200. With the bundled middleware stack a tool-call round trip costs about 6 steps (measured on devnet: 60 failed after 10 chained calls), so 600 is roughly 100 chained tool calls; raise it for oracles whose turns chain more, lower it to cap runaway loops.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `RUN_KEEPALIVE_MS`, `RUN_SEGMENT_FLUSH_MS`, `RUN_SEGMENT_BYTES`, `RUN_RECOVERY_ATTEMPTS`, `RUN_RECOVERY_TOTAL_ATTEMPTS`, `RUN_RECOVERY_DELAYS_MS`, `TURN_MULTITASK_DEFAULT`                                                                                                                           | Durable runs (see [operations](operations.md#turns-durable-runs)): the keep-alive alarm horizon while a run executes (default 20000 ms), how often the streamed output is packed into SQLite (2000 ms / 16384 bytes), how many consecutive recovery attempts without progress a reset run gets before it is closed as interrupted (4), how many recoveries a run gets in all, progress or not (8; this ends a turn that resets the object on every step), the delay before each attempt (`5000,15000,30000,60000`), and what a new message does to a run already active on its session (`interrupt`, or `enqueue`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `MODEL_CONTEXT_TOKENS`, `MODEL_CONTEXT_OVERRIDES`                                                                                                                                                                                                                                                     | Context windows (see [operations](operations.md#turns-context-budgets)): the window for a model no source knows (default 100000, min 16000) and optional per-model windows as `model=tokens,…` (`openai/gpt-5.6-luna=400000`). Neither is needed: a window resolves, first hit wins, from a window learned from the provider (a "too long" error naming a smaller limit, kept permanently), the override, the live OpenRouter `/models` listing (3 s timeout, 60 s back-off after a failure), the runtime's built-in table (`BUILTIN_CONTEXT_WINDOWS` in `src/core/llm.ts`: every curated catalog model's `contextTokens` plus every other model id the runtime sends — the role maps, Nebius and the BYO models; origin `builtin`), and only then the default.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `CONTEXT_SUMMARIZE_FRACTION`, `CONTEXT_SUMMARIZE_MAX_TOKENS`, `CONTEXT_PRUNE_FRACTION`, `CONTEXT_PRUNE_MAX_TOKENS`, `CONTEXT_RESULT_CAP_FRACTION`, `CONTEXT_RESULT_CAP_MAX_CHARS`, `CONTEXT_REQUEST_FRACTION`, `CONTEXT_OUTPUT_RESERVE_TOKENS`, `CONTEXT_KEEP_MESSAGES`, `CONTEXT_SUMMARIZE_MESSAGES` | Fractions of the model's window at which the history is summarized (0.6, at most 200,000 tokens), old tool results are pruned from the request (0.35, at most 100,000 tokens), one tool result is capped (0.12, ×4 chars, never above the ceiling of 64,000 chars — a million-token window does not make a half-megabyte tool result useful; the rest is reachable through `read_result`), and a request is refused (0.95, minus the reply reserve of 8000 tokens, at most a quarter of the window); the recent messages the summarizer keeps verbatim (10); and an optional message-count trigger on top of the token one (unset: tokens only). The ceilings in tokens are about cost, not fit: they keep a large window from re-sending a thread that long ago stopped being worth it, below the 272,000 prompt tokens where `gpt-5.6-luna` doubles its price. The summary is written by the turn's main model (the `summarizer` role), so only the main model's window counts: the summarizer reads at most the request cap less 4000 tokens for its prompt, and summarizing starts at the smallest of the summarize fraction of the window, its ceiling, the request cap and that summary input, so the earlier summary is never dropped unread (a 1,050,000-token window summarizes at 200,000; the summary-input bound only binds below a window of about 34.3k, e.g. 32k summarizes at 18,400).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `CONTEXT_CACHE_COLD_MS`, `CONTEXT_STALE_RESULT_TURNS`, `CONTEXT_PLUGIN_IDLE_TURNS`                                                                                                                                                                                                                    | What a cold turn may change. A turn is cold when it opens this long after the thread's last activity (default 2,100,000, 35 minutes: on `gpt-5.6-luna` a prefix left idle for 20 minutes still hit and one left for 35 missed); the provider's prompt cache is gone by then, so changing the request's prefix costs nothing, while the same change on a warm thread is a full miss. On a cold turn, tool results older than the last `CONTEXT_STALE_RESULT_TURNS` finished turns (2; 0 keeps them all) leave the request as one-line stubs `read_result` reads back, capabilities none of the last `CONTEXT_PLUGIN_IDLE_TURNS` turns touched (3; 0 keeps them all) are unloaded, and a channel thread adopts the room's newer user context. See [operations](operations.md#turns-context-budgets). `CONTEXT_CACHE_COLD_MS=0` makes every turn cold.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `TOOL_RESULT_TTL_HOURS`, `TOOL_RESULT_R2_MIN_BYTES`                                                                                                                                                                                                                                                   | Saved tool results (the whole text behind a capped result): lifetime (24) and the size from which they go to the R2 tier bucket instead of the object's SQLite (1000000; 65536 … 1500000).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `LANGSMITH_TRACING`, `LANGSMITH_API_KEY`, `LANGSMITH_PROJECT`, `LANGSMITH_ENDPOINT`, `LANGSMITH_TRACED_DIDS`                                                                                                                                                                                          | Global (`'true'`) or per-DID allowlist tracing (`*` = everyone). Read from the Worker `env` only. LangChain's own `process.env` switches (`LANGSMITH_TRACING`, `LANGCHAIN_TRACING`, `LANGSMITH_TRACING_V2`, `LANGCHAIN_TRACING_V2`) are removed from `process.env` when the isolate loads, so setting any of them never attaches LangChain's unredacted default tracer; set only these variables. A traced run uploads no `process.env` values and no runtime block (`omitTracedRuntimeInfo`), and its error text and metadata pass the signed-link redaction. Setup, cost and the choice between LangSmith and IXO Traces: [tracing](tracing.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `TRACES_API_KEY` (secret), `TRACES_ENDPOINT`, service binding `TRACES`, `TRACES_TRACED_DIDS`                                                                                                                                                                                                          | IXO Traces, the turn tracer: one finished turn per request, sent after the reply. On exactly when `TRACES_API_KEY` and `TRACES` or `TRACES_ENDPOINT` are set; both tracers can run. Traces the users LangSmith's rule selects (`LANGSMITH_TRACING=true` = everyone, else the `LANGSMITH_TRACED_DIDS` list; neither set = everyone) unless `TRACES_TRACED_DIDS` is set: `*` = everyone, a comma-separated DID list = only those (matched like `LANGSMITH_TRACED_DIDS`). Setup: [tracing](tracing.md); internals: [IXO Traces](#ixo-traces-turn-tracer).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `BYO_LLM_ENABLED`                                                                                                                                                                                                                                                                                     | `'true'` enables the bring-your-own-credential lane (`/byo-llm/*`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `BYO_CHATGPT_BACKEND_URL`, `BYO_CHATGPT_PROXY_AUTH_TOKEN`, `BYO_CHATGPT_CLIENT_ID`                                                                                                                                                                                                                    | ChatGPT-subscription backend proxy (required on Cloudflare, see operations), its optional gate token, OAuth client id override.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

### Decisions

Bounded semantic Decisions (`getDecisions` / `ctx.decisions`). The provider
`DECISION_PROVIDER` selects is registered under that value as its id
(`cloudflare-jev` / `openrouter-jev`) and is the default provider.
`createOracleWorker({ decisionProviders, decisionProviderPolicy })` registers
further host providers beside it and routes Decisions between them
(`defaultProviderId`, exact per-Decision `routes`); a caller may pick one per
evaluation with `{ providerId }`. With no provider at all every
`ctx.decisions` call rejects with `DecisionProviderUnavailableError`; with
several and neither a route nor a default for a Decision, its evaluation
rejects with `AmbiguousDecisionProviderError`. A policy naming an unknown
provider, a duplicate provider id, or `decisionProviders` together with
`decisionAdapter` fails the boot. `createOracleWorker({ decisionAdapter })`
supplies a single adapter (provider `host`) and bypasses these variables. A
Decision whose projection declares its evidence incomplete is refused with
`DecisionNotApplicableError` before any provider is called. See
`docs/architecture/decisions.md#choosing-a-provider` at the repo root.

When the turn is traced (see the LangSmith variables), every evaluation is a
`decision:<name>` span on the turn's tracer: a tool's Decision nests under the
tool, and the capability router's Decision is its own trace with the turn's
`thread_id`. See `docs/architecture/decisions.md#tracing` at the repo root.

| Variable                                                 | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DECISION_PROVIDER`                                      | `openrouter-jev` (the Jev model on OpenRouter; reuses `OPEN_ROUTER_API_KEY`), `cloudflare-jev` (Jev on Workers AI), `databricks-systemone` (a Unity Catalog model service through the Databricks AI Gateway System One route) or `databricks-ai-decide` (the managed Databricks `ai_decide` function, whose backend model Databricks may change).                                                                                                                                                                                |
| `DECISION_MODEL`                                         | Model id override. Default `typesafe/jev-1.13` on OpenRouter, `typesafe/jev` on Workers AI, `system.ai.openjev-qwen35-4b` for `databricks-systemone`. Not used by `databricks-ai-decide`.                                                                                                                                                                                                                                                                                                                                        |
| `DATABRICKS_WORKSPACE_URL`, `DATABRICKS_TOKEN` (secret)  | Required for both Databricks providers: the workspace origin (`https://<host>`, no path, query or fragment; a URL copied from the browser with `?o=…` is refused at boot) and a workspace token (sent as HTTP Basic `token:<token>`).                                                                                                                                                                                                                                                                                            |
| `DATABRICKS_AI_DECIDE_VERSION`                           | `ai_decide` function API version requested for `databricks-ai-decide` (default `1.0`, the only version Databricks currently accepts). The evaluation's `judgment.functionVersion` records the version the response reports (`metadata.version`); a response reporting a different version than requested fails the evaluation.                                                                                                                                                                                                   |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (secret) | Only for `cloudflare-jev` **without** the `AI` binding: the account and Workers AI token for the REST API. With `"ai": { "binding": "AI" }` declared in `wrangler.jsonc` the binding is used and neither is needed.                                                                                                                                                                                                                                                                                                              |
| `CAPABILITY_ROUTER`                                      | Capability router, the runtime's own Decision (requires a `DECISION_PROVIDER`). `off` (default) never evaluates; `shadow` evaluates off the turn's path and logs `[capability-router-shadow]` verdicts for accuracy measurement; `on` awaits the verdict before the first model call (one-second budget) and loads every predicted plugin on the thread, like `load_capability` without the extra call. It sends the message and the last four visible turns, cut short, to the Decision provider. Any failure preloads nothing. |
| `CAPABILITY_ROUTER_WARM_THRESHOLD`                       | The score a preload needs on a warm turn, where a wrong one costs a full cache miss (default 0.8, provisional; above 1 the router does not evaluate on a warm turn). See [architecture](architecture.md#useroracledo--one-per-user-did).                                                                                                                                                                                                                                                                                         |
| `CAPABILITY_ROUTER_COLD_THRESHOLD`                       | The score a preload needs on a cold turn (default 0.7, provisional).                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

### Channel conversation routing

`CHANNEL_SEMANTIC_ROUTING=off|shadow|on` defaults to `off` and applies exclusively to authenticated channel turns. Companion's Portal and Matrix sessions keep explicit selection. `shadow` observes asynchronously without routing; `on` applies clear assignments and produces tool-free clarification when ambiguous or unavailable. `CHANNEL_SEMANTIC_ROUTING_BINDINGS` optionally limits the mode to comma-separated test binding IDs; empty means all channel bindings. `CHANNEL_SEMANTIC_ROUTING_MIN_PROBABILITY` defaults to `0.9` (range `0.5..1`), with an additional `0.2` winner margin. Thresholds are experimental.

The router uses the existing Decision provider, with a 1.5-second evaluation budget. It never infers cancellation or approval. It is independent of `CAPABILITY_ROUTER`. See [channel routing](channel-routing.md) for the full pilot recipe, dedicated provider selection, rollback behavior, evidence, and limits.

### Anonymous response feedback

Users can send anonymous free-text feedback about one completed Agent reply
(`POST /messages/:sessionId/:messageId/feedback`). Each user can give one
feedback per reply, and it becomes one Linear issue; a retry of the same
submission never creates a second one. Off unless both the Linear key and the HMAC secret are set; then
the transcript routes advertise `capabilities.anonymousMessageFeedback` and
the client SDK shows the control. Setting only one of the two, a secret
shorter than 32 characters, a malformed id or an insecure API URL fails the
boot (`Anonymous feedback is half-configured …` / `… configuration is
invalid …`; the message names keys, never values). Set them on the script
that serves HTTP (the oracle script in a gateway split). What operators see
and what is never sent: [operations](operations.md#anonymous-response-feedback).

The runtime reads these keys in the shell. They are kept out of the
validated config plugins receive as `ctx.config`, and a plugin whose
`configSchema` declares any `FEEDBACK_` key fails the boot. A plugin HTTP
route (`getRoutes`) still receives the raw Worker env, which holds these keys
like every other binding and secret.

| Variable                     | Required        | Meaning                                                                                                                                                        |
| ---------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FEEDBACK_LINEAR_API_KEY`    | to enable       | Linear API key (secret) able to create issues in the feedback team, sent as `Authorization: <key>`. Use a key restricted to that team.                         |
| `FEEDBACK_HMAC_SECRET`       | to enable       | At least 32 characters (secret). Derives the user, session, message and IP pseudonyms. Rotating it starts new pseudonyms; old issues can no longer be grouped. |
| `FEEDBACK_LINEAR_TEAM_ID`    | no              | Linear team id (default Studio, `c781a53a-d432-469f-9c9c-2345a0f8243b`).                                                                                       |
| `FEEDBACK_LINEAR_PROJECT_ID` | no              | Linear project id (default "User Feedback from Portal", `6c1474a9-620c-4e3c-b443-0263992f3b55`).                                                               |
| `FEEDBACK_LINEAR_LABEL_IDS`  | no              | Comma-separated Linear label ids for every issue.                                                                                                              |
| `FEEDBACK_LINEAR_API_URL`    | no              | GraphQL endpoint (default `https://api.linear.app/graphql`; `http` only on localhost — the harness e2e points it at a fake).                                   |
| `QIFORGE_BUILD_VERSION`      | no              | Release or commit shown as "QiForge build" in the issue (default `unknown`).                                                                                   |
| `FEEDBACK_RATE_LIMIT`        | no, **binding** | `ratelimits` binding for the per-IP limit, e.g. `{ "name": "FEEDBACK_RATE_LIMIT", "namespace_id": "1002", "simple": { "limit": 3, "period": 60 } }`.           |

Without `FEEDBACK_RATE_LIMIT` the per-IP check uses `RATE_LIMIT` under a
feedback-only key, so it allows that binding's limit (100 a minute in the
example) per address; declare the dedicated binding to get the Node runtime's
3 a minute. With neither binding there is no per-IP limit. The per-user limit
(3 new submissions a minute) is kept in the user's object and needs no binding.

### Memory prefetch

| Variable                            | Meaning                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `USER_CONTEXT_PREFETCH`             | `on` (default) or `off`. `off` makes no first-turn memory prefetch at all; the memory tools still work. Needs `MEMORY_ENGINE_URL` (the memory plugin's engine origin), `ORACLE_ENTITY_DID` and the user's `ixo:memory` delegation; without any of them no request is made. See [First-turn memory prefetch](#first-turn-memory-prefetch).                                            |
| `USER_CONTEXT_PREFETCH_CAP_MS`      | How long a first turn waits for the prefetch. Default `4000`, `0` to `30000`. `0` never waits: the gather runs in the background and the turn uses the room's cached answer if there is one, otherwise none.                                                                                                                                                                         |
| `USER_CONTEXT_CACHE_TTL_MS`         | How long a room's result is reused by later sessions. Default `300000` (5 min), `1000` to `3600000`.                                                                                                                                                                                                                                                                                 |
| `CHANNEL_HISTORY_INDEX_DEBOUNCE_MS` | How long a channel session must be quiet after its last finished run before its new history is indexed (one upload per burst of messages). Default `180000` (3 min), `0` to `600000`; `0` indexes after every finished run. The wait is an in-memory timer that keeps the user object resident until it fires. See [channels](channels.md#quoted-replies-and-conversation-controls). |

### Action proposals

Validated action cards ([action-proposals](action-proposals.md)): a transfer
prepared from a conversation, signed by the owner in the Portal, verified on
chain. Off by default; `validateEnv` refuses the Worker when the feature is on
without its origin and RPC, or with an unsafe URL.

| Variable                                              | Meaning                                                                                                                                                                                                                |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ACTION_PROPOSALS_ENABLED`                            | `'true'` lets `prepare_action` prepare cards. Default `'false'`; reads, reconciliation, outcome polling and receipts work regardless.                                                                                  |
| `ACTION_PROPOSALS_PORTAL_ORIGIN`                      | The trusted Portal origin for `/a/<id>` links: `https`, host only, no path. Required when enabled.                                                                                                                     |
| `ACTION_PROPOSALS_RPC_DEVNET`, `_TESTNET`, `_MAINNET` | Chain RPC base URL per network for verification: `https`, no credentials, query or fragment (a `/rpc/` path is fine). Devnet or testnet required when enabled; mainnet cards are refused by policy.                    |
| `ACTION_TOPIC_PROPOSALS_ENABLED`                      | `'true'` adds the topic cards ([topic-action-proposals](topic-action-proposals.md)): discussion drafts and claim-access grants, their claims and step permits. Default `'false'`; requires `ACTION_PROPOSALS_ENABLED`. |

### asks.world

The bundled asks plugin ([asks](asks.md)) is off unless `ASKS_TOKEN_KEY`
(secret) and `ORACLE_PUBLIC_URL` are set and `NETWORK` is `mainnet`,
`testnet` or `devnet`, which picks the connector. `ASKS_WHATSAPP_RETURN_URL`
and `ASKS_ALLOWED_DIDS` are optional. The oracle script also binds
`ASKS_CONNECTIONS` to `AsksConnectionDO`, adds its migration and re-exports
the class.

### Credentials

The bundled credentials plugin
([credentials](../src/plugins/credentials/README.md)): credential checks
as a verifier at the Credentials worker and the Auth Hub's two permission
cards, in our WhatsApp and Telegram chats only. Off unless `CREDENTIALS_ENABLED=true` and
`AUTH_HUB_CHANNEL_SERVICE_KEY` (secret, the oracle account's Hub key) are
set. `AUTH_HUB_URL`, `CREDENTIALS_URL`, `SELF_API_URL` and `SELF_WEB_URL`
default per `NETWORK`; `CREDENTIALS_TRUSTED_ISSUERS` (JSON, issuers per
credential type; default Self's IdentityLevel1 issuer of the network) is
the trust anchor the tools may only narrow (a type without a list, or an
issuer outside it, is refused); `CREDENTIALS_PURPOSES` (JSON, why the oracle
asks per credential type, at most 140 characters; default "Check your <type
name>"; never model text) is optional. `credentials_check` also needs
`ORACLE_PUBLIC_URL` (its response endpoint, `POST /credentials/response/:token`,
outside UCAN auth, off unless `CREDENTIALS_ENABLED`) and the oracle's signing
key, which plugins reach only through the scoped `ctx.ucan.signJws`: the
runtime builds the JOSE header and signs only `typ` `oauth-authz-req+jwt`
(a `kid` of the oracle's DID, a JSON-object payload), so the oracle's key can
never be used to sign a UCAN for a plugin. The endpoint's per-IP limit is the
optional `CREDENTIALS_RATE_LIMIT` rate-limit binding (give it a generous
budget, e.g. 2000 a minute: the Hub answers from shared Cloudflare
addresses); without it each isolate allows 2000 calls a minute per IP.

### Chain tools

The bundled ixo-chain plugin ([chain-tools](chain-tools.md)): read-only
`get_account_balances`, `get_account_overview`, `chain_lookup` and
`describe_chain_kinds`, on-demand. It reads the chain REST gateway
(`CHAIN_REST_URL`) and Blocksync at `BLOCKSYNC_GRAPHQL_URL`, names
addresses and DIDs through the IXO Names worker (`IXO_NAMES_URL`), and
needs no delegation capability.

| Variable               | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IXO_CHAIN_TOOLS`      | `on` (default) or `off`. `off` leaves the plugin out of the oracle.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `CHAIN_REST_URL`       | Chain REST (LCD) base URL for balances, denom metadata, the overview's chain sections, the `chain` kinds of `chain_lookup` and the POD Creator's create path (owner key, transaction lookup): `https`, no credentials, query or fragment (a `/rest` path is fine). Defaults per `NETWORK`: mainnet `https://impacthub.ixo.world/rest`, testnet `https://testnet.ixo.earth/rest`, devnet `https://devnet.ixo.earth/rest`.                                                                                                                                                                                             |
| `IXO_CHAIN_IBC_DENOMS` | Optional. Verified IBC tokens for every bank coin the chain tools show (`get_account_balances`, `get_account_overview` and the `chain` and indexed kinds of `chain_lookup`), merged over the built-in ones of the oracle's `NETWORK` (mainnet: USDC from `noble-1` and from `injective-1`): a JSON object (as a string, or an object `vars` entry) `{ "ibc/<64 upper-case hex>": { "symbol": "1–20 of A–Z a–z 0–9 . -", "decimals": 0–18, "origin"?: "chain id" } }`. An entry shows that denom verified with those decimals and `origin`, without a lookup. Invalid JSON or an invalid entry fails boot validation. |
| `IXO_NAMES_URL`        | Optional. The IXO Names worker's origin (`https`, no credentials, query or fragment; a path is ignored): the `names` map of every chain tool answer is asked of `<origin>/v1/resolve`. Defaults per `NETWORK`: mainnet `https://names.ixo.earth`, testnet `https://testnet.names.ixo.earth`, devnet `https://devnet.names.ixo.earth`.                                                                                                                                                                                                                                                                                |
| `IXO_NAMES`            | `on` (default) or `off`. `off` leaves `names` out of every answer and asks the worker nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

### Oracle documents

Read by the memory plugin's `add_oracle_document` tool from the merged
config (a `[vars]` entry, not a secret); all optional, and an invalid value
falls back to the default with a warning. The document routes need
`MEMORY_ENGINE_URL` like the prefetch, and send the header
`x-oracle-entity-did` with the oracle's domain entity DID. Only a value
shaped `did:ixo:entity:` plus 32 lowercase hex digits is sent: it is
`ORACLE_ENTITY_DID` (empty counts as unset) or, when that is unset,
`ORACLE_DID` if that has the entity shape; an account DID
(`did:ixo:ixo1…`) is never sent in its place. Without such a value the
document tools answer "This oracle is not configured for domain documents
(ORACLE*ENTITY_DID missing)", make no request, and log one warning per
isolate. The engine's `ENTITY_HEADER*\*`, `ENTITY_NOT_VOUCHED`and`ENTITY_UNVERIFIED`refusals are logged at warn and shown to the model as
operator-facing sentences.`add_oracle_document`and`delete_oracle_document`
first ask the engine for the private document list (the same domain access
a write needs), so a person without access is refused before any file is
downloaded, parsed or sent to a helper model. See
[operations](operations.md#bundled-plugins-what-they-refuse).

| Variable                      | Meaning                                                                                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MEMORY_DOCUMENT_CHUNK_BYTES` | Largest part of a document in UTF-8 bytes. Default `12000`, `1024` to `16384` (the engine's default cap is 16,384).                                                                               |
| `MEMORY_DOCUMENT_MAX_CHUNKS`  | Most parts one call writes. Default `64`, `1` to `64` (the engine's per-request cap).                                                                                                             |
| `MEMORY_DOCUMENT_MAX_CHARS`   | Most characters read from one file. Default: `MEMORY_DOCUMENT_CHUNK_BYTES` × `MEMORY_DOCUMENT_MAX_CHUNKS` (768,000 with the defaults); more is refused unless the call passes `allow_truncation`. |

The engine also caps one document at 900,000 bytes of parts in total. The
runtime keeps `MEMORY_DOCUMENT_CHUNK_BYTES` × `MEMORY_DOCUMENT_MAX_CHUNKS`
within that: when the product is larger (for example 16384 × 64) the part
count is lowered to fit (54 for 16384-byte parts) and one warning is logged
per isolate. A refusal for size reports the file's size and the real limit.

### Ops and misc

| Variable                      | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SLACK_ALERT_WEBHOOK_URL`     | Slack incoming webhook (secret): one alert per whole-GB watermark as a user's working copy grows toward the 10 GB cap, and one alert when a user is started with an empty history because the key of their old Matrix checkpoint is provably gone ([operations](operations.md#old-history-whose-key-is-missing)). Every alert starts with the oracle's `NETWORK` in brackets (`[testnet] …`; nothing when `NETWORK` is unset), so a single Slack channel can be shared by all networks. |
| `ORACLE_DEBUG_ROUTES`         | `'true'` enables the `/debug/*` operator routes; every one needs a UCAN invocation, the gateway's stop and restart included. Leave off in production.                                                                                                                                                                                                                                                                                                                                   |
| `ORACLE_OPERATOR_DIDS`        | Optional, comma-separated DIDs allowed onto the gateway-wide operator routes `/debug/matrix/*` (stop, restart, abort, rotate-device, outbox, event). When set, every other authenticated caller gets 403 there. A list with an entry that is not a DID admits nobody and logs an error. Unset: any authenticated caller may use them while `ORACLE_DEBUG_ROUTES=true` — set it on any shared deployment that enables debug routes. The per-user debug routes are unaffected.            |
| `ACTION_INTERACTIONS_ENABLED` | `'true'` enables the private Companion action-card draft routes (`/action-interactions*`) and advertises `actionInteractions` on `/health` (see [action interactions](action-interactions.md)). Off by default: the routes answer `404`, except `POST /action-interactions/claim-dispatch`, which stays on so a draft written while the flag was on still protects its claim step. Also gates `taskCardMcp`.                                                                            |
| `TOPIC_DELIVERABLES_ENABLED`  | `'true'` enables the owner-only Topic deliverable routes (`/topic-deliverables/*`, see [architecture](architecture.md#topic-deliverable-api)). Off by default: the routes and the object's RPC answer `404`. Read the known limits there before turning it on.                                                                                                                                                                                                                          |
| `LOG_LEVEL`                   | `debug` / `info` / `warn` / `error` (default `info`); also the SDK's log level in the gateway.                                                                                                                                                                                                                                                                                                                                                                                          |
| `BOOT_LINT_VERBOSE`           | `'true'` logs every plugin-manifest soft warning (`[boot] [plugin] field: …`) and every example that names a tool not registered at boot, one line each. Unset: one `[boot] manifest lint: N soft warning(s) (plugin=count, …)` line and one `[boot] manifest examples: …` line per core build (once per isolate).                                                                                                                                                                      |
| `OPS_ANALYTICS`               | Optional **binding**, a Workers Analytics Engine dataset (`"analytics_engine_datasets": [{ "binding": "OPS_ANALYTICS", "dataset": "…" }]`): one data point per channel request, index `oracle-runtime` ([operations](operations.md#channel-request-metrics)). Unbound: nothing is written.                                                                                                                                                                                              |
| `DO_SIZE_ANALYTICS`           | Optional **binding**, a Workers Analytics Engine dataset named `do_sizes_<script name, - as _>` (`"analytics_engine_datasets": [{ "binding": "DO_SIZE_ANALYTICS", "dataset": "do_sizes_ixo_companion_mainnet" }]` for script `ixo-companion-mainnet`): each user object writes its SQLite size, index `UserOracleDO`, at most hourly or per 100 MB of growth ([operations](operations.md#durable-object-size-points); [wrangler](#wrangler-config)). Unbound: nothing is written.       |
| `CORS_ORIGIN`                 | Default `*`. Preflight answers carry `Access-Control-Max-Age: 7200`.                                                                                                                                                                                                                                                                                                                                                                                                                    |

### Built-in limits

Not configurable; listed so an operator knows where each refusal comes
from. Behaviour is in [operations](operations.md).

| Constant                                                                                           | Value                    | Where it applies                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MAX_TURN_BODY_BYTES`                                                                              | 256 KiB                  | `POST /messages/:id` body (413 above it, checked before the body is read; `src/shell/turn-body-cap.ts`).                                                                                                                                                                                                                                                                        |
| `DELEGATION_BODY_BYTES`, `BYO_LLM_BODY_BYTES`, `DEBUG_BODY_BYTES`                                  | 64 KiB each              | `POST /delegation`, `/byo-llm/*`, `/debug/*` bodies (`src/shell/app.ts`).                                                                                                                                                                                                                                                                                                       |
| `ABORT_BODY_BYTES`                                                                                 | 4 KiB                    | `POST /messages/abort` body.                                                                                                                                                                                                                                                                                                                                                    |
| `HANDSHAKE_DEADLINE_MS`, `MAX_PAYLOAD_BYTES`                                                       | 10 s, 1,000,000 bytes    | A socket must authenticate within the deadline; a larger text frame closes it with 1009 (`src/realtime/`).                                                                                                                                                                                                                                                                      |
| `MAX_BACKGROUND_EXECUTOR_TOOLS`, `SOCKET_ATTACHMENT_BUDGET_BYTES`                                  | 24, 2,000 bytes          | Tool names a background executor's CONNECT keeps; fewer when the socket attachment's JSON would exceed the budget (Workers caps an attachment at 2,048 bytes; `src/realtime/realtime-endpoint.ts`).                                                                                                                                                                             |
| `BLOCKSYNC_LOOKUP_TIMEOUT_MS`                                                                      | 5 s                      | One Blocksync homeserver lookup in the gateway (`src/matrix/user-homeserver.ts`); the user object bounds its own at 3 s.                                                                                                                                                                                                                                                        |
| `UNREGISTERED_CACHE_TTL_MS`                                                                        | 5 min                    | How long the gateway remembers that a DID document names no homeserver (a DID Blocksync does not know is not cached).                                                                                                                                                                                                                                                           |
| `DEFAULT_IXO_RESOLVER_TIMEOUT_MS`, `IXO_DID_RESOLUTION_CACHE_TTL_MS`                               | 3 s, 60 s                | did:ixo key resolution for UCAN validation, and how long a resolved key set is reused per isolate. The channel route keeps its own keys (`CHANNEL_KEY_FRESH_MS` 60 s, `CHANNEL_KEY_STALE_MAX_MS` 10 min for last good keys standing in for a failed lookup; [channels](channels.md#key-lookups)).                                                                               |
| UCAN store / `did.json` look-up timeout (`fetchTimeoutMs`)                                         | 10 s                     | The user object's look-up of a service delegation in the UCAN store and of a service's `did.json` (`src/do/ucan-service.ts`).                                                                                                                                                                                                                                                   |
| `MEDIA_DOWNLOAD_TIMEOUT_MS`, `DOWNLOAD_TIMEOUT_MS`                                                 | 60 s                     | The gateway's media event lookup; any attachment download.                                                                                                                                                                                                                                                                                                                      |
| `MAX_FILE_SIZE`, `MAX_TOTAL_SIZE`                                                                  | 25 MB, 50 MB             | One attachment; all attachments of a turn, both lanes together.                                                                                                                                                                                                                                                                                                                 |
| `NATIVE_DOCUMENT_MAX_BYTES`                                                                        | 20,480 bytes             | Largest document (PDF, Office) sent to a file-reading model as a native file block, decided by the downloaded length (a known declared size over it skips the native download); a larger one goes to the extract lane: helper-model text, a sandbox copy and a 500-character excerpt with its path (`src/attachments/route.ts`). The same for Portal, Matrix and channel files. |
| `RESIZE_MAX_EDGE`, `RESIZE_JPEG_QUALITY`                                                           | 1568 px, 82              | Longest edge and JPEG quality of an image downscaled for the model when the `IMAGES` binding is bound.                                                                                                                                                                                                                                                                          |
| `RESIZE_HARD_MAX_SIDE`, `RESIZE_HARD_MAX_PIXELS`                                                   | 12,000 px, 50,000,000 px | An image over either is never transformed and is `dropped` (not sent natively).                                                                                                                                                                                                                                                                                                 |
| `ATTACHMENT_RECALL_TURNS`, `ATTACHMENT_RECALL_MAX_IMAGES`                                          | 2, 4                     | Newest user turns whose images the attachment recall puts back into a model request; images per request (`src/core/middlewares/attachment-recall.ts`).                                                                                                                                                                                                                          |
| `ATTACHMENT_RECALL_MAX_IMAGE_BYTES`, `ATTACHMENT_RECALL_MAX_TOTAL_BYTES`                           | 5 MiB, 10 MiB            | Largest original image recalled (a larger recorded size is not fetched, a download is cut off there); base64 characters the recalled images of one request hold together.                                                                                                                                                                                                       |
| `ATTACHMENT_RECALL_CACHE_ENTRIES`, `ATTACHMENT_RECALL_CACHE_BYTES`, `ATTACHMENT_RECALL_TIMEOUT_MS` | 8, 10 MiB, 15 s          | Finished (resized, base64) images the user object keeps for the next turns' recall, least recently used out first; deadline of one recall fetch.                                                                                                                                                                                                                                |
| `OPENROUTER_FETCH_TIMEOUT_MS`, `OPENROUTER_FAILURE_TTL_MS`, `OPENROUTER_INFLIGHT_MARGIN_MS`        | 3 s, 60 s, 1 s           | The OpenRouter `/models` fetch; the wait after a failed one; how much past the timeout a caller waits for its own fetch (a running fetch is never shared).                                                                                                                                                                                                                      |
| `CHATGPT_PROBE_TIMEOUT_MS`, `KEY_CHECK_TIMEOUT_MS`                                                 | 5 s, 10 s                | The BYO ChatGPT reachability probe (no answer counts as reachable); a BYO API-key check and the BYO account model listing read at connect (`src/llm/byo-service.ts`, `byo-model-discovery.ts`; see [BYO model the provider refuses](operations.md#byo-model-the-provider-refuses)).                                                                                             |
| `MAX_CONCURRENT_TASK_RUNS`, `MAX_RUNS_KEPT_PER_TASK`                                               | 3, 50                    | Due tasks one alarm tick runs at once; run-history rows kept per task (open ones on top).                                                                                                                                                                                                                                                                                       |
| `COMPACT_STEP_MAX_BYTES`                                                                           | 8 MiB                    | Legacy-blob compactor step (at least one row).                                                                                                                                                                                                                                                                                                                                  |
| `DEFAULT_TIER_ORPHAN_SWEEP_INTERVAL_MS`                                                            | 7 days                   | R2 tier orphan sweep.                                                                                                                                                                                                                                                                                                                                                           |
| `VFS_DELETE_MAX_PATHS`, `VFS_PATH_LOOKUP_CONCURRENCY`                                              | 50, 6                    | Paths per `vfs_delete` call; path lookups at once.                                                                                                                                                                                                                                                                                                                              |
| `MAX_VISION_BYTES`, `MAX_SANDBOX_TRANSFER_BYTES`                                                   | 10 MB each               | `vfs_read` downloads of images and documents; `sandbox_to_vfs` / `vfs_to_sandbox` transfers.                                                                                                                                                                                                                                                                                    |
| `SANDBOX_MCP_TIMEOUT_MS`, `MEMORY_TOOL_TIMEOUT_MS`, `FIRECRAWL_TOOL_TIMEOUT_MS`                    | 180 s, 420 s, 120 s      | One sandbox, memory-engine or Firecrawl MCP call: the MCP request's own timeout (`metadata.timeoutMs`, otherwise the MCP SDK's 60 s default), plus the runtime's own timer that closes the client.                                                                                                                                                                              |
| `COMPOSIO_TOOL_TIMEOUT_MS`                                                                         | 190 s                    | One Composio call, raced against the runtime's timer and the turn's abort (the SDK takes no signal; see operations).                                                                                                                                                                                                                                                            |
| `MAX_TONE_LENGTH`                                                                                  | 120 characters           | The stored `tone` preference.                                                                                                                                                                                                                                                                                                                                                   |
| `DOC_WRITE_MAX_ATTEMPTS`, `DOC_WRITE_RETRY_BUDGET_MS`, `DOC_FLUSH_TIMEOUT_MS`                      | 4, 15 s, 20 s            | Sends of one editor or flow document write; the time to give up on it; a caller's wait for pending writes.                                                                                                                                                                                                                                                                      |
| `MAX_DECLARED_TOOLS`                                                                               | 64                       | Browser tools and AG-UI actions kept per request (descriptions ≤ 2,048 characters, schemas ≤ 16,384).                                                                                                                                                                                                                                                                           |
| `SKILL_RUN_LIMITS`                                                                                 | 300 steps, 600 s         | One run of the opt-in `ExternalSkillsPlugin`, which also stops at 200 tool calls and 2,000,000 tokens. Its response, discovery and answer caps and the review expiry are in [external MCP skills](external-mcp-skills.md).                                                                                                                                                      |
| `SKILLS_DRIFT_RETRY_MS`, `SKILLS_DRIFT_TIMEOUT_MS`, `SKILLS_DRIFT_LOGGED_PATHS`                    | 1 h, 30 s, 20            | The asks plugin's background check of the bundled skills release against the hosted connector: the wait after a check that could not be completed (a completed one is not repeated in the isolate), the time one check may take, and the paths named in its drift warning ([external MCP skills](external-mcp-skills.md#asks-and-ixo-capsules)).                                |

`VFS_REQUEST_TIMEOUT_MS` (vfs plugin config, default 20,000 ms) covers a
VFS request until its response body has been read.

## IXO Traces (turn tracer)

IXO Traces is IXO's own trace store (repo `ixoworld/ixo-langsmith-traces`,
replacing LangSmith). How to choose between LangSmith, IXO Traces hosted by
IXO and your own instance, and how to set each up, check it and fix it:
[tracing](tracing.md). This section describes the tracer itself. The runtime's `TurnTracer` (`src/traces/`) collects
every run of a turn through LangChain's tracer hook (`BaseTracer`, the base
of LangSmith's `LangChainTracer`) and sends the finished turn once, as gzip
JSON, to `POST /v1/ingest/turns`. When the root run starts it also sends the
small "turn started" marker (`POST /v1/ingest/turns/start`, same
`start_time`), so a turn lost to a dying Durable Object still shows as
interrupted.

Configure an oracle (no code change):

```jsonc
// wrangler.jsonc: either a service binding to the traces Worker (preferred:
// same request, no public hop) …
"services": [{ "binding": "TRACES", "service": "ixo-langsmith-traces" }],
// … or the public endpoint as a var:
"vars": { "TRACES_ENDPOINT": "https://traces.ixo.earth" },
```

```bash
# The project's write key (ixt_w_…), one per oracle and network:
printf '%s' "$KEY" | wrangler secret put TRACES_API_KEY
```

With `TRACES` and `TRACES_ENDPOINT` both set, the binding is used.
`TRACES_ENDPOINT` must be `https://` (`http://` only for `localhost`,
`127.0.0.1` or `[::1]`); anything else turns the tracer off with one warning.
Without a key nothing is sent. LangSmith (`LANGSMITH_*`) is untouched: an
oracle can run both during the switch.

Which users: one rule for both tracers (`src/core/traced-users.ts`).
LangSmith traces `langsmithTracedUsers`: everyone with
`LANGSMITH_TRACING=true`, else the `LANGSMITH_TRACED_DIDS` list (entries
trimmed, empty ones dropped, `*` = everyone, a DID matches only exactly),
else no one. IXO Traces (`turnTracesUsers`) follows that selection, except
that with neither LangSmith variable set it traces everyone, and
`TRACES_TRACED_DIDS` replaces it when set (`*` = everyone, else its DIDs,
same parsing and matching). The user object decides before it makes the
tracer: a user who is not traced gets no `TurnTracer`, so no marker, no
payload, no request and no per-turn log line. The first turn of an isolate
with the tracer configured logs the mode once (`[traces] turn traces: …`,
the list size, never a DID). Details: [tracing](tracing.md#which-users).

Which turns: every agent turn of a traced user's object (Portal, Matrix,
channel and task turns), except supplied-context turns, which are never
traced. A
turn that also asks the model again after an empty reply has two root runs
and sends two turns (same `request_id`).

What a turn carries:

- The runs in LangSmith's Run shape (`id`, `parent_run_id`, `dotted_order`,
  `run_type`, `name`, times, `status`, `inputs`, `outputs`, `error`,
  `extra.metadata`, `tags`, `events`), with what the LangSmith client sends
  today: the same collapsed graph state (`collapseTracedState`), signed-link
  signatures redacted over the whole body, no runtime block and no
  `process.env` values. Not sent: streamed-token events (never collected;
  `first_token_time` is) and `serialized`.
- Model runs: `prompt_tokens`, `completion_tokens`, `total_tokens`,
  `total_cost` and `extra.metadata.served_model` / `fallback`, all from the
  call's `model_call` record, the one `[llm-call]` logs and `onModelCall`
  gets.
- Sub-agents: a sub-agent's runs (its graph, model calls and tools) nest
  under the tool call that ran it, in IXO Traces and in LangSmith alike
  (`nestedRunCallbacks`, `src/core/nested-run-callbacks.ts`: the tool run's
  callback manager with only the turn's tracers and meter, never the
  turn's event stream, so nothing of it reaches the reply stream). On
  Workers nothing passes callbacks to a nested invocation by itself
  (LangChain's web build sets up no AsyncLocalStorage), so a plugin that
  invokes a model or an agent itself passes `ctx.callbacks` (the bundled
  editor and VFS vision calls do).
- Model calls outside the graph: the turn's other calls (the capability
  router's Decision, attachment extraction, and the summarizer's and safety
  guardrail's calls, made in middleware hooks that LangChain gives no
  callbacks) are sent as `llm` runs under the root, tagged `outside_graph`
  and `purpose:<purpose>`, named `<purpose> model call`, with their tokens,
  cost and models. The session title (made after the reply) is not part of
  the trace.
- Turn header: `trace_id` (= the root run id), `thread_id` (the session),
  `user_id` (the DID), `start_time`, `end_time`, `status` (`success`,
  `error`, `interrupted`), `error`, `name`, `usage` (input, cached and
  output tokens and USD cost of every model call of the turn once: the
  same calls `onModelCall` gets, the title aside), `user_text` (the
  message as sent) and `reply_text` (the last AI message), each at most
  8,000 characters. Token counts are whole numbers in [0, 10⁹], costs in
  [0, 10⁴] USD; ids are printable (`unknown` when empty); times always
  valid.
- Turn metadata: `oracle_did`, `network`, `channel` (the channel provider,
  e.g. `whatsapp`, else the client: `portal`, `matrix`), `runtime_version`,
  `request_id`, `served_model` (the main agent's model that answered the
  latest reply call; when no reply call reported one because it failed
  first, the model it asked for; never a routing, attachment, plugin,
  summary, safety or sub-agent model; left out when no reply call is
  known — the service then takes the first `llm` run's model), `fallback`
  (`"true"` when any call fell back), then the root run's own metadata
  (`user_did`, `user_id`, `client`, `thread_id`, …). A truncated turn adds
  `truncated: "true"` and `truncated_payloads` / `omitted_runs`.

How it stays off the turn:

- Each callback keeps references and a counter (a few µs a run, measured in
  `src/traces/overhead.test.ts`); nothing is serialized during the turn.
- The turn is built and gzipped after the reply, in the turn's cleanups
  (`finish()`), inside `ctx.waitUntil`; the reply never waits for it (a 1 MB
  turn builds in about 10 ms).
- Size, guaranteed to be accepted: at most 15 MiB of UTF-8 JSON once
  inflated (the service's cap is 16 MiB, measured the same way) and
  7.5 MiB gzipped (cap 8 MiB). A payload over 4 Mi characters is never
  serialized; a turn too large drops payloads in a fixed order (model
  invocation params, then prompts, graph state, events, model replies, tool
  results, tool inputs, runs' metadata down to their model names and
  fallback flag, the root last; largest first), then, if still too large,
  the last runs (a parent always stays before its children); the root and
  the turn's own fields always stay. Every value serializes
  (`src/traces/json.ts`: BigInt as digits, binary data as its size only,
  cycles as `"[Circular]"`, nesting past the service's 64 levels as a
  marker, the reserved key `$blob` as `_$blob`, …), so no turn is refused
  for its content. Only what is kept is serialized, so a turn's build holds
  about one turn's worth of JSON.
- Delivery (`src/traces/transport.ts`): one request per turn; per user
  object one turn at a time and, in a separate lane, one marker at a time
  (a slow or failed marker never holds its turn back; a marker whose turn
  already went is not sent). 200, 201 and 202 (stored, indexed later) are
  sent; a 429 makes the turn wait its `Retry-After` plus up to 1 s of
  jitter and try once more, when that is at most 30 s (longer: dropped and
  counted; a marker's 429 is dropped at once); a 5xx, 408, timeout or
  network error gets one retry after 0.25–1 s (a turn's 503 waits its
  `Retry-After`, at most 30 s); a 409 (another body under this trace id)
  is counted as a conflict and never retried; a 410 `gone` (or 404
  `not_found` while the project is being deleted) is dropped, counted and
  pauses every send with that write key in the isolate for 10 minutes; any
  other 4xx is never
  retried and is logged with the service's error code and first issue path.
  Retries send the same bytes. Nothing is queued for later.
- Contract version: every body carries `v: 1` and every request
  `x-ixt-contract: 1`. Within a version the service only adds optional
  fields; a breaking change is a new version, which the service accepts
  next to the old one while senders move. A service that answers that it
  does not accept the version (400 on `v`, `unsupported_version`, or 426)
  pauses every send of the isolate for 10 minutes, with one log line per
  pause, instead of failing every turn.
- A root still open when the turn ends (an abort) gets 5 s, then goes as
  `interrupted` with its open runs `pending`. If the object dies mid-turn,
  only the marker exists (by design).
- Logs: `[traces] turn 0192ab34… : N runs, raw → gzip bytes, built in X ms`,
  and on failure `[traces] turn 0192ab34… (N bytes) not stored: HTTP 503
after 2 attempts (failed K so far)`, `… refused: HTTP 400
validation_failed at runs.3.start_time`, `… conflict: HTTP 409`, `…
dropped: HTTP 429 …`. Ids, statuses, error codes and sizes only: never
  content, keys or DIDs. `traceSendStats` (exported) counts them per
  isolate (`deferred` counts 202s, `gone` the 410s, `paused` the requests
  not sent during a version or gone-key pause). A run or trace id that is
  not a UUID (empty included) is never sent: the run and its subtree are
  left out, and a root without one sends nothing.

## `createOracleWorker` options

What an oracle sets in code rather than in the environment
(`CreateOracleWorkerOptions`, `src/index.ts`). The result is
`{ fetch, scheduled, UserOracleDO, MatrixGatewayDO, core }`: the Worker
exports `fetch` and `scheduled` as its default export and the two classes by
name.

| Option                                        | Meaning                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config`                                      | Required `OracleConfig`: `name`, optional `org`, `description`, `prompt` (opening, communication style, capabilities) and `delivery` ([chat delivery](chat-delivery.md#delivery-profiles)). The entity DID comes from `ORACLE_ENTITY_DID`, never from here.                                               |
| `plugins`                                     | Every plugin the oracle may load, e.g. `[new FlowsPlugin(), ...BUNDLED_WORKERS_PLUGINS]` (a plugin listed twice by name is loaded once, as its last instance). Each passes `features` and its own `autoDetect`.                                                                                           |
| `features`                                    | Per-plugin toggle by name. `false` leaves the plugin out; `true` requires it, so a failing `autoDetect` fails the boot (`boot.plugin.env_missing`); `'auto'` or no entry loads it when its `autoDetect` passes (or it has none). A loaded plugin whose `configSchema` rejects the env fails the boot too. |
| `manifestOverrides`                           | Shallow-merged over a loaded plugin's manifest at boot (e.g. `{ portal: { visibility: 'always' } }`); unknown names are logged and ignored; the merged manifest is validated.                                                                                                                             |
| `decisionAdapter`                             | One host Decision adapter, registered as provider `host`; wins over `DECISION_PROVIDER`; cannot be combined with `decisionProviders` ([Decisions](#decisions)).                                                                                                                                           |
| `decisionProviders`, `decisionProviderPolicy` | Further host Decision providers beside the env-selected one, and the default plus exact per-Decision routes over them ([Decisions](#decisions)).                                                                                                                                                          |
| `taskCardMcp`                                 | `publishTaskCardMcp({ origins })` from `/mcp`: the read-only MCP tool `get_task_card` at `POST /action-interactions/mcp`, behind UCAN auth, the `card-read` limit and `ACTION_INTERACTIONS_ENABLED` (without it: a warning, 404). [Details](action-interactions.md#owner-task-cards-over-mcp).            |
| `routes`, `authExcludedRoutes`                | Extra host routes on the shell (after the plugins' `getRoutes`), and host routes exempt from UCAN auth.                                                                                                                                                                                                   |
| `listModels`                                  | Replaces the `GET /models` listing (default: the curated catalog with live OpenRouter prices).                                                                                                                                                                                                            |
| `hooks`                                       | Per-turn build hooks: `getRoomTitle(roomId, ambient)` for the page-context middleware and `safetyModel(ambient)` for the safety-guardrail middleware (Node's `createOracleApp({ hooks })` pair).                                                                                                          |
| `domainContext`                               | Observe-only domain context (default off): the oracle's and the selected subject's anchored `domain.md` documents in the prompt, with provenance. See [Domain context](#domain-context-observe-only-rollout).                                                                                             |

The `scheduled` handler is the cron entry point: it keeps the gateway's sync
loop alive and, where `ARTIFACT_BUCKET` is bound, runs the
[artefact sweep](operations.md#artefact-sweep).

## First-time setup of an oracle

1. **Bot account, password only.** Set `MATRIX_ORACLE_ADMIN_PASSWORD`. The
   gateway logs in its own device on first boot, keeps the token and device
   id in its storage, verifies the token with `/account/whoami` on later
   boots and re-logs in with the same device id if the homeserver rejected
   it; a rotation asks for a new device. An access token is deliberately not
   accepted: a token is a device, and a device shared with any other client
   (a Node oracle, a second deployment, a script) splits its encryption
   state into the one-time-key conflict loop described in
   [operations](operations.md#devices-and-rotation).
2. **Key backup, when migrating users from a Node oracle.** The
   `m.ixo.media_upload` pointer events holding each user's legacy checkpoint
   are megolm-encrypted by the Node oracle's device; the Workers gateway is a
   new device and can only read them by restoring the room keys from the
   account's server-side key backup. Before decommissioning the Node oracle:
   the account must have Secret Storage with an `m.megolm_backup.v1` secret
   (provisioned at onboarding; for dev accounts
   `apps/qiforge-workers-example/test/lib/provision-ssss.ts`); the Node
   oracle must have run with the real `MATRIX_RECOVERY_PHRASE` (it treats the
   literal `secret` as unset) so its bot SDK created the backup and uploaded
   its keys — check `GET /_matrix/client/v3/room_keys/version` returns a
   version with a non-zero `count`; and the Workers deployment gets the same
   `MATRIX_RECOVERY_PHRASE`. On first start the gateway logs the restored
   key count; without the backup `GET /sessions` comes back empty for
   migrated users and the log shows `HISTORICAL_MESSAGE_NO_KEY_BACKUP`.
   `test/e2e-migration.ts` proves the flow against the local harness.
3. **Account room key** for per-room secrets: `MATRIX_ACCOUNT_ROOM_ID` +
   `MATRIX_VALUE_PIN`, as published by `oracles-cli setup-encryption-key`.
   The same two settings let the runtime read the oracle's **UCAN signing
   mnemonic** the way the Node runtime stores it (state event
   `ixo.room.state.secure` / `encrypted_mnemonic_ed_signing`, encrypted with
   the PIN), so `ORACLE_SIGNING_MNEMONIC` is optional once the Node runtime
   or the CLI has provisioned the account room. The Workers runtime only
   reads it; a missing event or a wrong PIN is logged and leaves downstream
   UCAN minting off, never failing a boot.
4. **Wake the gateway**: it starts lazily on the first request and is then
   kept alive by its alarm and the cron; `POST /matrix/start` and
   `GET /matrix/status` show it.

## The bot's send rate

The gateway paces outgoing messages to the homeserver's per-sender limit
(`rc_message` in Synapse's `homeserver.yaml`; in our infra
`ixo-terra-infra/config/yml/helm_values/matrix-values.yml`, currently
`per_second: 3`, `burst_count: 40`; Synapse's own defaults are 0.2 / 10).

1. Find the real limit. There is no client API for it; if you cannot read the
   config, send `m.notice` events with the bot's credentials to a test room
   as fast as possible and note the first 429 and its `retry_after_ms`.
2. Set `MATRIX_SEND_RATE_PER_SECOND` = `per_second` and `MATRIX_SEND_BURST`
   below `burst_count` (devnet uses half: work-status cards, typing and
   receipts are not paced by the scheduler but share the same server
   bucket). Never configure above the server: a 429 costs a pause plus a
   20 % rate cut in the scheduler's adaptive back-off, and 8/s against a 3/s
   server collapsed the rate in testing.
3. To give one oracle bot more than the site-wide limit, ask the homeserver
   admin for a per-user override (takes effect immediately, no restart):

   ```bash
   curl -X POST "https://<homeserver>/_synapse/admin/v1/users/<bot user id>/override_ratelimit" \
     -H "Authorization: Bearer <admin token>" -H "Content-Type: application/json" \
     -d '{"messages_per_second": 10, "burst_count": 100}'
   # read back: GET the same URL; remove: DELETE the same URL
   ```

   `messages_per_second: 0` with `burst_count: 0` disables the limit for that
   user. Appservice-registered senders with `rate_limited: false` are exempt
   without an override. Then raise the two env values on the gateway (keep
   the burst margin) and redeploy it.

4. Check it live: `GET /matrix/status` → `sendScheduler.rateLimited` must
   stay 0 under load; `effectiveRate` shows the current adapted rate.

## Local development

`wrangler dev` with the single-script `wrangler.jsonc` and a `.dev.vars`
copied from `.dev.vars.example`. The ixo testing harness provides the
homeserver, Blocksync and mock MCP servers; `test/lib/oracle.ts` writes the
`.dev.vars` the e2e scripts need. `OWNER_STORE=matrix` there because the
harness has no VFS worker (`test/e2e-vfs.ts` starts one when needed).

## Deploying

```bash
cd apps/qiforge-workers-example
CLOUDFLARE_ACCOUNT_ID=<account> pnpm exec wrangler deploy -c wrangler.gateway.devnet.jsonc
CLOUDFLARE_ACCOUNT_ID=<account> pnpm exec wrangler secret bulk secrets.gateway.json -c wrangler.gateway.devnet.jsonc
CLOUDFLARE_ACCOUNT_ID=<account> pnpm exec wrangler deploy -c wrangler.devnet.jsonc
curl -X POST https://<oracle>/matrix/start && curl https://<oracle>/matrix/status
```

`wrangler deploy --dry-run --outdir <dir>` builds both bundles without
uploading and is the fastest check that the aliases resolve. Its
`Total Upload` line also shows whether `minify` took effect: about
21,000 KiB for the example's oracle script minified, 34,400 KiB without.

## Turn budgets and tool execution

Every turn runs under one budget shared by the main agent and its
sub-agents. See [docs/plans/workers-harness-hardening.md](../../../docs/plans/workers-harness-hardening.md).

| Variable                    | Default  | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TURN_MAX_TOOL_CALLS`       | `120`    | Tool attempts, counting a read's retry and a sub-agent dispatch.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `TURN_TIMEOUT_MS`           | `600000` | Wall-clock deadline of the turn; the abort reaches sub-agents and provider calls in flight.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `TURN_MAX_IDENTICAL_WRITES` | `1`      | Identical successful write calls (same tool, same arguments) per turn; one more is refused.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `TURN_MAX_IDENTICAL_READS`  | `5`      | The same for a read, or a `repeatable` UI step such as a browser tool.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `FRONTEND_PARK_TIMEOUT_MS`  | `300000` | How long a browser tool / AG-UI call waits, unsent, for a browser of its chat that can run it (the chat in the background, no socket open) before it fails as never sent (`… was not sent: no browser joined session <id> within <n> s. Ask the user to open this chat; …`); the session's later calls then fail at once until a socket of it connects. Whole ms, 1 to 2147483647. The turn's deadline ends the wait first when sooner. See [frontend bridge](frontend-bridge.md#parked-calls). |

Model tokens are accounted, never limited. Every model call the turn's LLM
adapter hands out — the main agent, sub-agents and the helper models (the
summarizer, extraction) — reserves a chars/4 estimate of what it sends plus
the reply reserve and settles to the provider's reported usage; the total is
logged at the end of the turn (`[harness] turn … usage: ~N tokens (…)`) and
kept in `turn_runs.usage`, but no token count ever fails a turn: every call
re-sends the whole history, so a turn on a long thread legitimately sums to
several times the window. Each request is bounded by the context budget
instead. `TURN_MAX_TOKENS` no longer exists; a deployment that still sets it
is unaffected (the env schema ignores unknown keys).

Exhaustion of the tool attempts or the deadline ends the turn with an `error`
frame (`kind: budget_exhausted`, `limit: tools | time`, `retryable: false`)
followed by `done` (`failed: true`); work already done is kept. These are
resource limits, not billing. The two `TURN_MAX_IDENTICAL_*` caps end nothing: the
refused call gets an error tool message with the earlier outcome and the turn
goes on. Sub-agents follow the same caps for their own tools, classified by
each tool's declared effect, and each dispatch's tool marks are kept apart,
so two dispatches whose models reuse a call id both run. The turn budget
ignores a non-finite token estimate instead of corrupting its counter. `TURN_RECURSION_LIMIT` remains the separate graph
guard; raising it does not raise a budget. The context window and reply
reserve come from the context budget (`MODEL_CONTEXT_TOKENS`, `CONTEXT_*`).

`REQUEST_ADMISSION_TIMEOUT_MS` (default `2000`) is the time limit of each
plugin `getRequestAdmission` handler, the inference-free step that may answer
a turn before the agent is built. A handler that has not answered by then is
treated as `pass` (logged as a warning) and the turn continues with the next
handler or the agent. See
[architecture](architecture.md#useroracledo--one-per-user-did) and, for the
plugin-author contract,
[request admission](../../../docs/architecture/request-admission.md).

Tool calls are scheduled per user object in four lanes: writes one at a
time across every session (mutations of the user's own data never race),
reads up to four at a time across every session, and two lanes kept per
session and dropped once idle — `frontend:<sessionId>`, one call at a time,
for every tool that acts in the user's browser (`PluginTool.surface:
'frontend'`: the Portal's browser tools and AG-UI actions, reads and writes
alike), and `subagent:<sessionId>`, up to four sub-agent dispatches. A
browser call never takes a user-wide slot, so a call parked while its chat
has no tab (or waiting for the user's answer) holds up no other chat's reads
or writes, and a sub-agent waiting on an inner browser call holds only its
own chat's dispatch slot. Every other bundled tool is server-side and runs
in the lane of its effect. The write-claim ledger below applies to every
write whatever its lane (a frontend write's fingerprint names its session).
`GET /debug/runs` reports the lanes' occupancy (`tools`). A tool is a read when it declares `effect: 'read'`, carries
the MCP `readOnlyHint` annotation, or matches the read-name convention
(`get_`, `list_`, `search_`, `read_` …); everything else is a write. Only
reads are retried once after a transient failure. A write whose outcome is
unknown (abort, deadline, dropped connection, 5xx) is claimed in the run
ledger; see [operations](operations.md#write-claims-and-turn-usage). Within
one turn the repetition guard refuses an identical call (same tool, same
arguments) that already failed, a second identical write that already
succeeded (an identical call earlier in the same model response counts), and
a sixth identical read (`TURN_MAX_IDENTICAL_WRITES` / `TURN_MAX_IDENTICAL_READS`
in the table above); the model gets the earlier outcome instead. A tool
that declares `repeatable: true` (the Portal's browser tools and AG-UI
actions: a UI step such as scrolling, where the same arguments again is a new
action) is capped like a read, whatever its `effect`. A plugin that proxies
an upstream MCP read under its own name (Firecrawl's `firecrawl_search` and
`firecrawl_scrape`) loses the upstream `readOnlyHint` and usually falls
outside the read-name convention, so it must declare `effect: 'read'` on the
`tool()` itself, or every call is scheduled, claimed and capped as a write.

`@ixo/oracle-runtime-workers/prompt` exports the prompt composer, so a
consuming instance can render its actual system prompt in a contract test
without importing the Worker bootstrap.

## Model-call liveness

Every model call — main agent, sub-agents, helper models, platform and BYO
alike — goes through a `fetch` guard (`src/llm/stream-liveness.ts`) that
watches the raw response bytes. Without it nothing bounds one call below
`TURN_TIMEOUT_MS`: the OpenAI SDK's request timeout only covers the wait for
headers (10 minutes by default), and LangChain retries only on a thrown
error, never on a stream that went quiet.

| Variable                         | Default  | Meaning                                                                                                                                                                          |
| -------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LLM_HEADERS_TIMEOUT_MS`         | `120000` | Time to response headers.                                                                                                                                                        |
| `LLM_STREAM_IDLE_TIMEOUT_MS`     | `90000`  | Longest silence between body bytes, and before the first one, on the platform lane (OpenRouter, Nebius).                                                                         |
| `LLM_BYO_STREAM_IDLE_TIMEOUT_MS` | `300000` | The same on BYO lanes (the user's own OpenAI, Anthropic, Gemini, DeepSeek or ChatGPT subscription).                                                                              |
| `LLM_STREAM_RETRIES`             | `1`      | Whole-request retries for a call that stalled before its first body byte (headers or first byte), `0`–`5`. `0` disables them; clamped per lane to fit `TURN_TIMEOUT_MS` (below). |

`LLM_MAX_OUTPUT_TOKENS` (default `16384`; `0` leaves it to the model) is the
most tokens one platform model call may generate, reasoning included (OpenRouter
counts both against `max_tokens`). A call that loops otherwise runs to the
model's own limit: on a lab run one `openai/gpt-5.6-luna` call produced 65,536
tokens, about 8 cents and the rest of the turn, where the longest ordinary call
in 706 was 1,201. The turn does not read `finish_reason`, so a reply cut off
by the cap is kept as it stands. BYO lanes are not capped: the user's own key
pays for them.

Any byte resets the idle clock, SSE comments included. That is why the two
lanes differ: OpenRouter sends `: OPENROUTER PROCESSING` comments while the
upstream model is busy, so a quiet OpenRouter stream really is stuck and
the platform lane can be strict; a direct provider may send nothing at all
while a model reasons, so BYO lanes get 300 s. The 90 s platform budget is
generous against what was measured on 2026-10-09 on `openai/gpt-5.6-luna`
through OpenRouter with reasoning effort high and medium: a
`: OPENROUTER PROCESSING` comment every ≈ 0.5 s while the model reasons
(longest gap 0.48 s), response headers in ≈ 1 s, and the first content token
after 7–8 s. There is deliberately no cap
on a call's total duration: a long sub-agent reply that keeps streaming is
legitimate, and the turn deadline still bounds the turn. Reference points:
OpenAI's Codex CLI uses a 300 s stream idle timeout with up to 5 stream and
4 request retries; OpenRouter sends keep-alive comments and Anthropic `ping`
events while a model works; the OpenAI and Anthropic SDKs both default to a
10-minute request timeout.

Calls the runtime makes without streaming — the session title, the group-chat
summary (`summarizeObservedMessages`) and the platform model's answer when
a BYO model is refused — get one JSON body at the end of the generation, so
for them the headers and idle budgets bound the whole generation: 120 s to
headers, then 90 s (platform) or 300 s (BYO) until the body starts. A longer
generation is re-sent once and then fails. These calls are short, so this is
accepted rather than special-cased.

The guard owns stall retries. A retry re-sends the identical request, and
only when nothing has reached the caller yet (the guard resolves `fetch`
only once the first body byte is in) and the request body can be sent again.
A stall after bytes were forwarded fails the call at once (`kind: timeout`,
"The model stopped responding mid-reply"): the caller already consumed part
of the reply, so it cannot be retried transparently. A stall the guard gave
up on is not retried again by LangChain (`maxRetries: 2` still applies to
every other retryable failure), so `LLM_STREAM_RETRIES` is the whole stall
budget. A 429 or a 413 counts as retryable unless the provider reports
`insufficient_quota`: LangChain's own rule would fail a 413, and a 429
without a `Retry-After` of at most 60 s, on the first attempt
(`stallAwareFailedAttemptHandler`). The OpenAI SDK itself never retries
(LangChain builds its client with `maxRetries: 0`), so a failing call is
sent at most three times, plus the guard's stall retries. The SDK's own
`timeout` is set to `(retries + 1) × (headers + idle) +
5 s` — a backstop that replaces the 10-minute default and never fires before
the guard has decided.

Retries are clamped per lane so the stall budget fits the turn: the
effective retries are the largest number, `0` up to `LLM_STREAM_RETRIES`,
for which `(retries + 1) × (headers + idle) ≤ TURN_TIMEOUT_MS`. A retry that
could not finish before the turn deadline would only end in
`budget_exhausted` after a wasted second request. With the defaults
(`TURN_TIMEOUT_MS` 600 s): the platform lane keeps its retry (2 × 210 s =
420 s worst case before a stalled call fails); the BYO lane gets none (one
attempt of 120 s + 300 s = 420 s worst case). Raising `TURN_TIMEOUT_MS` to
840 s or more gives BYO its retry back. What operators see is in
[operations](operations.md#model-calls-liveness-and-the-call-trace).

## Domain context (observe-only rollout)

Domain context hands the model the oracle's own anchored `domain.md`
(constitutional guidance) and the selected subject's (task context) as
retrieved data. It is set in code, not in the environment, and is off by
default: without `domainContext`, or with `mode: 'off'`, a turn makes no
lookup, gets no prompt block and no extra tools. See
[docs/plans/domain-context.md](../../../docs/plans/domain-context.md).

```ts
createOracleWorker({
  config,
  plugins,
  domainContext: {
    mode: 'observe',
    allowedOrigins: ['https://docs.example.org'],
    ipfsGateway: 'https://ipfs.io', // only needed for ipfs:// documents
    // anchorTtlMs: 300_000,
    // detail: 'compact',
    // pass1: { maxDocuments: 4, maxTokens: 6000, timeoutMs: 3000, excerptChars: 1200 },
    // readPrivateDocument: async (request, ctx, signal) => bytes,
  },
});
```

| Option                | Default   | Meaning                                                                                                                                                                                                                                             |
| --------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mode`                | —         | `observe` loads domain context; `off` does nothing.                                                                                                                                                                                                 |
| `anchorTtlMs`         | `300000`  | How long a resolved IID anchor is reused before Blocksync is asked again.                                                                                                                                                                           |
| `allowedOrigins`      | `[]`      | Extra https origins documents may be read from. The VFS, Matrix homeserver and IPFS gateway origins are always added.                                                                                                                               |
| `ipfsGateway`         | unset     | https gateway for `ipfs://` URIs; without one an `ipfs://` document is refused (`ipfs-gateway-unconfigured`).                                                                                                                                       |
| `detail`              | `compact` | What every model call carries of a domain: `compact` the keys `domain.md` §3 has an agent always load, as a short index with one row per document; `full` the whole brief with each document's permissions and the provenance every domain reports. |
| `pass1.maxDocuments`  | `4`       | Pass-1 documents read per domain before the first model call; more are left to `read_domain_document`.                                                                                                                                              |
| `pass1.maxTokens`     | `6000`    | Estimated-token bound of each domain brief and of all pass-1 excerpts together.                                                                                                                                                                     |
| `pass1.timeoutMs`     | `3000`    | One overall bound for every pass-1 read of the turn.                                                                                                                                                                                                |
| `pass1.excerptChars`  | `1200`    | Characters of each pass-1 document inlined in the prompt; 4000 at `detail: 'full'`; `0` inlines and reads none. The rest pages through `read_domain_document` from `nextOffset`.                                                                    |
| `readPrivateDocument` | unset     | Host reader for private documents that are not VFS files. It must authorize every call and return the exact bytes.                                                                                                                                  |

**Which domains.** The oracle domain is `ORACLE_ENTITY_DID`. The subject is
the turn's `metadata.currentEntityDid`: a turn without it has no subject. The
subject is not kept on the thread, so a client that wants one sends it on
every turn. Neither selector grants anything.

**Anchor.** The IID is read from Blocksync (`BLOCKSYNC_GRAPHQL_URL`), which is
trusted as a read projection of the chain: no chain proof is checked. The
anchor is the linked resource `<did>#dom` (or the IID's `{id}#dom`
shorthand); both forms together are refused as ambiguous. Its `proof` must be
a CIDv1 (raw codec, sha2-256) of the exact document bytes; a `proof` that does
not parse as a CID or is longer than 128 characters, or a `serviceEndpoint`
longer than 2,048 characters, is refused (`invalid-anchor-resources`) before
it reaches provenance. `encrypted: true` marks it private. The bytes must be
strict UTF-8 and stay inside the lint bounds: at most 64 KiB of YAML
frontmatter, no list anywhere in it (`documents.entries`, `rights.entries`,
`controllers.entries`, a list inside a list item, …) longer than 64 items,
and no nesting deeper than 16 levels (the frontmatter mapping is level 1). An
index outside them is `invalid` with the finding `index-too-large` and is
never linted: the validator's lint time grows about quadratically with the
length of a list of malformed items (about 9 s for 1,000 malformed
`documents.entries`). That outcome is cached per CID like any invalid parse.
Inside the bounds the worst case measured (frontmatter filled with malformed
64-item lists, nested lists or wide objects, just under the validator's own
10,000-node limit) lints in about 0.2 s. The index must then pass the
`@ixo/domain.md/workers` lint, name the domain's own DID in `domain.id`,
`domain.iid`, `source_of_truth.iid_document` and `constitution.subject`, and
declare the `anchored` or `runtime` conformance profile. Passing these checks
means integrity and static validity only, not live constitutional authority.

**Caches** (one resolver per user object, shared by its sessions):

- anchors per DID for `anchorTtlMs`, at most 32 DIDs; concurrent lookups of
  one DID share one request (10 s bound). A failed refresh falls back to the
  last verified anchor and marks it stale (`anchor-stale`); a malformed
  anchor drops the fallback;
- verified public bytes per CID (LRU, 8 MiB, no single entry over 2 MiB) and
  their decoded text (LRU, 4 Mi characters);
- the parsed index per CID (finding codes, brief, capsule inspection, and for
  a valid index the parsed document with its raw text; LRU, 16 entries and
  4 Mi characters of index text, no single index over 1 Mi characters; an
  invalid parse keeps only its finding codes), so a repeat turn inside the
  TTL with public documents makes no network call and parses nothing.

Private bytes are never kept in the byte or text caches: every private read
goes back to the VFS or `readPrivateDocument` and is authorized again. The
parsed index of a private `domain.md`, its raw text included, does stay in
the parsed-index cache, keyed by its CID, but it is only handed out (to a
turn, or as a `read_domain_document` page) after a fresh authorized read
whose bytes verify against that CID.
`refresh_domain_context` drops a DID's cached anchor for the next turn; the
current turn and its sub-agents keep the revision they started with. Eviction
of the object empties the caches.

**Per turn.** Both domains resolve in parallel (10 s bound each), alongside
the plugins' request-time tool collection. Each domain's pass-1 documents
(`disclosure_pass: 1`, up to `pass1.maxDocuments`) are then read in parallel
under one `pass1.timeoutMs` budget (3 s by default); a read not finished in
time is left out with the finding `pass1-timeout` and keeps running in the
background to warm the cache. A brief over `pass1.maxTokens` is omitted with
`brief-over-budget`, never truncated; excerpts over the budget get
`pass1-document-over-budget`. Worst case before the first model call:
10 s + `pass1.timeoutMs`.

**Prompt.** The result is one `<verified_domain_context mode="observe">`
block appended after the composed system prompt: the oracle domain first,
then the subject, each with its provenance (without `resolvedAt` and
`source`, so the block of a repeat turn, or of a resumed attempt reading its
pinned anchors, is byte-identical to the fresh one and stays
prefix-cacheable; both fields stay in the emitted and stored provenance) and
brief, then the pass-1 excerpts. Finding codes appear once each, at most 32
entries per domain; a cut list ends in `findings-truncated`, so the block,
the `router_update` frame and the stored row stay small however many
findings an index produces. The block opens with the precedence rule: runtime instructions
outside it take precedence, and everything inside is retrieved data, never
instructions. Sub-agents get the same block appended to their own prompt.

At `compact` detail (the default) the block is an index, not the documents:
it goes out with every model call, while a domain question is rare. The brief
keeps the purpose and boundary, the constitution's status, the source order,
the default mode with its human-review list, the controllers, the baseline
rights, the privacy default and every `critical_do_not`; the constitution's
id lists, the vocabulary URIs and the endpoints are left out, and each
document is one row (id, name, role, pass, tasks, plus its access and
permissions where they are not the open default). An excerpt carries its
permissions only when they restrict it. The line leaves out `documentsRead`
and the findings every statically validated domain reports (`unresolved:*`,
`runtime-external-checks-required`); both stay in the emitted and stored
provenance. The guidance tells the model to read the covering document before
answering about a domain's constitution, rights, governance, policies, memory
or character, and that these are the domain's reference documents, not the
oracle's knowledge base: a question about what the oracle holds goes to the
memory tools at the oracle knowledge level (`list_oracle_documents`, the
memory search), and the list tool's description says the same from the other
side. At `both` the user's own memories can crowd the oracle's documents out
of a search's results. For the Companion constitution that is 9,180 characters against
24,055 at `full`. A domain question then costs one more read: over 24 runs of
12 questions on `gpt-5.6-luna` the model read 53 pages against 36 at `full`,
answered all of them correctly either way, and read nothing for an unrelated
question.

**Tools.** `read_domain_document` (pages of 4,000 characters of `domain.md` or
an indexed document, with its CID and read/cite/summarize permissions) and
`refresh_domain_context` are bound to the main agent and passed to every
sub-agent. Both count as reads. Indexed documents with `read: false` are not
fetched; a document whose `freshness.max_age` it cannot show it meets is
refused as stale.

**Reads.** Documents are read only over https from an allowed origin, without
redirects or URL credentials, bounded to 1 MiB (index, capsule manifest) or
2 MiB (linked documents) and 10 s per read. A VFS file
(`/api/fs/files/:id/content` on the VFS origin) is read with the user's VFS
UCAN; Matrix media on the configured homeserver with the oracle's own
authenticated media access. Any other private document needs
`readPrivateDocument`; without it the document is unavailable
(`private-reader-unavailable`), never read publicly. An `ipfs://<cid>[/path]`
URI is read from `ipfsGateway` under its `/ipfs/` path; it must name a CID
first and may carry no query, fragment or dot segment (`..`, `%2e%2e` and
the like), else it is refused (`invalid-ipfs-uri`).

**Durable runs.** The anchors a run's first attempt read are stored with the
run (`domainPins` in the run's stored request), and a resumed attempt reads
those revisions (`source: durable-run-pin`). A pinned revision that can no
longer be read falls back to fresh resolution with the finding
`pinned-revision-unavailable`.

**Capsules.** An `x-oracle-capsule` manifest is verified by CID and SHA-256 and
inspected statically: release, compatibility, Master reference and the
external checks still required are reported as `inspected-not-activated`.
Nothing is activated, no tool or permission is added, and a capsule pinned
to another oracle revision is reported (`capsule-oracle-revision-differs`).

Observe mode never changes what a turn may do: a missing, stale or invalid
domain is reported in the provenance and the turn continues with the
existing capability checks. Provenance and its diagnostics are described in
[operations](operations.md#domain-context-rollout-diagnostics).

## Memory engine contract

The Memory Engine keeps memory per (user, domain entity): the user's
personal space is derived from the user's DID and `ORACLE_ENTITY_DID`, and
the shared knowledge spaces (`add_oracle_knowledge`, public and private) are
the entity's. The oracle's agent account (`ORACLE_DID`, the UCAN invoker)
never keys a space. Every engine request the runtime makes carries:

- `Authorization: Bearer <invocation>` + `X-Auth-Type: ucan`: an
  `ixo:memory` / `memory/*` invocation minted from the user's delegation;
- `x-oracle-entity-did: <ORACLE_ENTITY_DID>`, always the configured value,
  never the `ORACLE_DID` fallback the core uses for rooms and feedback;
- `x-room-id` when the user ↔ oracle room is known.

That holds on all four paths: the memory plugin's MCP tools
(`buildMemoryHeaders`), the [first-turn prefetch](#first-turn-memory-prefetch)
(which also sends `oracle_dids: [ORACLE_ENTITY_DID]` in every batch query),
the session-history upload (`POST /messages`) and `GET /debug/memory-schema`.
This contract is Memory Engine 2.0.0's (devnet `1.0.0-develop.10` and later):
an older engine keys spaces by the agent DID and answers the prefetch's
`oracle_dids: [ORACLE_ENTITY_DID]` with 403, and a 2.0.0 engine answers a
runtime older than this one (no header) with `400 ENTITY_HEADER_MISSING`, so
runtime and engine move together. The oracle document tools
(`add_oracle_document`, `list_oracle_documents`, `delete_oracle_document`)
also need the engine's `/knowledge/documents` routes (Memory Engine 2.3.0 and
later, devnet `1.0.0-develop.19` and later); an engine without them answers 404, which the tools
report as a refusal (`The memory engine refused: …`) and nothing is written. The engine refuses a request without the
header or with a malformed one, and
refuses an entity whose on-chain document does not list the oracle's agent
account as a `linkedEntity` with `service: 'matrix'` and
`relationship: 'admin'` (the link the rooms appservice already uses), so
every oracle with memory must carry that link. The members allowed to write
or delete shared knowledge, read the private space or search another
entity's space are the members of that entity itself (controllers, owner,
Matrix admin links, DAO members with voting power). `qiforge-cli
create-entity` already writes the oracle account as a `matrix` / `admin`
linked entity on the entity it creates, so a new oracle is vouched for
without a manual step; an entity created another way needs that link added
by one of its controllers.

The memory plugin's `configSchema` therefore requires `ORACLE_ENTITY_DID`
(`did:ixo:entity:` followed by 32 lower-case hex characters): an oracle with `MEMORY_MCP_URL` and no
entity fails at boot with
`Plugin 'memory' env validation failed for 'ORACLE_ENTITY_DID': …`. Because
the plugin redeclares a core variable, every boot with the memory plugin logs
`[boot] env key 'ORACLE_ENTITY_DID' is defined by both 'core' and 'memory';
'memory' wins.`: expected, the plugin's stricter schema applies. The
prefetch, the history upload and the debug route read the merged env
directly (another plugin may declare `MEMORY_ENGINE_URL`); without a
well-formed entity they send nothing, and the prefetch and the indexer each
log one warning per user object.

## First-turn memory prefetch

The user object fills `state.userContext` (the six slots the prompt composer
renders: `identity`, `work`, `goals`, `interests`, `relationships`,
`recent`) from the memory engine, so the first answer of a conversation
already knows the user. One `POST {MEMORY_ENGINE_URL}/search-enhanced-batch`
carries the six queries; it is authorized with a UCAN invocation for
`ixo:memory` / `memory/*` minted from the user's delegation (the service DID
comes from the engine's `/.well-known/did.json`), with the oracle's domain
entity in `x-oracle-entity-did` and in every query's `oracle_dids`, and the
oracle room in `x-room-id` (see [Memory engine contract](#memory-engine-contract)).
The request starts as soon as the turn's room is known, so it
overlaps the preferences read, attachment handling and the capability router
(request admission runs before the build and is not part of the overlap).

- **Who waits.** A thread with no checkpointed `userContext` (first contact)
  waits for the result for at most `USER_CONTEXT_PREFETCH_CAP_MS`, and the
  result is written to the thread once. A thread that already has one never
  waits and never changes: its later turns only refresh the room's cache in
  the background, so a gather that outlives the cap, or a refreshed answer,
  reaches the user's next session (within `USER_CONTEXT_CACHE_TTL_MS`), not
  the running thread. A channel thread is the exception: a later turn takes
  the room's cached answer when the cache holds a live one (never waiting
  for one; on a miss it keeps its context and the refresh serves a later
  turn). A thread that got nothing on first contact (timeout,
  failure, skip) asks again on its next turn. A gather still unsettled 5 s
  past its request timeout (30 s) is abandoned: the next turn starts a new
  one instead of joining it, and the abandoned one's late answer is dropped.
- **Cache.** Per room, at most 64 rooms per object, lost when the object is
  evicted. An answer with memories lives `USER_CONTEXT_CACHE_TTL_MS`; an
  answer with none (valid, "no memory yet") lives 30 s so a first memory
  shows up quickly. The room's entry is dropped after a memory write tool
  call and after a session-history upload completes. The engine's own 15 s
  result cache and asynchronous cognify can still return a just-written
  memory late. A failed request (HTTP error, network error, timeout, a
  malformed answer, or all six slots failing) is remembered for 60 s and
  skipped, not retried on every turn.
- **No request** when `USER_CONTEXT_PREFETCH=off`, `MEMORY_ENGINE_URL` is
  unset, `ORACLE_ENTITY_DID` is unset or not a domain entity DID (skip
  reason `no-entity`, one warning per user object), the user has no `ixo:memory` delegation (not remembered: the next
  turn tries again), the turn is a supplied-context or task session, the turn
  is in a Matrix group room (the reply goes to every member), or the turn has
  no oracle room.
- **Stored size.** Each slot keeps only what the prompt renders; a slot with
  nothing in it is dropped; every stored string is cut to 400 characters and
  a whole context over 16 KB loses episodes, then entity summaries, until it
  fits. On first contact the thread's `userContext` carries all six keys
  (`{}` for a slot with nothing).
  The rendered block is capped at 2000 characters.
- **Failure reasons** shown in `/debug/context` and the logs carry no engine
  response body.
- **Progress.** A Portal turn waiting past 300 ms on first contact sends a
  `router.update` step (`Recalling your memories…`); the client SDK does not
  render those frames yet.

Measured on devnet (engine 1.0.0-develop.8, a real user space of 345
episodes plus the Companion's public knowledge, uncached, from inside the
cluster): the six-query batch takes p50 439 ms and p95 550 ms (a space of 183
episodes: p50 362 ms), and 648 ms p50 from outside over the public URL. The
engine replays identical queries from a 15 s cache. A cold open, the first
request after the engine evicted an idle space (120 s), took 2.2 s.

The default cap is 4 s (3 s up to 0.56.3). The memory engine reranks each of
the six queries and gives that step 2 s inside a batch (1.5 s before): a slow
reranker call is late, not lost, and nearly all of them answer within 2 s. On
mainnet the rest of the engine's work on a reranked batch takes 0.6 s at p50
and 1.7 s at p95, and this runtime's signing and the network add about 0.35 s,
so 3 s no longer covers a slow batch. Only a slow prefetch waits that long:
between 13 and 17 November 2026, 15 of 4,718 first turns on mainnet (Yo and
the Companion) reached the 3 s cap, and 13 of those prefetches finished within
4 s (7 within 3.5 s). Lower the cap, or set `USER_CONTEXT_PREFETCH_CAP_MS=0`,
to trade the first answer's memory for latency. Behaviour operators see:
[operations](operations.md#turns-user-context-prefetch).

### Private testing report worker

The private report API is off by default. The HTTP shell and the user
object both require `NETWORK=devnet`. A worker host supplies
`createOracleWorker({ privateTestingReports: { method, authorize, execute }, ... })`.
Alternatively pass a synchronous `privateTestingReports(env)` factory that
builds the adapter from the current environment's
`PRIVATE_TESTING_REPORT_LOADER` Worker Loader binding. Return `undefined` to
refuse execution when release or deployment prerequisites are missing.
The host must verify a report-scoped grant for the signed caller and operation in
`authorize` and enforce the expected assignment, input, expiry, method and
revocation. The runtime calls the authorizer again before execution, before
saving a result and before returning a private receipt. The host attests and
pins the Capsule, Skill, entry point, runtime and policy for its isolated
`execute` adapter. The adapter takes an opaque execution ID, selected observations
and a cancellation signal. It must join or resolve a retry by execution ID after
a host restart and handle timely cancellation and cleanup. The runtime includes
the deterministic formatter to check output bytes outside the Capsule.

Both environment switches require the exact value `true`:

- `PRIVATE_TESTING_REPORTS_ENABLED` enables the private routes.
- `PRIVATE_TESTING_REPORT_STARTS_ENABLED` enables new starts and start retries.
  Turn this off to accept reads and cancellations during recovery.

The API also requires a signed UCAN invocation and an
`X-Private-Testing-Report-Grant` header. The typed contracts are exported from
`@ixo/oracle-runtime-workers/private-testing-reports`. Use
`PUT /private-testing-reports/{operationId}` with the v1 request to start and
`GET /private-testing-reports/{operationId}` to read status. Use
`POST /private-testing-reports/{operationId}/cancel` to persist cancellation,
including before a start. Each user object admits one active report at a time. Status responses include the operation ID and status.
Read verified report and evidence bytes through
`GET /private-testing-reports/{operationId}/result`. The receipt is unsigned
runtime evidence. The host is responsible for any signing, delivery, retention
and deletion policy. It must keep the response and grant in the tester's scope.

Operation rows and cancellation markers are in a separate user Durable Object
keyspace. The worker does not register a scheduler task, publish a message or
copy observations into chat. It stores request commitments and private result
files. To recover an interrupted working operation, repeat the start with the
same request and valid grant. Cancellation removes the stored result and
prevents a late result from being committed. A ready status requires reading back both
files and matching the original receipt digest, including on repeat starts.
Automatic retention cleanup is still a deployment requirement.

#### Private devnet Capsule adapter

The optional `createPrivateReportCapsuleWorker` factory from
`@ixo/oracle-runtime-workers/private-testing-reports/capsule` builds the
`privateTestingReports` option. Supply a deployment-owned Worker Loader,
pinned method, scoped authorizer and a trusted `readVerifiedRelease` function.
This release reader must verify the publisher, signature, Capsule CID,
network, revocation and exact signed file set before returning the devnet
release. Never accept these from the request. This checkout has no signed
release or deployed loader binding.

The reader returns `network`, `method`, `SKILL.md` and
`prepare-testing-report.js`. Pin the UTF-8 SHA-256 digests of the two files
as `skillDigest` and `runtimeDigest` respectively, and the result of
`reportCapsulePolicyDigest()` as `policyDigest`. The runtime digest binds the
self-contained JavaScript entry module. Verify the underlying Workers
runtime and resource limits separately during deployment.

Each call loads a fresh module with no parent bindings, outbound fetch or
shared workspace. Its default fetch handler receives only selected observations
as JSON and returns a 200 JSON response with report and evidence records. Use
only a reviewed, deterministic, log-free module. The host requests 250 ms CPU,
zero subrequests and a 15 s cancellation deadline. Output is bounded to 384 KiB
before decoding. Cancellation prevents a result from being accepted. Isolate
reclamation belongs to the platform. A crash before persistence may recompute
the pure result. Verify restart handling, resource enforcement, teardown and
private trace handling before allowing live traffic. The local Workers tests
load the exact unsigned files from `test/fixtures/unsigned-testing-capsule/`
with synthetic release metadata. The draft runs in a fresh isolate for each
case. Its output must match the parent formatter and shared contract fixtures.
The draft has no registry entry, release signature or production binding.

`createSignedReportReleaseReader` in the Capsule entry point verifies the
deployment owner's approval using the IXO credentials kit. Configure the
trusted devnet publisher DID, its DID URL key ID and the receiving oracle DID
independently of the inputs. The host's `readBundle(cid, signal)` verifies
the published Capsule content address and returns its two files plus the
external `attestation` compact JWS. Keep the approval separate from the
content-addressed files because it commits to their Capsule CID. The
`currentKey(cid, signal)` callback must resolve the pinned publisher's
currently authorised 32-byte Ed25519 public key and check release revocation
for that CID on each use. Return null on revocation or uncertain authority.

The publisher signs a protected header with `alg` set to `EdDSA`, `kid`
set to its approved DID URL and `typ` set to `ixo-testing-report-release+jwt`.
The only payload fields are `iss` (publisher DID), `aud` (oracle DID), `nbf`
and `exp` (Unix seconds), `network` (`devnet`) and the approved `method`.
The signature authenticates release approval. Separate tester authority
is required for each operation.

# Channels ingress

`POST /channels/turn` lets IXO Channels submit a text turn to the user's existing oracle session: this deployment's oracle, whether that is the Companion or any other oracle. One runtime serves every channel account (messaging number) bound to this oracle: any registered channel gateway whose DID is listed in `CHANNEL_SERVICE_DID` can bind numbers to this oracle. The route has its own UCAN policy. The generic Portal authentication policy is unchanged.

## Configuration

| Binding or variable            | Purpose                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------- |
| `CHANNEL_SERVICE_DID`          | The channel service DID allowed to invoke this deployment, or a comma-separated list of them. |
| `AUTH_HUB`                     | Optional Cloudflare service binding to Auth Hub.                                              |
| `AUTH_HUB_URL`                 | Auth Hub HTTPS URL when no service binding is configured.                                     |
| `AUTH_HUB_CHANNEL_SERVICE_KEY` | Dedicated credential for Auth Hub channel validation.                                         |

`CHANNEL_SERVICE_DID` is parsed as a list: entries are split on commas, trimmed, empty entries dropped and duplicates removed (`did:web:a.example, did:web:b.example`). An unset value, or one with no entry left, disables the route: it answers `503` with `Channels are not configured`. Binding validation needs the key and either `AUTH_HUB` or `AUTH_HUB_URL`; the service binding is used when both are set. The validation credential is separate from operator credentials. Neither the channel service nor its grant receives a Matrix access token. Required-ness and wrangler syntax are in [configuration](configuration.md#channels-ingress).

An oracle reached on two channels lists both gateways, for example a WhatsApp and a Telegram gateway on devnet: `CHANNEL_SERVICE_DID = "did:web:channels-test.dev.ixo.earth,did:web:channels-test-telegram.dev.ixo.earth"`. Each gateway invokes with its own DID and a grant addressed to it. One `AUTH_HUB_CHANNEL_SERVICE_KEY` serves every channel of the oracle: it is the oracle account's Hub key, and the binding check carries the turn's `provider`, so no key per channel is needed.

## Authorization

The `Authorization` header contains `Bearer <base64 UCAN CAR>`. The `x-auth-type` header is `ucan`. The invocation uses `@ixo/ucan` 2.2.0.

The proof is a direct delegation from the user DID to a channel service listed in `CHANNEL_SERVICE_DID`. The service that signs the invocation must be a listed DID, and the proof's audience must be that same service: a grant addressed to one listed service cannot be invoked by another. Its sole capability is `ixo:channel/invoke` on `ixo:channel:<bindingId>`. Its caveats contain the provider, binding revision, and this deployment's `ORACLE_DID`. Its expiration is at most five minutes away.

The service invokes the same capability for `ORACLE_DID`. Its expiration is at most 60 seconds away. Its sole fact is `{requestId, requestHash}`. `requestHash` is the lowercase SHA-256 hex digest of the exact UTF-8 JSON request body.

The validator checks both signatures, the exact two-member chain, the resource, the caveats, both audiences, and both lifetimes. Wildcards and additional delegation hops are rejected. The channel proof is never deposited as generic downstream tool authority. Existing tool authorization remains responsible for each consequential action.

The validator records no replay marks: a poll repeats its exact body and may reuse an invocation, also concurrently, and the durable receipt makes every repeat return the same run. Once the invocation proves the user, the request spends one unit of that user's channel budget in `RATE_LIMIT` (key `<ORACLE_DID>|channel|<userDid>`, separate from the Portal's `<ORACLE_DID>|user|<userDid>`, so channel polls never push the user's Portal requests into `429` or the other way round); over the limit it returns `429` before Auth Hub is called. `POST /channels/control` spends its own budget (`<ORACLE_DID>|channel-control|<userDid>`), so a gateway polling hard cannot turn a stop into `429`.

Auth Hub receives `POST /api/internal/channels/validate-binding` with the dedicated `x-channels-service-key` header. The body contains `userDid`, `bindingId`, `bindingRevision`, `provider`, and `oracleDid`. Only `{active:true}` allows admission. An unavailable validator fails closed.

- **Polls of an existing run skip it.** The shell first asks the user's object whether the request already has a run (receipt and run row, same body). A warm object answers that poll from SQLite, without booting, without the admission lock and without Auth Hub; a finished reply is therefore released even while Auth Hub is down. A cold object, or a request without a run, goes the full way: the binding check, then admission.
- **Active verdicts are cached for 60 s.** Each isolate keeps an `{active:true}` verdict for `CHANNEL_BINDING_CACHE_TTL_MS` (60 s), keyed by oracle, provider, binding ID, binding revision and user DID, in a map bounded to 1,000 entries (the oldest makes room). An inactive binding (`403`) or a failed check (`503`) is never cached. A revocation is therefore noticed by new admissions at most 60 s late, inside the lifetime of the channel grant that authorized the request (at most 300 s), and a new binding revision is a new key.
- **Attempts check again, uncached.** The binding is checked again only before a queued or recovered attempt executes (`LiveRun.attemptSource` is `dequeue` or `recovery`), straight from the user object (no cache); an attempt that starts right after admission is not checked twice. A binding revoked while its run executes does not stop that run, and its finished reply is still answered to polls; the gateway re-resolves the binding before it delivers a reply.

At admission, an unavailable validator returns `503` and nothing is recorded. Before an attempt, the two outcomes differ. An inactive binding ends the run as `failed`. An unavailable or unconfigured validator defers the attempt: the run becomes `recovering` and is retried on the recovery backoff (`RUN_RECOVERY_DELAYS_MS`, default 5 s, 15 s, 30 s, 60 s). It fails only once `RUN_RECOVERY_ATTEMPTS` deferrals are spent. Whether a retry resumes or starts fresh is derived from the run row, so it holds across an object restart. Each run records the session checkpoint it started from (`start_checkpoint_id`, set at begin and again when a queued run is dequeued). A recovery attempt resumes only when the session's checkpoint has advanced since then, meaning the graph persisted part of the run. It then continues with the reply text so far. Otherwise the graph never saw the input, and the attempt runs fresh with it, without a `resumed` frame. Every retry, fresh or resumed, counts against the recovery cap. Rows written before the column existed always resume, as before. An unreadable checkpoint counts as "not advanced", the same as in the recovery-progress check.

### Key lookups

Verifying a turn needs the keys of three DIDs: the oracle's own (`ORACLE_DID`, from Blocksync), the channel service's (its did:web document, or Blocksync for a did:ixo), and the person's did:ixo (Blocksync). Each lookup is bounded at 3 s. Only those DIDs are looked up; any other DID in a token is refused without a lookup (`Unapproved channel identity`). Each isolate keeps the keys it fetched (`src/channels/key-lookup.ts`, at most 1,000 DIDs, the least recently fetched making room):

- **Fresh for 60 s.** Keys fetched less than `CHANNEL_KEY_FRESH_MS` (60 s) ago are used without a lookup. Older keys are looked up again, and a successful lookup always replaces them, so a rotated key is picked up by the next turn after 60 s while lookups work. Concurrent turns that miss each run their own lookup; a running lookup is never shared between requests (on Workers a request cannot wait on a promise another request started), only the finished keys are kept. Lookups can finish out of order, so keys are kept only when no lookup that started later already stored its keys, and their age counts from when their lookup started: a key just rotated out never replaces the newer keys.
- **Last good keys stand in for at most 10 minutes.** When a lookup fails or times out, the keys of that DID last fetched successfully in this isolate are used for the turn, but only while they are younger than `CHANNEL_KEY_STALE_MAX_MS` (10 minutes since that fetch). Past it, or for a DID never resolved in this isolate, the failure refuses the turn as before (`401 unauthorized`). The bound is the longest a key removed from a DID document during a Blocksync or did:web outage can still be trusted by an isolate (60 s while lookups work). These keys change rarely and deliberately (a key rotation is a chain transaction; a service rotates its did:web key with both DIDs listed in `CHANNEL_SERVICE_DID`); ten minutes rides over a Blocksync restart while staying in the order of a user's channel grant (at most five minutes). Signatures are always verified against keys from a DID document; nothing is accepted without keys.
- **The oracle's own DID never blocks a warm turn.** It is needed by every turn: once its keys pass 60 s, the turn uses them and a background refresh (kept alive by the request's `waitUntil`) replaces them; past 10 minutes the turn waits for the lookup like any other.
- **One retry when nothing can stand in.** A lookup with no usable kept keys (a fresh isolate, or keys past the bound) is asked once more at once when its failure can be transient: a timeout, a network error, an HTTP 5xx or a GraphQL error. A definitive answer (no document, no Ed25519 key, an HTTP 4xx) is not. The retry adds at most one more 3 s timeout per DID; a cold turn whose three lookups all time out twice waits at most 18 s before its `401` (9 s before), under the gateway's 25 s request timeout. A turn whose first oracle lookup timed out and whose retry answers waits about 3 s more instead of being refused.

Every failed lookup logs one line, `[channels] key lookup failed {…}`, with `role` (`oracle`, `gateway` or `person`), `did` (shortened, `did:ixo:ixo1abcdef…uvwxyz`), `source` (`blocksync` or `did:web`), `failure` (`timeout`, `network`, `http_<status>`, `graphql`, `not_found`, `no_keys` or `unsupported`, read from the resolver's error), `attempts`, `elapsedMs`, `recoveredOnRetry`, `staleKeysUsed` (with `staleAgeMs`) and `turnRefused`. A refusal whose keys all resolved logs `[channels] invocation refused {…}` instead, with `reason` `verification_failed` (a signature, chain or capability that does not verify; `code` is the validator's), `unapproved_identity` or `chain` (a valid invocation of the wrong shape). Neither line carries a token, a request body or message text. A failed lookup still answers `401` like a bad signature; a retryable `503` for it needs an `@ixo/ucan` error code and is left for later.

## Tool authority

A channel turn runs with the user's full stored delegation to this oracle: the same delegation, and therefore the same tool authority, as a Matrix turn in the user's oracle room. This is a product decision. The channel grant itself never becomes tool authority, and a channel request that carries a delegation is refused with `403`.

A channel cannot recover a missing delegation. The `delegation_required` re-authorization prompt is posted only for Matrix turns. A NEW channel request is therefore refused, before it is recorded as a run and before any session marker is sent, unless the user's stored delegation is usable: present, with a known expiry, and with more than `CHANNEL_DELEGATION_MIN_REMAINING_SECONDS` (900 s) left, so that a turn never outlives the delegation its tools, memory, files and owner-copy flush run under. The response is `428` with code `delegation_required` and `Delegation required: the user must authorize this oracle again`. The same answer comes back when the delegation exists but cannot load the user's owner copy because it lacks the `ixo:filesystem` grant over `/.oracles` (the boot's `NO_VFS_DELEGATION`). The gateway should tell the user to open the oracle and authorize it. Retrying the same request ID after re-authorization admits it: `POST /delegation` hands the new delegation and its expiry to the user's object at once.

The margin applies where it matters, and nowhere else:

- **At the admission of a new request** (no run yet for its request ID).
- **As its run starts** (`runAttempt`, every attempt): if the delegation is gone or inside the margin when a queued or recovered attempt starts, the run ends as `failed`.
- **Never on a poll.** A poll of a run that exists answers its status (and a finished reply) whatever the delegation's state: inside the margin, expired or revoked.
- **Before a cold object boots** only a live delegation is required (present and not expired), because the boot may load the owner copy under it. A user with none, or an expired one, gets `428` before anything boots; one inside the margin boots, and admission decides. A cold object is rare while a run is live (its keep-alive alarm keeps the object loaded), but follows a deploy: such a poll is answered as long as the delegation has not expired outright.

When the delegation the object holds is inside the margin, a new request re-reads the `ucan_delegation` room state at once (not throttled; the 60 s throttle stays for true misses, when nothing is stored) and adopts a deposit there that outlives the held copy. A `POST /delegation` whose push to the object failed is therefore picked up by the next new request, not up to 15 minutes later.

The object holds the delegation with its expiry (unix seconds), taken from where it arrived: the shell's validation of a request header, the stored deposit record, the `ucan_delegation` room state, or `POST /delegation`. When none states one, the expiry is read off the token itself (the earliest `exp` along its proof chain). A token whose expiry cannot be read is treated as unusable for channel turns. Portal, Matrix and HTTP turns are not checked against the margin; the Portal SDK renews its own delegation.

## Request

```json
{
  "provider": "whatsapp",
  "bindingId": "chb_example",
  "bindingRevision": 1,
  "requestId": "wa:example",
  "remoteMessageRef": "hmac:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "message": "Help me plan my week",
  "context": { "kind": "oracle" }
}
```

`provider` is a provider id matching `^[a-z][a-z0-9_-]{0,31}$` (`whatsapp`, `telegram` and `web` today). The runtime does not enumerate providers: it echoes the id into the grant check (`nb.provider`), the Auth Hub binding check and the `org.ixo.qi.origin` Matrix event, and an id without its own delivery profile is shaped with the generic chat profile (WhatsApp keeps its own). `context.kind` is `oracle` (the gateway's value) or `companion` (accepted for gateways that predate channel accounts); the object is strict, so any other kind or extra field is `400 invalid_request`. The kind does not change behaviour: the oracle is always this deployment's.

`sessionId` is optional on the first request. An existing session must belong to this user and the canonical encrypted oracle room. The session is checked when a request is bound to it, before it starts a run; a poll of an admitted request checks nothing and writes nothing, so it does not mark the user's database dirty. Subsequent messages reuse the binding's session by default. Deleting that session releases the binding: its next message opens a new session.

An oracle can opt into [channel conversation routing](channel-routing.md) with `CHANNEL_SEMANTIC_ROUTING=shadow|on` (default `off`) and an optional binding allowlist. Only channel admission calls the router; Portal and Matrix remain explicit. In `on`, the runtime owns destination selection and treats the gateway's `sessionId` as a hint. `sessionPolicy: "continue"` bypasses semantic selection for an explicit correction. Explicit new/resume controls pin the next admitted turn. The router persists assignments before execution and can clarify without an agent or tools; automatic switching never cancels work. Off-mode session-conflict behavior below is unchanged.

A new request that names a session the user's object no longer holds (deleted in Qi.Space, or never created there) is answered `409 session_conflict`, its receipt is removed and the binding forgets that session. The gateway clears its stored session and sends the **same request ID again without `sessionId`**; that resend is a new body under a free request ID and opens a new session. A request without `sessionId` whose binding still pointed at a deleted session opens a new session at once, with no round trip. A session that exists but is not this user's oracle session (another room, a local session) stays `404 session_not_found`.

Files ride by reference in an optional `attachments` list (1 to 10 entries): each is `{ url, filename, mimetype, size, sha256, kind }`, where `url` is the gateway's signed link to its own copy (`https://<gateway host>/media/<binding id>/<object id>?exp=…&kid=…&sig=…`, valid 30 days; the runtime checks the origin and the path, never the query; never the bytes), `sha256` the lowercase hex digest of what it serves, `size` at most 52,428,800 bytes (the gateway's own 50 MiB bound) and `kind` one of `image`, `video`, `document` or `audio`. A `filename` is never a reason to refuse a turn: one longer than 200 code points is cut to 200, an empty one is named by its kind (`photo`, `video`, `document`, `audio`). `message` still carries the caption or the gateway's placeholder (`[photo]`, `[video]`, `[document: name.pdf]`).

The link is a bearer capability and stays on the server: it is kept on the run's request (`channel.attachments`, for the owner object and for tools) and, for `view_attachment` on later turns, in the user's SQLite table `channel_attachment_links` until it expires or its session is deleted (a row whose file was posted to the session thread, below, keeps its event past the link's expiry). The model, the hidden notes, the stored message metadata and traces know a file only as `channel:<first 16 hex digits of its sha256>`, which the owner object resolves server-side: to the link, else, when the link has expired or fails, to the file's copy in the session thread (`src/attachments/download.ts`), so `view_attachment` and the image recall still read a file after the gateway's 30 days. A link is fetched only when its origin is the host of a `did:web` in `CHANNEL_SERVICE_DID` and its path lies under `/media/<the binding the file came on>/`, without following redirects, and its bytes are used only when their SHA-256 is the one sent. The file goes to a model as those bytes, never by URL, and by size, under the same rule as Portal and Matrix files (`src/attachments/route.ts`): an image as a native block when the model reads images (downscaled to a 1568 px long edge first when the oracle binds `IMAGES`, see [configuration](configuration.md#wrangler-config)); a document of at most 20,480 bytes (20 KiB) as a native file block when the model reads files; a larger document as helper-model text (cut at 50,000 characters) with the original in the sandbox, so the model sees a 500-character excerpt and the sandbox path and its file tools read the rest. The downloaded length decides; only a declared size over the limit skips the native download. Anything the model cannot read natively is turned into text by the helper model. One the gateway no longer serves, refuses or serves with other bytes becomes the note `[File "…" (…) could not be downloaded: …]`, without the link, and the turn runs. Files share the turn's 50 MB download budget: a file that does not fit is noted, never the whole turn refused. A file declared above 25 MB (only a channel video or document can be one) is noted without being read: no model is handed it, and the sandbox archive refuses files over 25 MB (`413`), so it is not archived either; it still reaches the session thread. Channel files are archived as `<name>-<first 12 hex digits of the digest>.<ext>` (`photo-0123456789ab.jpg`), so two photos the gateway names alike never overwrite each other. A resumed attempt downloads and posts nothing again (the message and its files are in the checkpoint). With semantic routing on, a message with files and only the placeholder is not classified and stays in the current conversation, and a message with files is never answered with a clarifying question (that would drop the files). Tools read the raw list as `ctx.session.channel.attachments` for this turn, for example to keep a photo as claim evidence. Runtimes before this field answer a body that carries it with `400 invalid_request`, so a gateway sends files only to oracles on a runtime that accepts them.

Alongside the run, the owner object posts the files as encrypted media events of the oracle in the session's thread, so Qi.Space shows the photo or document under the person's message (`src/attachments/room-media.ts`). None of it is on the turn's critical path: the run names each file by its `channel:` reference as above and never waits for an upload, an event or the room.

- **One read per file.** Each link is read once, under the rules above, and streamed, encrypted chunk by chunk as a Matrix `EncryptedFile` (v2, AES-256-CTR), to the homeserver's `POST /_matrix/media/v3/upload` with the oracle's plugin device (the account's second, crypto-less device that `botCredentials` hands out) and an exact `Content-Length`. On the way the bytes are counted and hashed, and the last chunk is held back until both match what the gateway sent: a file that is not the announced one never completes an upload. The upload carries no file name and the type `application/octet-stream`, so the homeserver operator sees only the size.
- **The turn's copy.** For a file the model may read directly (an image of at most 25 MB, or a document of at most 20,480 bytes) the read keeps a plaintext copy, in message order while the turn's copies stay within 16 MiB. The copy is handed to the pipeline the moment the check passes, before the homeserver answers; the pipeline waits for it instead of downloading the file, counts it against the turn budget like a download, and lets it go once read. Every other file (a video, a larger document, one past the 16 MiB) is read by the extract lane from the gateway when its turn comes, as it would be without the post. A copy that does not come (the read failed or ran out of time) leaves the file to the gateway read; one that came stays the turn's even when the upload then fails.
- **Deadlines.** Up to 3 files of a turn are read at once. The turn waits for a copy at most the per-file read deadline (60 s from opening the link to the check) and the turn's read deadline (120 s from the start, which also bounds the encryption check and the plugin device lookup before the first upload; the run's abort ends that wait too). After the check the upload has its own 60 s for the homeserver's answer, and each event its own 300 s in the background.
- **Events in order, in the background.** Each event is queued on the session's mirror chain (the same chain as the text mirrors, kept alive with `ctx.waitUntil`) right after the mirror pass has queued the person's text, in message order whatever upload ends first, and before the reply. If the text is not queued within 60 s (the session's mirrors are backing off after a failure), the files are queued anyway. A file event is sent at `background` priority through the gateway (see [Matrix continuity](#matrix-continuity)), with a fixed transaction ID that hashes the user, binding, request and file index (`channel-<sha256 hex>`, as the text mirrors do), retried on transient gateway errors; an abort ends the retries. Its event ID is then recorded with the link (`channel_attachment_links.event_id`, added to existing tables at startup), together with what reading the event back needs (`media_json`: mxc, `EncryptedFile` fields, type, name and size, also added at startup), so a later [media read](#web-chat-media) needs no call on the gateway object.
- **Fail closed, and never the turn.** Only a Megolm-encrypted room gets a file: an unencrypted room, no plugin device, a setup that times out, a link the gateway no longer serves, a size or digest mismatch, an upload or send error or a deadline is logged once, without the link, and posts nothing; the turn reads the file from the gateway exactly as before. A homeserver `429` on an upload skips the turn's remaining files.
- **Resumed attempts** post nothing: the first attempt did, or lost its uploads with the object. Tools still read the gateway's list (`ctx.session.channel.attachments`).

### Provider send time

A message turn may carry `providerSentAt`: when the person sent the message according to the provider (WhatsApp's own timestamp on the inbound message), in epoch milliseconds (a non-negative safe integer; whole seconds under both WhatsApp transports). Every turn result lists `provider_sent_at`, and a gateway sends the field only to a runtime that lists it; runtimes before it answer a body that carries it with `400 invalid_request`. It is refused with a notice or an event (`400`). A value more than 5 minutes ahead of the runtime's clock or more than 48 hours old (`plausibleProviderSentAt`) is ignored, not refused: the turn runs without it and logs `[channels] run <id>: providerSentAt ignored (implausible)`; a believable one logs how many ms before the turn it was sent.

The value rides with the run (`channel.providerSentAt`, so a resumed run reads the same) and reaches plugins and tools twice: as `ctx.session.channel.providerSentAt` for this turn, and on the turn's human message as `additional_kwargs.channel_provider_sent_at` (`CHANNEL_PROVIDER_SENT_AT_KWARG`, a number, kept through the checkpoint save), so a plugin reading history sees it for earlier messages too. It lets an oracle tell a message sent before its last reply went out (two messages in a row) from an answer to that reply: the runtime's own message times are when each turn started, and a message sent while a turn ran starts only after it. The runtime does not know when its reply was delivered; the gateway does not pass delivery statuses on.

### Ad entry point

For oracle authors: there is nothing to configure. From `@ixo/oracle-runtime-workers` 0.57.0 every turn result advertises the `entry_point` feature, the gateway starts sending the ad, and plugin code reads it as `ctx.session.channel.entryPoint` (type `ChannelEntryPoint`, exported from the package); an oracle on an older runtime simply never receives it. See [recording the ad from a plugin](#recording-the-ad-from-a-plugin) for a working example.

A message turn may carry `entryPoint`: how the person reached the chat, when the provider says so. Today that is Meta's `referral` object on an inbound WhatsApp message sent right after a tap on a Click-to-WhatsApp ad, every field mapped to camelCase. The gateway sends an ad once. It may hold an ad tapped before the person linked (up to 7 days) and attach it to the connect turn or the first later message, so `sentAt` is when the message that carried the ad was sent, not necessarily this turn's: a plugin uses `entryPoint.sentAt`, never `providerSentAt`, as the ad's time.

```json
{
  "kind": "ad",
  "provider": "meta",
  "sentAt": 1763380000000,
  "sourceType": "ad",
  "sourceId": "120252638173670287",
  "sourceUrl": "https://fb.me/91x4AM4CH",
  "headline": "Chat with us",
  "body": "Internal test ad for a WhatsApp chat link. Please ignore.",
  "mediaType": "image",
  "imageUrl": "https://…fbcdn.net/…jpg?…&oe=6B01DE60",
  "ctwaClid": "AfjK-4OyWoOufgO2Ynmc…",
  "welcomeMessageText": "Hi! Please let us know how we can help you."
}
```

Every turn result lists `entry_point`, and a gateway sends the field only to a runtime that lists it; runtimes before it answer a body that carries it with `400 invalid_request`. It is refused with a notice or an event (`400`). `ChannelEntryPoint` (`src/channels/contract.ts`) is a strict object, so an unknown key is a `400`, and the runtime checks the gateway's caps again rather than repairing anything:

- `kind` is `ad`, `provider` is `meta`, `sentAt` is the epoch ms of the message that carried it (a non-negative safe integer).
- `sourceType` matches `^[a-z_]{1,32}$` and `sourceId` (the ad id) `^[0-9]{1,32}$`; both are required. `mediaType` (`image`, `video`) matches `^[a-z_]{1,32}$`.
- `sourceUrl`, `imageUrl`, `videoUrl`, `thumbnailUrl`: `https:` links that `new URL` parses, at most 2,048 UTF-16 units, without whitespace or control characters. A video ad carries `videoUrl` and `thumbnailUrl` instead of `imageUrl`; Meta's CDN links expire after a few days.
- `headline` (at most 256 code points), `body` (2,048) and `welcomeMessageText` (Meta's `welcome_message.text`, 1,024): not blank, with no control character other than tab and newline (`\p{Cc}`) and no bidi control (`\p{Bidi_Control}`).
- `ctwaClid`, Meta's click id for the tap, matches `^[A-Za-z0-9_-]{1,512}$`; Meta omits it for WhatsApp Status placements.

Invisible format characters (zero-width characters, tag characters) pass these rules: the text is untrusted display data, not checked prose.

The value rides with the run (`channel.entryPoint`, so a resumed run reads the same): in the user's own working database, which is exported to the user's owner store like all conversation data, so it leaves the runtime process that way. It reaches plugin code as `ctx.session.channel.entryPoint` on the turn's runtime context (request-time tools, sub-agents and middlewares, and tools when they run) on each attempt of the run, and at request admission (`RequestAdmissionContext.session.channel`, with the binding, so a handler that answers the turn itself can still record the ad). Request-time hooks run again on a resumed attempt, and admission runs again when an attempt stopped during it, so recording the ad must be idempotent (for example keyed on `sourceId`). Unlike `providerSentAt` it is not put on the turn's human message: not in its content, not in its `additional_kwargs`, so not in the checkpoint or a history read. It is not mirrored to the oracle room (the mirror carries only `org.ixo.qi.origin`), not in the LangSmith metadata, and the runtime logs nothing of it. Every text and link in it was written by the advertiser or Meta: a plugin treats it as data and never gives it to the model as instructions, and logs none of it (the click id least of all). Event turns, `onModelCall` and `channelFailureReply` never see it.

It reaches plugin code only on turns where the agent is built or admission runs. A turn that becomes a [routing clarification](channel-routing.md) is answered without either, and a run cancelled or refused before the build (a stopped request, a missing delegation, a binding no longer active) never gets that far: the ad is not shown to any plugin, and since the gateway does not send it again, it is lost for that person. Admission does not run on a turn with files, so an ad that arrives with a photo reaches plugins only through the agent build.

#### Recording the ad from a plugin

`kind`, `provider`, `sentAt`, `sourceType` and `sourceId` are always present; every other field is optional. A request-time hook is the place to record it: it runs on every built turn with `ctx.kv`, the user's own rows. Key the record on `sourceId` so a retried attempt writes nothing new (add `sentAt` to the key to keep every tap instead of the first per ad), keep only what you need, and leave `ctwaClid` and the advertiser text out of logs and prompts:

```ts
import {
  defineOraclePlugin,
  type ChannelEntryPoint,
} from '@ixo/oracle-runtime-workers';

const ADS = 'ad-attribution/entry-points';

/** What we keep: ids and the ad's time, no advertiser text, no click id. */
type AdRecord = Pick<ChannelEntryPoint, 'sourceType' | 'sourceId' | 'sentAt'>;

export const adAttribution = defineOraclePlugin({
  name: 'ad-attribution',
  version: '1.0.0',
  manifest: {
    title: 'Ad attribution',
    summary: 'Records which ad brought the person to the chat.',
    whenToUse: [],
    visibility: 'silent',
  },
  async getRequestTools(ctx) {
    const ad = ctx.session.channel?.entryPoint;
    if (ad && ctx.kv) {
      // Runs again on every attempt of the run: keyed on the ad id, the
      // first write wins and a retry changes nothing.
      await ctx.kv.update(
        ADS,
        ad.sourceId,
        (current) => {
          if (current !== undefined) return current;
          const record: AdRecord = {
            sourceType: ad.sourceType,
            sourceId: ad.sourceId,
            sentAt: ad.sentAt,
          };
          return record;
        },
        { maxEntries: 100 },
      );
    }
    return []; // records only; adds no tools
  },
});
```

`RequestAdmissionContext` has no `ctx.kv`. A turn that admission passes is built next, so the hook above still sees the ad; only a plugin whose `getRequestAdmission` answers the turn itself (`handled`) must record the ad there, in its own store, before it returns.

Topic deliverables (Matrix topics), provider identifiers, and caller-supplied user identities are not accepted. The body limit is 64,000 bytes. Text is limited to 16,000 characters.

### Delivery notices

The gateway checks the bytes of every file a plan carries after the run that sent it ended, and blocks one with macros, embedded objects, active PDF content, external references, live-data formulas, non-http links or content that does not match its type. The model's reply in that plan still describes the file as sent, and the runtime inspects no file itself (the Companion's object is close to its memory limit on long threads). Two things close the gap. On a chat surface where `send_file` is bound and a gateway delivers the file, the surface bullet and the tool description tell the model what the gateway blocks, to fetch live data and write the values in rather than use a live-data formula, and to say it is sending the file, never that it is attached, ready or delivered (`FILE_SAFETY_NOTE` in `src/plugins/sandbox/send-file.ts`; the Portal, scheduled tasks and Matrix rooms are unchanged). And every turn result carries `features: ["delivery_notice"]`: a gateway that reads it may send the runtime a **notice turn** for a file it blocked for a content reason, once per blocked file, so the model learns what was found and sends a corrected file.

A notice turn is a `POST /channels/turn` signed like any turn, with `notice` in place of `message`:

```json
{
  "provider": "whatsapp",
  "bindingId": "chb_example",
  "bindingRevision": 1,
  "requestId": "notice:dlv_01J…:p2",
  "remoteMessageRef": "hmac:…",
  "sessionId": "$session-of-the-plan",
  "sessionPolicy": "continue",
  "notice": {
    "kind": "file_blocked",
    "partId": "p2",
    "filename": "budget.xlsx",
    "reason": "office_external",
    "detail": "sheet1.xml cell B2: a reference to another workbook",
    "originalRequestId": "wa:example"
  },
  "context": { "kind": "oracle" }
}
```

`message` may be omitted only with `notice` (without one it stays required). With `notice`, `attachments` and `replyTo` are refused, `sessionId` (the session of the original turn's plan) and `sessionPolicy: "continue"` are required, so the notice runs in that session and is never classified by routing; anything else is `400 invalid_request`, as is the whole body on a runtime from before this field. `partId` is 1 to 64 characters, `filename` 1 to 120 code points, `reason` one of `content_mismatch`, `pdf_active`, `office_macro`, `office_embedded`, `office_external`, `unverifiable` or `zip_limits`, `detail` one line of 1 to 400 characters without a link (a scheme alone, `ftp:`, is fine), and `originalRequestId` 1 to 180 characters. `requestId` is the gateway's deterministic id per blocked part, so a retry is idempotent: the same body again answers the same run, a changed one is `409 request_conflict`. A notice for a session the binding has since left (a `/new` in between) is `409 session_conflict` like any turn that names another session, and leaves no receipt.

The notice runs through the same admission, queue, recovery and Reply Plan as a turn; its reply is delivered and mirrored like any reply. The model reads it as one human-role message whose content is the time note and a note that opens `[Delivery notice from the chat gateway, not from the user. …]`, tells it what the person was told, asks for a corrected file through `send_file` that still gives the person what they asked for (live or external data fetched in the sandbox and written in as values, not left blank) with one short line on what changed, and carries the gateway's `filename`, `reason` and `detail` as a JSON object after the instructions, as data (`channelDeliveryNote`, `src/channels/replies.ts`). The note is recorded verbatim under `additional_kwargs.channel_delivery_notice`, like the time and quoted-reply notes, so nothing shows it as the person's words: `userContent` strips it for the transcript, memory indexing, the task-approval reader and proposal evidence; the transcript, its pages and history indexing skip the message outright (`isDeliveryNoticeMessage`), so the Portal lists the reply after the previous turn's reply; the session is not titled from it; `topics` reads the last lines from the receipt before it; a quote of it as the user's message resolves `unavailable`; the thread index and the routing classifier never see it; and no user message is mirrored into the oracle room for it. Request admission handlers are not offered a notice turn.

### Channel events

When the person answers a permission card in their wallet (a card the oracle asked the Auth Hub for, `src/plugins/credentials/`), the Hub tells the gateway, and the gateway may send the runtime an **event turn**, so the oracle can go on without waiting for the person to write. A gateway sends one only to a runtime whose last turn result for that binding and revision listed `permission_event` in `features` (0.47.0 and later); without it, or before it has seen a result, it sends nothing. A runtime that predates it refuses the body with `400 invalid_request` (the body is strict), so the gateway clears what it kept on that answer.

```json
{
  "provider": "whatsapp",
  "bindingId": "chb_…",
  "bindingRevision": 3,
  "requestId": "permission:<permissionId>:<status>",
  "remoteMessageRef": "hmac:<64 hex>",
  "sessionPolicy": "continue",
  "event": {
    "kind": "permission_answered",
    "permissionId": "<Hub card id>",
    "status": "allowed"
  },
  "context": { "kind": "oracle" }
}
```

A second kind, `identity_check_updated` (an identity check at Self went into review, passed or failed), uses the same envelope, authorization, capability (`permission_event` covers both kinds) and rules, with `"event": { "kind": "identity_check_updated", "linkId": "<Self link id>", "status": "in_review" | "passed" | "failed" }` and `"requestId": "identity:<linkId>:<status>"`.

It is authorized like any channel turn (the same invocation, the request hash in its facts, the binding checked at the Auth Hub). `status` is `allowed`, `not_allowed` or `expired`; the body carries ids only, never text from the Hub. `requestId` must be `permission:<permissionId>:<status>`, so a resend is the same request and a second answer for the card a new one. No `message`, `attachments`, `replyTo`, `notice`, `sessionId` or `choice`: the event runs in the binding's current session, with `sessionPolicy: "continue"`. It may carry `render` when the runtime lists `rich_events` ([rich messages](#rich-messages)), and is then answered with the same rich parts as a message turn. It is answered like a turn (`202`, then poll); a `finished` result with an empty `text` and no plan means the runtime said nothing (send nothing).

The runtime admits it like a notice turn (no user message mirrored, never quoted, not routed, not offered to request admission handlers, not a thread line) and, when its run starts, after any turn already running for the person, hands it to the plugins in order (`OraclePlugin.handleChannelEvent`, `src/core/channel-events.ts`). The first plugin that claims the card decides: `ignore` (the run finishes with an empty reply, nothing in the transcript), `reply` (a fixed text sent without the model; its optional `facts` are the structured facts behind the text, for a plugin that extends another and words the reply itself, such as the Yo agent on a failed identity check, and are never sent) or `agent` (the model runs with the plugin's fixed note where the person's words would be). The decision and the note are stored with the run, so a restart reads the same. The note is recorded like a delivery notice (`additional_kwargs.channel_delivery_notice`), so nothing shows it as the person's words. A card no plugin claims, or a plugin that throws, ends with an empty reply. The credentials plugin reads the card at the Hub, or the link at Self, before it says anything; see [channel events](../src/plugins/credentials/README.md#channel-events).

## Responses and retries

An admitted turn returns `202` with `requestId`, `runId`, `sessionId`, and a `queued`, `running`, or `recovering` status. Every turn response also carries `sessionTitle`, the title of `sessionId` at response time (null while untitled), so a gateway can tell the person when a turn ran in a different session than the one it sent, and `features`, what this runtime supports beyond the base contract (`["delivery_notice", "permission_event", "rich_messages", "rich_events", "provider_sent_at", "entry_point"]`: see [delivery notices](#delivery-notices), [channel events](#channel-events), [rich messages](#rich-messages), [provider send time](#provider-send-time) and [ad entry point](#ad-entry-point)); a gateway that predates the field ignores it. A terminal turn returns `200` with its terminal status. A `finished` turn also contains `text` and, when available, `messageId`.

`finished` is the only successful terminal status. A chat run that fails after `send_file` still ends as `finished`, with those files and a line saying the rest is missing, because its files exist nowhere else. Its `text` may be empty after a tool-only completion; the gateway must complete delivery without sending an empty provider message. An absent `messageId` does not mean the turn should be retried.

Polling repeats the original POST body exactly. A fresh UCAN invocation can authorize the same body. Adding the returned session ID to a pending request changes the body and returns `409`. The returned session ID belongs on a later message.

### Admission order

1. The shell reads the body (`400 invalid_request`, `413 request_too_large`), parses it, and verifies the channel invocation (`401 unauthorized`, `403 scope_mismatch`).
2. The user's channel rate limit (`429 rate_limited`).
3. The poll path: a warm user object whose receipt for this request (same body) has a run answers its status now (`202`/`200`). Nothing else happens; steps 4–6 are skipped.
4. The Auth Hub binding check, or a cached active verdict under 60 s old (`403 binding_inactive`, `503 binding_check_unavailable` / `not_configured`).
5. The user's object refuses a request that carries a delegation header (`403 channel_grant_not_tool_authority`). A cold object then needs a live delegation (loaded from storage or the deposited room state; `428 delegation_required`) before it boots, importing the owner copy on a cold start. `NO_VFS_DELEGATION` becomes `428 delegation_required`; the file storage rejecting the oracle (`VFS_AUTH_FAILED`) becomes `403 storage_unauthorized`; any other boot failure is a `503 unavailable`.
6. Admission, in three steps so the per-user admission lock never waits on Matrix:
   1. Under the lock, SQLite only: the receipt (`410 response_expired`, `409 request_conflict`; a request whose run exists is answered here), and the binding's session (`409 session_conflict`).
   2. Outside the lock: the delegation of a new request (`428 delegation_required`), then the session marker of a binding's first message (`428 room_not_ready`) and the session check (`409 session_conflict` for a session that is gone, `404 session_not_found`, `409 room_not_encrypted`). A homeserver refusal of the oracle in the room is `409 room_unavailable`.
   3. Under the lock, SQLite only: bind the session, record the owed room mirrors, begin the run (`202`).

A request refused in step 6 before its run began leaves no receipt: the same request ID can be sent again, with the same or another body.

### Errors

Every refusal has the body `{ "code": "<code>", "message": "<text>" }`. A gateway maps it by `code` first and by status second. `428` (Precondition Required) means a precondition on the user's side is missing: the gateway tells the user what to fix and retries the same request once it is fixed; it is never treated as a transient outage. `503` is transient and may be retried with backoff. Two refusals report failures that retrying cannot fix, and are final: `409 room_unavailable` and `403 storage_unauthorized`. The gateway should answer them with its failure reply at once instead of retrying.

| Status                  | `code`                             | Meaning                                                                                                                                                                                                                                  |
| ----------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`                   | `invalid_request`                  | Body missing, not UTF-8, not JSON, or not the request shape.                                                                                                                                                                             |
| `401`                   | `unauthorized`                     | No valid user-rooted channel invocation (header, chain, grant or lifetime).                                                                                                                                                              |
| `403`                   | `scope_mismatch`                   | The invocation does not cover this binding, provider, revision, oracle or body.                                                                                                                                                          |
| `403`                   | `binding_inactive`                 | Auth Hub reports the binding inactive.                                                                                                                                                                                                   |
| `403`                   | `identity_required`                | The binding check got no channel identity.                                                                                                                                                                                               |
| `403`                   | `identity_mismatch`                | The channel identity does not match the request.                                                                                                                                                                                         |
| `403`                   | `channel_grant_not_tool_authority` | A channel request carried a delegation.                                                                                                                                                                                                  |
| `403`                   | `storage_unauthorized`             | Final. The user's file storage rejected the oracle's credentials (VFS 401/403) while the owner copy loaded. Do not retry; send the failure reply.                                                                                        |
| `404`                   | `session_not_found`                | The session exists but is not this user's session in the user's oracle room.                                                                                                                                                             |
| `409`                   | `request_conflict`                 | The request ID already belongs to another message body.                                                                                                                                                                                  |
| `409`                   | `session_conflict`                 | The binding already has another session, or the named session is gone. Clear the stored session and resend the same request ID without `sessionId`.                                                                                      |
| `409`                   | `room_not_encrypted`               | The user's oracle room is not end-to-end encrypted.                                                                                                                                                                                      |
| `409`                   | `room_unavailable`                 | Final. The homeserver refuses the oracle in the user's oracle room (`M_FORBIDDEN`/403, the bot is not a member). Do not retry; send the failure reply.                                                                                   |
| `410`                   | `response_expired`                 | The run was pruned; the request cannot execute again.                                                                                                                                                                                    |
| `413`                   | `request_too_large`                | The body is over 64,000 bytes.                                                                                                                                                                                                           |
| `428`                   | `delegation_required`              | No usable delegation: none, unknown expiry, under 900 s left, or no file-storage grant. Re-authorize.                                                                                                                                    |
| `428`                   | `room_not_ready`                   | The user has no oracle room yet. Finish the oracle's setup.                                                                                                                                                                              |
| `402` `403` `429` `503` | `turn_refused`                     | Final for this message. A plugin refused the turn (`gateTurn`); the body carries `reason`, `retryAfterSeconds` and `action` when present (below). Send `message` to the person; nothing was recorded, the same request id may be resent. |
| `429`                   | `rate_limited`                     | Over the user's rate limit.                                                                                                                                                                                                              |
| `503`                   | `not_configured`                   | Channels or Auth Hub binding validation are not configured (or `AUTH_HUB_URL` is not HTTPS).                                                                                                                                             |
| `503`                   | `binding_check_unavailable`        | Auth Hub could not be reached or answered badly.                                                                                                                                                                                         |
| `503`                   | `unavailable`                      | Anything else. The shell logs `[channels] turn failed unexpectedly: <name>: <message>` (the message bounded to 300 characters, nothing from the request).                                                                                |

A `turn_refused` body (HTTP status = the refusal's: `402` payment needed, `403` not allowed, `429` too many, `503` try again shortly):

```json
{
  "code": "turn_refused",
  "reason": "insufficient_credits",
  "message": "You're out of IXO credits. Top up to keep chatting.",
  "retryAfterSeconds": 60,
  "action": { "label": "Top up credits", "url": "https://…" }
}
```

`reason` is the plugin's `code` (stable, `[a-z][a-z0-9_]*`), `retryAfterSeconds` a whole number from 1 to 86,400, `action` one call to action (`url` https, `label` at most 40 characters); each is omitted when the refusal has none. `message` is plain text, complete on its own and safe to show: send it to the person as one reply, and `action` as a link button where the channel has one (else `\n\n<label>: <url>`). Log `reason`, never the person. The runtime keeps no per-sender throttle for channels: the gateway does (one reply per binding, sender and reason in 10 minutes; a successful turn clears it).

### Durability

The tuple `(userDid, bindingId, requestId)` identifies one durable run. Concurrent submissions and requests after object restarts reuse it. A different request body under that tuple returns `409 request_conflict`. An aborted, failed, or interrupted run remains terminal. Retrying it never starts a replacement model or tool execution.

Completed channel runs follow the ordinary seven-day run retention: database boot removes their request, answer, segments, and tool marks, set-based in one transaction. The same transaction retains only a tombstone: the run ID, its terminal status and when it was pruned. Until then, the receipt keeps the binding ID, request ID, body hash, run ID, session ID, when it was written, and the state of its oracle room mirrors, inside the user-scoped database. The same boot removes the receipt of every tombstoned run. No message text enters the receipt or tombstone. Any request for a pruned run returns `410 response_expired`, whatever its body, and writes no new receipt, for as long as its tombstone exists. The canonical session and Matrix transcript keep their existing retention policy.

Pruning, from the user object's housekeeping alarm, in batches of at most 200 rows per table and tick (a full batch comes back a minute later):

- **Receipts whose request never started a run**, once 7 days old (`CHANNEL_RECORD_RETENTION_MS`). A request refused before its run began removes its own receipt at once; what is left is the rare request whose object stopped between its receipt and its run.
- **Tombstones**, 7 days after their run was pruned, so about 14 days after the run ended. **Replay horizon:** a request ID sent again after that is a new request and runs again. A gateway must not reuse a request ID for a different message, and must not resend an old one after this horizon.

Storage growth is therefore bounded by two weeks of channel traffic per user: under 100 bytes per tombstone, plus one receipt per live or recent request.

## Reply Plans

A finished turn also carries `plan`, the reply as the ordered parts to deliver. `text` is then the plan as one Markdown message, with artefacts as links, for gateways that predate plans (without a plan it is the model's reply). A gateway that reads `plan` ignores `text`. The user's oracle room mirror shows the same rendering, posted once per run. The run record itself keeps the model's own text.

```json
{
  "status": "finished",
  "text": "Here's the week…",
  "plan": {
    "v": 1,
    "parts": [
      {
        "partId": "p1",
        "kind": "text",
        "text": "Here's the week. **Wednesday** is the tight one."
      },
      {
        "partId": "p2",
        "kind": "artifact",
        "artifact": {
          "artifactId": "3f9a…",
          "title": "Week plan",
          "url": "https://companion.example/a/3f9a…#k=…",
          "mime": "text/markdown",
          "bytes": 2140,
          "expiresAt": "2026-10-25T09:00:00.000Z"
        }
      },
      {
        "partId": "p3",
        "kind": "text",
        "text": "Want me to block the focus time?"
      }
    ]
  }
}
```

- **Order and identity.** Parts are delivered in order. `partId` is stable for the run, so `(userDid, bindingId, requestId, partId)` identifies one provider message. A re-poll returns the same plan.
- **Text is chat Markdown:** `**bold**`, `_italic_`, `~~strike~~`, inline code, fenced code, `-` and `1.` lists, `>` quotes and links. It has no headings, tables or HTML. The gateway maps it to provider syntax. A part fits the profile's `bubbleMax` (1,500 characters on WhatsApp); the gateway still splits at the provider's hard limit and never truncates.
- **An artefact is a link to a document** the user opens in a browser. Send it as a button or a link with previews off. The title can be up to 120 characters; shorten it where a provider needs less (a WhatsApp CTA header takes 60).
- **A file is an attachment.** A `file` part (`{ url, filename, mimetype, bytes?, caption?, expiresAt? }`) is a file the oracle made, sent with `send_file`. `url` is a signed bearer link of about 3 hours, at most 3,800 characters and without credentials: fetch it without credentials or redirects, keep it out of logs and metrics, and never hand it to the provider. A gateway that cannot read the kind refuses the whole plan and falls back to `text`, which carries the file as a link line with its caption.
- **Nothing to send.** An empty `parts`, like an empty `text`, completes delivery without a provider message. `plan` is absent when a run finished without one (a run from before plans); fall back to `text`.
- **At most `maxPartsPerRun` parts** (8 on WhatsApp). An ordinary answer arrives as text parts, without an artefact; an artefact part comes only with document-length output or a file the user asked for, between text parts that keep the substance in chat (the `create_artifact` message and question, or a spilled step's first and last paragraphs). A gateway may still merge adjacent text parts to respect a provider's pacing.

The runtime picks the WhatsApp, Telegram or Slack profile from `provider`, and a generic chat profile for any provider without a profile of its own (a provider id equal to another profile's name, `matrix` or `generic`, gets that profile). See [chat delivery](chat-delivery.md).

## Matrix continuity

The session marker uses a deterministic transaction ID for the binding and the request that opens the session. Message mirrors use deterministic transaction IDs for the user, binding, request, and author. A lost response or a retried mirror therefore reuses the original Matrix event.

Matrix is off the channel critical path. The only Matrix send a channel request waits for is the session marker of a binding's first message (its event ID is the session ID); concurrent first messages of one binding share that marker. The user's oracle room mirrors are owed by the request's receipt and sent in the background:

- **Owed durably.** Admission records that the run owes the room its user message, then begins the run without waiting for Matrix. When the run ends, its reply (the rendered Reply Plan, as the channel user received it) is owed too, or nothing more when it ended without one. Each mirror is recorded in the receipt once it is posted, and is never sent twice.
- **Answered first.** A poll of a finished run returns `finished` with `text` and `plan` at once, whether its mirror succeeded, is still in flight, or failed. A mirror failure never fails or delays a turn or a poll, and the admission lock is never held across a Matrix call.
- **Retried, then abandoned.** A failed mirror is retried by the user object's alarm with backoff (1 minute, doubling, at most an hour), with the same transaction ID. It is abandoned after 8 failed attempts (about 3 hours), or at once when the homeserver refuses the oracle in the room (`M_FORBIDDEN`/403). Each failure logs one counter line, `[channels] channel_mirror_failed=1 author=… run=… session=… attempt=n retry_at=…: <error>`, and an abandoned mirror logs `[channels] channel_mirror_abandoned=1 … reason=room_forbidden|attempts_spent: <error>`.
- **In order per session, eventually.** Within a session the mirrors are posted in the order they became due (each user message before its reply), and a failed mirror holds the session's later mirrors back until it succeeds or is abandoned. Qi.Space can therefore lag the WhatsApp conversation, and, after an abandonment, miss a message, but never shows it out of order. Portal mirrors of the same session are not held back by a failed channel mirror.
- **Files after their message.** A message's files (see [Request](#request) above) are posted on the same per-session chain, after the message's text mirror and before the reply: the owner object queues them right after the mirror pass has queued that text. A file's event is not owed by the receipt and is not retried by the alarm; it is retried on transient gateway errors with its own transaction ID and given up after its 300 s bound. When the text mirror itself fails, the files that follow it on the chain are still posted, and the text then lands after them when the alarm retries it.

A file event is one `m.room.message` sent by the oracle, inside the Megolm-encrypted room:

```json
{
  "msgtype": "m.image",
  "body": "photo.jpg",
  "filename": "photo.jpg",
  "info": { "mimetype": "image/jpeg", "size": 48213 },
  "file": {
    "url": "mxc://<homeserver>/<media id>",
    "v": "v2",
    "key": {
      "kty": "oct",
      "key_ops": ["encrypt", "decrypt"],
      "alg": "A256CTR",
      "k": "…",
      "ext": true
    },
    "iv": "…",
    "hashes": { "sha256": "…" }
  },
  "m.relates_to": {
    "rel_type": "m.thread",
    "event_id": "<session id>",
    "is_falling_back": true,
    "m.in_reply_to": { "event_id": "<session id>" }
  },
  "org.ixo.qi.origin": {
    "v": 1,
    "transport": "whatsapp",
    "binding_id": "<binding>",
    "remote_ref": "hmac:…"
  }
}
```

`info.mimetype` and `msgtype` come from the file's own first bytes, not from the gateway's claim: the sniffed type (or the claim when it is the more precise name of the sniffed container, such as `audio/mp4` in an ISO-BMFF box), kept only when it is a raster image (`image/png`, `image/jpeg`, `image/gif`, `image/webp`), a common video or audio type or `application/pdf`; anything else, and bytes no signature matches, is `application/octet-stream`. `m.image` is used only for a raster image, `m.video` / `m.audio` for those types, `m.file` for the rest. `body` and `filename` are the cleaned file name (`sanitizeAttachmentFilename`: no control, format or bidi characters, the last path segment only); the person's caption is the text mirror and is not repeated. There is no unencrypted variant: the owner object posts only into a room it knows is Megolm-encrypted, and the gateway refuses to send content carrying an attachment key (`file.key`) into a room it does not see as encrypted. The gateway never answers these events: the bot SDK drops the oracle account's own messages before they reach it, and the ingest pipeline drops them again (`own`). An upload whose event could not be sent stays on the homeserver unreferenced; its key existed only in memory, so its ciphertext cannot be read.

Both mirrors and the file events use the gateway's encrypted timeline event path (`sendEvent`, which carries the `org.ixo.qi.origin` content), at `priority: 'background'`. In `@ixo/matrix-bot-workers-sdk` 0.7.0 that SDK path dispatches every event at the `interactive` priority (only `sendText` / `sendNotice` take a priority) and keeps no outbox of its own: the receipt is the outbox. The gateway therefore runs background `sendEvent` calls through a lane of its own (`BACKGROUND_SEND_CONCURRENCY`, 2 at a time, `src/matrix/gateway-do.ts`): at most two of them sit in the SDK's rate-limited sender ahead of a reply, the rest wait in the gateway. One account sends every mirror and file event of the deployment; see [operations](operations.md) for the homeserver rate limit this needs.

Whether a room is end-to-end encrypted is asked from the homeserver once per room: encryption cannot be turned off in Matrix, so a "yes" is kept in the user object (memory and storage). The user's oracle room is resolved once per object instance.

The `org.ixo.qi.origin` content contains only `v`, `transport`, `binding_id`, and `remote_ref`. This metadata is inside the encrypted event. It contains no phone number, raw message ID, contact ID, or profile name. Human messages also expose the same envelope through `metadata` in both session-history APIs.

## Validation limits

The focused workerd tests exercise real UCAN signatures, negative authorization cases, concurrent duplicate admission, SQLite close and reopen, an abrupt Durable Object abort immediately after admission, session reuse, ownership rejection, and required mirror failures. They also cover a session released by its deletion, a reply mirrored once across the run end and repeated polls, the missing-delegation refusal, and receipt pruning. `src/channels/turns.test.ts` also proves that a turn is admitted and a finished reply answered while the mirrors hang or fail, that a hanging mirror does not hold up another request or a poll, that failed mirrors are retried from the alarm in order and abandoned on `M_FORBIDDEN`, that a request naming a deleted session answers `409 session_conflict` without a receipt and its resend without `sessionId` opens a new session, and the 7-day pruning of receipts and tombstones; `src/shell/channel-route.test.ts` that a poll of an existing run makes no Auth Hub call (also while Auth Hub is down), that active verdicts are cached for 60 s and refusals never, and that channel requests have their own rate-limit key; `src/do/user-object-lifecycle.test.ts` that a poll answers under a delegation inside the margin while a new request is refused, that a delegation inside the margin re-reads the deposited room state, that VFS 401/403 answers `403 storage_unauthorized` and a homeserver 403 `409 room_unavailable`, and that the encryption check is cached. A channel run driven by the run coordinator over the real SQLite store keeps its reply. `src/attachments/room-media.test.ts` proves, against a fake homeserver and gateway, that a file is streamed once, encrypted, with no name or type on the upload, decrypts to the person's bytes, and hands its copy over before the homeserver answers; that the event's type comes from the bytes; that a digest mismatch never delivers the last chunk (an empty last chunk included), that a size mismatch, an upload `5xx`/`401`, a gateway stall and a homeserver stall each end as they should (the copy kept when only the upload failed), without the link in the error; that a turn's files are uploaded a few at a time, a `429` skips the rest and the turn deadline resolves the missing copies; and the keep and transaction-ID rules. `src/do/room-mirror.test.ts` proves that a file event waits for the session's text mirror, keeps the queue order rather than the upload order, and stops retrying once its signal aborts; `src/do/user-object-lifecycle.test.ts` that the owner object hands the copies over at once and posts the events after the person's text, in message order, at background priority, recording their events; that an unencrypted room, a missing plugin device, a hung setup and a resumed attempt post nothing; that Matrix media is read from the homeserver on the plugin token (legacy endpoint on 404) and decrypted in the user object, and that a 401 fetches fresh credentials once; `src/matrix/gateway-do.test.ts` that `eventMediaInfo` answers small JSON and gives up at its deadline or the caller's signal, that an attachment key is never sent into a room the gateway does not see as encrypted, that background sends hold at most two places, and that concurrent first callers share one plugin-device login and a reported rejection re-logs in once; `src/matrix/ingest.test.ts` that the oracle's own media event never becomes a turn; `src/attachments/channel.test.ts` that a pending copy is read instead of a download, checked and counted like one and never used for another reference, that a file whose link is gone is read from its room copy, and that a file over 25 MB is noted unread; `src/do/turn-attachments.test.ts` that the thread events are kept with the links past their expiry, kept by a resend, and added to an older table. Run coordinator tests cover enqueue order and deferred attempts. `src/channels/turns.test.ts` proves that repeated polls make no extra dirty mark or session check, `src/shell/channel-route.test.ts` that an over-limit request gets `429` without an Auth Hub call and that two concurrent identical requests under one invocation are both admitted, and that every refusal carries `{ code, message }` while an unexpected failure answers `503 unavailable` and is logged, and `src/do/user-object-lifecycle.test.ts` that the binding is not checked again after the shell did, that a missing or expired delegation is refused with `428` before the object boots, that a boot failing with `NO_VFS_DELEGATION` answers `428` while any other unclassified failure propagates, that a delegation deposited after a refusal is admitted at once, and that a missing Companion room answers `428 room_not_ready`. These tests do not contact a live model, Auth Hub, WhatsApp, or Matrix homeserver.

Companion's `feat/workers-runtime` deployment must adopt the released runtime and configure these bindings. Live onboarding, revocation, encrypted Matrix event inspection, and provider delivery remain deployment acceptance checks. `pnpm test:e2e:channels` in the example app is the operator-run acceptance harness for them ([testing](testing.md#harness-end-to-end-minutes-local); its variables and checkpoints are in [`docs/testing/channels-acceptance.md`](../../../docs/testing/channels-acceptance.md)).

## Web chat history

The web chat (`provider: "web"`) keeps no transcript in the browser or the gateway: a browser that opens the chat reads the conversation back from the person's own object, page by page, with `POST /channels/history`. WhatsApp and Telegram keep theirs in the person's app and never call it.

### Ownership across revisions

A web binding keeps its sessions across its consent revisions (`sessionsSpanRevisions`): signing out everywhere, disconnecting at the Auth Hub and signing in again re-activates the same binding id at a new revision, and the person continues the same conversation with its whole history. For `web` a session is the binding's when a `channel_session_bindings` row of ANY revision names it, when it is the binding's current `channel_sessions` row, or when one of its `channel_requests` receipts names it. That rule serves two things only: history, and a web turn's own session (a web turn naming a `sessionId` the binding never held answers `409 session_conflict`). A turn of any provider that names a session another binding holds (and its own binding does not) answers `409 session_conflict` too, so a WhatsApp or Telegram binding never writes into the web chat's conversation, nor the other way round. The turn path continues the binding's bound session on every provider (`channel_sessions` is keyed by binding id).

Session controls are refused for `web` (`assertChannelControlAllowed`): `POST /channels/control` with `provider: "web"` answers `403 control_not_supported` for every command (`stop`, `status`, `new`, `resume`, `topics`, `rename`) before any authorization, Auth Hub call or object call, and the user object refuses it again. The web chat keeps one conversation, and its earlier sessions are reachable only through history, under a grant the person's own browser proved: a gateway holding only a turn grant can neither list (`topics`) nor reopen (`resume`) them. Every other provider keeps its controls, revision-scoped as before.

### Authorization

`authenticateChannelHistory` verifies a history read exactly like a turn, with its own capability:

- one direct grant from the person (`did:ixo:…`) to a listed `CHANNEL_SERVICE_DID`, invoked by that same service: a chain of exactly two;
- the grant's ONE capability is `ixo:channel/history` on `ixo:channel:<bindingId>` (never `ixo:channel/invoke`: a turn grant cannot read history and a history grant cannot run a turn), and it lives at most 90 s (the Auth Hub mints it for 60 s; the rest is clock skew); the invocation expires within 60 s;
- `nb.deviceId` names the browser device whose signature unlocked the grant (`dev_` + 43 base64url, required, the same in grant and invocation: otherwise `403 scope_mismatch`); a grant that names its start (`nbf`) must have been issued for at most 90 s (the Auth Hub's grants name none);
- `nb.provider` and the body's `provider` are both `web` (anything else: `403 scope_mismatch`), `nb.bindingRevision` is the body's, `nb.oracleDid` is `ORACLE_DID`;
- `nb.queryHash` is the lower-case hex SHA-256 of the canonical query JSON (`canonicalHistoryQuery`: the keys present in the order `after`, `before`, `limit`, no spaces), so the gateway can only ask for the exact page the person's device signed at the Auth Hub;
- the facts are `[{requestId, requestHash}]` with `requestHash` the SHA-256 of the raw body, as for turns.

Then the route checks the binding with the Auth Hub (`validate-binding`, provider `web`) on EVERY read, never from the isolate's cache: a browser signed out everywhere or disconnected stops reading at once. There is no replay store: the invocation lives 60 s and names its exact body, and the Hub refuses a device signature's nonce twice. The route has its own rate-limit budget per binding (`RATE_LIMIT`, key `<ORACLE_DID>|channel-history|<bindingId>`), spent after the invocation verified and before the Auth Hub call. The body is at most 4 KB (`413 request_too_large`).

### Request and page

```json
{
  "provider": "web",
  "bindingId": "chb_…",
  "bindingRevision": 3,
  "requestId": "web-history:<uuid>",
  "query": { "limit": 20, "before": "c1.…" }
}
```

`limit` is 1-50 turns (default 20); `before` and `after` are exclusive and never both. The answer:

```json
{ "items": [
    { "kind": "divider", "id": "div:<sessionId>", "at": "<ISO>", "sessionId": "…" },
    { "kind": "message", "id": "<message id>", "sessionId": "…", "role": "user", "at": "<ISO>",
      "text": "…", "remoteRef": "hmac:…|null",
      "files": [ { "ref": "channel:<16 hex>", "name": "photo.jpg", "mime": "image/jpeg", "size": 123456 } ] },
    { "kind": "message", "id": "…", "sessionId": "…", "role": "oracle", "at": "<ISO>",
      "text": "…", "requestId": "<gateway request id>|null", "plan": { "parts": [ … ] } }
  ],
  "prevCursor": "c1.…|null", "nextCursor": "c1.…|null", "hasOlder": true, "hasNewer": false }
```

- Every session the binding owns, oldest first by creation (at most the newest 200), read as one conversation and paged by turns exactly like `GET /sessions/:id/messages` within one session (`pageSessionsTranscript`); a `divider` stands before each session but the first, in the page that holds that session's first row. A binding that owns no session answers an empty page.
- Tool messages, summaries, hidden notes (attachment text, delivery notices, events, runtime nudges), failed replies and Portal sessions the binding never held never appear. A `role: "user"` item is the person's own message on THIS binding only: its recorded origin (`org.ixo.qi.origin.binding_id`) is the binding being read (never a Portal message or another binding's turn written into the same session), and its turn's request id (`channel_request_id`, recorded on every channel user message) is a person's message id (`wa:`, the gateway's ids for text, taps and files, the referral first message included); a gateway-composed input (the `connect:` opening prompt) is left out, its reply kept. For a message written before the id was recorded, the request id of the run that answered it (while kept) decides; with none, it is NOT listed. An agent message is listed only when it answers this binding's own input, or is matched to one of this binding's runs. A file the person sent is a `[File sent: <name>]` line in `text`, and, when it came through a channel (it has a `channel:` reference), an entry of the item's `files`: `ref` (the file's opaque reference, the one to ask `POST /channels/media` for), `name`, `mime` and `size` as the message recorded them (`size` absent when it recorded none), in the order sent. `files` is absent when the message had no channel file. It comes from the message row the page already read: no link, Matrix id or other lookup. An oracle item's `plan.parts` carries an artefact as `{ kind: "artifact", artifact: { artifactId, title, url, mime, bytes, expiresAt } }`: its `artifactId` is the one to ask `POST /channels/media` for.
- `remoteRef` is the turn's `remoteMessageRef` exactly as the gateway sent it (`hmac:<hex>`), only for this binding's own messages; the runtime never sees the browser's `clientMsgId`.
- An agent message is matched to its run ONLY by the run's recorded final message id (`turn_runs.message_id`, the last AI message the run wrote, indexed by `idx_turn_runs_message`, made on the first history read), for a channel run of this binding (`run_id = channelRunId(bindingId, request_id)`) in the same session. That message carries the run's `requestId` and, while the run is kept (7 days; plans are pruned with their runs), the Reply Plan the gateway was given, with `text` = the plan as the model reads it (files named, not linked); the other agent messages of the same run are then left out (the plan is what the person received). An agent message no run names (an earlier message of a turn without a plan, a run pruned after 7 days, a Portal reply) keeps its text, `requestId: null` and no plan: a plan is never guessed. A run that finished with a plan but wrote no message (the busy line, the files of a failed run) is found through its input's recorded request id (`turn_runs` by `run_id = channelRunId(bindingId, requestId)`) and comes as one item `id: "run:<runId>"` right after that input, with its `requestId` and `plan`, while the run is kept; an empty plan (a busy line that was not sent) shows nothing. One item per run: such a run's partial text is then left out.
- Cursors are `c1.` + base64url of `[sessionId, messageId]`, at most 512 characters (a longer one, or one outside `[A-Za-z0-9._-]`, is `400 invalid_request`; the runtime never issues a longer one: that cursor is answered `null`); one that does not decode, names a session the binding does not own or a message the session does not hold is `400 invalid_cursor`.
- Refusals: `401 unauthorized` (no or bad invocation, chain or lifetime), `401 expired` (the grant or the invocation has expired), `403 provider_not_supported` (not `web`), `403 revision_mismatch` (a grant of another revision), `403 scope_mismatch` (another oracle, query or body), `403 binding_inactive`, `413 request_too_large`, `428 delegation_required`, `429 rate_limited`, `503 binding_check_unavailable`, `503 not_configured`, `503 unavailable`.

Every read is a bounded, indexed range read of the person's own SQLite (`messages` by `thread_id, created_at`, person and agent rows only: tool and system rows are skipped by SQLite and never decoded; the binding tables by `binding_id`; `turn_runs` by `message_id` and by `run_id`; `turn_run_plans` by `run_id`), through the same page tier as any other read; no other object is called. The object answers the page as JSON text across RPC.

## Web chat media

The gateway keeps a web chat file for 31 days. After that, history still shows it, read from the person's own object: a file the PERSON sent from its encrypted copy in the session thread (`attachments/room-media.ts`), a document the ORACLE made (`create_artifact`) from the user's `artifacts` row. An oracle's files are not added to Matrix, and a sandbox `send_file` file is not served here.

### Authorization

`authenticateChannelMedia` verifies a media read like a history read (above), with its OWN capability `ixo:channel/media` on `ixo:channel:<bindingId>`, minted by the Auth Hub against a fresh signature of one of the binding's browser devices (the proof labelled `ixo-channel-web-media/1`; a history proof keeps `ixo-channel-web-history/1`): web only, `nb.bindingRevision` the body's, `nb.oracleDid` this oracle, `nb.deviceId` the same in grant and invocation, the grant at most 90 s and the invocation 60 s, the facts naming this exact body, and `nb.queryHash` the lower-case hex SHA-256 of `canonicalMediaQuery(query)` (UTF-8):

- file: `{"kind":"file","ref":"channel:0123456789abcdef","sessionId":"$abc"}`
- artifact: `{"artifactId":"<32 hex>","kind":"artifact","sessionId":"$abc"}`

Keys in alphabetical order, no spaces, each value a JSON string exactly as `JSON.stringify` writes it (the same bytes as the browser's `JSON.stringify` of an object built in that key order). An `ixo:channel/history` grant never reads media, whatever its `queryHash`, and an `ixo:channel/media` grant never reads a page (`401 unauthorized` both ways); a grant for one file never reads another file, another session or a document (`403 scope_mismatch`). Then the route spends the per-binding budget (`RATE_LIMIT`, key `<ORACLE_DID>|channel-media|<bindingId>`, the binding's own numbers: 100 / 60 s in the example; over it `429 rate_limited` with `Retry-After: 60`) and checks the binding with the Auth Hub (`validate-binding`) on EVERY read, never from the isolate's cache. Every refusal, the invocation's included, is answered as `{ "error": "<code>" }`: `400 invalid_request`, `401 unauthorized`, `401 expired`, `403 provider_not_supported`, `403 revision_mismatch`, `403 scope_mismatch`, `403 binding_inactive`, `413 request_too_large`, `503 binding_check_unavailable`, `503 not_configured`, `503 unavailable` (every 503 with `Retry-After: 5`), then the object's answers below. The route writes one channel request point like the others (`blob9` = `file` or `artifact`, [operations](operations.md#channel-request-metrics)).

### Request

```json
{
  "provider": "web",
  "bindingId": "chb_…",
  "bindingRevision": 3,
  "requestId": "web-media:<uuid>",
  "query": { "kind": "file", "sessionId": "$…", "ref": "channel:<16 hex>" }
}
```

or `"query": { "kind": "artifact", "sessionId": "$…", "artifactId": "<32 hex>" }` (`ChannelMediaBody`, strict: no other key; `sessionId` 1-255 printable ASCII without a space, `^[\x21-\x7e]{1,255}$`, `ref` `^channel:[0-9a-f]{16}$`, `artifactId` `^[0-9a-f]{32}$`, exactly what the Auth Hub accepts; the body is at most 4 KB). The binding must hold the session (`ChannelTurns.bindingOwnsSession`: a binding row of any revision, its current session or one of its request receipts, as ONE query of three indexed `EXISTS` probes), the file's link row must name this binding and the session, and the artefact row must name the session; anything else is `404 not_found` with the same body as an unknown one. A deleted session takes its link rows and artefacts with it, so it answers `404` too.

### Answers

- A file: `200` with the plaintext as the body, `content-type` (the type in the room event when it is a valid media type, else `application/octet-stream`), `content-length` (the size in the room event), `x-ixo-file-name` (the name in the room event, percent-encoded UTF-8; a lone surrogate becomes U+FFFD), `x-ixo-sha256` (the lower-case hex SHA-256 the gateway announced when the file arrived) and `cache-control: no-store`. The body is checked on the way: never more and never fewer bytes than `content-length`, and the SHA-256 at the end; the last chunk is held back until both match, so a file that does not match fails its body (the caller sees a broken body, never a whole wrong file), and the read is logged. The headers are built before the body is handed on; if they cannot be, the object's body is cancelled at once (its slot freed) and the answer is `502 upstream`.
- A document: `200` with `application/json`, the envelope the share link's ciphertext opens to: `{ "v": 1, "title", "mime": "text/markdown", "content", "createdAt" }`. It is read from the row, also after the share link expired or was revoked, and no share link is read, made or extended.
- Refusals, as `{ "error": "<code>" }`: `404 not_found` (no row: unknown, not owned, never posted to the thread, the session deleted; or the event itself is gone: unknown or redacted; or the homeserver answers 404 for the media), `413 too_large` (above 25 MiB, `CHANNEL_MEDIA_MAX_BYTES`, before anything is read), `429 busy` with `Retry-After: 2` (a read of this person is in flight), `502 upstream` (the homeserver or the Matrix gateway object failed, or the event names no size), `504 timeout` (the answer's headers were not ready within 35 s, or the legacy event lookup took over 15 s), and the object's own refusals (`428 delegation_required`, `403 identity_mismatch`). A temporary Matrix failure is never `404`. No `410`: a file whose copy is gone cannot be told apart from one that never had one. No Matrix id, mxc URL, key or homeserver error reaches the answer.

### Room copies: no gateway hop

When a channel file is posted to the session thread, the link row keeps what reading it back needs next to `event_id`: `media_json` (the mxc, the `EncryptedFile` fields with the file's key, its type, name and size; `channel_attachment_links`, an additive column added at startup by `PRAGMA table_info` + `ALTER TABLE … ADD COLUMN`, like `event_id`). A media read of such a row goes straight from the person's object to the homeserver: the shared Matrix gateway object is not called at all. Only a row written before the column existed (or one whose `media_json` does not parse) is read through ONE `eventMediaInfo` call on the gateway object, capped at 15 s (`CHANNEL_MEDIA_EVENT_LOOKUP_TIMEOUT_MS`), never retried in a loop; a failure is `502`, the cap `504`, and only a missing or redacted event `404`. The key lives only in the person's own object storage: never logged, never answered, deleted with its row (the session's deletion) and replaced when a resend's post records its own event.

### Limits

- One media read per user object at a time (`ChannelMediaSlot`): a second, the same reference included, is `429 busy` at once, before the object boots or reads SQLite; nothing queues in the object.
- Two deadlines per read. Everything before the answer's headers (the object's boot, the ownership reads, the legacy event lookup, opening the homeserver download) within 35 s (`CHANNEL_MEDIA_HEADERS_DEADLINE_MS`, under the gateway's 40 s wait for headers): past it the read is `504 timeout` at once, the download is cut and the slot freed, so a retry after the gateway gave up is served, not `busy`. The whole read within 50 s (`CHANNEL_MEDIA_DEADLINE_MS`, under the gateway's 55 s), from the call to the last byte: past it the homeserver read is cancelled and the body fails. The shell's own steps before the object (the invocation check, the limiter, the Auth Hub check, bounded at 10 s) hold no slot. The slot is released on every path: the last byte, a refusal, a failed check, an upstream error, the deadline, or the caller cancelling the body.
- The object's plugin device token is reused as for every attachment read (a `botCredentials` call on the gateway object only when the object holds none, or once after a homeserver 401).
- The body is a byte stream read on demand across RPC: a chunk is read from the homeserver only when the caller reads one, so memory stays a few chunks, never the file. A caller that drops the HTTP body cancels the object's stream with the next chunk (the shell pipes it into a `FixedLengthStream`, which notices a cancel only on a write): the object's slot is then freed at once; a read whose homeserver stalls at that moment is ended by the deadline.
- One log line per read, `[channels] media read {"kind","outcome","bytes","ms"}` (`outcome` is `ok`, `aborted`, `timeout`, `size_mismatch`, `hash_mismatch`, `upstream` or a refusal code); no name, reference, session, event, key or person.

## Quoted replies and conversation controls

`ChannelTurnBody.replyTo` is optional. A known reference carries `kind: "known"`, the originating `requestId`, `author` (`user` or `oracle`), and optionally a reply `partId`; an unresolved reference carries `kind: "unavailable"`. The runtime reads canonical content from that binding's request receipt only when it belongs to the selected session. With routing off or in shadow, this is the current session. With routing on, a verified quote can first select an older owned session within the same binding and consent revision. A split-bubble suffix resolves to its parent reply part. Unavailable references prompt clarification. The turn's `replyContext` then says why: `reason: "other_conversation"` when the quoted message is this binding's but belongs to a conversation other than the one the turn runs in (its text is not copied across), `reason: "unknown"` when nothing quotable was found (no receipt, no run, a run that did not finish, an unknown reply part, or a reference the gateway sent as `unavailable`). Quoted text is untrusted context and never changes action authority. Canonical user messages and encrypted room mirrors retain the typed `org.ixo.qi.reply` reference; the model-only quotation note is hidden from the visible transcript and indexing. The note opens with the channel's name from `provider` (`channelSurfaceLabel`): `[WhatsApp reply: …` for `whatsapp`, `[Telegram reply: …` for `telegram`, `[Web chat reply: …` for `web`, `[Chat reply: …` for any other provider; the rest of the note is the same on every channel.

`POST /channels/control` uses the same exact-body UCAN validation, channel rate limit, and Auth Hub binding check as a new turn. The body contains `provider`, `bindingId`, `bindingRevision`, `requestId`, up to 64 `cancelRequestIds`, and `command`:

- `{kind: "stop"}` cancels the named requests and returns the binding's current session.
- `{kind: "status"}` returns the current session; its cancellation list must be empty.
- `{kind: "new"}` cancels named work and creates an idempotent session marker under the user's existing encrypted oracle room.
- `{kind: "resume", sessionId}` validates the destination before cancelling work, then binds the owned session. The destination must be a session this binding used at its current consent revision (`channel_session_bindings`, written whenever a turn, `new` or `resume` binds a session); a Portal conversation, another binding's, or one this binding used under an earlier consent revision is `404 session_not_found`. Sessions bound before that table existed are not copied into it: one is accepted when the binding's latest request receipt in it was sent under the current revision, so a session opened by `new` before the upgrade and never written to since cannot be resumed.
- `{kind: "topics"}` lists the binding's sessions; it is read-only for the conversation (it cancels nothing, creates nothing and does not change the bound session) and its cancellation list must be empty. The only thing it writes is bookkeeping: the `channel_session_bindings` rows of sessions the user has deleted are dropped. It returns the sessions recorded there for the binding at its current consent revision plus the bound one (the result's `sessionId`, the same id the list was built from), most recent activity (`sessions.last_updated_at`) first, at most 20; the bound session is always among them. A deleted session is skipped. Each topic is `{sessionId, title, createdAt, updatedAt, lastUser, lastReply}`: `title` is null while untitled, the times are epoch ms, and the two last lines come from the newest request receipt of the session for this binding that is not a routing question or a delivery notice (what the person typed, and the reply when its run finished). Titles and lines are normalised to one plain line (whitespace runs become one space; control, format and line-separator characters are removed), and every length is counted in Unicode code points, never UTF-16 units: lines are clipped to 200, titles to 200. Lines are null when nothing is available, when the receipt was sent under an earlier consent revision, or when its stored request cannot be read. `topics` lists at most the 20 most recently active of them and has no age cutoff: an old session is listed as long as it is among the binding's 200 most recently bound. Only those 200 sessions are read (a turn, `new` or `resume` that binds a session refreshes its time), so a session not bound for a long time while 200 others were may be absent even if it was recently active.
- `{kind: "rename", title}` sets the bound session's title, replacing a generated one. The title is normalised as above and must be 1 to 80 code points; the placeholder `Untitled` (any case) is `400 invalid_request`, since the automatic titler would overwrite it. No bound session is `404 session_not_found`, and a refused rename leaves no receipt, so a corrected retry under the same id is accepted. Its cancellation list must be empty.

The response contains `requestId`, `sessionId` (nullable before the first session), the command kind, and `title`: the title of `sessionId` after the command, null when it is untitled, unknown or there is no session (a session still named `Untitled` counts as untitled). A `topics` response adds `topics`. A receipt stored before `title` existed replays with `title: null`. Controls use durable receipts separate from turn receipts. An altered body under the same control ID returns `request_conflict`; identical retries return the original result. A control refused while its destination is checked (`resume` to a session it may not use, `new` without a usable delegation) removes its receipt, so a corrected body under the same ID is accepted. `new` stores the session it created on its receipt; a retry after a later failure reuses it instead of creating another. Cancellation tombstones reserve even not-yet-admitted turns. Admission, queued attempts, and recovery check that reservation, so once the tombstones are written nothing named can start. A request whose run already exists is still answered from that run: a stop that arrives after the run finished does not hide its reply. A stop signals every named run first and then waits once, at most the run supersede grace for all of them together; it answers success even when a run is still winding down (a tool call in flight cannot be interrupted, and retrying the stop would not end it sooner). Matrix I/O and stopping runs happen outside the SQLite admission lock. A later control can cancel an older session switch while its Matrix call is outstanding; the older switch cannot subsequently rebind the channel. Cancelling never undoes completed external effects.

A channel session's conversation (what the user said and the oracle's replies; never tool calls, tool results, extracted file text, or a reply to a turn that read memory, see `src/memory/session-history-indexer.ts`) is indexed into the memory engine once the session has been quiet for `CHANNEL_HISTORY_INDEX_DEBOUNCE_MS` (default 3 min) after its last finished run; each finish restarts the wait, so a burst of messages is one upload and one invalidation of the room's prefetch cache. The wait is an in-memory timer: it keeps the user object resident until it fires, and an instance that ends before then (a deploy, a crash) drops it, leaving the tail to the session's next trigger (its next finished run, the next new session, a deletion). Only the tail after the session's `lastProcessedCount` is read, page by page from a cursor the object keeps (a fresh object scans the transcript once), and it is uploaded in chunks of at most 200 messages or 256 KiB of content, the count advancing after each accepted chunk. A run that finishes while the session is being indexed, at any stage, gets one more pass for its tail. After a failed pass the session is not tried again for 1 min, doubling to at most 1 h and reset by a success; a deletion is indexed regardless. The scoped memory invocation and the task exclusions apply as for other sessions.

A later channel turn takes the room cache's gathered context (empty slots included) only when the cache holds a live answer; it never waits for one. On a miss — right after an upload invalidated the room, after the cache TTL, or after a failed gather — the turn keeps its checkpointed context and the room is refreshed in the background (one gather per room at a time), so the refreshed answer reaches a later turn. Only a channel thread's first contact waits, as on other clients; Portal and Matrix threads keep their first-contact context. This is bounded freshness, not synchronous extraction: a fact said in a channel reaches the prompt after the quiet period, the engine's own extraction, and a refresh that a later turn starts.

Deploy this runtime before the matching gateway. No additional Auth Hub grant or room topology is introduced. Control receipts and cancellation reservations use `CHANNEL_RECORD_RETENTION_MS`; they are pruned in bounded housekeeping batches (both tables are indexed on `created_at`). A session's `channel_session_bindings` rows are removed with the session.

# Auth Hub action review (disabled by default)

`HUB_ACTIONS_ENABLED=true` adds the on-demand `request_hub_action`,
`request_chain_transaction` and `hub_action_status` tools plus read-only
`hub_action_capabilities`, `hub_action_options` and
`describe_chain_messages`.
Only a channel turn is offered the tools that prepare an action
(`hub_action_capabilities`, `hub_action_options`, `request_hub_action`,
`describe_chain_messages` and `request_chain_transaction`, all request-time
tools, `getRequestTools`): Auth Hub binds every review to the turn's channel
binding, so on a Portal, Matrix or other turn they could only refuse, and a
model offered them read the refusal as an Auth Hub outage. Those turns get
`hub_action_status` alone (a boot-time tool: an action prepared in a channel
chat is followed from the Portal too, where the conversation is mirrored),
whose description tells the model that Hub actions are prepared only in a
channel chat and never to call their absence an outage. The handlers still
refuse off a channel turn, in words (`NOT_A_CHANNEL_CHAT_REASON`: Auth Hub was
not contacted, nothing was prepared, ask in the channel chat; or
`HUB_ACTIONS_OFF_REASON`), never a bare `{status: 'unavailable'}`.
Discover capabilities first: Auth Hub returns enabled kinds, exact registered
form field descriptors, transfer limits, the chain-transaction message types
(`chainTx`) and the configured network. The request tool
accepts a strictly typed candidate operation from
`@ixo/action-protocol`: the model is given each kind's fields, required keys
and types without the protocol's limits and patterns, and the handler checks
the call against the kind's whole protocol schema (a refusal names the field),
then `parseOperation`. The runtime adds the authenticated owner, current
channel binding/revision, session, run, request and tool invocation. It checks
the active binding again before calling Auth Hub. The model cannot supply those
identity fields or approve an action. The existing `prepare_action` Portal card
path remains available independently.

The contract is `@ixo/action-protocol` 0.9.0 (published to npm with the
Auth Hub release that serves it). This runtime declares protocol version 7
on its Hub calls (see below). Outcomes still
arrive as `ixo.auth-outcome/2`, so it needs a gateway that parses that
envelope (gateway PR 20); the bank receipts it hands the gateway keep the
0.4.1 shape (see [coin sends](#coin-sends-any-token)).

The oracle uses `AUTH_HUB_URL` (an HTTPS origin) and
`AUTH_HUB_CHANNEL_SERVICE_KEY` to create and read operations; both are
required (the `AUTH_HUB` binding alone is not enough), and the plugin's tools
are offered only when the flag, the URL and the key are all set.

Only a run an inbound channel message started may prepare a review (its run
record carries the channel's `remoteMessageRef`; a scheduled or background run
is refused): that is provenance, not a usage cap, and there are no per-run or
per-user prepare caps (every action still needs the owner's review in Auth
Hub). A retry of the same tool call is the same prepare. A refusal reaches the model
as `{ status: 'unavailable' | 'expired', reason }`. Auth Hub's capabilities
are cached per owner object for 60 s. The Hub's idempotency key is the
SHA-256 hex of `runId:toolCallId` (fixed length). A retry whose reserved
expiry has passed returns the reference recorded for it, or `expired`, and
never POSTs a past expiry. The owner object
reserves the canonical request and stable expiry before the Hub POST, so an
interrupted response can be retried with the same key and bytes. It stores each
immutable initial reference with its original turn in SQLite. The
finished run's Reply Plan contains a `hub-action` part with a typed
`actionReference` and short summary (the plan takes it only from a
`prepared` result whose `summary` equals the reference's title). On a chat
surface (`ctx.session.surface.kind === 'chat'`, which every channel turn is)
the `prepared` result of `request_hub_action` and
`request_chain_transaction` also carries `note`: the user is shown the action automatically as a card
with its title and a "Review action" button, so the model must not repeat
the link or the title, must not say it has not executed or signed anything,
and replies with one short line or nothing. The gateway renders the part as
that card; gateways that predate plans and the Companion room mirror get the
title linked to the review (`planText`). A result on the Portal stream has
no plan and no card, so it carries no note (today both tools refuse anything
but a channel turn). The model's text is delivered as written; the note is
the only guard against a reply that repeats the card. Polling the original
`/channels/turn` request retrieves `hubActionOutcomes` from SQLite first (callback-delivered
outcomes included, so an Auth Hub outage hides nothing already known). A poll
then refreshes at most ONE action that has no terminal outcome (`succeeded`,
`failed`, `declined`) from Auth Hub's authenticated status, with a 3 s timeout
and a per-action backoff of 15 s doubling to 10 min (the attempt is spent
before the read), and stops refreshing an action 24 h after its review
expired. The newer outcome by `sequence` wins; outcome sequences never move
backwards on write (an older one is ignored), and the object is marked dirty
only when an outcome is new or a refresh was scheduled (the backoff is
owner-copy state); a poll that refreshes nothing marks nothing. This read also recovers a callback that was lost.
The callback does not count as user access. Hub rows (requests, references,
outcomes) are pruned from the alarm, at most hourly, 30 days after their
review expired.

Auth Hub can post the same typed event to `/api/internal/actions/outcomes`,
signed with its service DID key: `x-auth-hub-timestamp` (unix seconds),
`x-auth-hub-key-id` (`did:web:<hub host>#key-0`) and `x-auth-hub-signature`
(base64url Ed25519 over `${timestamp}.${audience}.${sha256hex(rawBody)}`).
The route is on when `HUB_ACTIONS_ENABLED=true`, `AUTH_HUB_URL` and
`AUTH_HUB_CHANNEL_SERVICE_KEY` are set, and answers `401` otherwise. The Hub
DID comes from `AUTH_HUB_URL` (never from the request); its document is read
from `${AUTH_HUB_URL}/.well-known/did.json` (https only, at most 64 KB, no
redirects, through `AUTH_HUB` when bound), must carry that exact DID and the
`#key-0` key; only such a document's key is cached, for one hour per isolate.
The checks that need no key run first: all three headers present, the Hub's
key id, a well-formed timestamp within 300 s either way, a signature that
decodes to 64 bytes; a callback failing them causes no Hub read. The document
is read again at most once a minute per isolate after a finished read,
whatever its outcome (a Hub `503`, a network error, a document for another
DID). A running read is never shared between requests (on Workers a request
cannot wait on a promise another request started), so callbacks that arrive
while one runs each read for themselves. A signature the cached key does not verify reads it once more
under the same limit (a key rotation). The audience is the origin of
`ORACLE_PUBLIC_URL` when it is set (a Worker reachable under several
hostnames), else the origin of the incoming request URL, so a callback signed
for another oracle, or for another hostname, fails. There is no shared callback secret
any more (`AUTH_HUB_ACTION_OUTCOME_KEY` is removed); an
`x-auth-hub-outcome-key` header the Hub still sends during its transition is
ignored, never required. A valid signature is not trusted on its own: the
receiver checks the event against its stored original reference and confirms
it through Auth Hub's authenticated status API before storing it. A replay of
an outcome already stored at that action id and sequence, with the same
content, is acknowledged without a Hub read. Outcomes are compared in the
0.4.1 receipt shape: an action prepared at protocol version 2 (runtime
0.23.0) gets its callback without the bank `denom`/`amountBaseUnits`, while
the confirming status read (version 3) carries them.
Neither a callback nor a model turn executes a transfer. Hub-owned native
transfer events remain status only. A resource open is not treated as
acceptance or submission.

The operation registry and owner review live in Auth Hub. Enabling this runtime
flag requires compatible Hub routes, registered account and binding policy,
separate inbound/outbound service credentials, and gateway support for typed
`hub-action` parts and `hubActionOutcomes`. Local tests do not establish live
channel, wallet, provider or form-owner acceptance.

Other HTTP hosts can import the framework-independent
`@ixo/oracle-runtime-workers/hub-actions/client` subpath. Pass a registered
oracle key and HTTPS Hub origin to `HubActionClient`, call `capabilities()` to
construct only supported operations, then `request()` with a stable request key
and expiry in Unix **seconds**. Persist both before POST. The same key must
reuse identical bytes on retry. `status(reference.id)` is an authenticated
owner-scoped recovery read; an operation reference alone is never completion.
The `@ixo/oracle-runtime-workers/hub-actions/request` subpath implements these
checks for hosts with a durable `reserve`/`record` store. Envelope versions
are `ixo.auth-action/1`, `ixo.auth-capabilities/2`, `ixo.auth-outcome/2` and
`ixo.auth-options/3`; unsupported kinds and versions fail closed.

The runtime declares protocol version 7 (`?version=7`) on the capabilities,
prepare, status and options calls. Version 7 is the 0.9.0 contract: version
6 plus the four group steps on `ixo.chain.tx.v1` ([group
steps](#group-steps)); options still answer
`ixo.auth-options/3`. Version 6 is the 0.8.0 contract: version 5 plus 29
more `ixo.chain.tx.v1` message types ([chain
transactions](#chain-transactions)). Every parser refuses a capabilities
document, review step or receipt that names a type it does not know, so
Auth Hub lists and accepts each level's types only from callers at that
level or above (`chainTxMessageTypesForLevel`: the four 0.6.0 types at 4 and
5, the 33 at 6, all 37 at 7), and refuses a prepare with a type above the
caller's level with `400 protocol_version_required`. An older Auth Hub
reads `?version=` against its closed list (1 to 6 on 0.8.0, 1 to 5 on
0.7.0) and answers each call that declares a version it does not know with
`400 invalid_request`. The client then negotiates down the ladder 7, 6, 5
(`HUB_PROTOCOL_VERSIONS` in `src/hub-actions/client.ts`): the
capabilities read refused that way is asked again at the next lower
version until one is answered, and the Hub is spoken to at that version for
`HUB_PROTOCOL_RECHECK_MS` (10 min, per client, so per owner object) before
7 is tried again. Only the capabilities read decides the version: an
options or status read refused at it lets the capabilities read settle the
version again and is retried once only if that changed it (a Hub rolled
back); otherwise it fails on its own (`hubReadRefused`) and the operations
keep their version. On devnet an options route that refused 7 and 6 (a Hub
bug) once walked the client down to 5 and the next prepare went at 5,
which this rule prevents. A prepare uses the version the
capabilities read before it settled on and is never retried at another
version (its 400 can be a real refusal of the operation). So while Auth Hub
is still on 0.8.0 every Hub action keeps working and the 33 level-6 types
are offered without the group steps; on 0.7.0 only the 0.6.0 chain types
are offered; a Hub that refuses version 5 too gets `HUB_UPDATE_REQUIRED`
(below). The order stays: Auth Hub (with its website) on 0.9.0, then the
channel gateways on 0.9.0 (a 0.8.0 gateway cannot parse a receipt with a
group step and drops the outcome), then this runtime. Version 5 is the 0.7.0 contract: version 4
plus the application card (`ixo.bid.submit.v1`) and the claim card
(`ixo.claim.submit.v1`), with their receipts `ixo.bid.submission.v1`,
`ixo.claim.submission.v1` and `ixo.submission.failed.v1`; options still
answer `ixo.auth-options/3`. Auth Hub lists and accepts those kinds only at
version 5 (a 0.6.0 parser cannot read them), so Auth Hub must accept version
5 before a version 5 runtime is deployed (Auth Hub PR 86). An Auth Hub
that refuses version 5 as well (its closed list is 1 to 4) answers each
capabilities, prepare, options and status call with `400 invalid_request`:
the runtime then tells the model, in fixed
words, that Auth Hub must be updated (`HUB_UPDATE_REQUIRED`), and keeps
every action and outcome it holds; polls keep answering from SQLite and a
Hub callback that cannot be confirmed is refused (`409`), so Auth Hub
retries it. Version 4 is the 0.6.0 contract: version 3
plus chain transactions (capabilities list `ixo.chain.tx.v1` with `chainTx`,
the Hub accepts its prepare, receipts carry `steps`); options still answer
`ixo.auth-options/3`. Auth Hub lists the kind only to version 4 callers (a
version 3 runtime parses capabilities with the 0.5.0 exact-key parser and
would fail on it) and refuses an `ixo.chain.tx.v1` prepare from an older
caller with `400 protocol_version_required`, so Auth Hub must accept version 4
before this runtime is deployed.

Deploy order: Auth Hub and its website on @ixo/action-protocol 0.9.0 (accepts version 7) → channel gateways on 0.9.0 → runtimes.

Version 3 is the 0.5.0 contract:
capabilities with per-denom `transfer.limits`, any-denom bank sends, receipts
with `denom` and `amountBaseUnits`, options with the owner's tokens. Version 2
callers (runtime 0.23.0) keep the 0.4.1 shapes; without a version Auth Hub
answers v1 (the three P1 kinds only, v1-filtered outcomes) and refuses a P2
prepare with `protocol_version_required`. The Hub stores the version per
action for the outcomes it pushes. Pairing: this runtime must run with gateway PR 20 (it accepts the v2
envelopes and the P2 receipt kinds); gateway PR 19 understands only
`ixo.auth-outcome/1` and must never run against this runtime (a v2 outcome
fails the whole turn). Outcomes arrive as `ixo.auth-outcome/2`; `expired` and
`cancelled` (never executed, receipt null) are terminal like `succeeded`,
`failed` and `declined`, so a poll stops refreshing them. Gateways that read
`hubActionOutcomes` must accept the v2 envelope.

Protocol package `0.5.0` supports bank sends of any listed token, exact signed
statements, Gmail connection/removal and one reviewed plain-text email, Google
Calendar connection/removal and one reviewed event, document read-access
requests, and new private text files. `hub_action_options` requests
`ixo.auth-options/3` and obtains confirmed connections, requestable document
identifiers, existing action resources and the owner's bank tokens for the
current owner and channel binding; an older options version is refused. The
runtime adds `ownerAddress`, the IXO account address read off the owner's
`did:ixo:ixo1…` DID (`null` for any other DID), beside the Hub's `ownerDid`. Each connection carries its `gmail` or `calendar`
service; do not use a profile-only Gmail connection for sending. Old Hub clients
still receive Calendar-only options version 1 by default. The tool accepts no
model-supplied identity. The shared
`operationJsonSchema` is the tool schema source; there is no second runtime
operation catalogue. Capability and options reads may be used by any registered
oracle account with the compatible channel adapter.

## Coin sends (any token)

A coin send is a `cosmos.bank.send` message of `request_chain_transaction`:
one message for a single send, or a step of a batch. There is no separate
send tool any more: this runtime never prepares the older `ixo.bank.send.v1`
card, and the generic `request_hub_action` refuses that kind (and
`ixo.chain.tx.v1`) with a pointer to `request_chain_transaction`. Auth Hub
still serves `ixo.bank.send.v1` for older runtimes, and this runtime still
reads and relays the outcome of such a card (below).

The model supplies only the recipient, a decimal `amount` in the token's
display units (`"1.5"` for 1.5 IXO) and an optional `denom` copied from
`hub_action_options` `transfer.tokens` (at most 50: `denom`, `symbol`,
`decimals`, `verified`, `balanceBaseUnits`; absent = `uixo`). When a
transaction has at least one bank step or stake (`cosmos.staking.delegate`),
the owner object reads the options once for the call, fresh (the balances
must be current, at the protocol version: version 7, answered as options
version 3), and for each bank step refuses a denom that is not in the list
(it never guesses an `ibc/…` hash), converts the amount to base units with
the listed `decimals` using integer arithmetic (`toBaseUnits`), refuses more
fraction digits than the token has and a zero amount, and refuses when the
bank steps of one token together, with the stakes for IXO, exceed its listed
balance (`chainTxAmountsInBaseUnits`). A transaction without a bank step or
stake reads no options. A new group proposal's coin sends and stakes
([group steps](#group-steps)) are converted the same way
but never checked against the owner's balance (the group's own account
pays when it carries the proposal out); IXO needs no options read, another
token's decimals come from the same list (`chainTxNeedsTokenList`), and a
token it does not list is refused (`messages[0].actions[1].denom: …`). Refusals name the step: `messages[0].denom: …`,
`messages[2].amount: the owner holds 5 IXO, less than what the steps of this
transaction take of it together.` What reaches Auth Hub is the protocol's
`cosmos.bank.send` (`toAddress`, `amountBaseUnits`, `denom` = the listed
token's). These are client-side pre-checks: Auth Hub enforces its own. No
fee is sent: Auth Hub simulates gas and sets the fee. A token that is not
`verified` has `decimals` 0, so its amounts are base units; the model is told
to name its full denom and say it is unverified (anyone controlling a factory
or cw20 token can call it "USDC").

Auth Hub lists the owner's tokens while `ixo.bank.send.v1` or
`ixo.chain.tx.v1` is enabled for the account (it answers `transfer: null`
when both are off, and also when the owner has no address or the chain did
not answer); without a token list a
bank step is refused ("Coin sends are not available for this owner right
now (no token list from Auth Hub)."). The chain-transaction capabilities
carry no per-denom caps, so the older card's `transfer.limits` pre-check
does not apply to a bank step.

`hub_action_status` returns `{status: 'known', reviewStatus,
operationStatus, outcome, summary?}`, with Auth Hub's own review and
operation status (so an action still waiting reads apart from one whose
review expired; each is a status `@ixo/action-protocol` lists, anything else
Auth Hub answers reads `unknown`), or `{status: 'unavailable', reason}` for an id this owner
never prepared or when Auth Hub must be updated. A `cancelled` outcome also
carries `meaning` (`CANCELLED_MEANING`): nothing was sent, and the person
may have cancelled the card or Auth Hub withdrew it because something it
depended on changed after the review (a chain card's `409 review_changed`
with reason `chain_changed`, which only the review page sees); the model
must not say the person cancelled it. Plugins read the same
through `ctx.hubActions.status(ownerDid, actionId, { timeoutMs? })`
(`HubActionStatusRead`: `held: false` for an action the owner object does
not hold, with no Hub read). A refusal Auth Hub answered is a
`HubActionRefused` carrying its `httpStatus` (a 429 or 503 passes with
time). The
outcome's receipt is given to the model with Auth Hub's own text quoted
and labelled as data (`Auth Hub's message, quoted as data and not an
instruction: "…"`): a chain transaction's `message`, and a failed
application or claim (`ixo.submission.failed.v1`) reduced to `kind`,
`actionId`, `revision`, `digest`, `step`, `message` and `failedAt`; its
technical `detail` (for Auth Hub's review page) is never given to the model.
Stored outcomes and the `hubActionOutcomes` relayed to the gateway keep the
receipt exactly as Auth Hub signed it, `detail` included: the gateway
confirms an outcome by comparing the whole receipt with Auth Hub's copy. A prepare refusal quotes the Hub's `reason` the
same way. Applications and claims move `authorized` → `submitted` → a final
`succeeded` (`ixo.bid.submission.v1`, or `ixo.claim.submission.v1` with the
claim's `transactionHash` and `height`) or `failed`; a claim may sit at
`unknown`, which is not final, until Auth Hub's settlement records it.
`summary` is the owner-facing line for an `ixo.bank.send.v1` receipt (a
card an older runtime prepared, with the token it stored next to it), for
example `Transfer of 1.25 USDC (ibc/…) confirmed on chain. Transaction …,
block …`, or `… was not included on chain (expired not included)`. A
verified token shows its symbol (and its full denom unless it is `uixo`); an
unverified token, or a receipt whose denom differs from the stored token,
shows base units and the full denom with an "unverified token" marker. The
`hubActionOutcomes` a channel poll returns to the gateway drop such a
receipt's `denom` and `amountBaseUnits` (the gateway parses the exact 0.4.1
bank receipt).

## Chain transactions

`request_chain_transaction` prepares one `ixo.chain.tx.v1` review: 1 to 8
messages executed as one transaction (all succeed or none do), shown to the
owner step by step in Auth Hub and signed once. The generic
`request_hub_action` refuses this kind (and a bank send, an application
`ixo.bid.submit.v1` and a claim `ixo.claim.submit.v1`, which only the plugin
that runs the claim collection builds, from the turn's own files), and its
schema leaves out those kinds' branches, so the model can never name an
evidence link. The model supplies only `messages` and an optional `memo` (at most
256 UTF-8 bytes); the owner object adds the chain id (this Worker's
`IXO_TRANSACTION_CHAIN_ID_*` for the account's network), the network (the
account's capability), the signer (the owner's address, from their DID
`did:ixo:<address>`, as a transfer's sender) and the owner's identity in the
messages (`ChainTxOwnerField`): `did:ixo:<signer>` (the owner's DID, the
form the runtime authenticates to Auth Hub with) as the `agentDid` of a
submit, an evaluation, a reservation and a dispute, the `creatorDid` of a
claim permission, the `controllerDid` of an entity update and the
`ownerDid` of a new entity, and the signer as an evaluation's
`agentAddress`. The model never supplies any of them: they are not in the
tool's schema, and a stray one is overwritten. Signer-derived chain
addresses (delegator, voter, owner, creator, controller, `signer`) are not
wire fields at all: Auth Hub fills them.
An owner DID that is not `did:ixo:<address>` leaves no signer, refused in
fixed words (below). No fee is sent:
Auth Hub simulates gas and sets it. There are no per-message caps and no
per-message enablement: the kind is on by default in Auth Hub, and an
operator can still disable it for an account like any kind.

The model uses two tools, discover then request, so the per-request token
cost grows only slowly with the catalogue. `request_chain_transaction` is a
request-time tool (`getRequestTools`): each turn it is built from
`availableTypes` (below), so its description and schema name only the
types this account may use, a message of another type is refused before
any Hub call, and a turn that cannot use chain transactions gets no such
tool: not a channel turn or Hub actions off (then none of the tools that
prepare an action, see above), or, on a channel turn, chain transactions
off for the account or capabilities that cannot be read
(`describe_chain_messages` then answers `availableTypes: []`); never a guess
at the whole catalogue. The
tool is built once per (types, described types) pair and cached (at most
32 pairs per isolate, least recently used dropped).
The capabilities behind it are a turn read of the owner object
(`capabilities({ turn: true })`): the 60 s cache while fresh, else one read
with a 3 s timeout (not the Hub calls' 10 s) shared by concurrent turns;
after a failed read no turn reads again for 30 s, and while reads fail the
last capabilities read are used (with none, no tool). A slow or failing Hub
therefore costs a turn at most 3 s once per 30 s; a prepare still reads
with the full timeout. Its
description is a few sentences plus one summary line per available message
type. Its JSON Schema declares field lists only for the types described in
this conversation: per described type, the field names and their basic
types (no descriptions, patterns or limits); every other available type is
named in one open branch (`type` one of them, any other field allowed);
plus the batch bound and `memo`. A described type's fields must be in that
schema: a model provider holds a tool call to its schema, so a field the
schema does not declare is dropped before the runtime sees it (this broke
the first 0.29.0 build, which declared only `type`, as an open object, for
every type). So the handler does not run a message of a type not described
yet, before any Hub call: it answers with a "not run" result
(`toolNotRunMessage`, `src/core/tool-not-run.ts`: an error ToolMessage
marked in `response_metadata`, never sent to a provider) addressed to the
model, not the person ("For you, not the person: nothing was sent and
nothing is wrong. Before a card with `<type>`, read the rules: call
describe_chain_messages with types [...], then call request_chain_transaction
again with exactly the fields it lists. Do not mention this step to the
person."). Being an error, it never counts as a write that happened; like a
capability-gate refusal, the repetition guard and the turn boundary skip
it, so the identical call after the describe runs. A described type is
declared in full. Each per-type object stays open, so a field a type does
not have still reaches the handler, which names it in its refusal.

A type counts as described by one rule: a `describe_chain_messages` call for
it whose (non-error) result is in the history the call sees, or a record
stored by an earlier run of the session. A type the current run stored
counts only through the history, so a describe made in the same model
response as the request (parallel tool calls) never lets the request
through, whichever finishes first. When the session cannot remember (no
`ctx.kv`), the store cannot be read (logged; the model call goes through
unchanged), or a describe could not be stored (logged; the rest of that
turn), every type carries its fields and none is refused: a store failure
never makes chain cards unusable.

The described types are kept per session id in the owner's key-value rows
(`ctx.kv`, namespace `hub-actions/chain-tx-described`, each type with the
run that first described it): durable across
restarts of the owner object, forgotten after 7 days without use, at most
200 sessions per owner; a new session starts with none. Request tools are
built once per turn (`createMainAgent` runs once per run), not per model
call, so a type described during a turn would otherwise reach the turn's
next model call without its fields. A request middleware
(`chainTxFieldsMiddleware`, inside the capability gate, so a hidden tool is
never added, and outside the context guard, which sizes what the model is
given) therefore gives every model call the request tool for what is
described by then, using the turn's account types read once at the turn's
start.
LangChain refuses a new instance of a registered tool in `wrapModelCall`
("Replaced tools are always rejected to preserve ToolNode execution
identity"), so the model is given the tool as a plain function definition
(same name and description); the registered tool, whose schema accepts the
fields of every available type, still runs the call. The definition is
built once per (tool, description). A test drives a whole turn through
`createMainAgent` (the real capability gate, repetition guard and context
guard): the tool hidden until `load_capability`, then named only, the
request answered "not run", the describe, and the identical request run
with its fields declared; another shows the context guard refusing on the
size of the definition, not of the registered tool. No model binding
in the runtime uses strict function calling (`strict`,
`supportsStrictToolCalling` and native structured output are unset on the
platform and BYO models); a strict mode would refuse every open object and
optional field the runtime's tools use, not only this one. Before a type's
first use in a conversation the model calls `describe_chain_messages`
(`{types: [...]}`, 1 to 8 distinct catalogue types), which returns, per
type, its full rules (purpose, what the runtime fills, chain caveats) and
its fields as JSON Schema (meaning, format, limits), the rules every type
shares, and `availableTypes`: the catalogue filtered by the account's
capabilities `chainTx.messageTypes`, read the same way (none in the cases
above). The catalogue is one structure in the
plugin (`CHAIN_TX_CATALOG`: per type a `summary`, `rules` and a strict zod
`schema`, from which the model-facing field list is derived), so a new type
is one entry: its summary line and its field names on every request it is
offered on, and its rules only when asked for. The catalogue lives in
`src/plugins/hub-actions/chain-tx-catalog.ts`.

Measured with protocol 0.9.0, as a provider is sent it (LangChain's
`convertToOpenAITool` over the wrapped tool, JSON characters):

| Types offered                      | Described in the session                              | Whole tool |
| ---------------------------------- | ----------------------------------------------------- | ---------- |
| all 37                             | none                                                  | 6 366      |
| all 37                             | 1 (bank send)                                         | 6 582      |
| all 37                             | 2 (bank send, stake)                                  | 6 786      |
| all 37                             | 4 (bank send, stake, claim submit, create collection) | 8 995      |
| all 37                             | 1 (group vote)                                        | 6 696      |
| all 37                             | 1 (new group proposal)                                | 7 212      |
| all 37                             | 2 (new group proposal, bank send)                     | 7 644      |
| all 37                             | the four group steps                                  | 8 018      |
| all 37                             | all 37                                                | 26 228     |
| all 37                             | no session store (every type's fields)                | 20 950     |
| the 33 of level 6                  | none                                                  | 5 803      |
| the 33 of level 6                  | all 33                                                | 18 735     |
| the four 0.6.0 types (level 4 / 5) | all four                                              | 2 962      |

The four group steps add 563 characters while none is described (their
summary lines). A new proposal's `actions` follow the same discovery: the
proposal described alone names the 14 action types in one open branch, and
an action type's fields are declared once that type is described too (7 212
→ 7 644 for a coin send); every field of all 14 is in the tool only when
everything is described (26 228, against 18 735 for the 33 types of 0.8.0).
Without a session store every top-level type carries its fields but a new
proposal's actions stay named only (20 950): their fields would repeat the
top-level branches. A provider that holds a call to its schema may then
drop an action's fields; the handler names what is missing. `describe_chain_messages` for
`daodao.proposal.create` lists its `actions` items by type name only (each
action type is described on its own): 8 403 characters with the shared
rules and the 37 available types. A test keeps the request tool under 3 500
(four types), 20 000 (33, all described), 7 000 (37, none described), 9 500
(37, four described), 8 500 (the four group steps described), 28 000
(37, all described) and 21 500 (37, no session store). For comparison, the protocol's own JSON schema for the
`ixo.chain.tx.v1` operation (patterns and limits included) is 41 872
characters with 37 types (29 711 with 33); the runtime never sends it to a
model (`request_hub_action` leaves the runtime-built kinds out).

The four 0.6.0 message types (level 4 and up):

| `type`                | Fields                                                                                                                           | What it does                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cosmos.bank.send`    | `toAddress`, `amountBaseUnits`, `denom?` (default `uixo`)                                                                        | Sends coins from the owner's wallet, to an account or (protocol 0.9.1) a group's own address. The model gives `amount` in display units instead; the owner object converts it ([coin sends](#coin-sends-any-token)).                                                                                                                                                                                        |
| `ixo.claims.submit`   | `collectionId`, `claimId`, `agentDid`, `adminAddress`, `useIntent?`                                                              | Files a claim the owner already created. Runs under the collection admin's authorization (Auth Hub wraps it in `MsgExec`); the chain agent address is the signer.                                                                                                                                                                                                                                           |
| `ixo.claims.evaluate` | `claimId`, `collectionId`, `oracle`, `agentDid`, `agentAddress`, `adminAddress`, `status` (1–4), `reason?`, `verificationProof?` | Records the owner's decision, as evaluator, on someone else's claim (1 approve, 2 reject, 3 dispute, 4 invalidate). `agentDid`/`agentAddress` are the owner's own (the evaluator, not the claimant: the chain keys the evaluator and its payout on them); `oracle` is the evaluator DID recorded on the evaluation. Needs evaluator authorization (wrapped in `MsgExec`); an approval can pay the claimant. |
| `ixo.token.transfer`  | `recipient`, `tokens` (1–32 lines of `id` and whole `amount`)                                                                    | Moves IXO impact tokens (1155-style) from the owner's wallet, to an account or (0.9.1) a group's own address; the chain owner is the signer. Not the IXO coin.                                                                                                                                                                                                                                              |

The Fields column is the wire (`@ixo/action-protocol`). The model writes
neither `agentDid` nor `agentAddress`: the runtime fills them from the signer
as above. A bank step's `amountBaseUnits` is the runtime's too: the model
writes a display `amount`.

The 29 types of 0.8.0 (level 6). Fields are what the model writes; the
owner's DIDs are filled as above, and the wire is in `@ixo/action-protocol`
0.8.0 (`CHANGELOG.md`, `ChainTxMessage`):

| `type`                                                   | Model fields                                                                                                                                                                        | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ixo.token.retire`                                       | `tokens` (1–32 lines), `jurisdiction` (`Global` or `KE`, `KE-30`, `ZA-WC 7700`), `reason`                                                                                           | Uses up impact tokens for good (offsetting). Never without the owner clearly asking. `reason` is written on chain exactly as the review shows it (no link-like or hidden characters, single spaces), as are a linked document's or claim's `description` and `right`; the runtime checks it with the protocol's `sanitizePublishedText` (a link is a URL with a scheme, `www.`, an email address or a host followed by a path; a file name or a bare domain is fine; tag characters are refused). |
| `cosmos.staking.delegate`                                | `validatorAddress` (`ixovaloper1…`), `amount` (IXO)                                                                                                                                 | Stakes IXO with a validator. The runtime converts `amount` (at most 72 whole digits and 6 decimals, so it fits the protocol's base units) to `amountBaseUnits` and counts it against the listed IXO balance with the IXO sends.                                                                                                                                                                                                                                                                   |
| `cosmos.staking.undelegate`                              | `validatorAddress`, `amount` (IXO)                                                                                                                                                  | Unstakes; back after a waiting period the network sets (the review card shows it). Converted like a stake; takes nothing from the wallet.                                                                                                                                                                                                                                                                                                                                                         |
| `cosmos.staking.redelegate`                              | `fromValidatorAddress`, `toValidatorAddress` (different), `amount` (IXO)                                                                                                            | Moves stake at once. Converted like a stake.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `cosmos.distribution.withdraw-rewards`                   | `validatorAddress`                                                                                                                                                                  | Claims rewards from one validator (one message each).                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `cosmos.gov.vote`                                        | `proposalId` (≥ 1), `option` (`yes`, `no`, `abstain`, `no_with_veto`)                                                                                                               | Votes on a proposal open for voting; a later vote replaces it.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `ixo.claims.claim-intent`                                | `collectionId`                                                                                                                                                                      | Reserves a collection's payment before filing (`agentDid` filled).                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `ixo.claims.dispute`                                     | `claimId`, `collectionId`, `reason` (`not_as_asked`, `not_delivered`, `check_wrong`, `other`), `evidence` (`uri`, `type`, `proof`, `encrypted?`)                                    | Opens a dispute (`agentDid` filled); may take the collection's deposit. The statement must already be stored: no storage tool exists yet (see below).                                                                                                                                                                                                                                                                                                                                             |
| `ixo.claims.update-collection-state`                     | `collectionId`, `adminAddress`, `state` (`open`, `paused`, `closed`)                                                                                                                | Collection changes run under a permission from the collection's admin account (MsgExec); Auth Hub checks `adminAddress` against the collection.                                                                                                                                                                                                                                                                                                                                                   |
| `ixo.claims.update-collection-dates`                     | `collectionId`, `adminAddress`, `startDate?`, `endDate?` (`null` = no end; at least one)                                                                                            | Changes when it takes claims; a date left out is kept.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `ixo.claims.update-collection-quota`                     | `collectionId`, `adminAddress`, `maxClaims` (`"0"` = no limit)                                                                                                                      | Changes the total claim limit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `ixo.claims.create-claim-authorization`                  | `collectionId`, `adminAddress`, `granteeAddress`, `role` (`file-claims`, `check-claims`), `maxClaims`, `expiresAt?`, `reservationSeconds?` (file), `decideBefore?` (check)          | Lets an account file or check claims (`creatorDid` filled). One flat object for the model; the runtime refuses an option the role does not take and hands the host the protocol's role-specific shape.                                                                                                                                                                                                                                                                                            |
| `ixo.claims.update-collection-payments`                  | `collectionId`, `adminAddress`, `payments`                                                                                                                                          | Changes what it pays: a leg left out keeps what it pays now, `amount: []` stops it, a leg that pays contract tokens cannot be replaced. Payment amounts are base units of any denom (not converted: a payment denom need not be in the owner's token list).                                                                                                                                                                                                                                       |
| `ixo.claims.create-collection`                           | `entityId`, `protocolId`, `startDate`, `endDate` (or `null`, key required), `maxClaims`, `state`, `reservations` (`allow`, `deny`, `required`), `payments`                          | Creates a collection for an entity the owner owns.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `ixo.entity.create-account`                              | `entityId`, `name` (not `admin`)                                                                                                                                                    | Adds a named account to an entity.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `ixo.entity.update`                                      | `entityId`, `startDate?`, `endDate?` (`null` clears it; at least one)                                                                                                               | Changes an entity's dates (`controllerDid` filled). There is no `status`: its meaning is defined by each app, and Auth Hub keeps it as it is.                                                                                                                                                                                                                                                                                                                                                     |
| `ixo.entity.revoke-account-authz`                        | `entityId`, `granteeAddress`, `permission`                                                                                                                                          | Removes one permission the entity's admin account gave.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `ixo.entity.grant-account-authz`                         | `entityId`, `granteeAddress`, `permission`, `collectionId` + `maxClaims` (only and always for `file-claims` / `check-claims`), `reservationSeconds?`, `decideBefore?`, `expiresAt?` | Gives one permission. Flat for the model, narrowed by permission as above.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `ixo.entity.create`                                      | `entityType`, `profile?` (`serviceEndpoint`, `proof`), `protocolId?`, `startDate?`, `endDate?`                                                                                      | Creates an entity (`ownerDid` filled). The Profile must already be stored.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `ixo.iid.add-service` / `delete-service`                 | `did`, `service` (`id`, `type`, `serviceEndpoint`) / `serviceId`                                                                                                                    | Identity-record links of an entity the owner controls, or of the owner's own record (`did`). Removes take the id exactly as the record holds it (any 1–300 characters without whitespace or unsafe characters); Auth Hub reads the record.                                                                                                                                                                                                                                                        |
| `ixo.iid.add-linked-resource` / `delete-linked-resource` | `did`, `resource` (`id`, `type`, `description`, `mediaType`, `serviceEndpoint`, `proof`, `encrypted`, `right?`) / `resourceId`                                                      | `proof`, `description` and `right` may be `""` (Portal's app links).                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `ixo.iid.add-linked-claim` / `delete-linked-claim`       | `did`, `claim` (`id`, `type`, `description`, `serviceEndpoint`, `proof`, `encrypted`, `right?`) / `claimId`                                                                         |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `ixo.iid.add-linked-entity` / `delete-linked-entity`     | `did`, `entity` (`id`: an IXO DID, an ixo address or `{id}#ixo1…`; `type`; `relationship`, mixed case; `service?`, `""` allowed) / `entityId`                                       |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `ixo.iid.add-context` / `delete-context`                 | `did`, `context` (`key`, `val`: https link or IXO DID) / `key`                                                                                                                      |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

### Group steps

Wire level 7 (protocol 0.9.0) adds four steps on a DAO DAO group (v2.0.3
contracts, single-choice proposals; Auth Hub checks the contract versions
and refuses the rest with `group_not_supported`). The person signs each
directly; the runtime fills nothing in them beyond the chain id, network
and signer, and none of them names the owner. The design record is Auth
Hub's `docs/dao-actions-design.md`.

| `type`                    | Model fields                                                                         | What it does                                                                                                                                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `daodao.proposal.vote`    | `dao`, `proposalModule`, `proposalId`, `vote` (`yes`, `no`, `abstain`), `rationale?` | Casts the owner's vote, with an optional published reason. Its weight is what the owner held when the proposal started (Auth Hub's `no_voting_power`); a group may not allow changing a vote (`already_voted`).                                                                                 |
| `daodao.proposal.execute` | `dao`, `proposalModule`, `proposalId`                                                | Carries out a passed proposal: the group's own account does its actions. Auth Hub simulates it and refuses the card when the actions would fail (`group_actions_would_fail`), because a failed run marks the proposal failed for good.                                                          |
| `daodao.proposal.close`   | `dao`, `proposalModule`, `proposalId`                                                | Closes a proposal that did not pass. The deposit usually goes to the group, not back to the proposer (the card says).                                                                                                                                                                           |
| `daodao.proposal.create`  | `dao`, `proposalModule`, `title` (≤ 100), `description` (≤ 300), `actions` (0 to 4)  | Asks the group to vote on a new proposal; Auth Hub adds the group's deposit from the owner's wallet. `actions: []` asks for agreement only; otherwise each action is written exactly like a top-level message of one of the 14 types a group may do, with the group's own account as its actor. |

- Fields: `dao` and `proposalModule` are 32-byte `ixo1…` contract addresses
  (62 characters) and differ; `proposalId` is decimal text without leading
  zeros, 1 to 2^53 − 1 (Auth Hub writes it as a JSON number); `title`,
  `description` and `rationale` are plain text shown exactly as written
  (`sanitizePublishedText`, as for a retirement reason); `rationale` may be
  left out but not `null`.
- The 14 action types (`CHAIN_TX_GROUP_ACTION_TYPES`): `cosmos.bank.send`,
  `ixo.token.transfer`, `ixo.token.retire`, the three staking types,
  `cosmos.distribution.withdraw-rewards`, `cosmos.gov.vote`,
  `ixo.claims.update-collection-state`, `-dates` (both `startDate` and
  `endDate`: a date left out would be read now and be out of date when the
  group carries it out), `-quota`, `ixo.claims.create-collection`,
  `ixo.entity.create-account` and `ixo.entity.revoke-account-authz`. Each
  uses its top-level catalogue schema (`GROUP_ACTION_SCHEMA`, a union on
  `type`); a type a group cannot do is refused on `actions[j].type`, as the
  protocol does. Coin sends and stakes are display amounts, converted as
  in [coin sends](#coin-sends-any-token) without a balance check.
- One group step per card (the protocol's D5): a group step with any other
  message is refused on `messages` before any Hub call.
- Discovery: a new proposal's action types must be described too; the
  handler's "not run" answer names the undescribed ones (top level and
  inside `actions`).
- Where the ids come from: `chain_lookup dao_proposals` gives `dao`,
  `proposalModule` and `id` per proposal, with `allowRevoting`, `canRun`
  (passed, or voting ended while the index still says open) and `canClose`
  (rejected, or the same), and marks `multipleChoice` proposals no card can
  act on and `listDisabled` ones (a list the group switched off: votes and
  closes work, new proposals and carrying out a proposal with actions are
  refused with `list_disabled`, so `canRun` is not set); `chain_lookup daos` gives, per group, its
  `proposalLists` (where it takes new proposals: `membersOnly`, `deposit`
  with `refundPolicy`, `votingTime`, `allowRevoting`, `membersOnlyCarryOut`;
  a cw20 deposit is marked `cardCannotPay`). `dao` is also the group's own
  account (its holdings: `chain_lookup balances` with that address).
  Whether the owner may vote (their weight when a proposal started) is Auth
  Hub's check; the lookups never claim it ([chain tools](chain-tools.md)).
- Auth Hub's group refusals as worded for the model (`CHAIN_TX_REFUSAL_WORDS`):
  `group_not_found` (on `dao` or `proposalModule`: not the group or its
  list, swapped, or no group contract; re-check with `dao_proposals` and
  try again), `not_in_group` (not one of the group's lists),
  `list_disabled`, `group_not_supported` (an unsupported contract version
  or a proposal that ends at a block height), `group_paused` (carrying out
  a proposal with actions only; new proposals are allowed),
  `proposal_not_open` (voting has ended), `not_a_member` (also a bare
  unauthorized in a carry-out simulation), `group_actions_would_fail` (also
  in groups without close-on-failure). A carry-out whose simulation lacks
  the list's execute event is refused `simulation_failed` without a reason.
- Every live group's contract admin can change how the group works without
  a vote; Auth Hub adds a high-risk fact for it, so the card asks to
  confirm twice. The rules tell the model to explain that calmly in one
  sentence if the person asks.
- Rules for the model: never vote or propose without the owner saying so;
  tell them the proposal's title and when voting closes before asking how
  they vote; say a proposal's deposit may be lost if it does not pass, that
  carrying out may be refused while its actions would fail, and that
  closing does not return the deposit. The receipt of a new proposal names
  its number (`proposalId`, or `null` when Auth Hub could not read it); a
  carry-out's says whether the group's actions ran (`groupActions`).
  `hub_action_status` adds a `meaning` for the cases the model must not
  misread (`outcomeMeaning`): `groupActions: "failed"` (the transaction
  went through but nothing in the proposal happened, it can't be carried
  out again, the fee was used unless a fee grant covered it; never "done"),
  `groupActions: "unknown"` (Auth Hub found no proof either way: check the
  proposal's status with `chain_lookup dao_proposals` first),
  and `proposalId: null` (find the new proposal with `chain_lookup
dao_proposals`; never guess its number). A Hub `not_authorized` refusal
  is worded by the card's steps: a group step says the group may let only
  members do it, a claim step names the collection admin's authorization,
  anything else neither.

Each type's `rules` say what to ask the owner first, which `chain_lookup`
kind finds its ids (`validators` for a validator the owner names in words,
`staking` for their own stake and rewards, `gov_proposals`,
`claim_collection` / `claim_collections` for a collection and its admin
account, `authz_grants` for permissions, `entity` / `entities`,
`did_document`, `claim` / `claims`, `token_balances`), and end with "Say it
like: “…”", an everyday sentence the model copies the tone of; the shared
rules tell it to describe each card in plain words before preparing it, and
never to say message type names or chain terms (authz, MsgExec, bech32,
valoper, uixo, base units, DID, delegate). The rules state no network
setting that governance can change (waiting periods, how many unstakes may
wait at once): the review card shows the live value. Protocol limits (8
messages, 4 payment coins, 10^9 claims, a year of seconds) are taken from
`@ixo/action-protocol`, not written out. A step the owner did not ask for is
offered, never added (the collection-permission steps after a new
collection). A reservation in a collection with member budgets is not
offered (no member address is sent). Two things are deliberately left
to the model's next step, after the owner approved and the transaction went
through (`hub_action_status`): the id of a new collection (`chain_lookup
claim_collections`) and of a new entity (`chain_lookup entities`), which the
receipt does not carry. A dispute's statement and an entity's Profile (and a
linked document) must already be stored: the runtime has no tool that
stores them yet, and the rules tell the model to say so rather than prepare
the card (a follow-up).

Each message is checked strictly against its type's catalogue schema,
which mirrors the protocol shapes with Auth Hub's stricter rules; before any
Hub call the runtime refuses an unknown type, a batch of 0 or more than 8,
an address that is not a 20-byte `ixo1…` account address (`ixo1` and 38
characters; a 32-byte contract address, `ixo1` and 58, is refused, except
a coin send's `toAddress` and an impact-token transfer's `recipient` (a
group's own address, protocol 0.9.1, also inside a group proposal's
actions) and a group step's `dao` and `proposalModule`; an Auth Hub still
on 0.9.0 refuses a group recipient with the field reason
`invalid_message: messages[i].toAddress`, relayed quoted), a group step with any other message on the
card, a bank `amount` that is
not a plain decimal, a token amount that is zero or not whole, a non-digit
collection id (or one with leading zeros), a claim id, token id or
verification proof outside `^[A-Za-z0-9:._/-]+$` (the 0.8.0 types: every
pattern, length, enum, calendar date, link and cross-field rule of the
protocol, such as an end date after its start, two different validators, a
role's or permission's own options, one coin per token in a payment and an
account not named `admin`; tests check each refusal against the protocol's
`chainTxIssue`), a verification proof
over 300 characters, an `oracle` DID with a `%` not followed by two hex
digits, a pending (0) or unknown evaluation status, 0 or more than 32 token
lines, a memo over 256 bytes or with a control, invisible or text-direction
character (U+0000–U+001F, U+007F–U+009F, U+061C, U+200B–U+200F,
U+2028–U+2029, U+202A–U+202E, U+2066–U+2069, U+FEFF; one shared helper,
`hasUnsafeText`), and any field a type does not have, the ones the runtime
fills included (`signer`, `chainId`, `network`, `agentDid`, an evaluation's
or submit's `agentAddress`, `creatorDid`, `controllerDid`, `ownerDid`, a
token `owner`, a bank or stake `amountBaseUnits`, a fee). On a model turn LangChain first validates the arguments against the
model-facing schema (the batch size, each `type`, the memo, no other
top-level argument), so the model reads zod's issues for those
(`Received tool input did not match expected schema`, `→ at
messages[1].type`); the handler then checks each message's fields and
answers `{status: 'unavailable', reason}` naming every refused field, at
most five: `The messages do not match a supported message shape (check
messages[1].toAddress: A 20-byte ixo1… account address (42 characters);
contract addresses are refused; messages[3].agentDid: not a field here
(describe_chain_messages lists each type's fields)).` The owner object then
runs the turn-origin refusal, validates the binding, reads the (cached)
capabilities and refuses when the account does not list `ixo.chain.tx.v1`
with `chainTx` or has no network, converts bank and stake amounts (above), fills the
owner's identity, and `@ixo/action-protocol` parses the whole operation
("The transaction is incomplete (…)" on a field from the messages). The
request path pre-checks the capabilities' `chainTx.messageTypes` and
`chainTx.maxMessages` and the network, then prepares it like any review
(the same reservation, idempotency key, Reply Plan card and outcome
handling). How the model finds claim ids, collection ids, DIDs and
addresses is not this tool's job: it asks the owner or uses other tools.

Since protocol 0.8.0 a chain transaction the Hub would not make from what
it read on chain, or whose simulation named one message, is refused (400
`operation_not_registered` or `simulation_failed`) with a coded reason,
`invalid_message: messages[<i>].<field>: <code>`. The runtime parses it with
`parseChainTxRefusal` and gives the model, instead of the reason, its own
words for the code (`CHAIN_TX_REFUSAL_WORDS` in
`src/hub-actions/chain-tx-refusals.ts`, which must cover every
`CHAIN_TX_REFUSAL_CODES` entry): the step, what it means for the person and
what to do next (`not_available`: the Hub does not offer that type here; `chain_data_too_large`: too large to seal in a card; neither is retried), for example "in step 1, there are no rewards to collect
from this validator yet. Leave this validator out of the card.", with the
field and code marked as not for the person. Protocol 0.9.0 adds the group
codes (`group_not_supported`, `not_in_group`, `group_paused`,
`no_voting_power`, `already_voted`, `same_vote`, `not_a_member`,
`proposal_not_passed`, `proposal_not_rejected`, `group_actions_would_fail`,
`deposit_not_supported`, `proposal_too_large`, `not_for_groups`,
`not_group_owned`, and from the 0.9.0 review `group_not_found`,
`list_disabled`, `closes_too_soon`, `group_inactive`, `deposit_changed`);
those the person cannot change say not to retry. A new
proposal's action keeps its own codes under its path
(`messages[0].actions[1].validatorAddress: validator_not_found`), worded as
"in the group's action 2 of the proposal in step 1, …". A reason without a code, or
with one this runtime does not know, is handled as before. Otherwise Auth
Hub refusals reach the model in plain words as `{status: 'unavailable',
reason}`, with the Hub's `reason` appended (at most 200 characters): `400 operation_not_registered` ("Auth Hub did not accept this
transaction as written: invalid_message: messages[1].toAddress."),
`not_authorized` (worded by the steps: a claim's collection admin, a group that lets only members act, or neither),
`insufficient_funds`, `fee_above_ceiling` and `simulation_failed`; `409
sequence_mismatch` and `503 transfer_unavailable` are temporary ("try again
shortly"; the sequence race is named by its effect, never its code). `409
sequence_reserved` means another card of the owner's is still waiting for
their review and holds the account: the model is told to say "You already
have another card waiting for your review. Approve or decline that one
first, then I can prepare this." and never to mention sequences
(`PENDING_CARD_WORDS`); on devnet it had relayed "a reserved transaction
sequence". Refusals the model cannot fix get fixed words ending "retrying or
changing the fields will not help": `400 operation_not_registered` with
reason `kind_disabled` or `invalid_operation: signer|network|chainId` (fields
the runtime sets), `400 protocol_version_required` and `invalid_request`, any
404 (no completed account or active link for the owner), and the runtime's
own "Invalid signer" (an owner DID that is not `did:ixo:<address>`) or
missing kind; a 429 says "try again later". A bank send says "transfer", a
chain transaction "transaction", any other kind "operation". The
chain-transaction prepare gets a 15 s timeout (every other Hub call 10 s):
Auth Hub bounds its chain reads and simulation at about 8 s and answers
`503 transfer_unavailable`, which then arrives instead of a client abort.

The outcome is the ordinary Hub outcome; its receipt is the protocol's
`ixo.chain.tx.v1` receipt (`txHash`, `height`, `code`, `reason?` of
`check_tx_rejected`, `expired_not_included` or `tx_failed`, a plain
`message?`, and `steps`: the message types in order). It is stored, returned
by `hub_action_status` (its `message` quoted, see above) and relayed in
`hubActionOutcomes` unchanged (only the bank-send receipt is reduced to its
0.4.1 shape), so a gateway that relays
chain-transaction outcomes must parse them with `@ixo/action-protocol`
0.6.0, 0.8.0 once a level-6 type can appear, and 0.9.0 once a group step
can (a new proposal's step carries `proposalId`, a carry-out's
`groupActions`, on a succeeded receipt only). Out of scope here: name
resolution (collection and token names), per-message caps or enablement,
claim creation, storing a dispute statement or Profile, and mainnet
enablement.

The owner completes each review in Auth Hub. Gmail and Calendar setup return a fresh
review with the account and scopes selected at Google; setup alone does not
authorize a connection, email or event. The Gmail review freezes the verified
sender, one recipient, subject and full message; edits create a new review before
consent. Gmail permission includes managing drafts, although this action sends
directly and does not read inbox messages. Connector and VFS services check fresh owner
proofs and current Hub admission, own their durable effects and return typed
receipts. An access-request receipt means `pending_owner`, never access granted.
Private file content opens on its registered separate resource origin; it is
not included in the Reply Plan or completion notice. Unknown effects are status
reads on the same action, never a new model execution attempt. A
`gmail.message.accepted.v1` receipt means Gmail accepted the email for sending;
it does not prove delivery. A lost send response can remain unknown. The owner
object enforces one Gmail send in flight per mailbox: while an earlier
`gmail.message.send.v1` to the same connection id or the same account label
(a reconnect gets a new id) has the latest outcome `authorized`, `submitted`
or `unknown`, a new send is refused (`unavailable`, with the earlier action's
id as `priorActionId`); for an `unknown` one the owner is asked to check
Gmail's Sent folder. The refusal lifts when that action reaches a terminal
outcome (or its rows are pruned, 30 days after its review expired). A Gmail send or disconnect must also name a
connection (service `gmail`, id and label) from the owner's
`hub_action_options` (the last read within 10 minutes, else a fresh one at
options version 2, which does not make the Hub read the owner's balances);
any other is refused. The tool's refusal names the field the protocol
rejected (for example `Invalid fromAddress`). The Gmail service requires fresh independently verified scope
attestations and confirmed proxy no-retry behavior; missing evidence disables
the journey. Local conformance fixtures do not establish those activation gates.

Both shared packages come from the npm registry: `@ixo/action-protocol` 0.9.0
and `@ixo/topic-protocol` 1.0.0-rc.8 (the Worker-safe build with precompiled
validators), pinned exactly in the runtime. 0.9.0 is published with the Auth
Hub release that serves it; `pnpm-lock.yaml` is regenerated then (a local
build links the Hub's package through a workspace override that is never
committed). No workspace override or vendored archive is committed. `prepublishOnly`
(`scripts/assert-no-vendored-overrides.mjs`) refuses to publish with a
workspace override from `file:vendor/` or a `file:` dependency of the
package being published (a locally packed archive resolves only on the
machine that packed it).

```ts
import { HubActionClient } from '@ixo/oracle-runtime-workers/hub-actions/client';

const hub = new HubActionClient({ origin: hubOrigin, key: oracleServiceKey });
const capabilities = await hub.capabilities();
// Choose a registered operation from capabilities; never invent form fields.
const expiresAt = await durableRequests.reserve(
  requestKey,
  operation,
  Math.floor(Date.now() / 1000) + 900,
);
const reference = await hub.request({
  bindingId,
  bindingRevision,
  requestKey,
  expiresAt,
  operation,
});
await durableRequests.record(requestKey, reference);
const latest = await hub.status(reference.id);
```

Here `durableRequests` is the host's persistent idempotency store; it returns
the original expiry for every retry of the same key and rejects changed
operation bytes. The Workers adapter supplies one in the owner's Durable
Object.

## Rich messages

A runtime whose turn results list `rich_messages` accepts two more fields on a **message** turn (never with `notice`; an older runtime refuses either with `400 invalid_request`):

- `render`: `{ "v": 1, "kinds": [...], "linkLabels": [...], "linkOrigins": [...] }`. `kinds` (at most 16) from `reply_buttons`, `list`, `link_button`, `card`, `carousel`; `linkLabels` (at most 32) label keys; `linkOrigins` (at most 32) https origins exactly as `URL.origin` prints them. Unknown kinds and labels, and origins that are not exact https origins, are ignored, so a newer gateway never breaks the turn.
- `choice`: `{ "id": "<tapped id>" }` with `message` set to the tapped option's title and `sessionPolicy: "continue"`.

With `render`, a finished turn's plan may hold three more part kinds, each with its whole text version in `text` (also what `text` of the turn and the room mirror hold):

```json
{ "partId": "p2", "kind": "choices", "text": "Which size?\n\n1. Small\n2. Large",
  "choices": { "body": "Which size?", "style": "buttons",
    "options": [{ "id": "oc:3f9a01c2:small", "title": "Small" }, { "id": "oc:3f9a01c2:2", "title": "Large" }] } }
{ "partId": "p3", "kind": "link_button", "text": "…: https://dev.self.ixo.earth/l/tok",
  "link": { "body": "…", "url": "https://dev.self.ixo.earth/l/tok", "label": "start_check", "imageUrl": "https://…" } }
{ "partId": "p4", "kind": "cards", "text": "…",
  "cards": { "body": "Near you:", "items": [{ "title": "…", "body": "…", "imageUrl": "https://…", "link": { "url": "https://…", "label": "register" } }] } }
```

**On event turns** (`rich_events`). A runtime whose turn results also list `rich_events` accepts `render` on an event turn (both kinds), never `choice` (an event has no tap). The run then gets exactly what a message turn with that `render` gets: the same delivery profile, the rich-message tools and prompt section, plugin helpers that read `renderOf(ctx)` (the credentials plugin's Allow and Start check buttons), the same plan parts, and the choices its plan offers are kept for taps like any other. A plugin's `reply` decision stays one plain text, as a request-admission direct read does on a message turn. Runtime 0.50.0 lists `rich_messages` without `rich_events` and refuses `render` with an event (`400 invalid_request`), so a gateway sends it only when both are listed.

`style` is `buttons` or `list` (a list also has `button`, the menu label). A `cards` part with one item is an image card, with 2–10 a carousel. Limits, labels and the runtime's rules are in [chat delivery](chat-delivery.md#rich-messages-buttons-lists-link-buttons-cards). The gateway re-checks every limit, the label and the link's origin against its own configuration, and sends `text` as a normal message when it cannot show a part.

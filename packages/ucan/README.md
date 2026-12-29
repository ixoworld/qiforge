# @ixo/ucan

A framework-agnostic UCAN (User Controlled Authorization Networks) implementation for any service. Built on top of the battle-tested [ucanto](https://github.com/storacha/ucanto) library and conforming to the [UCAN specification](https://github.com/ucan-wg/spec/).

## What is UCAN?

UCAN is a decentralized authorization system using cryptographically signed tokens. Think of it as "JWT meets capabilities" - users can grant specific permissions to others, who can further delegate (but never escalate) those permissions.

**Key concepts:**

- **Capabilities**: What actions can be performed on which resources
- **Delegations**: Granting capabilities to others (can be chained)
- **Invocations**: Requests to use a capability
- **Facts**: Verifiable claims attached to a delegation or invocation (scoped per-UCAN, not inherited)
- **Attenuation**: Permissions can only be narrowed, never expanded

📖 **[See the visual flow diagram →](./docs/FLOW.md)**

## Features

- 🔐 **Built on ucanto** - Battle-tested UCAN library from Storacha
- 🎯 **Generic Capabilities** - Define your own capabilities with custom schemas
- ⚙️ **Caveat Validation** - Enforce limits and restrictions on delegations
- 🌐 **Multi-DID Support** - `did:key` (native) + `did:ixo` (via blockchain indexer) + `did:web` (via HTTP) + local (in-memory registry)
- 🚀 **Framework-Agnostic** - Works with Express, Fastify, Hono, NestJS, etc.
- 🛡️ **Replay Protection** - Built-in invocation store prevents replay attacks
- ⛔ **Revocation** - Check every delegation in a verified proof chain against a revocation registry, in one batched call
- 🪶 **Small client** - `@ixo/ucan/lite` mints the same delegations and invocations without ucanto, for browser bundles

## Installation

```bash
npm install @ixo/ucan
# or
pnpm add @ixo/ucan
```

### Entry points

| Import                   | What it holds                                                                                                                             |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `@ixo/ucan`              | Everything below except `/lite`, plus `createLocalDIDResolver`, the canonical-form helpers and the re-exported ucanto packages            |
| `@ixo/ucan/validator`    | `createUCANValidator` and its types (services)                                                                                            |
| `@ixo/ucan/client`       | Keys, delegations and invocations through ucanto (`generateKeypair`, `createDelegation`, `createInvocation`, …)                           |
| `@ixo/ucan/lite`         | The same client helpers without ucanto, for small browser bundles: Ed25519 only, never validates ([see below](#small-client-ixoucanlite)) |
| `@ixo/ucan/capabilities` | `defineCapability`                                                                                                                        |
| `@ixo/ucan/did`          | `createIxoDIDResolver`, `createCompositeDIDResolver`                                                                                      |
| `@ixo/ucan/did/web`      | `createWebDIDResolver`                                                                                                                    |
| `@ixo/ucan/store`        | `InMemoryInvocationStore`, `createInvocationStore` (replay protection)                                                                    |
| `@ixo/ucan/revocation`   | `InMemoryRevocationStore`, `createUcanStoreRevocationChecker`                                                                             |

## Quick Start

### 1. Define a Capability

```typescript
import { defineCapability, Schema } from '@ixo/ucan';

const EmployeesRead = defineCapability({
  can: 'employees/read',
  protocol: 'myapp:',
  nb: { limit: Schema.integer().optional() },
  derives: (claimed, delegated) => {
    const claimedLimit = claimed.nb?.limit ?? Infinity;
    const delegatedLimit = delegated.nb?.limit ?? Infinity;

    if (claimedLimit > delegatedLimit) {
      return {
        error: new Error(
          `Limit ${claimedLimit} exceeds allowed ${delegatedLimit}`,
        ),
      };
    }
    return { ok: {} };
  },
});
```

### 2. Create a Validator (Server)

```typescript
import { createUCANValidator, createIxoDIDResolver } from '@ixo/ucan';

const validator = await createUCANValidator({
  serverDid: 'did:ixo:ixo1abc...', // Your server's DID
  rootIssuers: ['did:ixo:ixo1admin...'], // DIDs that can issue root capabilities
  didResolver: createIxoDIDResolver({
    indexerUrl: 'https://blocksync.ixo.earth/graphql',
  }),
});
```

### 3. Protect a Route (Invocation)

```typescript
app.post('/employees', async (req, res) => {
  const result = await validator.validate(
    req.body.invocation, // Base64-encoded CAR
    EmployeesRead,
    'myapp:company/acme',
  );

  if (!result.ok) {
    return res.status(403).json({ error: result.error });
  }

  // result.invoker — DID of who made the request
  // result.capability — validated capability with caveats (nb)
  // result.expiration — earliest expiration across the delegation chain (undefined = never)
  // result.proofChain — delegation path from root to invoker, e.g. ["did:key:root", "did:key:user"]
  // result.facts — facts attached to the invocation (undefined if none)

  const limit = result.capability?.nb?.limit ?? 10;
  res.json({ employees: getEmployees(limit) });
});
```

### 3b. Validate a Delegation

Use `validateDelegation()` to verify a standalone delegation token — e.g. when a client sends a delegation in a header alongside a traditional auth mechanism. This verifies the cryptographic signature chain, audience, and expiration without requiring a capability definition.

```typescript
app.use(async (req, res, next) => {
  const delegationHeader = req.headers['x-ucan-delegation'];
  if (!delegationHeader) return next();

  const result = await validator.validateDelegation(delegationHeader);

  if (!result.ok) {
    console.warn(
      `Delegation invalid: [${result.error?.code}] ${result.error?.message}`,
    );
    return next();
  }

  // result.invoker — issuer DID (who granted the delegation)
  // result.capability — first capability in the delegation
  // result.expiration — effective expiration across the proof chain
  // result.proofChain — e.g. ["did:ixo:root", "did:ixo:user"]

  req.ucanDelegation = {
    issuer: result.invoker,
    capability: result.capability,
    expiration: result.expiration,
  };

  next();
});
```

### 4. Create & Use a Delegation (Client)

```typescript
import {
  generateKeypair,
  createDelegation,
  createInvocation,
  serializeInvocation,
} from '@ixo/ucan';

// Generate a keypair for the user
const { signer, did } = await generateKeypair();

// Root creates a delegation for the user
const delegation = await createDelegation({
  issuer: rootSigner,
  audience: did,
  capabilities: [
    { can: 'employees/read', with: 'myapp:company/acme', nb: { limit: 50 } },
  ],
  expiration: Math.floor(Date.now() / 1000) + 3600, // 1 hour
});

// User creates an invocation
const invocation = await createInvocation({
  issuer: signer,
  audience: serverDid,
  capability: {
    can: 'employees/read',
    with: 'myapp:company/acme',
    nb: { limit: 25 },
  },
  proofs: [delegation],
});

// Serialize and send
const serialized = await serializeInvocation(invocation);
await fetch('/employees', {
  method: 'POST',
  body: JSON.stringify({ invocation: serialized }),
});
```

## Documentation

| Document                                                  | Description                                          |
| --------------------------------------------------------- | ---------------------------------------------------- |
| **[Flow Diagram](./docs/FLOW.md)**                        | Visual explanation of UCAN delegation and invocation |
| **[Server Example](./docs/examples/SERVER.md)**           | Complete Express server with protected routes        |
| **[Client Example](./docs/examples/CLIENT.md)**           | Frontend/client-side usage                           |
| **[Capabilities Guide](./docs/examples/CAPABILITIES.md)** | How to define custom capabilities with caveats       |

## API Reference

### Capability Definition

```typescript
defineCapability(options: DefineCapabilityOptions)
```

Define a capability with optional caveat validation.

| Option     | Type       | Description                            |
| ---------- | ---------- | -------------------------------------- |
| `can`      | `string`   | Action name (e.g., `'employees/read'`) |
| `protocol` | `string`   | URI protocol (default: `'urn:'`)       |
| `nb`       | `object`   | Schema for caveats using `Schema.*`    |
| `derives`  | `function` | Custom validation for attenuation      |

### Validator

```typescript
createUCANValidator(options: CreateValidatorOptions): Promise<UCANValidator>
```

Create a framework-agnostic validator.

| Option                   | Type                                 | Description                                                                                                                                                                                                                         |
| ------------------------ | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `serverDid`              | `string`                             | Server's DID (any method supported)                                                                                                                                                                                                 |
| `rootIssuers`            | `string[]`                           | DIDs that can self-issue capabilities (`'*'`: accept any verified root)                                                                                                                                                             |
| `didResolver`            | `DIDKeyResolver`                     | Resolver for non-`did:key` DIDs                                                                                                                                                                                                     |
| `invocationStore`        | `InvocationStore`                    | Custom store for replay protection                                                                                                                                                                                                  |
| `revocationChecker`      | `RevocationChecker`                  | Check the verified proof chain against a revocation registry (see below)                                                                                                                                                            |
| `revocationFailure`      | `'open' \| 'closed'`                 | What to do if the checker itself fails. Default `'closed'`                                                                                                                                                                          |
| `requireExpiration`      | `boolean`                            | Reject tokens with unbounded expiry. Default `false`; recommended in prod                                                                                                                                                           |
| `proofChainLimits`       | `Partial<ProofChainLimits> \| false` | Bounds on a token's raw proof tree, checked before any verification. Default `DEFAULT_PROOF_CHAIN_LIMITS` (10 deep, 64 nodes, 16 proofs and 32 capabilities per link, 16 issuers, 256 units of verification work); `false` disables |
| `maxErrorMessageChars`   | `number`                             | Longest `error.message` returned (a longer one is cut and ends with `…`). Default 1,024                                                                                                                                             |
| `maxCapabilities`        | `number`                             | Most capabilities an invocation may carry. Default unlimited; set 1 when you mint one per invocation                                                                                                                                |
| `allowUniversalResource` | `boolean`                            | Accept a capability on `ucan:*` anywhere in a token. Default `true`; set `false` when your definitions reason about resources                                                                                                       |

#### Methods

| Method                                                          | Description                                                                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `validate(invocationBase64, capabilityDef, resource, options?)` | Validate an invocation against a capability definition; `options.expect` pins the authorised capability |
| `validateDelegation(delegationBase64)`                          | Validate a standalone delegation (signature, audience, chain)                                           |

**`validate()`** validates a full invocation — checks signature, capability matching, caveats, replay protection, and resource authorization.

- The reported `capability` (`can`, `with`, `nb`) and the resource check come from the capability ucanto actually authorised. An invocation may carry several capabilities; an unproven one is never reported, wherever it sits in the list. `nb` is the value read through the capability definition's `nb` schema (the value its `derives` checked): caveat fields the schema does not declare are not returned, and it is `undefined` when no caveat is set.
- Pass `{ expect: { can, with } }` as the fourth argument when you read the capability from the invocation yourself and route by it: the authorised `can`/`with` must then equal it exactly (no `/*` tolerance; `with` in the URL-canonical form ucanto reports), else `UNAUTHORIZED`. `nb` is not pinned — act on `result.capability`. Set `maxCapabilities: 1` on the validator when every client mints one capability per invocation.
- Besides `rootIssuers`, an issuer may self-issue on a resource whose **authority** is its DID: the whole resource, the part after the scheme (`ixo:did:key:z6Mk…`, `ixo:tenant:did:key:z6Mk…`, optionally followed by `/path`), or the first path segment under a named authority that is not itself a DID (`ixo:tenant/did:key:z6Mk…/files`). A DID deeper in the path does not count (`ixo:filesystem/alice/did:key:z6Mk…` is Alice's resource that mentions the DID), nor one below or suffixed to a DID authority (`ixo:did:web:alice.com:did:key:zBob` is Alice's), nor a DID that is only a prefix of the named one, nor a DID inside a query or fragment.
- Before any signature is verified or DID resolved, the token's raw proof tree must fit `proofChainLimits` (else `INVALID_FORMAT`) and, with `allowUniversalResource: false`, must not carry a capability on `ucan:*` (else `UNAUTHORIZED`). Within one call every DID is resolved once, however many links it issues.
- Every UCAN in the archive (the invocation and every embedded proof) must sit under its **canonical CID**: the CID derived from its signed form alone (dag-cbor, sha2-256, CIDv1), else `INVALID_FORMAT`. A CAR archive's CIDs are written by its sender and covered by no signature, and the signature is checked over the payload re-formatted from the decoded fields, so without this rule one signed token could be re-sent under other CIDs (another hash, its JWT form, a re-spelled JWT, a CBOR block with an empty `nnc`) and pass the replay store as new, or carry a revoked proof past the revocation checker. UCANs in the JWT representation are therefore refused; tokens minted with `@ixo/ucan` or ucanto are unaffected.
- The invocation's (canonical) CID is reserved in the replay store before verification starts, released again if validation fails, and kept until the invocation's own expiry (plus one minute) when it succeeds; a token without expiry keeps the store's default TTL. An invocation without a CID is refused.

**`validateDelegation()`** validates a standalone delegation token — verifies the cryptographic signature of every delegation in the proof chain, checks audience matches `serverDid`, validates the validity window over every proof (the earliest expiry and the latest not-before; a not-before in the future fails with `UNAUTHORIZED`), requires every UCAN in the archive to carry its canonical CID (as `validate()` does, else `INVALID_FORMAT`), and ensures chain consistency (each proof's audience matches the child delegation's issuer). Supports `did:key` issuers natively and non-`did:key` issuers (e.g. `did:ixo`) via the configured `didResolver`.

#### `ValidateResult`

Both methods return a `ValidateResult`:

| Field            | Type                                     | Description                                                                                           |
| ---------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `ok`             | `boolean`                                | Whether validation succeeded                                                                          |
| `invoker`        | `string`                                 | DID of the invoker/issuer (on success)                                                                |
| `capability`     | `object`                                 | Validated capability with `can`, `with`, and optional `nb` caveats (on success)                       |
| `expiration`     | `number \| undefined`                    | Effective expiration (Unix seconds) — the earliest over every verified delegation. Undefined = never. |
| `proofChain`     | `string[] \| undefined`                  | Delegation path from root issuer to invoker, e.g. `["did:key:root", "did:key:alice", "did:key:bob"]`  |
| `proofChainCids` | `string[] \| undefined`                  | Canonical CIDs of the verified chain, parents first (the invocation's own CID is last)                |
| `facts`          | `Record<string, unknown>[] \| undefined` | Facts attached to the invocation/delegation. Undefined if none.                                       |
| `error`          | `object`                                 | Error with `code` and `message` (on failure)                                                          |

Error codes: `INVALID_FORMAT`, `INVALID_SIGNATURE`, `UNAUTHORIZED`, `REPLAY`, `EXPIRED`, `CAVEAT_VIOLATION`, `REVOKED`, `REVOCATION_CHECK_FAILED`, `DID_RESOLUTION_UNAVAILABLE`. `error.message` is at most `maxErrorMessageChars` long.

`DID_RESOLUTION_UNAVAILABLE` comes from `validateDelegation()` only. It means a DID in the chain could not be looked up right now: the resolver failed with `unavailable: true`, or it threw. The token was neither accepted nor found bad, so answer "try again later" rather than "bad token". `validate()` does not use this code.

### Revocation

Short TTLs are the first line of defence; revocation is the manual override for a delegation that
must die before it expires. Following the
[UCAN revocation spec](https://github.com/ucan-wg/revocation), a revocation targets the **canonical
CID of one exact delegation** and is **irreversible** — to restore access you issue a _new_
delegation, never an un-revoke.

Supply a `revocationChecker` and the validator collects the CIDs of the invocation and of every
delegation in the **cryptographically verified** proof chain, then checks them all in **one**
batched call. Any hit fails validation with `REVOKED`.

```typescript
import {
  createUCANValidator,
  createUcanStoreRevocationChecker,
} from '@ixo/ucan';

const validator = await createUCANValidator({
  serverDid,
  rootIssuers: ['*'],
  didResolver,
  revocationChecker: createUcanStoreRevocationChecker({
    url: 'https://store.ucan.ixo.earth',
  }),
  // 'closed' (default) rejects when revocation status can't be determined.
  revocationFailure: 'closed',
});
```

`createUcanStoreRevocationChecker` queries an `ixo-ucan-store` worker and caches on the grain of
the spec's guarantees: because revocation is irreversible a **revoked** verdict is cached forever
(and short-circuits the request entirely), while a **clean** verdict is trusted only for
`negativeCacheTtlMs` (default 30 s). Options: `url`, `fetchImpl`, `timeoutMs` (1500),
`negativeCacheTtlMs` (30 000), `maxBatch` (32), `cacheMaxEntries` (10 000).

Any object with a `check(cids: string[]): Promise<string[]>` method works — return the revoked
subset. `InMemoryRevocationStore` is provided for tests and single-process use:

```typescript
import { InMemoryRevocationStore } from '@ixo/ucan';

const revocations = new InMemoryRevocationStore();
revocations.revoke(await getDelegationCid(delegation));
```

The checker **throwing** means "status unknown" and triggers your `revocationFailure` policy;
returning an array means the answer is authoritative. A request that fails the check releases its
replay reservation, so a rejected or unverifiable request never burns an invocation's single-use slot.

### Client Helpers

| Function                             | Description                               |
| ------------------------------------ | ----------------------------------------- |
| `generateKeypair()`                  | Generate new Ed25519 keypair              |
| `parseSigner(privateKey, did?)`      | Parse private key into signer             |
| `signerFromMnemonic(mnemonic, did?)` | Derive signer from BIP39 mnemonic         |
| `createDelegation(options)`          | Create a delegation                       |
| `createInvocation(options)`          | Create an invocation                      |
| `serializeDelegation(delegation)`    | Serialize to base64 CAR                   |
| `serializeInvocation(invocation)`    | Serialize to base64 CAR                   |
| `parseDelegation(serialized)`        | Parse from base64 CAR                     |
| `getDelegationCid(delegationOrCar)`  | Canonical CID — what a revocation targets |

`getDelegationCid` returns the CID the archive states, which is the canonical one for every token
minted with `@ixo/ucan` or ucanto, and for every token `validate()` / `validateDelegation()` accept.
A service that reads delegations **outside** the validator (for example to record a revocation from
an uploaded token) should check them with the exported canonical-form helpers first:

| Function                  | Description                                                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `nonCanonicalBlock(root)` | `null` when every UCAN in a parsed delegation/invocation sits under its canonical CID, else a reason string |
| `canonicalCid(data)`      | The canonical CID of a UCAN view (`delegation.data`), derived from its signed form                          |
| `signedForm(data)`        | The exact string the signature verifies (`header.payload.signature`); throws for a non-canonical JWT        |

> **Note:** Both `createDelegation` and `createInvocation` default to `expiration: Infinity` (never expires) when no expiration is specified. Pass an explicit Unix timestamp (seconds) to set an expiration. A never-expiring token can only ever be neutralized by a revocation record that must then be kept forever — set `requireExpiration: true` on production validators to refuse them.

`getDelegationCid` accepts a live `Delegation` **or** its serialized base64 CAR and returns the
same canonical string either way (`CIDv1(dag-cbor, sha2-256)`, base32 — `bafyrei…`). Keep it after
minting a delegation so you know what to revoke later.

#### Small client: `@ixo/ucan/lite`

`@ixo/ucan/client` (and the root entry) create UCANs through ucanto, which brings its CBOR, CAR and
CID libraries: about 39 KB gzip in a minified browser bundle. Code that only **creates**
delegations and invocations can import `@ixo/ucan/lite` instead: about 11 KB gzip, half of it the
Ed25519 library, with no ucanto in the bundle and no Node `Buffer`. (Each entry bundled on its own
with esbuild; an app that already bundles some of the same libraries saves less.)

```typescript
import {
  signerFromMnemonic,
  generateKeypair,
  parseSigner,
  createDelegation,
  createInvocation,
  serializeDelegation,
  serializeInvocation,
  parseDelegation,
} from '@ixo/ucan/lite';

const root = await signerFromMnemonic(mnemonic, 'did:ixo:ixo1...');
const device = await generateKeypair();

const grant = await createDelegation({
  issuer: root.signer,
  audience: device.did,
  capabilities: [{ can: 'employees/read', with: 'myapp:server' }],
  expiration: Math.floor(Date.now() / 1000) + 86400,
});
const stored = await serializeDelegation(grant); // base64 CAR

const invocation = await createInvocation({
  issuer: parseSigner(device.privateKey),
  audience: serverDid,
  capability: { can: 'employees/read', with: 'myapp:server' },
  proofs: [parseDelegation(stored)],
  expiration: Math.floor(Date.now() / 1000) + 300,
});
const bearer = await serializeInvocation(invocation); // what validate() reads

// e.g. a QiForge oracle reads it as a bearer token
await fetch(oracleUrl, {
  headers: { Authorization: `Bearer ${bearer}`, 'X-Auth-Type': 'ucan' },
});
```

Switching from `@ixo/ucan/client` is usually only the import path: the helpers keep their names
and options. Code that calls `buildIPLDView()` on an invocation itself drops that call, and code
typed against ucanto's `Delegation` uses `LiteDelegation` (`cid`, `issuer`, `audience`,
`capabilities`, `expiration`, `proofs`, `export()`, `archive()`). Signing needs the global WebCrypto (`crypto.subtle`, `crypto.getRandomValues`), which
browsers, Cloudflare Workers and Node 20+ have.

It writes **the same bytes** as `@ixo/ucan/client` for the same input (the same UCAN block, CID and
CAR archive), so any validator accepts its tokens, and keys, delegations and archives made by one
entry point are read by the other. The package's tests compare the two byte for byte, and against
archives made by the published 2.4.0.

What is different from `@ixo/ucan/client`:

- **Ed25519 only**, as the client's own helpers are. Any object with `did()` and
  `sign(payload): Promise<Uint8Array>` (the raw 64-byte signature) is accepted as an issuer, so a
  page can sign with WebCrypto or a hardware key and leave the Ed25519 library out of its bundle.
- `createInvocation` returns the signed invocation (a `LiteDelegation`), not ucanto's unsigned
  `IssuedInvocation`: there is no `buildIPLDView()` step. `archive()` returns the bytes, not a
  `{ ok, error }` result, and `parseDelegation` / `getDelegationCid` are synchronous (an `await`
  on them still works).
- A `LiteDelegation`'s `issuer` and `audience` are DID strings, not ucanto principals: read
  `delegation.issuer`, not `delegation.issuer.did()`.
- Caveats (`nb`) and facts must be plain data: objects, arrays, strings, numbers, booleans, `null`
  and `Uint8Array`. A `Map`, `Date`, `bigint`, IPLD link or class instance throws; use
  `@ixo/ucan/client` for those.
- Proofs may be delegations of either entry point. UCANs in JWT form (not DAG-CBOR) are not read.
- It **never validates**: `parseDelegation` reads an archive, it does not check signatures, times or
  canonical form. Services keep using `createUCANValidator`.

#### Facts

Both `createDelegation` and `createInvocation` accept an optional `facts` parameter — an array of `Record<string, unknown>` objects representing verifiable claims or proofs of knowledge ([UCAN spec §3.2.4](https://github.com/ucan-wg/spec/#324-facts)).

```typescript
const invocation = await createInvocation({
  issuer: signer,
  audience: serverDid,
  capability: { can: 'oracle/call', with: 'ixo:oracle:123' },
  proofs: [delegation],
  facts: [{ requestId: 'abc-123', origin: 'portal' }],
});
```

> **Important:** Facts are scoped per-UCAN. Each delegation and invocation carries its own independent `fct` field. Facts on a delegation do **not** propagate to invocations that use it as a proof. The `facts` field in `ValidateResult` contains only the facts from the invocation itself.

### DID Resolution

```typescript
createIxoDIDResolver(config: IxoDIDResolverConfig): DIDKeyResolver
createWebDIDResolver(config?: WebDIDResolverConfig): DIDKeyResolver
createLocalDIDResolver(): LocalDIDResolver
createCompositeDIDResolver(resolvers: DIDKeyResolver[]): DIDKeyResolver
```

A failed resolution returns `{ error: DIDKeyResolutionFailure }`. `unavailable: true` on it means the DID could not be looked up right now, so it may resolve on a later try. The did:ixo resolver sets it when the lookup throws or times out, or the indexer answers an HTTP or GraphQL error. The did:web resolver sets it when the lookup throws or times out, or the host answers 5xx or 429. "Not found", "no usable key" and an unhandled DID method are definitive and carry no flag. A custom resolver can set the flag the same way.

#### `createIxoDIDResolver`

Resolves `did:ixo` identifiers by querying the IXO blockchain indexer for verification keys.

| Option            | Type       | Description                                                                                                                                                          |
| ----------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `indexerUrl`      | `string`   | Blocksync GraphQL endpoint for DID lookups                                                                                                                           |
| `fetch`           | `function` | Custom fetch implementation (default: `globalThis.fetch`)                                                                                                            |
| `timeoutMs`       | `number`   | Upper bound for one resolution; the request is aborted and the resolution fails after it (default: `3000`)                                                           |
| `cacheTtlMs`      | `number`   | Cache successful resolutions this long; concurrent misses each run their own lookup (never shared while it runs). Failures are never cached (default: `0`, no cache) |
| `cacheMaxEntries` | `number`   | Maximum cached DIDs; the oldest is dropped first (default: `1000`)                                                                                                   |

A key rotated out of or removed from a DID document stays trusted for up to `cacheTtlMs`. Only
`publicKeyMultibase` values that are Ed25519 multicodec keys (`0xed01` + 32 bytes) become `did:key`s;
any other verification method is skipped.

#### `createWebDIDResolver`

Resolves `did:web` identifiers by fetching the DID document from `https://{domain}/.well-known/did.json` (or path-based equivalents) and extracting Ed25519 verification methods.

| Option            | Type       | Description                                                                                                                                                                                                                            |
| ----------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fetch`           | `function` | Custom fetch implementation (default: `globalThis.fetch`)                                                                                                                                                                              |
| `fallbackToHttp`  | `boolean`  | Retry with `http://` when `https://` fails (default: `false`). Loopback hosts — exactly `localhost`, `127.0.0.1` or `[::1]`, with an optional port — always use HTTP; every other host (including `localhost.example.com`) uses HTTPS. |
| `timeoutMs`       | `number`   | Upper bound for one resolution; the requests are aborted and the resolution fails after it (default: `3000`)                                                                                                                           |
| `cacheTtlMs`      | `number`   | Cache successful resolutions this long; concurrent misses each run their own lookup (never shared while it runs). Failures are never cached (default: `0`, no cache)                                                                   |
| `cacheMaxEntries` | `number`   | Maximum cached DIDs; the oldest is dropped first (default: `1000`)                                                                                                                                                                     |

#### `createLocalDIDResolver`

Creates a DID resolver backed by an in-memory registry of pre-known keys. Useful for services that know their own `did:web` identity at startup and want to avoid network calls for self-resolution.

```typescript
const localResolver = createLocalDIDResolver();
localResolver.register(
  'did:web:myservice.example.com',
  'z6MkPublicKeyMultibase...',
);

const didResolver = createCompositeDIDResolver([
  localResolver, // check local first (instant)
  createWebDIDResolver(), // fall back to HTTP
  createIxoDIDResolver({ indexerUrl: '...' }),
]);
```

| Method                              | Description                                            |
| ----------------------------------- | ------------------------------------------------------ |
| `register(did, publicKeyMultibase)` | Register a DID with its z-base58btc Ed25519 public key |

#### `createCompositeDIDResolver`

Chains multiple resolvers. Tries each in order — returns the first successful result or the last error if all fail.

### Replay Protection

```typescript
new InMemoryInvocationStore(options?)
createInvocationStore(options?)
```

| Option              | Type      | Description                                                                                                              |
| ------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------ |
| `defaultTtlMs`      | `number`  | TTL for entries added without one, i.e. tokens without expiry (default: 24 h)                                            |
| `cleanupIntervalMs` | `number`  | Interval of the automatic sweep (default: 1 h)                                                                           |
| `enableAutoCleanup` | `boolean` | Run the sweep on a timer (default: `true`)                                                                               |
| `maxEntries`        | `number`  | Size cap; at the cap expired entries are swept (at most once per second), then the oldest are evicted (default: 100 000) |

An evicted entry whose invocation has not expired yet could be presented again, so size the cap
above the number of distinct invocations expected within their lifetime.

## DID Support

| DID Method | Support         | Notes                                                    |
| ---------- | --------------- | -------------------------------------------------------- |
| `did:key`  | ✅ Native       | Parsed directly from the identifier                      |
| `did:ixo`  | ✅ Via resolver | Resolved via IXO blockchain indexer                      |
| `did:web`  | ✅ Via resolver | Fetches DID document from well-known endpoint            |
| Local      | ✅ In-memory    | Pre-registered keys resolved instantly, no network calls |

## Environment Variables

```env
# For IXO DID resolution
BLOCKSYNC_GRAPHQL_URL=https://blocksync.ixo.earth/graphql
```

## Advanced Usage

### Re-exported ucanto Packages

For advanced use cases, you can access the underlying ucanto packages:

```typescript
import {
  UcantoServer,
  UcantoClient,
  UcantoValidator,
  UcantoPrincipal,
  ed25519,
  Verifier,
} from '@ixo/ucan';
```

### Custom Invocation Store

Implement the `InvocationStore` interface for distributed deployments:

```typescript
interface InvocationStore {
  has(cid: string): Promise<boolean>;
  add(cid: string, ttlMs?: number): Promise<void>;
  // Optional, recommended: one atomic "mark unless marked" step, and its undo.
  addIfAbsent?(cid: string, ttlMs?: number): Promise<boolean>;
  delete?(cid: string): Promise<void>;
  cleanup?(): Promise<void>;
}
```

With `addIfAbsent()` the validator marks the CID before verifying the token, so two concurrent
presentations — also on different instances sharing the store — can never both succeed, and
`delete()` releases the mark when validation then fails. Without `addIfAbsent()` the validator
falls back to `has()` + `add()` and serialises concurrent presentations only within one process
(per store object). `ttlMs` is the token's remaining lifetime plus one minute, or `undefined` for a
token without expiry.

## Testing

```bash
pnpm test          # Run unit tests (vitest)
pnpm test:ucan     # Run interactive test script with full UCAN flow
```

The unit tests cover proof chain construction, expiration computation, facts pass-through, validation failures, caveat enforcement, replay protection, and delegation validation (signature verification, audience checks, expiration, tampered signatures, proof chain consistency, and `did:ixo` support), and that `@ixo/ucan/lite` writes the same bytes as `@ixo/ucan/client` and reads archives of the published 2.4.0.

## License

MIT

## Links

- [ucanto (underlying library)](https://github.com/storacha/ucanto)
- [UCAN Specification](https://github.com/ucan-wg/spec/)
- [IXO Network](https://www.ixo.world/)

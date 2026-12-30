# Pandora provider authority

IXO-7297 is a server-side policy gate for the [Studio run](./README.md). The [feasibility matrix](../../docs/studio/README.md) permits a controlled, single-CID VFS read. The existing Pandora path requires an owner decision for each write. The scoped path requires explicit provider support and has only been tested with synthetic providers. Studio login, review, an opaque reference, a request digest and the offline probe cannot supply that authority.

## Trusted composition

Create both wrappers for the same run and keep the raw ports private. Use the same durable storage partition for every retry by a tenant. Authenticate the principal and tenant before selecting that partition, and use a dedicated journal for each run.

```ts
const gate = await createEnforcement({
  plan,
  material,
  request,
  store: durableEnforcementStore(ctx.storage),
  now: () => Math.floor(Date.now() / 1000),
  verify: provider.verifyCurrentApproval,
  resolve: provider.verifyResourceReceipt,
});
const run = await createStudioRun({
  plan,
  material,
  request,
  journal,
  consent,
  authority: gate.authorize,
  ports: gate.protect(provider.ports),
});
```

This is an integration contract. The application provides independent verification and custody. The bundled test hosts have no live provider authority. Never expose these callbacks to an MCP caller.

- `verify(scope)` must authenticate a current, single-effect owner signature approval or VFS invocation and its issuer. Recheck the active owner, provider role, delegation chain, expiry, revocation and exact quote. Require the negotiated rights for the entire target, plan, effect, verified dependencies, tenant-bound agent, audience, network and run. Check custody permissions separately from Matrix room and bot roles. Require the deployment principal to control only the reviewed Cloudflare destination and artifacts. Deny unknown or unapproved external charges. The v1 cap covers uixo only.
- Return an independently authenticated record with `status: 'verified'`, `mode`, stable one-use `evidenceDigest`, `scopeDigest`, `issuedAt`, `expiresAt`, `feeUixo` and cumulative `maxSpendUixo`. Compare against `enforcementDigest(scope)`. Echoing a digest is insecure. Return null, revoked or unsupported on missing authority. The gate never requests broader privileges. A wallet handoff can take time, so the same evidence is checked before signing and again before transport. Each receiving provider must enforce the same constraints immediately before writing and honour the stable idempotency key.
- `resolve(expected, request)` must verify an authentic provider receipt or an independent, currently owned resource readback. Return the producer step, its input digest, the actual observed identifier and a digest of the receipt. Producer input is null only when the plan omits a dependency and existing state needs separate proof. Before funding, require a successful recovery drill and key rotation for the planned Oracle under current custody. Only verified flags and receipt digests belong here. Keep recovery data, device material, signed invocations and PINs outside the SDK. A changed identifier or receipt invalidates earlier approval.
- `gate.readPrivate('vfs-domain', invoke)` requires a separately verified, single-use Auth Hub `vfs.read` invocation. The callback receives only public scope data. Use a trusted backend for REST dispatch. Verify current entity control, private visibility, content and access independently. The gate pins `did:web:testnet.vfs.ixo.earth`, `fs/read`, the exact entity resource, one CID, zero spend and at most 60 seconds. A read can never satisfy a list, write or public anchor operation.
- Use `gate.revoke(evidenceDigest)` on a trusted revocation event in addition to checking the provider each time. Revocation blocks future reservations and claims. An external transaction already signed or dispatched can still settle. Never infer provider revocation from logout.

## Recovery and decision cost

The storage transaction binds the nonce to a mandate and the run to one schedule. It reserves the entire fee quote and funding amount before dispatch. Outstanding reservations count against both action and cumulative limits. A lower accepted cap cannot be raised. Repeated checks may return the same reservation until a dispatch claim wins. A signer claim and dispatch claim each succeed at most once. The signature handle is confined to that in-flight handoff. Keep the ledger and revocation markers across restarts. Do not release ambiguous reservations or retry a signature after a crash. Reconcile against provider evidence using the [journal](./JOURNAL.md). A conflicting or over-quote readback requires review.

The Cold Chain fixture exercises **20 distinct owner-mediated provider decisions**, plus the initial plan review. The integration test checks the count against unique synthetic approval digests after recreating the gate for each step. It measures the current fallback path, not live prompts or latency. The alternative below stops if any provider cannot enforce the scoped grants.

| Right      | Decisions | Scope                                                                            |
| ---------- | --------: | -------------------------------------------------------------------------------- |
| Chain      |         7 | Funding, entity creation, three card links, key agreement, private domain anchor |
| Custody    |         2 | Recovery preparation and account creation                                        |
| Matrix     |         5 | Account setup and four public uploads                                            |
| VFS        |         3 | Three separate private writes                                                    |
| Deployment |         2 | MCP Worker and Oracle Worker                                                     |
| Index      |         1 | Index publication request                                                        |

Run `pnpm --filter @ixo/qiforge-provisioning test -- test/enforcement.test.ts` for the synthetic integration, revocation, replay, concurrency, custody and CID checks. Provider-backed acceptance remains necessary before authorising any live writes.

## Three decisions for a registration run

The trusted coordinator `createScopedStudioRun` combines consent, two grants and the existing journal. It uses the same action caps and checks each effect separately. The Cold Chain example has these limits.

| Decision    | Owner permits                                                                                | Required evidence                                                                                                     |
| ----------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Review      | Accept the plan and its disclosures. No writes.                                              | Active owner session and exact plan, request and effect schedule                                                      |
| Identity    | Recovery preparation, funding, account, Matrix setup, public profile and entity registration | First signature, recovery and rotation before funding. Funding of 0.25 test IXO and fees up to 0.06                   |
| Publication | Cards, key agreement, service index, three private files, public reference and two Workers   | Second signature bound to the first grant and confirmed entity receipt. Up to 0.06 in additional fees in this example |

The overall ceiling is 0.37 test IXO. Actual fee quotes further restrict each operation. The preview quotes zero fees. The registration action shares a fee budget across both grants. A quote for key agreement must fit the remaining registration budget.

1. Resolve the current owner verification key independently and isolate storage by authenticated tenant and run. Provide one fee quote per operation. Require `supports(right, effects)` to confirm enforcement for the exact targets. Call `start()` once. Missing capabilities stop the flow before funding.
2. Use `next()` to route the owner. For `review`, issue the existing browser `handoff()` once. For `identity` or `publication`, show the exact `challenge()` on the authenticated owner channel. Verify the displayed transaction details against the signed input digests. Ask the owner wallet to sign `scopedGrantBytes(grant)`. Submit the original grant and detached Ed25519 signature to `accept`. A declined decision calls `decline(journalRevision)`. Serialize decisions for a run and reject stale requests.
3. For `execute`, call `advanceBatch()` with trusted server ports. Each provider must independently authenticate the grant, enforce its current rights and signature, check its exact operation and quote, and reject reuse. The `active(grant, scope, signature)` hook supplies verification inputs on a trusted channel. Store signatures as sensitive authorisation material. Keep them out of tool results, logs and model context.
4. Reconstruct the same coordinator after interruption. Check status and reconcile missing receipts before retry. Never replace a missing or invalid grant with more prompts. Revoking identity also blocks publication. Cancellation does not undo verified writes. Renewal or a changed plan requires a separately reviewed run and reconciliation of any prior writes.

Run `pnpm check:scoped` for a local Workers test or `pnpm preview:scoped` for the five-minute review. The loopback fixture signs with an ephemeral synthetic owner key, uses a separate journal key and has no provider network access. It is isolated from the MCP host and Auth Hub. Never deploy the fixture. The grant format requires provider integration before use on Pandora.

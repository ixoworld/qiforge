# Receiving scoped provisioning requests

`createScopedProvider` protects the final custody, signer and transport ports for the six provider families in the Pandora registration plan. All 20 Cold Chain effects pass through one receiving gateway. Each receiver checks the detached signature against its own trusted owner key and reconstructs the operation from its own inputs. The SDK does not provision wallet keys or modify IXO, Matrix, VFS, Cloudflare or indexer permissions.

## Integration

Create the provider inside the trusted service that exclusively controls the raw write adapters. Use a private authenticated channel between Studio and this service. Never expose these methods as anonymous HTTP or MCP operations. The following in-process example shows the two interfaces.

```ts
const provider = await createScopedProvider({
  ...receiverContext,
  ownerKey: currentOwnerPublicKey,
  active: verifyProviderAuthority,
  supports: checkAdapterCapabilities,
  resolve: authenticateProviderReceipt,
  ports: privateAdapters,
});
await provider.preflight();
const run = await createScopedStudioRun({
  ...coordinatorContext,
  active: provider.active,
  ports: provider.ports,
});
```

- Derive the tenant and agent from the authenticated connection. Require the exact approved audience, network, run, nonce, owner, plan, expiry, destinations and content. Pin the owner verification key to the current account. Reject a missing or rotated key. Never construct `receiverContext` from caller assertions alone.
- Obtain independent quotes for the full schedule, including zero amounts. Fail closed in `supports` unless every adapter can enforce its exact target, price, effect ID and authority. Preflight before the first decision. A missing right blocks the run before funding.
- `verifyProviderAuthority(grant, scope, signature)` is a required trusted check. Authenticate current owner control, authenticated caller, consent and live provider permissions. Check provider revocation, fee validity and key status at every invocation. Reject any additional charge or operation. A successful login cannot satisfy a grant. Do not call the returned `provider.active` recursively from this callback.
- Require separate custody, chain, Matrix, VFS, index and deployment permissions. Validate recovery and key rotation before funding. Verify identifiers and readbacks against the actual provider, including file privacy and deployed bundle digests. A digest echoed by Studio is insufficient. Return only the authenticated evidence expected by the SDK.
- Use one non-rollback transaction namespace per tenant across all six receiving adapters and retries. Receiver keys have a separate `studio:provider:v1:` prefix. Prefixes avoid collisions in local tests. Production must isolate the receiver ledger and its keys from coordinator access. Store detached signatures as sensitive authorisation data. Keep them out of logs and agent-visible results.

## Execution and recovery

The receiver independently accepts each grant once. Calls to `provider.active` for the same exact operation reserve its budget idempotently. Every protected write verifies the reservation again and claims the operation once. Signer handles stay local to a single dispatch. Recreate the gateway from the same durable storage after a restart. After an ambiguous outcome reconcile with the provider using the stable effect ID. Do not replay the signature or release the reservation. Receipt reads are restricted to the local schedule and should stay behind authenticated access even after expiry.

Deliver revocation to both `run.revoke(phase)` and `provider.revoke(phase)` and invalidate the underlying provider permission. Until both acknowledge, deny activity through the live authority check. Revoking identity also blocks publication. Revocation cannot roll back an operation that has already executed.

Run `pnpm exec vitest run test/provider.test.ts` in this package. These tests use local keys and synthetic adapters. Acceptance on Pandora requires separate verification of the owner key, provider roles, private transport and external receipts.

## Owner wallet handoff on Pandora

Use the trusted backend only. Pin the current owner and agent from the authenticated run. The receiving gateway has its own trusted owner lookup, storage, quote and authorisation checks. Connect the gateway's protected ports to the coordinator through an authenticated channel. Its raw provider credentials remain with the receiver.

```ts
const run = await createScopedStudioRun({
  ...coordinator,
  active: receiver.active,
  ports: receiver.ports,
});
const wallet = createStudioWallet({
  run,
  backendToken: env.STUDIO_BACKEND_TOKEN,
  now: () => Math.floor(Date.now() / 1000),
  currentKey: currentStudioKey,
  transport: fetch,
});
```

The example resolver in the repository's testnet/pandora.mjs reads a fresh Pandora IID. It accepts a single self-controlled Ed25519VerificationKey2018 base58 key with capabilityInvocation. It also checks current control of the publication entity. The pilot deliberately stops if the only relationship is authentication.

Call both preflights before the first owner review. Start the coordinator once. After a successful browser review, each grant phase uses `wallet.begin()` once. Persist the returned ticket in a private per-run store. Show only the review URL to the authenticated owner. The Hub verifies a separate WebAuthn assertion for each phase. Poll `wallet.collect(ticket)` while pending. Once accepted, call `run.advanceBatch()` and reconcile receipts. A failed or ambiguous take must stop for reconciliation. Never mint another grant to recover from an uncertain response.

The Auth Hub change needs a reviewed schedule, dedicated Studio D1 binding, matching backend token, registered owner passkey and active on-chain authority. Keep the live path disabled until each provider enforces these permissions. A successful browser simulation cannot substitute for this check.

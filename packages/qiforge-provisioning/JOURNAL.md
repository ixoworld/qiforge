# ORA-1055 run journal

Use `createRunJournal({store:durableJournalStore(ctx.storage),signingKey,verificationKey,now})` in an owner-scoped Durable Object. Inject a stable Ed25519 issuer keypair from trusted custody and a Unix seconds clock. Never store private keys with journal data. The signer attests provider observations by the named actor. The caller authenticates that actor, binds the approved schedule and verifies current access for every read and write.

Start once with the validated plan and ordered effect descriptors from the adapters. No payloads, signatures from wallets or bearer grants belong in descriptors. Use short public labels. One snapshot supports up to 32 effects. Call `advance(runId, expectedRevision, driver)` once per step. On a stale revision reload. The store must provide atomic compare-and-set and prevent rollback.

A preflight lease expires after 60 seconds by default. Only the winner of a persisted revision change may dispatch. After reservation even a lost acknowledgement is ambiguous. Read back by stable effect ID and verify exact input, destination and ownership. A confirmed match produces a signed receipt. A conflict ends in dispute. A missing resource after reservation stays in reconciliation until authoritative evidence arrives. Never retry blindly, even if the process may have stopped before dispatch. Use provider-side idempotency and create-only operations.

Keep the digest from `journalCheckpoint(snapshot)` on an independent trusted channel. Pass it with the pinned public key to `verifyJournalTrace` for offline verification of the snapshot, signed receipt chain and completeness. Replay performs no provider operations. Run `vitest run test/journal.test.ts` for crash, contention and tamper tests.

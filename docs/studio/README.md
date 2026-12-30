# QiForge Studio authority decisions for Pandora

[IXO-7295](https://linear.app/ixo-world/issue/IXO-7295) · [ORA-1054](https://linear.app/ixo-world/issue/ORA-1054) · Testnet only · 30 December 2026

**Decision.** Proceed with credential-free planning and browser-mediated consent design. Keep unattended effects disabled. A successful login identifies the user. Only the receiving system can establish whether that user can perform an operation. No Studio client registration, reusable provisioning mandate or live two-owner write grant was proved.

## Evidence and limits

- **Browser** · [Terra receipt](terra-receipt.json). QA Primary and QA Secondary signed in through testnet Auth Hub in isolated Chromium contexts. Both retained their own visible profile across reload. Both Wallet Receive views showed pandora-8 and matched distinct active IIDs offering Ed25519 and CosmosAccountAddress methods. Only QA Secondary matched the Cold Chain controller. Neither was a linked admin. A controller entry establishes no custody or delegated signing right.
- **Public readback** · [Public check receipt](public-checks.json). At Pandora height 20933235 the existing [Cold Chain entity](https://testnet.ixo.earth/rest/ixo/entity/did:ixo:entity:b44649513e539033e006fe3697ce45f0) matched its controller, linked Oracle admin, endpoints and both card proofs. The [index](https://domain-indexer.testnet.ixo.earth/domain-cards/did%3Aixo%3Aentity%3Ab44649513e539033e006fe3697ce45f0) listed the free service. No private document anchor was present in that observation. This is a separate historical pilot, used only for public comparison.
- **Policy** · [Probe](../../packages/qiforge-provisioning/src/authority.ts), [tests](../../packages/qiforge-provisioning/test/authority.test.ts) and [redacted results](../../packages/qiforge-provisioning/fixtures/authority-probe-receipts.json). Two synthetic owners exercise each action. Eligibility depends on an injected trusted verifier. The probe cannot mint, sign, broadcast, deploy or verify provider authority. Its in-memory reservations do not survive process loss.
- **Provider tests** · [Reproduction](#reproduction). Auth Hub and VFS tests run against isolated fixtures at the pinned revisions. No live signing, spending, private document reads or changes to cloud resources were performed.

## Operation matrix

GO applies only to the stated capability. NO-GO means the agent must stop at that boundary. Costs in the funding example come from the pilot. Fetch a fresh quote before any real approval. Treat unquoted provider charges as unknown.

| Operation and decision                                           | Enforcement and bound inputs                                                                                                                                                                                                                        | Revocation, cost and fallback                                                                                                                                                                                         | Evidence                                                                                                                                                                            |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plan and compare · GO offline                                    | SDK validates version, network, DIDs, service, document and bundle digests, target account, fees and secret references. Any edit needs a new digest.                                                                                                | Discard superseded plans. No chain fee. Reject invalid or unknown input.                                                                                                                                              | CLI and MCP fixtures, policy                                                                                                                                                        |
| Sign in and select owner · GO for identity only                  | Auth Hub and trusted browser must bind registered callback, state, S256, nonce and expected DID. Recheck active IID and current controller on the selected chain.                                                                                   | Drop pending approvals on logout, expiry, account, domain or network change. No chain write. Reauthenticate on mismatch.                                                                                              | Browser, grant tests. Studio callback still required.                                                                                                                               |
| Fund the new account · NO-GO unattended                          | Owner signer must seal chain, sender, new recipient, amount, memo and fee. Enforce total spend and outstanding reservations separately from a per-message cap.                                                                                      | A signed transfer cannot be withdrawn by session logout. Pilot funding was 250000 uixo plus applicable fees. Show the exact transaction in a trusted wallet. Reconcile the hash before retry.                         | Policy, offline signer and [recipient test](changed-recipient.patch)                                                                                                                |
| Create entity and bind DID · NO-GO unattended                    | Check owner key, relayer, protocol, admin list, endpoint set, verification methods and entity result. Current Auth Hub minimal creation starts with empty services and linked entities. It cannot alone reproduce the complete Oracle registration. | Recheck authority before each transaction. Quote per-message fees. Require explicit owner review of unsupported steps and record confirmed effects.                                                                   | [Entity encoder](https://github.com/ixoworld/ixo-auth-hub/blob/5b8b8def8ae7f4f583246863ada1868d69c7f834/ixo-auth-worker/src/lib/actions/chain-encode.ts#L614-L672), public readback |
| Matrix custody and room setup · NO-GO unattended                 | Require a separate Oracle device, verified bot identity, room membership and power level. No wallet PIN, session material or recovery bundle in the agent.                                                                                          | Revoke device and room access independently. Verify recovery before funding. Hosting cost unquoted. Pause for secure owner setup.                                                                                     | Anonymous account lookup returned 401. Recovery, device and role grants unproved.                                                                                                   |
| Read one private CID · GO for a controlled integration test only | Auth Hub profile binds fs/read, namespace, exact CID, current controller and network audience. VFS makes the final access decision. A hidden path can require additional authority.                                                                 | Stop minting on lease withdrawal. Already issued tokens remain bounded by expiry, at most 60 seconds for this profile. Allow for authority cache lag. No chain write. Ask the owner for a scoped read if unavailable. | Grant and VFS tests. Live Studio client, consent and retrieval unproved.                                                                                                            |
| List and write private domain · NO-GO via read lease             | Require entity control, hidden /.domain path, list and write rights, approved exact bytes and private effective visibility. Compare file versions and read back each CID before linking.                                                            | Recheck control at dispatch. No public fallback. Storage cost unquoted. Owner-mediated request per operation until a write profile is proved. Resume exact matches only.                                              | Policy, VFS tests. Anonymous tree returned 401.                                                                                                                                     |
| Link #dom · NO-GO unattended                                     | Owner signer binds entity, URI, proof, review time and privacy metadata. Public link must match the reviewed draft.                                                                                                                                 | Quote chain fee separately. Abort on conflicting anchor. A public proof persists after revocation. Review and sign the exact message.                                                                                 | Linked-resource encoder and VFS tests. No live Studio anchor.                                                                                                                       |
| Publish offer · GO for public verification only                  | Check Matrix upload, both card proofs, service ID, price, terms, authorised IID resources and indexed revision.                                                                                                                                     | Separate media and chain costs from service price. Confirm public disclosure and each unsupported signature. Reconcile pending indexing before submitting again.                                                      | Public readback and policy. No agent publication grant.                                                                                                                             |
| Deploy Workers · NO-GO unattended                                | A separate deployment principal must restrict account, Worker pair, version, binding and artifact digests. An Auth Hub session grants no Cloudflare role.                                                                                           | Require a provider quote and operator review. Revoke deployment rights independently. Reconcile versions before rollback. Do not reuse a personal Wrangler session.                                                   | Local target substitution tests only. No live Cloudflare role or cost cap proved.                                                                                                   |

## Reuse decision

[IXO-5165](https://linear.app/ixo-world/issue/IXO-5165) is an in-review precedent. Reuse its [Portal contract](https://github.com/ixoworld/ixo-portal/blob/a81e5aef6f771c89a5f1d877134a0da97b2ce2df/docs/iframe-service-invocations.md) for host feature negotiation, exact origin and frame checks, session-bound request IDs, account change invalidation and refusal of late results. Require an advertised serviceAccess capability. Never infer deployment from the proposal. Keep third-party parent delegation off until revocation is authoritative.

For standalone clients, evaluate the [grant lease flow](https://github.com/ixoworld/ixo-auth-hub/blob/5b8b8def8ae7f4f583246863ada1868d69c7f834/ixo-auth-worker/docs/grants.md) behind a trusted backend. The [profile registry](https://github.com/ixoworld/ixo-auth-hub/blob/5b8b8def8ae7f4f583246863ada1868d69c7f834/ixo-auth-worker/src/lib/grants/profiles.ts) exposes vfs.read. Keep opaque leases, signed invocations and all key material outside model input and tool results. Do not substitute a broad session exchange. Grant revocation blocks future minting. Cached client or key changes may take up to the configured cache interval to appear.

[VFS REST](https://github.com/ixoworld/ixo-virtual-filesystem/blob/7b2425cf64fef568334ebe8ae636b7be3ab77239/src/middleware/auth.ts) uses single-use invocations. Its MCP transport allows session reuse. Use fresh REST invocations for this workflow. Persist a separate Studio effect reservation because a fresh invocation could still repeat an earlier write.

## Denial evidence

| Scenario              | Expected result and observed evidence                                                                                                                                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wrong owner           | Both synthetic owners denied across all six action kinds. Auth Hub fixtures refuse foreign namespaces and non-controllers. VFS tests deny another user's files.                                                 |
| Wrong chain           | SDK rejects non-Pandora plans. Auth Hub fixtures reject signer, network and chain mismatches before simulation.                                                                                                 |
| Changed recipient     | Probe rejects substituted action or digest. A separate Auth Hub signing fixture rejects a changed bank recipient with sign_doc_mismatch.                                                                        |
| Expiry and revocation | Probe rejects at expiry or on verifier revocation. Broker fixtures cap mint lifetime and refuse withdrawal or expiry.                                                                                           |
| Replay and overspend  | One in-process reservation wins across 16 duplicate attempts. Auth Hub tests reject duplicate mint IDs. VFS REST tests reject reused invocations. Production needs durable atomic reservations across sessions. |

## Live acceptance still required

Use two disposable controller-owned entities and a registered Studio consent client. For each owner, prove an authorised self-read and denial against the other fixture. Check the exact digest, audience and role at dispatch. In a supervised test environment use preview or simulation for changed recipient and chain, then expired and repeated requests. Never broadcast a negative case. Verify revocation after cache expiry, Matrix recovery with isolated devices and a scoped Cloudflare dry run on dedicated resources. Capture operation, authority, network, time, decision, cost and a redacted result reference. Stop for explicit approval before granting permissions, signing or spending. The absence of an authorised surface is a blocked result.

## Reproduction

Run from the QiForge workspace root with locked dependencies. Treat fixture receipts as observations, never bearer proofs.

```sh
pnpm --filter @ixo/qiforge-provisioning build
pnpm --filter @ixo/qiforge-provisioning test
```

Use a disposable [Auth Hub checkout](https://github.com/ixoworld/ixo-auth-hub/tree/5b8b8def8ae7f4f583246863ada1868d69c7f834) at the linked revision. Set STUDIO to the absolute QiForge worktree path. The first two commands prepare dependencies. The four grant suites passed 82 tests and the three fixture transaction scripts passed 25, 51 and 75. The extra recipient assertion runs within one existing test. It uses fixture RPC and ixo-dev-1, not a deployed Pandora signer.

```sh
pnpm --filter 'ixo-auth-worker...' install --frozen-lockfile --ignore-scripts
pnpm --filter @ixo/ucan-verify build
cd ixo-auth-worker
pnpm exec vitest run tests/lib/grants-mint.test.ts tests/lib/grants-profiles.test.ts tests/routes/grants-login.test.ts tests/routes/grants.test.ts
pnpm run test:action-chain-tx
cd ..
git apply "$STUDIO/docs/studio/changed-recipient.patch"
cd ixo-auth-worker
node --import tsx --test --test-name-pattern='signs exactly the frozen SignDoc' scripts/test-action-chain-tx.mjs
```

In a disposable [VFS checkout](https://github.com/ixoworld/ixo-virtual-filesystem/tree/7b2425cf64fef568334ebe8ae636b7be3ab77239), run the six suites below. All 166 tests passed. Miniflare emitted Durable Object teardown warnings. These results cover simulated namespaces and provider checks.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec vitest run tests/entity.test.ts tests/scope.test.ts tests/routes/hidden.test.ts tests/routes/fs.test.ts tests/routes/cid-feature.test.ts tests/routes/principal-namespace.test.ts
```

## Local execution and consent checks

The [SDK](../../packages/qiforge-provisioning/README.md) connects [unsigned effects](../../packages/qiforge-provisioning/EFFECTS.md), [the signed journal](../../packages/qiforge-provisioning/JOURNAL.md) and [browser consent](../../packages/qiforge-provisioning/CONSENT.md). A successful review records the owner's decision for one schedule. The host verifies current execution authority separately.

Run these checks from the repository root with Playwright and Chromium available to the browser script.

```sh
pnpm --filter @ixo/qiforge-provisioning build
pnpm --filter @ixo/qiforge-provisioning test
node docs/studio/consent-browser.mjs
```

Terra's [browser receipt](consent-browser.json), [desktop review](consent-desktop.png) and [mobile review](consent-mobile.png) use synthetic owners and intercepted HTTPS navigation. The fixture denies every provider operation. The separate Portal checks above establish no Studio consent.

To reproduce the email scope check, apply [the test-only patch](scope-email.patch) to a disposable Auth Hub checkout at `5b8b8def8ae7f4f583246863ada1868d69c7f834`. In `ixo-auth-worker` run `pnpm exec vitest run tests/routes/scoped-exchange.test.ts -t IXO-7296`. This exercises an isolated exchange and rejects a second use. It does not register a client.

Before testing across physical devices, verify the registered HTTPS callback, session broker, storage alarms and URL log suppression. Obtain approval for the email disclosure or provide a reviewed identity-only scope. Repeat on a separate device with the expected owner and a different account. Check cancellation, expiry and replay before enabling any provider writes.

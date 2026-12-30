# Studio MCP host on Cloudflare Workers

This Worker exercises the Pandora provisioning contracts and journal in **simulation**. Each planned action produces one zero-cost simulated observation in a SQLite-backed Durable Object. No network transport, wallet, signing grant, secret resolver or cloud deployment interface is available to a run. The only issuer key signs journal records and manifests. A receipt from this host cannot establish an external write or owner approval.

## Verify locally

Build the SDK and run the host tests from the provisioning package directory.

```sh
pnpm build
pnpm exec vitest run test/host.test.mjs
node scripts/worker-check.mjs
```

The unit tests inject a loss of service between a provider observation and a receipt checkpoint. The integration check exercises the MCP client and [CLI](../CLI.md) against a local Worker with temporary SQLite persistence, test identities and generated keys. No hosted credential is needed.

## Configure an isolated simulation

Use [wrangler.jsonc](./wrangler.jsonc) with the Worker entry point `worker.mjs` and SQLite Durable Object class `StudioRuns`. Public routes, preview URLs, logs and traces are disabled in the checked-in configuration. Provision a trusted HTTPS ingress and ensure request bodies, bearer headers and query strings are never logged. Keep the simulator separate from any consent or provider Worker.

| Binding              | Purpose                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `RUNS`               | Durable Object namespace. The Worker selects the object from the authenticated tenant, agent DID and owner DID.                                  |
| `STUDIO_CREDENTIALS` | Worker secret containing a JSON array of at most 128 credential records.                                                                         |
| `STUDIO_SIGNING_KEY` | Worker secret containing a private Ed25519 JWK with `kty`, `crv`, `x` and `d`. Pin the public key independently.                                 |
| `STUDIO_STOP`        | Only the exact string `false` enables apply and resume. While stopped, discovery, planning, status, manifests and cancellation remain available. |
| `RPM_LIMIT`          | Fixed-window request limit per authenticated scope per UTC minute, default 120. Quota persists across restarts and token rotations.              |

Each credential record is a closed object with `tenant` (a lowercase SDK identifier), `agentDid`, `ownerDid`, `tokenHash` and optional `simulate`. Generate a unique 32-byte random bearer per client. Encode as 64 lowercase hexadecimal characters and set `tokenHash` to `sha256:` followed by the lowercase hex SHA-256 of that UTF-8 text. Never check in raw tokens, private keys or binding files. Set `simulate: true` only for principals allowed to advance synthetic actions. A missing or false value pauses at owner review. It still allows starting, inspecting and cancelling runs within the same scope.

For shared CLI and MCP access, issue different bearer tokens with the same tenant, agent and owner. Clients cannot select a tenant or change the owner in tool arguments. Revoke a bearer by removing its record. Preserve the issuer key when restarting and retain the independently pinned public key and checkpoints for offline audit. This version uses one signing key per host. Migrate to a fresh namespace before key rotation so existing journals remain readable under their original issuer.

## Wire contract

Send one JSON-RPC 2.0 message per `POST /mcp` using `Content-Type: application/json` and `Authorization: Bearer <token>`. The maximum body size is 128 KiB. Browser requests must be same-origin. This stateless transport uses JSON responses and HTTP 202 for notifications. There is no server event stream. Use `initialize`, `notifications/initialized`, `tools/list` and `tools/call`. Tool results contain a versioned `structuredContent` object and a matching JSON text representation.

| Tool                             | Required arguments  | Behaviour                                                                                            |
| -------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------- |
| `oracle_plan`, `oracle_validate` | `plan`              | Validate the exact SDK snapshot and return its digest and estimated provider decisions.              |
| `oracle_apply`                   | `plan`, `runId`     | Start a run, or recover the same immutable plan by ID. A different digest fails with `RUN_CONFLICT`. |
| `oracle_status`                  | `runId`             | Inspect a public review summary, revision, action states, receipt digests and next action.           |
| `oracle_resume`                  | `runId`, `revision` | Advance or reconcile one simulated action.                                                           |
| `oracle_cancel`                  | `runId`, `revision` | Cancel an idle run permanently. Pending reservations require reconciliation first.                   |
| `oracle_manifest`                | `runId`             | Inspect the signed summary, trace and checkpoint.                                                    |

Assign the run ID once before the first call. After an interrupted response, inspect status with that same ID. Wait until `retryAt` for an existing writer lease, then reload the revision and resume. The journal reserves each effect before dispatch and recovers a confirmed observation by effect ID. An ambiguous reserved effect without readback stays in reconciliation. Never use a second run to retry uncertain work. Stop on a disputed observation. `studio:review:<runId>` is a non-bearer reference. It has no authority to release a simulation or sign a transaction.

The host persists a public review summary with the first revision. It stores no plan copy, secret references or private file content. The signed effect inputs bind the summary, action, scope and plan digest. Compare all service entries in `review.services` for multi-service plans. `review.service` and `review.pricePay` describe the first service.

For independent verification, validate the manifest signature with `verifyManifest` in [commands.mjs](./commands.mjs) and the trusted public key. Verify the expected scope, run ID and plan digest. Scope is the SDK canonical JSON SHA-256 of `{tenant,agentDid,ownerDid}`. The Ed25519 signature covers the UTF-8 domain prefix `qiforge-studio/simulation/v1`, one LF and the canonical JSON of all fields except `signature`. Check the nested trace with `verifyJournalTrace(trace, trustedCheckpoint, verificationKey)`. Compare with a checkpoint retained outside the Worker to detect rollback. See [journal recovery](../JOURNAL.md).

## Review a simulated run

Run `pnpm preview:review` from the package directory after building. The loopback preview reads the MCP resource `ui://qiforge-studio/run-review.html` and embeds it in a sandbox. The browser receives a display summary. The local bridge keeps the bearer and restricts tool calls to the preview run. The resource requires an MCP Apps host. Clients without a renderer can use the CLI for status and simulation.

Pause affects this view only. Each simulated step requires an explicit resume request. Confirmed cancellation persists across reloads. To change the plan, edit the input JSON, validate it and start a new run. The preview does not exercise Auth Hub, provider approvals or Qi Capsule installation.

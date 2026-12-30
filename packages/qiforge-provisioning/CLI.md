# Migrate automation to the Studio CLI

Keep using the interactive `qiforge new` developer flow to scaffold projects. For unattended plan review, replace terminal prompt scripting and bundle patches with `qiforge-studio`. Node.js 22+ runs the client. The service uses Cloudflare Workers, and this version only simulates provisioning on Pandora. It cannot register an Oracle, sign a transaction or deploy anything.

## Prepare the input

From the package directory, run `pnpm build`. Use `node bin/qiforge-studio.mjs` in the checkout or the `qiforge-studio` executable from an installed package. Pass a regular UTF-8 JSON file with a [version 1 plan](./fixtures/cold-chain.json). Use opaque secret references, never credential values. Only send a plan to a trusted Studio host. The host must be configured for the exact owner in your plan.

```sh
node bin/qiforge-studio.mjs validate --file fixtures/cold-chain.json
node bin/qiforge-studio.mjs plan --file fixtures/cold-chain.json
```

Both commands run offline and emit the canonical digest and estimated authority decisions. Validate the plan again after every edit. A changed digest requires a new run ID and fresh owner review.

## Run a simulation

Configure `QIFORGE_STUDIO_URL` with the exact HTTPS endpoint ending in `/mcp`. HTTP is allowed only on numeric loopback for local tests. Inject `QIFORGE_STUDIO_TOKEN` (64 lowercase hexadecimal characters) from the operator's secret manager into the process environment. Never send the bearer in arguments or chat. Keep both settings under the control of the trusted launcher. Each remote command calls the corresponding `oracle_*` tool on the Studio Worker and refuses redirects.

Choose a unique run ID of up to 63 lowercase letters, digits and hyphens starting with a letter or digit once and persist it before submitting. Reuse that ID with the same tenant, agent, owner and plan after transport failures. Example for a configured synthetic host with the fixture's owner and simulation rights, using `jq` to read the returned revision:

```sh
run=qa-cold-chain-001
node bin/qiforge-studio.mjs apply --file fixtures/cold-chain.json --run-id "$run" </dev/null
node bin/qiforge-studio.mjs status --run-id "$run"
revision=$(node bin/qiforge-studio.mjs status --run-id "$run" | jq -er .revision)
node bin/qiforge-studio.mjs resume --run-id "$run" --revision "$revision" </dev/null
```

- `apply` creates or recovers the run. Without simulation authority it pauses at `awaiting-consent`. The `studio:review:<run-id>` reference identifies a review and grants no access. A trusted host must arrange any private owner handoff. The client never accepts a seed, PIN or typed approval.
- `status` reads the latest state, revision and receipt digests. The CLI and MCP share the same run. Use the authenticated `oracle_manifest` tool for the signed trace.
- `resume` advances at most one simulated step or reconciles a pending outcome. Check the returned state before continuing. Pause by stopping further calls. Do not loop on a missing grant, conflict or unresolved provider observation.
- To abandon an idle simulation, use `node bin/qiforge-studio.mjs cancel --run-id "$run" --revision "$revision"` with a **fresh** revision. Cancellation is terminal and preserves prior receipts.

## Output contract

Exactly one JSON object is written to stdout. No stdin, TTY or browser is needed. Exit 0 means the command returned a version 1 result, including paused outcomes. Only `state === "completed"` indicates a completed simulation. Exit 1 returns `{"version":1,"error":{"code":"..."}}`. The client never automatically retries.

| Code                                            | Operator action                                                                                                                               |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| USAGE, PLAN_FILE, INVALID_PLAN, INVALID_INPUT   | Check `--help`, regular file size (512 KiB maximum), schema and arguments. The Worker accepts at most 128 KiB for the entire compact request. |
| CONFIG, UNAUTHORIZED, NOT_FOUND                 | Verify endpoint, credentials and exact tenant, owner and run ID.                                                                              |
| STALE_REVISION, RUN_BUSY, RATE_LIMITED, STOPPED | Wait for capacity or policy to permit retry, then refresh status before writing.                                                              |
| RUN_CONFLICT, TERMINAL                          | Inspect the existing run. Never overwrite it.                                                                                                 |
| TRANSPORT, PROTOCOL, REMOTE_ERROR, INTERNAL     | Treat the result as unknown. Inspect status with the same ID and verify the host before retrying.                                             |

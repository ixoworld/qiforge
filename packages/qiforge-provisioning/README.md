# @ixo/qiforge-provisioning

QiForge Studio's portable version 1 contract for Pandora (`pandora-8`). A CLI and an MCP tool can preview the same plan in a Worker or Node.js 22+ with Web Crypto. Offline previews require no signing material, wallet, file system or network.

## Preview a plan

```ts
import {
  PlanSchema,
  planDigest,
  previewCliPlan,
  previewMcpPlan,
} from '@ixo/qiforge-provisioning';
import fixture from '@ixo/qiforge-provisioning/fixtures/cold-chain.json' with { type: 'json' };
import request from '@ixo/qiforge-provisioning/fixtures/cold-chain.mcp.json' with { type: 'json' };

const plan = PlanSchema.parse(fixture);
const digest = await planDigest(plan);
const cli = await previewCliPlan(JSON.stringify(fixture));
const mcp = await previewMcpPlan(request.arguments);
if (cli.planDigest !== digest || mcp.planDigest !== digest) {
  throw new Error('Plan disagreement');
}
```

The Cold Chain fixtures share the free pilot offer and use synthetic accounts, resource names, document hashes and bundle hashes. Never fund or deploy the examples. The pinned digest is `sha256:85cf1998a4a42a9c0d7c61c6014103035b62d26b038a7acb9e2d46a4b0dfcf03`. The MCP fixture reverses top-level keys to exercise ordering. Both functions are pure preview adapters. The headless command runner and hosted tools are separate deliverables.

## Wire contract

Import each named TypeScript type and its runtime validator (for example, `Plan` and `PlanSchema`). The package also exports JSON Schema Draft 2020-12 at `@ixo/qiforge-provisioning/schemas/<name>.v1.json`.

| Type             | JSON schema name  | Meaning                                                                                                                            |
| ---------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Plan             | plan              | Immutable intended effects, service terms, resource names, account, private document digests, secret references and release hashes |
| Action           | action            | One funding, registration, Matrix, service, domain or Workers operation, with a fee ceiling                                        |
| AuthorityRequest | authority-request | Consent request bound to a plan digest, run, owner, agent, audience, chain, allowed actions, cumulative budget, expiry and nonce   |
| Run              | run               | Current state and journal revision with ordered receipt digests                                                                    |
| Receipt          | receipt           | Single effect's attributable payload, prior receipt reference, costs and evidence                                                  |
| Outcome          | outcome           | Independent evaluation payload with rule version digest and evidence references                                                    |

Every object is closed. The generated JSON Schemas check wire structure. The SDK is authoritative for runtime refinements including Bech32 checksums, unique IDs, valid funding target, matching private domain action, aggregate safe integers and credential screening. Validate every received object before use. Structural validity alone cannot establish external account ownership, chain state or permissions.

- Amounts are non-negative safe integers. Service prices use whole PAY. Funding and fees use uixo. Timestamps are Unix seconds.
- Partial plans deliberately describe selected operations against resources that may already exist. A publisher must prove dependencies before execution, including exact existing identities, verified document CIDs, custody, destination, signed artifacts and approval. A plan with no private context omits both the domain and its action.
- The plan assumes a public Oracle account address has been prepared by trusted custody before consent. Bind a newly issued entity DID to its verified receipt before later writes. Require fresh review if approved scope cannot express the resulting identifier.
- Secret slots accept only opaque `secret://namespace/alias` references. Keep credentials out of all values. The SDK rejects unknown fields and screens public copy for common token markers and sequences of twelve English mnemonic words. These conservative checks may flag benign text and cannot detect arbitrary credentials or disguised values. Never forward raw input, validation issues or secret resolutions into logs or MCP output.
- Receipt digests, grant requests and outcome payloads are not signatures. Production implementations must authenticate issuers, verify the underlying evidence and protect signed envelopes separately. `createAuthorityProbe` is an in-memory simulation with injected verification and clock. Its decisions confer no authority. Never use it to dispatch an effect.

## Digest and migration policy

Canonicalisation accepts decoded JSON with safe integer numbers, ordinary records and dense arrays. It rejects sparse arrays, accessors, lone surrogates and non-JSON data. Supply unique member names in source JSON. Like JSON.parse, the CLI preview processes the final value for a repeated member. Always show the validated snapshot to the owner. Sort keys recursively by UTF-16 code units, retain array order and Unicode code points, and use compact ECMAScript JSON encoding. Hash the UTF-8 bytes with SHA-256 and prefix the lowercase hexadecimal digest with `sha256:`. Changing any material value requires a new digest and approval.

Reject unknown versions. Keep previous schemas and fixtures readable for audit. Introduce incompatible fields, altered canonicalisation, new networks or approval semantics under a new wire version with separate fixtures, migration notes and explicit owner review. A migration must create a distinct plan, show its diff and obtain new consent. Never reinterpret historical approvals, mutate signed records or silently upgrade a pending run.

## Run a reviewed plan

Use `createStudioRun` on a trusted server. See the repository’s `test/studio.test.ts` for a synthetic example.

1. Prepare verified public material and inject [provider ports](./EFFECTS.md), a [persistent journal](./JOURNAL.md), [browser consent](./CONSENT.md) and an independent authority check.
2. Call `start()` once, then `handoff()`. Deliver the private handoff to the owner. Serve the consent handler from the registered Studio origin. Expose only the redacted `status()` to the agent.
3. Use `load()` to recover the latest snapshot. Call `advance(revision)` for one step at a time. Require fresh consent after expiry or cancellation. Reconcile ambiguous outcomes before retrying. Never treat approval as a signature or grant.

The fixtures use synthetic IDs and simulated providers. Live use requires verified resource reservations, trusted session and grant checks, receipt keys, provider implementations and a registered HTTPS callback. The sample browser fixture denies all writes.

## Development

From this package run `pnpm typecheck`, `pnpm test` and `pnpm build`. The build checks the committed schema exports for drift. After a reviewed contract change, use `pnpm schemas` and inspect the generated diff. Use `pnpm pack` to exercise the public entry points locally.

## Run Studio locally

From this package in the QiForge checkout, run `pnpm build`, then `pnpm check:worker` for a CLI and MCP recovery test or `pnpm preview:review` for an interactive Cold Chain simulation. Open the printed loopback URL and stop the preview with Ctrl+C. Each launch creates a fresh temporary run with synthetic data.

The [CLI migration guide](./CLI.md) explains non-interactive operation. The repository's `packages/qiforge-provisioning/host` directory contains the Cloudflare Worker and MCP App. Each of the six fixture actions produces one simulated receipt. The [authority enforcement layer](./ENFORCEMENT.md) tests the underlying 20 provider operations separately. Simulated receipts cannot authorize those operations.

### Three-decision preview

Run `pnpm preview:scoped` for a separate local owner review covering all 20 Cold Chain operations. Run `pnpm check:scoped` for automated verification. See [scope and provider requirements](./ENFORCEMENT.md#three-decisions-for-a-registration-run). The CLI and MCP plan estimate includes a conditional scoped maximum alongside the current individual approval count.

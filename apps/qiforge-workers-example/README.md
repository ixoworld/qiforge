# qiforge-workers-example

The reference QiForge oracle on Cloudflare Workers (`@ixo/oracle-runtime-workers`) and the home of every local and devnet test drill. Copy it to start a new oracle.

## Files

| Path                                                     | What it is                                                                                                                                                                                                                                                         |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/index.ts`                                           | The oracle: `createOracleWorker({ config, plugins, routes })` with `BUNDLED_WORKERS_PLUGINS` (`IxoTransactionPlugin` included) plus the opt-in `WeatherPlugin`, `SkillsPlugin` and `FlowsPlugin`, and `DrillPlugin`. Exports `UserOracleDO` and `MatrixGatewayDO`. |
| `src/config.ts`                                          | `OracleConfig`: name, org, description, prompt.                                                                                                                                                                                                                    |
| `src/gateway.ts`                                         | The Matrix gateway as its own Worker script (`createGatewayWorker` from `@ixo/oracle-runtime-workers/gateway`), for the two-script layout.                                                                                                                         |
| `src/drill-plugin.ts`                                    | Deliberately slow and large tools for the durable-run and context-budget drills; registered only with `DRILL_TOOLS=true`.                                                                                                                                          |
| `wrangler.jsonc`                                         | Single script for local development against the ixo testing harness.                                                                                                                                                                                               |
| `wrangler.devnet.jsonc`, `wrangler.gateway.devnet.jsonc` | The two-script devnet layout (oracle script + gateway script).                                                                                                                                                                                                     |
| `.dev.vars.example`                                      | The secrets and local overrides `wrangler dev` reads from `.dev.vars`.                                                                                                                                                                                             |
| `test/`                                                  | Harness e2e drills (`lib/oracle.ts` boots `wrangler dev`, `lib/harness.ts` talks to the harness), the devnet feature matrix (`devnet-features.ts`) and load tests.                                                                                                 |

## Scripts

```bash
pnpm dev                     # wrangler dev (wrangler.jsonc)
pnpm deploy                  # wrangler deploy (wrangler.jsonc)
pnpm deploy:devnet           # gateway script, then oracle script
pnpm deploy:devnet:gateway   # gateway script only
pnpm deploy:devnet:oracle    # oracle script only
pnpm typecheck
pnpm cf-typegen              # wrangler types

# Against the local ixo testing harness and a real LLM. Every suite but channels
# boots wrangler dev itself. STEP_FILTER='^regex' runs a subset of the steps of
# test:e2e:durable, :context, :threads, :group, :transcript, :feedback and :pod.
pnpm test:e2e                # auth, streaming, tools, owner copy, E2EE Matrix, resets, tasks
pnpm test:e2e:durable        # durable runs
pnpm test:e2e:context        # context budgets
pnpm test:e2e:threads        # Matrix threads as sessions
pnpm test:e2e:group          # Matrix group rooms
pnpm test:e2e:transcript     # transcript paging
pnpm test:e2e:vfs            # the owner copy in the VFS
pnpm test:e2e:legacy-large   # import of a large Node-era Matrix copy
pnpm test:e2e:tier           # R2 page tier
pnpm test:e2e:mcp            # the MCP plugin path (memory)
pnpm test:e2e:feedback       # anonymous response feedback
pnpm test:e2e:pod            # POD Creator
pnpm test:stress             # concurrent users
pnpm test:e2e:channels --help  # IXO Channels acceptance against a live gateway
pnpm exec tsx test/e2e-migration.ts  # Node → Workers owner-copy migration (also boots the Node oracle)
```

The channels acceptance run needs a deployed gateway, an approved test number and operator checkpoints; see [`docs/testing/channels-acceptance.md`](../../docs/testing/channels-acceptance.md).

## Read next

- [`packages/oracle-runtime-workers/README.md`](../../packages/oracle-runtime-workers/README.md) — the runtime, the deploy steps and the routes.
- [`configuration.md`](../../packages/oracle-runtime-workers/docs/configuration.md) — every variable, binding and migration.
- [`testing.md`](../../packages/oracle-runtime-workers/docs/testing.md) — what each suite proves.
- [`operations.md`](../../packages/oracle-runtime-workers/docs/operations.md) — the runbook.

To connect this oracle to a separate MCP Skills provider, see [Using external MCP skills](../../packages/oracle-runtime-workers/docs/external-mcp-skills.md).

## Try the Weather skill over MCP

Start the example with `pnpm dev` and its local `.dev.vars`. For this public
forecast demo, the required Matrix password and OpenRouter key can be any
non-empty placeholders. Weather uses Open-Meteo and needs no user session.

From another terminal, add the local Worker to an interactive Claude Code
session with MCP Skills enabled (Claude Code 2.1.331 or later):

```sh
claude mcp add --scope local --transport http weather http://127.0.0.1:8787/mcp
claude
```

Run `/weather:weather-brief Give me a two-day forecast for Cape Town`. The skill
reads `references/forecast-format.md` and calls `get_weather_forecast`.
A tools-only client can call the same public forecast operation directly.

The example passes the bundled files to `WeatherPlugin` and explicitly selects
the skill and tool with `publishPublicMcp`. The publication accepts the local
origins in `src/index.ts`. Add your deployment's HTTPS origin when serving it
elsewhere. Existing oracles opt in through `createOracleWorker({ publicMcp })`.
Every `/mcp` request spends one unit of the `RATE_LIMIT` binding per client IP
(`<ORACLE_DID>|mcp|<ip>`, `429` over the limit; no binding means no limit). A
bad selection fails at module load, so the deploy itself fails; only a tool the
plugin does not offer is found when the env's runtime core is built.
Plugin authors supply original files under `skills` and implement
`getPublicMcpTools` for stateless reads safe to expose to anonymous callers.
User-specific and delegated handlers run through the regular oracle. A standalone
Worker can import `createPublicMcpHandler` from `@ixo/oracle-runtime-workers/mcp`.

## Read an owner's task card over MCP

An oracle can opt in to `get_task_card` with `createOracleWorker({ taskCardMcp: publishTaskCardMcp({ origins }) })`. Enable the native task-card API with `ACTION_INTERACTIONS_ENABLED=true` and include the Worker's exact origin in `origins`.

Connect a Streamable HTTP MCP client to `/action-interactions/mcp`. Send `Authorization: Bearer <invocation>` and `X-Auth-Type: ucan` on each request. Use the owner's short-lived, signed `ixo:oracle` invocation addressed to this oracle. If the client also supplies `X-UCAN-Delegation`, it must be current and belong to that owner. Refresh credentials before they expire.

Call `get_task_card` with an existing oracle conversation’s `sessionId` and a scheduled `taskId`. The result is the same JSON task card returned by `GET /action-interactions/tasks/<taskId>?sessionId=<sessionId>`. Both reads share the owner’s rate limit, Durable Object and session check. Restricted tasks omit their source instructions and result text. Task approval and execution continue through their native flows.

Each HTTP request counts once against the owner's `card-read` limit; JSON-RPC batches are allowed and also count once. A read that fails inside the oracle comes back as a tool error with a fixed message, its code (with `retryable` for owner-copy failures) and a `requestId` that finds the logged detail; the MCP SDK's own refusals are logged too. Without `ACTION_INTERACTIONS_ENABLED=true` the Worker logs a warning and the endpoint answers 404. See [action interactions](../../packages/oracle-runtime-workers/docs/action-interactions.md#owner-task-cards-over-mcp).

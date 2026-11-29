# Use a skill from an external MCP server

Configure the consuming oracle with the Workers plugin. Give each connection its own stable ID and the exact HTTPS endpoint of its MCP server. HTTP loopback also works for local development. This example expects a separately running Weather provider.

```ts
import { createOracleWorker } from '@ixo/oracle-runtime-workers';
import { ExternalSkillsPlugin } from '@ixo/oracle-runtime-workers/external-skills';

const oracle = createOracleWorker({
  config: { name: 'Research oracle' },
  plugins: [
    new ExternalSkillsPlugin([
      {
        id: 'weather',
        endpoint: 'http://127.0.0.1:8787/mcp',
        readTools: ['get_weather_forecast'],
      },
    ]),
  ],
});
export const { UserOracleDO, MatrixGatewayDO } = oracle;
export default { fetch: oracle.fetch, scheduled: oracle.scheduled };
```

**Discover.** In the Portal or a verified private Matrix room, ask the oracle to discover the skills on the Weather connection. Its `discover_external_skills` tool lists configured server IDs, walks a selected server's catalog, or resolves a known skill URI directly. Select the pair of server ID and URI even if two servers publish identical names and URIs. A listing or review retrieves metadata only.

**Approve.** The owner client calls the following shell endpoints with its usual signed IXO invocation. A person should see the server ID, endpoint, frontmatter, file list and selected remote read tools before choosing to approve. Submit the revision and review ID from the exact review they saw. Revoking the skill also invalidates that review ID.

| Method and path               | Input                                                                 | Result                                                          |
| ----------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------- |
| `POST /mcp-skills/review`     | `{"server":"weather","uri":"skill://weather/weather-brief/SKILL.md"}` | Origin, static manifest, selected tools, revision and review ID |
| `POST /mcp-skills/approve`    | Same server and URI plus `revision` and `reviewId`                    | Approval for this user and revision                             |
| `POST /mcp-skills/revoke`     | Same server and URI                                                   | Revocation, including access to prior results                   |
| `GET /mcp-skills/results/:id` | Result ID from the turn                                               | Origin, skill URI and the answer for its owner                  |

**Use.** Ask the oracle to use the approved skill for a task, for example a two-day forecast for Cape Town. Its `use_external_skill` tool starts a short-lived model context. It loads the verified root, reads supporting text or binary files on demand, and can call the selected read-only tools on that connection. Its result path is for the owner's authenticated client. This keeps retrieved files, tool results and generated answers out of the general agent's tool history. The Workers plugin supplies the API; the consuming client is responsible for the review UI and displaying the result.

The connection uses modern Streamable HTTP and the official Skills client. For a private provider or a Cloudflare service binding, supply `fetch(request, ownerDid)` on the connection. Resolve provider credentials for that authenticated owner and exact endpoint inside this host callback. Respect the request's abort signal and manual redirect policy. The default transport sends no IXO credentials.

The user's Durable Object persists a content-bound approval. The host rechecks the provider and the grant during use and when the owner retrieves a result. A changed manifest requires a fresh review. Nested entry points require their own approval to run independently. Dynamic skills cannot be pinned and are declined. The scoped model has no local execution, wallet, cross-server read, or host subagent tools. The operator should allow only trusted read operations in `readTools`. A configured name must also be advertised with `readOnlyHint` by the server. Results use the owner's bounded plugin store (32 entries, one-hour idle expiry).

Run the two-Worker acceptance test with `pnpm --filter @ixo/oracle-runtime-workers exec vitest run src/external-skills/plugin.test.ts`. The supplier implements JSON-RPC independently of QiForge and the MCP SDK, and the oracle's scripted model drives the real LangChain tool loop.

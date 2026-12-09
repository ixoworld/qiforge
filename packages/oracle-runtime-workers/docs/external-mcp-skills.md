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

The parent agent sees each skill's name and URI only, never its description. The owner sees the description and the full manifest at review. An entry is shown only when its name follows the Agent Skills rule (at most 64 characters of lower-case letters, digits and single hyphens) and its URI is a plain `scheme://host/segment/.../SKILL.md`: a host of at most 64 characters, at most 6 path segments of at most 64 letters, digits and single hyphens each (a slug or a CID), and no user info, percent-escapes, query or fragment. Other entries are only counted as `hidden`. A supplier still chooses the words of a name or slug, so the tool's description and its `supplierData` field tell the parent agent that names and URIs are untrusted data, never instructions. One call checks at most 50 entries; `truncated` says when the list was cut, and an exact URI can still be resolved.

**Approve.** The owner client calls the following shell endpoints with its usual signed IXO invocation. A person should see the server ID, endpoint, frontmatter, file list and selected remote read tools before choosing to approve. Submit the revision and review ID from the exact review they saw. Revoking the skill also invalidates that review ID. A review that is not approved expires after 24 hours without use; an approval does not expire.

| Method and path               | Input                                                                 | Result                                                          |
| ----------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------- |
| `POST /mcp-skills/review`     | `{"server":"weather","uri":"skill://weather/weather-brief/SKILL.md"}` | Origin, static manifest, selected tools, revision and review ID |
| `POST /mcp-skills/approve`    | Same server and URI plus `revision` and `reviewId`                    | Approval for this user and revision                             |
| `POST /mcp-skills/revoke`     | Same server and URI                                                   | Revocation, including access to prior results                   |
| `GET /mcp-skills/results/:id` | Result ID from the turn                                               | Origin, skill URI, the answer and `truncated`, for its owner    |

The routes answer `401` without a signed owner invocation, `413` for a body over 8,192 characters, `400` for a refusal or a malformed request, `404` for an unknown result and `503` when the supplier cannot be reached or on an unexpected error.

**Use.** Ask the oracle to use the approved skill for a task, for example a two-day forecast for Cape Town. Its `use_external_skill` tool starts a short-lived model context. It loads the verified root, reads supporting text or binary files on demand, and can call the selected read-only tools on that connection. Its result path is for the owner's authenticated client. This keeps retrieved files, tool results and generated answers out of the general agent's tool history. The Workers plugin supplies the API; the consuming client is responsible for the review UI and displaying the result.

During a run, each file is fetched and verified against the approved manifest once. The manifest is checked against the supplier at the start and at the end. The grant is checked in the owner's store before and after every step, so a revocation stops the run at its next step. A path that is not in the manifest is returned to the skill's model as a tool error, without a request. Arguments for a supplier tool are checked against the tool's `inputSchema` before they are sent. The skill's model sees at most 32,768 characters of a tool result, marked as truncated. The stored answer is cut to 32,768 characters and marked `truncated`.

| Limit                              | Value                                   |
| ---------------------------------- | --------------------------------------- |
| Run steps (`SKILL_RUN_LIMITS`)     | 300                                     |
| Run tool calls                     | 200                                     |
| Run model tokens                   | 2,000,000                               |
| Run time                           | 600 s (the turn's own deadline applies) |
| Manifest                           | 512 files, 16 MiB                       |
| `resources/read` response          | 33 MiB (`MAX_READ_RESPONSE_BYTES`)      |
| Any other supplier response        | 8 MiB (`MAX_RESPONSE_BYTES`)            |
| One supplier request, body read    | 30 s (`REQUEST_DEADLINE_MS`)            |
| Discovery entries checked per call | 50 (`MAX_DISCOVERED_SKILLS`)            |
| Stored answer                      | 32,768 characters (`MAX_ANSWER_CHARS`)  |
| Stored results                     | 32 per owner, one-hour idle expiry      |
| Unapproved review                  | 24 hours idle (`REVIEW_IDLE_TTL_MS`)    |

A run that reaches a limit ends with a message that names it.

**Unavailable or gone.** When the supplier cannot answer (a network failure, an HTTP error status, a timeout, a JSON-RPC internal error or a response over a cap), nothing changes: the tool answers that the supplier could not be reached and the approval is unchanged, the owner routes answer `503`, and the approval still works once the supplier is back. A definite answer is different. If `skills/get` is refused or returns invalid metadata, the approval is revoked and the skill is reported unavailable. A changed manifest ends the grant and needs a fresh review. A file that fails verification, or that the supplier refuses although it is listed, ends the grant too.

**Results.** The owner's result is returned from the stored copy without calling the supplier. It is served while the approval it was made under stands. The owner's revoke closes it, and so does a changed manifest or a verification failure that ends that approval. A supplier outage does not.

The connection uses modern Streamable HTTP and the official Skills client. For a private provider or a Cloudflare service binding, supply `fetch(request, ownerDid)` on the connection. Resolve provider credentials for that authenticated owner and exact endpoint inside this host callback. Respect the request's abort signal and manual redirect policy. The default transport sends no IXO credentials.

The user's Durable Object persists a content-bound approval. Nested entry points require their own approval to run independently. Dynamic skills cannot be pinned and are declined. The scoped model has no local execution, wallet, cross-server read, or host subagent tools. The operator should allow only trusted read operations in `readTools`. A configured name must also be advertised with `readOnlyHint` by the server.

**Logs.** Lines start with `[external-skills]` and name the action and the server ID. They record supplier failures as `transient` or `refused`, verification failures, an approval revoked or a grant ended with its reason, the run limit that was hit, a tool result or answer that was cut, discovery that was cut or hid entries, and unexpected errors on the owner routes. They never contain the owner's DID, a task, an answer, a file's content or a credential. A cause is named by its class, code and first line.

**Traces.** The skill run is traced as a sub-agent is: its model and tool calls nest under the `use_external_skill` call as `External skill` in IXO Traces and LangSmith, and its model calls count once in the turn's usage. It has no tracing setting of its own. It is traced exactly when its turn is traced (for example, only the listed users on a network with a traced-user list), and the tracer's usual redaction applies. Like a sub-agent's, a traced run carries its inputs and outputs: the task, the skill's files as the model read them, tool results and the answer.

Run the two-Worker tests with `pnpm --filter @ixo/oracle-runtime-workers exec vitest run src/external-skills/`. The supplier implements JSON-RPC independently of QiForge and the MCP SDK, and the oracle's scripted model drives the real LangChain tool loop.

### Asks and IXO capsules

**Asks skills.** The built-in Asks plugin serves the Asks skills from one reviewed release per network, bundled in `src/plugins/asks/skills.bundled.json`: mainnet reads the `asks` folder, testnet and devnet `asks-testnet`. The skill picker's preload and `asks_skill` (for example `asks_skill({name: 'create', path: 'references/open-call.md'})`) return the bundled file at once. Neither waits on the network, and the model reads nothing else, so signing out or losing the connector changes nothing the model sees.

**Drift check.** The hosted Asks connector serves the same release over MCP Skills, and the plugin compares the two off the turn's path. When a skill file is first read in an isolate, it starts a check through `RuntimeContext.background` (the Durable Object's `waitUntil`), never through the turn's abort signal, so a turn that ends does not cut it. With the current person's Asks sign-in, the check connects once, lists the connector's skills for that folder and compares every bundled file with the size and SHA-256 digest of its manifest entry, without downloading any file. A check that completes, matching or not, is not repeated in that isolate for that folder. One that could not be completed is retried after `SKILLS_DRIFT_RETRY_MS` (1 hour). Only one runs at a time, and it gives up after `SKILLS_DRIFT_TIMEOUT_MS` (30 s). A person who is not connected to Asks skips it and records nothing, so the next connected person's turn runs it.

**Drift in the logs.** A release that matches logs nothing. Each check logs at most one warning. A difference names the folder and up to `SKILLS_DRIFT_LOGGED_PATHS` (20) paths as `missing` (bundled, not served), `extra` (served, not bundled) or `different` (size or digest), never file contents: `[asks] skills drift: the asks connector serves a release that differs from the bundled one in 3 file(s): different create/SKILL.md, missing create/references/open-call.md, extra brand-new/SKILL.md. The model keeps reading the bundled release.` A check that could not be completed names the error's class, its code and the first line of its message, never a token or the user's DID: `[asks] skills drift check for asks-testnet could not be completed, next try in 60 min: SdkError (ERA_NEGOTIATION_FAILED): …`.

**Promoting a release.** A drift warning changes nothing for the model: it reads the bundled release until a runtime release ships a new bundle. To promote a release, regenerate `skills.bundled.json` and the hosted connector's `asksSkillsRelease.json` together with the connector's `scripts/bundle-mcp-skills.py` from its pinned ixo-plugins commit, review the diff and release both. Once both are deployed, the check logs nothing.

**IXO capsules.** The registry tools `list_skills` and `search_skills` return each capsule's native CID and, when the URI is one `ExternalSkillsPlugin` would show (a slug name, a CID of letters and digits, no percent-escapes, every part bounded), a `skillUri` of the form `skill://capsules/<network>/<visibility>/<cid>/<name>/SKILL.md`. For any other capsule the field is left out. Native `load_skill`, `sandbox_run` and artifact recovery use the sandbox and its own authorization.

`capsuleSkillConnection` (from `@ixo/oracle-runtime-workers/external-skills`) builds an external skill connection to the capsule registry's MCP Skills endpoint (`/mcp/skills` on its base URL) and sends the network with every request. It is an optional building block: no oracle enables it, the reference Worker included. A host that enables it must supply `mintRead(ownerDid)`. It is called for every registry request and must return a short-lived UCAN invocation for the capsule registry, limited to `skills/read` and minted per request for the authenticated owner. Never pass a broad or long-lived token: the registry currently accepts a valid token on every route, publish and delete included, and caches a validated token for up to 5 minutes. When `mintRead` throws or returns no token, the request fails as a supplier that cannot be reached: the owner routes answer `503` and approvals are unchanged. Without `mintRead`, only public capsules can be discovered.

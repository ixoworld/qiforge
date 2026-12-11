/**
 * Reference QiForge oracle on Cloudflare Workers.
 *
 * Everything an oracle needs is `createOracleWorker({ config, plugins })`:
 * the Hono shell (same HTTP/SSE protocol as the Node runtime), one Durable
 * Object per user holding their SQLite working copy + the agent turn, and one
 * Durable Object per oracle holding the Matrix bot (E2EE, sync loop).
 */
import {
  createOracleWorker,
  WeatherPlugin,
  SkillsPlugin,
  FlowsPlugin,
  OraclePaymentsPlugin,
  BUNDLED_WORKERS_PLUGINS,
} from '@ixo/oracle-runtime-workers';
import {
  publishPublicMcp,
  publishTaskCardMcp,
} from '@ixo/oracle-runtime-workers/mcp';
import { weatherSkills } from '@ixo/oracle-runtime-workers/weather-skills';
import { config } from './config';
import { DrillPlugin } from './drill-plugin';

const oracle = createOracleWorker({
  config,
  // The bundled Workers plugins (memory/sandbox/firecrawl/domain-indexer/
  // composio/vfs/tasks/editor/ixo-transaction/pod-creator…) each self-gate
  // on their env keys; those without config quietly exclude themselves.
  // IxoTransactionPlugin (Portal wallet signing) is among them: no mainnet
  // signing unless IXO_TRANSACTION_ALLOW_MAINNET=true. Weather + Skills are
  // the demo extras; FlowsPlugin is opt-in by design, so the example
  // constructs it explicitly. DrillPlugin only exists with DRILL_TOOLS=true
  // (the durable-run tests).
  plugins: [
    new WeatherPlugin(weatherSkills),
    new SkillsPlugin(),
    new FlowsPlugin(),
    // Sells AGENT_CARD_JSON's services over chat; inert without it.
    new OraclePaymentsPlugin(),
    new DrillPlugin(),
    ...BUNDLED_WORKERS_PLUGINS,
  ],
  // Local dev and the devnet deployment (wrangler.devnet.jsonc).
  taskCardMcp: publishTaskCardMcp({
    origins: [
      'http://localhost:8787',
      'http://127.0.0.1:8787',
      'https://mike-devnet-oracle.ixo-api.workers.dev',
    ],
  }),
  publicMcp: publishPublicMcp({
    origins: ['http://localhost:8787', 'http://127.0.0.1:8787'],
    plugins: {
      weather: { skills: ['weather-brief'], tools: ['get_weather_forecast'] },
    },
  }),
  routes: [
    {
      method: 'GET',
      path: '/version',
      handler: () =>
        Response.json({
          name: 'QiForge Workers Example Oracle',
          description: 'Reference oracle on Cloudflare Workers',
        }),
    },
  ],
  authExcludedRoutes: [{ path: 'version', method: 'GET' }],
});

// Durable Object classes must be exported by name from the Worker entry —
// wrangler.jsonc binds `USER_ORACLE` / `MATRIX_GATEWAY` to them. In the
// split layout (wrangler.devnet.jsonc + wrangler.gateway.devnet.jsonc) the
// gateway class is served by `src/gateway.ts` instead and the export here is
// simply unbound.
export const { UserOracleDO, MatrixGatewayDO } = oracle;
export { SequenceManagerDO } from '@ixo/oracle-runtime-workers';

export default {
  fetch: oracle.fetch,
  scheduled: oracle.scheduled,
};

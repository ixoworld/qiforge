// Local QA only. A new key and two synthetic principals per invocation.
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import plan from '../fixtures/cold-chain.json' with { type: 'json' };
export { plan };
export async function runtime() {
  const worker = await build({
    entryPoints: [
      fileURLToPath(new URL('../host/worker.mjs', import.meta.url)),
    ],
    platform: 'browser',
    target: 'es2022',
    conditions: ['workerd', 'worker'],
    format: 'esm',
    bundle: true,
    write: false,
  });
  const keys = await globalThis.crypto.subtle.generateKey('Ed25519', true, [
    'sign',
    'verify',
  ]);
  const privateKey = await globalThis.crypto.subtle.exportKey(
    'jwk',
    keys.privateKey,
  );
  const tokens = [0, 1].map(() => randomBytes(32).toString('hex'));
  const root = await mkdtemp(join(tmpdir(), 'studio-simulation-'));
  let mf,
    url,
    outbound = 0;
  const clients = new Set();
  async function stop() {
    await Promise.allSettled([...clients].map((client) => client.close()));
    clients.clear();
    await mf?.dispose();
    mf = undefined;
  }
  async function restart({ simulate = true, stopped = false } = {}) {
    await stop();
    const credentials = tokens.map((token, i) => ({
      tenant: 'demo-' + i,
      agentDid: 'did:web:agent.example.test',
      ownerDid: plan.ownerDid,
      tokenHash: 'sha256:' + createHash('sha256').update(token).digest('hex'),
      simulate,
    }));
    mf = new Miniflare(
      convertV4MiniflareOptions({
        host: '127.0.0.1',
        resourcePersistencePath: root,
        workers: [
          {
            name: 'studio-simulation',
            modules: [
              {
                type: 'ESModule',
                path: 'worker.js',
                contents: worker.outputFiles[0].text,
              },
            ],
            compatibilityDate: '2026-07-15',
            durableObjects: {
              RUNS: { className: 'StudioRuns', useSQLite: true },
            },
            bindings: {
              STUDIO_CREDENTIALS: JSON.stringify(credentials),
              STUDIO_SIGNING_KEY: JSON.stringify(privateKey),
              STUDIO_STOP: String(stopped),
              RPM_LIMIT: '500',
            },
            outboundService() {
              outbound++;
              throw Error('External provider disabled');
            },
          },
        ],
      }),
    );
    url = new URL('/mcp', await mf.ready);
  }
  async function connect(i = 0) {
    const client = new Client({
      name: 'studio-local-review',
      version: '1.0.0',
    });
    clients.add(client);
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { authorization: 'Bearer ' + tokens[i] } },
      }),
    );
    return client;
  }
  async function close() {
    try {
      await stop();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
  try {
    await restart();
  } catch (err) {
    await close();
    throw err;
  }
  return {
    connect,
    restart,
    close,
    publicKey: keys.publicKey,
    get outbound() {
      return outbound;
    },
    cliEnv: () => ({
      QIFORGE_STUDIO_URL: url.href,
      QIFORGE_STUDIO_TOKEN: tokens[0],
    }),
  };
}

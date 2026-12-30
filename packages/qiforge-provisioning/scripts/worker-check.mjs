import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { runtime, plan } from './local-runtime.mjs';
import { verifyJournalTrace } from '../dist/index.js';
const host = await runtime();
const runId = 'cli-recovery';
async function cli(...args) {
  const p = spawn(process.execPath, ['bin/qiforge-studio.mjs', ...args], {
    cwd: fileURLToPath(new globalThis.URL('../', import.meta.url)),
    env: host.cliEnv(),
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let output = '';
  p.stdout.setEncoding('utf8').on('data', (v) => (output += v));
  const [code] = await once(p, 'close');
  assert.equal(code, 0, output);
  return JSON.parse(output);
}
const call = async (client, name, args = { runId }) =>
  (await client.callTool({ name: 'oracle_' + name, arguments: args }))
    .structuredContent;
try {
  const local = await cli('plan', '--file', 'fixtures/cold-chain.json');
  const original = await cli(
    'apply',
    '--file',
    'fixtures/cold-chain.json',
    '--run-id',
    runId,
  );
  const first = await host.connect();
  const { tools } = await first.listTools();
  const uri = tools.find((t) => t.name === 'oracle_status')._meta.ui
    .resourceUri;
  const resources = await first.listResources();
  assert.equal(resources.resources[0].uri, uri);
  const app = await first.readResource({ uri });
  assert.equal(app.contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.match(app.contents[0].text, /ui\/initialize/);
  assert.ok(!app.contents[0].text.includes('secret://'));
  await assert.rejects(
    first.readResource({ uri: 'ui://qiforge-studio/other' }),
  );
  assert.equal(
    (await call(first, 'plan', { plan })).planDigest,
    local.planDigest,
  );
  assert.equal((await call(first, 'status')).revision, original.revision);
  const hidden = await call(await host.connect(1), 'status');
  assert.equal(hidden.error.code, 'NOT_FOUND');
  // Discard the successful response and reconstruct the Worker from SQLite.
  await call(first, 'resume', { runId, revision: original.revision });
  await host.restart({ simulate: false });
  const locked = await host.connect();
  const recovered = await call(locked, 'manifest');
  assert.ok(recovered.trace, JSON.stringify(recovered.error));
  assert.equal(recovered.trace.receipts.length, 1);
  const receipt = recovered.trace.receipts[0];
  await verifyJournalTrace(
    recovered.trace,
    recovered.checkpoint,
    host.publicKey,
  );
  const blocked = await call(locked, 'resume', {
    runId,
    revision: recovered.revision,
  });
  assert.equal(blocked.state, 'awaiting-consent');
  assert.equal(blocked.receiptDigests.length, 1);
  await host.restart();
  const second = await host.connect();
  const status = await cli('status', '--run-id', runId);
  const race = await Promise.all(
    [1, 2].map(() =>
      call(second, 'resume', { runId, revision: status.revision }),
    ),
  );
  assert.equal(race.filter((r) => !r.error).length, 1);
  const final = await call(second, 'manifest');
  assert.deepEqual(final.trace.receipts[0], receipt);
  assert.equal(final.trace.receipts.length, 2);
  await verifyJournalTrace(final.trace, final.checkpoint, host.publicKey);
  assert.equal(host.outbound, 0);
  globalThis.console.log(
    'CLI + MCP recovery verified. Two tenants, two restarts, revoked authority, competing writers, two receipts, zero outbound calls.',
  );
} finally {
  await host.close();
}

const { crypto, fetch, process } = globalThis;
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { URL } from 'node:url';
const worker = await build({
  entryPoints: ['scripts/scoped-fixture.mjs'],
  platform: 'browser',
  target: 'es2022',
  conditions: ['workerd', 'worker'],
  format: 'esm',
  bundle: true,
  write: false,
});
const generate = async () =>
  JSON.stringify(
    await crypto.subtle.exportKey(
      'jwk',
      (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']))
        .privateKey,
    ),
  );
const probe = process.argv.includes('--probe');
const hosted = process.argv.includes('--pandora');
if (hosted && probe) throw Error('Select one receiving mode');
const owner = hosted
  ? await (
      await import('node:fs/promises')
    ).readFile(process.argv[process.argv.indexOf('--pandora') + 1], 'utf8')
  : await generate();
const remote = hosted
  ? 'https://qiforge-studio-scope-qa-82c1fd.ixo-api.workers.dev/batch'
  : undefined;
async function launch(unsupported = '', decline = false) {
  let outbound = 0;
  let receiver;
  if (probe) {
    const built = await build({
      entryPoints: ['testnet/receiver/worker.mjs'],
      platform: 'browser',
      target: 'es2022',
      format: 'esm',
      bundle: true,
      write: false,
    });
    receiver = new Miniflare(
      convertV4MiniflareOptions({
        host: '127.0.0.1',
        workers: [
          {
            name: 'receiver',
            modules: [
              {
                type: 'ESModule',
                path: 'receiver.js',
                contents: built.outputFiles[0].text,
              },
            ],
            compatibilityDate: '2026-07-15',
            durableObjects: { QA: { className: 'Receiver', useSQLite: true } },
            bindings: {
              TEST_KEY: JSON.parse(owner).x,
              UNTIL: String(Math.floor(Date.now() / 1000) + 600),
            },
            outboundService(req) {
              assert.equal(req.url, 'https://testnet.ixo.earth/rpc/status');
              return globalThis.Response.json({
                result: {
                  node_info: { network: 'pandora-8' },
                  sync_info: { catching_up: false, latest_block_height: '100' },
                },
              });
            },
          },
        ],
      }),
    );
  }

  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: '127.0.0.1',
      workers: [
        {
          name: 'studio-fixture',
          modules: [
            {
              type: 'ESModule',
              path: 'fixture.js',
              contents: worker.outputFiles[0].text,
            },
          ],
          compatibilityDate: '2026-07-15',
          durableObjects: { RUN: { className: 'Fixture', useSQLite: true } },
          bindings: {
            OWNER: owner,
            RECEIVER: probe || hosted ? 'yes' : '',
            JOURNAL: await generate(),
            UNSUPPORTED: unsupported,
            DEBUG: process.argv.includes('--check') ? 'yes' : '',
          },
          async outboundService(req) {
            if (
              (receiver || hosted) &&
              req.url === 'https://probe.invalid/batch' &&
              req.method === 'POST'
            ) {
              const body = await req.text();
              const post = (payload) =>
                fetch(remote || new URL('/batch', receiverUrl), {
                  method: 'POST',
                  redirect: 'error',
                  headers: { 'content-type': 'application/json' },
                  body: payload,
                });
              const receiverUrl = receiver ? await receiver.ready : undefined;
              const altered = JSON.parse(body);
              altered.grant.request.maxSpendUixo++;
              const invalid = await post(JSON.stringify(altered));
              assert.equal(invalid.status, 403);
              const result = await post(body);
              const report = await result.json();
              if (!result.ok) {
                process.stdout.write(
                  'Rejected ' +
                    result.status +
                    ' ' +
                    String(report.error) +
                    '\n',
                );
                throw Error('Receiver');
              }
              const replay = await post(body);
              assert.equal(replay.status, 409);
              process.stdout.write(
                JSON.stringify({
                  hosted,
                  height: report.height,
                  network: report.network,
                  count: report.verified.length,
                  altered: invalid.status,
                  replay: replay.status,
                }) + '\n',
              );
              return globalThis.Response.json(report);
            }

            outbound++;
            throw Error('No outbound access');
          },
        },
      ],
    }),
  );
  try {
    const url = await mf.ready;
    if (!process.argv.includes('--check')) {
      process.stdout.write(url.href + '\n');
      await Promise.race([once(process, 'SIGINT'), once(process, 'SIGTERM')]);
      return;
    }
    const state = async () => (await fetch(new URL('/state', url))).json();
    const send = (
      { phase, revision },
      decision = 'approve',
      origin = url.origin,
    ) =>
      fetch(new URL('/decision', url), {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ revision, phase, decision }),
      });
    let current = await state();
    if (unsupported) {
      assert.equal(current.phase, 'blocked');
      assert.equal(current.verified, 0);
      return;
    }
    for (const [phase, count] of [
      ['identity', 0],
      ['publish', 6],
      ['completed', 20],
    ]) {
      assert.equal(
        (await send(current, 'approve', 'https://wrong.example')).status,
        403,
      );
      if (decline && phase === 'completed') {
        const rejected = await (await send(current, 'decline')).json();
        assert.equal(rejected.phase, 'declined');
        assert.equal(rejected.verified, 6);
        assert.deepEqual(await state(), rejected);
        assert.equal((await send(current)).status, 409);
        return;
      }
      const replies = await Promise.all([send(current), send(current)]);
      assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
      const result = await replies.find((r) => r.ok).json();
      assert.equal(result.phase, phase);
      assert.equal(result.verified, count);
      assert.equal((await send(current)).status, 409);
      assert.deepEqual(await state(), result);
      current = result;
    }
    assert.equal((await send(current)).status, 409);
    assert.equal(current.revision, 3);
  } finally {
    await mf.dispose();
    await receiver?.dispose();
    assert.equal(outbound, 0);
  }
}
if (process.argv.includes('--check')) {
  await launch('vfs');
  await launch('', true);
  await launch();
  process.stdout.write(
    '3 decisions, 20 verified effects. Cross-origin, stale, terminal and unsupported provider requests blocked.\n',
  );
} else await launch(process.argv.includes('--unsupported') ? 'vfs' : '');

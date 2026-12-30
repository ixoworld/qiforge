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
async function launch(unsupported = '', decline = false) {
  let outbound = 0;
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
            OWNER: await generate(),
            JOURNAL: await generate(),
            UNSUPPORTED: unsupported,
            DEBUG: process.argv.includes('--check') ? 'yes' : '',
          },
          outboundService() {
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

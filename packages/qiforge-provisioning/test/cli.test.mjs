import { fork } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import { describeAuthority } from '../src/enforcement.ts';
import { previewCliPlan, previewMcpPlan } from '../src/index.ts';
import fixture from '../fixtures/cold-chain.json' with { type: 'json' };
import { makeHost } from './host-fixture.mjs';
const { Request, Response } = globalThis;
const entry = fileURLToPath(
  new URL('../bin/qiforge-studio.mjs', import.meta.url),
);
const file = fileURLToPath(
  new URL('../fixtures/cold-chain.json', import.meta.url),
);
const dir = mkdtempSync(join(tmpdir(), 'qiforge-cli-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const endpoint = 'https://studio.example.test/mcp';
const id = ['--run-id', 'cli-123'];
const input = ['--file', file];
const secret = 'do-not-echo-test-token';

// Keep a real CLI process and the Worker entry point on opposite sides of a
// deterministic transport. No proxy, listener, inherited env or stdin required.
const preload =
  'data:text/javascript,' +
  encodeURIComponent(`
  globalThis.fetch = async (url, init) => {
    if(init.redirect !== 'error') throw new Error('Unsafe redirect');
    return new Promise(resolve=>{
      process.once('message', ({body, status, headers})=>resolve(new Response(body,{status,headers})));
      process.send({url:url.href, method:init.method, headers:init.headers, body:init.body});
    })
  };
`);

function cli(args, host, override = {}) {
  return new Promise((resolve, reject) => {
    const child = fork(entry, args, {
      execArgv: ['--import', preload],
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      timeout: 8000,
      env: {
        ...(host && {
          QIFORGE_STUDIO_TOKEN: host.token,
          QIFORGE_STUDIO_URL: endpoint,
        }),
        ...override,
      },
    });
    let stdout = '',
      stderr = '',
      requests = 0;
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('message', async ({ url, ...init }) => {
      try {
        expect(++requests).toBe(1);
        expect(url).toBe(endpoint);
        expect(host).toBeDefined();
        const req = new Request(url, init);
        const res = await host.fetch(req);
        child.send({
          body: await res.text(),
          status: res.status,
          headers: Object.fromEntries(res.headers),
        });
      } catch (e) {
        child.kill();
        reject(e);
      }
    });
    child.on('close', (code) => {
      try {
        expect(stderr).toBe('');
        expect(stdout).not.toContain(secret);
        if (host?.token) expect(stdout).not.toContain(host.token);
        expect(stdout.trim().split('\n')).toHaveLength(1);
        const result = JSON.parse(stdout);
        expect(result.version).toBe(1);
        expect(code).toBe(result.error ? 1 : 0);
        resolve(result);
      } catch (e) {
        reject(e);
      }
    });
  });
}
const fail = (code) => ({ version: 1, error: { code } });
it('matches offline CLI, SDK and MCP plan fixtures with stdin closed', async () => {
  const host = await makeHost();
  const expected = await previewCliPlan(JSON.stringify(fixture));
  expect(expected).toEqual(await previewMcpPlan({ plan: fixture }));
  for (const command of ['plan', 'validate']) {
    const result = await cli([command, ...input]);
    expect(result).toEqual({
      version: 1,
      mode: 'simulation',
      ...expected,
      authority: describeAuthority(fixture),
    });
    const response = await host.fetch(
      new Request(endpoint, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + host.token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'oracle_' + command, arguments: { plan: fixture } },
        }),
      }),
    );
    expect((await response.json()).result.structuredContent).toEqual(result);
  }
});

it('applies, reads back, restarts, resumes with optimistic revisions and cancels through the MCP Worker', async () => {
  const host = await makeHost();
  const run = await cli(['apply', ...input, ...id], host);
  expect(run).toMatchObject({
    state: 'planned',
    runId: id[1],
    ...(await previewCliPlan(JSON.stringify(fixture))),
  });
  expect(await cli(['status', ...id], host)).toEqual(run);
  host.restart();
  const next = await cli(
    ['resume', ...id, '--revision', String(run.revision)],
    host,
  );
  expect(next.revision).toBeGreaterThan(run.revision);
  expect(next.receiptDigests).toHaveLength(1);
  expect(
    await cli(['resume', ...id, '--revision', String(run.revision)], host),
  ).toEqual(fail('STALE_REVISION'));
  expect(
    await cli(['cancel', ...id, '--revision', String(next.revision)], host),
  ).toMatchObject({ state: 'cancelled' });
});

it('returns an inert owner reference without a wallet prompt or receipt when authority is missing', async () => {
  const host = await makeHost({ simulate: false });
  const run = await cli(['apply', ...input, ...id], host);
  expect(run).toMatchObject({
    state: 'awaiting-consent',
    handoffRef: 'studio:review:' + id[1],
    receiptDigests: [],
  });
  expect(await cli(['status', ...id], host)).toEqual(run);
});

it('fails closed before sending invalid plans, arguments or cleartext credentials', async () => {
  const path = join(dir, 'invalid.json');
  writeFileSync(path, JSON.stringify({ ...fixture, password: secret }));
  expect(await cli(['apply', '--file', path, ...id])).toEqual(
    fail('INVALID_PLAN'),
  );
  expect(await cli(['apply', ...input, ...id, '--seed', secret])).toEqual(
    fail('USAGE'),
  );
  expect(await cli(['resume', ...id, '--revision', '01'])).toEqual(
    fail('USAGE'),
  );
  expect(await cli(['apply', ...input, ...id])).toEqual(fail('CONFIG'));
  expect(
    await cli(['status', ...id], null, {
      QIFORGE_STUDIO_TOKEN: 'b'.repeat(64),
      QIFORGE_STUDIO_URL: 'http://studio.example.test/mcp',
    }),
  ).toEqual(fail('CONFIG'));
});

it('rejects substituted runs and never prints arbitrary host text, secret-bearing handoffs or raw errors', async () => {
  const fake = (extra) => ({
    token: 'b'.repeat(64),
    fetch: async (req) => {
      const { id: rpcId } = await req.json();
      const data = {
        version: 1,
        mode: 'simulation',
        state: 'planned',
        revision: 0,
        runId: id[1],
        receiptDigests: [],
        ...(await previewCliPlan(JSON.stringify(fixture))),
        ...extra,
      };
      return Response.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          structuredContent: data,
          content: [{ type: 'text', text: secret }],
        },
      });
    },
  });
  const args = ['status', ...id];
  expect(await cli(args, fake({ runId: 'other' }))).toEqual(fail('PROTOCOL'));
  expect(
    await cli(args, fake({ handoffRef: 'https://example.test/' + secret })),
  ).toEqual(fail('PROTOCOL'));
  expect(await cli(args, fake({ error: { code: secret } }))).toEqual(
    fail('REMOTE_ERROR'),
  );
  expect(await cli(args, fake({ trace: secret }))).toMatchObject({
    state: 'planned',
  });
});

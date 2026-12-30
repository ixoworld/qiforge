#!/usr/bin/env node
// This entry point never reads stdin, prompts, resolves a secret reference,
// starts a browser, or issues a grant. The interactive QiForge CLI is separate.
import { constants } from 'node:fs';
import { Buffer } from 'node:buffer';
import { open } from 'node:fs/promises';
import process from 'node:process';
import { URL } from 'node:url';
import { TextDecoder } from 'node:util';
import { RunSchema, describeAuthority, planDigest } from '../dist/index.js';

const flags = new Map([
  ['validate', ['file']],
  ['plan', ['file']],
  ['apply', ['file', 'run-id']],
  ['status', ['run-id']],
  ['resume', ['run-id', 'revision']],
  ['cancel', ['run-id', 'revision']],
]);
class CliError extends Error {}
function requireThat(condition, code = 'USAGE') {
  if (!condition) throw new CliError(code);
}

function parse(command, args) {
  const fields = flags.get(command);
  requireThat(fields && args.length === 2 * fields.length);
  const options = Object.create(null);
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i].slice(2);
    const value = args[i + 1];
    requireThat(
      args[i].startsWith('--') && fields.includes(name) && !(name in options),
    );
    requireThat(value && !value.startsWith('-'));
    options[name] = value;
  }
  if ('run-id' in options)
    requireThat(RunSchema.shape.runId.safeParse(options['run-id']).success);
  if ('revision' in options) {
    requireThat(
      /^(0|[1-9][0-9]*)$/.test(options.revision) &&
        Number.isSafeInteger(Number(options.revision)),
    );
  }
  return options;
}

async function readPlan(path) {
  let raw;
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      requireThat(stat.isFile() && stat.size <= 512 * 1024, 'PLAN_FILE');
      raw = new TextDecoder('utf-8', { fatal: true }).decode(
        await file.readFile(),
      );
    } finally {
      await file.close();
    }
  } catch {
    throw new CliError('PLAN_FILE');
  }
  try {
    const plan = JSON.parse(raw);
    const digest = await planDigest(plan);
    return { plan, digest };
  } catch {
    throw new CliError('INVALID_PLAN');
  }
}

function configuration(env) {
  const { QIFORGE_STUDIO_URL: endpoint, QIFORGE_STUDIO_TOKEN: token } = env;
  try {
    const url = new URL(endpoint);
    const local =
      ['127.0.0.1', '[::1]'].includes(url.hostname) && url.protocol === 'http:';
    requireThat(
      (local || url.protocol === 'https:') && endpoint === url.origin + '/mcp',
    );
    requireThat(typeof token === 'string' && /^[a-f0-9]{64}$/.test(token));
    return { url, token };
  } catch {
    throw new CliError('CONFIG');
  }
}

const remoteErrors = new Set([
  'INVALID_INPUT',
  'NOT_FOUND',
  'RUN_CONFLICT',
  'STALE_REVISION',
  'RUN_BUSY',
  'STOPPED',
  'RATE_LIMITED',
  'TERMINAL',
  'INTERNAL',
]);

// Project only known public receipt fields. Arbitrary MCP text, trace data,
// approval links, credentials and error descriptions never go to stdout.
function resultFor(response, id, runId, digest) {
  const valid = (value) => requireThat(value, 'PROTOCOL');
  valid(response?.jsonrpc === '2.0' && response.id === id && !response.error);
  const result = response.result;
  const data = result?.structuredContent;
  valid(data?.version === 1);
  if (result.isError || data.error) {
    const code = data.error?.code;
    throw new CliError(remoteErrors.has(code) ? code : 'REMOTE_ERROR');
  }
  const shape = RunSchema.shape;
  valid(data.mode === 'simulation' && data.runId === runId);
  valid(
    shape.planDigest.safeParse(data.planDigest).success &&
      (!digest || data.planDigest === digest),
  );
  valid(
    shape.revision.safeParse(data.revision).success &&
      shape.state.safeParse(data.state).success,
  );
  valid(shape.receiptDigests.safeParse(data.receiptDigests).success);
  const {
    mode,
    revision,
    state,
    planDigest,
    receiptDigests,
    handoffRef,
    nextAction,
    retryAt,
  } = data;
  valid(
    nextAction === undefined ||
      [
        'resume',
        'request-owner-review',
        'wait-for-writer',
        'reconcile',
        'none',
        'inspect-conflict',
      ].includes(nextAction),
  );
  valid(retryAt === undefined || shape.updatedAt.safeParse(retryAt).success);
  valid(handoffRef === undefined || handoffRef === 'studio:review:' + runId);
  valid(state !== 'awaiting-consent' || handoffRef);
  return {
    version: 1,
    mode,
    runId,
    revision,
    state,
    planDigest,
    receiptDigests,
    handoffRef,
    nextAction,
    retryAt,
  };
}

async function boundedJson(response) {
  const chunks = [];
  let length = 0;
  requireThat(response.body, 'PROTOCOL');
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    requireThat(length <= 1024 * 1024, 'PROTOCOL');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
    );
  } catch {
    throw new CliError('PROTOCOL');
  }
}

async function call(command, params, digest) {
  const { url, token } = configuration(process.env);
  const id = globalThis.crypto.randomUUID();
  const payload = {
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name: 'oracle_' + command, arguments: params },
  };
  const bodyText = JSON.stringify(payload);
  requireThat(Buffer.byteLength(bodyText) <= 128 * 1024, 'INVALID_INPUT');
  try {
    const res = await globalThis.fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(30000),
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
      },
      body: bodyText,
    });
    requireThat(res.status !== 401 && res.status !== 403, 'UNAUTHORIZED');
    requireThat(res.status !== 429, 'RATE_LIMITED');
    requireThat(res.ok, 'TRANSPORT');
    requireThat(
      res.headers.get('content-type')?.split(';')[0] === 'application/json',
      'PROTOCOL',
    );
    const body = await boundedJson(res);
    return resultFor(body, id, params.runId, digest);
  } catch (err) {
    if (err instanceof CliError) throw err;
    // A failed transport can hide a successful commit. Never retry here.
    throw new CliError('TRANSPORT');
  }
}

async function main([command, ...args]) {
  if (command === '--help' && !args.length)
    return { version: 1, commands: Object.fromEntries(flags) };
  const options = parse(command, args);
  const input = options.file ? await readPlan(options.file) : undefined;
  if (command === 'plan' || command === 'validate') {
    return {
      version: 1,
      mode: 'simulation',
      planDigest: input.digest,
      authority: describeAuthority(input.plan),
    };
  }
  const params = { runId: options['run-id'] };
  if (input) params.plan = input.plan;
  if (options.revision !== undefined)
    params.revision = Number(options.revision);
  return call(command, params, input?.digest);
}

try {
  const output = await main(process.argv.slice(2));
  process.stdout.write(JSON.stringify(output) + '\n');
} catch (error) {
  const code = error instanceof CliError ? error.message : 'INTERNAL';
  process.stdout.write(JSON.stringify({ version: 1, error: { code } }) + '\n');
  process.exitCode = 1;
}

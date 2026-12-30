// Pandora acceptance only. No execution, custody, grant, journal or provider ports.
import {
  createAuthHubConsentAuth,
  createStudioConsent,
  durableConsentStore,
} from '../src/consent.ts';
import { PlanSchema } from '../src/contracts.ts';
import { planDigest } from '../src/canonical.ts';
import fixture from '../fixtures/cold-chain.json' with { type: 'json' };
import { landing } from './landing.mjs';
import { activeIid } from './pandora.mjs';
const { Response, Request, URL, crypto, structuredClone, TextEncoder } =
  globalThis;
const origin = 'https://qiforge-studio-testnet.ixo-api.workers.dev';
const idPattern = /^[a-f0-9-]{36}$/;
const now = () => Math.floor(Date.now() / 1000);
const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
const reject = (status = 404) => new Response(null, { status, headers });
const json = (data) => Response.json(data, { headers });
async function authorized(req, token) {
  const input = req.headers.get('Authorization');
  if (!/^[a-f0-9]{64}$/.test(token) || !/^Bearer [a-f0-9]{64}$/.test(input))
    return false;
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    bytes.encode(token),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    bytes.encode('Bearer ' + token),
  );
  return crypto.subtle.verify('HMAC', key, mac, bytes.encode(input));
}
// A browser may omit Content-Length. Read exactly one ASCII ticket, even
// when the body arrives in chunks or declares an inaccurate size.
async function readTicket(req) {
  const length = req.headers.get('content-length');
  if (!req.body || (length !== null && length !== '50')) return;
  const reader = req.body.getReader();
  let body = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (body.length + value.byteLength > 50) {
      await reader.cancel();
      return;
    }
    body += String.fromCharCode(...value);
  }
  if (/^ticket=[A-Za-z0-9_-]{43}$/.test(body)) return body.slice(7);
}
function browserId(url) {
  if (url.pathname === '/consent/callback')
    return url.searchParams.get('state')?.split('.')[0];
  if (/^\/consent\/result\/(unavailable|denied|cancelled)$/.test(url.pathname))
    return 'result';
  return /^\/consent\/(?:start|review)\/([a-f0-9-]+)(?:\/|$)/.exec(
    url.pathname,
  )?.[1];
}
export default {
  async fetch(req, env) {
    try {
      const u = new URL(req.url);
      if (u.origin !== origin || env.STUDIO_ORIGIN !== origin) return reject();
      if (req.method === 'GET' && u.pathname === '/health' && !u.search)
        return json({ network: 'pandora-8', mode: 'preview' });
      if (
        env.ALLOW_EMAIL_SCOPE !== 'approved' ||
        !env.STUDIO_OWNER_DID ||
        !/^[a-f0-9]{64}$/.test(env.STUDIO_TOKEN)
      )
        return reject(503);
      const stub = (id) => env.RUNS.get(env.RUNS.idFromName(id));
      const api = /^\/runs(?:\/([a-f0-9-]{36}))?$/.exec(u.pathname);
      if (api) {
        if (u.search || !(await authorized(req, env.STUDIO_TOKEN)))
          return reject();
        const id = api[1] ?? crypto.randomUUID();
        if (!api[1] && req.method !== 'POST') return reject();
        if (!['POST', 'GET', 'DELETE'].includes(req.method)) return reject();
        // Never forward the operator credential, caller payload or caller-supplied headers.
        const path = api[1] ? '/operator/' : '/create/';
        return await stub(id).fetch(
          new Request(origin + path + id, { method: req.method }),
        );
      }
      if (u.pathname.startsWith('/consent/start/')) {
        const match = /^\/consent\/start\/([a-f0-9-]{36})\/$/.exec(u.pathname);
        if (!match || u.search) return reject();
        if (req.method === 'GET') return landing();
        if (
          req.method !== 'POST' ||
          req.headers.get('origin') !== origin ||
          req.headers.get('content-type')?.split(';')[0] !==
            'application/x-www-form-urlencoded'
        )
          return reject(403);
        const ticket = await readTicket(req);
        if (!ticket) return reject(403);
        return await stub(match[1]).fetch(
          // The browser must receive the 303 and its session cookie together.
          new Request(origin + u.pathname, {
            method: 'POST',
            body: ticket,
            redirect: 'manual',
          }),
        );
      }
      const id = browserId(u);
      if (id !== 'result' && !idPattern.test(id)) {
        if (u.pathname === '/consent/callback')
          return new Response(null, {
            status: 303,
            headers: {
              ...headers,
              Location: origin + '/consent/result/unavailable',
            },
          });
        return reject();
      }
      return await stub(id).fetch(req);
    } catch {
      return reject(503);
    }
  },
};

export class ConsentRun {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.env = env;
  }
  async alarm() {
    // Hard expiry. A stale callback cannot recreate a deleted run.
    await this.storage.deleteAll();
  }
  async fetch(req) {
    const u = new URL(req.url);
    const api = /^\/(create|operator)\/([a-f0-9-]{36})$/.exec(u.pathname);
    const runId = api?.[2] ?? browserId(u);
    const records = durableConsentStore(this.storage);
    // Request-local flags. Store the marker atomically on this denied
    // revision only. Resuming replaces the record with a fresh attempt.
    let mismatch = false;
    let observedMismatch = false;
    const store = {
      async read(id) {
        const record = await records.read(id);
        observedMismatch =
          record?.phase === 'denied' && record.ownerMismatch === true;
        return record;
      },
      replace(id, prior, next) {
        return records.replace(
          id,
          prior,
          mismatch && next.phase === 'denied'
            ? { ...next, ownerMismatch: true }
            : next,
        );
      },
    };
    const owner = this.env.STUDIO_OWNER_DID;
    const auth = createAuthHubConsentAuth({
      allowEmailScope: this.env.ALLOW_EMAIL_SCOPE === 'approved',
      async sessionFor(did) {
        if (did !== owner) {
          mismatch = true;
          throw Error('Owner mismatch');
        }
        return { sessionId: runId, expiresAt: now() + 300 };
      },
      async active(session) {
        return (
          session.sessionId === runId &&
          session.did === owner &&
          session.expiresAt > now() &&
          (await activeIid(owner))
        );
      },
    });
    const consent = createStudioConsent({ origin, store, auth });
    if (u.pathname.startsWith('/consent/start/')) {
      const ticket = await req.text();
      // Only this in-memory request to the SDK uses the original GET format.
      return consent.fetch(new Request(origin + u.pathname + ticket));
    }
    if (!api) return consent.fetch(req);
    if (req.method === 'DELETE') {
      await this.storage.deleteAll();
      return reject(204);
    }
    const prior = await store.read(runId);
    if ((api[1] === 'create') === Boolean(prior)) return reject();
    if (req.method === 'GET') {
      const result = await consent.status(runId);
      if (result.status === 'denied' && observedMismatch) {
        return json({ ...result, reason: 'owner_mismatch' });
      }
      return json(result);
    }
    if (prior && !(await consent.status(runId)).resumable) return reject(409);
    const sample = structuredClone(fixture);
    delete sample.domain;
    sample.ownerDid = owner;
    sample.profile.name = 'Qi Cold Chain · Review test';
    sample.profile.description =
      'Review a sample service offer. Approval records only your test decision for five minutes. Nothing will be published, signed or paid.';
    sample.actions = [
      {
        version: 1,
        id: 'publish-service',
        kind: 'publish-service',
        maxFeeUixo: 0,
      },
    ];
    const plan = PlanSchema.parse(sample);
    const audience = 'did:web:' + u.hostname;
    const handoff = await consent.start(plan, {
      version: 1,
      runId,
      ownerDid: owner,
      chainId: plan.chainId,
      agentDid: audience,
      audience,
      planDigest: await planDigest(plan),
      actionIds: ['publish-service'],
      maxSpendUixo: 0,
      expiresAt: now() + 300,
      nonce: crypto.randomUUID(),
    });
    const path = origin + '/consent/start/' + runId + '/';
    const ticket = handoff.url.slice(path.length);
    if (!handoff.url.startsWith(path) || !/^[A-Za-z0-9_-]{43}$/.test(ticket))
      return reject(503);
    return json({ runId, url: path + '#' + ticket });
  }
}

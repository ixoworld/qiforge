// Synthetic host for isolated browser automation. Route BOTH hosts inside
// the test browser. No listener, outbound network or privileged ports.
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { readFile } from 'node:fs/promises';
import {
  createStudioRun,
  createRunJournal,
  createStudioConsent,
  createMemoryConsentStore,
  planDigest,
} from '../dist/index.js';
const { crypto, structuredClone, Response, TextEncoder } = globalThis;
const read = async (name) =>
  JSON.parse(
    await readFile(
      new URL('../fixtures/' + name + '.json', import.meta.url),
      'utf8',
    ),
  );
const origin = 'https://studio.example.test';
export async function browserFixture({ wrongOwner = false } = {}) {
  const plan = await read('cold-chain');
  const material = await read('effects-material');
  const now = () => Math.floor(Date.now() / 1000);
  let active = true;
  const request = {
    version: 1,
    runId: 'studio-test',
    chainId: plan.chainId,
    agentDid: 'did:web:agent.example.test',
    audience: 'did:web:studio.example.test',
    ownerDid: plan.ownerDid,
    nonce: crypto.randomUUID(),
    expiresAt: now() + 300,
    actionIds: plan.actions.map((a) => a.id),
    planDigest: await planDigest(plan),
    maxSpendUixo: 370000,
  };
  const auth = {
    async exchange({ code, verifier, redirectUri }) {
      const challenge = Buffer.from(
        await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(verifier),
        ),
      ).toString('base64url');
      if (
        code !== 'fixture-' + challenge ||
        redirectUri !== origin + '/consent/callback'
      )
        throw new Error('Invalid fixture challenge');
      return {
        did: wrongOwner ? plan.oracleDid : plan.ownerDid,
        sessionId: 'review-only',
        expiresAt: request.expiresAt,
      };
    },
    async active() {
      return active;
    },
  };
  const consent = createStudioConsent({
    origin,
    auth,
    store: createMemoryConsentStore(),
    now,
  });
  const keys = await crypto.subtle.generateKey('Ed25519', false, [
    'sign',
    'verify',
  ]);
  let snapshot;
  const journal = createRunJournal({
    signingKey: keys.privateKey,
    verificationKey: keys.publicKey,
    now,
    store: {
      async read() {
        return structuredClone(snapshot);
      },
      async compareAndSet(_id, prior, next) {
        if ((snapshot?.run.revision ?? null) !== prior) return false;
        snapshot = structuredClone(next);
        return true;
      },
    },
  });
  const deny = async () => {
    throw Error('No provider calls allowed');
  };
  const run = await createStudioRun({
    plan,
    material,
    request,
    journal,
    consent,
    authority: deny,
    ports: { custody: deny, readback: deny, signer: deny, transport: deny },
  });
  await run.start();
  const { url } = await run.handoff();
  return {
    url,
    status: run.status,
    expire() {
      active = false;
    },
    async fetch(req) {
      const u = new URL(req.url);
      if (u.origin === origin) return consent.fetch(req);
      const q = u.searchParams;
      if (
        u.origin === 'https://test.auth.ixo.earth' &&
        u.pathname === '/api/auth/login' &&
        q.get('redirect_uri') === origin + '/consent/callback' &&
        q.get('scope') === 'email' &&
        q.get('code_challenge_method') === 'S256'
      ) {
        const cb = new URL(q.get('redirect_uri'));
        cb.searchParams.set('state', q.get('state'));
        cb.searchParams.set('code', 'fixture-' + q.get('code_challenge'));
        return Response.redirect(cb, 303);
      }
      return new Response('Blocked', { status: 403 });
    },
  };
}

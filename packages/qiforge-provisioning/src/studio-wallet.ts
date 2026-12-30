import { base64urlnopad, hex } from '@scure/base';
import { z } from 'zod';
import { scopedGrantBytes, type ScopedGrant } from './scoped.js';
import type { createScopedStudioRun } from './decisions.js';

const hub = 'https://test.auth.ixo.earth/api/studio';
const id = z.string().regex(/^[a-f0-9]{32}$/);
const pending = z.strictObject({
  id,
  reviewUrl: z.string(),
  expiresAt: z.number().int(),
});
const signed = z.strictObject({
  publicKeyHex: z.string().regex(/^[a-f0-9]{64}$/),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
});
type Run = Awaited<ReturnType<typeof createScopedStudioRun>>;
type Ticket = { id: string; grant: ScopedGrant };
type Transport = (
  url: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body?: string;
    redirect: 'manual';
  },
) => Promise<{ status: number; json(): Promise<unknown> }>;
function check(value: unknown): asserts value {
  if (!value) throw new Error('Studio wallet approval unavailable');
}

/** Trusted Worker only. Persist tickets privately. Never expose the grant response to a model or browser. */
export function createStudioWallet(options: {
  run: Pick<Run, 'challenge' | 'accept' | 'next'>;
  backendToken: string;
  now: () => number;
  /** Resolve on each use through a fresh Pandora capabilityInvocation lookup. */
  currentKey: (ownerDid: string, entityDid?: string) => Promise<CryptoKey>;
  transport: Transport;
}) {
  const { run, backendToken, now, currentKey, transport } = options;
  check(/^[a-zA-Z0-9_-]{43,128}$/.test(backendToken));
  async function post(path: string, body?: string) {
    return transport(hub + path, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: 'Bearer ' + backendToken,
        'Content-Type': 'application/json',
      },
      ...(body ? { body } : {}),
    });
  }
  async function keyFor(grant: ScopedGrant) {
    check(
      grant.request.chainId === 'pandora-8' &&
        grant.issuedAt <= now() &&
        now() < grant.request.expiresAt &&
        grant.request.expiresAt <= grant.issuedAt + 600,
    );
    const key = await currentKey(
      grant.request.ownerDid,
      grant.identity?.identifier,
    );
    check(key.type === 'public' && key.algorithm.name === 'Ed25519');
    return key;
  }
  async function begin() {
    const grant = await run.challenge();
    await keyFor(grant);
    const response = await post('/grants', JSON.stringify({ grant }));
    check(response.status === 201);
    const item = pending.parse(await response.json());
    check(
      item.reviewUrl === hub + '/review/' + item.id &&
        item.expiresAt === grant.request.expiresAt &&
        item.expiresAt > now(),
    );
    return { reviewUrl: item.reviewUrl, ticket: { id: item.id, grant } };
  }
  async function collect(ticket: Ticket) {
    const { grant, id: token } = structuredClone(ticket);
    check((await run.next()) === grant.phase);
    check(grant.request.expiresAt > now());
    const reply = await post('/grants/' + id.parse(token) + '/take');
    if (reply.status === 202) return 'pending' as const;
    check(reply.status === 200);
    const result = signed.parse(await reply.json());
    const signature = base64urlnopad.decode(result.signature);
    const key = await keyFor(grant);
    const message = scopedGrantBytes(grant);
    const returned = await crypto.subtle.importKey(
      'raw',
      new Uint8Array(hex.decode(result.publicKeyHex)),
      'Ed25519',
      false,
      ['verify'],
    );
    check(
      await crypto.subtle.verify(
        'Ed25519',
        key,
        new Uint8Array(signature),
        message,
      ),
    );
    check(
      await crypto.subtle.verify(
        'Ed25519',
        returned,
        new Uint8Array(signature),
        message,
      ),
    );
    check(now() < grant.request.expiresAt);
    await run.accept(grant, signature);
    return 'accepted' as const;
  }
  return { begin, collect };
}

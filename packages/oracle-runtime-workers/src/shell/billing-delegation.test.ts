/**
 * `x-ucan-billing-delegation` on `POST /messages/:sessionId`: absent, the
 * turn is forwarded exactly as before; valid, it is forwarded beside the
 * identity (never inside it, never as the person's delegation); anything
 * else refuses the turn with `400 billing_delegation_invalid` before the
 * user object is asked, except a chain whose DIDs cannot be resolved right
 * now: `503 billing_delegation_unavailable` (retryable).
 */
import {
  createDelegation,
  createInvocation,
  generateKeypair,
  serializeDelegation,
  serializeInvocation,
  type Delegation,
  type Signer,
} from '@ixo/ucan';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURN_BILLING_DELEGATION_HEADER } from '../do/billing-delegation';
import { createShell } from './app';
import {
  BILLING_DELEGATION_HEADER,
  BILLING_DELEGATION_INVALID,
  BILLING_DELEGATION_RETRY_AFTER_SECONDS,
  BILLING_DELEGATION_UNAVAILABLE,
  MAX_BILLING_DELEGATION_CHARS,
  MIN_BILLING_DELEGATION_LIFETIME_SECONDS,
  validateBillingDelegation,
  type AuthResult,
} from './auth';

// did:key throughout: every DID resolves locally, Blocksync is never asked.
const ORACLE_DID = (await generateKeypair()).did;
const BLOCKSYNC = 'https://blocksync.invalid/graphql';
const CFG = { oracleDid: ORACLE_DID, blocksyncUri: BLOCKSYNC };
const TEAM = 'did:ixo:entity:0123456789abcdef0123456789abcdef';
const nowSeconds = () => Math.floor(Date.now() / 1000);

async function billingFrom(
  issuer: Signer,
  options: {
    audience?: string;
    expiration?: number | null;
    facts?: Array<Record<string, unknown>>;
    proofs?: Delegation[];
  } = {},
): Promise<string> {
  return serializeDelegation(
    await createDelegation({
      issuer,
      audience: options.audience ?? ORACLE_DID,
      capabilities: [{ can: '*', with: 'ixo:oracle' }],
      // null: the library's default, a delegation that never expires.
      ...(options.expiration === null
        ? {}
        : { expiration: options.expiration ?? nowSeconds() + 3600 }),
      facts: options.facts ?? [{ billTo: TEAM }],
      ...(options.proofs ? { proofs: options.proofs } : {}),
    }),
  );
}

/** A grant from `issuer` to `user` (the proof of a chained billing delegation). */
async function grantTo(
  issuer: Signer,
  user: string,
  expiration: number | null = nowSeconds() + 3600,
): Promise<Delegation> {
  return createDelegation({
    issuer,
    audience: user,
    capabilities: [{ can: '*', with: 'ixo:oracle' }],
    ...(expiration === null ? {} : { expiration }),
  });
}

async function invocationFrom(issuer: Signer): Promise<string> {
  return serializeInvocation(
    await createInvocation({
      issuer,
      audience: ORACLE_DID,
      capability: { can: '*', with: 'ixo:oracle' },
      proofs: [],
      expiration: nowSeconds() + 300,
    }),
  );
}

interface Forwarded {
  url: string;
  headers: Headers;
}

function environment(extra: Record<string, unknown> = {}) {
  const forwarded: Forwarded[] = [];
  const env = {
    ORACLE_DID,
    BLOCKSYNC_GRAPHQL_URL: BLOCKSYNC,
    USER_ORACLE: {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: async (url: string, init: RequestInit) => {
          forwarded.push({ url, headers: new Headers(init.headers) });
          return new Response('event: done\ndata: {}\n\n', {
            headers: { 'content-type': 'text/event-stream' },
          });
        },
      }),
    },
    ...extra,
  };
  return { env, forwarded };
}

async function send(
  env: ReturnType<typeof environment>['env'],
  headers: Record<string, string>,
): Promise<Response> {
  return createShell().request(
    '/messages/session-1',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ message: 'hi', stream: true }),
    },
    env,
  );
}

async function signedHeaders(user: Signer): Promise<Record<string, string>> {
  return {
    authorization: `Bearer ${await invocationFrom(user)}`,
    'x-auth-type': 'ucan',
  };
}

describe('POST /messages/:sessionId with x-ucan-billing-delegation', () => {
  it('without the header forwards the turn exactly as before: no billing delegation anywhere', async () => {
    const user = await generateKeypair();
    const personal = await billingFrom(user.signer, { facts: [] });
    const { env, forwarded } = environment();
    const res = await send(env, {
      ...(await signedHeaders(user.signer)),
      'x-ucan-delegation': personal,
    });
    expect(res.status).toBe(200);
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0]!.headers.get(TURN_BILLING_DELEGATION_HEADER)).toBe(
      null,
    );
    expect(JSON.parse(forwarded[0]!.headers.get('x-identity')!)).toEqual({
      userDid: user.did,
      ucanDelegation: personal,
      ucanDelegationExpiration: expect.any(Number),
    });
  });

  it('forwards a valid one beside the identity, which keeps the personal delegation', async () => {
    const user = await generateKeypair();
    const personal = await billingFrom(user.signer, { facts: [] });
    const expiration = nowSeconds() + 7200;
    const billing = await billingFrom(user.signer, { expiration });
    const { env, forwarded } = environment();
    const res = await send(env, {
      ...(await signedHeaders(user.signer)),
      'x-ucan-delegation': personal,
      [BILLING_DELEGATION_HEADER]: billing,
    });
    expect(res.status).toBe(200);
    expect(
      JSON.parse(forwarded[0]!.headers.get(TURN_BILLING_DELEGATION_HEADER)!),
    ).toEqual({
      raw: billing,
      issuer: user.did,
      audience: ORACLE_DID,
      expiration,
      facts: [{ billTo: TEAM }],
    });
    const identity = JSON.parse(forwarded[0]!.headers.get('x-identity')!) as {
      ucanDelegation?: string;
    };
    expect(identity.ucanDelegation).toBe(personal);
    expect(identity).not.toHaveProperty('billingDelegation');
  });

  it('forwards one sent without x-ucan-delegation; the identity then carries no delegation', async () => {
    const user = await generateKeypair();
    const billing = await billingFrom(user.signer);
    const { env, forwarded } = environment();
    const res = await send(env, {
      ...(await signedHeaders(user.signer)),
      [BILLING_DELEGATION_HEADER]: billing,
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(forwarded[0]!.headers.get('x-identity')!)).toEqual({
      userDid: user.did,
    });
    expect(forwarded[0]!.headers.get(TURN_BILLING_DELEGATION_HEADER)).not.toBe(
      null,
    );
  });

  const invalid: Array<{
    name: string;
    header: (user: Signer) => Promise<string>;
    reason: RegExp;
  }> = [
    {
      name: 'unparseable',
      header: async () => 'not-a-ucan',
      reason: /INVALID_FORMAT/,
    },
    {
      name: 'empty',
      header: async () => '',
      reason: /empty/,
    },
    {
      name: 'issued by someone else',
      header: async () => billingFrom((await generateKeypair()).signer),
      reason: /not issued by the authenticated user/,
    },
    {
      name: 'addressed to another audience',
      header: async (user) =>
        billingFrom(user, { audience: (await generateKeypair()).did }),
      reason: /addressed to/,
    },
    {
      name: 'without an expiry',
      header: async (user) => billingFrom(user, { expiration: null }),
      reason: /no expiration/i,
    },
    {
      name: 'expired',
      header: async (user) =>
        billingFrom(user, { expiration: nowSeconds() - 60 }),
      reason: /expired/i,
    },
    {
      name: 'signed with another key',
      header: async (user) =>
        billingFrom((await generateKeypair()).signer.withDID(user.did())),
      reason: /INVALID_SIGNATURE/,
    },
    {
      name: 'longer than the bound',
      header: async () => 'A'.repeat(MAX_BILLING_DELEGATION_CHARS + 1),
      reason: /longer than/,
    },
    {
      name: 'expiring in less than the minimum lifetime',
      header: async (user) =>
        billingFrom(user, {
          expiration:
            nowSeconds() + MIN_BILLING_DELEGATION_LIFETIME_SECONDS - 60,
        }),
      reason: /expires too soon/,
    },
    {
      name: 'whose proof never expires (only the top UCAN does)',
      header: async (user) => {
        const owner = await generateKeypair();
        return billingFrom(user, {
          proofs: [await grantTo(owner.signer, user.did(), null)],
        });
      },
      reason:
        /every UCAN in its chain must expire; did:key:\S+ → did:key:\S+ has no expiry/,
    },
    {
      name: 'with a __proto__ key in its facts',
      header: async (user) =>
        billingFrom(user, {
          facts: [
            JSON.parse(
              `{"billTo":"${TEAM}","__proto__":{"billTo":"did:ixo:entity:ffffffffffffffffffffffffffffffff"}}`,
            ) as Record<string, unknown>,
          ],
        }),
      reason: /INVALID_FORMAT/,
    },
  ];

  it.each(invalid)(
    'refuses one $name with 400 billing_delegation_invalid, never reaching the user object',
    async ({ header, reason }) => {
      const user = await generateKeypair();
      const { env, forwarded } = environment();
      const res = await send(env, {
        ...(await signedHeaders(user.signer)),
        [BILLING_DELEGATION_HEADER]: await header(user.signer),
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toEqual({
        statusCode: 400,
        code: BILLING_DELEGATION_INVALID,
        message: expect.stringMatching(reason),
      });
      expect(forwarded).toEqual([]);
    },
  );

  describe('when a DID of its chain cannot be resolved right now', () => {
    // The billing delegation is the person's (did:key), proved by a grant
    // from a did:ixo owner: the invocation needs no lookup, the chain does.
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    async function chainedThroughIxo(): Promise<{
      user: Awaited<ReturnType<typeof generateKeypair>>;
      ownerKey: string;
      token: string;
    }> {
      const user = await generateKeypair();
      const owner = await generateKeypair();
      const ownerDid: `did:ixo:${string}` = `did:ixo:ixo1owner${crypto.randomUUID().replace(/-/g, '')}`;
      const token = await billingFrom(user.signer, {
        proofs: [await grantTo(owner.signer.withDID(ownerDid), user.did)],
      });
      return { user, ownerKey: owner.did, token };
    }

    it.each([
      ['Blocksync answers 503', async () => new Response('', { status: 503 })],
      [
        'Blocksync cannot be reached',
        () => Promise.reject(new Error('connect ECONNREFUSED')),
      ],
      [
        'Blocksync answers a GraphQL error',
        async () =>
          new Response(JSON.stringify({ errors: [{ message: 'timeout' }] }), {
            status: 200,
          }),
      ],
    ])(
      'answers 503 billing_delegation_unavailable (retryable, Retry-After) when %s, never 400 and never "absent"',
      async (_name, blocksync) => {
        const { user, token } = await chainedThroughIxo();
        const lookups: string[] = [];
        vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
          lookups.push(String(input));
          return blocksync();
        });
        const { env, forwarded } = environment();
        const res = await send(env, {
          ...(await signedHeaders(user.signer)),
          [BILLING_DELEGATION_HEADER]: token,
        });
        expect(lookups).toContain(BLOCKSYNC);
        expect(res.status).toBe(503);
        expect(res.headers.get('retry-after')).toBe(
          String(BILLING_DELEGATION_RETRY_AFTER_SECONDS),
        );
        expect(await res.json()).toEqual({
          statusCode: 503,
          code: BILLING_DELEGATION_UNAVAILABLE,
          message: expect.stringMatching(/DID_RESOLUTION_UNAVAILABLE/),
          retryable: true,
          details: {
            retryAfterSeconds: BILLING_DELEGATION_RETRY_AFTER_SECONDS,
          },
        });
        expect(forwarded).toEqual([]);
      },
    );

    it('refuses with 400 a token issued by someone else BEFORE verifying its chain: no DID lookup, so an outage cannot make it a 503', async () => {
      // The token's chain needs Blocksync (a did:ixo grant), and Blocksync
      // is down; the signed-in person is not the token's issuer.
      const { token } = await chainedThroughIxo();
      const signedIn = await generateKeypair();
      const lookups: string[] = [];
      vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
        lookups.push(String(input));
        return Promise.resolve(new Response('', { status: 503 }));
      });
      const { env, forwarded } = environment();
      const res = await send(env, {
        ...(await signedHeaders(signedIn.signer)),
        [BILLING_DELEGATION_HEADER]: token,
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        statusCode: 400,
        code: BILLING_DELEGATION_INVALID,
        message: expect.stringMatching(/not issued by the authenticated user/),
      });
      expect(lookups).toEqual([]);
      expect(forwarded).toEqual([]);
    });

    it('accepts the same token once Blocksync answers again (the outage was not cached)', async () => {
      const { user, ownerKey, token } = await chainedThroughIxo();
      vi.stubGlobal('fetch', async () => new Response('', { status: 502 }));
      const down = await validateBillingDelegation(
        token,
        { userDid: user.did, via: 'invocation' },
        CFG,
      );
      expect(down).toMatchObject({ ok: false, unavailable: true });

      vi.stubGlobal(
        'fetch',
        async (_input: RequestInfo | URL, init?: RequestInit) => {
          const { variables } = JSON.parse(String(init?.body)) as {
            variables: { id: string };
          };
          return Response.json({
            data: {
              iids: {
                nodes: [
                  {
                    id: variables.id,
                    verificationMethod: [
                      {
                        id: `${variables.id}#key-1`,
                        type: 'Ed25519VerificationKey2020',
                        publicKeyMultibase: ownerKey.slice('did:key:'.length),
                      },
                    ],
                  },
                ],
              },
            },
          });
        },
      );
      const up = await validateBillingDelegation(
        token,
        { userDid: user.did, via: 'invocation' },
        CFG,
      );
      expect(up.ok).toBe(true);
    });

    it('still refuses with 400 a chain whose DID Blocksync says does not exist', async () => {
      const { user, token } = await chainedThroughIxo();
      vi.stubGlobal('fetch', async () =>
        Response.json({ data: { iids: { nodes: [] } } }),
      );
      const { env, forwarded } = environment();
      const res = await send(env, {
        ...(await signedHeaders(user.signer)),
        [BILLING_DELEGATION_HEADER]: token,
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        code: BILLING_DELEGATION_INVALID,
        message: expect.stringMatching(/INVALID_SIGNATURE/),
      });
      expect(forwarded).toEqual([]);
    });
  });

  it('refuses one beside a bare delegation (legacy fallback on): it needs a signed invocation', async () => {
    const user = await generateKeypair();
    const { env, forwarded } = environment({
      UCAN_ALLOW_BARE_DELEGATION_AUTH: 'true',
    });
    const res = await send(env, {
      'x-ucan-delegation': await billingFrom(user.signer, { facts: [] }),
      [BILLING_DELEGATION_HEADER]: await billingFrom(user.signer),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      code: BILLING_DELEGATION_INVALID,
      message: expect.stringMatching(/signed invocation/),
    });
    expect(forwarded).toEqual([]);
  });

  it('lists the header in the CORS preflight', async () => {
    const { env } = environment();
    const res = await createShell().request(
      '/messages/session-1',
      {
        method: 'OPTIONS',
        headers: {
          origin: 'https://portal.example',
          'access-control-request-method': 'POST',
          'access-control-request-headers': BILLING_DELEGATION_HEADER,
        },
      },
      env,
    );
    expect(res.headers.get('access-control-allow-headers')).toContain(
      BILLING_DELEGATION_HEADER,
    );
  });
});

describe('validateBillingDelegation', () => {
  const auth = (userDid: string): AuthResult => ({
    userDid,
    via: 'invocation',
  });

  it('reports the facts as JSON, an empty list when there are none', async () => {
    const user = await generateKeypair();
    const none = await validateBillingDelegation(
      await billingFrom(user.signer, { facts: [] }),
      auth(user.did),
      CFG,
    );
    expect(none).toMatchObject({ ok: true, delegation: { facts: [] } });
    const two = await validateBillingDelegation(
      await billingFrom(user.signer, {
        facts: [{ billTo: TEAM }, { note: 'x', n: 2 }],
      }),
      auth(user.did),
      CFG,
    );
    expect(two).toMatchObject({
      ok: true,
      delegation: { facts: [{ billTo: TEAM }, { note: 'x', n: 2 }] },
    });
  });

  it('checks the issuer of a cached token again for every caller', async () => {
    const alice = await generateKeypair();
    const bob = await generateKeypair();
    const token = await billingFrom(alice.signer);
    expect(
      (await validateBillingDelegation(token, auth(alice.did), CFG)).ok,
    ).toBe(true);
    expect(await validateBillingDelegation(token, auth(bob.did), CFG)).toEqual({
      ok: false,
      error: 'it was not issued by the authenticated user',
    });
  });
});

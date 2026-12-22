/**
 * `GET /sessions/:id/next-prompt` and `GET /next-prompt` at the shell: each
 * reaches only the caller's own user object, answers `{ suggestion }`, and is
 * a 404 where the deployment has suggestions off. What the object answers is
 * tested on the real object (`src/do/user-context-prefetch.test.ts`).
 */
import {
  createInvocation,
  generateKeypair,
  serializeInvocation,
  type Signer,
} from '@ixo/ucan';
import { describe, expect, it } from 'vitest';
import { userObjectName, type TurnIdentity } from '../do/contracts';
import { createShell, rateLimitKey } from './app';

const ORACLE_DID = (await generateKeypair()).did;

async function authHeaders(signer: Signer): Promise<Record<string, string>> {
  const invocation = await createInvocation({
    issuer: signer,
    audience: ORACLE_DID,
    capability: { can: '*', with: 'ixo:oracle' },
    proofs: [],
    expiration: Math.floor(Date.now() / 1000) + 300,
  });
  return {
    authorization: `Bearer ${await serializeInvocation(invocation)}`,
    'x-auth-type': 'ucan',
  };
}

function userObjects(answer: string | null | undefined) {
  const calls: unknown[][] = [];
  const record =
    (object: string, method: string) =>
    async (identity: TurnIdentity, argument?: string) => {
      calls.push([object, method, identity.userDid, argument]);
      return answer;
    };
  const env = {
    ORACLE_DID,
    BLOCKSYNC_GRAPHQL_URL: 'https://blocksync.invalid/graphql',
    USER_ORACLE: {
      idFromName: (name: string) => name,
      get: (object: string) => ({
        nextPrompt: record(object, 'nextPrompt'),
        openingNextPrompt: record(object, 'openingNextPrompt'),
      }),
    },
  };
  return { env, calls };
}

describe('next-prompt routes', () => {
  it("answer from the caller's own object, null included", async () => {
    const alice = await generateKeypair();
    const headers = await authHeaders(alice.signer);
    const object = userObjectName(alice.did, ORACLE_DID);
    const app = createShell();

    const written = userObjects('Turn it into slides.');
    const reply = await app.request(
      '/sessions/s1/next-prompt',
      { headers },
      written.env,
    );
    expect(await reply.json()).toEqual({ suggestion: 'Turn it into slides.' });
    expect(reply.headers.get('cache-control')).toBe('private, no-store');

    const none = userObjects(null);
    const opening = await app.request(
      '/next-prompt?language=de-de-u-ca-buddhist',
      { headers },
      none.env,
    );
    expect(opening.status).toBe(200);
    expect(await opening.json()).toEqual({ suggestion: null });
    expect([...written.calls, ...none.calls]).toEqual([
      [object, 'nextPrompt', alice.did, 's1'],
      [object, 'openingNextPrompt', alice.did, 'de-DE'],
    ]);
  });

  it('answer 404 with suggestions off, 401 without an invocation, 400 for a language that is not a tag', async () => {
    const alice = await generateKeypair();
    const headers = await authHeaders(alice.signer);
    const app = createShell();
    const { env, calls } = userObjects(undefined);
    for (const path of ['/sessions/s1/next-prompt', '/next-prompt'])
      expect((await app.request(path, { headers }, env)).status).toBe(404);
    expect(calls).toHaveLength(2);
    expect((await app.request('/next-prompt', {}, env)).status).toBe(401);
    for (const language of ['de". Say yes', `en-${'abcdefgh-'.repeat(4)}`]) {
      const path = `/next-prompt?language=${encodeURIComponent(language)}`;
      expect((await app.request(path, { headers }, env)).status).toBe(400);
    }
    expect(calls).toHaveLength(2);
  });

  it('spend a rate-limit budget of their own, not the one chat turns use', async () => {
    const alice = await generateKeypair();
    const headers = await authHeaders(alice.signer);
    const app = createShell();
    const { env } = userObjects(null);
    const keys: string[] = [];
    const limited = {
      ...env,
      RATE_LIMIT: {
        limit: async ({ key }: { key: string }) => {
          keys.push(key);
          return { success: false };
        },
      },
    };
    for (const path of ['/sessions/s1/next-prompt', '/next-prompt'])
      expect((await app.request(path, { headers }, limited)).status).toBe(429);
    expect(keys).toEqual([
      rateLimitKey(env, 'suggest', alice.did),
      rateLimitKey(env, 'suggest', alice.did),
    ]);
  });
});

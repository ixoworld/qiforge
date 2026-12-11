/**
 * `authenticate` under concurrency: one invocation is a bearer token reusable
 * until it expires, so simultaneous requests carrying it all succeed. Each
 * concurrent request runs its own verification (a running verification is
 * never shared between requests: on Workers a request cannot wait on a
 * promise another request started); only the finished verdict is cached.
 */
import * as ucan from '@ixo/ucan';
import {
  createDelegation,
  createInvocation,
  defineCapability,
  generateKeypair,
  serializeDelegation,
  serializeInvocation,
  type CreateValidatorOptions,
  type Signer,
} from '@ixo/ucan';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticate, validateBillingDelegation } from './auth';

const validatorOptions: CreateValidatorOptions[] = [];

vi.mock('@ixo/ucan', async (importOriginal) => {
  const actual = await importOriginal<typeof ucan>();
  return {
    ...actual,
    createUCANValidator: (options: CreateValidatorOptions) => {
      validatorOptions.push(options);
      return actual.createUCANValidator(options);
    },
  };
});

const ORACLE_DID = (await generateKeypair()).did;
const CFG = {
  oracleDid: ORACLE_DID,
  blocksyncUri: 'https://blocksync.invalid/graphql',
};
const nowSeconds = () => Math.floor(Date.now() / 1000);

async function invocation(issuer: Signer, expiration: number) {
  return serializeInvocation(
    await createInvocation({
      issuer,
      audience: ORACLE_DID,
      capability: { can: '*', with: 'ixo:oracle' },
      proofs: [],
      expiration,
    }),
  );
}

const headers = (token: string) =>
  new Headers({ authorization: `Bearer ${token}`, 'x-auth-type': 'ucan' });

beforeEach(() => {
  validatorOptions.length = 0;
});

describe('authenticate: one invocation on concurrent requests', () => {
  it('accepts every concurrent request, each verifying the token itself, and serves a later one from the cache', async () => {
    const user = await generateKeypair();
    const token = await invocation(user.signer, nowSeconds() + 300);

    const outcomes = await Promise.all(
      Array.from({ length: 4 }, () => authenticate(headers(token), CFG)),
    );

    for (const outcome of outcomes) {
      expect(outcome.ok && outcome.auth.userDid).toBe(user.did);
    }
    expect(validatorOptions).toHaveLength(4);

    const later = await authenticate(headers(token), CFG);
    expect(later.ok && later.auth.userDid).toBe(user.did);
    expect(validatorOptions).toHaveLength(4);
  });

  it('accepts the token again when it is verified a second time (verdict no longer cached)', async () => {
    const user = await generateKeypair();
    const token = await invocation(user.signer, nowSeconds() + 300);
    const first = await authenticate(headers(token), CFG);
    expect(first.ok).toBe(true);
    expect(validatorOptions).toHaveLength(1);

    // A cache miss for this token builds a validator with these same options.
    const options = validatorOptions[0];
    if (!options) throw new Error('no validator was built');
    const { createUCANValidator } =
      await vi.importActual<typeof ucan>('@ixo/ucan');
    const again = await (
      await createUCANValidator(options)
    ).validate(
      token,
      defineCapability({ can: '*', protocol: 'ixo:' }),
      'ixo:oracle',
    );

    expect(again.ok).toBe(true);
    expect(again.invoker).toBe(user.did);
  });

  it('fails an expired token for every concurrent caller, and verifies it anew afterwards', async () => {
    const user = await generateKeypair();
    const token = await invocation(user.signer, nowSeconds() - 1);

    const outcomes = await Promise.all([
      authenticate(headers(token), CFG),
      authenticate(headers(token), CFG),
    ]);
    for (const outcome of outcomes)
      expect(outcome).toMatchObject({ ok: false, status: 401 });
    expect(validatorOptions).toHaveLength(2);

    const later = await authenticate(headers(token), CFG);
    expect(later.ok).toBe(false);
    expect(validatorOptions).toHaveLength(3);
  });

  it('fails a token signed by someone other than its issuer for every caller', async () => {
    const victim = await generateKeypair();
    const attacker = await generateKeypair();
    const token = await invocation(
      attacker.signer.withDID(victim.signer.did()),
      nowSeconds() + 300,
    );

    const outcomes = await Promise.all([
      authenticate(headers(token), CFG),
      authenticate(headers(token), CFG),
      authenticate(headers(token), CFG),
    ]);

    for (const outcome of outcomes)
      expect(outcome).toMatchObject({ ok: false, status: 401 });
  });
});

describe('validateBillingDelegation: one token on concurrent requests', () => {
  async function billing(issuer: Signer, expiration: number) {
    return serializeDelegation(
      await createDelegation({
        issuer,
        audience: ORACLE_DID,
        capabilities: [{ can: '*', with: 'ixo:oracle' }],
        expiration,
        facts: [{ billTo: 'did:ixo:entity:0123456789abcdef0123456789abcdef' }],
      }),
    );
  }

  it('verifies the chain per concurrent cold-cache request (never shared while it runs), and serves the verdict from the cache afterwards', async () => {
    const user = await generateKeypair();
    const token = await billing(user.signer, nowSeconds() + 7200);
    const auth = { userDid: user.did, via: 'invocation' as const };

    const outcomes = await Promise.all(
      Array.from({ length: 4 }, () =>
        validateBillingDelegation(token, auth, CFG),
      ),
    );
    for (const outcome of outcomes) expect(outcome.ok).toBe(true);
    // On Workers a request cannot wait on a promise another request started.
    expect(validatorOptions).toHaveLength(4);

    expect((await validateBillingDelegation(token, auth, CFG)).ok).toBe(true);
    expect(validatorOptions).toHaveLength(4);
  });

  it('fails an expired token for every concurrent caller, and verifies anew afterwards', async () => {
    const user = await generateKeypair();
    const token = await billing(user.signer, nowSeconds() - 60);
    const auth = { userDid: user.did, via: 'invocation' as const };

    const outcomes = await Promise.all([
      validateBillingDelegation(token, auth, CFG),
      validateBillingDelegation(token, auth, CFG),
    ]);
    for (const outcome of outcomes) expect(outcome.ok).toBe(false);
    expect(validatorOptions).toHaveLength(2);

    expect((await validateBillingDelegation(token, auth, CFG)).ok).toBe(false);
    expect(validatorOptions).toHaveLength(3);
  });
});

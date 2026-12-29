import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as Client from '../client/create-client.js';
import { defineCapability } from '../capabilities/capability.js';
import { createCompositeDIDResolver } from '../did/ixo-resolver.js';
import { createLocalDIDResolver } from '../did/local-resolver.js';
import { InMemoryInvocationStore } from '../store/memory.js';
import type { DIDKeyResolver } from '../types.js';
import { createUCANValidator } from '../validator/validator.js';
import * as Lite from './index.js';

/**
 * `@ixo/ucan/lite` must write the bytes ucanto writes. Three kinds of proof:
 *
 * 1. GOLDEN: archives made by the PUBLISHED @ixo/ucan 2.4.0 for fixed inputs
 *    (golden-2.4.0.json). Ed25519 signatures are deterministic, so the lite
 *    path must give the same base64, character for character.
 * 2. LIVE: for the same key and input, this build's full client (ucanto) and
 *    the lite path are compared byte for byte, over hand-picked shapes and
 *    a seeded random sweep of caveats and facts.
 * 3. VALIDATOR: lite tokens pass `createUCANValidator` (the code path the
 *    services run), and a replay or a tampered archive is refused.
 *
 * If one of these fails, the lite path no longer matches the wire format:
 * that is a bug in `src/lite`, not a test to update.
 */

interface Golden {
  version: string;
  rootDid: `did:ixo:${string}`;
  worker: string;
  rootPrivateKey: string;
  browserPrivateKey: string;
  browserDid: string;
  grantCid: string;
  grant: string;
  invocationCid: string;
  invocation: string;
  richCid: string;
  rich: string;
}

const GOLDEN: Golden = JSON.parse(
  readFileSync(new URL('./golden-2.4.0.json', import.meta.url), 'utf8'),
);

const ROOT_PHRASE =
  'abandon ability able about above absent absorb abstract absurd abuse access accident';
const RESOURCE = 'ixo:yellowcard';

type ClientCapability = Client.Capability;
type Can = ClientCapability['can'];
type With = ClientCapability['with'];

/** The same delegation from both paths; returns both archives as base64. */
async function both(
  privateKey: string,
  did: `did:ixo:${string}` | undefined,
  input: {
    audience: string;
    capabilities: { can: Can; with: With; nb?: Lite.Capability['nb'] }[];
    expiration?: number;
    notBefore?: number;
    facts?: Lite.Fact[];
  },
) {
  const full = await Client.createDelegation({
    ...input,
    issuer: Client.parseSigner(privateKey, did),
  });
  const lite = await Lite.createDelegation({
    ...input,
    issuer: Lite.parseSigner(privateKey, did),
  });
  return { full, lite };
}

/** A small seeded generator (mulberry32), so a failure can be replayed. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (max: number) => Math.floor(next() * max);
  const pick = <T>(items: readonly T[]): T => {
    const item = items[int(items.length)];
    if (item === undefined) throw new Error('empty list');
    return item;
  };
  return { next, int, pick };
}

const INTS = [
  0,
  -0,
  1,
  23,
  24,
  255,
  256,
  65535,
  65536,
  4294967295,
  4294967296,
  Number.MAX_SAFE_INTEGER,
  -1,
  -24,
  -25,
  -256,
  -257,
  -65536,
  -65537,
  -4294967296,
  -4294967297,
  Number.MIN_SAFE_INTEGER,
  1798761600,
];
const FLOATS = [
  0.5,
  -0.5,
  1.1,
  1e21,
  -1e21,
  1.5e-7,
  2 ** 60,
  -(2 ** 60),
  1e300,
  Number.MIN_VALUE,
  Number.MAX_VALUE,
  3.141592653589793,
  123456.789,
];
const STRINGS = [
  '',
  'a',
  'yellowcard',
  'with "quotes" and \\ slash',
  'line\nbreak\ttab',
  'é',
  'ß',
  '日本語',
  '😀 emoji',
  '\u0000\u001f',
  '/',
  'ƒ∂',
  'Z',
  'aa',
  'b',
  '\ufb01',
  '\ud7ff',
  '\ue000',
  'a'.repeat(300),
];

function randomData(rng: ReturnType<typeof random>, depth: number): Lite.Data {
  const kind = rng.int(depth > 3 ? 7 : 9);
  switch (kind) {
    case 0:
      return null;
    case 1:
      return rng.next() < 0.5;
    case 2:
      return rng.pick(INTS);
    case 3:
      return rng.next() < 0.5
        ? rng.pick(FLOATS)
        : (rng.next() - 0.5) * 10 ** rng.int(20);
    case 4:
      return rng.pick(STRINGS);
    case 5:
      return Uint8Array.from({ length: rng.int(40) }, () => rng.int(256));
    case 6:
      return rng.int(2 ** 31) - 2 ** 30;
    case 7:
      return Array.from({ length: rng.int(5) }, () =>
        randomData(rng, depth + 1),
      );
    default:
      return randomMap(rng, depth + 1);
  }
}

function randomMap(
  rng: ReturnType<typeof random>,
  depth: number,
): { [key: string]: Lite.Data } {
  const map: { [key: string]: Lite.Data } = {};
  const size = rng.int(6);
  for (let i = 0; i < size; i++) {
    map[rng.pick(STRINGS) + (rng.next() < 0.3 ? String(i) : '')] = randomData(
      rng,
      depth,
    );
  }
  return map;
}

describe('@ixo/ucan/lite: keys', () => {
  it('derives the same key and DID from a mnemonic as the full client', async () => {
    const full = await Client.signerFromMnemonic(`  ${ROOT_PHRASE}\n`);
    const lite = await Lite.signerFromMnemonic(`  ${ROOT_PHRASE}\n`);
    expect(lite.privateKey).toBe(full.privateKey);
    expect(lite.did).toBe(full.did);
    expect(lite.signer.toDIDKey()).toBe(full.did);

    const asIxo = await Lite.signerFromMnemonic(ROOT_PHRASE, GOLDEN.rootDid);
    expect(asIxo.privateKey).toBe(GOLDEN.rootPrivateKey);
    expect(asIxo.did).toBe(GOLDEN.rootDid);
    expect(asIxo.signer.toDIDKey()).toBe(full.did);
  });

  it('reads keys the full client made, and the full client reads its keys', async () => {
    const made = await Lite.generateKeypair();
    expect(made.did).toMatch(/^did:key:z6Mk/);
    expect(Client.parseSigner(made.privateKey).did()).toBe(made.did);
    expect(Lite.parseSigner(made.privateKey).did()).toBe(made.did);

    const other = await Client.generateKeypair();
    expect(Lite.parseSigner(other.privateKey).did()).toBe(other.did);
    expect(Lite.parseSigner(other.privateKey, 'did:ixo:ixo1abc').did()).toBe(
      'did:ixo:ixo1abc',
    );
  });

  it('refuses a key that is not an Ed25519 private key', () => {
    expect(() => Lite.parseSigner('not a key')).toThrow(/Invalid Ed25519/);
    expect(() => Lite.parseSigner(`M${btoa('short')}`)).toThrow(
      /Invalid Ed25519/,
    );
  });
});

describe('@ixo/ucan/lite: the bytes of the published 2.4.0', () => {
  it('is checked against vectors of the published package', () => {
    expect(GOLDEN.version).toBe('2.4.0');
  });

  it('makes the same grant, invocation and caveat-heavy delegation', async () => {
    const root = Lite.parseSigner(GOLDEN.rootPrivateKey, GOLDEN.rootDid);
    const browser = Lite.parseSigner(GOLDEN.browserPrivateKey);
    expect(browser.did()).toBe(GOLDEN.browserDid);

    const grant = await Lite.createDelegation({
      issuer: root,
      audience: GOLDEN.browserDid,
      capabilities: [
        { can: 'yellowcard/offramp', with: RESOURCE },
        { can: 'yellowcard/onramp', with: RESOURCE },
      ],
      expiration: 1798761600,
      facts: [{ aud: GOLDEN.worker }],
    });
    expect(grant.cid.toString()).toBe(GOLDEN.grantCid);
    expect(await Lite.serializeDelegation(grant)).toBe(GOLDEN.grant);

    const invocation = await Lite.createInvocation({
      issuer: browser,
      audience: GOLDEN.worker,
      capability: { can: 'yellowcard/offramp', with: RESOURCE },
      proofs: [grant],
      expiration: 1798761900,
      facts: [{ nonce: '6f1c1d3e-0b7a-4f39-9a52-3d1f0c2b7e11' }],
    });
    expect(invocation.cid.toString()).toBe(GOLDEN.invocationCid);
    expect(await Lite.serializeInvocation(invocation)).toBe(GOLDEN.invocation);

    // The same invocation from the grant as it is stored (base64 CAR).
    const stored = await Lite.createInvocation({
      issuer: browser,
      audience: GOLDEN.worker,
      capability: { can: 'yellowcard/offramp', with: RESOURCE },
      proofs: [Lite.parseDelegation(GOLDEN.grant)],
      expiration: 1798761900,
      facts: [{ nonce: '6f1c1d3e-0b7a-4f39-9a52-3d1f0c2b7e11' }],
    });
    expect(await Lite.serializeInvocation(stored)).toBe(GOLDEN.invocation);

    const rich = await Lite.createDelegation({
      issuer: browser,
      audience: 'did:ixo:ixo1oracle',
      capabilities: [
        {
          can: 'Mcp/Call',
          with: 'ixo:oracle:abc',
          nb: {
            limit: 5,
            ratio: 0.25,
            big: 1e21,
            neg: -7,
            tags: ['a', 'é', '日本'],
            on: true,
            none: null,
            raw: new Uint8Array([0, 1, 254, 255]),
            nested: { z: 1, aa: 2, a: 3 },
          },
        },
      ],
      notBefore: 1700000000,
      proofs: [grant],
    });
    expect(rich.cid.toString()).toBe(GOLDEN.richCid);
    expect(await Lite.serializeDelegation(rich)).toBe(GOLDEN.rich);
  });

  it('reads the published archives back', () => {
    const grant = Lite.parseDelegation(GOLDEN.grant);
    expect(grant.cid.toString()).toBe(GOLDEN.grantCid);
    expect(Lite.getDelegationCid(GOLDEN.grant)).toBe(GOLDEN.grantCid);
    expect(grant.issuer).toBe(GOLDEN.rootDid);
    expect(grant.audience).toBe(GOLDEN.browserDid);
    expect(grant.expiration).toBe(1798761600);
    expect(grant.notBefore).toBeUndefined();
    expect(grant.capabilities).toEqual([
      { can: 'yellowcard/offramp', with: RESOURCE },
      { can: 'yellowcard/onramp', with: RESOURCE },
    ]);
    expect(grant.facts).toEqual([{ aud: GOLDEN.worker }]);
    expect(grant.proofs).toEqual([]);

    const invocation = Lite.parseDelegation(GOLDEN.invocation);
    expect(invocation.cid.toString()).toBe(GOLDEN.invocationCid);
    expect(invocation.issuer).toBe(GOLDEN.browserDid);
    expect(invocation.audience).toBe(GOLDEN.worker);
    expect(invocation.proofs.map(String)).toEqual([GOLDEN.grantCid]);

    const rich = Lite.parseDelegation(GOLDEN.rich);
    expect(rich.expiration).toBe(Infinity);
    expect(rich.notBefore).toBe(1700000000);
    expect(rich.capabilities[0]).toMatchObject({ can: 'mcp/call' });
  });
});

describe('@ixo/ucan/lite: the bytes of the full client, live', () => {
  it('matches for every shape of delegation', async () => {
    const root = await Client.signerFromMnemonic(ROOT_PHRASE);
    const audience = (await Client.generateKeypair()).did;
    const cases: Parameters<typeof both>[2][] = [
      { audience, capabilities: [{ can: 'a/b', with: 'x:y' }] },
      {
        audience: 'did:web:example.com',
        capabilities: [{ can: '*', with: 'ucan:*' }],
        expiration: 1,
      },
      {
        audience: 'did:ixo:ixo1abc',
        capabilities: [
          { can: 'Store/ADD', with: 'https://example.com/a?b=c#d' },
          { can: 'store/*', with: 'mailto:someone@example.com', nb: {} },
        ],
        expiration: 4102444800,
        notBefore: 1,
        facts: [{}, { a: [1, [2, [3]]] }, { '': '' }],
      },
      {
        audience,
        capabilities: [{ can: 'a/b', with: 'x:y', nb: { nbf: 0 } }],
        // 0 is left out of the bytes, as ucanto leaves it out.
        notBefore: 0,
        facts: [],
      },
    ];
    for (const did of [undefined, GOLDEN.rootDid] as const) {
      for (const input of cases) {
        const { full, lite } = await both(root.privateKey, did, input);
        expect(lite.bytes).toEqual(new Uint8Array(full.bytes));
        expect(lite.cid.toString()).toBe(full.cid.toString());
        expect(await Lite.serializeDelegation(lite)).toBe(
          await Client.serializeDelegation(full),
        );
      }
    }
  });

  it('matches over a seeded sweep of caveats and facts', async () => {
    const { privateKey } = await Client.signerFromMnemonic(ROOT_PHRASE);
    const rng = random(20261219);
    for (let round = 0; round < 300; round++) {
      const input = {
        audience: rng.next() < 0.5 ? GOLDEN.browserDid : 'did:web:a.example',
        capabilities: [
          {
            can: 'sweep/run' as const,
            with: 'ixo:sweep' as const,
            nb: randomMap(rng, 0),
          },
        ],
        expiration: rng.next() < 0.2 ? undefined : rng.int(2 ** 32),
        facts: Array.from({ length: rng.int(3) }, () => randomMap(rng, 0)),
      };
      const { full, lite } = await both(privateKey, undefined, input);
      expect(Buffer.from(lite.bytes).toString('hex'), `round ${round}`).toBe(
        Buffer.from(full.bytes).toString('hex'),
      );
    }
  });

  it('matches for an invocation behind a chain of proofs, in every mix', async () => {
    const root = await Client.signerFromMnemonic(ROOT_PHRASE, GOLDEN.rootDid);
    const alice = await Client.generateKeypair();
    const bob = await Client.generateKeypair();
    const capability = { can: 'yellowcard/offramp', with: RESOURCE } as const;

    const fullFirst = await Client.createDelegation({
      issuer: root.signer,
      audience: alice.did,
      capabilities: [capability],
      expiration: 4102444800,
    });
    const liteFirst = await Lite.createDelegation({
      issuer: Lite.parseSigner(root.privateKey, GOLDEN.rootDid),
      audience: alice.did,
      capabilities: [capability],
      expiration: 4102444800,
    });
    const fullSecond = await Client.createDelegation({
      issuer: alice.signer,
      audience: bob.did,
      capabilities: [capability],
      proofs: [fullFirst],
    });
    // A lite delegation whose proof is a ucanto Delegation.
    const liteSecond = await Lite.createDelegation({
      issuer: Lite.parseSigner(alice.privateKey),
      audience: bob.did,
      capabilities: [capability],
      proofs: [fullFirst],
    });
    expect(await Lite.serializeDelegation(liteSecond)).toBe(
      await Client.serializeDelegation(fullSecond),
    );

    const options = {
      audience: 'did:web:worker.example',
      capability,
      expiration: 4102444700,
      facts: [{ nonce: 'n-1' }],
    };
    const expected = await Client.serializeInvocation(
      await Client.createInvocation({
        ...options,
        issuer: bob.signer,
        proofs: [fullSecond, fullFirst],
      }),
    );
    const bobLite = Lite.parseSigner(bob.privateKey);
    const mixes: Lite.ProofLike[][] = [
      [liteSecond, liteFirst],
      [fullSecond, fullFirst],
      [liteSecond, fullFirst],
      [
        Lite.parseDelegation(await Client.serializeDelegation(fullSecond)),
        Lite.parseDelegation(await Lite.serializeDelegation(liteFirst)),
      ],
    ];
    for (const proofs of mixes) {
      const invocation = await Lite.createInvocation({
        ...options,
        issuer: bobLite,
        proofs,
      });
      expect(await Lite.serializeInvocation(invocation)).toBe(expected);
    }

    // And the other way: the full client builds on a lite archive.
    const viaLite = await Client.serializeInvocation(
      await Client.createInvocation({
        ...options,
        issuer: bob.signer,
        proofs: [
          await Client.parseDelegation(
            await Lite.serializeDelegation(liteSecond),
          ),
          await Client.parseDelegation(
            await Lite.serializeDelegation(liteFirst),
          ),
        ],
      }),
    );
    expect(viaLite).toBe(expected);
    expect(
      await Client.getDelegationCid(await Lite.serializeDelegation(liteSecond)),
    ).toBe(liteSecond.cid.toString());
  });

  it('accepts any signer of the right shape', async () => {
    const { privateKey, did } = await Client.generateKeypair();
    const inner = Lite.parseSigner(privateKey);
    const signed: Uint8Array[] = [];
    const lite = await Lite.createDelegation({
      issuer: {
        did: () => did,
        sign: async (payload) => {
          signed.push(payload);
          return inner.sign(payload);
        },
      },
      audience: 'did:web:a.example',
      capabilities: [{ can: 'a/b', with: 'x:y' }],
    });
    const full = await Client.createDelegation({
      issuer: Client.parseSigner(privateKey),
      audience: 'did:web:a.example',
      capabilities: [{ can: 'a/b', with: 'x:y' }],
    });
    expect(signed).toHaveLength(1);
    expect(lite.cid.toString()).toBe(full.cid.toString());
  });
});

describe('@ixo/ucan/lite: input it refuses', () => {
  const make = async (
    change: Partial<Parameters<typeof Lite.createDelegation>[0]>,
  ) => {
    const { signer } = await Lite.signerFromMnemonic(ROOT_PHRASE);
    return Lite.createDelegation({
      issuer: signer,
      audience: GOLDEN.browserDid,
      capabilities: [{ can: 'a/b', with: 'x:y' }],
      ...change,
    });
  };

  it('refuses what the full client refuses', async () => {
    await expect(make({ audience: 'not-a-did' })).rejects.toThrow(/did:/);
    await expect(make({ audience: 'did:key:zNotAKey' })).rejects.toThrow();
    await expect(make({ expiration: 1.5 })).rejects.toThrow(/integer/);
    await expect(make({ notBefore: 1.5 })).rejects.toThrow(/integer/);
    await expect(
      make({ capabilities: [{ can: 'nosegment', with: 'x:y' }] }),
    ).rejects.toThrow(/path segment/);
    await expect(
      make({ capabilities: [{ can: 'a/b', with: 'not a uri' }] }),
    ).rejects.toThrow(/valid URI/);
    await expect(
      make({ capabilities: [{ can: 'a/b', with: 'x:y', nb: { n: NaN } }] }),
    ).rejects.toThrow(/NaN/);
  });

  it('refuses values it cannot write exactly, with a clear error', async () => {
    const odd: unknown[] = [new Date(0), new Map(), 10n, new Uint16Array(2)];
    for (const value of odd) {
      const fact: object = { value };
      await expect(
        // @ts-expect-error -- not `Data`: the point of the test
        make({ facts: [fact] }),
      ).rejects.toThrow(/cannot encode/);
    }
    const loop: { [key: string]: Lite.Data } = {};
    loop.self = loop;
    await expect(make({ facts: [loop] })).rejects.toThrow(/too deeply/);
  });

  it('refuses an archive that is not one', () => {
    expect(() => Lite.parseDelegation('AAAA')).toThrow(/Failed to parse/);
    expect(() => Lite.parseDelegation(new Uint8Array(0))).toThrow(
      /Failed to parse/,
    );
  });
});

describe('@ixo/ucan/lite: accepted by the validator', () => {
  const WORKER = 'did:web:test.yellowcard.worker.ixo.earth';

  /** The YellowCard worker's validation: any root, did:ixo resolved to its key. */
  async function validator(rootDid: string, rootKey: `did:key:${string}`) {
    const server = await Client.signerFromMnemonic('worker service key');
    const local = createLocalDIDResolver();
    local.register(WORKER, server.did.replace('did:key:', ''));
    const ixo: DIDKeyResolver = async (did) =>
      did === rootDid
        ? { ok: [rootKey] }
        : {
            error: { name: 'DIDKeyResolutionError', did, message: 'not found' },
          };
    return createUCANValidator({
      serverDid: WORKER,
      rootIssuers: ['*'],
      didResolver: createCompositeDIDResolver([local, ixo]),
      invocationStore: new InMemoryInvocationStore(),
    });
  }

  const Offramp = defineCapability({
    can: 'yellowcard/offramp',
    protocol: 'ixo:',
  });

  it('a lite grant and a lite invocation pass; a replay does not', async () => {
    const now = Math.floor(Date.now() / 1000);
    const root = await Lite.signerFromMnemonic(ROOT_PHRASE, GOLDEN.rootDid);
    const browser = await Lite.generateKeypair();
    const grant = await Lite.createDelegation({
      issuer: root.signer,
      audience: browser.did,
      capabilities: [
        { can: 'yellowcard/offramp', with: RESOURCE },
        { can: 'yellowcard/onramp', with: RESOURCE },
      ],
      expiration: now + 3600,
      facts: [{ aud: WORKER }],
    });
    // Stored as base64, read back, then used: what a browser does.
    const stored = Lite.parseDelegation(await Lite.serializeDelegation(grant));
    const token = await Lite.serializeInvocation(
      await Lite.createInvocation({
        issuer: Lite.parseSigner(browser.privateKey),
        audience: WORKER,
        capability: { can: 'yellowcard/offramp', with: RESOURCE },
        proofs: [stored],
        expiration: now + 300,
        facts: [{ nonce: crypto.randomUUID() }],
      }),
    );

    const check = await validator(GOLDEN.rootDid, root.signer.toDIDKey());
    const result = await check.validate(token, Offramp, RESOURCE);
    expect(result.error).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(result.invoker).toBe(browser.did);
    expect(result.proofChain).toEqual([GOLDEN.rootDid, browser.did]);
    expect(result.capability).toMatchObject({
      can: 'yellowcard/offramp',
      with: RESOURCE,
    });

    const replay = await check.validate(token, Offramp, RESOURCE);
    expect(replay.ok).toBe(false);
  });

  it('a lite invocation signed by the wrong key, or changed, is refused', async () => {
    const now = Math.floor(Date.now() / 1000);
    const root = await Lite.signerFromMnemonic(ROOT_PHRASE, GOLDEN.rootDid);
    const browser = await Lite.generateKeypair();
    const stranger = await Lite.generateKeypair();
    const grant = await Lite.createDelegation({
      issuer: root.signer,
      audience: browser.did,
      capabilities: [{ can: 'yellowcard/offramp', with: RESOURCE }],
      expiration: now + 3600,
    });
    const invoke = (issuer: Lite.LiteSigner) =>
      Lite.createInvocation({
        issuer,
        audience: WORKER,
        capability: { can: 'yellowcard/offramp', with: RESOURCE },
        proofs: [grant],
        expiration: now + 300,
      });
    const check = await validator(GOLDEN.rootDid, root.signer.toDIDKey());

    const wrongKey = await Lite.serializeInvocation(
      await invoke(stranger.signer),
    );
    expect((await check.validate(wrongKey, Offramp, RESOURCE)).ok).toBe(false);

    const archive = await (await invoke(browser.signer)).archive();
    const at = archive.length - 5;
    archive[at] = (archive[at] ?? 0) ^ 0xff;
    const tampered = Buffer.from(archive).toString('base64');
    expect((await check.validate(tampered, Offramp, RESOURCE)).ok).toBe(false);

    // The root's did:ixo resolving to another key: the grant is not the root's.
    const other = await validator(GOLDEN.rootDid, stranger.signer.toDIDKey());
    const good = await Lite.serializeInvocation(await invoke(browser.signer));
    expect((await other.validate(good, Offramp, RESOURCE)).ok).toBe(false);
    expect((await check.validate(good, Offramp, RESOURCE)).ok).toBe(true);
  });
});

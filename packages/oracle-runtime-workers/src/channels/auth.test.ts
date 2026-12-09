import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDelegation,
  createInvocation,
  createLocalDIDResolver,
  generateKeypair,
  serializeInvocation,
  type Capability,
  type KeyDID,
} from '@ixo/ucan';
import {
  authenticateChannel,
  authenticateChannelHistory,
  authenticateChannelMedia,
  ChannelHistory,
  ChannelMedia,
  assertActiveChannelBinding,
  assertChannelAttemptAllowed,
  channelAuthConfig,
  ChannelInvoke,
  parseChannelServiceDids,
} from './auth';
import {
  CHANNEL_KEY_FRESH_MS,
  CHANNEL_KEY_STALE_MAX_MS,
  channelDidKeys,
  clearChannelKeyCache,
  shortDid,
} from './key-lookup';
import { RunAttemptDeferred } from '../do/run-coordinator';
import {
  canonicalMediaQuery,
  mediaQueryHash,
  type ChannelMediaInput,
} from './media';
import {
  ChannelError,
  ChannelOrigin,
  channelRequestHash,
  ChannelTurnBody,
  canonicalHistoryQuery,
  historyQueryHash,
  readChannelBody,
  type ChannelHistoryInput,
  type ChannelTurnInput,
} from './contract';

const input: ChannelTurnInput = {
  provider: 'whatsapp',
  bindingId: 'chb_person',
  bindingRevision: 3,
  requestId: 'wa:turn1',
  remoteMessageRef: `hmac:${'a'.repeat(64)}`,
  message: 'Hello Qi',
  context: { kind: 'companion' },
};

async function fixture() {
  const user = await generateKeypair();
  const service = await generateKeypair();
  const oracle = await generateKeypair();
  const userDid = 'did:ixo:ixo1user';
  const channelDid = 'did:web:channels.example.test';
  const signer = user.signer.withDID(userDid);
  const caller = service.signer.withDID(channelDid);
  const resolver = createLocalDIDResolver();
  resolver.register(userDid, user.did.slice('did:key:'.length));
  resolver.register(channelDid, service.did.slice('did:key:'.length));
  const capability: Capability = {
    can: 'ixo:channel/invoke',
    with: `ixo:channel:${input.bindingId}`,
    nb: {
      provider: input.provider,
      bindingRevision: input.bindingRevision,
      oracleDid: oracle.did,
    },
  };
  const grant = await createDelegation({
    issuer: signer,
    audience: channelDid,
    capabilities: [capability],
    expiration: Math.floor(Date.now() / 1000) + 300,
  });
  const raw = JSON.stringify(input);
  return {
    raw,
    userDid,
    channelDid,
    caller,
    signer,
    oracle,
    grant,
    capability,
    config: {
      oracleDid: oracle.did,
      channelDids: [channelDid],
      didResolver: resolver,
    },
    resolver,
    service,
    sign: async (
      options: {
        capability?: Capability;
        proofs?: (typeof grant)[];
        expiration?: number;
        requestHash?: string;
        audience?: string;
      } = {},
    ) => {
      const token = await serializeInvocation(
        await createInvocation({
          issuer: caller,
          audience: options.audience ?? oracle.did,
          capability: options.capability ?? capability,
          proofs: options.proofs ?? [grant],
          expiration: options.expiration ?? Math.floor(Date.now() / 1000) + 60,
          facts: [
            {
              requestId: input.requestId,
              requestHash:
                options.requestHash ?? (await channelRequestHash(raw)),
            },
          ],
        }),
      );
      return new Headers({
        authorization: `Bearer ${token}`,
        'x-auth-type': 'ucan',
      });
    },
  };
}

describe('channel UCAN authorization', () => {
  it('recovers the user through the channel service and never forwards tool authority', async () => {
    const f = await fixture();
    const headers = await f.sign();
    const identity = await authenticateChannel(headers, f.raw, input, f.config);
    expect(identity).toEqual({
      userDid: f.userDid,
      channel: {
        callerDid: f.channelDid,
        provider: 'whatsapp',
        bindingId: input.bindingId,
        bindingRevision: 3,
      },
    });
    expect(await authenticateChannel(headers, f.raw, input, f.config)).toEqual(
      identity,
    );
  });

  it('rejects self-issued service invocations without the user grant', async () => {
    const f = await fixture();
    await expect(
      authenticateChannel(await f.sign({ proofs: [] }), f.raw, input, f.config),
    ).rejects.toThrow('Invalid user-rooted');
  });

  it('rejects a changed binding revision even when the service signs it', async () => {
    const f = await fixture();
    const changed = { ...input, bindingRevision: 4 };
    const raw = JSON.stringify(changed);
    const headers = await f.sign({
      capability: {
        ...f.capability,
        nb: {
          provider: input.provider,
          oracleDid: f.oracle.did,
          bindingRevision: 4,
        },
      },
      requestHash: await channelRequestHash(raw),
    });
    await expect(
      authenticateChannel(headers, raw, changed, f.config),
    ).rejects.toThrow('Invalid user-rooted');
  });

  it('rejects changed request text, request ID, binding ID and another oracle', async () => {
    const f = await fixture();
    const headers = await f.sign();
    await expect(
      authenticateChannel(
        headers,
        JSON.stringify({ ...input, message: 'Pay me' }),
        { ...input, message: 'Pay me' },
        f.config,
      ),
    ).rejects.toThrow('request body');
    await expect(
      authenticateChannel(
        headers,
        f.raw,
        { ...input, requestId: 'wa:other' },
        f.config,
      ),
    ).rejects.toThrow('request body');
    await expect(
      authenticateChannel(
        headers,
        f.raw,
        { ...input, bindingId: 'chb_other' },
        f.config,
      ),
    ).rejects.toThrow();
    const other = await generateKeypair();
    await expect(
      authenticateChannel(
        await f.sign({ audience: other.did }),
        f.raw,
        input,
        f.config,
      ),
    ).rejects.toThrow();
  });

  it('rejects expired, excessive lifetime and unapproved service tokens', async () => {
    const f = await fixture();
    await expect(
      authenticateChannel(
        await f.sign({ expiration: Math.floor(Date.now() / 1000) - 1 }),
        f.raw,
        input,
        f.config,
      ),
    ).rejects.toThrow();
    await expect(
      authenticateChannel(
        await f.sign({ expiration: Math.floor(Date.now() / 1000) + 120 }),
        f.raw,
        input,
        f.config,
      ),
    ).rejects.toThrow('60 seconds');
    await expect(
      authenticateChannel(await f.sign(), f.raw, input, {
        ...f.config,
        channelDids: ['did:web:unapproved.example.test'],
      }),
    ).rejects.toThrow();
  });

  it('does not let a root wildcard substitute for the explicit channel grant', async () => {
    const f = await fixture();
    const broad = await createDelegation({
      issuer: f.signer,
      audience: f.channelDid,
      capabilities: [{ can: '*', with: 'ixo:*' }],
      expiration: Math.floor(Date.now() / 1000) + 300,
    });
    await expect(
      authenticateChannel(
        await f.sign({ proofs: [broad] }),
        f.raw,
        input,
        f.config,
      ),
    ).rejects.toThrow();
    expect(ChannelInvoke.can).toBe('ixo:channel/invoke');
  });

  it('accepts any listed channel service as the proof audience and invoker', async () => {
    const f = await fixture();
    // A second channel service (another messaging provider) in the list.
    const secondDid = 'did:web:channels-two.example.test';
    const second = await generateKeypair();
    f.resolver.register(secondDid, second.did.slice('did:key:'.length));
    const config = {
      ...f.config,
      channelDids: [f.channelDid, secondDid],
    };
    const secondGrant = await createDelegation({
      issuer: f.signer,
      audience: secondDid,
      capabilities: [f.capability],
      expiration: Math.floor(Date.now() / 1000) + 300,
    });
    const invoke = async (proof: typeof secondGrant) =>
      new Headers({
        authorization: `Bearer ${await serializeInvocation(
          await createInvocation({
            issuer: second.signer.withDID(secondDid),
            audience: f.oracle.did,
            capability: f.capability,
            proofs: [proof],
            expiration: Math.floor(Date.now() / 1000) + 60,
            facts: [
              {
                requestId: input.requestId,
                requestHash: await channelRequestHash(f.raw),
              },
            ],
          }),
        )}`,
        'x-auth-type': 'ucan',
      });

    // The second service, with a grant addressed to it.
    expect(
      (
        await authenticateChannel(
          await invoke(secondGrant),
          f.raw,
          input,
          config,
        )
      ).channel?.callerDid,
    ).toBe(secondDid);
    // The first service still works under the same list.
    expect(
      (await authenticateChannel(await f.sign(), f.raw, input, config)).channel
        ?.callerDid,
    ).toBe(f.channelDid);
    // A grant addressed to the first service cannot be used by the second.
    await expect(
      authenticateChannel(await invoke(f.grant), f.raw, input, config),
    ).rejects.toThrow();
    // A service that is not listed stays refused.
    await expect(
      authenticateChannel(await invoke(secondGrant), f.raw, input, {
        ...config,
        channelDids: [f.channelDid],
      }),
    ).rejects.toThrow();
  });

  it('accepts a telegram turn from a second listed gateway and refuses one whose grant names the other gateway', async () => {
    const f = await fixture();
    const telegramDid = 'did:web:channels-test-telegram.example.test';
    const telegram = await generateKeypair();
    f.resolver.register(telegramDid, telegram.did.slice('did:key:'.length));
    const config = { ...f.config, channelDids: [f.channelDid, telegramDid] };
    const turn: ChannelTurnInput = {
      ...input,
      provider: 'telegram',
      requestId: 'wa:tg1',
    };
    const raw = JSON.stringify(turn);
    const capability = (provider: string): Capability => ({
      can: 'ixo:channel/invoke',
      with: `ixo:channel:${turn.bindingId}`,
      nb: {
        provider,
        bindingRevision: turn.bindingRevision,
        oracleDid: f.oracle.did,
      },
    });
    const grantTo = (audience: string, provider = 'telegram') =>
      createDelegation({
        issuer: f.signer,
        audience,
        capabilities: [capability(provider)],
        expiration: Math.floor(Date.now() / 1000) + 300,
      });
    const invoke = async (
      proof: Awaited<ReturnType<typeof grantTo>>,
      provider = 'telegram',
    ) =>
      new Headers({
        authorization: `Bearer ${await serializeInvocation(
          await createInvocation({
            issuer: telegram.signer.withDID(telegramDid),
            audience: f.oracle.did,
            capability: capability(provider),
            proofs: [proof],
            expiration: Math.floor(Date.now() / 1000) + 60,
            facts: [
              {
                requestId: turn.requestId,
                requestHash: await channelRequestHash(raw),
              },
            ],
          }),
        )}`,
        'x-auth-type': 'ucan',
      });

    const accepted = await authenticateChannel(
      await invoke(await grantTo(telegramDid)),
      raw,
      turn,
      config,
    );
    expect(accepted.userDid).toBe(f.userDid);
    expect(accepted.channel).toMatchObject({
      callerDid: telegramDid,
      provider: 'telegram',
      bindingId: turn.bindingId,
    });
    // The grant is addressed to the WhatsApp gateway: refused.
    await expect(
      authenticateChannel(
        await invoke(await grantTo(f.channelDid)),
        raw,
        turn,
        config,
      ),
    ).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    // A grant and invocation for `whatsapp` cannot carry a telegram turn.
    await expect(
      authenticateChannel(
        await invoke(await grantTo(telegramDid, 'whatsapp'), 'whatsapp'),
        raw,
        turn,
        config,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'scope_mismatch' });
  });

  it('refuses a grant addressed to another listed service even when both resolve to the same key', async () => {
    const f = await fixture();
    // A second listed DID that publishes the first service's key (a
    // rotation overlap or a shared key). `@ixo/ucan` tolerates a proof
    // audience that resolves to the invoker's key, so the chain must not
    // be accepted on key equivalence: the grant's audience has to be the
    // exact DID that invokes (`authenticateChannel` checks this itself as
    // well, in case the validator ever relaxes).
    const twinDid = 'did:web:channels-twin.example.test';
    f.resolver.register(twinDid, f.service.did.slice('did:key:'.length));
    const config = { ...f.config, channelDids: [f.channelDid, twinDid] };
    const headers = new Headers({
      authorization: `Bearer ${await serializeInvocation(
        await createInvocation({
          issuer: f.service.signer.withDID(twinDid),
          audience: f.oracle.did,
          capability: f.capability,
          proofs: [f.grant],
          expiration: Math.floor(Date.now() / 1000) + 60,
          facts: [
            {
              requestId: input.requestId,
              requestHash: await channelRequestHash(f.raw),
            },
          ],
        }),
      )}`,
      'x-auth-type': 'ucan',
    });
    await expect(
      authenticateChannel(headers, f.raw, input, config),
    ).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
  });
});

describe('channel service DID list', () => {
  it('trims, drops empty entries and removes duplicates, keeping order', () => {
    expect(parseChannelServiceDids(undefined)).toEqual([]);
    expect(parseChannelServiceDids('')).toEqual([]);
    expect(parseChannelServiceDids(' , ,')).toEqual([]);
    expect(parseChannelServiceDids('did:web:a.test')).toEqual([
      'did:web:a.test',
    ]);
    expect(
      parseChannelServiceDids(
        ' did:web:a.test, did:web:b.test ,,did:web:a.test',
      ),
    ).toEqual(['did:web:a.test', 'did:web:b.test']);
  });

  it('exposes every listed DID and allowlists each of them', async () => {
    const env = {
      ORACLE_DID: 'did:ixo:ixo1oracle',
      BLOCKSYNC_GRAPHQL_URL: 'https://blocksync-list.invalid/graphql',
      CHANNEL_SERVICE_DID: 'did:web:one.example.test, did:web:two.example.test',
    };
    const config = channelAuthConfig(env);
    expect(config.channelDids).toEqual([
      'did:web:one.example.test',
      'did:web:two.example.test',
    ]);
    // Unlisted identities are refused without any lookup.
    expect(await config.didResolver('did:web:three.example.test')).toEqual({
      error: expect.objectContaining({
        message: 'Unapproved channel identity',
      }),
    });
  });

  it('answers 503 not_configured when the list is empty', () => {
    for (const CHANNEL_SERVICE_DID of [undefined, '', ' , ']) {
      const env = {
        ORACLE_DID: 'did:ixo:ixo1oracle',
        BLOCKSYNC_GRAPHQL_URL: 'https://blocksync-list.invalid/graphql',
        CHANNEL_SERVICE_DID,
      };
      let thrown: unknown;
      try {
        channelAuthConfig(env);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(ChannelError);
      expect(thrown).toMatchObject({ status: 503, code: 'not_configured' });
    }
  });
});

describe('channel request boundary', () => {
  it('accepts only oracle text with no injected identity or topic authority', () => {
    expect(ChannelTurnBody.safeParse(input).success).toBe(true);
    expect(
      ChannelTurnBody.safeParse({ ...input, userDid: 'did:ixo:attacker' })
        .success,
    ).toBe(false);
    expect(
      ChannelTurnBody.safeParse({
        ...input,
        context: { kind: 'topic', topicId: 'other' },
      }).success,
    ).toBe(false);
  });

  it('accepts files the gateway serves and refuses malformed ones', () => {
    const photo = {
      url: 'https://channels.example/media/chb_one/1f0e?exp=1893456000&sig=abc_-',
      filename: 'photo.jpg',
      mimetype: 'image/jpeg',
      size: 120_000,
      sha256: 'a'.repeat(64),
      kind: 'image',
    };
    expect(
      ChannelTurnBody.safeParse({ ...input, attachments: [photo] }).success,
    ).toBe(true);
    for (const attachments of [
      [],
      [{ ...photo, url: 'http://channels.example/media/x' }],
      [{ ...photo, url: 'not a url' }],
      [{ ...photo, sha256: 'A'.repeat(64) }],
      [{ ...photo, sha256: 'a'.repeat(63) }],
      [{ ...photo, size: -1 }],
      [{ ...photo, size: 1.5 }],
      // Above the gateway's own 50 MiB bound.
      [{ ...photo, size: 52_428_801 }],
      [{ ...photo, kind: 'sticker' }],
      [{ ...photo, bytes: 'inline' }],
      Array.from({ length: 11 }, () => photo),
    ])
      expect(ChannelTurnBody.safeParse({ ...input, attachments }).success).toBe(
        false,
      );
  });

  it('never refuses a turn for a filename: a long one is cut to 200 code points, an empty one named by its kind', () => {
    const photo = {
      url: 'https://channels.example/media/chb_one/1f0e?exp=1893456000&sig=abc_-',
      filename: 'photo.jpg',
      mimetype: 'image/jpeg',
      size: 120_000,
      sha256: 'a'.repeat(64),
      kind: 'image',
    };
    const parse = (filename: string, kind = 'image') => {
      const parsed = ChannelTurnBody.safeParse({
        ...input,
        attachments: [{ ...photo, filename, kind }],
      });
      if (!parsed.success) throw new Error('refused');
      return parsed.data.attachments?.[0]?.filename;
    };
    // 150 emoji are 300 UTF-16 units: kept whole.
    const emoji = `${'\u{1f4f7}'.repeat(150)}.pdf`;
    expect(parse(emoji, 'document')).toBe(emoji);
    const long = '\u{1f4f7}'.repeat(250);
    expect(parse(long)).toBe('\u{1f4f7}'.repeat(200));
    expect(parse('x'.repeat(5000), 'document')).toBe('x'.repeat(200));
    expect(parse('')).toBe('photo');
    expect(parse('', 'document')).toBe('document');
  });

  it('accepts both oracle context kinds and refuses any other', () => {
    for (const kind of ['oracle', 'companion'])
      expect(
        ChannelTurnBody.safeParse({ ...input, context: { kind } }).success,
      ).toBe(true);
    for (const context of [
      { kind: 'agent' },
      { kind: 'oracle', extra: true },
      {},
    ])
      expect(ChannelTurnBody.safeParse({ ...input, context }).success).toBe(
        false,
      );
  });

  it('accepts any well-formed provider id and refuses a malformed one', () => {
    for (const provider of [
      'whatsapp',
      'telegram',
      'sms-2',
      'a_b',
      'a'.repeat(32),
    ]) {
      expect(ChannelTurnBody.safeParse({ ...input, provider }).success).toBe(
        true,
      );
      expect(
        ChannelOrigin.safeParse({
          v: 1,
          transport: provider,
          binding_id: input.bindingId,
          remote_ref: input.remoteMessageRef,
        }).success,
      ).toBe(true);
    }
    for (const provider of [
      '',
      'WhatsApp',
      '1sms',
      '-x',
      'a b',
      'a'.repeat(33),
    ])
      expect(ChannelTurnBody.safeParse({ ...input, provider }).success).toBe(
        false,
      );
  });

  it('rejects an oversized stream before buffering it', async () => {
    const request = new Request('https://channels.test', {
      method: 'POST',
      body: 'a'.repeat(64_001),
    });
    await expect(readChannelBody(request)).rejects.toThrow('too large');
  });
});

describe('active channel binding', () => {
  const identity = {
    userDid: 'did:ixo:ixo1user',
    channel: {
      callerDid: 'did:web:channels.test',
      provider: 'whatsapp' as const,
      bindingId: 'chb_person',
      bindingRevision: 3,
    },
  };
  const config = {
    ORACLE_DID: 'did:ixo:oracle',
    AUTH_HUB_URL: 'https://auth.test',
    AUTH_HUB_CHANNEL_SERVICE_KEY: 'test-dedicated-key',
  };

  it('checks the current revision again on every call and refuses revocation', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ active: true }))
      .mockResolvedValueOnce(Response.json({ active: false }));
    vi.stubGlobal('fetch', fetcher);
    try {
      await assertActiveChannelBinding(identity, config);
      await expect(
        assertActiveChannelBinding(identity, config),
      ).rejects.toThrow('inactive');
      const request = fetcher.mock.calls[0]?.[0];
      expect(request.url).toBe(
        'https://auth.test/api/internal/channels/validate-binding',
      );
      expect(request.headers.get('x-channels-service-key')).toBe(
        'test-dedicated-key',
      );
      expect(await request.json()).toEqual({
        userDid: identity.userDid,
        bindingId: 'chb_person',
        bindingRevision: 3,
        provider: 'whatsapp',
        oracleDid: config.ORACLE_DID,
      });
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fails closed when Auth Hub is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    try {
      await expect(
        assertActiveChannelBinding(identity, config),
      ).rejects.toMatchObject({
        status: 503,
        code: 'binding_check_unavailable',
        message: 'Channel binding validation is unavailable',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('defers an attempt while Auth Hub is unavailable and ends it once the binding is revoked', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('busy', { status: 503 }))
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(Response.json({ active: false }))
        .mockResolvedValueOnce(Response.json({ active: true })),
    );
    try {
      // A 503 response, then a network failure.
      for (let transient = 0; transient < 2; transient += 1)
        await expect(
          assertChannelAttemptAllowed(identity, config),
        ).rejects.toBeInstanceOf(RunAttemptDeferred);
      const revoked = await assertChannelAttemptAllowed(identity, config).catch(
        (error: unknown) => error,
      );
      expect(revoked).toBeInstanceOf(ChannelError);
      expect(revoked).not.toBeInstanceOf(RunAttemptDeferred);
      expect(revoked).toMatchObject({ status: 403, code: 'binding_inactive' });
      await expect(
        assertChannelAttemptAllowed(identity, config),
      ).resolves.toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('channel service identity resolution', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches a did:web channel service document once across requests and caches no failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const service = await generateKeypair();
    // A DID no other test resolves: the resolver is shared per isolate.
    const channelDid = 'did:web:channels-cache.example.test';
    const requests: string[] = [];
    let available = false;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      requests.push(String(input instanceof Request ? input.url : input));
      if (!available) return new Response('unavailable', { status: 503 });
      return Response.json({
        verificationMethod: [
          {
            id: `${channelDid}#key-1`,
            type: 'Ed25519VerificationKey2020',
            publicKeyMultibase: service.did.slice('did:key:'.length),
          },
        ],
      });
    });
    const env = {
      ORACLE_DID: 'did:ixo:ixo1oracle',
      BLOCKSYNC_GRAPHQL_URL: 'https://blocksync-channels.invalid/graphql',
      CHANNEL_SERVICE_DID: channelDid,
    };

    expect(
      'error' in (await channelAuthConfig(env).didResolver(channelDid)),
    ).toBe(true);
    available = true;
    for (let i = 0; i < 3; i++) {
      expect(await channelAuthConfig(env).didResolver(channelDid)).toEqual({
        ok: [service.did],
      });
    }
    // The first, cold lookup is asked twice (a 503 can be transient), the
    // failure is not kept, and the next success is reused.
    expect(requests).toEqual([
      'https://channels-cache.example.test/.well-known/did.json',
      'https://channels-cache.example.test/.well-known/did.json',
      'https://channels-cache.example.test/.well-known/did.json',
    ]);
  });
});

describe('channel key lookups', () => {
  type Step = 'ok' | 'hang' | 'down' | 'missing';
  let fixtureCount = 0;

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearChannelKeyCache();
  });

  /**
   * A deployment whose three DIDs resolve over a stubbed network: the
   * oracle's and the person's did:ixo through Blocksync, the gateway's
   * did:web from its host. `plan` queues what the next lookups of a DID
   * meet (default `ok`); `published` is the key each DID document lists.
   */
  async function networkFixture() {
    const tag = `${Date.now().toString(36)}${fixtureCount++}`;
    const user = await generateKeypair();
    const service = await generateKeypair();
    const oracle = await generateKeypair();
    const userDid: `did:ixo:${string}` = `did:ixo:ixo1user${tag}`;
    const oracleDid: `did:ixo:${string}` = `did:ixo:ixo1oracle${tag}`;
    const channelDid: `did:web:${string}` = `did:web:channels-${tag}.example.test`;
    const env = {
      ORACLE_DID: oracleDid,
      BLOCKSYNC_GRAPHQL_URL: `https://blocksync-${tag}.invalid/graphql`,
      CHANNEL_SERVICE_DID: channelDid,
    };
    const published = new Map<string, string>([
      [userDid, user.did],
      [oracleDid, oracle.did],
      [channelDid, service.did],
    ]);
    const plan = new Map<string, Step[]>();
    const lookups: string[] = [];
    vi.stubGlobal(
      'fetch',
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        const did =
          url === env.BLOCKSYNC_GRAPHQL_URL
            ? (JSON.parse(String(init?.body)) as { variables: { id: string } })
                .variables.id
            : channelDid;
        lookups.push(did);
        const step = plan.get(did)?.shift() ?? 'ok';
        if (step === 'hang')
          return new Promise<Response>((_resolve, reject) =>
            init?.signal?.addEventListener('abort', () =>
              reject(init.signal?.reason),
            ),
          );
        if (step === 'down')
          return new Response('unavailable', { status: 503 });
        const method = {
          id: `${did}#key-1`,
          type: 'Ed25519VerificationKey2020',
          controller: did,
          publicKeyMultibase: published.get(did)!.slice('did:key:'.length),
        };
        if (did === channelDid)
          return Response.json({ verificationMethod: [method] });
        return Response.json({
          data: {
            iids: {
              nodes:
                step === 'missing'
                  ? []
                  : [{ id: did, verificationMethod: [method] }],
            },
          },
        });
      },
    );
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((line: unknown) => {
      warnings.push(String(line));
    });
    const capability: Capability = {
      can: 'ixo:channel/invoke',
      with: `ixo:channel:${input.bindingId}`,
      nb: {
        provider: input.provider,
        bindingRevision: input.bindingRevision,
        oracleDid,
      },
    };
    const raw = JSON.stringify(input);
    const turn = async (userKey = user) => {
      const grant = await createDelegation({
        issuer: userKey.signer.withDID(userDid),
        audience: channelDid,
        capabilities: [capability],
        expiration: Math.floor(Date.now() / 1000) + 300,
      });
      const token = await serializeInvocation(
        await createInvocation({
          issuer: service.signer.withDID(channelDid),
          audience: oracleDid,
          capability,
          proofs: [grant],
          expiration: Math.floor(Date.now() / 1000) + 60,
          facts: [
            {
              requestId: input.requestId,
              requestHash: await channelRequestHash(raw),
            },
          ],
        }),
      );
      return authenticateChannel(
        new Headers({
          authorization: `Bearer ${token}`,
          'x-auth-type': 'ucan',
        }),
        raw,
        input,
        channelAuthConfig(env),
      );
    };
    const lookupLines = () =>
      warnings
        .filter((line) => line.startsWith('[channels] key lookup failed '))
        .map(
          (line) =>
            JSON.parse(
              line.slice('[channels] key lookup failed '.length),
            ) as Record<string, unknown>,
        );
    const refusalLines = () =>
      warnings.filter((line) =>
        line.startsWith('[channels] invocation refused '),
      );
    return {
      userDid,
      oracleDid,
      channelDid,
      published,
      plan,
      lookups,
      turn,
      lookupLines,
      refusalLines,
    };
  }

  /** Moves the clock (Date only; timeouts stay real). */
  function advance(ms: number) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + ms);
  }

  it('retries a cold oracle lookup that timed out once and accepts the turn', async () => {
    const f = await networkFixture();
    f.plan.set(f.oracleDid, ['hang']);
    await expect(f.turn()).resolves.toMatchObject({ userDid: f.userDid });
    expect(f.lookups.filter((did) => did === f.oracleDid)).toHaveLength(2);
    expect(f.lookupLines()).toEqual([
      expect.objectContaining({
        role: 'oracle',
        did: shortDid(f.oracleDid),
        source: 'blocksync',
        failure: 'timeout',
        attempts: 2,
        recoveredOnRetry: true,
        staleKeysUsed: false,
        turnRefused: false,
      }),
    ]);
    expect(f.refusalLines()).toEqual([]);
  }, 20_000);

  it('uses the last good keys within the bound when a refresh fails, and refreshes the oracle in the background', async () => {
    const f = await networkFixture();
    await f.turn();
    advance(2 * 60_000);
    f.plan.set(f.userDid, ['down']);
    f.plan.set(f.oracleDid, ['hang']);
    await expect(f.turn()).resolves.toMatchObject({ userDid: f.userDid });
    // Kept keys stand in: no retry. The oracle's refresh still hangs in
    // the background (nothing logged for it yet): the turn did not wait.
    expect(f.lookups.filter((did) => did === f.userDid)).toHaveLength(2);
    expect(f.lookupLines()).toEqual([
      expect.objectContaining({
        role: 'person',
        did: shortDid(f.userDid),
        failure: 'http_503',
        attempts: 1,
        staleKeysUsed: true,
        turnRefused: false,
      }),
    ]);
    const staleAgeMs = Number(f.lookupLines()[0]?.['staleAgeMs']);
    expect(staleAgeMs).toBeGreaterThanOrEqual(2 * 60_000);
    expect(staleAgeMs).toBeLessThan(CHANNEL_KEY_STALE_MAX_MS);
    await vi.waitFor(
      () =>
        expect(f.lookupLines()).toContainEqual(
          expect.objectContaining({
            role: 'oracle',
            failure: 'timeout',
            staleKeysUsed: true,
            turnRefused: false,
          }),
        ),
      { timeout: 6_000, interval: 100 },
    );
  }, 20_000);

  it('refuses with 401 once the last good keys are past the bound', async () => {
    const f = await networkFixture();
    await f.turn();
    advance(CHANNEL_KEY_STALE_MAX_MS + 1_000);
    f.plan.set(f.userDid, ['down', 'down']);
    await expect(f.turn()).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
    });
    expect(f.lookupLines()).toEqual([
      expect.objectContaining({
        role: 'person',
        failure: 'http_503',
        attempts: 2,
        staleKeysUsed: false,
        turnRefused: true,
      }),
    ]);
    // A lookup refusal is not reported as a bad signature.
    expect(f.refusalLines()).toEqual([]);
  });

  it('refuses a DID that never resolved in this isolate', async () => {
    const f = await networkFixture();
    f.plan.set(f.userDid, ['down', 'down']);
    await expect(f.turn()).rejects.toMatchObject({ status: 401 });
    expect(f.lookupLines()).toEqual([
      expect.objectContaining({
        role: 'person',
        failure: 'http_503',
        attempts: 2,
        staleKeysUsed: false,
        turnRefused: true,
      }),
    ]);
    // A definitive answer is not asked again.
    f.plan.set(f.userDid, ['missing']);
    const before = f.lookups.length;
    await expect(f.turn()).rejects.toMatchObject({ status: 401 });
    expect(f.lookups.slice(before)).toEqual([f.userDid]);
    expect(f.lookupLines().at(-1)).toMatchObject({
      role: 'person',
      failure: 'not_found',
      attempts: 1,
      turnRefused: true,
    });
  });

  it('logs a forged signature as a verification failure, not a lookup failure', async () => {
    const f = await networkFixture();
    // The person's grant is signed with a key their DID document does not
    // list; every lookup answers.
    const forger = await generateKeypair();
    await expect(f.turn(forger)).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
      message: 'Invalid user-rooted channel invocation',
    });
    expect(f.lookupLines()).toEqual([]);
    expect(f.refusalLines()).toEqual([
      `[channels] invocation refused ${JSON.stringify({
        reason: 'verification_failed',
        code: 'UNAUTHORIZED',
      })}`,
    ]);
  });

  it('runs its own lookup per concurrent turn on a cold isolate (never shares a running one)', async () => {
    const f = await networkFixture();
    const identities = await Promise.all(
      Array.from({ length: 5 }, () => f.turn()),
    );
    expect(identities.map((identity) => identity.userDid)).toEqual(
      Array(5).fill(f.userDid),
    );
    expect(f.lookups.filter((did) => did === f.oracleDid)).toHaveLength(5);
    expect(f.lookups.filter((did) => did === f.channelDid)).toHaveLength(5);
    expect(f.lookups.filter((did) => did === f.userDid)).toHaveLength(5);
    // Once kept, the keys serve the next turn without a lookup.
    await f.turn();
    expect(f.lookups).toHaveLength(15);
  });

  it('never lets a lookup that started earlier but finished later replace newer keys', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    // Only compared, never verified with.
    const oldKey: KeyDID = 'did:key:z6MkOldKeyRotatedOut';
    const newKey: KeyDID = 'did:key:z6MkNewKeyAfterRotation';
    const base = {
      did: 'did:ixo:ixo1ordering',
      role: 'person' as const,
      source: 'blocksync' as const,
      cacheKey: 'ordering did:ixo:ixo1ordering',
    };
    // A starts first and hangs until released with the old key.
    let releaseA: () => void = () => undefined;
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const a = channelDidKeys({
      ...base,
      resolve: async () => {
        await gateA;
        return { ok: [oldKey] };
      },
    });
    // B starts later and finishes first with the rotated key.
    vi.setSystemTime(new Date('2026-01-01T00:00:00.010Z'));
    await expect(
      channelDidKeys({ ...base, resolve: async () => ({ ok: [newKey] }) }),
    ).resolves.toEqual({ ok: [newKey] });
    releaseA();
    await a;
    // The kept keys are still B's: the next turn uses them without a lookup.
    const unused = vi.fn(async () => ({ ok: [oldKey] }));
    await expect(channelDidKeys({ ...base, resolve: unused })).resolves.toEqual(
      { ok: [newKey] },
    );
    expect(unused).not.toHaveBeenCalled();
  });

  it('picks up a rotated key at the next successful refresh', async () => {
    const f = await networkFixture();
    await f.turn();
    const rotated = await generateKeypair();
    f.published.set(f.userDid, rotated.did);
    // Inside the fresh window the kept (old) key is still used, as before.
    await expect(f.turn(rotated)).rejects.toMatchObject({ status: 401 });
    advance(CHANNEL_KEY_FRESH_MS + 1_000);
    await expect(f.turn(rotated)).resolves.toMatchObject({
      userDid: f.userDid,
    });
    await expect(f.turn()).rejects.toMatchObject({ status: 401 });
    expect(f.lookupLines()).toEqual([]);
  });
});

const DEVICE_ID = `dev_${'A'.repeat(43)}`;

const historyInput: ChannelHistoryInput = {
  provider: 'web',
  bindingId: 'chb_web',
  bindingRevision: 4,
  requestId: 'web-history:7d8f3a2e-0000-4000-8000-000000000001',
  query: { limit: 20, before: 'c1.abc' },
};

/**
 * A history read as the gateway sends it: the Hub's grant (`ixo:channel/
 * history`, signed as the person, addressed to the web gateway) and the
 * gateway's invocation under it. `grant` and `invocation` change one side.
 */
async function historyFixture() {
  const user = await generateKeypair();
  const service = await generateKeypair();
  const oracle = await generateKeypair();
  const userDid = 'did:ixo:ixo1webuser';
  const channelDid = 'did:web:channels-web.example.test';
  const signer = user.signer.withDID(userDid);
  const caller = service.signer.withDID(channelDid);
  const resolver = createLocalDIDResolver();
  resolver.register(userDid, user.did.slice('did:key:'.length));
  resolver.register(channelDid, service.did.slice('did:key:'.length));
  const config = {
    oracleDid: oracle.did,
    channelDids: [channelDid],
    didResolver: resolver,
  };
  const capabilityFor = async (
    body: ChannelHistoryInput,
    over: { can?: Capability['can']; nb?: Record<string, unknown> } = {},
  ): Promise<Capability> => ({
    can: over.can ?? 'ixo:channel/history',
    with: `ixo:channel:${body.bindingId}`,
    nb: over.nb ?? {
      provider: body.provider,
      bindingRevision: body.bindingRevision,
      oracleDid: oracle.did,
      queryHash: await historyQueryHash(body.query),
      deviceId: DEVICE_ID,
    },
  });
  const sign = async (
    body: ChannelHistoryInput = historyInput,
    options: {
      capability?: Capability;
      grantCapability?: Capability;
      grantExpiration?: number;
      grantNotBefore?: number;
      expiration?: number;
      requestHash?: string;
      proofs?: 'none';
    } = {},
  ) => {
    const raw = JSON.stringify(body);
    const capability = options.capability ?? (await capabilityFor(body));
    const grant = await createDelegation({
      issuer: signer,
      audience: channelDid,
      capabilities: [options.grantCapability ?? capability],
      expiration: options.grantExpiration ?? Math.floor(Date.now() / 1000) + 60,
      ...(options.grantNotBefore !== undefined
        ? { notBefore: options.grantNotBefore }
        : {}),
    });
    const token = await serializeInvocation(
      await createInvocation({
        issuer: caller,
        audience: oracle.did,
        capability,
        proofs: options.proofs === 'none' ? [] : [grant],
        expiration: options.expiration ?? Math.floor(Date.now() / 1000) + 60,
        facts: [
          {
            requestId: body.requestId,
            requestHash: options.requestHash ?? (await channelRequestHash(raw)),
          },
        ],
      }),
    );
    return {
      raw,
      headers: new Headers({
        authorization: `Bearer ${token}`,
        'x-auth-type': 'ucan',
      }),
    };
  };
  return { userDid, channelDid, oracle, config, capabilityFor, sign };
}

describe('channel history authorization', () => {
  it('canonicalises the query as the device signs it: after, before, limit, no spaces', async () => {
    expect(canonicalHistoryQuery({ limit: 20 })).toBe('{"limit":20}');
    expect(canonicalHistoryQuery({ before: 'c1.x', limit: 5 })).toBe(
      '{"before":"c1.x","limit":5}',
    );
    expect(canonicalHistoryQuery({ limit: 5, after: 'c1.y' })).toBe(
      '{"after":"c1.y","limit":5}',
    );
    expect(await historyQueryHash({ limit: 20 })).toBe(
      await channelRequestHash('{"limit":20}'),
    );
    expect(ChannelHistory.can).toBe('ixo:channel/history');
  });

  it('recovers the person and the web binding from a history grant', async () => {
    const f = await historyFixture();
    const { raw, headers } = await f.sign();
    expect(
      await authenticateChannelHistory(headers, raw, historyInput, f.config),
    ).toEqual({
      userDid: f.userDid,
      channel: {
        callerDid: f.channelDid,
        provider: 'web',
        bindingId: historyInput.bindingId,
        bindingRevision: historyInput.bindingRevision,
      },
    });
  });

  it('refuses the wrong capability both ways: a turn grant never reads history, a history grant never runs a turn', async () => {
    const f = await historyFixture();
    const invoke = await f.capabilityFor(historyInput, {
      can: 'ixo:channel/invoke',
      nb: {
        provider: 'web',
        bindingRevision: historyInput.bindingRevision,
        oracleDid: f.oracle.did,
      },
    });
    const turnSigned = await f.sign(historyInput, { capability: invoke });
    await expect(
      authenticateChannelHistory(
        turnSigned.headers,
        turnSigned.raw,
        historyInput,
        f.config,
      ),
    ).rejects.toMatchObject({ status: 401, code: 'unauthorized' });

    // The history grant presented on the turn path.
    const turn: ChannelTurnInput = {
      ...input,
      provider: 'web',
      bindingId: historyInput.bindingId,
      bindingRevision: historyInput.bindingRevision,
      requestId: historyInput.requestId,
    };
    const history = await f.sign(historyInput);
    await expect(
      authenticateChannel(
        history.headers,
        JSON.stringify(turn),
        turn,
        f.config,
      ),
    ).rejects.toMatchObject({ status: 401, code: 'unauthorized' });

    // A grant for history with an invocation claiming invoke.
    const mixed = await f.sign(historyInput, {
      capability: invoke,
      grantCapability: await f.capabilityFor(historyInput),
    });
    await expect(
      authenticateChannelHistory(
        mixed.headers,
        mixed.raw,
        historyInput,
        f.config,
      ),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('reads web bindings only: a whatsapp or telegram grant and body are refused', async () => {
    const f = await historyFixture();
    for (const provider of ['whatsapp', 'telegram']) {
      const body = { ...historyInput, provider };
      const { raw, headers } = await f.sign(body);
      await expect(
        authenticateChannelHistory(headers, raw, body, f.config),
      ).rejects.toMatchObject({ status: 403, code: 'provider_not_supported' });
    }
    // A web grant cannot carry a body that says whatsapp.
    const { headers } = await f.sign(historyInput);
    const body = { ...historyInput, provider: 'whatsapp' };
    await expect(
      authenticateChannelHistory(headers, JSON.stringify(body), body, f.config),
    ).rejects.toMatchObject({ status: 403, code: 'provider_not_supported' });
  });

  it('refuses another binding, another revision and another oracle', async () => {
    const f = await historyFixture();
    const { raw, headers } = await f.sign();
    // Another binding: the grant's resource names this one.
    await expect(
      authenticateChannelHistory(
        headers,
        raw,
        { ...historyInput, bindingId: 'chb_other' },
        f.config,
      ),
    ).rejects.toMatchObject({ status: 401 });
    // A grant of revision 3 for a body of revision 4.
    const stale = await f.sign(historyInput, {
      capability: await f.capabilityFor({
        ...historyInput,
        bindingRevision: 3,
      }),
    });
    await expect(
      authenticateChannelHistory(
        stale.headers,
        stale.raw,
        historyInput,
        f.config,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'revision_mismatch' });
    // A grant naming another oracle.
    const elsewhere = await f.sign(historyInput, {
      capability: await f.capabilityFor(historyInput, {
        nb: {
          provider: 'web',
          bindingRevision: historyInput.bindingRevision,
          oracleDid: 'did:ixo:ixo1anotheroracle',
          queryHash: await historyQueryHash(historyInput.query),
          deviceId: DEVICE_ID,
        },
      }),
    });
    await expect(
      authenticateChannelHistory(
        elsewhere.headers,
        elsewhere.raw,
        historyInput,
        f.config,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'scope_mismatch' });
  });

  it('refuses a query the device did not sign, and a changed body', async () => {
    const f = await historyFixture();
    // The grant names `{limit:20, before}`; the body asks for 50.
    const wider = {
      ...historyInput,
      query: { ...historyInput.query, limit: 50 },
    };
    const signedForOther = await f.sign(wider, {
      capability: await f.capabilityFor(historyInput),
    });
    await expect(
      authenticateChannelHistory(
        signedForOther.headers,
        signedForOther.raw,
        wider,
        f.config,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'scope_mismatch' });
    // A queryHash that is not hex.
    const odd = await f.sign(historyInput, {
      capability: await f.capabilityFor(historyInput, {
        nb: {
          provider: 'web',
          bindingRevision: historyInput.bindingRevision,
          oracleDid: f.oracle.did,
          queryHash: 'not-a-hash',
          deviceId: DEVICE_ID,
        },
      }),
    });
    await expect(
      authenticateChannelHistory(odd.headers, odd.raw, historyInput, f.config),
    ).rejects.toMatchObject({ status: 403, code: 'scope_mismatch' });
    // The body changed after the gateway signed it (facts no longer match).
    const { headers } = await f.sign(historyInput);
    const tampered = {
      ...historyInput,
      requestId: 'web-history:7d8f3a2e-0000-4000-8000-000000000002',
    };
    await expect(
      authenticateChannelHistory(
        headers,
        JSON.stringify(tampered),
        tampered,
        f.config,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'scope_mismatch' });
    const raw = JSON.stringify(historyInput);
    await expect(
      authenticateChannelHistory(headers, `${raw} `, historyInput, f.config),
    ).rejects.toMatchObject({ status: 403, code: 'scope_mismatch' });
  });

  it('requires the device the Auth Hub named in the grant, and a grant of at most about 60 s', async () => {
    const f = await historyFixture();
    const nb = {
      provider: 'web',
      bindingRevision: historyInput.bindingRevision,
      oracleDid: f.oracle.did,
      queryHash: await historyQueryHash(historyInput.query),
    };
    for (const deviceId of [undefined, 'dev_short', 'not-a-device']) {
      const { raw, headers } = await f.sign(historyInput, {
        capability: await f.capabilityFor(historyInput, {
          nb: deviceId === undefined ? nb : { ...nb, deviceId },
        }),
      });
      await expect(
        authenticateChannelHistory(headers, raw, historyInput, f.config),
      ).rejects.toMatchObject({ status: 403, code: 'scope_mismatch' });
    }
    // An invocation cannot name another device than its grant.
    const other = await f.sign(historyInput, {
      capability: await f.capabilityFor(historyInput, {
        nb: { ...nb, deviceId: `dev_${'B'.repeat(43)}` },
      }),
      grantCapability: await f.capabilityFor(historyInput),
    });
    await expect(
      authenticateChannelHistory(
        other.headers,
        other.raw,
        historyInput,
        f.config,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'scope_mismatch' });
    // The Hub's old 120 s grant is too long now; 60 s (plus skew) passes.
    const now = Math.floor(Date.now() / 1000);
    const long = await f.sign(historyInput, { grantExpiration: now + 120 });
    await expect(
      authenticateChannelHistory(
        long.headers,
        long.raw,
        historyInput,
        f.config,
      ),
    ).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    const ok = await f.sign(historyInput, { grantExpiration: now + 60 });
    await expect(
      authenticateChannelHistory(ok.headers, ok.raw, historyInput, f.config),
    ).resolves.toMatchObject({ userDid: f.userDid });
  });

  it('a grant that names its start may have been issued for at most 90 s', async () => {
    const f = await historyFixture();
    const now = Math.floor(Date.now() / 1000);
    // Issued an hour ago for an hour and a minute: 60 s left, too long a grant.
    const old = await f.sign(historyInput, {
      grantNotBefore: now - 3600,
      grantExpiration: now + 60,
    });
    await expect(
      authenticateChannelHistory(old.headers, old.raw, historyInput, f.config),
    ).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    const fresh = await f.sign(historyInput, {
      grantNotBefore: now - 5,
      grantExpiration: now + 60,
    });
    await expect(
      authenticateChannelHistory(
        fresh.headers,
        fresh.raw,
        historyInput,
        f.config,
      ),
    ).resolves.toMatchObject({ userDid: f.userDid });
  });

  it('refuses expired and long-lived grants and invocations, and a broken chain', async () => {
    const f = await historyFixture();
    const now = Math.floor(Date.now() / 1000);
    // Expired: its own code, so the gateway asks for a fresh grant.
    for (const options of [
      { expiration: now - 1 },
      { grantExpiration: now - 1 },
    ]) {
      const { raw, headers } = await f.sign(historyInput, options);
      await expect(
        authenticateChannelHistory(headers, raw, historyInput, f.config),
      ).rejects.toMatchObject({ status: 401, code: 'expired' });
    }
    for (const options of [
      { expiration: now + 120 },
      { grantExpiration: now + 600 },
      { proofs: 'none' as const },
    ]) {
      const { raw, headers } = await f.sign(historyInput, options);
      await expect(
        authenticateChannelHistory(headers, raw, historyInput, f.config),
      ).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    }
    // A gateway that is not on the oracle's list.
    const { raw, headers } = await f.sign();
    await expect(
      authenticateChannelHistory(headers, raw, historyInput, {
        ...f.config,
        channelDids: ['did:web:someone-else.example.test'],
      }),
    ).rejects.toMatchObject({ status: 401 });
    // No token, or not a UCAN.
    await expect(
      authenticateChannelHistory(new Headers(), raw, historyInput, f.config),
    ).rejects.toMatchObject({ status: 401 });
  });
});

const mediaInput: ChannelMediaInput = {
  provider: 'web',
  bindingId: 'chb_web',
  bindingRevision: 4,
  requestId: 'web-media:7d8f3a2e-0000-4000-8000-000000000001',
  query: {
    kind: 'file',
    sessionId: '$thread:hs.test',
    ref: 'channel:0123456789abcdef',
  },
};

/**
 * A media read as the gateway sends it: the Hub's grant (`ixo:channel/media`
 * unless `can` says otherwise) naming `nb.queryHash` (by default the media
 * query's) and the gateway's invocation under it, over `body`.
 */
async function mediaFixture() {
  const user = await generateKeypair();
  const service = await generateKeypair();
  const oracle = await generateKeypair();
  const userDid = 'did:ixo:ixo1webmediauser';
  const channelDid = 'did:web:channels-web.example.test';
  const resolver = createLocalDIDResolver();
  resolver.register(userDid, user.did.slice('did:key:'.length));
  resolver.register(channelDid, service.did.slice('did:key:'.length));
  const config = {
    oracleDid: oracle.did,
    channelDids: [channelDid],
    didResolver: resolver,
  };
  const sign = async (
    body: ChannelMediaInput = mediaInput,
    options: {
      can?: Capability['can'];
      queryHash?: string;
      nb?: Record<string, unknown>;
      expiration?: number;
      grantExpiration?: number;
      /** Sign this body text instead (another route's body, `requestId` in it). */
      raw?: string;
    } = {},
  ) => {
    const raw = options.raw ?? JSON.stringify(body);
    const capability: Capability = {
      can: options.can ?? 'ixo:channel/media',
      with: `ixo:channel:${body.bindingId}`,
      nb: {
        provider: body.provider,
        bindingRevision: body.bindingRevision,
        oracleDid: oracle.did,
        queryHash: options.queryHash ?? (await mediaQueryHash(body.query)),
        deviceId: DEVICE_ID,
        ...options.nb,
      },
    };
    const now = Math.floor(Date.now() / 1000);
    const grant = await createDelegation({
      issuer: user.signer.withDID(userDid),
      audience: channelDid,
      capabilities: [capability],
      expiration: options.grantExpiration ?? now + 60,
    });
    const token = await serializeInvocation(
      await createInvocation({
        issuer: service.signer.withDID(channelDid),
        audience: oracle.did,
        capability,
        proofs: [grant],
        expiration: options.expiration ?? now + 60,
        facts: [
          {
            requestId: body.requestId,
            requestHash: await channelRequestHash(raw),
          },
        ],
      }),
    );
    return {
      raw,
      headers: new Headers({
        authorization: `Bearer ${token}`,
        'x-auth-type': 'ucan',
      }),
    };
  };
  return { userDid, channelDid, oracle, config, sign };
}

describe('channel media authorization', () => {
  it('canonicalises a media query as the Auth Hub hashes it: alphabetical keys, no spaces, JSON strings', async () => {
    expect(canonicalMediaQuery(mediaInput.query)).toBe(
      '{"kind":"file","ref":"channel:0123456789abcdef","sessionId":"$thread:hs.test"}',
    );
    const artifact = {
      kind: 'artifact' as const,
      sessionId: 's_"quoted"\\é',
      artifactId: 'a'.repeat(32),
    };
    expect(canonicalMediaQuery(artifact)).toBe(
      `{"artifactId":"${'a'.repeat(32)}","kind":"artifact","sessionId":"s_\\"quoted\\"\\\\é"}`,
    );
    // The same bytes as JSON.stringify of an object built in that key order.
    expect(canonicalMediaQuery(artifact)).toBe(
      JSON.stringify({
        artifactId: artifact.artifactId,
        kind: artifact.kind,
        sessionId: artifact.sessionId,
      }),
    );
    expect(await mediaQueryHash(mediaInput.query)).toBe(
      await channelRequestHash(canonicalMediaQuery(mediaInput.query)),
    );
    // The Auth Hub's canonical strings, literally.
    expect(
      canonicalMediaQuery({
        kind: 'file',
        sessionId: '$abc:hs',
        ref: 'channel:0123456789abcdef',
      }),
    ).toBe(
      '{"kind":"file","ref":"channel:0123456789abcdef","sessionId":"$abc:hs"}',
    );
    expect(
      canonicalMediaQuery({
        kind: 'artifact',
        sessionId: 's_1',
        artifactId: '0123456789abcdef0123456789abcdef',
      }),
    ).toBe(
      '{"artifactId":"0123456789abcdef0123456789abcdef","kind":"artifact","sessionId":"s_1"}',
    );
    // Never the history form: a media query has no history key.
    expect(canonicalMediaQuery(mediaInput.query)).not.toBe('{}');
    expect(await mediaQueryHash(mediaInput.query)).toBe(
      await channelRequestHash(
        '{"kind":"file","ref":"channel:0123456789abcdef","sessionId":"$thread:hs.test"}',
      ),
    );
  });

  it('recovers the person and the web binding from a grant for this exact media query', async () => {
    const f = await mediaFixture();
    const { raw, headers } = await f.sign();
    expect(
      await authenticateChannelMedia(headers, raw, mediaInput, f.config),
    ).toEqual({
      userDid: f.userDid,
      channel: {
        callerDid: f.channelDid,
        provider: 'web',
        bindingId: mediaInput.bindingId,
        bindingRevision: mediaInput.bindingRevision,
      },
    });
  });

  it('has its own capability: a history grant never reads media (whatever its hash), a media grant never reads a page', async () => {
    const f = await mediaFixture();
    expect(ChannelMedia.can).toBe('ixo:channel/media');
    // A history grant naming this very media query.
    const historyGrant = await f.sign(mediaInput, {
      can: 'ixo:channel/history',
    });
    await expect(
      authenticateChannelMedia(
        historyGrant.headers,
        historyGrant.raw,
        mediaInput,
        f.config,
      ),
    ).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    // History grants for pages, invoked over a media body.
    for (const query of [{ limit: 20 }, { limit: 1, before: 'c1.abc' }]) {
      const page = await f.sign(mediaInput, {
        can: 'ixo:channel/history',
        queryHash: await historyQueryHash(query),
      });
      await expect(
        authenticateChannelMedia(page.headers, page.raw, mediaInput, f.config),
      ).rejects.toMatchObject({ status: 401 });
    }
    // A media grant naming a page's hash, presented for that page.
    const page: ChannelHistoryInput = {
      provider: 'web',
      bindingId: mediaInput.bindingId,
      bindingRevision: mediaInput.bindingRevision,
      requestId: mediaInput.requestId,
      query: { limit: 20 },
    };
    // Signed over the page body itself: only the capability differs.
    const overPage = await f.sign(mediaInput, {
      queryHash: await historyQueryHash(page.query),
      raw: JSON.stringify(page),
    });
    await expect(
      authenticateChannelHistory(
        overPage.headers,
        overPage.raw,
        page,
        f.config,
      ),
    ).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
  });

  it('never lets one media grant read another file, another session or a document', async () => {
    const f = await mediaFixture();
    for (const query of [
      { ...mediaInput.query, ref: 'channel:fedcba9876543210' },
      { ...mediaInput.query, sessionId: '$other:hs.test' },
      {
        kind: 'artifact' as const,
        sessionId: mediaInput.query.sessionId,
        artifactId: 'a'.repeat(32),
      },
    ]) {
      const body = { ...mediaInput, query };
      const signed = await f.sign(body, {
        queryHash: await mediaQueryHash(mediaInput.query),
      });
      await expect(
        authenticateChannelMedia(signed.headers, signed.raw, body, f.config),
      ).rejects.toMatchObject({ status: 403, code: 'scope_mismatch' });
    }
  });

  it('refuses every check a history read refuses', async () => {
    const f = await mediaFixture();
    const now = Math.floor(Date.now() / 1000);
    const cases: {
      body?: ChannelMediaInput;
      options?: Parameters<typeof f.sign>[1];
      raw?: (raw: string) => string;
      headers?: Headers;
      config?: Partial<typeof f.config>;
      expected: { status: number; code: string };
    }[] = [
      {
        body: { ...mediaInput, provider: 'whatsapp' },
        expected: { status: 403, code: 'provider_not_supported' },
      },
      {
        options: { nb: { bindingRevision: 3 } },
        expected: { status: 403, code: 'revision_mismatch' },
      },
      {
        options: { nb: { oracleDid: 'did:ixo:ixo1another' } },
        expected: { status: 403, code: 'scope_mismatch' },
      },
      {
        options: { nb: { deviceId: 'dev_short' } },
        expected: { status: 403, code: 'scope_mismatch' },
      },
      {
        options: { queryHash: 'not-a-hash' },
        expected: { status: 403, code: 'scope_mismatch' },
      },
      {
        raw: (raw) => `${raw} `,
        expected: { status: 403, code: 'scope_mismatch' },
      },
      {
        options: { expiration: now - 1 },
        expected: { status: 401, code: 'expired' },
      },
      {
        options: { grantExpiration: now - 1 },
        expected: { status: 401, code: 'expired' },
      },
      {
        options: { grantExpiration: now + 600 },
        expected: { status: 401, code: 'unauthorized' },
      },
      {
        options: { expiration: now + 120 },
        expected: { status: 401, code: 'unauthorized' },
      },
      {
        config: { channelDids: ['did:web:someone-else.example.test'] },
        expected: { status: 401, code: 'unauthorized' },
      },
      {
        headers: new Headers(),
        expected: { status: 401, code: 'unauthorized' },
      },
    ];
    for (const test of cases) {
      const body = test.body ?? mediaInput;
      const signed = await f.sign(body, test.options);
      await expect(
        authenticateChannelMedia(
          test.headers ?? signed.headers,
          test.raw ? test.raw(signed.raw) : signed.raw,
          body,
          { ...f.config, ...test.config },
        ),
      ).rejects.toMatchObject(test.expected);
    }
    // Another binding than the grant's resource.
    const { raw, headers } = await f.sign();
    await expect(
      authenticateChannelMedia(
        headers,
        raw,
        { ...mediaInput, bindingId: 'chb_other' },
        f.config,
      ),
    ).rejects.toMatchObject({ status: 401 });
  });
});

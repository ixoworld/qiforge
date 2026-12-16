/**
 * The typeUrl → codec registry of the Portal signing path
 * (`src/react/codecs.generated.ts`): it must cover every type the package
 * can hand to a wallet, resolve each to exactly the codec the SDK's
 * namespaces hold, and keep the SDK out of the static import graph so a
 * bundle that mounts the signing hook carries none of it.
 */
import { cosmos, cosmwasm, ixo } from '@ixo/impactxclient-sdk';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { MESSAGE_CATALOG } from '../src/catalog.js';
import { DAODAO_PROPOSAL_ACTION_ACTORS } from '../src/daodao-schemas.js';
import { CODEC_LOADERS } from '../src/react/codecs.generated.js';
import { resolveProtoCodec, toEncodeObject } from '../src/react/proto.js';
import { AUTHORIZATION_TYPE_URLS } from '../src/schemas.js';
import { ADDRESS } from './fixtures.js';

interface FullCodec {
  fromPartial(object: object): unknown;
  fromJSON(object: unknown): unknown;
  toJSON(message: unknown): unknown;
  encode(message: unknown): { finish(): Uint8Array };
  decode(bytes: Uint8Array): unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isFullCodec(value: unknown): value is FullCodec {
  return (
    isRecord(value) &&
    ['fromPartial', 'fromJSON', 'toJSON', 'encode', 'decode'].every(
      (method) => typeof value[method] === 'function',
    )
  );
}

/** The codec of a typeUrl in the SDK's full namespaces (the old lookup). */
function namespaceCodec(typeUrl: string): FullCodec {
  const [namespace, ...segments] = typeUrl.replace(/^\//, '').split('.');
  const roots: Record<string, unknown> = { ixo, cosmos, cosmwasm };
  let current: unknown = namespace === undefined ? undefined : roots[namespace];
  for (const segment of segments) {
    current = isRecord(current) ? current[segment] : undefined;
  }
  if (!isFullCodec(current)) throw new Error(`no SDK codec for ${typeUrl}`);
  return current;
}

const WALLET_TYPE_URLS = [
  ...new Set([
    ...MESSAGE_CATALOG.map((entry) => entry.typeUrl),
    ...AUTHORIZATION_TYPE_URLS,
  ]),
].sort();

describe('the codec registry', () => {
  it('holds exactly the catalog messages and the allowlisted authorizations', () => {
    expect(Object.keys(CODEC_LOADERS).sort()).toEqual(WALLET_TYPE_URLS);
  });

  it('covers every DAO DAO proposal action', () => {
    for (const typeUrl of Object.keys(DAODAO_PROPOSAL_ACTION_ACTORS)) {
      expect(Object.hasOwn(CODEC_LOADERS, typeUrl)).toBe(true);
    }
  });

  it.each(WALLET_TYPE_URLS)(
    '%s resolves to the SDK codec and round-trips',
    async (typeUrl) => {
      const full = namespaceCodec(typeUrl);
      const codec = await resolveProtoCodec(typeUrl);
      expect(codec).toBe(full);

      const message = full.fromPartial({});
      const bytes = codec.encode(codec.fromJSON(full.toJSON(message))).finish();
      expect(bytes).toEqual(full.encode(message).finish());
      expect(full.toJSON(full.decode(bytes))).toEqual(full.toJSON(message));
    },
  );
});

describe('types outside the registry', () => {
  it('still resolve through the full SDK namespaces', async () => {
    const typeUrl = '/cosmos.staking.v1beta1.MsgDelegate';
    expect(Object.hasOwn(CODEC_LOADERS, typeUrl)).toBe(false);
    expect(await resolveProtoCodec(typeUrl)).toBe(namespaceCodec(typeUrl));

    const encoded = await toEncodeObject({
      typeUrl,
      value: {
        delegatorAddress: ADDRESS,
        validatorAddress: 'ixovaloper1',
        amount: { denom: 'uixo', amount: '5' },
      },
    });
    expect(encoded.typeUrl).toBe(typeUrl);
    expect(encoded.value).toMatchObject({
      delegatorAddress: ADDRESS,
      amount: { denom: 'uixo', amount: '5' },
    });
  });

  it('are refused outside the ixo, cosmos and cosmwasm namespaces', async () => {
    await expect(resolveProtoCodec('/ibc.fake.v1.MsgSend')).rejects.toThrow(
      /namespace/,
    );
  });
});

describe('the signing modules', () => {
  const reactDir = fileURLToPath(new URL('../src/react', import.meta.url));

  it('load the SDK only through dynamic import()', () => {
    const staticSdkImports = readdirSync(reactDir)
      .filter((name) => name.endsWith('.ts'))
      .flatMap((name) =>
        [
          ...readFileSync(join(reactDir, name), 'utf8').matchAll(
            /\b(?:import|export)\s(?!type\b)[^;]*?\bfrom\s*['"](@ixo\/impactxclient-sdk[^'"]*)['"]/g,
          ),
        ].map((match) => `${name}: ${match[1]}`),
      );
    expect(staticSdkImports).toEqual([]);
  });
});

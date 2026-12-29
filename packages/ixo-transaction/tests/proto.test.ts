import { describe, expect, it } from 'vitest';

import { resolveProtoCodec, toEncodeObject } from '../src/react/proto.js';
import { ADDRESS, DID, DID_2, ENTITY_DID } from './fixtures.js';

describe('proto fromJSON conversion (BE proto-JSON -> wallet EncodeObject)', () => {
  it('resolves a generated codec for an ixo Msg typeUrl', async () => {
    const codec = await resolveProtoCodec(
      '/ixo.entity.v1beta1.MsgTransferEntity',
    );
    expect(typeof codec.fromJSON).toBe('function');
  });

  it('keeps the typeUrl and converts a plain message', async () => {
    const enc = await toEncodeObject({
      typeUrl: '/ixo.entity.v1beta1.MsgTransferEntity',
      value: {
        id: ENTITY_DID,
        ownerDid: DID,
        ownerAddress: ADDRESS,
        recipientDid: DID_2,
      },
    });
    expect(enc.typeUrl).toBe('/ixo.entity.v1beta1.MsgTransferEntity');
    expect(enc.value).toMatchObject({ id: ENTITY_DID, recipientDid: DID_2 });
  });

  it('decodes a base64 bytes field into a Uint8Array (the lossy case)', async () => {
    const enc = await toEncodeObject({
      typeUrl: '/ixo.smartaccount.v1beta1.MsgAddAuthenticator',
      value: {
        sender: ADDRESS,
        authenticatorType: 'SignatureVerification',
        // base64 of [1, 2, 3]
        data: 'AQID',
      },
    });
    expect(enc.value).toMatchObject({
      sender: ADDRESS,
      data: expect.any(Uint8Array),
    });
  });

  it('resolves a native bank transfer codec', async () => {
    expect(
      typeof (await resolveProtoCodec('/cosmos.bank.v1beta1.MsgSend')).fromJSON,
    ).toBe('function');
  });

  it('rejects unsupported namespaces', async () => {
    await expect(resolveProtoCodec('/ibc.fake.v1.MsgSend')).rejects.toThrow(
      /namespace/,
    );
  });

  it('rejects an unknown ixo Msg', async () => {
    await expect(
      resolveProtoCodec('/ixo.entity.v1beta1.MsgNotReal'),
    ).rejects.toThrow(/codec/);
  });
});

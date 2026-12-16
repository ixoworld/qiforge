/**
 * A codec module that fails to load (in a browser: its chunk failed to
 * download) must stop the signing before the wallet is touched, with a clear
 * error, and a later attempt must load the module again.
 */
import { describe, expect, it, vi } from 'vitest';

import { buildSignTransactionActionArgs } from '../src/action.js';
import {
  createSignTransactionHandler,
  type EncodedTransactFn,
} from '../src/react/handler.js';
import {
  CODEC_LOAD_ERROR_MESSAGE,
  CodecLoadError,
  resolveProtoCodec,
} from '../src/react/proto.js';
import { ADDRESS, draft } from './fixtures.js';

const chunkError = new Error('Failed to load chunk static/chunks/x.js');

const loads = vi.hoisted(() => ({ failNext: true }));
vi.mock(
  '@ixo/impactxclient-sdk/module/codegen/ixo/smartaccount/v1beta1/tx.js',
  async (importOriginal) => {
    if (loads.failNext) {
      loads.failNext = false;
      throw new Error('Failed to load chunk static/chunks/x.js');
    }
    return importOriginal();
  },
);

describe('codec load failures', () => {
  it('refuse the transaction with a clear error before the wallet is called, then load again on the next request', async () => {
    const transactSignX = vi.fn<EncodedTransactFn>();
    const handler = createSignTransactionHandler({
      chainId: 'pandora-8',
      transactSignX,
    });
    const args = buildSignTransactionActionArgs(
      draft('/ixo smart-account remove-authenticator', {
        sender: ADDRESS,
        id: '42',
      }),
    );

    expect(await handler(args)).toEqual({
      success: false,
      error: CODEC_LOAD_ERROR_MESSAGE,
    });
    expect(transactSignX).not.toHaveBeenCalled();

    vi.resetModules();
    const failure = await resolveProtoCodec(
      '/ixo.smartaccount.v1beta1.MsgRemoveAuthenticator',
    ).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeUndefined();
  });

  it('wraps the cause and names the type', () => {
    const error = new CodecLoadError(
      '/cosmos.bank.v1beta1.MsgSend',
      chunkError,
    );
    expect(error.message).toContain('Nothing was signed or sent');
    expect(error.cause).toBe(chunkError);
    expect(error.typeUrl).toBe('/cosmos.bank.v1beta1.MsgSend');
  });
});

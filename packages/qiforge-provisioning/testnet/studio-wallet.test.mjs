import { it, expect, vi } from 'vitest';
import { base64, base58, base64urlnopad, hex } from '@scure/base';
import { QueryIidDocumentResponse as Doc } from '@ixo/impactxclient-sdk/module/codegen/ixo/iid/v1beta1/query.js';
import { createStudioWallet, scopedGrantBytes } from '../src/index.ts';
import { currentStudioKey } from './pandora.mjs';
import fixture from '../fixtures/cold-chain.json' with { type: 'json' };
const { crypto, Response } = globalThis;
const did = fixture.ownerDid;
const generate = () =>
  crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
const raw = async (key) =>
  new Uint8Array(await crypto.subtle.exportKey('raw', key));
async function setup() {
  const keys = await generate();
  const method = did + '#ed';
  const doc = {
    id: did,
    metadata: { deactivated: false },
    authentication: [method],
    capabilityInvocation: [method],
    verificationMethod: [
      {
        id: method,
        controller: did,
        type: 'Ed25519VerificationKey2018',
        publicKeyBase58: base58.encode(await raw(keys.publicKey)),
      },
    ],
  };
  const rpc = async (url, init) => {
    expect(url).toBe('https://testnet.ixo.earth/rpc/');
    if (JSON.parse(init.body).method === 'status')
      return Response.json({
        result: {
          node_info: { network: 'pandora-8' },
          sync_info: { catching_up: false },
        },
      });
    return Response.json({
      result: {
        response: {
          code: 0,
          value: base64.encode(
            Doc.encode(Doc.fromPartial({ iidDocument: doc })).finish(),
          ),
        },
      },
    });
  };
  const grant = {
    phase: 'identity',
    request: { ownerDid: did, chainId: 'pandora-8', expiresAt: 1300 },
    issuedAt: 1000,
  };
  const run = {
    challenge: async () => grant,
    accept: vi.fn(),
    next: async () => grant.phase,
  };
  const id = 'd'.repeat(32);
  const root = 'https://test.auth.ixo.earth/api/studio';
  const item = { id, reviewUrl: root + '/review/' + id, expiresAt: 1300 };
  const result = {
    publicKeyHex: hex.encode(await raw(keys.publicKey)),
    signature: base64urlnopad.encode(
      new Uint8Array(
        await crypto.subtle.sign(
          'Ed25519',
          keys.privateKey,
          scopedGrantBytes(grant),
        ),
      ),
    ),
  };
  const state = { pending: true, now: 1001 };
  const options = {
    backendToken: 'x'.repeat(48),
    run,
    now: () => state.now,
    currentKey: (owner, entity) => currentStudioKey(owner, entity, rpc),
    transport: vi.fn(async (url, init) => {
      expect(init.redirect).toBe('manual');
      expect(init.headers.Authorization).toBe('Bearer ' + options.backendToken);
      if (url === root + '/grants') {
        expect(JSON.parse(init.body)).toEqual({ grant });
        return Response.json(item, { status: 201 });
      }
      expect(url).toBe(root + '/grants/' + id + '/take');
      return state.pending
        ? Response.json({ status: 'pending' }, { status: 202 })
        : Response.json(result);
    }),
  };
  return {
    wallet: createStudioWallet(options),
    run,
    options,
    state,
    item,
    doc,
    result,
  };
}
it('pins Hub and verifies a detached signature against a fresh Pandora invocation key', async () => {
  const { wallet, run, state } = await setup();
  const { ticket } = await wallet.begin();
  expect(await wallet.collect(ticket)).toBe('pending');
  expect(run.accept).not.toHaveBeenCalled();
  state.pending = false;
  expect(await wallet.collect(ticket)).toBe('accepted');
  expect(run.accept).toHaveBeenCalledOnce();
});
it('blocks authentication-only keys before a handoff and on rotation', async () => {
  const { wallet, run, options, doc, state } = await setup();
  doc.capabilityInvocation = [];
  await expect(wallet.begin()).rejects.toThrow();
  expect(options.transport).not.toHaveBeenCalled();
  doc.capabilityInvocation = doc.authentication;
  const { ticket } = await wallet.begin();
  doc.verificationMethod[0].publicKeyBase58 = base58.encode(
    await raw((await generate()).publicKey),
  );
  state.pending = false;
  await expect(wallet.collect(ticket)).rejects.toThrow();
  expect(run.accept).not.toHaveBeenCalled();
});
it('rejects alternate review origins, altered tickets, wrong returned keys and expired replies', async () => {
  const { wallet, item, result, state, run } = await setup();
  const { ticket } = await wallet.begin();
  item.reviewUrl = 'https://example.test/';
  await expect(wallet.begin()).rejects.toThrow();
  state.pending = false;
  await expect(
    wallet.collect({ ...ticket, grant: { ...ticket.grant, issuedAt: 999 } }),
  ).rejects.toThrow();
  result.publicKeyHex = '00'.repeat(32);
  await expect(wallet.collect(ticket)).rejects.toThrow();
  state.now = 1300;
  await expect(wallet.collect(ticket)).rejects.toThrow();
  expect(run.accept).not.toHaveBeenCalled();
});

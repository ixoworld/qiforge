import {
  QueryIidDocumentRequest,
  QueryIidDocumentResponse,
} from '@ixo/impactxclient-sdk/module/codegen/ixo/iid/v1beta1/query.js';
import { base58, base64, hex } from '@scure/base';
const { AbortSignal } = globalThis;
const rpc = 'https://testnet.ixo.earth/rpc/';
async function readIid(did, transport, redirect = 'manual') {
  const read = async (method, params) => {
    const response = await transport(rpc, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method, id: 1, params }),
      redirect,
      cache: 'no-store',
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) throw Error('Pandora read failed');
    const { result } = await response.json();
    return result;
  };
  const [status, query] = await Promise.all([
    read('status', {}),
    read('abci_query', {
      path: '/ixo.iid.v1beta1.Query/IidDocument',
      data: hex.encode(QueryIidDocumentRequest.encode({ id: did }).finish()),
      prove: false,
    }),
  ]);
  if (
    status?.node_info?.network !== 'pandora-8' ||
    status?.sync_info?.catching_up !== false ||
    query?.response?.code !== 0 ||
    !query.response.value
  )
    return false;
  const { iidDocument: doc } = QueryIidDocumentResponse.decode(
    base64.decode(query.response.value),
  );
  return doc?.id === did && doc.metadata?.deactivated === false ? doc : null;
}
export async function activeIid(did, transport = globalThis.fetch) {
  const doc = await readIid(did, transport, 'error');
  return Boolean(
    doc &&
    ['CosmosAccountAddress', 'Ed25519VerificationKey2018'].every((type) =>
      doc.verificationMethod.some((v) => v.type === type),
    ),
  );
}

/** Pandora Studio profile. Require one self-controlled invocation key. */
export async function currentStudioKey(
  did,
  entity,
  transport = globalThis.fetch,
) {
  const doc = await readIid(did, transport);
  if (
    !doc ||
    new Set(doc.verificationMethod.map((m) => m.id)).size !==
      doc.verificationMethod.length
  )
    throw Error('Invalid owner');
  const methods = doc.verificationMethod.filter(
    (m) =>
      m.controller === did &&
      (m.id === did || m.id.startsWith(did + '#')) &&
      doc.capabilityInvocation.includes(m.id) &&
      m.type === 'Ed25519VerificationKey2018',
  );
  if (methods.length !== 1) throw Error('No unique Studio invocation key');
  const [key] = methods;
  if (
    !key.publicKeyBase58 ||
    key.publicKeyHex ||
    key.publicKeyMultibase ||
    key.publicKeyJwk
  )
    throw Error('Unsupported Studio key');
  const bytes = base58.decode(key.publicKeyBase58);
  if (bytes.length !== 32) throw Error('Invalid Studio key');
  if (entity) {
    const current = await readIid(entity, transport);
    if (!current?.controller.includes(did))
      throw Error('Entity controller mismatch');
  }
  return globalThis.crypto.subtle.importKey('raw', bytes, 'Ed25519', false, [
    'verify',
  ]);
}

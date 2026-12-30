import {
  QueryIidDocumentRequest,
  QueryIidDocumentResponse,
} from '@ixo/impactxclient-sdk/module/codegen/ixo/iid/v1beta1/query.js';
import { base64, hex } from '@scure/base';
const { AbortSignal } = globalThis;
const rpc = 'https://testnet.ixo.earth/rpc/';
export async function activeIid(did, transport = globalThis.fetch) {
  const read = async (method, params) => {
    const response = await transport(rpc, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method, id: 1, params }),
      redirect: 'error',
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
  return (
    doc?.id === did &&
    doc.metadata?.deactivated === false &&
    ['CosmosAccountAddress', 'Ed25519VerificationKey2018'].every((type) =>
      doc.verificationMethod.some((v) => v.type === type),
    )
  );
}

import type { ExternalSkillConnection } from './connection';

export type CapsuleNetwork = 'mainnet' | 'testnet' | 'devnet';

/** Bind a registry and network at oracle construction. Mint for the authenticated owner on every request. */
export function capsuleSkillConnection(options: {
  baseUrl: string;
  network: CapsuleNetwork;
  mintRead?: (ownerDid: string) => Promise<string>;
  fetch?: typeof fetch;
}): ExternalSkillConnection {
  const endpoint = new URL('/mcp/skills', options.baseUrl).href;
  return {
    id: 'ixo-capsules',
    endpoint,
    async fetch(request, ownerDid) {
      if (request.url !== endpoint)
        throw new Error('Unexpected capsule registry endpoint');
      request.headers.set('X-IXO-Network', options.network);
      if (options.mintRead) {
        const token = await options.mintRead(ownerDid);
        if (!token) throw new Error('Capsule read delegation unavailable');
        request.headers.set('X-Auth-Type', 'ucan');
        request.headers.set('Authorization', 'Bearer ' + token);
      }
      return (options.fetch ?? fetch)(request);
    },
  };
}

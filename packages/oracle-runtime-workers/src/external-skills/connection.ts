import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { RUNTIME_VERSION } from '../traces/runtime-version';

export interface ExternalSkillConnection {
  /** Host-assigned, stable within this oracle. */
  id: string;
  endpoint: string;
  /** Operator-reviewed, read-only operations. Empty by default. */
  readTools?: readonly string[];
  /** Supply only credentials for this owner and endpoint, or use a Worker service binding. */
  fetch?: (request: Request, ownerDid: string) => Promise<Response>;
}

export function connectionsById(config: readonly ExternalSkillConnection[]) {
  const servers = new Map<string, ExternalSkillConnection>();
  for (const source of config) {
    const url = new URL(source.endpoint);
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(source.id) || servers.has(source.id))
      throw new Error(
        'External skill connection IDs must be unique host labels',
      );
    const local =
      url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (
      (!local && url.protocol !== 'https:') ||
      url.username ||
      url.password ||
      url.hash ||
      url.search
    )
      throw new Error('Use a fixed HTTPS MCP endpoint, or HTTP on loopback');
    servers.set(source.id, {
      ...source,
      endpoint: url.href,
      readTools: [...new Set(source.readTools)].sort(),
    });
  }
  return servers;
}

export async function withConnection<T>(
  source: ExternalSkillConnection,
  owner: string,
  signal: AbortSignal | undefined,
  work: (client: Client, skills: SkillsClient) => Promise<T>,
) {
  const client = new Client(
    { name: 'qiforge-workers', version: RUNTIME_VERSION },
    {
      versionNegotiation: { mode: { pin: '2026-07-28' } },
      enforceStrictCapabilities: true,
    },
  );
  const transport = new StreamableHTTPClientTransport(
    new URL(source.endpoint),
    {
      fetch: async (input, init) => {
        const req = new Request(input, init);
        if (req.url !== source.endpoint)
          throw new Error('MCP requested a different endpoint');
        const deadline = new AbortController();
        const timeout = setTimeout(() => deadline.abort(), 30_000);
        const signals = [req.signal, deadline.signal];
        if (signal) signals.push(signal);
        try {
          const request = new Request(req, {
            redirect: 'manual',
            signal: AbortSignal.any(signals),
          });
          const response = await (source.fetch
            ? source.fetch(request, owner)
            : fetch(request));
          if (response.status >= 300 && response.status < 400)
            throw new Error('MCP endpoint redirected');
          return response;
        } finally {
          clearTimeout(timeout);
        }
      },
    },
  );
  try {
    await client.connect(transport);
    const skills = new SkillsClient(client, { skipInvalid: true });
    if (!skills.supported || !client.getServerCapabilities()?.resources)
      throw new Error(
        'The configured server does not advertise MCP Skills and Resources',
      );
    return await work(client, skills);
  } finally {
    await client.close();
  }
}

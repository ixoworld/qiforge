import {
  Client,
  SdkError,
  SdkErrorCode,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import {
  SKILL_LIMITS,
  SkillsClient,
} from '@modelcontextprotocol/client/ext/skills';
import { RUNTIME_VERSION } from '../traces/runtime-version';

/**
 * Bytes a `resources/read` response may stream: twice the largest skill file
 * (base64 adds a third, JSON-escaped text up to double) plus 1 MiB for the
 * JSON-RPC envelope. The SDK buffers the whole body, so this bounds memory.
 */
export const MAX_READ_RESPONSE_BYTES = 2 * SKILL_LIMITS.bytes + 1024 * 1024;
/** Bytes any other response may stream: discovery, a listing page, a tool result. */
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
/** From sending a request to the last byte of its response body. */
export const REQUEST_DEADLINE_MS = 30_000;

/** The supplier broke a transport limit. The message is the host's, never the supplier's. */
export class SupplierLimitError extends Error {}

/** The transport limit behind `error`, which the SDK may have wrapped. */
export function supplierLimitOf(error: unknown) {
  let current = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth += 1) {
    if (current instanceof SupplierLimitError) return current;
    current = current.cause;
  }
  return undefined;
}

/** `body`, errored once it streams more than `limit` bytes or `signal` aborts. */
function boundedBody(
  body: ReadableStream<Uint8Array>,
  limit: number,
  signal: AbortSignal,
  done: () => void,
) {
  let seen = 0;
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      seen += chunk.byteLength;
      if (seen > limit)
        throw new SupplierLimitError(
          `The skill server's response exceeded ${limit} bytes.`,
        );
      controller.enqueue(chunk);
    },
  });
  body
    .pipeTo(counter.writable, { signal })
    .catch(() => {})
    .finally(done);
  return counter.readable;
}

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
        // The 2026-07-28 transport names the method of every request.
        const limit =
          req.headers.get('mcp-method') === 'resources/read'
            ? MAX_READ_RESPONSE_BYTES
            : MAX_RESPONSE_BYTES;
        const deadline = new AbortController();
        const timeout = setTimeout(
          () =>
            deadline.abort(
              new SupplierLimitError(
                `The skill server did not answer within ${REQUEST_DEADLINE_MS / 1000} s.`,
              ),
            ),
          REQUEST_DEADLINE_MS,
        );
        const signals = [req.signal, deadline.signal];
        if (signal) signals.push(signal);
        const combined = AbortSignal.any(signals);
        try {
          const request = new Request(req, {
            redirect: 'manual',
            signal: combined,
          });
          const response = await (source.fetch
            ? source.fetch(request, owner)
            : fetch(request));
          if (response.status >= 300 && response.status < 400)
            throw new Error('MCP endpoint redirected');
          if (!response.body) {
            clearTimeout(timeout);
            return response;
          }
          // The deadline stays armed until the body has been read.
          return new Response(
            boundedBody(response.body, limit, combined, () =>
              clearTimeout(timeout),
            ),
            {
              status: response.status,
              statusText: response.statusText,
              headers: response.headers,
            },
          );
        } catch (error) {
          clearTimeout(timeout);
          throw error;
        }
      },
    },
  );
  try {
    await client.connect(transport);
    const skills = new SkillsClient(client, { skipInvalid: true });
    if (!skills.supported || !client.getServerCapabilities()?.resources)
      throw new SdkError(
        SdkErrorCode.CapabilityNotSupported,
        'The configured server does not advertise MCP Skills and Resources',
      );
    return await work(client, skills);
  } finally {
    await client.close();
  }
}

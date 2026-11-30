import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { RUNTIME_VERSION } from '../traces/runtime-version';
import { TASK_ID_PATTERN } from '../tasks/spec';
import type { TaskCardMcpHandler } from './types';

/** Opt in to exactly one read on the native signed action-interactions surface. */
export function publishTaskCardMcp(options: {
  origins: readonly string[];
}): TaskCardMcpHandler {
  const origins = new Set(
    options.origins.map((value) => new URL(value).origin),
  );
  return async (request, read, onError) => {
    const origin = new URL(request.url).origin;
    const browser = request.headers.get('origin');
    if (!origins.has(origin) || (browser !== null && browser !== origin))
      return new Response('Forbidden', { status: 403 });
    // A fresh handler and server close over one request's owner and reader.
    // No session or tool result is shared. A handler built once could take
    // the reader only through `fetch(request, { authInfo })`, smuggled as a
    // function in `AuthInfo.extra`, and would share its in-flight set, event
    // bus and subscription cap across owners.
    return createMcpHandler(
      () => {
        const server = new McpServer({
          name: 'qiforge-owner-tasks',
          version: RUNTIME_VERSION,
        });
        server.registerTool(
          'get_task_card',
          {
            description:
              'Read a scheduled task in your oracle using an existing conversation session and task ID.',
            inputSchema: z.strictObject({
              sessionId: z.string().min(1).max(1024),
              taskId: z.string().regex(TASK_ID_PATTERN),
            }),
            annotations: { readOnlyHint: true, openWorldHint: false },
          },
          async ({ sessionId, taskId }) => {
            const result = await read(sessionId, taskId);
            return {
              content: [{ type: 'text', text: await result.text() }],
              isError: !result.ok,
            };
          },
        );
        return server;
      },
      // Reporting only (unsupported media type or protocol version, malformed
      // envelopes, internal errors): it never changes the response.
      { onerror: onError },
    ).fetch(request);
  };
}

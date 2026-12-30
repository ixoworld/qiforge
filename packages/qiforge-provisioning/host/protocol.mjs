import { reviewHtml } from './review.mjs';
const review = {
  uri: 'ui://qiforge-studio/run-review.html',
  name: 'Studio run review',
  description: 'Inspect the plan, authority and simulated results on Pandora.',
  mimeType: 'text/html;profile=mcp-app',
};
import { execute, tools } from './commands.mjs';
const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];
const response = (id, result) => ({ jsonrpc: '2.0', id, result });
export const rpcError = (id, code, message) => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
});
export async function protocol(ctx, request) {
  const { id, method, params = {} } = request ?? {};
  if (
    request?.jsonrpc !== '2.0' ||
    typeof method !== 'string' ||
    !(
      Number.isSafeInteger(id) ||
      (typeof id === 'string' && id.length <= 128) ||
      (id === undefined && method.startsWith('notifications/'))
    )
  )
    return rpcError(null, -32600, 'Invalid Request');
  if (id === undefined) return null;
  const send = (result) => response(id, result);
  const invalid = () => rpcError(id, -32602, 'Invalid params');
  if (!params || typeof params !== 'object' || Array.isArray(params))
    return invalid();
  switch (method) {
    case 'initialize':
      return send({
        protocolVersion: versions.includes(params.protocolVersion)
          ? params.protocolVersion
          : versions[0],
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'qiforge-studio-simulation', version: '1.0.0' },
      });
    case 'ping':
      return send({});
    case 'tools/list':
      return send({
        tools: tools.map((t) =>
          [
            'oracle_status',
            'oracle_apply',
            'oracle_resume',
            'oracle_cancel',
          ].includes(t.name)
            ? { ...t, _meta: { ui: { resourceUri: review.uri } } }
            : t,
        ),
      });
    case 'resources/list':
      return send({ resources: [review] });
    case 'resources/templates/list':
      return send({ resourceTemplates: [] });
    case 'resources/read':
      if (params.uri !== review.uri)
        return rpcError(id, -32002, 'Resource not found');
      return send({
        contents: [
          {
            uri: review.uri,
            mimeType: review.mimeType,
            text: reviewHtml,
            _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
          },
        ],
      });
    case 'tools/call': {
      if (!tools.some((tool) => tool.name === params.name)) return invalid();
      const structuredContent = await execute(
        ctx,
        params.name,
        params.arguments,
      );
      return send({
        isError: Boolean(structuredContent.error),
        structuredContent,
        content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
      });
    }
    default:
      return rpcError(id, -32601, 'Method not found');
  }
}

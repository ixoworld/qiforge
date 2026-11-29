import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import {
  SkillsExtension,
  memorySkillFiles,
} from '@modelcontextprotocol/server/ext/skills';
import { RUNTIME_VERSION } from '../traces/runtime-version';
import type { RuntimeCore } from '../core';
import type { PublicMcpReadTool } from './types';

interface PublicMcpOptions {
  /** Exact origins where this endpoint is served, including the local dev port. */
  origins: readonly string[];
  plugins: Record<
    string,
    { skills?: readonly string[]; tools?: readonly string[] }
  >;
}

/** Opt in to publishing selected public skill files and stateless read tools at /mcp. */
export function publishPublicMcp(options: PublicMcpOptions) {
  return (core: RuntimeCore) => {
    const files: Record<string, string | Uint8Array> = Object.create(null);
    const tools = new Map<string, PublicMcpReadTool>();
    for (const [name, members] of Object.entries(options.plugins)) {
      const plugin = core.plugins.find((candidate) => candidate.name === name);
      if (!plugin) {
        if (core.excluded.some((entry) => entry.plugin === name)) continue;
        throw new Error(`Unknown MCP plugin: ${name}`);
      }
      const manifest = core.registries.manifests
        .collect()
        .find((entry) => entry.pluginName === name)?.manifest;
      if (manifest?.requires?.length)
        throw new Error(`MCP plugin requires delegation: ${name}`);
      for (const skill of members.skills ?? []) {
        if (
          ![name, skill].every((part) =>
            /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(part),
          )
        )
          throw new Error(`Invalid MCP skill name: ${name}/${skill}`);
        const directory = plugin.skills?.[skill];
        if (!directory || !Object.hasOwn(directory, 'SKILL.md'))
          throw new Error(`Missing bundled SKILL.md: ${name}/${skill}`);
        for (const [path, bytes] of Object.entries(directory)) {
          if (
            path.includes('\\') ||
            path
              .split('/')
              .some((part) => !part || part === '..' || part === '.')
          )
            throw new Error(`Invalid MCP skill path: ${name}/${skill}/${path}`);
          files[`${name}/${skill}/${path}`] = bytes;
        }
      }
      const available = plugin.getPublicMcpTools?.(core.buildCtx(name)) ?? [];
      for (const toolName of members.tools ?? []) {
        const tool = available.find((candidate) => candidate.name === toolName);
        if (!tool)
          throw new Error(`Unknown public MCP tool: ${name}/${toolName}`);
        if (tools.has(toolName))
          throw new Error(`Duplicate public MCP tool: ${toolName}`);
        tools.set(toolName, tool);
      }
    }

    return createPublicMcpHandler({
      name: core.identity.name,
      origins: options.origins,
      files,
      tools: [...tools.values()],
    });
  };
}

/** Standalone Workers can serve the same public MCP contract without an oracle core. */
export function createPublicMcpHandler(options: {
  name: string;
  origins: readonly string[];
  files: Record<string, string | Uint8Array>;
  tools: readonly PublicMcpReadTool[];
}) {
  const origins = new Set(
    options.origins.map((origin) => new URL(origin).origin),
  );
  const hasSkills = Object.keys(options.files).length > 0;
  let catalog: ReturnType<typeof SkillsExtension.load> | undefined;
  const handler = createMcpHandler(async () => {
    const server = new McpServer({
      name: options.name,
      version: RUNTIME_VERSION,
    });
    if (hasSkills) {
      catalog ??= SkillsExtension.load(memorySkillFiles(options.files), {
        strict: true,
      });
      (await catalog).attach(server);
    }
    for (const tool of options.tools) {
      server.registerTool(
        tool.name,
        {
          description: tool.description,
          inputSchema: tool.schema,
          annotations: { readOnlyHint: true },
        },
        async (args, ctx) => ({
          content: [
            { type: 'text', text: await tool.read(args, ctx.mcpReq.signal) },
          ],
        }),
      );
    }
    return server;
  });
  return (request: Request) => {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    if (
      !origins.has(url.origin) ||
      (origin !== null && origin !== url.origin)
    ) {
      return new Response('Forbidden', { status: 403 });
    }
    return handler.fetch(request);
  };
}

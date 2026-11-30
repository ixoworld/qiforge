import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import {
  SkillsExtension,
  memorySkillFiles,
} from '@modelcontextprotocol/server/ext/skills';
import { mergeManifestOverride } from '../core/manifest';
import { RUNTIME_VERSION } from '../traces/runtime-version';
import type { PluginManifest } from '../plugin-api/types';
import type { OraclePlugin } from '../plugin-api/oracle-plugin';
import type { PublicMcpPublisher, PublicMcpReadTool } from './types';
export { publishTaskCardMcp } from './task-card';

interface PublicMcpOptions {
  /** Exact origins where this endpoint is served, including the local dev port. */
  origins: readonly string[];
  plugins: Record<
    string,
    { skills?: readonly string[]; tools?: readonly string[] }
  >;
}

/**
 * Opt in to publishing selected public skill files and stateless read tools
 * at /mcp. Checks the selection in three steps, each as early as it can run:
 * the origins, names and tool list here; the plugins, their manifests and
 * skill files in `check` (at module load in `createOracleWorker`); and the
 * tools each plugin offers in `publish`, which needs the env's core.
 */
export function publishPublicMcp(
  options: PublicMcpOptions,
): PublicMcpPublisher {
  for (const origin of options.origins) new URL(origin);
  const toolNames = new Set<string>();
  for (const [name, members] of Object.entries(options.plugins)) {
    for (const skill of members.skills ?? []) {
      if (![name, skill].every((part) => SKILL_NAME.test(part)))
        throw new Error(`Invalid MCP skill name: ${name}/${skill}`);
    }
    for (const toolName of members.tools ?? []) {
      if (toolNames.has(toolName))
        throw new Error(`Duplicate public MCP tool: ${toolName}`);
      toolNames.add(toolName);
    }
  }

  return {
    check(plugins, manifestOverrides = {}) {
      for (const [name, members] of Object.entries(options.plugins)) {
        const plugin = plugins.find((candidate) => candidate.name === name);
        if (!plugin) throw new Error(`Unknown MCP plugin: ${name}`);
        assertNoDelegation(
          name,
          mergeManifestOverride(plugin.manifest, manifestOverrides[name]),
        );
        skillFiles(plugin, members.skills);
      }
    },
    publish(core) {
      const files: Record<string, string | Uint8Array> = Object.create(null);
      const tools: PublicMcpReadTool[] = [];
      for (const [name, members] of Object.entries(options.plugins)) {
        const plugin = core.plugins.find(
          (candidate) => candidate.name === name,
        );
        if (!plugin) {
          if (core.excluded.some((entry) => entry.plugin === name)) continue;
          throw new Error(`Unknown MCP plugin: ${name}`);
        }
        assertNoDelegation(
          name,
          core.registries.manifests
            .collect()
            .find((entry) => entry.pluginName === name)?.manifest,
        );
        Object.assign(files, skillFiles(plugin, members.skills));
        const available = plugin.getPublicMcpTools?.(core.buildCtx(name)) ?? [];
        for (const toolName of members.tools ?? []) {
          const tool = available.find(
            (candidate) => candidate.name === toolName,
          );
          if (!tool)
            throw new Error(`Unknown public MCP tool: ${name}/${toolName}`);
          tools.push(tool);
        }
      }

      return createPublicMcpHandler({
        name: core.identity.name,
        origins: options.origins,
        files,
        tools,
      });
    },
  };
}

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function assertNoDelegation(
  name: string,
  manifest: PluginManifest | undefined,
): void {
  if (manifest?.requires?.length)
    throw new Error(`MCP plugin requires delegation: ${name}`);
}

/** The selected skills' files under `<plugin>/<skill>/`, each skill with its SKILL.md. */
function skillFiles(
  plugin: OraclePlugin,
  skills: readonly string[] = [],
): Record<string, string | Uint8Array> {
  const files: Record<string, string | Uint8Array> = Object.create(null);
  for (const skill of skills) {
    const directory = plugin.skills?.[skill];
    if (!directory || !Object.hasOwn(directory, 'SKILL.md'))
      throw new Error(`Missing bundled SKILL.md: ${plugin.name}/${skill}`);
    for (const [path, bytes] of Object.entries(directory)) {
      if (
        path.includes('\\') ||
        path.split('/').some((part) => !part || part === '..' || part === '.')
      )
        throw new Error(
          `Invalid MCP skill path: ${plugin.name}/${skill}/${path}`,
        );
      files[`${plugin.name}/${skill}/${path}`] = bytes;
    }
  }
  return files;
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

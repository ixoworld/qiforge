import type { z } from 'zod';
import type { RuntimeCore } from '../core';
import type { PluginManifestOverride } from '../core/manifest';
import type { OraclePlugin } from '../plugin-api/oracle-plugin';

/** Files relative to each Agent Skill's root, including its original SKILL.md. */
export type BundledSkills = Readonly<
  Record<string, Readonly<Record<string, string | Uint8Array>>>
>;

/** An anonymous read operation. No user, session, wallet or delegated context. */
export interface PublicMcpReadTool {
  name: string;
  description: string;
  schema: z.ZodObject;
  read(args: unknown, signal: AbortSignal): Promise<string>;
}

export type PublicMcpHandler = (
  request: Request,
) => Promise<Response> | Response;

/** What `publishPublicMcp` returns and `createOracleWorker({ publicMcp })` takes. */
export interface PublicMcpPublisher {
  /**
   * Checks the selection against the oracle's own plugins and manifest
   * overrides, without an env. `createOracleWorker` runs it at module load.
   */
  check(
    plugins: readonly OraclePlugin[],
    manifestOverrides?: Partial<Record<string, PluginManifestOverride>>,
  ): void;
  /** Builds the /mcp handler with one env's core; `createOracleWorker` runs it when it builds that core. */
  publish(core: RuntimeCore): PublicMcpHandler;
}

/**
 * Receives only the native card reader bound to this request's authenticated
 * owner. `read` never throws: a failed read comes back as an error response
 * the shell has already logged. `onError` reports the MCP SDK's own
 * rejections and internal errors to the shell's log.
 */
export type TaskCardMcpHandler = (
  request: Request,
  read: (sessionId: string, taskId: string) => Promise<Response>,
  onError: (error: Error) => void,
) => Promise<Response>;

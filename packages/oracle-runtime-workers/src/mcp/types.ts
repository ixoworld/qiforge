import type { z } from 'zod';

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

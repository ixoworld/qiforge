import { z } from 'zod';
import { canonicalJson } from '../src/canonical.ts';
import { RunSchema } from '../src/contracts.ts';
import { hash } from './commands.mjs';
import { protocol, rpcError } from './protocol.mjs';

const { Request, Response, URL, TextDecoder } = globalThis;
const principals = z
  .array(
    z.strictObject({
      tenant: RunSchema.shape.runId,
      agentDid: RunSchema.shape.agentDid,
      ownerDid: RunSchema.shape.ownerDid,
      tokenHash: RunSchema.shape.planDigest,
      simulate: z.boolean().default(false),
    }),
  )
  .min(1)
  .max(128)
  .refine((list) => new Set(list.map((a) => a.tokenHash)).size === list.length);
const credentials = (env) =>
  principals.parse(JSON.parse(env.STUDIO_CREDENTIALS));
const namespace = ({ tenant, agentDid, ownerDid }) =>
  hash(canonicalJson({ tenant, agentDid, ownerDid }));
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};
const reject = (status) => new Response(null, { status, headers });
const json = (body) => Response.json(body, { headers });
const limit = 128 * 1024;
async function readBody(req) {
  if (!req.body) return null;
  const bytes = new Uint8Array(limit);
  const reader = req.body.getReader();
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > limit) {
      await reader.cancel();
      return null;
    }
    bytes.set(value, length);
    length += value.length;
  }
  return bytes.subarray(0, length);
}
export default {
  async fetch(req, env) {
    try {
      const url = new URL(req.url);
      if (url.pathname !== '/mcp' || url.search) return reject(404);
      if (req.method !== 'POST') return reject(405);
      if (req.headers.has('Origin') && req.headers.get('Origin') !== url.origin)
        return reject(403);
      const auth = req.headers.get('Authorization');
      if (!/^Bearer [a-f0-9]{64}$/.test(auth)) return reject(401);
      const tokenHash = await hash(auth.slice(7));
      const actor = credentials(env).find((a) => a.tokenHash === tokenHash);
      if (!actor) return reject(401);
      if (
        req.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !==
        'application/json'
      )
        return reject(415);
      const body = await readBody(req);
      if (!body) return reject(413);
      // No bearer or client-supplied headers are forwarded. Resolve the
      // principal again using the current private configuration in the object.
      const scope = await namespace(actor);
      const stub = env.RUNS.get(env.RUNS.idFromName(scope));
      return await stub.fetch(
        new Request('https://studio.internal/mcp', {
          method: 'POST',
          redirect: 'manual',
          headers: { 'X-Scope': scope, 'X-Credential-Hash': tokenHash },
          body,
        }),
      );
    } catch {
      return reject(503);
    }
  },
};

export class StudioRuns {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.env = env;
  }
  async fetch(req) {
    const { storage, env } = this;
    const now = () => Math.floor(Date.now() / 1000);
    try {
      const actor = credentials(env).find(
        (a) => a.tokenHash === req.headers.get('X-Credential-Hash'),
      );
      if (!actor) return reject(401);
      const scope = await namespace(actor);
      if (scope !== req.headers.get('X-Scope')) return reject(403);
      const rpm = z.coerce
        .number()
        .int()
        .min(1)
        .max(10000)
        .parse(env.RPM_LIMIT ?? 120);
      const permitted = await storage.transaction(async (tx) => {
        const minute = Math.floor(now() / 60);
        const prior = await tx.get('quota');
        const used = prior?.minute === minute ? prior.used : 0;
        if (used >= rpm) return false;
        await tx.put('quota', { minute, used: used + 1 });
        return true;
      });
      if (!permitted) return reject(429);
      let message;
      try {
        message = JSON.parse(
          new TextDecoder('utf-8', { fatal: true }).decode(
            await req.arrayBuffer(),
          ),
        );
        canonicalJson(message);
      } catch {
        return json(rpcError(null, -32700, 'Invalid JSON'));
      }
      const result = await protocol(
        { env, storage, actor, scope, now },
        message,
      );
      return result ? json(result) : reject(202);
    } catch {
      return reject(503);
    }
  }
}

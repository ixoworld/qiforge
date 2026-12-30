// Loopback-only simulator. Synthetic keys are isolated from the production MCP host.
import {
  createScopedStudioRun,
  createRunJournal,
  durableEnforcementStore,
  durableJournalStore,
  prepareEffects,
  scopePhase,
  rightByStep,
  scopedGrantBytes,
} from '../src/index.ts';
import { base64urlnopad } from '@scure/base';
import { commitment } from '../src/effects-content.ts';
import plan from '../fixtures/cold-chain.json';
import material from '../fixtures/effects-material.json';
import { scopedReviewHtml } from '../host/scoped-review.mjs';
const { Response, URL, crypto } = globalThis;
const labels = [
  'Verify recovery and key rotation',
  'Fund the Oracle',
  'Create the Oracle account',
  'Set up Matrix',
  'Upload the public profile',
  'Register the entity',
  'Upload the domain card',
  'Link the domain card',
  'Upload the agent card',
  'Link the agent card',
  'Upload the authorisation document',
  'Link the authorisation document',
  'Register the agreement key',
  'Publish the free service to the index',
  'Write private description',
  'Write private changelog',
  'Write private domain.md',
  'Anchor the private domain reference',
  'Deploy the MCP Worker',
  'Deploy the Oracle Worker',
];
const now = () => Math.floor(Date.now() / 1000);
const headers = {
  'cache-control': 'no-store',
  'content-security-policy':
    "default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const json = (body, status = 200) => Response.json(body, { status, headers });
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.hostname !== '127.0.0.1' || url.search) return json({}, 403);
    if (req.method === 'GET' && url.pathname === '/')
      return new Response(scopedReviewHtml, {
        headers: { ...headers, 'content-type': 'text/html;charset=utf-8' },
      });
    if (
      !(req.method === 'GET' && url.pathname === '/state') &&
      !(
        req.method === 'POST' &&
        url.pathname === '/decision' &&
        req.headers.get('origin') === url.origin &&
        req.headers.get('content-type')?.split(';')[0] === 'application/json'
      )
    )
      return json({}, 403);
    return env.RUN.get(env.RUN.idFromName('fixture')).fetch(req);
  },
};
async function key(jwk, op) {
  const raw = JSON.parse(jwk);
  delete raw.alg;
  if (op === 'verify') {
    delete raw.d;
    raw.key_ops = ['verify'];
  }
  return crypto.subtle.importKey('jwk', raw, 'Ed25519', false, [op]);
}
export class Fixture {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
  async fetch(req) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const db = this.ctx.storage;
      const env = this.env;
      const bundle = await prepareEffects(plan, material);
      // The fixed labels, funding target and prices belong only to this preview.
      if (
        bundle.planDigest !==
        'sha256:85cf1998a4a42a9c0d7c61c6014103035b62d26b038a7acb9e2d46a4b0dfcf03'
      )
        return json({}, 409);
      const steps = bundle.effects.map(({ id }, i) => ({
        label: labels[i],
        group: scopePhase(id) === 'identity' ? 'identity' : 'publish',
        right: rightByStep[id],
      }));
      let state = await db.get('preview');
      const fresh = !state;
      state ??= {
        phase: 'review',
        verified: 0,
        total: steps.length,
        revision: 0,
        steps,
        owner: plan.ownerDid,
        expiresAt: now() + 300,
        planDigest: bundle.planDigest,
        runId: 'studio-' + crypto.randomUUID(),
      };
      const request = {
        version: 1,
        ownerDid: plan.ownerDid,
        agentDid: 'did:web:agent.example.test',
        audience: 'did:web:studio.example.test',
        chainId: plan.chainId,
        runId: state.runId,
        planDigest: state.planDigest,
        actionIds: plan.actions.map((a) => a.id),
        maxSpendUixo: 370000,
        expiresAt: state.expiresAt,
        nonce: state.runId,
      };
      const journal = createRunJournal({
        now,
        signingKey: await key(env.JOURNAL, 'sign'),
        verificationKey: await key(env.JOURNAL, 'verify'),
        store: durableJournalStore(db),
      });
      const dispatch = async ({ effect, effectId }) => {
        if (await db.get('receipt:' + effect.id)) throw Error('duplicate');
        const receipt = {
          status: 'confirmed',
          effectId,
          inputDigest: effect.inputDigest,
          providerReceiptDigest: await commitment({
            effectId,
            simulation: true,
          }),
          outputDigest: plan.artifacts.app,
          costUixo: effect.id === 'fund' ? 250000 : 0,
        };
        await db.put('receipt:' + effect.id, receipt);
      };
      const run = await createScopedStudioRun({
        plan,
        material,
        request,
        journal,
        now,
        tenant: 'local-test',
        ownerKey: await key(env.OWNER, 'verify'),
        store: durableEnforcementStore(db),
        supports: async (right) => right !== env.UNSUPPORTED,
        active: async () => true,
        quotes: Object.fromEntries(bundle.effects.map((e) => [e.id, 0])),
        resolve: async (expected) => {
          const receipt = await db.get('receipt:' + expected.producer);
          if (!receipt || receipt.inputDigest !== expected.producerInput)
            return null;
          return {
            ...expected,
            providerReceiptDigest: receipt.providerReceiptDigest,
            ...(expected.producer === 'prepare-custody'
              ? { rotationVerified: true, recoveryVerified: true }
              : {}),
          };
        },
        consent: {
          approved: async () => Boolean(await db.get('reviewed')),
          start: async () => {
            throw Error();
          },
          status: async () => {
            throw Error();
          },
        },
        ports: {
          signer: async () => 'signature://simulation/opaque',
          transport: dispatch,
          custody: dispatch,
          readback: async ({ effect }) =>
            (await db.get('receipt:' + effect.id)) ?? { status: 'absent' },
        },
      });
      try {
        if (fresh) {
          await run.start();
          await db.put('preview', state);
        }
        if (['completed', 'blocked', 'declined'].includes(state.phase))
          return json(state, req.method === 'GET' ? 200 : 409);
        if (state.expiresAt <= now()) throw Error('expired');
        if (req.method === 'GET') return json(state);
        const input = await req.json().catch(() => null);
        if (
          !input ||
          input.phase !== state.phase ||
          input.revision !== state.revision ||
          Object.keys(input).length !== 3 ||
          !['approve', 'decline'].includes(input.decision)
        )
          return json(state, 409);
        state.revision++;
        if (input.decision === 'decline') {
          await run.decline((await run.load()).run.revision);
          state.phase = 'declined';
        } else if (state.phase === 'review') {
          await db.put('reviewed', true);
          state.phase = await run.next();
        } else {
          const grant = await run.challenge();
          if (
            grant.phase !==
            (state.phase === 'identity' ? 'identity' : 'publication')
          )
            throw Error('phase');
          const signature = await crypto.subtle.sign(
            'Ed25519',
            await key(env.OWNER, 'sign'),
            scopedGrantBytes(grant),
          );
          await run.accept(grant, new Uint8Array(signature));
          if (env.RECEIVER) {
            const body = JSON.stringify({
              grant,
              signature: base64urlnopad.encode(new Uint8Array(signature)),
            });
            const response = await globalThis.fetch(
              'https://probe.invalid/batch',
              { method: 'POST', body, redirect: 'manual' },
            );
            if (!response.ok) throw Error('Receiver denied');
            const report = await response.json();
            if (
              report.mode !== 'simulation' ||
              report.network !== 'pandora-8' ||
              report.verified.length !== grant.effects.length
            )
              throw Error('Receiver mismatch');
            for (const [i, item] of grant.effects.entries()) {
              if (
                report.verified[i] !==
                (await commitment({
                  effectId: item.effectId,
                  simulation: true,
                }))
              )
                throw Error('Wrong receipt');
            }
          }
          const trace = await run.advanceBatch();
          state.verified = trace.receipts.length;
          const phase = await run.next();
          if (phase === 'publication') {
            const challenge = await run.challenge();
            state.entity = challenge.identity.identifier;
            state.phase = 'publish';
          } else if (phase === 'completed') state.phase = 'completed';
          else throw Error('stopped');
        }
      } catch (err) {
        if (env.DEBUG && !env.UNSUPPORTED) globalThis.console.warn(err.message);
        state.phase = 'blocked';
        state.verified = await run.load().then(
          (t) => t.receipts.length,
          () => 0,
        );
        state.reason =
          state.expiresAt <= now()
            ? 'Review expired. Start a new run.'
            : 'Scoped authorisation unavailable. Further operations stopped.';
      }
      await db.put('preview', state);
      return json(state);
    });
  }
}

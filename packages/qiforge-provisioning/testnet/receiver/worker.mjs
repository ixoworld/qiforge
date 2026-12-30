// Testnet contract probe. Accept only the pinned ephemeral test key and the
// compiled fixture. No wallet, signing secret or provider write bindings.
import { base64urlnopad } from '@scure/base';
import {
  createScopedProvider,
  createScopedEnforcement,
  durableEnforcementStore,
  prepareEffects,
  createEffectAdapters,
  scopedGrantBytes,
  canonicalJson,
} from '../../src/index.ts';
import { commitment } from '../../src/effects-content.ts';
import plan from '../../fixtures/cold-chain.json';
import material from '../../fixtures/effects-material.json';
const { crypto, Response, URL, fetch, AbortSignal } = globalThis;
const now = () => Math.floor(Date.now() / 1000);
const reply = (body, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const deny = () => reply({ error: 'unavailable' }, 403);
const key = (env) =>
  crypto.subtle.importKey(
    'raw',
    base64urlnopad.decode(env.TEST_KEY),
    'Ed25519',
    false,
    ['verify'],
  );
export default {
  async fetch(req, env) {
    if (
      !env.TEST_KEY ||
      !(Number(env.UNTIL) > now()) ||
      req.method !== 'POST' ||
      new URL(req.url).pathname !== '/batch' ||
      !(Number(req.headers.get('content-length')) <= 24000)
    )
      return deny();
    try {
      const body = await req.json();
      const { grant, signature } = body;
      if (
        !(await crypto.subtle.verify(
          'Ed25519',
          await key(env),
          base64urlnopad.decode(signature),
          scopedGrantBytes(grant),
        ))
      )
        return deny();
      if (
        !/^studio-[a-f0-9-]{36}$/.test(grant.request.runId) ||
        grant.request.expiresAt > now() + 300 ||
        grant.request.expiresAt <= now()
      )
        return deny();
      return await env.QA.get(env.QA.idFromName(grant.request.runId)).fetch(
        'https://qa.invalid/',
        { method: 'POST', body: JSON.stringify({ grant, signature }) },
      );
    } catch {
      return deny();
    }
  },
};
export class Receiver {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
  async alarm() {
    await this.ctx.storage.deleteAll();
  }
  async fetch(req) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const db = this.ctx.storage;
      const { grant, signature } = await req.json();
      if (await db.get('used:' + grant.phase))
        return reply({ error: 'duplicate' }, 409);
      const bundle = await prepareEffects(plan, material);
      const { runId, expiresAt } = grant.request;
      const request = {
        version: 1,
        ownerDid: plan.ownerDid,
        agentDid: 'did:web:agent.example.test',
        audience: 'did:web:studio.example.test',
        chainId: 'pandora-8',
        runId,
        planDigest: bundle.planDigest,
        actionIds: plan.actions.map((a) => a.id),
        maxSpendUixo: 370000,
        expiresAt,
        nonce: runId,
      };
      if (canonicalJson(request) !== canonicalJson(grant.request))
        return deny();
      const network = await fetch('https://testnet.ixo.earth/rpc/status', {
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      if (!network.ok) return deny();
      const { result } = await network.json();
      if (
        result?.node_info?.network !== 'pandora-8' ||
        result.sync_info?.catching_up !== false
      )
        return reply({ error: 'network' }, 503);
      const height = result.sync_info.latest_block_height;
      await db.setAlarm(expiresAt * 1000 + 60000);
      const config = {
        plan,
        material,
        request,
        now,
        tenant: 'local-test',
        ownerKey: await key(this.env),
        store: durableEnforcementStore(db),
        supports: async () => true,
        active: async () => now() < expiresAt && now() < Number(this.env.UNTIL),
        quotes: Object.fromEntries(bundle.effects.map((e) => [e.id, 0])),
        async resolve(expected) {
          const observed = await db.get('qa:' + expected.producer);
          if (!observed || observed.inputDigest !== expected.producerInput)
            return null;
          return {
            ...expected,
            providerReceiptDigest: observed.providerReceiptDigest,
            ...(expected.producer === 'prepare-custody'
              ? { rotationVerified: true, recoveryVerified: true }
              : {}),
          };
        },
      };
      async function record({ effect, effectId }) {
        const name = 'qa:' + effect.id;
        if (await db.get(name)) throw Error('duplicate');
        await db.put(name, {
          status: 'confirmed',
          effectId,
          inputDigest: effect.inputDigest,
          providerReceiptDigest: await commitment({
            effectId,
            simulation: true,
          }),
          outputDigest: plan.artifacts.app,
          costUixo: effect.id === 'fund' ? 250000 : 0,
        });
      }
      const receiver = await createScopedProvider({
        ...config,
        ports: {
          signer: async () => 'signature://simulation/opaque',
          transport: record,
          custody: record,
          readback: async ({ effect }) =>
            (await db.get('qa:' + effect.id)) ?? { status: 'absent' },
        },
      });
      const coordinator = await createScopedEnforcement({
        ...config,
        active: receiver.active,
      });
      await receiver.preflight();
      await coordinator.accept(grant, base64urlnopad.decode(signature));
      await db.put('used:' + grant.phase, true);
      const adapters = createEffectAdapters(
        bundle,
        coordinator.protect(receiver.ports),
      );
      const verified = [];
      for (const { step, actionId, inputDigest, effectId } of grant.effects) {
        const approval = await coordinator.authorize({
          effect: { step, actionId, inputDigest, effectId },
          request,
          remainingUixo: request.maxSpendUixo,
        });
        if (!approval)
          return reply({ error: 'authority', count: verified.length }, 403);
        await adapters.dispatch(step, effectId);
        const observed = await adapters.readback(step, effectId);
        if (observed.status !== 'confirmed') return deny();
        verified.push(observed.providerReceiptDigest);
      }
      return reply({
        mode: 'simulation',
        network: 'pandora-8',
        height,
        verified,
      });
    });
  }
}

import { hex } from '@scure/base';
import { z } from 'zod';
import { canonicalJson, planDigest } from '../src/canonical.ts';
import { PlanSchema, RunSchema } from '../src/contracts.ts';
import {
  createRunJournal,
  durableJournalStore,
  journalCheckpoint,
} from '../src/journal.ts';
import { describeAuthority } from '../src/enforcement.ts';
const { crypto, TextEncoder } = globalThis;
const encode = (text) => new TextEncoder().encode(text);
export const hash = async (text) =>
  'sha256:' +
  hex.encode(
    new Uint8Array(await crypto.subtle.digest('SHA-256', encode(text))),
  );
const digest = (value) => hash(canonicalJson(value));
const identity = z.strictObject({ runId: RunSchema.shape.runId });
const change = identity.extend({ revision: RunSchema.shape.revision });
const preview = z.strictObject({ plan: PlanSchema });
const commands = {
  oracle_plan: [
    preview,
    'Preview a validated Pandora plan and authority requirements.',
  ],
  oracle_validate: [preview, 'Validate a Pandora plan without persistence.'],
  oracle_apply: [
    identity.extend({ plan: PlanSchema }),
    'Open or recover a simulated run. Reuse the run ID on retry.',
  ],
  oracle_status: [identity, 'Read the current redacted run summary.'],
  oracle_resume: [
    change,
    'Advance one simulated action or reconcile a pending result.',
  ],
  oracle_cancel: [change, 'Stop an idle simulation permanently.'],
  oracle_manifest: [
    identity,
    'Read the signed simulation manifest and receipt trace.',
  ],
};
export const tools = Object.entries(commands).map(
  ([name, [schema, description]]) => ({
    name,
    description,
    inputSchema: z.toJSONSchema(schema, { io: 'input' }),
  }),
);
const states = {
  planned: 'resume',
  'awaiting-consent': 'request-owner-review',
  executing: 'wait-for-writer',
  reconciling: 'reconcile',
  completed: 'none',
  cancelled: 'none',
  disputed: 'inspect-conflict',
};
export const failure = (code) => ({ version: 1, error: { code } });
const errors = new Map([
  ['Journal writer busy', 'RUN_BUSY'],
  ['Stale journal revision', 'STALE_REVISION'],
  ['Journal not found', 'NOT_FOUND'],
  ['Journal terminal', 'TERMINAL'],
]);
const metadata = { version: 1, mode: 'simulation' };
async function signingKeys(env) {
  const { kty, crv, d, x } = JSON.parse(env.STUDIO_SIGNING_KEY);
  const pub = { kty, crv, x };
  const signingKey = await crypto.subtle.importKey(
    'jwk',
    { ...pub, d },
    'Ed25519',
    false,
    ['sign'],
  );
  const verificationKey = await crypto.subtle.importKey(
    'jwk',
    pub,
    'Ed25519',
    false,
    ['verify'],
  );
  return { signingKey, verificationKey, keyId: await digest(pub) };
}
const manifestBytes = (value) =>
  encode('qiforge-studio/simulation/v1\n' + canonicalJson(value));
export async function verifyManifest(manifest, key) {
  const { signature, ...body } = manifest;
  return crypto.subtle.verify(
    'Ed25519',
    key,
    hex.decode(signature),
    manifestBytes(body),
  );
}
function reviewOf(plan) {
  const [first] = plan.services;
  return {
    name: plan.profile.name,
    service: first.name,
    pricePay: first.price.amount,
    services: plan.services.map((s) => ({
      name: s.name,
      pricePay: s.price.amount,
    })),
    ownerDid: plan.ownerDid,
    chainId: plan.chainId,
    domain: Boolean(plan.domain),
    fundingUixo: plan.actions.reduce((n, a) => n + (a.amountUixo ?? 0), 0),
    feesUixo: plan.actions.reduce((n, a) => n + a.maxFeeUixo, 0),
    actions: plan.actions.map(({ id, kind, maxFeeUixo }) => ({
      id,
      kind,
      maxFeeUixo,
    })),
  };
}
function summary(trace, now, review) {
  const { run, receipts, effects, pending } = trace;
  const { runId, revision, state, planDigest, receiptDigests } = run;
  const waiting = state === 'awaiting-consent';
  const active = pending && pending.writerUntil > now();
  return {
    ...metadata,
    review,
    runId,
    revision,
    state,
    planDigest,
    receiptDigests,
    ...(waiting ? { handoffRef: 'studio:review:' + runId } : {}),
    ...(active ? { retryAt: pending.writerUntil } : {}),
    nextAction:
      pending && !active && state !== 'disputed' ? 'reconcile' : states[state],
    steps: effects.map(({ actionId }, i) => ({
      actionId,
      state:
        i < receipts.length
          ? 'verified'
          : i === receipts.length
            ? state
            : 'queued',
    })),
  };
}

// A local, zero-cost provider stub. The stored observation survives an
// interrupted response. It cannot call a wallet, a cloud API or the network.
function simulation(storage, env, actor, scope) {
  const allowed = () => env.STUDIO_STOP === 'false' && actor.simulate;
  const key = (e) => 'sim:' + e.effectId;
  return {
    async authorize(e) {
      return allowed() ? digest({ simulation: scope, e }) : null;
    },
    async readback(e) {
      return (await storage.get(key(e))) ?? { status: 'absent' };
    },
    async dispatch(e) {
      const result = {
        status: 'confirmed',
        effectId: e.effectId,
        inputDigest: e.inputDigest,
        providerReceiptDigest: await digest({
          simulation: 'receipt',
          scope,
          e,
        }),
        outputDigest: await digest({ simulation: 'output', scope, e }),
        costUixo: 0,
      };
      await storage.transaction(async (tx) => {
        if (!(await tx.get(key(e))) && allowed()) await tx.put(key(e), result);
      });
    },
  };
}
export async function execute(
  { env, storage, actor, scope, now },
  name,
  input,
) {
  if (!Object.hasOwn(commands, name)) return failure('INVALID_INPUT');
  const args = commands[name][0].safeParse(input);
  if (!args.success) return failure('INVALID_INPUT');
  const { runId, revision, plan } = args.data;
  if (plan && plan.ownerDid !== actor.ownerDid) return failure('NOT_FOUND');
  if (name === 'oracle_plan' || name === 'oracle_validate') {
    return {
      ...metadata,
      planDigest: await planDigest(plan),
      authority: describeAuthority(plan),
    };
  }
  if (
    (name === 'oracle_apply' || name === 'oracle_resume') &&
    env.STUDIO_STOP !== 'false'
  )
    return failure('STOPPED');
  const keys = await signingKeys(env);
  // Commit public review data with the first journal snapshot. Each signed
  // input digest covers that summary and the plan digest. Never persist a plan.
  const reviewKey = 'review:' + runId;
  const store = durableJournalStore({
    get: (key) => storage.get(key),
    transaction: (fn) =>
      storage.transaction(async (tx) => {
        const wrote = await fn(tx);
        if (wrote && plan && (await tx.get(reviewKey)) === undefined)
          await tx.put(reviewKey, reviewOf(plan));
        return wrote;
      }),
  });
  const journal = createRunJournal({ store, ...keys, now });
  const driver = simulation(storage, env, actor, scope);
  try {
    if (plan && (await store.read(runId)) === undefined) {
      const digestOfPlan = await planDigest(plan);
      const effects = await Promise.all(
        plan.actions.map(async (action) => ({
          actionId: action.id,
          step: action.kind,
          inputDigest: await digest({
            scope,
            review: reviewOf(plan),
            actionId: action.id,
            step: action.kind,
            planDigest: digestOfPlan,
          }),
        })),
      );
      try {
        await journal.start({ runId, agentDid: actor.agentDid, plan, effects });
      } catch (e) {
        // A racing create is safe to observe only after rechecking its digest.
        if (e.message !== 'Stale journal revision') throw e;
      }
    }
    let trace = await journal.load(runId);
    if (
      trace.run.ownerDid !== actor.ownerDid ||
      trace.run.agentDid !== actor.agentDid
    )
      return failure('NOT_FOUND');
    if (plan && trace.run.planDigest !== (await planDigest(plan)))
      return failure('RUN_CONFLICT');
    const review = await storage.get(reviewKey);
    for (const { inputDigest, actionId, step } of trace.effects) {
      if (
        inputDigest !==
        (await digest({
          scope,
          review,
          actionId,
          step,
          planDigest: trace.run.planDigest,
        }))
      )
        return failure('INTERNAL');
    }
    if (name === 'oracle_cancel') trace = await journal.cancel(runId, revision);
    if (name === 'oracle_resume') {
      if (trace.run.revision !== revision) return failure('STALE_REVISION');
      if (['cancelled', 'completed', 'disputed'].includes(trace.run.state))
        return failure('TERMINAL');
      trace = await journal.advance(runId, revision, driver);
    }
    if (
      name === 'oracle_apply' &&
      !actor.simulate &&
      trace.run.revision === 0
    ) {
      trace = await journal.advance(runId, 0, driver);
    }
    const result = summary(trace, now, review);
    if (name !== 'oracle_manifest') return result;
    const body = {
      ...result,
      scope,
      keyId: keys.keyId,
      trace,
      checkpoint: await journalCheckpoint(trace),
    };
    const sig = await crypto.subtle.sign(
      'Ed25519',
      keys.signingKey,
      manifestBytes(body),
    );
    return { ...body, signature: hex.encode(new Uint8Array(sig)) };
  } catch (e) {
    return failure(errors.get(e.message) ?? 'INTERNAL');
  }
}

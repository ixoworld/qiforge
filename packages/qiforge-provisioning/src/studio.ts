import { canonicalJson, planDigest } from './canonical.js';
import {
  AuthorityRequestSchema,
  PlanSchema,
  type Plan,
  type AuthorityRequest,
} from './contracts.js';
import {
  createEffectAdapters,
  prepareEffects,
  type EffectMaterial,
  type EffectPorts,
} from './effects.js';
import type { createStudioConsent } from './consent.js';
import type {
  createRunJournal,
  JournalEffect,
  JournalSnapshot,
} from './journal.js';

type Journal = ReturnType<typeof createRunJournal>;
type Consent = ReturnType<typeof createStudioConsent>;

export interface StudioRunOptions {
  plan: Plan;
  request: AuthorityRequest;
  material: EffectMaterial;
  journal: Journal;
  consent: Pick<Consent, 'start' | 'approved' | 'status'>;
  ports: EffectPorts;
  /**
   * Trusted provider policy, called before reservation and again before dispatch.
   * Check the caller, target, current grant and quote against the remaining ceiling.
   * Return the same evidence digest while valid, or null. Never return a bearer.
   */
  authority: (context: {
    request: AuthorityRequest;
    effect: JournalEffect;
    remainingUixo: number;
  }) => Promise<string | null>;
}

function requireMatch(ok: boolean): asserts ok {
  if (!ok) throw new Error('Studio run binding mismatch');
}

/** Trusted server composition. Expose only the handoff and redacted status to clients. */
export async function createStudioRun(options: StudioRunOptions) {
  const { journal, consent, ports, authority } = options;
  const plan = PlanSchema.parse(JSON.parse(canonicalJson(options.plan)));
  const request = AuthorityRequestSchema.parse(
    JSON.parse(canonicalJson(options.request)),
  );
  const material = JSON.parse(canonicalJson(options.material));
  const { runId, agentDid } = request;
  requireMatch(
    request.ownerDid === plan.ownerDid &&
      request.chainId === plan.chainId &&
      request.planDigest === (await planDigest(plan)) &&
      canonicalJson(request.actionIds) ===
        canonicalJson(plan.actions.map((a) => a.id)) &&
      request.maxSpendUixo ===
        plan.actions.reduce(
          (n, a) => n + a.maxFeeUixo + (a.amountUixo ?? 0),
          0,
        ),
  );
  const prepared = await prepareEffects(plan, material);
  requireMatch(prepared.planDigest === request.planDigest);
  const schedule = prepared.effects.map(({ actionId, id, inputDigest }) => ({
    actionId,
    step: id,
    inputDigest,
  }));

  // Show the exact unsigned wire fields and public card bytes. Never copy a
  // custody reference, credential handle or private file into the review.
  const review = prepared.effects.map(({ port, payload, id }, i) => {
    const item = schedule[i]!;
    if (
      port === 'signer' ||
      payload.public === true ||
      id === 'publish-index'
    ) {
      return { ...item, publicDetails: canonicalJson(payload) };
    }
    if (id.startsWith('vfs-')) {
      const { namespace, path, cid, visibility, createOnly } = payload;
      return {
        ...item,
        publicDetails: canonicalJson({
          namespace,
          path,
          cid,
          visibility,
          createOnly,
        }),
      };
    }
    if (id.startsWith('deploy-')) {
      const { accountId, name, bundle, subdomain, createOnly } = payload;
      return {
        ...item,
        publicDetails: canonicalJson({
          accountId,
          name,
          bundle,
          subdomain,
          createOnly,
          ...(id === 'deploy-oracle'
            ? { serviceBinding: payload.serviceBinding }
            : {}),
        }),
      };
    }
    return item;
  });
  function verify(trace: JournalSnapshot) {
    const { run, effects } = trace;
    requireMatch(
      run.runId === runId &&
        run.agentDid === agentDid &&
        run.ownerDid === request.ownerDid &&
        run.planDigest === request.planDigest &&
        run.chainId === request.chainId &&
        canonicalJson(schedule) ===
          canonicalJson(
            effects.map(({ actionId, step, inputDigest }) => ({
              actionId,
              step,
              inputDigest,
            })),
          ),
    );
    return trace;
  }
  async function load() {
    return verify(await journal.load(runId));
  }
  async function start() {
    return verify(
      await journal.start({ runId, plan, agentDid, effects: schedule }),
    );
  }
  async function handoff() {
    const trace = await load();
    requireMatch(!['completed', 'disputed'].includes(trace.run.state));
    return consent.start(plan, request, review);
  }
  async function advance(revision: number) {
    const trace = await load();
    requireMatch(trace.run.revision === revision);
    const next = trace.effects[trace.receipts.length];
    if (!next || trace.run.state === 'disputed') return trace;
    const action = plan.actions.find((a) => a.id === next.actionId);
    if (!action) throw new Error('Unknown action');
    const remainingUixo = trace.receipts.reduce(
      (n, { receipt: r }) => (r.actionId === action.id ? n - r.costUixo : n),
      action.maxFeeUixo + (action.amountUixo ?? 0),
    );
    requireMatch(Number.isSafeInteger(remainingUixo) && remainingUixo >= 0);
    const current = () => consent.approved(plan, request, review);
    if (!(await current())) throw new Error('Fresh owner consent required');
    async function proof(effect: JournalEffect) {
      requireMatch(canonicalJson(effect) === canonicalJson(next));
      if (!(await current())) return null;
      return authority({
        effect,
        request: structuredClone(request),
        remainingUixo,
      });
    }
    let evidence: string | null = null;
    const adapters = createEffectAdapters(prepared, {
      custody: (input) => ports.custody(input),
      readback: (input) => ports.readback(input),
      transport: (input) => ports.transport(input),
      signer: async (input) => {
        const ref = await ports.signer(input);
        // A wallet handoff can outlive the grant. Never forward its signature
        // reference to the transport if the owner session or proof changed.
        requireMatch(
          evidence !== null &&
            (await proof(next)) === evidence &&
            (await current()),
        );
        return ref;
      },
    });
    return verify(
      await journal.advance(runId, revision, {
        async authorize(effect) {
          evidence = await proof(effect);
          return evidence;
        },
        async readback(effect) {
          requireMatch(canonicalJson(effect) === canonicalJson(next));
          const seen = await adapters.readback(effect.step, effect.effectId);
          if (seen.status === 'confirmed' && seen.costUixo > remainingUixo)
            return { status: 'conflict' };
          return seen;
        },
        async dispatch(effect) {
          requireMatch(
            evidence !== null &&
              (await proof(effect)) === evidence &&
              (await current()),
          );
          await adapters.dispatch(effect.step, effect.effectId);
        },
      }),
    );
  }
  return {
    start,
    load,
    handoff,
    advance,
    reviewApproved: () => consent.approved(plan, request, review),
    status: () => consent.status(runId),
  };
}

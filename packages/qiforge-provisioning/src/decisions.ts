import { createStudioRun, type StudioRunOptions } from './studio.js';
import { createScopedEnforcement, scopePhase } from './scoped.js';

type Options = Parameters<typeof createScopedEnforcement>[0] &
  Pick<StudioRunOptions, 'journal' | 'consent' | 'ports'>;

/** Trusted server only. Keep grant challenges on the authenticated owner channel. */
export async function createScopedStudioRun(options: Options) {
  const gate = await createScopedEnforcement(options);
  const run = await createStudioRun({
    ...options,
    authority: gate.authorize,
    ports: gate.protect(options.ports),
  });
  const start = async () => {
    await gate.preflight();
    return run.start();
  };
  async function next() {
    const trace = await run.load();
    if (trace.run.state === 'completed') return 'completed';
    if (['disputed', 'cancelled'].includes(trace.run.state)) return 'blocked';
    await gate.preflight();
    if (!(await run.reviewApproved()))
      return trace.receipts.length || trace.pending ? 'blocked' : 'review';
    const effect = trace.effects[trace.receipts.length];
    if (!effect) return 'blocked';
    const phase = scopePhase(effect.step);
    if (await gate.accepted(phase)) return 'execute';
    if (
      trace.pending ||
      trace.receipts.some((_, i) => scopePhase(trace.effects[i].step) === phase)
    )
      return 'blocked';
    return phase;
  }
  async function challenge() {
    const phase = await next();
    if (phase !== 'identity' && phase !== 'publication')
      throw new Error('No owner grant due');
    return gate.challenge(phase);
  }
  async function accept(
    grant: Parameters<typeof gate.accept>[0],
    signature: Parameters<typeof gate.accept>[1],
  ) {
    if ((await next()) !== grant.phase) throw new Error('Wrong grant phase');
    await gate.accept(grant, signature);
  }
  // Stop on a missing receipt. Retrying unclear outcomes is a separate
  // reconciliation operation, never a reason to ask for another signature.
  async function advanceBatch() {
    let trace = await run.load();
    if ((await next()) !== 'execute') throw new Error('Batch unavailable');
    const phase = scopePhase(trace.effects[trace.receipts.length].step);
    while (
      trace.receipts.length < trace.effects.length &&
      scopePhase(trace.effects[trace.receipts.length].step) === phase
    ) {
      const count = trace.receipts.length;
      trace = await run.advance(trace.run.revision);
      if (trace.receipts.length !== count + 1) break;
    }
    return trace;
  }
  async function handoff() {
    if ((await next()) !== 'review') throw Error('No review due');
    return run.handoff();
  }
  async function decline(revision: number) {
    const trace = await run.load();
    if (
      trace.run.revision !== revision ||
      !['review', 'identity', 'publication'].includes(await next())
    )
      throw Error('Decision unavailable');
    return options.journal.cancel(trace.run.runId, revision);
  }
  return {
    start,
    load: run.load,
    handoff,
    decline,
    next,
    challenge,
    accept,
    advanceBatch,
    revoke: gate.revoke,
  };
}

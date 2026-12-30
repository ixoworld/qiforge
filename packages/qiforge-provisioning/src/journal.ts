import { z } from 'zod';
import { canonicalJson, planDigest } from './canonical.js';
import {
  PlanSchema,
  ReceiptSchema,
  RunSchema,
  type Plan,
  type Run,
} from './contracts.js';

const binding = RunSchema.shape;
const digest = binding.planDigest;
const id = binding.runId;
const step = z.strictObject({ actionId: id, step: id, inputDigest: digest });
const effect = step.extend({ effectId: id });
const signature = z.string().regex(/^[0-9a-f]{128}$/);
const signedReceipt = z.strictObject({ receipt: ReceiptSchema, signature });
const snapshot = z.strictObject({
  run: RunSchema,
  effects: z.array(effect).min(1).max(32),
  pending: z
    .strictObject({
      effectId: id,
      // Once set, dispatch may already have happened. Never issue a second call.
      authorityDigest: digest.nullable(),
      writerUntil: z.int().nonnegative(),
    })
    .nullable(),
  receipts: z.array(signedReceipt).max(32),
  signature,
});
const confirmed = z.strictObject({
  status: z.literal('confirmed'),
  effectId: id,
  inputDigest: digest,
  providerReceiptDigest: digest,
  outputDigest: digest,
  costUixo: ReceiptSchema.shape.costUixo,
});
const observation = z.union([
  confirmed,
  z.strictObject({ status: z.enum(['absent', 'unknown', 'conflict']) }),
]);
export type JournalEffect = Readonly<z.infer<typeof effect>>;
export type JournalSnapshot = z.infer<typeof snapshot>;
export type JournalDriver = {
  /** Verify current authority for the exact operation. Return null if consent is required. */
  authorize(effect: JournalEffect): Promise<string | null>;
  /** Check exact resource ownership and contents. Never expose provider payloads here. */
  readback(effect: JournalEffect): Promise<z.infer<typeof observation>>;
  /** Enforce authorisation again at the provider and use effectId as the idempotency key. */
  dispatch(effect: JournalEffect): Promise<void>;
};

export interface JournalStore {
  read(runId: string): Promise<unknown>;
  /** Atomic, linearizable. null creates only when the key is absent. */
  compareAndSet(
    runId: string,
    expected: number | null,
    next: JournalSnapshot,
  ): Promise<boolean>;
}

interface Transaction {
  get(key: string): Promise<unknown>;
  put(key: string, value: JournalSnapshot): Promise<void>;
}

/** Use one owner-scoped namespace. Transactions perform storage I/O only. */
export function durableJournalStore(
  storage: Pick<Transaction, 'get'> & {
    transaction<T>(body: (tx: Transaction) => Promise<T>): Promise<T>;
  },
): JournalStore {
  const key = (runId: string) => 'studio:v1:' + id.parse(runId);
  return {
    read: (runId) => storage.get(key(runId)),
    compareAndSet: (runId, expected, next) =>
      storage.transaction(async (tx) => {
        const current = await tx.get(key(runId));
        const revision =
          current === undefined ? null : snapshot.parse(current).run.revision;
        if (
          revision !== expected ||
          next.run.runId !== runId ||
          next.run.revision !== (expected ?? -1) + 1
        )
          return false;
        await tx.put(key(runId), next);
        return true;
      }),
  };
}

function check(ok: unknown, reason = 'Invalid journal'): asserts ok {
  if (!ok) throw new Error(reason);
}
function bytes(kind: string, value: unknown) {
  return new TextEncoder().encode(
    'qiforge-journal/v1/' + kind + '\n' + canonicalJson(value),
  );
}
function hex(b: ArrayBuffer) {
  return Array.from(new Uint8Array(b), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('');
}
async function hash(kind: string, value: unknown) {
  return (
    'sha256:' + hex(await crypto.subtle.digest('SHA-256', bytes(kind, value)))
  );
}
async function verify(
  key: CryptoKey,
  kind: string,
  value: unknown,
  sig: string,
) {
  const raw = Uint8Array.from(sig.match(/../g) ?? [], (s) => parseInt(s, 16));
  check(
    await crypto.subtle.verify('Ed25519', key, raw, bytes(kind, value)),
    'Invalid journal signature',
  );
}
export async function journalEffectId(
  run: Pick<Run, 'runId' | 'ownerDid' | 'planDigest'>,
  s: z.infer<typeof step>,
) {
  const { runId, ownerDid, planDigest } = run;
  const value = await hash('effect', { runId, ownerDid, planDigest, ...s });
  return 'e-' + value.slice(7, 67);
}

/** Keep this digest independently, alongside the issuer's trusted public key. */
export function journalCheckpoint(trace: JournalSnapshot) {
  return hash('checkpoint', trace);
}

async function authenticate(
  raw: unknown,
  key: CryptoKey,
): Promise<JournalSnapshot> {
  const parsed = snapshot.safeParse(JSON.parse(canonicalJson(raw)));
  check(parsed.success);
  const { signature: sig, ...body } = parsed.data;
  await verify(key, 'snapshot', body, sig);
  const { run, effects, receipts, pending } = body;
  check(
    receipts.length === run.receiptDigests.length &&
      receipts.length <= effects.length,
  );
  check((run.state === 'completed') === (receipts.length === effects.length));
  check(!pending || pending.effectId === effects[receipts.length]?.effectId);
  let previous: string | null = null;
  for (const [i, e] of effects.entries()) {
    const { effectId, ...s } = e;
    check(effectId === (await journalEffectId(run, s)));
    const signed = receipts[i];
    if (!signed) continue;
    const r = signed.receipt;
    check(
      r.status === 'confirmed' &&
        r.previousDigest === previous &&
        r.inputDigest === e.inputDigest &&
        r.effectId === effectId &&
        r.actionId === e.actionId &&
        r.runId === run.runId &&
        r.actorDid === run.agentDid &&
        r.planDigest === run.planDigest &&
        r.chainId === run.chainId,
    );
    await verify(key, 'receipt', r, signed.signature);
    previous = await hash('signed-receipt', signed);
    check(run.receiptDigests[i] === previous);
  }
  return parsed.data;
}

/** Verify offline. The checkpoint prevents substitution of a valid, shorter historical prefix. */
export async function verifyJournalTrace(
  raw: unknown,
  trustedCheckpoint: string,
  verificationKey: CryptoKey,
): Promise<Run> {
  const trace = await authenticate(raw, verificationKey);
  check(
    (await journalCheckpoint(trace)) === trustedCheckpoint,
    'Journal checkpoint mismatch',
  );
  return trace.run;
}

export function createRunJournal({
  store,
  signingKey,
  verificationKey,
  now,
  writerSeconds = 60,
}: {
  store: JournalStore;
  signingKey: CryptoKey;
  verificationKey: CryptoKey;
  now: () => number;
  writerSeconds?: number;
}) {
  check(Number.isSafeInteger(writerSeconds) && writerSeconds > 0);
  const time = () => binding.updatedAt.parse(now());
  const sign = async (kind: string, value: unknown) =>
    hex(await crypto.subtle.sign('Ed25519', signingKey, bytes(kind, value)));

  async function persist(
    body: Omit<JournalSnapshot, 'signature'>,
    expected: number | null,
  ) {
    const trace = { ...body, signature: await sign('snapshot', body) };
    const validated = await authenticate(trace, verificationKey);
    check(
      await store.compareAndSet(body.run.runId, expected, validated),
      'Stale journal revision',
    );
    return trace;
  }
  async function start(input: {
    runId: string;
    plan: Plan;
    agentDid: string;
    effects: z.infer<typeof step>[];
  }) {
    const { runId, plan, agentDid, effects } = z
      .strictObject({
        runId: id,
        plan: PlanSchema,
        agentDid: binding.agentDid,
        effects: z.array(step).min(1).max(32),
      })
      .parse(JSON.parse(canonicalJson(input)));
    const keys = new Set(effects.map((e) => e.actionId + ':' + e.step));
    check(
      keys.size === effects.length &&
        effects.every((e) => plan.actions.some((a) => a.id === e.actionId)) &&
        plan.actions.every((a) => {
          const size = effects.filter((e) => e.actionId === a.id).length;
          return a.kind === 'fund' ? size === 1 : size >= 1;
        }),
      'Invalid effect schedule',
    );
    const run: Run = {
      version: 1,
      chainId: plan.chainId,
      ownerDid: plan.ownerDid,
      runId,
      agentDid,
      planDigest: await planDigest(plan),
      state: 'planned',
      revision: 0,
      receiptDigests: [],
      updatedAt: time(),
    };
    const scheduled = await Promise.all(
      effects.map(async (e) => ({
        ...e,
        effectId: await journalEffectId(run, e),
      })),
    );
    return persist(
      { run, effects: scheduled, pending: null, receipts: [] },
      null,
    );
  }
  async function load(runId: string) {
    const raw = await store.read(id.parse(runId));
    check(raw !== undefined, 'Journal not found');
    const trace = await authenticate(raw, verificationKey);
    check(trace.run.runId === runId);
    return trace;
  }
  /** A reserved effect may already have executed. Reconcile it before cancellation. */
  async function cancel(runId: string, expectedRevision: number) {
    const { run, effects, receipts, pending } = await load(runId);
    check(run.revision === expectedRevision, 'Stale journal revision');
    if (run.state === 'cancelled') return load(runId);
    check(!pending, 'Journal writer busy');
    check(run.state !== 'completed', 'Journal terminal');
    return persist(
      {
        run: {
          ...run,
          state: 'cancelled',
          updatedAt: time(),
          revision: run.revision + 1,
        },
        effects,
        receipts,
        pending: null,
      },
      expectedRevision,
    );
  }
  async function advance(
    runId: string,
    expectedRevision: number,
    driver: JournalDriver,
  ) {
    let current = await load(runId);
    check(current.run.revision === expectedRevision, 'Stale journal revision');
    if (
      current.run.state === 'completed' ||
      current.run.state === 'cancelled' ||
      current.run.state === 'disputed'
    )
      return current;
    const next = current.effects[current.receipts.length];
    check(next);
    const e = Object.freeze({ ...next });
    const prior = current.pending?.authorityDigest ?? null;
    check(
      !current.pending || current.pending.writerUntil <= time(),
      'Journal writer busy',
    );

    async function update(
      state: Run['state'],
      pending: JournalSnapshot['pending'],
      signed?: z.infer<typeof signedReceipt>,
    ) {
      const { run, effects, receipts } = current;
      const receiptDigests = signed
        ? [...run.receiptDigests, await hash('signed-receipt', signed)]
        : run.receiptDigests;
      current = await persist(
        {
          run: {
            ...run,
            state,
            updatedAt: time(),
            revision: run.revision + 1,
            receiptDigests,
          },
          pending,
          effects,
          receipts: signed ? [...receipts, signed] : receipts,
        },
        run.revision,
      );
      return current;
    }
    const lock = (authorityDigest: string | null, until = 0) => ({
      effectId: e.effectId,
      authorityDigest,
      writerUntil: until,
    });
    const stop = (status: 'unknown' | 'conflict', authority: string | null) =>
      update(
        status === 'conflict' ? 'disputed' : 'reconciling',
        lock(authority),
      );
    const read = async () => {
      try {
        return observation.parse(await driver.readback(e));
      } catch {
        return { status: 'unknown' } as const;
      }
    };

    // First acquire a fenced writer revision. A takeover after expiry must win
    // CAS before it can arm any dispatch. A previously armed effect is read-only.
    await update(
      prior ? 'reconciling' : 'executing',
      lock(prior, time() + writerSeconds),
    );
    let seen = await read();
    if (seen.status === 'unknown' || seen.status === 'conflict')
      return stop(seen.status, prior);
    let authority = prior;
    if (!authority) {
      try {
        authority = digest.parse(await driver.authorize(e));
      } catch {
        return update('awaiting-consent', null);
      }
    }
    if (seen.status === 'absent') {
      if (prior) return stop('unknown', prior);
      // Persist the irreversible dispatch fence BEFORE provider I/O. Losing this
      // acknowledgement also leaves an ambiguous intent, never a fresh attempt.
      await update('executing', lock(authority, time() + writerSeconds));
      try {
        await driver.dispatch(e);
      } catch {
        return stop('unknown', authority);
      }
      seen = await read();
    }
    if (seen.status !== 'confirmed')
      return stop(
        seen.status === 'conflict' ? 'conflict' : 'unknown',
        authority,
      );
    if (seen.effectId !== e.effectId || seen.inputDigest !== e.inputDigest)
      return stop('conflict', authority);
    const { run, receipts, effects } = current;
    const receipt = ReceiptSchema.parse({
      version: 1,
      runId,
      chainId: run.chainId,
      planDigest: run.planDigest,
      actorDid: run.agentDid,
      actionId: e.actionId,
      effectId: e.effectId,
      inputDigest: e.inputDigest,
      authorityDigest: authority,
      outputDigest: seen.outputDigest,
      providerReceiptDigest: seen.providerReceiptDigest,
      costUixo: seen.costUixo,
      issuedAt: time(),
      status: 'confirmed',
      previousDigest: run.receiptDigests.at(-1) ?? null,
    });
    return update(
      receipts.length + 1 === effects.length ? 'completed' : 'planned',
      null,
      { receipt, signature: await sign('receipt', receipt) },
    );
  }
  return { start, load, advance, cancel };
}

import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/cold-chain.json' with { type: 'json' };
import material from '../fixtures/effects-material.json' with { type: 'json' };
import { prepareEffects } from '../src/effects.js';
import { PlanSchema } from '../src/contracts.js';
import {
  createRunJournal,
  durableJournalStore,
  journalCheckpoint,
  verifyJournalTrace,
  type JournalDriver,
  type JournalEffect,
  type JournalSnapshot,
  type JournalStore,
} from '../src/journal.js';

const plan = PlanSchema.parse(fixture);
const runId = 'cold-chain-01';
const effects = (await prepareEffects(plan, material)).effects.map(
  ({ id, actionId, inputDigest }) => ({ step: id, actionId, inputDigest }),
);
const input = { runId, agentDid: 'did:web:studio.example.org', plan, effects };
const keys = () =>
  crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']);

function matched(e: JournalEffect) {
  return {
    status: 'confirmed' as const,
    effectId: e.effectId,
    inputDigest: e.inputDigest,
    providerReceiptDigest: plan.artifacts.app,
    outputDigest: plan.artifacts.skill,
    costUixo: e.step === 'fund' ? 250000 : 0,
  };
}

// Simulate durable data across fresh SDK instances. Only the store's CAS
// primitive is atomic. External effects and signatures run outside that lock.
async function scenario() {
  const pair = await keys();
  let raw: JournalSnapshot | undefined;
  let now = 1800000000;
  const store: JournalStore = {
    async read() {
      return structuredClone(raw);
    },
    async compareAndSet(_id, revision, next) {
      if ((raw?.run.revision ?? null) !== revision) return false;
      raw = structuredClone(next);
      return true;
    },
  };
  const open = (persistence = store) =>
    createRunJournal({
      store: persistence,
      signingKey: pair.privateKey,
      verificationKey: pair.publicKey,
      now: () => now,
      writerSeconds: 5,
    });
  const first = await open().start(input);
  const writes: string[] = [];
  const driver: JournalDriver = {
    async authorize() {
      return plan.artifacts.mcp;
    },
    async readback(e) {
      return writes.includes(e.effectId) ? matched(e) : { status: 'absent' };
    },
    async dispatch(e) {
      expect(raw?.pending).toMatchObject({
        effectId: e.effectId,
        authorityDigest: plan.artifacts.mcp,
      });
      writes.push(e.effectId);
    },
  };
  return {
    first,
    open,
    driver,
    writes,
    store,
    pair,
    tick: () => {
      now += 6;
    },
    tamper: (update: (trace: JournalSnapshot) => void) => {
      if (raw) update(raw);
    },
  };
}

describe('provisioning journal', () => {
  it('survives a crash before dispatch and lost replies after each effect, including three private uploads', async () => {
    const { open, writes, driver, store, tick, first, pair } = await scenario();
    expect(first.effects.filter((e) => e.step.startsWith('vfs-'))).toHaveLength(
      3,
    );
    let trace = first;
    for (const e of first.effects) {
      const crash = open({
        ...store,
        async compareAndSet(...args) {
          // Writer acquired a revision and crashed before the dispatch fence.
          await store.compareAndSet(...args);
          throw new Error('power loss');
        },
      });
      await expect(
        crash.advance(runId, trace.run.revision, driver),
      ).rejects.toThrow('power loss');
      tick();
      const afterCrash = await open().load(runId);
      expect(afterCrash.pending).toMatchObject({
        effectId: e.effectId,
        authorityDigest: null,
      });
      const lost = await open().advance(runId, afterCrash.run.revision, {
        ...driver,
        async dispatch(effect) {
          await driver.dispatch(effect);
          throw new Error('sensitive provider failure');
        },
      });
      expect(lost.run.state).toBe('reconciling');
      expect(lost.receipts).toHaveLength(trace.receipts.length);
      expect(JSON.stringify(lost)).not.toContain('sensitive');
      trace = await open().advance(runId, lost.run.revision, driver);
      expect(trace.receipts.at(-1)?.receipt).toMatchObject({
        status: 'confirmed',
        effectId: e.effectId,
      });
    }
    expect(writes).toEqual(first.effects.map((e) => e.effectId));
    expect(new Set(writes).size).toBe(effects.length);
    expect(trace.run.state).toBe('completed');
    const checkpoint = await journalCheckpoint(trace);
    expect(await verifyJournalTrace(trace, checkpoint, pair.publicKey)).toEqual(
      trace.run,
    );
    expect(await open().advance(runId, trace.run.revision, driver)).toEqual(
      trace,
    );
    expect(writes).toHaveLength(effects.length);
  });
  it('stops for reconciliation when persistence succeeded but dispatch may never have started', async () => {
    const { first, open, store, driver, writes, tick } = await scenario();
    const failing = open({
      ...store,
      async compareAndSet(...args) {
        const won = await store.compareAndSet(...args);
        if (args[2].pending?.authorityDigest)
          throw new Error('lost acknowledgement');
        return won;
      },
    });
    await expect(failing.advance(runId, 0, driver)).rejects.toThrow(
      'lost acknowledgement',
    );
    tick();
    let state = await open().load(runId);
    for (const status of ['absent', 'unknown'] as const) {
      state = await open().advance(runId, state.run.revision, {
        ...driver,
        readback: async () => ({ status }),
      });
      expect(state.run.state).toBe('reconciling');
      expect(state.pending?.effectId).toBe(first.effects[0]?.effectId);
    }
    expect(writes).toHaveLength(0);
    const result = await open().advance(runId, state.run.revision, {
      ...driver,
      readback: async (e) => matched(e),
    });
    expect(result.receipts).toHaveLength(1);
    expect(writes).toHaveLength(0);
  });
  it('refuses stale writers before dispatch and concurrent mutation', async () => {
    const { first, open, driver, writes } = await scenario();
    await expect(open().start(input)).rejects.toThrow('Stale');
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        open().advance(runId, first.run.revision, driver),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(writes).toHaveLength(1);
    await expect(open().advance(runId, 0, driver)).rejects.toThrow('Stale');
  });
  it('fences an expired writer even when an old provider read resolves late', async () => {
    const { open, driver, tick, writes } = await scenario();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const pending = open().advance(runId, 0, {
      ...driver,
      async readback() {
        started();
        await wait;
        return { status: 'absent' };
      },
    });
    await ready;
    await expect(open().advance(runId, 1, driver)).rejects.toThrow('busy');
    tick();
    await open().advance(runId, 1, driver);
    release();
    await expect(pending).rejects.toThrow('Stale');
    expect(writes).toHaveLength(1);
  });
  it('uses signed checkpoints to detect historical substitution, gaps, edits and reordered receipts', async () => {
    const { first, open, driver, pair } = await scenario();
    const one = await open().advance(runId, 0, driver);
    const trace = await open().advance(runId, one.run.revision, driver);
    const checkpoint = await journalCheckpoint(trace);
    const altered = structuredClone(trace);
    altered.receipts[1]!.receipt.costUixo++;
    const reordered = structuredClone(trace);
    reordered.receipts.reverse();
    const missing = structuredClone(trace);
    missing.receipts.shift();
    for (const candidate of [first, one, altered, reordered, missing]) {
      await expect(
        verifyJournalTrace(candidate, checkpoint, pair.publicKey),
      ).rejects.toThrow();
    }
    await expect(
      verifyJournalTrace(trace, checkpoint, (await keys()).publicKey),
    ).rejects.toThrow();
    expect(JSON.stringify(trace)).not.toContain('secret://');
  });
  it('keeps a confirmed receipt when the final CAS response is lost', async () => {
    const { open, driver, store, writes } = await scenario();
    const unstable = open({
      ...store,
      async compareAndSet(...args) {
        const written = await store.compareAndSet(...args);
        if (args[2].receipts.length) throw new Error('response lost');
        return written;
      },
    });
    await expect(unstable.advance(runId, 0, driver)).rejects.toThrow(
      'response lost',
    );
    const saved = await open().load(runId);
    expect(saved.receipts).toHaveLength(1);
    expect(saved.pending).toBeNull();
    await expect(open().advance(runId, 0, driver)).rejects.toThrow('Stale');
    expect(writes).toHaveLength(1);
  });
  it('validates schedule and signatures before provider calls', async () => {
    const { open, driver, tamper, writes } = await scenario();
    for (const invalid of [
      effects.filter((e) => e.step !== 'fund'),
      [...effects, effects[0]!],
      [
        ...effects,
        { ...effects.find((e) => e.step === 'fund')!, step: 'second-funding' },
      ],
    ]) {
      await expect(
        open().start({ ...input, effects: invalid }),
      ).rejects.toThrow('schedule');
    }
    tamper((trace) => {
      trace.effects[0]!.step = 'changed';
    });
    let read = false;
    await expect(
      open().advance(runId, 0, {
        ...driver,
        async readback() {
          read = true;
          return { status: 'absent' };
        },
      }),
    ).rejects.toThrow('signature');
    expect(read).toBe(false);
    expect(writes).toHaveLength(0);
  });
  it('pauses on consent denial and refuses conflicting or ambiguous readback', async () => {
    const { open, driver, writes } = await scenario();
    const paused = await open().advance(runId, 0, {
      ...driver,
      authorize: async () => null,
    });
    expect(paused.run.state).toBe('awaiting-consent');
    const unknown = await open().advance(runId, paused.run.revision, {
      ...driver,
      readback: async () => {
        throw new Error('private');
      },
    });
    expect(unknown.run.state).toBe('reconciling');
    const disputed = await open().advance(runId, unknown.run.revision, {
      ...driver,
      readback: async (e) => ({
        ...matched(e),
        inputDigest: plan.artifacts.mcp,
      }),
    });
    expect(disputed.run.state).toBe('disputed');
    expect(await open().advance(runId, disputed.run.revision, driver)).toEqual(
      disputed,
    );
    expect(writes).toHaveLength(0);
  });
  it('stops on existing-resource conflict, and adopts an exact match without a write', async () => {
    const { open, driver, writes } = await scenario();
    const adopted = await open().advance(runId, 0, {
      ...driver,
      readback: async (e) => matched(e),
    });
    expect(adopted.receipts).toHaveLength(1);
    const disputed = await open().advance(runId, adopted.run.revision, {
      ...driver,
      readback: async () => ({ status: 'conflict' }),
    });
    expect(disputed.run.state).toBe('disputed');
    expect(writes).toHaveLength(0);
  });
  it('persists a namespaced snapshot through the Durable Object transaction adapter', async () => {
    const { open, driver } = await scenario();
    const rows = new Map<string, string>();
    const storage = {
      async get(key: string) {
        const row = rows.get(key);
        return row === undefined ? undefined : JSON.parse(row);
      },
      async put(key: string, value: JournalSnapshot) {
        rows.set(key, JSON.stringify(value));
      },
      async transaction<T>(
        body: (tx: {
          get: (k: string) => Promise<unknown>;
          put: (k: string, v: JournalSnapshot) => Promise<void>;
        }) => Promise<T>,
      ) {
        return body(storage);
      },
    };
    const adapter = durableJournalStore(storage);
    await open(adapter).start(input);
    await expect(open(adapter).start(input)).rejects.toThrow('Stale');
    let written = false;
    const next = await open(adapter).advance(runId, 0, {
      ...driver,
      async readback(e) {
        return written ? matched(e) : { status: 'absent' };
      },
      async dispatch() {
        written = true;
      },
    });
    expect(next.receipts).toHaveLength(1);
    expect(await open(durableJournalStore(storage)).load(runId)).toEqual(next);
    expect([...rows.keys()]).toEqual(['studio:v1:' + runId]);
  });
});

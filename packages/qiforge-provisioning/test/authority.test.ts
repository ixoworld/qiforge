import { bech32 } from '@scure/base';
import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/cold-chain.json' with { type: 'json' };
import receipts from '../fixtures/authority-probe-receipts.json' with { type: 'json' };
import {
  createAuthorityProbe,
  type AuthorityAttempt,
  type GrantVerification,
} from '../src/authority.js';
import { planDigest } from '../src/canonical.js';
import { AuthorityRequestSchema, PlanSchema } from '../src/contracts.js';

const now = 1_800_000_000;
const secondary =
  'did:ixo:' + bech32.encode('ixo', bech32.toWords(new Uint8Array(20).fill(3)));

async function scenario() {
  // No real accounts, credentials, clock, signing operations or provider calls.
  const records = new Map<string, GrantVerification>();
  const probe = createAuthorityProbe({
    now: () => now,
    verifyGrant: (id) => records.get(id),
  });
  const owners = await Promise.all(
    [fixture.ownerDid, secondary].map(async (ownerDid, i) => {
      const plan = PlanSchema.parse({ ...fixture, ownerDid });
      const grantId = 'fixture-' + i;
      const caller = {
        runId: 'run-' + i,
        ownerDid,
        agentDid: 'did:web:cloud-agent.example.org',
        audience: 'did:web:studio.example.org',
        chainId: plan.chainId,
      };
      const request = AuthorityRequestSchema.parse({
        version: 1,
        ...caller,
        planDigest: await planDigest(plan),
        actionIds: plan.actions.map((a) => a.id),
        maxSpendUixo: 370_000,
        expiresAt: now + 60,
        nonce: 'synthetic-mandate-' + i,
      });
      records.set(grantId, { status: 'verified', request });
      const attempt: AuthorityAttempt = {
        ...caller,
        grantId,
        plan,
        action: plan.actions[0]!,
        feeUixo: 10_000,
      };
      return { request, attempt };
    }),
  );
  return { ...probe, records, first: owners[0]!, second: owners[1]! };
}

describe('Pandora authority boundary • synthetic local policy only', () => {
  it('isolates two owners on every effect and verifies the redacted receipt fixture', async () => {
    const { first, second, evaluate } = await scenario();
    for (const { attempt } of [first, second]) {
      for (const action of attempt.plan.actions) {
        const input = { ...attempt, action, feeUixo: action.maxFeeUixo };
        const other = attempt === first.attempt ? second : first;
        const wrongIdentity = await evaluate({
          ...input,
          ownerDid: other.attempt.ownerDid,
        });
        const eligible = await evaluate(input);
        expect({ wrongIdentity, eligible }).toEqual(receipts[action.kind]);
        expect(await evaluate(input)).toMatchObject({
          decision: 'denied',
          reason: 'replay',
        });
      }
    }
  });

  it('rejects caller, environment and payload substitution before reservation', async () => {
    const {
      first: { attempt },
      second,
      evaluate,
    } = await scenario();
    const altered = structuredClone(attempt.plan);
    altered.oracleDid = secondary;
    altered.actions[0]!.recipientDid = secondary;
    const cases = [
      [{ chainId: 'ixo-5' }, 'wrong-chain'],
      [{ runId: second.attempt.runId }, 'wrong-run'],
      [
        { agentDid: second.attempt.agentDid.replace('cloud-agent', 'other') },
        'wrong-agent',
      ],
      [{ audience: 'did:web:other.example.org' }, 'wrong-audience'],
      [{ action: altered.actions[0] }, 'changed-action'],
      [{ action: altered.actions[0], plan: altered }, 'changed-plan'],
      [{ action: { ...attempt.action, amountUixo: 1 } }, 'changed-action'],
      [{ feeUixo: 30_001 }, 'fee-limit'],
      [{ feeUixo: -1 }, 'invalid-attempt'],
      [{ feeUixo: 0.5 }, 'invalid-attempt'],
    ] as const;
    for (const [patch, reason] of cases) {
      expect(await evaluate({ ...attempt, ...patch })).toMatchObject({
        decision: 'denied',
        reason,
      });
    }
    expect((await evaluate(attempt)).decision).toBe('eligible');
  });

  it('checks fixture grant status after digesting and refuses wildcard, expired or unsupported grants', async () => {
    const {
      first: { attempt, request },
      records,
      evaluate,
    } = await scenario();
    const pending = evaluate(attempt);
    records.set(attempt.grantId, { status: 'revoked' });
    expect(await pending).toMatchObject({ reason: 'revoked' });
    records.set(attempt.grantId, { status: 'unsupported' });
    expect(await evaluate(attempt)).toMatchObject({ reason: 'unsupported' });
    records.delete(attempt.grantId);
    expect(await evaluate(attempt)).toMatchObject({
      reason: 'unverified-grant',
    });
    for (const [patch, reason] of [
      [{ expiresAt: now }, 'expired'],
      [{ expiresAt: now - 1 }, 'expired'],
      [{ actionIds: ['*'] }, 'unverified-grant'],
      [{ actionIds: ['deploy'] }, 'outside-scope'],
      [{ actionIds: ['fund', 'unplanned'] }, 'outside-scope'],
      [{ maxSpendUixo: 259_999 }, 'spend-limit'],
    ] as const) {
      records.set(attempt.grantId, {
        status: 'verified',
        request: { ...request, ...structuredClone(patch) } as typeof request,
      });
      expect(await evaluate(attempt)).toMatchObject({
        decision: 'denied',
        reason,
      });
    }
  });

  it('cannot widen the cumulative spend ceiling or repeat an effect by replacing the grant', async () => {
    const {
      first: { attempt, request },
      records,
      evaluate,
    } = await scenario();
    records.set(attempt.grantId, {
      status: 'verified',
      request: { ...request, maxSpendUixo: 260_000 },
    });
    expect((await evaluate(attempt)).decision).toBe('eligible');
    records.set(attempt.grantId, {
      status: 'verified',
      request: { ...request, nonce: 'fresh-mandate-0001' },
    });
    expect(await evaluate(attempt)).toMatchObject({ reason: 'replay' });
    const register = {
      ...attempt,
      action: attempt.plan.actions[1]!,
      feeUixo: 1,
    };
    expect(await evaluate(register)).toMatchObject({ reason: 'spend-limit' });
    expect((await evaluate({ ...register, feeUixo: 0 })).decision).toBe(
      'eligible',
    );
  });

  it('serialises competing fee reservations under different grants and retains the lower ceiling', async () => {
    const {
      first: { attempt, request },
      records,
      evaluate,
    } = await scenario();
    expect((await evaluate(attempt)).decision).toBe('eligible');
    const attempts = ['register', 'publish-service'].map((kind, i) => {
      const grantId = 'replacement-' + i;
      const action = attempt.plan.actions.find((a) => a.kind === kind)!;
      records.set(grantId, {
        status: 'verified',
        request: {
          ...request,
          nonce: 'replacement-nonce-' + i,
          maxSpendUixo: 270_000,
        },
      });
      return { ...attempt, grantId, action, feeUixo: 10_000 };
    });
    const results = await Promise.all(attempts.map(evaluate));
    expect(
      results
        .map((r) => (r.decision === 'eligible' ? 'eligible' : r.reason))
        .sort(),
    ).toEqual(['eligible', 'spend-limit']);
    const retry = attempts[results.findIndex((r) => r.decision === 'denied')]!;
    expect(
      await evaluate({ ...retry, grantId: attempt.grantId }),
    ).toMatchObject({ reason: 'spend-limit' });
  });

  it('rejects non-wire fields without reading caller accessors or leaking their values', async () => {
    const {
      first: { attempt },
      evaluate,
    } = await scenario();
    let reads = 0;
    const accessor = {
      ...attempt,
      get grantId() {
        reads++;
        return attempt.grantId;
      },
    };
    expect(await evaluate(accessor)).toMatchObject({
      reason: 'invalid-attempt',
    });
    expect(reads).toBe(0);
    expect(
      await evaluate({
        ...attempt,
        action: { ...attempt.plan.actions[1], amountUixo: undefined },
      }),
    ).toMatchObject({ reason: 'invalid-attempt' });
  });

  it('reserves one effect once under concurrent replay and rejects nonce reuse on a new run', async () => {
    const {
      first: { attempt, request },
      records,
      evaluate,
    } = await scenario();
    const results = await Promise.all(
      Array.from({ length: 16 }, () => evaluate(attempt)),
    );
    expect(results.filter((r) => r.decision === 'eligible')).toHaveLength(1);
    expect(
      results.filter((r) => r.decision === 'denied' && r.reason === 'replay'),
    ).toHaveLength(15);
    const runId = 'other-run';
    records.set(attempt.grantId, {
      status: 'verified',
      request: { ...request, runId },
    });
    expect(await evaluate({ ...attempt, runId })).toMatchObject({
      reason: 'replay',
    });
  });

  it('cannot use a second verified owner to take over an existing run', async () => {
    const { first, second, records, evaluate } = await scenario();
    const { runId } = first.attempt;
    expect((await evaluate(first.attempt)).decision).toBe('eligible');
    records.set(second.attempt.grantId, {
      status: 'verified',
      request: { ...second.request, runId },
    });
    expect(await evaluate({ ...second.attempt, runId })).toMatchObject({
      reason: 'wrong-run',
    });
  });

  it('fails closed and redacts arbitrary input and verifier exceptions', async () => {
    const {
      first: { attempt, request },
      evaluate,
    } = await scenario();
    const marker = 'private-test-marker';
    const provider = createAuthorityProbe({
      verifyGrant() {
        throw new Error(marker);
      },
      now: () => now,
    });
    const badClock = createAuthorityProbe({
      verifyGrant: () => ({ status: 'verified', request }),
      now: () => NaN,
    });
    const results = await Promise.all([
      evaluate({ ...attempt, token: marker }),
      provider.evaluate(attempt),
      badClock.evaluate(attempt),
    ]);
    expect(results.map((r) => r.decision === 'denied' && r.reason)).toEqual([
      'invalid-attempt',
      'unverified-grant',
      'invalid-clock',
    ]);
    const log = JSON.stringify(results);
    for (const value of [
      marker,
      attempt.ownerDid,
      attempt.agentDid,
      attempt.grantId,
      request.nonce,
      request.planDigest,
    ]) {
      expect(log).not.toContain(value);
    }
  });
});

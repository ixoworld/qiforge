/**
 * A Portal turn's billing delegation inside the user object: it rides on
 * that turn's request (the gate sees it, the stored run carries it) and
 * nowhere else — not on the identity the object stores its delegation from,
 * not on a later turn without one, not on a neighbouring turn. (The shell's
 * validation: `src/shell/billing-delegation.test.ts`; the hooks of an
 * attempt built from the stored run: `src/do/supplied-context.test.ts`;
 * the run row at close: `src/do/run-coordinator.test.ts`.)
 */
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createRuntimeCore } from '../core';
import { createNoopAmbient } from '../core/runtime-context';
import { makeEnv, makePlugin } from '../core/test-fixtures';
import type { BillingDelegation } from '../plugin-api/types';
import type { TurnGateContext } from '../plugin-api/turn-gate';
import { DoSqliteDatabase } from '../sqlite/database';
import { SessionsStore } from '../sqlite/sessions-store';
import { TURN_BILLING_DELEGATION_HEADER } from './billing-delegation';
import type { TurnIdentity, TurnRequest, TurnResult } from './contracts';
import type { StoredRunRequest } from './run-request';
import { createUserOracleDO } from './user-oracle-do';

const ALICE = 'did:ixo:alice';
const PERSONAL = 'personal-delegation-car';

const billingFor = (team: string): BillingDelegation => ({
  raw: `billing-car-${team}`,
  issuer: ALICE,
  audience: 'did:ixo:test',
  expiration: Math.floor(Date.now() / 1000) + 3600,
  facts: [{ billTo: `did:ixo:entity:${team}` }],
});

async function call(
  object: object,
  name: string,
  ...args: unknown[]
): Promise<unknown> {
  const method: unknown = Reflect.get(object, name);
  if (typeof method !== 'function')
    throw new Error(`Missing host method ${name}`);
  return Reflect.apply(method, object, args);
}

/** Stops a streamed turn right after its run was recorded. */
class Recorded extends Error {}

/**
 * A user object whose gate records its context (after `gateDelayMs`, so
 * concurrent turns interleave) and whose run start records the stored
 * request and stops there.
 */
async function hostWith(state: DurableObjectState, gateDelayMs = 0) {
  const db = await DoSqliteDatabase.open(state, 'billing.db');
  const sessions = new SessionsStore(db);
  for (const sessionId of ['s1', 's2'])
    await sessions.createSession({
      sessionId,
      oracleName: 'Test',
      oracleDid: 'did:ixo:test',
      oracleEntityDid: 'did:ixo:test',
    });
  const gated: TurnGateContext[] = [];
  const core = createRuntimeCore({
    config: { name: 'Test' },
    env: makeEnv(),
    plugins: [
      makePlugin({
        name: 'billing',
        gateTurn: async (ctx) => {
          await new Promise((resolve) => setTimeout(resolve, gateDelayMs));
          gated.push(ctx);
          return { allow: true };
        },
      }),
    ],
  });
  const UserOracleDO = createUserOracleDO({ core: () => core });
  const host: object = Object.create(UserOracleDO.prototype);
  const readied: TurnIdentity[] = [];
  const stored: StoredRunRequest[] = [];
  const ran: TurnRequest[] = [];
  Object.assign(host, {
    db,
    sessions,
    ctx: state,
    env: { ORACLE_DID: 'did:ixo:test' },
    ambient: createNoopAmbient(),
    byo: null,
    ready: async (identity: TurnIdentity) => {
      readied.push(identity);
    },
    turnDelegation: async () => ({ raw: PERSONAL }),
    replayToRoom: async () => undefined,
    runConfig: { multitaskDefault: 'interrupt' },
    runs: {
      begin: async (input: { request: string }) => {
        stored.push(JSON.parse(input.request) as StoredRunRequest);
        throw new Recorded('run recorded');
      },
    },
    runTurnOnce: async (req: TurnRequest): Promise<TurnResult> => {
      ran.push(req);
      return {
        sessionId: req.sessionId,
        requestId: req.requestId,
        text: 'ok',
        toolCalls: [],
      };
    },
    roomTurnClaims: new Map(),
    matrixTurnRuns: new Map(),
    freshInvocations: { enter: async () => ({ end: () => undefined }) },
  });
  return { host, gated, readied, stored, ran };
}

function portalRequest(
  sessionId: string,
  requestId: string,
  options: { billing?: BillingDelegation | string; stream?: boolean } = {},
): Request {
  return new Request(`https://user-object/turn/${sessionId}`, {
    method: 'POST',
    headers: {
      'x-identity': JSON.stringify({
        userDid: ALICE,
        ucanDelegation: PERSONAL,
      }),
      'x-request-id': requestId,
      ...(options.billing !== undefined
        ? {
            [TURN_BILLING_DELEGATION_HEADER]:
              typeof options.billing === 'string'
                ? options.billing
                : JSON.stringify(options.billing),
          }
        : {}),
    },
    body: JSON.stringify({ message: 'hi', stream: options.stream ?? true }),
  });
}

/** A streamed turn: runs until its run is recorded. */
async function stream(host: object, request: Request): Promise<void> {
  await expect(call(host, 'fetch', request)).rejects.toBeInstanceOf(Recorded);
}

describe('a Portal turn with a billing delegation', () => {
  it('reaches the gate and the stored run, never the identity the object stores its delegation from', async () => {
    const stub = env.SQLITE_TEST.get(
      env.SQLITE_TEST.idFromName('billing-turn-carried'),
    );
    await runInDurableObject(stub, async (_instance, state) => {
      const { host, gated, readied, stored } = await hostWith(state);
      const team = billingFor('a'.repeat(32));
      await stream(host, portalRequest('s1', 'req-1', { billing: team }));

      expect(gated).toHaveLength(1);
      expect(gated[0]!.user.billingDelegation).toEqual(team);
      expect(gated[0]!.user.ucanDelegation).toEqual({ raw: PERSONAL });

      expect(readied).toEqual([{ userDid: ALICE, ucanDelegation: PERSONAL }]);
      expect(stored).toHaveLength(1);
      expect(stored[0]!.turn.identity).toEqual({
        userDid: ALICE,
        ucanDelegation: PERSONAL,
      });
      expect(JSON.parse(stored[0]!.turn.billingDelegation!)).toEqual(team);
    });
  });

  it('is absent on the next turn that sent none', async () => {
    const stub = env.SQLITE_TEST.get(
      env.SQLITE_TEST.idFromName('billing-turn-next'),
    );
    await runInDurableObject(stub, async (_instance, state) => {
      const { host, gated, stored } = await hostWith(state);
      await stream(
        host,
        portalRequest('s1', 'req-1', { billing: billingFor('b'.repeat(32)) }),
      );
      await stream(host, portalRequest('s1', 'req-2'));
      expect(gated[1]!.user).not.toHaveProperty('billingDelegation');
      expect(stored[1]!.turn).not.toHaveProperty('billingDelegation');
    });
  });

  it('rides on a non-streamed turn into its run', async () => {
    const stub = env.SQLITE_TEST.get(
      env.SQLITE_TEST.idFromName('billing-turn-sync'),
    );
    await runInDurableObject(stub, async (_instance, state) => {
      const { host, gated, ran } = await hostWith(state);
      const team = billingFor('c'.repeat(32));
      const response = (await call(
        host,
        'fetch',
        portalRequest('s1', 'req-1', { billing: team, stream: false }),
      )) as Response;
      expect(response.status).toBe(200);
      expect(gated[0]!.user.billingDelegation).toEqual(team);
      expect(ran).toHaveLength(1);
      expect(JSON.parse(ran[0]!.billingDelegation!)).toEqual(team);
      expect(ran[0]!.identity).not.toHaveProperty('billingDelegation');
    });
  });

  it('gives each of two concurrent turns its own billing delegation', async () => {
    const stub = env.SQLITE_TEST.get(
      env.SQLITE_TEST.idFromName('billing-turn-concurrent'),
    );
    await runInDurableObject(stub, async (_instance, state) => {
      const { host, gated, stored } = await hostWith(state, 20);
      const teamA = billingFor('d'.repeat(32));
      const teamB = billingFor('e'.repeat(32));
      await Promise.all([
        stream(host, portalRequest('s1', 'req-a', { billing: teamA })),
        stream(host, portalRequest('s2', 'req-b', { billing: teamB })),
        stream(host, portalRequest('s1', 'req-c')),
      ]);
      const gateOf = (requestId: string) =>
        gated.find((ctx) => ctx.session.requestId === requestId)!;
      expect(gateOf('req-a').user.billingDelegation).toEqual(teamA);
      expect(gateOf('req-b').user.billingDelegation).toEqual(teamB);
      expect(gateOf('req-c').user.billingDelegation).toBeUndefined();
      const runOf = (requestId: string) =>
        stored.find((run) => run.turn.requestId === requestId)!.turn;
      expect(JSON.parse(runOf('req-a').billingDelegation!)).toEqual(teamA);
      expect(JSON.parse(runOf('req-b').billingDelegation!)).toEqual(teamB);
      expect(runOf('req-c')).not.toHaveProperty('billingDelegation');
    });
  });

  it('never reaches a Matrix turn that runs beside it', async () => {
    const stub = env.SQLITE_TEST.get(
      env.SQLITE_TEST.idFromName('billing-turn-matrix-beside'),
    );
    await runInDurableObject(stub, async (_instance, state) => {
      const { host, gated, ran } = await hostWith(state, 20);
      const team = billingFor('9'.repeat(32));
      const matrix: TurnRequest = {
        identity: { userDid: ALICE, matrixUserId: '@alice:example.org' },
        sessionId: 's2',
        message: 'hi from the room',
        client: 'matrix',
        roomId: '!room:example.org',
        requestId: 'req-matrix',
      };
      await Promise.all([
        stream(host, portalRequest('s1', 'req-team', { billing: team })),
        call(host, 'runTurn', matrix),
      ]);
      const gateOf = (requestId: string) =>
        gated.find((ctx) => ctx.session.requestId === requestId)!;
      expect(gateOf('req-team').user.billingDelegation).toEqual(team);
      expect(gateOf('req-matrix').user).not.toHaveProperty('billingDelegation');
      const matrixRun = ran.find((req) => req.requestId === 'req-matrix')!;
      expect(matrixRun).not.toHaveProperty('billingDelegation');
      expect(matrixRun.identity).not.toHaveProperty('billingDelegation');
    });
  });

  it.each([
    { name: 'not JSON', billing: '{' },
    {
      name: 'of another person',
      billing: { ...billingFor('f'.repeat(32)), issuer: 'did:ixo:bob' },
    },
    {
      name: 'without its token',
      billing: { ...billingFor('f'.repeat(32)), raw: '' },
    },
    {
      name: 'whose fact has a __proto__ key',
      billing: JSON.stringify(billingFor('f'.repeat(32))).replace(
        '{"billTo"',
        '{"__proto__":{"billTo":"did:ixo:entity:00000000000000000000000000000000"},"billTo"',
      ),
    },
  ])(
    'refuses a forwarded value $name with 400 billing_delegation_invalid before the gate',
    async ({ billing }) => {
      const stub = env.SQLITE_TEST.get(
        env.SQLITE_TEST.idFromName(
          `billing-turn-bad-${JSON.stringify(billing)}`,
        ),
      );
      await runInDurableObject(stub, async (_instance, state) => {
        const { host, gated, readied, stored } = await hostWith(state);
        const response = (await call(
          host,
          'fetch',
          portalRequest('s1', 'req-1', { billing }),
        )) as Response;
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({
          statusCode: 400,
          code: 'billing_delegation_invalid',
          message: 'Invalid billing delegation',
        });
        expect(gated).toEqual([]);
        expect(readied).toEqual([]);
        expect(stored).toEqual([]);
      });
    },
  );
});

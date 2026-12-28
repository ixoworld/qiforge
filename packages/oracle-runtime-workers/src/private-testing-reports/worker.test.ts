import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { canonicalizeIxoJson } from '@ixo/ixo-transaction/action-proposals';
import {
  PrivateTestingReportFilesSchema,
  PrivateTestingReportReceiptSchema,
  PrivateTestingReportRequestSchema,
} from './contract';
import { reportText } from './formatter';
import { PrivateTestingReportWorker } from './worker';
import vectors from './fixtures/testing-report-v1.json';

const OWNER = 'did:ixo:tester';
const GRANT = 'scoped-grant';
const METHOD = {
  capsuleCid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3uudhyiej6cx2olqnplgluwhu',
  skillDigest: 'sha256:' + 'a'.repeat(64),
  entryPoint: 'prepare-testing-report',
  runtimeDigest: 'sha256:' + 'b'.repeat(64),
  policyDigest: 'sha256:' + 'c'.repeat(64),
} as const;

function request(fixture = vectors.fixtures.clean) {
  return PrivateTestingReportRequestSchema.parse({
    kind: 'ixo/testing.report.request/1',
    assignmentDigest: 'sha256:' + 'd'.repeat(64),
    inputDigest: fixture.inputDigest,
    expiresAt: new Date(Date.now() + 45_000).toISOString(),
    method: METHOD,
    observations: fixture.observations,
  });
}

function storageTest(
  name: string,
  run: (storage: DurableObjectStorage) => Promise<void>,
) {
  const stub = env.TASKS_TEST.get(
    env.TASKS_TEST.idFromName('private-testing-report-' + name),
  );
  return runInDurableObject(stub, async (_instance, state) =>
    run(state.storage),
  );
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((callback) => {
    resolve = callback;
  });
  return { promise, resolve };
}

function fixtureOptions(fixture = vectors.fixtures.clean) {
  return {
    method: METHOD,
    authorize: vi.fn(
      async ({ userDid, grant }) => userDid === OWNER && grant === GRANT,
    ),
    execute: vi.fn(async () =>
      PrivateTestingReportFilesSchema.parse({
        report: fixture.report,
        evidence: fixture.evidence,
      }),
    ),
  };
}

describe('private testing report worker', () => {
  it.each(Object.entries(vectors.fixtures))(
    'reads back the exact %s fixture after a worker restart',
    async (name, fixture) => {
      await storageTest(name, async (storage) => {
        const options = fixtureOptions(fixture);
        const worker = new PrivateTestingReportWorker(storage, options);
        const start = { action: 'start', request: request(fixture) } as const;
        const ready = {
          ok: true,
          snapshot: { operationId: 'op', status: 'ready' },
        };
        expect(await worker.command(OWNER, 'op', start, GRANT, true)).toEqual(
          ready,
        );
        const restarted = new PrivateTestingReportWorker(storage, options);
        expect(
          await restarted.command(OWNER, 'op', start, GRANT, true),
        ).toEqual(ready);
        expect(options.execute).toHaveBeenCalledTimes(1);
        expect(
          await restarted.command(
            OWNER,
            'op',
            { action: 'read' },
            GRANT,
            false,
          ),
        ).toEqual(ready);
        expect(
          await restarted.command(
            OWNER,
            'op',
            { action: 'read-result' },
            GRANT,
            false,
          ),
        ).toEqual({
          ok: true,
          receipt: {
            kind: 'ixo/testing.report.receipt/1',
            operationId: 'op',
            assignmentDigest: start.request.assignmentDigest,
            inputDigest: fixture.inputDigest,
            method: METHOD,
            report: fixture.report,
            evidence: fixture.evidence,
          },
        });
        expect(
          await restarted.command(
            'did:ixo:other',
            'op',
            { action: 'read-result' },
            GRANT,
            false,
          ),
        ).toMatchObject({ code: 'forbidden' });
        expect(
          await restarted.command(
            OWNER,
            'op',
            { action: 'read-result' },
            '',
            false,
          ),
        ).toMatchObject({ code: 'forbidden' });
        expect(
          await restarted.command(
            OWNER,
            'op',
            {
              action: 'start',
              request: {
                ...start.request,
                assignmentDigest: 'sha256:' + 'e'.repeat(64),
              },
            },
            GRANT,
            true,
          ),
        ).toMatchObject({ code: 'conflict' });

        // A torn or corrupt stored file cannot be recovered as a receipt.
        const rows = await storage.list<Record<string, unknown>>({
          prefix: 'private-testing-report/v1/',
        });
        for (const [key, row] of rows) {
          await storage.put(key, {
            ...row,
            receipt: {
              ...PrivateTestingReportReceiptSchema.parse(row.receipt),
              report: { ...fixture.report, bytes: 'CORRUPT' },
            },
          });
        }
        expect(
          await restarted.command(
            OWNER,
            'op',
            { action: 'read-result' },
            GRANT,
            false,
          ),
        ).toEqual({ ok: false, status: 503, code: 'unavailable' });
      });
    },
  );

  it('withholds ready on status, restart and result after a valid file is replaced', async () => {
    await storageTest('changed-evidence', async (storage) => {
      const options = fixtureOptions();
      const start = { action: 'start', request: request() } as const;
      const worker = new PrivateTestingReportWorker(storage, options);
      await worker.command(OWNER, 'op', start, GRANT, true);
      const rows = await storage.list<{ receipt: unknown }>();
      for (const [key, row] of rows) {
        await storage.put(key, {
          ...row,
          receipt: {
            ...PrivateTestingReportReceiptSchema.parse(row.receipt),
            evidence: vectors.fixtures.blocked.evidence,
          },
        });
      }
      const restarted = new PrivateTestingReportWorker(storage, options);
      for (const command of [
        start,
        { action: 'read' },
        { action: 'read-result' },
      ] as const) {
        expect(
          await restarted.command(OWNER, 'op', command, GRANT, true),
        ).toEqual({ ok: false, status: 503, code: 'unavailable' });
      }
      expect(options.execute).toHaveBeenCalledOnce();
    });
  });

  it('holds a lost result read and verifies the stored reply on retry without re-execution', async () => {
    await storageTest('lost-read', async (storage) => {
      const options = fixtureOptions();
      const start = { action: 'start', request: request() } as const;
      let count = 0;
      const worker = new PrivateTestingReportWorker(
        {
          transaction: storage.transaction.bind(storage),
          get<T>(key: string) {
            count++;
            if (count === 2) throw Error('lost read');
            return storage.get<T>(key);
          },
        },
        options,
      );
      expect(await worker.command(OWNER, 'op', start, GRANT, true)).toEqual({
        ok: false,
        status: 503,
        code: 'unavailable',
      });
      const restarted = new PrivateTestingReportWorker(storage, options);
      expect(
        await restarted.command(OWNER, 'op', start, GRANT, true),
      ).toMatchObject({ snapshot: { operationId: 'op', status: 'ready' } });
      expect(options.execute).toHaveBeenCalledOnce();
    });
  });

  it('refuses new starts without authority, the feature switch, matching method and verified input', async () => {
    await storageTest('admission', async (storage) => {
      const options = fixtureOptions();
      const worker = new PrivateTestingReportWorker(storage, options);
      const data = request();
      const start = { action: 'start', request: data } as const;
      expect(
        await worker.command(OWNER, 'op', start, 'bad-grant', true),
      ).toMatchObject({ code: 'forbidden' });
      expect(
        await worker.command(OWNER, 'op', start, GRANT, false),
      ).toMatchObject({ code: 'unavailable' });
      expect(
        await worker.command(
          OWNER,
          'op',
          {
            action: 'start',
            request: {
              ...data,
              method: { ...METHOD, policyDigest: 'sha256:' + 'f'.repeat(64) },
            },
          },
          GRANT,
          true,
        ),
      ).toMatchObject({ code: 'invalid_request' });
      expect(
        await worker.command(
          OWNER,
          'op',
          {
            action: 'start',
            request: {
              ...data,
              observations: { ...data.observations, trace: 'Altered trace' },
            },
          },
          GRANT,
          true,
        ),
      ).toMatchObject({ code: 'invalid_request' });
      expect(
        await worker.command(
          OWNER,
          'op',
          {
            action: 'start',
            request: {
              ...data,
              expiresAt: '2000-01-01T00:00:00Z',
            },
          },
          GRANT,
          true,
        ),
      ).toMatchObject({ code: 'expired' });
      expect(options.execute).not.toHaveBeenCalled();
    });
  });

  it('persists cancellation before start and suppresses a concurrent late result', async () => {
    await storageTest('cancellation', async (storage) => {
      const options = fixtureOptions();
      const start = { action: 'start', request: request() } as const;
      const first = new PrivateTestingReportWorker(storage, options);
      await first.command(OWNER, 'before', { action: 'cancel' }, GRANT, false);
      const restarted = new PrivateTestingReportWorker(storage, options);
      expect(
        await restarted.command(OWNER, 'before', start, GRANT, true),
      ).toMatchObject({ snapshot: { status: 'cancelled' } });
      expect(options.execute).not.toHaveBeenCalled();

      const started = deferred<AbortSignal>();
      const adapter = deferred<Awaited<ReturnType<typeof options.execute>>>();
      const execute = vi.fn(async ({ signal }: { signal: AbortSignal }) => {
        started.resolve(signal);
        return adapter.promise;
      });
      const worker = new PrivateTestingReportWorker(storage, {
        ...options,
        execute,
      });
      const pending = worker.command(OWNER, 'during', start, GRANT, true);
      const signal = await started.promise;
      const duplicate = worker.command(OWNER, 'during', start, GRANT, true);
      expect(
        await worker.command(OWNER, 'other', start, GRANT, true),
      ).toMatchObject({ code: 'busy' });
      const cancelled = {
        ok: true,
        snapshot: { operationId: 'during', status: 'cancelled' },
      };
      expect(
        await worker.command(
          OWNER,
          'during',
          { action: 'cancel' },
          GRANT,
          false,
        ),
      ).toEqual(cancelled);
      expect(signal.aborted).toBe(true);
      adapter.resolve(await fixtureOptions().execute());
      expect(await pending).toEqual(cancelled);
      expect(await duplicate).toEqual(cancelled);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(
        await restarted.command(
          OWNER,
          'during',
          { action: 'read-result' },
          GRANT,
          false,
        ),
      ).toMatchObject({ code: 'conflict' });
    });
  });

  it('discards altered output and checks grant revocation before storing an exact result', async () => {
    await storageTest('revocation', async (storage) => {
      const options = fixtureOptions();
      const files = await options.execute();
      options.execute.mockResolvedValueOnce({
        ...files,
        evidence: { ...files.evidence, bytes: 'PRIVATE_ALTERED_EVIDENCE' },
      });
      const worker = new PrivateTestingReportWorker(storage, options);
      const start = { action: 'start', request: request() } as const;
      expect(
        await worker.command(OWNER, 'altered', start, GRANT, true),
      ).toMatchObject({ snapshot: { status: 'failed' } });

      let grantActive = true;
      options.authorize.mockImplementation(
        async ({ userDid, grant }) =>
          grantActive && userDid === OWNER && grant === GRANT,
      );
      options.execute.mockImplementationOnce(async () => {
        grantActive = false;
        return files;
      });
      expect(
        await worker.command(OWNER, 'revoked', start, GRANT, true),
      ).toMatchObject({ code: 'forbidden' });
      grantActive = true;
      expect(
        await worker.command(
          OWNER,
          'revoked',
          { action: 'read-result' },
          GRANT,
          false,
        ),
      ).toMatchObject({ code: 'conflict' });
      const rows = await storage.list();
      expect(JSON.stringify([...rows])).not.toContain(
        'PRIVATE_ALTERED_EVIDENCE',
      );
      expect(JSON.stringify([...rows])).not.toContain('SAMPLE 42');
    });
  });

  it('rejects an unexplained skip and keeps adapter private errors out of status and storage', async () => {
    await storageTest('private-errors', async (storage) => {
      const observations =
        PrivateTestingReportRequestSchema.shape.observations.parse(
          vectors.invalidSkip,
        );
      expect(() => reportText(observations)).toThrow('missing blocker');
      const bytes = new TextEncoder().encode(canonicalizeIxoJson(observations));
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const inputDigest =
        'sha256:' +
        Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
      const options = fixtureOptions();
      options.execute.mockRejectedValue(new Error('PRIVATE_MARKER'));
      const worker = new PrivateTestingReportWorker(storage, options);
      expect(
        await worker.command(
          OWNER,
          'invalid',
          {
            action: 'start',
            request: { ...request(), observations, inputDigest },
          },
          GRANT,
          true,
        ),
      ).toMatchObject({ snapshot: { status: 'failed' } });
      expect(options.execute).not.toHaveBeenCalled();
      expect(
        await worker.command(
          OWNER,
          'error',
          { action: 'start', request: request() },
          GRANT,
          true,
        ),
      ).toEqual({
        ok: true,
        snapshot: { operationId: 'error', status: 'failed' },
      });
      expect(
        await worker.command(
          OWNER,
          'error',
          { action: 'read-result' },
          GRANT,
          false,
        ),
      ).toMatchObject({ code: 'conflict' });
      const rows = await storage.list();
      expect(JSON.stringify([...rows])).not.toContain('PRIVATE_MARKER');
      expect(JSON.stringify([...rows])).not.toContain('SAMPLE 42');
    });
  });
});

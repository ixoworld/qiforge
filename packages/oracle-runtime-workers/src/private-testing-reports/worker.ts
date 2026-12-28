import { hash } from './digest';
import { canonicalizeIxoJson } from '@ixo/ixo-transaction/action-proposals';
import {
  PrivateTestingReportFilesSchema,
  PrivateTestingReportMethodSchema,
  PrivateTestingReportOperationId,
  PrivateTestingReportReceiptSchema,
  PrivateTestingReportRequestSchema,
  PrivateTestingReportStatusSchema,
  type PrivateTestingReportAuthorization,
  type PrivateTestingReportCommand,
  type PrivateTestingReportFiles,
  type PrivateTestingReportReceipt,
  type PrivateTestingReportRequest,
  type PrivateTestingReportResult,
  type PrivateTestingReportStatus,
  type PrivateTestingReportWorkerOptions,
} from './contract';
import { reportText } from './formatter';

const STORAGE_PREFIX = 'private-testing-report/v1/';
const EXECUTION_TIMEOUT_MS = 15_000;
type BoundRequest = Omit<PrivateTestingReportRequest, 'observations' | 'kind'>;
interface Row {
  status: PrivateTestingReportStatus;
  binding?: BoundRequest;
  requestDigest?: string;
  receipt?: PrivateTestingReportReceipt;
  receiptDigest?: string;
}

type ReadWriteStorage = Pick<DurableObjectTransaction, 'get' | 'put'>;
export interface PrivateTestingReportStorage {
  get<T>(key: string): Promise<T | undefined>;
  transaction<T>(
    closure: (storage: ReadWriteStorage) => Promise<T>,
  ): Promise<T>;
}

const encoder = new TextEncoder();
const DENIED = { ok: false, status: 403, code: 'forbidden' } as const;
const UNAVAILABLE = { ok: false, status: 503, code: 'unavailable' } as const;
const MISSING = { ok: false, status: 404, code: 'not_found' } as const;
const CONFLICT = { ok: false, status: 409, code: 'conflict' } as const;
const INVALID = { ok: false, status: 400, code: 'invalid_request' } as const;
const BUSY = { ok: false, status: 429, code: 'busy' } as const;
const EXPIRED = { ok: false, status: 410, code: 'expired' } as const;

async function describeFile(bytes: string) {
  const encoded = encoder.encode(bytes);
  return {
    bytes,
    sha256: await hash(encoded),
    size: encoded.length,
    mediaType: 'application/json' as const,
  };
}

async function expectedFiles(
  input: PrivateTestingReportRequest['observations'],
): Promise<PrivateTestingReportFiles> {
  const [report, evidence] = await Promise.all([
    describeFile(reportText(input)),
    describeFile(
      JSON.stringify({
        kind: 'ixo/testing.report.evidence/1',
        sections: ['trace'],
        trace: input.trace,
      }),
    ),
  ]);
  return { report, evidence };
}

const same = (left: unknown, right: unknown) =>
  canonicalizeIxoJson(left) === canonicalizeIxoJson(right);

function snapshot(
  operationId: string,
  status: PrivateTestingReportStatus,
): PrivateTestingReportResult {
  const parsed = PrivateTestingReportStatusSchema.safeParse(status);
  return parsed.success
    ? { ok: true, snapshot: { operationId, status: parsed.data } }
    : UNAVAILABLE;
}

async function verifyReceipt(
  value: unknown,
  operationId: string,
  binding: BoundRequest | undefined,
) {
  const receipt = PrivateTestingReportReceiptSchema.safeParse(value);
  if (
    !binding ||
    !receipt.success ||
    receipt.data.operationId !== operationId ||
    receipt.data.assignmentDigest !== binding.assignmentDigest ||
    receipt.data.inputDigest !== binding.inputDigest ||
    !same(receipt.data.method, binding.method)
  ) {
    return null;
  }
  for (const file of [receipt.data.report, receipt.data.evidence]) {
    if (!same(file, await describeFile(file.bytes))) return null;
  }
  return receipt.data;
}

export class PrivateTestingReportWorker {
  private readonly method: PrivateTestingReportWorkerOptions['method'];
  private readonly starts = new Map<
    string,
    {
      intent: string;
      result: Promise<PrivateTestingReportResult>;
      abort: AbortController;
    }
  >();

  constructor(
    private readonly storage: PrivateTestingReportStorage,
    private readonly options: PrivateTestingReportWorkerOptions,
  ) {
    this.method = PrivateTestingReportMethodSchema.parse(options.method);
  }

  async command(
    userDid: string,
    operationId: string,
    command: PrivateTestingReportCommand,
    grant: string,
    startsEnabled: boolean,
  ): Promise<PrivateTestingReportResult> {
    if (!PrivateTestingReportOperationId.safeParse(operationId).success)
      return INVALID;
    if (!grant || grant.length > 8192) return DENIED;
    const key =
      STORAGE_PREFIX + encodeURIComponent(userDid) + '/' + operationId;
    try {
      const original = await this.storage.get<Row>(key);
      const request =
        command.action === 'start'
          ? PrivateTestingReportRequestSchema.safeParse(command.request)
          : undefined;
      if (request && !request.success) return INVALID;
      const binding = request?.data ?? original?.binding;
      const access: PrivateTestingReportAuthorization = {
        userDid,
        operationId,
        grant,
        action: command.action,
        assignmentDigest: binding?.assignmentDigest,
        inputDigest: binding?.inputDigest,
        method: binding?.method,
        expiresAt: binding?.expiresAt,
        observedBuild: request?.data?.observations.build,
      };
      if ((await this.options.authorize(access)) !== true) return DENIED;
      if (request?.success) {
        if (!startsEnabled) return UNAVAILABLE;
        const intent = canonicalizeIxoJson(request.data);
        const current = this.starts.get(key);
        if (current)
          return current.intent === intent ? await current.result : CONFLICT;
        if (this.starts.size) return BUSY;
        const abort = new AbortController();
        const result = this.start(
          key,
          operationId,
          request.data,
          access,
          intent,
          abort.signal,
        );
        this.starts.set(key, { intent, result, abort });
        try {
          return await result;
        } finally {
          this.starts.delete(key);
        }
      }
      if (command.action === 'cancel')
        return await this.cancel(key, operationId);
      if (!original) return MISSING;
      if (original.status === 'ready')
        return await this.readReady(key, operationId, access, original);
      if (command.action === 'read') {
        const expired =
          original.status === 'working' &&
          original.binding &&
          Date.parse(original.binding.expiresAt) <= Date.now();
        return snapshot(operationId, expired ? 'expired' : original.status);
      }
      return CONFLICT;
    } catch {
      // Private input and adapter errors never leave the worker boundary.
      return UNAVAILABLE;
    }
  }

  private async readReady(
    key: string,
    operationId: string,
    access: PrivateTestingReportAuthorization,
    stored?: Row,
  ): Promise<PrivateTestingReportResult> {
    const row = stored ?? (await this.storage.get<Row>(key));
    if (row?.status === 'cancelled') return snapshot(operationId, 'cancelled');
    if (row?.status !== 'ready') return UNAVAILABLE;
    const receipt = await verifyReceipt(row.receipt, operationId, row.binding);
    if (
      !receipt ||
      (await hash(encoder.encode(canonicalizeIxoJson(receipt)))) !==
        row.receiptDigest
    )
      return UNAVAILABLE;
    if ((await this.options.authorize(access)) !== true) return DENIED;
    // Verification and the grant check can race cancellation or replacement.
    const current = await this.storage.get<Row>(key);
    if (current?.status !== 'ready') return CONFLICT;
    if (!same(current, row)) return UNAVAILABLE;
    return access.action === 'read-result'
      ? { ok: true, receipt }
      : snapshot(operationId, 'ready');
  }

  private async cancel(
    key: string,
    operationId: string,
  ): Promise<PrivateTestingReportResult> {
    await this.storage.transaction(async (txn) => {
      const original = await txn.get<Row>(key);
      if (original?.status === 'cancelled') return;
      await txn.put<Row>(key, {
        status: 'cancelled',
        binding: original?.binding,
        requestDigest: original?.requestDigest,
      });
    });
    this.starts.get(key)?.abort.abort();
    return snapshot(operationId, 'cancelled');
  }

  private async start(
    key: string,
    operationId: string,
    request: PrivateTestingReportRequest,
    access: PrivateTestingReportAuthorization,
    intent: string,
    cancellation: AbortSignal,
  ): Promise<PrivateTestingReportResult> {
    const { assignmentDigest, inputDigest, expiresAt, method, observations } =
      request;
    if (!same(this.method, method)) return INVALID;
    if (
      (await hash(encoder.encode(canonicalizeIxoJson(observations)))) !==
      inputDigest
    )
      return INVALID;
    const requestDigest = await hash(encoder.encode(intent));
    const binding = { assignmentDigest, inputDigest, expiresAt, method };
    const deadline = Date.parse(expiresAt);
    const reserved = await this.storage.transaction(async (txn) => {
      const row = await txn.get<Row>(key);
      if (row?.requestDigest && row.requestDigest !== requestDigest)
        return CONFLICT;
      if (row && row.status !== 'working')
        return snapshot(operationId, row.status);
      if (deadline <= Date.now()) return EXPIRED;
      if (!row)
        await txn.put<Row>(key, { status: 'working', binding, requestDigest });
      return undefined;
    });
    if (reserved)
      return reserved.ok &&
        'snapshot' in reserved &&
        reserved.snapshot.status === 'ready'
        ? this.readReady(key, operationId, access)
        : reserved;

    let files: PrivateTestingReportFiles | undefined;
    if (deadline > Date.now() && !cancellation.aborted) {
      try {
        const expected = await expectedFiles(observations);
        const executionId = await hash(encoder.encode(key));
        if ((await this.options.authorize(access)) !== true) return DENIED;
        const timeoutMs = Math.min(EXECUTION_TIMEOUT_MS, deadline - Date.now());
        if (timeoutMs > 0 && !cancellation.aborted) {
          const signal = AbortSignal.any([
            cancellation,
            AbortSignal.timeout(timeoutMs),
          ]);
          const outcome = await new Promise<
            PrivateTestingReportFiles | undefined
          >((resolve, reject) => {
            const aborted = () => resolve(undefined);
            signal.addEventListener('abort', aborted, { once: true });
            this.options
              .execute({ executionId, observations, signal })
              .then(resolve, reject)
              .finally(() => signal.removeEventListener('abort', aborted));
          });
          const parsed = PrivateTestingReportFilesSchema.safeParse(outcome);
          if (parsed.success && !signal.aborted && same(parsed.data, expected))
            files = parsed.data;
        }
      } catch {
        // Untrusted errors have no place in a shared status or a worker log.
      }
    }
    if ((await this.options.authorize(access)) !== true) return DENIED;
    const receipt: PrivateTestingReportReceipt | undefined = files && {
      kind: 'ixo/testing.report.receipt/1',
      operationId,
      assignmentDigest,
      inputDigest,
      method,
      ...files,
    };
    const receiptDigest =
      receipt && (await hash(encoder.encode(canonicalizeIxoJson(receipt))));
    const result = await this.storage.transaction(async (txn) => {
      const row = await txn.get<Row>(key);
      if (!row || row.requestDigest !== requestDigest) return CONFLICT;
      if (row.status !== 'working') return snapshot(operationId, row.status);
      const status =
        deadline <= Date.now() ? 'expired' : receipt ? 'ready' : 'failed';
      await txn.put<Row>(key, {
        ...row,
        status,
        ...(status === 'ready' && receipt ? { receipt, receiptDigest } : {}),
      });
      return snapshot(operationId, status);
    });
    return result.ok &&
      'snapshot' in result &&
      result.snapshot.status === 'ready'
      ? this.readReady(key, operationId, access)
      : result;
  }
}

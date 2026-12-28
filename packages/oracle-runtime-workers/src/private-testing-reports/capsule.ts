import { canonicalizeIxoJson } from '@ixo/ixo-transaction/action-proposals';
import { z } from 'zod';
import {
  PRIVATE_TESTING_REPORT_BODY_BYTES,
  PrivateTestingReportFilesSchema,
  PrivateTestingReportMethodSchema,
  type PrivateTestingReportMethod,
  type PrivateTestingReportWorkerOptions,
} from './contract';
import { observations as notes } from './formatter';
import { hash } from './digest';

const encoder = new TextEncoder();
const policy = {
  network: 'devnet',
  compatibilityDate: '2026-07-15',
  cpuMs: 250,
  subRequests: 0,
  maxBytes: 384 * 1024,
  timeoutMs: 15_000,
  outbound: false,
  bindings: [],
  tools: [],
  workspace: 'fresh',
} as const;

export const reportCapsulePolicyDigest = () =>
  hash(encoder.encode(canonicalizeIxoJson(policy)));

// The release reader authenticates the devnet publisher and the Capsule CID.
// Only these two reviewed files are accepted from that trusted boundary.
const release = z.strictObject({
  network: z.literal('devnet'),
  method: PrivateTestingReportMethodSchema,
  'SKILL.md': z.string().regex(/\S/).max(65536),
  'prepare-testing-report.js': z.string().regex(/\S/).max(262144),
});

interface Deployment {
  loader: WorkerLoader;
  method: PrivateTestingReportMethod;
  readVerifiedRelease: (
    capsuleCid: string,
    signal: AbortSignal,
  ) => Promise<unknown>;
  authorize: PrivateTestingReportWorkerOptions['authorize'];
}

function unavailable(): never {
  throw new Error('Private report capsule unavailable');
}

async function readOutput(response: Response, signal: AbortSignal) {
  if (
    response.status !== 200 ||
    response.headers.get('content-type') !== 'application/json' ||
    !response.body
  ) {
    await response.body?.cancel();
    return unavailable();
  }
  const reader = response.body.getReader();
  const buffer = new Uint8Array(policy.maxBytes);
  let offset = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > buffer.length) return unavailable();
      buffer.set(value, offset);
      offset += value.length;
    }
    signal.throwIfAborted();
    const data = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    }).decode(buffer.subarray(0, offset));
    return PrivateTestingReportFilesSchema.parse(JSON.parse(data));
  } finally {
    await reader.cancel();
  }
}

/** Each execution gets a fresh, stateless isolate. The parent owns durable replay and output validation. */
export function createPrivateReportCapsuleWorker({
  loader,
  method,
  readVerifiedRelease,
  authorize,
}: Deployment): PrivateTestingReportWorkerOptions {
  const pins = Object.freeze(PrivateTestingReportMethodSchema.parse(method));
  return {
    method: pins,
    authorize,
    async execute({ observations, signal: cancellation }) {
      try {
        const signal = AbortSignal.any([
          cancellation,
          AbortSignal.timeout(policy.timeoutMs),
        ]);
        signal.throwIfAborted();
        const body = JSON.stringify(notes.parse(observations));
        if (encoder.encode(body).length > PRIVATE_TESTING_REPORT_BODY_BYTES)
          return unavailable();
        const files = release.parse(
          await readVerifiedRelease(pins.capsuleCid, signal),
        );
        const source = files['prepare-testing-report.js'];
        if (
          canonicalizeIxoJson(files.method) !== canonicalizeIxoJson(pins) ||
          (await reportCapsulePolicyDigest()) !== pins.policyDigest ||
          (await hash(encoder.encode(files['SKILL.md']))) !==
            pins.skillDigest ||
          (await hash(encoder.encode(source))) !== pins.runtimeDigest
        )
          return unavailable();
        signal.throwIfAborted();
        const worker = loader.load({
          compatibilityDate: policy.compatibilityDate,
          mainModule: 'prepare-testing-report.js',
          modules: { 'prepare-testing-report.js': source },
          globalOutbound: null,
          env: {},
          limits: { cpuMs: policy.cpuMs, subRequests: policy.subRequests },
        });
        const response = await worker
          .getEntrypoint()
          .fetch('https://report.invalid/', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            redirect: 'manual',
            body,
            signal,
          });
        return await readOutput(response, signal);
      } catch {
        return unavailable();
      }
    },
  };
}

export { createSignedReportReleaseReader } from './release';

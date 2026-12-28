import { CID } from 'multiformats/cid';
import { z } from 'zod';
import { observations } from './formatter';

export const PRIVATE_TESTING_REPORT_BODY_BYTES = 32 * 1024;
export const PRIVATE_TESTING_REPORT_GRANT_HEADER =
  'x-private-testing-report-grant';
export const PrivateTestingReportOperationId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,128}$/);
const sha256 = z.string().regex(/^sha256:[0-9a-f]{64}$/);

export const PrivateTestingReportMethodSchema = z.strictObject({
  capsuleCid: z
    .string()
    .regex(/^b[a-z2-7]{10,127}$/)
    .refine((value) => {
      try {
        return CID.parse(value).version === 1;
      } catch {
        return false;
      }
    }),
  skillDigest: sha256,
  entryPoint: z.literal('prepare-testing-report'),
  runtimeDigest: sha256,
  policyDigest: sha256,
});

export const PrivateTestingReportRequestSchema = z.strictObject({
  kind: z.literal('ixo/testing.report.request/1'),
  assignmentDigest: sha256,
  inputDigest: sha256,
  expiresAt: z.iso.datetime(),
  method: PrivateTestingReportMethodSchema,
  observations,
});

const file = z.strictObject({
  bytes: z.string().min(1).max(80_000),
  sha256,
  size: z.number().int().positive().max(80_000),
  mediaType: z.literal('application/json'),
});

export const PrivateTestingReportFilesSchema = z.strictObject({
  report: file,
  evidence: file,
});
export const PrivateTestingReportReceiptSchema =
  PrivateTestingReportFilesSchema.extend({
    kind: z.literal('ixo/testing.report.receipt/1'),
    operationId: PrivateTestingReportOperationId,
    assignmentDigest: sha256,
    inputDigest: sha256,
    method: PrivateTestingReportMethodSchema,
  });

export type PrivateTestingReportRequest = z.infer<
  typeof PrivateTestingReportRequestSchema
>;
export type PrivateTestingReportReceipt = z.infer<
  typeof PrivateTestingReportReceiptSchema
>;
export type PrivateTestingReportFiles = z.infer<
  typeof PrivateTestingReportFilesSchema
>;
export type PrivateTestingReportMethod = z.infer<
  typeof PrivateTestingReportMethodSchema
>;

export type PrivateTestingReportCommand =
  | { action: 'start'; request: PrivateTestingReportRequest }
  | { action: 'read' | 'read-result' | 'cancel' };

export const PrivateTestingReportStatusSchema = z.enum([
  'working',
  'ready',
  'cancelled',
  'expired',
  'failed',
]);
export type PrivateTestingReportStatus = z.infer<
  typeof PrivateTestingReportStatusSchema
>;
export interface PrivateTestingReportSnapshot {
  operationId: string;
  status: PrivateTestingReportStatus;
}

export type PrivateTestingReportResult =
  | { ok: true; snapshot: PrivateTestingReportSnapshot }
  | { ok: true; receipt: PrivateTestingReportReceipt }
  | {
      ok: false;
      status: 400 | 403 | 404 | 409 | 410 | 429 | 503;
      code:
        | 'invalid_request'
        | 'forbidden'
        | 'not_found'
        | 'conflict'
        | 'expired'
        | 'busy'
        | 'unavailable';
    };

export interface PrivateTestingReportAuthorization {
  action: PrivateTestingReportCommand['action'];
  operationId: string;
  userDid: string;
  grant: string;
  /** Bound to this operation once it has been reserved. */
  assignmentDigest?: string;
  inputDigest?: string;
  method?: PrivateTestingReportMethod;
  expiresAt?: string;
  observedBuild?: string;
}

export interface PrivateTestingReportWorkerOptions {
  /** Trusted deployment pins, independent of the requested method. */
  method: PrivateTestingReportMethod;
  /** Host verifies the scoped grant and current assignment for each action. */
  authorize: (access: PrivateTestingReportAuthorization) => Promise<boolean>;
  /** Isolated adapter, idempotent by execution ID across host restarts.
   * Its host verifies the manifest and enforces capabilities and limits.
   */
  execute: (input: {
    executionId: string;
    observations: PrivateTestingReportRequest['observations'];
    signal: AbortSignal;
  }) => Promise<PrivateTestingReportFiles>;
}

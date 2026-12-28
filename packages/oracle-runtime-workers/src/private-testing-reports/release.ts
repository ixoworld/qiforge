import { verifyJws } from '@ixo/credentials-kit/jose';
import { z } from 'zod';
import { PrivateTestingReportMethodSchema } from './contract';

const bundle = z.strictObject({
  attestation: z.string().min(1).max(8192),
  'SKILL.md': z.string().min(1).max(65536),
  'prepare-testing-report.js': z.string().min(1).max(262144),
});
const stamp = z.strictObject({
  iss: z.string(),
  aud: z.string(),
  nbf: z.number().int().nonnegative(),
  exp: z.number().int().positive(),
  network: z.literal('devnet'),
  method: PrivateTestingReportMethodSchema,
});

interface ReportReleaseTrust {
  publisherDid: string;
  keyId: string;
  oracleDid: string;
  /** Read only from the approved Capsule source, checking its content address. */
  readBundle: (capsuleCid: string, signal: AbortSignal) => Promise<unknown>;
  /** Resolve the deployment's approved key against current devnet authority and release revocation. */
  currentKey: (
    capsuleCid: string,
    signal: AbortSignal,
  ) => Promise<Uint8Array | null>;
}

/** Verify a publisher's release approval before the adapter checks the files and policy. */
export function createSignedReportReleaseReader({
  publisherDid,
  keyId,
  oracleDid,
  readBundle,
  currentKey,
}: ReportReleaseTrust) {
  if (
    ![publisherDid, oracleDid].every((id) =>
      /^did:[a-z0-9]+:[^#\s]+$/.test(id),
    ) ||
    !keyId.startsWith(publisherDid + '#') ||
    keyId.length <= publisherDid.length + 1
  )
    throw new Error('Invalid report release authority');
  return async (capsuleCid: string, signal: AbortSignal) => {
    try {
      signal.throwIfAborted();
      const files = bundle.parse(await readBundle(capsuleCid, signal));
      const key = await currentKey(capsuleCid, signal);
      if (!key || key.length !== 32) throw Error();
      const { header, payload } = await verifyJws(files.attestation, key);
      const claims = stamp.parse(payload);
      const now = Math.floor(Date.now() / 1000);
      signal.throwIfAborted();
      if (
        header.typ !== 'ixo-testing-report-release+jwt' ||
        header.kid !== keyId ||
        claims.iss !== publisherDid ||
        claims.aud !== oracleDid ||
        claims.method.capsuleCid !== capsuleCid ||
        claims.nbf > now ||
        claims.exp <= now
      )
        throw Error();
      return {
        network: claims.network,
        method: claims.method,
        'SKILL.md': files['SKILL.md'],
        'prepare-testing-report.js': files['prepare-testing-report.js'],
      };
    } catch {
      throw new Error('Private report release unavailable');
    }
  };
}

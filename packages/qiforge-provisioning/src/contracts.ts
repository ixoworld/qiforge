import { bech32 } from '@scure/base';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { z } from 'zod';

const englishWords = new Set(wordlist);
function looksLikeCredential(value: string): boolean {
  if (
    /(?:-----BEGIN |\bbearer\s+\S{8,}|\bsk-[\w-]{8,}|\b(?:ghp_|github_pat_|xox[baprs]-|eyJ[\w-]+\.|ixo[-_]lease[-_])|(?:password|mnemonic|secret|api[_ -]?key|token|pin|lease|private[_ -]?key)\s*[:=]|\b(?:0x)?[0-9a-f]{64}\b)/i.test(
      value,
    )
  )
    return true;
  // An invalid checksum may be a mistyped seed. Never echo the candidate.
  let count = 0;
  for (const token of value.toLowerCase().split(/[^a-z]+/)) {
    count = englishWords.has(token) ? count + 1 : 0;
    if (count >= 12) return true;
  }
  return false;
}
const version = z.literal(1);
const chainId = z.literal('pandora-8');
const id = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}$/)
  .refine((s) => !looksLikeCredential(s));
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const amount = z.int().nonnegative();
const timestamp = z.int().positive();
const account = z
  .string()
  .regex(/^did:ixo:ixo1[023456789acdefghjklmnpqrstuvwxyz]{38}$/)
  .refine(
    (value) => bech32.decodeUnsafe(value.slice(8))?.words.length === 32,
    'Invalid IXO account',
  );
const principal = z.union([
  account,
  z
    .string()
    .max(253)
    .regex(/^did:web:[a-z0-9]+(?:[.-][a-z0-9]+)*\.[a-z]{2,}$/),
]);
const reference = z
  .string()
  .regex(/^secret:\/\/[a-z][a-z0-9-]{0,31}\/[a-z][a-z0-9-]{0,62}$/)
  .refine((s) => !looksLikeCredential(s.slice('secret://'.length)));
// Public fields must never be used as a credential channel. Reject common
// credential formats as a second line of defence beyond the closed structure.
const publicText = z
  .string()
  .min(1)
  .max(1024)
  .refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value), 'Invalid public text')
  .refine(
    (s) => s.trim() === s && !looksLikeCredential(s),
    'Invalid public text',
  );
const worker = z
  .string()
  .max(63)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*-testnet$/);
const service = z.strictObject({
  id,
  name: publicText,
  description: publicText,
  price: z.strictObject({ currency: z.literal('PAY'), amount }),
  deliverables: publicText,
  doneMeans: z.array(publicText).min(1).max(10),
});
const unique = (values: string[]) => new Set(values).size === values.length;

export const ActionSchema = z
  .strictObject({
    version,
    id,
    kind: z.enum([
      'fund',
      'register',
      'matrix',
      'publish-service',
      'publish-domain',
      'deploy',
    ]),
    recipientDid: account.optional(),
    amountUixo: z.int().positive().optional(),
    maxFeeUixo: amount,
  })
  .refine(
    (a) =>
      a.kind === 'fund'
        ? a.recipientDid !== undefined && a.amountUixo !== undefined
        : a.recipientDid === undefined && a.amountUixo === undefined,
    'Only funding requires a recipient and amount',
  );

export const PlanSchema = z
  .strictObject({
    version,
    network: z.literal('testnet'),
    chainId,
    ownerDid: account,
    oracleDid: account,
    profile: z.strictObject({
      name: publicText,
      orgName: publicText,
      description: publicText,
    }),
    services: z.array(service).min(1).max(20),
    domain: z
      .strictObject({
        visibility: z.literal('private'),
        documents: z.strictObject({
          domain: digest,
          description: digest,
          changelog: digest,
        }),
      })
      .optional(),
    deployment: z.strictObject({
      provider: z.literal('cloudflare-workers'),
      accountId: z.string().regex(/^[a-f0-9]{32}$/),
      subdomain: z
        .string()
        .max(63)
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      oracleWorker: worker,
      mcpWorker: worker,
    }),
    artifacts: z.strictObject({
      oracle: digest,
      mcp: digest,
      app: digest,
      skill: digest,
    }),
    secretRefs: z.strictObject({
      oracle: reference,
      matrix: reference,
      cloudflare: reference,
      model: reference.optional(),
    }),
    actions: z.array(ActionSchema).min(1).max(6),
  })
  .superRefine((p, ctx) => {
    const check = (condition: boolean, message: string) => {
      if (!condition) ctx.addIssue({ code: 'custom', message });
    };
    check(p.oracleDid !== p.ownerDid, 'Oracle and owner must differ');
    check(
      p.deployment.oracleWorker !== p.deployment.mcpWorker,
      'Worker names must differ',
    );
    check(unique(p.services.map((s) => s.id)), 'Duplicate service ID');
    check(
      unique(p.actions.map((a) => a.id)) &&
        unique(p.actions.map((a) => a.kind)),
      'Duplicate action',
    );
    check(
      p.actions.every(
        (a) => a.kind !== 'fund' || a.recipientDid === p.oracleDid,
      ),
      'Funding must target the planned Oracle',
    );
    check(
      p.actions.some((a) => a.kind === 'publish-domain') === Boolean(p.domain),
      'Domain action must match private documents',
    );
    check(
      Number.isSafeInteger(
        p.actions.reduce(
          (total, a) => total + a.maxFeeUixo + (a.amountUixo ?? 0),
          0,
        ),
      ),
      'Total exceeds safe integer range',
    );
  });

export const AuthorityRequestSchema = z.strictObject({
  version,
  runId: id,
  ownerDid: account,
  agentDid: principal,
  audience: principal,
  chainId,
  planDigest: digest,
  actionIds: z.array(id).min(1).max(6).refine(unique, 'Duplicate action ID'),
  maxSpendUixo: amount,
  expiresAt: timestamp,
  nonce: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
});

const binding = { version, runId: id, planDigest: digest, chainId };
export const RunSchema = z.strictObject({
  ...binding,
  ownerDid: account,
  agentDid: principal,
  revision: amount,
  state: z.enum([
    'planned',
    'awaiting-consent',
    'executing',
    'reconciling',
    'verifying',
    'paused',
    'disputed',
    'failed',
    'cancelled',
    'completed',
  ]),
  receiptDigests: z.array(digest),
  updatedAt: timestamp,
});
export const ReceiptSchema = z
  .strictObject({
    ...binding,
    actionId: id,
    effectId: id,
    actorDid: principal,
    authorityDigest: digest,
    previousDigest: digest.nullable(),
    inputDigest: digest,
    outputDigest: digest,
    status: z.enum(['confirmed', 'denied', 'unknown', 'failed']),
    providerReceiptDigest: digest.optional(),
    costUixo: amount,
    issuedAt: timestamp,
  })
  .refine(
    (r) => r.status !== 'confirmed' || Boolean(r.providerReceiptDigest),
    'Confirmed effects require provider evidence',
  );
export const OutcomeSchema = z.strictObject({
  ...binding,
  verifierDid: principal,
  rubricDigest: digest,
  evidenceDigests: z.array(digest).min(1),
  result: z.enum(['pass', 'fail', 'inconclusive']),
  issuedAt: timestamp,
});

export type Action = z.infer<typeof ActionSchema>;
export type Plan = z.infer<typeof PlanSchema>;
export type AuthorityRequest = z.infer<typeof AuthorityRequestSchema>;
export type Run = z.infer<typeof RunSchema>;
export type Receipt = z.infer<typeof ReceiptSchema>;
export type Outcome = z.infer<typeof OutcomeSchema>;

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { it, describe, expect } from 'vitest';
import fixture from '../fixtures/cold-chain.json' with { type: 'json' };
import mcp from '../fixtures/cold-chain.mcp.json' with { type: 'json' };
import {
  canonicalJson,
  planDigest,
  previewCliPlan,
  previewMcpPlan,
  ActionSchema,
  AuthorityRequestSchema,
  PlanSchema,
  ReceiptSchema,
  RunSchema,
  OutcomeSchema,
  type Plan,
} from '../src/index.js';

const digest =
  'sha256:85cf1998a4a42a9c0d7c61c6014103035b62d26b038a7acb9e2d46a4b0dfcf03';
const plan = PlanSchema.parse(fixture);
describe('Portable plan contract', () => {
  it('pins identical offline CLI and MCP previews with different object ordering', async () => {
    const cli = readFileSync(
      new URL('../fixtures/cold-chain.json', import.meta.url),
      'utf8',
    );
    expect(mcp.name).toBe('oracle_plan');
    expect(mcp.arguments.plan).toEqual(plan);
    expect(await previewCliPlan(cli)).toEqual({ planDigest: digest });
    expect(await previewMcpPlan(mcp.arguments)).toEqual({ planDigest: digest });
    expect(
      'sha256:' +
        createHash('sha256').update(canonicalJson(plan)).digest('hex'),
    ).toBe(digest);
    expect(canonicalJson({ z: 'Å', a: [1, { b: 2, a: 1 }] })).toBe(
      '{"a":[1,{"a":1,"b":2}],"z":"Å"}',
    );
  });
  it('allows omission only when no domain action is requested', async () => {
    const noDomain = structuredClone(plan);
    delete noDomain.domain;
    expect(PlanSchema.safeParse(noDomain).success).toBe(false);
    noDomain.actions = noDomain.actions.filter(
      (a) => a.kind !== 'publish-domain',
    );
    expect(await planDigest(noDomain)).not.toBe(digest);
  });
  it('binds approval to all material properties and array order', async () => {
    const mutations: ((p: Plan) => void)[] = [
      (p) => (p.profile.name += ' revised'),
      (p) => p.services[0]!.price.amount++,
      (p) => p.services[0]!.doneMeans.reverse(),
      (p) => (p.artifacts.mcp = p.artifacts.app),
      (p) => (p.deployment.accountId = 'a'.repeat(32)),
      (p) => (p.deployment.mcpWorker = 'other-testnet'),
      (p) => (p.secretRefs.matrix = 'secret://studio/other'),
      (p) => (p.actions[0]!.amountUixo = 100),
      (p) => p.actions[0]!.maxFeeUixo++,
      (p) => (p.domain!.documents.domain = p.artifacts.app),
    ];
    for (const mutate of mutations) {
      const changed = structuredClone(plan);
      mutate(changed);
      expect(await planDigest(changed)).not.toBe(digest);
    }
  });
  it('rejects wrong targets, duplicate actions, invalid numbers, credentials and unknown fields', async () => {
    for (const patch of [
      { network: 'mainnet' },
      { chainId: 'ixo-5' },
      { ownerDid: plan.oracleDid },
      { oracleDid: plan.oracleDid.slice(0, -1) + 'x' },
      { services: [...plan.services, ...plan.services] },
      { actions: [plan.actions[0], plan.actions[0], ...plan.actions.slice(2)] },
      {
        actions: [
          { ...plan.actions[0], recipientDid: plan.ownerDid },
          ...plan.actions.slice(1),
        ],
      },
      {
        actions: [
          { ...plan.actions[0], amountUixo: 1.01 },
          ...plan.actions.slice(1),
        ],
      },
      {
        actions: [
          { ...plan.actions[0], amountUixo: Number.MAX_SAFE_INTEGER },
          ...plan.actions.slice(1),
        ],
      },
      { artifacts: { ...plan.artifacts, app: 'sha256:missing' } },
      { secretRefs: { ...plan.secretRefs, oracle: 'raw-example-value' } },
      { secretRefs: { ...plan.secretRefs, pin: '000000' } },
      { profile: { ...plan.profile, description: 'Bearer fake-credential' } },
      { profile: { ...plan.profile, password: 'raw-example-value' } },
      { mnemonic: 'raw-example-value' },
    ])
      await expect(planDigest({ ...plan, ...patch })).rejects.toThrow(
        /Invalid provisioning plan|Expected portable JSON/,
      );
    await expect(previewCliPlan('invalid-json')).rejects.toThrow(
      'Invalid provisioning JSON',
    );
    await expect(
      previewMcpPlan({ ...mcp.arguments, session: 'raw' }),
    ).rejects.toThrow('Expected only a plan');
  });
  it('keeps unsafe public text out of plans and preview errors', async () => {
    for (const sentinel of [
      'abandon '.repeat(11) + 'about',
      'IXO_LEASE_fake-credential',
      'api_key=synthetic',
      '-----BEGIN PRIVATE KEY-----',
      'sk-or-v1-synthetic',
    ]) {
      const payload = {
        ...plan,
        profile: { ...plan.profile, description: 'This is a test ' + sentinel },
      };
      await expect(previewCliPlan(JSON.stringify(payload))).rejects.toThrow(
        /^Invalid provisioning plan$/,
      );
      await expect(previewMcpPlan({ plan: payload })).rejects.toThrow(
        /^Invalid provisioning plan$/,
      );
    }
    expect(
      PlanSchema.safeParse({
        ...plan,
        profile: {
          ...plan.profile,
          description: 'Track lease status and API key expiry.',
        },
      }).success,
    ).toBe(true);
  });
  it('rejects lossy and executable input before reading it', () => {
    for (const invalid of [
      NaN,
      Infinity,
      1.25,
      undefined,
      Array(1),
      new Map(),
      new Date(),
      String.fromCharCode(0xd800),
      {
        get key() {
          throw Error('should not invoke getters');
        },
      },
      { [Symbol('x')]: 1 },
    ]) {
      expect(() => canonicalJson(invalid)).toThrow('Expected portable JSON');
    }
  });
  it('requires the exact supported version for every wire type', () => {
    const principal = 'did:web:studio.example.org',
      now = 1800000000;
    const bound = {
      version: 1,
      runId: 'r1',
      chainId: plan.chainId,
      planDigest: digest,
    };
    const cases = [
      [ActionSchema, plan.actions[0]!],
      [PlanSchema, plan],
      [
        AuthorityRequestSchema,
        {
          ...bound,
          ownerDid: plan.ownerDid,
          agentDid: plan.oracleDid,
          audience: principal,
          actionIds: ['fund'],
          maxSpendUixo: 300000,
          expiresAt: now,
          nonce: 'example-nonce-001',
        },
      ],
      [
        RunSchema,
        {
          ...bound,
          ownerDid: plan.ownerDid,
          agentDid: plan.oracleDid,
          state: 'executing',
          revision: 2,
          receiptDigests: [],
          updatedAt: now,
        },
      ],
      [
        ReceiptSchema,
        {
          ...bound,
          actionId: 'fund',
          effectId: 'effect-1',
          actorDid: principal,
          authorityDigest: digest,
          previousDigest: null,
          inputDigest: digest,
          outputDigest: digest,
          status: 'confirmed',
          providerReceiptDigest: digest,
          costUixo: 250000,
          issuedAt: now,
        },
      ],
      [
        OutcomeSchema,
        {
          ...bound,
          verifierDid: principal,
          rubricDigest: digest,
          evidenceDigests: [digest],
          result: 'pass',
          issuedAt: now,
        },
      ],
    ] as const;
    for (const [schema, value] of cases) {
      expect(schema.parse(value)).toEqual(value);
      expect(schema.safeParse({ ...value, version: 2 }).success).toBe(false);
      expect(schema.safeParse({ ...value, password: 'never' }).success).toBe(
        false,
      );
    }
  });
});

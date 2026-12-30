import { z } from 'zod';
import { PlanSchema, ReceiptSchema, type Action } from './contracts.js';
import { canonicalJson, planDigest } from './canonical.js';
import {
  EffectMaterialSchema,
  buildPublicContent,
  commitment,
  digestCid,
  homeserver,
  publicResource,
} from './effects-content.js';
export {
  EffectMaterialSchema,
  type EffectMaterial,
} from './effects-content.js';

export type OwnerMessage = Readonly<{
  typeUrl: string;
  value: Record<string, unknown>;
}>;
export type PreparedEffect = Readonly<{
  id: string;
  actionId: string;
  kind: Action['kind'];
  inputDigest: string;
  port: 'signer' | 'custody' | 'transport';
  payload: Readonly<Record<string, unknown>>;
}>;
export type PreparedEffects = Readonly<{
  planDigest: string;
  materialDigest: string;
  effectsDigest: string;
  effects: readonly PreparedEffect[];
  messages: readonly OwnerMessage[];
  cards: Pick<
    ReturnType<typeof buildPublicContent>,
    'domainCard' | 'agentCard'
  >;
}>;
const prepared = new WeakSet<PreparedEffects>();
function freeze<T>(object: T): T {
  if (object && typeof object === 'object' && !Object.isFrozen(object)) {
    for (const value of Object.values(object)) freeze(value);
    Object.freeze(object);
  }
  return object;
}

/** Build a deterministic preview for a proposed or reconciled set of provider identifiers.
 * No values here prove ownership. Pin the material and verify all IDs before use. */
export async function prepareEffects(
  input: unknown,
  material: unknown,
): Promise<PreparedEffects> {
  const parsed = PlanSchema.safeParse(JSON.parse(canonicalJson(input)));
  const resolved = EffectMaterialSchema.safeParse(
    JSON.parse(canonicalJson(material)),
  );
  if (!parsed.success || !resolved.success)
    throw Error('Invalid provisioning inputs');
  const plan = parsed.data,
    m = resolved.data;
  if (Boolean(plan.domain) !== Boolean(m.domainFileId))
    throw Error('Domain binding mismatch');
  const binding = {
    planDigest: await planDigest(plan),
    materialDigest: await commitment(m),
  };
  const drafts: Omit<PreparedEffect, 'inputDigest'>[] = [];
  const messages: OwnerMessage[] = [];
  function add(
    kind: Action['kind'],
    id: string,
    payload: PreparedEffect['payload'],
    port: PreparedEffect['port'] = 'transport',
  ) {
    const action = plan.actions.find((a) => a.kind === kind);
    if (action) drafts.push({ id, actionId: action.id, kind, payload, port });
  }
  function transaction(
    kind: Action['kind'],
    id: string,
    typeUrl: string,
    value: OwnerMessage['value'],
  ) {
    if (!plan.actions.some((a) => a.kind === kind)) return;
    const message = { typeUrl, value };
    if (kind !== 'publish-domain') messages.push(message);
    add(
      kind,
      id,
      { message, chainId: plan.chainId, ownerDid: plan.ownerDid },
      'signer',
    );
  }
  const { ownerDid, oracleDid, deployment: d, secretRefs: refs } = plan;
  const signer = ownerDid.slice(8),
    entity = m.entityDid;
  const api = 'https://' + d.oracleWorker + '.' + d.subdomain + '.workers.dev';
  const content = buildPublicContent(plan, m);
  const profile = await publicResource(m, 'profile', content.profile);
  add(
    'register',
    'prepare-custody',
    { ownerDid, oracleDid, oracleRef: refs.oracle, recoveryRequired: true },
    'custody',
  );
  const funding = plan.actions.find((a) => a.kind === 'fund');
  if (funding)
    transaction('fund', 'fund', '/cosmos.bank.v1beta1.MsgSend', {
      fromAddress: signer,
      toAddress: oracleDid.slice(8),
      amount: [{ amount: String(funding.amountUixo), denom: 'uixo' }],
    });
  add(
    'register',
    'create-account',
    { oracleDid, oracleRef: refs.oracle, chainId: plan.chainId },
    'custody',
  );
  add(
    'matrix',
    'setup-matrix',
    { oracleDid, homeserver, matrixRef: refs.matrix },
    'custody',
  );
  add('register', 'upload-profile', profile.upload);
  const time = Date.parse(m.validFrom);
  const timestamp = (milliseconds: number) => ({
    seconds: Math.floor(milliseconds / 1000),
    nanos: (milliseconds % 1000) * 1000000,
  });
  transaction(
    'register',
    'create-entity',
    '/ixo.entity.v1beta1.MsgCreateEntity',
    {
      entityType: 'oracle',
      entityStatus: 0,
      ownerDid,
      ownerAddress: signer,
      controller: [ownerDid],
      context: [
        { key: 'ixo', val: 'https://w3id.org/ixo/context/v1' },
        {
          key: 'class',
          val: 'did:ixo:entity:4fea95339b4cf738cbf0879b02d0da77',
        },
      ],
      relayerNode: 'did:ixo:entity:3d079ebc0b332aad3305bb4a51c72edb',
      verification: [
        {
          relationships: ['authentication'],
          method: {
            id: ownerDid + '#' + signer,
            type: 'CosmosAccountAddress',
            controller: ownerDid,
            blockchainAccountID: signer,
          },
        },
      ],
      service: [
        {
          id: '{id}#matrix',
          type: 'MatrixHomeServer',
          serviceEndpoint: homeserver,
        },
        { id: '{id}#api', type: 'oracleService', serviceEndpoint: api },
        { id: '{id}#ws', type: 'wsService', serviceEndpoint: api },
      ],
      linkedResource: [profile.linkedResource],
      linkedEntity: [
        {
          id: oracleDid,
          type: 'agent',
          relationship: 'admin',
          service: 'matrix',
        },
      ],
      startDate: timestamp(time),
      endDate: timestamp(time + 100 * 365 * 86400000),
    },
  );
  const link = '/ixo.iid.v1beta1.MsgAddLinkedResource';
  for (const [key, label] of [
    ['domainCard', 'domain-card'],
    ['agentCard', 'agent-card'],
    ['authz', 'authz'],
  ] as const) {
    const { upload, linkedResource } = await publicResource(
      m,
      key,
      content[key],
    );
    add('publish-service', 'upload-' + label, upload);
    transaction('publish-service', 'link-' + label, link, {
      id: entity,
      linkedResource,
      signer,
    });
  }
  transaction(
    'register',
    'key-agreement',
    '/ixo.iid.v1beta1.MsgAddVerification',
    {
      id: entity,
      signer,
      verification: {
        relationships: ['keyAgreement'],
        method: {
          id: entity + '#p256-enc-1',
          type: 'Multikey',
          controller: entity,
          publicKeyMultibase: m.publicKeyMultibase,
        },
      },
    },
  );
  add('publish-service', 'publish-index', {
    endpoint: 'https://domain-indexer.testnet.ixo.earth/index',
    did: entity,
  });
  if (plan.domain) {
    for (const key of ['description', 'changelog', 'domain'] as const) {
      add('publish-domain', 'vfs-' + key, {
        namespace: 'entity:' + entity,
        path: '/.domain/' + key + '.md',
        cid: digestCid(plan.domain.documents[key]),
        visibility: 'private',
        createOnly: true,
      });
    }
    transaction('publish-domain', 'link-domain', link, {
      id: entity,
      signer,
      linkedResource: {
        id: entity + '#dom',
        type: 'domainDocument',
        description: 'Private domain document reviewed ' + m.validFrom,
        mediaType: 'text/markdown',
        serviceEndpoint:
          'https://testnet.vfs.ixo.earth/api/fs/files/' +
          m.domainFileId +
          '/content',
        proof: digestCid(plan.domain.documents.domain),
        encrypted: 'true',
        right: '',
      },
    });
  }
  const deploy = {
    provider: d.provider,
    accountId: d.accountId,
    subdomain: d.subdomain,
    credentialRef: refs.cloudflare,
    createOnly: true,
  };
  add('deploy', 'deploy-mcp', {
    ...deploy,
    name: d.mcpWorker,
    bundle: plan.artifacts.mcp,
    app: plan.artifacts.app,
  });
  add('deploy', 'deploy-oracle', {
    ...deploy,
    name: d.oracleWorker,
    bundle: plan.artifacts.oracle,
    skill: plan.artifacts.skill,
    oracleDid,
    entityDid: entity,
    serviceBinding: { MCP: d.mcpWorker },
    runtime: '@ixo/oracle-runtime-workers',
  });
  const effects = await Promise.all(
    drafts.map(async (draft) => ({
      ...draft,
      inputDigest: await commitment({ ...binding, ...draft }),
    })),
  );
  const effectsDigest = await commitment({
    ...binding,
    orderedInputs: effects.map((e) => e.inputDigest),
  });
  const result = freeze({
    ...binding,
    effectsDigest,
    effects,
    messages,
    cards: { domainCard: content.domainCard, agentCard: content.agentCard },
  });
  prepared.add(result);
  return result;
}

const shape = ReceiptSchema.shape;
const observation = z.union([
  z.strictObject({ status: z.enum(['absent', 'unknown', 'conflict']) }),
  z.strictObject({
    status: z.literal('confirmed'),
    effectId: shape.effectId,
    inputDigest: shape.inputDigest,
    providerReceiptDigest: shape.inputDigest,
    outputDigest: shape.outputDigest,
    costUixo: shape.costUixo,
  }),
]);
export type EffectReadback = z.infer<typeof observation>;
export type EffectRequest = Readonly<{
  effect: PreparedEffect;
  effectId: string;
}>;
export interface EffectPorts {
  custody(request: EffectRequest): Promise<void>;
  signer(request: EffectRequest): Promise<string>;
  transport(request: EffectRequest & { signatureRef?: string }): Promise<void>;
  readback(request: EffectRequest): Promise<EffectReadback>;
}
export interface EffectAdapters {
  dispatch(id: string, effectId: string): Promise<void>;
  readback(id: string, effectId: string): Promise<EffectReadback>;
}

/** Only dispatch from an authorised journal driver. Each provider rechecks the
 * effect scope, grant, cost and idempotency key independently at dispatch. */
export function createEffectAdapters(
  bundle: PreparedEffects,
  ports: EffectPorts,
): EffectAdapters {
  if (!prepared.has(bundle))
    throw Error('Rebuild effects from the approved inputs');
  function lookup(id: string, effectId: string) {
    const effect = bundle.effects.find((e) => e.id === id);
    if (!effect || !shape.effectId.safeParse(effectId).success)
      throw Error('Unknown provisioning effect');
    return Object.freeze({ effect, effectId });
  }
  return {
    async dispatch(id, effectId) {
      const request = lookup(id, effectId);
      try {
        if (request.effect.port === 'custody') await ports.custody(request);
        else if (request.effect.port === 'signer') {
          const signatureRef = await ports.signer(request);
          if (typeof signatureRef !== 'string' || !signatureRef.trim())
            throw Error();
          await ports.transport({ ...request, signatureRef });
        } else await ports.transport(request);
      } catch {
        throw Error('Effect dispatch uncertain. Reconcile before continuing.');
      }
    },
    async readback(id, effectId) {
      const request = lookup(id, effectId);
      try {
        const result = observation.parse(await ports.readback(request));
        if (
          result.status === 'confirmed' &&
          (result.effectId !== effectId ||
            result.inputDigest !== request.effect.inputDigest)
        )
          return { status: 'conflict' };
        return result;
      } catch {
        return { status: 'unknown' };
      }
    },
  };
}

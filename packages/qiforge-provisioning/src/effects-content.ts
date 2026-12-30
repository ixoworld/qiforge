import { base32nopad, base58, hex } from '@scure/base';
import { z } from 'zod';
import { canonicalJson } from './canonical.js';
import type { Plan } from './contracts.js';

const mediaId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const image = z
  .url({ protocol: /^https$/ })
  .max(512)
  .refine((v) => {
    if (!URL.canParse(v)) return false;
    const url = new URL(v);
    return (
      url.href === v &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  });
export const EffectMaterialSchema = z.strictObject({
  entityDid: z.string().regex(/^did:ixo:entity:[a-f0-9]{32}$/),
  validFrom: z.iso
    .datetime({ precision: 3 })
    .refine(
      (v) => Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v,
    ),
  logo: image,
  coverImage: image,
  location: z.string().regex(/^[\p{L}\d .,()-]{1,80}$/u),
  media: z
    .strictObject({
      profile: mediaId,
      domainCard: mediaId,
      agentCard: mediaId,
      authz: mediaId,
    })
    .refine((v) => new Set(Object.values(v)).size === 4),
  publicKeyMultibase: z
    .string()
    .regex(/^z[1-9A-HJ-NP-Za-km-z]{48}$/)
    .refine((v) => {
      if (!/^z[1-9A-HJ-NP-Za-km-z]{48}$/.test(v)) return false;
      const bytes = base58.decode(v.slice(1));
      return (
        bytes?.length === 35 &&
        bytes[0] === 0x80 &&
        bytes[1] === 0x24 &&
        (bytes[2] === 2 || bytes[2] === 3)
      );
    }),
  domainFileId: mediaId.optional(),
});
export type EffectMaterial = z.infer<typeof EffectMaterialSchema>;
export const homeserver = 'https://testmx.ixo.earth';
export function digestCid(digest: string) {
  return (
    'b' +
    base32nopad.encode(hex.decode('01551220' + digest.slice(7))).toLowerCase()
  );
}
export async function sha256(text: string) {
  return (
    'sha256:' +
    hex.encode(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
      ),
    )
  );
}
export async function commitment(input: unknown) {
  return sha256(canonicalJson(input));
}

export function buildPublicContent(plan: Plan, m: EffectMaterial) {
  const { entityDid: id, validFrom, logo, coverImage, location } = m;
  const { name, orgName, description } = plan.profile;
  const image = (url: string) => ({
    type: 'schema:ImageObject',
    id: url,
    contentUrl: url,
  });
  const credentials = 'https://www.w3.org/ns/credentials/v2';
  const context = 'https://w3id.org/ixo/context/v1';
  const issuer = { id: plan.ownerDid };
  const profile = {
    '@context': {
      ixo: 'https://w3id.org/ixo/ns/protocol/',
      '@id': '@type',
      type: '@type',
      '@protected': false,
    },
    id: 'ixo:entity#profile',
    type: 'profile',
    orgName,
    name,
    image: coverImage,
    logo,
    brand: orgName,
    location,
    description,
  };
  const domainCard = {
    '@context': [
      credentials,
      context,
      {
        schema: 'https://schema.org/',
        ixo: 'https://w3id.org/ixo/vocab/v1',
        prov: 'http://www.w3.org/ns/prov#',
        proj: 'https://linked.data.gov.au/def/project#',
        xsd: 'http://www.w3.org/2001/XMLSchema#',
        id: '@id',
        type: '@type',
        'ixo:vector': { '@container': '@list', '@type': 'xsd:double' },
        '@protected': true,
      },
    ],
    id: id + '#dmn',
    type: ['VerifiableCredential', 'ixo:DomainCard'],
    issuer,
    validFrom,
    credentialSchema: {
      id: 'https://github.com/ixoworld/domainCards/schemas/ixo-domain-card-1.json',
      type: 'JsonSchema',
    },
    credentialSubject: {
      id,
      type: ['ixo:oracle'],
      additionalType: ['schema:Organization'],
      name,
      ...(orgName === name ? {} : { alternateName: [orgName] }),
      description,
      logo: image(logo),
      image: [image(coverImage)],
      address: { type: 'schema:PostalAddress', addressLocality: location },
      makesOffer: plan.services.map((s) => ({
        type: 'schema:Offer',
        identifier: s.id,
        itemOffered: {
          type: 'schema:Service',
          name: s.name,
          description: s.description,
          serviceOutput: s.deliverables,
        },
        priceSpecification: {
          type: 'schema:PriceSpecification',
          price: s.price.amount,
          priceCurrency: s.price.currency,
        },
        'ixo:acceptanceCriteria': s.doneMeans,
      })),
    },
  };
  const agentCard = {
    '@context': [credentials, 'https://w3id.org/ixo/ns/agent-card/v1'],
    id: id + '#acard',
    type: ['VerifiableCredential', 'ixo:AgentCard'],
    issuer,
    validFrom,
    credentialSubject: {
      id,
      name,
      description,
      version: '1.0.0',
      services: plan.services.map((s) => ({
        ...s,
        price: { amount: s.price.amount, currency: s.price.currency },
      })),
    },
  };
  // This describes requested permissions only. No grant is created.
  const authz = {
    '@context': [
      'https://schema.org',
      { ixo: context, oracle: { '@id': id, '@type': '@id' } },
    ],
    '@type': 'Service',
    '@id': 'oracle:OracleAuthorization',
    name: 'OracleAuthorization',
    description: 'OracleAuthorization',
    serviceType: 'OracleClaimAuthorizationService',
    requiredPermissions: ['/ixo.claims.v1beta1.MsgCreateClaimAuthorization'],
    granteeAddress: plan.oracleDid.slice(8),
    granterAddress: '',
    oracleName: name,
  };
  return { profile, domainCard, agentCard, authz };
}

export async function publicResource(
  m: EffectMaterial,
  key: keyof EffectMaterial['media'],
  content: unknown,
) {
  // Preserve compact JSON bytes. Sorting here would change Matrix content proofs.
  const body = JSON.stringify(content);
  const proof = digestCid(await sha256(body));
  const serviceEndpoint =
    homeserver + '/_matrix/media/v3/download/testmx.ixo.earth/' + m.media[key];
  // Keep the historical AuthZ label for byte compatibility with the pilot.
  const [fragment, type, description] = {
    profile: ['pro', 'Settings', 'Profile'],
    domainCard: ['dmn', 'domainCard', 'Domain Card'],
    agentCard: ['acard', 'agentCard', 'Agent Card'],
    authz: ['orz', 'oracleAuthZConfig', 'Orale AuthZ Config'],
  }[key];
  const linkedResource = {
    id: '{id}#' + fragment,
    type,
    description,
    proof,
    serviceEndpoint,
    right: '',
    mediaType: 'application/json',
    encrypted: 'false',
  };
  return {
    upload: { body, proof, serviceEndpoint, public: true },
    linkedResource,
  };
}

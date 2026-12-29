/**
 * @fileoverview `@ixo/ucan/lite`: mint delegations and invocations without
 * ucanto.
 *
 * For code that only CREATES UCANs and must stay small (a browser bundle on
 * a slow connection). It writes exactly the bytes `@ixo/ucan/client` writes
 * for the same input (same UCAN 0.9.1 DAG-CBOR block, same CID, same CAR
 * archive), so every validator that accepts the client's tokens accepts
 * these. `lite.test.ts` holds that proof.
 *
 * Differences from `@ixo/ucan/client`, all deliberate:
 * - Ed25519 only (the client's helpers are Ed25519 only too).
 * - `createInvocation` returns the signed invocation itself, not ucanto's
 *   unsigned `IssuedInvocation`; `archive()` returns the bytes, not a Result.
 * - Capability caveats (`nb`) and facts must be plain data: objects, arrays,
 *   strings, numbers, booleans, null and `Uint8Array`. Anything else throws.
 * - Nothing here validates a UCAN. Services use `createUCANValidator`.
 * - No Node `Buffer`: the serialize and parse helpers work in a browser.
 */

import type { SupportedDID } from '../types.js';
import {
  type Block,
  type Data,
  type Decoded,
  type LinkLike,
  DAG_CBOR,
  Link,
  block,
  concat,
  decodeCar,
  decodeCbor,
  encodeCar,
  encodeCbor,
  fromBase58,
  fromBase64,
  jwtSegment,
  toBase58,
  toBase64,
  toLink,
  utf8,
  varint,
} from './codec.js';
import type { LiteSigner } from './ed25519.js';

export {
  generateKeypair,
  parseSigner,
  signerFromMnemonic,
  type Ed25519Signer,
  type LiteSigner,
} from './ed25519.js';
export { Link, type Block, type Data } from './codec.js';
export type { SupportedDID };

/** A capability: an ability on a resource, with optional caveats. */
export interface Capability {
  can: string;
  with: string;
  nb?: { readonly [key: string]: Data };
}

/** A fact: any plain object (UCAN spec §3.2.4). */
export type Fact = { readonly [key: string]: Data };

/**
 * A proof handed to `createDelegation` / `createInvocation`: a delegation of
 * this entry point, or a ucanto `Delegation` (as `@ixo/ucan/client` returns).
 */
export interface ProofLike {
  cid: LinkLike;
  export(): Iterable<{ cid: LinkLike; bytes: Uint8Array }>;
}

const VERSION = '0.9.1';
// base64url of the DAG-JSON of {"alg":"EdDSA","typ":"JWT","ucv":"0.9.1"}
const JWT_HEADER = jwtSegment({ alg: 'EdDSA', typ: 'JWT', ucv: VERSION });
// varint of 0xd0ed, the EdDSA signature multicodec
const EDDSA = Uint8Array.of(0xed, 0xa1, 0x03);

/**
 * The bytes a UCAN carries for a `did:key` of an Ed25519 key: `0xed 0x01`
 * (the ed25519-pub multicodec) and the 32-byte public key.
 */
function didKeyBytes(did: string): Uint8Array {
  const text = did.slice('did:key:'.length);
  const bytes = text.startsWith('z') ? fromBase58(text.slice(1)) : null;
  if (bytes?.length !== 34 || bytes[0] !== 0xed || bytes[1] !== 0x01) {
    throw new RangeError(
      `Unsupported did:key "${did}": @ixo/ucan/lite supports Ed25519 keys only`,
    );
  }
  return bytes;
}

/**
 * The bytes a UCAN carries for a principal: the multicodec key of a
 * `did:key`, or `0x0d1d` + the text after `did:` for any other method.
 */
function principalBytes(did: string): Uint8Array {
  if (typeof did !== 'string' || !did.startsWith('did:')) {
    throw new RangeError(
      `Invalid DID "${String(did)}", must start with 'did:'`,
    );
  }
  return did.startsWith('did:key:')
    ? didKeyBytes(did)
    : concat([Uint8Array.of(0x9d, 0x1a), utf8(did.slice(4))]);
}

type Model = { [key: string]: Decoded };

function isModel(value: Decoded): value is Model {
  return (
    value !== null &&
    typeof value === 'object' &&
    !(value instanceof Uint8Array) &&
    !(value instanceof Link) &&
    !Array.isArray(value)
  );
}

/** The decoded DAG-CBOR UCAN of a block. */
function modelOf({ cid, bytes }: Block): Model {
  if (cid.code !== DAG_CBOR) {
    throw new Error(
      `UCAN ${cid.toString()} is not DAG-CBOR encoded (a JWT UCAN?); @ixo/ucan/lite cannot read it, use @ixo/ucan/client`,
    );
  }
  const model = decodeCbor(bytes);
  if (!isModel(model)) throw new Error(`Block ${cid.toString()} is not a UCAN`);
  return model;
}

const linksOf = (model: Model): Link[] =>
  Array.isArray(model.prf)
    ? model.prf.filter((proof): proof is Link => proof instanceof Link)
    : [];

/** The DID a UCAN's principal bytes stand for. */
function didOf(bytes: Decoded | undefined): string {
  if (!(bytes instanceof Uint8Array)) throw new Error('UCAN has no principal');
  return bytes[0] === 0x9d && bytes[1] === 0x1a
    ? `did:${new TextDecoder().decode(bytes.subarray(2))}`
    : `did:key:z${toBase58(bytes)}`;
}

/** Every link inside a value, in ucanto's order (see `attachedLinks`). */
function collectLinks(value: Decoded, deep: boolean, into: Set<string>): void {
  if (
    value === null ||
    typeof value !== 'object' ||
    value instanceof Uint8Array
  ) {
    return;
  }
  for (const item of Array.isArray(value) ? value : Object.values(value)) {
    if (item instanceof Link) into.add(item.toString());
    else if (deep) collectLinks(item, deep, into);
  }
}

/**
 * A signed UCAN (a delegation or an invocation) with the blocks of its
 * proofs. The counterpart of ucanto's `Delegation`, read-only.
 */
export class LiteDelegation implements ProofLike {
  readonly root: Block;
  readonly #blocks: ReadonlyMap<string, Block>;
  #model: Model | undefined;

  constructor(root: Block, blocks: ReadonlyMap<string, Block>) {
    this.root = root;
    this.#blocks = blocks;
  }

  get #data(): Model {
    return (this.#model ??= modelOf(this.root));
  }

  /** The UCAN's CID; `cid.toString()` is the id a revocation targets. */
  get cid(): Link {
    return this.root.cid;
  }

  /** The DAG-CBOR bytes of the UCAN itself. */
  get bytes(): Uint8Array {
    return this.root.bytes;
  }

  get issuer(): string {
    return didOf(this.#data.iss);
  }

  get audience(): string {
    return didOf(this.#data.aud);
  }

  /** Unix seconds, or `Infinity` when it never expires. */
  get expiration(): number {
    const { exp } = this.#data;
    return typeof exp === 'number' ? exp : Infinity;
  }

  get notBefore(): number | undefined {
    const { nbf } = this.#data;
    return typeof nbf === 'number' ? nbf : undefined;
  }

  get capabilities(): Decoded[] {
    const { att } = this.#data;
    return Array.isArray(att) ? att : [];
  }

  get facts(): Decoded[] {
    const { fct } = this.#data;
    return Array.isArray(fct) ? fct : [];
  }

  /** The CIDs of the proofs this UCAN names. */
  get proofs(): Link[] {
    return linksOf(this.#data);
  }

  /**
   * The blocks of this UCAN: its proofs first (each after its own proofs),
   * then blocks its capabilities or facts link to, then the UCAN itself.
   * The same blocks in the same order as ucanto's `Delegation.export()`.
   */
  *export(): IterableIterator<Block> {
    for (const link of this.proofs) yield* this.#chain(link, 0);
    const attached = new Set<string>();
    for (const capability of this.capabilities) {
      collectLinks(capability, true, attached);
    }
    for (const fact of this.facts) {
      if (fact instanceof Link) attached.add(fact.toString());
      else collectLinks(fact, false, attached);
    }
    for (const link of attached) {
      const found = this.#blocks.get(link);
      if (found) yield found;
    }
    yield this.root;
  }

  *#chain(link: Link, depth: number): IterableIterator<Block> {
    if (depth > 64) throw new Error('Proof chain is too deep (or circular)');
    const found = this.#blocks.get(link.toString());
    if (!found) return;
    for (const proof of linksOf(modelOf(found))) {
      yield* this.#chain(proof, depth + 1);
    }
    yield found;
  }

  /**
   * The CAR archive of this UCAN and its proofs: the bytes ucanto's
   * `delegation.archive()` gives, and what `parseDelegation` and the
   * validator read.
   */
  async archive(): Promise<Uint8Array> {
    const blocks = new Map<string, Block>();
    for (const item of this.export()) {
      const key = item.cid.toString();
      if (!blocks.has(key)) blocks.set(key, item);
    }
    const version = this.#data.v;
    const variant = await block(
      encodeCbor({
        [`ucan@${typeof version === 'string' ? version : VERSION}`]: this.cid,
      }),
    );
    blocks.set(variant.cid.toString(), variant);
    return encodeCar([variant.cid], [...blocks.values()]);
  }
}

function readInt(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new TypeError(
      `Expected ${name} to be integer, instead got ${JSON.stringify(value)}`,
    );
  }
  return value;
}

function isUrl(text: string): boolean {
  try {
    return Boolean(new URL(text));
  } catch {
    return false;
  }
}

/** A capability as ucanto normalises it: the ability in lower case. */
function readCapability(
  capability: Capability,
  at: number,
): { [key: string]: Data } {
  if (capability === null || typeof capability !== 'object') {
    throw new TypeError(`att[${at}] must be of type object`);
  }
  const { can, with: resource } = capability;
  if (typeof can !== 'string') {
    throw new TypeError(
      `Capability has invalid 'can: ${JSON.stringify(can)}', value must be a string`,
    );
  }
  if (can !== '*' && !can.slice(1, -1).includes('/')) {
    throw new TypeError(
      `Capability has invalid 'can: "${can}"', value must have at least one path segment`,
    );
  }
  if (typeof resource !== 'string' || !isUrl(resource)) {
    throw new TypeError(
      `Capability has invalid 'with: ${JSON.stringify(resource)}', value must be a valid URI string`,
    );
  }
  return {
    ...capability,
    // `toLocaleLowerCase`, not `toLowerCase`: what @ipld/dag-ucan calls.
    can: can === '*' ? can : can.toLocaleLowerCase(),
    with: resource,
  };
}

async function issue(options: {
  issuer: LiteSigner;
  audience: string;
  capabilities: readonly Capability[];
  expiration?: number;
  notBefore?: number;
  proofs?: readonly ProofLike[];
  facts?: readonly Fact[];
}): Promise<LiteDelegation> {
  const issuer = options.issuer.did();
  const iss = principalBytes(issuer);
  const aud = principalBytes(options.audience);

  if (!Array.isArray(options.capabilities)) {
    throw new TypeError('att must be an array');
  }
  const att = options.capabilities.map(readCapability);
  const expiration = options.expiration ?? Infinity;
  const exp = expiration === Infinity ? null : readInt(expiration, 'exp');
  const nbf =
    options.notBefore === undefined
      ? undefined
      : readInt(options.notBefore, 'nbf');
  const fct = (options.facts ?? []).map((fact, at) => {
    if (fact === null || typeof fact !== 'object') {
      throw new TypeError(`fct[${at}] must be of type object`);
    }
    return fact;
  });

  const blocks = new Map<string, Block>();
  const prf: Link[] = [];
  for (const proof of options.proofs ?? []) {
    prf.push(toLink(proof.cid));
    for (const { cid, bytes } of proof.export()) {
      const link = toLink(cid);
      blocks.set(link.toString(), { cid: link, bytes });
    }
  }

  // Optional fields are left out unless set, exactly as @ipld/dag-ucan does.
  const optional = {
    ...(fct.length > 0 && { fct }),
    ...(nbf && { nbf }),
  };

  // The signature covers the JWT form: header.payload, both base64url of
  // DAG-JSON, with DIDs and proof CIDs as text.
  const payload = jwtSegment({
    iss: issuer,
    aud: options.audience,
    att,
    exp,
    prf: prf.map((link) => link.toString()),
    ...optional,
  });
  const raw = await options.issuer.sign(utf8(`${JWT_HEADER}.${payload}`));
  if (!(raw instanceof Uint8Array) || raw.length !== 64) {
    throw new Error('The signer must return a 64-byte Ed25519 signature');
  }

  const root = await block(
    encodeCbor({
      ...optional,
      iss,
      aud,
      att,
      prf,
      exp,
      v: VERSION,
      s: concat([EDDSA, varint(raw.length), raw]),
    }),
  );
  return new LiteDelegation(root, blocks);
}

/**
 * Create a delegation (grant capabilities to someone). Same options and
 * same bytes as `createDelegation` of `@ixo/ucan/client`.
 */
export function createDelegation(options: {
  /** The issuer's signer (private key) */
  issuer: LiteSigner;
  /** The audience's DID (who receives the capability) - any DID method */
  audience: string;
  /** The capabilities being delegated */
  capabilities: readonly Capability[];
  /** Expiration timestamp (Unix seconds). Defaults to Infinity (never expires). */
  expiration?: number;
  /** Not before timestamp (Unix seconds) */
  notBefore?: number;
  /** Parent delegations (proof chain) */
  proofs?: readonly ProofLike[];
  /** Verifiable facts and proofs of knowledge (UCAN spec §3.2.4) */
  facts?: readonly Fact[];
}): Promise<LiteDelegation> {
  return issue(options);
}

/**
 * Create an invocation (request to use a capability), signed and ready to
 * serialize. Same bytes as `createInvocation` of `@ixo/ucan/client` after
 * its `buildIPLDView()`.
 */
export function createInvocation(options: {
  /** The invoker's signer (private key) */
  issuer: LiteSigner;
  /** The service's DID (audience) - any DID method */
  audience: string;
  /** The capability being invoked */
  capability: Capability;
  /** Delegation proofs */
  proofs?: readonly ProofLike[];
  /** Expiration timestamp (Unix seconds). Defaults to Infinity (never expires). */
  expiration?: number;
  /** Verifiable facts and proofs of knowledge (UCAN spec §3.2.4) */
  facts?: readonly Fact[];
}): Promise<LiteDelegation> {
  return issue({
    issuer: options.issuer,
    audience: options.audience,
    capabilities: [options.capability],
    proofs: options.proofs,
    expiration: options.expiration,
    facts: options.facts,
  });
}

/**
 * Serialize a delegation to base64 CAR (for storage or transport): the
 * string `serializeDelegation` of `@ixo/ucan/client` gives.
 */
export async function serializeDelegation(
  delegation: LiteDelegation,
): Promise<string> {
  return toBase64(await delegation.archive());
}

/**
 * Serialize an invocation to base64 CAR (for a request body or a bearer):
 * the string `serializeInvocation` of `@ixo/ucan/client` gives.
 */
export const serializeInvocation: (
  invocation: LiteDelegation,
) => Promise<string> = serializeDelegation;

/**
 * Read a delegation (or invocation) back from its CAR archive, as base64 or
 * as bytes. It reads; it does not validate.
 */
export function parseDelegation(
  serialized: string | Uint8Array,
): LiteDelegation {
  try {
    const { roots, blocks } = decodeCar(
      typeof serialized === 'string' ? fromBase64(serialized) : serialized,
    );
    const byLink = new Map(blocks.map((item) => [item.cid.toString(), item]));
    const variant = roots[0] && byLink.get(roots[0].toString());
    if (!variant) throw new Error('CAR archive does not contain a root block');
    const model = decodeCbor(variant.bytes);
    const link = isModel(model) ? model[`ucan@${VERSION}`] : undefined;
    if (!(link instanceof Link)) {
      throw new Error(`Expected an archive of a ucan@${VERSION}`);
    }
    const root = byLink.get(link.toString());
    if (!root) throw new Error(`Block for the ${link.toString()} is not found`);
    modelOf(root);
    return new LiteDelegation(root, byLink);
  } catch (cause) {
    throw new Error(
      `Failed to parse delegation: ${cause instanceof Error ? cause.message : 'unknown error'}`,
      { cause },
    );
  }
}

/**
 * The canonical CID string of a delegation (the id a revocation targets),
 * from a delegation or from its base64 CAR.
 */
export function getDelegationCid(delegation: LiteDelegation | string): string {
  return (
    typeof delegation === 'string' ? parseDelegation(delegation) : delegation
  ).cid.toString();
}

/**
 * @fileoverview Ed25519 signers for `@ixo/ucan/lite`.
 *
 * Keys are read and written in the same text form as `@ixo/ucan/client`
 * (ucanto's `ed25519.format`): `M` + base64pad of
 * `0x80 0x26 | secret (32) | 0xed 0x01 | public key (32)`. A key made by
 * either entry point is read by the other.
 *
 * Signing uses `@noble/ed25519`, the library @ucanto/principal signs with,
 * so no second Ed25519 implementation is installed or bundled.
 */

import { getPublicKey, sign } from '@noble/ed25519';
import type { SupportedDID } from '../types.js';
import { concat, fromBase64, toBase58, toBase64, utf8 } from './codec.js';

/**
 * What `createDelegation` / `createInvocation` need from an issuer. Any
 * object of this shape works (for example one that signs with WebCrypto or
 * a hardware key), as long as the key is Ed25519.
 */
export interface LiteSigner {
  /** The issuer DID written into the UCAN (`did:key:…`, `did:ixo:…`, …). */
  did(): string;
  /** The raw 64-byte Ed25519 signature of `payload`. */
  sign(payload: Uint8Array): Promise<Uint8Array>;
}

/** A signer that holds its Ed25519 key. */
export interface Ed25519Signer extends LiteSigner {
  /** The `did:key` of the public key, whatever `did()` says. */
  toDIDKey(): `did:key:${string}`;
  /** The same key under another DID (for example the account's `did:ixo`). */
  withDID(did: SupportedDID): Ed25519Signer;
}

const SECRET_TAG = [0x80, 0x26]; // varint of 0x1300, ed25519-priv
const PUBLIC_TAG = [0xed, 0x01]; // varint of 0xed, ed25519-pub
const KEY_SIZE = 32;
const SIZE = 2 + KEY_SIZE + 2 + KEY_SIZE;

function signerOf(key: Uint8Array, did?: string): Ed25519Signer {
  const didKey: `did:key:${string}` = `did:key:z${toBase58(key.subarray(2 + KEY_SIZE))}`;
  const secret = key.subarray(2, 2 + KEY_SIZE);
  return {
    did: () => did ?? didKey,
    toDIDKey: () => didKey,
    withDID: (other) => signerOf(key, other),
    sign: (payload) => sign(payload, secret),
  };
}

const formatKey = (key: Uint8Array): string => `M${toBase64(key)}`;

async function keyOf(secret: Uint8Array): Promise<Uint8Array> {
  return concat([
    Uint8Array.from(SECRET_TAG),
    secret,
    Uint8Array.from(PUBLIC_TAG),
    await getPublicKey(secret),
  ]);
}

async function keypair(
  secret: Uint8Array,
  did?: SupportedDID,
): Promise<{ signer: Ed25519Signer; did: string; privateKey: string }> {
  const key = await keyOf(secret);
  const signer = signerOf(key, did);
  return { signer, did: signer.did(), privateKey: formatKey(key) };
}

/**
 * Generate a new Ed25519 keypair (same result shape as the full client).
 */
export function generateKeypair(): Promise<{
  signer: Ed25519Signer;
  did: string;
  privateKey: string;
}> {
  return keypair(crypto.getRandomValues(new Uint8Array(KEY_SIZE)));
}

/**
 * Parse a private key (as `generateKeypair` / `signerFromMnemonic` of this
 * entry point or of `@ixo/ucan/client` return it) into a signer.
 *
 * @param privateKey - The private key (multibase base64pad, `M…`)
 * @param did - Optional DID to sign as, in place of the key's `did:key`
 */
export function parseSigner(
  privateKey: string,
  did?: SupportedDID,
): Ed25519Signer {
  const key =
    typeof privateKey === 'string' && privateKey.startsWith('M')
      ? fromBase64(privateKey.slice(1))
      : null;
  if (
    key?.length !== SIZE ||
    key[0] !== SECRET_TAG[0] ||
    key[1] !== SECRET_TAG[1] ||
    key[2 + KEY_SIZE] !== PUBLIC_TAG[0] ||
    key[3 + KEY_SIZE] !== PUBLIC_TAG[1]
  ) {
    throw new Error('Invalid Ed25519 private key');
  }
  return signerOf(key, did);
}

/**
 * Create a signer from a BIP39 mnemonic, with the derivation of IXO
 * verification methods: SHA-256 of the trimmed phrase is the Ed25519 seed.
 * Byte-identical to `signerFromMnemonic` of `@ixo/ucan/client`.
 */
export async function signerFromMnemonic(
  mnemonic: string,
  did?: SupportedDID,
): Promise<{ signer: Ed25519Signer; did: string; privateKey: string }> {
  const digest = await crypto.subtle.digest('SHA-256', utf8(mnemonic.trim()));
  return keypair(new Uint8Array(digest), did);
}

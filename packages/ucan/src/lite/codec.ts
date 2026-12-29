/**
 * @fileoverview The codecs of `@ixo/ucan/lite`: just enough DAG-CBOR,
 * DAG-JSON, CID, multibase and CAR to WRITE a UCAN 0.9.1 exactly as ucanto
 * does, and to READ back a CAR archive of UCANs.
 *
 * Why this exists: the full client (`@ixo/ucan/client`) writes these bytes
 * with @ucanto/core, @ipld/dag-ucan, @ipld/dag-cbor, @ipld/dag-json,
 * @ipld/car, cborg and multiformats, which is about 30 KB gzip in a browser
 * bundle. A page that only mints a delegation and an invocation needs a few
 * hundred lines of that. Every function here is checked byte for byte
 * against the ucanto path in `lite.test.ts`.
 *
 * What it does NOT do: it never validates a UCAN (signatures, time bounds,
 * canonical encoding). Reading is for a client's own stored grants; services
 * validate with `@ixo/ucan` (`createUCANValidator`).
 *
 * No Node built-ins: `TextEncoder`, `btoa`/`atob` and WebCrypto only.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export const utf8 = (text: string): Uint8Array => encoder.encode(text);

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  let size = 0;
  for (const part of parts) size += part.length;
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// =============================================================================
// Varint (unsigned LEB128, as multiformats and CAR use)
// =============================================================================

export function varint(value: number): Uint8Array {
  const out: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    out.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  out.push(rest);
  return Uint8Array.from(out);
}

/** Reads one varint at `at`; returns the value and the offset after it. */
export function readVarint(bytes: Uint8Array, at: number): [number, number] {
  let value = 0;
  let scale = 1;
  let pos = at;
  for (;;) {
    const byte = bytes[pos++];
    if (byte === undefined) throw new Error('Unexpected end of data in varint');
    value += (byte & 0x7f) * scale;
    if (byte < 0x80) break;
    scale *= 0x80;
    if (scale > Number.MAX_SAFE_INTEGER) throw new Error('Varint is too long');
  }
  return [value, pos];
}

// =============================================================================
// Multibase encodings
// =============================================================================

/** Standard base64 with padding. */
export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

/** Reads standard or URL-safe base64, with or without padding. */
export function fromBase64(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

const unpadded = (bytes: Uint8Array): string =>
  toBase64(bytes).replace(/=+$/, '');

const toBase64Url = (bytes: Uint8Array): string =>
  unpadded(bytes).replace(/\+/g, '-').replace(/\//g, '_');

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

/** RFC 4648 base32, lower case, no padding (the body of a `b…` CID). */
function toBase32(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let buffer = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(buffer >> bits) & 31];
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32[(buffer << (5 - bits)) & 31];
  return out;
}

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** base58btc without the multibase `z` prefix. */
export function toBase58(bytes: Uint8Array): string {
  const digits: number[] = [];
  for (const byte of bytes) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) {
      carry += (digits[i] ?? 0) * 256;
      digits[i] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let out = '';
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out += '1';
  for (let i = digits.length - 1; i >= 0; i--) {
    out += BASE58[digits[i] ?? 0];
  }
  return out;
}

/** base58btc without the multibase `z` prefix. */
export function fromBase58(text: string): Uint8Array {
  const out: number[] = [];
  for (const char of text) {
    let carry = BASE58.indexOf(char);
    if (carry < 0) throw new Error(`Invalid base58 character "${char}"`);
    for (let i = 0; i < out.length; i++) {
      carry += (out[i] ?? 0) * 58;
      out[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      out.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (let i = 0; i < text.length && text[i] === '1'; i++) out.push(0);
  return Uint8Array.from(out.reverse());
}

// =============================================================================
// Links (CIDv1, sha2-256)
// =============================================================================

/** The DAG-CBOR multicodec: the codec of every block this module writes. */
export const DAG_CBOR = 0x71;

/**
 * A CIDv1. Holds the binary CID; `toString()` is the canonical base32 form
 * (`bafy…`), the same string ucanto's `cid.toString()` gives.
 */
export class Link {
  readonly bytes: Uint8Array;
  #text: string | undefined;

  constructor(bytes: Uint8Array) {
    if (bytes[0] !== 1) {
      throw new Error('Only CIDv1 links are supported by @ixo/ucan/lite');
    }
    this.bytes = bytes;
  }

  /** The multicodec of the block this link points at. */
  get code(): number {
    return readVarint(this.bytes, 1)[0];
  }

  toString(): string {
    return (this.#text ??= `b${toBase32(this.bytes)}`);
  }

  toJSON(): { '/': string } {
    return { '/': this.toString() };
  }
}

/** A block: its link and its bytes. */
export interface Block {
  cid: Link;
  bytes: Uint8Array;
}

/** Anything that carries a binary CID (a `Link`, or a multiformats `CID`). */
export interface LinkLike {
  bytes: Uint8Array;
}

export const toLink = (link: LinkLike): Link =>
  link instanceof Link ? link : new Link(link.bytes);

/** The DAG-CBOR block of `bytes`: CIDv1, dag-cbor, sha2-256. */
export async function block(bytes: Uint8Array): Promise<Block> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  // version 1, dag-cbor, sha2-256 (0x12), 32 bytes
  return {
    cid: new Link(concat([Uint8Array.of(1, DAG_CBOR, 0x12, 0x20), digest])),
    bytes,
  };
}

// =============================================================================
// DAG-CBOR and DAG-JSON encoding
// =============================================================================

/**
 * The values this module encodes: the IPLD data model without big integers.
 * `undefined`, `NaN`, the infinities, `bigint`, `Map`, `Date`, typed arrays
 * other than `Uint8Array` and class instances are refused with an error
 * (ucanto encodes some of them; use `@ixo/ucan/client` for those).
 */
export type Data =
  | null
  | boolean
  | number
  | string
  | Uint8Array
  | Link
  | readonly Data[]
  | { readonly [key: string]: Data };

const MAX_DEPTH = 128;

/** One handler per kind of value; `visit` picks the one that applies. */
interface Visitor<T> {
  null(): T;
  boolean(value: boolean): T;
  /** A safe integer (as cborg: every other number is a float). */
  int(value: number): T;
  float(value: number): T;
  string(value: string): T;
  bytes(value: Uint8Array): T;
  link(value: Link): T;
  array(items: readonly unknown[], depth: number): T;
  map(map: Readonly<Record<string, unknown>>, depth: number): T;
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function visit<T>(value: unknown, depth: number, to: Visitor<T>): T {
  if (depth > MAX_DEPTH) {
    throw new Error('Value is nested too deeply (or is circular)');
  }
  if (value === null) return to.null();
  if (typeof value === 'boolean') return to.boolean(value);
  if (typeof value === 'string') return to.string(value);
  if (typeof value === 'number') {
    if (Number.isNaN(value) || value === Infinity || value === -Infinity) {
      throw new Error(
        '`NaN` and `Infinity` are not supported by the IPLD Data Model and cannot be encoded',
      );
    }
    // `-0` is a safe integer; it is written as 0, as cborg does.
    if (Number.isSafeInteger(value)) return to.int(value === 0 ? 0 : value);
    return to.float(value);
  }
  if (value === undefined) {
    throw new Error(
      '`undefined` is not supported by the IPLD Data Model and cannot be encoded',
    );
  }
  if (typeof value === 'object') {
    if (value instanceof Uint8Array) return to.bytes(value);
    if (value instanceof Link) return to.link(value);
    if (Array.isArray(value)) return to.array(value, depth + 1);
    if (isPlainObject(value)) return to.map(value, depth + 1);
  }
  throw new Error(
    `@ixo/ucan/lite cannot encode a value of type ${
      typeof value === 'object'
        ? Object.prototype.toString.call(value).slice(8, -1)
        : typeof value
    }; use plain objects, arrays, strings, numbers, booleans, null and Uint8Array (or @ixo/ucan/client)`,
  );
}

/** A CBOR head: the major type and its argument, in the shortest form. */
function head(out: number[], major: number, value: number): void {
  const type = major << 5;
  if (value < 24) {
    out.push(type | value);
  } else if (value < 0x100) {
    out.push(type | 24, value);
  } else if (value < 0x10000) {
    out.push(type | 25, value >>> 8, value & 0xff);
  } else if (value < 0x100000000) {
    out.push(
      type | 26,
      value >>> 24,
      (value >>> 16) & 0xff,
      (value >>> 8) & 0xff,
      value & 0xff,
    );
  } else {
    const high = Math.floor(value / 0x100000000);
    const low = value >>> 0;
    out.push(
      type | 27,
      high >>> 24,
      (high >>> 16) & 0xff,
      (high >>> 8) & 0xff,
      high & 0xff,
      low >>> 24,
      (low >>> 16) & 0xff,
      (low >>> 8) & 0xff,
      low & 0xff,
    );
  }
}

function push(out: number[], bytes: Uint8Array): void {
  for (const byte of bytes) out.push(byte);
}

/** Map keys in DAG-CBOR order: shorter UTF-8 first, then byte by byte. */
function compareKeys(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) return a.length - b.length;
  for (let i = 0; i < a.length; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function writeCbor(out: number[], value: unknown, depth: number): void {
  visit<void>(value, depth, {
    null: () => void out.push(0xf6),
    boolean: (flag) => void out.push(flag ? 0xf5 : 0xf4),
    int: (int) => (int >= 0 ? head(out, 0, int) : head(out, 1, -1 - int)),
    float: (float) => {
      // DAG-CBOR: always 64 bits.
      const view = new DataView(new ArrayBuffer(8));
      view.setFloat64(0, float);
      out.push(0xfb);
      push(out, new Uint8Array(view.buffer));
    },
    string: (text) => {
      const bytes = utf8(text);
      head(out, 3, bytes.length);
      push(out, bytes);
    },
    bytes: (bytes) => {
      head(out, 2, bytes.length);
      push(out, bytes);
    },
    link: ({ bytes }) => {
      // Tag 42, then the CID as bytes behind a 0x00 (the identity multibase).
      out.push(0xd8, 42);
      head(out, 2, bytes.length + 1);
      out.push(0);
      push(out, bytes);
    },
    array: (items, inner) => {
      head(out, 4, items.length);
      for (const item of items) writeCbor(out, item, inner);
    },
    map: (map, inner) => {
      const entries = Object.keys(map).map(
        (key) => [utf8(key), map[key]] as const,
      );
      entries.sort((a, b) => compareKeys(a[0], b[0]));
      head(out, 5, entries.length);
      for (const [key, item] of entries) {
        head(out, 3, key.length);
        push(out, key);
        writeCbor(out, item, inner);
      }
    },
  });
}

/** DAG-CBOR bytes of `value`, as `@ipld/dag-cbor` `encode` writes them. */
export function encodeCbor(value: Data): Uint8Array {
  const out: number[] = [];
  writeCbor(out, value, 0);
  return Uint8Array.from(out);
}

function writeJson(value: unknown, depth: number): string {
  return visit<string>(value, depth, {
    null: () => 'null',
    boolean: (flag) => (flag ? 'true' : 'false'),
    int: (int) => String(int),
    float: (float) => {
      // As cborg/json: a float always shows that it is one.
      const text = String(float);
      return /[.eE]/.test(text) ? text : `${text}.0`;
    },
    string: (text) => JSON.stringify(text),
    bytes: (bytes) => `{"/":{"bytes":"${unpadded(bytes)}"}}`,
    link: (link) => `{"/":"${link.toString()}"}`,
    array: (items, inner) =>
      `[${items.map((item) => writeJson(item, inner)).join(',')}]`,
    // DAG-JSON order: by UTF-16 code unit, which is what `sort()` does.
    map: (map, inner) =>
      `{${Object.keys(map)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${writeJson(map[key], inner)}`)
        .join(',')}}`,
  });
}

/** base64url of the DAG-JSON of `value`: one segment of the signed JWT form. */
export const jwtSegment = (value: Data): string =>
  toBase64Url(utf8(writeJson(value, 0)));

// =============================================================================
// DAG-CBOR decoding (for reading back stored UCANs; it does not validate)
// =============================================================================

/** What `decodeCbor` returns: `Data`, with `bigint` for integers past 2^53. */
export type Decoded =
  | null
  | boolean
  | number
  | bigint
  | string
  | Uint8Array
  | Link
  | Decoded[]
  | { [key: string]: Decoded };

export function decodeCbor(bytes: Uint8Array): Decoded {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;

  const take = (size: number): number => {
    if (at + size > bytes.length)
      throw new Error('Unexpected end of CBOR data');
    const start = at;
    at += size;
    return start;
  };

  const argument = (minor: number): number | bigint => {
    if (minor < 24) return minor;
    if (minor === 24) return view.getUint8(take(1));
    if (minor === 25) return view.getUint16(take(2));
    if (minor === 26) return view.getUint32(take(4));
    if (minor === 27) {
      const big = view.getBigUint64(take(8));
      return big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big;
    }
    throw new Error('Indefinite length CBOR items are not supported');
  };

  const length = (minor: number): number => {
    const size = argument(minor);
    if (typeof size !== 'number') throw new Error('CBOR item is too long');
    return size;
  };

  const read = (depth: number): Decoded => {
    if (depth > MAX_DEPTH) throw new Error('CBOR data is nested too deeply');
    const first = view.getUint8(take(1));
    const major = first >> 5;
    const minor = first & 31;
    switch (major) {
      case 0:
        return argument(minor);
      case 1: {
        const value = argument(minor);
        return typeof value === 'number' ? -1 - value : BigInt(-1) - value;
      }
      case 2: {
        const size = length(minor);
        const start = take(size);
        return bytes.subarray(start, start + size);
      }
      case 3: {
        const size = length(minor);
        const start = take(size);
        return decoder.decode(bytes.subarray(start, start + size));
      }
      case 4: {
        const size = length(minor);
        const items: Decoded[] = [];
        for (let i = 0; i < size; i++) items.push(read(depth + 1));
        return items;
      }
      case 5: {
        const size = length(minor);
        // No prototype: a key such as `__proto__` is just a key.
        const map: { [key: string]: Decoded } = Object.create(null);
        for (let i = 0; i < size; i++) {
          const key = read(depth + 1);
          if (typeof key !== 'string') {
            throw new Error('Only string map keys are supported');
          }
          map[key] = read(depth + 1);
        }
        return map;
      }
      case 6: {
        const cid = argument(minor) === 42 ? read(depth + 1) : null;
        if (!(cid instanceof Uint8Array) || cid[0] !== 0) {
          throw new Error('Only CID tags (42) are supported');
        }
        return new Link(cid.subarray(1));
      }
      default:
        if (minor === 20) return false;
        if (minor === 21) return true;
        if (minor === 22) return null;
        if (minor === 27) return view.getFloat64(take(8));
        throw new Error(`Unsupported CBOR value 0x${first.toString(16)}`);
    }
  };

  const value = read(0);
  if (at !== bytes.length) throw new Error('Unexpected data after CBOR value');
  return value;
}

// =============================================================================
// CAR (CARv1)
// =============================================================================

/** A CARv1 with `roots` in its header and `blocks` in the order given. */
export function encodeCar(
  roots: readonly Link[],
  blocks: readonly Block[],
): Uint8Array {
  const header = encodeCbor({ roots, version: 1 });
  const parts = [varint(header.length), header];
  for (const { cid, bytes } of blocks) {
    parts.push(varint(cid.bytes.length + bytes.length), cid.bytes, bytes);
  }
  return concat(parts);
}

/** The roots and blocks of a CARv1, in file order. */
export function decodeCar(bytes: Uint8Array): {
  roots: Link[];
  blocks: Block[];
} {
  const [headerSize, headerStart] = readVarint(bytes, 0);
  let at = headerStart + headerSize;
  if (headerSize === 0 || at > bytes.length)
    throw new Error('Invalid CAR header');
  const header = decodeCbor(bytes.subarray(headerStart, at));
  const roots: Link[] = [];
  if (
    header === null ||
    typeof header !== 'object' ||
    header instanceof Uint8Array ||
    header instanceof Link ||
    Array.isArray(header) ||
    header.version !== 1 ||
    !Array.isArray(header.roots)
  ) {
    throw new Error('Invalid CAR header (only CARv1 is supported)');
  }
  for (const root of header.roots) {
    if (!(root instanceof Link)) throw new Error('Invalid CAR header root');
    roots.push(root);
  }
  const blocks: Block[] = [];
  while (at < bytes.length) {
    const [size, start] = readVarint(bytes, at);
    const end = start + size;
    if (size === 0 || end > bytes.length) throw new Error('Invalid CAR block');
    if (bytes[start] !== 1) {
      throw new Error('Only CIDv1 blocks are supported by @ixo/ucan/lite');
    }
    // version, codec, hash function, digest size, digest
    let cidEnd = readVarint(bytes, start + 1)[1];
    cidEnd = readVarint(bytes, cidEnd)[1];
    const [digestSize, digestStart] = readVarint(bytes, cidEnd);
    cidEnd = digestStart + digestSize;
    if (cidEnd > end) throw new Error('Invalid CAR block');
    blocks.push({
      cid: new Link(bytes.subarray(start, cidEnd)),
      bytes: bytes.subarray(cidEnd, end),
    });
    at = end;
  }
  return { roots, blocks };
}

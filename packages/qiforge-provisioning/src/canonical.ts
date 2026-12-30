import { PlanSchema } from './contracts.js';

function invalid(): never {
  throw new TypeError('Expected portable JSON with safe integer numbers');
}

// The version 1 wire profile is narrower than JSON. Sort by ECMAScript UTF-16
// code units and preserve order for all arrays. Reject lossy encodings.
export function canonicalJson(input: unknown): string {
  function encode(value: unknown, depth: number): string {
    if (depth > 32) return invalid();
    if (typeof value === 'string') {
      if (/[\uD800-\uDFFF]/u.test(value)) return invalid();
      return JSON.stringify(value);
    }
    if (
      value === null ||
      typeof value === 'boolean' ||
      Number.isSafeInteger(value)
    )
      return JSON.stringify(value);
    if (typeof value !== 'object') return invalid();
    const array = Array.isArray(value);
    const proto = Object.getPrototypeOf(value);
    if (
      array
        ? proto !== Array.prototype
        : proto !== null && proto !== Object.prototype
    )
      return invalid();
    const keys = Object.keys(value);
    if (Reflect.ownKeys(value).length !== keys.length + (array ? 1 : 0))
      return invalid();
    const field = (key: string): string => {
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (!desc || !('value' in desc)) return invalid();
      return encode(desc.value, depth + 1);
    };
    if (array) {
      if (
        value.length !== keys.length ||
        keys.some((key, i) => key !== String(i))
      )
        return invalid();
      return '[' + keys.map(field).join(',') + ']';
    }
    return (
      '{' +
      keys
        .sort()
        .map((key) => encode(key, depth + 1) + ':' + field(key))
        .join(',') +
      '}'
    );
  }
  return encode(input, 0);
}

export async function planDigest(input: unknown): Promise<string> {
  const canonical = canonicalJson(input);
  // Parse a standalone snapshot. No accessor or prototype on caller-owned
  // data can affect validation independently of the bytes being hashed.
  if (!PlanSchema.safeParse(JSON.parse(canonical)).success)
    throw new TypeError('Invalid provisioning plan');
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonical),
  );
  return (
    'sha256:' +
    Array.from(new Uint8Array(bytes), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
  );
}

/** Decode the JSON payload for a CLI plan preview. No file or environment access. */
export async function previewCliPlan(json: string) {
  let input: unknown;
  try {
    input = JSON.parse(json);
  } catch {
    throw new TypeError('Invalid provisioning JSON');
  }
  return { planDigest: await planDigest(input) };
}

/** Decode arguments of the read-only oracle_plan MCP tool. */
export async function previewMcpPlan(args: unknown) {
  const snapshot = JSON.parse(canonicalJson(args));
  if (
    !snapshot ||
    typeof snapshot !== 'object' ||
    Object.keys(snapshot).length !== 1 ||
    !Object.hasOwn(snapshot, 'plan')
  ) {
    throw new TypeError('Expected only a plan argument');
  }
  return { planDigest: await planDigest(snapshot.plan) };
}

import { describe, expect, it } from 'vitest';
import {
  billingDelegationOf,
  billingUserFields,
  forwardedBillingDelegation,
  requestWithoutBillingDelegation,
} from './billing-delegation';

const DELEGATION = {
  raw: 'billing-car',
  issuer: 'did:ixo:alice',
  audience: 'did:ixo:oracle',
  expiration: 2_000_000_000,
  facts: [{ billTo: 'did:ixo:entity:0123456789abcdef0123456789abcdef' }],
};

describe('forwardedBillingDelegation', () => {
  it('is none without the header', () => {
    expect(forwardedBillingDelegation(null, 'did:ixo:alice')).toEqual({
      ok: true,
    });
  });

  it('carries the forwarded value as JSON, unknown fields dropped', () => {
    const result = forwardedBillingDelegation(
      JSON.stringify({ ...DELEGATION, extra: true }),
      'did:ixo:alice',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(JSON.parse(result.json!)).toEqual(DELEGATION);
  });

  it.each([
    ['not JSON', '{'],
    ['an array', '[]'],
    ['without facts', JSON.stringify({ ...DELEGATION, facts: undefined })],
    [
      'with a fact that is not an object',
      JSON.stringify({ ...DELEGATION, facts: ['x'] }),
    ],
    ['with an empty token', JSON.stringify({ ...DELEGATION, raw: '' })],
  ])('refuses a value %s', (_name, header) => {
    expect(forwardedBillingDelegation(header, 'did:ixo:alice')).toEqual({
      ok: false,
    });
  });

  it("refuses another person's delegation", () => {
    expect(
      forwardedBillingDelegation(JSON.stringify(DELEGATION), 'did:ixo:bob'),
    ).toEqual({ ok: false });
  });
});

describe('billingDelegationOf / billingUserFields', () => {
  it('reads a turn without one as undefined, and adds no user field', () => {
    expect(billingDelegationOf(undefined)).toBeUndefined();
    expect(billingUserFields(undefined)).toEqual({});
  });

  it('reads the stored value back as the plugin API shape', () => {
    const json = JSON.stringify(DELEGATION);
    expect(billingDelegationOf(json)).toEqual(DELEGATION);
    expect(billingUserFields(json)).toEqual({ billingDelegation: DELEGATION });
  });

  it('throws on a value that does not read, never treating the turn as personal', () => {
    expect(() => billingDelegationOf('{')).toThrow(/could not be read/);
  });
});

describe('facts with __proto__ keys', () => {
  const OTHER = 'did:ixo:entity:ffffffffffffffffffffffffffffffff';
  // JSON text: `__proto__` here is an own key of the parsed fact.
  const withTopLevelProto = `{"raw":"billing-car","issuer":"did:ixo:alice","audience":"did:ixo:oracle","expiration":2000000000,"facts":[{"__proto__":{"billTo":"${OTHER}"}}]}`;
  const withNestedProto = `{"raw":"billing-car","issuer":"did:ixo:alice","audience":"did:ixo:oracle","expiration":2000000000,"facts":[{"billTo":"${DELEGATION.facts[0]!.billTo}","meta":{"__proto__":{"billTo":"${OTHER}"},"n":1}}]}`;

  it('refuses a forwarded fact with a top-level __proto__ key (the schema would drop it): the facts must arrive exactly', () => {
    expect(
      forwardedBillingDelegation(withTopLevelProto, 'did:ixo:alice'),
    ).toEqual({ ok: false });
  });

  it('throws on a stored one, never running the turn with facts that changed', () => {
    expect(() => billingDelegationOf(withTopLevelProto)).toThrow(
      /could not be read/,
    );
  });

  it('carries a nested __proto__ key exactly, as an own key, and never as a prototype', () => {
    const result = forwardedBillingDelegation(withNestedProto, 'did:ixo:alice');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.json).toBe(withNestedProto);
    const read = billingDelegationOf(result.json)!;
    const fact = read.facts[0]!;
    expect(fact.billTo).toBe(DELEGATION.facts[0]!.billTo);
    expect(Object.getPrototypeOf(fact)).toBe(Object.prototype);
    const meta = fact.meta as Record<string, unknown>;
    expect(Object.keys(meta)).toEqual(['__proto__', 'n']);
    expect(Object.getPrototypeOf(meta)).toBe(Object.prototype);
    expect(Reflect.get(meta, 'billTo')).toBeUndefined();
    expect(JSON.stringify(read)).toBe(withNestedProto);
  });
});

describe('requestWithoutBillingDelegation', () => {
  it('takes the delegation out of the turn and keeps everything else', () => {
    const request = JSON.stringify({
      turn: {
        requestId: 'r',
        identity: { userDid: 'did:ixo:alice', ucanDelegation: 'personal' },
        billingDelegation: JSON.stringify(DELEGATION),
      },
      tools: [{ name: 't' }],
      stream: true,
    });
    expect(JSON.parse(requestWithoutBillingDelegation(request)!)).toEqual({
      turn: {
        requestId: 'r',
        identity: { userDid: 'did:ixo:alice', ucanDelegation: 'personal' },
      },
      tools: [{ name: 't' }],
      stream: true,
    });
  });

  it('is null for a request without one', () => {
    expect(
      requestWithoutBillingDelegation(JSON.stringify({ turn: { a: 1 } })),
    ).toBeNull();
    // The key named elsewhere (a message text) is not the turn's.
    expect(
      requestWithoutBillingDelegation(
        JSON.stringify({ turn: { message: '"billingDelegation"' } }),
      ),
    ).toBeNull();
  });
});

import { describe, it, expect } from 'vitest';
import { createRegistry } from '@ixo/impactxclient-sdk';
import { base32nopad, base64 } from '@scure/base';
import { createHash } from 'node:crypto';
import plan from '../fixtures/cold-chain.json' with { type: 'json' };
import material from '../fixtures/effects-material.json' with { type: 'json' };
import golden from '../fixtures/effects-golden.json' with { type: 'json' };
import {
  createEffectAdapters,
  prepareEffects,
  type EffectPorts,
} from '../src/effects.js';

describe('Pandora effect adapters', () => {
  it('encodes all six unsigned pilot owner messages and round-trips frozen protobuf bytes', async () => {
    const { messages } = await prepareEffects(plan, material);
    const registry = createRegistry();
    expect(messages).toHaveLength(6);
    expect(golden.messages).toHaveLength(messages.length);
    for (const [i, message] of messages.entries()) {
      const ref = golden.messages[i]!;
      const wire = {
        typeUrl: ref.typeUrl,
        value: base64.decode(ref.bytesBase64),
      };
      const actual = registry.encodeAsAny(message);
      expect(actual.typeUrl).toEqual(wire.typeUrl);
      expect(base64.encode(actual.value)).toBe(ref.bytesBase64);
      const value = registry.decode(wire);
      expect(value).toMatchObject(
        message.typeUrl.includes('MsgCreateEntity')
          ? { ...message.value, startDate: { nanos: 0 }, endDate: { nanos: 0 } }
          : message.value,
      );
      const encoded = registry.encodeAsAny({ typeUrl: wire.typeUrl, value });
      expect(base64.encode(encoded.value)).toBe(ref.bytesBase64);
    }
    expect(messages[1]?.value.linkedEntity).toEqual([
      {
        id: plan.oracleDid,
        type: 'agent',
        relationship: 'admin',
        service: 'matrix',
      },
    ]);
  });
  it('round-trips the public VC bytes, proves all media CIDs and retains the approved service', async () => {
    const { cards, effects, messages } = await prepareEffects(plan, material);
    expect(JSON.stringify(cards)).toBe(JSON.stringify(golden.cards));
    expect(cards.agentCard.credentialSubject.services).toEqual(plan.services);
    for (const [key, card] of [
      ['domain', cards.domainCard],
      ['agent', cards.agentCard],
    ] as const) {
      const body = effects.find((e) => e.id === 'upload-' + key + '-card')
        ?.payload.body;
      expect(body).toEqual(JSON.stringify(card));
    }
    for (const e of effects.filter((e) => e.id.startsWith('upload-'))) {
      const body = e.payload.body;
      if (typeof body !== 'string') throw Error('Missing upload');
      const digest = createHash('sha256').update(body).digest();
      const cid =
        'b' +
        base32nopad
          .encode(Uint8Array.from([1, 85, 18, 32, ...digest]))
          .toLowerCase();
      expect(e.payload.proof).toBe(cid);
      expect(JSON.stringify(messages)).toContain(cid);
    }
  });
  it('binds all resolved targets and protects snapshots across provider calls', async () => {
    const input = structuredClone(material);
    const bundle = await prepareEffects(plan, input);
    input.validFrom = '2027-01-01T00:00:00.000Z';
    const changed = await prepareEffects(plan, input);
    expect(bundle.planDigest).toBe(changed.planDigest);
    expect(bundle.effectsDigest).not.toBe(changed.effectsDigest);
    expect(
      bundle.effects.every(
        (e, i) => changed.effects[i]?.inputDigest !== e.inputDigest,
      ),
    ).toBe(true);
    expect(Object.isFrozen(bundle.messages[0]?.value)).toBe(true);
    expect(
      Object.isFrozen(
        bundle.cards.agentCard.credentialSubject.services[0]?.price,
      ),
    ).toBe(true);
    expect(() => createEffectAdapters({ ...bundle }, ports())).toThrow();
    for (const patch of [
      { entityDid: 'did:other' },
      { extra: 'unknown' },
      { publicKeyMultibase: 'zFake' },
      { logo: 'https://a.test/?token=private' },
      { domainFileId: '../file' },
      { validFrom: 'invalid' },
    ]) {
      await expect(
        prepareEffects(plan, { ...material, ...patch }),
      ).rejects.toThrow('Invalid provisioning inputs');
    }
  });
  it('uses the requested action ids and excludes absent domain or deployment authority', async () => {
    await expect(
      prepareEffects(
        { ...plan, actions: plan.actions.filter((a) => a.kind === 'fund') },
        material,
      ),
    ).rejects.toThrow();
    const partial = {
      ...plan,
      actions: plan.actions
        .filter((a) => a.kind === 'fund')
        .map((a) => ({ ...a, id: 'pilot-fund' })),
    };
    const withoutDomain = Object.fromEntries(
      Object.entries(partial).filter(([k]) => k !== 'domain'),
    );
    const targets = Object.fromEntries(
      Object.entries(material).filter(([k]) => k !== 'domainFileId'),
    );
    await expect(prepareEffects(withoutDomain, material)).rejects.toThrow(
      'Domain binding mismatch',
    );
    const only = await prepareEffects(withoutDomain, targets);
    expect(only.effects.map((e) => e.actionId)).toEqual(['pilot-fund']);
    expect(only.messages).toHaveLength(1);
  });
  it('dispatches custody, signer, Matrix, VFS and Worker operations independently with stable provider keys', async () => {
    const b = await prepareEffects(plan, material);
    const calls: string[] = [];
    const driver = createEffectAdapters(b, {
      ...ports(),
      async custody({ effect, effectId }) {
        calls.push('custody ' + effectId);
        expect(effect.port).toBe('custody');
      },
      async signer({ effectId }) {
        calls.push('sign ' + effectId);
        return 'opaque-' + effectId;
      },
      async transport({ effect, effectId, signatureRef }) {
        expect(signatureRef).toBe(
          effect.port === 'signer' ? 'opaque-' + effectId : undefined,
        );
        calls.push('send ' + effectId);
      },
      async readback({ effectId, effect }) {
        return {
          status: 'confirmed',
          effectId,
          inputDigest: effect.inputDigest,
          outputDigest: plan.artifacts.oracle,
          providerReceiptDigest: plan.artifacts.mcp,
          costUixo: 0,
        };
      },
    });
    expect(calls).toEqual([]);
    for (const e of b.effects) {
      const key = 'effect-' + e.id;
      await driver.dispatch(e.id, key);
      expect(await driver.readback(e.id, key)).toMatchObject({
        status: 'confirmed',
        effectId: key,
      });
    }
    expect(calls.filter((c) => c.startsWith('sign '))).toEqual(
      [
        'fund',
        'create-entity',
        'link-domain-card',
        'link-agent-card',
        'link-authz',
        'key-agreement',
        'link-domain',
      ].map((k) => 'sign effect-' + k),
    );
    expect(calls).toContain('custody effect-setup-matrix');
    expect(calls.slice(-2)).toEqual([
      'send effect-deploy-mcp',
      'send effect-deploy-oracle',
    ]);
    const vfs = b.effects.filter((e) => e.id.startsWith('vfs-'));
    expect(vfs.map((e) => e.payload.path)).toEqual([
      '/.domain/description.md',
      '/.domain/changelog.md',
      '/.domain/domain.md',
    ]);
    expect(
      vfs.every(
        (e) => e.payload.visibility === 'private' && e.payload.createOnly,
      ),
    ).toBe(true);
    expect(b.effects.at(-1)?.payload.runtime).toBe(
      '@ixo/oracle-runtime-workers',
    );
  });
  it('rejects forged confirmations and hides provider errors', async () => {
    const b = await prepareEffects(plan, material);
    const driver = createEffectAdapters(b, {
      ...ports(),
      async signer() {
        throw Error('provider-sensitive');
      },
      async readback({ effectId }) {
        return {
          status: 'confirmed',
          effectId,
          inputDigest: plan.artifacts.app,
          providerReceiptDigest: plan.artifacts.mcp,
          outputDigest: plan.artifacts.app,
          costUixo: 0,
        };
      },
    });
    await expect(driver.dispatch('fund', 'valid')).rejects.toThrow(
      /^Effect dispatch uncertain\. Reconcile before continuing\.$/,
    );
    await expect(driver.dispatch('other', 'valid')).rejects.toThrow(
      'Unknown provisioning effect',
    );
    expect(await driver.readback('fund', 'valid')).toEqual({
      status: 'conflict',
    });
    expect(
      await createEffectAdapters(b, ports()).readback('fund', 'valid'),
    ).toEqual({ status: 'unknown' });
  });
});
function ports(): EffectPorts {
  return {
    async signer() {
      throw Error('Unexpected signing');
    },
    async custody() {
      throw Error('Unexpected custody');
    },
    async transport() {
      throw Error('Unexpected transport');
    },
    async readback() {
      throw Error('private error');
    },
  };
}

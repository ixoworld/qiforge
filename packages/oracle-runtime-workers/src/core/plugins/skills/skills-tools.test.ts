import { describe, expect, it } from 'vitest';
import { normalizeRegistryCapsule } from './skills-tools';

const base32 = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';
const base58 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG';

const capsule = (name: string, cid: string, visibility?: 'private') => ({
  cid,
  name,
  description: 'Makes slides.',
  ...(visibility ? { visibility } : {}),
});

describe('registry capsules: skillUri', () => {
  it('a normal capsule carries its network- and visibility-qualified URI', () => {
    expect(
      normalizeRegistryCapsule(capsule('pptx', base32), 'devnet'),
    ).toMatchObject({
      title: 'pptx',
      source: 'public',
      cid: base32,
      skillUri: `skill://capsules/devnet/public/${base32}/pptx/SKILL.md`,
    });
    expect(
      normalizeRegistryCapsule(capsule('pptx', base32, 'private'), 'testnet')
        .skillUri,
    ).toBe(`skill://capsules/testnet/private/${base32}/pptx/SKILL.md`);
  });

  it('the base32 and base58 CID forms both give a URI', () => {
    for (const cid of [base32, base58])
      expect(
        normalizeRegistryCapsule(capsule('invoice-pdf', cid), 'mainnet')
          .skillUri,
      ).toBe(`skill://capsules/mainnet/public/${cid}/invoice-pdf/SKILL.md`);
  });

  it('a name the external skills plugin would not show gives no skillUri (never percent-encoded)', () => {
    for (const name of ['My Skill', 'café', 'a/b', 'Upper', 'x'.repeat(65)]) {
      const skill = normalizeRegistryCapsule(capsule(name, base32), 'devnet');
      expect(skill).not.toHaveProperty('skillUri');
      // The native CID path is unaffected.
      expect(skill.cid).toBe(base32);
    }
  });

  it('a CID that is not letters and digits gives no skillUri', () => {
    expect(
      normalizeRegistryCapsule(capsule('pptx', 'bad%2Fcid'), 'devnet'),
    ).not.toHaveProperty('skillUri');
  });
});

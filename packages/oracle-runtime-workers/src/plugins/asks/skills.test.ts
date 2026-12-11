import { describe, expect, it } from 'vitest';
import type { DecisionEvaluation, RuntimeContext } from '../../plugin-api';
import {
  asksSkillDecisionOptions,
  lastHumanText,
  NO_SKILL,
  pickSkill,
  type AsksSkillDecision,
} from './skill-pick';
import { descriptionOf, folderOf, releaseSkills } from './skills';
import release from './skills.bundled.json';

const skillText = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;

it('reads the folder of the network: asks on mainnet, asks-testnet on testnet and devnet', () => {
  expect([
    folderOf('mainnet'),
    folderOf('testnet'),
    folderOf('devnet'),
  ]).toEqual(['asks', 'asks-testnet', 'asks-testnet']);
});

describe('the one-line description from the frontmatter', () => {
  it('plain, with quotes inside', () => {
    expect(
      descriptionOf(skillText('jobs', 'Find paid work. Use when "jobs".')),
    ).toBe('Find paid work. Use when "jobs".');
  });

  it('double-quoted, with escapes', () => {
    expect(
      descriptionOf(
        skillText('asks', String.raw`"The entry: say \"try\" or C:\\x.\tTab."`),
      ),
    ).toBe('The entry: say "try" or C:\\x.\tTab.');
  });

  it("single-quoted, with a doubled ''", () => {
    expect(
      descriptionOf(skillText('help', `'The person''s money: ask.'`)),
    ).toBe("The person's money: ask.");
  });

  it('missing: no frontmatter, or none in it', () => {
    expect(descriptionOf('no frontmatter')).toBe('');
    expect(descriptionOf('---\nname: jobs\n---\n\n# jobs\n')).toBe('');
  });

  it('a malformed quoted value comes back as written, never throws', () => {
    for (const raw of [
      String.raw`"unterminated \"`,
      String.raw`"bad \q escape"`,
      '"two" "strings"',
    ])
      expect(descriptionOf(skillText('jobs', raw))).toBe(raw);
  });
});

it('every bundled skill in both folders has a name and a description, and every listed path resolves', async () => {
  for (const folder of ['asks', 'asks-testnet'] as const) {
    const skills = releaseSkills(folder);
    expect(skills.length).toBeGreaterThan(0);
    const files: Record<string, string> = release[folder];
    const listed: string[] = [];
    for (const skill of skills) {
      expect(skill.name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(skill.description.trim()).not.toBe('');
      expect(skill.paths).toContain('SKILL.md');
      for (const path of skill.paths!) {
        expect(await skill.read!(path)).toBe(files[`${skill.name}/${path}`]);
        listed.push(`${skill.name}/${path}`);
      }
    }
    // Every bundled file belongs to exactly one skill.
    expect(listed.sort()).toEqual(Object.keys(files).sort());
  }
});

it('keeps network releases separate and bounds file reads to the selected directory', async () => {
  const main = releaseSkills(folderOf('mainnet')).find(
    (s) => s.name === 'create',
  )!;
  const practice = releaseSkills(folderOf('devnet')).find(
    (s) => s.name === 'create',
  )!;
  expect(practice.text).not.toEqual(main.text);
  expect(await practice.read!('references/open-call.md')).toContain(
    'open call',
  );
  await expect(main.read!('../jobs/SKILL.md')).rejects.toThrow();
});

describe('the skill decision', () => {
  const skills = [
    { name: 'jobs', description: 'Find paid work.', text: '# jobs' },
    { name: 'create', description: 'Post an ask.', text: '# create' },
  ];
  const definition = asksSkillDecisionOptions as unknown as AsksSkillDecision;
  const answering = (value: string, confidence: number) =>
    ({
      evaluate: (_definition: unknown, input: unknown) => {
        expect(input).toEqual({
          text: 'find me paid work',
          skills: [
            { name: 'jobs', description: 'Find paid work.' },
            { name: 'create', description: 'Post an ask.' },
          ],
        });
        return Promise.resolve({
          answers: {
            skill: { kind: 'choice', value, confidence, probabilities: {} },
          },
        } as unknown as DecisionEvaluation);
      },
    }) as unknown as RuntimeContext['decisions'];

  it('offers every skill and "none" to the model', () => {
    const projected = asksSkillDecisionOptions.project({ text: 'x', skills });
    expect(
      Object.keys(
        (projected.questions.skill as { options: Record<string, string> })
          .options,
      ),
    ).toEqual(['jobs', 'create', NO_SKILL]);
  });

  it('picks the skill the message needs', async () => {
    expect(
      (
        await pickSkill(
          answering('jobs', 0.9),
          definition,
          'find me paid work',
          skills,
        )
      )?.name,
    ).toBe('jobs');
  });

  it('fails open: none, low confidence, an error', async () => {
    expect(
      await pickSkill(
        answering(NO_SKILL, 0.95),
        definition,
        'find me paid work',
        skills,
      ),
    ).toBeNull();
    expect(
      await pickSkill(
        answering('jobs', 0.3),
        definition,
        'find me paid work',
        skills,
      ),
    ).toBeNull();
    const broken = {
      evaluate: () => Promise.reject(new Error('timeout')),
    } as unknown as RuntimeContext['decisions'];
    expect(
      await pickSkill(broken, definition, 'find me paid work', skills),
    ).toBeNull();
    expect(await pickSkill(broken, definition, '', skills)).toBeNull();
  });

  it("reads the person's last message", () => {
    expect(
      lastHumanText([
        { type: 'human', content: 'first' },
        { type: 'ai', content: 'x' },
        { type: 'human', content: [{ type: 'text', text: 'last' }] },
      ]),
    ).toBe('last');
  });
});

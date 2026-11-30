import { describe, expect, it } from 'vitest';
import type { DecisionEvaluation, RuntimeContext } from '../../plugin-api';
import {
  asksSkillDecisionOptions,
  lastHumanText,
  NO_SKILL,
  pickSkill,
  type AsksSkillDecision,
} from './skill-pick';
import { releaseSkills, folderOf } from './skills';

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

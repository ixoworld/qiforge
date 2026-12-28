import { z } from 'zod';

const text = z.string().regex(/\S/).max(800);
const result = z.strictObject({
  status: z.enum(['passed', 'failed', 'blocked', 'not_tested']),
  observed: text,
});
export const observations = z.strictObject({
  run: z.string().regex(/^[A-Za-z0-9_-]{3,48}$/),
  date: z.iso.date(),
  build: text.max(100),
  environment: text.max(240),
  steps: z.tuple([result, result, result]),
  trace: z.string().regex(/\S/).max(1600),
  limitations: text,
});
const tasks = [
  ['topic', 'Create a Topic', 'A new Topic can be opened.'],
  [
    'page',
    'Add a page and save its contents',
    'The page is saved in the Topic.',
  ],
  [
    'reopen',
    'Reload Portal and reopen the page',
    'The saved text is unchanged.',
  ],
] as const;

// Deterministic generation keeps evidence verbatim and outside prompts and model logs.
export function reportText(input: z.infer<typeof observations>) {
  const data = observations.parse(input);
  const steps = data.steps.map(({ status, observed }, index) => {
    const [id, what, expected] = tasks[index]!;
    if (status === 'not_tested') {
      const cause = data.steps
        .slice(0, index)
        .findIndex((s) => s.status === 'blocked' || s.status === 'failed');
      if (cause < 0) throw Error('missing blocker');
      return {
        id,
        what,
        result: status,
        notes: tasks[cause]![0] + ': ' + observed,
      };
    }
    return {
      id,
      what,
      expected,
      observed,
      result: status,
      evidence: ['trace'],
    };
  });
  const coverage = steps.map((s) => s.id + ' ' + s.result).join(', ');
  const findings = steps.flatMap((s) =>
    s.result === 'failed' || s.result === 'blocked'
      ? [
          {
            id: 'issue-' + s.id,
            title: s.what,
            steps: [s.id],
            observed: s.observed,
            expected: s.expected,
            impact: 'The expected result was not reached for ' + s.id + '.',
            severity: s.result === 'blocked' ? 'blocker' : 'major',
            severity_why: 'The assigned task was ' + s.result + '.',
            how_to_reproduce: data.trace,
            uncertainty: 'Reported in one test run.',
            evidence: ['trace'],
          },
        ]
      : [],
  );
  return JSON.stringify({
    kind: 'openhands-report/1',
    summary: {
      product: 'Portal at dev.portal.qi.space',
      build: data.build,
      date: data.date,
      environment: data.environment,
      scope: 'Create a Topic, add a page and reopen it.',
      outcome: coverage,
    },
    steps,
    findings,
    recommendations: findings.map((f) => ({
      text: 'Investigate and retest ' + f.title,
      priority: 'high',
      findings: [f.id],
      target: 'Portal team',
      done_when: f.expected,
    })),
    limitations: [data.limitations],
    sections: { 'Run code': data.run, Coverage: coverage, trace: data.trace },
  });
}

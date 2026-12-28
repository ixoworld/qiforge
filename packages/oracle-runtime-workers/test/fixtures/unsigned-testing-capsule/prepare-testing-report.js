// Unsigned draft for the private devnet pilot. The host validates the v1 schema.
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
];

async function file(value) {
  const bytes = JSON.stringify(value);
  const encoded = new globalThis.TextEncoder().encode(bytes);
  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-256', encoded),
  );
  return {
    bytes,
    sha256:
      'sha256:' +
      Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join(''),
    size: encoded.length,
    mediaType: 'application/json',
  };
}

function prepare({
  run,
  date,
  build,
  environment,
  steps: observations,
  trace,
  limitations,
}) {
  if (!Array.isArray(observations) || observations.length !== tasks.length)
    throw Error();
  const steps = [];
  const findings = [];
  const recommendations = [];
  for (const [i, [id, what, expected]] of tasks.entries()) {
    const { status: result, observed } = observations[i];
    if (result === 'not_tested') {
      if (!findings.length) throw Error();
      steps.push({
        id,
        what,
        result,
        notes: findings[0].steps[0] + ': ' + observed,
      });
      continue;
    }
    steps.push({ id, what, expected, observed, result, evidence: ['trace'] });
    if (result === 'passed') continue;
    if (result !== 'failed' && result !== 'blocked') throw Error();
    const finding = 'issue-' + id;
    findings.push({
      id: finding,
      title: what,
      steps: [id],
      observed,
      expected,
      impact: 'The expected result was not reached for ' + id + '.',
      severity: result === 'blocked' ? 'blocker' : 'major',
      severity_why: 'The assigned task was ' + result + '.',
      how_to_reproduce: trace,
      uncertainty: 'Reported in one test run.',
      evidence: ['trace'],
    });
    recommendations.push({
      text: 'Investigate and retest ' + what,
      priority: 'high',
      findings: [finding],
      target: 'Portal team',
      done_when: expected,
    });
  }
  const outcome = steps.map((step) => step.id + ' ' + step.result).join(', ');
  return {
    kind: 'openhands-report/1',
    summary: {
      product: 'Portal at dev.portal.qi.space',
      build,
      date,
      environment,
      scope: 'Create a Topic, add a page and reopen it.',
      outcome,
    },
    steps,
    findings,
    recommendations,
    limitations: [limitations],
    sections: { 'Run code': run, Coverage: outcome, trace },
  };
}

export default {
  async fetch(request) {
    try {
      if (request.method !== 'POST')
        return new globalThis.Response(null, { status: 405 });
      const input = await request.json();
      const report = await file(prepare(input));
      const evidence = await file({
        kind: 'ixo/testing.report.evidence/1',
        sections: ['trace'],
        trace: input.trace,
      });
      return globalThis.Response.json({ report, evidence });
    } catch {
      return new globalThis.Response(null, { status: 400 });
    }
  },
};

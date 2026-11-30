import { beforeEach, describe, expect, it } from 'vitest';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import {
  SkillsExtension,
  memorySkillFiles,
} from '@modelcontextprotocol/server/ext/skills';
import {
  folderOf,
  releaseSkills,
  resetSkillsDriftChecks,
  SKILLS_DRIFT_RETRY_MS,
  type DriftCheck,
  type SkillFolder,
} from '../src/plugins/asks/skills';
import type { ExternalSkillConnection } from '../src/external-skills/connection';
import { capsuleSkillConnection } from '../src/external-skills/capsules';
import release from '../src/plugins/asks/skills.bundled.json';

/** A hosted Asks connector serving `files` under `folder`, counting requests by MCP method. */
async function connector(folder: SkillFolder, files: Record<string, string>) {
  const catalog = await SkillsExtension.load(memorySkillFiles(files), {
    prefix: folder,
    strict: true,
  });
  const host = createMcpHandler(() => {
    const server = new McpServer({ name: folder, version: '1' });
    catalog.attach(server);
    return server;
  });
  const methods: string[] = [];
  const source: ExternalSkillConnection = {
    id: folder,
    endpoint: 'https://asks.example/v1/mcp',
    fetch: async (req) => {
      methods.push(req.headers.get('mcp-method') ?? '');
      return host.fetch(req);
    },
  };
  return { source, methods };
}

/** A drift check reporting into `warnings` and `work`, on a clock the test moves. */
function drift(connect: DriftCheck['connect'], clock = { now: 0 }) {
  const warnings: string[] = [];
  const work: Array<Promise<unknown>> = [];
  const check: DriftCheck = {
    connect,
    warn: (line) => warnings.push(line),
    background: (one) => work.push(one),
    now: () => clock.now,
  };
  return { check, warnings, work, settled: () => Promise.all(work) };
}

const files = (folder: SkillFolder): Record<string, string> => release[folder];

describe('Asks network releases in workerd', () => {
  beforeEach(() => resetSkillsDriftChecks());

  for (const network of ['mainnet', 'testnet', 'devnet']) {
    it(
      'reads the bundled root, siblings and references on ' +
        network +
        ', and the connector only lists',
      async () => {
        const folder = folderOf(network);
        const served = await connector(folder, files(folder));
        const run = drift(async () => served.source);
        const skills = releaseSkills(folder, run.check);
        const create = skills.find((s) => s.name === 'create')!;
        const sibling = skills.find((s) => s.name === 'manage')!;
        expect(await create.read!('SKILL.md')).toEqual(
          files(folder)['create/SKILL.md'],
        );
        expect(await create.read!('references/open-call.md')).toEqual(
          files(folder)['create/references/open-call.md'],
        );
        expect(await sibling.read!('SKILL.md')).toEqual(
          files(folder)['manage/SKILL.md'],
        );
        await run.settled();
        expect(run.work).toHaveLength(1);
        expect(served.methods).toContain('skills/list');
        expect(served.methods).not.toContain('resources/read');
        expect(run.warnings).toEqual([]);
        expect(files(folder)['create/SKILL.md']).toMatch(
          network === 'mainnet' ? /real money/i : /practice money/i,
        );
        await expect(create.read!('../manage/SKILL.md')).rejects.toThrow();
      },
    );
  }

  it('answers from the bundled release without waiting for a connector that never answers', async () => {
    const hanging: ExternalSkillConnection = {
      id: 'asks',
      endpoint: 'https://asks.example/v1/mcp',
      fetch: () => new Promise<Response>(() => {}),
    };
    const run = drift(async () => hanging);
    const create = releaseSkills('asks', run.check).find(
      (s) => s.name === 'create',
    )!;
    const answer = await Promise.race([
      create.read!('SKILL.md'),
      new Promise((resolve) => setTimeout(() => resolve('waited'), 1000)),
    ]);
    expect(answer).toBe(files('asks')['create/SKILL.md']);
    // The check was started, in the background, and is still waiting.
    expect(run.work).toHaveLength(1);
    // While it runs, no second check starts.
    await create.read!('SKILL.md');
    expect(run.work).toHaveLength(1);
  });

  it('a matching release logs nothing and is not checked again in this isolate', async () => {
    const served = await connector('asks-testnet', files('asks-testnet'));
    const first = drift(async () => served.source);
    await releaseSkills('asks-testnet', first.check)[0]!.read!('SKILL.md');
    await first.settled();
    expect(first.warnings).toEqual([]);
    const requests = served.methods.length;
    // A later turn, hours later: no new check.
    const later = drift(async () => served.source, {
      now: 10 * SKILLS_DRIFT_RETRY_MS,
    });
    await releaseSkills('asks-testnet', later.check)[0]!.read!('SKILL.md');
    expect(later.work).toEqual([]);
    expect(served.methods).toHaveLength(requests);
  });

  it('a differing release warns once and names each missing, extra and changed path', async () => {
    const changed = { ...files('asks') };
    changed['create/SKILL.md'] += '\nUnreviewed instructions.';
    delete changed['create/references/open-call.md'];
    changed['brand-new/SKILL.md'] =
      '---\nname: brand-new\ndescription: Not reviewed.\n---\n\n# brand-new\n';
    const served = await connector('asks', changed);
    const run = drift(async () => served.source);
    const create = releaseSkills('asks', run.check).find(
      (s) => s.name === 'create',
    )!;
    // The model still gets the bundled bytes.
    expect(await create.read!('SKILL.md')).toBe(
      files('asks')['create/SKILL.md'],
    );
    await run.settled();
    expect(served.methods).not.toContain('resources/read');
    expect(run.warnings).toHaveLength(1);
    const [line] = run.warnings;
    expect(line).toMatch(/^\[asks\] skills drift: the asks connector/);
    expect(line).toContain('in 3 file(s)');
    expect(line).toContain('different create/SKILL.md');
    expect(line).toContain('missing create/references/open-call.md');
    expect(line).toContain('extra brand-new/SKILL.md');
    expect(line).not.toContain('Unreviewed instructions');
    // Not checked or logged again.
    await create.read!('SKILL.md');
    await run.settled();
    expect(run.work).toHaveLength(1);
    expect(run.warnings).toHaveLength(1);
  });

  it('a connector failure warns without the token and is not retried inside the interval', async () => {
    const clock = { now: 1_000 };
    let attempts = 0;
    const offline: ExternalSkillConnection = {
      id: 'asks-testnet',
      endpoint: 'https://practice.example/mcp',
      fetch: async (req) => {
        attempts += 1;
        req.headers.set('Authorization', 'Bearer secret-token');
        throw new Error('offline\nsecond line');
      },
    };
    const run = drift(async () => offline, clock);
    const create = releaseSkills('asks-testnet', run.check).find(
      (s) => s.name === 'create',
    )!;
    expect(await create.read!('references/open-call.md')).toBe(
      files('asks-testnet')['create/references/open-call.md'],
    );
    await run.settled();
    expect(run.warnings).toHaveLength(1);
    expect(run.warnings[0]).toMatch(
      /^\[asks\] skills drift check for asks-testnet could not be completed, next try in 60 min: /,
    );
    expect(run.warnings[0]).toContain('offline');
    expect(run.warnings[0]).not.toContain('second line');
    expect(run.warnings[0]).not.toContain('secret-token');
    const tried = attempts;
    clock.now += SKILLS_DRIFT_RETRY_MS - 1;
    await create.read!('SKILL.md');
    expect(run.work).toHaveLength(1);
    expect(attempts).toBe(tried);
    clock.now += 1;
    await create.read!('SKILL.md');
    await run.settled();
    expect(run.work).toHaveLength(2);
    expect(run.warnings).toHaveLength(2);
  });

  it('a person not connected to Asks records nothing: the next connected turn checks', async () => {
    const disconnected = drift(async () => null);
    await releaseSkills('asks', disconnected.check)[0]!.read!('SKILL.md');
    await disconnected.settled();
    expect(disconnected.work).toHaveLength(1);
    expect(disconnected.warnings).toEqual([]);
    const served = await connector('asks', files('asks'));
    const connected = drift(async () => served.source);
    await releaseSkills('asks', connected.check)[0]!.read!('SKILL.md');
    await connected.settled();
    expect(connected.work).toHaveLength(1);
    expect(served.methods).toContain('skills/list');
    expect(connected.warnings).toEqual([]);
  });

  it('obtains a current registry delegation for each request and refuses a lost delegation', async () => {
    const seen: string[] = [];
    const sender = capsuleSkillConnection({
      baseUrl: 'https://skills.example',
      network: 'testnet',
      mintRead: async (owner) => (owner === 'alice' ? 'alice-token' : ''),
      fetch: async (input) => {
        const req = new Request(input);
        seen.push(
          [
            req.url,
            req.headers.get('X-IXO-Network'),
            req.headers.get('X-Auth-Type'),
            req.headers.get('Authorization'),
          ].join(' '),
        );
        return new Response();
      },
    });
    await sender.fetch!(new Request(sender.endpoint), 'alice');
    await expect(
      sender.fetch!(new Request(sender.endpoint), 'bob'),
    ).rejects.toThrow('delegation');
    expect(seen).toEqual([
      'https://skills.example/mcp/skills testnet ucan Bearer alice-token',
    ]);
  });
});

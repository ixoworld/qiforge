import { describe, expect, it } from 'vitest';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import {
  SkillsExtension,
  memorySkillFiles,
} from '@modelcontextprotocol/server/ext/skills';
import { releaseSkills, folderOf } from '../src/plugins/asks/skills';
import { capsuleSkillConnection } from '../src/external-skills/capsules';
import release from '../src/plugins/asks/skills.bundled.json';

describe('Asks network releases in workerd', () => {
  for (const network of ['mainnet', 'testnet', 'devnet']) {
    it(
      'opens the reviewed root, siblings and references on ' + network,
      async () => {
        const folder = folderOf(network);
        const catalog = await SkillsExtension.load(
          memorySkillFiles(release[folder]),
          { prefix: folder, strict: true },
        );
        const host = createMcpHandler(() => {
          const server = new McpServer({ name: folder, version: '1' });
          catalog.attach(server);
          return server;
        });
        const reads: string[] = [];
        const skills = releaseSkills(folder, {
          id: folder,
          endpoint: 'https://asks.example/v1/mcp',
          fetch: async (req) => {
            if (req.headers.get('mcp-method') === 'resources/read')
              reads.push(req.headers.get('mcp-name')!);
            return host.fetch(req);
          },
        });
        const create = skills.find((s) => s.name === 'create')!;
        const sibling = skills.find((s) => s.name === 'manage')!;
        expect(reads).toEqual([]);
        expect(await create.read!('SKILL.md')).toEqual(
          release[folder]['create/SKILL.md'],
        );
        expect(await create.read!('references/open-call.md')).toEqual(
          release[folder]['create/references/open-call.md'],
        );
        expect(await sibling.read!('SKILL.md')).toEqual(
          release[folder]['manage/SKILL.md'],
        );
        expect(reads).toEqual(
          [
            'create/SKILL.md',
            'create/references/open-call.md',
            'manage/SKILL.md',
          ].map((path) => 'skill://' + folder + '/' + path),
        );
        expect(release[folder]['create/SKILL.md']).toMatch(
          network === 'mainnet' ? /real money/i : /practice money/i,
        );
        await expect(create.read!('../manage/SKILL.md')).rejects.toThrow();
      },
    );
  }

  it('keeps an internally consistent but unreviewed server revision out of the native prompt', async () => {
    const root = 'create/SKILL.md';
    const changed = release.asks[root] + '\nUnreviewed instructions.';
    const catalog = await SkillsExtension.load(
      memorySkillFiles({ [root]: changed }),
      { prefix: 'asks', strict: true },
    );
    const host = createMcpHandler(() => {
      const server = new McpServer({ name: 'asks', version: '2' });
      catalog.attach(server);
      return server;
    });
    let resourceReads = 0;
    const [create] = releaseSkills('asks', {
      id: 'asks',
      endpoint: 'https://asks.example/v1/mcp',
      fetch: async (req) => {
        if (req.headers.get('mcp-method') === 'resources/read') resourceReads++;
        return host.fetch(req);
      },
    }).filter((skill) => skill.name === 'create');
    expect(await create!.read!('SKILL.md')).toBe(release.asks[root]);
    expect(resourceReads).toBe(1);
  });

  it('keeps the complete practice release available during an outage', async () => {
    const skills = releaseSkills('asks-testnet', {
      id: 'asks-testnet',
      endpoint: 'https://practice.example/mcp',
      fetch: async () => {
        throw new Error('offline');
      },
    });
    const create = skills.find((s) => s.name === 'create')!;
    expect(await create.read!('references/open-call.md')).toBe(
      release['asks-testnet']['create/references/open-call.md'],
    );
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

import {
  withConnection,
  type ExternalSkillConnection,
} from '../../external-skills/connection';
import release from './skills.bundled.json';

export type SkillFolder = 'asks' | 'asks-testnet';
export const folderOf = (network: unknown): SkillFolder =>
  network === 'mainnet' ? 'asks' : 'asks-testnet';

export interface Skill {
  name: string;
  description: string;
  text: string;
  paths?: string[];
  read?: (path: string) => Promise<string>;
}

export function descriptionOf(text: string): string {
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
  const value = (/^description:\s*(.+)$/m.exec(front)?.[1] ?? '').trim();
  if (value.startsWith('"')) return JSON.parse(value) as string;
  return value.replace(/^'(.*)'$/, '$1');
}

/** Only this reviewed release may enter the native, tool-capable picker context. */
export function releaseSkills(
  folder: SkillFolder,
  source?: ExternalSkillConnection,
  owner = '',
  signal?: AbortSignal,
): Skill[] {
  const files: Record<string, string> = release[folder];
  return Object.keys(files)
    .filter((path) => /^[^/]+\/SKILL\.md$/.test(path))
    .map((root) => {
      const name = root.split('/')[0]!;
      const paths = Object.keys(files)
        .filter((path) => path.startsWith(name + '/'))
        .map((path) => path.slice(name.length + 1));
      return {
        name,
        paths,
        text: files[root]!,
        description: descriptionOf(files[root]!),
        async read(path: string) {
          if (!paths.includes(path))
            throw new Error('File is outside the released skill.');
          const local = files[name + '/' + path]!;
          if (source) {
            try {
              const deadline = AbortSignal.timeout(3000);
              return await withConnection(
                source,
                owner,
                signal ? AbortSignal.any([signal, deadline]) : deadline,
                async (_client, skills) => {
                  const entry = (await skills.get(`skill://${folder}/${root}`))
                    .skill;
                  const file = await skills.read(entry, path, {
                    cacheMode: 'refresh',
                  });
                  const expected = new TextEncoder().encode(local);
                  if (
                    !file.verified ||
                    file.bytes.length !== expected.length ||
                    !file.bytes.every((byte, i) => byte === expected[i])
                  )
                    throw new Error(
                      'File differs from the reviewed Asks release',
                    );
                  return new TextDecoder().decode(file.bytes);
                },
              );
            } catch (error) {
              if (signal?.aborted) throw error;
            }
          }
          return local;
        },
      };
    });
}

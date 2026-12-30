import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { expect, it } from 'vitest';

const entry = fileURLToPath(new URL('./operator.mjs', import.meta.url));

it('runs the CLI on the workspace Node version and rejects absent credentials', () => {
  const result = spawnSync(process.execPath, [entry, 'status'], {
    encoding: 'utf8',
    env: {},
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('Studio operator failed\n');
});

it('never starts the CLI when importing the private operator helper', () => {
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', "import './operator.mjs'"],
    {
      cwd: new URL('.', import.meta.url),
      encoding: 'utf8',
      env: {},
    },
  );
  expect(result.status).toBe(0);
  expect(result.stdout + result.stderr).toBe('');
});

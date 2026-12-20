#!/usr/bin/env node
// Runs after `changeset version` (root `version` script): writes the
// version `changeset version` just gave a package into the version constant
// its source exports, so the published build reports its own version:
// - @ixo/oracle-runtime-workers: `RUNTIME_VERSION` in
//   `src/traces/runtime-version.ts`, reported as `runtime_version` on every
//   turn trace. A constant, not a JSON import: the package ships its
//   TypeScript source, and an oracle's tsconfig need not allow JSON modules.
// - @ixo/ucan: `VERSION` in `src/index.ts`. A constant, not a JSON import:
//   `tsc` would have to emit package.json into `dist`.
// Each package has a test that fails when the two drift apart.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packages = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'packages',
);

const constants = [
  {
    dir: 'oracle-runtime-workers',
    file: ['src', 'traces', 'runtime-version.ts'],
    name: 'RUNTIME_VERSION',
  },
  { dir: 'ucan', file: ['src', 'index.ts'], name: 'VERSION' },
];

for (const { dir, file, name } of constants) {
  const pkgDir = join(packages, dir);
  const { version } = JSON.parse(
    readFileSync(join(pkgDir, 'package.json'), 'utf8'),
  );
  const target = join(pkgDir, ...file);
  const source = readFileSync(target, 'utf8');
  const pattern = new RegExp(`^export const ${name} = '[^']*';$`, 'm');
  if (!pattern.test(source))
    throw new Error(`could not find "export const ${name}" in ${target}`);
  const next = source.replace(pattern, `export const ${name} = '${version}';`);
  if (next !== source) writeFileSync(target, next);
}

import process from 'node:process';
import { URL } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import * as contracts from '../dist/contracts.js';

const mode = process.argv[2];
if (!['--check', '--write'].includes(mode))
  throw Error('Use --check or --write');
for (const [name, schema] of Object.entries(contracts)) {
  const file =
    name
      .replace(/Schema$/, '')
      .replace(/([a-z])([A-Z])/g, '$1-$2')
      .toLowerCase() + '.v1.json';
  const url = new URL('../schemas/' + file, import.meta.url);
  const document = {
    $id: 'urn:ixo:qiforge:provisioning:' + file,
    $comment:
      'Structural checks only. Validate semantic constraints with the matching SDK before use.',
    ...z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' }),
  };
  const text = JSON.stringify(document, null, 2) + '\n';
  if (mode === '--write') await writeFile(url, text);
  else if (
    JSON.stringify(JSON.parse(await readFile(url, 'utf8'))) !==
    JSON.stringify(document)
  )
    throw Error('Schema drift in ' + file + '. Review and run pnpm schemas.');
}

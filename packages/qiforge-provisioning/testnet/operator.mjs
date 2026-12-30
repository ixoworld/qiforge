// Use in a private QA process only. Never print the handoff or token.
import { writeFile, readFile } from 'node:fs/promises';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
const { fetch, URL, AbortSignal } = globalThis;
export function operator({ origin, token }) {
  if (
    origin !== 'https://qiforge-studio-testnet.ixo-api.workers.dev' ||
    !/^[a-f0-9]{64}$/.test(token)
  )
    throw Error('Invalid testnet configuration');
  async function call(method, id) {
    if (id !== undefined && !/^[a-f0-9-]{36}$/.test(id))
      throw Error('Invalid run');
    const r = await fetch(origin + '/runs' + (id ? '/' + id : ''), {
      method,
      headers: { authorization: 'Bearer ' + token },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw Error('Operator request failed (' + r.status + ')');
    if (method === 'DELETE') return;
    const data = await r.json();
    if (
      method === 'POST' &&
      (new URL(data.url).origin !== origin ||
        !/^[a-f0-9-]{36}$/.test(data.runId) ||
        !/^#[A-Za-z0-9_-]{43}$/.test(new URL(data.url).hash) ||
        data.url !==
          origin +
            '/consent/start/' +
            data.runId +
            '/' +
            new URL(data.url).hash)
    )
      throw Error('Invalid handoff');
    return data;
  }
  return {
    create: () => call('POST'),
    resume: (id) => call('POST', id),
    status: (id) => call('GET', id),
    remove: (id) => call('DELETE', id),
  };
}
// Node 22.17 (the workspace pin) predates import.meta.main.
if (
  import.meta.main ??
  (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
) {
  try {
    const [action, path] = process.argv.slice(2);
    const env = process.env;
    const client = operator({
      origin: env.STUDIO_ORIGIN,
      token: env.STUDIO_TOKEN,
    });
    if (action === 'create') {
      await writeFile(path, JSON.stringify(await client.create()), {
        mode: 0o600,
        flag: 'wx',
      });
    } else {
      const { runId } = JSON.parse(await readFile(path, 'utf8'));
      if (action === 'status') {
        const { status, resumable } = await client.status(runId);
        process.stdout.write(JSON.stringify({ status, resumable }) + '\n');
      } else if (action === 'remove') await client.remove(runId);
      else throw Error('Invalid action');
    }
  } catch {
    process.stderr.write('Studio operator failed\n');
    process.exitCode = 1;
  }
}

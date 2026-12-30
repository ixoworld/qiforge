import worker, { StudioRuns } from '../host/worker.mjs';
import fixture from '../fixtures/cold-chain.json' with { type: 'json' };
const { crypto, structuredClone, TextEncoder } = globalThis;

class Storage {
  data = new Map();
  tail = Promise.resolve();
  async get(key) {
    return structuredClone(this.data.get(key));
  }
  async put(key, value) {
    this.data.set(key, structuredClone(value));
  }
  async transaction(fn) {
    const result = this.tail.then(() => fn(this));
    this.tail = result.catch(() => {});
    return result;
  }
}

export async function makeHost({ simulate = true } = {}) {
  const keys = await crypto.subtle.generateKey('Ed25519', true, [
    'sign',
    'verify',
  ]);
  const token = 'a'.repeat(64);
  const plan = structuredClone(fixture);
  const stores = new Map();
  const objects = new Map();
  const env = {
    STUDIO_SIGNING_KEY: JSON.stringify(
      await crypto.subtle.exportKey('jwk', keys.privateKey),
    ),
    STUDIO_STOP: 'false',
    RUNS: {
      idFromName: (name) => name,
      get(id) {
        if (!stores.has(id)) stores.set(id, new Storage());
        if (!objects.has(id))
          objects.set(id, new StudioRuns({ storage: stores.get(id) }, env));
        return objects.get(id);
      },
    },
  };
  const credentials = [];
  async function grant(
    bearer,
    tenant,
    agentDid = 'did:web:agent.example.test',
  ) {
    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(bearer),
    );
    credentials.push({
      tokenHash:
        'sha256:' +
        Array.from(new Uint8Array(hash), (n) =>
          n.toString(16).padStart(2, '0'),
        ).join(''),
      tenant,
      agentDid,
      ownerDid: plan.ownerDid,
      simulate,
    });
    env.STUDIO_CREDENTIALS = JSON.stringify(credentials);
  }
  await grant(token, 'demo');
  return {
    token,
    plan,
    fetch: (request) => worker.fetch(request, env),
    env,
    stores,
    grant,
    keys,
    restart: () => objects.clear(),
  };
}

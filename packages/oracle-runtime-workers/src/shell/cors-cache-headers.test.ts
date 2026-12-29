/**
 * Browser-facing caching headers of the shell: CORS preflights carry a
 * max-age so the browser reuses them (one preflight per URL per two hours
 * instead of one per request), and the caller-independent `GET /models`
 * catalog is cacheable.
 */
import { describe, expect, it } from 'vitest';
import { createShell } from './app';

const PORTAL = 'https://portal.example';

describe('shell CORS preflight', () => {
  it('answers a preflight with Access-Control-Max-Age 7200 (wildcard origin)', async () => {
    const res = await createShell().request(
      '/runs/active',
      {
        method: 'OPTIONS',
        headers: {
          origin: PORTAL,
          'access-control-request-method': 'GET',
          'access-control-request-headers': 'authorization,x-auth-type',
        },
      },
      {},
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-max-age')).toBe('7200');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-headers')).toContain(
      'authorization',
    );
  });

  it('keeps max-age and varies on Origin when CORS_ORIGIN is a single origin', async () => {
    const res = await createShell().request(
      '/runs/active',
      {
        method: 'OPTIONS',
        headers: {
          origin: PORTAL,
          'access-control-request-method': 'GET',
        },
      },
      { CORS_ORIGIN: PORTAL },
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-max-age')).toBe('7200');
    expect(res.headers.get('access-control-allow-origin')).toBe(PORTAL);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    expect(res.headers.get('vary')).toContain('Origin');
  });
});

describe('GET /models caching', () => {
  it('is publicly cacheable for 5 minutes with stale-while-revalidate', async () => {
    const res = await createShell({
      listModels: () => ({ models: [], default: 'm' }),
    }).request('/models', { headers: { origin: PORTAL } }, {});
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(
      'public, max-age=300, stale-while-revalidate=3600',
    );
    expect(await res.json()).toEqual({ models: [], default: 'm' });
  });
});

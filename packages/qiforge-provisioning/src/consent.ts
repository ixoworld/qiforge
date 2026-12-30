import { z } from 'zod';
import { canonicalJson, planDigest } from './canonical.js';
import {
  AuthorityRequestSchema,
  PlanSchema,
  type Plan,
  type AuthorityRequest,
} from './contracts.js';
import { consentPage, reviewPlan } from './consent-view.js';

const hub = 'https://test.auth.ixo.earth';
const effect = z.strictObject({
  actionId: AuthorityRequestSchema.shape.runId,
  step: z.string().regex(/^[a-zA-Z0-9._-]{1,100}$/),
  inputDigest: AuthorityRequestSchema.shape.planDigest,
  publicDetails: z
    .string()
    .min(1)
    .max(12288)
    .refine(
      (text) =>
        !/(?:secret:\/\/|-----BEGIN|\bBearer\s|ixo_lease_|sessionMnemonic|matrixMnemonic|edSigningMnemonic|privateKey|code_verifier)/i.test(
          text,
        ),
    )
    .optional(),
});
export type ConsentEffect = z.infer<typeof effect>;
const identity = z.strictObject({
  did: AuthorityRequestSchema.shape.ownerDid,
  sessionId: z.string().min(1).max(256),
  expiresAt: z.int().positive(),
});
export type ConsentIdentity = z.infer<typeof identity>;
export interface ConsentAuth {
  exchange(data: {
    code: string;
    verifier: string;
    redirectUri: string;
  }): Promise<ConsentIdentity>;
  active(session: ConsentIdentity): Promise<boolean>;
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Consent unavailable');
}
function secureOrigin(value: string) {
  const url = new URL(value);
  check(
    url.protocol === 'https:' &&
      url.origin === value &&
      !url.username &&
      !url.password &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname) &&
      !/\.(localhost|local)$/.test(url.hostname) &&
      value !== hub,
  );
  return value;
}

// The current legacy exchange offers no public-identity-only scope. The
// explicit email scope is the only one that exports no signing material.
export function createAuthHubConsentAuth(options: {
  allowEmailScope: true;
  sessionFor: (
    did: string,
  ) => Promise<{ sessionId: string; expiresAt: number }>;
  active: ConsentAuth['active'];
  transport?: typeof fetch;
}): ConsentAuth {
  check(options.allowEmailScope === true);
  return {
    active: options.active,
    async exchange({ code, verifier, redirectUri }) {
      try {
        const url = new URL(hub + '/api/auth/exchange');
        url.search = new URLSearchParams({
          code,
          code_verifier: verifier,
          redirect_uri: redirectUri,
        }).toString();
        const res = await (options.transport ?? fetch)(url, {
          redirect: 'error',
          credentials: 'omit',
          cache: 'no-store',
          signal: AbortSignal.timeout(10000),
        });
        check(res.ok);
        const user = z
          .object({
            did: identity.shape.did,
            address: z.string(),
            scope: z.literal('email'),
            sessionMnemonic: z.null(),
            matrixMnemonic: z.null(),
            sessionAuthenticatorId: z.null(),
            edSigningMnemonic: z.null(),
          })
          .parse(await res.json());
        check('did:ixo:' + user.address === user.did);
        const session = await options.sessionFor(user.did);
        return identity.parse({
          did: user.did,
          sessionId: session.sessionId,
          expiresAt: session.expiresAt,
        });
      } catch {
        throw Error('Auth Hub identity check failed');
      }
    },
  };
}

type Phase =
  | 'awaiting-login'
  | 'authenticating'
  | 'exchanging'
  | 'review'
  | 'approved'
  | 'cancelled'
  | 'expired'
  | 'denied';
interface Snapshot {
  plan: Plan;
  request: AuthorityRequest;
  review: ConsentEffect[];
}
interface RecordState extends Snapshot {
  revision: number;
  phase: Phase;
  fingerprint: string;
  ticket?: string;
  state?: string;
  verifier?: string;
  cookie?: string;
  csrf?: string;
  session?: ConsentIdentity;
}
// Private, strongly consistent storage. Never expose records through a tool.
export interface ConsentStore {
  read(runId: string): Promise<RecordState | undefined>;
  replace(
    runId: string,
    expectedRevision: number | undefined,
    next: RecordState,
  ): Promise<boolean>;
}
interface ConsentTxn {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: RecordState): Promise<void>;
  setAlarm(time: number): Promise<void>;
}
/** Use a dedicated Durable Object per tenant and run. Its alarm calls status(runId). */
export function durableConsentStore(
  storage: Pick<ConsentTxn, 'get'> & {
    transaction<T>(body: (tx: ConsentTxn) => Promise<T>): Promise<T>;
  },
): ConsentStore {
  const key = (id: string) =>
    'studio:consent:v1:' + AuthorityRequestSchema.shape.runId.parse(id);
  return {
    read(id) {
      return storage.get<RecordState>(key(id));
    },
    replace(id, revision, next) {
      check(next.request.runId === id && next.revision === (revision ?? 0) + 1);
      return storage.transaction(async (tx) => {
        const prior = await tx.get<RecordState>(key(id));
        if (prior?.revision !== revision) return false;
        await tx.put(key(id), next);
        if (!['cancelled', 'denied', 'expired'].includes(next.phase)) {
          await tx.setAlarm(
            Math.min(
              next.request.expiresAt,
              next.session?.expiresAt ?? Infinity,
            ) * 1000,
          );
        }
        return true;
      });
    },
  };
}
/** Test only. Production must use a transactional, private store per tenant. */
export function createMemoryConsentStore(): ConsentStore {
  const map = new Map<string, RecordState>();
  return {
    async read(id) {
      return structuredClone(map.get(id));
    },
    async replace(id, expected, next) {
      if (map.get(id)?.revision !== expected) return false;
      map.set(id, structuredClone(next));
      return true;
    },
  };
}

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
function token() {
  return encode(crypto.getRandomValues(new Uint8Array(32)));
}
async function hash(s: string) {
  return encode(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)),
    ),
  );
}
async function snapshot(
  plan: Plan,
  request: AuthorityRequest,
  review: readonly ConsentEffect[] = [],
): Promise<Snapshot> {
  const parsed = z
    .strictObject({
      plan: PlanSchema,
      request: AuthorityRequestSchema,
      review: z.array(effect).max(128),
    })
    .safeParse(JSON.parse(canonicalJson({ plan, request, review })));
  check(parsed.success);
  check(new TextEncoder().encode(canonicalJson(parsed.data)).length <= 110_000);
  const { plan: p, request: r, review: effects } = parsed.data;
  const ids = p.actions.map((a) => a.id);
  check(
    p.ownerDid === r.ownerDid &&
      p.chainId === r.chainId &&
      canonicalJson(r.actionIds) === canonicalJson(ids),
  );
  check(
    p.actions.reduce(
      (sum, a) => sum + (a.amountUixo ?? 0) + a.maxFeeUixo,
      0,
    ) === r.maxSpendUixo,
  );
  if (effects.length) {
    check(
      new Set(effects.map((e) => e.actionId + ':' + e.step)).size ===
        effects.length,
    );
    check(
      ids.every((id) => effects.some((e) => e.actionId === id)) &&
        effects.every((e) => ids.includes(e.actionId)),
    );
  }
  check((await planDigest(p)) === r.planDigest);
  return parsed.data;
}
function fingerprint({ plan, request, review }: Snapshot) {
  return hash(canonicalJson({ plan, request, review }));
}
function immutable({ plan, request, review }: Snapshot) {
  const { nonce, expiresAt, ...scope } = request;
  return canonicalJson({ plan, scope, review });
}
function base(r: RecordState) {
  return {
    plan: r.plan,
    request: r.request,
    review: r.review,
    fingerprint: r.fingerprint,
    revision: r.revision + 1,
  };
}
function headers() {
  return new Headers({
    'Cache-Control': 'no-store, private',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  });
}
function redirect(location: string, cookie?: string) {
  const h = headers();
  h.set('Location', location);
  if (cookie) h.set('Set-Cookie', cookie);
  return new Response(null, { status: 303, headers: h });
}
function page(content: string, status = 200, cookie?: string) {
  const h = headers();
  h.set('Content-Type', 'text/html; charset=utf-8');
  if (cookie) h.set('Set-Cookie', cookie);
  return new Response(consentPage(content), { status, headers: h });
}
function cookieName(id: string) {
  return '__Host-studio-' + id;
}
function cookie(id: string, value: string) {
  return (
    cookieName(id) +
    '=' +
    value +
    '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' +
    (value ? '600' : '0')
  );
}
function browser(req: Request, id: string, expected?: string) {
  const matches = (req.headers.get('Cookie') ?? '')
    .split(/;\s*/)
    .filter((s) => s.startsWith(cookieName(id) + '='));
  check(
    expected &&
      matches.length === 1 &&
      matches[0] === cookieName(id) + '=' + expected,
  );
}

export function createStudioConsent({
  origin,
  auth,
  store,
  now = () => Math.floor(Date.now() / 1000),
}: {
  origin: string;
  auth: ConsentAuth;
  store: ConsentStore;
  now?: () => number;
}) {
  secureOrigin(origin);
  const callback = origin + '/consent/callback';
  const clock = () => z.int().positive().parse(now());
  async function save(next: RecordState, prior?: RecordState) {
    check(await store.replace(next.request.runId, prior?.revision, next));
  }
  async function read(id: string) {
    check(AuthorityRequestSchema.shape.runId.safeParse(id).success);
    const r = await store.read(id);
    check(
      r && r.request.runId === id && r.fingerprint === (await fingerprint(r)),
    );
    return r;
  }
  async function start(
    plan: Plan,
    request: AuthorityRequest,
    review?: readonly ConsentEffect[],
  ) {
    const data = await snapshot(plan, request, review);
    const { runId: id, expiresAt } = data.request;
    const prior = await store.read(id);
    if (prior) {
      check(
        immutable(prior) === immutable(data) &&
          prior.request.nonce !== data.request.nonce,
      );
      check(
        ['cancelled', 'denied', 'expired'].includes(prior.phase) ||
          prior.request.expiresAt <= clock(),
      );
    }
    const ticket = token();
    const time = clock();
    check(expiresAt > time && expiresAt <= time + 600);
    await save(
      {
        ...data,
        revision: (prior?.revision ?? 0) + 1,
        fingerprint: await fingerprint(data),
        ticket: await hash(ticket),
        phase: 'awaiting-login',
      },
      prior,
    );
    return { runId: id, url: origin + '/consent/start/' + id + '/' + ticket };
  }
  async function active(r: RecordState) {
    if (
      !r.session ||
      r.session.did !== r.request.ownerDid ||
      r.session.expiresAt <= clock() ||
      r.request.expiresAt <= clock()
    )
      return false;
    try {
      return (
        (await auth.active(structuredClone(r.session))) === true &&
        r.session.expiresAt > clock() &&
        r.request.expiresAt > clock()
      );
    } catch {
      return false;
    }
  }
  async function status(runId: string) {
    const r = await read(runId);
    let phase = r.phase;
    if (r.request.expiresAt <= clock()) phase = 'expired';
    else if ((phase === 'review' || phase === 'approved') && !(await active(r)))
      phase = 'denied';
    if (phase !== r.phase) await save({ ...base(r), phase }, r);
    return {
      runId,
      status: phase,
      resumable: ['cancelled', 'expired', 'denied'].includes(phase),
    };
  }
  async function approved(
    plan: Plan,
    request: AuthorityRequest,
    review?: readonly ConsentEffect[],
  ) {
    try {
      const data = await snapshot(plan, request, review);
      const r = await read(data.request.runId);
      if (
        r.phase !== 'approved' ||
        (await fingerprint(data)) !== r.fingerprint ||
        !(await active(r))
      )
        return false;
      const latest = await read(data.request.runId);
      return (
        latest.revision === r.revision &&
        latest.phase === 'approved' &&
        latest.request.expiresAt > clock() &&
        (latest.session?.expiresAt ?? 0) > clock()
      );
    } catch {
      return false;
    }
  }
  async function handle(req: Request) {
    const url = new URL(req.url);
    check(url.origin === origin);
    const get = req.method === 'GET';
    if (get && !url.search) {
      if (url.pathname === '/consent/result/cancelled')
        return page(
          '<h1>Sign-in cancelled</h1><p>You can resume this run with a new handoff.</p>',
        );
      if (url.pathname === '/consent/result/denied')
        return page(
          '<h1>Owner verification failed</h1><p>Check the selected wallet and request a fresh handoff.</p>',
          403,
        );
    }
    const startMatch = /^\/consent\/start\/([a-z0-9-]+)\/([\w-]{43})$/.exec(
      url.pathname,
    );
    if (get && startMatch) {
      const [, id = '', ticket = ''] = startMatch;
      const r = await read(id);
      check(
        !url.search &&
          r.phase === 'awaiting-login' &&
          r.ticket === (await hash(ticket)) &&
          r.request.expiresAt > clock(),
      );
      const state = id + '.' + token(),
        verifier = token(),
        secret = token();
      const login = new URL(hub + '/api/auth/login');
      login.search = new URLSearchParams({
        redirect_uri: callback,
        state,
        code_challenge: await hash(verifier),
        code_challenge_method: 'S256',
        scope: 'email',
      }).toString();
      await save(
        {
          ...base(r),
          phase: 'authenticating',
          state,
          verifier,
          cookie: secret,
        },
        r,
      );
      return redirect(login.href, cookie(id, secret));
    }
    if (get && url.pathname === '/consent/callback') {
      const q = url.searchParams;
      const state = q.get('state') ?? '';
      const id = state.split('.')[0] ?? '';
      const r = await read(id);
      browser(req, id, r.cookie);
      check(
        q.getAll('state').length === 1 &&
          state === r.state &&
          r.phase === 'authenticating' &&
          r.verifier &&
          r.request.expiresAt > clock(),
      );
      if (q.get('error') === 'access_denied' && !q.has('code')) {
        await save({ ...base(r), phase: 'cancelled' }, r);
        return redirect(origin + '/consent/result/cancelled', cookie(id, ''));
      }
      const code = q.get('code');
      check(
        !q.has('error') &&
          q.getAll('code').length === 1 &&
          code &&
          code.length < 4096,
      );
      // Atomically burn state, browser binding and verifier BEFORE network I/O.
      const pending: RecordState = { ...base(r), phase: 'exchanging' };
      await save(pending, r);
      let session: ConsentIdentity;
      try {
        session = identity.parse(
          await auth.exchange({
            code,
            verifier: r.verifier,
            redirectUri: callback,
          }),
        );
        check(await active({ ...pending, session }));
      } catch {
        await save({ ...base(pending), phase: 'denied' }, pending);
        return redirect(origin + '/consent/result/denied', cookie(id, ''));
      }
      const secret = token();
      await save(
        {
          ...base(pending),
          phase: 'review',
          session,
          cookie: secret,
          csrf: token(),
        },
        pending,
      );
      return redirect(origin + '/consent/review/' + id, cookie(id, secret));
    }
    const match = /^\/consent\/review\/([a-z0-9-]+)$/.exec(url.pathname);
    check(match && !url.search);
    const id = match[1] ?? '';
    const r = await read(id);
    check(r.phase === 'review' && r.csrf && r.session);
    browser(req, id, r.cookie);
    if (!(await active(r))) {
      await save({ ...base(r), phase: 'denied' }, r);
      return page(
        '<h1>Session expired</h1><p>Request a new handoff to resume.</p>',
        403,
        cookie(id, ''),
      );
    }
    if (get) {
      // Chromium sends Origin: null on form POST under no-referrer. Only
      // this clean review URL may be referred back to the same origin.
      const review = page(reviewPlan(r.plan, r.request, r.review, r.csrf));
      review.headers.set('Referrer-Policy', 'same-origin');
      return review;
    }
    check(
      req.method === 'POST' &&
        req.headers.get('origin') === origin &&
        req.headers.get('content-type')?.split(';')[0] ===
          'application/x-www-form-urlencoded',
    );
    const body = await req.text();
    check(body.length <= 256);
    const fields = new URLSearchParams(body);
    const decision = fields.get('decision');
    check(
      [...fields].length === 2 &&
        fields.get('csrf') === r.csrf &&
        (decision === 'approve' || decision === 'cancel'),
    );
    const yes = decision === 'approve';
    check(!yes || (await active(r)));
    await save(
      yes
        ? { ...base(r), session: r.session, phase: 'approved' }
        : { ...base(r), phase: 'cancelled' },
      r,
    );
    return page(
      yes
        ? '<h1>Plan approved</h1><p>Return to Studio. Any required signatures are separate. No funds have moved.</p>'
        : '<h1>Review cancelled</h1><p>You can resume this run with a fresh handoff.</p>',
      200,
      cookie(id, ''),
    );
  }
  return {
    start,
    status,
    approved,
    async fetch(req: Request) {
      try {
        return await handle(req);
      } catch {
        const url = new URL(req.url);
        if (
          req.method === 'GET' &&
          url.origin === origin &&
          (url.pathname === '/consent/callback' ||
            url.pathname.startsWith('/consent/start/'))
        ) {
          return redirect(origin + '/consent/result/unavailable');
        }
        return page(
          '<h1>Review unavailable</h1><p>This handoff may have expired or already been used. Request a fresh link in Studio.</p>',
          403,
        );
      }
    },
  };
}

/**
 * The asks skills: one reviewed release per network folder (`asks` on
 * mainnet, `asks-testnet` on testnet and devnet), bundled in
 * `skills.bundled.json`. The model only ever reads these bundled files, and
 * reading one never waits on the network.
 *
 * The hosted Asks connector serves the same release over MCP Skills. Off the
 * turn's path, at most once per isolate and folder, a drift check lists the
 * connector's skills and compares every bundled file with the size and
 * SHA-256 digest of its manifest entry, so a missing, extra or changed file
 * is found without downloading any. A difference or a check that could not
 * be completed is logged as one warning; a release that matches is not
 * logged.
 */
import type { Skill as ServedSkill } from '@modelcontextprotocol/client/ext/skills';
import {
  withConnection,
  type ExternalSkillConnection,
} from '../../external-skills/connection';
import { errorSummary } from '../../core/utils';
import release from './skills.bundled.json';

export type SkillFolder = 'asks' | 'asks-testnet';
export const folderOf = (network: unknown): SkillFolder =>
  network === 'mainnet' ? 'asks' : 'asks-testnet';

/** After a drift check that could not be completed, wait this long before the next. */
export const SKILLS_DRIFT_RETRY_MS = 60 * 60_000;
/** One whole drift check: the sign-in lookup, connecting and listing. */
export const SKILLS_DRIFT_TIMEOUT_MS = 30_000;
/** Paths named in one drift warning; the rest are counted. */
export const SKILLS_DRIFT_LOGGED_PATHS = 20;

export interface Skill {
  name: string;
  description: string;
  text: string;
  paths?: string[];
  read?: (path: string) => Promise<string>;
}

/** The frontmatter's one-line `description`. Never throws: a value it cannot unquote comes back as written. */
export function descriptionOf(text: string): string {
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
  const value = (/^description:\s*(.+)$/m.exec(front)?.[1] ?? '').trim();
  if (value.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed === 'string') return parsed;
    } catch {
      // Not a JSON-compatible double-quoted scalar: keep the raw value.
    }
    return value;
  }
  const single = /^'(.*)'$/.exec(value);
  return single ? single[1]!.replaceAll("''", "'") : value;
}

/** What the background drift check needs from the plugin. */
export interface DriftCheck {
  /**
   * The connector, signed in as the current person, or `null` when they are
   * not connected to Asks (skipped quietly; a later connected turn checks).
   * Throws when the sign-in cannot be read.
   */
  connect: () => Promise<ExternalSkillConnection | null>;
  warn: (line: string) => void;
  /** Keeps the check alive past the turn that started it (`RuntimeContext.background`). */
  background?: (work: Promise<unknown>) => void;
  now?: () => number;
}

type Difference = { kind: 'missing' | 'extra' | 'different'; path: string };

interface DriftState {
  /** A check finished (matching or not): no further check in this isolate. */
  done: boolean;
  /** When the last check that could not be completed ended. */
  failedAt?: number;
  /** The check in flight; after the timeout it no longer blocks a new one. */
  running?: { since: number };
}

/** Per isolate, per folder. */
const driftStates = new Map<SkillFolder, DriftState>();

/** Forget every drift check of this isolate (tests). */
export function resetSkillsDriftChecks(): void {
  driftStates.clear();
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return (
    'sha256:' +
    Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
  );
}

/** Each bundled file against the connector's manifest, by size and digest. */
async function compareRelease(
  folder: SkillFolder,
  served: readonly ServedSkill[],
): Promise<Difference[]> {
  const files: Record<string, string> = release[folder];
  const prefix = `skill://${folder}/`;
  const listed = new Map<string, { size: number; digest: string }>();
  for (const skill of served) {
    if (!skill.uri.startsWith(prefix)) continue;
    if (skill.resources === 'dynamic')
      throw new Error(`${skill.uri} lists no files to compare`);
    for (const file of skill.resources)
      listed.set(
        file.uri.startsWith(prefix) ? file.uri.slice(prefix.length) : file.uri,
        file,
      );
  }
  const differences: Difference[] = [];
  for (const [path, text] of Object.entries(files)) {
    const entry = listed.get(path);
    listed.delete(path);
    if (!entry) {
      differences.push({ kind: 'missing', path });
      continue;
    }
    const bytes = new TextEncoder().encode(text);
    if (entry.size !== bytes.length || entry.digest !== (await sha256(bytes)))
      differences.push({ kind: 'different', path });
  }
  for (const path of listed.keys()) differences.push({ kind: 'extra', path });
  return differences;
}

/** The connector's release against the bundled one, or `disconnected`. Rejects after `SKILLS_DRIFT_TIMEOUT_MS`. */
async function checkRelease(
  folder: SkillFolder,
  check: DriftCheck,
): Promise<Difference[] | 'disconnected'> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(
        `no answer within ${SKILLS_DRIFT_TIMEOUT_MS / 1000} s`,
      );
      error.name = 'TimeoutError';
      controller.abort(error);
      reject(error);
    }, SKILLS_DRIFT_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      (async () => {
        const source = await check.connect();
        if (!source) return 'disconnected' as const;
        const listing = await withConnection(
          source,
          '',
          controller.signal,
          (_client, skills) => skills.list(),
        );
        return compareRelease(folder, listing.skills);
      })(),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Printable and bounded: a path the connector lists is its data. */
const shownPath = (path: string) =>
  path.replace(/[^\x20-\x7e]/g, '?').slice(0, 200);

function driftLine(folder: SkillFolder, differences: Difference[]): string {
  const shown = differences
    .slice(0, SKILLS_DRIFT_LOGGED_PATHS)
    .map(({ kind, path }) => `${kind} ${shownPath(path)}`)
    .join(', ');
  const more =
    differences.length > SKILLS_DRIFT_LOGGED_PATHS
      ? ` and ${differences.length - SKILLS_DRIFT_LOGGED_PATHS} more`
      : '';
  return `[asks] skills drift: the ${folder} connector serves a release that differs from the bundled one in ${differences.length} file(s): ${shown}${more}. The model keeps reading the bundled release.`;
}

/** The error's class, its code when it has one, and the first line of its message. */
function failureLine(folder: SkillFolder, error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error;
  const code =
    error instanceof Error &&
    'code' in error &&
    (typeof error.code === 'string' || typeof error.code === 'number')
      ? ` (${error.code})`
      : '';
  return `[asks] skills drift check for ${folder} could not be completed, next try in ${SKILLS_DRIFT_RETRY_MS / 60_000} min: ${name}${code}: ${errorSummary(error)}`;
}

/** Start the folder's drift check unless one finished, one is running or one failed within the retry interval. Never throws. */
function startDriftCheck(folder: SkillFolder, check: DriftCheck): void {
  const now = check.now ?? Date.now;
  let state = driftStates.get(folder);
  if (!state) {
    state = { done: false };
    driftStates.set(folder, state);
  }
  const at = now();
  if (
    state.done ||
    (state.running && at - state.running.since < SKILLS_DRIFT_TIMEOUT_MS) ||
    (state.failedAt !== undefined &&
      at - state.failedAt < SKILLS_DRIFT_RETRY_MS)
  )
    return;
  const running = { since: at };
  const settled = state;
  settled.running = running;
  const work = checkRelease(folder, check)
    .then(
      (outcome) => {
        if (outcome === 'disconnected') return;
        settled.done = true;
        settled.failedAt = undefined;
        if (outcome.length > 0) check.warn(driftLine(folder, outcome));
      },
      (error: unknown) => {
        settled.failedAt = now();
        check.warn(failureLine(folder, error));
      },
    )
    .finally(() => {
      if (settled.running === running) settled.running = undefined;
    });
  try {
    check.background?.(work);
  } catch {
    // Without a keep-alive the check still runs, detached.
  }
}

/**
 * Only this reviewed release may enter the native, tool-capable picker
 * context. With `check`, reading a file also starts the background drift
 * check (see the module comment); the read itself never waits for it.
 */
export function releaseSkills(
  folder: SkillFolder,
  check?: DriftCheck,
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
          if (check) startDriftCheck(folder, check);
          return files[name + '/' + path]!;
        },
      };
    });
}

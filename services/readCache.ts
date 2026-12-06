/**
 * Reads from the backend: one real request for the same question, a short-lived cache, and cache invalidation by resource.
 *
 *  - In-flight deduplication: while a read is on its way, everyone who asks the same thing waits for that one request.
 *    A request is cancelled only when every one of its consumers has gone (so one component leaving never starves another).
 *  - Cache: the answer is kept for a time that fits the kind of data (reference data longer, counts and project data shorter).
 *  - Identity: the key holds the method, address, body and who is asking (user, tenant, active posts); the whole cache is dropped
 *    when that changes (sign-out, another user, another tenant) or the session ends.
 *  - Invalidation: a successful write drops the reads it can change - the same resource, plus what business rules make depend on it
 *    (see DEPENDENCIES) - and nothing else. A read that was already on its way when the write happened is not stored.
 *
 * Only reads go through here: GET, and the POSTs that merely ask a question (see isReadPost). Create, update and delete never do.
 */
import type { ApiResult } from './api';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** POSTs that only ask for data (batch reads "for projects / subjects", the progress and plan queries). */
const READ_POST = /\/(for-projects|for-subjects|for-actions|pending-projects)$|\/projects\/progress$|\/schedule\/(plans|revisions\/summaries)$/;
export const isReadPost = (url: string): boolean => READ_POST.test(url.split('?')[0]);

/** How long an answer stays fresh, by what was asked. The first matching rule wins; no rule = deduplicated but not cached. */
const POLICIES: { test: RegExp; ttl: number }[] = [
  // The management dashboard's cards, chart and day panel: each is one small question; every write that can change them drops them.
  { test: /^\/api\/project-management\/dashboard\//, ttl: 30 * SECOND },
  // Menu numbers: asked once, refreshed on purpose (invalidation) or after this long.
  { test: /\/(approval-center|task-center)\/count$|\/portfolio\/counts$/, ttl: 30 * SECOND },
  // Reference data: changes rarely, and every change of it passes through here (so invalidation keeps it right).
  { test: /^\/api\/(identity\/users|identity\/roles|identity\/assignment-limit|organization\/units|calendar\/work-calendars|org-structure\/me)\/?(\?.*)?$/, ttl: 5 * MINUTE },
  // Whether project roles are switched on: a deployment setting, so a long TTL is safe.
  { test: /^\/api\/project-management\/access\/feature$/, ttl: 5 * MINUTE },
  // The schedule plan is asked for by the tab's data section and by its working copy within the same moment: one request serves both.
  { test: /\/schedule\/plan(\?.*)?$/, ttl: 5 * SECOND },
  // What waits for the user: shared while it is read, and dropped by every decision or submission (see DEPENDENCIES).
  { test: /^\/api\/workflow\/approval-center\/?$/, ttl: 15 * SECOND },
  { test: /\/approval-center\/items$/, ttl: 5 * SECOND },
  // The task centre's whole list: one answer, kept a moment and dropped by every write that moves work (see DEPENDENCIES).
  { test: /\/project-management\/task-center$/, ttl: 5 * SECOND },
  // Project data read in batches.
  { test: /\/(for-projects|for-subjects|pending-projects)$|\/projects\/progress$|\/schedule\/(plans|revisions\/summaries)$/, ttl: 30 * SECOND },
  { test: /^\/api\/(portfolio|project-management\/waterfall\/baselines)/, ttl: 30 * SECOND }
];

/**
 * What else a write makes stale. Key: a fragment of the written address; value: fragments of the reads to drop.
 * (A write always drops the reads of its own resource as well - see resourceOf.)
 */
const DEPENDENCIES: { written: RegExp; drops: string[] }[] = [
  // Anything that moves a project's registers, plan, contracts or team can change the numbers on the menu and the portfolio.
  { written: /\/project-management\/(risks|stakeholders|progress-updates|delay-reasons|documents|contracts|team|waterfall|tasks|kanban|sprints)/, drops: ['/task-center', '/portfolio/counts', '/projects/progress'] },
  // A decision or a submission changes what waits for people (and an approved project becomes active: the dashboard's numbers).
  { written: /\/workflow\//, drops: ['/approval-center', '/task-center', '/portfolio', '/for-subjects', '/for-projects', '/project-management/dashboard'] },
  // What the dashboard counts and lists: projects, actions, who may see them (team, hand-overs, visibility switches).
  { written: /\/project-management\/(projects|team|delegations)|\/api\/actions|\/integrations\/project-governance|\/integrations\/project-workflow/, drops: ['/project-management/dashboard'] },
  // Submitting or deciding an item is a write under its own resource, and its approval history is a read of the workflow.
  { written: /\/(submit|approve|reject|decide|withdraw)(\/|$)/, drops: ['/for-subjects', '/for-projects', '/approval-center'] },
  // The plan's changes move the progress figures.
  { written: /\/waterfall\/(schedule|activities|baselines|progress)/, drops: ['/projects/progress', '/schedule/plans', '/baselines'] },
  // People, roles, units and calendars are reference data of every other screen.
  { written: /\/identity\/(users|roles)|\/org-structure\//, drops: ['/identity/users', '/identity/roles', '/org-structure/me', '/organization/units', '/identity/assignment-limit'] },
  { written: /\/organization\/units/, drops: ['/organization/units'] },
  { written: /\/calendar\//, drops: ['/calendar/work-calendars'] }
];

interface Entry<T> { value: ApiResult<T>; expires: number; url: string; }
interface Flight<T> { promise: Promise<ApiResult<T>>; controller: AbortController; consumers: number; url: string; version: number; }

const cache = new Map<string, Entry<unknown>>();
const flights = new Map<string, Flight<unknown>>();
/** Raised by every invalidation; a read that started before the last one does not store its answer (it may be out of date). */
let version = 0;
let currentIdentity = '';

/** `/api/project-management/risks/123/submit` -> `/api/project-management/risks`: the resource a write belongs to. */
function resourceOf(url: string): string {
  const parts = url.split('?')[0].split('/').filter(Boolean); // api, module, resource, ...
  return '/' + parts.slice(0, ['project-management', 'workflow', 'identity', 'integrations'].includes(parts[1]) ? 3 : 2).join('/');
}

const ttlOf = (url: string): number => POLICIES.find(p => p.test.test(url))?.ttl ?? 0;

/** A stable text for a body: the same question always gives the same key whatever the order of its fields. */
function stable(value: unknown): string {
  if (value === undefined) return '';
  return JSON.stringify(value, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : v));
}

/** Everything held for the previous user / tenant is dropped when who asks changes. */
export function setIdentity(identity: string): void {
  if (identity === currentIdentity) return;
  currentIdentity = identity;
  clearReadCache();
}

export function clearReadCache(): void {
  version++;
  cache.clear();
  flights.forEach(f => f.controller.abort());
  flights.clear();
}

/** Drops the cached reads whose address contains one of the fragments (and stops those still on their way from being stored). */
export function invalidateReads(...fragments: string[]): void {
  if (fragments.length === 0) return;
  version++;
  const hit = (url: string) => fragments.some(f => url.includes(f));
  for (const [key, entry] of cache) if (hit(entry.url)) cache.delete(key);
  // A flight stays (its consumers still get their answer) but is no longer shared with later askers.
  for (const [key, flight] of flights) if (hit(flight.url)) flights.delete(key);
}

/** Called after a successful write: drops what it can have changed. */
export function invalidateAfterWrite(method: string, url: string): void {
  // Sign-in, refresh, activity pings and the like change nothing that is read for the screens.
  if (url.startsWith('/api/identity/auth/')) return;
  const resource = resourceOf(url);
  const drops = new Set<string>([resource]);
  for (const rule of DEPENDENCIES) if (rule.written.test(url)) rule.drops.forEach(d => drops.add(d));
  invalidateReads(...drops);
}

export interface ReadOptions {
  /** Gives up waiting (and, once nobody else waits for it, cancels the request). */
  signal?: AbortSignal;
  /** Reads again even if a fresh answer is held. */
  force?: boolean;
}

const copyOf = <T,>(r: ApiResult<T>): ApiResult<T> => (r.ok && r.value !== undefined && typeof r.value === 'object' ? { ok: true, value: structuredClone(r.value) } : r);
const aborted = <T,>(): ApiResult<T> => ({ ok: false, error: { status: 0, code: 'aborted', message: 'The request was cancelled.' } });

/**
 * `fetcher` makes the real request (and is given a signal to cancel it). The answer is shared by everyone who asks the same thing
 * (method + address + body + identity) while it is on its way, and kept for the time the address's policy allows. Only answers that
 * succeeded are kept.
 */
export function readThrough<T>(
  method: string, url: string, body: unknown, identity: string,
  fetcher: (signal: AbortSignal) => Promise<ApiResult<T>>, options: ReadOptions = {}
): Promise<ApiResult<T>> {
  setIdentity(identity);
  const key = `${method} ${url} ${stable(body)} ${identity}`;
  const { signal, force } = options;
  if (signal?.aborted) return Promise.resolve(aborted<T>());

  if (!force) {
    const held = cache.get(key) as Entry<T> | undefined;
    if (held) {
      if (held.expires > Date.now()) return Promise.resolve(copyOf(held.value));
      cache.delete(key);
    }
  }

  let flight = (!force ? flights.get(key) : undefined) as Flight<T> | undefined;
  if (!flight) {
    const controller = new AbortController();
    const started = version;
    const created: Flight<T> = { controller, consumers: 0, url, version: started, promise: undefined as unknown as Promise<ApiResult<T>> };
    created.promise = fetcher(controller.signal).then(result => {
      if (flights.get(key) === created) flights.delete(key);
      const ttl = ttlOf(url);
      if (result.ok && ttl > 0 && started === version && !controller.signal.aborted) cache.set(key, { value: result, expires: Date.now() + ttl, url });
      return result;
    });
    flights.set(key, created as Flight<unknown>);
    flight = created;
  }

  const shared = flight;
  shared.consumers++;
  const release = () => {
    shared.consumers--;
    // Nobody is waiting for it any more: cancel the real request - unless someone asks for the same thing again in this very tick
    // (React runs a component's cleanup and then its effect again when it mounts in development; that must reuse the request, not
    // cancel it and send another).
    if (shared.consumers <= 0) {
      queueMicrotask(() => {
        if (shared.consumers > 0) return;
        shared.controller.abort();
        if (flights.get(key) === shared) flights.delete(key);
      });
    }
  };

  // Each consumer gets its own copy: a screen that sorts or edits what it was given must not change what the others hold.
  const copy = (r: ApiResult<T>): ApiResult<T> => (r.ok && r.value !== undefined && typeof r.value === 'object' ? { ok: true, value: structuredClone(r.value) } : r);
  return new Promise<ApiResult<T>>(resolve => {
    let done = false;
    const onAbort = () => { if (done) return; done = true; release(); resolve(aborted<T>()); };
    signal?.addEventListener('abort', onAbort, { once: true });
    shared.promise.then(result => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', onAbort);
      shared.consumers--;
      resolve(copy(result));
    });
  });
}

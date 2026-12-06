/**
 * Reads a recorded trace of requests (a Playwright log or a HAR reduced to method + path) and finds the two shapes the data-fetching
 * standard forbids (docs/DATA_FETCHING.md): a request per GUID (the same route asked for with many different ids), and a batch that
 * carries more ids than the page was told it needs.
 */
export interface TracedRequest { method: string; path: string; ids?: number }

const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Routes asked for with `limit` or more DIFFERENT ids: one request per record. */
export function guidFanOut(requests: TracedRequest[], limit = 3): { route: string; distinctIds: number }[] {
  const byRoute = new Map<string, Set<string>>();
  for (const r of requests) {
    const found = r.path.match(GUID);
    if (!found) continue;
    const route = `${r.method} ${r.path.replace(GUID, '{id}')}`;
    const set = byRoute.get(route) ?? new Set<string>();
    found.forEach(id => set.add(id.toLowerCase()));
    byRoute.set(route, set);
  }
  return [...byRoute].filter(([, ids]) => ids.size >= limit).map(([route, ids]) => ({ route, distinctIds: ids.size }));
}

/** Batch reads (`…/for-projects` and the like) that carry more ids than allowed. */
export function oversizedBatches(requests: TracedRequest[], maxIds: number): TracedRequest[] {
  return requests.filter(r => r.method === 'POST' && (r.ids ?? 0) > maxIds);
}

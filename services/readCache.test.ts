import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { clearReadCache, invalidateAfterWrite, readThrough } from './readCache';
import type { ApiResult } from './api';

const tick = () => new Promise(resolve => setTimeout(resolve, 5));
const ok = <T,>(value: T): ApiResult<T> => ({ ok: true, value });
beforeEach(() => clearReadCache());

/** A fetcher that counts its calls and answers after a moment (or when its signal is aborted). */
function slow<T>(value: T, calls: { n: number; aborted: boolean }) {
  return (signal: AbortSignal) => new Promise<ApiResult<T>>(resolve => {
    calls.n++;
    signal.addEventListener('abort', () => { calls.aborted = true; });
    setTimeout(() => resolve(ok(value)), 15);
  });
}

const DAY = '/api/project-management/dashboard/daily-agenda?date=2026-12-02';

test('a component that mounts twice in one tick (React in development) sends one request, not a cancelled one and a new one', async () => {
  const calls = { n: 0, aborted: false };
  const first = new AbortController();
  const a = readThrough('GET', DAY, undefined, 'me', slow('agenda', calls), { signal: first.signal });
  first.abort();                                   // the cleanup of the first mount ...
  const b = readThrough('GET', DAY, undefined, 'me', slow('agenda', calls));   // ... and the second mount asks again at once
  await tick(); await tick();

  assert.equal((await a).error?.code, 'aborted');
  assert.equal((await b).value, 'agenda');
  assert.equal(calls.n, 1);
  assert.equal(calls.aborted, false);
});

test('a request nobody waits for any more is cancelled (the day the user clicked away from)', async () => {
  const calls = { n: 0, aborted: false };
  const controller = new AbortController();
  const read = readThrough('GET', DAY, undefined, 'me', slow('agenda', calls), { signal: controller.signal });
  controller.abort();
  await tick();

  assert.equal((await read).error?.code, 'aborted');
  assert.equal(calls.aborted, true);
});

test('two different days are two different questions: each is asked, neither answers for the other', async () => {
  const calls = { n: 0, aborted: false };
  const [a, b] = await Promise.all([
    readThrough('GET', DAY, undefined, 'me', slow('2 Dec', calls)),
    readThrough('GET', '/api/project-management/dashboard/daily-agenda?date=2026-12-03', undefined, 'me', slow('3 Dec', calls))
  ]);
  assert.deepEqual([a.value, b.value], ['2 Dec', '3 Dec']);
  assert.equal(calls.n, 2);
});

test('the dashboard answers are kept briefly, and dropped by exactly the writes that can change them', async () => {
  const SUMMARY = '/api/project-management/dashboard/summary';
  const asked = async () => { const calls = { n: 0, aborted: false }; await readThrough('GET', SUMMARY, undefined, 'me', slow('s', calls)); return calls.n; };

  assert.equal(await asked(), 1);
  assert.equal(await asked(), 0);                                                   // fresh: nothing sent

  invalidateAfterWrite('PUT', '/api/project-management/risks/123');                 // a risk does not change the cards
  assert.equal(await asked(), 0);

  for (const written of [
    '/api/project-management/projects/abc/status', '/api/project-management/projects/', '/api/actions/xyz',
    '/api/workflow/approval-center/1/approve', '/api/project-management/team/members/set'
  ]) {
    invalidateAfterWrite('POST', written);                                           // each can change them: dropped
    assert.equal(await asked(), 1, written);
  }
});

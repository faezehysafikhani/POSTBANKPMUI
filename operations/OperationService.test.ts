import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getActiveOperations, runOperation, subscribeOperations, withOperations } from './OperationService';
import { subscribeToasts, dismissToast } from '../tmpb/utils/toast';
import type { ToastItem } from '../tmpb/utils/toast';
import { UNCERTAIN_TEXT, SESSION_TEXT, FORBIDDEN_TEXT, NETWORK_TEXT } from './operationMessages';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
let toasts: ToastItem[] = [];
subscribeToasts(items => { toasts = items; });
beforeEach(() => { [...toasts].forEach(t => dismissToast(t.id)); });

/** A backend call that answers after `ms` with `result`. */
const answer = <T,>(result: T, ms = 20) => () => wait(ms).then(() => result);

test('success: decided by the backend result, one success notice, released', async () => {
  const outcome = await runOperation({ kind: 'save' }, answer({ ok: true }));
  assert.equal(outcome.status, 'success');
  assert.equal(outcome.notified, true);
  assert.deepEqual(toasts.map(t => [t.kind, t.text]), [['ok', 'اطلاعات با موفقیت ذخیره شد.']]);
  assert.equal(getActiveOperations().length, 0);
});

test('a refused request is never reported as success', async () => {
  const outcome = await runOperation({ kind: 'delete' }, answer({ ok: false, code: 'project.has_dependents', message: 'این پروژه موارد وابسته دارد.' }));
  assert.equal(outcome.status, 'error');
  assert.equal(toasts.some(t => t.kind === 'ok'), false);
  assert.deepEqual(toasts.map(t => [t.kind, t.text]), [['error', 'این پروژه موارد وابسته دارد.']]);
});

test('a task that does not say how it went is not a success', async () => {
  const outcome = await runOperation({ kind: 'save' }, answer(undefined as unknown as { ok: boolean }));
  assert.equal(outcome.ok, false);
  assert.equal(toasts.some(t => t.kind === 'ok'), false);
});

test('a lost connection while changing data: the result is uncertain, said so, no success', async () => {
  const outcome = await runOperation({ kind: 'save', errorNotice: false }, answer({ ok: false, code: 'network', message: 'Failed to fetch' }));
  assert.equal(outcome.uncertain, true);
  assert.equal(outcome.message, UNCERTAIN_TEXT);
  assert.equal(toasts.length, 0); // the screen shows it itself (errorNotice: false)
  const read = await runOperation({ kind: 'export', changesData: false }, answer({ ok: false, code: 'network' }));
  assert.equal(read.uncertain, false);
  assert.equal(read.message, NETWORK_TEXT);
});

test('session over and no permission get clear words; the backend reason wins when it gave one', async () => {
  assert.equal((await runOperation({ kind: 'save', errorNotice: false }, answer({ ok: false, code: 'http.401', message: '401 Unauthorized' }))).message, SESSION_TEXT);
  assert.equal((await runOperation({ kind: 'save', errorNotice: false }, answer({ ok: false, code: 'http.403', message: '403 Forbidden' }))).message, FORBIDDEN_TEXT);
  const bare = await runOperation({ kind: 'load', changesData: false, errorNotice: false }, answer({ ok: false, code: 'server.error', message: '500 Internal Server Error' }));
  assert.equal(bare.message, 'خطایی در سرور رخ داد و عملیات انجام نشد. لطفاً دوباره تلاش کنید.');
  const own = await runOperation({ kind: 'approve', errorNotice: false }, answer({ ok: false, code: 'workflow.self_approval', message: 'ارسال‌کننده نمی‌تواند تأییدکننده باشد.' }));
  assert.equal(own.message, 'ارسال‌کننده نمی‌تواند تأییدکننده باشد.');
});

test('a thrown error and a cancel release the operation and its timers', async () => {
  const thrown = await runOperation({ kind: 'save', errorNotice: false }, async (): Promise<{ ok: boolean }> => { throw new Error('boom'); });
  assert.equal(thrown.status, 'error');
  const cancelled = await runOperation({ kind: 'save', errorNotice: false }, async (): Promise<{ ok: boolean }> => { throw new DOMException('stop', 'AbortError'); });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(getActiveOperations().length, 0);
});

test('a quick operation never shows the screen; a slow one does, after the delay', async () => {
  let everVisible = false;
  const stop = subscribeOperations(ops => { if (ops.some(op => op.visible)) everVisible = true; });
  await runOperation({ kind: 'save', delayMs: 80 }, answer({ ok: true }, 10));
  assert.equal(everVisible, false);
  await runOperation({ kind: 'save', delayMs: 20 }, answer({ ok: true }, 80));
  assert.equal(everVisible, true);
  stop();
});

test('concurrent operations: one ending does not hide the other', async () => {
  const slow = runOperation({ kind: 'save', delayMs: 0 }, answer({ ok: true }, 120));
  const quick = runOperation({ kind: 'delete', delayMs: 0 }, answer({ ok: true }, 30));
  await quick;
  await wait(10);
  assert.equal(getActiveOperations().length, 1);
  assert.equal(getActiveOperations()[0].visible, true);
  await slow;
  assert.equal(getActiveOperations().length, 0);
});

test('a double click joins the request on its way: sent once, one notice, same result', async () => {
  let calls = 0;
  const task = async () => { calls++; await wait(40); return { ok: true }; };
  const [first, second] = await Promise.all([
    runOperation({ kind: 'save', key: 'saveRisk(p1|id:r1)' }, task),
    runOperation({ kind: 'save', key: 'saveRisk(p1|id:r1)' }, task)
  ]);
  assert.equal(calls, 1);
  assert.equal(first.ok && second.ok, true);
  assert.equal(toasts.filter(t => t.kind === 'ok').length, 1);
});

test('an operation made of others gives the only success notice', async () => {
  const outcome = await runOperation({ kind: 'submit', successMessage: 'کار واگذار شد.', ownsNotices: true }, async () => {
    await runOperation({ kind: 'update' }, answer({ ok: true }, 5));
    return { ok: true };
  });
  assert.equal(outcome.ok, true);
  assert.deepEqual(toasts.map(t => t.text), ['کار واگذار شد.']);
});

test('withOperations wraps only the listed functions and keeps their results', async () => {
  const ops = {
    saveRisk: async (_p: string, risk: { id?: string }) => ({ ok: true, id: risk.id ?? 'new-id' }),
    readRisks: async () => [1, 2, 3]
  };
  const wrapped = withOperations(ops, { saveRisk: () => ({ kind: 'create', successMessage: false }) });
  assert.equal(wrapped.readRisks, ops.readRisks);
  const saved = await wrapped.saveRisk('p1', {});
  assert.equal(saved.ok, true);
  assert.equal((saved as { id: string }).id, 'new-id');
});

test('progress is only what the task reports (no made-up percentage)', async () => {
  const seen: (number | null)[] = [];
  const stop = subscribeOperations(ops => { if (ops[0]) seen.push(ops[0].progress); });
  await runOperation({ kind: 'import', delayMs: 0 }, async ({ report }) => { await wait(5); report(40); await wait(5); report(100); return { ok: true }; });
  stop();
  assert.equal(seen[0], null);
  assert.ok(seen.includes(40) && seen.includes(100));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalStatusErrorOf } from './approvalStatus';

test('a 404 the backend wrote itself means the item was not found, and trying again does not help', () => {
  const e = approvalStatusErrorOf(404, 'not_found');
  assert.match(e.message, /یافت نشد/); assert.equal(e.retryable, false);
});

test('a 404 from the route (no body of ours) is not reported as "item not found"', () => {
  const e = approvalStatusErrorOf(404, 'http.404');
  assert.match(e.message, /در دسترس نیست/); assert.equal(e.retryable, false);
});

test('forbidden, expired session, server and network failures each have their own text; only the last two may be retried', () => {
  assert.match(approvalStatusErrorOf(403, 'forbidden').message, /مجوز/);
  assert.equal(approvalStatusErrorOf(403, 'forbidden').retryable, false);
  assert.equal(approvalStatusErrorOf(401, 'unauthorized').retryable, false);
  assert.equal(approvalStatusErrorOf(500, 'http.500').retryable, true);
  assert.equal(approvalStatusErrorOf(0, 'network').retryable, true);
});

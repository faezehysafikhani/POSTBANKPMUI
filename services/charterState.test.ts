import test from 'node:test';
import assert from 'node:assert/strict';
import { edited, followBackend } from './charterState';

test('a typed, unsaved value is kept when the backend value arrives', () => {
  // The new agile project: 5 sprints typed, the saved baseline still the form's default 3, the backend's list entry says 3.
  assert.equal(followBackend(5, 3), false);
});

test('an untouched value follows the backend and that becomes the saved value', () => {
  assert.equal(followBackend(3, 3), true);
  assert.equal(followBackend('3', 3), true);
});

test('empty, null and undefined are the same nothing', () => {
  assert.equal(edited(undefined, null), false);
  assert.equal(edited('', undefined), false);
  assert.equal(edited(0, undefined), true);
});

test('changing a value and changing it back is not an edit', () => {
  assert.equal(edited(3, 3), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { isProjectOperational, isTabLocked, ALWAYS_OPEN_TABS } from './projectReadiness';

test('a new project, a saved draft, a sent charter and a rejected one are all NOT operational', () => {
  for (const approvalStatus of ['Draft', 'Pending Approval', 'Rejected'])
    assert.equal(isProjectOperational({ approvalStatus, status: 'Planning' }), false, approvalStatus);
  assert.equal(isProjectOperational({}), false);
  assert.equal(isProjectOperational(null), false);
});

test('the approved charter opens the project, and so does a status past Planning (an approved charter being amended)', () => {
  assert.equal(isProjectOperational({ approvalStatus: 'Approved', status: 'Planning' }), true);
  assert.equal(isProjectOperational({ approvalStatus: 'Pending Approval', status: 'In Progress' }), true);
  assert.equal(isProjectOperational({ approvalStatus: 'Rejected', status: 'On Hold' }), true);
});

test('only the charter and the settings are open before approval; everything else is locked, and nothing is locked after', () => {
  assert.deepEqual([...ALWAYS_OPEN_TABS].sort(), ['charter', 'settings']);
  for (const tab of ['schedule', 'team', 'risks', 'stakeholders', 'status', 'delays', 'docs', 'actions', 'contracts', 'invoices', 'sprints'])
    assert.equal(isTabLocked(tab, false), true, tab);
  assert.equal(isTabLocked('charter', false), false);
  assert.equal(isTabLocked('settings', false), false);
  for (const tab of ['schedule', 'team', 'charter', 'settings', 'sprints'])
    assert.equal(isTabLocked(tab, true), false, tab);
});

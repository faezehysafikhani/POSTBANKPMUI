import test from 'node:test';
import assert from 'node:assert/strict';
import { latestCharterNotice, projectFieldsOfProposed } from './charterRevisions.ts';
import type { BackendCharterRevision } from './backend/projects.ts';

const revision = (status: string, usedWorkflow = true, version = 1): BackendCharterRevision => ({
  id: `r${version}`, versionNumber: version, status, usedWorkflow, submittedByUserId: null, submittedAtUtc: '2026-12-01T00:00:00Z',
  decisionComment: null, decidedByUserId: null, decidedAtUtc: null, decisionStepOrder: null, changes: [], proposed: {}
});

test('the notice is the newest version while it waits, was refused or just got approved through the workflow', () => {
  assert.equal(latestCharterNotice([]), null);
  assert.equal(latestCharterNotice([revision('Pending', true, 2), revision('Rejected', true, 1)])?.versionNumber, 2);
  assert.equal(latestCharterNotice([revision('Rejected')])?.status, 'Rejected');
  assert.equal(latestCharterNotice([revision('Applied')])?.status, 'Applied');
});

test('a change recorded without an approval flow leaves no banner', () => {
  assert.equal(latestCharterNotice([revision('Applied', false)]), null);
  assert.equal(latestCharterNotice([revision('Withdrawn')]), null);
});

test('a refused version goes back into the form with the form\'s own field names', () => {
  const fields = projectFieldsOfProposed(
    { name: 'پروژه', code: 'P1', managerUserId: 'u1', organizationUnitId: 'o1', startDate: '2026-01-01', cost: 7000000000, constraints: 'محدودیت', assumptions: 'مفروضه', goal: null },
    new Map([['o1', 'واحد الف']]));
  assert.equal(fields.projectManagerId, 'u1');
  assert.equal(fields.owningUnit, 'واحد الف');
  assert.equal(fields.cost, 7000000000);
  assert.equal(fields.constraintsAndAssumptions, 'محدودیت\nمفروضه');
  assert.equal(fields.goal, '');
});

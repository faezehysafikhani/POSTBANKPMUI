import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHistory, currentStepLabel, pickRequest } from './model';
import type { BackendApprovalRequest, BackendApprovalStatus } from '../../services/backend/approvalStatus';

const req = (over: Partial<BackendApprovalRequest> = {}): BackendApprovalRequest => ({
  instanceId: 'a', status: 'InProgress', totalSteps: 3, currentStepOrder: 2, submittedByName: 'علی', submittedAtUtc: '2026-01-01T08:00:00Z', workflowScope: 'Project', isLatest: true,
  steps: [{ order: 1, title: 'مدیر', approverName: 'م', state: 'approved', receivedAtUtc: null }, { order: 2, title: 'مالک', approverName: null, state: 'current', receivedAtUtc: null }],
  decisions: [{ stepOrder: 1, result: 'approved', actorName: 'نایب', onBehalfOfName: 'م', comment: 'خوب', decidedAtUtc: '2026-01-01T09:00:00Z' }], ...over
});

test('current step is shown only while in progress', () => {
  assert.deepEqual(currentStepLabel(req()), { order: 2, total: 3 });
  assert.equal(currentStepLabel(req({ status: 'Rejected' })), null);
});
test('history holds only recorded events and shows delegation', () => {
  const h = buildHistory(req());
  assert.equal(h.length, 2);
  assert.match(h[1].actor ?? '', /به نمایندگی از م/);
  assert.equal(h[1].note, 'خوب');
});
test('final approval appears only for an approved request', () => {
  assert.ok(buildHistory(req({ status: 'Approved' })).some(e => e.kind === 'final'));
  assert.ok(!buildHistory(req()).some(e => e.kind === 'final'));
});
test('newest request is picked unless another is asked for', () => {
  const s: BackendApprovalStatus = { projectId: 'p', subjectType: 'Project', subjectId: 'p', requests: [req({ instanceId: 'new' }), req({ instanceId: 'old', isLatest: false })] };
  assert.equal(pickRequest(s)?.instanceId, 'new');
  assert.equal(pickRequest(s, 'old')?.instanceId, 'old');
  assert.equal(pickRequest(null), null);
});

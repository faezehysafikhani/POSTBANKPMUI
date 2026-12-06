import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guidFanOut, oversizedBatches, type TracedRequest } from './networkTrace';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('a request per project (the same route with many ids) is a fan-out, whatever the number of rows', () => {
  for (const rows of [10, 50, 100]) {
    const trace: TracedRequest[] = Array.from({ length: rows }, (_, i) => ({ method: 'GET', path: `/api/project-management/projects/${id(i)}` }));
    assert.deepEqual(guidFanOut(trace), [{ route: 'GET /api/project-management/projects/{id}', distinctIds: rows }]);
  }
});

test('one request for one opened project, or a few batches by kind, is not a fan-out', () => {
  const trace: TracedRequest[] = [
    { method: 'GET', path: `/api/project-management/projects/${id(1)}` },
    { method: 'POST', path: '/api/project-management/risks/for-projects', ids: 4 },
    { method: 'POST', path: '/api/workflow/approval-center/for-subjects', ids: 100 },
    { method: 'POST', path: '/api/workflow/approval-center/for-subjects', ids: 1 }
  ];
  assert.deepEqual(guidFanOut(trace), []);
});

test('a batch that carries more ids than the page needs is reported', () => {
  const trace: TracedRequest[] = [
    { method: 'POST', path: '/api/project-management/risks/for-projects', ids: 127 },
    { method: 'POST', path: '/api/project-management/contracts/for-projects', ids: 4 }
  ];
  assert.deepEqual(oversizedBatches(trace, 4).map(r => r.path), ['/api/project-management/risks/for-projects']);
});

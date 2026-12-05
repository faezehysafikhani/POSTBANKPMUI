import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { BackendPlan } from '../backend/planning';
import { addActivity, applyChangeSet, buildChangeSet, createWorkingCopy, isDirty, isTempId, patchActivity, recalculate, removeActivity, setPredecessor } from './scheduleWorkingCopy';

const fixtures = JSON.parse(readFileSync(new URL('./__fixtures__/serverPlans.json', import.meta.url), 'utf8')) as { name: string; plan: BackendPlan; today: string }[];
const hierarchy = fixtures.find((f) => f.name === 'hierarchy and milestones')!;
const plan: BackendPlan = { ...hierarchy.plan, version: 'v1' };
const named = (n: string) => plan.activities.find((a) => a.name === n)!;

test('an untouched copy has no changes and sends nothing', () => {
    assert.equal(buildChangeSet(createWorkingCopy(plan)), null);
    assert.equal(isDirty(createWorkingCopy(plan)), false);
  });

test('recalculating the untouched copy reproduces the server plan', () => {
    const r = recalculate(createWorkingCopy(plan), hierarchy.today);
    assert.equal(r.error, null);
    assert.equal(r.plan.schedule.projectFinish, plan.schedule.projectFinish);
    assert.ok(Math.abs(r.plan.schedule.actualProgress - plan.schedule.actualProgress) < 0.011);
  });

test('only the changed fields are sent, and a value set back to its original is not a change', () => {
    let c = createWorkingCopy(plan);
    c = patchActivity(c, named('T1').id, { name: 'T1 renamed', durationDays: 9 });
    const set = buildChangeSet(c)!;
    assert.deepEqual(set.body.activities, [{ id: named('T1').id, clientId: null, fields: { name: 'T1 renamed', durationDays: 9 } }]);
    assert.deepEqual(set.counts, { added: 0, changed: 1, removed: 0 });
    assert.equal(set.body.baseVersion, 'v1');

    c = patchActivity(c, named('T1').id, { name: 'T1', durationDays: named('T1').durationDays });
    assert.equal(buildChangeSet(c), null);
  });

test('an edit changes the calculated plan at once (dates, project finish) without any request', () => {
    const before = recalculate(createWorkingCopy(plan), hierarchy.today).plan.schedule;
    const c = patchActivity(createWorkingCopy(plan), named('T1').id, { durationDays: 30 });
    const after = recalculate(c, hierarchy.today).plan.schedule;
    assert.ok(after.projectFinish > before.projectFinish);
  });

test('an activity added gets a temporary id, may be a parent of another new one, and is sent with all its fields', () => {
    let c = createWorkingCopy(plan);
    c = addActivity(c, null, 'Phase 3', 'tmp-a');
    c = addActivity(c, 'tmp-a', 'Task', 'tmp-b');
    c = setPredecessor(c, 'tmp-b', named('T3').id, 0, 1);
    const set = buildChangeSet(c)!;
    assert.equal(set.counts.added, 2);
    assert.deepEqual(set.body.activities.map((a) => a.clientId), ['tmp-a', 'tmp-b']);
    assert.equal(set.body.activities[1].fields!.parentId, 'tmp-a');
    assert.deepEqual(set.body.dependencies, [{ successorId: 'tmp-b', predecessorId: named('T3').id, type: 0, lagDays: 1 }]);
    assert.equal(isTempId('tmp-a'), true);
    assert.equal(recalculate(c, hierarchy.today).error, null);
  });

test('adding and removing the same new activity leaves no trace', () => {
    let c = addActivity(createWorkingCopy(plan), null, 'Oops', 'tmp-x');
    c = addActivity(c, 'tmp-x', 'Oops child', 'tmp-y');
    c = removeActivity(c, 'tmp-x');
    assert.equal(buildChangeSet(c), null);
  });

test('removing an activity removes its sub-activities and links, and sends the real ids', () => {
    const c = removeActivity(createWorkingCopy(plan), named('Phase 1').id);
    const set = buildChangeSet(c)!;
    assert.deepEqual(new Set(set.body.deletedActivityIds), new Set([named('Phase 1').id, named('T1').id, named('T2').id]));
    assert.equal(set.counts.removed, 3);
    assert.ok(c.dependencies.every((d) => ![named('T1').id, named('T2').id].includes(d.predecessorActivityId)));
  });

test('a link loop is reported by the calculation, and the edit stays in the copy', () => {
    let c = createWorkingCopy(plan);
    c = setPredecessor(c, named('T1').id, named('T2').id, 0, 0);
    const r = recalculate(c, hierarchy.today);
    assert.match(String(r.error), /circular/i);
    assert.equal(isDirty(c), true);
  });

test('a refused proposal can be laid back over the plan and gives the same change set', () => {
  let c = createWorkingCopy(plan);
  c = patchActivity(c, named('T1').id, { name: 'Renamed' });
  c = addActivity(c, 'tmp-p', 'Late', 'tmp-q');
  c = addActivity(c, null, 'Phase X', 'tmp-p');
  c = removeActivity(c, named('T2').id);
  const sent = buildChangeSet(c)!.body;
  const restored = applyChangeSet(createWorkingCopy(plan), sent);
  const again = buildChangeSet(restored)!;
  assert.equal(again.counts.added, 2);
  assert.equal(again.counts.removed, 1);
  assert.deepEqual(again.body.activities.find((a) => a.id === named('T1').id)!.fields, { name: 'Renamed' });
});

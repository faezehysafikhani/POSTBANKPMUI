import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { violationsOf, type RecordedRequest } from './networkContract';
import { clearReadCache, readThrough } from './readCache';
import type { ApiResult } from './api';

const src = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const req = (method: string, path: string, ids = 0): RecordedRequest => ({ method, path, ids });

test('the charter of one project reads that project and the lookups, nothing else', () => {
  const trace = [
    req('GET', '/api/project-management/projects/p1'),
    req('GET', '/api/integrations/project-governance/projects/p1/settings'),
    req('POST', '/api/workflow/approval-center/for-subjects', 1),
    req('GET', '/api/project-management/access/feature'),
    req('GET', '/api/identity/users/')
  ];
  assert.deepEqual(violationsOf(['charter'], trace), []);
});

test('an element that has not been opened reads nothing: schedule and risk requests are violations on the charter', () => {
  const trace = [req('POST', '/api/project-management/risks/for-projects', 1), req('GET', '/api/project-management/waterfall/schedule/plan')];
  assert.equal(violationsOf(['charter'], trace).length, 2);
  assert.deepEqual(violationsOf(['charter', 'schedule', 'risks'], trace), []);
});

test('a batch read that carries more than one project is a violation (the all-projects load)', () => {
  const trace = [req('POST', '/api/project-management/risks/for-projects', 11), req('POST', '/api/project-management/waterfall/schedule/plans', 11)];
  assert.equal(violationsOf(['schedule', 'risks'], trace).length, 2);
});

test('the organisation-wide lists are never read by the editor', () => {
  const trace = [
    req('GET', '/api/integrations/project-governance/projects'),
    req('GET', '/api/workflow/approval-center/'),
    req('GET', '/api/project-management/projects')
  ];
  assert.equal(violationsOf(['charter', 'schedule', 'risks'], trace).length, 3);
});

test('code: the editor page asks for its project and its project settings only, never the full loads', () => {
  const app = src('App.tsx');
  const editBranch = app.slice(app.indexOf('if (PROJECT_EDIT_PAGES.has(page))'), app.indexOf("if (page === 'approval_center')"));
  assert.ok(editBranch.includes('ensureProject('), 'the editor reads its own project');
  assert.ok(editBranch.includes('ensureProjectSettings('), 'and its own project settings');
  for (const forbidden of ['ensureLoaded', 'ensureSettings()', 'ensureInbox', 'ensureSummaries', 'loadRegisters']) assert.ok(!editBranch.includes(forbidden), `the editor branch must not call ${forbidden}`);
});

test('code: the approval centre asks for its list in ONE request and loads nothing else on its own', () => {
  const app = src('App.tsx');
  const branch = app.slice(app.indexOf("if (page === 'approval_center')"), app.indexOf('if (!PAGES_WITH_OWN_DATA.has(page))'));
  assert.ok(!/projectsState\.|actionsState\.|governance\./.test(branch), 'no project, action or workflow read is started for it');
  assert.ok(!app.includes("new Set(['approval_center'") && !/FULL_DATA_PAGES = new Set\([^)]*approval_center/.test(app), 'not a full-data page');
  const page = src('pages/UserAndTaskPages.tsx');
  assert.ok(page.includes('approvalCenterItemsApi.list('), 'the page asks the approval list');
  // Only what the list could not describe makes the page read a project / the actions.
  assert.ok(page.includes('leftoverProjects') && page.includes('leftoverActions'), 'fallback only for kinds the list did not describe');
  assert.ok(src('services/backend/approvalStatus.ts').includes("/approval-center/items"), 'one endpoint carries the list');
  assert.ok(app.includes("if (STRATEGY_PAGES.has(page)) strategyState.ensureLoaded();"), 'strategies only for the pages that show them');
});

test('code: the task centre asks for its list in ONE request and loads no project, action, user or delegation list on its own', () => {
  const app = src('App.tsx');
  assert.ok(!/FULL_DATA_PAGES = new Set\([^)]*task_center/.test(app), 'not a full-data page');
  const page = src('pages/UserAndTaskPages.tsx');
  const start = page.indexOf('const centreSequence');
  const body = page.slice(start, page.indexOf('usePageDataOperation(\'page.task_center\''));
  assert.ok(body.includes('taskCenterApi.list('), 'the page asks the task centre list');
  assert.ok(!/ensureLoaded|ensureAll|loadDelegations|ensureProject|for-projects/.test(body), 'nothing else is read when the page opens');
  assert.ok(page.includes('claimTaskCenter'), 'the menu number comes from the same answer, not a second request');
  assert.ok(src('services/backend/taskCenter.ts').includes('/api/project-management/task-center'), 'one endpoint carries the list');
});

test('code: opening a tab does not read the approvals inbox; only a possible substitute does', () => {
  const page = src('pages/ProjectPages.tsx');
  const tabEffect = page.slice(page.indexOf('const sections: ProjectSection[] = TAB_SECTIONS'), page.indexOf('/** Runs a register change'));
  assert.ok(!tabEffect.includes('ensureInbox'), 'the tab effect must not read the inbox');
  assert.ok(page.includes('needsInboxRef'), 'the inbox is read on demand');
});

test('code: project settings are read per project and saved in ONE request', () => {
  const gov = src('directory/GovernanceContext.tsx');
  assert.ok(gov.includes('loadOneProjectSettings'), 'read per project');
  const update = gov.slice(gov.indexOf('updateProjectSettings: async'));
  assert.ok(update.slice(0, 1800).includes('projectSettingsApi.update('), 'the save is one call');
  assert.ok(!update.slice(0, 1800).includes('await governanceApi') && !update.slice(0, 1800).includes('workflowSettingsApi'), 'no section is saved on its own');
  assert.ok(!gov.includes('saveProjectWorkflow') && !gov.includes('saveProjectSettings'), 'the per-section savers are gone');
  const tab = src('components/ProjectSettingsTab.tsx');
  assert.ok(!tab.includes('onClick: handleSave,'), 'no save button inside the settings sections');
  assert.ok(!tab.includes('governance.saveProject'), 'the tab never saves a section by itself');
});

test('code: the project-roles probe asks the feature switch first instead of reading a 404 per project', () => {
  const access = src('services/backend/projectAccess.ts');
  assert.ok(access.indexOf('/feature') < access.indexOf('/me`)'));
});

test('the schedule plan asked twice in a moment is one request', async () => {
  clearReadCache();
  let calls = 0;
  const fetcher = async (): Promise<ApiResult<string>> => { calls++; return { ok: true, value: 'plan' }; };
  const url = '/api/project-management/waterfall/schedule/plan?projectId=p1';
  await readThrough('GET', url, undefined, 'me', fetcher);
  await readThrough('GET', url, undefined, 'me', fetcher);
  assert.equal(calls, 1);
});

test('project A and project B are different questions (nothing of A answers B)', async () => {
  clearReadCache();
  let calls = 0;
  const fetcher = async (): Promise<ApiResult<string>> => { calls++; return { ok: true, value: 'x' }; };
  await readThrough('GET', '/api/project-management/waterfall/schedule/plan?projectId=A', undefined, 'me', fetcher);
  await readThrough('GET', '/api/project-management/waterfall/schedule/plan?projectId=B', undefined, 'me', fetcher);
  assert.equal(calls, 2);
});

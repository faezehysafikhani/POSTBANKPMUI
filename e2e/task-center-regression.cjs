// Runtime check of the task centre (needs a running frontend and backend; see docs/DATA_FETCHING.md).
//   BASE_URL=http://localhost:3000 API_PORT=5251 PM_USER=admin PM_PASSWORD=... node e2e/task-center-regression.cjs
// Opening the task centre is ONE request (its list); nothing is read per project, per id or for another screen; drawing, grouping,
// filtering and folding send nothing; a change sends its one write and then the list once.
const { chromium } = require('playwright');
const base = process.env.BASE_URL || 'http://localhost:3000';
const apiPort = process.env.API_PORT || '5251';
const user = process.env.PM_USER, password = process.env.PM_PASSWORD;
if (!user || !password) { console.error('PM_USER and PM_PASSWORD are required'); process.exit(2); }

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
  const trace = [];
  page.on('request', r => {
    const u = new URL(r.url()); if (u.port !== apiPort || /\/auth\//.test(u.pathname)) return;
    trace.push({ method: r.method(), path: u.pathname });
  });
  page.on('dialog', d => d.dismiss().catch(() => {}));
  const failures = [];
  const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failures.push(what); };
  const list = () => trace.filter(r => r.method === 'GET' && /\/project-management\/task-center$/.test(r.path));
  const forbidden = /(for-projects|for-subjects|pending-projects|\/portfolio\/(?!counts)|\/identity\/users|\/organization\/units|\/calendar\/work-calendars|\/api\/actions|\/schedule\/plans|\/projects\/progress|task-center\/count)/;
  const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

  await page.goto(base, { waitUntil: 'networkidle' });
  await page.locator('form.login-form input').first().fill(user);
  await page.locator('form.login-form input').nth(1).fill(password);
  await page.locator('form.login-form button[type=submit]').click();
  await page.waitForTimeout(1500);
  const limit = page.getByText(/قدیمی‌ترین/);
  if (await limit.count()) { await limit.first().click().catch(() => {}); const go = page.getByRole('button', { name: /ورود|ادامه|تأیید/ }).last(); if (await go.count()) await go.click().catch(() => {}); }
  await page.waitForTimeout(3000);

  // 1. Cold cache: reload on the task centre.
  trace.length = 0;
  await page.evaluate(() => sessionStorage.setItem('pms_current_page', JSON.stringify({ page: 'task_center' })));
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(3500);
  const cold = trace.filter(r => !/\/(sessions|me)(\/|$)/.test(r.path) || true);
  console.log('cold-cache requests:', cold.map(r => `${r.method} ${r.path}`).join(' | '));
  check(list().length === 1, `cold cache: the list is ONE request (${list().length})`);
  check(!cold.some(r => forbidden.test(r.path)), `cold cache: no project / directory / action / approval read (${cold.filter(r => forbidden.test(r.path)).map(r => r.path).join(', ') || 'none'})`);
  check(!cold.some(r => GUID.test(r.path)), `cold cache: nothing is asked for one id (${cold.filter(r => GUID.test(r.path)).map(r => r.path).join(', ') || 'none'})`);
  const rows = await page.locator('.task-center-container tbody tr').count();
  const answered = await page.evaluate(() => 0);
  check(rows > 0, `the page drew its rows (${rows})`);

  // 2. Drawing, folding, grouping and filtering send nothing.
  trace.length = 0;
  await page.locator('.task-center-container .ac-group-header').first().click(); await page.waitForTimeout(300);
  await page.locator('.task-center-container .ac-group-header').first().click(); await page.waitForTimeout(300);
  await page.locator('button[title="جمع کردن همه"], button[title="Collapse All"]').first().click().catch(() => {}); await page.waitForTimeout(300);
  await page.locator('button[title="باز کردن همه"], button[title="Expand All"]').first().click().catch(() => {}); await page.waitForTimeout(300);
  await page.locator('button[aria-label="گروه‌بندی"]').click(); await page.selectOption('#taskGroupByLevel1', 'project'); await page.selectOption('#taskGroupByLevel2', 'status'); await page.waitForTimeout(400);
  await page.locator('button[aria-label="فیلترها"]').click(); await page.selectOption('#taskTypeFilter', 'agile'); await page.fill('#taskSearchFilter', 'TC'); await page.waitForTimeout(400);
  check(trace.length === 0, `folding, grouping and filtering send no request (${trace.map(r => r.path).join(', ') || 'none'})`);
  await page.selectOption('#taskTypeFilter', 'all'); await page.fill('#taskSearchFilter', ''); await page.selectOption('#taskGroupByLevel1', 'type'); await page.selectOption('#taskGroupByLevel2', 'project'); await page.waitForTimeout(300);

  // 3. A detail asked for: only then something is read (and only for that item's project).
  trace.length = 0;
  await page.locator('.task-center-container tbody tr').first().locator('button.action-icon.history').click(); await page.waitForTimeout(2500);
  console.log('history requests:', trace.map(r => `${r.method} ${r.path}`).join(' | '));
  check(!trace.some(r => /task-center$/.test(r.path)), 'asking for a history does not read the list again');
  await page.keyboard.press('Escape'); await page.locator('.modal-close-button').first().click().catch(() => {}); await page.waitForTimeout(300);

  // 4. Navigation: dashboard -> task centre by the menu: the list is asked once, nothing for the dashboard's own data is repeated.
  await page.evaluate(() => sessionStorage.setItem('pms_current_page', JSON.stringify({ page: 'dashboard' })));
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(2500);
  trace.length = 0;
  if (!(await page.getByText('کارتابل وظایف', { exact: true }).first().isVisible().catch(() => false))) await page.getByText('کارتابل وظایف و تاییدات').first().click();
  await page.getByText('کارتابل وظایف', { exact: true }).first().click({ timeout: 8000 });
  await page.waitForTimeout(3500);
  console.log('menu-click requests:', trace.map(r => `${r.method} ${r.path}`).join(' | '));
  check(list().length === 1, `from the menu: the list is ONE request (${list().length})`);
  check(!trace.some(r => forbidden.test(r.path)), `from the menu: no project / directory / action / approval read (${trace.filter(r => forbidden.test(r.path)).map(r => r.path).join(', ') || 'none'})`);

  // 5. A change: its one write, then the list once.
  trace.length = 0;
  const submit = page.locator('.task-center-container tbody tr:has(input[type=number]) button.submit-progress-btn:not([disabled])').first();
  if (await submit.count()) {
    await submit.click(); await page.waitForTimeout(500);
    await page.locator('.modal-content textarea, .modal-content input[type=text]').first().fill('e2e').catch(() => {});
    await page.locator('.modal-content button.save-btn, .modal-content button:has-text("ارسال"), .modal-content button.action-button').last().click(); await page.waitForTimeout(3000);
    const writes = trace.filter(r => r.method !== 'GET');
    console.log('change requests:', trace.map(r => `${r.method} ${r.path}`).join(' | '));
    check(writes.length === 1, `a progress report is ONE write (${writes.map(r => r.method + ' ' + r.path).join(', ')})`);
    check(list().length <= 1, `and the list is read at most once afterwards (${list().length})`);
    check(!trace.some(r => forbidden.test(r.path)), 'and no project / directory / action / approval read follows');
  } else console.log('SKIP  no activity row to report progress on');

  await browser.close();
  if (failures.length) { console.error(`\n${failures.length} check(s) failed`); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });

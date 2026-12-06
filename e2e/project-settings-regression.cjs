// Runtime check of the unified project-settings save (needs a running frontend and backend; see docs/DATA_FETCHING.md).
//   BASE_URL=http://localhost:3000 API_PORT=5251 PM_USER=admin PM_PASSWORD=... PROJECT_ID=<waterfall project id> node e2e/project-settings-regression.cjs
// Editing the settings sends nothing; the toolbar's «به‌روزرسانی پروژه» sends exactly ONE request for everything changed, none when
// nothing changed or the values are invalid, and no section has a save button of its own.
const { chromium } = require('playwright');
const base = process.env.BASE_URL || 'http://localhost:3000';
const apiPort = process.env.API_PORT || '5251';
const { PM_USER: user, PM_PASSWORD: password, PROJECT_ID: projectId } = process.env;
if (!user || !password || !projectId) { console.error('PM_USER, PM_PASSWORD and PROJECT_ID are required'); process.exit(2); }

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
  const trace = [];
  page.on('request', r => {
    const u = new URL(r.url()); if (u.port !== apiPort || /\/auth\//.test(u.pathname)) return;
    trace.push({ method: r.method(), path: u.pathname });
  });
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.locator('form.login-form input').first().fill(user);
  await page.locator('form.login-form input').nth(1).fill(password);
  await page.locator('form.login-form button[type=submit]').click();
  await page.waitForTimeout(1500);
  const limit = page.getByText(/قدیمی‌ترین/);
  if (await limit.count()) { await limit.first().click().catch(() => {}); const go = page.getByRole('button', { name: /ورود|ادامه|تأیید/ }).last(); if (await go.count()) await go.click().catch(() => {}); }
  await page.waitForTimeout(2500);
  await page.evaluate(id => sessionStorage.setItem('pms_current_page', JSON.stringify({ page: 'create_waterfall_details', context: { projectId: id, type: 'waterfall', from: 'portfolio' } })), projectId);
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(2500);
  await page.locator('button', { hasText: /^\s*تنظیمات پروژه\s*$/ }).first().click(); await page.waitForTimeout(2500);

  const failures = [];
  const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failures.push(what); };
  const writes = () => trace.filter(r => r.method !== 'GET');
  const settingsWrites = () => writes().filter(r => /\/settings(\/|$)/.test(r.path));
  const update = () => page.locator('[data-toolbar-tab="settings"] [data-toolbar-action="save"]').first().click();

  // Open every section.
  const headers = page.locator('.project-settings-tab > .card > div:first-child');
  for (let i = 0; i < await headers.count(); i++) await headers.nth(i).click().catch(() => {});
  await page.waitForTimeout(500);
  check(await page.locator('.project-settings-tab .save-btn').count() === 0, 'no section has a save button of its own');

  // Editing sends nothing.
  trace.length = 0;
  const boxes = page.locator('.project-settings-tab input[type=checkbox]');
  const first = boxes.first(); const before = await first.isChecked();
  await first.click();
  await page.selectOption('#weightingType', 'combined'); await page.waitForTimeout(300);
  await page.fill('#timeWeightFactor', '50');
  check(trace.length === 0, `editing sends no request (${trace.length})`);

  // Invalid (combined, total != 100): nothing is sent.
  await update(); await page.waitForTimeout(800);
  check(settingsWrites().length === 0 && writes().length === 0, `invalid values send no save (${writes().length})`);

  // The message is a dialog of the app; the draft stays behind it.
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  const dialogButton = page.locator('#tmpb-portal-root button').last();
  if (await page.locator('#tmpb-portal-root .fixed').count()) await dialogButton.click().catch(() => {});
  await page.waitForTimeout(300);

  // Fix, switch between project tabs and back: the draft stays.
  await page.fill('#timeWeightFactor', '34'); await page.fill('#costWeightFactor', '33'); await page.fill('#complexityWeightFactor', '33');
  trace.length = 0;
  await page.locator('button', { hasText: /^\s*منشور پروژه\s*$/ }).first().click().catch(() => {}); await page.waitForTimeout(800);
  await page.locator('button', { hasText: /^\s*تنظیمات پروژه\s*$/ }).first().click(); await page.waitForTimeout(1500);
  await headers.nth(1).click().catch(() => {});   // the sections are closed again; open the one with the checkboxes
  await page.waitForTimeout(500);
  const kept = (await page.locator('.project-settings-tab input[type=checkbox]').first().isChecked()) === !before;
  check(kept, 'the unsaved change survived leaving the tab and coming back');
  check(writes().length === 0, `switching tabs sends no write (${writes().length})`);

  // One update, one request.
  trace.length = 0;
  await update(); await page.waitForTimeout(2500);
  const puts = writes();
  check(puts.length === 1 && puts[0].method === 'PUT' && new RegExp(`/projects/${projectId}/settings$`).test(puts[0].path), `one update request (${puts.map(r => r.method + ' ' + r.path).join(', ')})`);
  check(!trace.some(r => /(for-projects|\/schedule\/plan|portfolio\/projects)/.test(r.path)), 'no global reload after the save');

  // Nothing changed: nothing is sent.
  trace.length = 0;
  await update(); await page.waitForTimeout(1000);
  check(writes().length === 0, `update without changes sends nothing (${writes().length})`);

  // Persisted.
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(2500);
  await page.locator('button', { hasText: /^\s*تنظیمات پروژه\s*$/ }).first().click(); await page.waitForTimeout(2000);
  for (let i = 0; i < await headers.count(); i++) await headers.nth(i).click().catch(() => {});
  await page.waitForTimeout(500);
  check(await page.inputValue('#weightingType') === 'combined', 'the weighting survived a browser refresh');
  await browser.close();
  if (failures.length) { console.error('FAILED:', failures); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });

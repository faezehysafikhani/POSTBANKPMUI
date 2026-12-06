// Runtime network regression for the project-management screens (needs a running frontend and backend; see docs/DATA_FETCHING.md).
//   BASE_URL=http://localhost:3000 API_PORT=5251 PM_USER=admin PM_PASSWORD=... node e2e/network-regression.cjs
// It opens the approval centre with a cold cache and fails when the requests grow per record: a route asked for with many
// different ids, or a batch that carries more projects than the approval centre was told have something waiting.
const { chromium } = require('playwright');
const base = process.env.BASE_URL || 'http://localhost:3000';
const apiPort = process.env.API_PORT || '5251';
const user = process.env.PM_USER, password = process.env.PM_PASSWORD;
if (!user || !password) { console.error('PM_USER and PM_PASSWORD are required'); process.exit(2); }

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext()).newPage();
  const trace = [];
  let pendingProjects = null;
  page.on('request', r => {
    const u = new URL(r.url()); if (u.port !== apiPort || /\/auth\//.test(u.pathname)) return;
    let ids = 0; try { const b = JSON.parse(r.postData() || '{}'); ids = (b.projectIds || b.subjectIds || b.ids || []).length; } catch { /* no body */ }
    trace.push({ method: r.method(), path: u.pathname, ids });
  });
  page.on('response', async r => {
    if (/approval-center\/pending-projects$/.test(r.url())) { try { pendingProjects = (await r.json()).length; } catch { /* ignore */ } }
  });
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.locator('form.login-form input').first().fill(user);
  await page.locator('form.login-form input').nth(1).fill(password);
  await page.locator('form.login-form button[type=submit]').click();
  await page.waitForTimeout(1500);
  // The session limit dialog: sign the oldest session out and continue.
  const limit = page.getByText(/قدیمی‌ترین/);
  if (await limit.count()) { await limit.first().click().catch(() => {}); const go = page.getByRole('button', { name: /ورود|ادامه|تأیید/ }).last(); if (await go.count()) await go.click().catch(() => {}); }
  await page.waitForTimeout(3000);
  trace.length = 0;
  await page.evaluate(() => sessionStorage.setItem('pms_current_page', JSON.stringify({ page: 'approval_center' })));
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(4000);
  await browser.close();

  const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
  const routes = new Map();
  for (const r of trace) { const f = r.path.match(GUID); if (!f) continue; const k = `${r.method} ${r.path.replace(GUID, '{id}')}`; (routes.get(k) || routes.set(k, new Set()).get(k)); f.forEach(i => routes.get(k).add(i.toLowerCase())); }
  const fanOut = [...routes].filter(([, s]) => s.size >= 3);
  const detailBatches = trace.filter(r => r.method === 'POST' && /\/(for-projects|plans|progress|members\/for-projects)$/.test(r.path) && !/for-subjects/.test(r.path));
  // Never asked which projects need details: the details of every project were read.
  const oversized = pendingProjects === null ? detailBatches.filter(r => r.ids > 1) : detailBatches.filter(r => r.ids > Math.max(pendingProjects, 1));
  // The approval centre is ONE request: its list. Nothing may be asked per project or per id for a list the backend can describe.
  const lists = trace.filter(r => r.method === 'GET' && /approval-center\/items$/.test(r.path)).length;
  const fanOutBatches = trace.filter(r => r.method === 'POST' && /\/for-projects$/.test(r.path) && r.ids > 0);
  console.log(`approvalListRequests=${lists} idBatches=${fanOutBatches.length}`);
  console.log(`requests=${trace.length} pendingProjects=${pendingProjects} fanOut=${fanOut.length} oversizedBatches=${oversized.length}`);
  if (trace.length === 0) { console.error('no request was recorded: the sign-in did not complete'); process.exit(2); }
  if (lists !== 1 || fanOutBatches.length || fanOut.length || oversized.length) { console.error(JSON.stringify({ lists, fanOutBatches, fanOut: fanOut.map(([k, s]) => [k, s.size]), oversized }, null, 1)); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });

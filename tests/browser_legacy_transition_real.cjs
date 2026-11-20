// Replay verified deployed 0033 assets, then refresh into the current frontend.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require('playwright');
const origin = process.env.BOTEN_E2E_SITE_ORIGIN;
assert.equal(new URL(origin).hostname, '127.0.0.1');
const fixture = JSON.parse(fs.readFileSync(process.env.BOTEN_E2E_FIXTURE));
const legacy = process.env.BOTEN_E2E_LEGACY_WEB;
const report = { checks: [], legacyHashes: {}, pageErrors: [], externalRequests: [] };
const files = ['index.html', 'js/auth.js', 'js/cart.js', 'js/language.js', 'js/share-viewer.js', 'css/components.css'];
for (const name of files) {
  const bytes = fs.readFileSync(path.join(legacy, name));
  report.legacyHashes[name] = crypto.createHash('sha256').update(bytes).digest('hex');
}
// Reject accidental reuse of a current script that would bypass the transition test.
assert.equal(report.legacyHashes['js/cart.js'], 'abf4644030a31057b66189161cbf26e117600ea16a6550974c00de4e825bb3dd');
assert.equal(report.legacyHashes['js/auth.js'], '7c27ba0c36cd2f1bd2861ee3e3d1bc8ec26629cbe2dacf146537820ed18af0cb');
let browser;
(async () => {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  report.browserVersion = browser.version();
  for (const language of ['zh', 'en']) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    context.setDefaultTimeout(15000);
    let old = true;
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { report.externalRequests.push(url.href); return route.abort(); }
      const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (old && files.includes(name)) return route.fulfill({ path: path.join(legacy, name) });
      return route.continue();
    });
    await context.addInitScript(lang => localStorage.setItem('boten-language', lang), language);
    const page = await context.newPage();
    page.on('pageerror', error => report.pageErrors.push(error.message));
    await page.goto(origin + '/?auth=login');
    await page.locator('#auth-tab-email').click();
    await page.locator('#auth-email').fill(fixture.users.customer.email);
    await page.locator('#auth-password').fill(fixture.password);
    await page.locator('#auth-submit').click();
    await page.locator('#auth-dialog').waitFor({ state: 'hidden' });
    const login = await context.request.post(origin + '/api/v1/auth/login', { data: { identifier: fixture.users.customer.email, password: fixture.password } });
    assert.equal(login.status(), 200);
    const headers = { Authorization: 'Bearer ' + (await login.json()).session.token };
    const readCart = async () => (await context.request.get(origin + '/api/v1/cart/catalog-items', { headers })).json();
    // Re-seed only the synthetic row removed by the previous language case.
    if (!(await readCart()).items.length) {
      const seeded = await context.request.post(origin + '/api/v1/cart/catalog-items', { headers, data: { option_id: 'journey-tool', quantity: 2, idempotency_key: 'compat-' + language } });
      assert.equal(seeded.status(), 201);
      await page.reload();
    }
    const before = await readCart();
    await page.locator('#cart-toggle').click();
    async function remove() {
      await page.locator('[data-delete-catalog-group=tools]').click();
      const response = page.waitForResponse(r => r.url().endsWith('/cart/batch-archive') && r.request().method() === 'POST');
      await page.locator('.cart-confirm-dialog button[value=confirm]').click();
      return response;
    }
    const rejected = await remove();
    assert.equal(rejected.status(), 409);
    assert.equal((await rejected.json()).error.code, 'CART_ARCHIVE_VERSION_REQUIRED');
    assert(rejected.request().postDataJSON().items.every(item => item.version === undefined));
    await page.locator('#cart-operation-status').filter({ hasText: language === 'zh' ? '刷新' : 'Refresh' }).waitFor();
    assert.deepEqual(await readCart(), before);
    await page.screenshot({ path: path.join(process.env.BOTEN_E2E_OUTPUT, 'legacy-' + language + '.png') });
    report.checks.push(language + '-old-request-safe-refresh-hint');
    old = false;
    await page.reload();
    await page.locator('#cart-toggle').click();
    const removed = await remove();
    assert.equal(removed.status(), 200);
    assert(removed.request().postDataJSON().items.every(item => Number.isInteger(item.version)));
    assert.equal((await readCart()).items.length, 0);
    report.checks.push(language + '-refreshed-page-versioned-delete');
    await context.close();
  }
  assert.deepEqual(report.pageErrors, []);
  assert.deepEqual(report.externalRequests, []);
  console.log(JSON.stringify(report));
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (browser) await browser.close();
  fs.writeFileSync(path.join(process.env.BOTEN_E2E_OUTPUT, 'results.json'), JSON.stringify(report, null, 2));
});

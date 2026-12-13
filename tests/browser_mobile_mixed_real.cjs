// Desktop/mobile viewport matrix, with real DOM, immutable delivery and PDF exports.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const origin = process.env.BOTEN_E2E_SITE_ORIGIN;
const url = new URL(origin);
assert(url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port);
const fixture = JSON.parse(fs.readFileSync(process.env.BOTEN_E2E_FIXTURE, 'utf8'));
const output = process.env.BOTEN_E2E_OUTPUT;
const report = { cases: [], pageErrors: [], externalRequests: [] };
let browser;
const contains = (locator, text) => locator.filter({ hasText: text }).waitFor();
async function bounds(page, selector) {
  const dimensions = await page.locator(selector).evaluate(el => {
    const rect = el.getBoundingClientRect();
    return { left: rect.left, right: rect.right, width: innerWidth, scroll: document.documentElement.scrollWidth };
  });
  assert(dimensions.left >= -1 && dimensions.right <= dimensions.width + 1, `${selector}: ${JSON.stringify(dimensions)}`);
  assert(dimensions.scroll <= dimensions.width + 1, `horizontal page overflow: ${JSON.stringify(dimensions)}`);
}
(async () => {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  report.browserVersion = browser.version();
  for (const language of ['zh', 'en']) for (const width of [1440, 393, 320]) {
    const name = `${language}-${width}`;
    const quote = fixture.quotes[name];
    const context = await browser.newContext({ viewport: { width, height: width === 1440 ? 1000 : 844 }, hasTouch: width < 500, isMobile: width < 500, serviceWorkers: 'block', acceptDownloads: true });
    context.setDefaultTimeout(12000);
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      report.externalRequests.push(route.request().url()); return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => report.pageErrors.push(error.message));
    page.on('dialog', dialog => void dialog.accept());
    try {
      await page.goto(origin + '/?auth=login');
      await page.locator('#auth-tab-email').click();
      await page.locator('#auth-email').fill(fixture.users.customer.email);
      await page.locator('#auth-password').fill(fixture.password);
      await page.locator('#auth-submit').click();
      await page.locator('#auth-dialog').waitFor({ state: 'hidden' });
      const activeLanguage = await page.evaluate(() => localStorage.getItem('boten-language') || 'zh');
      if (activeLanguage !== language) {
        await page.locator('#language-switcher button').click();
      }
      await bounds(page, '#language-switcher');
      await page.goto(origin + '/account/#my-quotes');
      await page.waitForFunction(lang => document.documentElement.lang.startsWith(lang), language);
      await contains(page.locator('#profile-quotes-title'), language === 'en' ? 'My Quotations' : '我的报价单');
      await page.locator(`[data-open-quote="${quote.id}"]`).click();
      const dialog = page.locator('#profile-business-dialog');
      await dialog.waitFor({ state: 'visible' });
      await dialog.locator('.profile-detail-row').first().waitFor();
      const itemGroup = dialog.locator('.profile-detail-group').filter({has:page.locator('.profile-quote-total')});
      assert.equal(await itemGroup.locator('.profile-detail-row').count(), quote.items.length);
      await contains(dialog, '3,060.00');
      await bounds(page, '#profile-business-dialog');
      await page.screenshot({ path: path.join(output, `customer-${name}.png`), fullPage: true });
      await page.locator('#profile-business-dialog-close').click();
      await page.locator('[data-account-panel=account-security]').click();
      await page.locator('#profile-current-password').fill('WrongPassword1');
      await page.locator('#profile-new-password').fill('NextPassword123');
      await page.locator('#profile-confirm-password').fill('NextPassword123');
      await page.locator('#profile-password-submit').click();
      await contains(page.locator('#profile-password-status'), language === 'en' ? 'attempts remaining' : '还可尝试');
      await bounds(page, '#profile-password-form');
      // A successful sensitive check in the isolated API resets this synthetic account's counter.
      // Do not alter the account: use the real contact endpoint with the unchanged email.
      const login = await context.request.post(origin + '/api/v1/auth/login', { data: { identifier: fixture.users.customer.email, password: fixture.password } });
      const token = (await login.json()).session.token;
      const reset = await context.request.patch(origin + '/api/v1/auth/profile/contact', { headers: { Authorization: 'Bearer ' + token }, data: { email: fixture.users.customer.email, current_password: fixture.password } });
      assert.equal(reset.status(), 200);

      await page.goto(origin + '/admin/');
      await page.locator('#login-identifier').fill(fixture.users.a.email);
      await page.locator('#login-password').fill(fixture.password);
      await page.locator('#login-form button[type=submit]').click();
      await page.locator('#admin-app').waitFor({ state: 'visible' });
      if (width < 500) await page.locator('#menu-button').click();
      await page.locator('[data-view=quotes]').click();
      await page.locator(`[data-edit-quote="${quote.id}"]`).click();
      const editor = page.locator('.quote-editor-dialog[open]');
      await editor.locator('.quote-edit-row').first().waitFor();
      assert.equal(await editor.locator('.quote-edit-row').count(), quote.items.length);
      await bounds(page, '.quote-editor-dialog[open]');
      await editor.locator('[name=title]').fill(`Edited ${name}`);
      await page.screenshot({ path: path.join(output, `editor-${name}.png`), fullPage: true });
      await editor.locator('button[value=save]').click();
      await editor.waitFor({ state: 'detached' });
      const salesLogin = await context.request.post(origin + '/api/v1/auth/login', { data: { identifier: fixture.users.a.email, password: fixture.password } });
      const headers = { Authorization: 'Bearer ' + (await salesLogin.json()).session.token };
      const saved = await (await context.request.get(origin + '/api/v1/quotes/' + quote.id, { headers })).json();
      assert.equal(saved.title, `Edited ${name}`); assert.equal(saved.total_price, quote.total_price);
      assert.deepEqual(saved.items.map(i => [i.line_id, i.kind, i.parent_device_key, i.quantity, i.price]), quote.items.map(i => [i.line_id, i.kind, i.parent_device_key, i.quantity, i.price]));
      if (width === 1440) for (const layout of ['text', 'illustrated']) {
        const row = page.locator('#quotes-table tr').filter({ has: page.locator(`[data-export-quote="${quote.id}"]`) });
        if (!await row.locator('details').evaluate(el => el.open)) await row.locator('summary').click();
        await row.locator('[data-export-quote]').click();
        const options = page.locator('.pdf-language-dialog');
        await options.locator(`[name=language][value=${language}]`).check();
        await options.locator(`[name=layout][value=${layout}]`).check();
        const download = page.waitForEvent('download');
        await options.locator('button[value=export]').click();
        await (await download).saveAs(path.join(output, `mixed-${language}-${layout}.pdf`));
      }
      report.cases.push({ name, passed: true, lines: quote.items.length }); console.log('PASS', name);
    } catch (error) {
      report.cases.push({ name, passed: false, error: String(error) });
      await page.screenshot({ path: path.join(output, `failure-${name}.png`), fullPage: true }).catch(() => {});
      throw error;
    } finally { await context.close(); }
  }
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.externalRequests, []);
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (browser) await browser.close();
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2));
});

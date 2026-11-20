// Real customer -> sales -> customer -> administrator flow on synthetic local data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const origin = process.env.BOTEN_E2E_SITE_ORIGIN;
const target = new URL(origin);
assert(target.hostname === '127.0.0.1' && target.protocol === 'http:' && target.port);
const fixture = JSON.parse(fs.readFileSync(process.env.BOTEN_E2E_FIXTURE, 'utf8'));
const output = process.env.BOTEN_E2E_OUTPUT;
const report = { checks: [], pageErrors: [], externalRequests: [] };
let browser, context;
const passed = name => { report.checks.push(name); console.log('PASS', name); };
const contains = (locator, text) => locator.filter({ hasText: text }).waitFor();
const editor = page => page.locator('.quote-editor-dialog[open]');
async function admin(page, name) {
  await page.goto(origin + '/admin/');
  await page.locator('#login-identifier').fill(fixture.users[name].email);
  await page.locator('#login-password').fill(fixture.password);
  await page.locator('#login-form button[type=submit]').click();
  await page.locator('#admin-app').waitFor({ state: 'visible' });
}
async function get(name, endpoint) {
  const login = await context.request.post(origin + '/api/v1/auth/login', { data: { identifier: fixture.users[name].email, password: fixture.password } });
  assert.equal(login.status(), 200);
  const response = await context.request.get(origin + '/api/v1' + endpoint, { headers: { Authorization: 'Bearer ' + (await login.json()).session.token } });
  assert.equal(response.status(), 200, endpoint);
  return response.json();
}
async function menu(page, quoteId, attribute) {
  const row = page.locator('#quotes-table tr').filter({ has: page.locator(`[data-quote-history="${quoteId}"]`) });
  if (!await row.locator('details').evaluate(el => el.open)) await row.locator('summary').click();
  await row.locator(`[${attribute}="${quoteId}"]`).click();
}
(async () => {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  report.browserVersion = browser.version();
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', acceptDownloads: true });
  context.setDefaultTimeout(15000);
  const wechat = await context.request.get(origin + '/api/v1/auth/wechat/available');
  assert(wechat.ok());
  assert.equal((await wechat.json()).enabled, false);
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    report.externalRequests.push(route.request().url()); return route.abort();
  });
  async function page() {
    const result = await context.newPage();
    result.on('pageerror', error => report.pageErrors.push(error.message));
    result.on('dialog', dialog => void dialog.accept());
    return result;
  }
  const customer = await page();
  await customer.goto(origin + '/?auth=login');
  await customer.locator('#auth-tab-email').click();
  await customer.locator('#auth-email').fill(fixture.users.customer.email);
  await customer.locator('#auth-password').fill(fixture.password);
  await customer.locator('#auth-submit').click();
  await customer.locator('#auth-dialog').waitFor({ state: 'hidden' });
  await customer.locator('#cart-toggle').click();
  await customer.locator('#cart-share-export').click();
  await customer.locator('.cart-share-note-dialog textarea').fill('Synthetic journey share');
  const shareResponse = customer.waitForResponse(r => r.url().endsWith('/cart/share') && r.request().method() === 'POST');
  await customer.locator('.cart-share-note-dialog button[value=share]').click();
  const share = await (await shareResponse).json();
  await contains(customer.locator('#share-code'), share.code);
  await customer.locator('#share-close').click();
  await customer.locator('#cart-toggle').click();
  await customer.locator('#cart-inquiry').click();
  const inquiryResponse = customer.waitForResponse(r => r.url().endsWith('/customer/inquiries/cart') && r.request().method() === 'POST');
  const inquiryContact = customer.locator('.inquiry-dialog[open]');
  await inquiryContact.locator('[name=display_name]').fill('Journey inquiry contact');
  await inquiryContact.locator('[name=phone_country]').selectOption('US');
  await inquiryContact.locator('[name=phone]').fill('2025550186');
  await inquiryContact.locator('[name=email]').fill('');
  await customer.locator('.inquiry-dialog button[value=submit]').click();
  const inquiry = await (await inquiryResponse).json();
  assert(inquiry.id && inquiry.inquiry_number);
  await contains(customer.locator('.inquiry-dialog-status'), inquiry.inquiry_number);
  report.inquiryId = inquiry.id; report.shareCode = share.code;
  passed('customer-cart-share-and-inquiry-submission');

  const sales = await page(); await admin(sales, 'a');
  await sales.locator('[data-view=inquiries]').click();
  await sales.locator('#inquiry-query').fill('(202) 555-0186');
  await sales.locator('#inquiry-filter-form button[type=submit]').click();
  const inquiryRow = sales.locator('#inquiries-table tr').filter({ hasText: inquiry.inquiry_number });
  await inquiryRow.locator('[data-label="询价联系人"]').waitFor();
  for (const width of [1440, 393]) {
    await sales.setViewportSize({width, height:850});
    assert.match(await inquiryRow.locator('.inquiry-list-submitted').innerText(), /^购物车 · \d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
    assert.match(await inquiryRow.locator('[data-label="询价联系人"]').innerText(), /Journey inquiry contact\s+美国 · \+12025550186/);
    assert.equal(await inquiryRow.locator('.inquiry-list-note').innerText(), '—');
    await inquiryRow.getByRole('button',{name:'查看',exact:true}).click();
    const detail = sales.locator('dialog.business-detail-drawer[open]');
    await detail.getByRole('heading',{name:'本次询价联系方式'}).waitFor();
    assert.deepEqual(await detail.locator('.inquiry-contact-details dt').allTextContents(), ['姓名','国家／地区','电话']);
    assert.deepEqual(await detail.locator('.inquiry-contact-details dd').allTextContents(), ['Journey inquiry contact','美国','+12025550186']);
    assert.equal(await detail.locator('.share-note-block').count(), 0);
    assert(await detail.locator('.business-detail-body').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await sales.screenshot({path:path.join(output, `inquiry-contact-${width}.png`)});
    await sales.keyboard.press('Escape');
    await detail.waitFor({state:'detached'});
  }
  passed('staff-inquiry-contact-search-and-responsive-display');
  await sales.setViewportSize({width:1440,height:1000});
  await inquiryRow.getByRole('button',{name:'查看',exact:true}).click();
  await sales.locator(`dialog[open] [data-edit-inquiry="${inquiry.id}"]`).click();
  const inquiryEditor = sales.locator('#inquiry-processing-form');
  await inquiryEditor.locator('[name=assigned_to]').selectOption(fixture.users.a.id);
  await sales.locator('button[form=inquiry-processing-form]').click();
  await inquiryEditor.waitFor({state:"detached"});
  await contains(sales.locator('#inquiries-table'), 'Browser a');
  const assigned = await get('a', '/staff/inquiries/' + inquiry.id);
  assert.equal(assigned.assigned_to, fixture.users.a.id);
  await inquiryRow.locator('summary').click();
  const convertedResponse = sales.waitForResponse(r => r.url().endsWith('/convert-to-quote'));
  await sales.locator(`[data-quote-inquiry="${inquiry.id}"]`).click();
  const quote = (await (await convertedResponse).json()).quote;
  report.quoteId = quote.id;
  await editor(sales).locator('[name=title]').fill('Journey version one');
  await editor(sales).locator('[data-q=price]').fill('125');
  await editor(sales).locator('button[value=save]').click();
  await editor(sales).waitFor({ state: 'detached' });
  const first = await get('a', '/quotes/' + quote.id);
  assert.equal(first.total_price, 250); assert.equal(first.recipient_user_id, fixture.users.customer.id);
  assert.equal(first.source_inquiry_id, inquiry.id);
  const initialHistory = await get('a', '/staff/quotes/' + quote.id + '/history');
  const firstRevision = initialHistory.revisions.find(r => r.record_version === first.version);
  assert(firstRevision);
  passed('sales-takes-inquiry-converts-and-saves-quote');

  await sales.locator('[data-view=quotes]').click();
  await menu(sales, quote.id, 'data-quote-deliver');
  const deliveryResponse = sales.waitForResponse(r => r.url().endsWith('/deliver'));
  await sales.locator('.confirm-dialog button[value=confirm]').click();
  const delivered = await deliveryResponse;
  assert(delivered.ok());
  const {revision_id: revisionId} = await delivered.json();
  assert(revisionId);
  const previousViewport = customer.viewportSize();
  for (const [viewport, endpoint] of [
    [{width: 1651, height: 955}, '/auth/profile'],
    [{width: 393, height: 850}, '/auth/countries'],
  ]) {
    await customer.setViewportSize(viewport);
    const matches = url => url.pathname === '/api/v1' + endpoint;
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    await customer.route(matches, async route => { await hold; await route.continue(); });
    try {
      const requested = customer.waitForRequest(request => matches(new URL(request.url())));
      await customer.goto(origin + '/account/');
      await requested;
      const nav = customer.locator('[data-account-panel="my-quotes"]');
      const quotes = customer.locator('[data-account-content="my-quotes"]');
      await nav.click();
      assert.equal(new URL(customer.url()).hash, '#my-quotes', `First click must select quotations while ${endpoint} is pending (${viewport.width}px)`);
      assert.equal(await nav.getAttribute('aria-current'), 'page');
      assert(await quotes.isVisible());
      assert.match(await customer.locator('#profile-quotes-status').innerText(), /正在加载/);
      assert(await customer.locator('#profile-password-form').evaluate(form => form.inert));
      await customer.screenshot({path: path.join(output, `quotes-loading-${viewport.width}.png`)});
      release();
      await quotes.locator(`[data-open-quote="${quote.id}"]`).click();
      assert(!await customer.locator('#profile-password-form').evaluate(form => form.inert));
      await contains(customer.locator('#profile-business-dialog'), 'Journey version one');
      await contains(customer.locator('#profile-business-dialog'), '250.00');
      const downloadEvent = customer.waitForEvent('download');
      const pdfResponse = customer.waitForResponse(r => new URL(r.url()).pathname === `/api/v1/customer/me/quotes/${quote.id}/pdf`);
      await customer.locator(`#profile-business-dialog [data-download-quote="${quote.id}"]`).click();
      const [download, pdf] = await Promise.all([downloadEvent, pdfResponse]);
      assert(pdf.ok());
      assert.equal((await pdf.allHeaders())['x-quote-read-version'], revisionId);
      const filename = viewport.width === 1651 ? 'customer-delivered-quote.pdf' : 'customer-delivered-quote-narrow.pdf';
      await download.saveAs(path.join(output, filename));
      assert.equal(fs.readFileSync(path.join(output, filename)).subarray(0, 5).toString(), '%PDF-');
      await customer.locator('#profile-business-dialog-close').click();
      passed(`first-click-while-loading-received-quote-and-pdf-${viewport.width}px`);
    } finally {
      release();
      await customer.unrouteAll({behavior: 'wait'});
    }
  }
  await customer.setViewportSize(previousViewport);
  const deliveredHistory = await get('a', '/staff/quotes/' + quote.id + '/history');
  assert.equal(deliveredHistory.deliveries.length, 1);
  assert.equal(deliveredHistory.deliveries[0].notification_state, 'read');
  passed('customer-views-delivered-snapshot-and-downloads-pdf');

  const pricingLoaded = sales.waitForResponse(response => response.url().endsWith('/staff/reference-prices'));
  await sales.locator(`[data-edit-quote="${quote.id}"]`).click();
  await pricingLoaded;
  await sales.waitForLoadState('networkidle');
  await editor(sales).locator('[name=title]').fill('Journey version two');
  await editor(sales).locator('[data-q=price]').fill('200');
  await contains(editor(sales), '400.00');
  const savedEdit = sales.waitForResponse(response => response.url().endsWith('/api/v1/quotes') && response.request().method() === 'POST');
  await editor(sales).locator('button[value=save]').click();
  const editResponse = await savedEdit;
  const submitted = editResponse.request().postDataJSON();
  assert.equal(submitted.quote_id, quote.id);
  assert.equal(submitted.total_price,400);
  assert(editResponse.ok());
  await editor(sales).waitFor({ state: 'detached' });
  const second = await get('a', '/quotes/' + quote.id); assert.equal(second.total_price, 400);
  await sales.locator(`.business-row-actions [data-view-quote="${quote.id}"]`).click();
  const detail = sales.locator('.business-detail-drawer[open]');
  await contains(detail, 'CNY 400.00');
  await detail.locator('summary').click();
  await detail.locator('[data-business-published]').click();
  await contains(detail, 'CNY 250.00');
  await detail.locator('[data-detail-close]').click();
  passed('current-and-sent-versions-use-separate-detail-snapshots');
  const stillDelivered = await get('customer', '/customer/me/quotes/' + quote.id);
  assert.equal(stillDelivered.title, 'Journey version one');
  assert.equal(stillDelivered.total_price, 250, 'unsent edits must not change the delivered snapshot');
  await menu(sales, quote.id, 'data-quote-history');
  await sales.locator(`[data-preview-revision="${firstRevision.id}"]`).click();
  await contains(sales.locator('.quote-history-preview'), '250.00');
  await sales.locator('[data-apply-revision]').click();
  assert.equal(await editor(sales).locator('[name=title]').inputValue(), 'Journey version one');
  assert.equal((await get('a', '/quotes/' + quote.id)).title, 'Journey version two', 'applying history must not save implicitly');
  await editor(sales).locator('button[value=save]').click(); await editor(sales).waitFor({ state: 'detached' });
  assert.equal((await get('a', '/quotes/' + quote.id)).total_price, 250);
  const unchanged = await get('customer', '/customer/me/quotes/' + quote.id);
  assert.equal(unchanged.title, 'Journey version one'); assert.equal(unchanged.total_price, 250);
  assert.equal((await get('a', '/staff/quotes/' + quote.id + '/history')).deliveries.length, 1);
  passed('historical-preview-apply-and-save-preserve-delivered-snapshot');

  const manager = await page(); await admin(manager, 'admin');
  await manager.locator('[data-view=inquiries]').click();
  await contains(manager.locator('#inquiries-table'), inquiry.inquiry_number);
  await manager.locator(`.business-row-actions [data-view-inquiry="${inquiry.id}"]`).click();
  await contains(manager.locator('[data-detail-kind=inquiry] .share-drawer-body'), 'Browser a');
  await manager.locator('[data-detail-close]').first().click();
  await manager.locator('[data-view=customer-profiles]').click();
  await contains(manager.locator('[data-view-panel=customer-profiles] .panel-header'), '管理我创建且尚未认领的客户资料');
  passed('administrator-observes-inquiry-owner-and-private-profile-description');

  await menu(sales, quote.id, 'data-archive-quote');
  const archiveResponse = sales.waitForResponse(r => r.url().endsWith('/archive') && r.request().method() === 'POST');
  await sales.locator('.confirm-dialog button[value=confirm]').click(); assert((await archiveResponse).ok());
  await sales.locator(`[data-restore-quote="${quote.id}"]`).waitFor({state:"attached"});
  assert.equal(await sales.locator(`[data-edit-quote="${quote.id}"]`).count(), 0);
  assert.equal(await sales.locator(`[data-quote-deliver="${quote.id}"]`).count(), 0);
  await menu(sales, quote.id, 'data-quote-history');
  await sales.locator(`[data-preview-revision="${firstRevision.id}"]`).click();
  assert(await sales.locator('[data-apply-revision]').isDisabled());
  await contains(sales.locator('.quote-history-preview'), '已归档，仅可预览');
  await sales.screenshot({ path: path.join(output, 'archived-history-readonly.png'), fullPage: true });
  await customer.reload();
  await contains(customer.locator('#profile-quotes-list'), '已撤回');
  assert.equal(await customer.locator(`[data-open-quote="${quote.id}"]`).count(), 0);
  passed('archived-quote-is-readonly-and-customer-delivery-withdrawn');
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.externalRequests, []);
  report.passed = true;
})().catch(async error => {
  report.error = String(error); console.error(error); process.exitCode = 1;
  if (context) for (const [index, page] of context.pages().entries()) await page.screenshot({ path: path.join(output, `failure-${index}.png`), fullPage: true }).catch(() => {});
}).finally(async () => {
  if (browser) await browser.close();
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2));
});

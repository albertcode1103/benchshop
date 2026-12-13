// Real customer -> sales -> customer -> administrator flow on synthetic local data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { selectInquiryCountry } = require('./inquiry_browser_helpers.cjs');
const { replayBrowserRequest } = require('./replay_browser_request.cjs');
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
async function get(name, endpoint, data, expected = data ? 201 : 200) {
  const login = await context.request.post(origin + '/api/v1/auth/login', { data: { identifier: fixture.users[name].email, password: fixture.password } });
  assert.equal(login.status(), 200);
  const response = await context.request.fetch(origin + '/api/v1' + endpoint, {
    method: data ? 'POST' : 'GET', data,
    headers: { Authorization: 'Bearer ' + (await login.json()).session.token },
  });
  assert.equal(response.status(), expected, endpoint);
  return response.json();
}
async function menu(page, quoteId, attribute) {
  const row = page.locator('#quotes-table tr').filter({ has: page.locator(`[data-quote-history="${quoteId}"]`) });
  if (!await row.locator('details').evaluate(el => el.open)) await row.locator('summary').click();
  await row.locator(`[${attribute}="${quoteId}"]`).click();
}
async function verifyDeliveryRecovery(sales, width) {
  await sales.setViewportSize({width, height: 850});
  const quote = await get('a', '/quotes', {
    title: 'Receipt recovery ' + width, customer_mode: 'search', recipient_user_id: fixture.users.customer.id,
    customer_email: fixture.users.customer.email, supports_custom_items: true, total_price: 15,
    items: [{kind: 'custom', name: 'Delivery test', quantity: 1, price: 15}],
  });
  const base = '/staff/quotes/' + quote.id;
  const matches = url => url.pathname === '/api/v1' + base + '/deliver';
  const payloads = [];
  let committed;
  await sales.route(matches, async route => {
    payloads.push(route.request().postDataJSON());
    if (payloads.length === 1) {
      const response = await replayBrowserRequest(route);
      assert.equal(response.status(), 200);
      committed = await response.json();
      return route.abort('connectionreset');
    }
    if ([2, 4].includes(payloads.length)) return route.abort('connectionreset');
    return route.continue();
  });
  const confirm = sales.locator('.confirm-dialog[open]');
  const send = () => menu(sales, quote.id, 'data-quote-deliver');
  const button = sales.locator(`[data-quote-deliver="${quote.id}"]`);
  try {
    await sales.reload();
    await send();
    await confirm.getByRole('button', {name:'确认发送', exact:true}).click();
    await sales.getByText(/发送结果待核对/).waitFor();
    const read = await get('customer', '/customer/me/quotes/' + quote.id);
    assert.equal(read.delivery.revision_id, committed.revision_id);
    await sales.reload();
    assert.equal(await button.textContent(), '核对上次发送');
    const receipt = sales.waitForResponse(r => r.url().includes(base + '/deliveries/requests/'));
    await send();
    const recovered = await (await receipt).json();
    assert.equal(recovered.revision_id, committed.revision_id);
    assert.equal(recovered.recipient_user_id, fixture.users.customer.id);
    assert.equal(recovered.notification_state, 'read');
    assert.equal(payloads.length, 1);
    const history = await get('a', base + '/history');
    assert.equal(history.revisions.filter(item => item.event === 'sent').length, 1);
    await button.filter({hasText:'重新发送'}).waitFor({state:'attached'});
    await send();
    await confirm.getByRole('button', {name:'确认发送', exact:true}).click();
    await sales.getByText(/发送结果待核对/).waitFor();
    await sales.reload();
    await send();
    await confirm.getByRole('button', {name:'重试上次发送', exact:true}).click();
    await button.filter({hasText:'重新发送'}).waitFor({state:'attached'});
    assert.equal(payloads.length, 3);
    assert.deepEqual(payloads[2], payloads[1]);
    assert.notEqual(payloads[1].idempotency_key, payloads[0].idempotency_key);
    const after = await get('a', base + '/history');
    assert.equal(after.revisions.filter(item => item.event === 'sent').length, 2);
    assert.equal(after.deliveries.length, 1);
    assert.equal(after.deliveries[0].notification_state, 'unread');
    const resentRevision = after.revisions.find(item => item.event === 'sent' && item.id !== committed.revision_id).id;
    (report.deliveryReceipts ||= []).push({width, quoteId: quote.id, recipient: recovered.recipient_user_id,
      originalRevision: committed.revision_id, recoveredRevision: recovered.revision_id,
      recoveredReadState: recovered.notification_state, resentRevision,
      resentReadState: after.deliveries[0].notification_state});
    passed(`lost-delivery-read-receipt-and-uncommitted-resend-retry-${width}px`);

    await send();
    await confirm.getByRole('button', {name:'确认发送', exact:true}).click();
    await sales.getByText(/发送结果待核对/).waitFor();
    const latest = await get('a', '/quotes/' + quote.id);
    await get('a', base + '/archive', {version: latest.version}, 200);
    await sales.reload();
    assert.equal(await button.textContent(), '核对上次发送');
    await send();
    const declined = sales.waitForResponse(r => matches(new URL(r.url())) && r.status() === 409);
    await confirm.getByRole('button', {name:'重试上次发送', exact:true}).click();
    assert.equal((await (await declined).json()).error.code, 'QUOTE_ARCHIVED');
    await button.waitFor({state:'detached'});
    await sales.reload();
    await sales.locator(`[data-restore-quote="${quote.id}"]`).waitFor({state:'attached'});
    assert.equal(await button.count(), 0);
    assert.deepEqual(payloads[4], payloads[3]);
    assert.equal((await get('a', base + '/history')).revisions.filter(item => item.event === 'sent').length, 2);
    passed(`stale-delivery-declined-and-cleared-${width}px`);
  } finally { await sales.unroute(matches); }
}
(async () => {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  report.browserVersion = browser.version();
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', acceptDownloads: true });
  context.setDefaultTimeout(15000);
  const wechat = await context.request.get(origin + '/api/v1/auth/wechat/available');
  assert(wechat.ok());
  assert.equal((await wechat.json()).enabled, false);
  const guardRoute = route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    report.externalRequests.push(route.request().url()); return route.abort();
  };
  await context.route('**/*', guardRoute);
  async function page(browserContext = context) {
    const result = await browserContext.newPage();
    result.on('pageerror', error => report.pageErrors.push(error.message));
    result.on('dialog', dialog => void dialog.accept());
    return result;
  }
  if (fixture.delivery_only) {
    const sales = await page();
    await admin(sales, 'a');
    await sales.locator('[data-view=quotes]').click();
    for (const width of [1440, 393]) await verifyDeliveryRecovery(sales, width);
    assert.deepEqual(report.pageErrors, []);
    assert.deepEqual(report.externalRequests, []);
    report.passed = true;
    return;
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
  await selectInquiryCountry(inquiryContact, 'US');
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
  const contactCell = inquiryRow.locator('[data-label="询价联系人"]');
  await contactCell.waitFor();
  for (const width of [1440, 393]) {
    await sales.setViewportSize({width, height:850});
    await contains(inquiryRow.locator('.inquiry-business-status'), '待接单');
    assert.match(await inquiryRow.locator('.inquiry-list-submitted').innerText(), /^购物车 · \d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
    assert.deepEqual(await contactCell.locator('.business-customer-lines > span').allTextContents(),
      ['Journey inquiry contact', '美国 · +12025550186']);
    assert.equal(await inquiryRow.locator('[data-label="询价备注"]').textContent(), '');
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
  const inquiryDrawer = sales.locator('dialog[open] [data-detail-kind=inquiry]');
  await inquiryDrawer.getByRole('button',{name:'接单',exact:true}).click();
  await inquiryDrawer.getByText('跟进中',{exact:true}).waitFor();
  await contains(sales.locator('#inquiries-table'), 'Browser a');
  const assigned = await get('a', '/staff/inquiries/' + inquiry.id);
  assert.equal(assigned.assigned_to, fixture.users.a.id);
  assert.equal(assigned.stage, 'working');
  const convertedResponse = sales.waitForResponse(r => r.url().endsWith('/convert-to-quote'));
  await inquiryDrawer.getByRole('button',{name:'转报价',exact:true}).click();
  const quote = (await (await convertedResponse).json()).quote;
  report.quoteId = quote.id;
  await editor(sales).locator('[name=title]').fill('Journey version one');
  await editor(sales).locator('[data-q=price]').fill('125');
  await editor(sales).locator('button[value=save]').click();
  await editor(sales).waitFor({ state: 'detached' });
  await inquiryDrawer.getByRole('button',{name:'打开我的报价',exact:true}).waitFor();
  await inquiryDrawer.locator('[data-detail-close]').click();
  const first = await get('a', '/quotes/' + quote.id);
  assert.equal(first.total_price, 250); assert.equal(first.recipient_user_id, fixture.users.customer.id);
  assert.equal(first.source_inquiry_id, inquiry.id);
  assert.equal((await get('customer', '/customer/me/inquiries/' + inquiry.id)).stage, 'working');
  const initialHistory = await get('a', '/staff/quotes/' + quote.id + '/history');
  const firstRevision = initialHistory.revisions.find(r => r.record_version === first.version);
  assert(firstRevision);
  passed('sales-takes-inquiry-converts-and-saves-quote');

  await sales.locator('[data-view=quotes]').click();
  await menu(sales, quote.id, 'data-quote-deliver');
  const review = sales.locator('.confirm-dialog[open] dl');
  await contains(review, '实际收件账号');
  await contains(review, 'CNY 250.00');
  await contains(review, 'Journey inquiry contact');
  const deliveryResponse = sales.waitForResponse(r => r.url().endsWith('/deliver'));
  await sales.locator('.confirm-dialog button[value=confirm]').click();
  const delivered = await deliveryResponse;
  assert(delivered.ok());
  const {revision_id: revisionId} = await delivered.json();
  assert(revisionId);
  const draft = { supports_custom_items: true, customer_name: 'Synthetic contact', total_price: 0 };
  const bound = { ...draft, customer_mode: 'search', recipient_user_id: fixture.users.customer.id };
  const item = { kind: 'custom', name: 'Synthetic freight', quantity: 1, price: 0 };
  await get('a', '/quotes', { ...draft, title: 'REQ022 Manual', customer_mode: 'manual', items: [{ ...item, price_pending: false }] });
  await get('a', '/quotes', { ...bound, title: 'REQ022 Pending', items: [{ ...item, price_pending: true }] });
  const zero = await get('a', '/quotes', { ...bound, title: 'REQ022 Zero', items: [{ ...item, price_pending: false }] });
  await sales.reload();
  for (const width of [1440, 393]) {
    await sales.setViewportSize({ width, height: 850 });
    for (const [title, status] of [['REQ022 Manual', '未绑定账号 · 仅导出'], ['REQ022 Pending', '已绑定账号 · 待定价']]) {
      const row = sales.locator('#quotes-table tr').filter({ hasText: title });
      await contains(row, status);
      assert.equal(await row.locator('[data-quote-deliver]').count(), 0);
    }
    await menu(sales, zero.id, 'data-quote-deliver');
    const confirmation = sales.locator('.confirm-dialog[open]');
    await contains(confirmation, '0.00');
    const recipient = confirmation.getByText('实际收件账号', {exact: true});
    assert(await recipient.evaluate(label => {
      const body = label.closest('.confirm-card-body');
      return label.parentElement.getBoundingClientRect().bottom <= body.getBoundingClientRect().bottom;
    }));
    await sales.screenshot({path: path.join(output, `quote-delivery-${width}.png`)});
    await confirmation.getByRole('button', {name:'取消', exact:true}).click();
    await menu(sales, quote.id, 'data-copy-quote');
    const copy = editor(sales);
    await copy.waitFor();
    assert.equal(await copy.locator('[name=recipient_user_id]').inputValue(), '');
    assert.equal(await copy.locator('[data-q=price]').first().inputValue(), '125');
    await copy.getByRole('button', {name:'取消', exact:true}).click();
    await copy.waitFor({state:'detached'});
    passed(`quote-delivery-eligibility-and-copy-${width}px`);
  }
  await sales.setViewportSize({ width: 1440, height: 1000 });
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
  assert.deepEqual(await detail.locator('.quote-version-amounts dd').allTextContents(), ['CNY 400.00','CNY 250.00']);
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

  await sales.locator('[data-view=shares]').click();
  await sales.locator(`[data-lookup-share="${share.code}"].share-code-button`).click();
  await sales.locator('[data-share-quote]').click();
  await editor(sales).locator('[name=title]').fill('Unsaved competing quote');
  const shareQuote = {...bound, title:'Existing share quotation', source_type:'share',
    source_share_id:share.id, source_document_id:share.id, source_document_version:2, source_code:share.code,
    items:[{kind:'custom',name:'Delivery',quantity:1,price:12}],total_price:12};
  const competing = await get('a', '/quotes', shareQuote);
  await editor(sales).locator('button[value=save]').click();
  await editor(sales).getByRole('button',{name:'打开已有报价'}).click();
  await sales.locator('.confirm-dialog button[value=cancel]').last().click();
  assert.equal(await editor(sales).locator('[name=title]').inputValue(),'Unsaved competing quote');
  await editor(sales).getByRole('button',{name:'打开已有报价'}).click();
  await sales.locator('.confirm-dialog button[value=confirm]').click();
  await sales.waitForFunction(() => document.querySelector('.quote-editor-dialog[open] input[name=title]')?.value === 'Existing share quotation');
  await sales.keyboard.press('Escape');
  await editor(sales).waitFor({state:'detached'});
  // A fresh customer workspace has never loaded the shares list.
  await sales.goto(origin + '/admin/?customerScope=all&customerQuery=' + encodeURIComponent(fixture.users.customer.email) + '#customer-profiles');
  await sales.locator('#customer-profiles-table [data-customer-action=account]').click();
  await sales.locator(`[data-customer-action=share][data-customer-id="${share.code}"]`).click();
  await sales.getByRole('button',{name:'打开我的报价',exact:true}).waitFor();
  await get('a', '/staff/quotes/'+competing.id+'/archive', {version:competing.version}, 200);
  const prefill = await get('a','/staff/shares/'+share.code+'/preview?lang=zh&quote_currency=CNY');
  assert.equal(prefill.quote_items.length,1);
  assert.equal(prefill.quote_items[0].kind,'tool');
  const replacement = await get('a','/quotes',{...shareQuote,title:'Replacement share quotation',total_price:0,
    items:[{...prefill.quote_items[0],price:0,price_pending:true}]});
  await sales.getByRole('button',{name:'打开我的报价',exact:true}).click();
  assert.equal(await editor(sales).locator('[name=title]').inputValue(),replacement.title);
  const zeroInput = editor(sales).locator('[data-q=price]');
  assert.equal(await zeroInput.inputValue(),'');
  await zeroInput.fill('0');
  await editor(sales).locator('button[value=save]').click();
  await editor(sales).waitFor({state:'detached'});
  const explicitlyPriced = await get('a','/quotes/'+replacement.id);
  assert.equal(explicitlyPriced.price_pending,false);
  assert.equal(explicitlyPriced.items[0].zero_price_confirmed,true);
  await sales.locator('[data-view=quotes]').click();
  passed('concurrent-share-draft-and-cross-page-own-quote-recovery');
  await menu(sales,replacement.id,'data-quote-deliver');
  const correction = sales.locator('.confirm-dialog[open]');
  await correction.getByRole('button',{name:'核对客户信息',exact:true}).click();
  const contactPicker = sales.locator('.quote-customer-picker[open]');
  await contactPicker.locator('input[name=customer_query]').fill(fixture.users.customer.email);
  await contactPicker.locator(`[data-customer-id="account:${fixture.users.customer.id}"]`).click();
  const keepAccount = sales.locator('dialog[open] button[value=keep]');
  await keepAccount.or(contactPicker.locator('button[value=apply]:enabled')).first().waitFor();
  if (await keepAccount.isVisible()) await keepAccount.click();
  await contactPicker.locator('button[value=apply]').click();
  await editor(sales).locator('button[value=save]').click();
  await editor(sales).waitFor({state:'detached'});
  await menu(sales,replacement.id,'data-quote-deliver');
  await sales.getByRole('button',{name:'确认发送',exact:true}).waitFor();
  const zeroSent = sales.waitForResponse(r => r.url().endsWith('/deliver') && r.request().method()==='POST');
  await sales.locator('.confirm-dialog button[value=confirm]').click();
  assert((await zeroSent).ok());
  const zeroSnapshot = await get('customer','/customer/me/quotes/'+replacement.id);
  assert.equal(zeroSnapshot.total_price,0);
  assert.equal(zeroSnapshot.items[0].zero_price_confirmed,true);
  passed('explicit-zero-source-tool-saved-and-delivered-to-bound-customer');

  // Two workbench identities in parallel use separate browser profiles.
  const managerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
  await managerContext.route('**/*', guardRoute);
  const manager = await page(managerContext); await admin(manager, 'admin');
  await manager.locator('[data-view=inquiries]').click();
  await contains(manager.locator('#inquiries-table'), inquiry.inquiry_number);
  await manager.locator(`.business-row-actions [data-view-inquiry="${inquiry.id}"]`).click();
  await contains(manager.locator('[data-detail-kind=inquiry] .share-drawer-body'), 'Browser a');
  await contains(manager.locator('[data-detail-kind=inquiry] .share-drawer-body'), '已报价');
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
  assert.equal((await get('customer', '/customer/me/inquiries/' + inquiry.id)).stage, 'working');
  assert.equal(await customer.locator(`[data-open-quote="${quote.id}"]`).count(), 0);
  passed('archived-quote-is-readonly-and-customer-delivery-withdrawn');
  for (const width of [1440, 393]) await verifyDeliveryRecovery(sales, width);
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.externalRequests, []);
  report.passed = true;
})().catch(async error => {
  report.error = String(error); console.error(error); process.exitCode = 1;
  if (context) for (const [index, page] of context.pages().entries()) await page.screenshot({ path: path.join(output, `failure-${index}.png`), fullPage: true }).catch(() => {});
}).finally(async () => {
  if (browser) await browser.close();
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2));
});

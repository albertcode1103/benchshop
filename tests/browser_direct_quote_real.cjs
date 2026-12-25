// Blank sales quote -> staged catalog selection -> registered customer's delivered revision.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = process.env.BOTEN_E2E_SITE_ORIGIN;
const target = new URL(origin);
assert(target.protocol === 'http:' && target.hostname === '127.0.0.1' && target.port);
const fixture = JSON.parse(fs.readFileSync(process.env.BOTEN_E2E_FIXTURE, 'utf8'));
const output = process.env.BOTEN_E2E_OUTPUT;
const report = { cases: [], externalRequests: [], pageErrors: [] };

function observe(context) {
  context.on('page', page => page.on('pageerror', error => report.pageErrors.push(error.message)));
  return context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    report.externalRequests.push(route.request().url());
    return route.abort();
  });
}

async function requireJson(response) {
  assert(response.ok(), response.status() + ' ' + await response.text());
  return response.json();
}

async function fits(locator) {
  const dimensions = await locator.evaluate(el => ({
    viewport: innerWidth, left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right,
    client: el.clientWidth, scroll: el.scrollWidth, document: document.documentElement.scrollWidth,
  }));
  assert(dimensions.left >= -1 && dimensions.right <= dimensions.viewport + 1 &&
    dimensions.scroll <= dimensions.client + 1 && dimensions.document <= dimensions.viewport + 1,
  JSON.stringify(dimensions));
  return dimensions;
}

function compareItems(items, firstMotor = 11) {
  const byKind = kind => items.filter(item => item.kind === kind);
  const devices = byKind('product').sort((a, b) => a.device_sequence - b.device_sequence);
  assert.equal(items.length, 9);
  assert.deepEqual(devices.map(i => [i.device_sequence, i.code, i.quantity, i.price]),
    [[1, 'RQ-24', 1, firstMotor === 11 ? 1000 : 1600], [2, 'RQ-24', 1, 1600]]);
  assert(devices.every(i => i.device_key) && devices[0].device_key !== devices[1].device_key);
  for (const [index, device] of devices.entries()) {
    const motor = device.device_specifications.find(spec => spec.key === 'motor');
    assert.equal(motor.value, (index === 0 ? firstMotor : 22) + ' kW');
    const power = byKind('surcharge').filter(i => i.parent_device_key === device.device_key);
    assert.deepEqual(power.map(i => [i.configuration_role, i.quantity, i.price]), [['base_power', 1, 30]]);
  }
  assert.deepEqual(byKind('option').map(i => [i.code, i.parent_device_key, i.quantity, i.price]),
    [['KIT-RQ', devices[0].device_key, 1, 125]]);
  const independent = byKind('standalone_kit');
  assert.deepEqual(independent.map(i => [i.code, i.device_label, i.quantity, i.price]),
    [['KIT-RQ', 'RQ-24', 3, 125]]);
  assert(!independent[0].parent_device_key);
  assert.deepEqual(byKind('tool').map(i => [i.code, i.quantity, i.price]).sort(),
    [['GAUGE-RQ', 1, 35], ['TOOL-RQ', 2, 20]]);
  assert.deepEqual(byKind('accessory').map(i => [i.code, i.quantity, i.price]), [['ACC-RQ', 1, 15]]);
  assert.equal(items.reduce((sum, item) => sum + item.quantity * item.price, 0), firstMotor === 11 ? 3250 : 3850);
  assert(items.every(item => typeof item.line_id === 'string' && item.line_id.length > 0));
  assert.equal(new Set(items.map(item => item.line_id)).size, items.length);
  return items.map(i => [i.line_id, i.kind, i.source_id, i.device_key || '', i.parent_device_key || '',
    i.device_sequence || 0, i.quantity, i.price]).sort((a, b) => a[0].localeCompare(b[0]));
}

async function fillQuote(sales, evidence) {
  await sales.goto(origin + '/admin/');
  await sales.locator('#login-identifier').fill(fixture.users.a.email);
  await sales.locator('#login-password').fill(fixture.password);
  await sales.locator('#login-form button[type=submit]').click();
  await sales.locator('#admin-app').waitFor();
  if (evidence.width < 500) await sales.locator('#menu-button').click();
  await sales.locator('[data-view=quotes]').click();
  await sales.locator('#new-quote-button').click();
  const editor = sales.locator('.quote-editor-dialog[open]');
  await editor.locator('[name=title]').fill('Direct quote ' + evidence.width);
  await editor.locator('.quote-customer-search').click();
  const customers = sales.locator('.quote-customer-picker[open]');
  await customers.locator('[value=search]').check();
  await customers.locator('[name=customer_query]').fill(fixture.users.customer.email);
  await customers.locator('[data-customer-id="account:' + fixture.users.customer.id + '"]').click();
  await customers.locator('button[value=apply]').click();
  assert.equal(await editor.locator('[name=recipient_user_id]').inputValue(), fixture.users.customer.id);
  const picker = sales.locator('#quote-product-picker[open]');
  const add = editor.locator('[data-add-quote-products]');
  const row = id => picker.locator('[data-picker-row="' + id + '"]');
  const search = picker.locator('[data-picker-search]');
  const tool = row('rq-tool');
  await add.click();
  await search.fill('Test wrench');
  await tool.locator('[data-picker-add]').click();
  await picker.locator('[data-picker-cancel]').click();
  await picker.waitFor({state: 'detached'});
  assert.equal(await editor.locator('.quote-edit-row').count(), 0);
  await add.click();

  for (const [index, kw] of [11, 22].entries()) {
    await picker.locator('[data-picker-tab=device]').click();
    await search.fill('RQ-24');
    await row('rq-bench').locator('[data-picker-configure]').click();
    const config = picker.locator('[data-picker-config]');
    await config.locator('[name=motor]').selectOption('rq-motor-' + kw);
    await config.locator('[name=power]').selectOption('rq-power');
    if (index === 0) await config.locator('[name=optional_config_ids][value=rq-kit]').check();
    await config.locator('[data-picker-stage-device]').click();
  }
  await picker.locator('[data-picker-tab=kit]').click();
  await search.fill('KIT-RQ');
  const kit = row('rq-kit');
  await kit.locator('[data-picker-target]').selectOption('model:rq-bench');
  await kit.locator('[data-picker-quantity]').fill('3');
  await kit.locator('[data-picker-add]').click();
  await picker.locator('[data-picker-tab=tool]').click();
  await search.fill('测试扳手');
  await tool.locator('[data-picker-add]').click();
  await tool.locator('[data-picker-add]').click();
  await search.fill('GAUGE-RQ');
  await row('rq-gauge').locator('[data-picker-add]').click();
  await picker.locator('[data-picker-tab=accessory]').click();
  await search.fill('ACC-RQ');
  await row('rq-accessory').locator('[data-picker-add]').click();
  if (evidence.width < 500) await picker.locator('[data-picker-summary-toggle]').click();
  evidence.picker = await fits(picker);
  await sales.screenshot({path: path.join(output, 'picker-' + evidence.width + '.png')});
  await picker.locator('[data-picker-apply]').click();
  await picker.waitFor({state: 'detached'});
  const draft = JSON.parse(await editor.locator('[name=quote_items_state]').inputValue());
  const identities = compareItems(draft);
  const first = draft.find(item => item.kind === 'product' && item.device_sequence === 1);
  const state = async () => JSON.parse(await editor.locator('[name=quote_items_state]').inputValue());
  for (const kw of [22, 11]) {
    await editor.locator('[data-edit-device-basics="' + first.device_key + '"]').click();
    const basics = sales.locator('.quote-device-basics-dialog[open]');
    await basics.locator('[name=motor]').selectOption('rq-motor-' + kw);
    await basics.locator('button[type=submit]').click();
    await basics.waitFor({state: 'detached'});
    const changed = compareItems(await state(), kw);
    const sameKeys = rows => rows.map(row => row.slice(0, -1));
    assert.deepEqual(sameKeys(changed), sameKeys(identities));
  }
  evidence.editedMotor = {from: 11, changedTo: 22, restored: 11, stableIds: 9};
  await editor.locator('[data-copy-quote-device="' + first.device_key + '"]').click();
  const copied = await state();
  const third = copied.find(i => i.kind === 'product' && i.device_sequence === 3);
  assert(third && third.device_key !== first.device_key);
  assert.deepEqual(third.device_specifications, first.device_specifications);
  assert.equal(new Set(copied.map(i => i.line_id)).size, 12);
  assert.deepEqual(copied.filter(i => i.parent_device_key === third.device_key).map(i => i.kind).sort(), ['option', 'surcharge']);
  const remove = editor.locator('[data-remove-quote-device="' + third.device_key + '"]');
  const confirm = sales.locator('.confirm-dialog[open]');
  await remove.click();
  await confirm.getByText(/2 条配置或费用明细/).waitFor();
  await confirm.getByRole('button', {name: '取消'}).click();
  assert.deepEqual(await state(), copied);
  await editor.locator('[data-edit-device-basics="' + third.device_key + '"]').click();
  const editThird = sales.locator('.quote-device-basics-dialog[open]');
  await editThird.locator('[data-remove-basics]').click();
  await confirm.getByRole('button', {name: '取消'}).click();
  assert.deepEqual(await state(), copied);
  await editThird.locator('[data-remove-basics]').click();
  await confirm.locator('button[value=confirm]').click();
  await editThird.waitFor({state: 'detached'});
  await remove.waitFor({state: 'detached'});
  assert.deepEqual(compareItems(await state()), identities);
  evidence.cancelAndRemove = {pickerCancelKeptEmpty: true, copiedRows: 3, cancelledRemovalKeptRows: 12, finalRows: 9};
  const preview = editor.locator('.quote-total');
  const currency = editor.locator('select[name=currency]');
  await currency.selectOption('USD');
  await preview.filter({hasText: 'USD 650.00'}).waitFor();
  evidence.usdTotal = 650;
  await currency.selectOption('CNY');
  await preview.filter({hasText: 'CNY 3,250.00'}).waitFor();
  assert.deepEqual(compareItems(await state()), identities);
  const pendingSave = sales.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/quotes' && r.request().method() === 'POST');
  await editor.locator('button[value=save]').click();
  const saved = await requireJson(await pendingSave);
  assert.deepEqual(compareItems(saved.items), identities);
  assert.equal(saved.recipient_user_id, fixture.users.customer.id);
  assert.equal(saved.total_price, 3250);
  evidence.quoteId = saved.id;
  evidence.quoteNumber = saved.quote_number;
  evidence.items = saved.items;
  await editor.waitFor({state: 'detached'});
  await sales.locator('[data-edit-quote="' + saved.id + '"]').click();
  await preview.filter({hasText: '3,250.00'}).waitFor();
  assert.deepEqual(compareItems(JSON.parse(await editor.locator('[name=quote_items_state]').inputValue())), identities);
  evidence.editor = await fits(editor);
  await sales.screenshot({path: path.join(output, 'editor-' + evidence.width + '.png')});
  await editor.getByRole('button', {name: '取消', exact: true}).click();
  await editor.waitFor({state: 'detached'});
  const quoteRow = sales.locator('#quotes-table tr').filter({has: sales.locator('[data-quote-deliver="' + saved.id + '"]')});
  await quoteRow.locator('summary').click();
  await quoteRow.locator('[data-quote-deliver]').click();
  const sent = sales.waitForResponse(r => new URL(r.url()).pathname.endsWith('/deliver') && r.request().method() === 'POST');
  await sales.locator('.confirm-dialog[open] button[value=confirm]').click();
  const receipt = await requireJson(await sent);
  assert.equal(receipt.recipient_user_id, fixture.users.customer.id);
  assert(receipt.revision_id);
  evidence.revision = receipt.revision_id;
  evidence.recipient = receipt.recipient_user_id;
  return identities;
}

async function receive(customer, evidence, identities) {
  await customer.goto(origin + '/?auth=login');
  await customer.locator('#auth-tab-email').click();
  await customer.locator('#auth-email').fill(fixture.users.customer.email);
  await customer.locator('#auth-password').fill(fixture.password);
  await customer.locator('#auth-submit').click();
  await customer.locator('#auth-dialog').waitFor({state: 'hidden'});
  await customer.goto(origin + '/account/#my-quotes');
  const endpoint = '/api/v1/customer/me/quotes/' + evidence.quoteId;
  for (const lang of ['zh', 'en']) {
    if (lang === 'en') {
      const toggle = customer.locator('#profile-language-switcher [data-language=' + (evidence.width < 500 ? 'zh' : 'en') + ']');
      await toggle.click();
      await customer.waitForFunction(() => document.documentElement.lang.startsWith('en'));
    }
    const detailResponse = customer.waitForResponse(r => new URL(r.url()).pathname === endpoint);
    await customer.locator('[data-open-quote="' + evidence.quoteId + '"]').click();
    const delivered = await requireJson(await detailResponse);
    assert.equal(delivered.delivery.revision_id, evidence.revision);
    assert.deepEqual(compareItems(delivered.items), identities);
    assert.equal(delivered.total_price, 3250);
    const dialog = customer.locator('#profile-business-dialog[open]');
    await dialog.locator('.profile-quote-total').filter({hasText: '3,250.00'}).waitFor();
    await fits(dialog);
    await customer.screenshot({path: path.join(output, 'customer-' + evidence.width + '-' + lang + '.png')});
    const pdfResponse = customer.waitForResponse(r => new URL(r.url()).pathname === endpoint + '/pdf');
    const download = customer.waitForEvent('download');
    await dialog.locator('[data-download-quote]').click();
    const response = await pdfResponse;
    assert(response.ok());
    assert.equal(new URL(response.url()).searchParams.get('lang'), lang);
    assert.equal(await response.headerValue('x-quote-read-version'), evidence.revision);
    const file = path.join(output, 'customer-' + evidence.width + '-' + lang + '.pdf');
    await (await download).saveAs(file);
    assert.equal(fs.readFileSync(file).subarray(0, 5).toString(), '%PDF-');
    await customer.locator('#profile-business-dialog-close').click();
  }
}

(async () => {
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    report.browserVersion = browser.version();
    for (const width of [1440, 393]) {
      const options = {viewport: {width, height: width === 393 ? 852 : 960}, serviceWorkers: 'block', acceptDownloads: true};
      const staffContext = await browser.newContext(options);
      const customerContext = await browser.newContext(options);
      const evidence = {width};
      report.cases.push(evidence);
      for (const context of [staffContext, customerContext]) {
        context.setDefaultTimeout(15000);
        await observe(context);
      }
      const sales = await staffContext.newPage();
      const customer = await customerContext.newPage();
      try {
        const identities = await fillQuote(sales, evidence);
        await receive(customer, evidence, identities);
        evidence.passed = true;
      } catch (error) {
        evidence.error = String(error);
        for (const [name, page] of [['sales', sales], ['customer', customer]]) {
          await page.screenshot({path: path.join(output, 'failure-' + name + '-' + width + '.png')});
          fs.writeFileSync(path.join(output, 'failure-' + name + '-' + width + '.txt'), await page.locator('body').innerText());
        }
        throw error;
      } finally {
        await staffContext.close();
        await customerContext.close();
      }
    }
    assert.deepEqual(report.pageErrors, []);
    assert.deepEqual(report.externalRequests, []);
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

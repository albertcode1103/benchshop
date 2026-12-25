// Real DOM and API; only synthetic fixtures from the isolated Python runner.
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
const edit = page => page.locator('.quote-editor-dialog[open]');
const picker = page => page.locator('.quote-customer-picker[open]');
async function textContains(locator, text) {
  await locator.filter({ hasText: text }).waitFor();
}
async function admin(page, identity = 'a') {
  await page.goto(origin + '/admin/');
  await page.locator('#login-identifier').fill(fixture.users[identity].email);
  await page.locator('#login-password').fill(fixture.password);
  await page.locator('#login-form button[type=submit]').click();
  await page.locator('#admin-app').waitFor({ state: 'visible' });
}
async function api(context, identity, endpoint) {
  const response = await context.request.post(origin + '/api/v1/auth/login', { data: { identifier: fixture.users[identity].email, password: fixture.password } });
  assert.equal(response.status(), 200);
  const token = (await response.json()).session.token;
  return context.request.get(origin + '/api/v1' + endpoint, { headers: { Authorization: 'Bearer ' + token } });
}
async function openQuote(page, name) {
  await page.locator('[data-view=quotes]').click();
  const row = page.locator('#quotes-table tr').filter({ has: page.locator(`[data-edit-quote="${fixture.quotes[name].id}"]`) });
  await row.locator('summary').click();
  await row.locator(`[data-edit-quote="${fixture.quotes[name].id}"]`).click();
  await edit(page).waitFor();
  await edit(page).locator('.quote-customer-search').click();
  await picker(page).waitFor();
}
async function saveQuote(page) {
  await picker(page).locator('button[value=apply]').click();
  await picker(page).waitFor({ state: 'detached' });
  await edit(page).locator('button[value=save]').click();
  await edit(page).waitFor({ state: 'detached' });
}
async function scenario(name, work) {
  const contexts = [];
  const newPage = async () => {
    // Each staff identity needs its own cookie jar.
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    contexts.push(context);
    context.setDefaultTimeout(10000);
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      report.externalRequests.push(route.request().url()); return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => report.pageErrors.push(error.message));
    page.on('dialog', dialog => void dialog.accept());
    return page;
  };
  try {
    const page = await newPage();
    await work({ context: page.context(), page, newPage });
    report.cases.push({ name, passed: true }); console.log('PASS', name);
  } catch (error) {
    report.cases.push({ name, passed: false, error: String(error) });
    for (const [index, page] of contexts.flatMap(c => c.pages()).entries()) await page.screenshot({ path: path.join(output, `${name}-${index}.png`), fullPage: true });
    throw error;
  } finally { await Promise.all(contexts.map(c => c.close())); }
}
(async () => {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  report.browserVersion = browser.version();
  for (const width of [1440, 393]) {
    for (const mode of ['search', 'manual']) {
      await scenario(`new-direct-quote-${width}-${mode}`, async ({ page, context }) => {
        await admin(page);
        await page.locator('[data-view=quotes]').click();
        await page.setViewportSize({width, height:850});
        const createButton = page.getByRole('button', {name:'新建报价', exact:true});
        await createButton.click();
        const editor = edit(page);
        const title = `Synthetic direct quote ${width} ${mode}`;
        const name = mode === 'search' ? 'Registered Customer' : 'Synthetic manual customer';
        await editor.getByRole('heading', {name:'创建报价'}).waitFor();
        assert.equal(await editor.locator('[name=title]').inputValue(), '');
        assert.equal(await editor.locator('.quote-edit-row').count(), 0);
        assert.equal(await editor.locator('[name=customer_name]').inputValue(), '');
        await editor.locator('[name=title]').fill(title);
        await editor.locator('.quote-customer-search').click();
        const customer = picker(page);
        assert(await customer.locator('input[value=auto]').isDisabled());
        if (mode === 'search') {
          await customer.locator('input[value=search]').check();
          await customer.locator('[name=customer_query]').fill(fixture.users.customer.email);
          await customer.locator(`[data-customer-id="account:${fixture.users.customer.id}"]`).click();
        } else {
          await customer.locator('[name=manual_name]').fill(name);
          await customer.locator('[name=manual_email]').fill('quote-contact@example.invalid');
        }
        await customer.locator('button[value=apply]').click();
        await customer.waitFor({state:'detached'});
        await editor.locator('[data-quote-custom]').click();
        await editor.locator('[data-q=name]').fill('Synthetic shipping');
        await editor.locator('[data-q=price]').fill('12.50');
        assert(await editor.evaluate(el => el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth + 1));
        await page.screenshot({path:path.join(output, `new-direct-quote-${width}-${mode}.png`)});
        await editor.locator('button[value=save]').click();
        await editor.waitFor({state:'detached'});
        const row = page.locator('#quotes-table tr').filter({has:page.getByRole('button', {name:title, exact:true})});
        assert.equal(await row.locator('.quote-list-source').innerText(), '来源于：直接创建');
        const savedId = await row.getByRole('button',{name:'编辑',exact:true}).getAttribute('data-edit-quote');
        const saved = await (await api(context, 'a', '/quotes/' + savedId)).json();
        assert.equal(saved.source_type, 'direct');
        assert(!saved.source_inquiry_id && !saved.source_share_id);
        assert.equal(saved.customer_mode, mode);
        assert.equal(saved.customer_name, name);
        assert.equal(saved.recipient_user_id, mode === 'search' ? fixture.users.customer.id : null);
        assert.equal(saved.total_price, 12.5);
      });
    }
  }
  await scenario('invalid-source-recipient-notice', async ({page}) => {
    await admin(page);
    await page.evaluate(id => openQuoteEditor({title:'Synthetic quote', items:[{kind:'tool',name:'Synthetic',price:1,quantity:1}], recipientUserId:id, recipientIsInferred:true}), fixture.users.a.id);
    const notice = edit(page).locator('.quote-recipient-notice');
    assert(await notice.isVisible());
    assert.equal(await edit(page).locator('.quote-editor-error').isVisible(), false);
    await notice.locator('summary').focus(); await page.keyboard.press('Enter');
    assert(await notice.locator('p').isVisible());
    assert.match(await notice.locator('p').innerText(), /来源创建者不是有效客户账号/);
    await page.setViewportSize({width:393,height:800});
    const bounds = await notice.locator('p').boundingBox();
    assert(bounds.x >= 0 && bounds.x + bounds.width <= 393, 'notice fits narrow screen');
    await page.setViewportSize({width:1440,height:1000});
    await notice.locator('summary').click(); assert.equal(await notice.locator('p').isVisible(), false);
    await edit(page).locator('.quote-customer-search').click();
    await picker(page).locator('input[value=search]').check();
    await picker(page).locator('[name=customer_query]').fill('registered@example.invalid');
    await picker(page).locator(`[data-customer-id="account:${fixture.users.customer.id}"]`).click();
    await picker(page).locator('button[value=apply]').click();
    assert.equal(await notice.isVisible(), false);
  });
  await scenario('registered-customer-selection-and-manual-unbinding', async ({ page, context }) => {
    await admin(page); await openQuote(page, 'conflict');
    assert(await picker(page).locator('input[value=auto]').isDisabled());
    await picker(page).locator('input[value=search]').check();
    await picker(page).locator('[name=customer_query]').fill('registered@example.invalid');
    await picker(page).locator(`[data-customer-id="account:${fixture.users.customer.id}"]`).click();
    assert.equal(await picker(page).locator('[name=manual_name]').inputValue(), 'Registered Customer');
    assert(await picker(page).locator('[name=manual_name]').evaluate(el => el.readOnly));
    await saveQuote(page);
    let quote = await (await api(context, 'a', '/quotes/' + fixture.quotes.conflict.id)).json();
    assert.equal(quote.recipient_user_id, fixture.users.customer.id); assert.equal(quote.customer_mode, 'search');
    await openQuote(page, 'conflict');
    await picker(page).locator('input[value=manual]').check();
    await picker(page).locator('[name=manual_name]').fill('Manual only');
    await picker(page).locator('[name=manual_email]').fill('manual@example.invalid');
    await saveQuote(page);
    quote = await (await api(context, 'a', '/quotes/' + fixture.quotes.conflict.id)).json();
    assert.equal(quote.recipient_user_id, null); assert.equal(quote.customer_mode, 'manual');
    assert.equal((await (await api(context, 'customer', '/auth/me')).json()).display_name, 'Registered Customer');
  });
  await scenario('private-profile-create-edit-history-and-account-isolation', async ({ page, context, newPage }) => {
    await admin(page); await page.locator('[data-view=customer-profiles]').click();
    await page.locator('#add-customer-profile').click();
    const form = page.locator('.customer-profile-editor[open]');
    await form.locator('button[value=save]').click();
    await textContains(form.locator('[data-profile-error=display_name]'), '请填写客户名称');
    await form.locator('[name=display_name]').fill('Private Alpha');
    await form.locator('[name=email]').fill('private-alpha@example.invalid');
    await form.locator('button[value=save]').click(); await form.waitFor({ state: 'detached' });
    const row = page.locator('#customer-profiles-table tr').filter({ hasText: 'Private Alpha' });
    await row.locator('[data-customer-action=profile]').click();
    await page.locator('dialog[open] [data-customer-action=edit]').click();
    await form.locator('[name=address]').fill('Private address revised');
    await form.locator('button[value=save]').click(); await form.waitFor({ state: 'detached' });
    await row.locator('[data-customer-action=profile]').click();
    await page.locator('dialog[open] .share-drawer-footer summary').click();
    await page.locator('dialog[open] [data-customer-action=profile-history]').click();
    await textContains(page.locator('.customer-profile-history'), 'Private address revised');
    assert.equal(await page.locator('.customer-profile-history article').count(), 2);
    const profiles = await (await api(context, 'a', '/staff/customer-profiles?query=Private')).json();
    assert.equal(profiles.total, 1);
    const other = await newPage(); await admin(other, 'b');
    await other.locator('[data-view=customer-profiles]').click();
    await other.locator('#customer-profile-query').fill('Private Alpha');
    await textContains(other.locator('#customer-profile-page-info'), '共 0 条');
    assert.equal(await other.locator('#customer-profiles-table [data-customer-action=profile]').count(), 0);
    for (const suffix of ['', '/history']) assert.equal((await api(context, 'b', '/staff/customer-profiles/' + profiles.items[0].id + suffix)).status(), 404);
  });
  await scenario('picker-private-profile-save-search-and-quote-binding', async ({ page, context }) => {
    await admin(page); await openQuote(page, 'committed');
    await picker(page).locator('[name=manual_name]').fill('Picker Private');
    await picker(page).locator('[name=manual_email]').fill('picker@example.invalid');
    await picker(page).locator('[data-save-customer-profile]').click();
    await textContains(picker(page).locator('.quote-customer-feedback'), '已保存到我的客户资料');
    const before = await (await api(context, 'a', '/quotes/' + fixture.quotes.committed.id)).json();
    assert.equal(before.customer_name, 'Synthetic customer');
    await saveQuote(page);
    const profile = (await (await api(context, 'a', '/staff/customer-profiles?query=Picker')).json()).items[0];
    await openQuote(page, 'uncommitted'); await picker(page).locator('input[value=search]').check();
    await picker(page).locator('[name=customer_query]').fill('Picker Private');
    await picker(page).locator(`[data-customer-id="profile:${profile.id}"]`).click();
    await saveQuote(page);
    const quote = await (await api(context, 'a', '/quotes/' + fixture.quotes.uncommitted.id)).json();
    assert.equal(quote.customer_profile_id, profile.id); assert.equal(quote.customer_name, 'Picker Private');
    assert.equal(quote.recipient_user_id, null);
  });
  await scenario('sensitive-password-shared-lock-hints-and-normal-address-save', async ({ page, context }) => {
    await page.goto(origin + '/?auth=login');
    await page.locator('#auth-tab-email').click();
    await page.locator('#auth-email').fill(fixture.users.customer.email);
    await page.locator('#auth-password').fill(fixture.password);
    await page.locator('#auth-submit').click(); await page.locator('#auth-dialog').waitFor({ state: 'hidden' });
    await page.goto(origin + '/account/');
    for (let attempt = 1; attempt <= 6; attempt++) {
      const contact = attempt % 2 === 1;
      await page.locator(`[data-account-panel="account-${contact ? 'contact' : 'security'}"]`).click();
      if (contact) {
        await page.locator('#profile-email').fill('changed@example.invalid');
        await page.locator('#profile-contact-submit').click();
        await page.locator('#profile-contact-password').fill('WrongPassword1');
      } else {
        await page.locator('#profile-current-password').fill(attempt === 6 ? fixture.password : 'WrongPassword1');
        await page.locator('#profile-new-password').fill('NextPassword123');
        await page.locator('#profile-confirm-password').fill('NextPassword123');
      }
      const responsePromise = page.waitForResponse(r => r.url().endsWith(contact ? '/auth/profile/contact' : '/auth/change-password'));
      await page.locator(contact ? '#profile-reauth-confirm' : '#profile-password-submit').click();
      const response = await responsePromise;
      assert.equal(response.status(), attempt >= 5 ? 429 : 422);
      const feedback = page.locator(contact ? '#profile-reauth-status' : '#profile-password-status');
      await textContains(feedback, attempt >= 5 ? '联系方式和密码修改已锁定' : `还可尝试 ${5 - attempt} 次`);
      assert.equal(await page.locator(contact ? '#profile-contact-password' : '#profile-current-password').inputValue(), '');
      if (attempt >= 5) {
        const error = (await response.json()).error;
        assert.equal(error.code, 'ACCOUNT_SENSITIVE_REAUTH_LOCKED');
        assert(Number(response.headers()['retry-after']) > 0);
        await textContains(feedback, '登录、浏览和保存地址不受影响');
      }
      if (contact) await page.locator('#profile-reauth-cancel').click();
    }
    await page.screenshot({ path: path.join(output, 'password-lock-hint.png'), fullPage: true });
    await page.locator('[data-account-panel=account-contact]').click();
    await page.locator('#profile-address').fill('Address while sensitive actions locked');
    await page.locator('#profile-address-submit').click();
    await textContains(page.locator('#profile-address-status'), '资料已保存');
    const user = await (await api(context, 'customer', '/auth/me')).json();
    assert.equal(user.email, fixture.users.customer.email);
    assert.equal(user.address, 'Address while sensitive actions locked');
  });
  await scenario('customer-source-and-ownership-filters', async ({ page, newPage }) => {
    await admin(page);
    await page.locator('[data-view=customer-profiles]').click();
    const source = page.getByLabel('客户来源');
    const ownership = page.getByLabel('认领状态');
    assert.deepEqual(await page.locator('#customer-profile-filter > label > span').allTextContents(), ['搜索','认领状态','客户来源']);
    await textContains(page.locator('#customer-profiles-table'), 'Private Alpha');
    await source.selectOption('all');
    await ownership.selectOption('unclaimed');
    const customer = page.locator('#customer-profiles-table tr').filter({hasText:'Registered Customer'});
    await customer.locator('summary').click();
    await customer.getByRole('button', {name:'开始跟进'}).click();
    await page.locator('dialog[open] [data-customer-action=claim]').click();
    await page.waitForFunction(() => document.querySelector('#customer-workspace-source').value === 'claimed');
    await page.locator('dialog[open] [data-customer-action=account]').waitFor({state:'attached'});
    await textContains(page.locator('dialog[open] h2'), 'Registered Customer');
    await page.locator('dialog[open] button[aria-label=关闭]').click();
    await textContains(page.locator('#customer-profiles-table'), 'Registered Customer');
    assert.equal(await ownership.inputValue(), 'all');
    assert.equal(await page.locator('#customer-profiles-table').getByText('Private Alpha').count(), 0);
    await page.setViewportSize({width:393,height:850});
    const filterFields = page.locator('#customer-profile-filter > label');
    const bounds = await filterFields.evaluateAll(labels => labels.map(el => {
      const {y,right} = el.getBoundingClientRect();
      return {y,right};
    }));
    assert(bounds.every((rect,i) => rect.right <= 393 && (!i || rect.y > bounds[i-1].y)));
    await page.locator('#customer-profile-query').fill('Registered Customer');
    await source.selectOption('created');
    await textContains(page.locator('#customer-profile-page-info'), '共 0 条');
    assert.equal(await page.locator('#customer-profile-query').inputValue(), 'Registered Customer');
    await source.selectOption('all');
    await ownership.selectOption('claimed');
    await textContains(page.locator('#customer-profiles-table'), 'Registered Customer');
    const other = await newPage();
    await admin(other, 'b');
    await other.locator('[data-view=customer-profiles]').click();
    await other.getByLabel('客户来源').selectOption('claimed');
    await textContains(other.locator('#customer-profile-page-info'), '共 0 条');
    await other.getByLabel('客户来源').selectOption('all');
    await textContains(other.locator('#customer-profiles-table'), 'Browser a');
    assert.equal(await other.locator('#customer-profiles-table').getByRole('button', {name:'开始跟进'}).count(), 0);
  });
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.externalRequests, []);
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (browser) await browser.close();
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2));
});

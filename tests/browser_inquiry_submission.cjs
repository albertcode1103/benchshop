const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const webRoot = path.resolve(__dirname, '../apps/web');

async function checkInquiry(browser, { lang, width, source }) {
  const page = await browser.newPage({ viewport: { width, height: 852 }, hasTouch: width < 1024 });
  const errors = [], submissions = [];
  let countryReads = 0;
  const countryResponse = Promise.withResolvers();
  const submissionResponse = Promise.withResolvers();
  const endpoint = '/api/v1/customer/inquiries/' + source;
  const countries = [
    { code: 'CN', name: lang === 'en' ? 'China' : '中国', calling_code: '+86' },
    { code: 'DE', name: lang === 'en' ? 'Germany' : '德国', calling_code: '+49' },
    { code: 'JM', name: lang === 'en' ? 'Jamaica' : '牙买加', name_en: 'Jamaica', name_zh: '牙买加', calling_code: '+1' },
  ];
  const account = { id: 'fixture', role: 'customer', display_name: 'Fixture', phone_country: 'DE', phone: '15123456789' };
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(language => {
    localStorage.setItem('boten-language', language);
    sessionStorage.setItem('boten_user_token', 'synthetic');
  }, lang);
  await page.route('**/*', async route => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/auth/countries')) {
      countryReads++;
      if (countryReads === 1) return route.abort('connectionreset'); // Initial auth fallback.
      if (countryReads === 2) return route.fulfill({ status: 503, json: {} });
      if (countryReads === 3) return route.fulfill({ json: { items: [] } });
      if (countryReads === 4) return route.fulfill({ json: { items: [countries[0], {}] } });
      await countryResponse.promise;
      return route.fulfill({ json: { items: countries } });
    }
    if (pathname === endpoint) {
      const body = route.request().postDataJSON();
      submissions.push(body);
      if (submissions.length === 1) return route.fulfill({ status: 422, json: { detail: [{ loc: ['body', 'contact'], msg: 'Invalid contact' }] } });
      if (submissions.length === 2) return route.abort('connectionreset');
      await submissionResponse.promise;
      return route.fulfill({ status: 201, json: { inquiry_number: 'QA-INQUIRY' } });
    }
    if (pathname.startsWith('/api/')) {
      assert.equal(route.request().method(), 'GET', pathname);
      let data = { items: [] };
      if (pathname.endsWith('/auth/me')) data = account;
      if (pathname.endsWith('/products')) data = { items: [{ id: 'fixture', visible_zh: true, visible_en: true }] };
      if (pathname.endsWith('/snapshot')) data = { id: 'fixture', model: 'Fixture', name: 'Fixture', colors: [{ code: 'red', name: 'Red' }],
        base_option_groups: [{ type: 'motor', name: 'Motor', options: [{ id: 'default', name: 'Default' }] }], optional_categories: [], images: [] };
      if (pathname.endsWith('/cart/kit-items')) data = { items: [{ id: 'kit', quantity: 1, version: 1,
        snapshot: { product_id: 'fixture', product_model: 'Fixture', category_id: 'cri', code: 'KIT-1', name_en: 'Test kit', name_zh: '测试套件' } }] };
      return route.fulfill({ json: data });
    }
    const file = path.resolve(webRoot, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (file.startsWith(webRoot + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file });
    return route.fulfill({ status: 404, body: '' });
  });
  try {
    await page.goto('http://benchshop.test/');
    await page.waitForFunction(() => Boolean(currentUser));
    assert.equal(await page.locator('#auth-country').inputValue(), 'CN');
    assert.equal(await page.locator('#auth-country option[value=CN]').textContent(), `${countries[0].name} (+86)`);
    if (source === 'cart') {
      await page.locator('#cart-toggle').click();
      await page.locator('#cart-inquiry').click();
    } else {
      await page.locator('#home-device').click();
      if (width < 1024) await page.locator('#summary-toggle').click();
      await page.locator('#sales-contact-open').click();
      await page.locator('.cart-confirm-actions [value=confirm]').click();
    }
    const dialog = page.locator('.inquiry-dialog[open]');
    const country = dialog.locator('[name=phone_country]');
    const status = dialog.locator('#inquiry-country-status');
    const retry = dialog.getByRole('button', { name: lang === 'en' ? 'Retry loading countries' : '重新加载国家列表' });
    const submit = dialog.locator('[value=submit]');
    const failed = lang === 'en' ? 'The country list could not be loaded.' : '国家列表加载失败。';
    const loading = lang === 'en' ? 'Loading countries…' : '正在加载国家列表…';
    await retry.waitFor();
    assert.equal(await status.innerText(), failed);
    assert.equal(await country.inputValue(), '');
    assert.equal(await country.locator('option[value=CN]').count(), 0);
    assert(await submit.isDisabled());
    const fields = { display_name: 'Updated contact', phone: '15111111111', email: 'updated@example.invalid', message: 'Keep my notes' };
    for (const [name, value] of Object.entries(fields)) await dialog.locator('[name=' + name + ']').fill(value);
    for (const count of [3, 4]) {
      await retry.click();
      await page.waitForFunction(expected => document.querySelector('#inquiry-country-status').textContent === expected, failed);
      assert.equal(countryReads, count);
      assert(await submit.isDisabled());
    }
    await retry.click();
    assert.equal(await status.innerText(), loading);
    assert(await retry.isDisabled());
    await dialog.locator('[name=phone]').press('Enter');
    assert.equal(submissions.length, 0);
    countryResponse.resolve();
    await page.waitForFunction(() => !document.querySelector('#inquiry-country').disabled);
    assert.equal(await country.inputValue(), 'DE');
    assert.equal(await country.locator('option[value=JM]').textContent(), `${countries[2].name} (+1)`);
    assert.equal(await dialog.locator('#inquiry-calling-code').innerText(), '+49');
    for (const [name, value] of Object.entries(fields)) assert.equal(await dialog.locator('[name=' + name + ']').inputValue(), value);
    const picker = dialog.getByRole('combobox');
    const list = dialog.getByRole('listbox');
    await picker.click();
    assert.equal(await list.getByRole('option').count(), countries.length);
    await picker.press('Enter');
    assert.equal(await country.inputValue(), 'DE');
    await picker.click();
    const currentOption = list.locator('[data-country-code="DE"]');
    if (width < 1024) await currentOption.tap();
    else await currentOption.click();
    assert.equal(await picker.getAttribute('aria-expanded'), 'false');
    await picker.fill('wrong-country');
    assert.equal(await list.getByRole('option').count(), 0);
    await picker.press('Enter');
    assert.equal(submissions.length, 0);
    await picker.press('Escape');
    assert(await dialog.isVisible());
    assert.equal(await country.inputValue(), 'DE');
    assert.equal(await picker.inputValue(), `${countries[1].name} (+49)`);
    await country.evaluate(select => { select.value = ''; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await submit.click();
    assert.equal(submissions.length, 0);
    assert(await picker.evaluate(input => input === document.activeElement));
    await picker.fill(lang === 'en' ? '牙买' : 'jama');
    assert.equal(await list.getByRole('option').count(), 1);
    await picker.press('ArrowDown');
    await picker.press('Enter');
    assert.equal(await country.inputValue(), 'JM');
    assert.equal(await dialog.locator('#inquiry-calling-code').innerText(), '+1');
    fields.phone = '8765550100';
    await dialog.locator('[name=phone]').fill(fields.phone);
    const result = dialog.locator('.inquiry-dialog-status');
    await submit.click();
    await result.filter({ hasText: lang === 'en' ? 'invalid' : '校验失败' }).waitFor();
    assert(!(await result.innerText()).includes('[object Object]'));
    await submit.click();
    await result.filter({ hasText: lang === 'en' ? 'network' : '网络' }).waitFor();
    await submit.click();
    await submit.evaluate(el => el.click());
    assert(await submit.isDisabled());
    submissionResponse.resolve();
    await result.filter({ hasText: 'QA-INQUIRY' }).waitFor();
    assert.equal(submissions.length, 3);
    const keys = source === 'cart' ? [] : ['color', 'product_id', 'selections'];
    assert.deepEqual(Object.keys(submissions[0]).sort(), [...keys, 'contact', 'idempotency_key', 'lang', 'message'].sort());
    assert.deepEqual(submissions[0].contact, { phone_country: 'JM', display_name: fields.display_name, email: fields.email, phone: fields.phone });
    assert.equal(submissions[0].message, fields.message);
    assert.notEqual(submissions[0].idempotency_key, submissions[1].idempotency_key);
    assert.deepEqual(submissions[1], submissions[2]);
    assert.equal(countryReads, 5);
    assert.deepEqual(errors, []);
    console.log('PASS', source, lang, width, 'country failure, retry, preserved fields, validation and idempotent submission (mocked API)');
  } finally {
    countryResponse.resolve();
    submissionResponse.resolve();
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    await checkInquiry(browser, { lang: 'en', width: 1440, source: 'current-configuration' });
    await checkInquiry(browser, { lang: 'zh', width: 393, source: 'current-configuration' });
    await checkInquiry(browser, { lang: 'en', width: 1440, source: 'cart' });
    await checkInquiry(browser, { lang: 'zh', width: 393, source: 'cart' });
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

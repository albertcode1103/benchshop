// Real customer -> sales -> customer -> administrator flow on synthetic local data.
const { fillRequiredInquiryContact } = require('./inquiry_browser_helpers.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const origin = process.env.BOTEN_E2E_SITE_ORIGIN;
const target = new URL(origin);
assert(target.hostname === '127.0.0.1' && target.protocol === 'http:' && target.port);
const fixture = JSON.parse(fs.readFileSync(process.env.BOTEN_E2E_FIXTURE, 'utf8'));
const output = process.env.BOTEN_E2E_OUTPUT;
const language = process.env.BOTEN_CATALOG_LANGUAGE || 'zh';
const width = Number(process.env.BOTEN_CATALOG_WIDTH || 1440);
assert(['zh', 'en'].includes(language) && [1440, 393, 320].includes(width));
const report = { language, width, checks: [], pageErrors: [], externalRequests: [] };
let browser, context;
const passed = name => { report.checks.push(name); console.log('PASS', name); };
const contains = (locator, text) => locator.filter({ hasText: text }).waitFor();
const editor = page => page.locator('.quote-editor-dialog[open]');

async function checkCatalogCard(card) {
  const bounds = await card.evaluate(element => {
    const rect = selector => element.querySelector(selector).getBoundingClientRect();
    const image = rect('.catalog-product-media');
    const name = rect('h3');
    const quantity = rect('.catalog-quantity-control');
    const grid = element.closest('.catalog-product-grid');
    const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    return {
      imageOnLeft: image.width > 0 && image.right <= name.left && image.right <= quantity.left,
      controlsBelowName: name.bottom <= quantity.top && quantity.right <= element.getBoundingClientRect().right,
      columns: cols,
      overflows: element.scrollWidth > element.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth,
    };
  });
  assert.deepEqual(bounds, { imageOnLeft: true, controlsBelowName: true, columns: width === 1440 ? 2 : 1, overflows: false });
  assert.doesNotMatch(await card.innerText(), /(?:CNY|USD|[¥￥$]|参考价|Reference price)/i);
  assert(await card.locator('.catalog-quantity-label').isHidden());
  assert(await card.getByRole('spinbutton', {name: language === 'en' ? 'Quantity' : '数量', exact: true}).isVisible());
  const touch = await card.evaluate(() => matchMedia('(pointer: coarse)').matches);
  for (const step of await card.locator('[data-quantity-step]').all()) {
    const size = await step.boundingBox();
    assert.equal(size.width, touch ? 44 : 30);
    assert.equal(size.height, touch ? 44 : 32);
  }
}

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

async function editHomeImage(page, type, png = null) {
  const section = type === 'tools' ? 'tool-catalog' : 'accessory-catalog';
  if (await page.locator('#menu-button').isVisible()) await page.locator('#menu-button').click();
  await page.locator(`[data-view=${section}]`).click();
  await page.locator('#catalog-home-image-action').waitFor();
  if (await page.locator('#menu-button').isVisible()) await page.locator('#menu-button').click();
  await page.locator(`[data-view=${section}]`).click();
  await page.locator('#catalog-home-image-action').click();
  const dialog = page.locator('#catalog-home-image-dialog[open]');
  assert.match(await dialog.locator('h2').innerText(), type === 'tools' ? /工具目录/ : /附件目录/);
  assert(await dialog.evaluate(d => d.querySelector('.catalog-home-image-body').scrollWidth <= d.querySelector('.catalog-home-image-body').clientWidth));
  if (png) {
    const upload = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/admin/media'));
    await dialog.locator('[type=file]').setInputFiles({ name: `${type}.png`, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    const response = await upload;
    assert.equal(response.status(), 201, await response.text());
    await dialog.locator('[data-catalog-image-preview] img').waitFor();
    await dialog.screenshot({ path: path.join(output, `settings-${type}.png`) });
  } else {
    await dialog.locator('[data-reset-home-image]').click();
    assert.match(await dialog.locator('[data-catalog-image-preview]').innerText(), /默认图片/);
  }
  const save = page.waitForResponse(r => r.request().method() === 'PATCH' && new URL(r.url()).pathname.endsWith(`/catalog-${type}/home-image`));
  await dialog.getByRole('button', { name: '保存主图' }).click();
  const response = await save;
  assert.equal(response.status(), 200, await response.text());
  await dialog.waitFor({ state: 'hidden' });
  return (await response.json()).home_image_path;
}
(async () => {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  report.browserVersion = browser.version();
  context = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: width < 768, serviceWorkers: 'block', acceptDownloads: true });
  context.setDefaultTimeout(15000);
  await context.addInitScript(value => localStorage.setItem('boten-language', value), language);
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
  if (process.env.BOTEN_CATALOG_HOME_IMAGES_ONLY === '1') {
    const staff = await page();
    await admin(staff, 'a');
    const covers = {
      tools: await editHomeImage(staff, 'tools', 'iVBORw0KGgoAAAANSUhEUgAAAEgAAAA4CAIAAADRrSnRAAAAyElEQVR4nO3awQ3CMBAF0WFEWTRGBTSWYjgh0QEtxChOyIh3Tnb3y44PVi7P15siiZIoiZIoiZIoiZIoiZIoiZKo6xfv3B4Pdrfc70PPe4pUX/R1avVtDXX3LKlGZ3DzirPd1k3yPxUnHFxTt4ZESZRESZRESZRESZRESZRESZRESZRESZRESdR1w1q/c+FDeMXc86JmE8u6SQZW7BeyLatnGNuKx2Yb6j78jR2VbbTv5f8v1clIlERJlERJlERJlERJlEcPMMsHcW4lTVMKxMkAAAAASUVORK5CYII='),
      accessories: await editHomeImage(staff, 'accessories', 'iVBORw0KGgoAAAANSUhEUgAAAEgAAAA4CAIAAADRrSnRAAAAzUlEQVR4nO3awa3CMBAG4WFEebnRA0W9Ht6NWqiADmiAFmIUEzLiOye7+8uOD1ZOz8edIomSKImSKImSKImSKImSKImSqPMb79yuFz5u+fsfet5DpHqjr1Orb2uou0dJNTqDm1ec7bZukt+pOOHgmro1JEqiJEqiJEqiJEqiJEqiJEqiJEqiJEqiJEqizhvW+p4LH8Ir5icvajaxrJtkYMW+IduyeoaxrbhvtqHuw9/YXtlG+55+/1IdjERJlERJlERJlERJlES59wCzvADGUSU8Cbk5AQAAAABJRU5ErkJggg=='),
    };
    const customer = await page();
    const showCovers = async (expected) => {
      await customer.goto(origin + '/');
      for (const [type, image] of Object.entries(expected)) {
        const imageCard = customer.locator(`[data-home-type="${type}"] img`);
        await customer.waitForFunction(({ type, image }) => {
          const card = document.querySelector(`[data-home-type="${type}"] img`);
          return card?.dataset.imageOriginal?.endsWith(image) && card.complete && card.naturalWidth > 0;
        }, { type, image });
        assert(await imageCard.isVisible());
      }
    };
    await showCovers(covers);
    await customer.locator('.home-directories').screenshot({ path: path.join(output, 'homepage-custom-covers.png') });
    assert.equal(await editHomeImage(staff, 'tools'), null);
    await showCovers({ ...covers, tools: 'assets/images/placeholder-option.svg' });
    passed('independent-home-catalog-cover-upload-and-reset');
    assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.externalRequests, []);
    return;
  }
  const customer = await page();
  await customer.goto(origin + '/?auth=login');
  await customer.locator('#auth-tab-email').click();
  await customer.locator('#auth-email').fill(fixture.users.customer.email);
  await customer.locator('#auth-password').fill(fixture.password);
  await customer.locator('#auth-submit').click();
  await customer.locator('#auth-dialog').waitFor({ state: 'hidden' });
  await customer.locator('#home-device:not([disabled])').click();
  if (width < 768) await customer.locator('#summary-toggle').click();
  await customer.locator('#save-cart:not([disabled])').waitFor();
  const saved = customer.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/configs'));
  await customer.locator('#save-cart').click();
  await customer.locator('.cart-confirm-dialog[open] button[value=confirm]').click();
  const response = await saved; assert(response.ok(), await response.text());
  await customer.locator('#cart-close').click();
  if (width < 768 && await customer.locator('#summary-toggle').getAttribute('aria-expanded') === 'true') await customer.locator('#summary-toggle').click();
  await customer.locator('a.brand').click();
  await customer.locator('[data-home-catalog="tools"]').click();
  let writes = 0;
  customer.on('request', r => { if (r.method() === 'PUT' && r.url().includes('/cart/catalog-options/')) writes++; });
  const item = customer.locator('[data-catalog-item="journey-tool"]');
  await item.waitFor();
  await checkCatalogCard(item);
  assert.equal(await item.locator('input').inputValue(), '0');
  await item.locator('[data-quantity-step="1"]').click();
  assert.equal(writes, 0, 'selection remains a draft');
  if (width < 1024) await customer.locator('#catalog-summary-toggle').click();
  assert.match(await customer.locator('#catalog-cart-summary-list').innerText(), /× 1/);
  const added = customer.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/cart/catalog-options/'));
  await customer.locator('#catalog-summary-update').click(); assert((await added).ok());
  await customer.locator('#catalog-summary-update:disabled').waitFor();
  if (width < 1024) await customer.locator('#catalog-summary-close').click();
  if (width === 1440) {
    await item.locator('input').fill('2'); await item.locator('input').dispatchEvent('change');
    const second = customer.locator('[data-catalog-item="journey-tool-2"]');
    await second.locator('input').fill('1'); await second.locator('input').dispatchEvent('change');
    await customer.route('**/cart/catalog-options/journey-tool-2', route => route.fulfill({status: 500, json: {detail:'synthetic failure'}}));
    await customer.locator('#catalog-summary-update').click();
    await customer.locator('#catalog-summary-status').filter({hasText: language === 'en' ? 'Updated 1 of 2' : '已更新 1/2'}).waitFor();
    await customer.unroute('**/cart/catalog-options/journey-tool-2');
    assert.equal(await item.locator('input').inputValue(), '2');
    assert.equal(await second.locator('input').inputValue(), '0');
    await item.locator('input').fill('3'); await item.locator('input').dispatchEvent('change');
    const token = await customer.evaluate(() => sessionStorage.getItem('boten_user_token'));
    const otherTab = await page();
    await otherTab.addInitScript(value => sessionStorage.setItem('boten_user_token', value), token);
    await otherTab.goto(origin + '/');
    await otherTab.locator('[data-home-catalog="tools"]').click();
    const otherItem = otherTab.locator('[data-catalog-item="journey-tool"]');
    await otherItem.waitFor();
    await otherTab.waitForFunction(() => document.querySelector('[data-catalog-item="journey-tool"] input')?.value === '2');
    await otherItem.locator('input').fill('4'); await otherItem.locator('input').dispatchEvent('change');
    const concurrent = otherTab.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/cart/catalog-options/journey-tool'));
    await otherTab.locator('#catalog-summary-update').click();
    assert((await concurrent).ok());
    await otherTab.locator('#catalog-summary-update:disabled').waitFor();
    await otherTab.close();
    const conflict = customer.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/cart/catalog-options/journey-tool'));
    await customer.locator('#catalog-summary-update').click();
    assert.equal((await conflict).status(), 409);
    await customer.locator('#catalog-summary-status').filter({hasText: language === 'en' ? 'Updated 0 of 1' : '已更新 0/1'}).waitFor();
    assert.equal(await item.locator('input').inputValue(), '4');
    await item.locator('input').fill('1'); await item.locator('input').dispatchEvent('change');
    const reset = customer.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/cart/catalog-options/journey-tool'));
    await customer.locator('#catalog-summary-update').click(); assert((await reset).ok());
    await customer.locator('#catalog-summary-update:disabled').waitFor();
    passed('catalog-partial-failure-and-concurrent-conflict');
  }
  await customer.evaluate(() => window.selectMarketplaceCatalog('accessories'));
  const accessory = customer.locator('[data-catalog-item="journey-accessory"]');
  await accessory.waitFor();
  await checkCatalogCard(accessory);
  passed('tool-and-accessory-horizontal-cards-quantity-only');
  await accessory.locator('[data-quantity-step="1"]').click();
  if (width < 1024) await customer.locator('#catalog-summary-toggle').click();
  const accessoryAdd = customer.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/cart/catalog-options/journey-accessory'));
  await customer.locator('#catalog-summary-update').click(); assert((await accessoryAdd).ok());
  await customer.locator('#catalog-summary-update').filter({hasText: language === 'en' ? 'Cart updated' : '购物车已更新'}).waitFor();
  if (width < 1024) await customer.locator('#catalog-summary-close').click();
  await accessory.locator('[data-quantity-step="-1"]').click();
  await customer.locator('.cart-confirm-dialog[open] button[value=confirm]').click();
  if (width < 1024) await customer.locator('#catalog-summary-toggle').click();
  const accessoryRemove = customer.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/cart/catalog-options/journey-accessory'));
  await customer.locator('#catalog-summary-update').click(); assert((await accessoryRemove).ok());
  await customer.locator('#catalog-summary-update:disabled').waitFor();
  if (width < 1024) await customer.locator('#catalog-summary-close').click();
  await customer.locator('#cart-toggle').click();
  await customer.locator('#cart-inquiry').click();
  const submitted = customer.waitForResponse(r => r.url().endsWith('/customer/inquiries/cart') && r.request().method() === 'POST');
  await customer.locator('.inquiry-dialog [name=message]').fill('Real catalog synthetic inquiry');
  await fillRequiredInquiryContact(customer);
  await customer.locator('.inquiry-dialog button[value=submit]').click();
  const result = await submitted; assert.equal(result.status(), 201);
  report.inquiry = await result.json();
  assert.equal(report.inquiry.language, language);
  assert.equal(report.inquiry.item_count, 2);
  assert.equal(report.inquiry.items.filter(item => item.item_type === "device_config" && item.snapshot.product.id === "catalog-device").length, 1);
  assert.equal(report.inquiry.items.filter(item => item.item_type === "tool").length, 1);
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.externalRequests, []);
  passed('real-catalog-device-save-tool-select-mixed-cart-inquiry');
})().catch(async error => {
  report.error = String(error); console.error(error); process.exitCode = 1;
  if (context) for (const [index, page] of context.pages().entries()) await page.screenshot({ path: path.join(output, `failure-${index}.png`), fullPage: true }).catch(() => {});
}).finally(async () => {
  if (browser) await browser.close();
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2));
});

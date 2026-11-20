const assert = require('node:assert/strict');
const { fillRequiredInquiryContact } = require('./inquiry_browser_helpers.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const origin = process.env.BOTEN_E2E_SITE_ORIGIN;
const fixture = JSON.parse(fs.readFileSync(process.env.BOTEN_E2E_FIXTURE, 'utf8'));
const output = process.env.BOTEN_E2E_OUTPUT;
const report = {checks: [], errors: []};

async function openCartAfterKitAdded(page, lang, width) {
  const success = lang === 'en' ? 'Added to cart' : '已加入购物车';
  await page.waitForFunction(text => document.getElementById('kit-summary-add').textContent === text, success);
  assert(!await page.locator('#kit-summary-status').isVisible());
  assert.equal(await page.locator('#cart-panel.open').count(), 0);
  if (width < 1024) await page.locator('#kit-summary-close').click();
  await page.locator('#cart-toggle').click();
  await page.locator('#cart-panel.open').waitFor();
}

(async () => {
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    for (const [lang, width] of [['zh', 1440], ['zh', 393], ['zh', 320], ['en', 1440], ['en', 393], ['en', 320]]) {
      const context = await browser.newContext({viewport: {width, height: 900}, serviceWorkers: 'block'});
      await context.addInitScript(language => localStorage.setItem('boten-language', language), lang);
      const page = await context.newPage();
      page.on('pageerror', error => report.errors.push(error.message));
      await page.goto(origin + '/?auth=login');
      await page.locator('#auth-tab-email').click();
      await page.locator('#auth-email').fill(fixture.users.customer.email);
      await page.locator('#auth-password').fill(fixture.password);
      await page.locator('#auth-submit').click();
      await page.locator('#auth-dialog').waitFor({state: 'hidden'});
      await page.locator('#home-device:not([disabled])').click();
      await page.locator('#purchase-mode').selectOption('kits');
      assert.match(await page.locator('#standalone-kit-title').innerText(), lang === 'en' ? /CATALOG TEST · Test kits only/i : /CATALOG TEST · 仅购测试套件/i);
      assert.equal(await page.locator('#preview-area').isVisible(), false);
      assert.equal(await page.locator('.device-overview').isVisible(), false);
      assert.equal(await page.locator('#motor-section').isVisible(), false);
      await page.locator('[data-kit-option="kit-option"]').waitFor();
      const note = page.locator('[data-kit-card="kit-option"] .option-special-note');
      assert.equal(await note.textContent(), lang === 'en' ? 'Requires accessory <required>' : '必选配件 <必需>');
      assert.equal(await note.locator('required').count(), 0, 'special note must be text, not HTML');
      assert.equal(await page.locator('[data-kit-card="kit-pending"] .option-special-note').count(), 0);
      if (width === 393) {
        await page.locator('[data-kit-option="kit-option"]').fill('2');
        await page.locator('[data-kit-option="kit-second"]').fill('2');
        await page.locator('#kit-summary-toggle').click();
        const groups = page.locator('#kit-summary-list .kit-summary-group');
        assert.equal(await groups.count(), 2);
        for (const group of await groups.all()) {
          const emptySpace = await group.evaluate(e => e.getBoundingClientRect().bottom - e.lastElementChild.getBoundingClientRect().bottom);
          assert(emptySpace < 8, `summary group stretched by ${emptySpace}px`);
        }
        await page.locator('#kit-summary-clear').click();
        await page.locator('#kit-summary-close').click();
      }
      const groupCount = page.locator('.kit-group').filter({has: page.locator('[data-kit-option="kit-option"]')}).locator('.kit-group-count');
      const selectedLabel = n => lang === 'en' ? `Selected ${n} ${n === 1 ? 'unit' : 'units'}` : `已选 ${n} 件`;
      assert.equal(await groupCount.innerText(), selectedLabel(0));
      assert.equal(await page.locator('#standalone-kit-hint').count(), 0);
      assert(await page.locator('#cart-toggle .cart-label').evaluate(e => e.getBoundingClientRect().width <= 1), 'cart label is visually hidden');
      if (width >= 1024) {
        await page.locator('[data-kit-option="kit-second"]').fill('1');
        await page.locator('[data-kit-option="kit-pending"]').fill('1');
        await page.locator('[data-kit-option="kit-option"]').fill('1');
        assert.equal(await groupCount.innerText(), selectedLabel(2));
        const listed = await page.locator('#standalone-kit-list .kit-group').evaluateAll(groups => groups.filter(g => [...g.querySelectorAll('[data-kit-option]')].some(i => +i.value > 0)).map(g => g.querySelector('h3').textContent));
        const summarized = await page.locator('#kit-summary-list .kit-summary-group h3').allTextContents();
        assert.deepEqual(summarized, listed, 'summary follows category order');
        const expected = await page.locator('#standalone-kit-list .kit-group').evaluateAll(groups => groups.flatMap(g => [...g.querySelectorAll('[data-kit-card]')].filter(c => +c.querySelector('input').value > 0).map(c => c.querySelector('.catalog-product-code').textContent)));
        assert.deepEqual(await page.locator('#kit-summary-list .catalog-summary-row strong').allTextContents(), expected, 'summary follows item order');
        await page.screenshot({path:path.join(output, `kit-groups-${lang}-${width}.png`)});
        await page.locator('#kit-summary-clear').click();
        assert.equal(await groupCount.innerText(), selectedLabel(0));
        if (lang === 'zh') {
          await page.locator('[data-kit-option="kit-second"]').fill('1');
          const added=page.waitForResponse(r=>r.url().endsWith('/cart/kit-items') && r.request().method()==='POST');
          await page.locator('#kit-summary-add').click();
          assert.equal((await added).status(),201);
          await openCartAfterKitAdded(page, lang, width);
          const group = page.locator('[data-catalog-cart-group=kits]').filter({hasText:'KIT-2'});
          await group.locator('[data-edit-catalog-group]').click();
          const editor = page.locator('.catalog-group-dialog[open]');
          const row = editor.locator('.catalog-cart-dialog-row').filter({hasText:'KIT-2'});
          await row.locator('[data-mark-catalog-delete]').click();
          const deleted = page.waitForResponse(r => r.url().endsWith('/cart/batch-archive') && r.request().method() === 'POST');
          await editor.locator('button[value=save]').click();
          assert((await deleted).ok());
          await editor.waitFor({state:'hidden'});
          await group.waitFor({state:'detached'});
          await page.locator('#cart-close').click();
        }
      }
      if (width === 320) {
        await page.locator('[data-kit-option="kit-second"]').scrollIntoViewIfNeeded();
        const sticky = await page.locator('.kit-sticky-header').evaluate(e => ({top:e.getBoundingClientRect().top, header:document.querySelector('.site-header').getBoundingClientRect().bottom}));
        assert(Math.abs(sticky.top-sticky.header)<3, 'kit heading and filters stick below the site header');
        await page.screenshot({path:path.join(output, `kit-sticky-${lang}-${width}.png`)});
        await page.locator('#purchase-mode').scrollIntoViewIfNeeded();
      }

      const addButton = '#kit-summary-add';
      assert.equal(await page.locator(addButton).isDisabled(), true);
      assert.equal(await page.locator('#standalone-kit-filters .catalog-filter-chip').count() > 1, true);
      assert.equal(await page.locator('#kit-summary-panel').isVisible(), width >= 1024);
      await page.locator('[data-kit-step="1"]').first().click();
      assert.equal(await page.locator('[data-kit-option="kit-option"]').inputValue(), '1');
      assert.equal(await groupCount.innerText(), selectedLabel(1));
      assert.equal(await page.locator(addButton).isDisabled(), false);
      assert.match(await page.locator('#standalone-kit-summary').innerText(), /1/);
      await page.waitForFunction(() => {
        const mark = document.querySelector('.kit-choice.selected .catalog-product-selected-mark');
        return mark && !mark.hidden && getComputedStyle(mark).display !== 'none';
      });
      if (width >= 1024) assert.equal(await page.locator('#kit-summary-list .catalog-summary-row').count(), 1);
      await page.locator('[data-kit-option="kit-option"]').fill('2');
      assert.equal(await groupCount.innerText(), selectedLabel(2));
      await page.locator('[data-kit-step="-1"][data-kit-target="kit-option"]').click();
      assert.equal(await groupCount.innerText(), selectedLabel(1));
      await page.locator('[data-kit-option="kit-option"]').fill('2');
      if (lang === 'zh' && width === 1440) await page.locator('[data-kit-option="kit-pending"]').fill('1');
      await page.locator('#purchase-mode').selectOption('device');
      await page.locator('#purchase-mode').selectOption('kits');
      assert.equal(await page.locator('[data-kit-option="kit-option"]').inputValue(), '2');
      if (width < 1024) {
        const toggle=page.locator('#kit-summary-toggle');
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-expanded'),'true');
        assert.equal(await page.locator('#kit-summary-panel').getAttribute('aria-modal'),'true');
        assert(await page.locator('.config-stage').evaluate(e=>e.inert));
        const panelBox = await page.locator('#kit-summary-panel').boundingBox();
        assert.equal(panelBox.width,width);
        assert.equal(panelBox.height,900);
        assert(await page.locator('#kit-summary-list .catalog-summary-row').count());
        await page.locator('#kit-summary-add').focus();
        await page.keyboard.press('Tab');
        assert(await page.locator('#kit-summary-clear').evaluate(e=>e===document.activeElement), 'focus must remain in preview');
        await page.screenshot({path:path.join(output, `kit-expanded-${lang}-${width}.png`)});
        await page.keyboard.press('Escape');
        assert.equal(await toggle.getAttribute('aria-expanded'),'false');
        assert(await toggle.evaluate(e=>e===document.activeElement));
        assert(!(await page.locator('.config-stage').evaluate(e=>e.inert)));
        await toggle.click();
      }
      const posted = page.waitForResponse(r => r.url().endsWith('/cart/kit-items') && r.request().method() === 'POST');
      await page.locator(addButton).click();
      assert.equal((await posted).status(), 201);
      await openCartAfterKitAdded(page, lang, width);
      assert.match(await page.locator('#cart-items').innerText(), /CATALOG TEST/);
      assert.match(await page.locator('#cart-items').innerText(), /KIT-1/);
      const kitCard = page.locator('[data-catalog-cart-group=kits]').first();
      assert.equal(await kitCard.locator('button').count(), 2);
      assert.equal(await kitCard.locator('input').count(), 0);
      if (width === 320 || width === 1440) await page.screenshot({path:path.join(output, `kit-cart-${lang}-${width}.png`)});
      const layout = await kitCard.locator('.cart-catalog-group-row').first().evaluate(row => {
        const name = row.querySelector('span').getBoundingClientRect();
        const quantity = row.querySelector('b').getBoundingClientRect();
        return quantity.left >= name.right - 1 && quantity.right <= row.getBoundingClientRect().right + 1;
      });
      assert(layout, `cart kit layout ${lang} ${width}`);
      if (lang === 'zh' && width === 1440) {
        const pdfDownload = page.waitForEvent('download');
        await page.locator('#cart-share-export').click();
        await page.locator('#cart-share-note').fill('隔离套件导出');
        await page.locator('.cart-share-note-dialog button[value=pdf]').click();
        const download = await pdfDownload;
        assert.match(download.suggestedFilename(), /\.pdf$/i);
        await download.cancel().catch(() => {});
        report.checks.push('zh-1440-cart-config-pdf');
      }
      if (lang === 'zh' && width === 1440) {
        const token = await page.evaluate(() => sessionStorage.getItem('boten_user_token'));
        const secondTab = await context.newPage();
        await secondTab.addInitScript(value => sessionStorage.setItem('boten_user_token', value), token);
        await secondTab.goto(origin + '/');
        await secondTab.waitForLoadState('networkidle');
        await secondTab.locator('#cart-toggle').click();
        for (const browserPage of [page, secondTab]) {
          await browserPage.locator('[data-edit-catalog-group=kits]').first().click();
        }
        const editor = page.locator('.catalog-group-dialog[open]');
        const firstInput = editor.locator('input').first();
        const staleEditor = secondTab.locator('.catalog-group-dialog[open]');
        const staleInput = staleEditor.locator('input').first();
        const original = Number(await firstInput.inputValue());
        await firstInput.fill(String(original + 1));
        const updated = page.waitForResponse(r => r.url().includes('/cart/kit-items/') && r.request().method() === 'PATCH');
        await editor.locator('button[value=save]').click();
        assert.equal((await updated).status(), 200);
        await editor.waitFor({state:'hidden'});
        await staleInput.fill(String(original + 2));
        const stale = secondTab.waitForResponse(r => r.url().includes('/cart/kit-items/') && r.request().method() === 'PATCH');
        await staleEditor.locator('button[value=save]').click();
        assert.equal((await stale).status(), 409);
        await staleEditor.waitFor({state:'hidden'});
        assert.match(await secondTab.locator('#cart-operation-status').innerText(), /0\/1/);
        await secondTab.close();
        report.checks.push('two-tab-kit-version-conflict');
        await page.locator('#cart-close').click();
        await page.locator('#purchase-mode').selectOption('device');
        const saved = page.waitForResponse(r => r.url().endsWith('/configs') && r.request().method() === 'POST');
        await page.locator('#save-cart').click();
        const confirm = page.locator('.cart-confirm-dialog[open] button[value=confirm]');
        await Promise.race([saved, confirm.waitFor({state:'visible'})]);
        if (await confirm.isVisible()) await confirm.click();
        assert((await saved).ok());
        await page.locator('#cart-panel.open').waitFor();
        assert.equal(await page.locator('#cart-items .cart-item').count(), 2);
        report.checks.push('mixed-device-and-kit-cart');
      }
      const shared = page.waitForResponse(r => r.url().endsWith('/cart/share') && r.request().method() === 'POST');
      await page.locator('#cart-share-export').click();
      await page.locator('#cart-share-note').fill('Synthetic kit share');
      await page.locator('.cart-share-note-dialog button[value=share]').click();
      const shareResponse = await shared;
      assert.equal(shareResponse.status(), 201);
      const share = await shareResponse.json();
      await page.locator('#share-close').click();
      await page.locator('#account-toggle').click();
      await page.locator('dialog.account-quotes-drawer[open] [data-action=share]').click();
      await page.locator('#customer-share-code').fill(share.code);
      await page.locator('#customer-share-search').click();
      await page.locator('#customer-share-content .customer-share-item').getByText('KIT-1', {exact: false}).waitFor();
      assert.match(await page.locator('#customer-share-content').innerText(), /CATALOG TEST/);
      const imported = page.waitForResponse(r => r.url().includes(`/customer/shares/${share.code}/import`) && r.request().method() === 'POST');
      await page.locator('#customer-share-import').click();
      assert.equal((await imported).status(), 200);
      report.checks.push(`${lang}-${width}-kit-cart-share`);
      if (lang === 'zh' && width === 1440) {
        await page.locator('#customer-share-close').click();
        await page.locator('#cart-toggle').click();
        await page.locator('#cart-inquiry').click();
        assert.match(await page.locator('.inquiry-dialog').innerText(), /测试套件/);
        const submitted = page.waitForResponse(r => r.url().endsWith('/customer/inquiries/cart') && r.request().method() === 'POST');
        await fillRequiredInquiryContact(page);
        await page.locator('.inquiry-dialog button[value=submit]').click();
        const inquiryResponse = await submitted;
        assert.equal(inquiryResponse.status(), 201);
        const inquiry = await inquiryResponse.json();
        assert(inquiry.items.some(item => item.item_type === 'standalone_kit'));
        assert(inquiry.items.some(item => item.item_type === 'device_config'));
        await page.goto(origin + '/account/#my-inquiries');
        await page.locator(`[data-open-inquiry="${inquiry.id}"]`).click();
        await page.locator('#profile-business-dialog .profile-detail-group').last().waitFor();
        const headings = await page.locator('#profile-business-dialog h3').allTextContents();
        report.profileHeadings = headings;
        const devicePosition = headings.findIndex(text => text.trim() === '设备');
        const kitPosition = headings.findIndex(text => text.includes('CATALOG TEST'));
        assert(devicePosition >= 0 && kitPosition > devicePosition);
        report.checks.push('profile-inquiry-device-before-kits');
        const sales = await context.newPage();
        sales.on('pageerror', error => report.errors.push(error.message));
        await sales.goto(origin + '/admin/');
        await sales.locator('#login-identifier').fill(fixture.users.a.email);
        await sales.locator('#login-password').fill(fixture.password);
        await sales.locator('#login-form button[type=submit]').click();
        await sales.locator('#admin-app').waitFor({state: 'visible'});
        await sales.locator('[data-view=inquiries]').click();
        await sales.locator(`.business-row-actions [data-view-inquiry="${inquiry.id}"]`).click();
        await sales.locator('[data-detail-kind=inquiry] .share-drawer-body').getByText('CATALOG TEST', {exact: false}).first().waitFor();
        assert.match(await sales.locator('[data-detail-kind=inquiry] .share-drawer-body').innerText(), /CATALOG TEST/);
        await sales.locator('[data-detail-close]').first().click();
        const inquiryRow = sales.locator('#inquiries-table tr').filter({hasText: inquiry.inquiry_number});
        await inquiryRow.locator('summary').click();
        const converted = sales.waitForResponse(r => r.url().endsWith('/convert-to-quote'));
        await sales.locator(`[data-quote-inquiry="${inquiry.id}"]`).click();
        const quoteResponse = await converted;
        assert(quoteResponse.ok(), await quoteResponse.text());
        const quote = (await quoteResponse.json()).quote;
        const editor = sales.locator('.quote-editor-dialog[open]');
        await editor.waitFor();
        assert.match(await editor.innerText(), /CATALOG TEST/);
        assert.match(await editor.locator('.quote-commerce-group-title').allTextContents().then(items => items.join(' ')), /单独选购 · 适用于 CATALOG TEST · 测试套件/);
        assert.match(await editor.innerText(), /KIT-1/);
        assert.match(await editor.innerText(), /待报价/);
        assert.equal((await editor.locator('.quote-total').innerText()).trim(), '待报价');
        const pendingRow = editor.locator('.quote-edit-row').filter({hasText: 'KIT-PENDING'});
        await pendingRow.locator('[data-q=price]').fill('25');
        assert.equal(await pendingRow.locator('.quote-pending-label').isVisible(), false);
        assert.notEqual((await editor.locator('.quote-total').innerText()).trim(), '待报价');
        await editor.locator('button[value=save]').click();
        await editor.waitFor({state: 'detached'});
        assert(quote.items.some(item => item.kind === 'standalone_kit'));
        assert(quote.items.some(item => item.kind === 'standalone_kit' && item.code === 'KIT-PENDING' && item.price_pending));
        const savedQuote = await sales.evaluate(async id => {
          const response = await fetch(`/api/v1/quotes/${encodeURIComponent(id)}`, {headers:{Authorization:`Bearer ${sessionStorage.getItem('boten_admin_token')}`}});
          return response.json();
        }, quote.id);
        assert(savedQuote.items.some(item => item.code === 'KIT-PENDING' && item.price === 25 && item.price_pending === false));
        report.checks.push('zh-kit-inquiry-quote-save');
        await sales.locator('[data-view=shares]').click();
        const shareRow = sales.locator('#shares-table tr').filter({has: sales.locator(`[data-quote-share="${share.code}"]`)});
        await shareRow.locator('summary').click();
        await shareRow.locator(`[data-quote-share="${share.code}"]`).click();
        await editor.waitFor();
        const directPending = editor.locator('.quote-edit-row').filter({hasText:'KIT-PENDING'});
        assert.equal(await directPending.locator('.quote-pending-label').isVisible(), true);
        assert.equal((await editor.locator('.quote-total').innerText()).trim(), '待报价');
        const directSave = sales.waitForResponse(r => r.url().endsWith('/api/v1/quotes') && r.request().method() === 'POST');
        await editor.locator('button[value=save]').click();
        const directResponse = await directSave;
        assert(directResponse.ok(), await directResponse.text());
        const directQuote = await directResponse.json();
        assert(directQuote.items.some(item => item.kind === 'standalone_kit' && item.code === 'KIT-PENDING' && item.price_pending));
        await editor.waitFor({state:'detached'});
        await sales.locator('[data-view=quotes]').click();
        const quoteRow = sales.locator('#quotes-table tr').filter({has: sales.locator(`[data-quote-deliver="${directQuote.id}"]`)});
        await quoteRow.locator('summary').click();
        await quoteRow.locator(`[data-quote-deliver="${directQuote.id}"]`).click();
        const delivered = sales.waitForResponse(r => r.url().endsWith('/deliver') && r.request().method() === 'POST');
        await sales.locator('.confirm-dialog button[value=confirm]').click();
        assert((await delivered).ok());
        await page.locator('#profile-business-dialog-close').click();
        await page.goto(origin + '/account/#my-quotes');
        await page.reload();
        const customerQuote = page.locator('.profile-business-card').filter({has: page.locator(`[data-open-quote="${directQuote.id}"]`)});
        await customerQuote.waitFor();
        assert.match(await customerQuote.innerText(), /待报价/);
        await customerQuote.locator(`[data-open-quote="${directQuote.id}"]`).click();
        await page.locator('#profile-business-dialog').getByText('待报价').first().waitFor();
        assert.match(await page.locator('#profile-business-dialog').innerText(), /待报价/);
        report.checks.push('customer-pending-quote-list-and-detail');
        report.checks.push('share-to-quote-pending');
      }
      await context.close();
    }
    assert.deepEqual(report.errors, []);
  } finally { await browser.close(); }
})().catch(error => { report.error = String(error); process.exitCode = 1; }).finally(() => {
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
});

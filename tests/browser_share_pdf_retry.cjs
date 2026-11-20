const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = process.env.BOTEN_TEST_ORIGIN || 'http://127.0.0.1:8081';
assert.equal(origin, 'http://127.0.0.1:8081', 'use only the isolated fixture server');
const output = process.env.BOTEN_E2E_OUTPUT || 'output/cart-share-export-20261118';
fs.mkdirSync(output, { recursive: true });
const specs = [
  { tag: 'desktop-en', width: 1544, height: 955, lang: 'en', note: 'Workshop review', theme: 'light' },
  { tag: 'narrow-zh', width: 393, height: 852, lang: 'zh', note: '采购核对用', theme: 'light' },
  { tag: 'compact-en', width: 320, height: 568, lang: 'en', note: 'Workshop review', theme: 'dark' },
  { tag: 'landscape-zh', width: 844, height: 390, lang: 'zh', note: '采购核对用', theme: 'dark' },
];

async function seedCart(page) {
  await page.locator('#home-device:not([disabled])').click();
  const summary = page.locator('#summary-toggle');
  if (await summary.isVisible()) await summary.click();
  await page.locator('#save-cart').click();
  const cart = page.locator('#cart-panel.open');
  const confirm = page.getByRole('button', { name: 'Continue Saving', exact: true });
  await cart.or(confirm).first().waitFor();
  if (await confirm.isVisible()) await confirm.click();
  await cart.waitFor();
  await page.locator('#cart-close').click();
}

async function run(browser) {
  const control = await browser.newContext();
  try {
    const response = await control.request.post(origin + '/api/v1/auth/register', {
      data: { email: 'cart-share-' + randomUUID() + '@example.invalid', password: 'QA!' + randomUUID(),
        display_name: 'Synthetic Purchasing', phone_country: 'US', phone: '2025550188' },
    });
    assert.equal(response.status(), 201);
    const { session } = await response.json();
    const headers = { Authorization: 'Bearer ' + session.token };
    const shareCount = async () => {
      const shares = await control.request.get(origin + '/api/v1/customer/me/shares?page_size=1', { headers });
      assert(shares.ok());
      return (await shares.json()).total;
    };
    assert.equal(await shareCount(), 0);

    for (const spec of specs) {
      const context = await browser.newContext({
        viewport: { width: spec.width, height: spec.height }, hasTouch: spec.width < 481,
        serviceWorkers: 'block', acceptDownloads: true,
      });
      try {
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await context.addInitScript(({ lang, theme, token }) => {
          localStorage.setItem('boten-language', lang);
          localStorage.setItem('boten-theme', theme);
          sessionStorage.setItem('boten_user_token', token);
        }, { ...spec, token: session.token });
        const pdfRequests = [], shareRequests = [], errors = [];
        const pdfGate = Promise.withResolvers();
        await context.route('**/api/v1/cart/export/pdf', async route => {
          pdfRequests.push(route.request().postDataJSON());
          if (pdfRequests.length === 1) return route.fulfill({ status: 503, json: { detail: 'Synthetic failure' } });
          await pdfGate.promise;
          return route.continue();
        });
        await context.route('**/api/v1/cart/share', route => {
          shareRequests.push(route.request().postDataJSON());
          return route.continue();
        });
        const page = await context.newPage();
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin + '/');
        await page.waitForFunction(() => Boolean(currentUser));
        if (spec.tag === 'desktop-en') await seedCart(page);
        await page.locator('#cart-toggle').click();
        const trigger = page.locator('#cart-share-export');
        const modal = page.locator('.cart-share-note-dialog[open]');
        const note = modal.locator('textarea');
        const close = modal.locator('header button');
        const pdf = modal.locator('[value=pdf]');
        const share = modal.locator('[value=share]');
        const title = spec.lang === 'en' ? 'Share or Export' : '分享或导出';
        assert.equal(await trigger.innerText(), title);
        assert.equal(await page.locator('.cart-footer-actions button').count(), 1);

        await trigger.click();
        assert.equal(await modal.getByRole('heading').innerText(), title);
        await pdf.click();
        assert.equal(await note.evaluate(el => el.validity.valueMissing), true);
        await note.fill('   ');
        await share.click();
        assert.equal(await note.evaluate(el => el.validity.customError), true);
        await note.fill('文💡'.repeat(20));
        assert.equal(Array.from(await note.inputValue()).length, 30);
        assert.equal(await modal.locator('[data-share-note-count]').innerText(), '30');
        await close.click();
        await modal.waitFor({ state: 'hidden' });
        await trigger.evaluate(el => { if (document.activeElement !== el) throw Error('focus not restored'); });
        await trigger.click();
        assert.equal(await note.inputValue(), '');
        await page.keyboard.press('Escape');
        await modal.waitFor({ state: 'hidden' });
        assert.equal(pdfRequests.length + shareRequests.length, 0, 'validation and cancel must have no side effects');

        await trigger.click();
        await note.fill(spec.note);
        const bounds = await modal.evaluate(el => {
          const dialog = el.getBoundingClientRect();
          const buttons = [...el.querySelectorAll('button')].map(button => button.getBoundingClientRect());
          return dialog.top >= 0 && dialog.bottom <= innerHeight && dialog.left >= 0 && dialog.right <= innerWidth
            && buttons.every(rect => rect.height >= 43 && rect.left >= dialog.left && rect.right <= dialog.right && rect.bottom <= dialog.bottom);
        });
        assert(bounds, 'all buttons must fit the modal and viewport');
        await page.screenshot({ path: path.join(output, spec.tag + '.png') });

        const beforePdf = await shareCount();
        await pdf.click();
        await page.locator('#cart-operation-status.error').waitFor();
        await trigger.click();
        assert.equal(await note.inputValue(), spec.note, 'retry starts with the previous note');
        const downloaded = page.waitForEvent('download');
        await pdf.click();
        await page.locator('#cart-share-export[aria-busy=true]').waitFor();
        assert(await trigger.isDisabled());
        await trigger.evaluate(button => button.click());
        assert.equal(await modal.count(), 0);
        pdfGate.resolve();
        const file = await downloaded;
        assert.equal(file.suggestedFilename(), 'BOTEN-configurations.pdf');
        await file.saveAs(path.join(output, spec.tag + '.pdf'));
        assert.equal(await shareCount(), beforePdf);
        assert.equal(pdfRequests.length, 2);
        assert.equal(pdfRequests[0].note, spec.note);
        assert.match(pdfRequests[0].idempotency_key, /^[0-9a-f-]{36}$/);
        assert.deepEqual(pdfRequests[0], pdfRequests[1]);

        await trigger.click();
        await note.fill('  ' + spec.note + '  ');
        const created = page.waitForResponse(r => r.url().endsWith('/cart/share') && r.request().method() === 'POST');
        await share.focus();
        await page.keyboard.press('Enter');
        const result = await created;
        assert.equal(result.status(), 201);
        const record = await result.json();
        assert.equal(record.note, spec.note);
        assert.equal(await page.locator('#share-code').innerText(), record.code);
        assert.equal(await page.locator('#cart-panel.open').count(), 0);
        assert.equal(pdfRequests.length, 2);
        assert.equal(shareRequests.length, 1);
        assert.equal(shareRequests[0].note, spec.note);
        assert.equal(shareRequests[0].reuse_existing, true);
        assert.deepEqual(shareRequests[0].items, pdfRequests[0].items);
        assert.deepEqual(errors, []);
        console.log('PASS ' + spec.tag + ' required note, cancel, retry, real PDF and share code');
      } finally {
        await context.close();
      }
    }
  } finally {
    await control.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try { await run(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

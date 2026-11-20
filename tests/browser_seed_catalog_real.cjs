const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const origin = process.env.BOTEN_E2E_SITE_ORIGIN;
assert.equal(new URL(origin).hostname, '127.0.0.1');
(async () => {
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    for (const [lang, width] of [['zh', 1440], ['en', 393]]) {
      const context = await browser.newContext({viewport: {width, height: 900}});
      await context.addInitScript(value => localStorage.setItem('boten-language', value), lang);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin);
      await page.locator('#home-device:not([disabled])').click();
      await page.locator('#purchase-mode').selectOption('kits');
      await page.locator('[data-kit-option]').first().waitFor();
      assert.deepEqual(errors, []);
      console.log(`PASS seed-catalog-${lang}-${width}`);
      await context.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

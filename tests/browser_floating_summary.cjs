// Local static files and synthetic APIs only; no NAS requests or writes.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve('apps/web');
fs.mkdirSync('tmp/floating-summary', { recursive: true });

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const lang of ['zh', 'en']) for (const width of [320, 393, 650, 768]) {
      const context = await browser.newContext({ viewport: { width, height: 700 }, hasTouch: true, reducedMotion: 'reduce', colorScheme: lang === 'en' ? 'dark' : 'light' });
      await context.addInitScript(l => { localStorage.setItem('boten-language', l); sessionStorage.setItem('boten_user_token', 'fixture'); }, lang);
      let writes = 0;
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.pathname.startsWith('/api/')) {
          if (route.request().method() !== 'GET') { writes++; return route.abort(); }
          let data = { items: [], total: 0 };
          if (url.pathname === '/api/v1/products') data = { items: [{ id: 'qa', visible_zh: true, visible_en: true }] };
          if (url.pathname.endsWith('/snapshot')) data = { id: 'qa', model: 'BOTEN QA', name: 'Device', colors: [{code:'red',name:'Red'}], base_option_groups: [], optional_categories: [{id:'kit',name:'Kit',multiple:true,options:[{id:'one',code:'ONE',name:'One'}]}], images: [] };
          if (/auth\/(profile|me)$/.test(url.pathname)) data = { id:'qa', role:'customer', display_name:'QA' };
          return route.fulfill({ json: data });
        }
        let rel = decodeURIComponent(url.pathname).replace(/^\//, '');
        if (!rel || rel.endsWith('/')) rel += 'index.html';
        const file = path.resolve(root, rel);
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({status:404,body:''});
        const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.ttf':'font/ttf','.png':'image/png','.svg':'image/svg+xml'};
        return route.fulfill({ contentType:mime[path.extname(file)] || 'application/octet-stream', body:fs.readFileSync(file) });
      });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('http://fixture.local/');
      await page.locator('#home-device:not([disabled])').click();
      const purchase = page.locator('#purchase-mode');
      const purchaseBox = await purchase.boundingBox();
      if (width > 600) assert.equal(purchaseBox.width, 208, 'wide purchase selector should remain compact');
      assert(purchaseBox.x >= 0 && purchaseBox.x + purchaseBox.width <= width, 'purchase selector must fit viewport');
      assert.equal(await purchase.locator('option').count(), 2);
      if (width === 650) await page.screenshot({path:`tmp/floating-summary/${lang}-purchase-650.png`});
      const headerStyle = await page.locator('.site-header').evaluate(e => ({background:getComputedStyle(e).backgroundColor, blur:getComputedStyle(e).backdropFilter}));
      assert.match(headerStyle.blur, /blur\(18px\)/);
      assert.match(headerStyle.background, /0\.76/);
      if (width === 320 || width === 650) {
        await page.evaluate(() => {
          const spacer = document.createElement('div'); spacer.id = 'test-scroll-spacer'; spacer.style.height = '1200px'; document.body.append(spacer);
          const chips = document.querySelector('#spec-chips');
          for (let i = 0; i < 5; i++) { const b = document.createElement('button'); b.className = 'spec-chip'; b.textContent = 'Long configuration ' + i; chips.append(b); }
          window.scrollTo(0, document.querySelector('#config-section').getBoundingClientRect().top + scrollY + 50);
        });
        await page.waitForFunction(() => document.querySelector('#config-sticky-header').classList.contains('is-sticky'));
        const deviceSticky = await page.evaluate(() => ({top:document.querySelector('#config-sticky-header').getBoundingClientRect().top, navBottom:document.querySelector('.site-header').getBoundingClientRect().bottom}));
        assert(Math.abs(deviceSticky.top-deviceSticky.navBottom)<2, 'device sticky must align beneath navigation');
        const chipLayout = await page.locator('#spec-chips').evaluate(e => ({wrap:getComputedStyle(e).flexWrap, width:e.clientWidth, scroll:e.scrollWidth, tops:[...e.children].map(c=>c.getBoundingClientRect().top)}));
        assert.equal(chipLayout.wrap,'nowrap');
        assert(chipLayout.scroll > chipLayout.width);
        assert.equal(new Set(chipLayout.tops).size,1, 'sticky chips must remain on one row');
        await page.locator('#spec-chips').evaluate(e => { e.scrollLeft = e.scrollWidth; });
        assert(await page.locator('#spec-chips').evaluate(e => e.scrollLeft > 0));
        await page.screenshot({path:`tmp/floating-summary/${lang}-sticky-${width}.png`});
        await page.evaluate(() => { document.getElementById('test-scroll-spacer').remove(); window.scrollTo(0, 0); });
      }
      const deviceToggle = page.locator('#summary-toggle');
      assert(await page.locator('#summary-panel').evaluate(e => e.inert));
      const collapsed = await deviceToggle.boundingBox();
      assert(collapsed.x > 0 && collapsed.width === 56 && collapsed.height === 56);
      assert.equal(await deviceToggle.evaluate(e => getComputedStyle(e).borderRadius), '50%');
      assert(await deviceToggle.getAttribute('aria-label'));
      if (width === 320) await page.screenshot({path:`tmp/floating-summary/${lang}-device-collapsed.png`});
      await deviceToggle.click();
      assert.equal(await page.locator('#summary-panel').getAttribute('aria-modal'), 'true');
      const box = await page.locator('#summary-panel').boundingBox();
      assert(box.width === width && box.height === 700);
      assert(await page.locator('.config-stage').evaluate(e => e.inert));
      await page.keyboard.press('Escape');
      assert(await deviceToggle.evaluate(e => e === document.activeElement));
      assert(!(await page.locator('.config-stage').evaluate(e => e.inert)));
      assert(await page.locator('#summary-panel').evaluate(e => e.inert));
      await deviceToggle.click();
      await page.setViewportSize({width: 1100, height: 700});
      await page.waitForFunction(() => !document.getElementById('summary-panel').classList.contains('open'));
      assert(!(await page.locator('.config-stage').evaluate(e => e.inert)));
      await page.setViewportSize({width, height: 700});
      await page.locator('#purchase-mode').selectOption('kits');
      assert.equal(await page.locator('#standalone-kit-title').innerText(), lang === 'en' ? 'BOTEN QA · Test kits only' : 'BOTEN QA · 仅购测试套件');
      await page.locator('[data-kit-option="one"]').fill('1');
      await page.evaluate(() => { const spacer=document.createElement('div'); spacer.id='sticky-audit-spacer'; spacer.style.height='1800px'; document.querySelector('#standalone-kit-list').append(spacer); window.scrollTo({top:document.querySelector('#standalone-kit-section').getBoundingClientRect().top+scrollY+180,behavior:'instant'}); });
      await page.waitForTimeout(100);
      const kitSticky=await page.evaluate(() => { const bar=document.querySelector('.site-header').getBoundingClientRect(), sticky=document.querySelector('.kit-sticky-header').getBoundingClientRect(), title=document.querySelector('#standalone-kit-title').getBoundingClientRect(), filter=document.querySelector('#standalone-kit-filters').getBoundingClientRect(); return {navBottom:bar.bottom, top:sticky.top, bottom:sticky.bottom, titleTop:title.top, titleBottom:title.bottom, filterTop:filter.top, filterBottom:filter.bottom}; });
      assert(Math.abs(kitSticky.top-kitSticky.navBottom)<2, 'kit sticky must align beneath navigation');
      assert(kitSticky.titleTop-kitSticky.top>=8 && kitSticky.filterTop>=kitSticky.titleBottom && kitSticky.bottom>=kitSticky.filterBottom, 'kit sticky spacing');
      await page.locator('[data-kit-option="one"]').focus();
      assert(await page.locator('[data-kit-option="one"]').evaluate(e=>e.getBoundingClientRect().top>=document.querySelector('.kit-sticky-header').getBoundingClientRect().bottom-1), 'kit focus obscured by sticky header');
      if (width === 650) await page.screenshot({path:`tmp/floating-summary/${lang}-kit-spacing-650.png`});
      await page.evaluate(() => {document.getElementById('sticky-audit-spacer').remove();window.scrollTo({top:0,behavior:'instant'});});

      const kitToggle = page.locator('#kit-summary-toggle');
      assert.match(await kitToggle.getAttribute('aria-label'), lang === 'en' ? /1 item/ : /1 项/);
      const kitBox = await kitToggle.boundingBox();
      assert.equal(kitBox.width, 56); assert.equal(kitBox.height, 56);
      assert.equal(await kitToggle.evaluate(e => getComputedStyle(e).borderRadius), '50%');
      assert.equal(await kitToggle.locator('svg circle').count(), 1);
      assert.equal(await page.locator('#kit-summary-toggle-count').innerText(), '1');
      const kitEntry = await kitToggle.evaluate(e => ({color:getComputedStyle(e).color, background:getComputedStyle(e).backgroundColor}));
      assert.equal(kitEntry.color, 'rgb(255, 255, 255)');
      assert(['rgb(168, 62, 0)', 'rgb(135, 53, 0)'].includes(kitEntry.background));
      if (width === 320) await page.screenshot({path:`tmp/floating-summary/${lang}-kit-eye.png`});
      await kitToggle.click();
      assert.equal(await page.locator('#kit-summary-panel').getAttribute('aria-modal'), 'true');
      await page.keyboard.press('Escape');
      assert(await kitToggle.evaluate(e => e === document.activeElement));
      await page.locator('a.brand').click();
      for (const type of ['tools','accessories']) {
        await page.locator(`[data-home-catalog="${type}"]`).click();
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(150);
        await page.evaluate(() => { const spacer=document.createElement('div'); spacer.id='sticky-audit-spacer'; spacer.style.height='1800px'; document.querySelector('#catalog-marketplace-panel').append(spacer); window.scrollTo({top:document.querySelector('#catalog-category-filters').getBoundingClientRect().top+scrollY+120,behavior:'instant'}); });
        await page.waitForTimeout(100);
        const catalogSticky=await page.evaluate(() => ({navBottom:document.querySelector('.site-header').getBoundingClientRect().bottom, top:document.querySelector('#catalog-category-filters').getBoundingClientRect().top}));
        assert(Math.abs(catalogSticky.top-catalogSticky.navBottom)<2, `${type} sticky must align beneath navigation: ${JSON.stringify(catalogSticky)}`);
        await page.evaluate(() => {document.getElementById('sticky-audit-spacer').remove();window.scrollTo({top:0,behavior:'instant'});});
        const toggle = page.locator('#catalog-summary-toggle');
        assert(await toggle.isVisible());
        assert(await page.locator('#catalog-summary-panel').evaluate(e => e.inert));
        const rect = await toggle.boundingBox();
        assert(rect.x > 0 && rect.width === 56 && rect.height === 56);
        assert.equal(await toggle.evaluate(e => getComputedStyle(e).borderRadius), '50%');
        assert.equal(await toggle.locator('svg circle').count(),1);
        if (type === 'tools' && width === 320) await page.screenshot({path:`tmp/floating-summary/${lang}-catalog-eye.png`});
        await toggle.click();
        assert.equal(await page.locator('#catalog-summary-panel').getAttribute('aria-modal'),'true');
        const panel = await page.locator('#catalog-summary-panel').boundingBox();
        assert(panel.width === width && panel.height === 700);
        if (type === 'tools' && width === 320) await page.screenshot({path:`tmp/floating-summary/${lang}-catalog-expanded.png`});
        await page.keyboard.press('Escape');
        assert(await toggle.evaluate(e => e === document.activeElement));
        assert(await page.locator('#catalog-summary-panel').evaluate(e => e.inert));
        await page.locator('a.brand').click();
      }
      assert.equal(writes, 0); assert.deepEqual(errors, []);
      console.log('PASS floating summaries', lang, width);
      await context.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });

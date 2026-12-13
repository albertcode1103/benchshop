const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

function kit(id, model, category) {
  return {id, version:1, quantity:1, snapshot:{product_id:model, product_model:model,
    category_id:category, category_name_en:category, category_name_zh:category, code:id,
    name_en:`${category} kit`, name_zh:`${category} 套件`}};
}

(async () => {
  const browser = await chromium.launch({channel:'msedge', headless:true});
  try {
    for (const [width,lang] of [[1440,'en'],[1440,'zh'],[393,'en'],[393,'zh']]) {
      const base = process.env.BENCHSHOP_PREVIEW_ORIGIN || 'http://benchshop.test';
      const root = path.resolve(__dirname, '../apps/web');
      const context = await browser.newContext({viewport:{width,height:800}});
      const kits = [kit('BTK-1016','CR1016','CRI'), kit('BTK-1017','CR1016','Pump'), kit('BTK-1018','CR318C','CRI')];
      kits[2].availability = 'inactive';
      const tool = {id:'tool-id',code:'BTC-0001',name:'Quick Hose Plug',category_id:'tools',category_name:'Tools'};
      let toolQuantity = 0;
      let toolFailure = false;
      let kitConflict = false;
      let conflictItem = null;
      let failCartRefresh = false;
      let cartReads = 0;
      const writes = [];
      await context.addInitScript(language => {
        sessionStorage.setItem('boten_user_token','fixture');
        localStorage.setItem('boten-language',language);
        const realTimeout = window.setTimeout.bind(window);
        window.setTimeout = (handler, delay, ...args) => realTimeout(handler, delay === 60000 ? 100 : delay, ...args);
      }, lang);
      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const match = url.pathname;
        if (match.startsWith('/api/')) {
          const method = request.method();
          if (method !== 'GET') writes.push([match,request.postDataJSON()]);
          if (match.endsWith('/auth/me') || match.endsWith('/auth/profile')) return route.fulfill({json:{id:'fixture',role:'customer',display_name:'Fixture'}});
          if (match.endsWith('/cart/kit-items')) {
            cartReads++;
            return failCartRefresh
              ? route.fulfill({status:503, json:{detail:'Simulated refresh failure'}})
              : route.fulfill({json:{items:kits}});
          }
          if (match.endsWith('/cart/export/pdf')) {
            if (writes.filter(([requestPath]) => requestPath === match).length === 1) {
              await new Promise(resolve => setTimeout(resolve, 180));
            }
            return route.fulfill({contentType:'application/pdf', headers:{'Content-Disposition':'attachment; filename="KIT.pdf"'}, body:'%PDF-1.7 fixture'});
          }
          if (match.includes('/cart/kit-items/') && method === 'PATCH') {
            const target = kits.find(item => item.id === match.split('/').pop());
            const payload = request.postDataJSON();
            if (kitConflict || conflictItem === target.id) return route.fulfill({status:409,json:{detail:'Simulated conflict'}});
            assert.equal(payload.version,target.version);
            target.quantity = payload.quantity;
            target.version++;
            return route.fulfill({json:target});
          }
          if (match.endsWith('/cart/batch-archive')) {
            for (const item of request.postDataJSON().items) {
              assert.equal(item.item_type,'standalone_kit');
              const index = kits.findIndex(entry => entry.id === item.id && entry.version === item.version);
              assert(index >= 0);
              kits.splice(index,1);
            }
            return route.fulfill({json:{archived_count:1}});
          }
          if (match.endsWith('/cart/catalog-items')) return route.fulfill({json:{items:toolQuantity ? [{id:'saved-tool-id', quantity:toolQuantity, version:1,
            snapshot:{catalog_type:'tools', option_id:tool.id, code:tool.code, name:tool.name}}] : []}});
          if (match.endsWith('/catalog/items')) return route.fulfill({json:{items:[tool],categories:[{id:'tools',name:'Tools'}]}});
          if (match.endsWith(`/cart/catalog-options/${tool.id}`)) {
            if (toolFailure) return route.fulfill({status:409,json:{detail:'Simulated conflict'}});
            toolQuantity = request.postDataJSON().quantity;
            return route.fulfill({json:{quantity:toolQuantity}});
          }
          return route.fulfill({json:{items:[],products:[],options:[],total:0}});
        }
        if (process.env.BENCHSHOP_PREVIEW_ORIGIN && url.origin === base) return route.continue();
        const rel = match.endsWith('/') ? `${match}index.html` : match;
        const file = path.resolve(root, `.${rel}`);
        if (!file.startsWith(root+path.sep) || !fs.existsSync(file)) return route.fulfill({status:404,body:''});
        return route.fulfill({path:file});
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(base+'/');
      await page.locator('#cart-toggle').click();
      const group = page.locator('[data-catalog-cart-group=kits][data-kit-model=CR1016]');
      const editor = page.locator('.catalog-group-dialog[open]');
      await group.waitFor({timeout:5000});
      assert.equal(await page.locator('[data-catalog-cart-group=kits]').count(),2);
      assert.deepEqual(await group.locator('.cart-kit-category h3').allTextContents(),['CRI','Pump']);
      assert(await page.locator('#cart-toggle').evaluate(button => !!(button.compareDocumentPosition(document.querySelector('#account-toggle')) & Node.DOCUMENT_POSITION_FOLLOWING)));
      await group.locator('[data-edit-catalog-group]').click();
      await editor.locator('input').first().fill('');
      await editor.locator('button[value=cancel]').last().click();
      await editor.waitFor({state:'hidden', timeout:3000});
      assert.equal(writes.length,0);
      conflictItem = 'BTK-1017';
      await group.locator('[data-edit-catalog-group]').click();
      await editor.locator('input').first().fill('2');
      await editor.locator('input').last().fill('3');
      await editor.locator('button[value=save]').click();
      await editor.waitFor({state:'hidden'});
      assert.deepEqual(kits.map(item=>item.quantity),[2,1,1]);
      assert.match(await page.locator('#cart-operation-status').innerText(),/1\/2|1 of 2/);
      conflictItem = null;
      await group.locator('[data-edit-catalog-group]').click();
      await editor.locator('input').first().fill('3');
      await editor.locator('[data-mark-catalog-delete]').last().click();
      await editor.locator('[data-mark-catalog-delete]').last().click();
      await editor.locator('[data-mark-catalog-delete]').last().click();
      await editor.locator('button[value=save]').click();
      await editor.waitFor({state:'hidden'});
      assert.deepEqual(kits.map(item=>[item.id,item.quantity]), [['BTK-1016',3],['BTK-1018',1]]);
      kitConflict = true;
      await group.locator('[data-edit-catalog-group]').click();
      await editor.locator('input').first().fill('4');
      await editor.locator('button[value=save]').click();
      await editor.waitFor({state:'hidden'});
      assert.match(await page.locator('#cart-operation-status').innerText(),/0\/1|0 of 1/);
      assert.match(await page.locator('.cart-item-availability').innerText(), /已停用|Inactive/);
      kitConflict = false;
      const second = await context.newPage();
      await second.goto(base+'/');
      await second.locator('#cart-toggle').click();
      await second.locator('[data-kit-model=CR318C] [data-edit-catalog-group]').click();
      const secondEditor = second.locator('.catalog-group-dialog[open]');
      await secondEditor.locator('input').fill('7');
      await secondEditor.locator('button[value=save]').click();
      await secondEditor.waitFor({state:'hidden'});
      await second.close();
      await group.locator('[data-edit-catalog-group]').click();
      const readsBeforeVisibility = cartReads;
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      assert.equal(cartReads, readsBeforeVisibility);
      await editor.locator('button[value=cancel]').last().click();
      await page.waitForFunction(() => document.querySelector('[data-kit-model=CR318C] .cart-catalog-group-row b')?.textContent === '× 7');

      failCartRefresh = true;
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.locator('#cart-retry').waitFor();
      assert(await group.isVisible());
      assert(await group.locator('[data-edit-catalog-group]').isDisabled());
      assert(await group.locator('[data-delete-catalog-group]').isDisabled());
      for (const id of ['cart-share-export', 'cart-inquiry', 'cart-clear']) {
        assert(await page.locator('#'+id).isDisabled());
      }
      failCartRefresh = false;
      await page.locator('#cart-retry').click();
      await page.locator('#cart-retry').waitFor({state:'hidden'});
      assert(!(await group.locator('[data-edit-catalog-group]').isDisabled()));

      await page.setViewportSize({width,height:400});
      const initialScroll = await group.locator('[data-edit-catalog-group]').evaluate(button => {
        const list = document.getElementById('cart-items');
        list.scrollTop = 30;
        button.focus({preventScroll:true});
        return list.scrollTop;
      });
      assert(initialScroll > 0);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForFunction(() => {
        const button = document.querySelector('[data-kit-model=CR1016] [data-edit-catalog-group]');
        return document.activeElement === button && !button.disabled;
      });
      assert.equal(await page.locator('#cart-items').evaluate(list => list.scrollTop), initialScroll);
      await page.setViewportSize({width,height:800});

      await page.evaluate(() => {
        const entries = ['High power', 'Low power'].map((name, index) => ({
          id: 'private-configuration-' + index,
          snapshot: {product:{name:'CR1016'},color:{label:'Blue'},categories:[
            {id:'motor',name:'Motor',options:[{name}]},
            {id:'voltage',name:'Power',options:[{name:'380V'}]},
          ]},
        }));
        window.selectedCartFixture = chooseDuplicateConfiguration(entries);
      });
      const duplicate = page.locator('#duplicate-config-target');
      assert.match(await duplicate.locator('option').nth(1).innerText(), /CR1016.*Blue.*High power.*380V/);
      assert.match(await duplicate.locator('option').nth(2).innerText(), /Low power/);
      assert.doesNotMatch(await duplicate.innerText(), /private-configuration/);
      await duplicate.selectOption('private-configuration-1');
      await duplicate.locator('xpath=ancestor::dialog').locator('button[value=replace]').click();
      assert.equal(await page.evaluate(async () => (await window.selectedCartFixture).id), 'private-configuration-1');

      const share = page.locator('#cart-share-export');
      const openExport = async () => {
        await share.click();
        const modal = page.locator('.cart-share-note-dialog[open]');
        await modal.locator('textarea').fill('Test PDF');
        await modal.locator('button[value=pdf]').click();
      };
      await openExport();
      await page.waitForFunction(() => /超时|timed out/.test(document.querySelector('#cart-operation-status').textContent));
      assert.equal(writes.filter(([url]) => url.endsWith('/cart/export/pdf')).length, 1);
      const download = page.waitForEvent('download');
      await openExport();
      assert.equal((await download).suggestedFilename(), 'KIT.pdf');
      assert.equal(writes.filter(([url]) => url.endsWith('/cart/export/pdf')).length, 2);
      const output = process.env.BENCHSHOP_BROWSER_OUTPUT || 'tmp/cart-groups';
      fs.mkdirSync(output,{recursive:true});
      await page.screenshot({path:path.join(output,`cart-${lang}-${width}.png`)});
      await group.locator('[data-delete-catalog-group]').click();
      await page.locator('.cart-confirm-dialog[open] button[value=confirm]').click();
      await group.waitFor({state:'detached'});
      assert.deepEqual(kits.map(item=>item.id),['BTK-1018']);
      await page.waitForFunction(() => document.activeElement?.closest('[data-cart-unit]')?.getAttribute('data-kit-model') === 'CR318C');
      await page.locator('#cart-clear').click();
      await page.locator('.cart-confirm-dialog[open] button[value=confirm]').click();
      await page.waitForFunction(() => document.activeElement?.id === 'cart-title');
      await page.locator('#cart-empty').waitFor();
      await page.locator('#cart-close').click();
      await page.locator('[data-home-catalog=tools]').click();
      const product = page.locator('[data-catalog-item=tool-id]');
      await product.locator('input').fill('2');
      await product.locator('input').press('Tab');
      if (width < 1024) await page.locator('#catalog-summary-toggle').click();
      const submit = page.locator('#catalog-summary-update');
      await submit.click();
      await page.waitForFunction(() => /购物车已更新|Cart updated/.test(document.querySelector('#catalog-summary-update').textContent));
      assert.equal(toolQuantity,2);
      assert(await submit.isDisabled());
      assert.equal(await page.locator('#catalog-marketplace-status').count(),0);
      assert(!(await page.locator('#catalog-summary-status').isVisible()));
      if (width < 1024) await page.locator('#catalog-summary-close').click();
      toolFailure = true;
      await product.locator('input').fill('3');
      await product.locator('input').press('Tab');
      if (width < 1024) await page.locator('#catalog-summary-toggle').click();
      await submit.click();
      const status = page.locator('#catalog-summary-status');
      await status.waitFor();
      assert.match(await status.innerText(),/0\/1|0 of 1/);
      assert.equal(toolQuantity,2);
      assert.deepEqual(errors,[]);
      await context.close();
    }
    console.log('PASS cart groups, two-tab refresh, focus and PDF retry in English and Chinese at 1440px and 393px.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });

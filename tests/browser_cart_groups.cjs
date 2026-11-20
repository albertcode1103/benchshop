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
    for (const [width,lang] of [[1440,'en'],[393,'zh']]) {
      const base = process.env.BENCHSHOP_PREVIEW_ORIGIN || 'http://benchshop.test';
      const root = path.resolve(__dirname, '../apps/web');
      const context = await browser.newContext({viewport:{width,height:800}});
      const kits = [kit('BTK-1016','CR1016','CRI'), kit('BTK-1017','CR1016','Pump'), kit('BTK-1018','CR318C','CRI')];
      const tool = {id:'tool-id',code:'BTC-0001',name:'Quick Hose Plug',category_id:'tools',category_name:'Tools'};
      let toolQuantity = 0;
      let toolFailure = false;
      let kitConflict = false;
      let conflictItem = null;
      const writes = [];
      await context.addInitScript(language => {
        sessionStorage.setItem('boten_user_token','fixture');
        localStorage.setItem('boten-language',language);
      }, lang);
      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const match = url.pathname;
        if (match.startsWith('/api/')) {
          const method = request.method();
          if (method !== 'GET') writes.push([match,request.postDataJSON()]);
          if (match.endsWith('/auth/me') || match.endsWith('/auth/profile')) return route.fulfill({json:{id:'fixture',role:'customer',display_name:'Fixture'}});
          if (match.endsWith('/cart/kit-items')) return route.fulfill({json:{items:kits}});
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
      const output = process.env.BENCHSHOP_BROWSER_OUTPUT || 'tmp/cart-groups';
      fs.mkdirSync(output,{recursive:true});
      await page.screenshot({path:path.join(output,`cart-${lang}-${width}.png`)});
      await group.locator('[data-delete-catalog-group]').click();
      await page.locator('.cart-confirm-dialog[open] button[value=confirm]').click();
      await group.waitFor({state:'detached'});
      assert.deepEqual(kits.map(item=>item.id),['BTK-1018']);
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
    console.log('PASS cart groups and marketplace feedback in desktop English and narrow Chinese.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });

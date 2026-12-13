// Isolated UI audit: every request is fulfilled in memory; no NAS/ECS connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '..');
const origin = process.env.BENCHSHOP_TEST_ORIGIN || 'http://workbench.test';
const output = path.resolve(process.env.AUDIT_OUTPUT || 'output/nas-all-local-20261116/regressions');
const product = {id:'device', name:'QA-DEVICE', name_en:'QA-DEVICE', title_name:'合成设备', title_name_en:'Synthetic device', enabled:true, version:1};
const rootFixtures = ['optional','tools','accessories'].map(type => ({id:`catalog-${type}`, catalog_type:type, enabled:true, name:'测试目录',name_en:'Test catalog', children:[
  {id:`${type}-one`,parent_id:`catalog-${type}`,catalog_type:type,name:'测试分类',name_en:'Test category',description:'分类描述不应外显',enabled:true,version:1,options:[
    {id:`${type}-item`,category_id:`${type}-one`,code:`QA-${type}`,name:'中文产品名称',name_en:'English product name',description:'中文描述只在编辑中出现',description_en:'Description only in editor',enabled:true,price:100,price_usd:20,version:1},
    {id:`${type}-missing`,category_id:`${type}-one`,code:'QA-MISSING',name:'',name_en:'',enabled:false,price:0,price_usd:0,version:1},
  ]},
  {id:`${type}-two`,parent_id:`catalog-${type}`,catalog_type:type,name:'超长分类名称'.repeat(6),name_en:'Long category name '.repeat(6),enabled:true,version:1,options:[]}
]}));
const inquiry = {id:'inquiry',inquiry_number:'BTI-QA-001',customer_name_snapshot:'合成发送人',customer_email_snapshot:'qa@example.invalid',created_at:'2026-11-16T02:00:00Z',status:'new',source_type:'cart',message:'第一行备注\n第二行完整备注',content_summary:{products:1,tools:2},items:[]};
const results = [];
(async () => {
  fs.mkdirSync(output,{recursive:true});
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    for (const role of ['admin','sales']) {
      const roots = structuredClone(rootFixtures);
      const requests = [], errors = [], writes = [];
      let conflict = false, failedList = false;
      const context = await browser.newContext({viewport:{width:1440,height:960},hasTouch:true});
      await context.addInitScript(() => {sessionStorage.setItem('boten_admin_token','isolated-fixture');localStorage.setItem('boten-admin-language','en');});
      await context.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.pathname.startsWith('/api/')) {
          requests.push({path:url.pathname,query:Object.fromEntries(url.searchParams),method:req.method()});
          if (req.method() !== 'GET') {
            const payload = req.postDataJSON(); writes.push({path:url.pathname,payload});
            if (url.pathname.endsWith('/translation-draft')) return route.fulfill({json:{items:{name_zh:{complete:true,draft:'Translated name'},description_zh:{complete:true,draft:payload.values.description_zh ? 'Translated description' : ''}}}});
            if (url.pathname.includes('/catalog/items/')) {
              if (conflict) return route.fulfill({status:409,json:{detail:'版本冲突，请刷新后重试'}});
              const item = roots.flatMap(r=>r.children.flatMap(c=>c.options)).find(i=>url.pathname.endsWith('/'+i.id));
              Object.assign(item,payload,{name:payload.name_zh,description:payload.description_zh,version:item.version+1});
              return route.fulfill({json:item});
            }
            if (url.pathname.includes('/catalog/categories/')) {
              const category = roots.flatMap(r=>r.children).find(c=>url.pathname.endsWith('/'+c.id));
              Object.assign(category,payload,{name:payload.name_zh,description:payload.description_zh,version:category.version+1});
              return route.fulfill({json:category});
            }
            return route.fulfill({status:400,json:{detail:'Unexpected test write'}});
          }
          if (url.pathname.endsWith('/auth/me')) return route.fulfill({json:{id:role,role,display_name:'Synthetic '+role}});
          if (url.pathname.endsWith('/admin/products')) return route.fulfill({json:{items:[product]}});
          if (url.pathname.endsWith('/device/editor')) return route.fulfill({json:{id:'device',version:1,model:'QA-DEVICE',product_name_zh:product.title_name,product_name_en:product.title_name_en,overview_zh:'设备描述',overview_en:'Device overview',enabled:true,colors:[],base_option_groups:[],images:[],specifications:[],price_variants:[]}});
          if (url.pathname.endsWith('/catalog-tree')) return route.fulfill({json:{items:roots}});
          if (/\/inquiries$/.test(url.pathname)) return route.fulfill(failedList ? {status:500,json:{detail:'Synthetic list failure'}} : {json:{items:[inquiry],total:21,page:Number(url.searchParams.get('page')||1)}});
          if (url.pathname.endsWith('/inquiries/inquiry')) return route.fulfill({json:inquiry});
          if (url.pathname.endsWith('/staff/dashboard')) return route.fulfill({status:404,json:{detail:'No synthetic dashboard'}});
          return route.fulfill({json:{items:[],total:0,page:1}});
        }
        if(url.origin !== origin) return route.abort();
        if(process.env.BENCHSHOP_TEST_ORIGIN) return route.continue();
        let rel=decodeURIComponent(url.pathname).replace(/^\//,'');
        if(!path.extname(rel)) rel=rel.replace(/\/?$/,'/')+'index.html';
        const file=path.resolve(root,'apps/web',rel);
        if(!file.startsWith(path.join(root,'apps/web')+path.sep)||!fs.existsSync(file)) return route.fulfill({status:404,body:''});
        const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.ttf':'font/ttf','.png':'image/png'};
        return route.fulfill({body:fs.readFileSync(file),contentType:mime[path.extname(file)]||'application/octet-stream'});
      });
      const page=await context.newPage(); page.on('pageerror',e=>errors.push(e.message));
      const view=async name=>{await page.evaluate(name=>switchView(name,false),name);await page.locator(`[data-view-panel="${name==='tool-catalog'||name==='accessory-catalog'?'config-catalog':name}"]`).waitFor({state:'visible'});};
      await page.goto(`${origin}/admin/#tool-catalog`);
      await page.waitForFunction(()=>state.configCatalog.length===3 && state.user);
      await view('tool-catalog');
      assert.equal(await page.locator('.panel-header [data-catalog-lang]').count(),0,'list language switches must be removed');
      const audit={role};
      await page.locator('[data-edit-catalog-item="tools-item"]').click();
      const dlg=page.locator('.catalog-item-editor-dialog[open]');
      const ax=await context.newCDPSession(page);
      const tree=await ax.send('Accessibility.getFullAXTree');
      audit.dialogNames=tree.nodes.filter(n=>n.role?.value==='dialog').map(n=>n.name?.value);
      await ax.detach();
      let release; const gate=new Promise(r=>release=r);
      await page.route('**/catalog/translation-draft',async route=>{await gate;await route.fulfill({json:{items:{name_zh:{complete:true,draft:'OLD generated name'},description_zh:{complete:true,draft:'OLD generated description'}}}});});
      await dlg.getByRole('button',{name:'生成英文草稿',exact:true}).click();
      await page.getByRole('button',{name:'生成草稿',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('[data-generate-catalog-english]').disabled);
      audit.saveEnabledDuringDraft=await dlg.getByRole('button',{name:'保存',exact:true}).isEnabled();
      assert.equal(audit.saveEnabledDuringDraft,false,'saving must wait for translation');
      await dlg.locator('[name=name_zh]').fill('生成期间新改的中文');
      await dlg.locator('[name=name_en]').fill('My newer manual English');
      release();
      await page.waitForFunction(()=>!document.querySelector('[data-generate-catalog-english]').disabled);
      audit.afterDraft={zh:await dlg.locator('[name=name_zh]').inputValue(),en:await dlg.locator('[name=name_en]').inputValue()};
      assert.equal(audit.afterDraft.en,'My newer manual English');
      assert(await dlg.getByRole('button',{name:'保存',exact:true}).isEnabled());
      await page.keyboard.press('Escape');await page.getByRole('button',{name:'放弃修改',exact:true}).click();await dlg.waitFor({state:'detached'});
      // A new editor after a prior device language change must retain list language invariance.
      await view('tool-catalog');
      await page.locator('[data-catalog-list-category="tools-two"]').focus();await page.keyboard.press('Enter');
      audit.categoryFocus=await page.evaluate(()=>document.activeElement?.dataset.catalogListCategory);
      if(role==='admin'){
        await view('users');
        audit.archiveFilterHeight=await page.locator('.archive-filter').evaluate(e=>({height:e.getBoundingClientRect().height,coarse:matchMedia('(pointer:coarse)').matches}));
      }
      await page.setViewportSize({width:393,height:738});
      await view('tool-catalog');
      await page.locator('[data-catalog-list-category="all"]').click();
      await page.locator('[data-catalog-list-query]').fill('');
      await page.locator('[data-edit-catalog-item="tools-item"]').click();
      const edit=page.locator('.catalog-item-editor-dialog[open]');
      await edit.locator('[name=description_en]').focus();
      audit.focusedField=await edit.locator('[name=description_en]').evaluate(e=>({top:e.getBoundingClientRect().top,bottom:e.getBoundingClientRect().bottom,footer:e.closest('form').querySelector('footer').getBoundingClientRect().top}));
      await page.keyboard.press('Escape');await edit.waitFor({state:'detached'});
      await page.evaluate(()=>{void chooseCustomerRecipient({});});
      audit.recipientSearch=await page.locator('dialog[open] [data-search]').evaluate(e=>({height:e.getBoundingClientRect().height,labelSize:getComputedStyle(e.closest('label').querySelector('span')).fontSize,placeholder:e.placeholder}));
      await page.locator('dialog[open] [data-search]').fill('keyboard-customer');
      const beforeSearch=requests.length;
      await page.locator('dialog[open] [data-search]').press('Enter');
      await page.waitForFunction(()=>document.querySelector('dialog[open] [data-feedback]').textContent.includes('没有找到'));
      audit.enterSearch={open:await page.locator('dialog[open]').count(),requests:requests.slice(beforeSearch)};
      assert.equal(audit.enterSearch.open,1);assert(audit.enterSearch.requests.some(r=>r.query.query==='keyboard-customer'));
      await page.locator('dialog[open] header button').click();
      await page.evaluate(()=>{void customerLink('synthetic-profile',document.createElement('dialog'));});
      await page.locator('dialog[open] [data-search]').fill('keyboard-linked-customer');
      const beforeLink=requests.length;
      await page.locator('dialog[open] [data-search]').press('Enter');
      await page.waitForFunction(()=>document.querySelector('dialog[open] [data-feedback]').textContent.includes('没有找到注册账号'));
      audit.enterLinkSearch={open:await page.locator('dialog[open]').count(),requests:requests.slice(beforeLink)};
      assert.equal(audit.enterLinkSearch.open,1);assert(audit.enterLinkSearch.requests.some(r=>r.query.query==='keyboard-linked-customer'));
      await page.keyboard.press('Escape');
      audit.dashboardDateLabel=await page.locator('label[for="dashboard-trend-date"]').evaluate(e=>getComputedStyle(e).fontSize);
      assert.equal(audit.recipientSearch.height,44);assert.equal(audit.recipientSearch.labelSize,'12px');assert.equal(audit.dashboardDateLabel,'12px');
      if(role==='admin') assert(audit.archiveFilterHeight.height>=44);
      fs.writeFileSync(path.join(output,`${role}-probe.json`),JSON.stringify(audit,null,2));
      console.log(JSON.stringify(audit));
      await context.close();
    }
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(results,null,2));
    console.log("PASS admin/sales: draft race protection, customer Enter search, dialog/coarse filter sizes");
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

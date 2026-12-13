// Isolated UI audit: every request is fulfilled in memory; no NAS/ECS connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '..');
const origin = process.env.BENCHSHOP_TEST_ORIGIN || 'http://workbench.test';
const output = path.resolve(process.env.AUDIT_OUTPUT || 'output/admin-bilingual-filters-20261116/browser');
const product = {id:'device', name:'QA-DEVICE', name_en:'QA-DEVICE', title_name:'合成设备', title_name_en:'Synthetic device', enabled:true, version:1};
const rootFixtures = ['optional','tools','accessories'].map(type => ({id:`catalog-${type}`, catalog_type:type, enabled:true, name:'测试目录',name_en:'Test catalog', children:[
  {id:`${type}-one`,parent_id:`catalog-${type}`,catalog_type:type,name:'测试分类',name_en:'Test category',description:'分类描述不应外显',enabled:true,version:1,options:[
    {id:`${type}-item`,category_id:`${type}-one`,code:`QA-${type}`,name:'中文产品名称',name_en:'English product name '+ 'LongUnbrokenComponentName'.repeat(4),description:'中文描述只在编辑中出现',description_en:'Description only in editor',enabled:true,price:123456789.99,price_usd:12345678.99,version:1},
    {id:`${type}-missing`,category_id:`${type}-one`,code:'QA-MISSING',name:'',name_en:'',enabled:false,price:0,price_usd:0,version:1},
  ]},
  {id:`${type}-two`,parent_id:`catalog-${type}`,catalog_type:type,name:'超长分类名称'.repeat(6),name_en:'Long category name '.repeat(6),enabled:true,version:1,options:[]}
]}));
const inquiry = {id:'inquiry',inquiry_number:'BTI-QA-001',customer_name_snapshot:'合成询价联系人',
  customer_email_snapshot:`${'longaddress'.repeat(8)}@example.invalid`,customer_country_name:'美国',customer_phone_snapshot:'+12025550186',
  created_at:'2026-11-16T02:00:00Z',status:'new',source_type:'cart',message:'第一行备注\n第二行完整备注\n第三行在详情查看',
  item_summary:[{item_type:'device_config',item_count:1},{item_type:'tool',item_count:2,quantity:2}],
  product_models:['BOTEN CR1016'],items:[]};
const legacyInquiry = {...inquiry,id:'legacy-inquiry',inquiry_number:'BTI-QA-OLD',customer_name_snapshot:'',
  customer_email_snapshot:' ',customer_country_name:'',customer_phone_snapshot:'',message:' ',
  customer_display_name:'当前账号姓名',customer_phone_current:'+12025550199'};
const longName = 'InternationalCustomerName'.repeat(6);
const contact = {display_name:longName,email:`${'longaddress'.repeat(8)}@example.invalid`,phone:'12345678901',enabled:true};
const listFixtures = {
  '/shares': {id:'share',code:'012345',active:true,expires_at:'2099-01-01',note:longName},
  '/quotes': {id:'quote',quote_number:'BTQ-QA-001',title:longName,customer_email:contact.email,display_name:longName,updated_at:inquiry.created_at,currency:'CNY',total_price:123456789.99},
  '/staff/customer-workspace': {id:'customer',...contact,created_at:inquiry.created_at},
  '/admin/users': {id:'customer',...contact,role:'customer'},
  '/admin/audit-logs': {id:'audit',...contact,role:'admin',action:'catalog_item_update',created_at:inquiry.created_at,details:{path:`/api/v1/admin/catalog/${longName}`}},
};
const results = [];
(async () => {
  fs.mkdirSync(output,{recursive:true});
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    for (const role of ['admin','sales']) {
      const roots = structuredClone(rootFixtures);
      const requests = [], errors = [], writes = [];
      let conflict = false, failedList = false;
      const context = await browser.newContext({viewport:{width:1440,height:960},hasTouch:role==='sales'});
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
          if (/\/inquiries$/.test(url.pathname)) return route.fulfill(failedList ? {status:500,json:{detail:'Synthetic list failure'}} : {json:{items:[inquiry,legacyInquiry],total:21,page:Number(url.searchParams.get('page')||1)}});
          if (url.pathname.endsWith('/inquiries/inquiry')) return route.fulfill({json:inquiry});
          if (url.pathname.endsWith('/staff/dashboard')) return route.fulfill({status:404,json:{detail:'No synthetic dashboard'}});
          const row = listFixtures[url.pathname.replace('/api/v1', '')];
          if (row) return route.fulfill({json:{items:[row],total:1,page:1}});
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
      for(const [module,type] of [['config-catalog','optional'],['tool-catalog','tools'],['accessory-catalog','accessories']]) {
        await view(module);
        const first=page.locator('.catalog-v2-table tbody tr').first();
        assert.match(await first.innerText(),/中文产品名称/); assert.match(await first.innerText(),/English product name/);
        assert(!/描述只在|Description only/.test(await first.innerText()));
        assert.match(await page.locator('#config-catalog-list').innerText(),/中文名称未填写/);
        assert.match(await page.locator('#config-catalog-list').innerText(),/英文名称未填写/);
        assert.match(await page.locator('[data-collapse-category]').first().innerText(),/Test category/);
        assert(!/分类描述不应外显/.test(await page.locator('#config-catalog-list').innerText()));
        if(type!=='optional') for(const query of ['中文产品','English product','QA-'+type,'no-match']) {
          await page.locator('[data-catalog-list-query]').fill(query);
          await page.waitForFunction(expected=>document.querySelectorAll('.catalog-v2-table tbody tr').length===expected,query==='no-match'?0:1);
        }
      }
      await view('products');
      assert.match(await page.locator('#products-table').innerText(),/合成设备[\s\S]*Synthetic device/);
      await page.locator('[data-edit-product="device"]').click();
      await page.locator('#product-dialog[open]').waitFor();
      await page.locator('#product-dialog [data-lang="zh"]').click();
      assert(await page.locator('#product-form [name=product_name_zh]').isVisible());
      assert(!await page.locator('#product-form [name=product_name_en]').isVisible());
      await page.locator('#product-dialog [data-lang="en"]').click();
      assert(await page.locator('#product-form [name=product_name_en]').isVisible());
      await page.locator('[data-editor-tab="options"]').click();
      await page.locator('[data-mapping-filter="selected"]').click();
      assert.equal(await page.locator('[data-mapping-filter="selected"]').getAttribute('aria-pressed'),'true');
      assert.equal(await page.locator('[data-mapping-filter="all"]').getAttribute('aria-pressed'),'false');
      assert((await page.locator('#mapping-expand-all').boundingBox()).height >= (role==='sales'?44:40),'mapping expand button size');
      await page.keyboard.press('Escape');
      assert.match(await page.locator('#products-table').innerText(),/合成设备[\s\S]*Synthetic device/);
      await view('tool-catalog'); await page.locator('[data-catalog-list-query]').fill('');
      await page.locator('[data-edit-catalog-item="tools-item"]').click();
      let dialog=page.locator('.catalog-item-editor-dialog[open]');
      for(const field of ['name_zh','name_en','description_zh','description_en']) assert(await dialog.locator(`[name=${field}]`).isVisible(),field);
      assert((await dialog.locator('[name=description_zh]').boundingBox()).height>=96,'description should show multiple lines');
      assert.equal(await dialog.locator('.lang-toggle').count(),0);
      for(const [field,value] of Object.entries({name_zh:'保存中文',name_en:'Saved English',description_zh:'保存中文描述',description_en:'Saved description'})) await dialog.locator(`[name=${field}]`).fill(value);
      await dialog.getByRole('button',{name:'保存',exact:true}).click();
      await dialog.waitFor({state:'detached'});
      assert.equal(writes.at(-1).payload.description_en,'Saved description');
      await page.locator('[data-edit-catalog-item="tools-item"]').click();
      dialog=page.locator('.catalog-item-editor-dialog[open]');
      assert.equal(await dialog.locator('[name=name_en]').inputValue(),'Saved English');
      await dialog.locator('[name=name_en]').fill('');
      await dialog.getByRole('button',{name:'保存',exact:true}).click();
      assert(await dialog.locator('[name=name_en]').evaluate(e=>e===document.activeElement));
      await dialog.locator('[name=name_en]').fill('Conflict text'); conflict=true;
      await dialog.getByRole('button',{name:'保存',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('.catalog-item-editor-dialog .form-error').textContent.includes('版本冲突'));
      assert.equal(await dialog.locator('[name=name_en]').inputValue(),'Conflict text'); conflict=false;
      await page.keyboard.press('Escape');
      await page.getByRole('button',{name:'放弃修改',exact:true}).click();
      await dialog.waitFor({state:'detached'});
      await page.locator('[data-edit-catalog-item="tools-item"]').click();
      dialog=page.locator('.catalog-item-editor-dialog[open]');
      await dialog.getByRole('button',{name:'生成英文草稿',exact:true}).click();
      await page.getByRole('button',{name:'生成草稿',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('.catalog-item-editor-dialog [name=name_en]').value==='Translated name');
      assert.equal(await dialog.locator('[name=description_en]').inputValue(),'Translated description');
      assert(await dialog.locator('[name=name_zh]').isVisible());
      await dialog.locator('[name=description_zh]').fill('');
      await dialog.getByRole('button',{name:'生成英文草稿',exact:true}).click();
      await page.getByRole('button',{name:'生成草稿',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('[data-generate-catalog-english]').disabled===false);
      assert.equal(await dialog.locator('[name=description_en]').inputValue(),'','a cleared source clears the translated description');
      await dialog.getByRole('button',{name:'保存',exact:true}).click(); await dialog.waitFor({state:'detached'});
      await page.locator('[data-edit-catalog-item="tools-item"]').click();
      dialog=page.locator('.catalog-item-editor-dialog[open]');
      await dialog.locator('[name=description_zh]').fill('未保存的产品描述');
      await dialog.getByRole('button',{name:'取消',exact:true}).click();
      await page.locator('.confirm-dialog[open]').waitFor();
      await page.locator('.confirm-dialog[open]').getByRole('button',{name:'继续编辑',exact:true}).click();
      assert.equal(await dialog.locator('[name=description_zh]').inputValue(),'未保存的产品描述');
      await dialog.getByRole('button',{name:'关闭',exact:true}).click();
      await page.getByRole('button',{name:'放弃修改',exact:true}).click(); await dialog.waitFor({state:'detached'});
      await page.locator('[data-catalog-category="tools-one"] .catalog-more summary').click();
      await page.locator('[data-edit-catalog-category="tools-one"]').click();
      const categoryDialog=page.locator('.catalog-category-editor-dialog[open]');
      assert(await categoryDialog.locator('[name=description_en]').isVisible());
      await categoryDialog.locator('[name=name_en]').fill('Updated category');
      await categoryDialog.getByRole('button',{name:'保存',exact:true}).click(); await categoryDialog.waitFor({state:'detached'});
      await page.waitForFunction(()=>document.querySelector('[data-collapse-category="tools-one"]')?.textContent.includes('Updated category'));
      assert.match(await page.locator('[data-collapse-category="tools-one"]').innerText(),/Updated category/);
      await view('customer-profiles');
      await page.getByLabel('客户来源').selectOption('all');
      await page.getByLabel('认领状态').selectOption('unclaimed');
      await page.waitForFunction(()=>customerWorkspace.scope==='all'&&customerWorkspace.ownership==='unclaimed');
      await page.getByLabel('客户来源').selectOption('created');
      assert(await page.getByLabel('认领状态').isVisible());
      await view('inquiries');
      assert.deepEqual(await page.locator('.inquiries-business-table th').allTextContents(),['询价','询价联系人','询价备注','询价内容','业务进度','操作']);
      assert.deepEqual(await page.locator('#inquiries-table tr').first().locator('td[data-label]').evaluateAll(els=>els.map(e=>e.dataset.label)),['询价联系人','询价备注','询价内容','业务进度']);
      const contactCells = page.locator('#inquiries-table [data-label="询价联系人"]');
      assert.deepEqual(await contactCells.first().locator('.business-customer-lines > span').allTextContents(),
        [inquiry.customer_name_snapshot,'美国 · +12025550186',inquiry.customer_email_snapshot]);
      const noteCells = page.locator('#inquiries-table [data-label="询价备注"]');
      assert.equal(await noteCells.first().textContent(), inquiry.message);
      assert.equal(await noteCells.first().locator('.inquiry-list-note').evaluate(el=>getComputedStyle(el).webkitLineClamp),'4');
      assert.equal(await contactCells.last().innerText(), '未填写');
      assert.equal(await noteCells.last().textContent(), '');
      await page.locator('#inquiry-query').fill('QA'); await page.locator('#inquiry-query').press('Enter');
      await page.waitForFunction(()=>state.inquiryQuery==='QA');
      const inquiryFilter = page.locator('#inquiry-status-filter');
      assert(await inquiryFilter.isVisible());
      assert.equal(await page.locator('#inquiry-filter-form details').count(), 0);
      await inquiryFilter.selectOption('stale');
      await page.waitForFunction(()=>state.inquiryQueue === 'stale' && state.inquiryStatus === 'all');
      await inquiryFilter.selectOption('working');
      await page.waitForFunction(()=>state.inquiryQueue === 'all' && state.inquiryStatus === 'working');
      await page.locator('#inquiry-filter-reset').click();
      assert.equal(await inquiryFilter.inputValue(),'all');
      assert.equal(await page.locator('#inquiry-query').inputValue(),'');
      await page.locator('#inquiry-page-next').click(); await page.waitForFunction(()=>state.inquiryPage===2);
      await page.locator('#inquiry-page-prev').click(); await page.waitForFunction(()=>state.inquiryPage===1);
      failedList=true;
      await page.locator('#inquiry-filter-form button[type=submit]').click();
      await page.locator('#toast').filter({hasText:'服务器处理失败'}).waitFor();
      await page.screenshot({path:path.join(output,`${role}-inquiries-load-failure.png`)});
      failedList=false;
      await page.locator('#inquiry-filter-reset').click();
      await page.locator('#toast').waitFor({state:'hidden'});
      for(const width of [1992,1440,1024,900,393,320]) {
        await page.setViewportSize({width,height:955});
        for(const module of ['products','config-catalog','tool-catalog','accessory-catalog','shares','inquiries','quotes','customer-profiles',...(role==='admin'?['users','audit']:[])]) {
          await view(module);
          const catalogQuery = page.locator('[data-catalog-list-query]:visible');
          if (await catalogQuery.count()) await catalogQuery.fill('');
          if(module==='customer-profiles') {
            assert.equal(await page.locator('[data-view-panel="customer-profiles"] h2').innerText(),'客户列表');
            await page.locator('#customer-profiles-table tr td:nth-child(2)').waitFor();
          }
          const audit=await page.evaluate(()=>{
            const scope=document.querySelector('.view.active');
            const controls=[...scope.querySelectorAll('form[role=search] input[type=search],form[role=search] select,[data-catalog-list-query]')].filter(e=>e.getClientRects().length);
            const heading=scope.querySelector('.panel-header,.dashboard-heading')?.getBoundingClientRect();
            const menu=document.getElementById('menu-button').getBoundingClientRect();
            const tables = [...scope.querySelectorAll('table')].filter(e=>e.getClientRects().length).map(table=>({
              width:Math.round(table.getBoundingClientRect().width),
              widthLimit:Math.max(table.parentElement.clientWidth,parseFloat(getComputedStyle(table).minWidth)||0),
              headings: [...table.querySelectorAll('thead th')].map(cell=>({label:cell.textContent,width:Math.round(cell.getBoundingClientRect().width)})),
              overflow: [...table.querySelectorAll('td')].filter(cell=>{
                const box=cell.getBoundingClientRect();
                return cell.scrollWidth>cell.clientWidth+1 || [...cell.querySelectorAll('.table-actions,.catalog-row-actions,.catalog-price-with-note')].some(child=>{
                  const action=child.getBoundingClientRect();
                  return action.left<box.left-1 || action.right>box.right+1;
                });
              }).map(cell=>({column:cell.cellIndex,text:cell.innerText.slice(0,60)})),
            }));
            return {tables,headingOverlap:menu.width>0&&heading&&heading.top<menu.bottom&&heading.bottom>menu.top,overflow:document.documentElement.scrollWidth>innerWidth+1,controls:controls.map(e=>({id:e.id||e.name,height:e.getBoundingClientRect().height,font:getComputedStyle(e).fontSize,label:e.labels?.[0]?.querySelector('span')?.getBoundingClientRect().height||0,outside:e.getBoundingClientRect().right>innerWidth+1}))};
          });
          assert.equal(audit.overflow,false,`${role}/${module}/${width} page overflow`);
          const clipped=await page.locator('.view.active .panel').evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>({width:e.clientWidth,scrollWidth:e.scrollWidth,scrollLeft:e.scrollLeft,children:[...e.querySelectorAll('*')].filter(c=>c.clientWidth>e.clientWidth).slice(0,10).map(c=>({tag:c.tagName,cls:c.className,width:c.clientWidth}))})));
          assert.deepEqual(clipped,[],`${role}/${module}/${width} panel clipping: ${JSON.stringify(clipped)}`);
          assert(!audit.headingOverlap,`${role}/${module}/${width} heading covered by navigation`);
          for(const c of audit.controls) {assert(c.height>=44,JSON.stringify({module,width,c}));assert.equal(c.font,'14px');assert(!c.outside);assert(c.label>=12,`visible label ${c.id}`);}
          if(['tool-catalog','inquiries','customer-profiles','quotes'].includes(module)) await page.screenshot({path:path.join(output,`${role}-${module}-${width}.png`)});
          results.push({role,module,width,...audit});
        }
        await view('tool-catalog'); await page.locator('[data-catalog-list-query]').fill('');
        await page.locator('[data-edit-catalog-item="tools-item"]').click();
        const edit=page.locator('.catalog-item-editor-dialog[open]');
        await edit.locator('[name=description_en]').scrollIntoViewIfNeeded();
        assert(await edit.locator('[name=description_en]').isVisible());
        const box=await edit.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,fields:[...el.querySelectorAll('.catalog-bilingual-fields fieldset')].map(e=>({x:e.getBoundingClientRect().x,y:e.getBoundingClientRect().y}))}));
        assert(box.scroll<=box.width+1,`editor overflow ${width}`);
        if(width<=720) assert(box.fields[1].y>box.fields[0].y); else assert(box.fields[1].x>box.fields[0].x);
        await edit.locator('[name=name_zh]').scrollIntoViewIfNeeded();
        await page.screenshot({path:path.join(output,`${role}-editor-${width}.png`)});
        await page.keyboard.press('Escape'); await edit.waitFor({state:'detached'});
      }
      // 1440x960 display at 200%: 720x480 CSS viewport, two device pixels per CSS pixel.
      const cdp=await context.newCDPSession(page);
      await cdp.send('Emulation.setDeviceMetricsOverride',{width:720,height:480,deviceScaleFactor:2,mobile:false});
      for(const module of ['tool-catalog','inquiries','quotes','customer-profiles']) {
        await view(module);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await page.screenshot({path:path.join(output,`${role}-${module}-200pct-equivalent.png`)});
        results.push({role,module,width:720,scale:2,zoom:'200% equivalent CSS viewport'});
      }
      await cdp.detach();
      assert.deepEqual(errors,[]);
      fs.writeFileSync(path.join(output,`${role}-requests.json`),JSON.stringify(requests,null,2));
      await context.close();
    }
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(results,null,2));
    const layoutFailures = results.filter(test=>test.tables && (!test.tables.length || test.tables.some(table=>table.overflow.length || table.width>table.widthLimit+1)));
    assert.deepEqual(layoutFailures.map(({role,module,width,tables})=>({role,module,width,tables})),[],'Table content should fit its columns; wide tables scroll inside their wrapper');
    console.log(`PASS ${results.length} module/role/viewport cases, bilingual editing and filters`);
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

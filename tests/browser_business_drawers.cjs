const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const quote = {
  id: 'quote-fixture', title: '隔离报价', quote_number: 'BTQ-FIXTURE', currency: 'CNY',
  customer_name: '隔离客户', customer_phone: '+12025550131', customer_email: 'quote.acceptance-long-company@example.invalid',
  source_type: 'inquiry', source_code: 'BTI-FIXTURE',
  order_overview: {models:['BOTEN CR1016','BOTEN CR318S'], counts:{device:2,kit:12,tool:5,accessory:9}},
  total_price: 9999, lifecycle_status: 'draft', items: [
    { kind: 'accessory', name: '软管', code: 'BTE-1001', quantity: 2, price: 5 },
    { kind: 'product', name: '试验台', code: 'CR1016', device_key: 'a', device_sequence: 1, quantity: 1, price: 10,
      device_specifications: [{label:'外观颜色', value:'绿色'}] },
    { kind: 'product', name: '试验台', code: 'CR1016', device_key: 'b', device_sequence: 2, quantity: 1, price: 10 },
    { kind: 'surcharge', name: '供电附加费', parent_device_key: 'b', quantity: 1, price: 5 },
    { kind: 'option', name: '测试选配', parent_device_key: 'a', category_id: 'cri', category_name: '共轨测试', quantity: 1, price: 5 },
    { kind: 'option', name: '免费接头', parent_device_key: 'a', category_id: 'heui', category_name: 'HEUI 测试', quantity: 1, price: 0, auto_price_role:'free' },
    { kind: 'standalone_kit', name: '试验套件', device_key: 'kit:1016', device_label: 'CR1016', category_id: 'cri', category_name: '共轨测试', quantity: 1, price: 4 },
    { kind: 'tool', name: '维修工具样品', quantity: 1, price: 1 },
    { kind: 'custom', name: '运费', quantity: 1, price: 0 },
    { kind: 'option', name: '型号相同归属不明', device_label: 'CR1016', price: 2 },
    { kind: 'option', name: '按序号归属', device_sequence: 1, category_id:'cri', category_name:'共轨测试', price: 0 },
    { kind: 'option', name: '稳定键优先', parent_device_key: 'b', device_sequence: 1, locked:true, price: 0 },
    { kind: 'product', code:'隐藏设备', device_key:'z', device_sequence:3, quantity:0 },
    { kind: 'option', name:'隐藏子项', parent_device_key:'z', price:100 },
    { kind: 'surcharge', name:'隐藏电费', device_sequence:3, price_pending:true },
    { kind: 'tool', name:'隐藏小数', quantity:1.5, price:100 },
  ],
};
const published = {...quote, title:'已发送样张', total_price:9999, items:[
  {kind:'custom',name:'快照运费',quantity:1,price:123456789.5},
  {kind:'tool',name:'隐藏历史工具',quantity:0,price_pending:true},
]};
const sentSummary = {revision_id:'revision-fixture',currency:'CNY',total_price:123456789.5,order_overview:quote.order_overview};
const share = {code:'123456',id:'share-fixture',active:true,created_at:'2026-11-18T03:00:00Z',expires_at:'2099-01-01',note:'长备注'.repeat(60),items:[
  {item_type:'device_config',snapshot:{product:{name:'BOTEN CR318S'},color:{label:'绿色'},categories:[
    {id:'motor',name:'电机',options:[{name:'4.5kw 变频电机'}]},
    {id:'cri',name:'共轨喷油器测试套件',options:[{code:'BTK-1016',name:'卡特喷油器测试卡套'}]},
    {id:'heui',name:'HEUI 测试套件',options:[{code:'BTK-1021',name:'HEUI 测试接头'}]},
  ]}},
  {item_type:'device_config',snapshot:{product:{name:'BOTEN CR318S'},color:{label:'红色'},categories:[
    {id:'cri',name:'共轨喷油器测试套件',options:[]},
  ]}},
  {item_type:'standalone_kit',snapshot:{product_id:'cr318s',product_model:'BOTEN CR318S',category_id:'cri',
    category_name:'共轨喷油器测试套件',code:'BTK-2001',name:'独立测试套件'}},
  {item_type:'standalone_kit',snapshot:{product_id:'cr318s',product_model:'BOTEN CR318S',category_id:'heui',
    category_name:'HEUI 测试套件',code:'BTK-2002',name:'另一分类',quantity:2}},
  {item_type:'device_config',quantity:0,snapshot:{product:{name:'隐藏设备'},categories:[]}},
  {item_type:'standalone_kit',quantity:0,snapshot:{name:'隐藏独立套件'}},
  {item_type:'tool',quantity:-1,snapshot:{name:'隐藏工具'}},
  {item_type:'accessory',snapshot:{quantity:0.5,name:'隐藏附件'}},
]};
share.items[0].snapshot.categories[1].options.push({name:'隐藏选配',quantity:0});
// Deliberately deliver the captured categories and options out of catalog order.
share.items[0].snapshot.categories[1].sort_order = 10;
share.items[0].snapshot.categories[2].sort_order = 20;
share.items[0].snapshot.categories.reverse();
share.items[0].snapshot.categories.find(category => category.id === 'cri').options.unshift(
  {code:'BTK-1100',name:'排序样品',sort_order:2});
share.items[0].snapshot.categories.find(category => category.id === 'cri').options.find(item => item.code === 'BTK-1016').sort_order = 1;
const inquiry = {id:'inquiry-fixture',inquiry_number:'BTI-FIXTURE',status:'quoted',stage:'working',version:1,
  message:'请确认两台不同配置的交期。\n其中一台需要配共轨喷油器和 HEUI 测试套件。\n请列明供电要求。\n请按设备分组。\n请分别注明交期。',
  customer_name_snapshot:'隔离客户', customer_country_snapshot:'US', customer_country_name:'美国',
  customer_email_snapshot:'inquiry@example.invalid', customer_phone_snapshot:'+12025550170', source_type:'cart', assigned_to:'sales-fixture',
  assignee_name:'测试业务员', quoted_by:[{display_name:'测试业务员'}], created_at:'2026-11-18T03:00:00Z',
  first_quoted_at:'2026-11-18 05:00:00',latest_quoted_at:'2026-11-18 05:00:00',
  own_latest_quote_id:quote.id,quote_links:[{id:quote.id,own:true}], items:share.items.map((item,index) => ({
    ...item, availability:index === 0 ? 'missing' : 'active',
  }))};
const profile = { id: 'customer-fixture', display_name: '隔离客户', email: 'customer@example.invalid' };
const account = {id:'account-fixture', display_name:'注册客户', enabled:true, email:'registered@example.invalid'};
const longHistory = Array.from({length:22}, (_, index) => ({id:`historical-${index}`, title:`历史报价 ${index + 1}`, unavailable:true}));

async function checkDetailStyle(drawer) {
  const style = await drawer.evaluate(root => {
    const css = selector => getComputedStyle(root.querySelector(selector));
    const field = css('.share-basic-list span, .business-quote-fields dt');
    const value = css('.share-basic-list strong, .business-quote-fields dd');
    const code = css('.catalog-item-identity small');
    const name = css('.catalog-item-identity small + strong');
    const vars = getComputedStyle(root);
    const color = variable => {
      const probe = document.createElement('span');
      probe.style.color = vars.getPropertyValue(variable);
      root.append(probe);
      const result = getComputedStyle(probe).color;
      probe.remove();
      return result;
    };
    const allHaveBackground = (selector, expected) => {
      const elements = [...root.querySelectorAll(selector)];
      return elements.length > 0 && elements.every(el => getComputedStyle(el).backgroundColor === expected);
    };
    const paper = color('--paper');
    return [allHaveBackground('.share-device-card > header, .share-catalog-block > section > header, .business-detail-section > header', paper),
      allHaveBackground('.share-device-card > section > header, .share-catalog-block section > section > header, .quote-detail-category', paper),
      allHaveBackground('.share-device-card li, .share-catalog-block li, .share-basic-list > div, .quote-detail-price-row:not(.quote-detail-price-head)', 'rgba(0, 0, 0, 0)'),
      field.fontWeight,value.fontWeight,code.fontWeight,name.fontWeight,
      code.color === color('--orange-dark'), name.color === color('--ink'),
      code.fontSize,name.fontSize,css('.business-detail-body').rowGap];
  });
  assert.deepEqual(style, [true,true,true,'700','400','400','400',true,true,'13px','13px','16px']);
}

(async () => {
  const output = path.resolve(process.env.BENCHSHOP_BROWSER_OUTPUT || 'tmp/business-drawers');
  fs.mkdirSync(output, {recursive:true});
  const native = process.env.BENCHSHOP_NATIVE_ZOOM === '1';
  const options = {channel:'msedge',headless:true,ignoreDefaultArgs:['--hide-scrollbars']};
  let browser, context;
  if (native) {
    assert(!process.env.BENCHSHOP_PREVIEW_ORIGIN, 'Native zoom uses the intercepted synthetic site');
    const extension = path.join(output,'zoom-extension');
    fs.mkdirSync(extension,{recursive:true});
    fs.writeFileSync(path.join(extension,'manifest.json'),JSON.stringify({name:'Fixture zoom', version:'1.0',manifest_version:3,
      host_permissions:['http://benchshop.test/*'],background:{service_worker:'worker.js'}}));
    fs.writeFileSync(path.join(extension,'worker.js'),'chrome.runtime.onInstalled.addListener(() => {});');
    context = await chromium.launchPersistentContext('',{...options,ignoreDefaultArgs:[...options.ignoreDefaultArgs,'--disable-extensions'],
      args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
  } else {
    browser = await chromium.launch(options);
    context = await browser.newContext();
  }
  try {
    let hasUnsentChanges = true;
    const errors = [];
    const base = process.env.BENCHSHOP_PREVIEW_ORIGIN || "http://benchshop.test";
    const role = process.env.BENCHSHOP_TEST_ROLE || "sales";
    const writes = [];
    await context.addInitScript(() => sessionStorage.setItem('boten_admin_token', 'fixture'));
    const root = path.resolve(__dirname, '../apps/web');
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/api/')) {
        if (route.request().method() !== 'GET') writes.push(url.pathname);
        const fixture = {
          '/api/v1/auth/me': { id: 'sales-fixture', role },
          '/api/v1/quotes': {items:[{...quote, published_summary:{...sentSummary, revision_id:'obsolete'},has_unsent_changes:false}],total:1},
          '/api/v1/staff/quotes/quote-fixture/history/revision-fixture': {quote:published},
          '/api/v1/staff/customer-workspace': {items:[url.searchParams.get('scope') === 'all' ? account : profile],total:1},
          '/api/v1/staff/customer-workspace/accounts/account-fixture': {customer:account,matches:[],shares:[],inquiries:[inquiry],quotes:[published]},
          '/api/v1/staff/customer-workspace/accounts/account-fixture/quotes/quote-fixture': published,
          '/api/v1/staff/inquiries': {items:[inquiry],total:1},
          '/api/v1/staff/inquiries/inquiry-fixture': inquiry,
          '/api/v1/staff/customer-workspace/assignees': {items:[{id:'sales-fixture',display_name:'测试业务员'}]},
          '/api/v1/staff/shares': {items:[share],total:1},
          '/api/v1/admin/shares': {items:[share],total:1},
          '/api/v1/staff/shares/123456/preview': share,
          '/api/v1/quotes/quote-fixture': {...quote,published_summary:sentSummary,has_unsent_changes:hasUnsentChanges},
          '/api/v1/staff/customer-workspace/profiles/customer-fixture': { profile, quotes: [...longHistory, quote] },
        };
        const isProfileList = /\/customer-workspace\/(profiles|mine)$/.test(url.pathname);
        return route.fulfill({json: fixture[url.pathname] || (isProfileList ? {items:[profile], total:1} : {items:[], products:[], options:[], total:0})});
      }
      if (process.env.BENCHSHOP_PREVIEW_ORIGIN && url.origin === base) return route.continue();
      const rel = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
      const file = path.resolve(root, `.${rel}`);
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({status:404, body:''});
      return route.fulfill({path:file});
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base+'/admin/#quotes');
    const captured = await page.evaluate(() => {
      const card = document.createElement('div');
      card.innerHTML = renderCommerceDeviceCard({snapshot:{product:{name:'Device'}, categories:[
        {id:'power',name:'Supply',options:[{name:'Invalid power',quantity:0},{name:'Valid power'}]},
        {id:'kits',name:'Kits',options:[{code:'OPT-10',sort_order:0},{code:'OPT-2',sort_order:0}]}
      ]}}, 1);
      return {
        power: card.querySelector('.share-basic-list').textContent,
        items: [...card.querySelectorAll('li')].map(row => row.textContent),
        ranked: canonicalCommerceItems([
          {kind:'tool',code:'A',category_sort_order:5,catalog_category_sort_order:0},
          {kind:'tool',code:'B',category_sort_order:0,catalog_category_sort_order:4}
        ]).map(row => row.code)
      };
    });
    assert.match(captured.power, /Valid power/);
    assert.doesNotMatch(captured.power, /Invalid power/);
    assert.equal(captured.items.length, 2);
    assert.match(captured.items[0], /OPT-2/);
    assert.deepEqual(captured.ranked, ['B','A']);
    try {
      await page.locator('#quotes-table .business-row-actions [data-view-quote]').click({timeout:6000});
    } catch (error) {
      console.error({errors, quoteRows:await page.locator('#quotes-table').innerHTML()});
      throw error;
    }
    const detail = page.locator('dialog.business-detail-drawer[open]');
    await detail.getByRole('heading', {name:'隔离报价'}).waitFor({timeout:3000});
    const quoteSources = await page.evaluate(() => [
      {source_type:'share', source_code:'123456'},
      {source_type:'direct', source_inquiry_id:'legacy-inquiry'},
      {source_code:'BTI-20261118-0016'},
      {source_type:'direct'},
      {},
    ].map(source => {
      const preview = document.createElement('div');
      preview.innerHTML = renderQuoteListSource(source);
      document.body.append(preview);
      const text = preview.innerText;
      preview.remove();
      return text;
    }));
    assert.deepEqual(quoteSources, ['来源于：分享记录\n123456','来源于：询价记录',
      '来源于：询价记录\nBTI-20261118-0016','来源于：直接创建','来源于：未记录']);
    const emptyAndSparse = await page.evaluate(() => ({
      empty:renderShareDetail({items:[],document_version:2,snapshot:{}}),
      kit:renderShareItemSummary({kit_quantity:3,item_count:7}),
    }));
    assert.doesNotMatch(emptyAndSparse.empty, /设备 1/);
    assert.match(emptyAndSparse.kit, /3\s+件独立套件/);
    const legacy = await page.evaluate(() => {
      const node = document.createElement('div');
      node.innerHTML = quoteDetailSections({items:[
        {kind:'option', name:'绑定副名称', device:'唯一型号', quoted_price:10.075},
        {kind:'option', name:'数字标签', device_label:'Device 8 · A'},
        {kind:'option', name:'未知键', parent_device_key:'wrong', device_sequence:8},
        {kind:'product', device_sequence:8, code:'A', name:'唯一型号'},
        {kind:'product', device_label:'设备 1 · B', device_key:'z', quantity:0},
        {kind:'option', name:'隐藏选配', device_label:'设备 1 · B'},
        {kind:'standalone_kit', name:'独立同机型套件', device_key:'z', device_label:'B'},
        ...[0,-2,1.25,true,null,'','坏数量'].map(quantity=>({kind:'tool',name:'隐藏工具',quantity})),
      ]});
      return {
        device:node.querySelector('.quote-device-card').textContent,
        pending:node.querySelector('.business-detail-section:last-of-type')?.textContent,
        total:node.querySelector('.business-quote-total').textContent, text:node.textContent,
      };
    });
    assert.match(legacy.device, /绑定副名称/);
    assert.match(legacy.device, /数字标签/);
    assert.match(legacy.pending, /未知键/);
    assert.match(legacy.total, /CNY 10\.08/);
    assert.match(legacy.text, /独立同机型套件/);
    assert.doesNotMatch(legacy.text, /隐藏/);
    const headings = await detail.locator('[data-quote-detail-group]').allTextContents();
    assert.deepEqual(headings, ['设备 1 · CR1016','设备 2 · CR1016','适用于 CR1016 的测试套件','维修工具','设备附件','自定义项目','归属待确认的历史项目']);
    const quoteBody = detail.locator('.business-detail-body');
    await checkDetailStyle(detail);
    const catalogRanks = await page.evaluate(() => {
      const ordered = canonicalCommerceItems([
        {item_type:'tool', sort_order:0, snapshot:{code:'BTC-10', sort_order:2}},
        {item_type:'tool', sort_order:1, snapshot:{code:'BTC-2', sort_order:0}},
        {item_type:'accessory', sort_order:0, snapshot:{code:'BTE-1', sort_order:0}},
      ]);
      const node = document.createElement('div');
      node.innerHTML = quoteDetailSections({items:[
        {kind:'product',device_key:'d',code:'M'},
        ...[['late',5,'BTK-1'],['early',1,'BTK-10'],['early',1,'BTK-2']].map(([category,rank,code]) =>
          ({kind:'option',parent_device_key:'d',category_id:category,category_name:category,
            category_sort_order:rank,sort_order:1,code,name:code})),
      ]});
      return [ordered.map(item => item.snapshot.code), [...node.querySelectorAll('.catalog-item-identity small')].map(el => el.textContent)];
    });
    assert.deepEqual(catalogRanks, [['BTC-2','BTC-10','BTE-1'],['BTK-2','BTK-10','BTK-1']]);
    const contacts = quoteBody.locator(':scope > section').first();
    assert.equal(await contacts.locator(':scope > :first-child').evaluate(el => el.tagName), 'DL');
    for (const text of [quote.customer_name, quote.customer_phone, quote.customer_email, 'BTI-FIXTURE']) {
      assert(await contacts.getByText(text, {exact:true}).isVisible());
    }
    assert.equal(await quoteBody.getByRole('heading', {name:'当前报价',exact:true}).count(), 0);
    const deviceCards = quoteBody.locator('.share-device-card').filter({has:page.getByRole('heading', {name:/^设备 \d+ · /})});
    assert.equal(await deviceCards.count(), 2);
    assert.deepEqual(await deviceCards.first().locator('h4').allTextContents(), ['设备基础配置','共轨测试','HEUI 测试']);
    assert.deepEqual(await deviceCards.last().locator('h4').allTextContents(), ['设备基础配置']);
    assert(await deviceCards.first().getByText('绿色', {exact:true}).isVisible());
    assert(await deviceCards.first().getByText('赠送', {exact:true}).isVisible());
    assert(await deviceCards.last().getByText('供电附加费', {exact:true}).isVisible());
    assert(await deviceCards.last().getByText('稳定键优先', {exact:true}).isVisible());
    assert(await deviceCards.first().getByText('按序号归属', {exact:true}).isVisible());
    assert.equal(await deviceCards.getByText('型号相同归属不明', {exact:true}).count(), 0);
    assert.doesNotMatch(await quoteBody.innerText(), /隐藏/);
    assert.equal(await deviceCards.first().getByText('供电附加费', {exact:true}).count(), 0);
    for (const card of await deviceCards.all()) {
      assert.equal(await card.locator('.quote-detail-price-head').count(), 1);
      assert.equal(await card.locator('.share-detail-group').count(), 0);
      assert.equal(await card.evaluate(el => getComputedStyle(el).borderLeftWidth), '1px');
    }
    assert.equal(await quoteBody.locator('.business-quote-total').innerText().then(text=>text.replace(/\s+/g,' ')), '当前工作稿总计 CNY 47.00');
    assert.equal(await quoteBody.locator('.quote-version-amounts dd').first().textContent(),'CNY 47.00');
    for (const width of [1992,1440,1024,900,393,320]) {
      await page.setViewportSize({width,height:width > 900 ? 900 : 760});
      assert(await detail.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      assert(await quoteBody.locator('.share-detail-group').evaluateAll(cards => cards.every(card => card.scrollHeight <= card.clientHeight + 1)), `clipped quote lines at ${width}`);
      assert(await quoteBody.evaluate(node => node.scrollWidth <= node.clientWidth + 1), `quote body overflow at ${width}`);
      assert.equal(await deviceCards.first().locator('.quote-detail-price-head').isVisible(), width > 480);
      if ([1440,393].includes(width)) await page.screenshot({path:path.join(output, `quote-${role}-${width}.png`)});
    }
    await page.setViewportSize({width:1440,height:900});
    await detail.getByText('更多', {exact:true}).click();
    await detail.getByRole('button', {name:'查看最近发送版本'}).click();
    await detail.getByRole('heading', {name:published.title}).waitFor();
    assert(await detail.getByText('CNY 123,456,789.50', {exact:true}).first().isVisible());
    assert.equal(await detail.getByText('供电附加费', {exact:true}).count(), 0);
    await detail.getByRole('button', {name:'返回上一级'}).click();
    await detail.getByRole('heading', {name:'隔离报价'}).waitFor();
    await page.keyboard.press('Escape');
    hasUnsentChanges = false;

    for (const [name, marker] of [['分享记录','#shares-table'],['询价列表','#inquiries-table'],['报价管理','#quotes-table'],['客户列表','#customer-profiles-table']]) {
      await page.setViewportSize({width:1440,height:900});
      await page.getByRole('button', {name, exact:true}).click();
      const actions = page.locator(`${marker} .business-row-actions`).first();
      await actions.getByRole('button',{name:'查看',exact:true}).waitFor();
      const labels = ['分享记录','询价列表'].includes(name) ? ['查看','更多'] : ['查看','编辑','更多'];
      assert.deepEqual(await actions.locator(':scope > button, :scope > details > summary').allTextContents(), labels);
      for (const width of [1992,1440,1024,900,393,320]) {
        await page.setViewportSize({width,height:width > 900 ? 900 : 760});
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name} page overflow at ${width}`);
        assert(await actions.evaluate(el => el.getBoundingClientRect().width <= el.parentElement.clientWidth + 1), `${name} actions overflow at ${width}`);
        if (name !== '客户列表') {
          const layout = await actions.evaluate(el => {
            const row = el.closest('tr');
            const wrap = row.closest('.business-table-wrap');
            return {available: wrap.clientWidth, overflow: wrap.scrollWidth - wrap.clientWidth,
              mode: getComputedStyle(row).display, targets: [...el.querySelectorAll(':scope > button, :scope > details > summary')]
                .map(button => Math.min(button.offsetWidth, button.offsetHeight))};
          });
          assert(layout.overflow <= 1, `${name} list overflow at ${width}`);
          assert.equal(layout.mode, layout.available <= 900 ? 'grid' : 'table-row');
          if (layout.mode === 'grid') assert(layout.targets.every(size => size >= 44));
        }
      }
      if (name === '报价管理') {
        const table = page.locator('.quotes-business-table');
        const status = table.locator('tbody [data-label="状态"]');
        assert.equal(await status.getByText('有更新', {exact:true}).count(), 0);
        await page.evaluate(() => {
          state.quotes = state.quotes.map(quote => ({...quote, lifecycle_status:'sent', has_unsent_changes:true}));
          renderQuotes();
        });
        assert.deepEqual(await status.locator('.business-status-stack > .badge').allTextContents(), ['已发送','有更新']);
        const source = table.locator('tbody td:first-child > small:last-child');
        const titleCell = table.locator('tbody td:first-child');
        assert.equal(await source.innerText(), '来源于：询价记录\nBTI-FIXTURE');
        assert.doesNotMatch(await titleCell.innerText(), /BTQ-FIXTURE/);
        assert.match(await source.evaluate(el => el.previousElementSibling.textContent), /^更新于：/);
        const sidebarToggle = page.locator('#sidebar-collapse-toggle');
        for (const collapsed of [false,true]) {
          for (const width of [1992,1651,1440,1025]) {
            await page.setViewportSize({width,height:955});
            const available = await table.evaluate(el => el.parentElement.clientWidth);
            if (available <= 900) {
              assert.equal(await table.locator('tbody tr').first().evaluate(row => getComputedStyle(row).display), 'grid');
              continue;
            }
            const headers = await table.locator('thead th').evaluateAll(cells => cells.map(cell => cell.getBoundingClientRect().width));
            const [documentWidth, owner, customerWidth, overview, total, statusWidth, actionWidth] = headers;
            assert(customerWidth >= documentWidth && documentWidth >= overview && overview >= owner);
            assert.equal(Math.round(total), 156);
            assert.equal(Math.round(actionWidth), 184);
            assert(statusWidth >= 95 && statusWidth <= 125);
            const amount = table.locator('td.business-number-cell').first();
            assert(await amount.evaluate(cell => cell.scrollWidth <= cell.clientWidth + 1));
            if (collapsed && width === 1651) {
              console.log(`Quote columns at ${width}px, sidebar collapsed: ${headers.map(Math.round).join(', ')}px`);
              await page.screenshot({path:path.join(output, `quote-list-${role}-${width}.png`)});
            }
          }
          await page.setViewportSize({width:1440,height:955});
          await sidebarToggle.click({timeout:3000});
          await page.locator('#admin-app').evaluate(async app => {
            for (const animation of app.getAnimations()) await animation.finished;
          });
        }
        await page.setViewportSize({width:393,height:760});
        await table.getByText(quote.customer_email, {exact:true}).waitFor();
        assert(await status.locator('.badge.warn').getByText('有更新', {exact:true}).isVisible());
        assert(await source.isVisible());
        assert.equal(await source.innerText(), '来源于：询价记录\nBTI-FIXTURE');
        assert.equal(await table.locator('colgroup').isVisible(), false);
        await page.waitForFunction(() => document.querySelector('#sidebar').getBoundingClientRect().right <= 0);
        await table.locator('tbody tr').first().scrollIntoViewIfNeeded();
        await page.screenshot({path:path.join(output, `quote-list-${role}-393.png`)});
      }
      if (name === '分享记录') {
        await page.setViewportSize({width:1331,height:600});
        const navigation = page.locator('.sidebar-navigation');
        const scrollbar = await navigation.evaluate(el => {
          const style = getComputedStyle(el);
          return {width: style.scrollbarWidth, color: style.scrollbarColor, overflow: el.scrollHeight > el.clientHeight};
        });
        assert.equal(scrollbar.width, 'thin');
        assert.match(scrollbar.color, /rgba\(0, 0, 0, 0\)$/);
        assert(scrollbar.overflow);
        await navigation.hover();
        await page.mouse.wheel(0, 800);
        await page.waitForFunction(() => {
          const nav = document.querySelector('.sidebar-navigation');
          return nav.scrollTop > 0 && nav.scrollHeight - nav.clientHeight - nav.scrollTop <= 1;
        });
        const lastMenuItem = navigation.getByRole('button').last();
        await lastMenuItem.focus();
        assert(await lastMenuItem.evaluate(el => el === document.activeElement &&
          el.getBoundingClientRect().bottom <= el.closest('.sidebar-navigation').getBoundingClientRect().bottom));
        if (role === 'admin') await page.screenshot({path:path.join(output, 'sidebar-scrollbar-1331.png')});
        const table = page.locator('.shares-business-table');
        const dates = table.locator('tbody td:first-child .business-cell-meta');
        assert.match(await dates.nth(0).textContent(), /^创建日期：2026\/11\/18$/);
        assert.match(await dates.nth(1).textContent(), /^失效日期：2099\/0?1\/0?1$/);
        for (const width of [1671,1024,393,320]) {
          await page.setViewportSize({width,height:955});
          if (await table.evaluate(el => el.parentElement.clientWidth > 900)) {
            const codeWidth = Math.round((await table.locator('th').first().boundingBox()).width);
            assert(codeWidth >= 164 && codeWidth <= 190);
          }
          for (const date of await dates.all()) {
            assert(await date.evaluate(el => el.getBoundingClientRect().height < 20 && el.scrollWidth <= el.clientWidth + 1), `share date wraps or overflows at ${width}`);
          }
          if (width === 1671) await page.screenshot({path:path.join(output, `share-list-${role}-${width}.png`)});
        }
        await actions.getByText('查看',{exact:true}).click();
        await detail.getByRole('heading',{name:/分享记录/}).waitFor();
        await detail.getByText('BTK-1016',{exact:true}).waitFor();
        await checkDetailStyle(detail);
        assert.deepEqual(await detail.locator('.share-device-card').first().locator('.catalog-item-identity small').allTextContents(), ['BTK-1016','BTK-1100','BTK-1021']);
        await detail.getByText(share.note,{exact:true}).waitFor();
        assert.equal(await detail.locator('.share-result-header').count(), 0);
        assert.equal(await detail.locator('.share-device-summary > div').count(), 2);
        for (const label of ['发送用户', '报价状态', '分享备注']) {
          const title = detail.getByRole('heading', {name: label, exact: true});
          assert(await title.evaluate(el => Number(getComputedStyle(el).fontWeight) >= 700));
        }
        const cards = detail.locator('.share-device-card');
        assert.equal(await cards.count(), 2);
        assert.deepEqual(await cards.locator('h3').allTextContents(), ['设备 1 · BOTEN CR318S', '设备 2 · BOTEN CR318S']);
        assert.deepEqual(await cards.first().locator('h4').allTextContents(), ['设备信息', '共轨喷油器测试套件', 'HEUI 测试套件']);
        assert(await cards.first().evaluate(card => getComputedStyle(card).borderLeftWidth === '1px'
          && [...card.querySelectorAll(':scope > section')].every(section => getComputedStyle(section).borderLeftWidth === '0px')));
        assert(await cards.first().getByText('BTK-1016', {exact:true}).isVisible());
        assert(await cards.first().getByText('绿色', {exact:true}).isVisible());
        assert.deepEqual(await cards.last().locator('h4').allTextContents(), ['设备信息']);
        assert(await cards.last().getByText('该设备未选择其他选配项目', {exact:true}).isVisible());
        assert.equal(await cards.getByText('BTK-2001', {exact:true}).count(), 0);
        assert(await detail.locator('.share-catalog-block').getByText('BTK-2001', {exact:true}).isVisible());
        assert.deepEqual(await detail.locator('.share-catalog-block').filter({hasText:'BTK-2001'}).locator('h4').allTextContents(), ['共轨喷油器测试套件','HEUI 测试套件']);
        assert(await detail.getByText('2 种 · 3 件',{exact:true}).isVisible());
        assert.doesNotMatch(await detail.innerText(), /隐藏/);
        for (const width of [1440, 393, 320]) {
          await page.setViewportSize({width,height:width > 900 ? 900 : 760});
          assert(await cards.evaluateAll(elements => elements.every(card => card.scrollWidth <= card.clientWidth + 1)));
          assert(await cards.evaluateAll(elements => elements.every(card => card.scrollHeight <= card.clientHeight + 1)), `clipped share items at ${width}`);
          assert(await detail.locator('.business-detail-body').evaluate(body => body.scrollWidth <= body.clientWidth + 1));
          assert(await cards.first().locator('ul').evaluateAll(lists => lists.every(list => {
            const style = getComputedStyle(list);
            return parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) <= 8;
          })));
          await detail.locator('.business-detail-body').evaluate(body => { body.scrollTop = 0; });
          await page.screenshot({path:path.join(output, `share-summary-${role}-${width}.png`)});
          await cards.first().scrollIntoViewIfNeeded();
          await page.screenshot({path:path.join(output, `share-devices-${role}-${width}.png`)});
        }
        await page.keyboard.press('Escape');
      }
      if (name === '询价列表') {
        const row = page.locator('#inquiries-table tr').first();
        assert.match(await row.locator('.inquiry-list-submitted').innerText(), /^购物车 · \d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
        const contact = row.locator('[data-label="询价联系人"]');
        assert.match(await contact.innerText(), /隔离客户\s+美国 · \+12025550170\s+inquiry@example\.invalid/);
        const noteCell = row.locator('[data-label="询价备注"]');
        assert.equal(await noteCell.textContent(), inquiry.message);
        for (const width of [1920,1440,1024,393,320]) {
          await page.setViewportSize({width,height:900});
          if (width <= 393) await page.waitForFunction(() => document.querySelector('#sidebar').getBoundingClientRect().right <= 0);
          const left = await contact.boundingBox(), right = await noteCell.boundingBox();
          assert(Math.abs(left.y - right.y) <= 1 && left.x + left.width <= right.x + 1);
          assert.equal(Math.round(right.width), width <= 393 ? 112 : 192);
          const lines = await noteCell.locator('.inquiry-list-note').evaluate(el =>
            el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
          assert(Math.abs(lines - 4) < 0.1, `inquiry note at ${width}px: ${lines} lines`);
          if ([1440,393].includes(width)) await row.screenshot({path:path.join(output, `inquiry-columns-${width}.png`)});
        }
        await actions.getByText('查看',{exact:true}).click();
        await detail.getByText(inquiry.message,{exact:true}).waitFor();
        await checkDetailStyle(detail);
        assert.deepEqual(await detail.locator('.share-device-card').first().locator('.catalog-item-identity small').allTextContents(), ['BTK-1016','BTK-1100','BTK-1021']);
        assert.equal(await detail.locator('.share-result-header').count(), 0);
        assert.equal(await detail.getByText('已转报价',{exact:true}).count(), 0);
        assert.equal(await detail.getByText('跟进中',{exact:true}).count(), 1);
        assert.equal(await detail.locator('.inquiry-timeline li').filter({hasText:'转报价'}).count(), 1);
        assert(await detail.getByText('负责人：测试业务员',{exact:true}).isVisible());
        assert(await detail.getByRole('heading',{name:'本次询价联系方式',exact:true}).isVisible());
        assert.deepEqual(await detail.locator('.inquiry-contact-details dd').allTextContents(), ['隔离客户','美国','+12025550170','inquiry@example.invalid']);
        assert(await detail.getByText('处理时间线',{exact:true}).isVisible());
        assert(await detail.getByRole('button',{name:'打开我的报价',exact:true}).isVisible());
        const note = detail.locator('.share-note-block');
        const noteHeading = note.getByRole('heading',{name:'询价备注',exact:true});
        assert(await noteHeading.evaluate(el => Number(getComputedStyle(el).fontWeight) >= 700));
        assert.equal(await note.locator('p').textContent(), inquiry.message);
        const cards = detail.locator('.share-device-card');
        assert.equal(await cards.count(), 2);
        assert.deepEqual(await cards.locator('h3').allTextContents(), ['设备 1 · BOTEN CR318S', '设备 2 · BOTEN CR318S']);
        assert.deepEqual(await cards.first().locator('h4').allTextContents(), ['设备信息', '共轨喷油器测试套件', 'HEUI 测试套件']);
        assert(await cards.first().getByText('目录已删除，保留历史',{exact:true}).isVisible());
        assert(await cards.last().getByText('该设备未选择其他选配项目',{exact:true}).isVisible());
        assert.equal(await cards.getByText('BTK-2001',{exact:true}).count(), 0);
        assert(await detail.locator('.share-catalog-block').getByText('BTK-2001',{exact:true}).isVisible());
        assert.deepEqual(await detail.locator('.share-catalog-block').filter({hasText:'BTK-2001'}).locator('h4').allTextContents(), ['共轨喷油器测试套件','HEUI 测试套件']);
        assert.doesNotMatch(await detail.innerText(), /隐藏/);
        for (const width of [1440,393,320]) {
          await page.setViewportSize({width,height:width > 900 ? 900 : 760});
          assert(await detail.locator('.business-detail-body').evaluate(body => body.scrollWidth <= body.clientWidth + 1));
          assert(await cards.first().evaluate(card => getComputedStyle(card).borderLeftWidth === '1px'
            && [...card.querySelectorAll(':scope > section')].every(section => getComputedStyle(section).borderLeftWidth === '0px')
            && [...card.querySelectorAll('ul')].every(list => {
              const style = getComputedStyle(list);
              return parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) <= 8;
            })));
          await detail.locator('.business-detail-body').evaluate(body => { body.scrollTop = 0; });
          await page.screenshot({path:path.join(output, `inquiry-summary-${role}-${width}.png`)});
          await cards.first().scrollIntoViewIfNeeded();
          await page.screenshot({path:path.join(output, `inquiry-devices-${role}-${width}.png`)});
        }
        await detail.locator('footer summary').click();
        await detail.getByRole('button',{name:'编辑处理信息',exact:true}).click();
        await detail.getByLabel('处理状态').waitFor();
        await page.keyboard.press('Escape');
      }
    }
    await page.locator('#customer-profiles-table .business-row-actions').getByRole('button', {name:'查看', exact:true}).click();
    await detail.getByRole('heading', {name:profile.display_name}).waitFor();
    const quoteLink = detail.getByRole('button', {name:'查看', exact:true});
    await quoteLink.scrollIntoViewIfNeeded();
    const body = detail.locator('.business-detail-body');
    const prior = await body.evaluate(element => element.scrollTop);
    assert(prior > 0);
    await quoteLink.click();
    await detail.getByRole('heading', {name:'隔离报价'}).waitFor();
    assert.equal(await body.locator('.business-quote-total strong').first().textContent(), '总计');
    assert.equal(await body.getByText('最近发送版本',{exact:true}).count(), 0);
    assert.equal(await detail.locator('[data-business-published]').count(), 1);
    assert.equal(await page.locator('dialog[open]').count(), 1);
    await detail.getByRole('button', {name:'返回上一级'}).click();
    await detail.getByRole('heading', {name:profile.display_name}).waitFor();
    assert(await quoteLink.evaluate(button => button === document.activeElement));
    assert(Math.abs(await body.evaluate(element => element.scrollTop) - prior) < 2);
    for (const width of [1440,393]) {
      await page.setViewportSize({width,height:width > 900 ? 900 : 760});
      await body.evaluate(element => { element.scrollTop = 0; });
      await page.screenshot({path:path.join(output, `customer-${role}-${width}.png`)});
    }
    await page.keyboard.press('Escape');
    await page.getByLabel('客户来源').selectOption('all');
    const registered = page.locator('#customer-profiles-table tr').filter({hasText:account.display_name});
    assert.equal(await registered.getByText('编辑',{exact:true}).getAttribute('aria-disabled'),'true');
    await registered.getByRole('button',{name:'查看',exact:true}).click();
    await detail.getByRole('heading',{name:account.display_name}).waitFor();
    await page.setViewportSize({width:1440,height:960});
    const cdp = native ? null : await context.newCDPSession(page);
    const worker = native ? context.serviceWorkers()[0] || await context.waitForEvent('serviceworker') : null;
    const setZoom = factor => worker.evaluate(async factor => {
      const tab = (await chrome.tabs.query({})).find(t => t.url?.startsWith('http://benchshop.test/admin/'));
      await chrome.tabs.setZoom(tab.id,factor);
      return chrome.tabs.getZoom(tab.id);
    },factor);
    if (native) assert.equal(await setZoom(2),2);
    else await cdp.send('Emulation.setDeviceMetricsOverride',{width:720,height:480,deviceScaleFactor:2,mobile:false});
    await page.waitForFunction(() => innerWidth === 720 && devicePixelRatio === 2);
    const checkZoomLayout = async () => assert(await detail.locator('.business-detail-body').evaluate(el =>
      innerWidth === 720 && devicePixelRatio === 2 && el.scrollWidth <= el.clientWidth + 1));
    await checkZoomLayout();
    const inquiryLink = detail.locator('[data-customer-action="inquiry"]');
    await inquiryLink.focus();
    await page.keyboard.press('Enter');
    await detail.getByText(inquiry.message,{exact:true}).waitFor();
    await checkZoomLayout();
    assert(await detail.locator('[data-detail-close]').evaluate(el => el === document.activeElement));
    await page.keyboard.press('Shift+Tab');
    assert(await detail.locator('[data-detail-back]').evaluate(el => el === document.activeElement));
    await page.keyboard.press('Enter');
    assert(await inquiryLink.evaluate(el => el === document.activeElement));
    const receivedLink = detail.locator('[data-customer-action="received"]');
    await receivedLink.focus();
    await page.keyboard.press('Enter');
    await detail.getByRole('heading',{name:published.title}).waitFor();
    await checkZoomLayout();
    await page.screenshot({path:path.join(output, `customer-quote-${role}-200pct-${native?'native':'equivalent'}.png`)});
    if (native) {
      for (const width of [786,640,393]) {
        await page.setViewportSize({width,height:844});
        await page.waitForFunction(w => Math.abs(innerWidth-w/2)<=1,width);
        assert(await detail.locator('.business-detail-body').evaluate(el => el.scrollWidth<=el.clientWidth+1),
          `Native 200% drawer overflow at ${width}px`);
        if (width===393) {
          assert.equal(await detail.locator('.quote-detail-price-row [data-label="单价"]').first().evaluate(el =>
            getComputedStyle(el.parentElement).gridTemplateColumns.split(' ').length),1);
        }
        for (const action of ['[data-detail-back]','[data-detail-close]']) {
          await detail.locator(action).click({trial:true});
        }
      }
      await page.screenshot({path:path.join(output,`customer-quote-${role}-393-200pct-native.png`)});
      await page.setViewportSize({width:1440,height:960});
    }
    assert.match(await detail.locator('.business-quote-total').innerText(), /CNY 123,456,789\.50/);
    assert.doesNotMatch(await detail.innerText(), /隐藏/);
    assert.equal(await detail.getByText('供电附加费',{exact:true}).count(),0);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    assert(await receivedLink.evaluate(el => el === document.activeElement));
    await page.keyboard.press('Escape');
    await detail.waitFor({state:'detached'});
    assert(await registered.getByRole('button',{name:'查看',exact:true}).evaluate(el => el === document.activeElement));
    if (native) assert.equal(await setZoom(1),1);
    else await cdp.detach();
    await page.reload();
    const record = {...inquiry, stage:'waiting',status:'new',assigned_to:null,assignee_name:null,quoted_by:[],
      own_latest_quote_id:null,quote_links:[],first_quoted_at:null,latest_quoted_at:null,version:7};
    const changes = [];
    await page.route('**/staff/inquiries/inquiry-fixture*', route => {
      if (route.request().method() === 'PATCH') {
        const patch = route.request().postDataJSON();
        changes.push(patch);
        if (patch.version !== record.version) return route.fulfill({status:409,json:{error:{code:'INQUIRY_STATUS_CONFLICT'}}});
        Object.assign(record, patch, {stage:patch.status==='closed'?'ended':'working',version:patch.version+1});
        if (patch.status==='assigned') Object.assign(record, {assignee_name:'测试业务员',assigned_at:'2026-11-18 03:05:00'});
        if (patch.status==='closed') record.closed_at='2026-11-18 03:30:00';
      }
      return route.fulfill({json:record});
    });
    // Start from customer history after a reload, without fetching the inquiry list.
    await page.getByLabel('客户来源').selectOption('all');
    await registered.getByRole('button', {name:'查看',exact:true}).click();
    await inquiryLink.click();
    await detail.getByText('待接单',{exact:true}).waitFor();
    const take = detail.getByRole('button',{name:'接单',exact:true});
    assert(await take.isVisible());
    for (const width of [1440,393]) {
      await page.setViewportSize({width,height:860});
      assert(await detail.locator('footer').evaluate(el => el.scrollWidth<=el.clientWidth+1));
      await page.screenshot({path:path.join(output,'inquiry-take-'+role+'-'+width+'.png')});
    }
    Object.assign(record,{version:8,stage:'ended',status:'cancelled',closed_at:'2026-11-18 03:01:00'});
    await take.click();
    await detail.getByText('客户已取消',{exact:true}).waitFor();
    assert.equal(await take.count(),0);
    assert.deepEqual(changes,[{version:7,status:'assigned',assigned_to:'sales-fixture'}]);
    await detail.getByRole('button',{name:'返回上一级'}).click();
    Object.assign(record,{stage:'waiting',status:'new',closed_at:null});
    await inquiryLink.click();
    await take.click();
    await detail.getByText('跟进中',{exact:true}).waitFor();
    assert(await detail.getByRole('button',{name:'转报价',exact:true}).isVisible());
    await detail.locator('footer summary').click();
    await detail.getByRole('button',{name:'编辑处理信息',exact:true}).click();
    await detail.getByLabel('处理状态').selectOption('contacted');
    await detail.getByRole('button',{name:'保存',exact:true}).click();
    await detail.getByText('跟进中',{exact:true}).waitFor();
    await detail.locator('footer summary').click();
    await detail.getByRole('button',{name:'完成',exact:true}).click();
    await detail.getByText('业务员已完成',{exact:true}).waitFor();
    assert.equal(await detail.locator('[data-edit-inquiry], [data-quote-inquiry], [data-open-inquiry-quote], [data-inquiry-status]').count(),0);
    assert.deepEqual(changes.map(x=>[x.version,x.status]),[[7,'assigned'],[8,'assigned'],[9,'contacted'],[10,'closed']]);
    await detail.getByRole('button',{name:'返回上一级'}).click();
    assert(await inquiryLink.evaluate(el => el === document.activeElement));
    const other = {id:'other-quote',own:false,display_name:'另一位业务员',lifecycle_status:'sent'};
    record.quote_links = [{id:quote.id,own:true,lifecycle_status:'archived'},other];
    await page.route('**/staff/quotes/quote-fixture/history', route => route.fulfill({json:{
      quote,revisions:[{id:'revision-fixture',revision_number:1,event:'created'}],deliveries:[]
    }}));
    await page.route('**/staff/quotes/quote-fixture/history/revision-fixture', route => route.fulfill({json:{
      quote:{...published,revision:{revision_number:1}},can_apply:true
    }}));
    await inquiryLink.click();
    const historyButton = detail.getByRole('button',{name:'查看报价历史',exact:true});
    await historyButton.waitFor();
    assert.equal(await detail.locator('[data-inquiry-quote-history="other-quote"]').count(),role==='admin'?1:0);
    await historyButton.click();
    await page.locator('dialog.quote-history-dialog[open]').getByRole('button',{name:'预览',exact:true}).click();
    const preview = page.locator('dialog.quote-history-preview[open]');
    await preview.getByRole('heading',{name:/快照 R1/}).waitFor();
    assert.equal(await preview.locator('[data-apply-revision], [data-export-revision]').count(),0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await detail.getByRole('button',{name:'返回上一级'}).click();
    Object.assign(record,{stage:'delivered',status:'quoted',customer_owner_id:'other-staff',quote_links:[other]});
    await inquiryLink.click();
    await detail.getByText('已报价',{exact:true}).waitFor();
    assert.equal(await detail.locator('[data-view-quote="other-quote"]').count(),role==='admin'?1:0);
    assert.equal(await detail.locator('[data-quote-inquiry], [data-open-inquiry-quote]').count(),0);
    if (role==='admin') {
      await page.route('**/api/v1/quotes/other-quote', route => route.fulfill({json:{...quote,id:other.id,title:'同事的报价'}}));
      await detail.getByRole('button',{name:'查看关联报价',exact:true}).click();
      await detail.getByRole('heading',{name:'同事的报价',exact:true}).waitFor();
      await detail.getByRole('button',{name:'返回上一级'}).click();
    }
    await detail.getByRole('button',{name:'返回上一级'}).click();
    Object.assign(record,{stage:'working',status:'assigned',customer_owner_id:null,quote_links:[],version:13});
    const converted = {...quote,id:'converted-quote',source_inquiry_id:record.id,
      items:[{kind:'custom',name:'询价样品',quantity:1,price:25}],total_price:25,version:1};
    await page.route('**/staff/inquiries/inquiry-fixture/convert-to-quote', route => {
      assert.equal(route.request().postDataJSON().version,13);
      Object.assign(record,{version:14,own_latest_quote_id:converted.id,quote_links:[{id:converted.id,own:true}]});
      return route.fulfill({status:201,json:{quote:converted,inquiry:record}});
    });
    await inquiryLink.click();
    await detail.getByRole('button',{name:'转报价',exact:true}).click();
    await page.locator('dialog.quote-editor-dialog[open]').waitFor();
    await page.keyboard.press('Escape');
    const openOwn = detail.getByRole('button',{name:'打开我的报价',exact:true});
    await openOwn.waitFor();
    await page.route('**/api/v1/quotes/converted-quote', route => route.fulfill({json:converted}));
    await openOwn.click();
    await page.locator('dialog.quote-editor-dialog[open]').waitFor();
    await page.keyboard.press('Escape');
    Object.assign(record,{status:'closed',stage:'ended'});
    await openOwn.click();
    await page.locator('dialog.quote-history-dialog[open]').waitFor();
    assert.equal(await page.locator('dialog.quote-editor-dialog[open]').count(),0);
    await page.keyboard.press('Escape');
    await detail.getByRole('button',{name:'返回上一级'}).click();
    const transferred = {...converted,id:'transferred-quote',title:'交接后的另一份报价'};
    const ownLinks = [converted,transferred].map(item=>({id:item.id,own:true,lifecycle_status:'draft'}));
    Object.assign(record,{status:'quoted',stage:'working',own_quote_count:2,quote_links:ownLinks});
    await page.route('**/api/v1/quotes/transferred-quote', route=>route.fulfill({json:transferred}));
    await inquiryLink.click();
    await detail.getByText('跟进中',{exact:true}).waitFor();
    const chooseOwn = detail.getByRole('button',{name:/我的报价.*2/});
    assert(await chooseOwn.isVisible(), 'Multiple active quotes must offer a choice');
    Object.assign(record,{own_quote_count:1,own_latest_quote_id:transferred.id,quote_links:ownLinks.slice(1)});
    await chooseOwn.click();
    const currentEditor = page.locator('dialog.quote-editor-dialog[open]');
    await currentEditor.waitFor();
    assert.equal(await currentEditor.locator('[name=title]').inputValue(),transferred.title);
    await page.keyboard.press('Escape');
    await detail.getByRole('button',{name:'返回上一级'}).click();
    Object.assign(record,{own_quote_count:2,quote_links:ownLinks});
    await inquiryLink.click();
    await page.route('**/api/v1/quotes?*', route=>{
      const params = new URL(route.request().url()).searchParams;
      const exact = params.get('source_type') === 'inquiry' && params.get('source_document_id') === inquiry.id && !params.has('query');
      return route.fulfill({json:{items:exact?[converted,transferred]:[],total:exact?2:0}});
    });
    await chooseOwn.click();
    await page.locator('#quotes-table').getByText(transferred.title,{exact:true}).waitFor();
    assert.equal(await page.locator('#quote-query').inputValue(),'');
    assert.match(await page.locator('#quote-scope-summary').innerText(), /BTI-FIXTURE.*我的有效报价/);
    assert.equal(await page.locator('#quotes-table tr').count(),2);
    assert.equal(await currentEditor.count(),0);
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
    console.log(`PASS ${role}: quote grouping and versions, same-drawer navigation, focus, four lists and six widths.`);
  } finally { await (browser || context).close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

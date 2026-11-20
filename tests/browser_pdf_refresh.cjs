const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
 const browser = await chromium.launch({channel:'msedge',headless:true});
 try {
  for(const width of [1440,393,320]) {
   const page=await browser.newPage({viewport:{width,height:900}});
   await page.route('**/api/v1/**',r=>r.fulfill({json:{items:[],total:0}}));
   await page.goto('http://127.0.0.1:8081/');
   for(const lang of ['en','zh','en','zh']) {
    if(await page.locator('html').getAttribute('lang') !== (lang==='zh'?'zh-CN':lang)) await Promise.all([page.waitForEvent('load'), page.locator('#language-switcher button:visible').click()]);
    await page.waitForFunction(l=>document.documentElement.lang===(l==='zh'?'zh-CN':l),lang);
    await page.waitForFunction(l=>document.querySelector('#site-footer-phone')?.getAttribute('href')===(l==='en'?'https://wa.me/8617625542926':'tel:+8615951138695'),lang);
    const first=page.locator('#site-footer-phone');
    assert.equal(await first.getAttribute('href'),lang==='en'?'https://wa.me/8617625542926':'tel:+8615951138695');
    const extra=page.locator('#site-footer-phone-extra');
    assert.equal(await extra.isVisible(),lang==='en');
    if(lang==='en') {assert.equal(await extra.textContent(),'+86 13681747620');assert.equal(await extra.getAttribute('href'),'https://wa.me/8613681747620');}
    assert(await first.getAttribute('aria-label'));
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   }
   await page.locator('#site-footer-phone').scrollIntoViewIfNeeded();
   await page.screenshot({path:`tmp/footer-${width}.png`});
   await page.close();
  }
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>sessionStorage.setItem('boten_admin_token','fixture'));
  await page.route('**/api/v1/**',r=>{
   const path=new URL(r.request().url()).pathname;
   let data={items:[],total:0};
   if(path.endsWith('/auth/me')) data={id:'qa',role:'admin'};
   if(path.endsWith('/snapshot')) data={id:'device',colors:[{code:'red',name:'Red',image:{path:'tb/red.png'}},{code:'green',name:'Green',image:{path:'tb/green.png'}}],base_option_groups:[{type:'motor',name:'Motor',options:[{id:'motor',name:'22KW'}]}]};
   if(path.endsWith('/pricing/preview')) data={base_price:100,lines:[]};
   return r.fulfill({json:data});
  });
  await page.goto('http://127.0.0.1:8081/admin/#quotes');
  await page.waitForLoadState('networkidle');
  await page.evaluate(()=>openQuoteEditor({title:'Color review',currency:'CNY',items:[{kind:'product',source_id:'device',device_key:'d1',name:'Device',price:100,quantity:1,color_code:'red',image_path:'tb/red.png',device_specifications:[{key:'color',value:'Red'},{key:'motor',value:'22KW'}]}]}));
  await page.locator('[data-edit-device-basics]').click();
  const basics=page.locator('.quote-device-basics-dialog');
  await basics.locator('[name=color]').selectOption('green');
  await basics.locator('[name=motor]').selectOption('motor');
  await basics.getByRole('button',{name:'应用',exact:true}).click();
  await basics.waitFor({state:'detached'});
  const items=JSON.parse(await page.locator('[name=quote_items_state]').inputValue());
  assert.equal(items[0].color_code,'green');
  assert.equal(items[0].image_path,'tb/green.png');
  await page.evaluate(()=>{choosePdfOptions({quote:true});});
  await page.locator('.pdf-language-dialog input[value=illustrated]').check();
  assert((await page.locator('#pdf-language-description').textContent()).includes('当前目录图片'));
  await page.keyboard.press('Escape');
  assert.deepEqual(errors,[]);
  console.log('PASS color edit preserves stable code and actual snapshot image.path; illustrated hint');
  console.log('PASS footer zh/en round trips at 1440/393/320, links, accessibility labels and overflow');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});

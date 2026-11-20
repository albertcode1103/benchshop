const assert = require('node:assert/strict');
const {chromium} = require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try {
  const page=await browser.newPage();
  await page.addInitScript(()=>sessionStorage.setItem('boten_admin_token','fixture'));
  await page.route('**/api/v1/**',route=>route.fulfill({json:route.request().url().includes('/auth/me')?{id:'qa',role:'admin'}:{items:[],total:0}}));
  await page.goto('http://127.0.0.1:8081/admin/');
  await page.waitForLoadState('networkidle');
  for(const [width,height] of [[1440,900],[390,900],[390,350]]) {
   await page.setViewportSize({width,height});
   await page.evaluate(()=>{document.querySelector('#admin-content').setAttribute('tabindex','-1');document.querySelector('#admin-content').focus();state.catalogLanguage='zh';window.result='pending';choosePdfOptions().then(value=>window.result=value);});
   const dialog=page.locator('.pdf-language-dialog');
   const box=await dialog.boundingBox();assert(box.height<=height-32);assert(box.width<=400);assert(box.x>=16);
   const footer=await dialog.locator('footer').boundingBox();assert(footer.y+footer.height<=box.y+box.height+1);
   assert(await dialog.locator('input[value=zh]').isChecked());
   await page.keyboard.press('ArrowRight');assert(await dialog.locator('input[value=en]').isChecked());
   await dialog.locator('input[name=layout][value=illustrated]').check();
   await page.screenshot({path:`tmp/pdf-language-dialog-${width}x${height}.png`});
   await dialog.locator('[value=export]').click();
   await page.waitForFunction(()=>window.result?.language==='en' && window.result?.layout==='illustrated');
   assert.equal(await page.evaluate(()=>document.activeElement.id),'admin-content');
   await page.evaluate(()=>{window.result='pending';choosePdfOptions().then(value=>window.result=value);});
   await page.keyboard.press('Escape');await page.waitForFunction(()=>window.result===null);
  }
  console.log('Compact PDF language dialog: desktop/mobile, radio keyboard, export, Escape and focus return passed');
 } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const origin = process.env.BOTEN_E2E_SITE_ORIGIN;
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const fixture = JSON.parse(fs.readFileSync(process.env.BOTEN_E2E_FIXTURE));
const output = process.env.BOTEN_E2E_OUTPUT;
const results = [];

async function run(page, width, source) {
  const src = fixture.sources[width];
  const nav = async view => {
    if (width < 500) await page.locator('#menu-button').click();
    await page.locator('[data-view=' + view + ']').click();
  };
  await page.goto(origin + '/admin/');
  await page.locator('#login-identifier').fill(fixture.users.a.email);
  await page.locator('#login-password').fill(fixture.password);
  await page.locator('#login-form button[type=submit]').click();
  await page.locator('#admin-app').waitFor();
  if (source === 'share') {
    await nav('shares');
    await page.locator('[data-lookup-share="' + src.code + '"].share-code-button').click();
    await page.locator('[data-share-quote]').click();
  } else {
    await nav('inquiries');
    await page.locator('#inquiries-table tr').filter({hasText:src.number}).getByRole('button',{name:'查看',exact:true}).click();
    const drawer = page.locator('dialog[open] [data-detail-kind=inquiry]');
    await drawer.getByRole('button',{name:'接单',exact:true}).click();
    await drawer.getByRole('button',{name:'转报价',exact:true}).click();
  }
  const editor = page.locator('.quote-editor-dialog[open]');
  const rows = async () => JSON.parse(await editor.locator('[name=quote_items_state]').inputValue());
  const total = async () => Number((await editor.locator('.quote-total').innerText()).replace(/[^0-9.]/g,''));
  await editor.locator('[name=title]').fill('Removal ' + source + width);
  const tool = (await rows()).findIndex(x=>x.kind==='tool');
  await editor.locator('[data-q=price][data-i="'+tool+'"]').fill('20');
  await editor.locator('[data-q=price][data-i="'+tool+'"]').blur();
  const edit = editor.locator('[data-edit-device-basics]').first();
  await edit.click();
  const before = await rows();
  const first = before.find(x=>x.kind==='product');
  const keep = before.filter(x=>x!==first && x.parent_device_key!==first.device_key);
  const sum = items=>items.reduce((n,i)=>n+i.quantity*i.price,0);
  console.log(width,source,before.map(i=>[i.kind,i.device_sequence,i.price,i.quantity]),await total());
  assert.equal(before.length,7);
  assert.equal(keep.length,4);
  assert.equal(await total(),sum(before));
  const modal = page.locator('.quote-device-basics-dialog[open]');
  const remove = modal.locator('[data-remove-basics]');
  const confirm = page.locator('.confirm-dialog[open]');
  await remove.click();
  await confirm.getByRole('button',{name:'取消'}).click();
  assert.deepEqual(await rows(),before);
  assert.equal(await total(),sum(before));
  await remove.click();
  await confirm.locator('button[value=confirm]').click();
  await modal.waitFor({state:'detached'});
  const identity = items=>items.map(x=>[x.line_id,x.kind,x.source_id,x.device_key||'',x.parent_device_key||'',x.quantity,x.price,x.device_specifications]);
  const check = async () => {
    const after = await rows();
    assert.deepEqual(identity(after),identity(keep));
    for(const line of after.filter(x=>x.kind!=='tool')) {
      assert.equal(line.device_sequence,1);
      assert.match(line.device_label,/^(设备|Device) 1\b/);
    }
    assert.equal(await total(),sum(keep));
  };
  await check();
  const response = page.waitForResponse(r=>r.url().endsWith('/quotes') && r.request().method()==='POST');
  await editor.locator('button[value=save]').click();
  const saved = await (await response).json();
  assert.equal(saved.total_price,sum(keep));
  assert.equal(saved.source_type,source);
  await editor.waitFor({state:'detached'});
  await page.goto(origin+'/admin/#quotes');
  await page.reload();
  await page.locator('[data-edit-quote="'+saved.id+'"]').click();
  await editor.locator('[data-edit-device-basics]').waitFor();
  await check();
  results.push({width,source,id:saved.id,before:sum(before),after:sum(keep),remaining:keep.length});
}

(async()=>{
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    for(const width of [1440,393]) for(const source of ['share','inquiry']) {
      const page = await browser.newPage({viewport:{width,height:width===393?852:960},serviceWorkers:'block'});
      await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
      page.setDefaultTimeout(8000);
      page.on('pageerror',e=>console.error(e.message));
      try { await run(page,width,source); }
      catch(e) { await page.screenshot({path:path.join(output,'failure.png')}); throw e; }
      finally { await page.close(); }
    }
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(results,null,2));
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

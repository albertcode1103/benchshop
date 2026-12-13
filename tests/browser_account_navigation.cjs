// Account layout regression. Static files + in-memory API fixtures only.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../apps/web');
const out = path.resolve(__dirname, '../tmp/account-navigation');
fs.mkdirSync(out, { recursive: true });
const panels = ['profile', 'account-contact', 'account-security', 'my-shares', 'my-inquiries', 'my-quotes'];
const sizes = [[1440,900], [1091,637], [1024,768], [900,700], [768,600], [640,720], [430,932], [390,844], [360,740], [320,568], [844,390], [390,350]];
const user = { id:'qa', role:'customer', display_name:'Account Layout Test', email:'long-account-contact@example.invalid', phone:'13800000000', phone_country:'CN', version:1 };
const timestamp = '2026-09-12T02:30:00Z';
const shares = [{ id:'share-1', code:'123456', title:'Long configuration / 长分享标题 '.repeat(4), status:'active', active:true, view_count:2, last_viewed_at:timestamp, item_count:12, created_at:timestamp, expires_at:new Date(Date.now() + 86_400_000).toISOString(), customer_version:1 }];
const inquiries = [{ id:'inquiry-1', inquiry_number:'RFQ-BOTEN20260912-1234567890', status:'new', source_type:'current_device', product_models:['BOTEN CR1016'], created_at:timestamp, item_count:12, version:1 }];
const quotes = [{ id:'quote-1', quote_number:'BTQ-000001', title:'Long quotation / 长报价标题 '.repeat(4), unread:true, total_price:12345.67, currency:'CNY', delivery:{delivered_at:timestamp}, sender:{display_name:'Synthetic sales', email:'sales@example.invalid', phone:'+12025550132'}, read_version:'sent-revision-1' }];
(async () => {
  const browser = await chromium.launch({ channel:'msedge', headless:true });
  let checks = 0;
  try {
    for (const lang of ['zh', 'en']) {
      const context = await browser.newContext({ hasTouch:true, reducedMotion:'reduce' });
      const errors = [], writes = [], reads = [];
      let responseMode = 'normal';
      let pdfFailure = false;
      let initialProfileWait;
      await context.addInitScript(language => {
        sessionStorage.setItem('boten_user_token','layout-test');
        if (!localStorage.getItem('boten-language')) localStorage.setItem('boten-language',language);
      }, lang);
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.pathname.startsWith('/api/')) {
          const request = route.request();
          if (request.method() !== 'GET') {
            writes.push({url:url.pathname, method:request.method(), body:request.postDataJSON()});
            if (url.pathname.endsWith('/profile/details')) return route.fulfill({json:{...user,...request.postDataJSON(),version:2}});
            if (url.pathname.endsWith('/quote-1/read')) return route.fulfill({status:503,json:{detail:'Read acknowledgement unavailable'}});
            throw new Error('Unexpected mutation: '+url.pathname);
          }
          reads.push(url);
          if (url.pathname === '/api/v1/customer/me/shares/share-1') return route.fulfill({json:{...shares[0],items:[]}});
          if (url.pathname.endsWith('/auth/profile')) { await initialProfileWait; return route.fulfill({json:user}); }
          if (url.pathname.endsWith('/auth/countries')) return route.fulfill({json:{items:[{code:'CN',name:lang==='en'?'China':'中国',calling_code:'+86'}]}});
          if (url.pathname.endsWith('/quote-unread')) return route.fulfill({json:{unread_count:7}});
          if (url.pathname.endsWith('/inquiries/inquiry-1')) return route.fulfill({json:{...inquiries[0],status:'quoted',assignee_name:'Synthetic sales',assigned_at:timestamp,quoted_at:timestamp,converted_quote_id:'internal-draft',items:[]}});
          if (url.pathname.endsWith('/quotes/quote-1')) return route.fulfill({json:{...quotes[0],items:[]}});
          if (url.pathname.endsWith('/quotes/quote-1/pdf')) {
            if (pdfFailure) return route.fulfill({status:503,json:{detail:'PDF pending'}});
            return route.fulfill({contentType:'application/pdf',headers:{'Content-Disposition':'attachment; filename="customer-quote.pdf"','X-Quote-Read-Version':'sent-revision-1'},body:'%PDF-1.7'});
          }
          const kind = url.pathname.split('/').pop();
          if (['shares','inquiries','quotes'].includes(kind)) {
            if (responseMode === 'error') return route.fulfill({status:503,json:{detail:'Service unavailable. '.repeat(12)}});
            if (responseMode === 'paged' && kind === 'inquiries') {
              const page = Number(url.searchParams.get('page'));
              const items = Array.from({length:page === 1 ? 10 : 1}, (_, index) => ({...inquiries[0],id:`row-${page}-${index}`}));
              return route.fulfill({json:{items,total:11,page,page_size:10}});
            }
            const items = responseMode === 'empty' || url.searchParams.has('query') && url.searchParams.get('query') ? [] : ({shares,inquiries,quotes})[kind];
            return route.fulfill({json:{items,total:items.length,page:1,unread_count:items.length ? 3:0}});
          }
          throw new Error('Unexpected API: '+url.pathname);
        }
        let rel = decodeURIComponent(url.pathname).replace(/^\//,'');
        if (rel.endsWith('/')) rel += 'index.html';
        const file = path.resolve(root,rel);
        if (!file.startsWith(root+path.sep) || !fs.existsSync(file)) return route.fulfill({status:404,body:''});
        const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.ttf':'font/ttf','.png':'image/png','.svg':'image/svg+xml'};
        return route.fulfill({contentType:mime[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)});
      });
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      await page.goto('http://account-audit.local/account/#my-quotes');
      await page.waitForFunction(() => document.querySelector('#profile-quote-unread').textContent === '3');
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await page.locator('[aria-current="page"]').getAttribute('data-account-panel'),'my-quotes');
      for (const [width,height] of sizes) {
        await page.setViewportSize({width,height});
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        await page.evaluate(() => window.scrollTo({top:0,behavior:'instant'}));
        const label = `${lang} ${width}x${height}`;
        if (width <= 900) {
          const nav = await page.locator('.profile-navigation').evaluate(e => {
            const r = e.getBoundingClientRect();
            return {width:e.clientWidth,scroll:e.scrollWidth,buttons:[...e.querySelectorAll('button')].map(b=>{const x=b.getBoundingClientRect();return {left:x.left,right:x.right,width:x.width,height:x.height,top:x.top};}),left:r.left,right:r.right};
          });
          assert(nav.scroll <= nav.width+1, label+' navigation scrolls sideways');
          assert.equal(nav.buttons.length,6);
          for (const b of nav.buttons) assert(b.width>40&&b.height>=44&&b.left>=nav.left-1&&b.right<=nav.right+1,label+' inaccessible navigation '+JSON.stringify(nav));
          assert.equal(new Set(nav.buttons.map(b=>b.top)).size,2,label+' navigation is not two rows');
          assert(await page.locator('.profile-identity').isVisible(),label+' identity hidden');
        }
        assert(await page.locator('#profile-back-home').isVisible());
        assert.equal(await page.locator('#profile-back-home').getAttribute('aria-label'),lang==='en'?'Home':'主页');
        assert.equal(await page.locator('#profile-back-home').getAttribute('href'),'../');
        assert.equal(await page.locator('#profile-language-switcher button:visible').count(),width<900?1:2);
        assert.equal(await page.locator('.profile-home-icon').isVisible(),width<900);
        if(width<900) for(const selector of ['#profile-back-home','#profile-language-switcher button.active']) {
          assert(await page.locator(selector).evaluate(e=>{const r=e.getBoundingClientRect();return r.width===44&&r.height===44&&getComputedStyle(e).borderRadius==='50%';}),label+' circular header control');
        }
        assert(await page.locator('#profile-sign-out').isVisible());
        for (const panel of panels) {
          await page.locator(`[data-account-panel="${panel}"]`).click();
          assert.equal(new URL(page.url()).hash,'#'+panel);
          assert.equal(await page.locator('[data-account-content]:visible').count(),1);
          assert.equal(await page.locator('[aria-current="page"]').getAttribute('data-account-panel'),panel);
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label+' '+panel+' page overflow');
          assert(await page.locator('[data-account-content]:visible').evaluate(e=>e.scrollWidth<=e.clientWidth+1),label+' '+panel+' panel overflow');
          if ([320,430,1440].includes(width) && ['profile','my-quotes'].includes(panel)) {
            await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
            await page.screenshot({path:path.join(out,`${lang}-${width}-${panel}.png`),fullPage:true});
          }
          checks++;
        }
        await page.locator('[data-account-panel="my-shares"]').click();
        const shareCard = page.locator('#profile-shares-list .profile-business-card');
        await shareCard.waitFor();
        const layout = await shareCard.evaluate(card => {
          const heading = card.querySelector('.profile-share-heading').getBoundingClientRect();
          const actions = card.querySelector('.profile-business-card-actions');
          const bounds = actions.getBoundingClientRect();
          return {
            aligned: Math.abs((heading.top + heading.bottom) - (bounds.top + bounds.bottom)) <= 2,
            separated: heading.right < bounds.left || heading.bottom <= bounds.top,
            sizes: [...actions.querySelectorAll(':scope > button, :scope > details > summary')]
              .map(button => button.getBoundingClientRect().height),
            fits: card.scrollWidth <= card.clientWidth + 1
          };
        });
        if (width >= 640) assert(layout.aligned, label+' share heading and actions are on different rows');
        assert(layout.separated && layout.fits, label+' share heading and actions overlap or overflow');
        assert.equal(layout.sizes.length, 3);
        assert(layout.sizes.every(height => height >= 44), label+' share action target too short');
        if ([1091,390,320].includes(width) && height !== 350) {
          await shareCard.screenshot({path:path.join(out,`${lang}-${width}-my-share-card.png`)});
        }
        await page.locator('#profile-shares-list .profile-record-more summary').click();
        assert(await page.locator('#profile-shares-list .profile-record-more > div').evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;}),label+' more menu overflows');
        await page.keyboard.press('Escape');
        assert(await page.locator('#profile-shares-list .profile-record-more summary').evaluate(e=>e===document.activeElement));
      }
      await page.setViewportSize({width:320,height:568});
      // Native keyboard activation and form draft preservation across panels.
      await page.locator('[data-account-panel="profile"]').focus();
      await page.keyboard.press('Enter');
      await page.locator('#profile-display-name').fill('Draft name');
      await page.locator('[data-account-panel="account-security"]').focus();
      await page.keyboard.press('Space');
      await page.locator('[data-account-panel="profile"]').click();
      assert.equal(await page.locator('#profile-display-name').inputValue(),'Draft name');
      await page.locator('#profile-details-submit').click();
      await page.waitForFunction(()=>document.querySelector('#profile-details-status').classList.contains('is-success'));
      assert.equal(writes.length,1);
      assert.deepEqual(writes[0],{url:'/api/v1/auth/profile/details',method:'PATCH',body:{display_name:'Draft name',gender:'',birth_date:null,version:1}});

      // Back navigation, independent password controls, and list summary without detail fan-out.
      await page.locator('[data-account-panel="account-security"]').click();
      for (const id of ['current-password', 'new-password', 'confirm-password']) {
        const field = page.locator(`#profile-${id}`);
        const toggle = page.locator(`[aria-controls="profile-${id}"]`);
        await toggle.click();
        assert.equal(await field.getAttribute('type'),'text');
        assert.equal(await toggle.getAttribute('aria-pressed'),'true');
        await toggle.click();
        assert.equal(await field.getAttribute('type'),'password');
      }
      await page.goBack();
      assert.equal(new URL(page.url()).hash,'#profile');
      await page.waitForFunction(() => document.activeElement.id === 'profile-details-title');
      await page.locator('[data-account-panel="my-inquiries"]').click();
      assert.match(await page.locator('#profile-inquiries-list').textContent(), /BOTEN CR1016/);
      assert(!reads.some(url => url.pathname.endsWith('/inquiries/inquiry-1')));
      assert(reads.filter(url => url.pathname.endsWith('/customer/me/inquiries')).every(url => url.searchParams.get('page_size') === '10'));
      await page.locator('[data-open-inquiry]').click();
      await page.locator('#profile-business-dialog').waitFor({state:'visible'});
      assert.match(await page.locator('#profile-business-dialog-body').innerText(), /Synthetic sales/);
      assert.doesNotMatch(await page.locator('#profile-business-dialog-body').innerHTML(), /internal-draft/);
      await page.locator('#profile-business-dialog-close').click();

      responseMode = 'paged';
      const listRequestCount = reads.length;
      await page.evaluate(() => loadProfileInquiries(1));
      assert.equal(reads.length - listRequestCount, 1, '10 device inquiries must require one list request');
      assert.equal(await page.locator('#profile-inquiries-list .profile-business-card').count(),10);
      assert.match(await page.locator('#profile-inquiries-page').innerText(), lang==='en' ? /Page 1 of 2.*11/ : /第 1\/2 页，共 11 条/);
      await page.locator('#profile-inquiries-next').click();
      await page.waitForFunction(() => document.querySelector('#profile-inquiries-next').disabled);
      assert.equal(await page.locator('#profile-inquiries-list .profile-business-card').count(),1);
      responseMode = 'normal';
      await page.evaluate(() => loadProfileInquiries(1));

      await page.locator('[data-account-panel="my-shares"]').click();
      assert.match(await page.locator('#profile-shares-list').innerText(), lang==='en' ? /Expiring soon.*Last viewed/s : /即将到期.*最近查看/s);
      await page.locator('#profile-shares-filters input[name=query]').fill('no match');
      await page.locator('#profile-shares-filters button[type=submit]').click();
      await page.locator('[data-clear-profile-filter="shares"]').click();
      await page.locator('[data-open-share]').waitFor({state:'visible'});
      await page.locator('[data-account-panel="my-quotes"]').click();
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForFunction(() => document.querySelector('#profile-quote-unread').textContent === '7');
      assert.match(await page.locator('[data-open-quote]').getAttribute('aria-label'),/BTQ-000001/);
      await page.locator('[data-open-quote]').click();
      await page.locator('#profile-business-dialog').waitFor({state:'visible'});
      assert.match(await page.locator('#profile-business-dialog-body').innerText(),/sales@example\.invalid/);
      pdfFailure = true;
      const downloadAction = page.locator('#profile-business-dialog [data-download-quote]');
      await downloadAction.click();
      await page.waitForFunction(() => document.querySelector('#profile-business-dialog-status').textContent === 'PDF pending');
      assert.equal(reads.filter(url => url.pathname.endsWith('/quote-1/pdf')).length,1);
      pdfFailure = false;
      const [download] = await Promise.all([page.waitForEvent('download'), downloadAction.click()]);
      assert.equal(download.suggestedFilename(),'customer-quote.pdf');
      await page.waitForFunction(() => !document.querySelector('#profile-business-dialog [data-download-quote]').disabled);
      assert(writes.slice(1).every(write => write.body.version === 'sent-revision-1'));
      assert.equal(await page.locator('#profile-business-dialog-status').textContent(),'');
      await page.locator('#profile-business-dialog-close').click();
      // Long error/empty states still allow navigation and retry/filter controls.
      for (const mode of ['empty','error']) {
        responseMode = mode;
        const count = reads.length;
        await page.evaluate(()=>Promise.all([loadProfileShares(),loadProfileInquiries(),loadProfileQuotes()]));
        if (mode === 'error') assert.equal(reads.length - count,6, 'each failed list GET is retried once');
        for (const panel of panels.slice(3)) {
          await page.locator(`[data-account-panel="${panel}"]`).click();
          const kind = panel.slice(3);
          assert.equal(await page.locator(`#profile-${kind}-retry`).isVisible(), mode === 'error');
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),lang+' '+mode+' overflow');
        }
      }
      responseMode = 'normal';
      await page.locator('#profile-quotes-retry').click();
      await page.locator('[data-open-quote]').waitFor({state:'visible'});
      assert.equal(await page.locator('#profile-quotes-retry').isVisible(), false);

      let finishProfile;
      initialProfileWait = new Promise(resolve => { finishProfile = resolve; });
      await page.goto('http://account-audit.local/account/#profile');
      await page.locator('[data-account-panel="my-quotes"]').click();
      assert.equal(new URL(page.url()).hash,'#my-quotes');
      finishProfile();
      await page.locator('[data-open-quote]').waitFor({state:'visible'});
      assert.equal(new URL(page.url()).hash,'#my-quotes');
      assert.deepEqual(errors,[]);
      // Both mobile widths and keyboard activation toggle language, retaining the route.
      for (const width of [430,768]) {
        await page.setViewportSize({width,height:932});
        await page.locator('#profile-language-switcher button.active').focus();
        const next=width===430?(lang==='en'?'zh':'en'):lang;
        await Promise.all([page.waitForNavigation({waitUntil:'load'}),page.keyboard.press('Enter')]);
        await page.waitForFunction(l=>document.documentElement.lang===(l==='en'?'en':'zh-CN'),next);
        assert.equal(new URL(page.url()).hash,'#my-quotes');
        assert.equal(await page.evaluate(()=>localStorage.getItem('boten-language')),next);
      }
      await context.close();
    }
    console.log(`PASS account navigation: ${checks} panel/viewport checks, two languages, ${sizes.length} sizes, keyboard, draft/save payload, menus, empty/error states; fixtures only.`);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exit(1);});

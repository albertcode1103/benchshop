const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 393, height: 740 } });
    const errors = [];
    const origin = process.env.BENCHSHOP_TEST_ORIGIN || "http://127.0.0.1:8081";
    const item = { id: "quote-1", quote_number: "BTQ-20261115-0001", title: "Fixture quotation",
      currency: "CNY", total_price: 25, unread: true,
      items: [{ kind: "custom", name: "Packing", quantity: 2, price: 12.5 }],
      delivery: { delivered_at: "2026-11-15T00:00:00Z" }, read_version: "rev-1" };
    const exportedQuote = { ...item, id: "exported-fixture", title: "机修工位报价", lifecycle_status: "draft",
      exported_at: "2026-11-18T01:00:00Z", customer_name: "余经理", customer_phone: "+86 13800001234",
      customer_email: "longcontact.purchasing@example.invalid", customer_address: "Address excluded from summaries",
      order_overview: { counts: { device: 2, kit: 3, tool: 4, accessory: 1, custom: 2 }, models: ["BOTEN CR1016"] } };
    const bilingualLine = { kind: "tool", line_id: "localized-tool", source_id: "tool-1",
      name: "扭力扳手", quantity: 2, price: 50, category_name: "手工具" };
    let read = false, savedQuote, releaseCatalog;
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      sessionStorage.setItem("boten_user_token", "customer-fixture");
      sessionStorage.setItem("boten_admin_token", "sales-fixture");
      localStorage.setItem("boten-language", "en");
    });
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      let payload = { items: [], total: 0 };
      if (path.endsWith("/auth/me")) payload = req.headers().authorization.includes("sales-fixture")
        ? { id: "sales", role: "sales" } : { id: "customer", role: "customer", display_name: "Customer" };
      else if (path.endsWith("/quote-unread")) payload = { unread_count: read ? 0 : 1 };
      else if (path.endsWith("/customer/me/quotes")) payload = { items: [{ ...item, unread: !read }], total: 1, page: 1 };
      else if (path.endsWith("/quotes/quote-1/read")) { assert.equal(req.postDataJSON().version, "rev-1"); read = true; payload = { marked: true }; }
      else if (path.endsWith("/quotes/quote-1")) payload = item;
      else if (path.endsWith("/history/revision-fixture")) {
        const longText = "UnbrokenProductAndCategoryName".repeat(5);
        payload = {quote:{...item,revision:{revision_number:1},items:[{kind:"option",device_label:longText,name:longText,code:"BTK-1234",quantity:2,price:12345678.99}]}};
      }
      else if (path.endsWith("/quotes") && req.method() === "POST") {
        savedQuote = req.postDataJSON();
        payload = { id: "quote-saved", version: 1 };
      }
      else if (path.endsWith("/quotes/quote-saved")) payload = { ...savedQuote, id: "quote-saved", version: 1 };
      else if (path.endsWith("/quotes/display-fixture")) {
        assert.equal(new URL(req.url()).searchParams.get("display_language"), "en");
        payload = { id: "display-fixture", version: 3, language: "en",
          items: [{ ...bilingualLine, name: "Torque wrench", category_name: "Hand tools" }] };
      }
      else if (path.endsWith("/quotes") && savedQuote) payload = { items: [{...savedQuote, id: "quote-saved", version: 1}], total: 1, page: 1 };
      else if (path.endsWith("/quotes")) {
        const status = new URL(req.url()).searchParams.get("status");
        const rows = status === "unexported" || status === "sent" ? [] : [exportedQuote];
        payload = { items: rows, total: rows.length, page: 1 };
      }
      else if (path.endsWith("/staff/reference-prices")) {
        if (releaseCatalog) await releaseCatalog;
        payload = { options: [], products: [] };
      }
      await route.fulfill({ json: payload });
    });
    await page.goto(origin);
    await page.locator("#account-quote-count").waitFor();
    await page.locator("#account-toggle").click();
    const drawer = page.locator("#account-quotes");
    await drawer.getByRole("button", { name: "View quotation" }).waitFor();
    assert.equal(read, false);
    assert.equal(Math.round((await drawer.boundingBox()).width), 393);
    await drawer.getByRole("button", { name: "View quotation" }).click();
    await drawer.getByText("Packing × 2").waitFor();
    await page.locator("#account-quote-count").waitFor({ state: "hidden" });
    assert.equal(read, true);
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement.id === "account-toggle");
    await page.goto(origin + "/admin/?quoteDue=due#quotes");
    await page.locator('#admin-app:not([hidden])').waitFor();
    await page.waitForURL(url => !url.searchParams.has("quoteDue"));
    assert.equal(await page.getByLabel("到期提醒").count(), 0);
    const statusSelect = page.locator("#quote-status-filter");
    await statusSelect.selectOption({ label: "已导出" });
    await page.waitForURL(url => url.searchParams.get("quoteStatus") === "exported");
    await page.reload();
    await page.getByRole("button", { name: "机修工位报价" }).waitFor();
    assert.equal(await statusSelect.inputValue(), "exported");
    const row = page.locator("#quotes-table tr").first();
    assert.deepEqual(await row.locator("[data-label]").evaluateAll(cells => cells.map(cell => cell.dataset.label)),
      ["经办人", "客户", "订单概览", "币种与金额", "状态"]);
    assert.deepEqual(await row.locator('[data-label="客户"] .business-customer-lines > span').allTextContents(),
      ["余经理", "+86 13800001234", "longcontact.purchasing@example.invalid"]);
    assert.match((await row.locator('[data-label="订单概览"]').innerText()).replace(/\s+/g, " "),
      /BOTEN CR1016 2 台设备 · 3 件独立套件 · 4 件工具 · 1 件附件 · 2 项自定义/);
    assert(!((await row.innerText()).includes(exportedQuote.customer_address)));
    for (const width of [393, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      assert(await row.locator('[data-label="订单概览"]').isVisible());
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (process.env.BOTEN_E2E_OUTPUT) {
        fs.mkdirSync(process.env.BOTEN_E2E_OUTPUT, { recursive: true });
        await page.screenshot({ path: path.join(process.env.BOTEN_E2E_OUTPUT, `list-${width}.png`) });
      }
    }
    await statusSelect.selectOption({ label: "草稿" });
    await page.getByText("暂无报价单", { exact: true }).waitFor();
    await page.getByRole("button", { name: "重置", exact: true }).click();
    await row.getByText("已导出", { exact: true }).waitFor();
    await page.evaluate(() => Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true }));
    await page.evaluate(quote => openQuoteEditor({ title: quote.title, items: [],
      customerName: quote.customer_name, customerPhone: quote.customer_phone,
      customerEmail: quote.customer_email, customerAddress: quote.customer_address }), exportedQuote);
    const editor = page.locator(".quote-editor-dialog");
    for (const width of [1440, 393, 320]) {
      await page.setViewportSize({ width, height: 850 });
      const layout = await editor.locator(".quote-editor-meta").evaluate(meta => {
        const title = meta.querySelector(".quote-title-field").getBoundingClientRect();
        const currency = meta.querySelector(".quote-currency-row").getBoundingClientRect();
        const customer = meta.querySelector(".quote-customer-summary").getBoundingClientRect();
        return { beside: customer.left > title.right, titleFirst: title.bottom <= currency.top, below: customer.top > currency.bottom,
          fits: meta.scrollWidth <= meta.clientWidth + 1 };
      });
      assert(layout.fits && layout.titleFirst);
      assert(width > 760 ? layout.beside : layout.below);
      assert.deepEqual(await editor.locator(".quote-customer-summary-value .business-customer-lines > span").allTextContents(),
        ["余经理", "+86 13800001234", "longcontact.purchasing@example.invalid"]);
      assert(!((await editor.innerText()).includes(exportedQuote.customer_address)));
      if (process.env.BOTEN_E2E_OUTPUT) {
        await page.screenshot({ path: path.join(process.env.BOTEN_E2E_OUTPUT, `editor-${width}.png`) });
      }
    }
    await editor.locator('[data-quote-custom]').click();
    assert.equal(await editor.getByRole("spinbutton", { name: "单价" }).inputValue(), "0");
    assert.equal(await editor.locator(".quote-pending-label").count(), 0);
    assert.equal(await editor.locator(".quote-total").innerText(), "CNY 0.00");
    const customPrice = editor.getByRole("spinbutton", { name: "单价" });
    await customPrice.fill("");
    assert(await editor.locator(".quote-pending-label").isVisible());
    await customPrice.fill("0");
    assert(!(await editor.locator(".quote-pending-label").isVisible()));
    await editor.getByRole("textbox", { name: "自定义项目名称" }).fill("运费");
    for (const viewport of [{ width: 1440, height: 900 }, { width: 320, height: 740 }, { width: 740, height: 390 }]) {
      await page.setViewportSize(viewport);
      const listBefore = await editor.locator(".quote-edit-list").boundingBox();
      await editor.getByRole("button", { name: "全屏填写", exact: true }).click();
      assert(!await editor.getByLabel("报价单名称").isVisible());
      assert(!await editor.locator(".quote-editor-meta").isVisible());
      const settings = editor.locator("header [data-quote-setting]");
      assert.equal(await settings.filter({ visible: true }).count(), 5);
      assert(await settings.evaluateAll(buttons => buttons.every(button => {
        const rect = button.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth;
      })));
      if (process.env.BOTEN_E2E_OUTPUT) await page.screenshot({ path: path.join(process.env.BOTEN_E2E_OUTPUT, `fullscreen-${viewport.width}.png`) });
      assert(await editor.locator("[data-add-quote-products]").isVisible());
      assert(await editor.getByRole("button", { name: "保存报价" }).isVisible());
      assert.equal(await editor.getByRole("textbox", { name: "自定义项目名称" }).inputValue(), "运费");
      assert.equal(Math.round((await editor.boundingBox()).width), viewport.width);
      if (viewport.width === 1440) assert((await editor.locator(".quote-edit-list").boundingBox()).height > listBefore.height + 30);
      assert(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await page.keyboard.press("Escape");
      assert(await editor.getByLabel("报价单名称").isVisible());
    }
    const setting = page.locator(".quote-setting-dialog[open]");
    const clickSetting = action => editor.locator(`[data-quote-setting="${action}"]`).click();
    await editor.locator(".quote-fullscreen").click();
    await clickSetting("title");
    await setting.locator('[name="title"]').fill("不会应用");
    await page.keyboard.press("Escape");
    assert(await editor.evaluate(element => element.classList.contains("is-fullscreen")));
    assert.equal(await editor.locator('[name="title"]').inputValue(), exportedQuote.title);
    await clickSetting("customer");
    const picker = page.locator(".quote-customer-picker[open]");
    await picker.waitFor();
    await picker.locator('[name="manual_name"]').fill("郭经理");
    await picker.getByRole("button", { name: "应用", exact: true }).click();
    await picker.waitFor({ state: "hidden" });
    assert.equal(await editor.locator('[name="customer_name"]').inputValue(), "郭经理");
    await editor.getByRole("spinbutton", { name: "单价" }).fill("12.5");
    await clickSetting("language");
    await setting.getByRole("radio", { name: "English" }).check();
    await setting.locator('[value="apply"]').click();
    await editor.getByRole("heading", { name: "Create quotation" }).waitFor();
    assert.equal(await editor.getByRole("spinbutton", { name: "Unit price" }).inputValue(), "12.5");
    assert.equal(await editor.getByRole("textbox", { name: "Custom item name" }).inputValue(), "运费");
    await clickSetting("currency");
    await setting.getByRole("radio", { name: /USD/ }).check();
    if (process.env.BOTEN_E2E_OUTPUT) await page.screenshot({ path: path.join(process.env.BOTEN_E2E_OUTPUT, "currency-dialog.png") });
    await setting.locator('[value="apply"]').click();
    await page.waitForFunction(() => document.querySelector(".quote-editor-dialog [data-q=price]").value === "");
    await clickSetting("auto");
    assert.match(await setting.innerText(), /USD/);
    await setting.locator('footer [value="cancel"]').click();
    await clickSetting("auto");
    await setting.locator('[value="apply"]').click();
    await editor.getByText(/Filled .* lines/).waitFor();
    await clickSetting("language");
    await setting.getByRole("radio", { name: "中文" }).check();
    await setting.locator('[value="apply"]').click();
    await editor.getByRole("button", { name: "退出全屏", exact: true }).waitFor();
    await editor.locator(".quote-fullscreen").click();
    assert.equal(await editor.getByRole("spinbutton", { name: "单价" }).inputValue(), "");
    await page.evaluate(() => { window.pdfOptions = null; choosePdfOptions({ quote: true }).then(value => { window.pdfOptions = value; }); });
    await page.locator('.pdf-language-dialog input[value="unpriced"]').check();
    await page.locator('.pdf-language-dialog button[value="export"]').click();
    await page.waitForFunction(() => window.pdfOptions?.priceMode === "unpriced");
    await editor.getByRole("spinbutton", { name: "单价" }).fill("0");
    await editor.getByLabel("报价单名称").fill("");
    await editor.getByRole("button", { name: "全屏填写", exact: true }).click();
    await editor.getByRole("button", { name: "保存报价" }).click();
    await setting.locator('[name="title"]').waitFor();
    assert.equal(savedQuote, undefined);
    await setting.locator('[name="title"]').fill("测试报价");
    await setting.locator('[value="apply"]').click();
    await editor.getByRole("button", { name: "保存报价" }).click();
    await editor.waitFor({state:"detached"});
    assert.equal(savedQuote.items[0].price, 0);
    assert.equal(savedQuote.items[0].price_pending, false);
    assert.equal(savedQuote.language, "zh");
    assert.equal(savedQuote.currency, "USD");
    await page.reload();
    const reopen = page.locator('[data-edit-quote="quote-saved"]');
    await reopen.waitFor();
    const discardPrompt = page.locator('.confirm-dialog[open]');
    for (const width of [1440, 393]) {
      await page.setViewportSize({ width, height: 850 });
      for (const edit of [false, true]) {
        let completeCatalog;
        releaseCatalog = new Promise(resolve => { completeCatalog = resolve; });
        const catalogResponse = page.waitForResponse(res => new URL(res.url()).pathname.endsWith('/staff/reference-prices'));
        await reopen.click();
        await editor.waitFor();
        const quantity = editor.getByRole('spinbutton', { name: '数量', exact: true });
        if (edit) await quantity.fill('2');
        const price = editor.getByRole('spinbutton', { name: '单价', exact: true });
        await price.focus();
        completeCatalog();
        releaseCatalog = null;
        assert((await catalogResponse).ok());
        await editor.getByText('仅历史快照', { exact: true }).waitFor();
        assert(await price.evaluate(input => input === document.activeElement),
          `${width}px: catalog arrival must preserve the active price field`);
        await editor.getByRole('button', { name: '全屏填写', exact: true }).click();
        await page.keyboard.press('Escape');
        assert(await editor.getByLabel('报价单名称').isVisible());
        if (width === 1440) await editor.getByRole('button', { name: '取消', exact: true }).click();
        else await page.keyboard.press('Escape');
        if (edit) {
          await discardPrompt.getByRole('button', { name: '继续编辑', exact: true }).click();
          assert.equal(await quantity.inputValue(), '2');
          await editor.getByRole('button', { name: '关闭', exact: true }).click();
          await discardPrompt.getByRole('button', { name: '放弃修改', exact: true }).click();
        } else {
          const outcome = await Promise.race([
            editor.waitFor({state:'detached'}).then(()=> 'closed'),
            discardPrompt.waitFor().then(()=> 'prompted'),
          ]);
          assert.equal(outcome, 'closed', `${width}px: untouched quote should close after catalog reconciliation`);
        }
        await editor.waitFor({state:'detached'});
      }
    }
    await page.setViewportSize({ width:320, height:740 });
    await page.evaluate(line => openQuoteEditor({ quoteId: "display-fixture", quoteVersion: 3,
      title: "Torque wrench quote", language: "zh", items: [line] }), bilingualLine);
    await editor.getByText("扭力扳手", { exact: true }).waitFor();
    await clickSetting("language");
    await setting.getByRole("radio", { name: "English" }).check();
    await setting.locator('[value="apply"]').click();
    await editor.getByText("Torque wrench", { exact: true }).waitFor();
    assert.equal(await editor.getByRole("spinbutton", { name: "Unit price" }).inputValue(), "50");
    assert.equal(await editor.locator('[name="quote_items_state"]').evaluate(input => JSON.parse(input.value)[0].name), "扭力扳手");
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "detached" });
    await page.setViewportSize({ width: 196, height: 381 });
    await page.evaluate(line => openQuoteEditor({
      title: "Zoomed quotation",
      items: Array.from({ length: 8 }, (_, index) => ({ ...line, line_id: `zoom-${index}` })),
    }), bilingualLine);
    await editor.locator("[data-add-quote-products]").waitFor();
    await editor.locator(".quote-fullscreen").click();
    const zoomedBody = editor.locator(".quote-editor-body.is-quote-scroll-compact");
    const lastQuantity = editor.locator('[data-q="qty"]').last();
    await zoomedBody.waitFor();
    const reachability = await lastQuantity.evaluate(async input => {
      // Fullscreen restores the previous scroll anchor on the next frame.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const body = input.closest(".quote-editor-body");
      body.scrollTo({ top: body.scrollHeight, behavior: "instant" });
      const { x, y, width, height } = input.getBoundingClientRect();
      const target = document.elementFromPoint(x + width / 2, y + height / 2);
      return { reached: target === input, target: target?.className, y,
        visibleBottom: body.getBoundingClientRect().bottom, remainder: body.scrollHeight - body.clientHeight - body.scrollTop };
    });
    assert(reachability.reached, JSON.stringify(reachability));
    await lastQuantity.click();
    await page.setViewportSize({ width: 900, height: 800 });
    await editor.locator(".quote-scroll-context").waitFor();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "detached" });
    await page.setViewportSize({ width: 320, height: 740 });
    await page.evaluate(() => { void previewQuoteRevision("quote-1", "revision-fixture", null, document.createElement("button")); });
    const history = page.locator(".quote-history-preview[open]");
    await history.waitFor();
    const historyTable = history.getByRole("table", { name: "归属待确认的历史项目" });
    const cells = historyTable.getByRole("cell");
    assert.equal(await cells.count(), 4);
    assert.match(await cells.nth(0).innerText(), /BTK-1234/);
    assert.deepEqual(await cells.allTextContents().then(texts => texts.slice(1)),
      ["2 件", "CNY 12,345,678.99", "CNY 24,691,357.98"]);
    assert.equal(await history.locator(".business-quote-total strong").last().innerText(), "CNY 24,691,357.98");
    assert(await history.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await history.getByRole("button", {name:"关闭", exact:true}).last().click();
    await page.evaluate(() => { void reviewCustomerProfile({email:"old".repeat(40)+"@example.invalid"}, {email:"new".repeat(40)+"@example.invalid"}); });
    const diff = page.locator(".customer-profile-diff-table");
    await diff.waitFor();
    assert(await diff.locator("td").evaluateAll(cells=>cells.every(cell=>cell.scrollWidth<=cell.clientWidth+1)));
    assert.deepEqual(errors, []);
    console.log("PASS quote filters, fullscreen editor, zero-priced custom items, delayed-catalog close on desktop/narrow, currency changes, customer drawer and PDF options");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

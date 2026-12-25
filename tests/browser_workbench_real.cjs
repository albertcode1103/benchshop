const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const origin = process.env.BOTEN_E2E_SITE_ORIGIN;
const output = process.env.BOTEN_E2E_OUTPUT;
const fixture = JSON.parse(fs.readFileSync(process.env.BOTEN_E2E_FIXTURE));
assert.equal(new URL(origin).hostname, "127.0.0.1");

async function exercise(browser) {
  const page = await browser.newPage({ viewport: {width: 1440, height: 900}, serviceWorkers: "block" });
  const requests = [], errors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (request.url().includes("/api/v1/")) requests.push(new URL(request.url()));
  });
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin + "/admin/");
  await page.fill("#login-identifier", fixture.users.admin.email);
  await page.fill("#login-password", fixture.password);
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#admin-app");
  async function settle() {
    await page.waitForTimeout(240);
    await page.waitForLoadState("networkidle");
  }
  async function nav(view) {
    if (await page.isVisible("#menu-button")) await page.click("#menu-button");
    await page.click('[data-view="' + view + '"]');
    await settle();
    assert.equal(new URL(page.url()).hash, "#" + view);
  }
  await settle();
  for (const width of [1440, 393, 320]) {
    await page.setViewportSize({width, height: 844});
    for (const view of ["products", "config-catalog", "tool-catalog", "accessory-catalog", "users"]) {
      await nav("dashboard");
      const button = page.locator('.dashboard-view button[data-go="' + view + '"]');
      if (!(await button.isVisible())) await page.click(view === "users" ? "#dashboard-admin summary" : "details:has(#dashboard-catalog) > summary");
      const start = requests.length;
      if (width === 393) await button.press("Enter");
      else await button.click();
      await settle();
      assert.equal(new URL(page.url()).hash, "#" + view);
      const endpoint = view.endsWith("catalog") ? "catalog-tree" : view;
      assert.equal(requests.slice(start).filter(r => r.pathname.endsWith("/admin/" + endpoint)).length, 1);
    }
    console.log("PASS dashboard shortcuts", width);
    for (const view of ["dashboard", "products", "config-catalog", "tool-catalog", "accessory-catalog", "shares",
                        "inquiries", "quotes", "customer-profiles", "users", "audit"]) {
      await nav(view);
      console.log("layout", width, view);
      if (view.endsWith("-catalog")) await page.screenshot({path: path.join(output, view + width + ".png")});
      const overflow = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(".view.active .table-wrap")]
        .map(element => element.scrollWidth - element.clientWidth));
      assert.ok(overflow.every(n => n <= 1), [view,width,overflow].join(" "));
      if (["products","users","audit"].includes(view)) {
        const row = page.locator("#" + view + "-table tr:has(td:not([colspan]))").first();
        await row.waitFor();
        assert.equal(await row.evaluate(r => getComputedStyle(r).display), width < 760 ? "grid" : "table-row");
        assert.ok(await row.locator("td:last-child").evaluate(el => el.getBoundingClientRect().right <= innerWidth));
        await page.screenshot({path: path.join(output, view + width + ".png")});
      }
      if (view === "products") {
        await page.click("[data-start-product-order]");
        await page.click("[data-cancel-product-order]");
        await page.click("[data-edit-product]");
        await page.click("#editor-tab-options");
        await page.click('[data-mapping-filter="selected"]');
        assert.match(await page.innerText("#mapping-editor"), /尚未绑定|No configurations assigned/);
        await page.click('[data-mapping-filter="all"]');
        await page.fill("#mapping-search","not-found");
        assert.match(await page.innerText("#mapping-editor"), /调整搜索|No matching/);
        await page.click('#product-dialog footer [value="cancel"]');
        await page.locator("#product-dialog").waitFor({state:"hidden"});
      }
      if (view === "users") {
        await page.locator("#users-table summary").first().click();
        await page.locator("#users-table [data-edit-user-role]").first().waitFor();
        await page.locator("#users-table summary").first().click();
      }
      if (view === "tool-catalog" || view === "accessory-catalog") {
        const code = view === "tool-catalog" ? "JOURNEY-2" : "ACC-1";
        for (const term of (view === "tool-catalog" ? ["合成工具","Second tool",code] : [code])) {
          await page.fill("[data-catalog-list-query]", term);
          assert.ok((await page.innerText("#config-catalog-list")).includes(code));
          assert.equal(await page.locator("[data-move-catalog-item]:enabled").count(),0);
        }
        await page.click("#catalog-home-image-action");
        await page.click('#catalog-home-image-dialog button[value="cancel"]');
      }
    }
    const ids = new Set();
    do {
      for (const text of await page.locator("#audit-table td:nth-child(4)").allTextContents()) {
        if (text.includes("example-long-product-id-")) {
          assert.ok(!ids.has(text)); ids.add(text);
        }
      }
      if (await page.isDisabled("#audit-page-next")) break;
      await page.click("#audit-page-next"); await settle();
      assert.ok(ids.size <= 205);
    } while (true);
    assert.equal(ids.size, 205);
    await page.click("#audit-page-prev"); await settle();
    console.log("PASS 11 layouts, 205 unique audit events, editor, catalog search and account menu", width);
    await nav("shares");
    await page.click("#share-filter-reset");
    await settle();
    const start = requests.length;
    await page.fill("#share-query", "timing" + width);
    await page.selectOption("#share-status-filter", width === 393 ? "active" : "all");
    await page.waitForTimeout(550);
    assert.equal(requests.slice(start).filter(r => r.pathname.endsWith("/staff/shares")).length, 1);
    await page.click("#share-filter-reset");
    await settle();
    await nav("users");
    const beforeExit = requests.length;
    await page.fill("#user-search", "browser");
    await nav("products");
    assert.equal(requests.slice(beforeExit).filter(r => r.pathname.endsWith("/admin/users")).length, 0);
    assert.ok(!new URL(page.url()).searchParams.has("userQuery"));
    for (const [view, prefix, endpoint] of [
      ["quotes", "quote", "/quotes"], ["shares", "share", "/staff/shares"],
      ["inquiries", "inquiry", "/staff/inquiries"], ["users", "user", "/admin/users"]
    ]) {
      await nav(view);
      const summary = "#" + prefix + "-page-summary";
      const next = "#" + prefix + "-page-next";
      const prev = "#" + prefix + "-page-prev";
      const pattern = url => url.pathname.endsWith(endpoint) && url.searchParams.get("page") === "2";
      const first = await page.locator("#" + view + "-table tr").allInnerTexts();
      assert.equal(first.length, 20, view);
      let failures = 0;
      await page.route(pattern, route => {
        failures++;
        return route.fulfill({status:503, json:{detail:"Synthetic unavailable"}});
      });
      // The 500 ms GET retry timer can outlast the browser's network-idle interval.
      const retry = page.waitForResponse(response =>
        pattern(new URL(response.url())) && failures === 2 && response.status() === 503);
      await page.click(next);
      await retry;
      await settle();
      assert.equal(failures, 2, view);
      assert.match(await page.innerText(summary), /第 1\/3 页/);
      await page.unroute(pattern);
      await page.click(next); await settle();
      assert.match(await page.innerText(summary), /第 2\/3 页/);
      const second = await page.locator("#" + view + "-table tr").allInnerTexts();
      assert.equal(second.length, 20);
      assert.ok(second.every(text => !first.includes(text)), view);
      await page.click(prev); await settle();
      assert.deepEqual(await page.locator("#" + view + "-table tr").allInnerTexts(), first);
    }
    console.log("PASS filter cancellation and failed page retry", width);
  }
  assert.deepEqual(errors, []);
}
(async () => {
  const browser = await chromium.launch({channel:"msedge", headless:true});
  try { await exercise(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

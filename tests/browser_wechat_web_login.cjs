const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const origin = "https://benchshop.example.invalid";
const root = path.resolve("apps/web");
const authPrefix = "/api/v1/auth/wechat/";
const account = {id: "customer", role: "customer", display_name: "WeChat test"};
const fileTypes = {".html":"text/html", ".js":"application/javascript", ".css":"text/css", ".svg":"image/svg+xml"};

async function mock(context, { bound = false } = {}) {
  let started = 0;
  let boundAttempts = 0;
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith(authPrefix)) {
      const action = url.pathname.slice(authPrefix.length);
      if (action === "available") return route.fulfill({json: {enabled: true}});
      if (action === "start") {
        started += 1;
        const back = new URL(url.searchParams.get("return_to"), origin);
        back.searchParams.set("wechat", "finish");
        return route.fulfill({status: 303, headers: {location: back.href}});
      }
      if (action === "finish") {
        const payload = request.postDataJSON();
        if (!payload.mode && !bound) return route.fulfill({json: {status: "needs_account"}});
        if (payload.mode) {
          boundAttempts += 1;
          assert.equal(payload.mode, "register");
          assert.equal(payload.display_name, "New Customer");
        }
        return route.fulfill({json: {status: "signed_in", user: account, session: {token: "synthetic-session"}}});
      }
      throw new Error("Unexpected WeChat call: " + action);
    }
    if (url.pathname.startsWith("/api/")) {
      const endpoint = url.pathname.split("/").pop();
      if (endpoint === "countries") return route.fulfill({json: {items: [{code: "CN", name: "China", calling_code: "+86"}]}});
      if (endpoint === "products") return route.fulfill({json: {items: [{id: "fixture", visible_zh: true, visible_en: true}]}});
      if (endpoint === "snapshot") return route.fulfill({json: {
        id:"fixture", model:"BOTEN QA", name:"Test equipment", colors:[{code:"red", name:"Red"}],
        base_option_groups: [], optional_categories: [], images: [],
      }});
      if (endpoint === "me" || endpoint === "profile") return route.fulfill({json: account});
      return route.fulfill({json: {items: [], total: 0, unread_count: 0}});
    }
    let file = path.resolve(root, "." + url.pathname);
    if (url.pathname.endsWith("/")) file = path.join(file, "index.html");
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.fulfill({status: 404});
    return route.fulfill({body: fs.readFileSync(file), contentType: fileTypes[path.extname(file)] || "application/octet-stream"});
  });
  return () => ({started, boundAttempts});
}

(async () => {
  const browser = await chromium.launch({channel: "msedge", headless: true});
  try {
    for (const bound of [false, true]) {
      const context = await browser.newContext({viewport: {width: 393, height: 660}, userAgent: "Mobile MicroMessenger/8.0.0"});
      const metrics = await mock(context, {bound});
      const page = await context.newPage();
      const failures = [];
      page.on("pageerror", error => failures.push(error.message));
      await page.goto(origin + "/?view=home");
      await page.locator("#home-device:not([disabled])").waitFor();
      assert.equal(metrics().started, 0);
      await page.evaluate(() => {
        catalogMarketplaceState.pendingQuantities.set("test-tool", 2);
        catalogMarketplaceState.pendingTypes.set("test-tool", "tools");
      });
      await page.locator("#account-toggle").click();
      await page.locator("#wechat-auth-start").click();
      if (!bound) {
        await page.locator("#auth-submit").filter({ hasText: "登录并绑定微信" }).waitFor();
        await page.locator('#auth-mode-switch [data-auth-mode="register"]').click();
        await page.locator("#auth-name").fill("New Customer");
        await page.locator("#auth-phone").fill("13912345678");
        await page.locator("#auth-password").fill("correct-password");
        await page.locator("#auth-submit").click();
      }
      await page.waitForFunction(() => document.getElementById("account-label")?.textContent === "WeChat test");
      assert.equal(new URL(page.url()).searchParams.get("view"), "home");
      assert.equal(new URL(page.url()).searchParams.has("wechat"), false);
      assert.deepEqual(metrics(), {started: 1, boundAttempts: bound ? 0 : 1});
      assert.equal(await page.evaluate(() => sessionStorage.getItem("boten_user_token")), "synthetic-session");
      assert.equal(await page.evaluate(() => catalogMarketplaceState.pendingQuantities.get("test-tool")), 2);
      assert.deepEqual(failures, []);
      await context.close();
    }
    const nonWechat = await browser.newContext();
    const metrics = await mock(nonWechat);
    const page = await nonWechat.newPage();
    await page.goto(origin);
    await page.locator("#home-device:not([disabled])").waitFor();
    await page.locator("#account-toggle").click();
    assert.equal(await page.locator("#wechat-auth-start").isVisible(), false);
    assert.equal(metrics().started, 0);
    console.log("PASS WeChat browser OAuth mocks: first-time registration, quick login, regular browser fallback");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

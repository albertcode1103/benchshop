// Workbench filters and customer operations. All inputs and responses are synthetic.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const origin = "http://workbench-filters.test";
const webRoot = path.resolve(__dirname, "../apps/web");
const contentTypes = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

async function run(browser, role, width, language) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale: language });
  const calls = [];
  const errors = [];
  const deliveries = [];
  const customerWrites = [];
  const workspace = "/api/v1/staff/customer-workspace";
  const recipient = { id: "bound-account", display_name: "Bound Account", email: "bound@example.invalid", phone: "+8613812345678", enabled: true };
  const profile = { id: "manual-profile", display_name: "Synthetic Profile", email: "fixture@example.invalid",
    phone: "+8613812345679", updated_at: "2026-11-21T03:00:00Z" };
  const history = { shares: [], inquiries: [], quotes: [] };
  const handedOver = {id:"source",code:"123456",active:true,expires_at:"2099-01-01",
    own_quote_count:2,quote_count:2,own_latest_quote_id:"recent",document_version:2,quote_items:[]};
  let listFailures = 2;
  let assigneeFailures = 2;
  let linked = false;
  await context.addInitScript(language => {
    sessionStorage.setItem("boten_admin_token", "isolated-workbench");
    localStorage.setItem("boten-admin-language", language.startsWith("en") ? "en" : "zh");
  }, language);
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith("/api/v1/")) {
      calls.push(url);
      if (url.pathname === "/api/v1/auth/me") return route.fulfill({ json: { id: role, role, display_name: "Synthetic staff" } });
      if (url.pathname === "/api/v1/staff/dashboard") return route.fulfill({ json: {
        generated_at: "2026-11-21T04:00:00Z", days: 30, scopes: { inquiries: "我的询价", quotes: "我的报价", shares: "公共分享" },
        counts: {}, tasks: { inquiries: [], drafts: [], due: [] }, recent: { inquiries: [], quotes: [], shares: [] },
        trend: { dates: ["2026-11-21"], inquiries: [0], quotes: [0], shares: [0] },
        distribution: { inquiries: {}, quotes: {} }, customers: { mine: 1 }, catalog: [], shares: { active: 0, views: 0 }
      } });
      if (url.pathname === "/api/v1/staff/customers") return route.fulfill({ json: {
        items: url.searchParams.get("customer_id") === recipient.id ? [recipient] : []
      } });
      if (url.pathname === "/api/v1/staff/inquiries/fixture") return route.fulfill({ json: {
        id: "fixture", customer_name_snapshot: "Inquiry Contact", customer_phone_snapshot: "+8613900000042"
      } });
      if (url.pathname === "/api/v1/staff/shares") return route.fulfill({json:{items:[handedOver],total:1}});
      if (url.pathname === "/api/v1/staff/shares/123456/preview") return route.fulfill({json:handedOver});
      if (url.pathname === "/api/v1/quotes" && url.searchParams.get("source_type") === "share" &&
          url.searchParams.get("source_document_id") === handedOver.id) {
        return route.fulfill({json:{items:["earlier","recent"].map(id => ({id,title:id,source_type:"share",source_code:handedOver.code})),total:2}});
      }
      if (url.pathname.endsWith("/deliver")) {
        deliveries.push(route.request().postDataJSON());
        if (url.pathname.includes("mismatch")) return route.fulfill({ status: 409, json: { detail: "Synthetic contact mismatch" } });
        return route.fulfill({ json: { status: "delivered", revision_id: "sent-fixture", quote_id: "bound",
          recipient_user_id: recipient.id, idempotency_key: deliveries.at(-1).idempotency_key } });
      }
      if (url.pathname === "/api/v1/quotes" && !url.searchParams.has("created_from")) return route.fulfill({ json: {
        items: ["bound", "unbound", "mismatch", "disabled"].map(id => ({ id, title: `Synthetic ${id}`, total_price: 1200,
          recipient_user_id: id === "unbound" ? null : recipient.id, recipient_available: id !== "disabled",
          updated_at: "2026-11-21T04:00:00Z", lifecycle_status: "draft", source_type: "inquiry" })), total: 4, page: 1
      } });
      if (/^\/api\/v1\/quotes\/[^/]+$/.test(url.pathname)) {
        const id = url.pathname.split("/").at(-1);
        return route.fulfill({ json: { id, title: "Fixture quote", source_inquiry_id: "fixture", items: [], version: 7,
          currency: "CNY", total_price: 1200,
          delivery_review: url.searchParams.get("for_delivery") === "true" ? {
            recipient, contact_matches: id !== "mismatch", claim: {owner_name: "Synthetic staff", inquiry_count: 2},
            claim_token: "fixture-first-claim"
          } : undefined,
          customer_name: "Quote Contact", customer_email: recipient.email, customer_phone: id === "mismatch" ? "+12025550142" : recipient.phone,
          recipient_user_id: id === "unbound" ? null : id === "disabled" ? "disabled-account" : recipient.id } });
      }
      if (url.pathname === workspace) {
        const query = url.searchParams.get("query");
        if (query === "synthetic-outage" && listFailures > 0) {
          listFailures -= 1;
          await new Promise(resolve => setTimeout(resolve, 400));
          return route.fulfill({ status: 503, json: { detail: "Synthetic unavailable" } });
        }
        const items = query === recipient.email ? [recipient] : query === "synthetic-outage" ? [profile] : [];
        return route.fulfill({ json: { items, total: items.length || 45, page: Number(url.searchParams.get("page")) || 1 } });
      }
      if (url.pathname === `${workspace}/profiles/${profile.id}`) return route.fulfill({ json: {
        ...history, profile: { ...profile, linked_user_id: linked ? recipient.id : null }
      } });
      if (url.pathname === `${workspace}/accounts/${recipient.id}`) return route.fulfill({ json: {
        ...history, customer: recipient, matches: [], owner: { owner_id: role, owner_name: "Synthetic staff" }
      } });
      if (url.pathname === `${workspace}/assignees`) {
        if (assigneeFailures > 0) {
          assigneeFailures -= 1;
          return route.fulfill({ status: 503, json: { detail: "Synthetic assignees unavailable" } });
        }
        return route.fulfill({ json: { items: [{ id: "next-staff", display_name: "Synthetic next staff" }] } });
      }
      if (/\/(claim|transfer|preview)$/.test(url.pathname)) {
        customerWrites.push([url.pathname.split("/").at(-1), route.request().postDataJSON()]);
        if (url.pathname.endsWith("/preview")) return route.fulfill({ json: { token: "preview-token",
          inquiries: [{ inquiry_number: "BTI-SYNTHETIC", status: "待办" }], quotes: [], profile_differences: [] } });
        if (url.pathname.endsWith("/claim")) linked = true;
        return route.fulfill({ json: { profile_id: profile.id } });
      }
      return route.fulfill({ json: { items: [], total: 45, page: Number(url.searchParams.get("page")) || 1, scopes: {} } });
    }
    const pathname = url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname;
    const file = path.resolve(webRoot, "." + pathname);
    if (!file.startsWith(webRoot + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ body: fs.readFileSync(file), contentType: contentTypes[path.extname(file)] || "application/octet-stream" });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => errors.push(error.message));
  const response = (suffix, predicate = () => true) => page.waitForResponse(r => {
    const url = new URL(r.url());
    return url.pathname.endsWith(suffix) && predicate(url.searchParams);
  });
  const goto = async (href, suffix) => {
    await Promise.all([response(suffix), page.goto(origin + "/admin/" + href)]);
    await page.waitForFunction(() => state.user && !document.querySelector("#admin-app").hidden);
  };
  const customerCalls = since => calls.slice(since).filter(url => url.pathname.endsWith("/customer-workspace"));
  const screenshot = name => process.env.BENCHSHOP_WORKBENCH_EVIDENCE
    ? page.screenshot({ path: path.join(process.env.BENCHSHOP_WORKBENCH_EVIDENCE, `${role}-${width}-${name}.png`) }) : null;
  try {
    await goto("#shares", "/staff/shares");
    const share = page.locator("#share-status-filter");
    assert.equal(await share.inputValue(), "active");
    await Promise.all([response("/staff/shares", q => q.get("status") === "all"), share.selectOption("all")]);
    await page.waitForURL(url => url.searchParams.get("shareStatus") === "all");
    await Promise.all([response("/staff/shares"), page.reload()]);
    assert.equal(await share.inputValue(), "all");
    for (const status of ["expired", "closed"]) {
      await Promise.all([response("/staff/shares", q => q.get("status") === status), share.selectOption(status)]);
      await page.waitForURL(url => url.searchParams.get("shareStatus") === status);
      await Promise.all([response("/staff/shares", q => q.get("status") === status), page.reload()]);
      assert.equal(await share.inputValue(), status);
    }
    await Promise.all([response("/staff/shares", q => q.get("status") === "active"), page.locator("#share-filter-reset").click()]);

    await goto("?inquiryScope=assigned&inquiryCreatedFrom=2026-11-20&inquiryCreatedTo=2026-11-20&inquiryQueue=stale&inquiryPage=2#inquiries", "/staff/inquiries");
    const inquiry = page.locator("#inquiry-scope-summary");
    const clearDate = inquiry.locator('[data-clear-business-filter="date"]');
    const clearScope = inquiry.locator('[data-clear-business-filter="assignment"]');
    await Promise.all([response("/staff/inquiries", q => !q.has("created_from") && !q.has("created_to") && q.get("scope") === "assigned" && q.get("queue") === "stale" && q.get("page") === "1"), clearDate.press("Enter")]);
    assert(!new URL(page.url()).searchParams.has("inquiryCreatedFrom"));
    assert.equal(new URL(page.url()).searchParams.get("inquiryScope"), "assigned");
    await Promise.all([response("/staff/inquiries", q => !q.has("scope") && q.get("queue") === "stale"), clearScope.press("Enter")]);
    assert(!new URL(page.url()).searchParams.has("inquiryScope"));
    assert(await page.locator("#inquiry-query").evaluate(el => el === document.activeElement));
    for (const [view, prefix, route] of [["shares","share","/staff/shares"],["quotes","quote","/quotes"]]) {
      await goto(`?${prefix}CreatedFrom=2026-11-20&${prefix}CreatedTo=2026-11-20#${view}`, route);
      await Promise.all([response(route, q => !q.has("created_from") && q.get("page") === "1"),
        page.locator(`#${prefix}-scope-summary [data-clear-business-filter="date"]`).press("Enter")]);
      assert(!new URL(page.url()).searchParams.has(prefix+"CreatedTo"));
    }

    await goto("?overviewFixture=1#dashboard", "/staff/dashboard");
    const start = calls.length;
    await page.locator('[data-dashboard-customers="mine"]').click();
    await page.waitForFunction(() => customerProfileList.loaded && !customerProfileList.loading);
    assert.deepEqual(customerCalls(start).map(url => url.searchParams.get("scope")), ["mine"]);
    assert.equal(new URL(page.url()).searchParams.get("customerScope"), "mine");
    assert.equal(await page.locator("#customer-workspace-source option:not([hidden])").count(), 3);
    await page.locator("#customer-workspace-scope [data-clear-customer-scope]").waitFor();
    await page.evaluate(() => history.back());
    await page.waitForURL(url => url.hash === "#dashboard");
    await page.locator('[data-view-panel="dashboard"].active').waitFor();
    const forwardStart = calls.length;
    await page.evaluate(() => history.forward());
    await page.waitForURL(url => url.hash === "#customer-profiles");
    await page.locator("#customer-workspace-scope [data-clear-customer-scope]").waitFor();
    await page.waitForFunction(() => customerProfileList.loaded && !customerProfileList.loading);
    assert.deepEqual(customerCalls(forwardStart).map(url => url.searchParams.get("scope")), ["mine"]);
    const clearMine = page.locator("#customer-workspace-scope [data-clear-customer-scope]");
    await Promise.all([response("/customer-workspace", q => q.get("scope") === "created"), clearMine.press("Enter")]);
    assert.equal(await page.locator("#customer-workspace-source").inputValue(), "created");
    assert(await page.locator("#customer-workspace-source").evaluate(el => el === document.activeElement));

    await goto("?customerScope=all&customerOwnership=claimed&customerQuery=synthetic&customerPage=2#customer-profiles", "/customer-workspace");
    assert.equal(await page.locator("#customer-profile-query").inputValue(), "synthetic");
    assert.equal(await page.locator("#customer-workspace-source").inputValue(), "all");
    assert.equal(await page.locator("#customer-workspace-ownership").inputValue(), "claimed");
    assert.equal(customerCalls(0).at(-1).searchParams.get("page"), "2");
    await Promise.all([response("/customer-workspace"), page.reload()]);
    const loaded = customerCalls(0).at(-1).searchParams;
    assert.equal(loaded.get("query"), "synthetic");
    assert.equal(loaded.get("page"), "2");
    await Promise.all([response("/customer-workspace", q => q.get("scope") === "created" && q.get("page") === "1"),
      page.locator("#customer-profile-reset").press("Enter")]);
    assert.equal(await page.locator("#customer-profile-query").inputValue(), "");
    assert(!new URL(page.url()).searchParams.has("customerPage"));

    const search = page.locator("#customer-profile-query");
    const customerTable = page.locator(".customer-business-table");
    await search.fill("synthetic-outage");
    await search.press("Enter");
    await page.waitForFunction(() => document.querySelector(".customer-business-table").getAttribute("aria-busy") === "true");
    const retry = page.locator("#customer-profile-retry");
    await retry.waitFor();
    assert.match(await page.locator("#customer-profile-status").innerText(), /客户列表加载失败/);
    assert(await page.locator("#customer-profile-next").isDisabled());
    await retry.press("Enter");
    await customerTable.getByText(profile.display_name).waitFor();
    assert(await search.evaluate(el => el === document.activeElement));
    assert.equal(await customerTable.getAttribute("aria-busy"), "false");
    assert.match(await page.locator("#customer-profile-page-info").innerText(), /1\/1/);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await screenshot("customers");

    await customerTable.locator('[data-customer-action="profile"]').click();
    const customersDrawer = page.locator(".business-detail-drawer[open]");
    const operation = page.locator(".customer-operation-dialog[open]");
    const drawerMore = customersDrawer.locator("summary");
    await drawerMore.click();
    await customersDrawer.locator('[data-customer-action="link"]').click();
    await operation.waitFor();
    assert(await operation.locator("[data-search]").evaluate(el => el === document.activeElement));
    await page.keyboard.press("Escape");
    // The close handler removes the element and then returns focus to the drawer.
    await page.locator(".customer-operation-dialog").waitFor({ state: "detached" });
    assert(await drawerMore.evaluate(el => el === document.activeElement));
    await drawerMore.click();
    await customersDrawer.locator('[data-customer-action="link"]').click();
    const linkSearch = operation.locator("[data-search]");
    await linkSearch.fill(recipient.email);
    await linkSearch.press("Enter");
    await operation.locator('[data-customer-action="bind"]').click();
    await operation.waitFor({ state: "hidden" });
    await customersDrawer.getByText("已关联账号", { exact: true }).waitFor();
    assert.deepEqual(customerWrites, [["claim", { profile_id: profile.id }]]);
    await page.keyboard.press("Escape");
    await customersDrawer.waitFor({ state: "hidden" });
    await goto(`?customerScope=all&customerQuery=${encodeURIComponent(recipient.email)}#customer-profiles`, "/customer-workspace");
    await customerTable.getByRole("button", { name: "查看", exact: true }).click();
    if (role === "admin") {
      await drawerMore.click();
      await customersDrawer.locator('[data-customer-action="transfer"]').click();
      await operation.getByRole("status").filter({ hasText: "服务器处理失败" }).waitFor();
      const transfer = operation.locator('[data-customer-action="preview"]');
      await transfer.click();
      await operation.locator("[data-assignee]").getByRole("option", { name: "Synthetic next staff" }).waitFor({ state: "attached" });
      await page.waitForFunction(() => document.activeElement?.matches(".customer-operation-dialog [data-assignee]"));
      await transfer.click();
      await operation.getByText("BTI-SYNTHETIC").waitFor();
      assert.equal(customerWrites.length, 2);
      await transfer.click();
      await operation.waitFor({ state: "hidden" });
      assert.deepEqual(customerWrites.slice(-2), [["preview", { target: "next-staff" }],
        ["transfer", { target: "next-staff", token: "preview-token" }]]);
    } else {
      await customersDrawer.getByText("已认领", { exact: true }).waitFor();
      assert.equal(await customersDrawer.locator('[data-customer-action="transfer"]').count(), 0);
    }
    await customersDrawer.getByText("已认领", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await customersDrawer.waitFor({ state: "hidden" });

    await goto("#quotes", "/quotes");
    const sendMenu = id => page.locator(`[data-quote-deliver="${id}"]`).locator("xpath=ancestor::details").locator("summary");
    const openSend = async id => {
      await sendMenu(id).click();
      await page.locator(`[data-quote-deliver="${id}"]`).click();
    };
    const confirm = page.locator(".confirm-dialog[open]");
    await openSend("bound");
    await confirm.waitFor();
    const summary = await confirm.locator("dl").innerText();
    assert.match(summary, /Inquiry Contact/);
    assert.match(summary, /Quote Contact/);
    assert.match(summary, /Bound Account/);
    assert.match(summary, /5678/);
    const boundAccount = await confirm.locator("dl div").filter({has: page.getByText("实际收件账号", {exact:true})}).innerText();
    assert.doesNotMatch(boundAccount, /bound@example\.invalid/);
    assert.match(summary, /Synthetic staff.*2 条询价/);
    assert.match(summary, /CNY 1,200.00/);
    await screenshot("quote-confirm");
    await page.keyboard.press("Escape");
    await confirm.waitFor({ state: "hidden" });
    assert(await sendMenu("bound").evaluate(el => el === document.activeElement));
    assert.equal(deliveries.length, 0);
    await openSend("bound");
    await confirm.locator('[value="confirm"]').click();
    await page.waitForFunction(() => document.querySelector('[role="status"].toast'));
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].recipient_user_id, recipient.id);
    assert.equal(deliveries[0].version, 7);
    assert.equal(deliveries[0].claim_token, "fixture-first-claim");

    assert.equal(await page.locator('[data-quote-deliver="unbound"],[data-quote-deliver="disabled"]').count(), 0);
    await openSend("mismatch");
    await confirm.getByRole("button", {name:"核对客户信息",exact:true}).click();
    await page.locator(".quote-customer-picker[open]").waitFor();
    assert.equal(deliveries.length, 1);
    await page.keyboard.press("Escape");
    await page.locator(".quote-customer-picker[open]").waitFor({state:"hidden"});
    await page.keyboard.press("Escape");
    await page.locator(".quote-editor-dialog[open]").waitFor({state:"hidden"});
    await goto("?shareStatus=active#shares", "/staff/shares");
    await page.locator(".share-code-button").click();
    const choose = page.getByRole("button",{name:"选择我的报价",exact:true});
    await choose.waitFor();
    let release;
    const hold = new Promise(resolve => {release=resolve;});
    const preview = "**/staff/shares/123456/preview?*";
    await page.route(preview,async route => {await hold; await route.fulfill({json:handedOver});},{times:1});
    const busy = page.waitForRequest(preview);
    await choose.click();
    await busy;
    await page.keyboard.press("Escape");
    await page.locator(".business-detail-drawer[open]").waitFor({state:"hidden"});
    const resumed = page.waitForResponse(preview);
    release(); await resumed;
    await page.locator(".share-code-button").click();
    await choose.waitFor();
    const beforeSelection = calls.length;
    const sourceResponse = () => response("/quotes", q => q.get("source_type") === "share" &&
      q.get("source_document_id") === handedOver.id && !q.has("query"));
    await Promise.all([sourceResponse(),choose.click()]);
    await page.locator('#quotes-table [data-view-quote="earlier"]').first().waitFor();
    assert.equal(await page.locator("#quote-query").inputValue(),"");
    const scope = page.locator("#quote-scope-summary");
    assert.match(await scope.innerText(), /123456.*我的有效报价/);
    assert.equal(await page.locator("dialog.quote-editor-dialog[open]").count(),0);
    assert.equal(calls.slice(beforeSelection).filter(url => url.pathname === "/api/v1/quotes").length,1);
    await Promise.all([sourceResponse(), page.reload()]);
    await page.locator('#quotes-table [data-view-quote="recent"]').first().waitFor();
    assert(await scope.isVisible());
    await screenshot("quote-source");
    await Promise.all([response("/quotes", q => !q.has("source_document_id")), scope.getByRole("button").click()]);
    await scope.waitFor({state:"hidden"});
    await Promise.all([response("/quotes", q => !q.has("source_type") && q.get("query") === handedOver.code),
      page.locator("#quote-query").fill(handedOver.code)]);
    assert.deepEqual(errors, []);
    console.log(`${role} ${width}px ${language}: filters, send confirmation and customer operations passed`);
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    for (const role of ["admin", "sales"]) {
      await run(browser, role, 1440, "en");
      await run(browser, role, 393, "zh-CN");
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

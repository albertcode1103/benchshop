// Offline regression for search/pager races and customer URL restoration.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, "../apps/web");
const origin = "http://list-paging.test";
const lists = [
  ["quotes", "quote", "quotes"], ["shares", "share", "staff/shares"],
  ["inquiries", "inquiry", "staff/inquiries"], ["users", "user", "admin/users"],
  ["customer-profiles", "customer", "staff/customer-workspace"],
];

async function check(browser, width, [view, key, endpoint]) {
  const p = await browser.newPage({ viewport: { width, height: 880 }, serviceWorkers: "block" });
  const customer = key === "customer";
  const prefix = customer ? "#customer-profile-" : "#" + key + "-page-";
  const summary = prefix + (customer ? "page-info" : "summary");
  const input = key === "user" ? "#user-search" : customer ? "#customer-profile-query" : "#" + key + "-query";
  const first = "#" + view + "-table tr:first-child";
  const calls = [], errors = [];
  let failure = false, total = 120, delayed;
  p.on("pageerror", e => errors.push(e.message));
  p.setDefaultTimeout(4000);
  await p.addInitScript(() => sessionStorage.setItem("boten_admin_token", "fixture"));
  await p.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || route.request().method() !== "GET") return route.abort();
    if (url.pathname === "/api/v1/auth/me") return route.fulfill({json:{role:"admin", id:"admin-test"}});
    if (url.pathname === "/api/v1/" + endpoint) {
      const page = Number(url.searchParams.get("page"));
      const term = url.searchParams.get(key === "user" ? "q" : "query") || "";
      const size = Number(url.searchParams.get("page_size"));
      const offset = (page - 1) * size;
      const items = Array.from({length:Math.min(size, total - offset)}, (_, i) => {
        const id = (term || "old") + "-" + (offset + i + 1);
        return {id, title:id, display_name:id, name:id, code:id, inquiry_number:id, quote_number:id,
          active:true, role:"sales", enabled:true, items:[], lifecycle_status:"draft", currency:"CNY", total_price:10};
      });
      calls.push({page, term, id:items[0]?.id, status:failure === "offline" ? 0 : failure ? 503 : 200});
      if (failure === "offline") return route.abort("internetdisconnected");
      if (failure) return route.fulfill({status:503,json:{detail:"synthetic outage"}});
      if (term === "slow") await new Promise(resolve => { delayed = resolve; });
      return route.fulfill({json:{page,items,total}});
    }
    if (url.pathname.startsWith("/api/")) return route.fulfill({json:{items:[],total:0}});
    const file = path.resolve(root, "." + url.pathname + (url.pathname.endsWith("/") ? "index.html" : ""));
    return file.startsWith(root + path.sep) && fs.existsSync(file) ? route.fulfill({path:file}) : route.abort();
  });

  async function visible(page, term = "") {
    await p.waitForFunction(({summary,page}) => document.querySelector(summary).textContent.includes("第 " + page + "/"), {summary,page});
    const url = new URL(p.url());
    const label = await p.textContent(summary);
    const row = await p.textContent(first);
    const latest = calls.filter(c => c.status === 200).at(-1);
    console.log(JSON.stringify({width,view,label,first:row.trim().slice(0,48),url:url.search,request:calls.at(-1)}));
    assert.equal(Number(url.searchParams.get(key + "Page") || 1), page);
    assert.equal(url.searchParams.get(key + "Query") || "", term);
    assert.equal(await p.inputValue(input), term);
    assert.equal(latest.term, term);
    assert.equal(latest.page, page);
    assert.ok(row.includes(latest.id), latest.id);
  }
  const click = action => p.click(prefix + action);
  const retry = "#customer-profile-retry";
  try {
    await p.goto(origin + "/admin/#" + view);
    await visible(1);
    if (customer) {
      for (const refresh of [true,false]) {
        failure = true;
        await click("next");
        await p.waitForSelector(retry);
        assert.deepEqual(calls.slice(-2).map(r => [r.page,r.status]), [[2,503],[2,503]]);
        await visible(1);
        failure = false;
        const start = calls.length;
        if (refresh) await p.reload();
        else await p.click(retry);
        await visible(refresh ? 1 : 2);
        assert.equal(calls.length, start + 1);
      }
      await p.reload();
      await visible(2);
      await click("prev");
      await visible(1);
      for (const [filter, value] of [["source","all"],["ownership","unclaimed"],["query","changed"]]) {
        failure = true;
        await click("next");
        await p.waitForSelector(retry);
        await visible(1);
        failure = false;
        const start = calls.length;
        if (filter === "query") {
          await p.fill(input,value);
          await p.click(retry);
        } else {
          await p.selectOption("#customer-workspace-" + filter,value);
        }
        await p.waitForSelector(retry,{state:"hidden"});
        await visible(1,filter === "query" ? value : "");
        assert.deepEqual(calls.slice(start).map(r => r.page),[1]);
        assert.equal(new URL(p.url()).searchParams.get("customerScope"), "all");
        if (filter !== "source") assert.equal(new URL(p.url()).searchParams.get("customerOwnership"), "unclaimed");
      }
    } else {
      for (const [term,action] of [["new","prev"],["","next"]]) {
        await click("next");
        await visible(2, term ? "" : "new");
        const start = calls.length;
        // Both actions happen in a single turn, before the debounce fires.
        await p.evaluate(({input,button,term}) => {
          const field = document.querySelector(input);
          field.value = term;
          field.dispatchEvent(new Event("input",{bubbles:true}));
          document.querySelector(button).click();
        }, {input,button:prefix + action,term});
        await p.waitForTimeout(550);
        assert.deepEqual(calls.slice(start).map(c => [c.page,c.term]), [[1,term]]);
        await visible(1,term);
      }
      await click("next");
      await visible(2);
      const pending = p.waitForRequest(r => new URL(r.url()).searchParams.get(key === "user" ? "q" : "query") === "slow");
      await p.fill(input,"slow");
      await pending;
      await click("prev");
      await p.press(input,"Enter");
      await p.fill(input,"fa");
      await p.fill(input,"fast");
      await p.press(input,"Enter");
      await visible(1,"fast");
      delayed();
      await p.waitForTimeout(500);
      assert.deepEqual(calls.slice(-2).map(c => c.term), ["slow","fast"]);
      assert.equal(calls.filter(c => c.term === "slow").length,1);
      await visible(1,"fast");
      await p.locator(prefix+"next").evaluate(button => {button.click(); button.click();});
      await visible(2,"fast");
      assert.equal(calls.filter(c => c.term === "fast" && c.page === 2).length,1);
      const previousUrl = p.url();
      const previousRow = await p.textContent(first);
      failure = "offline";
      await p.fill(input,"recover");
      await p.press(input,"Enter");
      await p.waitForSelector("#toast.error[role=alert]");
      assert.equal(p.url(),previousUrl);
      assert.equal(await p.textContent(first),previousRow);
      assert.deepEqual(calls.slice(-2).map(c => [c.term,c.page,c.status]),[["recover",1,0],["recover",1,0]]);
      failure = false;
      await p.press(input,"Enter");
      await visible(1,"recover");
      await p.fill(input,"fast");
      await p.press(input,"Enter");
      await p.waitForFunction(first => document.querySelector(first).textContent.includes("fast-1"),first);
      await click("next");
      await visible(2,"fast");
      total = 1;
      await click("next");
      await visible(1,"fast");
      assert.deepEqual(calls.slice(-2).map(c => c.page), [3,1]);
    }
    assert.deepEqual(errors,[]);
  } catch (e) {
    console.error({view,width,calls,errors});
    throw e;
  } finally { delayed?.(); await p.close(); }
}

(async () => {
  const browser = await chromium.launch({channel:"msedge",headless:true});
  try {
    for (const width of [1440,393,320]) {
      const results = await Promise.allSettled(lists.map(list => check(browser,width,list)));
      const failed = results.filter(r => r.status === "rejected");
      if (failed.length) throw new AggregateError(failed.map(r => r.reason), "List paging regression");
      console.log("PASS",width);
    }
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode = 1;});

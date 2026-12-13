// Use the isolated API and Edge, including retry and expired-cursor recovery.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {chromium} = require("playwright");
const origin = new URL(process.env.BOTEN_E2E_SITE_ORIGIN);
assert.equal(origin.hostname, "127.0.0.1");
const fixture = JSON.parse(fs.readFileSync(process.env.BOTEN_E2E_FIXTURE, "utf8"));
const output = process.env.BOTEN_E2E_OUTPUT;

async function workbench(browser, identity, width) {
  const page = await browser.newPage({viewport:{width, height:850}, serviceWorkers:"block"});
  page.setDefaultTimeout(7000);
  await page.route("**/*", route => new URL(route.request().url()).origin === origin.origin
    ? route.continue() : route.abort());
  await page.goto(new URL("/admin/", origin).href);
  await page.locator("#login-identifier").fill(identity+"@example.invalid");
  await page.locator("#login-password").fill(fixture.password);
  await page.locator("#login-form button[type=submit]").click();
  await page.locator("#admin-app").waitFor({state:"visible"});
  const menu = page.locator("#menu-button");
  if (await menu.isVisible()) await menu.click();
  await page.locator('[data-view="customer-profiles"]').click();
  return page;
}

function section(page, title) {
  return page.locator("dialog[open] .customer-activity-section").filter({
    has: page.getByRole("heading", {name:title, exact:true}),
  });
}

async function more(group, count) {
  await group.getByRole("button", {name:"加载更多",exact:true}).click();
  await group.locator("li").nth(count-1).waitFor({state:"attached"});
  assert.equal(await group.locator("li").count(), count);
  assert.equal(await group.getByRole("button", {name:"加载更多",exact:true}).count(), 0);
}

async function customer(browser, width) {
  const page = await workbench(browser, "owner", width);
  try {
    const openProfile = page.locator('[data-customer-action="profile"][data-customer-id="'+fixture.history_profile_id+'"]');
    await openProfile.click();
    const profileQuotes = section(page, "报价");
    await profileQuotes.locator("li").nth(29).waitFor();
    const moved = width === 1440 ? "30" : "31";
    const token = await page.evaluate(() => sessionStorage.getItem("boten_admin_token"));
    const changed = await page.request.post(new URL("/api/v1/staff/quotes/"+moved+"/archive", origin).href,
      {headers:{Authorization:"Bearer "+token}, data:{version:1}});
    assert.equal(changed.status(), 200);
    await more(profileQuotes, 54);
    const ids = await profileQuotes.locator('[data-customer-action="quote"]').evaluateAll(buttons =>
      buttons.map(button => button.dataset.customerId));
    assert.equal(new Set(ids).size, 54);
    assert(ids.indexOf(moved) >= 30);
    await page.locator("dialog[open] [data-detail-close]").click();
    await openProfile.click();
    await profileQuotes.locator('[data-customer-action="quote"]').first().waitFor();
    assert.equal(await profileQuotes.locator('[data-customer-action="quote"]').first().getAttribute("data-customer-id"), moved);
    await page.locator("dialog[open] [data-detail-close]").click();
    await page.locator("#customer-workspace-source").selectOption("all");
    await page.locator('[data-customer-action="account"][data-customer-id="customer"]').first().click();
    const shares = section(page, "分享");
    const sharesUrl = "**/accounts/customer/activity/shares?*";
    await page.route(sharesUrl, route => route.fulfill({status:503,json:{detail:"Retry fixture"}}));
    await shares.getByRole("button", {name:"加载更多",exact:true}).click();
    await shares.getByRole("button", {name:"重试",exact:true}).waitFor();
    assert.equal(await shares.locator("li").count(), 30);
    await page.unroute(sharesUrl);
    await page.route(sharesUrl, route => {
      const url = new URL(route.request().url());
      url.searchParams.set("cursor", "expired.0");
      return route.continue({url:url.href});
    });
    await shares.getByRole("button", {name:"重试",exact:true}).click();
    const reload = shares.getByRole("button", {name:"重新加载",exact:true});
    await reload.waitFor();
    await page.unroute(sharesUrl);
    await reload.click();
    await shares.getByRole("button", {name:"加载更多",exact:true}).waitFor();
    assert.equal(await shares.locator("li").count(), 30);
    await more(shares, 31);
    await shares.getByText("Legacy share", {exact:true}).waitFor();
    await more(section(page, "询价"), 31);
    const quotes = section(page, "客户收到的报价");
    await more(quotes, 54);
    const number = quotes.locator("li").filter({hasText:"Sent 00"});
    const detail = page.locator("dialog[open] .business-detail-body");
    const view = number.getByRole("button", {name:"查看",exact:true});
    await view.scrollIntoViewIfNeeded();
    const scrollTop = await detail.evaluate(node => node.scrollTop);
    assert(scrollTop > 0);
    await view.click();
    await page.getByRole("heading", {name:"Sent 00",exact:true}).waitFor();
    await page.getByRole("button", {name:"返回上一级"}).click();
    assert.equal(await quotes.locator("li").count(), 54);
    assert.equal(await detail.evaluate(node => node.scrollTop), scrollTop);
    assert(await view.evaluate(node => node === document.activeElement));
    assert(await detail.evaluate(node => node.scrollWidth <= node.clientWidth+1));
    await page.screenshot({path:path.join(output, "history-"+width+".png")});
    console.log("PASS", width, "profile concurrent update and reopen, account 31/31/54, retry and expired cursor, sent detail, scroll and focus", scrollTop);
  } finally { await page.close(); }
}

async function former(browser, width) {
  const page = await workbench(browser, "former", width);
  try {
    await page.locator("#customer-workspace-history").click();
    const history = section(page, "交接时留存的报价");
    await more(history, 54);
    await history.locator("li").last().getByRole("button", {name:"查看快照"}).click();
    const revision = page.locator(".quote-history-dialog[open]").filter({has:page.getByRole("heading",{name:"版本记录"})});
    await revision.waitFor();
    assert.doesNotMatch(await revision.innerText(), /Private working draft/);
    await revision.locator('footer button[value="close"]').click();
    assert.equal(await history.locator("li").count(), 54);
    console.log("PASS", width, "earlier assignee continues past 50 to read-only history");
  } finally { await page.close(); }
}

(async () => {
  const browser = await chromium.launch({channel:"msedge",headless:true});
  try {
    for (const width of [1440, 393]) {
      await customer(browser, width);
      await former(browser, width);
    }
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});

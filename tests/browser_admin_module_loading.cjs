// Verify workbench navigation with synthetic responses, including a blocked module.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const origin = "http://workbench-modules.test";
const webRoot = path.resolve(__dirname, "../apps/web");
const contentTypes = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

async function run(browser, role, viewport) {
  const context = await browser.newContext({ viewport });
  const pending = [];
  const requests = [];
  await context.addInitScript(() => sessionStorage.setItem("boten_admin_token", "synthetic"));
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/api/v1/")) {
      requests.push(url.pathname + url.search);
      if (url.pathname.endsWith("/auth/me")) return route.fulfill({ json: { id: role, role, display_name: "Synthetic" } });
      if (url.pathname === "/api/v1/admin/catalog-tree") {
        await new Promise(resolve => pending.push(resolve));
        return route.fulfill({ status: 503, json: { detail: "Delayed catalog" } });
      }
      if (url.pathname === "/api/v1/quotes") {
        const page = Number(url.searchParams.get("page"));
        const search = url.searchParams.get("query");
        const title = search === "edited" ? "Filtered quote" : `Page ${page} quote`;
        if (search === "stale") {
          await new Promise(resolve => pending.push(resolve));
          return route.fulfill({ json: { items: [{ id: "stale", title: "Stale quote" }], total: 1, page } });
        }
        return route.fulfill({ json: { items: [{ id: "quote", title }], total: search ? 1 : 35, page } });
      }
      return route.fulfill({ json: { items: [], total: 0, page: 1 } });
    }
    if (url.origin !== origin) return route.abort();
    const relative = url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname;
    const filename = path.resolve(webRoot, "." + relative);
    if (!filename.startsWith(webRoot + path.sep) || !fs.existsSync(filename))
      return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ body: fs.readFileSync(filename), contentType: contentTypes[path.extname(filename)] || "application/octet-stream" });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    const started = Date.now();
    await page.goto(origin + "/admin/#quotes");
    const table = page.locator("#quotes-table");
    await table.getByText("Page 1 quote").waitFor({ timeout: 5000 });
    const initialRequests = [...requests];
    const firstUsableMs = Date.now() - started;
    assert.deepEqual(initialRequests.map(request => request.split("?")[0]).sort(), [
      "/api/v1/auth/me", "/api/v1/health", "/api/v1/quotes",
    ]);
    await page.locator("#quote-page-next").click();
    await table.getByText("Page 2 quote").waitFor();

    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).searchParams.get("query") === "stale"),
      page.evaluate(() => { state.quoteQuery = "stale"; void loadQuotes(); }),
    ]);
    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).pathname.endsWith("/catalog-tree")),
      page.evaluate(() => { void switchView("tool-catalog", false); }),
    ]);
    await page.evaluate(() => { state.quoteQuery = "edited"; state.quotePage = 1; void switchView("quotes", false); });
    await table.getByText("Filtered quote").waitFor({ timeout: 5000 });
    // Hook delivery of the late fulfilled response so the assertion checks the render after it arrived.
    const staleResponse = page.waitForResponse(response => new URL(response.url()).searchParams.get("query") === "stale");
    pending.splice(0).forEach(resolve => resolve());
    await staleResponse;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await table.getByText("Stale quote").count(), 0);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ role, viewport, firstUsableMs, initialRequests, staleIgnored: true }));
  } finally {
    const closed = context.close();
    pending.splice(0).forEach(resolve => resolve());
    await closed;
  }
}

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    await run(browser, "admin", { width: 1440, height: 900 });
    await run(browser, "sales", { width: 393, height: 800 });
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

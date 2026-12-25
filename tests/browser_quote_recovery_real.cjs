// Real DOM + real loopback API. Fault injection drops/holds transport only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { replayBrowserRequest } = require('./replay_browser_request.cjs');
const origin = process.env.BOTEN_E2E_SITE_ORIGIN;
const parsed = new URL(origin);
assert(parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1' && parsed.port,
  'Only an explicit loopback test origin is accepted');
const fixture = JSON.parse(fs.readFileSync(process.env.BOTEN_E2E_FIXTURE, 'utf8'));
const output = process.env.BOTEN_E2E_OUTPUT;
const editor = page => page.locator('.quote-editor-dialog[open]');
const title = page => editor(page).locator('[name=title]');
const saveButton = page => editor(page).locator('button[value=save]');
const errorBox = page => editor(page).locator('.quote-editor-error');
const pending = page => page.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith('boten_quote_pending:'))
  .map(k => ({ key: k, operation: JSON.parse(sessionStorage.getItem(k)) })));
const report = { cases: [], unexpectedExternalRequests: [], pageErrors: [], faultErrors: [] };
let browser;

async function login(page, identity = 'a') {
  await page.locator('#login-identifier').fill(fixture.users[identity].email);
  await page.locator('#login-password').fill(fixture.password);
  await page.locator('#login-form button[type=submit]').click();
  await page.locator('#admin-app').waitFor({ state: 'visible' });
  await page.waitForFunction(email => document.querySelector('#admin-email').textContent === email, fixture.users[identity].email);
}
async function openQuote(page, name) {
  await page.locator('[data-view=quotes]').click();
  await page.locator(`[data-edit-quote="${fixture.quotes[name].id}"]`).click();
  await editor(page).waitFor();
}
async function save(page, text) {
  if (text !== undefined) await title(page).fill(text);
  await saveButton(page).click();
}
async function saved(page) { await editor(page).waitFor({ state: 'detached' }); }
async function failed(page) {
  await errorBox(page).waitFor({ state: 'visible' });
  await page.waitForFunction(() => !document.querySelector('.quote-editor-dialog')?.dataset.savePending);
}
async function readQuote(context, name) {
  const login = await context.request.post(origin + '/api/v1/auth/login', { data: { identifier: fixture.users.a.email, password: fixture.password } });
  assert.equal(login.status(), 200);
  const token = (await login.json()).session.token;
  const response = await context.request.get(origin + '/api/v1/quotes/' + fixture.quotes[name].id, { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(response.status(), 200);
  const history = await context.request.get(origin + '/api/v1/staff/quotes/' + fixture.quotes[name].id + '/history', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(history.status(), 200);
  const quote = await response.json();
  if (fixture.kit_recovery) {
    assert.equal(quote.items[0].kind, 'standalone_kit');
    assert.equal(quote.items[0].device_key, 'synthetic-device');
    assert.equal(quote.items[0].source_id, 'synthetic-kit');
    assert.equal(quote.items[0].quantity, 2);
  }
  return { quote, history: await history.json() };
}
async function reloadDraft(page, expected) {
  await page.reload();
  await editor(page).waitFor();
  assert.equal(await title(page).inputValue(), expected);
  assert.equal((await pending(page)).length, 1);
}
async function closeDraft(page) {
  await editor(page).locator('footer button[value=cancel]').click();
  await page.locator('.confirm-dialog button[value=confirm]').click();
  await saved(page);
}
async function dropSave(page, committed) {
  let payload, handled = false;
  const handler = async route => {
    if (route.request().method() !== 'POST' || handled) return route.fallback();
    handled = true;
    payload = route.request().postDataJSON();
    try {
      if (committed) {
        const response = await replayBrowserRequest(route);
        assert.equal(response.status(), 201);
      }
    } catch (error) {
      report.faultErrors.push(String(error));
    } finally {
      await route.abort('failed');
    }
  };
  await page.route(origin + '/api/v1/quotes', handler);
  return () => payload;
}
async function scenario(name, work) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin !== origin) {
      report.unexpectedExternalRequests.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  const newTab = async () => {
    const page = await context.newPage();
    page.on('pageerror', error => report.pageErrors.push(error.message));
    page.on('dialog', dialog => { if (dialog.type() === 'beforeunload') void dialog.accept(); else void dialog.dismiss(); });
    await page.goto(origin + '/admin/#quotes');
    if ((await context.cookies()).some(cookie => cookie.name === '__Host-benchshop_staff_session')) {
      await page.locator('#admin-app').waitFor({ state: 'visible' });
    } else await login(page);
    return page;
  };
  const started = Date.now();
  try {
    const page = await newTab();
    await work({ context, page, newTab });
    assert.deepEqual(report.faultErrors, []);
    report.cases.push({ name, passed: true, milliseconds: Date.now() - started });
    console.log('PASS', name);
  } catch (error) {
    report.cases.push({ name, passed: false, error: String(error) });
    for (const [index, page] of context.pages().entries())
      await page.screenshot({ path: path.join(output, `${name}-failure-${index}.png`), fullPage: true }).catch(() => {});
    throw error;
  } finally { await context.close(); }
}

(async () => {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  report.browserVersion = browser.version();
  await scenario('two-tabs-stale-edit', async ({ context, page, newTab }) => {
    const other = await newTab();
    await openQuote(page, 'conflict'); await openQuote(other, 'conflict');
    await title(other).fill('Tab B unsaved');
    await save(page, 'Tab A committed'); await saved(page);
    const rejected = other.waitForResponse(r => r.url() === origin + '/api/v1/quotes' && r.request().method() === 'POST');
    await save(other); await failed(other);
    assert.equal((await rejected).status(), 409);
    assert.equal((await (await rejected).json()).error.code, 'QUOTE_VERSION_CONFLICT');
    assert.match(await errorBox(other).innerText(), /其他窗口修改/);
    assert.equal(await title(other).inputValue(), 'Tab B unsaved');
    assert.deepEqual(await pending(other), []);
    const result = await readQuote(context, 'conflict');
    assert.equal(result.quote.title, 'Tab A committed');
    assert.equal(result.quote.version, 2); assert.equal(result.history.revisions.length, 2);
    await other.screenshot({ path: path.join(output, 'stale-edit-preserved.png'), fullPage: true });
  });
  await scenario('committed-response-lost-refresh', async ({ context, page, newTab }) => {
    const other = await newTab();
    await openQuote(page, 'committed');
    const payload = await dropSave(page, true);
    await save(page, 'Committed without response'); await failed(page);
    assert.deepEqual(await pending(other), [], 'pending storage must stay in the originating tab');
    await reloadDraft(page, 'Committed without response');
    let posts = 0;
    page.on('request', request => { if (request.url() === origin + '/api/v1/quotes' && request.method() === 'POST') posts++; });
    await save(page); await saved(page);
    assert.equal(posts, 0, 'receipt recovery must not post another save');
    assert.deepEqual(await pending(page), []);
    const result = await readQuote(context, 'committed');
    assert.equal(result.quote.title, payload().title);
    assert.equal(result.quote.version, 2); assert.equal(result.history.revisions.length, 2);
  });
  await scenario('uncommitted-request-refresh-replay', async ({ context, page }) => {
    await openQuote(page, 'uncommitted');
    await page.setViewportSize({width: 393, height: 844});
    const payload = await dropSave(page, false);
    await save(page, 'Retry original request'); await failed(page);
    assert.equal((await readQuote(context, 'uncommitted')).quote.version, 1);
    await reloadDraft(page, 'Retry original request');
    const posts = [];
    page.on('request', r => { if (r.url() === origin + '/api/v1/quotes' && r.method() === 'POST') posts.push(r.postDataJSON()); });
    await save(page); await saved(page);
    assert.deepEqual(posts, [payload()], 'missing receipt must replay the exact original body and key');
    const result = await readQuote(context, 'uncommitted');
    assert.equal(result.quote.version, 2); assert.equal(result.history.revisions.length, 2);
  });
  await scenario('recovered-commit-then-new-edits', async ({ context, page }) => {
    await openQuote(page, 'edited'); await dropSave(page, true);
    await save(page, 'Recovered first edit'); await failed(page);
    await reloadDraft(page, 'Recovered first edit');
    await save(page, 'Second edit after recovery'); await saved(page);
    const result = await readQuote(context, 'edited');
    assert.equal(result.quote.title, 'Second edit after recovery');
    assert.equal(result.quote.version, 3); assert.equal(result.history.revisions.length, 3);
  });
  await scenario('edit-during-inflight-save', async ({ context, page }) => {
    await openQuote(page, 'inflight');
    let release, seen, handled = false;
    const gate = new Promise(resolve => { release = resolve; });
    const entered = new Promise(resolve => { seen = resolve; });
    const handler = async route => {
      if (route.request().method() !== 'POST' || handled) return route.fallback();
      handled = true;
      try {
        const response = await replayBrowserRequest(route);
        assert.equal(response.status(), 201);
        seen(); await gate; await route.fulfill({ response });
      } catch (error) {
        report.faultErrors.push(String(error)); seen(); await route.abort();
      }
    };
    await page.route(origin + '/api/v1/quotes', handler);
    await save(page, 'Submitted draft'); await entered;
    try {
      assert(await saveButton(page).isDisabled());
      await title(page).fill('Typed during request');
    } finally { release(); }
    await failed(page);
    assert.match(await errorBox(page).innerText(), /新修改仍在编辑器/);
    assert.equal(await title(page).inputValue(), 'Typed during request');
    assert.equal((await readQuote(context, 'inflight')).quote.title, 'Submitted draft');
    await save(page); await saved(page);
    const result = await readQuote(context, 'inflight');
    assert.equal(result.quote.title, 'Typed during request');
    assert.equal(result.quote.version, 3); assert.equal(result.history.revisions.length, 3);
  });
  await scenario('logout-other-account-return-recovery', async ({ context, page }) => {
    // The first save has no reference catalog. Recovery must ignore only its derived availability.
    await page.route('**/staff/reference-prices', route => route.abort());
    await openQuote(page, 'account'); await dropSave(page, true);
    await save(page, 'Account A pending'); await failed(page);
    await closeDraft(page); await page.locator('#logout-button').click();
    await page.locator('#login-page').waitFor({ state: 'visible' }); await login(page, 'b');
    await page.waitForLoadState('networkidle');
    assert.equal(await editor(page).count(), 0);
    assert.equal((await pending(page))[0].key, 'boten_quote_pending:' + fixture.users.a.id);
    assert.equal(await page.locator(`[data-edit-quote="${fixture.quotes.account.id}"]`).count(), 0);
    await page.locator('#logout-button').click(); await page.locator('#login-page').waitFor({ state: 'visible' });
    await page.unroute('**/staff/reference-prices');
    await login(page, 'a'); await editor(page).waitFor();
    await page.waitForFunction(() => {
      const items = JSON.parse(document.querySelector('[name=quote_items_state]').value);
      return ['snapshot_only', 'missing'].includes(items[0].availability);
    });
    assert.equal(await title(page).inputValue(), 'Account A pending');
    await save(page); await saved(page);
    const result = await readQuote(context, 'account');
    assert.equal(result.quote.version, 2); assert.equal(result.history.revisions.length, 2);
    assert.deepEqual(await pending(page), []);
  });
  assert.deepEqual(report.pageErrors, []);
  assert.deepEqual(report.unexpectedExternalRequests, []);
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (browser) await browser.close();
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2));
});

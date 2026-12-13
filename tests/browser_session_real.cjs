const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = new URL(process.env.BOTEN_E2E_SITE_ORIGIN);
assert.equal(origin.protocol, 'http:');
assert.equal(origin.hostname, '127.0.0.1');
const fixturePath = process.env.BOTEN_E2E_FIXTURE;
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const data = path.dirname(fixturePath);
const output = process.env.BOTEN_E2E_OUTPUT;
const cookieName = '__Host-benchshop_session';
const staffCookieName = '__Host-benchshop_staff_session';
const report = [];

async function openBrowser(label, viewport) {
  const context = await chromium.launchPersistentContext(path.join(data, label), {
    channel: 'msedge', headless: true, viewport, serviceWorkers: 'block',
  });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
  return context;
}

async function cookieExpiry(page, sessionCookie = cookieName) {
  const cookie = (await page.context().cookies()).find(({ name }) => name === sessionCookie);
  assert(cookie?.httpOnly && cookie?.secure);
  assert.equal(cookie.sameSite, 'Lax');
  assert.equal(await page.evaluate(name => document.cookie.includes(name), sessionCookie), false);
  assert.equal(await page.evaluate(() => Object.keys(sessionStorage).some(key => /^boten_(user|admin)_token$/.test(key))), false);
  return cookie.expires;
}

function expireAccount(user) {
  const database = path.join(data, 'test.db');
  execFileSync(process.env.BOTEN_E2E_PYTHON, ['-c', [
    'import sqlite3, sys',
    'with sqlite3.connect(sys.argv[1]) as db:',
    '    assert db.execute("UPDATE sessions SET expires_at=? WHERE user_id=?", ("2000-01-01T00:00:00+00:00", sys.argv[2])).rowcount > 0',
  ].join('\n'), database, user.id]);
}

async function loginCustomer(page) {
  await page.goto(new URL('/?auth=login', origin).href);
  await page.locator('#auth-tab-email').click();
  await page.locator('#auth-email').fill(fixture.users.customer.email);
  await page.locator('#auth-password').fill(fixture.password);
  await page.locator('#auth-submit').click();
  await page.locator('#auth-dialog').waitFor({ state: 'hidden' });
}

async function verifyCustomer(label, viewport) {
  const profile = new URL('/account/#profile', origin).href;
  let context = await openBrowser(`${label}-customer`, viewport);
  try {
    let page = context.pages()[0];
    await loginCustomer(page);
    const expires = await cookieExpiry(page);
    assert(Math.abs(expires - Date.now() / 1000 - 86400) < 15);
    await context.close();
    context = await openBrowser(`${label}-customer`, viewport);
    page = context.pages()[0];
    await page.goto(origin.href);
    await page.waitForFunction(name => document.querySelector('#account-label').textContent === name, fixture.users.customer.display_name);
    await page.route('**/api/v1/auth/profile', route => route.fulfill({ status: 503, json: {} }));
    await page.goto(profile);
    await page.locator('#profile-load-error').waitFor();
    assert.equal(await cookieExpiry(page), expires);
    await page.unroute('**/api/v1/auth/profile');
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await page.waitForFunction(name => document.querySelector('#profile-display-name').value === name, fixture.users.customer.display_name);
    assert.equal(await cookieExpiry(page), expires);
    expireAccount(fixture.users.customer);
    await page.reload();
    await page.locator('#auth-dialog[open]').waitFor();
    assert.equal(new URL(page.url()).pathname, '/');
    report.push({ viewport, customer: 'persistent browser restart, no renewal, 503 recovery, expired session rejected' });
  } finally { await context.close(); }
}

async function verifyStaff(label, viewport) {
  const quotes = new URL('/admin/#quotes', origin).href;
  let context = await openBrowser(`${label}-staff`, viewport);
  try {
    let page = context.pages()[0];
    await page.goto(quotes);
    await page.locator('#login-identifier').fill(fixture.users.a.email);
    await page.locator('#login-password').fill(fixture.password);
    await page.locator('#login-form button[type=submit]').click();
    await page.locator('#admin-app').waitFor();
    const expires = await cookieExpiry(page, staffCookieName);
    const customer = await context.newPage();
    await loginCustomer(customer);
    await cookieExpiry(customer);
    await context.close();
    context = await openBrowser(`${label}-staff`, viewport);
    page = context.pages()[0];
    await page.goto(quotes);
    await page.locator('#admin-app').waitFor();
    assert.equal(await cookieExpiry(page, staffCookieName), expires);
    const quote = fixture.quotes[label === 'desktop' ? 'conflict' : 'committed'];
    await page.locator(`[data-edit-quote="${quote.id}"]`).click();
    const editor = page.locator('.quote-editor-dialog[open]');
    const title = editor.locator('[name=title]');
    const quantity = editor.locator('.quote-qty-input').first();
    const save = editor.locator('button[value=save]');
    const editedTitle = `REQ-026 ${label}`;
    await title.fill(editedTitle);
    await quantity.fill('3');
    await context.setOffline(true);
    await save.click();
    await editor.locator('.quote-editor-error').waitFor();
    await page.waitForFunction(() => !document.querySelector('.quote-editor-dialog')?.dataset.savePending);
    assert.equal(await title.inputValue(), editedTitle);
    assert.equal(await quantity.inputValue(), '3');
    assert.equal(await page.locator('#admin-session-dialog').evaluate(node => node.open), false);
    await context.setOffline(false);
    assert.equal(await cookieExpiry(page, staffCookieName), expires);
    await save.click();
    await editor.waitFor({ state: 'detached' });
    await page.locator(`[data-edit-quote="${quote.id}"]`).click();
    assert.equal(await title.inputValue(), editedTitle);
    assert.equal(await quantity.inputValue(), '3');
    const afterExpiryTitle = `${editedTitle} reauth`;
    await title.fill(afterExpiryTitle);
    expireAccount(fixture.users.a);
    await save.click();
    const reauth = page.locator('#admin-session-dialog[open]');
    await reauth.waitFor();
    assert.equal(await title.inputValue(), afterExpiryTitle);
    assert.equal(await quantity.inputValue(), '3');
    assert.equal(await reauth.locator('#login-identifier').inputValue(), fixture.users.a.email);
    assert.equal(await reauth.locator('#login-identifier').evaluate(node => node.readOnly), true);
    await page.screenshot({ path: path.join(output, `${label}-quote-reauth.png`) });
    await reauth.locator('#login-password').fill(fixture.password);
    await reauth.locator('button[type=submit]').click();
    await reauth.waitFor({ state: 'hidden' });
    assert.equal(await title.inputValue(), afterExpiryTitle);
    await save.click();
    await editor.waitFor({ state: 'detached' });
    const saved = await page.evaluate(async (id) => {
      const response = await fetch(`/api/v1/quotes/${id}`, { headers: { 'X-BenchShop-Session': 'staff' } });
      return { status: response.status, quote: await response.json() };
    }, quote.id);
    assert.equal(saved.status, 200);
    assert.equal(saved.quote.title, afterExpiryTitle);
    assert.equal(saved.quote.items[0].quantity, 3);
    assert.equal(Number(saved.quote.total_price), 60);
    await page.locator('#logout-button').evaluate(button => button.click());
    await page.locator('#login-page').waitFor();
    assert.equal((await context.cookies()).some(({ name }) => name === staffCookieName), false);
    await page.reload();
    await page.locator('#login-page').waitFor();
    await page.goto(new URL('/account/#profile', origin).href);
    await page.waitForFunction(name => document.querySelector('#profile-display-name').value === name, fixture.users.customer.display_name);
    report.push({ viewport, staff: 'browser restart, fixed expiry, offline save, same-account reauth, draft saved, independent customer still signed in after staff logout' });
  } finally { await context.close(); }
}

(async () => {
  for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 393, height: 780 }]]) {
    await verifyCustomer(label, viewport);
    await verifyStaff(label, viewport);
  }
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  fs.writeFileSync(path.join(output, 'session-checks.json'), JSON.stringify(report, null, 2));
});

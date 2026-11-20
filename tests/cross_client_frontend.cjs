// Behavior checks with an isolated JS context; no browser or API traffic.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

async function main() {
  const context = vm.createContext({
    window: {}, document: { getElementById: () => ({ innerHTML: 'Share', dataset: {} }) },
    localStorage: { getItem: () => 'en' }, console, clearTimeout() {}, setTimeout() {},
  });
  for (const file of ['cart.js', 'catalog-marketplace.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps/web/js', file), 'utf8'), context);
  }
  await vm.runInContext(`(async () => {
    const sent = [];
    allCartItems = () => [{id: 'one', item_type: 'tool'}];
    setCartStatus = () => {};
    renderCartActions = () => {};
    showShareResult = () => {};
    authRequest = async (url, options) => {
      if (url.startsWith('/customer/')) return {quota: {limited: true, remaining: 0, used: 10, limit: 10}};
      sent.push(JSON.parse(options.body));
      return {code: '123456', reused: true};
    };
    await shareCart(allCartItems(), 'A');
    globalThis.shareRequests = sent;
  })()`, context);
  assert.equal(context.shareRequests.length, 1, 'full quota must reach server for reuse');
  assert.equal(context.shareRequests[0].reuse_existing, true);
  assert.equal(context.shareRequests[0].note, 'A');
  const [pdfTest, quantityTest] = await Promise.allSettled([
    verifyDirectPdf(context),
    verifyQuantityConflict(vm.createContext({
      window: {}, localStorage: {getItem: () => 'en'}, console,
    })),
  ]);
  for (const result of [pdfTest, quantityTest]) {
    if (result.status === 'rejected') throw result.reason;
  }
  console.log('Cross-client frontend: full-quota share reuse, direct PDF retry and quantity conflict passed');
}

async function verifyDirectPdf(context) {
  await vm.runInContext(`(async () => {
    const exports = [];
    window.crypto = {randomUUID: () => 'persisted-pdf-key'};
    globalThis.CATALOG_API_BASE = '';
    globalThis.USER_TOKEN_KEY = 'test';
    globalThis.currentUser = {id: 'qa'};
    globalThis.sessionStorage = {getItem: () => 'test'};
    globalThis.URL = {createObjectURL: () => 'blob:test', revokeObjectURL() {}};
    document.body = {appendChild() {}};
    document.createElement = () => ({click() {}, remove() {}});
    authRequest = async () => { throw new Error('Direct export must not create a share'); };
    globalThis.fetch = async (url, options) => {
      exports.push({url, method: options.method, body: JSON.parse(options.body)});
      return exports.length === 1 ? {ok: false, status: 503, json: async () => ({detail: 'retry'})}
        : {ok: true, blob: async () => ({}), headers: {get: () => null}};
    };
    await exportCartPdf(allCartItems(), 'A');
    await exportCartPdf(allCartItems(), 'A');
    globalThis.pdfResults = {exports, cleared: cartPdfAttempt === null};
  })()`, context);
  const [first, second] = context.pdfResults.exports;
  assert.equal(context.pdfResults.exports.length, 2);
  assert.equal(first.url, '/api/v1/cart/export/pdf');
  assert.equal(first.method, 'POST');
  assert.equal(first.body.items[0].id, 'one');
  assert.equal(first.body.note, 'A');
  assert.equal(first.body.idempotency_key, 'persisted-pdf-key');
  assert.deepEqual(second, first);
  assert.equal(context.pdfResults.cleared, true);
}

async function verifyQuantityConflict(context) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps/web/js/catalog-marketplace.js'), 'utf8'), context);
  await vm.runInContext(`(async () => {
    const requests = [];
    const statuses = [];
    let refreshed = 0;
    setMarketplaceStatus = (...status) => statuses.push(status);
    renderCatalogMarketplace = () => {};
    window.getCatalogCartSnapshot = (type) => type === 'tools' ? [{id: 'row', optionId: 'tool', version: 4, quantity: 1}] : [];
    window.refreshCatalogCartOnly = async () => { refreshed++; };
    catalogMarketplaceState.type = 'tools';
    await stageMarketplaceQuantity('tool', 3);
    authRequest = async (url, options) => {
      requests.push(JSON.parse(options.body));
      catalogMarketplaceState.type = 'accessories';
      await stageMarketplaceQuantity('tool', 4);
      throw new Error('version conflict');
    };
    catalogMarketplaceState.type = 'accessories';
    await updateMarketplaceCart();
    const requestsOnOtherTab = requests.length;
    catalogMarketplaceState.type = 'tools';
    await updateMarketplaceCart();
    globalThis.quantityResults = {requests, refreshed, requestsOnOtherTab, statuses, pending: catalogMarketplaceState.pendingQuantities.size};
  })()`, context);
  assert.equal(context.quantityResults.requests.length, 1);
  assert.equal(context.quantityResults.requests[0].expected_versions.row, 4);
  assert.equal(context.quantityResults.requests[0].quantity, 3);
  assert.equal(context.quantityResults.requestsOnOtherTab, 0);
  assert.equal(context.quantityResults.refreshed, 1);
  assert.equal(context.quantityResults.pending, 0, 'queued intent must not overwrite after a conflict');
  const [message, kind, type] = context.quantityResults.statuses.at(-1);
  assert.match(message, /Updated 0 of 1.*version conflict/);
  assert.equal(kind, 'error');
  assert.equal(type, 'tools');
}
main().catch(error => { console.error(error); process.exitCode = 1; });

// Isolated presentation checks: run the real catalog renderer without API traffic.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
for (const language of ['zh', 'en']) {
  const nodes = new Map();
  for (const id of ['catalog-product-grid', 'catalog-marketplace-empty', 'catalog-marketplace-panel',
    'catalog-results-count', 'catalog-clear-filters', 'catalog-marketplace-search', 'catalog-type-tabs']) {
    nodes.set(id, { hidden: false, textContent: '', innerHTML: '', value: '', events: {},
      setAttribute() {}, querySelectorAll: () => [],
      append(...children) { this.children = children; },
      addEventListener(name, handler) { this.events[name] = handler; },
      focus() { this.focused = true; } });
  }
  const currentUser = { id: 'directory-test' };
  const context = vm.createContext({ currentUser, subscribeAuth: listener => listener(currentUser),
    document: { getElementById: id => nodes.get(id) || null, addEventListener() {},
      createElement: () => ({ addEventListener() {} }) },
    localStorage: { getItem: () => language }, window: { addEventListener() {},
      botenAssetUrl: value => value, normalizeCatalogCode: value => value,
      catalogDisplayName: value => value } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps/web/js/language.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps/web/js/catalog-marketplace.js'), 'utf8'), context);
  vm.runInContext(`initCatalogMarketplace(); catalogMarketplaceState.items = [
    {id:'a', code:'BTK-1', name:'Injector tool', category_id:'tools', category_name:'Tools', description:''},
    {id:'b', code:'BTA-2', name:'Adapter', category_id:'parts', category_name:'Parts', description:''}];
    catalogMarketplaceState.query = 'missing'; renderCatalogMarketplace();`, context);
  assert.equal(nodes.get('catalog-results-count').textContent, language === 'en' ? '0 / 2 products' : '0 / 2 件商品');
  assert.match(nodes.get('catalog-marketplace-empty').textContent, language === 'en' ? /No matching/ : /没有匹配/);
  assert.equal(nodes.get('catalog-clear-filters').hidden, false);
  nodes.get('catalog-marketplace-search').value = 'missing';
  nodes.get('catalog-clear-filters').events.click();
  assert.equal(nodes.get('catalog-marketplace-search').value, '');
  assert.equal(nodes.get('catalog-marketplace-search').focused, true);
  assert.equal(nodes.get('catalog-clear-filters').hidden, true);
  assert.equal(nodes.get('catalog-marketplace-empty').hidden, true);
  assert.match(nodes.get('catalog-product-grid').innerHTML, /BTK-1/);
  assert.match(nodes.get('catalog-product-grid').innerHTML, /BTA-2/);
  vm.runInContext("catalogMarketplaceState.category = 'tools'; renderCatalogMarketplace();", context);
  assert.match(nodes.get('catalog-results-count').textContent, /^1 \/ 2 /);
  assert.doesNotMatch(nodes.get('catalog-product-grid').innerHTML, /BTA-2/);
  nodes.get('catalog-clear-filters').events.click();
  assert.match(nodes.get('catalog-product-grid').innerHTML, /BTA-2/);
  vm.runInContext("catalogMarketplaceState.items = []; renderCatalogMarketplace();", context);
  assert.equal(nodes.get('catalog-marketplace-empty').textContent, language === 'en' ? 'No products available' : '暂无商品');
  vm.runInContext("catalogMarketplaceState.loading = true; renderCatalogMarketplace();", context);
  assert.equal(nodes.get('catalog-results-count').hidden, true);
  assert.equal(nodes.get('catalog-marketplace-empty').hidden, false);
  assert.match(nodes.get('catalog-marketplace-empty').textContent, language === 'en' ? /Loading/ : /加载/);
  vm.runInContext("catalogMarketplaceState.loading = false; catalogMarketplaceState.loadError = 'Synthetic load failure'; renderCatalogMarketplace();", context);
  assert.ok(nodes.get('catalog-results-count').hidden);
  assert.equal(nodes.get('catalog-marketplace-empty').hidden, false);
  assert.equal(nodes.get('catalog-marketplace-empty').textContent, 'Synthetic load failure');
  assert.match(nodes.get('catalog-marketplace-empty').children[1].textContent, language === 'en' ? /Retry/ : /重试/);
}
console.log('Catalog directory: bilingual filtering, reset, empty and loading states passed.');

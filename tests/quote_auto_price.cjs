const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('apps/web/admin/admin.js', 'utf8');
const start = source.indexOf('function autoPriceQuoteItems(');
assert(start >= 0, 'automatic adapter pricing must exist');
// HTTP NAS pages have getRandomValues, but no secure-context randomUUID.
const context = vm.createContext({crypto:{getRandomValues:array=>require('node:crypto').webcrypto.getRandomValues(array)}});
vm.runInContext(source.slice(source.indexOf('function toFiniteNumber('), source.indexOf('function toPositiveInteger(')), context);
vm.runInContext(source.slice(start, source.indexOf('\nasync function openQuoteEditor(', start)), context);
const price = (items, currency='CNY', catalog={products:[],options:[]}) =>
  JSON.parse(JSON.stringify(context.autoPriceQuoteItems(items, catalog, currency)));
if(process.argv.includes('--json')) {
  const input=JSON.parse(fs.readFileSync(0,'utf8'));
  process.stdout.write(JSON.stringify(price(input.items,input.currency,input.catalog)));
  process.exit(0);
}
const device = (model='CR1016', key='d1') => ({kind:'product',code:model,device_key:key,line_id:key,quantity:1,price:1000,price_cny:1000,price_usd:100});
const option = (id, qty, cny, category='heui', parent='d1') => ({kind:'option',source_id:id,line_id:id,parent_device_key:parent,category_id:category,quantity:qty,price:cny,reference_price:cny,price_cny:cny,price_usd:cny/10});
const sum = items => items.reduce((a,x)=>a+x.price*x.quantity,0);
for (const [category,model,cap] of [['heui','CR318S',2],['heui','CR318H',2],['heui','CR1016',2],['eui-eup','CR1016',10],['eui-eup','CR518',10],['eui-eup','BT618',10]]) {
  for (const qty of [cap-1,cap,cap+1]) {
    const input=[device(model),option('a',qty,20,category)];
    const result=price(input);
    assert.equal(result.items.filter(x=>x.kind==='option').reduce((s,x)=>s+x.quantity,0),qty);
    assert.equal(sum(result.items),1000+Math.max(0,qty-cap)*20);
    assert.equal(result.free,Math.min(qty,cap));
    assert.deepEqual(price(result.items).items,result.items,'repeated pricing preserves IDs, quantities, prices');
    assert.equal(input[1].price,20,'calculation must not mutate the input');
  }
}
let input=[device(),option('expensive',2,40),option('cheap',3,10),option('eui',11,5,'eui-eup'),device('CR1016','d2'),option('other',3,15,'heui','d2')];
let result=price(input);
assert.equal(result.items.find(x=>x.source_id==='expensive').price,40);
assert.equal(result.items.filter(x=>x.auto_price_role==='free').reduce((s,x)=>s+x.quantity,0),14);
assert.deepEqual(result.items.filter(x=>x.source_id==='cheap').map(x=>[x.quantity,x.price]),[[2,0],[1,10]]);
assert.equal(sum(result.items),1000+80+10+5+1000+15);
const partial=result.items.filter(x=>x.source_id==='cheap');
partial[0].quantity=1;
assert.equal(price(result.items).items.filter(x=>x.source_id==='cheap').reduce((s,x)=>s+x.quantity,0),2);
const manual=[device(),{...option('manual',1,5),price:4,price_overridden:true},option('normal',2,10)];
result=price(manual);
assert.equal(result.items.find(x=>x.source_id==='manual').price,4);
assert.equal(result.items.find(x=>x.source_id==='normal'&&x.auto_price_role==='free').quantity,1,'manual selections consume allocated quota');
assert.equal(result.manual,1);
let split=price([device(),option('a',3,10)]).items;
split.find(x=>x.auto_price_role==='charged').price=8;
split.find(x=>x.auto_price_role==='charged').price_overridden=true;
assert.deepEqual(price(split).items,split,'one manual member freezes its whole automatic group');
const usdItems=[device(),option('a',2,10),{...option('b',2,20),price_usd:0.5}];
assert.equal(price(usdItems,'USD').items.find(x=>x.source_id==='b').price,0,'sort by selected currency');
assert.equal(price(usdItems,'CNY').items.find(x=>x.source_id==='a').price,0);
for(const model of ['CR10160','XCR1016','CR318','BT618X']) assert.equal(price([device(model),option('a',2,20)]).free,0);
assert.equal(price([device('BOTEN CR1016'),option('a',2,20)]).free,2);
assert.equal(price([device(),option('ext',2,20,'extension')]).free,0);
assert.equal(price([device(),{...option('tool',2,20),kind:'tool'}]).free,0);
const unknown={kind:'option',source_id:'unknown',parent_device_key:'d1',category_id:'heui',quantity:3,price:7};
assert.equal(price([device(),unknown]).items[1].price,7,'missing reference keeps draft price');
assert.equal(price([device(),unknown]).free,0);
const catalog={products:[],options:[{id:'unknown',category_id:'heui',price:7,price_usd:1}]};
assert.equal(price([device(),{...unknown,category_id:undefined}], 'CNY',catalog).free,2);
const ties=price([device(),option('first',2,10),option('second',2,10)]);
assert.equal(ties.items.find(x=>x.source_id==='first').price,0);
const snapshotItems=[device(),option('a',3,20)];
const changedCatalog={products:[{id:'CR1016',base_price:9999,price_usd:999}],options:[{id:'a',category_id:'heui',price:99,price_usd:9}]};
assert.deepEqual(price(snapshotItems,'CNY',changedCatalog).items.map(x=>[x.quantity,x.price]),[[1,1000],[2,0],[1,20]],'CNY snapshot overrides changed catalog');
assert.deepEqual(price(snapshotItems,'USD',changedCatalog).items.map(x=>[x.quantity,x.price]),[[1,100],[2,0],[1,2]],'USD snapshot overrides changed catalog');
const switchable = [{...device(),locked:true}, {kind:'surcharge',locked:true,price:0,price_cny:0,price_usd:73.25}];
const inUsd = context.repriceQuoteItems(switchable,changedCatalog,'USD').items;
assert.equal(inUsd[0].price,100);
assert.equal(inUsd[1].price,73.25);
const backInCny = context.repriceQuoteItems(inUsd,changedCatalog,'CNY').items;
assert.equal(backInCny[0].price,1000);
assert.equal(backInCny[1].price,0,'the explicit free CNY surcharge must replace the USD surcharge');
assert.equal(context.repriceQuoteItems([{...inUsd[1],price_cny:null}],changedCatalog,'CNY').items[0].price,73.25);
const missingUsd=price([device(),{...option('a',2,10),price_usd:null},option('b',2,20)]).items;
assert.deepEqual(price(missingUsd,'USD').items.slice(1),missingUsd.slice(1),'missing currency reference must not grant a second allowance beside retained gifts');
const frozen=price([device(),option('a',3,20)]).items;
frozen[2].price=17; frozen[2].price_overridden=true;
const withCheaper=price([...frozen,option('new-cheaper',2,10)]);
assert.equal(withCheaper.items.filter(x=>x.auto_price_role==='free'&&x.price===0).reduce((s,x)=>s+x.quantity,0),2,'preserved manual-group gifts reserve the quota before new selections');
let resized=price([device(),option('a',3,20)]).items;
resized[2].quantity=4;
assert.deepEqual(price(resized).items.slice(1).map(x=>[x.quantity,x.price]),[[2,0],[4,20]]);
resized=resized.filter(x=>x.auto_price_role!=='free');
assert.deepEqual(price(resized).items.slice(1).map(x=>[x.quantity,x.price]),[[2,0],[2,20]],'deleting a free row removes only its visible quantity');
assert.throws(()=>price([device(),option('a',3,20),...Array.from({length:998},(_,i)=>option('extra'+i,1,1,'other'))]),/1000/);
console.log('PASS adapter thresholds, low-price priority, two currencies, device/category isolation, split/repeat, edits, missing prices and manual protection');

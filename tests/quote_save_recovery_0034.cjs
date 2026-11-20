// Execute the real recovery functions with isolated storage and API responses.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../apps/web/admin/admin.js'), 'utf8');
const start = source.indexOf('function pendingQuoteStorageKey(');
const end = source.indexOf('\nfunction quoteEditorIsDirty(', start);
assert(start >= 0 && end > start, 'recovery function boundaries must exist');
const plain = value => JSON.parse(JSON.stringify(value));
const payload = { title: 'Original', items: [{ name: 'Tool', price: 20 }] };
const committed = { id: 'quote-one', version: 2 };
function setup(api) {
  const storage = new Map();
  let counter = 0;
  const context = vm.createContext({ state: { user: { id: 'a' } }, sessionGeneration: 1,
    crypto: { randomUUID: () => `request-${++counter}` }, api,
    sessionStorage: { getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) } });
  vm.runInContext(source.slice(start, end), context);
  return { context, storage, save: (...args) => context.saveQuoteWithRecovery(...args) };
}
function pending(env, value = payload) {
  env.storage.set('boten_quote_pending:a', JSON.stringify({ payload: { ...value, idempotency_key: 'old-request' } }));
}
async function main() {
  // An ambiguous transport failure preserves an immutable request even if the editor changes.
  let env = setup(async () => { throw new Error('network lost'); });
  const draft = plain(payload);
  await assert.rejects(env.save(draft), /network lost/);
  draft.items[0].price = 99;
  assert.equal(JSON.parse(env.storage.get('boten_quote_pending:a')).payload.items[0].price, 20);

  // A completed receipt resolves the pending save without posting a duplicate.
  const calls = [];
  env = setup(async (url, options) => { calls.push([url, options]); return { status: 'completed', quote: committed }; });
  pending(env);
  assert.deepEqual(plain(await env.save(payload)), committed);
  assert.equal(calls.length, 1);
  assert(calls[0][0].endsWith('/old-request'));
  assert.equal(env.storage.size, 0);

  // A missing receipt replays the original key/body before sending a new edited version.
  const posts = [];
  env = setup(async (url, options) => {
    if (!options) throw Object.assign(new Error('not found'), { status: 404 });
    posts.push(JSON.parse(options.body));
    return { ...committed, version: posts.length + 1 };
  });
  pending(env);
  const recovered = [];
  await env.save({ ...payload, title: 'Edited' }, result => recovered.push(result.id));
  assert.deepEqual(posts[0], { ...payload, idempotency_key: 'old-request' });
  assert.equal(posts[1].quote_id, committed.id);
  assert.equal(posts[1].version, 2);
  assert.equal(posts[1].title, 'Edited');
  assert.notEqual(posts[1].idempotency_key, 'old-request');
  assert.deepEqual(recovered, ['quote-one']);

  // Only definite rejections clear the pending operation; rate limits/timeouts remain retryable.
  for (const status of [409, 422, 408, 429, 500]) {
    env = setup(async () => { throw Object.assign(new Error('rejected'), { status }); });
    await assert.rejects(env.save(payload), /rejected/);
    assert.equal(env.storage.has('boten_quote_pending:a'), [408, 429, 500].includes(status));
  }
  // Recovery must not cross accounts or overwrite another pending document.
  env = setup(async () => { assert.fail('different pending document must not call API'); });
  pending(env, { ...payload, quote_id: 'different' });
  await assert.rejects(env.save(payload), /另有保存结果/);
  assert.equal(env.storage.size, 1);
  env.context.state.user.id = 'b';
  assert.equal(env.context.readPendingQuoteOperation(), null);

  env = setup(async () => { env.context.sessionGeneration += 1; return committed; });
  await assert.rejects(env.save(payload), /登录状态已变化/);
  assert.equal(env.storage.size, 1);
  env = setup(async () => ({ id: 'incomplete' }));
  await assert.rejects(env.save(payload), /报价保存结果不完整/);
  assert.equal(env.storage.size, 1);
  console.log('PASS quote save recovery: immutable retry, receipts, edited drafts, rejection classes, account/session isolation, incomplete responses');
}
main().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {webcrypto} = require("node:crypto");

const context = vm.createContext({crypto: webcrypto});
vm.runInContext(fs.readFileSync("apps/web/admin/quote-catalog.js", "utf8"), context);

async function main() {
  let failAccessory = true;
  const calls = [];
  const session = context.quoteCatalogSession({
    catalog: {options: []}, devices: [], currency: "USD", language: "zh",
    requestLines: async body => {
      calls.push(body);
      if (body.kind === "accessory" && failAccessory) throw new Error("catalog unavailable");
      return {items: [{kind: body.kind, source_id: body.option_id, quantity: body.quantity, price: 20}]};
    },
  });
  const existing = Object.freeze({kind: "tool", source_id: "t", line_id: "saved-tool",
    quantity: 2, price: 13, price_overridden: true});
  const original = Object.freeze([existing]);
  const batch = [{kind: "tool", option_id: "t", quantity: 3}, {kind: "accessory", option_id: "a", quantity: 1}];
  await assert.rejects(session.apply(original, batch), /catalog unavailable/);
  assert.equal(existing.quantity, 2, "a later catalog error cannot commit an earlier selection");
  failAccessory = false;
  const updated = await session.apply(original, batch);
  assert.equal(updated[0].line_id, existing.line_id);
  assert.equal(updated[0].quantity, 5);
  assert.equal(updated[0].price, 13);
  assert.ok(updated[1].line_id && updated[1].line_id !== existing.line_id);
  assert.deepEqual(calls.map(call => call.kind), ["tool", "accessory", "accessory"]);
  assert.ok(calls.every(call => call.currency === "USD" && call.language === "zh"));
  await assert.rejects(session.apply(original, [{kind: "tool", option_id: "t", quantity: 99998}]), /99999/);
  assert.equal(existing.quantity, 2);
  console.log("PASS quote picker applies complete batches, retries failures and preserves manual prices and row IDs");
}

main().catch(error => { console.error(error); process.exitCode = 1; });

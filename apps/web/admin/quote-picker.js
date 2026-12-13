/* global escapeHtml, catalogDisplayName, normalizeCatalogCode, quoteDraftKey */
window.openQuoteProductPicker = function openQuoteProductPicker({
  catalog, devices = [], currency, lang, targetDeviceKey, loadProduct, previewDevice, onApply
}) {
  const copy = (zh, en) => lang === "en" ? en : zh;
  const esc = escapeHtml;
  const products = new Map(catalog.products.map(product => [product.id, product]));
  const field = (record, key) => lang === "en" ? record[key + "_en"] || record[key] : record[key] || record[key + "_en"];
  const model = product => field(product, "name") || product.id;
  const cleanSearch = value => String(value || "").normalize("NFKC").toLowerCase().replace(/[\s·_-]+/g, "");
  const productWords = p => [p.id, p.name, p.name_en, p.title_name, p.title_name_en];
  const groups = [
    ["all", copy("全部", "All")], ["device", copy("设备", "Devices")],
    ["kit", copy("套件与选配", "Kits & options")], ["tool", copy("工具", "Tools")], ["accessory", copy("附件", "Accessories")]
  ];
  const records = catalog.products.map(p => ({ record: p, type: "device", words: productWords(p) }));
  for (const record of catalog.options) {
    const type = {optional: "kit", tools: "tool", accessories: "accessory"}[record.catalog_type];
    if (!type || (type === "kit" && ["motor", "voltage", "channel"].includes(record.category_id))) continue;
    const models = (record.product_ids || []).map(id => products.get(id)).filter(Boolean);
    if (type === "kit" && !models.length) continue;
    records.push({record, type, models, words: [record.id, record.code, record.name, record.name_en,
      record.category_name, record.category_name_en, ...models.flatMap(productWords)]});
  }
  records.forEach(entry => { entry.search = entry.words.map(cleanSearch); });
  const scopedDevice = targetDeviceKey && devices.find(d => d.device_key === targetDeviceKey);
  let tab = scopedDevice ? "kit" : "all";
  let staged = [];
  let configuring = null;
  let applying = false;
  const choices = new Map();
  const numberFormat = new Intl.NumberFormat(lang === "en" ? "en-US" : "zh-CN", {
    style: "currency", currency, currencyDisplay: "code"
  });
  const maxQuantity = 99999;
  function formatPrice(value) {
    return value == null || value === "" || !Number.isFinite(Number(value))
      ? copy("待定价", "Price pending") : numberFormat.format(Number(value));
  }
  const editorTrigger = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.id = "quote-product-picker";
  dialog.className = "quote-product-picker";
  dialog.setAttribute("aria-labelledby", "quote-picker-title");
  dialog.innerHTML = `<div class="quote-picker-frame"><header class="quote-picker-head">
    <h2 id="quote-picker-title"></h2><button type="button" class="icon-button" data-picker-close aria-label="${copy("关闭","Close")}">×</button>
    </header><div class="quote-picker-body"><section class="quote-picker-browse">
    <div class="quote-picker-filter"><label><span>${copy("搜索目录","Search catalog")}</span><input type="search" data-picker-search
    placeholder="${copy("型号、编号或中英文名称","Model, code or Chinese / English name")}" autocomplete="off"></label>
    <div class="quote-picker-tabs" role="group" aria-label="${copy("产品分类","Product categories")}"></div></div>
    <div class="quote-picker-results" data-picker-results></div><div class="quote-picker-config" data-picker-config-panel hidden></div>
    </section><aside class="quote-picker-summary" id="quote-picker-summary" aria-labelledby="quote-picker-summary-title">
    <h3 id="quote-picker-summary-title" tabindex="-1">${copy("已选清单","Selected items")}</h3><div data-picker-staged></div></aside></div>
    <p class="quote-picker-error" role="alert" hidden></p><p class="sr-only" role="status" data-picker-status></p>
    <footer class="quote-picker-foot"><button type="button" class="button button-secondary" data-picker-summary-toggle
    aria-controls="quote-picker-summary" aria-expanded="false"></button>
    <button type="button" class="button button-secondary" data-picker-cancel>${copy("取消","Cancel")}</button>
    <button type="button" class="button button-primary" data-picker-apply>${copy("加入报价","Add to quote")}</button>
    </footer></div>`;
  const find = selector => dialog.querySelector(selector);
  const search = find("[data-picker-search]");
  const results = find("[data-picker-results]");
  const configPanel = find("[data-picker-config-panel]");
  const summary = find("[data-picker-staged]");
  const summaryToggle = find("[data-picker-summary-toggle]");
  const applyButton = find("[data-picker-apply]");
  const feedback = find(".quote-picker-error");
  const title = scopedDevice ? copy("添加随设备选配", "Add device options") : copy("添加设备或产品", "Add devices or products");
  find("#quote-picker-title").textContent = title;
  function error(message = "") { feedback.textContent = message; feedback.hidden = !message; }
  function deviceTargets() {
    const saved = devices.map(d => ({
      key: d.device_key, productId: d.source_id, seq: d.device_sequence, ids: d.optional_config_ids || []
    }));
    let next = saved.reduce((n, d) => Math.max(n, Number(d.seq) || 0), 0);
    const pending = staged.filter(entry => entry.selection.kind === "product").map(({selection: s}) => ({
      key: s.device_key, productId: s.product_id, seq: ++next, ids: s.optional_config_ids
    }));
    return [...saved, ...pending];
  }
  function deviceLabel(device) {
    const p = products.get(device.productId);
    return copy("设备 ", "Device ") + device.seq + (p ? " · " + model(p) : "");
  }
  function optionTargets(entry, targets) {
    const devicesForOption = targets.filter(d => entry.record.product_ids.includes(d.productId) && (!scopedDevice || d.key === targetDeviceKey));
    const attached = devicesForOption.map(d => ({value: "device:" + d.key, productId: d.productId, key: d.key,
      label: copy("随 ", "With ") + deviceLabel(d), exists: d.ids.includes(entry.record.id) ||
        staged.some(({selection: s}) => s.kind === "option" && s.parent_device_key === d.key && s.option_id === entry.record.id)}));
    const standalone = scopedDevice ? [] : entry.models.map(p => ({value: "model:" + p.id, productId: p.id,
      label: copy("独立套件 · 适用于 ", "Standalone kit · For ") + model(p)}));
    return [...attached, ...standalone];
  }
  function unitPrice(record, target) {
    const mapping = target && record.mappings?.find(m => m.product_id === target.productId);
    if (mapping) return formatPrice(mapping[currency === "USD" ? "price_usd" : "price_cny"]);
    const value = record[currency === "USD" ? "price_usd" : "price"];
    // A legacy catalog amount of zero has no explicit free-price confirmation.
    return formatPrice(Number(value) > 0 ? value : null);
  }
  function showResults() {
    const tokens = search.value.trim().split(/\s+/).map(cleanSearch).filter(Boolean);
    const targets = deviceTargets();
    find(".quote-picker-tabs").innerHTML = groups.filter(([id]) => !scopedDevice || id === "kit").map(([id, label]) =>
      `<button type="button" data-picker-tab="${id}" aria-pressed="${tab === id}">${label}</button>`).join("");
    const rows = records.map((entry, index) => {
      if ((tab !== "all" && entry.type !== tab) || !tokens.every(t => entry.search.some(word => word.includes(t)))) return "";
      const {record, type} = entry;
      const isDevice = type === "device";
      const code = isDevice ? model(record) : normalizeCatalogCode(record.code);
      const name = isDevice ? field(record, "title_name") : catalogDisplayName(field(record, "name"), code);
      const choice = choices.get(index) || {};
      const options = type === "kit" ? optionTargets(entry, targets) : [];
      if (type === "kit" && !options.length) return "";
      const target = options.find(t => t.value === choice.target) || options[0];
      const select = target ? `<select data-picker-target aria-label="${copy("用途与适用设备","Use and device")}">
        ${options.map(t => `<option value="${esc(t.value)}" ${target === t ? "selected" : ""}>${esc(t.label)}</option>`).join("")}</select>` : "";
      const quantity = !isDevice ? `<input type="number" data-picker-quantity aria-label="${copy("数量","Quantity")}" min="1" max="${maxQuantity}" step="1" required inputmode="numeric" value="${esc(choice.quantity ?? 1)}" ${target?.key ? "hidden" : ""}>` : "";
      return `<article class="quote-picker-row" data-picker-index="${index}" data-picker-row="${esc(record.id)}">
        <div class="quote-picker-identity">${code ? `<b>${esc(code)}</b>` : ""}<strong>${esc(name || code)}</strong>
        <small>${esc(isDevice ? copy("整机", "Device") : field(record, "category_name"))}</small></div>
        <div class="quote-picker-price"><span data-picker-price>${esc(isDevice ? copy("按配置定价","Price by configuration") : unitPrice(record, target))}</span>
        <span class="quote-picker-selected-count" data-picker-count hidden></span></div>
        <div class="quote-picker-row-actions">${select}${quantity}<button class="table-action" type="button"
        ${isDevice ? "data-picker-configure" : "data-picker-add"} ${target?.exists ? "disabled" : ""}>
        ${isDevice ? copy("配置设备","Configure") : target?.exists ? copy("已选择","Selected") : copy("选择","Select")}</button></div></article>`;
    }).join("");
    results.innerHTML = rows || `<p class="quote-picker-empty">${copy("没有匹配的目录项目", "No matching catalog items")}</p>`;
    syncRowCounts();
  }
  function syncRowCounts() {
    const counts = new Map();
    for (const {selection: s} of staged) {
      const key = s.kind === "product" ? "device:" + s.product_id : "option:" + s.option_id;
      counts.set(key, (counts.get(key) || 0) + (s.quantity ?? 1));
    }
    for (const row of results.querySelectorAll("[data-picker-index]")) {
      const {type, record} = records[Number(row.dataset.pickerIndex)];
      const count = counts.get((type === "device" ? "device:" : "option:") + record.id);
      const label = row.querySelector("[data-picker-count]");
      label.hidden = !count;
      if (count) label.textContent = copy("已选 × ", "Selected × ") + count;
    }
  }
  function selectedDetails(entry, targets) {
    const s = entry.selection;
    if (s.kind === "product") return [deviceLabel(targets.find(d => d.key === s.device_key)), entry.detail, entry.price].filter(Boolean);
    if (s.kind === "option") return [copy("随 ", "With ") + deviceLabel(targets.find(d => d.key === s.parent_device_key)), entry.price];
    if (s.kind === "standalone_kit") return [copy("独立套件 · 适用于 ", "Standalone kit · For ") + model(products.get(s.product_id)), entry.price];
    return [entry.price];
  }
  function syncActions() {
    applyButton.disabled = applying || !staged.length || staged.some(({selection: s}) => s.quantity === null);
    summaryToggle.textContent = dialog.classList.contains("show-summary") ? copy("返回目录","Back to catalog") : copy(`已选（${staged.length}）`, `Selected (${staged.length})`);
  }
  function renderStaged() {
    const targets = deviceTargets();
    summary.innerHTML = staged.map((entry, i) => {
      const s = entry.selection;
      const canAdjust = ["standalone_kit", "tool", "accessory"].includes(s.kind);
      return `<div class="quote-picker-staged-row"><strong>${esc(entry.name)}</strong>
        <small>${selectedDetails(entry, targets).map(esc).join(" · ")}</small><div>
        ${canAdjust ? `<label>${copy("数量","Qty")}<input type="number" min="1" max="${maxQuantity}" step="1" inputmode="numeric" required data-picker-staged-quantity="${i}" value="${esc(s.quantity ?? "")}"></label>` : ""}
        <button type="button" class="table-action" data-picker-remove="${i}" aria-label="${esc(copy("移除 ","Remove ") + entry.name)}">${copy("移除","Remove")}</button></div></div>`;
    }).join("") || `<p class="quote-picker-empty">${copy("还没有选择项目","No items selected")}</p>`;
    syncActions();
  }
  function setSummary(open) {
    dialog.classList.toggle("show-summary", open);
    summaryToggle.setAttribute("aria-expanded", String(open));
    syncActions();
    (open ? find("#quote-picker-summary-title") : summaryToggle).focus({preventScroll: true});
  }
  function leaveConfig() {
    if (!configuring) return;
    const index = configuring.index;
    configuring = null;
    configPanel.replaceChildren();
    configPanel.hidden = true;
    summary.inert = false;
    find(".quote-picker-filter").hidden = results.hidden = false;
    find(".quote-picker-foot").hidden = false;
    find("#quote-picker-title").textContent = title;
    showResults();
    results.querySelector(`[data-picker-index="${index}"] [data-picker-configure]`)?.focus();
  }
  async function configure(index) {
    error();
    const product = records[index].record;
    const view = configuring = {index};
    summary.inert = true;
    find(".quote-picker-filter").hidden = results.hidden = true;
    find(".quote-picker-foot").hidden = true;
    configPanel.hidden = false;
    find("#quote-picker-title").textContent = copy("配置设备 · ", "Configure · ") + model(product);
    configPanel.innerHTML = `<button type="button" class="table-action" data-picker-back>${copy("返回目录","Back to catalog")}</button>
      <p role="status">${copy("正在读取配置…","Loading configuration…")}</p>`;
    find("[data-picker-back]").focus();
    try {
      const snapshot = await loadProduct(product.id);
      if (configuring !== view || !dialog.open) return;
      const groups = (snapshot.base_option_groups || []).filter(g => ["motor", "channel", "power"].includes(g.type));
      if (!snapshot.colors?.length || groups.some(group => group.required && !group.options?.length)) {
        throw new Error(copy("该设备缺少可用颜色或必选基础配置。", "This device has no available color or required base configuration."));
      }
      function selectField(key, label, options, required, preferred) {
        return `<label><span>${esc(label)}</span><select name="${esc(key)}" ${required ? "required" : ""}>
          ${required ? "" : `<option value="">${copy("不选择","None")}</option>`}
          ${options.map(o => `<option value="${esc(o.id || o.code)}" ${o === preferred ? "selected" : ""}>${esc(o.name || o.code)}</option>`).join("")}</select></label>`;
      }
      const colors = snapshot.colors;
      configPanel.querySelector("p").remove();
      configPanel.insertAdjacentHTML("beforeend", `<form data-picker-config>
        <div class="quote-picker-base">${selectField("color", copy("外观颜色","Color"), colors, true, colors.find(c => c.is_default) || colors[0])}
        ${groups.filter(g => g.options?.length).map(g => selectField(g.type, g.name, g.options, g.required, g.options[0])).join("")}</div>
        ${(snapshot.optional_categories || []).filter(c => c.options?.length && !["motor", "voltage", "channel"].includes(c.id)).map(c =>
          `<fieldset><legend>${esc(c.name)}</legend>${c.options.map(o => `<label class="quote-picker-check">
          <input type="checkbox" name="optional_config_ids" value="${esc(o.id)}"><span>${esc([o.code, catalogDisplayName(o.name, o.code)].filter(Boolean).join(" · "))}</span></label>`).join("")}</fieldset>`).join("")}
        <div class="quote-picker-config-actions"><button type="submit" class="button button-primary" data-picker-stage-device>${copy("加入已选清单","Add to selection")}</button></div></form>`);
      find('[name="color"]').focus();
    } catch (failure) {
      if (configuring === view && dialog.open) {
        configPanel.querySelector('p[role="status"]')?.remove();
        error(failure.message || copy("无法读取配置，请返回目录后重试。","Could not load configuration. Return to the catalog and try again."));
        configPanel.insertAdjacentHTML("beforeend", `<button type="button" class="table-action" data-picker-retry>${copy("重新读取配置","Retry configuration")}</button>`);
      }
    }
  }
  async function stageDevice(form) {
    const view = configuring;
    if (!view || view.busy || !form.reportValidity()) return;
    view.busy = true;
    const product = records[view.index].record;
    const values = new FormData(form);
    const selection = {
      kind: "product", product_id: product.id, device_key: "device-" + quoteDraftKey(),
      color: values.get("color"), motor_option_id: values.get("motor") || null, channel_option_id: values.get("channel") || null,
      power_option_id: values.get("power") || null, optional_config_ids: values.getAll("optional_config_ids")
    };
    const descriptions = [...form.querySelectorAll("select")].filter(s => s.value).map(s => s.selectedOptions[0].textContent);
    descriptions.push(...[...form.querySelectorAll("input:checked")].map(c => c.parentElement.textContent.trim()));
    error();
    form.inert = true;
    const submitButton = form.querySelector("[data-picker-stage-device]");
    const stageLabel = submitButton.textContent;
    submitButton.textContent = copy("正在核对配置…","Checking configuration…");
    try {
      let price;
      if (previewDevice) {
        const preview = await previewDevice(selection);
        if (!dialog.open || configuring !== view) return;
        const productLine = (Array.isArray(preview) ? preview : preview.items).find(line => line.kind === "product");
        price = copy("整机参考价 ", "Base reference ") + formatPrice(productLine?.[currency === "USD" ? "price_usd" : "price_cny"]);
      }
      staged.push({selection, name: model(product), detail: descriptions.join(" / "), price});
      leaveConfig();
      renderStaged();
      find("[data-picker-status]").textContent = copy("已选择设备 ", "Selected device ") + model(product);
    } catch (failure) {
      if (dialog.open && configuring === view) error(failure.message || copy("无法核对设备配置。","Could not verify device configuration."));
    } finally {
      form.inert = false; view.busy = false; submitButton.textContent = stageLabel;
      if (configuring === view && dialog.open) submitButton.focus();
    }
  }
  function stageItem(row, index) {
    const entry = records[index];
    const {record} = entry;
    const target = entry.type === "kit" && optionTargets(entry, deviceTargets()).find(t => t.value === row.querySelector("select").value);
    if (entry.type === "kit" && (!target || target.exists)) return;
    const input = row.querySelector("[data-picker-quantity]");
    if (!target?.key && !input.reportValidity()) return;
    const quantity = target?.key ? 1 : input.valueAsNumber;
    const kind = entry.type === "kit" ? target.key ? "option" : "standalone_kit" : entry.type;
    const selection = {kind, option_id: record.id, quantity};
    if (target) selection.product_id = target.productId;
    if (target?.key) selection.parent_device_key = target.key;
    const existing = staged.find(({selection: s}) => s.kind === kind && s.option_id === record.id &&
      s.product_id === selection.product_id && s.parent_device_key === selection.parent_device_key);
    if (existing && existing.selection.quantity + quantity > maxQuantity) {
      error(copy(`同一项目的数量最多为 ${maxQuantity}。`, `The maximum quantity per item is ${maxQuantity}.`)); return;
    }
    const name = [normalizeCatalogCode(record.code), catalogDisplayName(field(record, "name"), record.code)].filter(Boolean).join(" · ");
    if (existing) existing.selection.quantity += quantity;
    else staged.push({selection, name, price: unitPrice(record, target)});
    if (target?.key) { const add = row.querySelector("[data-picker-add]"); add.disabled = true; add.textContent = copy("已选择", "Selected"); row.querySelector("select").focus(); }
    renderStaged(); syncRowCounts();
    find("[data-picker-status]").textContent = copy("已选择 ", "Selected ") + name + " × " + (existing?.selection.quantity || quantity);
  }
  dialog.addEventListener("input", event => {
    const input = event.target;
    error();
    if (input === search) { showResults(); results.scrollTop = 0; return; }
    if (input.hasAttribute("data-picker-staged-quantity")) {
      staged[Number(input.dataset.pickerStagedQuantity)].selection.quantity = input.validity.valid ? input.valueAsNumber : null;
      syncActions(); syncRowCounts();
    } else if (input.hasAttribute("data-picker-quantity")) {
      const index = Number(input.closest("[data-picker-index]").dataset.pickerIndex);
      choices.set(index, {...choices.get(index), quantity: input.value});
    }
  });
  dialog.addEventListener("change", event => {
    const select = event.target;
    if (!select.hasAttribute("data-picker-target")) return;
    const row = select.closest("[data-picker-index]");
    const index = Number(row.dataset.pickerIndex);
    const target = optionTargets(records[index], deviceTargets()).find(t => t.value === select.value);
    choices.set(index, {...choices.get(index), target: select.value});
    row.querySelector("[data-picker-quantity]").hidden = Boolean(target.key);
    row.querySelector("[data-picker-price]").textContent = unitPrice(records[index].record, target);
    const add = row.querySelector("[data-picker-add]");
    add.disabled = Boolean(target.exists);
    add.textContent = target.exists ? copy("已选择","Selected") : copy("选择","Select");
  });
  dialog.addEventListener("submit", event => {
    event.preventDefault();
    if (event.target.hasAttribute("data-picker-config")) stageDevice(event.target);
  });
  dialog.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button || applying) return;
    error();
    if (button.hasAttribute("data-picker-cancel") || button.hasAttribute("data-picker-close")) { dialog.close(); return; }
    if (button.hasAttribute("data-picker-back")) { leaveConfig(); return; }
    if (button.hasAttribute("data-picker-retry") && configuring) { await configure(configuring.index); return; }
    if (button.hasAttribute("data-picker-summary-toggle")) { setSummary(!dialog.classList.contains("show-summary")); return; }
    if (button.hasAttribute("data-picker-tab")) {
      tab = button.dataset.pickerTab; showResults(); results.scrollTop = 0; find(`[data-picker-tab="${tab}"]`).focus(); return;
    }
    if (button.hasAttribute("data-picker-remove")) {
      const index = Number(button.dataset.pickerRemove);
      const entry = staged[index];
      staged = staged.filter(e => e !== entry && !(entry.selection.kind === "product" && e.selection.parent_device_key === entry.selection.device_key));
      showResults(); renderStaged();
      const next = summary.querySelector(`[data-picker-remove="${Math.min(index, staged.length - 1)}"]`);
      (next || (dialog.classList.contains("show-summary") ? summaryToggle : search)).focus();
      return;
    }
    const row = button.closest("[data-picker-index]");
    if (row) {
      const index = Number(row.dataset.pickerIndex);
      if (button.hasAttribute("data-picker-configure")) await configure(index);
      else if (button.hasAttribute("data-picker-add")) stageItem(row, index);
      return;
    }
    if (!button.hasAttribute("data-picker-apply") || button.disabled) return;
    applying = true; syncActions();
    const frame = find(".quote-picker-frame");
    frame.inert = true;
    applyButton.textContent = copy("正在加入…","Adding…");
    try {
      await onApply(staged.map(entry => entry.selection));
      dialog.close();
    } catch (failure) {
      error(failure.message || copy("未能加入报价，请重试。", "Could not add items. Please try again."));
    } finally {
      frame.inert = false; applying = false; syncActions();
      applyButton.textContent = copy("加入报价","Add to quote");
      if (dialog.open) applyButton.focus();
    }
  });
  dialog.addEventListener("cancel", event => {
    if (applying || configuring || dialog.classList.contains("show-summary")) {
      event.preventDefault();
      if (applying) return;
      error();
      if (configuring) leaveConfig(); else { setSummary(false); summaryToggle.focus(); }
    }
  });
  const closed = new Promise(resolve => dialog.addEventListener("close", () => {
    dialog.remove();
    if (editorTrigger?.isConnected) editorTrigger.focus({preventScroll: true});
    resolve();
  }, {once: true}));
  document.body.appendChild(dialog);
  showResults(); renderStaged(); dialog.showModal(); search.focus();
  return closed;
};

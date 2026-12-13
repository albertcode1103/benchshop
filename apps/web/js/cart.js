let serverCart = [];
let editingConfig = null;
let cartLoadFailed = false;
let saveConfigRequestKey = null;
let cartRefreshTask = null;
let cartRefreshDeferred = false;
let cartOwner = "";
let cartArchivePending = false;
const pendingInquiryAttempts = new Map();

const cartText = (key, zh, en) => {
  const translated = window.botenI18n?.t(key);
  if (translated && translated !== key) return translated;
  return localStorage.getItem("boten-language") === "en" ? en : zh;
};
const cartLanguage = () => localStorage.getItem("boten-language") === "en" ? "en" : "zh";

function setCartStatus(message = "", kind = "") {
  const status = document.getElementById("cart-operation-status");
  if (!status) return;
  status.textContent = message;
  status.className = `cart-operation-status${kind ? ` ${kind}` : ""}`;
  status.hidden = !message;
}

function setConfigSaveStatus(message = "", kind = "") {
  const status = document.getElementById("config-save-status");
  if (!status) return;
  status.textContent = message;
  status.className = `cart-operation-status${kind ? ` ${kind}` : ""}`;
  status.hidden = !message;
  if (message && window.matchMedia("(max-width: 1023px)").matches && document.getElementById("summary-panel")?.classList.contains("open")) {
    requestAnimationFrame(() => {
      if (!status.hidden && document.getElementById("summary-panel")?.classList.contains("open")) {
        const content = status.closest('.summary-content');
        if (!content) return;
        const bounds = content.getBoundingClientRect(), message = status.getBoundingClientRect();
        if (message.top < bounds.top) content.scrollTop += message.top - bounds.top;
        else if (message.bottom > bounds.bottom) content.scrollTop += message.bottom - bounds.bottom;
      }
    });
  }
}

function escapeCartHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
}

function descriptionText(value) {
  return String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function savedConfigToCartItem(saved) {
  const snapshot = saved.snapshot || {};
  const colorName = snapshot.color?.label || snapshot.color?.code || "";
  const groups = [{ id: "color", type: "single", category: cartText("appearance", "外观颜色", "Appearance"), value: colorName }];
  const categories = Array.isArray(snapshot.categories) ? snapshot.categories : [];
  categories.forEach((category) => {
    if (!Array.isArray(category?.options)) return;
    const detailItems = category.options.filter(Boolean).map((option) => {
      const details = [option.description].map(descriptionText).filter(Boolean);
      return {
        code: window.normalizeCatalogCode?.(option.code) || String(option.code || "").trim(),
        name: details.length ? `${option.name} | ${details.join(" | ")}` : getSpecLabel(category.id, option.name),
      };
    });
    const values = detailItems.map((option) => option.name);
    if (!values.length) return;
    groups.push(category.multiple
      ? { id: category.id, type: "multi", category: category.name, value: values, detailItems, count: values.length }
      : { id: category.id, type: "single", category: category.name, value: values[0], detailItems, count: 1 });
  });
  return {
    itemType: "device_config",
    id: saved.id, version: Number(saved.version || 1), savedAt: saved.created_at, updatedAt: saved.updated_at,
    modelName: snapshot.product?.name || saved.name, titleName: saved.name || snapshot.product?.title_name,
    productTitle: snapshot.product?.title_name, colorName, snapshot, groups, availability: saved.availability,
  };
}

function savedCatalogToCartItem(saved) {
  return {
    itemType: saved.catalog_type === "tools" ? "tool" : "accessory",
    id: saved.id,
    version: Number(saved.version || 1),
    optionId: saved.option_id,
    catalogType: saved.catalog_type,
    code: saved.code || "",
    name: saved.name || "",
    sortName: saved.snapshot?.name_zh || saved.sort_name || saved.name || "",
    description: saved.description || "",
    imagePath: saved.image_path || "",
    quantity: Number(saved.quantity || 1),
    categorySortOrder: Number.isFinite(Number(saved.catalog_category_sort_order)) ? Number(saved.catalog_category_sort_order) : Number.MAX_SAFE_INTEGER,
    sortOrder: Number.isFinite(Number(saved.catalog_sort_order)) ? Number(saved.catalog_sort_order) : Number.MAX_SAFE_INTEGER,
    savedAt: saved.created_at,
    updatedAt: saved.updated_at,
    snapshot: saved.snapshot || {},
    availability: saved.availability,
  };
}

function savedKitToCartItem(saved) {
  const snapshot = saved.snapshot || {};
  const suffix = cartLanguage() === 'en' ? 'en' : 'zh';
  return {itemType: 'standalone_kit', id: saved.id, version: Number(saved.version || 1),
    productId: snapshot.product_id, categoryId: snapshot.category_id,
    modelName: snapshot.product_model || '', categoryName: snapshot[`category_name_${suffix}`] || snapshot.category_name || '',
    code: snapshot.code || '', name: snapshot[`name_${suffix}`] || snapshot.name || '', quantity: Number(saved.quantity || 1),
    categorySortOrder: Number(snapshot.category_sort_order ?? Number.MAX_SAFE_INTEGER),
    sortOrder: Number(snapshot.sort_order ?? Number.MAX_SAFE_INTEGER), snapshot, availability: saved.availability};
}

function compareCartChronology(left, right) {
  const byCreated = String(left.savedAt || "").localeCompare(String(right.savedAt || ""));
  return byCreated || String(left.id || "").localeCompare(String(right.id || ""));
}

function compareCatalogSystemOrder(left, right) {
  const byCategory = Number(left.categorySortOrder) - Number(right.categorySortOrder);
  if (byCategory) return byCategory;
  const byOrder = Number(left.sortOrder) - Number(right.sortOrder);
  if (byOrder) return byOrder;
  return window.compareCatalogSortText(left.code, right.code) || window.compareCatalogSortText(left.sortName, right.sortName);
}

function orderCartItems(items) {
  return [
    ...items.filter((item) => item.itemType === "device_config").sort(compareCartChronology),
    ...items.filter((item) => item.itemType === 'standalone_kit').sort((a, b) => String(a.productId).localeCompare(String(b.productId)) || compareCatalogSystemOrder(a, b)),
    ...items.filter((item) => item.catalogType === "tools").sort(compareCatalogSystemOrder),
    ...items.filter((item) => item.catalogType === "accessories").sort(compareCatalogSystemOrder),
  ];
}

window.getCatalogCartSnapshot = function getCatalogCartSnapshot(type) {
  return serverCart
    .filter((item) => item.catalogType === type)
    .sort(compareCatalogSystemOrder)
    .map((item) => ({ ...item }));
};

function notifyCatalogCartUpdated() {
  window.dispatchEvent(new CustomEvent("boten:cart-updated"));
}

function currentCartOwner() {
  return isAuthenticated() ? currentUser.id + ":" + sessionStorage.getItem(USER_TOKEN_KEY) : "";
}

function renderCart() {
  renderCartCount(); renderCartPanel(); notifyCatalogCartUpdated();
}

function refreshServerCart({ force = true, catalogOnly = false } = {}) {
  const owner = currentCartOwner();
  const language = cartLanguage();
  if (owner !== cartOwner || !owner) {
    cartOwner = owner;
    cartRefreshTask = null;
    cartRefreshDeferred = false;
    serverCart = [];
    cartLoadFailed = false;
    cartPdfAttempt = null;
    saveConfigRequestKey = null;
    editingConfig = null;
    updateEditStatus();
    setCartStatus();
    if (!owner) {
      renderCart();
      return Promise.resolve(false);
    }
    catalogOnly = false;
    renderCart();
  }
  if (!force && cartRefreshTask?.language === language && !cartRefreshTask.catalogOnly) {
    cartRefreshDeferred = false;
    return cartRefreshTask.promise;
  }
  catalogOnly = catalogOnly && !cartLoadFailed && !cartRefreshTask && !cartRefreshDeferred;
  if (!catalogOnly) cartRefreshDeferred = false;
  const task = { language, catalogOnly };
  const focus = cartFocusAnchor();
  const retryHadFocus = document.activeElement?.id === "cart-retry";
  cartRefreshTask = task;
  const stillCurrent = () => cartRefreshTask === task && currentCartOwner() === owner && cartLanguage() === language;
  renderCartActions();
  task.promise = (async () => {
    try {
      const configs = catalogOnly ? null : authRequest(`/configs?lang=${language}`);
      const catalog = authRequest(`/cart/catalog-items?lang=${language}`);
      const kits = catalogOnly ? null : authRequest("/cart/kit-items");
      const [deviceItems, catalogItems, kitItems] = await Promise.all([configs, catalog, kits]);
      if (!stillCurrent()) return false;
      const devicesAndKits = catalogOnly
        ? serverCart.filter(item => ["device_config", "standalone_kit"].includes(item.itemType))
        : [...deviceItems.items.map(savedConfigToCartItem), ...kitItems.items.map(savedKitToCartItem)];
      serverCart = orderCartItems([...devicesAndKits, ...catalogItems.items.map(savedCatalogToCartItem)]);
      cartLoadFailed = false;
      return true;
    } catch (error) {
      if (stillCurrent()) {
        console.error("Failed to load cart", error);
        cartLoadFailed = true;
      }
      return false;
    } finally {
      if (cartRefreshTask === task) {
        cartRefreshTask = null;
        if (currentCartOwner() === owner && cartLanguage() === language) {
          renderCart();
          if (document.activeElement === document.body && (focus || retryHadFocus)) {
            if (retryHadFocus && cartLoadFailed) document.getElementById("cart-retry")?.focus({ preventScroll: true });
            else restoreCartFocus(focus);
          }
        }
      }
    }
  })();
  return task.promise;
}

window.refreshCatalogCartOnly = async function refreshCatalogCartOnly() {
  if (!await refreshServerCart({ catalogOnly: true })) throw new Error("Cart refresh failed");
};

function cartRefreshAllowed() {
  return !editingConfig && !currentConfigSaving && !cartArchivePending && !cartShareExportPending && !document.querySelector("dialog[open]");
}

function runScheduledCartRefresh() {
  if (cartRefreshDeferred && cartRefreshAllowed()) void refreshServerCart({ force: false });
}

function scheduleCartRefresh() {
  cartRefreshDeferred = true;
  if (cartRefreshAllowed()) runScheduledCartRefresh();
  else renderCartActions();
}

function cartOperationsBlocked() {
  return Boolean(cartLoadFailed || cartRefreshTask || cartRefreshDeferred);
}

function renderCartCount() {
  const badge = document.getElementById("cart-count");
  if (!badge) return;
  const units = serverCart.reduce((total, item) => total + Math.max(1, Number(item.quantity) || 1), 0);
  badge.textContent = units;
  badge.setAttribute("aria-label", cartText("cartBadge", `购物车共 ${units} 件`, `Cart contains ${units} items`));
  badge.hidden = serverCart.length === 0;
}

function renderCartActions() {
  const blocked = cartOperationsBlocked();
  const hasItems = serverCart.length > 0 && isAuthenticated() && !blocked && !cartArchivePending;
  const headerActions = [
    ["cart-share-export", "cartShareExport", "分享或导出", "Share or Export"],
    ["cart-close", "closeCart", "关闭", "Close"],
    ["cart-clear", "clearCartAction", "清空", "Clear"],
  ];
  headerActions.forEach(([id, key, zh, en]) => {
    const button = document.getElementById(id);
    if (!button) return;
    const label = cartText(key, zh, en);
    if (button.getAttribute("aria-busy") !== "true") {
      button.setAttribute("aria-label", label);
      const text = button.querySelector(".cart-action-label");
      if (text) text.textContent = label;
    }
    if (id !== "cart-close") button.disabled = !hasItems || (id === "cart-share-export" && cartShareExportPending) || (id === "cart-clear" && cartClearPending);
  });
  const inquiry = document.getElementById("cart-inquiry");
  if (inquiry) {
    inquiry.disabled = !hasItems;
    inquiry.textContent = isAuthenticated()
      ? cartText("cartContactSales", "联系销售获取报价", "Contact Sales for a Quote")
      : cartText("loginToContactSales", "登录后联系销售", "Sign in to Contact Sales");
  }
  document.querySelectorAll("#cart-items [data-cart-mutation]").forEach(button => {
    button.disabled = !hasItems;
  });
  const retry = document.getElementById("cart-retry");
  const refreshStatus = document.getElementById("cart-refresh-message");
  if (retry && refreshStatus) {
    retry.parentElement.hidden = !cartLoadFailed;
    retry.disabled = Boolean(cartRefreshTask);
    retry.textContent = cartText("retry", "重试", "Retry");
    refreshStatus.textContent = cartLoadFailed
      ? (serverCart.length
          ? cartText("loadFailedPartial", "购物车刷新失败，显示的是上次加载的内容。", "Cart refresh failed; showing the last loaded items.")
          : cartText("loadFailed", "购物车加载失败。", "Unable to load cart."))
      : "";
  }
}

function cartAvailabilityLabel(status) {
  const label = {
    inactive: () => cartText("cartItemInactive", "已停用", "Inactive"),
    missing: () => cartText("cartItemMissing", "商品已移除", "Item removed"),
    snapshot_only: () => cartText("cartItemSnapshotOnly", "仅有历史配置", "Saved snapshot only"),
  }[status];
  return typeof label === "function" ? `<small class="cart-item-availability">${escapeCartHtml(label())}</small>` : "";
}

function cartFocusAnchor(button = document.activeElement) {
  const list = document.getElementById("cart-items");
  const unit = list?.contains(button) ? button.closest("[data-cart-unit]") : null;
  if (!unit) return null;
  const units = [...list.querySelectorAll("[data-cart-unit]")];
  const index = units.indexOf(unit);
  return {
    unit: unit.dataset.cartUnit,
    control: button.dataset.cartControl,
    neighbors: [...units.slice(index + 1), ...units.slice(0, index).reverse()].map(item => item.dataset.cartUnit),
  };
}

function restoreCartFocus(anchor, useTitle = false) {
  const panel = document.getElementById("cart-panel");
  if (!panel?.classList.contains("open") || document.querySelector("dialog[open]")) return;
  if (!useTitle && anchor) {
    for (const key of [anchor.unit, ...anchor.neighbors]) {
      const unit = panel.querySelector(`[data-cart-unit="${CSS.escape(key)}"]`);
      if (!unit) continue;
      const control = unit.querySelector(`[data-cart-control="${CSS.escape(anchor.control || "")}"]:not([disabled])`)
        || unit.querySelector("button:not([disabled])");
      if (control) { control.focus({ preventScroll: true }); return; }
    }
  }
  document.getElementById("cart-title")?.focus({ preventScroll: true });
}

function renderDeviceCartCard(item, deviceIndex) {
  const coreHtml = item.groups.filter((group) => ["color", "motor", "voltage", "channel"].includes(group.id)).map((group) =>
    `<div class="cart-item-core-row"><span>${escapeCartHtml(group.category)}</span><strong>${escapeCartHtml(Array.isArray(group.value) ? group.value.join("、") : group.value)}</strong></div>`).join("");
  const summaryHtml = item.groups.filter((group) => !["color", "motor", "voltage", "channel"].includes(group.id)).map((group) => {
    const optionCount = group.count || (Array.isArray(group.value) ? group.value.length : 1);
    return `<button type="button" class="cart-item-summary-row cart-category-preview" data-cart-control="category-${escapeCartHtml(group.id)}" data-cart-category="${escapeCartHtml(group.id)}" data-id="${escapeCartHtml(item.id)}"><span>${escapeCartHtml(group.category)}</span><strong>${optionCount}</strong></button>`;
  }).join("");
  return `<article class="cart-item" data-cart-unit="device-${escapeCartHtml(item.id)}">
    <header class="cart-item-toolbar">
      <div class="cart-item-toolbar-label"><span class="cart-item-kind-title">${cartText("deviceSequence", "设备 {number}", "Device {number}").replace("{number}", deviceIndex)}</span></div>
      <div class="cart-item-actions"><button class="btn btn-secondary btn-sm cart-item-details" type="button" data-cart-control="view" data-id="${escapeCartHtml(item.id)}">${cartText("cartView", "详情", "View")}</button><button class="btn btn-secondary btn-sm cart-item-edit" type="button" data-cart-control="edit" data-cart-mutation data-id="${escapeCartHtml(item.id)}">${cartText("editAction", "修改", "Edit")}</button><button class="btn btn-danger btn-sm cart-item-delete" type="button" data-cart-control="delete" data-cart-mutation data-id="${escapeCartHtml(item.id)}">${cartText("deleteAction", "删除", "Delete")}</button></div>
    </header>
    <div class="cart-item-heading"><div class="cart-item-model">${escapeCartHtml(item.modelName)}</div><div class="cart-item-title">${escapeCartHtml(item.productTitle || item.titleName)}</div>${cartAvailabilityLabel(item.availability)}</div>
    <div class="cart-item-core">${coreHtml}</div>${summaryHtml ? `<div class="cart-item-summary">${summaryHtml}</div>` : ""}
  </article>`;
}

function catalogCartItems(type) {
  return serverCart.filter((item) => item.catalogType === type).sort(compareCatalogSystemOrder);
}

function cartGroupItems(type, productId) {
  return type === "kits"
    ? serverCart.filter(item => item.itemType === "standalone_kit" && kitModelKey(item) === productId)
    : catalogCartItems(type);
}

function kitModelKey(item) {
  return String(item.productId || item.modelName || item.id);
}

function cartGroupTitle(type, items) {
  if (type === "tools") return cartText("serviceTools", "维修工具", "Service Tools");
  if (type === "accessories") return cartText("accessories", "设备附件", "Accessories");
  const model = items[0]?.modelName;
  return model ? cartText("kitCartModel", "适用于 {model} 的测试套件", "Test Kits for {model}").replace("{model}", model)
    : cartText("testKits", "测试套件", "Test Kits");
}

function renderCartGroupRows(type, items, renderRow) {
  if (type !== "kits") return items.map(renderRow).join("");
  const categories = new Map();
  for (const item of items) {
    const label = item.categoryName || cartText("uncategorized", "未分类", "Uncategorized");
    const key = item.categoryId || label;
    if (!categories.has(key)) categories.set(key, {label, items:[]});
    categories.get(key).items.push(item);
  }
  return [...categories.values()].map(group => `<section class="cart-kit-category">
    <h3>${escapeCartHtml(group.label)}</h3>${group.items.map(renderRow).join("")}</section>`).join("");
}

function renderCatalogCartGroup(type, items, productId = "") {
  const title = cartGroupTitle(type, items);
  const key = escapeCartHtml(productId);
  const totalQuantity = items.reduce((total, item) => total + Number(item.quantity || 1), 0);
  const rows = renderCartGroupRows(type, items, item => `<div class="cart-catalog-group-row">
    <span><small>${escapeCartHtml(window.normalizeCatalogCode(item.code) || "--")}</small><strong>${escapeCartHtml(window.catalogDisplayName(item.name, item.code) || "--")}</strong>${cartAvailabilityLabel(item.availability)}</span><b>× ${item.quantity}</b></div>`);
  return `<article class="cart-item cart-catalog-group-card" data-cart-unit="${type}-${key}" data-catalog-cart-group="${type}" data-kit-model="${key}">
    <header class="cart-item-toolbar">
      <div class="cart-item-toolbar-label"><span class="cart-item-kind-title">${escapeCartHtml(title)}</span></div>
      <div class="cart-item-actions"><button class="btn btn-secondary btn-sm" type="button" data-cart-control="edit" data-cart-mutation data-edit-catalog-group="${type}">${cartText("editAction", "修改", "Edit")}</button><button class="btn btn-danger btn-sm" type="button" data-cart-control="delete" data-cart-mutation data-delete-catalog-group="${type}">${cartText("deleteAction", "删除", "Delete")}</button></div>
    </header>
    <div class="cart-catalog-group-list">${rows}</div>
    <footer class="cart-catalog-group-total"><span>${cartText("totalQuantity", "总数", "Total")}</span><strong>${totalQuantity} ${cartText("quantityUnit", "件", "items")}</strong></footer>
  </article>`;
}

function renderCartPanel() {
  const itemsEl = document.getElementById("cart-items");
  const emptyEl = document.getElementById("cart-empty");
  if (!itemsEl || !emptyEl) return;
  const scrollTop = itemsEl.scrollTop;
  const focus = cartFocusAnchor();
  itemsEl.hidden = !isAuthenticated() || serverCart.length === 0;
  if (!isAuthenticated()) {
    itemsEl.innerHTML = ""; emptyEl.hidden = false;
    emptyEl.textContent = cartText("signInToSave", "登录后可保存配置", "Sign in to save");
    renderCartActions(); return;
  }
  if (serverCart.length === 0) {
    itemsEl.innerHTML = "";
    emptyEl.hidden = cartLoadFailed;
    emptyEl.textContent = cartText("noSaved", "暂无已保存配置", "No saved configurations");
    renderCartActions();
    if (focus) restoreCartFocus(focus, true);
    return;
  }
  emptyEl.hidden = true;
  const displayUnits = serverCart.filter((item) => item.itemType === "device_config").map((item) => ({ kind: "device", item }));
  const kitGroups = new Map();
  serverCart.filter(item => item.itemType === 'standalone_kit').forEach(item => {
    const key = kitModelKey(item);
    if (!kitGroups.has(key)) kitGroups.set(key, []);
    kitGroups.get(key).push(item);
  });
  kitGroups.forEach((items, productId) => displayUnits.push({kind: "catalog", type: "kits", items, productId}));
  ["tools", "accessories"].forEach((type) => {
    const items = catalogCartItems(type);
    if (items.length) displayUnits.push({ kind: "catalog", type, items });
  });
  let deviceIndex = 0;
  itemsEl.innerHTML = displayUnits.map(unit => unit.kind === "device"
    ? renderDeviceCartCard(unit.item, ++deviceIndex)
    : renderCatalogCartGroup(unit.type, unit.items, unit.productId)).join("");
  itemsEl.querySelectorAll(".cart-item-edit").forEach((button) => button.addEventListener("click", () => beginConfigEdit(button.dataset.id)));
  itemsEl.querySelectorAll(".cart-item-details").forEach((button) => button.addEventListener("click", () => showCartDetails(button.dataset.id)));
  itemsEl.querySelectorAll("[data-cart-category]").forEach((button) => button.addEventListener("click", () => showCartDetails(button.dataset.id, button.dataset.cartCategory)));
  itemsEl.querySelectorAll(".cart-item-delete").forEach((button) => button.addEventListener("click", () => removeDeviceCartItem(button.dataset.id, button)));
  itemsEl.querySelectorAll("[data-edit-catalog-group]").forEach((button) => button.addEventListener("click", () => showCatalogGroupDialog(button.dataset.editCatalogGroup, button.closest("[data-kit-model]").dataset.kitModel)));
  itemsEl.querySelectorAll("[data-delete-catalog-group]").forEach((button) => button.addEventListener("click", () => removeCatalogCartGroup(button.dataset.deleteCatalogGroup, button, button.closest("[data-kit-model]").dataset.kitModel)));
  renderCartActions();
  itemsEl.scrollTop = scrollTop;
  if (focus) restoreCartFocus(focus);
}

function showCatalogGroupDialog(type, productId) {
  const items = cartGroupItems(type, productId);
  if (!items.length || cartOperationsBlocked() || document.querySelector(".catalog-group-dialog[open]")) return;
  const owner = currentCartOwner();
  const typeLabel = cartGroupTitle(type, items);
  const title = cartText("editCatalogGroup", "修改{type}", "Edit {type}").replace("{type}", typeLabel);
  const dialog = document.createElement("dialog");
  dialog.className = "share-dialog cart-detail-dialog catalog-group-dialog is-editing";
  dialog.setAttribute("aria-labelledby", "catalog-group-dialog-title");
  const rows = renderCartGroupRows(type, items, item => `<article class="catalog-cart-dialog-row" data-catalog-dialog-item="${escapeCartHtml(item.id)}" data-version="${item.version}" data-original-quantity="${item.quantity}">
    <div class="catalog-cart-dialog-copy"><small>${escapeCartHtml(window.normalizeCatalogCode(item.code) || "--")}</small><strong>${escapeCartHtml(window.catalogDisplayName(item.name, item.code) || "--")}</strong></div>
    <div class="catalog-cart-dialog-quantity"><span class="catalog-dialog-stepper"><button type="button" data-catalog-quantity-step="-1" aria-label="${cartText("decreaseQuantity", "减少数量", "Decrease quantity")}">−</button><input type="number" min="1" max="999" step="1" value="${item.quantity}" required inputmode="numeric" aria-label="${cartText("quantity", "数量", "Quantity")}：${escapeCartHtml(item.name || item.code || "")}"><button type="button" data-catalog-quantity-step="1" aria-label="${cartText("increaseQuantity", "增加数量", "Increase quantity")}">+</button></span></div>
    <button class="btn btn-secondary btn-sm catalog-dialog-delete" type="button" data-mark-catalog-delete aria-pressed="false">${cartText("deleteAction", "删除", "Delete")}</button>
  </article>`);
  dialog.innerHTML = `<form method="dialog" class="share-dialog-card catalog-group-dialog-card">
    <header class="share-dialog-header"><div><span class="auth-kicker">${escapeCartHtml(typeLabel)}</span><h2 id="catalog-group-dialog-title">${escapeCartHtml(title)}</h2><p class="cart-detail-model">${cartText("catalogGroupSummary", "共 {count} 项", "{count} items").replace("{count}", items.length)}</p></div><button class="btn btn-text btn-sm" type="submit" value="cancel" formnovalidate aria-label="${cartText("close", "关闭", "Close")}">✕</button></header>
    <div class="cart-detail-content catalog-group-dialog-list">${rows}</div>
    <div class="cart-operation-status catalog-group-dialog-status" role="alert" tabindex="-1" hidden></div>
    <footer class="catalog-group-dialog-footer"><button class="btn btn-secondary" type="submit" value="cancel" formnovalidate>${cartText("cancelAction", "取消", "Cancel")}</button><button class="btn btn-primary" type="submit" value="save">${cartText("saveChanges", "保存修改", "Save Changes")}</button></footer>
  </form>`;
  document.body.appendChild(dialog);
  const returnFocus = document.activeElement;
  const focusAnchor = cartFocusAnchor(returnFocus);

  dialog.querySelectorAll("[data-catalog-quantity-step]").forEach((button) => button.addEventListener("click", () => {
    const input = button.closest(".catalog-dialog-stepper")?.querySelector("input");
    if (!input || input.disabled) return;
    input.value = String(Math.max(1, Math.min(999, Number(input.value || 1) + Number(button.dataset.catalogQuantityStep))));
  }));

  dialog.querySelectorAll("[data-mark-catalog-delete]").forEach((button) => button.addEventListener("click", () => {
    const row = button.closest("[data-catalog-dialog-item]");
    const marked = !row.classList.contains("marked-for-delete");
    row.classList.toggle("marked-for-delete", marked);
    row.querySelector("input").disabled = marked;
    button.setAttribute("aria-pressed", String(marked));
    button.textContent = marked ? cartText("undoDelete", "撤销删除", "Undo Delete") : cartText("deleteAction", "删除", "Delete");
  }));

  let saving = false;
  dialog.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
  dialog.querySelector("form").addEventListener("submit", async event => {
    if (event.submitter?.value !== "save") {
      if (saving) event.preventDefault();
      return;
    }
    event.preventDefault();
    if (saving || currentCartOwner() !== owner) return;
    const rows = [...dialog.querySelectorAll("[data-catalog-dialog-item]")];
    const refs = new Map(items.map(item => [item.id, item]));
    const changes = rows.map(row => ({
      item: refs.get(row.dataset.catalogDialogItem),
      remove: row.classList.contains("marked-for-delete"),
      quantity: Number(row.querySelector("input").value),
    })).filter(entry => entry.remove || entry.quantity !== entry.item.quantity);
    if (!changes.length) { dialog.close(); return; }
    const saveButton = event.submitter;
    const original = saveButton.textContent;
    const status = dialog.querySelector(".catalog-group-dialog-status");
    const controls = [...dialog.querySelectorAll("button:not([disabled]), input:not([disabled])")];
    saving = true;
    controls.forEach(control => { control.disabled = true; });
    saveButton.textContent = cartText("saving", "保存中…", "Saving…");
    status.hidden = true;
    let applied = 0;
    try {
      for (const {item, quantity} of changes.filter(entry => !entry.remove)) {
        if (currentCartOwner() !== owner) { dialog.close(); return; }
        const kit = item.itemType === "standalone_kit";
        const payload = {version: item.version, quantity};
        if (!kit) payload.lang = cartLanguage();
        await authRequest(`/cart/${kit ? "kit-items" : "catalog-items"}/${encodeURIComponent(item.id)}`, {
          method: "PATCH", body: JSON.stringify(payload),
        });
        applied += 1;
      }
      const removed = changes.filter(entry => entry.remove);
      if (removed.length) {
        if (currentCartOwner() !== owner) { dialog.close(); return; }
        await authRequest("/cart/batch-archive", {
          method: "POST",
          body: JSON.stringify({ items: removed.map(({item}) => ({item_type:item.itemType, id:item.id, version:item.version})), lang:cartLanguage() }),
        });
        applied += removed.length;
      }
      if (currentCartOwner() !== owner) { dialog.close(); return; }
      const refreshed = await refreshServerCart();
      dialog.close();
      if (!refreshed) setCartStatus(cartText("savedRefreshFailed", "修改已保存，购物车刷新失败。请重新加载后核对。", "Changes saved, but the cart could not be refreshed. Reload to review."), "error");
    } catch (error) {
      if (currentCartOwner() !== owner) { dialog.close(); return; }
      const refreshed = await refreshServerCart();
      dialog.close();
      const result = cartText("groupCartPartial", "已完成 {done}/{total} 项修改。", "Applied {done} of {total} changes.")
        .replace("{done}", applied).replace("{total}", changes.length);
      const next = refreshed ? cartText("groupCartReview", "请核对购物车后重试。", "Review the cart before retrying.")
        : cartText("groupCartReload", "刷新失败，请重新加载后核对。", "Refresh failed. Reload the page to review.");
      setCartStatus(`${result} ${error.message} ${next}`, "error");
    } finally {
      saving = false;
      controls.forEach(control => { control.disabled = false; });
      saveButton.textContent = original;
    }
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (returnFocus?.isConnected && !returnFocus.disabled) returnFocus.focus({ preventScroll: true });
    else restoreCartFocus(focusAnchor);
  }, { once: true });
  dialog.showModal();
}

function showCartDetails(id, categoryId = null) {
  if (document.querySelector(".cart-detail-dialog[open]")) return;
  const trigger = document.activeElement;
  const item = serverCart.find((candidate) => candidate.id === id);
  if (!item) return;
  const selectedGroup = categoryId === null ? null : item.groups?.find((group) => group.id === categoryId);
  if (categoryId !== null && !selectedGroup) return;
  if (item.itemType !== "device_config") {
    const dialog = document.createElement("dialog");
    const typeLabel = item.itemType === "tool" ? cartText("serviceTools", "维修工具", "Service Tools") : cartText("accessories", "设备附件", "Accessories");
    dialog.className = "share-dialog cart-detail-dialog";
    dialog.setAttribute("aria-labelledby", "cart-detail-title");
    dialog.innerHTML = `<div class="share-dialog-card"><header class="share-dialog-header"><div><span class="auth-kicker">${escapeCartHtml(typeLabel)}</span><h2 id="cart-detail-title">${escapeCartHtml(item.name)}</h2><p class="cart-detail-model">${escapeCartHtml(item.code || "--")}</p></div><button class="btn btn-text btn-sm" type="button" aria-label="${cartText("close", "关闭", "Close")}">✕</button></header><div class="cart-detail-content"><section class="cart-item-group"><div class="cart-item-group-header"><span>${cartText("quantity", "数量", "Quantity")}</span><strong>${item.quantity}</strong></div>${item.description ? `<p>${escapeCartHtml(item.description)}</p>` : ""}</section></div></div>`;
    document.body.appendChild(dialog);
    dialog.querySelector("button")?.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
    return;
  }
  const renderDetailItem = (detail) => `<li class="cart-detail-option">${detail.code ? `<strong>${escapeCartHtml(detail.code)}</strong>` : ""}<span>${escapeCartHtml(detail.name)}</span></li>`;
  const groupsHtml = (selectedGroup ? [selectedGroup] : item.groups).map((group) => group.type === "multi"
    ? `<section class="cart-item-group"><div class="cart-item-group-header"><span>${escapeCartHtml(group.category)}</span><span class="cart-item-count">${group.count}</span></div><ul>${(group.detailItems || group.value.map((name) => ({ code: "", name }))).map(renderDetailItem).join("")}</ul></section>`
    : `<section class="cart-item-group"><div class="cart-item-group-header"><span class="cart-item-category">${escapeCartHtml(group.category)}</span></div>${group.detailItems?.length ? `<ul>${group.detailItems.map(renderDetailItem).join("")}</ul>` : `<div class="cart-item-value">${escapeCartHtml(group.value)}</div>`}</section>`).join("");
  const dialog = document.createElement("dialog");
  dialog.className = "share-dialog cart-detail-dialog";
  dialog.setAttribute("aria-labelledby", "cart-detail-title");
  dialog.innerHTML = `<div class="share-dialog-card"><header class="share-dialog-header"><div><span class="auth-kicker">${cartText("configurationDetails", "配置详情", "CONFIGURATION DETAILS")}</span><h2 id="cart-detail-title">${escapeCartHtml(item.modelName)}</h2><p class="cart-detail-model">${escapeCartHtml(item.productTitle)} · ${escapeCartHtml(item.colorName)}</p></div><button class="btn btn-text btn-sm" type="button" aria-label="${cartText("close", "关闭", "Close")}">✕</button></header><div class="cart-detail-content">${groupsHtml}</div></div>`;
  if (selectedGroup) {
    dialog.querySelector("h2").textContent = selectedGroup.category;
    const number = serverCart.filter((entry) => entry.itemType === "device_config").findIndex((entry) => entry.id === id) + 1;
    dialog.querySelector(".cart-detail-model").textContent = `${cartText("deviceSequence", "设备 {number}", "Device {number}").replace("{number}", number)} · ${item.modelName} · ${selectedGroup.count || 1}`;
  }
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener("keydown", (event) => { if (event.key === "Escape") event.stopPropagation(); });
  dialog.addEventListener("close", () => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }); }, { once: true });
  document.body.appendChild(dialog);
  dialog.querySelector("button")?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
}

let currentConfigSaving = false;

function currentConfigurationIssue() {
  const model = configData.models.find((item) => item.id === state?.currentModelId);
  if (!model) return cartText("noVisibleDevices", "当前语言暂无设备", "No devices available in this language");
  return model.configurationReady === false
    ? cartText("configurationPending", "配置资料待完善，暂不可保存配置或提交询价。", "Configuration details are incomplete. Saving and inquiries are currently unavailable.") : "";
}

function updateCurrentConfigurationAvailability() {
  const issue = currentConfigurationIssue();
  for (const id of ["configuration-availability", "device-availability"]) {
    const notice = document.getElementById(id);
    if (notice) { notice.textContent = issue; notice.hidden = !issue; }
  }
  for (const id of ["save-cart", "sales-contact-open"]) {
    const button = document.getElementById(id);
    if (button) button.disabled = Boolean(issue) || (id === "save-cart" && currentConfigSaving);
  }
}

function currentConfigPayload() {
  const issue = currentConfigurationIssue();
  if (issue) throw new Error(issue);
  const snapshot = state.getSnapshot();
  const model = configData.models.find((item) => item.id === snapshot.currentModelId);
  if (!model) throw new Error(cartText("deviceNotFound", "未找到设备", "Device not found"));
  return { model, payload: { name: `${model.name} ${cartText("configuration", "配置", "Configuration")}`, product_id: snapshot.currentModelId, color: snapshot.currentColor, selections: snapshot.selections, lang: cartLanguage() } };
}

function chooseDuplicateConfiguration(matches) {
  return new Promise(resolve => {
    const previousFocus = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.className = "share-dialog cart-confirm-dialog";
    dialog.setAttribute("aria-labelledby", "duplicate-config-title");
    dialog.innerHTML = `<form method="dialog" class="share-dialog-card cart-confirm-card">
      <header class="share-dialog-header"><h2 id="duplicate-config-title">${cartText("duplicateConfigTitle", "购物车已有相同型号", "This Model Is Already in Your Cart")}</h2></header>
      <p>${cartText("duplicateConfigMessage", "覆盖会替换所选配置；新增会保留原配置并添加一条。", "Replace updates the selected configuration. Add New keeps the existing configuration and adds another.")}</p>
      <label>${cartText("duplicateConfigTarget", "需要覆盖的配置", "Configuration to replace")}
        <select id="duplicate-config-target" style="width:100%;min-height:44px">
          ${matches.length > 1 ? `<option value="">${cartText("chooseConfig", "请选择配置", "Choose a configuration")}</option>` : ""}
          ${matches.map((item, index) => {
            const config = savedConfigToCartItem(item);
            const selections = config.groups.filter(group => group.id !== "color").map(group => {
              const values = Array.isArray(group.value) ? group.value.join(", ") : group.value;
              return `${group.category}: ${values}`;
            });
            const label = [`${index + 1}. ${config.modelName || config.titleName || ""}`,
              config.colorName, ...selections].filter(Boolean).join(" · ");
            return `<option value="${escapeCartHtml(item.id)}">${escapeCartHtml(label)}</option>`;
          }).join("")}
        </select>
      </label>
      <div class="cart-confirm-actions">
        <button class="btn btn-secondary" value="cancel">${cartText("cancelAction", "取消", "Cancel")}</button>
        <button class="btn btn-secondary" value="new">${cartText("addNewConfig", "新增", "Add New")}</button>
        <button class="btn btn-primary" value="replace">${cartText("replaceConfig", "覆盖", "Replace")}</button>
      </div></form>`;
    document.body.appendChild(dialog);
    const select = dialog.querySelector('select');
    const replace = dialog.querySelector('[value="replace"]');
    const update = () => { replace.disabled = !select.value; };
    select.addEventListener('change', update); update();
    dialog.addEventListener('close', () => {
      const result = dialog.returnValue === 'new' ? 'new' : dialog.returnValue === 'replace' ? matches.find(item => item.id === select.value) : null;
      dialog.remove(); previousFocus?.focus?.({ preventScroll: true }); resolve(result);
    }, { once: true });
    dialog.showModal();
  });
}

async function saveCurrentConfigToServer() {
  if (currentConfigSaving) return;
  const owner = currentCartOwner();
  currentConfigSaving = true;
  const button = document.getElementById("save-cart");
  if (button) { button.disabled = true; button.textContent = cartText("saving", "保存中…", "Saving…"); }
  try {
    setConfigSaveStatus();
    const { payload } = currentConfigPayload();
    if (editingConfig) {
      await authRequest(`/configs/${encodeURIComponent(editingConfig.id)}`, { method: "PUT", body: JSON.stringify({ ...payload, version: editingConfig.version }) });
      cancelConfigEdit(false);
    } else {
      // Fetch fresh saved configurations; a failed lookup must not silently create duplicates.
      const saved = await authRequest(`/configs?lang=${cartLanguage()}`);
      if (currentCartOwner() !== owner) return;
      const matches = saved.items.filter(item => item.snapshot?.product?.id === payload.product_id);
      const choice = matches.length ? await chooseDuplicateConfiguration(matches) : "new";
      if (!choice) { saveConfigRequestKey = null; return; }
      if (currentCartOwner() !== owner) return;
      if (choice === "new") {
        saveConfigRequestKey ||= `config-${createPdfRequestKey()}`;
        await authRequest("/configs", { method: "POST", body: JSON.stringify({ ...payload, idempotency_key: saveConfigRequestKey }) });
        saveConfigRequestKey = null;
      } else {
        saveConfigRequestKey = null;
        await authRequest(`/configs/${encodeURIComponent(choice.id)}`, { method: "PUT", body: JSON.stringify({ ...payload, version: choice.version }) });
      }
    }
    if (currentCartOwner() === owner) {
      await refreshServerCart();
      if (currentCartOwner() === owner) openCartPanel({ refresh: false });
    }
  } catch (error) {
    if (currentCartOwner() !== owner) return;
    if (error.status === 409 || error.code === "CATALOG_CART_VERSION_CONFLICT") {
      saveConfigRequestKey = null;
      setConfigSaveStatus(cartText("saveConflict", "与上次保存冲突，请重新保存", "Save conflicted with a previous attempt; please save again"), "error");
    } else {
      setConfigSaveStatus(`${cartText("saveFailed", "保存失败", "Save failed")}: ${error.message}`, "error");
    }
  } finally {
    currentConfigSaving = false;
    updateCurrentConfigurationAvailability();
    updateEditStatus();
    runScheduledCartRefresh();
  }
}

let emptyConfigurationConfirmPending = false;

async function continueCurrentConfiguration(action, inquiry = false) {
  if (emptyConfigurationConfirmPending || currentConfigSaving) return;
  const { model } = currentConfigPayload();
  const snapshot = state.getSnapshot();
  const baseIds = new Set(["motor", "voltage", "channel"]);
  const hasOptional = model.categories.some((category) => {
    if (baseIds.has(category.id)) return false;
    const selected = snapshot.selections[category.id];
    const ids = Array.isArray(selected) ? selected : [selected];
    return category.options.some((option) => ids.includes(option.id));
  });
  if (!hasOptional) {
    emptyConfigurationConfirmPending = true;
    try {
      window.botenCloseSummaryDrawer?.();
      window.botenCancelScrollRestore?.();
      const section = document.getElementById("config-section");
      if (section) {
        section.setAttribute("tabindex", "-1");
        section.focus({ preventScroll: true });
        await new Promise(requestAnimationFrame);
        const headerHeight = document.querySelector(".site-header")?.getBoundingClientRect().height || 0;
        window.scrollTo({ top: Math.max(0, window.scrollY + section.getBoundingClientRect().top - headerHeight - 12), behavior: "instant" });
      }
      const confirmed = await confirmCartRemoval(
        inquiry
          ? cartText("emptyInquiryMessage", "尚未选择设备可选配置，是否仅使用基础配置继续发送询价？", "No optional configurations selected. Continue with an inquiry using only the base configuration?")
          : cartText("emptySaveMessage", "尚未选择设备可选配置，是否仅将基础配置保存到购物车？", "No optional configurations selected. Save only the base configuration to your cart?"),
        cartText("emptyConfigurationTitle", "确认空白配置", "Confirm Empty Configuration"),
        { danger: false, confirmLabel: inquiry
          ? cartText("continueEmptyInquiry", "继续询价", "Continue Inquiry")
          : cartText("continueEmptySave", "继续保存", "Continue Saving") },
      );
      if (!confirmed) return;
    } finally {
      emptyConfigurationConfirmPending = false;
    }
  }
  return requireLogin(action);
}

function addCurrentConfigToCart() {
  const issue = currentConfigurationIssue();
  if (issue) { setConfigSaveStatus(issue, "error"); updateCurrentConfigurationAvailability(); return; }
  return continueCurrentConfiguration(saveCurrentConfigToServer);
}

async function beginConfigEdit(id) {
  if (cartOperationsBlocked()) return;
  const owner = currentCartOwner();
  const item = serverCart.find((candidate) => candidate.id === id);
  if (!item) {
    setCartStatus(cartText("configUnavailable", "该配置无法载入，请刷新后重试", "This configuration could not be loaded. Refresh and try again"), "error");
    return;
  }
  const loadResult = state.loadSnapshot(item.snapshot);
  if (!loadResult.loaded && loadResult.missingCount) {
    const warning = cartText("unavailableSelectionConfirm", "该历史配置有 {count} 项内容已不可用。是否移除这些内容并继续修改？", "{count} saved selections are no longer available. Remove them and continue editing?").replace("{count}", loadResult.missingCount);
    const confirmed = await confirmCartRemoval(
      warning,
      cartText("continueEditingTitle", "继续修改配置", "Continue Editing"),
      {
        confirmLabel: cartText("continueEditingAction", "移除并继续", "Remove and Continue"),
        danger: false,
      },
    );
    if (!confirmed || currentCartOwner() !== owner) return;
    state.loadSnapshot(item.snapshot, true);
  } else if (!loadResult.loaded) {
    setCartStatus(cartText("configUnavailable", "该配置无法载入，请刷新后重试", "This configuration could not be loaded. Refresh and try again"), "error");
    return;
  }
  setCartStatus();
  editingConfig = { id: item.id, version: item.version, modelName: item.modelName };
  const loadedModelId = state.getSnapshot().currentModelId;
  const deviceShown = window.botenShowDeviceSelection?.(loadedModelId);
  if (!deviceShown) {
    editingConfig = null;
    setCartStatus(cartText("configUnavailable", "该配置无法载入，请刷新后重试", "This configuration could not be loaded. Refresh and try again"), "error");
    updateEditStatus();
    return;
  }
  closeCartPanel();
  updateEditStatus();
  scrollToModelHeader();
}

function cancelConfigEdit(reset = true) {
  editingConfig = null;
  if (reset && state?.reset) state.reset();
  updateEditStatus();
  runScheduledCartRefresh();
}

function updateEditStatus() {
  const status = document.getElementById("config-edit-status");
  const label = document.getElementById("config-edit-label");
  const button = document.getElementById("save-cart");
  if (status) status.hidden = !editingConfig;
  if (label && editingConfig) label.textContent = `${cartText("editingConfiguration", "正在修改", "Editing")}: ${editingConfig.modelName}`;
  if (button) button.textContent = editingConfig ? cartText("saveChanges", "保存修改", "Save Changes") : cartText("saveCart", "保存配置到购物车", "Save Configuration to Cart");
}

function allCartItems() {
  return serverCart.map((item) => ({ item_type: item.itemType || "device_config", id: item.id }));
}

function formatShareExpiry(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value || "--") : new Intl.DateTimeFormat(cartLanguage() === "en" ? "en" : "zh-CN", { dateStyle: "medium", timeStyle: "short", hour12: false }).format(date);
}

function showShareResult(share) {
  const dialog = document.getElementById("share-dialog");
  dialog.dataset.code = share.code;
  document.getElementById("share-code").textContent = share.code;
  document.getElementById("share-expires-at").textContent = formatShareExpiry(share.expires_at);
  document.getElementById("share-copy-status").textContent = cartText("copyHint", "点击代码复制", "Select the code to copy");
  closeCartPanel();
  if (!dialog.open) dialog.showModal();
}

async function copyShareCode() {
  const code = document.getElementById("share-dialog")?.dataset.code;
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    document.getElementById("share-copy-status").textContent = `${cartText("copied", "已复制", "Copied")} ${code}`;
  } catch (_) {
    const codeElement = document.getElementById("share-code");
    const selection = window.getSelection?.();
    if (codeElement && selection) {
      const range = document.createRange();
      range.selectNodeContents(codeElement);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    document.getElementById("share-copy-status").textContent = cartText(
      "copyManually",
      "浏览器未授权剪贴板，分享码已选中，请按 Ctrl+C 复制",
      "Clipboard access was denied. The code is selected; press Ctrl+C to copy."
    );
  }
}

function requestCartShareExport(initialNote = "") {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "share-dialog cart-share-note-dialog";
    dialog.setAttribute("aria-labelledby", "cart-share-note-title");
    dialog.innerHTML = `<form method="dialog" class="share-dialog-card cart-share-note-card">
      <header class="share-dialog-header">
        <h2 id="cart-share-note-title">${cartText("cartShareExport", "分享或导出", "Share or Export")}</h2>
        <button class="btn btn-text btn-sm" type="button" aria-label="${cartText("close", "关闭", "Close")}">✕</button>
      </header>
      <div class="simple-dialog-body">
        <div class="cart-share-note-field">
          <label for="cart-share-note">${cartText("cartNoteRequired", "备注（必填）", "Note (required)")}</label>
          <textarea id="cart-share-note" rows="3" required aria-describedby="cart-share-note-count" placeholder="${cartText("shareNotePlaceholder", "最多输入 30 个字符", "Up to 30 characters")}"></textarea>
          <small id="cart-share-note-count" aria-label="${cartText("cartNoteLimit", "最多 30 个字符", "Maximum 30 characters")}"><span data-share-note-count>0</span> / 30</small>
        </div>
      </div>
      <footer class="cart-share-note-actions">
        <button class="btn btn-secondary" type="submit" value="pdf">${cartText("exportCombinedPdf", "导出 PDF", "Export PDF")}</button>
        <button class="btn btn-primary" type="submit" value="share">${cartText("cartCreateShareCode", "创建分享码", "Create Share Code")}</button>
      </footer>
    </form>`;
    const textarea = dialog.querySelector("textarea");
    const counter = dialog.querySelector("[data-share-note-count]");
    const updateNote = () => {
      const characters = Array.from(textarea.value);
      if (characters.length > 30) textarea.value = characters.slice(0, 30).join("");
      counter.textContent = String(Math.min(characters.length, 30));
      textarea.setCustomValidity("");
    };
    textarea.value = initialNote;
    updateNote();
    textarea.addEventListener("input", updateNote);
    dialog.querySelector("form").addEventListener("submit", (event) => {
      if (textarea.value.trim()) return;
      event.preventDefault();
      textarea.setCustomValidity(cartText("cartNoteMissing", "请填写备注", "Enter a note"));
      textarea.reportValidity();
    });
    dialog.querySelector(".share-dialog-header button").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      const action = dialog.returnValue;
      const note = textarea.value.trim();
      dialog.remove();
      resolve(action ? { action, note } : null);
    }, { once: true });
    textarea.autofocus = window.matchMedia("(min-width: 701px)").matches;
    document.body.appendChild(dialog);
    dialog.showModal();
  });
}

let cartShareExportPending = false;
async function openCartShareExport() {
  const items = allCartItems();
  if (!items.length || cartShareExportPending || cartOperationsBlocked()) return;
  const owner = currentCartOwner();
  const button = document.getElementById("cart-share-export");
  cartShareExportPending = true;
  renderCartActions();
  try {
    const previous = cartPdfAttempt?.owner === owner ? cartPdfAttempt : null;
    const selection = await requestCartShareExport(previous?.body.note);
    if (!selection) return;
    if (currentCartOwner() !== owner) {
      setCartStatus(cartText("cartAccountChanged", "账号已变更，请重新打开购物车。", "Your account changed. Reopen the cart."), "error");
      return;
    }
    setCartStatus();
    button.setAttribute("aria-busy", "true");
    button.removeAttribute("aria-label");
    button.querySelector(".cart-action-label").textContent = cartText("generating", "生成中…", "Generating…");
    if (selection.action === "share") await shareCart(items, selection.note);
    else await exportCartPdf(items, selection.note);
  } finally {
    cartShareExportPending = false;
    button.removeAttribute("aria-busy");
    renderCartActions();
    if (document.getElementById("cart-panel")?.classList.contains("open")) button.focus({ preventScroll: true });
    runScheduledCartRefresh();
  }
}

async function offerShareManagement() {
  if (await confirmCartRemoval(cartText("shareQuotaFull", "有效分享已达10份。是否前往个人中心关闭或删除分享以释放名额？购物车内容会保留。", "You have 10 active shares. Open your account to close or delete a share? Your cart will be retained."), cartText("shareQuotaTitle", "分享名额已满", "Share limit reached"), { danger: false, confirmLabel: cartText("manageShares", "管理分享", "Manage shares") })) {
    window.location.href = "./account/#my-shares";
  }
}

async function shareCart(items, note) {
  const owner = currentCartOwner();
  try {
    const share = await authRequest("/cart/share", { method: "POST", body: JSON.stringify({ items, lang: cartLanguage(), note, reuse_existing: true }) });
    if (currentCartOwner() === owner) showShareResult(share);
  } catch (error) {
    if (currentCartOwner() !== owner) return;
    if (error.code === "SHARE_QUOTA_EXCEEDED") await offerShareManagement();
    else setCartStatus(`${cartText("shareFailed", "分享失败", "Share failed")}: ${error.message}`, "error");
  }
}

let cartPdfAttempt = null;
function createPdfRequestKey() {
  if (typeof window.crypto?.randomUUID === "function") return window.crypto.randomUUID();
  // getRandomValues is also available on HTTP LAN origins; randomUUID is not.
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
async function exportCartPdf(items, note) {
  const owner = currentCartOwner();
  const payload = { items, lang: cartLanguage(), note };
  const signature = JSON.stringify(payload);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    if (cartPdfAttempt?.owner !== owner || cartPdfAttempt?.signature !== signature) {
      cartPdfAttempt = { owner, signature, body: { ...payload, idempotency_key: createPdfRequestKey() } };
    }
    const response = await fetch(`${CATALOG_API_BASE}/api/v1/cart/export/pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...window.botenBrowserSession.headers(CATALOG_API_BASE, sessionStorage.getItem(USER_TOKEN_KEY), currentUser?.id) },
      body: JSON.stringify(cartPdfAttempt.body),
      signal: controller.signal,
    });
    if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.detail || `PDF (${response.status})`); }
    const blob = await response.blob();
    if (currentCartOwner() !== owner) return;
    const url = URL.createObjectURL(blob); const link = document.createElement("a");
    link.href = url; link.download = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] || "BOTEN-configurations.pdf"; document.body.appendChild(link); link.click(); link.remove();
    setCartStatus(cartText("pdfExported", "配置单已导出", "Configuration exported"));
    cartPdfAttempt = null;
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    if (currentCartOwner() !== owner) return;
    const message = controller.signal.aborted
      ? cartText("cartPdfTimeout", "PDF 导出超时，请重试。", "PDF export timed out. Please try again.")
      : `${cartText("cartPdfExportFailed", "PDF 导出失败，请重试", "PDF export failed. Please try again")}: ${error.message}`;
    setCartStatus(message, "error");
  } finally {
    clearTimeout(timeout);
  }
}

let cartClearPending = false;

async function clearCurrentCart() {
  if (cartClearPending || cartOperationsBlocked() || !isAuthenticated() || !serverCart.length) return;
  const items = serverCart.map(item => ({ item_type: item.itemType, id: item.id, version: item.version }));
  cartClearPending = true;
  renderCartActions();
  try {
    await archiveCartItems(items, document.getElementById("cart-clear"),
      cartText("clearCartMessage", "确定清空购物车中的全部设备配置、维修工具和设备附件？此操作不会删除产品资料或已发送的询价。", "Clear all device configurations, service tools and accessories from your cart? Product records and previously sent inquiries will not be deleted."),
      cartText("clearCartTitle", "清空购物车", "Clear Cart"));
  } finally { cartClearPending = false; renderCartActions(); }
}

async function archiveCartItems(items, button, message, title) {
  if (!items.length || cartArchivePending || cartOperationsBlocked()) return;
  const owner = currentCartOwner();
  const anchor = cartFocusAnchor(button);
  const original = button.textContent;
  cartArchivePending = true;
  let removed = false;
  try {
    const confirmed = await confirmCartRemoval(message, title);
    if (!confirmed || currentCartOwner() !== owner) return;
    renderCartActions();
    button.textContent = cartText("removing", "删除中…", "Removing…");
    setCartStatus();
    await authRequest("/cart/batch-archive", { method: "POST", body: JSON.stringify({ items, lang: cartLanguage() }) });
    if (currentCartOwner() !== owner) return;
    removed = true;
    await refreshServerCart();
  } catch (error) {
    if (currentCartOwner() !== owner) return;
    if (error.code === "CART_ARCHIVE_VERSION_CONFLICT" || error.code === "CART_ARCHIVE_VERSION_REQUIRED") {
      try { await refreshServerCart(); } catch (_) { /* Keep the original rejection visible. */ }
    }
    setCartStatus(`${cartText("removeFailed", "删除失败", "Remove failed")}: ${error.message}`, "error");
  }
  finally {
    cartArchivePending = false;
    button.textContent = original;
    renderCartActions();
    if (removed && currentCartOwner() === owner) restoreCartFocus(anchor, button.id === "cart-clear");
    runScheduledCartRefresh();
  }
}

function removeDeviceCartItem(id, button) {
  const item = serverCart.find((candidate) => candidate.id === id && candidate.itemType === "device_config");
  if (!item) return;
  const message = cartText("confirmRemoveOne", "确定从购物车删除这台设备配置？", "Remove this device configuration from the cart?");
  void archiveCartItems([{ item_type: "device_config", id, version: item.version }], button, message, cartText("removeDevice", "删除设备配置", "Remove Device Configuration"));
}

function removeCatalogCartGroup(type, button, productId) {
  const items = cartGroupItems(type, productId);
  if (!items.length) return;
  const typeLabel = cartGroupTitle(type, items);
  const quantity = items.reduce((total, item) => total + Number(item.quantity || 0), 0);
  const message = cartText("confirmRemoveCatalogGroup", "确定从购物车移除全部 {type}（{count} 个项目，共 {quantity} 件）吗？", "Remove all {type} ({count} items, {quantity} total) from the cart?")
    .replace("{type}", typeLabel).replace("{count}", items.length).replace("{quantity}", quantity);
  void archiveCartItems(items.map((item) => ({ item_type: item.itemType, id: item.id, version: item.version })), button, message, cartText("removeCatalogGroup", "删除{type}", "Remove {type}").replace("{type}", typeLabel));
}

function cartInquiryItemsSignature() {
  return JSON.stringify(serverCart.map(item => [item.itemType, item.id, item.version, item.quantity]));
}

function inquirySummary(sourceType) {
  if (sourceType === "cart") {
    const devices = serverCart.filter((item) => item.itemType === "device_config");
    const kits = serverCart.filter((item) => item.itemType === 'standalone_kit');
    const tools = catalogCartItems("tools");
    const accessories = catalogCartItems("accessories");
    const totalToolQuantity = tools.reduce((total, item) => total + Number(item.quantity || 0), 0);
    const totalAccessoryQuantity = accessories.reduce((total, item) => total + Number(item.quantity || 0), 0);
    return [
      devices.length ? `${cartText("devices", "设备", "Devices")} · ${devices.length}` : "",
      kits.length ? `${cartText('testKits', '测试套件', 'Test Kits')} · ${kits.reduce((total, item) => total + Number(item.quantity || 0), 0)}` : '',
      tools.length ? `${cartText("serviceTools", "维修工具", "Service Tools")} · ${totalToolQuantity}` : "",
      accessories.length ? `${cartText("accessories", "设备附件", "Accessories")} · ${totalAccessoryQuantity}` : "",
    ].filter(Boolean);
  }
  const { model, payload } = currentConfigPayload();
  const snapshot = state.getSnapshot();
  const groups = buildSummaryGroups(model, snapshot);
  const deviceHeading = [model.name, model.title_name].map((value) => String(value || "").trim()).filter(Boolean).join(" · ");
  return [
    deviceHeading || "--",
    ...groups.map((group) => `${group.category}: ${Array.isArray(group.value) ? group.value.join("、") : group.value}`),
  ].filter(Boolean).map((value) => String(value));
}

function initInquiryCountries(form, initialCountry) {
  const country = form.elements.phone_country;
  const callingCode = form.querySelector("#inquiry-calling-code");
  const feedback = form.querySelector(".inquiry-country-feedback");
  const message = feedback.querySelector("[role=status]");
  const retry = feedback.querySelector("button");
  const submit = form.querySelector("[value=submit]");
  const updateCode = () => { callingCode.textContent = country.selectedOptions[0]?.dataset.callingCode || ""; };
  country.addEventListener("change", updateCode);

  async function load() {
    const retryHadFocus = document.activeElement === retry;
    retry.disabled = true;
    country.disabled = true;
    submit.disabled = true;
    feedback.classList.remove("error");
    message.textContent = cartText("inquiryCountriesLoading", "正在加载国家列表…", "Loading countries…");
    try {
      const countries = await requestPhoneCountries(cartLanguage());
      for (const { name, code, calling_code } of countries) {
        const option = new Option(`${name} (${calling_code})`, code);
        option.dataset.callingCode = calling_code;
        country.add(option);
      }
      country.value = initialCountry || "";
      updateCode();
      country.disabled = false;
      window.botenCountryPicker?.mount(country, countries, cartLanguage());
      submit.disabled = false;
      message.textContent = "";
      feedback.hidden = true;
      if (retryHadFocus && document.activeElement === document.body && form.closest("dialog").open) {
        const target = country.matches(":disabled") ? submit : country;
        (window.botenCountryPicker?.control(target) ?? target).focus();
      }
    } catch (_) {
      message.textContent = cartText("inquiryCountriesFailed", "国家列表加载失败。", "The country list could not be loaded.");
      feedback.classList.add("error");
      retry.hidden = false;
      retry.disabled = false;
    }
  }
  retry.addEventListener("click", load);
  void load();
}

function openInquiryDialog(sourceType) {
  const isCart = sourceType === "cart";
  const owner = currentUser?.id;
  if (!owner) return;
  const attemptKey = `${owner}:${sourceType}`;
  const previous = pendingInquiryAttempts.get(attemptKey);
  const retryEmptyCart = isCart && !serverCart.length && previous;
  if (isCart && !serverCart.length && !retryEmptyCart) {
    setCartStatus(cartText("inquiryCartEmpty", "购物车为空，暂时无法提交询价。", "Your cart is empty, so an inquiry cannot be submitted."), "error");
    return;
  }
  let summary;
  let currentPayload = null;
  const cartSignature = isCart ? cartInquiryItemsSignature() : "";
  try {
    if (sourceType === "current_device") {
      const { product_id, color, selections, lang } = currentConfigPayload().payload;
      currentPayload = { product_id, color, selections, lang };
    }
    summary = retryEmptyCart ? previous.summary : inquirySummary(sourceType);
  } catch (error) {
    setConfigSaveStatus(`${cartText("inquiryConfigInvalid", "当前设备选配不完整，请检查后再询价。", "Complete the current device configuration before requesting a quote.")}`, "error");
    return;
  }
  const returnFocus = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "share-dialog cart-confirm-dialog inquiry-dialog";
  dialog.setAttribute("aria-labelledby", "inquiry-dialog-title");
  const requiredMark = '<span class="inquiry-required" aria-hidden="true">*</span>';
  const optionalLabel = `<small class="inquiry-optional">${cartText("inquiryOptional", "选填", "Optional")}</small>`;
  dialog.innerHTML = `<form method="dialog" class="share-dialog-card cart-confirm-card inquiry-dialog-card">
    <header class="share-dialog-header">
      <h2 id="inquiry-dialog-title">${cartText("inquiryTitle", "联系销售获取报价", "Contact Sales for a Quote")}</h2>
      <button class="btn btn-ghost inquiry-dialog-close" type="button" data-inquiry-cancel aria-label="${cartText("close", "关闭", "Close")}">✕</button>
    </header>
    <div class="inquiry-dialog-content">
      <div class="inquiry-fields">
        <fieldset class="inquiry-contact-fields">
          <legend class="sr-only">${cartText("inquiryContactDetails", "联系方式", "Contact details")}</legend>
          <label class="inquiry-contact-full"><span>${cartText("inquiryName", "姓名", "Name")} ${requiredMark}</span><input name="display_name" autocomplete="name" maxlength="100" required></label>
          <label><span>${cartText("inquiryCountry", "国家／地区", "Country / region")} ${requiredMark}</span><select id="inquiry-country" name="phone_country" class="device-select" autocomplete="country" aria-describedby="inquiry-country-status" required><option value="">${cartText("inquirySelectCountry", "请选择国家／地区", "Select country or region")}</option></select></label>
          <div class="inquiry-contact-field"><label for="inquiry-phone">${cartText("inquiryPhone", "电话", "Phone")} ${requiredMark}</label><span class="inquiry-phone-input"><span id="inquiry-calling-code"></span><input id="inquiry-phone" name="phone" type="tel" autocomplete="tel-national" aria-describedby="inquiry-calling-code" maxlength="40" required></span></div>
          <label class="inquiry-contact-full"><span>${cartText("inquiryEmail", "邮箱", "Email")} ${optionalLabel}</span><input name="email" type="email" autocomplete="email" maxlength="320"></label>
        </fieldset>
        <div class="cart-operation-status inquiry-country-feedback"><span id="inquiry-country-status" role="status"></span><button type="button" class="btn btn-secondary" hidden>${cartText("inquiryRetryCountries", "重新加载国家列表", "Retry loading countries")}</button></div>
        <label class="inquiry-message-field"><span>${cartText("inquiryMessage", "备注", "Notes")} ${optionalLabel}</span><textarea name="message" maxlength="1000" rows="2"></textarea></label>
        <details class="inquiry-request-summary"><summary>${cartText("inquiryItems", "询价清单", "Inquiry items")}</summary><ul class="inquiry-summary-list">${summary.map((line) => `<li>${escapeCartHtml(line)}</li>`).join("")}</ul></details>
      </div>
      <p class="cart-operation-status inquiry-dialog-status" role="alert" tabindex="-1" hidden></p>
    </div>
    <footer class="cart-confirm-actions"><button class="btn btn-secondary" type="button" value="cancel" data-inquiry-cancel>${cartText("cancelAction", "取消", "Cancel")}</button><button class="btn btn-primary" type="submit" value="submit">${cartText("submitInquiry", "提交询价", "Submit Inquiry")}</button></footer>
  </form>`;
  document.body.appendChild(dialog);
  const form = dialog.querySelector("form");
  const contactFields = dialog.querySelector(".inquiry-contact-fields");
  const initialContact = previous?.body.contact || currentUser;
  const contactNames = ["phone_country", "display_name", "phone", "email"];
  contactNames.forEach((name) => { form.elements[name].value = initialContact[name] || ""; });
  initInquiryCountries(form, initialContact.phone_country);
  dialog.querySelectorAll("[data-inquiry-cancel]").forEach(button => button.addEventListener("click", () => dialog.close()));
  contactFields.disabled = Boolean(retryEmptyCart);
  const notes = dialog.querySelector("[name=message]");
  if (previous) notes.value = previous.body.message;
  notes.readOnly = Boolean(retryEmptyCart);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (event.submitter?.value !== "submit") return;
    const submit = event.submitter;
    if (submit.disabled) return;
    const status = dialog.querySelector(".inquiry-dialog-status");
    submit.disabled = true;
    const original = submit.textContent;
    submit.textContent = cartText("submitting", "提交中…", "Submitting…");
    status.hidden = true;
    let attempt;
    try {
      if (currentUser?.id !== owner) throw new Error(cartText("inquiryAccountChanged", "账号已变更，请重新打开询价。", "Your account has changed. Reopen the inquiry."));
      const message = notes.value.trim();
      const endpoint = isCart ? "/customer/inquiries/cart" : "/customer/inquiries/current-configuration";
      const contact = retryEmptyCart ? previous.body.contact
        : Object.fromEntries(contactNames.map(name => [name, form.elements[name].value.trim()]));
      const request = { ...(isCart ? { lang: cartLanguage() } : currentPayload), message, contact };
      const signature = JSON.stringify([request, cartSignature]);
      attempt = pendingInquiryAttempts.get(attemptKey);
      const retry = retryEmptyCart || attempt?.signature === signature;
      if (retryEmptyCart) attempt = previous;
      if (!retry) {
        if (isCart && cartInquiryItemsSignature() !== cartSignature) {
          throw new Error(cartText("inquiryCartChanged", "购物车已变化，请重新打开询价确认。", "Your cart changed. Reopen the inquiry to review it."));
        }
        const idempotency_key = `inquiry-${sourceType}-${window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`}`;
        attempt = { signature, body: { ...request, idempotency_key }, summary };
        pendingInquiryAttempts.set(attemptKey, attempt);
      }
      const inquiry = await authRequest(endpoint, { method: "POST", body: JSON.stringify(attempt.body) });
      if (pendingInquiryAttempts.get(attemptKey) === attempt) pendingInquiryAttempts.delete(attemptKey);
      const inquiryNumber = String(inquiry.inquiry_number || "");
      status.innerHTML = `${escapeCartHtml(cartText("inquirySubmitted", "询价已提交，销售人员将与您联系。询价编号：", "Inquiry submitted. Sales will contact you. Inquiry number: "))}<strong translate="no">${escapeCartHtml(inquiryNumber)}</strong>`;
      status.classList.remove("error");
      status.hidden = false;
      dialog.querySelector(".inquiry-fields").hidden = true;
      const footer = dialog.querySelector(".cart-confirm-actions");
      footer.innerHTML = `<a class="btn btn-primary" href="./account/#my-inquiries">${cartText("viewMyInquiries", "查看我的询价", "View My Inquiries")}</a>`;
      footer.querySelector("a").focus({ preventScroll: true });
    } catch (error) {
      if (attempt && [400, 404, 409, 422].includes(error.status) && pendingInquiryAttempts.get(attemptKey) === attempt) {
        pendingInquiryAttempts.delete(attemptKey);
      }
      status.textContent = `${cartText("inquiryFailed", "询价提交失败", "Inquiry submission failed")}: ${error.message}`;
      status.classList.add("error");
      status.hidden = false;
      const field = error.field && form.elements.namedItem(error.field);
      const target = field && !field.matches(":disabled") ? field : status;
      (window.botenCountryPicker?.control(target) ?? target).focus();
      submit.disabled = false;
      submit.textContent = original;
    }
  });
  dialog.addEventListener("close", () => { dialog.remove(); returnFocus?.focus?.(); }, { once: true });
  dialog.showModal();
}

function requestCurrentInquiry() {
  const issue = currentConfigurationIssue();
  if (issue) { setConfigSaveStatus(issue, "error"); updateCurrentConfigurationAvailability(); return; }
  return continueCurrentConfiguration(() => openInquiryDialog("current_device"), true);
}

function requestCartInquiry() {
  if (cartOperationsBlocked()) return;
  requireLogin(() => openInquiryDialog("cart"));
}

window.openCurrentInquiryDialog = requestCurrentInquiry;

function confirmCartRemoval(
  message,
  title = cartText("removeConfirmTitle", "删除所选配置", "Remove Selected Configurations"),
  options = {},
) {
  return new Promise((resolve) => {
    const returnFocus = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.className = "share-dialog cart-confirm-dialog";
    dialog.setAttribute("aria-labelledby", "cart-confirm-title");
    dialog.setAttribute("aria-describedby", "cart-confirm-message");
    dialog.innerHTML = `<form method="dialog" class="share-dialog-card cart-confirm-card">
      <header class="share-dialog-header">
        <div><span class="auth-kicker">${cartText("cart", "购物车", "CART")}</span><h2 id="cart-confirm-title">${escapeCartHtml(title)}</h2></div>
        <button class="btn btn-text btn-sm" type="submit" value="cancel" aria-label="${cartText("close", "关闭", "Close")}">✕</button>
      </header>
      <p id="cart-confirm-message" class="cart-confirm-message">${escapeCartHtml(message)}</p>
      <div class="cart-confirm-actions">
        <button class="btn btn-secondary" type="submit" value="cancel">${cartText("cancelAction", "取消", "Cancel")}</button>
        <button class="btn ${options.danger === false ? "btn-primary" : "btn-danger"}" type="submit" value="confirm">${escapeCartHtml(options.confirmLabel || cartText("confirmRemoveAction", "确认删除", "Remove"))}</button>
      </div>
    </form>`;
    document.body.appendChild(dialog);
    dialog.addEventListener("close", () => {
      const confirmed = dialog.returnValue === "confirm";
      dialog.remove();
      if (!confirmed && returnFocus instanceof HTMLElement) returnFocus.focus({ preventScroll: true });
      resolve(confirmed);
    }, { once: true });
    dialog.showModal();
  });
}

window.confirmCartRemoval = confirmCartRemoval;

function openCartPanel({ refresh = true } = {}) {
  const panel = document.getElementById("cart-panel"); const backdrop = document.getElementById("cart-backdrop");
  if (!panel || !backdrop) return;
  if (!panel.classList.contains("open")) panel._returnFocus = document.activeElement;
  panel.classList.add("open"); backdrop.classList.add("open"); panel.setAttribute("aria-hidden", "false"); backdrop.setAttribute("aria-hidden", "false");
  [document.querySelector(".site-header"), document.querySelector(".main"), document.querySelector(".site-footer")].filter(Boolean).forEach((region) => { region.inert = true; });
  document.body.style.overflow = "hidden";
  requestAnimationFrame(() => document.getElementById("cart-close")?.focus());
  if (refresh) scheduleCartRefresh();
}

function closeCartPanel() {
  const panel = document.getElementById("cart-panel"); const backdrop = document.getElementById("cart-backdrop");
  if (!panel || !backdrop) return;
  panel.classList.remove("open"); backdrop.classList.remove("open"); panel.setAttribute("aria-hidden", "true"); backdrop.setAttribute("aria-hidden", "true");
  [document.querySelector(".site-header"), document.querySelector(".main"), document.querySelector(".site-footer")].filter(Boolean).forEach((region) => { region.inert = false; });
  document.body.style.overflow = "";
  panel._returnFocus?.focus({ preventScroll: true }); panel._returnFocus = null;
}

function trapCartFocus(event) {
  const panel = document.getElementById("cart-panel");
  if (event.key !== "Tab" || !panel?.classList.contains("open") || document.querySelector("dialog[open]")) return;
  const items = Array.from(panel.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((item) => !item.hidden);
  if (!items.length) return;
  const first = items[0]; const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}

function initCart() {
  renderCartCount(); renderCartPanel(); updateEditStatus();
  subscribeAuth(() => {
    if (currentCartOwner() !== cartOwner) void refreshServerCart();
  });
  if (isAuthenticated()) void refreshServerCart();
  document.getElementById("save-cart")?.addEventListener("click", addCurrentConfigToCart);
  document.getElementById("cancel-config-edit")?.addEventListener("click", () => cancelConfigEdit(true));
  document.getElementById("share-close")?.addEventListener("click", () => document.getElementById("share-dialog").close());
  document.getElementById("share-copy")?.addEventListener("click", copyShareCode);
  document.getElementById("share-code")?.addEventListener("click", copyShareCode);
  document.getElementById("cart-toggle")?.addEventListener("click", () => isAuthenticated() ? openCartPanel() : requireLogin(openCartPanel));
  document.getElementById("cart-close")?.addEventListener("click", closeCartPanel);
  document.getElementById("cart-clear")?.addEventListener("click", clearCurrentCart);
  document.getElementById("cart-retry")?.addEventListener("click", scheduleCartRefresh);
  document.getElementById("cart-backdrop")?.addEventListener("click", closeCartPanel);
  document.getElementById("cart-share-export")?.addEventListener("click", () => requireLogin(openCartShareExport));
  document.getElementById("cart-inquiry")?.addEventListener("click", requestCartInquiry);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && document.getElementById("cart-panel")?.classList.contains("open")) scheduleCartRefresh();
  });
  document.addEventListener("close", () => queueMicrotask(runScheduledCartRefresh), true);
  window.addEventListener("beforeunload", (event) => { if (editingConfig) { event.preventDefault(); event.returnValue = ""; } });
  document.addEventListener("keydown", (event) => {
    const panel = document.getElementById("cart-panel");
    if (event.key === "Escape" && panel?.classList.contains("open") && !document.querySelector("dialog[open]")) closeCartPanel();
    trapCartFocus(event);
  });
}

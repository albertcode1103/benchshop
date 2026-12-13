const catalogMarketplaceState = {
  type: "tools",
  items: [],
  categories: [],
  category: "all",
  query: "",
  loading: false,
  loadError: "",
  feedback: new Map(),
  pendingQuantities: new Map(),
  pendingVersions: new Map(),
  pendingTypes: new Map(),
  saving: false,
  ownerId: null
};

const marketplaceText = (key, zh, en) => {
  const translated = window.botenI18n?.t(key);
  return translated && translated !== key ? translated : (localStorage.getItem("boten-language") === "en" ? en : zh);
};

function marketplaceLanguage() {
  return localStorage.getItem("boten-language") === "en" ? "en" : "zh";
}

function escapeMarketplaceHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
  }[char]));
}

function setMarketplaceStatus(message = "", kind = "", type = catalogMarketplaceState.type) {
  if (message || kind) catalogMarketplaceState.feedback.set(type, {message, kind});
  else catalogMarketplaceState.feedback.delete(type);
}

function renderMarketplaceCategories() {
  const container = document.getElementById("catalog-category-filters");
  if (!container) return;
  const categories = catalogMarketplaceState.categories.length
    ? catalogMarketplaceState.categories.map((category) => [category.id, category.name])
    : [...new Map(catalogMarketplaceState.items.map((item) => [item.category_id, item.category_name])).entries()];
  const entries = [["all", marketplaceText("allCategories", "全部", "All")], ...categories];
  if (!entries.some(([id]) => id === catalogMarketplaceState.category)) catalogMarketplaceState.category = "all";
  container.innerHTML = entries.map(([id, name]) => `
    <button type="button" class="catalog-filter-chip ${catalogMarketplaceState.category === id ? "active" : ""}"
      data-catalog-category="${escapeMarketplaceHtml(id)}" aria-pressed="${catalogMarketplaceState.category === id}">
      ${escapeMarketplaceHtml(name || "--")}
    </button>`).join("");
  container.querySelectorAll("[data-catalog-category]").forEach((button) => {
    button.addEventListener("focus", () => button.scrollIntoView({ block: "nearest", inline: "nearest" }));
    button.addEventListener("click", () => {
      catalogMarketplaceState.category = button.dataset.catalogCategory;
      renderCatalogMarketplace();
      container.querySelector(`[data-catalog-category="${CSS.escape(catalogMarketplaceState.category)}"]`)?.focus({ preventScroll: true });
    });
  });
}

function filteredMarketplaceItems() {
  const query = catalogMarketplaceState.query.trim().toLocaleLowerCase();
  return catalogMarketplaceState.items.filter((item) => {
    if (catalogMarketplaceState.category !== "all" && item.category_id !== catalogMarketplaceState.category) return false;
    if (!query) return true;
    return [item.code, item.name, item.description, item.category_name]
      .some((value) => String(value || "").toLocaleLowerCase().includes(query));
  });
}

function currentMarketplaceCart() {
  return typeof window.getCatalogCartSnapshot === "function"
    ? window.getCatalogCartSnapshot(catalogMarketplaceState.type)
    : [];
}

function aggregateMarketplaceCart() {
  const aggregated = new Map();
  currentMarketplaceCart().forEach((item) => {
    const key = item.optionId || item.id;
    const current = aggregated.get(key) || { optionId: key, code: item.code, name: item.name, quantity: 0 };
    current.quantity += Number(item.quantity || 1);
    aggregated.set(key, current);
  });
  catalogMarketplaceState.pendingQuantities.forEach((quantity, optionId) => {
    if (catalogMarketplaceState.pendingTypes.get(optionId) !== catalogMarketplaceState.type) return;
    const catalogItem = catalogMarketplaceState.items.find((item) => item.id === optionId);
    const current = aggregated.get(optionId);
    if (!catalogItem && !current) return;
    if (quantity <= 0) {
      aggregated.delete(optionId);
      return;
    }
    aggregated.set(optionId, {
      optionId,
      code: current?.code || catalogItem?.code,
      name: current?.name || catalogItem?.name,
      quantity
    });
  });
  return aggregated;
}

async function stageMarketplaceQuantity(optionId, target) {
  if (!optionId || catalogMarketplaceState.saving || !Number.isInteger(target) || target < 0 || target > 999) return;
  const item = catalogMarketplaceState.items.find((candidate) => candidate.id === optionId);
  const original = currentMarketplaceCart().filter(entry => (entry.optionId || entry.id) === optionId);
  const originalQuantity = original.reduce((total, entry) => total + Number(entry.quantity || 1), 0);
  if (target === 0 && originalQuantity > 0 && aggregateMarketplaceCart().has(optionId)) {
    const message = marketplaceText(
      "confirmRemoveCatalogItem",
      "确定从购物车中移除“{name}”吗？",
      "Remove “{name}” from the cart?"
    ).replace("{name}", item?.name || "--");
    const title = marketplaceText("removeCartItemTitle", "移除购物车项目", "Remove Cart Item");
    const confirmed = await window.confirmCartRemoval?.(message, title);
    if (!confirmed) { renderCatalogMarketplace(); return; }
  }
  if (!catalogMarketplaceState.pendingVersions.has(optionId)) {
    catalogMarketplaceState.pendingVersions.set(optionId, Object.fromEntries(original.map(entry => [entry.id, entry.version])));
    catalogMarketplaceState.pendingTypes.set(optionId, catalogMarketplaceState.type);
  }
  if (target === originalQuantity) {
    catalogMarketplaceState.pendingQuantities.delete(optionId);
    catalogMarketplaceState.pendingVersions.delete(optionId);
    catalogMarketplaceState.pendingTypes.delete(optionId);
  } else catalogMarketplaceState.pendingQuantities.set(optionId, target);
  setMarketplaceStatus();
  renderCatalogMarketplace();
}

async function updateMarketplaceCart() {
  if (catalogMarketplaceState.saving) return;
  const type = catalogMarketplaceState.type;
  const owner = catalogMarketplaceState.ownerId;
  const changes = [...catalogMarketplaceState.pendingQuantities]
    .filter(([id]) => catalogMarketplaceState.pendingTypes.get(id) === type);
  if (!changes.length) return;
  catalogMarketplaceState.saving = true;
  setMarketplaceStatus("", "", type);
  renderCatalogMarketplace();
  let applied = 0;
  let resultMessage = "", resultKind = "success";
  try {
    for (const [id, quantity] of changes) {
      if (owner !== catalogMarketplaceState.ownerId) return;
      await authRequest(`/cart/catalog-options/${encodeURIComponent(id)}`, {
        method: "PUT",
        body: JSON.stringify({quantity, lang: marketplaceLanguage(), expected_versions: catalogMarketplaceState.pendingVersions.get(id)})
      });
      applied++;
    }
  } catch (error) {
    resultMessage = `${marketplaceLanguage() === "en" ? `Updated ${applied} of ${changes.length}; review before retrying` : `已更新 ${applied}/${changes.length} 项，请核对后重试`}：${error.message}`;
    resultKind = "error";
  } finally {
    if (owner === catalogMarketplaceState.ownerId) {
      changes.forEach(([id]) => {
        catalogMarketplaceState.pendingQuantities.delete(id);
        catalogMarketplaceState.pendingVersions.delete(id);
        catalogMarketplaceState.pendingTypes.delete(id);
      });
      try {
        if (typeof window.refreshCatalogCartOnly === "function") await window.refreshCatalogCartOnly();
        else if (typeof refreshServerCart === "function" && await refreshServerCart() === false) throw new Error();
      } catch {
        const message = marketplaceLanguage() === "en" ? "Cart refresh failed; reload before continuing" : "购物车刷新失败，请重新加载后再操作";
        resultMessage = [resultMessage, message].filter(Boolean).join(" · ");
        resultKind = "error";
      }
      if (owner === catalogMarketplaceState.ownerId) setMarketplaceStatus(resultMessage, resultKind, type);
    }
    catalogMarketplaceState.saving = false;
    renderCatalogMarketplace();
  }
}

function marketplaceSummaryRow(item) {
  return `<div class="catalog-summary-row"><span><strong>${escapeMarketplaceHtml(window.normalizeCatalogCode(item.code) || "--")}</strong><small>${escapeMarketplaceHtml(window.catalogDisplayName(item.name, item.code) || "--")}</small></span><b>× ${Number(item.quantity || 1)}</b></div>`;
}

function renderMarketplaceSummary() {
  const toolMode = catalogMarketplaceState.type === "tools";
  const cartTitle = document.getElementById("catalog-cart-summary-title");
  const cartList = document.getElementById("catalog-cart-summary-list");
  const cartCount = document.getElementById("catalog-cart-summary-count");
  const toggle = document.getElementById("catalog-summary-toggle");
  const toggleLabel = document.getElementById("catalog-summary-toggle-label");
  const toggleCount = document.getElementById("catalog-summary-toggle-count");
  const closeButton = document.getElementById("catalog-summary-close");
  const updateButton = document.getElementById("catalog-summary-update");
  if (!cartList) return;

  if (cartTitle) cartTitle.textContent = toolMode
    ? (marketplaceLanguage() === "en" ? "Selected tools" : "已选工具")
    : (marketplaceLanguage() === "en" ? "Selected accessories" : "已选附件");
  const cartItems = [...aggregateMarketplaceCart().values()];
  cartList.innerHTML = cartItems.length
    ? cartItems.map(marketplaceSummaryRow).join("")
    : `<p class="catalog-summary-empty">${marketplaceText("nothingInCartType", "购物车中暂无此类项目", "No items of this type in the cart")}</p>`;
  const countText = (count) => marketplaceText("cartGroupCount", "{count} 项", "{count} items").replace("{count}", count);
  if (cartCount) cartCount.textContent = countText(cartItems.length);
  const cartLabel = toolMode
    ? (marketplaceLanguage() === "en" ? "Selected tools" : "已选工具")
    : (marketplaceLanguage() === "en" ? "Selected accessories" : "已选附件");
  if (toggleLabel) toggleLabel.textContent = cartLabel;
  if (toggleCount) { toggleCount.textContent = String(cartItems.length); toggleCount.hidden = cartItems.length === 0; }
  if (toggle) toggle.setAttribute("aria-label", `${cartLabel}，${countText(cartItems.length)}`);
  if (closeButton) closeButton.setAttribute("aria-label", marketplaceText("close", "关闭已选项目", "Close selected items"));
  const feedback = catalogMarketplaceState.feedback.get(catalogMarketplaceState.type);
  const dirty = [...catalogMarketplaceState.pendingTypes.values()].includes(catalogMarketplaceState.type);
  const saved = !dirty && feedback?.kind === "success";
  if (updateButton) {
    updateButton.textContent = catalogMarketplaceState.saving ? marketplaceText("updatingCart", "更新中…", "Updating…")
      : saved ? marketplaceText("cartUpdated", "购物车已更新", "Cart updated")
      : marketplaceText("updateCart", "更新购物车", "Update cart");
    updateButton.disabled = catalogMarketplaceState.saving || !dirty;
  }
  const status = document.getElementById("catalog-summary-status");
  const error = feedback?.kind === "error" ? feedback.message : "";
  if (status) {
    if (status.textContent !== error) status.textContent = error;
    status.hidden = !error;
  }
  const announcement = document.getElementById("catalog-summary-announcement");
  const successMessage = saved ? updateButton?.textContent || "" : "";
  if (announcement && announcement.textContent !== successMessage) announcement.textContent = successMessage;

}

function bindCatalogSummaryDrawer() {
  const toggle = document.getElementById("catalog-summary-toggle");
  const panel = document.getElementById("catalog-summary-panel");
  const closeButton = document.getElementById("catalog-summary-close");
  const backdrop = document.getElementById("drawer-backdrop");
  if (!toggle || !panel || !closeButton || !backdrop) return;

  let previousFocus = null;
  const desktop = window.matchMedia("(min-width: 1024px)");
  panel.inert = !desktop.matches;
  const pageRegions = [document.querySelector(".site-header"), document.querySelector(".config-stage"), document.querySelector(".site-footer")].filter(Boolean);
  const focusable = () => Array.from(panel.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((item) => !item.hidden);
  const closeDrawer = (restoreFocus = true) => {
    if (!panel.classList.contains("open")) return;
    panel.classList.remove("open");
    panel.inert = !desktop.matches;
    backdrop.classList.remove("open");
    toggle.setAttribute("aria-expanded", "false");
    panel.removeAttribute("aria-modal");
    pageRegions.forEach((region) => { region.inert = false; });
    document.body.style.overflow = "";
    if (restoreFocus && !toggle.hidden) previousFocus?.focus?.({ preventScroll: true });
    previousFocus = null;
  };
  const openDrawer = () => {
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    previousFocus = document.activeElement;
    panel.inert = false;
    panel.classList.add("open");
    backdrop.classList.add("open");
    toggle.setAttribute("aria-expanded", "true");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    pageRegions.forEach((region) => { region.inert = true; });
    document.body.style.overflow = "hidden";
    requestAnimationFrame(() => closeButton.focus());
  };

  window.botenCloseCatalogSummary = closeDrawer;
  toggle.addEventListener("click", openDrawer);
  closeButton.addEventListener("click", () => closeDrawer());
  backdrop.addEventListener("click", () => closeDrawer());
  desktop.addEventListener("change", (event) => { if (event.matches) closeDrawer(false); panel.inert = !event.matches && !panel.classList.contains("open"); });
  document.addEventListener("keydown", (event) => {
    if (!panel.classList.contains("open")) return;
    if (event.key === "Escape") { event.preventDefault(); closeDrawer(); return; }
    if (event.key !== "Tab") return;
    const items = focusable();
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
}

function renderCatalogMarketplace() {
  const grid = document.getElementById("catalog-product-grid");
  const empty = document.getElementById("catalog-marketplace-empty");
  const panel = document.getElementById("catalog-marketplace-panel");
  if (!grid || !empty || !panel) return;
  renderMarketplaceCategories();
  const items = filteredMarketplaceItems();
  const cartQuantities = aggregateMarketplaceCart();
  panel.setAttribute("aria-labelledby", `catalog-tab-${catalogMarketplaceState.type}`);
  const filtered = Boolean(catalogMarketplaceState.query.trim()) || catalogMarketplaceState.category !== "all";
  const count = document.getElementById("catalog-results-count");
  const clear = document.getElementById("catalog-clear-filters");
  if (count) {
    count.hidden = catalogMarketplaceState.loading || catalogMarketplaceState.loadError;
    count.textContent = marketplaceText("catalogResultCount", "{shown} / {total} 件商品", "{shown} / {total} products")
      .replace("{shown}", items.length).replace("{total}", catalogMarketplaceState.items.length);
  }
  if (clear) {
    clear.hidden = !filtered;
    clear.textContent = marketplaceText("clearCatalogFilters", "清除筛选", "Clear filters");
  }
  const loading = catalogMarketplaceState.loading;
  const loadError = catalogMarketplaceState.loadError;
  empty.hidden = !loading && !loadError && items.length > 0;
  empty.textContent = loading ? marketplaceText("loading", "正在加载…", "Loading…") : loadError ||
    (filtered && catalogMarketplaceState.items.length
      ? marketplaceText("catalogNoMatches", "没有匹配的商品，请调整搜索或清除筛选。", "No matching products. Try another search or clear filters.")
      : marketplaceText("catalogNoProducts", "暂无商品", "No products available"));
  if (loadError) {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn-secondary btn-sm";
    retry.textContent = marketplaceText("retry", "重试", "Retry");
    retry.addEventListener("click", loadMarketplaceItems);
    empty.append(" ", retry);
  }
  grid.innerHTML = (loading || loadError ? [] : items).map((item) => {
    const image = window.botenAssetUrl(item.image_path) || "assets/images/placeholder-option.svg";
    const imageWidth = Number(item.image_width) || 640;
    const imageHeight = Number(item.image_height) || 320;
    const description = item.description || "";
    const inCartQuantity = cartQuantities.get(item.id)?.quantity || 0;
    const selected = inCartQuantity > 0;
    const quantityId = `catalog-quantity-${escapeMarketplaceHtml(item.id)}`;
    return `<article class="catalog-product-card${selected ? " selected" : ""}" data-catalog-item="${escapeMarketplaceHtml(item.id)}">
      <span class="catalog-product-selected-mark" role="img" ${selected ? "" : "hidden"} aria-label="${marketplaceText("selectedItem", "已选择", "Selected")}"><span aria-hidden="true">✓</span></span>
      <button class="catalog-product-media" type="button" aria-haspopup="dialog" aria-label="${marketplaceLanguage() === "en" ? "View details" : "查看详情"} · ${escapeMarketplaceHtml(item.name || item.code)}">
        <img ${window.BenchShopImages?.attributes(image, 480) || `src="${escapeMarketplaceHtml(image)}"`} alt="" width="${imageWidth}" height="${imageHeight}" loading="lazy" data-image-placeholder="assets/images/placeholder-option.svg" />
      </button>
      <div class="catalog-product-body">
        <div class="catalog-product-code">${escapeMarketplaceHtml(window.normalizeCatalogCode(item.code) || "--")}</div>
        <h3>${escapeMarketplaceHtml(window.catalogDisplayName(item.name, item.code) || "--")}</h3>
        ${description ? `<p>${escapeMarketplaceHtml(description)}</p>` : ""}
      </div>
      <footer class="catalog-product-actions">
        <div class="catalog-quantity-field"><label class="catalog-quantity-label" for="${quantityId}">${marketplaceText("quantityLabel", "数量：", "Quantity:")}</label>
          <span class="catalog-quantity-control">
            <button type="button" data-quantity-step="-1" aria-label="${marketplaceLanguage() === "en" ? "Decrease quantity" : "减少数量"}">−</button>
            <input id="${quantityId}" type="number" min="0" max="999" step="1" value="${inCartQuantity}" inputmode="numeric" aria-label="${marketplaceText("quantity", "数量", "Quantity")}" ${catalogMarketplaceState.saving ? "disabled" : ""} />
            <button type="button" data-quantity-step="1" aria-label="${marketplaceLanguage() === "en" ? "Increase quantity" : "增加数量"}">+</button>
          </span>
        </div>
      </footer>
    </article>`;
  }).join("");

  grid.querySelectorAll("[data-quantity-step]").forEach((button) => {
    button.addEventListener("click", async () => {
      const input = button.parentElement?.querySelector("input");
      if (!input) return;
      const optionId = button.closest("[data-catalog-item]")?.dataset.catalogItem;
      const step = Number(button.dataset.quantityStep);
      const next = Math.max(0, Math.min(999, Number(input.value || 0) + step));
      await stageMarketplaceQuantity(optionId, next);
    });
  });
  grid.querySelectorAll('.catalog-quantity-control input').forEach((input) => {
    input.addEventListener("change", async () => {
      const value = Number(input.value);
      if (input.value === "" || !Number.isInteger(value) || value < 0 || value > 999) {
        setMarketplaceStatus(marketplaceLanguage() === "en" ? "Enter a whole number from 0 to 999" : "请输入 0 到 999 的整数", "error");
        renderCatalogMarketplace(); return;
      }
      await stageMarketplaceQuantity(input.closest("[data-catalog-item]")?.dataset.catalogItem, value);
    });
  });
  renderMarketplaceSummary();
}

async function loadMarketplaceItems() {
  const requestId = catalogMarketplaceState.requestId = (catalogMarketplaceState.requestId || 0) + 1;
  catalogMarketplaceState.loading = true;
  catalogMarketplaceState.loadError = "";
  renderCatalogMarketplace();
  try {
    const result = await catalogRequest(`/api/v1/catalog/items?type=${encodeURIComponent(catalogMarketplaceState.type)}&lang=${marketplaceLanguage()}`);
    if (requestId !== catalogMarketplaceState.requestId) return;
    catalogMarketplaceState.items = Array.isArray(result.items) ? result.items : [];
    catalogMarketplaceState.categories = Array.isArray(result.categories) ? result.categories : [];
  } catch (error) {
    if (requestId !== catalogMarketplaceState.requestId) return;
    catalogMarketplaceState.loadError = `${marketplaceText("requestFailed", "加载失败", "Load failed")}：${error.message}`;
    catalogMarketplaceState.items = [];
    catalogMarketplaceState.categories = [];
  } finally {
    if (requestId === catalogMarketplaceState.requestId) {
      catalogMarketplaceState.loading = false;
      renderCatalogMarketplace();
    }
  }
}

function selectMarketplaceType(button) {
  const type = button.dataset.catalogType;
  if (!type || type === catalogMarketplaceState.type) return;
  catalogMarketplaceState.type = type;
  document.querySelectorAll("[data-catalog-type]").forEach((tab) => {
    const active = tab.dataset.catalogType === type;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  loadMarketplaceItems();
}

window.selectMarketplaceCatalog = function selectMarketplaceCatalog(type) {
  if (!["tools", "accessories"].includes(type)) return;
  catalogMarketplaceState.type = type;
  document.querySelectorAll("[data-catalog-type]").forEach((tab) => {
    const active = tab.dataset.catalogType === type;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  const title = document.getElementById("catalog-marketplace-title");
  if (title) title.textContent = type === "tools"
    ? marketplaceText("serviceTools", "维修工具", "Service Tools")
    : marketplaceText("accessories", "设备附件", "Accessories");
  loadMarketplaceItems();
};

function showCatalogItemDetail(item) {
  const dialog = document.getElementById("catalog-item-detail");
  const en = marketplaceLanguage() === "en";
  const name = window.catalogDisplayName(item.name, item.code) || item.code || "--";
  dialog.querySelector("#catalog-detail-name").textContent = name;
  dialog.querySelector("#catalog-detail-code").textContent = window.normalizeCatalogCode(item.code);
  dialog.querySelector("form button").setAttribute("aria-label", en ? "Close" : "关闭");
  const description = dialog.querySelector(".catalog-detail-description");
  description.textContent = item.description || "";
  description.hidden = !description.textContent.trim();
  const photo = dialog.querySelector(".catalog-detail-photo");
  const views = dialog.querySelector(".catalog-detail-views");
  views.replaceChildren();
  const paths = [...new Set([item.image_path, ...(Array.isArray(item.images) ? item.images.map(image => image.image_path) : [])].filter(Boolean))];
  if (!paths.length) paths.push("assets/images/placeholder-option.svg");
  function select(index) {
    window.BenchShopImages.set(photo, window.botenAssetUrl(paths[index]), 960);
    photo.alt = paths.length === 1 ? name : `${name} (${index + 1}/${paths.length})`;
    Array.from(views.children).forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
  }
  if (paths.length > 1) paths.forEach((path, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-secondary";
    button.textContent = String(index + 1);
    button.setAttribute("aria-label", en ? `Image ${index + 1}` : `第 ${index + 1} 张图片`);
    button.onclick = () => select(index);
    views.append(button);
  });
  select(0);
  dialog.showModal();
  dialog.querySelector(".catalog-detail-content").scrollTop = 0;
}

function initCatalogMarketplace() {
  const tabs = document.getElementById("catalog-type-tabs");
  const search = document.getElementById("catalog-marketplace-search");
  if (!tabs || !search) return;
  document.getElementById("catalog-product-grid").addEventListener("click", event => {
    const trigger = event.target.closest("button.catalog-product-media");
    if (!trigger) return;
    const item = catalogMarketplaceState.items.find(entry => String(entry.id) === trigger.closest("article").dataset.catalogItem);
    if (item) showCatalogItemDetail(item);
  });
  tabs.addEventListener("click", (event) => {
    const button = event.target.closest("[data-catalog-type]");
    if (button) selectMarketplaceType(button);
  });
  tabs.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const buttons = Array.from(tabs.querySelectorAll("[data-catalog-type]"));
    const current = buttons.indexOf(document.activeElement);
    if (current < 0) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (current + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
    selectMarketplaceType(buttons[next]);
  });
  search.addEventListener("input", () => {
    catalogMarketplaceState.query = search.value;
    renderCatalogMarketplace();
  });
  document.getElementById("catalog-clear-filters")?.addEventListener("click", () => {
    catalogMarketplaceState.query = "";
    catalogMarketplaceState.category = "all";
    search.value = "";
    renderCatalogMarketplace();
    search.focus({ preventScroll: true });
  });
  bindCatalogSummaryDrawer();
  document.getElementById("catalog-summary-update")?.addEventListener("click", () => requireLogin(updateMarketplaceCart));
  catalogMarketplaceState.ownerId = currentUser?.id || null;
  subscribeAuth(user => {
    if (catalogMarketplaceState.ownerId && catalogMarketplaceState.ownerId !== user?.id) {
      catalogMarketplaceState.pendingQuantities.clear();
      catalogMarketplaceState.feedback.clear();
      catalogMarketplaceState.pendingVersions.clear();
      catalogMarketplaceState.pendingTypes.clear();
    }
    catalogMarketplaceState.ownerId = user?.id || null;
    renderCatalogMarketplace();
  });
  window.addEventListener("boten:cart-updated", renderCatalogMarketplace);
  renderMarketplaceSummary();
}

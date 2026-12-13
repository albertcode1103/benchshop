/* Independent kit selection keeps its draft separate from device configuration. */
window.initializeStandaloneKits = function initializeStandaloneKits(deviceState) {
  const mode = document.getElementById('purchase-mode');
  const list = document.getElementById('standalone-kit-list');
  const filters = document.getElementById('standalone-kit-filters');
  const add = document.getElementById('standalone-kit-add');
  const status = document.getElementById('standalone-kit-status');
  const summary = document.getElementById('standalone-kit-summary');
  const summaryTitle = document.getElementById('kit-summary-title');
  const summaryCount = document.getElementById('kit-summary-count');
  const summaryList = document.getElementById('kit-summary-list');
  const summaryEmpty = document.getElementById('kit-summary-empty');
  const summaryClear = document.getElementById('kit-summary-clear');
  const summaryStatus = document.getElementById('kit-summary-status');
  const summaryAnnouncement = document.getElementById('kit-summary-announcement');
  const summaryAdd = document.getElementById('kit-summary-add');
  const summaryToggle = document.getElementById('kit-summary-toggle');
  const summaryPanel = document.getElementById('kit-summary-panel');
  const summaryClose = document.getElementById('kit-summary-close');
  const backdrop = document.getElementById('drawer-backdrop');
  if (!mode || !list || !add) return;
  const en = localStorage.getItem('boten-language') === 'en';
  const copy = (zh, english) => en ? english : zh;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const storageKey = 'boten-standalone-kit-draft';
  const placeholderImage = 'assets/images/placeholder-option.svg';
  let draft;
  try { draft = JSON.parse(sessionStorage.getItem(storageKey) || '{}'); } catch (_) { draft = {}; }
  if (!draft || typeof draft !== 'object') draft = {};
  let currentModel = null;
  let currentCategories = [];
  let currentOptions = new Map();
  let activeCategory = 'all';
  let submitState = 'idle';
  let feedbackTimer;
  const submitLabels = {
    idle: copy('将套件加入购物车', 'Add kits to cart'),
    adding: copy('正在加入购物车…', 'Adding to cart…'),
    added: copy('已加入购物车', 'Added to cart'),
  };
  const save = () => { try { sessionStorage.setItem(storageKey, JSON.stringify(draft)); } catch (_) {} };

  function setSubmitState(next) {
    clearTimeout(feedbackTimer);
    submitState = next;
    add.textContent = submitLabels[next];
    if (summaryAdd) summaryAdd.textContent = submitLabels[next];
    if (summaryAnnouncement) summaryAnnouncement.textContent = next === 'added' ? submitLabels.added : '';
    if (next === 'added') feedbackTimer = setTimeout(() => setSubmitState('idle'), 2500);
  }

  mode.options[0].textContent = copy('购买设备与套件', 'Device and kits');
  mode.options[1].textContent = copy('仅购买套件', 'Kits only');
  document.getElementById('purchase-mode-label').textContent = copy('购买模式', 'Purchase mode');
  document.getElementById('standalone-kit-title').textContent = copy('选择测试套件', 'Choose test kits');
  if (filters) filters.setAttribute('aria-label', copy('套件分类', 'Kit categories'));
  if (summaryTitle) summaryTitle.textContent = copy('已选套件', 'Selected kits');
  if (summaryClear) summaryClear.textContent = copy('重置', 'Reset');
  if (summaryEmpty) summaryEmpty.textContent = copy('尚未选择套件', 'No kits selected');
  if (summaryClose) summaryClose.setAttribute('aria-label', copy('关闭已选套件', 'Close selected kits'));
  setSubmitState('idle');
  mode.value = draft.mode === 'kits' ? 'kits' : 'device';
  document.body.dataset.purchaseMode = mode.value;
  mode.addEventListener('change', () => {
    if (submitState === 'added') setSubmitState('idle');
    closeKitSummary(false);
    draft.mode = mode.value;
    document.body.dataset.purchaseMode = mode.value;
    save();
  });

  let previousFocus = null;
  const regions = [document.querySelector('.site-header'), document.querySelector('.config-stage'), document.querySelector('.site-footer')].filter(Boolean);
  function closeKitSummary(restoreFocus = true) {
    if (!summaryPanel?.classList.contains('open')) return;
    summaryPanel.classList.remove('open');
    backdrop?.classList.remove('open');
    summaryToggle?.setAttribute('aria-expanded', 'false');
    summaryPanel.removeAttribute('aria-modal');
    summaryPanel.removeAttribute('role');
    regions.forEach(region => { region.inert = false; });
    document.body.style.overflow = '';
    if (restoreFocus) previousFocus?.focus?.({preventScroll:true});
    previousFocus = null;
  }
  summaryToggle?.addEventListener('click', () => {
    if (window.matchMedia('(min-width: 1024px)').matches) return;
    previousFocus = document.activeElement;
    summaryPanel.classList.add('open');
    backdrop?.classList.add('open');
    summaryToggle.setAttribute('aria-expanded', 'true');
    summaryPanel.setAttribute('role', 'dialog');
    summaryPanel.setAttribute('aria-modal', 'true');
    regions.forEach(region => { region.inert = true; });
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => summaryClose?.focus());
  });
  summaryClose?.addEventListener('click', () => closeKitSummary());
  backdrop?.addEventListener('click', () => closeKitSummary());
  window.matchMedia('(min-width: 1024px)').addEventListener('change', event => { if (event.matches) closeKitSummary(false); });
  document.addEventListener('keydown', event => {
    if (!summaryPanel?.classList.contains('open') || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape') { event.preventDefault(); closeKitSummary(); return; }
    if (event.key !== 'Tab') return;
    const items = Array.from(summaryPanel.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(item => !item.hidden);
    if (!items.length) return;
    if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1).focus(); }
    else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus(); }
  });
  window.botenCloseKitSummary = closeKitSummary;

  const optionCode = option => window.normalizeCatalogCode?.(option.code) || String(option.code || '').trim() || '--';
  const optionName = option => window.catalogDisplayName?.(option.name, option.code) || String(option.name || '').trim() || optionCode(option);
  const optionImage = option => option.image || placeholderImage;

  function selectedEntries() {
    if (!currentModel) return [];
    const quantities = draft[currentModel.id] || {};
    return Array.from(currentOptions.values())
      .filter(option => Number.isInteger(quantities[option.id]) && quantities[option.id] > 0)
      .map(option => ({option, quantity: quantities[option.id]}));
  }

  function summarize() {
    const entries = selectedEntries();
    const units = entries.reduce((total, entry) => total + entry.quantity, 0);
    if (summary) {
      summary.textContent = en
        ? `Selected ${entries.length} · ${units} ${units === 1 ? 'unit' : 'units'}`
        : `已选 ${entries.length} 项 · 共 ${units} 件`;
    }
    if (summaryCount) {
      summaryCount.textContent = en
        ? `${entries.length} ${entries.length === 1 ? 'item' : 'items'} · ${units} ${units === 1 ? 'unit' : 'units'}`
        : `${entries.length} 项 · ${units} 件`;
    }
    const toggleCount = document.getElementById('kit-summary-toggle-count');
    if (toggleCount) { toggleCount.textContent = String(entries.length); toggleCount.hidden = entries.length === 0; }
    if (summaryToggle) summaryToggle.setAttribute('aria-label', copy(`查看已选套件，${entries.length} 项，共 ${units} 件`, `View selected kits, ${entries.length} ${entries.length === 1 ? "item" : "items"}, ${units} ${units === 1 ? "unit" : "units"}`));
    if (summaryEmpty) summaryEmpty.hidden = entries.length > 0;
    if (summaryList) {
      summaryList.hidden = entries.length === 0;
      const selectedById = new Map(entries.map(entry => [entry.option.id, entry]));
      summaryList.innerHTML = currentCategories.map(category => {
        const selected = category.options.map(option => selectedById.get(option.id)).filter(Boolean);
        if (!selected.length) return '';
        return `<section class="kit-summary-group"><h3>${escape(category.name)}</h3>${selected.map(({option, quantity}) => `<div class="catalog-summary-row">
          <span><strong>${escape(optionCode(option))}</strong><small>${escape(optionName(option))}</small></span>
          <b>× ${quantity}</b>
        </div>`).join('')}</section>`;
      }).join('');
    }
    if (summaryClear) summaryClear.disabled = submitState === 'adding' || entries.length === 0;
    const disabled = submitState === 'adding' || entries.length === 0 || !!list.querySelector('input:invalid');
    add.disabled = disabled;
    if (summaryAdd) summaryAdd.disabled = disabled;
  }

  function setStatus(message, isError = false) {
    [status, summaryStatus].forEach(element => {
      if (!element) return;
      element.hidden = !message;
      element.classList.toggle('error', isError);
      element.textContent = message || '';
    });
  }

  function syncSelection() {
    const selected = new Set(selectedEntries().map(entry => entry.option.id));
    const quantities = draft[currentModel?.id] || {};
    list.querySelectorAll('.kit-group[data-kit-group]').forEach(group => {
      const category = currentCategories.find(item => item.id === group.dataset.kitGroup);
      const units = category.options.reduce((total, option) => total + (quantities[option.id] || 0), 0);
      group.querySelector('.kit-group-count').textContent = en
        ? `Selected ${units} ${units === 1 ? 'unit' : 'units'}`
        : `已选 ${units} 件`;
    });
    list.querySelectorAll('[data-kit-card]').forEach(card => {
      const isSelected = selected.has(card.dataset.kitCard);
      card.classList.toggle('selected', isSelected);
      const mark = card.querySelector('.catalog-product-selected-mark');
      if (mark) mark.hidden = !isSelected;
    });
    summarize();
  }

  function renderFilters() {
    if (!filters) return;
    const entries = [['all', copy('全部', 'All')], ...currentCategories.map(category => [category.id, category.name])];
    filters.hidden = entries.length <= 1;
    filters.innerHTML = entries.map(([id, name]) => `<button type="button" class="tab-btn catalog-filter-chip${activeCategory === id ? ' active' : ''}" data-kit-category="${escape(id)}" aria-pressed="${activeCategory === id}">${escape(name)}</button>`).join('');
  }

  function renderList() {
    if (!currentModel) { list.innerHTML = ''; return; }
    if (currentCategories.length === 0) {
      list.innerHTML = `<p class="kit-empty">${escape(copy('该设备暂无可单独购买的测试套件。', 'No standalone test kits are available for this device.'))}</p>`;
      return;
    }
    let categories = activeCategory === 'all'
      ? currentCategories
      : currentCategories.filter(category => category.id === activeCategory);
    if (categories.length === 0) {
      activeCategory = 'all';
      categories = currentCategories;
    }
    const quantities = draft[currentModel.id] || {};
    list.innerHTML = categories.map((category, groupIndex) => {
      const headingId = `standalone-kit-group-${groupIndex}`;
      const cards = category.options.map(option => {
        const quantity = Number.isInteger(quantities[option.id]) ? quantities[option.id] : 0;
        const selected = quantity > 0;
        const code = optionCode(option);
        const name = optionName(option);
        const description = option.description ? `<p>${escape(option.description)}</p>` : '';
        const quantityLabel = copy('数量', 'Quantity') + ': ' + name;
        return `<article class="catalog-product-card kit-choice${selected ? ' selected' : ''}" data-kit-card="${escape(option.id)}" data-kit-category="${escape(category.id)}">
          <span class="catalog-product-selected-mark" role="img" ${selected ? '' : 'hidden'} aria-label="${escape(copy('已选择', 'Selected'))}"><span aria-hidden="true">✓</span></span>
          <div class="catalog-product-media">
            <img src="${escape(optionImage(option))}" alt="" width="${Number(option.imageWidth) || 640}" height="${Number(option.imageHeight) || 320}" loading="lazy" data-image-placeholder="${escape(placeholderImage)}">
          </div>
          <div class="catalog-product-body">
            <div class="catalog-product-code">${escape(code)}</div>
            <h3>${escape(name)}</h3>
            ${description}
            ${option.specialNote ? `<div class="option-desc option-special-note">${escape(option.specialNote)}</div>` : ''}
          </div>
          <footer class="catalog-product-actions">
            <label class="catalog-quantity-field">
              <span class="catalog-quantity-label">${escape(copy('数量', 'Quantity'))}</span>
              <span class="catalog-quantity-control kit-quantity-control">
                <button type="button" data-kit-step="-1" data-kit-target="${escape(option.id)}" aria-label="${escape(copy('减少数量', 'Decrease quantity') + ': ' + name)}">−</button>
                <input type="number" min="0" max="999" step="1" inputmode="numeric" data-kit-option="${escape(option.id)}" value="${quantity}" aria-label="${escape(quantityLabel)}">
                <button type="button" data-kit-step="1" data-kit-target="${escape(option.id)}" aria-label="${escape(copy('增加数量', 'Increase quantity') + ': ' + name)}">+</button>
              </span>
            </label>
          </footer>
        </article>`;
      }).join('');
      return `<section class="kit-group" data-kit-group="${escape(category.id)}" aria-labelledby="${headingId}">
        <header class="kit-group-header"><h3 id="${headingId}">${escape(category.name)}</h3><span class="kit-group-count"></span></header>
        <div class="catalog-product-grid kit-options">${cards}</div>
      </section>`;
    }).join('');
    if (submitState === 'adding') list.querySelectorAll('input, button').forEach(control => { control.disabled = true; });
  }

  function render(snapshot) {
    const model = configData.models.find(item => item.id === snapshot.currentModelId);
    if (model?.id !== currentModel?.id && submitState === 'added') setSubmitState('idle');
    if (!model) {
      currentModel = null;
      currentCategories = [];
      currentOptions = new Map();
      list.innerHTML = '';
      if (filters) { filters.innerHTML = ''; filters.hidden = true; }
      summarize();
      return;
    }
    currentModel = model;
    const modelName = model.type || model.name || model.id;
    document.getElementById('standalone-kit-title').textContent = copy(`${modelName} · 仅购测试套件`, `${modelName} · Test kits only`);
    const quantities = draft[model.id] ||= {};
    currentCategories = model.categories
      .filter(category => !['motor', 'voltage', 'channel'].includes(category.id))
      .filter(category => category.options.length > 0);
    currentOptions = new Map();
    currentCategories.forEach(category => category.options.forEach(option => currentOptions.set(option.id, option)));
    if (activeCategory !== 'all' && !currentCategories.some(category => category.id === activeCategory)) {
      activeCategory = 'all';
    }
    renderFilters();
    renderList();
    syncSelection();
  }

  function optionInput(target) {
    return Array.from(list.querySelectorAll('[data-kit-option]')).find(input => input.dataset.kitOption === target);
  }

  list.addEventListener('input', event => {
    const input = event.target.closest('[data-kit-option]');
    if (!input || !currentModel || submitState === 'adding') return;
    if (submitState === 'added') setSubmitState('idle');
    const value = Number(input.value);
    const valid = input.value !== '' && Number.isInteger(value) && value >= 0 && value <= 999;
    input.setCustomValidity(valid ? '' : copy('请输入 0 到 999 的整数', 'Enter a whole number from 0 to 999'));
    const quantities = draft[currentModel.id] ||= {};
    quantities[input.dataset.kitOption] = valid ? value : 0;
    save();
    syncSelection();
  });

  list.addEventListener('click', event => {
    const button = event.target.closest('[data-kit-step]');
    if (!button || !currentModel) return;
    const input = optionInput(button.dataset.kitTarget);
    if (!input) return;
    const current = Number(input.value);
    const next = Math.min(999, Math.max(0, (Number.isFinite(current) ? Math.trunc(current) : 0) + Number(button.dataset.kitStep)));
    input.value = String(next);
    input.dispatchEvent(new Event('input', {bubbles: true}));
  });

  filters?.addEventListener('click', event => {
    const chip = event.target.closest('[data-kit-category]');
    if (!chip) return;
    activeCategory = chip.dataset.kitCategory;
    renderFilters();
    renderList();
    syncSelection();
    filters.querySelector(`[data-kit-category="${CSS.escape(activeCategory)}"]`)?.focus({preventScroll: true});
  });

  summaryClear?.addEventListener('click', () => {
    if (!currentModel) return;
    draft[currentModel.id] = {};
    save();
    setStatus('');
    render(deviceState.getSnapshot());
  });

  async function submit() {
    if (!currentModel || add.disabled) return;
    const modelId = currentModel.id;
    const quantities = draft[modelId] || {};
    const selected = selectedEntries();
    setSubmitState('adding');
    setStatus('');
    summarize();
    list.setAttribute('aria-busy', 'true');
    list.querySelectorAll('input, button').forEach(control => { control.disabled = true; });
    let added = false;
    let reviewCart = false;
    try {
      for (const {option, quantity} of selected) {
        const pending = draft.pending ||= {};
        const key = JSON.stringify([modelId, option.id]);
        pending[key] ||= `kit-${createPdfRequestKey()}`;
        save();
        await authRequest('/cart/kit-items', {method: 'POST', body: JSON.stringify({product_id: modelId, option_id: option.id, quantity, idempotency_key: pending[key]})});
        delete pending[key]; delete quantities[option.id]; save();
      }
      await refreshServerCart();
      added = true;
    } catch (error) {
      if (error.status === 409 || error.code === "CATALOG_CART_VERSION_CONFLICT") {
        const prefix = JSON.stringify([modelId]);
        Object.keys(draft.pending || {}).forEach(key => { if (key.startsWith(prefix)) delete draft.pending[key]; });
        delete draft[modelId]; save();
        try { await refreshServerCart(); } catch (_) {}
        setStatus(copy('数量已同步到购物车，请核对。', 'Cart synced. Review the quantities in the cart.'));
        reviewCart = true;
      } else {
        setStatus(copy('加入购物车失败：', 'Unable to add kits: ') + error.message, true);
      }
    } finally {
      list.removeAttribute('aria-busy');
      const snapshot = deviceState.getSnapshot();
      const showAdded = added && snapshot.currentModelId === modelId && mode.value === 'kits';
      setSubmitState(showAdded ? 'added' : 'idle');
      render(snapshot);
      if (showAdded && summaryPanel?.classList.contains('open') && document.activeElement === document.body) {
        summaryClose?.focus({preventScroll:true});
      }
    }
    if (reviewCart) {
      closeKitSummary(false);
      openCartPanel();
    }
  }
  add.addEventListener('click', () => requireLogin(submit));
  summaryAdd?.addEventListener('click', () => requireLogin(submit));
  deviceState.subscribe(render);
  render(deviceState.getSnapshot());
};


  const escapeOptionHtml = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));

  const rendererElements = {
    deviceSelect: document.getElementById("device-select"),
    pageTitle: document.getElementById("page-title"),
    pageSubtitle: document.getElementById("page-subtitle"),
    pageDesc: document.getElementById("page-desc"),
    overviewTitle: document.getElementById("overview-title"),
    specifications: document.getElementById("product-specifications"),
    previewArea: document.getElementById("preview-area"),
    colorSection: document.getElementById("color-section"),
    colorTitle: document.getElementById("color-title"),
    colorOptions: document.getElementById("color-options"),
    motorSection: document.getElementById("motor-section"),
    motorTitle: document.getElementById("motor-title"),
    motorOptions: document.getElementById("motor-options"),
    voltageSection: document.getElementById("voltage-section"),
    voltageTitle: document.getElementById("voltage-title"),
    voltageOptions: document.getElementById("voltage-options"),
    channelSection: document.getElementById("channel-section"),
    channelTitle: document.getElementById("channel-title"),
    channelOptions: document.getElementById("channel-options"),
    categoryTabs: document.getElementById("category-tabs"),
    specChips: document.getElementById("spec-chips"),
    optionsPanel: document.getElementById("options-panel"),
    summaryModelCode: document.getElementById("summary-model-code"),
    summaryModelName: document.getElementById("summary-model-name"),
    summaryList: document.getElementById("summary-list"),
    summaryEmpty: document.getElementById("summary-empty"),
    summaryToggle: document.getElementById("summary-toggle"),
    summaryClose: document.getElementById("summary-close"),
    drawerBackdrop: document.getElementById("drawer-backdrop"),
    summaryPanel: document.getElementById("summary-panel")
  };

  const sectionTitles = {
    zh: {
      color: "外观颜色",
      motor: "电机配置",
      voltage: "电源配置",
      channel: "通道配置"
    },
    en: {
      color: "Appearance",
      motor: "Motor",
      voltage: "Power Supply",
      channel: "Channels"
    }
  };

  function getSectionTitle(sectionId) {
    const language = localStorage.getItem("boten-language") === "en" ? "en" : "zh";
    return sectionTitles[language][sectionId];
  }

  let rendererStateRef = null;
  let currentSelectionView = "none";
  const selectionViewStorageKey = "boten-page-selection-view";

  function restoredSelectionView() {
    try {
      const navigation = performance.getEntriesByType("navigation")[0]?.type;
      if (navigation !== "reload" && navigation !== "back_forward") return "home";
      const entryView = navigation === "back_forward" ? history.state?.botenScroll?.view : null;
      if (["home", "device", "catalog:tools", "catalog:accessories"].includes(entryView)) return entryView;
      const savedView = sessionStorage.getItem(selectionViewStorageKey);
      if (["home", "device", "catalog:tools", "catalog:accessories"].includes(savedView)) return savedView;
    } catch (_) {}
    return "home";
  }

  function selectionCopy() {
    const english = localStorage.getItem("boten-language") === "en";
    return english
      ? { placeholder: "Choose a device or catalog", devices: "Devices", tools: "Service Tools", accessories: "Accessories" }
      : { placeholder: "请选择设备或目录", devices: "设备型号", tools: "维修工具", accessories: "设备附件" };
  }

  function applySelectionView(view) {
    currentSelectionView = ["home", "device", "catalog:tools", "catalog:accessories"].includes(view) ? view : "home";
    try {
      sessionStorage.setItem(selectionViewStorageKey, currentSelectionView);
    } catch (_) {}
    document.body.dataset.selectionView = currentSelectionView;
    const home = document.getElementById("home-page");
    if (home) home.hidden = currentSelectionView !== "home";
    document.getElementById("catalog-home-entry")?.setAttribute("aria-current", currentSelectionView === "home" ? "page" : "false");
    const showDevice = currentSelectionView === "device";
    document.querySelectorAll("[data-device-content]").forEach((element) => { element.hidden = !showDevice; });
    const marketplace = document.getElementById("catalog-marketplace");
    const showCatalog = currentSelectionView.startsWith("catalog:");
    if (marketplace) marketplace.hidden = !showCatalog;
    const catalogSummary = document.getElementById("catalog-summary-panel");
    if (catalogSummary) catalogSummary.hidden = !showCatalog;
    const catalogSummaryToggle = document.getElementById("catalog-summary-toggle");
    if (catalogSummaryToggle) catalogSummaryToggle.hidden = !showCatalog;
    if (!showCatalog) window.botenCloseCatalogSummary?.(false);
    if (!showDevice) { window.botenCloseKitSummary?.(false); window.botenCloseSummaryDrawer?.(false); }
  }

  function showDeviceSelection(modelId) {
    const model = configData.models.find((candidate) => candidate.id === modelId);
    if (!model) return false;
    applySelectionView("device");
    renderDeviceSelect(model);
    const viewport = rendererElements.previewArea?.querySelector(".gallery-viewport");
    if (viewport) updateGalleryPosition(viewport);
    return true;
  }

  window.botenShowDeviceSelection = showDeviceSelection;
  window.botenShowHome = () => {
    applySelectionView("home");
    if (rendererStateRef) renderDeviceSelect(configData.models.find(model => model.id === rendererStateRef.currentModelId));
    scrollToCatalogPageTop();
    document.getElementById("home-title")?.focus({ preventScroll: true });
  };

  function bindRenderer(state) {
    rendererStateRef = state;
    state.subscribe(render);
    bindDeviceSelect();
    bindDrawerEvents();
    bindStickyHeader();
    bindCategoryTabsScroll();
    const initialView = restoredSelectionView();
    applySelectionView(initialView);
    render(state.getSnapshot());
    if (initialView.startsWith("catalog:")) {
      window.selectMarketplaceCatalog?.(initialView.slice(8));
    }
  }

  function bindCategoryTabsScroll() {
    const tabs = rendererElements.categoryTabs;
    if (!tabs) return;

    tabs.addEventListener("wheel", (event) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || tabs.scrollWidth <= tabs.clientWidth) return;
      const nextLeft = Math.max(0, Math.min(tabs.scrollLeft + event.deltaY, tabs.scrollWidth - tabs.clientWidth));
      if (nextLeft === tabs.scrollLeft) return;
      event.preventDefault();
      tabs.scrollLeft = nextLeft;
    }, { passive: false });
  }

  function bindDeviceSelect() {
    if (!rendererElements.deviceSelect) return;
    rendererElements.deviceSelect.addEventListener("change", (e) => {
      const value = e.target.value;
      if (value.startsWith("device:")) {
        applySelectionView("device");
        rendererStateRef.setModel(value.slice(7));
        scrollToCatalogPageTop();
      } else if (value.startsWith("catalog:")) {
        applySelectionView(value);
        window.selectMarketplaceCatalog?.(value.slice(8));
        scrollToCatalogPageTop();
      } else {
        applySelectionView("device");
        renderDeviceSelect(configData.models.find((model) => model.id === rendererStateRef.currentModelId));
      }
    });
  }

  function scrollToCatalogPageTop() {
    window.botenCancelScrollRestore?.();
    // Run after the drawer's focus restoration and synchronous view rendering.
    // Instant positioning also respects reduced-motion and cancels old smooth scrolling.
    requestAnimationFrame(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
  }

  function prefersReducedMotion() {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  }

  function scrollToModelHeader() {
    window.botenCancelScrollRestore?.();
    const stageHeader = document.querySelector(".stage-header");
    const siteHeader = document.querySelector(".site-header");
    if (!stageHeader) return;

    // Position the selected model immediately below the sticky navigation,
    // which also moves the selector safely out of view.
    requestAnimationFrame(() => {
      const headerHeight = siteHeader?.getBoundingClientRect().height || 0;
      const targetTop = window.scrollY + stageHeader.getBoundingClientRect().top - headerHeight - 12;
      window.scrollTo({
        top: Math.max(0, targetTop),
        behavior: prefersReducedMotion() ? "auto" : "smooth"
      });
    });
  }

  function render(snapshot) {
    const focused = document.activeElement;
    const focusKey = focused?.matches?.('.tab-btn, .option-card') ? {
      id: focused.id, option: focused.dataset.option, color: focused.dataset.color
    } : null;
    const currentModel = configData.models.find((m) => m.id === snapshot.currentModelId);
    const emptyTitle = localStorage.getItem("boten-language") === "en" ? "No devices available in this language" : "当前语言暂无设备";
    const model = currentModel || { id: null, type: emptyTitle, name: emptyTitle, titleName: "", description: "", colors: [], categories: [], detailImages: [] };

    renderDeviceSelect(model);
    renderHeader(model);
    renderGallery(model, snapshot.currentColor);
    renderColorSection(model, snapshot.currentColor);
    renderSpecSection(model, "motor", rendererElements.motorSection, rendererElements.motorOptions, rendererElements.motorTitle);
    renderSpecSection(model, "voltage", rendererElements.voltageSection, rendererElements.voltageOptions, rendererElements.voltageTitle);
    renderSpecSection(model, "channel", rendererElements.channelSection, rendererElements.channelOptions, rendererElements.channelTitle);
    renderCategoryTabs(model, snapshot.currentCategoryId);
    renderSpecChips(model, snapshot);
    renderOptions(model, snapshot.currentCategoryId, snapshot.selections);
    renderSummary(model, snapshot);
    updateCurrentConfigurationAvailability();
    if (focusKey) {
      const replacement = focusKey.id ? document.getElementById(focusKey.id)
        : document.querySelector(focusKey.color ? `[data-color="${CSS.escape(focusKey.color)}"]`
          : `.option-card[data-option="${CSS.escape(focusKey.option || '')}"]`);
      replacement?.focus({ preventScroll: true });
    }
  }

  function renderDeviceSelect(currentModel) {
    if (!rendererElements.deviceSelect) return;
    const copy = selectionCopy();
    const selectedValue = currentSelectionView === "device" ? (currentModel?.id ? `device:${currentModel.id}` : "none") : currentSelectionView;
    rendererElements.deviceSelect.innerHTML = `
      <option value="none" ${selectedValue === "none" ? "selected" : ""}>${copy.placeholder}</option>
      <option value="home" ${selectedValue === "home" ? "selected" : ""}>Home</option>
      <optgroup label="${copy.devices}">${configData.models.filter((m) => m.navigationVisible !== false).map((m) =>
        `<option value="device:${m.id}" ${selectedValue === `device:${m.id}` ? "selected" : ""}>${m.type}</option>`).join("")}</optgroup>
      <optgroup label="${copy.tools} / ${copy.accessories}">
        <option value="catalog:tools" ${selectedValue === "catalog:tools" ? "selected" : ""}>${copy.tools}</option>
        <option value="catalog:accessories" ${selectedValue === "catalog:accessories" ? "selected" : ""}>${copy.accessories}</option>
      </optgroup>`;
  }

  function renderHeader(model) {
    if (rendererElements.pageTitle) rendererElements.pageTitle.textContent = model.type;
    if (rendererElements.pageSubtitle) rendererElements.pageSubtitle.textContent = model.titleName;
    if (rendererElements.pageDesc) rendererElements.pageDesc.textContent = model.description;
    if (rendererElements.overviewTitle) rendererElements.overviewTitle.textContent = window.botenI18n?.t("overview") || "设备概况";
    if (rendererElements.specifications) {
      const specs = Array.isArray(model.specifications) ? model.specifications : [];
      rendererElements.specifications.innerHTML = specs.length
        ? specs.map((spec) => `<tr><th scope="row">${escapeOptionHtml(spec.label)}</th><td>${escapeOptionHtml(spec.value)}</td></tr>`).join("")
        : '<tr><td colspan="2">--</td></tr>';
    }
  }

  let galleryState = {
    currentIndex: 0,
    urls: [],
    startX: 0,
    startY: 0,
    isDragging: false
  };

  function renderGallery(model, color) {
    if (!rendererElements.previewArea) return;

    const viewport = rendererElements.previewArea.querySelector(".gallery-viewport");
    if (!viewport) return;

    const urls = model.id ? resolveGalleryImages(model, color || getDefaultColor(model)) : ["assets/images/placeholder-option.svg"];
    galleryState.urls = urls;
    galleryState.currentIndex = 0;

    const track = viewport.querySelector(".gallery-track");
    const dots = viewport.querySelector(".gallery-dots");

    const imageLabel = window.botenI18n?.t("image") || "图片";
    const slideLabel = window.botenI18n?.t("slide") || "第 {number} 张";
    track.innerHTML = urls
      .map(
        (url, idx) => {
          const dimensions = idx === 0 ? model.colorDimensions?.[color] : null;
          const width = dimensions?.width || 1600;
          const height = dimensions?.height || 900;
          return `
          <div class="gallery-slide" data-index="${idx}">
            <img ${idx === 0 && currentSelectionView === "device" ? (window.BenchShopImages?.attributes(url, 960) || `src="${escapeOptionHtml(url)}"`) : `data-gallery-source="${escapeOptionHtml(url)}"`} alt="${escapeOptionHtml(model.name)} ${escapeOptionHtml(imageLabel)} ${idx + 1}" width="${width}" height="${height}" loading="${idx === 0 ? "eager" : "lazy"}" ${idx === 0 ? 'fetchpriority="high"' : ""}
                 data-image-placeholder="assets/images/placeholder-option.svg" />
          </div>
        `;
        }
      )
      .join("");

    dots.innerHTML = urls
      .map(
        (_, idx) =>
          `<button type="button" class="gallery-dot ${idx === 0 ? "active" : ""}" data-index="${idx}" aria-label="${escapeOptionHtml(slideLabel.replace("{number}", String(idx + 1)))}"></button>`
      )
      .join("");

    updateGalleryPosition(viewport);
    bindGalleryEvents(viewport);
  }

  function updateGalleryPosition(viewport) {
    const track = viewport.querySelector(".gallery-track");
    if (!track) return;
    track.style.transform = `translateX(-${galleryState.currentIndex * 100}%)`;
    const activeImage = track.querySelector(`[data-index="${galleryState.currentIndex}"] img[data-gallery-source]`);
    if (activeImage && currentSelectionView === "device") {
      const source = activeImage.dataset.gallerySource;
      if (window.BenchShopImages) window.BenchShopImages.set(activeImage, source, 960); else activeImage.src = source;
      activeImage.loading = "eager";
      delete activeImage.dataset.gallerySource;
    }

    viewport.querySelectorAll(".gallery-dot").forEach((dot, idx) => {
      dot.classList.toggle("active", idx === galleryState.currentIndex);
    });
  }

  function goToGallerySlide(viewport, index) {
    if (galleryState.urls.length === 0) return;
    galleryState.currentIndex = Math.max(0, Math.min(index, galleryState.urls.length - 1));
    updateGalleryPosition(viewport);
  }

  function moveGallery(viewport, delta) {
    goToGallerySlide(viewport, galleryState.currentIndex + delta);
  }

  function bindGalleryEvents(viewport) {
    const prevBtn = viewport.querySelector(".gallery-prev");
    const nextBtn = viewport.querySelector(".gallery-next");

    if (prevBtn) {
      prevBtn.onclick = () => moveGallery(viewport, -1);
    }
    if (nextBtn) {
      nextBtn.onclick = () => moveGallery(viewport, 1);
    }

    viewport.querySelectorAll(".gallery-dot").forEach((dot) => {
      dot.onclick = () => goToGallerySlide(viewport, parseInt(dot.dataset.index, 10));
    });

    // Touch swipe
    viewport.ontouchstart = (e) => {
      galleryState.startX = e.touches[0].clientX;
      galleryState.startY = e.touches[0].clientY;
      galleryState.isDragging = true;
    };

    viewport.ontouchmove = (e) => {
      if (!galleryState.isDragging) return;
      const x = e.touches[0].clientX;
      const y = e.touches[0].clientY;
      const dx = galleryState.startX - x;
      const dy = galleryState.startY - y;

      // Prevent vertical scroll only when horizontal drag is dominant
      if (Math.abs(dx) > Math.abs(dy)) {
        e.preventDefault();
      }
    };

    viewport.ontouchend = (e) => {
      if (!galleryState.isDragging) return;
      galleryState.isDragging = false;
      const endX = e.changedTouches[0].clientX;
      const endY = e.changedTouches[0].clientY;
      const dx = galleryState.startX - endX;
      const dy = galleryState.startY - endY;

      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 50) {
        moveGallery(viewport, dx > 0 ? 1 : -1);
      }
    };

    // Mouse drag
    viewport.onmousedown = (e) => {
      galleryState.startX = e.clientX;
      galleryState.isDragging = true;
      viewport.style.cursor = "grabbing";
    };

    viewport.onmousemove = (e) => {
      if (!galleryState.isDragging) return;
      e.preventDefault();
    };

    viewport.onmouseup = (e) => {
      if (!galleryState.isDragging) return;
      galleryState.isDragging = false;
      viewport.style.cursor = "";
      const dx = galleryState.startX - e.clientX;
      if (Math.abs(dx) > 50) {
        moveGallery(viewport, dx > 0 ? 1 : -1);
      }
    };

    viewport.onmouseleave = () => {
      galleryState.isDragging = false;
      viewport.style.cursor = "";
    };

    // Keyboard arrows
    viewport.setAttribute("tabindex", "0");
    viewport.onkeydown = (e) => {
      if (e.key === "ArrowLeft") {
        moveGallery(viewport, -1);
      } else if (e.key === "ArrowRight") {
        moveGallery(viewport, 1);
      }
    };
  }

  function renderColorSection(model, currentColor) {
    if (!rendererElements.colorSection || !rendererElements.colorOptions) return;

    if (rendererElements.colorTitle) {
      rendererElements.colorTitle.textContent = getSectionTitle("color");
    }

    const activeColor = currentColor || getDefaultColor(model);
    const colorClassMap = {
      Red: "color-red",
      Green: "color-green"
    };

    const gridHtml = model.colors
      .map((color) => {
        const isActive = activeColor === color;
        const colorClass = colorClassMap[color] || "";
        const displayColor = model.colorStyles?.[color] || "#374151";
        return `
          <div class="option-card option-card-color ${colorClass} ${isActive ? "active" : ""}"
               data-color="${color}" role="radio" aria-checked="${isActive}" tabindex="0">
            <div class="option-check" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3">
                <polyline points="5 12 10 17 19 8"/>
              </svg>
            </div>
            <div class="option-name" style="color:${escapeOptionHtml(displayColor)}">${escapeOptionHtml(getColorLabel(color, model))}</div>
          </div>
        `;
      })
      .join("");

    rendererElements.colorOptions.innerHTML = `<div class="options-grid color-options-grid compact-options">${gridHtml}</div>`;

    rendererElements.colorOptions.querySelectorAll(".option-card").forEach((card) => {
      const color = card.dataset.color;
      const activate = () => {
        rendererStateRef.setColor(color);
      };
      card.addEventListener("click", activate);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
        }
      });
    });
  }

  function renderSpecSection(model, categoryId, sectionEl, optionsEl, titleEl) {
    if (!sectionEl || !optionsEl) return;

    const category = model.categories.find((c) => c.id === categoryId);
    if (!category) {
      sectionEl.hidden = true;
      return;
    }
    sectionEl.hidden = false;

    if (titleEl) {
      // Motor and power titles are catalog data and must follow the language
      // selected when the API was loaded, instead of a stale UI translation.
      titleEl.textContent = category.name || getSectionTitle(categoryId);
    }

    const selected = rendererStateRef.selections[categoryId];
    const isTextOnly = ["voltage", "motor", "channel"].includes(categoryId);

    const gridClass = "options-grid compact-options text-options";

    const gridHtml = category.options
      .map((opt) => {
        const isActive = selected === opt.id;
        const media = isTextOnly
          ? ""
          : `<div class="option-media">
               <img ${window.BenchShopImages?.attributes(opt.image || "assets/images/placeholder-option.svg", 480) || `src="${opt.image || "assets/images/placeholder-option.svg"}"`} alt="" width="640" height="320" loading="lazy" data-image-placeholder="assets/images/placeholder-option.svg" />
             </div>`;
        const label = opt.name;
        return `
          <div class="option-card ${isTextOnly ? "option-card-text" : ""} ${isActive ? "active" : ""}" data-option="${opt.id}" role="radio"
               aria-checked="${isActive}" tabindex="0">
            <div class="option-check" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3">
                <polyline points="5 12 10 17 19 8"/>
              </svg>
            </div>
            ${media}
            <div class="option-name">${escapeOptionHtml(label)}</div>
            ${opt.description ? `<div class="option-desc">${escapeOptionHtml(opt.description)}</div>` : ""}
          </div>
        `;
      })
      .join("");

    optionsEl.innerHTML = `<div class="${gridClass}">${gridHtml}</div>`;

    optionsEl.querySelectorAll(".option-card").forEach((card) => {
      const optionId = card.dataset.option;
      const activate = () => rendererStateRef.selectOption(categoryId, optionId, false);
      card.addEventListener("click", activate);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
        }
      });
    });
  }

  function renderCategoryTabs(model, currentCategoryId) {
    rendererElements.categoryTabs.innerHTML = model.categories
      .filter((c) => !["motor", "voltage", "channel"].includes(c.id))
      .map(
        (cat) => {
          const selected = rendererStateRef.selections[cat.id];
          const ids = Array.isArray(selected) ? selected : [selected];
          const count = cat.options.filter((option) => ids.includes(option.id)).length;
          const countLabel = localStorage.getItem("boten-language") === "en" ? `${count} selected` : `已选 ${count} 项`;
          return `
          <button type="button" id="category-tab-${cat.id}" class="tab-btn ${cat.id === currentCategoryId ? "active" : ""}"
                  data-category="${cat.id}" role="tab" aria-selected="${cat.id === currentCategoryId}" aria-controls="options-panel" tabindex="${cat.id === currentCategoryId ? "0" : "-1"}">
            ${escapeOptionHtml(cat.name)}
            <span class="cart-badge category-selected-count${count === 0 ? " is-empty" : ""}" aria-label="${countLabel}">${count}</span>
          </button>
        `;
        }
      )
      .join("");

    rendererElements.categoryTabs.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => rendererStateRef.setCategory(btn.dataset.category));
    });
    rendererElements.categoryTabs.onkeydown = (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const tabs = Array.from(rendererElements.categoryTabs.querySelectorAll(".tab-btn")); const current = tabs.indexOf(document.activeElement); if (current < 0) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      tabs[next].focus({ preventScroll: true }); rendererStateRef.setCategory(tabs[next].dataset.category);
    };
    if (currentCategoryId) rendererElements.optionsPanel.setAttribute("aria-labelledby", `category-tab-${currentCategoryId}`);
    else rendererElements.optionsPanel.removeAttribute("aria-labelledby");

    const activeTab = rendererElements.categoryTabs.querySelector('.tab-btn.active');
    if (activeTab) {
      const container = rendererElements.categoryTabs;
      const bounds = container.getBoundingClientRect(), tabBounds = activeTab.getBoundingClientRect();
      const delta = tabBounds.left < bounds.left ? tabBounds.left - bounds.left
        : tabBounds.right > bounds.right ? tabBounds.right - bounds.right : 0;
      if (delta) container.scrollLeft += delta;
    }
  }

  function renderSpecChips(model, snapshot) {
    if (!rendererElements.specChips) return;

    const motorCat = model.categories.find((c) => c.id === "motor");
    const voltageCat = model.categories.find((c) => c.id === "voltage");
    const channelCat = model.categories.find((c) => c.id === "channel");
    const motorOpt = motorCat?.options.find((o) => o.id === snapshot.selections.motor);
    const voltageOpt = voltageCat?.options.find((o) => o.id === snapshot.selections.voltage);
    const channelOpt = channelCat?.options.find((o) => o.id === snapshot.selections.channel);
    const color = snapshot.currentColor || getDefaultColor(model);

    const chips = [
      { id: "model-chip", label: model.type, target: "page-title" },
      { id: "color-chip", label: getColorLabel(color, model), target: "color-section" },
      { id: "motor-chip", label: motorOpt?.name || "--", target: "motor-section" },
      { id: "voltage-chip", label: voltageOpt?.name || "--", target: "voltage-section" },
      ...(channelCat ? [{ id: "channel-chip", label: channelOpt?.name || "--", target: "channel-section" }] : [])
    ].filter((chip) => chip.label !== "--" || chip.id === "model-chip");

    const jumpToLabel = window.botenI18n?.t("jumpTo") || "跳转到";
    rendererElements.specChips.innerHTML = chips
      .map(
        (chip) => `
          <button type="button" class="spec-chip" data-target="${chip.target}" aria-label="${escapeOptionHtml(jumpToLabel)} ${escapeOptionHtml(chip.label)}">
            <span class="spec-chip-label">${chip.label}</span>
          </button>
        `
      )
      .join("");

    rendererElements.specChips.querySelectorAll(".spec-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.dataset.target;
        const target = document.getElementById(targetId);
        if (!target) return;
        window.botenCancelScrollRestore?.();
        const headerHeight = document.querySelector('.site-header')?.getBoundingClientRect().height || 64;
        const top = target.getBoundingClientRect().top + window.scrollY - headerHeight - 8;
        window.scrollTo({ top, behavior: prefersReducedMotion() ? "auto" : "smooth" });
      });
    });
  }

  function renderOptions(model, currentCategoryId, selections) {
    const category = model.categories.find((c) => c.id === currentCategoryId);
    if (!category || ["motor", "voltage", "channel"].includes(category.id)) {
      rendererElements.optionsPanel.innerHTML = "";
      return;
    }

    const selected = selections[category.id];
    const isMulti = category.multiple;
    const allSelected = isMulti && category.options.length > 0 && selected?.length === category.options.length;

    const headerHtml = `
      <div class="options-header">
        <div class="options-header-title">
          <h3>${category.name}</h3>
          ${isMulti ? `<button type="button" class="btn btn-secondary btn-sm select-all-toggle">${allSelected ? (window.botenI18n?.t("clearAll") || "全不选") : (window.botenI18n?.t("selectAll") || "全选")}</button>` : ""}
        </div>
        <p>${category.description}</p>
      </div>
    `;

    const gridHtml = category.options
      .map((opt) => {
        const isActive = isMulti
          ? selected?.includes(opt.id)
          : selected === opt.id;
        const media = opt.color
          ? `<div class="option-color" style="background-color: ${opt.color};" aria-label="${escapeOptionHtml(opt.name)} ${escapeOptionHtml(window.botenI18n?.t("colorSwatch") || "颜色")}"></div>`
          : `<img ${window.BenchShopImages?.attributes(opt.image || "assets/images/placeholder-option.svg", 480) || `src="${opt.image || "assets/images/placeholder-option.svg"}"`} alt="" width="${opt.imageWidth || 640}" height="${opt.imageHeight || 320}" loading="lazy" data-image-placeholder="assets/images/placeholder-option.svg" />`;

        return `
          <div class="option-card option-card-config ${isActive ? "active" : ""}" data-option="${opt.id}" role="${isMulti ? "checkbox" : "radio"}"
               aria-checked="${isActive}" tabindex="0">
            <div class="option-check" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3">
                <polyline points="5 12 10 17 19 8"/>
              </svg>
            </div>
            <div class="option-media option-media-2by1">${media}</div>
            <div class="option-config-body">
            ${opt.code ? `<div class="option-code">${escapeOptionHtml(window.normalizeCatalogCode(opt.code))}</div>` : ""}
            <div class="option-name">${escapeOptionHtml(window.catalogDisplayName(opt.name, opt.code))}</div>
            ${opt.description ? `<div class="option-desc">${escapeOptionHtml(opt.description)}</div>` : ""}
            ${opt.specialNote ? `<div class="option-desc option-special-note">${escapeOptionHtml(opt.specialNote)}</div>` : ""}
            </div>
          </div>
        `;
      })
      .join("");

    rendererElements.optionsPanel.innerHTML = headerHtml + `<div class="options-grid config-options-grid">${gridHtml}</div>`;

    const selectAllToggle = rendererElements.optionsPanel.querySelector(".select-all-toggle");
    if (selectAllToggle) {
      selectAllToggle.addEventListener("click", () => {
        const optionIds = allSelected ? [] : category.options.map((option) => option.id);
        rendererStateRef.setAllOptions(category.id, optionIds);
      });
    }

    rendererElements.optionsPanel.querySelectorAll(".option-card").forEach((card) => {
      const optionId = card.dataset.option;
      const activate = () => rendererStateRef.selectOption(category.id, optionId, isMulti);
      card.addEventListener("click", activate);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
        }
      });
    });
  }

  function renderSummary(model, snapshot) {
    const baseIds = new Set(["motor", "voltage", "channel"]);
    const baseGroups = buildSummaryGroups({ ...model, categories: model.categories.filter(category => baseIds.has(category.id)) }, snapshot);
    const groups = buildSummaryGroups({ ...model, categories: model.categories.filter(category => !baseIds.has(category.id)) }, { ...snapshot, currentColor: null });
    const baseList = document.getElementById("summary-base-options");
    baseList.innerHTML = baseGroups.map(group => `<div class="summary-base-row"><dt>${escapeOptionHtml(group.category)}</dt><dd>${escapeOptionHtml(Array.isArray(group.value) ? group.value.join("、") : group.value)}</dd></div>`).join("");
    baseList.hidden = !baseGroups.length;

    rendererElements.summaryModelCode.textContent = model.name || "--";
    rendererElements.summaryModelName.textContent = model.titleName || model.name || "--";

    if (groups.length === 0) {
      rendererElements.summaryList.innerHTML = "";
      rendererElements.summaryList.hidden = true;
      rendererElements.summaryEmpty.hidden = false;
      return;
    }

    rendererElements.summaryList.hidden = false;
    rendererElements.summaryEmpty.hidden = true;

    rendererElements.summaryList.innerHTML = groups
      .map((group) => {
        if (group.type === "multi") {
          const itemsHtml = (group.detailItems || group.value.map((name) => ({ code: "", name })))
            .map((item) => `<li class="summary-subitem">${item.code ? `<strong class="summary-option-code">${escapeOptionHtml(item.code)}</strong>` : ""}<span>${escapeOptionHtml(item.name)}</span></li>`)
            .join("");
          return `
            <li class="summary-group">
              <div class="summary-group-header">
                <span class="summary-group-name">${group.category}</span>
                <span class="summary-group-count">${group.count}</span>
              </div>
              <ul class="summary-sublist">${itemsHtml}</ul>
            </li>
          `;
        }
        const detail = group.detailItems?.[0];
        return `
          <li class="summary-item">
            <div class="summary-item-name summary-item-pair">
              <span class="summary-item-category">${group.category}</span>
              <span class="summary-item-value">${detail?.code ? `<strong class="summary-option-code">${escapeOptionHtml(detail.code)}</strong><span>${escapeOptionHtml(detail.name)}</span>` : escapeOptionHtml(group.value)}</span>
            </div>
          </li>
        `;
      })
      .join("");
  }

  function bindDrawerEvents() {
    const toggle = rendererElements.summaryToggle;
    const panel = rendererElements.summaryPanel;
    const backdrop = rendererElements.drawerBackdrop;

    if (!toggle || !panel || !backdrop) return;

    let previousFocus = null;
    const desktop = window.matchMedia("(min-width: 1024px)");
    panel.inert = !desktop.matches;
    const pageRegions = [document.querySelector(".site-header"), document.querySelector(".config-stage"), document.querySelector(".site-footer")].filter(Boolean);
    const focusable = () => Array.from(panel.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((item) => !item.hidden);
    const openDrawer = () => {
      previousFocus = document.activeElement;
      panel.inert = false;
      panel.classList.add("open");
      backdrop.classList.add("open");
      toggle.setAttribute("aria-expanded", "true");
      panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true");
      pageRegions.forEach((region) => { region.inert = true; });
      document.body.style.overflow = "hidden";
      requestAnimationFrame(() => (rendererElements.summaryClose || focusable()[0])?.focus());
    };

    const closeDrawer = (restoreFocus = true) => {
      if (!panel.classList.contains("open")) return;
      panel.classList.remove("open");
      panel.inert = !desktop.matches;
      backdrop.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
      panel.removeAttribute("aria-modal");
      pageRegions.forEach((region) => { region.inert = false; });
      document.body.style.overflow = "";
      if (restoreFocus) previousFocus?.focus({ preventScroll: true }); previousFocus = null;
    };

    window.botenCloseSummaryDrawer = closeDrawer;
    desktop.addEventListener("change", event => { if (event.matches) closeDrawer(false); panel.inert = !event.matches && !panel.classList.contains("open"); });
    toggle.addEventListener("click", openDrawer);
    if (rendererElements.summaryClose) {
      rendererElements.summaryClose.addEventListener("click", closeDrawer);
    }
    backdrop.addEventListener("click", closeDrawer);

    document.addEventListener("keydown", (e) => {
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape" && panel.classList.contains("open")) {
        closeDrawer();
      }
      if (e.key === "Tab" && panel.classList.contains("open")) {
        const items = focusable(); if (!items.length) return;
        const first = items[0]; const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
  }

  function bindStickyHeader() {
    const voltageSection = document.getElementById("voltage-section");
    const header = document.getElementById("config-sticky-header");
    if (!voltageSection || !header) return;

    const update = () => {
      const headerHeight =
        parseInt(getComputedStyle(document.documentElement).getPropertyValue("--header-height"), 10) || 64;
      const voltageRect = voltageSection.getBoundingClientRect();
      // 供电配置完全滚过顶部导航后，再显示已选配置快捷导航。
      header.classList.toggle("is-sticky", voltageRect.bottom <= headerHeight);
    };

    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    update();
  }

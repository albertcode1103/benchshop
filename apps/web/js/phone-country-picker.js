(() => {
  const pickers = new WeakMap();
  const searchText = (value) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();

  function makePicker(select, language) {
    const english = language === "en";
    const placeholder = english ? "Search name or calling code" : "输入地区名称或区号";
    const choose = select.querySelector('option[value=""]')?.textContent || "请选择国家／地区";
    const label = select.labels[0];
    const input = document.createElement("input");
    input.id = `${select.id}-search`;
    input.className = "phone-country-search";
    input.type = "text";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = placeholder;
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-label", select.getAttribute("aria-label") || (english ? "Country / region" : "国家／地区"));
    if (select.hasAttribute("aria-describedby")) input.setAttribute("aria-describedby", select.getAttribute("aria-describedby"));

    const popup = document.createElement("span");
    popup.className = "phone-country-popup";
    popup.setAttribute("popover", "manual");
    const list = document.createElement("span");
    list.id = `${select.id}-options`;
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", input.getAttribute("aria-label"));
    input.setAttribute("aria-controls", list.id);
    const empty = document.createElement("span");
    empty.className = "phone-country-empty";
    empty.setAttribute("role", "status");
    popup.append(list, empty);
    const wrapper = document.createElement("span");
    wrapper.className = "phone-country-picker";
    wrapper.append(input, popup);
    select.after(wrapper);
    select.hidden = true;
    if (label) label.htmlFor = input.id;

    let countries = [];
    let matches = [];
    let active = -1;
    const viewport = window.visualViewport;
    const isOpen = () => popup.matches(":popover-open");

    function placePopup() {
      const rect = input.getBoundingClientRect();
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? document.documentElement.clientWidth;
      const height = viewport?.height ?? document.documentElement.clientHeight;
      const gutter = 8, gap = 4;
      if (rect.bottom < top || rect.top > top + height) { close(); return; }
      const popupWidth = Math.min(Math.max(rect.width, 240), width - 2 * gutter);
      const below = top + height - rect.bottom - gap - gutter;
      const above = rect.top - top - gap - gutter;
      const showAbove = below < 216 && above > below;
      popup.style.width = `${popupWidth}px`;
      popup.style.left = `${Math.max(left + gutter, Math.min(rect.left, left + width - popupWidth - gutter))}px`;
      popup.style.maxHeight = `${Math.max(0, Math.min(264, showAbove ? above : below))}px`;
      popup.style.top = showAbove ? "auto" : `${rect.bottom + gap}px`;
      popup.style.bottom = showAbove ? `${document.documentElement.clientHeight - rect.top + gap}px` : "auto";
    }

    function setActive(index) {
      list.children[active]?.removeAttribute("data-active");
      active = index;
      const option = list.children[active];
      if (option) {
        option.setAttribute("data-active", "");
        input.setAttribute("aria-activedescendant", option.id);
        option.scrollIntoView({ block: "nearest" });
      } else input.removeAttribute("aria-activedescendant");
    }

    function filter() {
      const query = searchText(input.value);
      const codeQuery = query.replace(/\s/g, "");
      matches = /^(?:\+\d*|\d+)$/.test(codeQuery)
        ? countries.filter(({ calling_code }) => calling_code.startsWith(`+${codeQuery.replace(/^\+/, "")}`))
        : countries.filter(({ search }) => search.includes(query));
      const exact = matches.findIndex(({ code }) => code.toLowerCase() === query);
      if (exact > 0) matches.unshift(matches.splice(exact, 1)[0]);
      setActive(-1);
      list.replaceChildren(...matches.map(({ code, text }) => {
        const option = document.createElement("span");
        option.id = `${list.id}-${code}`;
        option.dataset.countryCode = code;
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(code === select.value));
        option.textContent = text;
        return option;
      }));
      popup.scrollTop = 0;
      empty.textContent = matches.length ? "" : (english ? "No matching countries or regions" : "没有匹配的国家／地区");
    }

    function open(query) {
      input.value = query;
      filter();
      if (isOpen()) return;
      popup.showPopover();
      input.setAttribute("aria-expanded", "true");
      window.addEventListener("scroll", placePopup, true);
      window.addEventListener("resize", placePopup);
      viewport?.addEventListener("resize", placePopup);
      viewport?.addEventListener("scroll", placePopup);
      placePopup();
    }

    function close() {
      if (isOpen()) popup.hidePopover();
      window.removeEventListener("scroll", placePopup, true);
      window.removeEventListener("resize", placePopup);
      viewport?.removeEventListener("resize", placePopup);
      viewport?.removeEventListener("scroll", placePopup);
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      input.value = select.value ? select.selectedOptions[0].textContent : "";
    }

    function sync() {
      close();
      input.disabled = select.disabled;
      input.setAttribute("aria-required", String(select.required));
      input.removeAttribute("aria-invalid");
      input.setCustomValidity("");
    }

    function selectCountry(code) {
      if (!code) return;
      select.value = code;
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      input.select();
    }

    input.addEventListener("focus", () => input.select());
    input.addEventListener("click", () => { if (!isOpen()) open(""); });
    input.addEventListener("input", (event) => {
      input.setCustomValidity("");
      input.removeAttribute("aria-invalid");
      if (!event.isComposing) open(input.value);
    });
    input.addEventListener("compositionend", () => open(input.value));
    input.addEventListener("blur", close);
    input.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!isOpen()) open("");
        if (matches.length) {
          const step = event.key === "ArrowDown" ? 1 : -1;
          setActive((active === -1 && step === -1 ? matches.length - 1 : active + step + matches.length) % matches.length);
        }
      } else if (isOpen() && event.key === "Enter") {
        event.preventDefault();
        const query = input.value.trim();
        const match = matches[active] ?? (query ? matches[0] : null);
        if (match) selectCountry(match.code);
        else if (!query) close();
      } else if (isOpen() && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        input.select();
      }
    });
    popup.addEventListener("mousedown", (event) => { if (event.target.closest("[data-country-code]")) event.preventDefault(); });
    list.addEventListener("click", (event) => {
      event.preventDefault();
      selectCountry(event.target.closest("[data-country-code]")?.dataset.countryCode);
    });
    select.addEventListener("change", sync);
    select.addEventListener("invalid", (event) => {
      event.preventDefault();
      input.setAttribute("aria-invalid", "true");
      input.setCustomValidity(choose);
      input.reportValidity();
    });
    select.form?.addEventListener("reset", () => requestAnimationFrame(sync));
    select.closest("dialog")?.addEventListener("close", close);
    return { input, sync, update(items) {
      countries = items.map((country) => ({ ...country,
        text: `${country.name} (${country.calling_code})`,
        search: searchText([country.name, country.name_zh, country.name_en, country.code].filter(Boolean).join(" ")),
      }));
      sync();
    } };
  }

  window.botenCountryPicker = {
    mount(select, countries, language = "zh") {
      if (!HTMLElement.prototype.showPopover) return;
      if (!pickers.has(select)) pickers.set(select, makePicker(select, language));
      pickers.get(select).update(countries);
    },
    sync(select) { pickers.get(select)?.sync(); },
    control(field) { return pickers.get(field)?.input ?? field; },
  };
})();

(() => {
  const toggle = document.getElementById("account-toggle");
  const badge = document.getElementById("account-quote-count");
  const dialog = document.createElement("dialog");
  dialog.id = "account-quotes";
  dialog.className = "account-quotes-drawer";
  dialog.setAttribute("aria-labelledby", "account-quotes-title");
  document.body.append(dialog);
  let owner = "", generation = 0, request = 0, count = 0, page = 0, total = 0;
  let rows = [], detail = null, loading = false, scroll = 0;
  const lang = () => localStorage.getItem("boten-language") === "en" ? "en" : "zh";
  const t = (zh, en) => lang() === "en" ? en : zh;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
  const endpoint = id => "/customer/me/quotes/" + encodeURIComponent(id);
  const money = (value, currency) => new Intl.NumberFormat(lang(), {
    style: "currency", currency: currency === "USD" ? "USD" : "CNY", currencyDisplay: "code"
  }).format(Number(value) || 0);
  const amount = quote => quote.items?.some(item => item.price_pending && !Number(item.price))
    ? t("待报价", "Pending") : money(quote.total_price, quote.currency);
  const body = () => dialog.querySelector(".account-quotes-body");
  const button = (action, label, id = "") => `<button class="btn btn-secondary btn-sm" type="button" data-action="${action}" data-id="${esc(id)}">${label}</button>`;
  const pdf = id => button("pdf", t("下载 PDF", "Download PDF"), id);
  function showCount() {
    badge.hidden = !owner || count === 0;
    badge.textContent = count > 99 ? "99+" : String(count);
    if (owner) toggle.setAttribute("aria-label", count
      ? t(`账号，${count} 份未读报价`, `Account, ${count} unread quotations`)
      : t("打开账号", "Open account"));
  }
  async function refreshCount() {
    if (!owner || document.hidden) return;
    const current = ++request;
    try {
      const result = await authRequest("/customer/me/quote-unread");
      if (current === request) { count = Number(result.unread_count) || 0; showCount(); }
    } catch (_) { /* Keep the last successful count. */ }
  }
  function render() {
    const priorScroll = body()?.scrollTop || 0;
    const cards = rows.map(quote => {
      const archived = quote.lifecycle_status === "archived" || quote.prices_hidden;
      const sent = quote.delivery?.delivered_at;
      const date = sent ? new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(sent) ? sent : sent.replace(" ", "T") + "Z") : null;
      return `<article class="account-quote-card"><strong>${quote.unavailable ? t("历史报价", "Historical quotation") : esc(quote.title)}</strong>
        ${quote.quote_number ? `<span translate="no">${esc(quote.quote_number)}</span>` : ""}
        <small>${esc(quote.sender?.display_name || "BOTEN")}${date && Number.isFinite(+date) ? " · " + esc(new Intl.DateTimeFormat(lang(), {dateStyle:"medium"}).format(date)) : ""}</small>
        ${quote.unread ? `<small class="account-quote-new">${quote.delivery?.viewed_at ? t("已更新", "Updated") : t("新报价", "New quotation")}</small>` : ""}
        ${archived ? `<small>${quote.unavailable ? t("历史发送版本不可用", "Published version unavailable") : t("仅历史记录", "History only")}</small>` :
          `<span>${esc(amount(quote))}</span><div class="account-quote-actions">${button("view", t("查看报价", "View quotation"), quote.id)}${pdf(quote.id)}</div>`}</article>`;
    }).join("");
    const lines = detail?.items?.map(item => `<li><span>${esc(item.name)} × ${esc(item.quantity)}</span>
      <span>${esc(item.price_pending ? t("待报价", "Pending") : money(item.price * item.quantity, detail.currency))}</span></li>`).join("");
    dialog.innerHTML = `<header class="account-quotes-header"><h2 id="account-quotes-title">${detail ? esc(detail.title) : t("收到的报价", "Received quotations")}</h2>
      <button type="button" class="btn btn-ghost btn-sm" data-action="close" aria-label="${t("关闭", "Close")}">×</button></header>
      <div class="account-quotes-body" aria-busy="${loading}"><p data-status role="status" hidden></p>
        ${detail ? `<ul class="account-quote-lines">${lines || ""}</ul><strong>${esc(amount(detail))}</strong>` :
          cards || (!loading ? `<p>${t("尚未收到报价。", "No quotations received yet.")}</p>` : "")}
        ${!detail && page * 20 < total ? button("more", t("加载更多", "Load more")) : ""}</div>
      <footer class="account-quote-actions">${detail ? button("back", t("返回", "Back")) + pdf(detail.id) :
        `<a href="./account/#profile" class="btn btn-secondary btn-sm">${t("个人中心", "Profile")}</a>
        ${button("share", t("查看分享", "View share"))}${button("logout", t("退出登录", "Sign out"))}`}</footer>`;
    body().scrollTop = priorScroll;
  }
  function status(message) {
    const node = dialog.querySelector("[data-status]");
    node.hidden = !message;
    node.textContent = message;
  }
  async function load(target = 1) {
    if (loading) return;
    const current = generation;
    loading = true;
    status(t("正在加载…", "Loading…"));
    body().setAttribute("aria-busy", "true");
    try {
      const result = await authRequest(`/customer/me/quotes?page=${target}&page_size=20&unread_first=true`);
      if (current !== generation || !dialog.open) return;
      page = result.page; total = result.total;
      rows = target === 1 ? result.items : [...new Map([...rows, ...result.items].map(row => [row.id, row])).values()];
      loading = false; render();
      dialog.querySelector(target > 1 ? '[data-action="more"]' : '[data-action="close"]')?.focus({preventScroll:true});
    } catch (error) {
      if (current === generation && dialog.open) {
        status(error.message);
        dialog.querySelector("[data-status]").insertAdjacentHTML("afterend", button("retry", t("重试", "Retry")));
      }
    } finally {
      if (current === generation) { loading = false; body()?.setAttribute("aria-busy", "false"); }
    }
  }
  async function acknowledge(id, version, current) {
    if (!version || current !== generation) return;
    const result = await authRequest(endpoint(id) + "/read", {method:"POST", body:JSON.stringify({version})});
    if (current !== generation) return;
    if (result.marked) rows = rows.map(row => row.id === id ? {...row, unread:false} : row);
    void refreshCount();
  }
  dialog.addEventListener("click", async event => {
    if (event.target === dialog) { dialog.close(); return; }
    const trigger = event.target.closest("[data-action]");
    if (!trigger) return;
    const {action, id} = trigger.dataset;
    if (action === "close") { dialog.close(); return; }
    if (action === "logout") { dialog.close(); await logoutUser(); return; }
    if (action === "share") { dialog.close(); window.openCustomerShareDialog?.(); return; }
    if (action === "more" || action === "retry") { await load(action === "more" ? page + 1 : page || 1); return; }
    if (action === "back") {
      const previousId = detail?.id; detail = null; render(); body().scrollTop = scroll;
      Array.from(dialog.querySelectorAll('[data-action="view"]')).find(node => node.dataset.id === previousId)?.focus({preventScroll:true});
      return;
    }
    const current = generation;
    trigger.disabled = true;
    try {
      if (action === "view") {
        const quote = await authRequest(endpoint(id) + "?defer_read=true");
        if (current !== generation || !dialog.open) return;
        scroll = body().scrollTop; detail = quote; render(); body().scrollTop = 0;
        dialog.querySelector('[data-action="back"]').focus({preventScroll:true});
        await acknowledge(id, quote.read_version, current);
      } else if (action === "pdf") {
        const response = await fetch(`${window.BOTEN_API_BASE || ""}/api/v1${endpoint(id)}/pdf?lang=${lang()}&defer_read=true`,
          {headers:{Authorization:`Bearer ${sessionStorage.getItem(USER_TOKEN_KEY)}`}});
        if (!response.ok) throw new Error(t("下载失败，请重试。", "Download failed. Please try again."));
        const blob = await response.blob();
        if (current !== generation) return;
        const url = URL.createObjectURL(blob), link = document.createElement("a");
        link.href = url;
        link.download = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] || "BOTEN.pdf";
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        await acknowledge(id, response.headers.get("X-Quote-Read-Version"), current);
        if (current === generation && dialog.open) {
          render();
          Array.from(dialog.querySelectorAll('[data-action="pdf"]')).find(node => node.dataset.id === id)?.focus({preventScroll:true});
        }
      }
    } catch (error) { if (current === generation && dialog.open) status(error.message); }
    finally { trigger.disabled = false; }
  });
  dialog.addEventListener("close", () => {
    ++generation; loading = false;
    if (owner && !dialog.open) {
      toggle.setAttribute("aria-expanded", "false");
      toggle.focus({preventScroll:true});
    }
  });
  window.openAccountQuotes = () => {
    if (!owner || dialog.open) return;
    detail = null; rows = []; page = total = 0;
    render(); dialog.showModal();
    toggle.setAttribute("aria-expanded", "true");
    dialog.querySelector('[data-action="close"]').focus();
    void load(); void refreshCount();
  };
  subscribeAuth(user => {
    const next = user?.role === "customer" ? user.id : "";
    if (next !== owner) {
      ++generation; ++request; owner = next; count = 0; loading = false;
      if (dialog.open) dialog.close();
      rows = []; detail = null; dialog.replaceChildren();
    }
    toggle.setAttribute("aria-haspopup", owner ? "dialog" : "menu");
    toggle.setAttribute("aria-controls", owner ? dialog.id : "account-menu");
    toggle.setAttribute("aria-expanded", String(dialog.open));
    showCount(); void refreshCount();
  });
  window.addEventListener("focus", refreshCount);
  document.addEventListener("visibilitychange", refreshCount);
  setInterval(refreshCount, 60_000);
})();

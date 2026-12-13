/* Customer workspace uses the workbench's existing table, dialog and action styles. */
const CUSTOMER_WORKSPACE_API = "/api/v1/staff/customer-workspace";
const customerWorkspace = { scope: "created", ownership: "all" };
let customerDialogSequence = 0;

function syncCustomerWorkspaceControls() {
  const {scope, ownership} = customerWorkspace;
  $("#customer-workspace-source").value = scope;
  const status = $("#customer-workspace-ownership");
  status.querySelector('[value="unclaimed"]').disabled = scope === "claimed";
  status.querySelector('[value="claimed"]').disabled = scope === "created";
  status.value = ownership;
  $(".customer-business-table th:nth-child(3)").textContent = scope === "all" ? "跟进状态" : "关联账号";
  $(".customer-business-table th:nth-child(4)").textContent = scope === "all" ? "注册日期" : "最近更新";
  $("#add-customer-profile").hidden = scope !== "created" && scope !== "mine";
  $("#customer-workspace-history").hidden = scope === "all";
  $("#customer-workspace-scope").hidden = scope !== "mine";
  $("#customer-workspace-description").textContent = {
    all: "查看网站注册客户。认领后可在「我认领的」中管理。",
    claimed: "管理当前由我负责的已认领客户。",
    created: "管理我创建且尚未认领的客户资料。",
    mine: "管理自己创建和正在跟进的客户。",
  }[scope];
}

function setCustomerWorkspaceFilters(scope, ownership, query, page = 1) {
  clearTimeout(customerProfileSearchTimer);
  scope = ["all", "claimed", "created", "mine"].includes(scope) ? scope : "created";
  if (!["claimed", "unclaimed"].includes(ownership) || (scope === "claimed" && ownership === "unclaimed")
    || (scope === "created" && ownership === "claimed")) ownership = "all";
  query = (query || "").trim().slice(0, 200);
  if (!Number.isSafeInteger(page) || page < 1) page = 1;
  if (customerWorkspace.scope !== scope || customerWorkspace.ownership !== ownership || state.customerProfileQuery !== query) {
    state.customerProfiles = [];
    Object.assign(customerProfileList, { total: 0, loaded: false });
  }
  Object.assign(customerWorkspace, { scope, ownership });
  customerProfileList.page = page;
  state.customerProfileQuery = query;
  $("#customer-profile-query").value = query;
  syncCustomerWorkspaceControls();
}

function syncCustomerWorkspaceUrl() {
  const url = new URL(location.href);
  const { scope, ownership } = customerWorkspace;
  const filters = {
    customerScope: scope === "created" ? "" : scope,
    customerOwnership: ownership === "all" ? "" : ownership,
    customerQuery: state.customerProfileQuery,
    customerPage: customerProfileList.page > 1 ? customerProfileList.page : "",
  };
  for (const [key, value] of Object.entries(filters)) {
    if (value === "") url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

function restoreCustomerWorkspaceUrl() {
  const filters = new URLSearchParams(location.search);
  setCustomerWorkspaceFilters(filters.get("customerScope"), filters.get("customerOwnership"),
    filters.get("customerQuery"), Number(filters.get("customerPage") || 1));
}

function switchCustomerWorkspace(scope = "created", ownership = "all", query = "") {
  setCustomerWorkspaceFilters(scope, ownership, query);
  return loadCustomerProfiles();
}
window.switchCustomerWorkspace = switchCustomerWorkspace;

function navigateCustomerWorkspace(scope, ownership) {
  setCustomerWorkspaceFilters(scope, ownership, "");
  return activeAdminView === "customer-profiles" ? loadCustomerProfiles() : switchView("customer-profiles");
}

function customerAction(action, label, value = "", className = "table-action") {
  return `<button type="button" class="${className}" data-customer-action="${action}" data-customer-id="${escapeHtml(value)}">${escapeHtml(label)}</button>`;
}

function customerWorkspaceRow(row) {
  const all = customerWorkspace.scope === "all";
  const name = row.display_name || row.email || row.phone || "未命名客户";
  const contacts = [row.email, row.phone].filter(value => value && value !== name);
  const status = all ? (!row.enabled ? "已停用" : row.owner_name || "未认领") : (row.linked_user_id ? "已关联账号" : "手动客户");
  const statusStyle = all ? (!row.enabled ? "off" : row.owner_id ? "good" : "") : (row.linked_user_id ? "good" : "");
  const view = customerAction(all ? "account" : "profile", "查看", row.id);
  const edit = !all && !row.archived_at ? customerAction("edit", "编辑", row.id) : "";
  const more = all && row.enabled && !row.owner_id ? customerAction("account", "开始跟进", row.id)
    : !all ? customerAction("profile-history", "修改记录", row.id) : "";
  const actions = businessRowActions("更多客户操作", view, edit, more, all ? "请从对应的客户资料编辑" : "客户资料已归档");
  return `<tr><td><strong>${escapeHtml(name)}</strong></td>
    <td data-label="联系方式">${contacts.length ? renderCustomerLines("", contacts[0], contacts[1], true) : "—"}</td>
    <td data-label="${all ? "跟进状态" : "关联账号"}"><span class="badge ${statusStyle}">${escapeHtml(status)}</span></td>
    <td data-label="${all ? "注册日期" : "最近更新"}">${escapeHtml(formatDate(all ? row.created_at : row.updated_at))}</td>
    <td class="align-right">${actions}</td></tr>`;
}

function customerDialog(title, body, footer = "") {
  const opener = document.activeElement;
  const openerMenu = opener?.closest("details")?.querySelector("summary");
  const dialog = document.createElement("dialog");
  dialog.className = "product-dialog quote-history-dialog customer-operation-dialog";
  const titleId = "customer-detail-" + (++customerDialogSequence);
  dialog.setAttribute("aria-labelledby", titleId);
  dialog.innerHTML = `<form method="dialog" class="dialog-card quote-history-card"><header><h2 id="${titleId}">${escapeHtml(title)}</h2>
    <button type="button" class="icon-button" aria-label="关闭" value="close">×</button></header>
    <div class="quote-history-body"><div class="customer-operation-fields" aria-busy="false">${body}</div><p data-feedback role="status"></p></div>
    <footer>${footer}<button type="button" class="button button-secondary" value="close">关闭</button></footer></form>`;
  dialog.addEventListener("click", event => {
    if (!dialog.dataset.saving && event.target.closest('button[value="close"]')) dialog.close();
  });
  dialog.addEventListener("cancel", event => { if (dialog.dataset.saving) event.preventDefault(); });
  dialog.querySelector("form").addEventListener("submit", event => {
    event.preventDefault();
    const search = dialog.querySelector('[data-customer-action="search"]');
    if (search && !search.disabled) search.click();
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    const focused = document.activeElement;
    if (focused !== document.body && focused !== opener && focused !== openerMenu) return;
    for (const candidate of [opener, openerMenu, activeAdminView === "customer-profiles" ? $("#customer-profile-query") : $("#quote-query")]) {
      if (!candidate?.isConnected) continue;
      candidate.focus({ preventScroll: true });
      if (document.activeElement === candidate) break;
    }
  }, {once:true});
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector("[data-search]")?.focus();
  return dialog;
}

function customerDialogFeedback(dialog, message = "", state = "") {
  dialog.querySelector(".customer-operation-fields").setAttribute("aria-busy", String(state === "loading"));
  const feedback = dialog.querySelector("[data-feedback]");
  feedback.classList.toggle("error", state === "error");
  feedback.textContent = message;
}

async function searchCustomerAccounts(dialog, title, resultAction, emptyMessage) {
  const input = dialog.querySelector("[data-search]");
  const button = dialog.querySelector('[data-customer-action="search"]');
  const results = dialog.querySelector("[data-results]");
  const query = input.value.trim();
  results.replaceChildren();
  if (!query) { customerDialogFeedback(dialog, "请输入客户信息。", "error"); input.focus(); return; }
  const wasSearchFocused = document.activeElement === button;
  await runButtonAction(button, "搜索中…", async () => {
    input.readOnly = true;
    customerDialogFeedback(dialog, "正在搜索客户账号…", "loading");
    try {
      const {items} = await api(`${CUSTOMER_WORKSPACE_API}?${new URLSearchParams({scope:"all",query})}`);
      if (!dialog.open) return;
      if (items.length) results.innerHTML = customerActivity(title, items.map(row =>
        customerActivityRow(row.display_name || row.email || row.phone, [row.email,row.phone,row.owner_name].filter(Boolean).join(" · "), resultAction(row))));
      customerDialogFeedback(dialog, items.length ? "" : emptyMessage);
    } catch (error) {
      if (dialog.open) customerDialogFeedback(dialog, error.message, "error");
    } finally { input.readOnly = false; }
  });
  if (dialog.open && wasSearchFocused && document.activeElement === document.body) button.focus();
}

function customerActivity(title, entries) {
  return `<section class="customer-activity-section"><h3>${title}</h3><ul>${entries.join("") || '<li class="empty">暂无记录</li>'}</ul></section>`;
}

function customerActivityRow(title, suffix, action = "") {
  return `<li><strong>${escapeHtml(title)}</strong><small>${escapeHtml(suffix)}</small>${action}</li>`;
}

function appendCustomerHistory(body, title, rows, hasMore, cursor, path, renderRow) {
  body.insertAdjacentHTML("beforeend", customerActivity(title, rows.map(renderRow)));
  if (!hasMore) return;
  const section = body.lastElementChild;
  const list = section.querySelector("ul");
  section.insertAdjacentHTML("beforeend", '<button type="button" class="button button-quiet">加载更多</button><span role="status"></span>');
  const button = section.querySelector(":scope > button");
  const feedback = button.nextElementSibling;
  let page = 1;
  let reload = false;
  button.addEventListener("click", async () => {
    if (button.getAttribute("aria-disabled") === "true") return;
    button.setAttribute("aria-disabled", "true");
    section.setAttribute("aria-busy", "true");
    button.textContent = "加载中…";
    feedback.textContent = "";
    try {
      const params = new URLSearchParams(cursor ? {cursor} : {page:page + 1});
      const result = await api(reload ? path : `${path}?${params}`);
      const previousLast = list.lastElementChild;
      const scrollTop = body.scrollTop;
      const markup = result.items.map(renderRow).join("");
      if (reload) list.innerHTML = markup || '<li class="empty">暂无记录</li>';
      else list.insertAdjacentHTML("beforeend", markup);
      page = reload ? 1 : page + 1;
      cursor = result.next_cursor;
      button.textContent = "加载更多";
      if (document.activeElement === button) {
        const next = reload ? list.firstElementChild : previousLast?.nextElementSibling || previousLast;
        const target = next?.querySelector("button") || next;
        if (target) { if (!target.matches("button")) target.tabIndex = -1; target.focus({preventScroll:true}); }
      }
      if (!result.has_more) button.remove();
      body.scrollTop = scrollTop;
      reload = false;
    } catch (error) {
      feedback.textContent = error.message;
      if (error.status === 410) reload = true;
      button.textContent = reload ? "重新加载" : "重试";
    } finally {
      section.removeAttribute("aria-busy");
      button.removeAttribute("aria-disabled");
    }
  });
}

function customerActivityDate(value) { return value ? formatDateTime(value) : ""; }

function newQuoteForCustomer(customer, profileId, recipientId) {
  return openQuoteEditor({
    title: "配置报价单", items: [],
    customerName: customer.display_name || "", customerEmail: customer.email || "", customerPhone: customer.phone || "",
    customerAddress: customer.address || "", customerProfileId: profileId || "",
    customerMode: "manual", recipientUserId: recipientId || "", recipientLabel: customer.display_name || ""
  });
}

async function showCustomerDetail(scope, id) {
  const path = `${CUSTOMER_WORKSPACE_API}/${scope === "account" ? "accounts" : "profiles"}/${encodeURIComponent(id)}`;
  return openBusinessDetail("customer", "客户详情", async ({body, footer, title, frame: dialog}) => {
    const data = await api(path);
    const account = scope === "account";
    const customer = account ? data.customer : data.profile;
    const isAdmin = state.user?.role === "admin";
    const canQuote = account
      ? customer.enabled && (data.owner?.owner_id === state.user?.id || (isAdmin && !!data.owner))
      : !customer.archived_at;
    const match = account && !data.owner && data.matches.length
      ? `<label><span>发现可能匹配的已有资料</span><select data-match><option value="">创建独立资料</option>${data.matches.map(row =>
          `<option value="${escapeHtml(row.id)}">${escapeHtml([row.display_name,row.phone,row.email].filter(Boolean).join(" · "))}</option>`).join("")}</select></label>` : "";
    const profileForAccount = data.profile_id && data.owner?.owner_id === state.user?.id ? data.profile_id : "";
    const name = customer.display_name || customer.email || customer.phone || "客户资料";
    const fields = [
      ["邮箱", customer.email], ["电话", customer.phone], ["地址", customer.address],
      ["状态", account ? (customer.enabled ? (data.owner ? "已认领" : "未认领") : "账号已停用") :
        customer.archived_at ? "已归档" : customer.linked_user_id ? "已关联账号" : "手动客户"],
      ["归属", data.owner?.owner_name || customer.owner_name]
    ];
    const info = `<section class="share-detail-group"><header><h3>基本资料</h3></header>
      <dl class="business-quote-fields">${fields.map(([label,value]) => `<dt>${label}</dt><dd>${escapeHtml(value || "—")}</dd>`).join("")}</dl></section>
      ${match ? `<div class="business-detail-form">${match}</div>` : ""}`;
    const primary = account && customer.enabled && !data.owner ? customerAction("claim", "开始跟进", id, "button button-primary")
      : canQuote ? customerAction("new-quote", "创建报价", id, "button button-primary") : "";
    const edit = profileForAccount || !account && !customer.archived_at
      ? customerAction("edit", "编辑资料", profileForAccount || id, "button button-secondary") : "";
    const more = [
      account && isAdmin && customer.enabled ? customerAction("transfer", data.owner ? "转交" : "分配", id) : "",
      !account && !customer.linked_user_id && !customer.archived_at ? customerAction("link", "关联账号", id) : "",
      !account && customer.linked_user_id ? customerAction("account", "账号业务", customer.linked_user_id) : "",
      !account ? customerAction("profile-history", "修改记录", id) : "",
      !account && !customer.linked_user_id && !customer.archived_at ? customerAction("archive", "归档", id, "table-action danger") : "",
    ].join("");
    title.textContent = name;
    body.innerHTML = info;
    if (account) {
      appendCustomerHistory(body, "分享", data.shares, data.has_more?.shares, data.next_cursor?.shares, path+"/activity/shares",
        row => customerActivityRow(row.title || row.code, [row.code, customerActivityDate(row.created_at)].join(" · "),
          row.active && new Date(row.expires_at) > new Date() ? customerAction("share", "查看", row.code) : ""));
      appendCustomerHistory(body, "询价", data.inquiries, data.has_more?.inquiries, data.next_cursor?.inquiries, path+"/activity/inquiries",
        row => customerActivityRow(row.inquiry_number, customerActivityDate(row.created_at), customerAction("inquiry", "查看", row.id)));
    }
    appendCustomerHistory(body, account ? "客户收到的报价" : "报价", data.quotes, data.has_more?.quotes, data.next_cursor?.quotes,
      path + (account ? "/activity/quotes" : "/quotes"), row => customerActivityRow(row.title || row.quote_number || "报价单",
        [row.quote_number, customerActivityDate(row.delivered_at || row.updated_at)].filter(Boolean).join(" · "),
        row.prices_hidden || row.unavailable ? "" : customerAction(account ? "received" : "quote", "查看", row.id)));
    body.insertAdjacentHTML("beforeend", '<p data-feedback role="status" aria-live="polite"></p>');
    footer.innerHTML = (more ? businessActionMenu("更多客户详情操作", more) : "") + edit + primary;
    dialog.addEventListener("click", event => {
      const button = event.target.closest("[data-customer-action]");
      if (!button) return;
      const action = button.dataset.customerAction, value = button.dataset.customerId;
      const view = {account: () => showCustomerDetail("account", value), quote: () => viewQuoteDetails(value),
        inquiry: () => viewInquiry(value), share: () => lookupShare(value), received: () => customerReceivedQuote(path, value)}[action];
      if (view) { void view(); return; }
      void runButtonAction(button, "处理中…", async () => {
        const feedback = dialog.querySelector("[data-feedback]");
        try {
          if (action === "claim") {
            const profileId = dialog.querySelector("[data-match]")?.value || null;
            const result = await api(`${path}/claim`, {method:"POST", body:JSON.stringify({profile_id:profileId})});
            dialog.close(); await switchCustomerWorkspace("claimed"); await showCustomerDetail("profile", result.profile_id);
            document.dispatchEvent(new CustomEvent("business-data-changed"));
          } else if (action === "transfer") await customerTransfer(value, dialog);
          else if (action === "link") await customerLink(value, dialog);
          else if (action === "new-quote") {
            dialog.close(); await newQuoteForCustomer(customer, account ? profileForAccount : id, account ? id : customer.linked_user_id);
          } else if (action === "edit") {
            const profile = await api(`/api/v1/staff/customer-profiles/${encodeURIComponent(value)}`);
            dialog.close(); await openCustomerProfileEditor(profile);
          } else if (action === "profile-history") await viewCustomerProfileHistory(value);
          else if (action === "archive" && await confirmAction("归档客户资料", "报价与修改记录会继续保留。", "确认归档")) {
            await api(`${path}/archive`, {method:"POST", body:JSON.stringify({version:customer.version})});
            dialog.close(); await loadCustomerProfiles();
            document.dispatchEvent(new CustomEvent("business-data-changed"));
          }
        } catch (error) { feedback.textContent = error.message; }
      });
    });
  });
}

async function showFormerCustomerWork() {
  const path = `${CUSTOMER_WORKSPACE_API}/handoffs`;
  return openBusinessDetail("handoffs", "已交接报价", async ({body}) => {
    const {items, has_more, next_cursor} = await api(path);
    body.replaceChildren();
    appendCustomerHistory(body, "交接时留存的报价", items, has_more, next_cursor, path, row =>
      customerActivityRow(row.title || row.quote_number, customerActivityDate(row.created_at),
        customerAction("quote-history", "查看快照", row.quote_id)));
    body.addEventListener("click", event => {
      const button = event.target.closest('[data-customer-action="quote-history"]');
      if (button) void viewQuoteHistory(button.dataset.customerId);
    });
  });
}

function chooseCustomerRecipient(quote) {
  return new Promise(resolve => {
    const initial = quote.customer_email || quote.customer_phone || quote.customer_name || "";
    const dialog = customerDialog("选择接收客户", `<label><span>姓名、电话或邮箱</span>
      <input type="search" data-search maxlength="200" value="${escapeHtml(initial)}"></label>
      <div data-results></div>`, customerAction("search", "搜索", "", "button button-primary"));
    let selected = null;
    const search = () => searchCustomerAccounts(dialog, "注册客户", row =>
      row.enabled && (!row.owner_id || row.owner_id === state.user?.id || state.user?.role === "admin")
        ? customerAction("select", "选择", row.id) : "", "没有找到注册账号，可以先下载报价 PDF。");
    dialog.addEventListener("close", () => resolve(selected), {once:true});
    dialog.addEventListener("click", event => {
      const button = event.target.closest("[data-customer-action]");
      if (!button) return;
      if (button.dataset.customerAction === "select") {
        selected = { id: button.dataset.customerId };
        dialog.close();
      } else {
        void search();
      }
    });
    if (initial) void search();
  });
}

function customerReceivedQuote(path, id) {
  return openBusinessDetail("received-quote", "已发送报价", async ({body, title}) => {
    const quote = await api(`${path}/quotes/${encodeURIComponent(id)}`);
    title.textContent = quote.title || "已发送报价";
    body.innerHTML = `<section class="share-detail-group"><header><strong translate="no">${escapeHtml(quote.quote_number || "—")}</strong><span class="badge good">已发送版本</span></header>
      <dl class="business-quote-fields"><dt>发送时间</dt><dd>${escapeHtml(customerActivityDate(quote.delivered_at) || "—")}</dd></dl></section>
      ${quoteDetailSections(quote)}`;
  });
}

function customerTransfer(id, parent) {
  const path = `${CUSTOMER_WORKSPACE_API}/accounts/${encodeURIComponent(id)}/transfer`;
  const dialog = customerDialog("转交客户", `<label><span>接收业务员</span><select data-assignee disabled></select></label><div data-preview></div>`,
    customerAction("preview", "预览交接", "", "button button-primary"));
  const select = dialog.querySelector("[data-assignee]");
  const preview = dialog.querySelector("[data-preview]");
  const button = dialog.querySelector('[data-customer-action="preview"]');
  let transfer = null;
  let assigneesLoaded = false;
  select.addEventListener("change", () => {
    transfer = null;
    preview.replaceChildren();
    button.textContent = "预览交接";
    customerDialogFeedback(dialog);
  });
  function loadAssignees() {
    const previousFocus = document.activeElement;
    const focusAfterLoad = previousFocus === button || previousFocus === dialog.querySelector("header button");
    return runButtonAction(button, "加载中…", async () => {
      customerDialogFeedback(dialog, "正在加载接收业务员…", "loading");
      try {
        const {items} = await api(`${CUSTOMER_WORKSPACE_API}/assignees`);
        if (!dialog.open) return;
        assigneesLoaded = true;
        select.replaceChildren(...items.map(item => new Option(item.display_name || item.email, item.id)));
        select.disabled = !items.length;
        customerDialogFeedback(dialog, items.length ? "" : "暂无可接收的业务员。");
      } catch (error) {
        if (dialog.open) customerDialogFeedback(dialog, error.message, "error");
      }
    }).finally(() => {
      button.textContent = assigneesLoaded ? "预览交接" : "重试";
      button.disabled = assigneesLoaded && !select.value;
      if (dialog.open && focusAfterLoad && [document.body, previousFocus].includes(document.activeElement)) {
        const target = [select, button, dialog.querySelector("header button")].find(control => !control.disabled);
        target.focus();
      }
    });
  }
  button.addEventListener("click", () => {
    if (!assigneesLoaded) { void loadAssignees(); return; }
    void runButtonAction(button, "处理中…", async () => {
      const target = select.value;
      const saving = Boolean(transfer);
      select.disabled = true;
      if (saving) dialog.dataset.saving = "true";
      customerDialogFeedback(dialog, saving ? "正在转交客户…" : "正在加载交接预览…", "loading");
      try {
        if (!transfer) {
          transfer = await api(`${path}/preview`, {method:"POST", body:JSON.stringify({target})});
          if (!dialog.open) return;
          preview.innerHTML = customerActivity("未完成询价",
            transfer.inquiries.map(row => customerActivityRow(row.inquiry_number, row.status)))
            + customerActivity("报价", transfer.quotes.map(row => customerActivityRow(row.quote_number || row.title, quoteLifecycleLabel(row.lifecycle_status))))
            + (transfer.profile_differences.length ? "<p>接收方已有不同的客户资料。保留已有内容，只补齐空白字段。</p>" : "");
        } else {
          await api(path, {method:"POST", body:JSON.stringify({target,token:transfer.token})});
          dialog.close(); parent.close(); await loadCustomerProfiles(); await showCustomerDetail("account", id);
          document.dispatchEvent(new CustomEvent("business-data-changed"));
        }
        if (dialog.open) customerDialogFeedback(dialog);
      } catch (error) {
        transfer = null;
        if (dialog.open) { preview.replaceChildren(); customerDialogFeedback(dialog, error.message, "error"); }
      } finally {
        select.disabled = false;
        delete dialog.dataset.saving;
      }
    }).finally(() => {
      if (!dialog.open) return;
      button.textContent = transfer ? "确认转交" : "预览交接";
      if (document.activeElement === document.body) button.focus();
    });
  });
  void loadAssignees();
}

function customerLink(profileId, parent) {
  const dialog = customerDialog("关联客户账号", `<label><span>姓名、电话或邮箱</span><input type="search" data-search maxlength="200"></label><div data-results></div>`,
    customerAction("search", "搜索", "", "button button-primary"));
  const search = dialog.querySelector('[data-customer-action="search"]');
  const input = dialog.querySelector("[data-search]");
  dialog.addEventListener("click", event => {
    const button = event.target.closest("[data-customer-action]");
    if (!button || dialog.dataset.saving) return;
    if (button === search) {
      void searchCustomerAccounts(dialog, "匹配账号", row =>
        row.enabled && (!row.owner_id || row.owner_id === state.user?.id)
          ? customerAction("bind", "确认关联", row.id) : "", "没有找到注册账号。");
      return;
    }
    void runButtonAction(button, "处理中…", async () => {
      dialog.dataset.saving = "true";
      search.disabled = input.readOnly = true;
      customerDialogFeedback(dialog, "正在关联客户账号…", "loading");
      try {
        await api(`${CUSTOMER_WORKSPACE_API}/accounts/${encodeURIComponent(button.dataset.customerId)}/claim`, {
          method:"POST", body:JSON.stringify({profile_id:profileId})
        });
        dialog.close(); parent.close(); await loadCustomerProfiles(); await showCustomerDetail("profile", profileId);
        document.dispatchEvent(new CustomEvent("business-data-changed"));
      } catch (error) {
        if (dialog.open) customerDialogFeedback(dialog, error.message, "error");
      } finally {
        delete dialog.dataset.saving;
        search.disabled = input.readOnly = false;
      }
    }).finally(() => {
      if (dialog.open && document.activeElement === document.body) button.focus();
    });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const panel = $('[data-view-panel="customer-profiles"]');
  const heading = panel.querySelector(".panel-header p");
  heading.id = "customer-workspace-description";
  $("#add-customer-profile").insertAdjacentHTML("beforebegin",
    '<button id="customer-workspace-history" type="button" class="button button-quiet">已交接报价</button>');
  $("#customer-workspace-history").addEventListener("click", () => void showFormerCustomerWork().catch(error => showToast(error.message,"error")));
  restoreCustomerWorkspaceUrl();
  $("[data-clear-customer-scope]").addEventListener("click", () => {
    void switchCustomerWorkspace("created", customerWorkspace.ownership, $("#customer-profile-query").value);
    $("#customer-workspace-source").focus({ preventScroll: true });
  });
  panel.addEventListener("click", event => {
    const button = event.target.closest("[data-customer-action]");
    if (!button) return;
    const {customerAction: action, customerId: id} = button.dataset;
    if (action === "edit") {
      void runButtonAction(button, "加载中…", async () => openCustomerProfileEditor(
        await api(`/api/v1/staff/customer-profiles/${encodeURIComponent(id)}`)
      )).catch(error => showToast(error.message, "error"));
    } else if (action === "profile-history") void viewCustomerProfileHistory(id);
    else void showCustomerDetail(action, id);
  });
  const filterCustomers = () => void switchCustomerWorkspace($("#customer-workspace-source").value,
    $("#customer-workspace-ownership").value, $("#customer-profile-query").value);
  $("#customer-workspace-source").addEventListener("change", filterCustomers);
  $("#customer-workspace-ownership").addEventListener("change", filterCustomers);
});

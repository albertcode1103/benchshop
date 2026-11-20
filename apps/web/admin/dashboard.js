/* Independent dashboard snapshot. List filters never mutate these records. */
const dashboardState = { data: null, days: 30, series: "inquiries", work: "drafts", recent: "inquiries", loading: false, error: "", request: 0, owner: null };

function dashboardDate(value, dateOnly = false) {
  if (!value) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const text = String(value).replace(" ", "T");
  const date = new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(text) ? text : text + "Z");
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", ...(!dateOnly ? { hour: "2-digit", minute: "2-digit" } : {}) }).format(date);
}

function resetDashboard() {
  dashboardState.request += 1;
  Object.assign(dashboardState, { data: null, loading: false, error: "", owner: null });
  renderDashboard();
}

async function loadDashboard() {
  if (!state.user || !["admin", "sales"].includes(state.user.role)) return;
  const owner = `${state.user.id}:${state.user.role}`;
  if (dashboardState.owner !== owner) { resetDashboard(); dashboardState.owner = owner; }
  const request = ++dashboardState.request;
  dashboardState.loading = true;
  dashboardState.error = "";
  renderDashboard();
  try {
    const data = await api(`/api/v1/staff/dashboard?days=${dashboardState.days}`);
    if (request !== dashboardState.request) return;
    if (!data.counts || !data.tasks || !data.trend?.dates || !data.recent || !data.catalog || !data.scopes || !data.shares) throw new Error("当前 API 尚不支持新版仪表盘，请先发布兼容的 API。");
    dashboardState.data = data;
  } catch (failure) {
    if (request !== dashboardState.request) return;
    if (failure.status === 401) { logout(); return; }
    dashboardState.error = failure.status === 404 ? "当前 API 尚不支持新版仪表盘，请先发布兼容的 API。其他工作台功能仍可使用。" : failure.message;
  } finally {
    if (request === dashboardState.request) { dashboardState.loading = false; renderDashboard(); }
  }
}

function dashboardRows(items, kind) {
  return items.map(item => {
    let title, detail, status, badge, action;
    if (kind === "inquiries") {
      title = item.inquiry_number;
      status = ({ new: "新询价", assigned: "已分配", contacted: "已联系", pending: "待报价", sent: "已报价", archived: "报价已归档", closed: "已完成", cancelled: "客户已取消" })[item.business_status || item.status] || "—";
      detail = `${item.customer_name || "未填写客户"} · 负责人：${item.assignee_name || "未分配"}`;
      detail += ` · 更新 ${dashboardDate(item.updated_at)}`;
      badge = ["closed", "cancelled", "archived"].includes(item.business_status) ? "off" : item.business_status === "sent" ? "good" : "warn";
      action = `data-dashboard-inquiry="${escapeHtml(item.id)}"`;
    } else if (kind === "quotes") {
      title = item.quote_number || item.title || "未编号报价";
      status = quoteLifecycleLabel(item.lifecycle_status);
      detail = `${item.customer_name || "未填写客户"} · ${item.valid_until ? "到期 " + dashboardDate(item.valid_until) : "更新 " + dashboardDate(item.updated_at)}`;
      badge = item.lifecycle_status === "sent" ? "good" : item.lifecycle_status === "archived" ? "off" : "warn";
      action = `data-dashboard-quote="${escapeHtml(item.id)}"`;
    } else {
      title = item.code;
      status = ({ active: "有效", closed: "已关闭", expired: "已过期" })[item.status] || "—";
      detail = `${item.name || "未命名分享"} · 创建 ${dashboardDate(item.created_at)}`;
      badge = item.status === "active" ? "good" : "off";
      action = `data-dashboard-share="${escapeHtml(item.code)}"`;
    }
    return `<div class="mini-row dashboard-row"><div><button class="dashboard-record" type="button" ${action}>${escapeHtml(title)}</button><span>${escapeHtml(detail)}</span></div><span class="badge ${badge}">${escapeHtml(status)}</span></div>`;
  }).join("") || '<div class="empty">暂无记录</div>';
}

const dashboardStatusLabels = {
  inquiries: { new: "新询价", assigned: "已分配", contacted: "已联系", pending: "待报价", sent: "已报价", archived: "报价已归档", closed: "已完成", cancelled: "客户已取消" },
  quotes: { draft: "草稿", sent: "已发送", archived: "已归档" }
};

function renderDashboardChart(data) {
  const { trend, scopes } = data;
  const series = dashboardState.series;
  const values = trend[series];
  const selected = $("#dashboard-trend-date").value;
  const total = values.reduce((sum, value) => sum + value, 0);
  const label = scopes[series];
  const isAssigned = state.user.role !== "admin" && series !== "shares";
  $("#dashboard-trend-totals").innerHTML = `<div class="dashboard-trend-total"><span>${escapeHtml(label)} · 近 ${data.days} 天新增</span><strong>${formatNumber(total)}</strong>${isAssigned ? "<small>按当前归属统计</small>" : ""}</div>`;
  $("#dashboard-trend-label").textContent = label + "每日新增记录";
  $("#dashboard-trend-rows").innerHTML = trend.dates.map((date, index) => `<tr><th scope="row"><button class="text-button" type="button" data-dashboard-day="${index}">${escapeHtml(date)}</button></th><td>${formatNumber(values[index])}</td></tr>`).join("");
  const max = Math.max(1, ...values);
  const width = Math.max(200, Math.min(1000, $("#dashboard-chart").clientWidth || 800));
  const left = 32, right = width - 4, bottom = 132, height = 108;
  const step = (right - left) / values.length;
  const bars = values.map((value, index) => {
    const x = left + index * step;
    const h = value / max * height;
    return `<g data-dashboard-day="${index}"><rect class="dashboard-trend-bar" x="${x + step * .15}" width="${step * .7}" y="${bottom - h}" height="${h}"/><rect fill="transparent" x="${x}" width="${step}" y="16" height="${bottom - 16}"><title>${escapeHtml(trend.dates[index])} · ${formatNumber(value)} 份</title></rect></g>`;
  }).join("");
  $("#dashboard-chart").innerHTML = `<svg viewBox="0 0 ${width} 168" aria-hidden="true"><path class="dashboard-chart-grid" d="M${left} ${bottom - height}H${right} M${left} ${bottom}H${right}"/><text x="24" y="${bottom - height + 4}" text-anchor="end">${max}</text><text x="24" y="${bottom + 4}" text-anchor="end">0</text>${bars}<text x="${left}" y="154">${escapeHtml(trend.dates[0].slice(5))}</text><text x="${right}" y="154" text-anchor="end">${escapeHtml(trend.dates.at(-1).slice(5))}</text></svg>`;
  const select = $("#dashboard-trend-date");
  select.innerHTML = trend.dates.map(date => `<option value="${escapeHtml(date)}">${escapeHtml(date)}</option>`).join("");
  select.value = trend.dates.includes(selected) ? selected : trend.dates.at(-1);
  renderDashboardDay();
}

function renderDashboardDay() {
  const data = dashboardState.data;
  if (!data) return;
  const date = $("#dashboard-trend-date").value;
  const index = data.trend.dates.indexOf(date);
  if (index < 0) return;
  const series = dashboardState.series;
  $("#dashboard-trend-detail").textContent = `${data.scopes[series]} ${formatNumber(data.trend[series][index])} 份`;
}

function renderDashboardDistribution(data) {
  const groups = Object.entries(dashboardStatusLabels);
  $("#dashboard-status").innerHTML = groups.map(([kind, labels]) => {
    const counts = data.distribution?.[kind] || {};
    const max = Math.max(1, ...Object.values(counts));
    const bars = Object.entries(labels).map(([key, label]) => {
      const count = Number(counts[key]) || 0;
      return `<button type="button" class="dashboard-status-row" data-dashboard-distribution="${kind}" data-status="${key}"><span>${escapeHtml(label)}</span><span class="dashboard-status-track" aria-hidden="true"><span style="width:${100 * count / max}%"></span></span><strong>${formatNumber(count)}</strong></button>`;
    }).join("");
    return `<section><h3>${escapeHtml(data.scopes[kind])}</h3>${bars}</section>`;
  }).join("");
}

function renderDashboard() {
  const body = $("#dashboard-body");
  if (!body) return;
  const { data, loading, error } = dashboardState;
  body.hidden = !data;
  body.setAttribute("aria-busy", String(loading));
  $("#dashboard-refresh").disabled = loading;
  $("#dashboard-refresh").textContent = loading ? "正在刷新…" : "刷新";
  const message = $("#dashboard-message");
  message.hidden = !!data && !loading && !error;
  message.classList.toggle("error", !!error);
  message.textContent = error ? `${data ? "更新失败，以下保留上次数据。" : "加载失败。"}${error}` : loading ? (data ? "正在更新，以下为上次数据…" : "正在加载仪表盘…") : "仪表盘尚未加载";
  if (!data) { $("#dashboard-admin").hidden = true; $("#dashboard-updated").textContent = ""; return; }
  $("#dashboard-scope").textContent = state.user.role === "admin" ? "管理员 · 全局业务与管理概况" : "业务员 · 我的询价与报价，公共分享";
  $("#dashboard-updated").textContent = `更新于 ${dashboardDate(data.generated_at)} · 北京时间`;
  $$('[data-dashboard-count]').forEach(el => { el.textContent = data.counts[el.dataset.dashboardCount]; el.closest("button").classList.toggle("has-reminder", ["stale", "due"].includes(el.dataset.dashboardCount) && data.counts[el.dataset.dashboardCount] > 0); });
  $$('[data-dashboard-task-scope]').forEach(el => { el.textContent = data.scopes.tasks; });
  $$('[data-dashboard-inquiry-scope]').forEach(el => { el.textContent = data.scopes.inquiries; });
  $$('[data-dashboard-quote-scope]').forEach(el => { el.textContent = data.scopes.quotes; });
  $("#dashboard-inquiries").innerHTML = dashboardRows(data.tasks.inquiries, "inquiries")
    + (Number(data.counts.unassigned) > 0 ? `<div class="dashboard-row"><button class="text-button" type="button" data-dashboard-queue="unassigned">查看未分配询价 · ${formatNumber(data.counts.unassigned)} 份</button></div>` : "");
  $("#dashboard-work-quotes").innerHTML = dashboardRows(data.tasks[dashboardState.work], "quotes");
  $("#dashboard-recent").innerHTML = dashboardRows(data.recent[dashboardState.recent], dashboardState.recent);
  ["work", "recent", "days", "series"].forEach(group => $$(`[data-dashboard-${group}]`).forEach(button => { button.setAttribute("aria-pressed", String(button.dataset[`dashboard${group[0].toUpperCase() + group.slice(1)}`] === String(group === "days" ? data.days : dashboardState[group]))); if (group === "days") button.disabled = loading; }));
  renderDashboardChart(data);
  renderDashboardDistribution(data);
  const customers = data.customers || {};
  $("#dashboard-customers").innerHTML = Object.entries({mine: "我的客户", unclaimed: "未认领客户", all: "全部注册客户"})
    .filter(([key]) => customers[key] !== undefined)
    .map(([key, label]) => `<button type="button" class="text-button" data-dashboard-customers="${key}">${label} <strong>${formatNumber(customers[key])}</strong></button>`).join("");
  $("#dashboard-catalog").innerHTML = data.catalog.map(item => `<button class="dashboard-catalog-item" type="button" data-go="${escapeHtml(item.view)}"><span>${escapeHtml(item.label)}目录</span><strong>${item.enabled}<small> / ${item.total}</small></strong><span>启用 / 全部 →</span></button>`).join("");
  $("#dashboard-active-shares").textContent = data.shares.active;
  $("#dashboard-share-views").textContent = data.shares.views;
  const management = state.user.role === "admin" ? data.admin : null;
  $("#dashboard-admin").hidden = !management;
  if (management) {
    $("#dashboard-accounts").innerHTML = `<span>员工 <strong>${management.staff}</strong></span><button class="text-button" type="button" data-go="users">管理账号</button>`;
    $("#dashboard-audits").innerHTML = management.audits.map(item => `<div class="mini-row dashboard-row"><div><strong>${escapeHtml(item.actor)} · ${escapeHtml(item.action)}</strong><span>${escapeHtml(item.entity_type)} · ${escapeHtml(item.entity_id || "—")}</span></div><time>${escapeHtml(dashboardDate(item.created_at))}</time></div>`).join("") || '<div class="empty">暂无操作记录</div>';
  }
}

async function dashboardNavigate(view, queue = "all", { date = "", status = "all" } = {}) {
  const setValue = (selector, value) => { const input = $(selector); if (input) input.value = value; };
  if (view === "inquiries") {
    const scope = queue === "all" && state.user.role !== "admin" ? "assigned" : "";
    Object.assign(state, { inquiryQuery: "", inquiryStatus: status, inquiryQueue: queue, inquiryScope: scope,
      inquiryCreatedFrom: date, inquiryCreatedTo: date, inquiryPage: 1 });
    $("#inquiry-filter-form").reset(); $("#inquiry-queue-filter").value = queue;
    setValue("#inquiry-status-filter", status); setValue("#inquiry-scope-filter", scope);
    setValue("#inquiry-created-from", date); setValue("#inquiry-created-to", date);
  } else if (view === "quotes") {
    Object.assign(state, { quoteQuery: "", quoteStatus: queue === "drafts" ? "draft" : queue === "due" ? "sent" : status, quoteDue: queue === "due", quotePage: 1, quoteCreatedFrom: date, quoteCreatedTo: date });
    $("#quote-filter-form").reset(); $("#quote-status-filter").value = state.quoteStatus; $("#quote-due-filter").value = state.quoteDue ? "due" : "all";
    setValue("#quote-created-from", date); setValue("#quote-created-to", date);
  } else if (view === "shares") {
    Object.assign(state, { shareQuery: "", shareStatus: queue, shareProduct: "", shareCreatedFrom: date, shareCreatedTo: date, sharePage: 1 });
    $("#share-filter-form").reset(); $("#share-status-filter").value = queue;
    setValue("#share-created-from", date); setValue("#share-created-to", date);
  }
  syncBusinessFilterUrl();
  switchView(view);
  // Clear previous rows while loading so stale results are never mistaken for a queue.
  const target = $(`#${view}-table`);
  if (target) target.innerHTML = '<tr><td colspan="6" class="empty">正在加载…</td></tr>';
  try { await ({ inquiries: loadInquiries, quotes: loadQuotes, shares: loadShares })[view](); }
  catch (failure) { if (target) target.innerHTML = `<tr><td colspan="6" class="empty">加载失败：${escapeHtml(failure.message)}。请点击筛选重试。</td></tr>`; showToast(failure.message, "error"); }
}

function bindDashboardEvents() {
  $("#dashboard-refresh").addEventListener("click", () => void loadDashboard());
  $("#dashboard-trend-date").addEventListener("change", renderDashboardDay);
  $("#dashboard-day-list").addEventListener("click", () => void dashboardNavigate(dashboardState.series, "all", {date: $("#dashboard-trend-date").value}));
  $("#dashboard-quotes-all").addEventListener("click", () => void dashboardNavigate("quotes", dashboardState.work));
  $("#dashboard-recent-all").addEventListener("click", () => void dashboardNavigate(dashboardState.recent));
  $("#inquiry-queue-filter").addEventListener("change", () => { state.inquiryQueue = $("#inquiry-queue-filter").value; state.inquiryStatus = "all"; $("#inquiry-status-filter").value = "all"; state.inquiryPage = 1; void loadInquiries().catch(e => showToast(e.message, "error")); });
  $("#quote-due-filter").addEventListener("change", () => { state.quoteDue = $("#quote-due-filter").value === "due"; state.quoteStatus = state.quoteDue ? "sent" : "all"; state.quotePage = 1; $("#quote-status-filter").value = state.quoteStatus; void loadQuotes().catch(e => showToast(e.message, "error")); });
  let resizeFrame;
  window.addEventListener("resize", () => { cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(() => { if (dashboardState.data && $(".view.active")?.dataset.viewPanel === "dashboard") renderDashboardChart(dashboardState.data); }); });
  let refreshTimer;
  document.addEventListener("business-data-changed", () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => { if ($(".view.active")?.dataset.viewPanel === "dashboard" && state.user) void loadDashboard(); }, 150);
  });
  $("[data-view-panel=dashboard]").addEventListener("click", async event => {
    const button = event.target.closest("button, [data-dashboard-day]");
    if (!button) return;
    const action = button.dataset;
    try {
      if (action.dashboardQueue) return void dashboardNavigate(["followup", "stale", "unassigned"].includes(action.dashboardQueue) ? "inquiries" : "quotes", action.dashboardQueue);
      if (action.dashboardShares) return void dashboardNavigate("shares", action.dashboardShares);
      if (action.dashboardWork) { dashboardState.work = action.dashboardWork; renderDashboard(); }
      if (action.dashboardRecent) { dashboardState.recent = action.dashboardRecent; renderDashboard(); }
      if (action.dashboardSeries) { dashboardState.series = action.dashboardSeries; renderDashboard(); }
      if (action.dashboardDistribution) return void dashboardNavigate(action.dashboardDistribution, "all",
        {status: action.dashboardDistribution === "inquiries" ? "business_" + action.status : action.status});
      if (action.dashboardCustomers) {
        switchView("customer-profiles");
        return window.switchCustomerWorkspace?.(action.dashboardCustomers === "mine" ? "mine" : "all",
          action.dashboardCustomers === "unclaimed" ? "unclaimed" : "");
      }
      if (action.dashboardDays) { dashboardState.days = Number(action.dashboardDays); return void loadDashboard(); }
      if (action.dashboardDay !== undefined) {
        const date = dashboardState.data.trend.dates[Number(action.dashboardDay)];
        if (date) return void dashboardNavigate(dashboardState.series, "all", {date});
      }
      if (action.dashboardInquiry) await viewInquiry(action.dashboardInquiry);
      if (action.dashboardShare) {
        const share = dashboardState.data.recent.shares.find(item => item.code === action.dashboardShare);
        if (share && share.status !== "active") await viewInactiveShare(share);
        else await lookupShare(action.dashboardShare);
      }
      if (action.dashboardQuote) {
        await viewQuoteDetails(action.dashboardQuote);
      }
    } catch (failure) { showToast(failure.message, "error"); }
  });
}

// An empty runtime base is deliberate for the NAS Nginx same-origin proxy.
const API_BASE = typeof window.BOTEN_API_BASE === "string"
  ? window.BOTEN_API_BASE
  : (window.location.port === "8001" ? "" : `${window.location.protocol}//${window.location.hostname || "127.0.0.1"}:8001`);
const TOKEN_KEY = "boten_admin_token";
const CUSTOMER_TOKEN_KEY = "boten_user_token";
let adminLoginPending = false;
let adminSessionCheck;
const STAFF_QUOTE_API = "/api/v1/quotes";
const STAFF_INQUIRY_API = "/api/v1/staff/inquiries";
const STAFF_CUSTOMER_API = "/api/v1/staff/customers";
const SIDEBAR_COLLAPSED_KEY = "boten_admin_sidebar_collapsed";

function getStoredCollapsedCategories() { try { const value = JSON.parse(localStorage.getItem("boten-admin-collapsed-categories") || "[]"); return Array.isArray(value) ? value : []; } catch (_) { return []; } }
const state = { user: null, products: [], users: [], userTotal: 0, userPage: 1, userPageSize: 20, userQuery: "", userRoleFilter: "all", userStatusFilter: "all", userArchivedFilter: false, customerProfiles: [], customerProfileQuery: "", shares: [], shareTotal: 0, sharePage: 1, sharePageSize: 20, shareQuery: "", shareStatus: "active", shareProduct: "", shareCreatedFrom: "", shareCreatedTo: "", shareActiveTotal: 0, shareViewTotal: 0, inquiries: [], inquiryTotal: 0, inquiryPage: 1, inquiryPageSize: 20, inquiryQuery: "", inquiryStatus: "all", quoteQuery: "", quoteStatus: "all", quotePage: 1, quoteTotal: 0, quotePageSize: 20, quotes: [], audits: [], countries: [], editingProduct: null, mappingEditor: null, catalogLanguage: localStorage.getItem("boten-admin-language") || "zh", configCatalog: [], collapsedCategories: new Set(getStoredCollapsedCategories()) };
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
let businessDetailDialog = null;
const listSearchTimers = new Map();
const pendingPages = new Map();
const listRequests = { users: 0, shares: 0, inquiries: 0, quotes: 0, products: 0, configCatalog: 0, audits: 0 };
let sessionGeneration = 0;
let viewGeneration = 0;
let activeAdminView = "";
function beginListRequest(key) {
  const generation = ++listRequests[key], session = sessionGeneration;
  return () => listRequests[key] === generation && sessionGeneration === session;
}
async function currentListResponse(key, path) {
  const current = beginListRequest(key);
  try { const result = await api(path); return current() ? result : null; }
  catch (error) { if (current()) throw error; return null; }
}

function cancelListSearch(prefix) {
  clearTimeout(listSearchTimers.get(prefix));
  listSearchTimers.delete(prefix);
}

function cancelListSearches() {
  for (const prefix of listSearchTimers.keys()) cancelListSearch(prefix);
  clearTimeout(customerProfileSearchTimer);
}

// Keep the displayed query and page intact until the latest request succeeds.
async function pagedResponse(key, prefix, path, page, term) {
  const url = new URL(path, location.origin);
  if (page !== undefined) url.searchParams.set("page", page);
  if (term !== undefined) {
    const field = key === "users" ? "q" : "query";
    if (term) url.searchParams.set(field, term);
    else url.searchParams.delete(field);
  }
  const pending = pendingPages.get(key);
  if (page !== undefined && pending?.path === url.href && pending.current()) return null;
  const current = beginListRequest(key);
  pendingPages.set(key, { path: url.href, current });
  try {
    let result = await api(url.pathname + url.search);
    if (!current()) return null;
    const last = Math.max(1, Math.ceil(result.total / Number(url.searchParams.get("page_size"))));
    if (Number(url.searchParams.get("page")) > last) {
      url.searchParams.set("page", last);
      result = await api(url.pathname + url.search);
      if (!current()) return null;
    }
    if (term !== undefined) state[prefix + "Query"] = term;
    return result;
  } catch (error) {
    if (current()) throw error;
    return null;
  } finally {
    if (pendingPages.get(key)?.current === current) pendingPages.delete(key);
  }
}

function listSearchField(prefix) {
  return $(prefix === "user" ? "#user-search" : "#" + prefix + "-query");
}

function bindPagedSearch(key, prefix, load) {
  const field = listSearchField(prefix);
  function request(delta = 0) {
    cancelListSearch(prefix);
    const term = field.value.trim();
    // A pager click during typing belongs to the old results, not the new query.
    const paging = delta && term === state[prefix + "Query"];
    const page = paging ? state[prefix + "Page"] + delta : 1;
    if (paging && (page < 1 || (page - 1) * state[prefix + "PageSize"] >= state[prefix + "Total"])) return;
    load(page, term).catch(error => showToast(error.message, "error"));
  }
  field.addEventListener("input", () => {
    ++listRequests[key];
    cancelListSearch(prefix);
    listSearchTimers.set(prefix, setTimeout(request, prefix === "user" ? 300 : 350));
  });
  $("#" + prefix + "-filter-form").addEventListener("submit", event => {
    event.preventDefault();
    request();
  });
  for (const [action, delta] of [["prev", -1], ["next", 1]]) {
    $("#" + prefix + "-page-" + action).addEventListener("click", () => request(delta));
  }
  return request;
}

function closeTableActionMenus(except = null) {
  document.querySelectorAll(".table-actions-menu[open]").forEach((menu) => {
    if (menu !== except) menu.removeAttribute("open");
  });
}

function positionTableActionMenu(menu) {
  if (menu.closest(".business-detail-frame > footer")) return;
  const summary = menu.querySelector("summary");
  const panel = menu.querySelector(":scope > div");
  if (!summary || !panel || !menu.open) return;
  const summaryRect = summary.getBoundingClientRect();
  const viewportPadding = 8;
  const menuWidth = Math.max(132, panel.offsetWidth);
  const menuHeight = panel.offsetHeight;
  const left = Math.max(viewportPadding, Math.min(summaryRect.right - menuWidth, window.innerWidth - menuWidth - viewportPadding));
  const below = summaryRect.bottom + 6;
  const top = below + menuHeight <= window.innerHeight - viewportPadding
    ? below
    : Math.max(viewportPadding, summaryRect.top - menuHeight - 6);
  Object.assign(panel.style, { position: "fixed", right: "auto", left: `${left}px`, top: `${top}px`, zIndex: "100" });
}

function businessActionMenu(label, actions, showEmpty = false) {
  const name = escapeHtml(label);
  return actions
    ? `<details class="table-actions-menu"><summary aria-label="${name}">更多</summary><div>${actions}</div></details>`
    : showEmpty ? '<button class="table-action" type="button" aria-disabled="true" title="无其他操作">更多</button>' : "";
}

function businessRowActions(label, view, edit, more, reason = "当前记录不可编辑") {
  const editAction = edit === "" ? `<button class="table-action" type="button" aria-disabled="true" title="${escapeHtml(reason)}" aria-label="编辑（${escapeHtml(reason)}）">编辑</button>` : edit ?? "";
  return `<span class="table-actions business-row-actions">${view}${editAction}${businessActionMenu(label, more, true)}</span>`;
}

function openBusinessDetail(kind, heading, populate) {
  const frame = document.createElement("div");
  frame.className = "business-detail-frame";
  frame.dataset.detailKind = kind;
  if (["share", "inquiry", "quote", "published-quote", "received-quote"].includes(kind)) frame.classList.add("commerce-detail");
  const parent = businessDetailDialog?.firstElementChild;
  const trigger = document.activeElement;
  const opener = trigger?.closest(".table-actions-menu > div")?.parentElement.querySelector("summary") || trigger;
  const previousScroll = parent?.querySelector(".share-drawer-body").scrollTop || 0;
  frame.innerHTML = `<header class="share-drawer-header"><div class="business-detail-heading">
    ${parent ? '<button class="button button-quiet" type="button" data-detail-back aria-label="返回上一级">‹ 返回</button>' : ""}
    <h2 id="business-detail-title">${escapeHtml(heading)}</h2></div>
    <button class="icon-button" type="button" data-detail-close aria-label="关闭" autofocus>×</button></header>
    <div class="share-drawer-body business-detail-body"></div><footer class="share-drawer-footer" hidden></footer>`;
  const root = businessDetailDialog || document.createElement("dialog");
  if (!businessDetailDialog) {
    root.className = "business-detail-drawer share-drawer open";
    root.setAttribute("aria-labelledby", "business-detail-title");
    root.addEventListener("close", () => {
      if (businessDetailDialog === root) businessDetailDialog = null;
      document.body.classList.remove("share-drawer-open");
      root.remove();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      else $(".nav-item.active, [data-view].active")?.focus({ preventScroll: true });
    }, { once: true });
    document.body.append(root);
    businessDetailDialog = root;
  }
  root.replaceChildren(frame);
  frame.close = () => { if (root.firstElementChild === frame) root.close(); };
  $("[data-detail-close]", frame).addEventListener("click", frame.close);
  $("[data-detail-back]", frame)?.addEventListener("click", () => {
    root.replaceChildren(parent);
    $(".share-drawer-body", parent).scrollTop = previousScroll;
    if (opener?.isConnected && !opener.disabled) opener.focus({ preventScroll: true });
    else $("[data-detail-close]", parent).focus({ preventScroll: true });
  });
  if (!root.open) {
    document.body.classList.add("share-drawer-open");
    root.showModal();
  }
  $("[data-detail-close]", frame).focus({ preventScroll: true });
  const body = $(".share-drawer-body", frame);
  const footer = $(".share-drawer-footer", frame);
  async function load() {
    body.innerHTML = '<p class="share-result-loading" role="status">正在加载详情…</p>';
    footer.hidden = true;
    try {
      await populate({frame, body, footer, title: $("h2", frame)});
      footer.hidden = !footer.hasChildNodes();
    } catch (error) {
      body.innerHTML = `<p class="share-result-error" role="alert">${escapeHtml(error.message || "无法加载详情")}</p>
        <button class="button button-secondary" type="button" data-detail-retry>重试</button>`;
      $("[data-detail-retry]", body).addEventListener("click", load);
    }
  }
  frame.reload = load;
  return load();
}

class ApiError extends Error {
  constructor(message, { code = "REQUEST_FAILED", field = null, status = 0, requestId = "", params = {} } = {}) {
    super(String(message || "请求未完成")); this.name = "ApiError"; this.code = code; this.field = field; this.status = status; this.requestId = requestId; this.params = params;
  }
}

const ACCOUNT_ERROR_TEXT_ZH = {
  QUOTE_SOURCE_SHARE_EMPTY: "此分享没有可报价的项目。",
  QUOTE_PRICES_PENDING: "报价包含待定价项目，请补齐并保存后再发送。",
  QUOTE_CLAIM_CHANGED: "客户归属或待接询价已变化，请重新核对发送。",
  ACCOUNT_NOT_FOUND: "账号不存在或已被移除", ACCOUNT_EMAIL_INVALID: "请输入有效的邮箱地址", ACCOUNT_EMAIL_DUPLICATE: "该邮箱已被其他账号使用",
  ACCOUNT_PHONE_INVALID: "手机号格式或长度与所选国家不匹配", ACCOUNT_PHONE_DUPLICATE: "该手机号已被其他账号使用", ACCOUNT_PHONE_COUNTRY_INVALID: "请选择有效国家",
  ACCOUNT_CONTACT_REQUIRED: "邮箱和手机号至少保留一项", ACCOUNT_NAME_REQUIRED: "请填写显示名称", ACCOUNT_NAME_TOO_LONG: "显示名称不能超过 100 个字符",
  ACCOUNT_PASSWORD_TOO_SHORT: "密码至少需要 8 个字符", ACCOUNT_PASSWORD_TOO_LONG: "密码不能超过 128 个字符", ACCOUNT_PASSWORD_CONFIRMATION_MISMATCH: "两次输入的新密码不一致",
  ACCOUNT_ROLE_INVALID: "请选择有效角色", ACCOUNT_SELF_DISABLE_FORBIDDEN: "不能停用当前登录账号", ACCOUNT_SELF_ROLE_CHANGE_FORBIDDEN: "不能移除当前登录账号的管理员角色",
  ACCOUNT_SELF_ARCHIVE_FORBIDDEN: "不能归档当前登录账号", ACCOUNT_LAST_ADMIN_REQUIRED: "系统必须至少保留一个可用管理员账号", ACCOUNT_VERSION_CONFLICT: "该账号已被其他管理员修改，请重新加载后再编辑",
  ACCOUNT_ARCHIVED: "该账号已归档", ACCOUNT_NOT_ARCHIVED: "该账号未归档", ACCOUNT_SESSION_EXPIRED: "登录状态已失效，请重新登录", ACCOUNT_PERMISSION_DENIED: "当前账号没有执行此操作的权限", ACCOUNT_CURRENT_PASSWORD_INVALID: "当前密码不正确", ACCOUNT_IDENTIFIER_REQUIRED: "请填写邮箱或手机号", ACCOUNT_CREDENTIALS_INVALID: "邮箱、手机号或密码不正确",
  ACCOUNT_RATE_LIMITED: "操作过于频繁，请稍后再试", ACCOUNT_VALIDATION_FAILED: "请检查填写内容", INQUIRY_STATUS_TRANSITION_INVALID: "询价不能回退到所选状态，请刷新后按当前流程继续", QUOTE_SOURCE_ALREADY_EXISTS: "该来源已有你的有效报价，请先打开或归档原报价", QUOTE_RECIPIENT_CONTACT_MISMATCH: "客户邮箱或电话与接收账号不一致，无法发送报价", SERVER_UNAVAILABLE: "服务器处理失败，请稍后重试"
  , SHARE_NOT_FOUND: "分享码不存在，请核对后重试", SHARE_EXPIRED: "分享码已过期，请联系客户重新生成", SHARE_CLOSED: "分享已被关闭，请联系客户重新启用或生成新分享"
};
const ACCOUNT_ERROR_TEXT_EN = {
  QUOTE_SOURCE_SHARE_EMPTY: "This share has no items to quote.",
  QUOTE_PRICES_PENDING: "Set and save all pending prices before sending the quotation.",
  QUOTE_CLAIM_CHANGED: "Customer ownership or the inquiries to be assigned changed. Review the delivery again.",
  ACCOUNT_NOT_FOUND: "The account no longer exists", ACCOUNT_EMAIL_INVALID: "Enter a valid email address", ACCOUNT_EMAIL_DUPLICATE: "This email is already used by another account",
  ACCOUNT_PHONE_INVALID: "Enter a valid phone number for the selected country", ACCOUNT_PHONE_DUPLICATE: "This phone number is already used by another account", ACCOUNT_PHONE_COUNTRY_INVALID: "Select a valid country",
  ACCOUNT_CONTACT_REQUIRED: "Keep at least an email address or phone number", ACCOUNT_NAME_REQUIRED: "Enter a display name", ACCOUNT_NAME_TOO_LONG: "The display name cannot exceed 100 characters",
  ACCOUNT_PASSWORD_TOO_SHORT: "The password must contain at least 8 characters", ACCOUNT_PASSWORD_TOO_LONG: "The password cannot exceed 128 characters", ACCOUNT_PASSWORD_CONFIRMATION_MISMATCH: "The new passwords do not match",
  ACCOUNT_ROLE_INVALID: "Select a supported account role", ACCOUNT_SELF_DISABLE_FORBIDDEN: "You cannot disable your current account", ACCOUNT_SELF_ROLE_CHANGE_FORBIDDEN: "You cannot remove your own administrator access",
  ACCOUNT_SELF_ARCHIVE_FORBIDDEN: "You cannot archive your current account", ACCOUNT_LAST_ADMIN_REQUIRED: "At least one enabled administrator account is required", ACCOUNT_VERSION_CONFLICT: "This account was changed by another administrator. Reload it and try again",
  ACCOUNT_ARCHIVED: "This account is archived", ACCOUNT_NOT_ARCHIVED: "This account is not archived", ACCOUNT_SESSION_EXPIRED: "Your session has expired. Sign in again", ACCOUNT_PERMISSION_DENIED: "You do not have permission to perform this action", ACCOUNT_CURRENT_PASSWORD_INVALID: "The current password is incorrect", ACCOUNT_IDENTIFIER_REQUIRED: "Enter an email address or phone number", ACCOUNT_CREDENTIALS_INVALID: "The email, phone number, or password is incorrect",
  ACCOUNT_RATE_LIMITED: "Too many requests. Try again later", ACCOUNT_VALIDATION_FAILED: "Check the entered information", INQUIRY_STATUS_TRANSITION_INVALID: "The inquiry cannot move back to that status. Refresh it and continue", QUOTE_SOURCE_ALREADY_EXISTS: "You already have an active quote for this source. Open or archive it first", QUOTE_RECIPIENT_CONTACT_MISMATCH: "The quote email or phone does not match the receiving account", SERVER_UNAVAILABLE: "The server could not complete the request. Try again later"
  , SHARE_NOT_FOUND: "The share code was not found. Check it and try again", SHARE_EXPIRED: "The share code expired. Ask the customer to create a new one", SHARE_CLOSED: "The share was closed. Ask the customer to reopen it or create a new one"
};
function accountErrorText(code) { return (document.documentElement.lang || "zh-CN").toLowerCase().startsWith("en") ? ACCOUNT_ERROR_TEXT_EN[code] : ACCOUNT_ERROR_TEXT_ZH[code]; }

async function api(path, requestOptions = {}) {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const generation = sessionGeneration;
  const { timeout: timeoutMs = 15000, ...options } = requestOptions;
  const method = String(options.method || "GET").toUpperCase();
  // 仅对不会修改数据的 GET 请求重试一次，
  // 避免 NAS 冷启动或 SQLite 短暂繁忙时把正常页面误显示成加载失败。
  const attempts = method === "GET" ? 2 : 1;
  let failure;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    try {
      const response = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers: {
          "Content-Type": "application/json",
          ...window.botenBrowserSession.headers(API_BASE, token, state.user?.id, "staff"),
          "X-UI-Language": document.documentElement.lang || "zh-CN",
          ...(options.headers || {})
        }, signal: controller.signal
      });
      if (response.ok && method !== "GET" && !path.startsWith("/api/v1/auth/")) document.dispatchEvent(new Event("business-data-changed"));
      if (response.status === 204) return null;
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const code = body.error?.code || response.headers.get("X-Error-Code") || `HTTP_${response.status}`;
        if (code === "ACCOUNT_SESSION_EXPIRED" && state.user && generation === sessionGeneration && path !== "/api/v1/auth/logout") expireAdminSession();
        const responseDetail = typeof body.detail === "string" ? body.detail : "";
        const safeMessage = response.status >= 500 ? "服务器处理失败，请稍后重试" : (accountErrorText(code) || responseDetail || `请求失败 (${response.status})`);
        throw new ApiError(safeMessage, { code, field: body.error?.field, status: response.status, requestId: body.request_id || response.headers.get("X-Request-ID") || "", params: body.error?.params || {} });
      }
      const expiresAt = response.headers.get("X-BenchShop-Session-Expires");
      if (expiresAt && generation === sessionGeneration) window.botenBrowserSession.watch(expiresAt, expireAdminSession);
      return body;
    } catch (error) {
      if (timedOut) failure = new ApiError("请求超时，请稍后重试", { code: "REQUEST_TIMEOUT" });
      else if (error instanceof ApiError) failure = error;
      else failure = new ApiError("网络暂不可用，请检查连接后重试", { code: "NETWORK_UNAVAILABLE" });
      const retryable = failure.code === "REQUEST_TIMEOUT"
        || failure.code === "NETWORK_UNAVAILABLE"
        || [502, 503, 504].includes(failure.status);
      if (attempt + 1 < attempts && retryable) await new Promise(resolve => setTimeout(resolve, 500));
      else break;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw failure;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
}

function catalogAssetUrl(path) {
  const value = String(path || "").trim();
  if (!value) return "";
  if (value.startsWith("/api/")) return `${API_BASE}${value}`;
  if (/^(?:[a-z]+:|\/|\.{1,2}\/)/i.test(value)) return value;
  // The administration page is served from /admin/, while catalog asset
  // paths are stored relative to the customer-facing site root.
  return `../${value}`;
}

async function uploadCatalogImage(file, control) {
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) { showToast("图片不能超过 8 MB"); return; }
  const button = $("[data-pick-image]", control);
  const pathInput = $('[name="image_path"],[data-color-field="image_path"]', control);
  const uploadActions = control.closest("#catalog-home-image-dialog")?.querySelectorAll("[data-home-image-lock]") || [];
  if (button) { button.disabled = true; button.textContent = "上传中…"; }
  uploadActions.forEach(action => { action.disabled = true; });
  try {
    const result = await api(`/api/v1/admin/media?filename=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
      timeout: 30000
    });
    if (pathInput) pathInput.value = result.path;
    const widthInput = $('[name="image_width"],[data-color-field="image_width"]', control);
    const heightInput = $('[name="image_height"],[data-color-field="image_height"]', control);
    if (widthInput) widthInput.value = result.width || "";
    if (heightInput) heightInput.value = result.height || "";
    const preview = $("[data-color-image-preview],[data-catalog-image-preview]", control);
    if (preview) preview.innerHTML = `<img ${window.BenchShopImages?.attributes(catalogAssetUrl(result.path), 152) || `src="${escapeHtml(catalogAssetUrl(result.path))}"`} alt="图片缩略图" width="152" height="92" />`;
    showToast("图片上传成功");
  } catch (failure) {
    showToast(failure.name === "AbortError" ? "图片上传超时" : failure.message);
  } finally {
    if (button) { button.disabled = false; button.textContent = button.dataset.idleLabel || "上传图片"; }
    uploadActions.forEach(action => { action.disabled = false; });
  }
}

function confirmAction(title, message, confirmLabel = "确认删除", { details = [], primary = false } = {}) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    const token = `confirm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const titleId = `${token}-title`;
    const descriptionId = `${token}-description`;
    const detailsId = `${token}-details`;
    const cancelLabel = confirmLabel === "放弃修改" ? "继续编辑" : "取消";
    const opener = document.activeElement;
    dialog.className = "confirm-dialog";
    dialog.dataset.dynamic = "true";
    dialog.setAttribute("aria-labelledby", titleId);
    dialog.setAttribute("aria-describedby", details.length ? `${detailsId} ${descriptionId}` : descriptionId);
    const summary = details.length ? `<dl class="confirm-contact-summary" id="${detailsId}">${details.map(([label, value]) =>
      `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>` : "";
    dialog.innerHTML = `<form method="dialog" class="dialog-card confirm-card"><header class="confirm-card-header"><span class="confirm-card-icon" aria-hidden="true">!</span><div class="confirm-card-heading"><span class="eyebrow">请确认操作</span><h2 id="${titleId}">${escapeHtml(title)}</h2></div><button class="icon-button" value="cancel" aria-label="关闭确认窗口">×</button></header><div class="confirm-card-body">${summary}<p id="${descriptionId}">${escapeHtml(message)}</p></div><footer><button class="button button-quiet" value="cancel">${cancelLabel}</button><button class="button ${primary ? "button-primary" : "button-danger"}" value="confirm">${escapeHtml(confirmLabel)}</button></footer></form>`;
    document.body.appendChild(dialog);
    let settled = false;
    dialog.addEventListener("close", () => { if (!settled) resolve(false); dialog.remove(); if (opener?.isConnected) opener.focus(); });
    dialog.querySelector("form").addEventListener("submit", (event) => { event.preventDefault(); settled = true; const confirmed = event.submitter?.value === "confirm"; dialog.close(); resolve(confirmed); });
    dialog.showModal();
    queueMicrotask(() => dialog.querySelector('button[value="cancel"]')?.focus());
  });
}

function renderCatalogThumbnail(option) {
  const source = catalogAssetUrl(option.image_path);
  if (!source) return '<span class="config-thumbnail-empty">—</span>';
  return `<span class="config-thumbnail"><img ${window.BenchShopImages?.attributes(source, 112) || `src="${escapeHtml(source)}"`} alt="${escapeHtml(option.code)}" width="112" height="72" loading="lazy" data-mark-image-missing /><span aria-hidden="true">—</span></span>`;
}

function toFiniteNumber(value, fallback = 0) {
  const amount = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isFinite(amount) ? amount : fallback;
}

function toPositiveInteger(value, fallback = 1) {
  return Math.max(1, Math.floor(toFiniteNumber(value, fallback)));
}

function showToast(message, type = "status") {
  const toast = showToast.element || (showToast.element = $("#toast"));
  const openDialogs = Array.from(document.querySelectorAll("dialog[open]"));
  const host = openDialogs.at(-1) || document.body;
  if (toast.parentElement !== host) host.appendChild(toast);
  toast.textContent = message;
  toast.classList.toggle("error", type === "error");
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.hidden = true;
    if (toast.parentElement !== document.body) document.body.appendChild(toast);
  }, 2800);
}

async function runButtonAction(button, pendingLabel, action) {
  if (!button || button.disabled) return;
  const originalLabel = button.textContent;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.textContent = pendingLabel;
  try { return await action(); }
  finally { button.disabled = false; button.removeAttribute("aria-busy"); button.textContent = originalLabel; }
}

function formatDate(value, timeZone) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(date);
}

function formatShareDate(value) {
  const timestamp = value?.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/, "$1T$2Z");
  return formatDate(timestamp, "Asia/Shanghai");
}

function formatDateTime(value, {seconds = true} = {}) {
  if (!value) return "—";
  const date = new Date(String(value).includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat("zh-CN", {
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", ...(seconds ? {second: "2-digit"} : {}), hour12: false,
  }).format(date);
}

function formatNumber(value, options = {}) {
  return new Intl.NumberFormat("zh-CN", options).format(Number(value || 0));
}

function roleLabel(role) {
  return { admin: "管理员", sales: "业务员", customer: "客户", guest: "游客" }[role] || role;
}

async function checkApi() {
  const loginStatus = $("#api-status");
  const sidebarStatus = $("#sidebar-api-status");
  try {
    await api("/api/v1/health");
    if (loginStatus) { loginStatus.textContent = "服务连接正常"; loginStatus.style.color = "var(--green)"; }
    if (sidebarStatus) { sidebarStatus.classList.remove("is-error"); sidebarStatus.querySelector("span").textContent = "API 正常"; }
    return true;
  } catch (_) {
    if (loginStatus) { loginStatus.textContent = "无法连接后端，请先启动 8001 端口的 API 服务"; loginStatus.style.color = "var(--red)"; }
    if (sidebarStatus) { sidebarStatus.classList.add("is-error"); sidebarStatus.querySelector("span").textContent = "API 不可用"; }
    return false;
  }
}

function restoreSession() {
  if (adminSessionCheck || adminLoginPending || state.user) return adminSessionCheck;
  const token = sessionStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(CUSTOMER_TOKEN_KEY);
  if (token && !sessionStorage.getItem(TOKEN_KEY)) sessionStorage.setItem(TOKEN_KEY, token);
  adminSessionCheck = api("/api/v1/auth/me").then(async (user) => {
    if (adminLoginPending || state.user || !["admin", "sales"].includes(user.role)) return;
    state.user = user;
    $("#login-error").hidden = true;
    await enterAdmin();
  }).catch((error) => {
    if (adminLoginPending || state.user) return;
    if (error.status === 401) { sessionStorage.removeItem(TOKEN_KEY); return; }
    const notice = $("#login-error");
    notice.textContent = "暂时无法验证登录状态。连接恢复后会重试，也可重新加载页面。";
    notice.hidden = false;
  }).finally(() => { adminSessionCheck = null; });
  return adminSessionCheck;
}

async function login(event) {
  event.preventDefault();
  if (adminLoginPending) return;
  adminLoginPending = true;
  const error = $("#login-error");
  const submit = $("#login-form button[type=submit]");
  error.hidden = true;
  submit.disabled = true;
  submit.firstElementChild.textContent = "正在登录…";
  try {
    const result = await api("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: $("#login-identifier").value.trim(), password: $("#login-password").value, staff_only: true })
    });
    if (!["admin", "sales"].includes(result.user.role)) throw new Error("该账号没有后台访问权限");
    const restoringEditor = $("#admin-session-dialog").open;
    window.botenBrowserSession.clearLegacyTokens();
    if (result.session.token) sessionStorage.setItem(TOKEN_KEY, result.session.token);
    ++sessionGeneration;
    state.user = result.user;
    $("#login-password").value = "";
    window.botenBrowserSession.watch(result.session.expires_at, expireAdminSession);
    if (restoringEditor) {
      closeAdminSessionDialog();
      showToast("已恢复登录，请继续编辑报价。");
    } else await enterAdmin();
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
  } finally {
    adminLoginPending = false;
    submit.disabled = false;
    submit.firstElementChild.textContent = "进入后台";
  }
}

async function enterAdmin() {
  $("#login-page").hidden = true;
  $("#admin-app").hidden = false;
  $("#admin-name").textContent = state.user.display_name || "Administrator";
  $("#admin-email").textContent = state.user.email || state.user.phone || "管理员";
  $("#admin-avatar").textContent = (state.user.display_name || state.user.email || "A").charAt(0).toUpperCase();
  const isAdmin = state.user.role === "admin";
  $$('[data-admin-only]').forEach((element) => { element.hidden = !isAdmin; });
  $(".sidebar-brand-label").textContent = "工作台";
  const requestedView = window.location.hash.slice(1);
  const catalogViews = ["config-catalog", "tool-catalog", "accessory-catalog"];
  const allowed = isAdmin ? ["dashboard", "products", ...catalogViews, "shares", "inquiries", "quotes", "customer-profiles", "audit", "users"] : ["dashboard", "products", ...catalogViews, "shares", "inquiries", "quotes", "customer-profiles"];
  activeAdminView = "";
  const session = sessionGeneration;
  await switchView(allowed.includes(requestedView) ? requestedView : "dashboard", false);
  if (session !== sessionGeneration) return;
  const pendingQuote = readPendingQuoteOperation();
  if (pendingQuote && state.user) {
    const payload = pendingQuote.payload;
    await editQuote({ ...payload, id: payload.quote_id, pending_request_key: payload.idempotency_key });
    showToast("已恢复待确认的报价草稿。保存时将先核对上次结果，再保存当前修改。", "error");
  }
}

function userListPath() {
  const query = new URLSearchParams({ page: String(state.userPage), page_size: String(state.userPageSize), status: state.userStatusFilter, archived: String(state.userArchivedFilter) });
  if (state.userQuery) query.set("q", state.userQuery);
  if (state.userRoleFilter !== "all") query.set("role", state.userRoleFilter);
  return `/api/v1/admin/users?${query}`;
}

function syncUserFilterUrl() {
  const url = new URL(window.location.href);
  [["userQuery", state.userQuery], ["userRole", state.userRoleFilter], ["userStatus", state.userStatusFilter], ["userArchived", state.userArchivedFilter ? "1" : ""], ["userPage", state.userPage > 1 ? String(state.userPage) : ""]].forEach(([key, value]) => value && value !== "all" ? url.searchParams.set(key, value) : url.searchParams.delete(key));
  history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

function restoreUserFilterState() {
  const query = new URLSearchParams(window.location.search);
  state.userQuery = query.get("userQuery") || "";
  state.userRoleFilter = ["admin", "sales", "customer"].includes(query.get("userRole")) ? query.get("userRole") : "all";
  state.userStatusFilter = ["enabled", "disabled"].includes(query.get("userStatus")) ? query.get("userStatus") : "all";
  state.userArchivedFilter = query.get("userArchived") === "1";
  state.userPage = Math.max(1, Number(query.get("userPage") || 1) || 1);
  if ($("#user-search")) $("#user-search").value = state.userQuery;
  if ($("#user-status-filter")) $("#user-status-filter").value = state.userStatusFilter;
  if ($("#user-archived-filter")) $("#user-archived-filter").checked = state.userArchivedFilter;
  $$("[data-user-role]", $("#user-role-filter")).forEach((item) => { const active = item.dataset.userRole === state.userRoleFilter; item.classList.toggle("active", active); item.setAttribute("aria-pressed", String(active)); });
}

function syncBusinessFilterUrl() {
  renderBusinessFilterScope();
  const url = new URL(window.location.href);
  const values = {
    shareQuery: state.shareQuery,
    shareStatus: state.shareStatus,
    sharePage: state.sharePage > 1 ? String(state.sharePage) : "",
    inquiryQuery: state.inquiryQuery,
    inquiryStatus: state.inquiryStatus,
    inquiryPage: state.inquiryPage > 1 ? String(state.inquiryPage) : "",
    quoteQuery: state.quoteQuery,
    quoteStatus: state.quoteStatus,
    quoteSourceType: state.quoteSource?.type,
    quoteSourceId: state.quoteSource?.id,
    quoteSourceCode: state.quoteSource?.code,
    quotePage: state.quotePage > 1 ? String(state.quotePage) : "",
    ...Object.fromEntries(["quoteCreatedFrom", "quoteCreatedTo", "inquiryCreatedFrom", "inquiryCreatedTo", "inquiryScope", "shareCreatedFrom", "shareCreatedTo"].map(key => [key, state[key]])),
    inquiryQueue: state.inquiryQueue,
    quoteDue: "", // Clear retired expiry filters from bookmarked URLs.
  };
  Object.entries(values).forEach(([key, value]) => value && (key === "shareStatus" || value !== "all") ? url.searchParams.set(key, value) : url.searchParams.delete(key));
  history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

function restoreBusinessFilterState() {
  const query = new URLSearchParams(window.location.search);
  state.shareQuery = query.get("shareQuery") || "";
  state.shareStatus = ["all", "active", "expired", "closed"].includes(query.get("shareStatus")) ? query.get("shareStatus") : "active";
  state.sharePage = Math.max(1, Number(query.get("sharePage") || 1) || 1);
  state.inquiryQuery = query.get("inquiryQuery") || "";
  state.inquiryStatus = [...Object.keys(inquiryStageLabels), "business_new", "business_assigned", "business_contacted", "business_pending", "business_sent", "business_archived", "business_closed", "business_cancelled"].includes(query.get("inquiryStatus")) ? query.get("inquiryStatus") : "all";
  state.inquiryPage = Math.max(1, Number(query.get("inquiryPage") || 1) || 1);
  state.inquiryQueue = ["followup", "stale", "unassigned"].includes(query.get("inquiryQueue")) ? query.get("inquiryQueue") : "all";
  const type = query.get("quoteSourceType"), id = query.get("quoteSourceId");
  state.quoteSource = id && ["inquiry", "share"].includes(type) ? {type, id, code: query.get("quoteSourceCode")} : null;
  state.quotePage = Math.max(1, Number(query.get("quotePage") || 1) || 1);
  for (const key of ["quoteCreatedFrom", "quoteCreatedTo", "inquiryCreatedFrom", "inquiryCreatedTo", "inquiryScope", "shareCreatedFrom", "shareCreatedTo"]) state[key] = query.get(key) || "";
  renderBusinessFilterScope();
  state.quoteQuery = query.get("quoteQuery") || "";
  state.quoteStatus = ["draft", "unexported", "exported", "sent", "archived"].includes(query.get("quoteStatus")) ? query.get("quoteStatus") : "all";
  if ($("#share-query")) $("#share-query").value = state.shareQuery;
  if ($("#share-status-filter")) $("#share-status-filter").value = state.shareStatus;
  if ($("#inquiry-query")) $("#inquiry-query").value = state.inquiryQuery;
  const inquiryFilter = $("#inquiry-status-filter");
  inquiryFilter.querySelector("[data-legacy-status]")?.remove();
  if (state.inquiryStatus.startsWith("business_")) {
    const key = state.inquiryStatus.slice(9);
    const label = { pending: "待报价", sent: "已报价", archived: "报价已归档" }[key] || inquiryStatusLabel(key);
    const option = new Option(label + "（历史筛选）", state.inquiryStatus);
    option.dataset.legacyStatus = "";
    inquiryFilter.add(option);
  }
  inquiryFilter.value = state.inquiryStatus === "all" ? state.inquiryQueue : state.inquiryStatus;
  if ($("#quote-query")) $("#quote-query").value = state.quoteQuery;
  if ($("#quote-status-filter")) $("#quote-status-filter").value = state.quoteStatus;
}

function addBusinessDateRange(query, prefix) {
  if (state[prefix + "CreatedFrom"]) query.set("created_from", state[prefix + "CreatedFrom"]);
  if (state[prefix + "CreatedTo"]) query.set("created_to", state[prefix + "CreatedTo"]);
}

const businessFilterViews = { shares: "share", inquiries: "inquiry", quotes: "quote" };

function renderBusinessFilterScope() {
  for (const [view, prefix] of Object.entries(businessFilterViews)) {
    const summary = $(`#${prefix}-scope-summary`);
    if (!summary) continue;
    const from = state[prefix + "CreatedFrom"], to = state[prefix + "CreatedTo"];
    const date = from || to ? `${from || "不限"} 至 ${to || "不限"}（北京时间）` : "";
    const assignment = view === "inquiries" && state.inquiryScope === "assigned" ? "分配给我" : "";
    const queue = view === "inquiries" && state.inquiryStatus !== "all" ? ({followup: "待跟进", unassigned: "未分配", stale: "待跟进 · 3天未更新"})[state.inquiryQueue] || "" : "";
    const source = view === "quotes" && state.quoteSource;
    const sourceLabel = source ? `${source.type === "share" ? "分享" : "询价"} ${source.code || source.id} · 我的有效报价` : "";
    const signature = JSON.stringify([date, assignment, queue, sourceLabel]);
    if (summary.dataset.summary === signature) continue;
    summary.dataset.summary = signature;
    summary.innerHTML = [date && businessFilterChip(date, "清除日期范围", "date"),
      assignment && businessFilterChip(assignment, "清除分配给我范围", "assignment"),
      queue && businessFilterChip(queue, "清除待办范围", "queue"),
      sourceLabel && businessFilterChip(sourceLabel, "清除来源报价范围", "source")].filter(Boolean).join("");
    summary.hidden = !(date || assignment || queue || sourceLabel);
  }
}

function businessFilterChip(label, clearLabel, key) {
  return `<span class="business-filter-chip">${escapeHtml(label)}<button type="button" class="business-filter-clear" data-clear-business-filter="${key}" aria-label="${clearLabel}">×</button></span>`;
}

function clearBusinessFilter(view, key, summary) {
  const prefix = businessFilterViews[view];
  if (key === "date") {
    state[prefix + "CreatedFrom"] = state[prefix + "CreatedTo"] = "";
  } else if (view === "inquiries" && key === "assignment") {
    state.inquiryScope = "";
  } else if (view === "inquiries" && key === "queue") {
    state.inquiryQueue = "all";
  } else if (view === "quotes" && key === "source") {
    state.quoteSource = null;
  } else return;
  cancelListSearch(prefix);
  state[prefix + "Query"] = listSearchField(prefix).value.trim();
  state[prefix + "Page"] = 1;
  syncBusinessFilterUrl();
  (summary.querySelector("button") || $(`#${prefix}-query`))?.focus({ preventScroll: true });
  const reload = { shares: loadShares, inquiries: loadInquiries, quotes: loadQuotes };
  void reload[view]().catch(failure => showToast(failure.message, "error"));
}

function quoteListPath() {
  const query = new URLSearchParams({ status: state.quoteStatus, page: state.quotePage, page_size: state.quotePageSize });
  addBusinessDateRange(query, "quote");
  if (state.quoteSource) {
    query.set("source_type", state.quoteSource.type);
    query.set("source_document_id", state.quoteSource.id);
  }
  if (state.quoteQuery) query.set("query", state.quoteQuery);
  return `${STAFF_QUOTE_API}?${query}`;
}

async function loadUsers(page, term) {
  const response = await pagedResponse("users", "user", userListPath(), page, term);
  if (!response) return;
  state.users = response.items || [];
  state.userTotal = Number(response.total || 0);
  state.userPage = Number(response.page || 1);
  renderUsers();
  syncUserFilterUrl();
}

function shareListPath() {
  const query = new URLSearchParams({ page: String(state.sharePage), page_size: String(state.sharePageSize), status: state.shareStatus });
  addBusinessDateRange(query, "share");
  if (state.shareQuery) query.set("query", state.shareQuery);
  return `/api/v1/staff/shares?${query}`;
}

async function loadShares(page, term) {
  const response = await pagedResponse("shares", "share", shareListPath(), page, term);
  if (!response) return;
  state.shares = response.items || [];
  state.shareTotal = Number(response.total || 0);
  state.sharePage = Number(response.page || 1);
  state.shareActiveTotal = Number(response.active_total || 0);
  state.shareViewTotal = Number(response.view_total || 0);
  renderShares();
  syncBusinessFilterUrl();
}

function inquiryListPath() {
  const query = new URLSearchParams({ page: String(state.inquiryPage), page_size: String(state.inquiryPageSize), status: state.inquiryStatus, lang: state.catalogLanguage === "en" ? "en" : "zh" });
  addBusinessDateRange(query, "inquiry");
  if (state.inquiryScope) query.set("scope", state.inquiryScope);
  if (state.inquiryQuery) query.set("query", state.inquiryQuery);
  if (state.inquiryQueue && state.inquiryQueue !== "all") query.set("queue", state.inquiryQueue);
  return `${STAFF_INQUIRY_API}?${query}`;
}

async function loadInquiries(page, term) {
  const response = await pagedResponse("inquiries", "inquiry", inquiryListPath(), page, term);
  if (!response) return;
  state.inquiries = response.items || [];
  state.inquiryTotal = Number(response.total || 0);
  state.inquiryPage = Number(response.page || 1);
  renderInquiries();
  syncBusinessFilterUrl();
}

async function refreshUsersAfterMutation() {
  try { await loadUsers(); }
  catch (_) { showToast("操作已保存，但列表同步失败，请手动刷新", "error"); }
}

function userMatchesCurrentFilters(user) {
  const needle = state.userQuery.toLowerCase();
  const searchable = `${user.display_name || ""} ${user.email || ""} ${user.phone || ""}`.toLowerCase();
  return Boolean(user.archived) === state.userArchivedFilter
    && (state.userRoleFilter === "all" || user.role === state.userRoleFilter)
    && (state.userStatusFilter === "all" || (state.userStatusFilter === "enabled") === Boolean(user.enabled))
    && (!needle || searchable.includes(needle));
}

function applyUserMutation(user, { created = false } = {}) {
  const index = state.users.findIndex((item) => item.id === user.id);
  const matches = userMatchesCurrentFilters(user);
  if (matches && index >= 0) state.users[index] = user;
  else if (matches && index < 0 && state.userPage === 1) { state.users.unshift(user); if (state.users.length > state.userPageSize) state.users.pop(); }
  else if (!matches && index >= 0) state.users.splice(index, 1);
  if (created && matches) state.userTotal += 1;
  else if (!matches && index >= 0) state.userTotal = Math.max(0, state.userTotal - 1);
  renderUsers();
}

const catalogRootsByView = { "config-catalog": "catalog-optional", "tool-catalog": "catalog-tools", "accessory-catalog": "catalog-accessories" };

function adminListKey(view) {
  if (catalogRootsByView[view]) return "configCatalog";
  return view === "audit" ? "audits" : view;
}

async function loadData() {
  if (!state.user) return;
  const view = activeAdminView;
  if (view === "dashboard") return loadDashboard();
  if (view === "customer-profiles") return loadCustomerProfiles();
  if (state.user.role !== "admin" && (view === "audit" || view === "users")) return;

  const key = adminListKey(view);
  const loaders = {
    shares: ["#shares-table", 6, loadShares],
    inquiries: ["#inquiries-table", 6, loadInquiries],
    quotes: ["#quotes-table", 7, loadQuotes],
    users: ["#users-table", 5, loadUsers],
    products: ["#products-table", 4, async () => {
      const result = await currentListResponse("products", "/api/v1/admin/products");
      if (!result) return;
      state.products = result.items || [];
      renderProducts();
    }],
    configCatalog: ["#config-catalog-list", 0, async () => {
      const result = await currentListResponse("configCatalog", "/api/v1/admin/catalog-tree");
      if (!result) return;
      state.configCatalog = result.items || [];
      if (!state.catalogRootId) state.catalogRootId = new URL(location.href).searchParams.get("catalog");
      window.selectCatalogRootFromNavigation?.(catalogRootsByView[view]);
      renderConfigCatalog(state.configCatalog);
      restoreCollapsedCategories();
    }],
    audits: ["#audit-table", 5, () => loadAudits([])],
  };
  if (!loaders[key]) return;
  const [selector, columns, load] = loaders[key];
  const target = $(selector);
  const generation = viewGeneration;
  const session = sessionGeneration;
  function status(message) {
    if (target) target.innerHTML = columns
      ? `<tr><td colspan="${columns}" class="empty">${message}</td></tr>`
      : `<div class="empty">${message}</div>`;
  }
  if (key === "audits") {
    $("#audit-page-prev").disabled = $("#audit-page-next").disabled = true;
    $("#audit-page-summary").textContent = "按时间倒序，每页最多 50 条";
  }
  status("正在加载…");
  try {
    await load();
  } catch (error) {
    if (generation !== viewGeneration || session !== sessionGeneration) return;
    if (error.code === "ACCOUNT_SESSION_EXPIRED") return;
    status(`无法加载数据：${escapeHtml(error.message)} <button type="button" class="table-action">重试</button>`);
    target?.querySelector("button")?.addEventListener("click", () => void loadData());
  }
}

function closeCatalogMoreMenus(except = null, restoreFocus = false) {
  document.querySelectorAll(".catalog-more[open]").forEach((menu) => {
    if (menu !== except) {
      const focusSummary = restoreFocus && menu.contains(document.activeElement) ? menu.querySelector("summary") : null;
      menu.removeAttribute("open");
      focusSummary?.focus();
    }
  });
}

function positionCatalogMoreMenu(menu) {
  const summary = menu?.querySelector("summary");
  const panel = menu?.querySelector(":scope > div");
  if (!summary || !panel || !menu.open) return;
  const trigger = summary.getBoundingClientRect();
  const padding = 8;
  const width = Math.max(156, panel.offsetWidth);
  const height = panel.offsetHeight;
  const left = Math.max(padding, Math.min(trigger.right - width, window.innerWidth - width - padding));
  const below = trigger.bottom + 6;
  const top = below + height <= window.innerHeight - padding ? below : Math.max(padding, trigger.top - height - 6);
  Object.assign(panel.style, { position: "fixed", right: "auto", left: `${left}px`, top: `${top}px`, zIndex: "1100" });
}

function renderProducts() {
  const english = state.catalogLanguage === "en";
  const priceLabel = $("[data-view-panel=\"products\"] thead th:nth-child(3)");
  if (priceLabel) priceLabel.textContent = english ? "价格 / USD" : "价格 / 人民币";
  $("#products-table").innerHTML = state.products.map((product) => `
    <tr><td><strong translate="no">${escapeHtml(english ? (product.name_en || product.name) : product.name)}</strong></td><td>${escapeHtml(english ? (product.title_name_en || product.title_name) : product.title_name)}</td><td>${english ? "$" + formatNumber(product.price_usd) : "¥" + formatNumber(product.base_price)}</td><td><span class="badge ${product.enabled ? "good" : "off"}">${product.enabled ? "已启用" : "已下架"}</span></td><td class="align-right"><button class="table-action" data-edit-product="${product.id}">编辑</button></td></tr>
  `).join("") || '<tr><td colspan="5" class="empty">暂无产品数据</td></tr>';
}

function renderConfigCatalog(categories) {
  const target = $("#config-catalog-list"); if (!target) return;
  target.innerHTML = categories.map((category) => `<section class="config-catalog-group"><header><div class="catalog-collapse-target" data-collapse-category="${escapeHtml(category.id)}" role="button" tabindex="0" aria-expanded="true"><h3>${escapeHtml(category.name)}</h3><p>${escapeHtml(category.description || "")}</p></div><div><span>${category.options.length} 项</span><button class="text-button" data-add-option="${escapeHtml(category.id)}">添加配置</button><details class="catalog-more"><summary>更多</summary><div><button class="text-button" data-edit-category='${escapeHtml(JSON.stringify(category))}'>编辑分类</button></div></details></div></header><div class="config-catalog-table"><table><thead><tr><th>编号</th><th>名称</th><th>图片</th><th>参考价格</th><th>状态</th><th></th></tr></thead><tbody>${category.options.map((option) => `<tr><td><strong translate="no">${escapeHtml(option.code)}</strong></td><td>${escapeHtml(option.name)}<br><small>${escapeHtml(option.description || "")}</small></td><td class="config-image-cell">${renderCatalogThumbnail(option)}</td><td>¥${formatNumber(option.price)}</td><td><span class="badge ${option.enabled ? "good" : "off"}">${option.enabled ? "启用" : "停用"}</span></td><td class="align-right"><button class="table-action" data-edit-option='${escapeHtml(JSON.stringify(option))}'>编辑</button></td></tr>`).join("")}</tbody></table></div></section>`).join("") || '<div class="empty">暂无配置目录</div>';
}

async function addConfigCategory() { categoryCard(); }
async function editConfigCategory(category) { categoryCard(category); }

function addLanguageToggles() { ["#product-dialog", "#config-option-dialog"].forEach((selector) => { const dialog = $(selector); const header = $(".dialog-card > header", dialog); if (!header || $(".lang-toggle", header)) return; const box = document.createElement("div"); box.className = "catalog-language dialog-language"; box.innerHTML = '<button type="button" class="lang-toggle active" data-lang="zh" aria-pressed="true">中文</button><button type="button" class="lang-toggle" data-lang="en" aria-pressed="false">EN</button>'; box.addEventListener("click", (event) => { const button = event.target.closest(".lang-toggle"); if (!button) return; event.stopPropagation(); toggleDialogLanguage(button); }); header.appendChild(box); }); const examples={name:"例如：CR318C",name_en:"例如：CR318C",title_name:"例如：共轨喷油器试验台",title_name_en:"例如：Common Rail Test Bench",description:"例如：适用于多种喷油器测试",description_en:"例如：Designed for common rail injector testing",code:"例如：BTK-1019",price:"例如：1500"}; Object.entries(examples).forEach(([name,placeholder])=>$$(`[name="${name}"]`).forEach(el=>{if(!el.placeholder)el.placeholder=placeholder;})); }
function toggleDialogLanguage(button) { const dialog = button.closest("dialog"); const lang = button.dataset.lang; $$(".lang-toggle", dialog).forEach((item) => { const active = item === button; item.classList.toggle("active", active); item.setAttribute("aria-pressed", String(active)); }); $$('[name$="_en"]', dialog).forEach((field) => { const label = field.closest("label"); if (label) label.hidden = lang !== "en"; }); $$('[name="name"],[name="title_name"],[name="description"]', dialog).forEach((field) => { const label = field.closest("label"); if (label) label.hidden = lang === "en"; }); $$('[data-color-name-lang]', dialog).forEach((label) => { label.hidden = label.dataset.colorNameLang !== lang; }); if (dialog.id === "product-dialog") { state.catalogLanguage = lang; localStorage.setItem("boten-admin-language", lang); renderMappingEditor(); } }
function applyCatalogLanguage(lang) { state.catalogLanguage=lang; $$(".catalog-language button").forEach(b=>b.classList.toggle("active",b.dataset.catalogLang===lang)); $$("#products-table tr").forEach((row,i)=>{const p=state.products[i];if(!p)return;const cells=row.children;cells[0].querySelector("strong").textContent=lang==="en"?(p.name_en||p.name):p.name;cells[1].textContent=lang==="en"?(p.title_name_en||p.title_name):p.title_name;}); $$(".config-catalog-group").forEach((group,i)=>{const c=state.configCatalog[i];if(!c)return;group.querySelector("h3").textContent=lang==="en"?(c.name_en||c.name):c.name;const p=group.querySelector("header p");if(p)p.textContent=lang==="en"?(c.description_en||c.description||""):(c.description||"");$$('tbody tr',group).forEach((row,n)=>{const o=c.options[n];if(!o)return;const cell=row.children[1];cell.childNodes[0].textContent=lang==="en"?(o.name_en||o.name):o.name;const small=cell.querySelector("small");if(small)small.textContent=lang==="en"?(o.description_en||o.description||""):(o.description||"");});}); }
function openConfigOptionEditor(option) {
  const form = $("#config-option-form");
  form.dataset.optionVersion = String(option.version || 1);
  const zhButton = $(`.lang-toggle[data-lang="${state.catalogLanguage}"]`, $("#config-option-dialog")); if (zhButton) toggleDialogLanguage(zhButton);
  form.elements.option_id.value = option.id; form.elements.code.value = option.code || ""; form.elements.name.value = option.name || ""; form.elements.name_en.value = option.name_en || ""; form.elements.image_path.value = option.image_path || ""; form.elements.description.value = option.description || ""; form.elements.description_en.value = option.description_en || ""; form.elements.notes.value = option.notes || ""; form.elements.price.value = option.price || 0; if (form.elements.price_usd) form.elements.price_usd.value = option.price_usd || 0; form.elements.enabled.checked = option.enabled;
  $("#config-option-error").hidden = true; $("#config-option-dialog").showModal();
}

async function openProductEditor(productId) {
  try {
    const product = await api(`/api/v1/admin/products/${productId}`);
    state.editingProduct = product;
    const form = $("#product-form");
    form.elements.product_id.value = product.id;
    form.elements.name.value = product.name; form.elements.name_en.value = product.name_en || "";
    form.elements.title_name.value = product.title_name; form.elements.title_name_en.value = product.title_name_en || "";
    form.elements.description.value = product.description || ""; form.elements.description_en.value = product.description_en || "";
    form.elements.base_price.value = product.base_price;
    if (form.elements.price_usd) form.elements.price_usd.value = product.price_usd || 0;
    form.elements.sort_order.value = product.sort_order;
    form.elements.enabled.checked = product.enabled;
    const specificationEditor = $("#product-specifications-editor");
    const renderSpecifications = () => { specificationEditor.innerHTML = (state.editingProduct.specifications || []).map((s, i) => `<div class="specification-row" data-id="${escapeHtml(s.id || "")}"><input data-spec="label" aria-label="中文项目" value="${escapeHtml(s.label || "")}" placeholder="中文项目"><input data-spec="label_en" aria-label="英文项目" value="${escapeHtml(s.label_en || "")}" placeholder="英文项目"><input data-spec="value" aria-label="中文数据" value="${escapeHtml(s.value || "")}" placeholder="中文数据"><input data-spec="value_en" aria-label="英文数据" value="${escapeHtml(s.value_en || "")}" placeholder="英文数据"><button type="button" class="button button-quiet" data-move-spec="${i}" data-direction="-1" ${i ? "" : "disabled"}>↑</button><button type="button" class="button button-quiet" data-move-spec="${i}" data-direction="1" ${i === state.editingProduct.specifications.length - 1 ? "" : "disabled"}>↓</button><button type="button" class="button button-quiet" data-remove-spec="${i}">删除</button></div>`).join(""); };
    state.editingProduct.specifications = Array.isArray(product.specifications) ? product.specifications : [];
    renderSpecifications();
    $("#add-specification-button").onclick = () => { captureSpecifications(); state.editingProduct.specifications.push({ label: "", label_en: "", value: "", value_en: "" }); renderSpecifications(); };
    const captureSpecifications = () => { state.editingProduct.specifications = Array.from(specificationEditor.querySelectorAll(".specification-row")).map((row) => ({ id: row.dataset.id || null, label: row.querySelector('[data-spec="label"]').value, label_en: row.querySelector('[data-spec="label_en"]').value, value: row.querySelector('[data-spec="value"]').value, value_en: row.querySelector('[data-spec="value_en"]').value })); };
    specificationEditor.onclick = (event) => { const remove = event.target.closest("[data-remove-spec]"); const move = event.target.closest("[data-move-spec]"); if (remove) { captureSpecifications(); state.editingProduct.specifications.splice(Number(remove.dataset.removeSpec), 1); renderSpecifications(); } if (move) { captureSpecifications(); const from = Number(move.dataset.moveSpec); const to = from + Number(move.dataset.direction); const items = state.editingProduct.specifications; [items[from], items[to]] = [items[to], items[from]]; renderSpecifications(); } };
    $("#product-dialog-title").textContent = `编辑 ${product.name}`;
    renderColorEditor(product.colors);
    state.mappingEditor = {
      categories: product.categories,
      selected: new Set(product.categories.flatMap((category) => category.options.filter((option) => option.selected).map((option) => option.id))),
      notes: new Map(product.categories.flatMap((category) => category.options.map((option) => [option.id, { zh: option.description_override || "", en: option.description_override_en || "", mapped: Boolean(option.mapped), dirty: false }]))),
      motorPrices: new Map(product.categories.flatMap((category) => category.id === "motor" ? category.options.map((option) => [option.id, { base_price_cny: option.motor_base_price_cny ?? product.base_price ?? 0, base_price_usd: option.motor_base_price_usd ?? product.price_usd ?? 0 }]) : [])),
      query: "",
      filter: "all",
      collapsed: new Set(product.categories.map((category) => category.id))
    };
    window.renderMappingEditor();
    switchEditorTab("basic");
    $("#product-error").hidden = true;
    const zhButton = $(`.lang-toggle[data-lang="${state.catalogLanguage}"]`, $("#product-dialog")); if (zhButton) toggleDialogLanguage(zhButton);
    $("#product-dialog").showModal();
  } catch (failure) { showToast(failure.message); }
}

function renderColorEditor(colors) {
  $("#color-editor-list").innerHTML = colors.map((color) => colorEditorRow(color)).join("");
}

function colorEditorRow(color = { code: "", label: "", label_en: "", image_path: "", is_default: false }) {
  const code = color.code || `color-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const image = color.image_path ? `<img ${window.BenchShopImages?.attributes(catalogAssetUrl(color.image_path), 152) || `src="${escapeHtml(catalogAssetUrl(color.image_path))}"`} alt="颜色图片缩略图" width="152" height="92" />` : "<span>暂无图片</span>";
  return `<div class="color-editor-row">
    <input data-color-field="code" type="hidden" value="${escapeHtml(code)}" />
    <label class="color-name-field" data-color-name-lang="zh"><span>颜色名称</span><input data-color-field="label" value="${escapeHtml(color.label)}" placeholder="例如：绿色" /></label>
    <label class="color-name-field" data-color-name-lang="en" hidden><span>颜色名称</span><input data-color-field="label_en" value="${escapeHtml(color.label_en || color.label)}" placeholder="e.g. Green" /></label>
    <label class="color-image-field"><span>颜色图片</span><div class="color-image-control"><input data-color-field="image_path" type="hidden" value="${escapeHtml(color.image_path || "")}" /><div class="color-image-preview" data-color-image-preview>${image}</div><button class="button button-secondary" type="button" data-pick-image>上传图片</button><input type="file" accept="image/png,image/jpeg,image/webp" data-image-file hidden /></div></label>
    <label class="default-color"><input data-color-field="is_default" type="radio" name="default-color" ${color.is_default ? "checked" : ""} /><span>默认</span></label>
    <button class="icon-button" data-remove-color type="button" aria-label="删除颜色">✕</button>
  </div>`;
}

async function deleteCurrentConfigOption() {
  const optionId = $("#config-option-form").elements.option_id.value;
  if (!optionId) return;
  const button = $("#delete-config-option");
  try {
    const references = await api(`/api/v1/admin/config-catalog/options/${encodeURIComponent(optionId)}/references`);
    if (references.mapping_count) {
      const names = references.products.map((product) => product.name).join("、");
      showToast(`该配置仍被 ${references.mapping_count} 台设备使用：${names}`);
      return;
    }
    if (!await confirmAction("删除配置", `确定永久删除 ${references.code} ${references.name}？`)) return;
    await runButtonAction(button, "删除中…", async () => {
      await api(`/api/v1/admin/config-catalog/options/${encodeURIComponent(optionId)}`, { method: "DELETE" });
      $("#config-option-dialog").close();
      showToast("配置已删除");
      await loadData();
    });
  } catch (failure) { showToast(failure.message); }
}

async function deleteConfigCategory(category) {
  const references = await api(`/api/v1/admin/config-catalog/categories/${encodeURIComponent(category.id)}/references`);
  if (references.protected) {
    showToast("电机和供电属于系统基础分类，不能删除");
    return false;
  }
  if (references.option_count) {
    showToast(`分类中仍有 ${references.option_count} 项配置，请先处理配置项`);
    return false;
  }
  if (!await confirmAction("删除配置分类", `确定永久删除“${references.name}”？`)) return false;
  await api(`/api/v1/admin/config-catalog/categories/${encodeURIComponent(category.id)}`, { method: "DELETE" });
  showToast("配置分类已删除");
  return true;
}

function renderMappingEditor() {
  const editor = state.mappingEditor;
  if (!editor) return;
  $$("[data-motor-price-cny]").forEach((field) => { const id = field.dataset.motorPriceCny; const usd = $(`[data-motor-price-usd="${CSS.escape(id)}"]`); editor.motorPrices.set(id, { base_price_cny: Number(field.value || 0), base_price_usd: Number(usd?.value || 0) }); });
  const lang = $(".lang-toggle.active", $("#product-dialog"))?.dataset.lang || state.catalogLanguage || "zh";
  const query = (editor.query || "").trim().toLocaleLowerCase();
  const groups = editor.categories.map((category) => {
    const options = category.options.filter((option) => {
      const note = editor.notes.get(option.id);
      const matchesFilter = editor.filter === "selected" ? editor.selected.has(option.id) : editor.filter === "noted" ? Boolean(note?.zh || note?.en) : true;
      const haystack = [option.code, option.name, option.name_en, option.description, option.description_en, note?.zh, note?.en].join(" ").toLocaleLowerCase();
      return matchesFilter && (!query || haystack.includes(query));
    });
    if (!options.length) return "";
    const collapsed = editor.collapsed?.has(category.id);
    return `
    <section class="mapping-group ${category.id === "motor" ? "motor-mapping-group" : ""} ${collapsed ? "collapsed" : ""}">
      <header><button type="button" class="mapping-group-toggle" data-mapping-category="${escapeHtml(category.id)}" aria-expanded="${String(!collapsed)}"><h3>${escapeHtml(lang === "en" ? (category.name_en || category.name) : category.name)}</h3><span>${category.options.filter((option) => editor.selected.has(option.id)).length} / ${category.options.length} ${lang === "en" ? "enabled" : "项已启用"}</span></button></header>
      <div class="mapping-options" ${collapsed ? "hidden" : ""}>${options.map((option) => {
        const optionName = lang === "en" ? (option.name_en || option.name) : option.name;
        const description = lang === "en" ? (option.description_en || option.description) : option.description;
        const specialNote = editor.notes.get(option.id)?.[lang] || "";
        const motorPrice = category.id === "motor" ? (editor.motorPrices.get(option.id) || { base_price_cny: option.motor_base_price_cny ?? state.editingProduct?.base_price ?? 0, base_price_usd: option.motor_base_price_usd ?? state.editingProduct?.price_usd ?? 0 }) : null;
        return `<div class="mapping-option"><input type="checkbox" value="${escapeHtml(option.id)}" aria-label="${lang === "en" ? "Enable" : "启用"} ${escapeHtml(optionName)}" ${editor.selected.has(option.id) ? "checked" : ""} /><div class="mapping-option-copy"><strong>${escapeHtml(optionName)}</strong>${description ? `<small>${escapeHtml(description.replace(/<[^>]*>/g, " "))}</small>` : ""}${specialNote ? `<b class="mapping-special-note">${escapeHtml(specialNote)}</b>` : ""}${motorPrice ? `<div class="motor-price-fields"><label>人民币基础价<input type="number" min="0" step="1" data-motor-price-cny="${escapeHtml(option.id)}" value="${Number(motorPrice.base_price_cny || 0)}"></label><label>美元基础价<input type="number" min="0" step="1" data-motor-price-usd="${escapeHtml(option.id)}" value="${Number(motorPrice.base_price_usd || 0)}"></label></div>` : ""}</div><button type="button" class="text-button mapping-note-button" data-edit-mapping-note="${escapeHtml(option.id)}">标注</button></div>`;
      }).join("")}</div>
    </section>
  `; }).join("");
  $("#mapping-editor").innerHTML = groups || `<div class="mapping-empty">${lang === "en" ? "No matching configurations" : "没有符合条件的配置"}</div>`;
  $$('[data-mapping-filter]').forEach((button) => button.classList.toggle("active", button.dataset.mappingFilter === editor.filter));
  const expand = $("#mapping-expand-all");
  if (expand) expand.textContent = editor.collapsed?.size ? "展开全部" : "全部折叠";
}

function openMappingNoteEditor(optionId) {
  const editor = state.mappingEditor;
  const option = editor?.categories.flatMap((category) => category.options).find((item) => item.id === optionId);
  if (!option) return;
  const note = editor.notes.get(optionId) || { zh: "", en: "", mapped: false, dirty: false };
  const dialog = document.createElement("dialog");
  dialog.className = "mapping-note-dialog";
  dialog.dataset.dynamic = "true";
  dialog.innerHTML = `<form method="dialog" class="dialog-card"><header><div><span class="eyebrow">MODEL-SPECIFIC NOTE</span><h2>编辑标注</h2></div><div class="dialog-actions"><div class="catalog-language dialog-language"><button type="button" class="lang-toggle" data-note-lang="zh">中文</button><button type="button" class="lang-toggle" data-note-lang="en">EN</button></div><button class="icon-button" value="cancel" aria-label="关闭">×</button></div></header><p class="mapping-note-option-name"></p><label data-note-field="zh"><span>专有标注</span><textarea name="note_zh" rows="4" placeholder="没有标注可留空">${escapeHtml(note.zh)}</textarea></label><label data-note-field="en"><span>专有标注</span><textarea name="note_en" rows="4" placeholder="没有标注可留空">${escapeHtml(note.en)}</textarea></label><footer><button class="button button-quiet" value="cancel">取消</button><button class="button button-danger" value="clear">清空标注</button><button class="button button-primary" value="save">保存标注</button></footer></form>`;
  document.body.appendChild(dialog);
  const form = $("form", dialog);
  const setLang = (lang) => {
    $$('[data-note-field]', dialog).forEach((field) => { field.hidden = field.dataset.noteField !== lang; });
    $$('[data-note-lang]', dialog).forEach((button) => {
      const active = button.dataset.noteLang === lang;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    $(".mapping-note-option-name", dialog).textContent = lang === "en" ? (option.name_en || option.name) : option.name;
  };
  $$('[data-note-lang]', dialog).forEach((button) => button.addEventListener("click", (event) => { event.stopPropagation(); setLang(button.dataset.noteLang); }));
  setLang(state.catalogLanguage || "zh");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const action = event.submitter?.value;
    if (action !== "save" && action !== "clear") { dialog.close(); dialog.remove(); return; }
    editor.notes.set(optionId, { ...note, zh: action === "clear" ? "" : form.elements.note_zh.value.trim(), en: action === "clear" ? "" : form.elements.note_en.value.trim(), dirty: true });
    dialog.close(); dialog.remove();
    window.renderMappingEditor();
  });
  dialog.showModal();
}

function switchEditorTab(tab) {
  $$(".editor-tab").forEach((button) => { const active = button.dataset.editorTab === tab; button.classList.toggle("active", active); button.setAttribute("aria-selected", String(active)); button.tabIndex = active ? 0 : -1; });
  $$(".editor-panel").forEach((panel) => { const active = panel.dataset.editorPanel === tab; panel.classList.toggle("active", active); panel.hidden = !active; });
}

function collectColors() {
  return $$(".color-editor-row", $("#color-editor-list")).map((row) => ({
    code: $('[data-color-field="code"]', row).value.trim(),
    label: $('[data-color-field="label"]', row).value.trim(),
    label_en: $('[data-color-field="label_en"]', row).value.trim(),
    image_path: $('[data-color-field="image_path"]', row).value.trim() || null,
    is_default: $('[data-color-field="is_default"]', row).checked
  }));
}

function reconcileMappingEditor() {
  const editor = state.mappingEditor;
  if (!editor) return [];
  const validIds = new Set(editor.categories.flatMap((category) => category.options.map((option) => option.id)));
  const staleIds = Array.from(editor.selected).filter((optionId) => !validIds.has(optionId));
  staleIds.forEach((optionId) => editor.selected.delete(optionId));
  for (const optionId of editor.notes.keys()) {
    if (!validIds.has(optionId)) editor.notes.delete(optionId);
  }
  for (const optionId of editor.motorPrices.keys()) {
    if (!validIds.has(optionId)) editor.motorPrices.delete(optionId);
  }
  return staleIds;
}

async function saveProduct(event) {
  event.preventDefault();
  const form = event.currentTarget;
  // Buttons with formmethod="dialog" (取消/关闭) also dispatch submit.
  // They must close the dialog without sending any API mutation.
  if (event.submitter?.value === "cancel") {
    form.closest("dialog")?.close();
    return;
  }
  const productId = form.elements.product_id.value;
  const error = $("#product-error");
  const submit = $("#save-product-button");
  error.hidden = true; submit.disabled = true; submit.textContent = "正在保存…";
  try {
    const colors = collectColors();
    if (!colors.length) throw new Error("至少需要一种外观颜色");
    if (colors.some((color) => !color.code || !color.label || !color.label_en)) throw new Error("请完整填写中英文颜色名称");
    const staleOptionIds = reconcileMappingEditor();
    if (staleOptionIds.length) {
      renderMappingEditor();
      throw new Error("配置目录已更新，已移除不存在的配置项。请确认当前勾选后再次保存。");
    }
    const validOptionIds = new Set(state.mappingEditor?.categories.flatMap((category) => category.options.map((option) => option.id)) || []);
    const optionIds = Array.from(state.mappingEditor?.selected || []).filter((optionId) => validOptionIds.has(optionId));
    const optionOverrides = {};
    for (const [optionId, note] of state.mappingEditor?.notes || []) {
      if (validOptionIds.has(optionId) && (note.mapped || note.dirty || note.zh || note.en || state.mappingEditor.selected.has(optionId))) {
        optionOverrides[optionId] = { description_override: note.zh || null, description_override_en: note.en || null };
      }
    }
    const motorPrices = Object.fromEntries(Array.from(state.mappingEditor?.motorPrices || []).filter(([optionId]) => validOptionIds.has(optionId) && state.mappingEditor.selected.has(optionId)));
    $$("[data-motor-price-cny]").forEach((field) => {
      const id = field.dataset.motorPriceCny;
      if (!validOptionIds.has(id) || !state.mappingEditor?.selected.has(id)) return;
      const usd = $(`[data-motor-price-usd="${CSS.escape(id)}"]`);
      motorPrices[id] = { base_price_cny: Math.max(0, toFiniteNumber(field.value)), base_price_usd: Math.max(0, toFiniteNumber(usd?.value)) };
    });
    await api(`/api/v1/admin/products/${productId}/configuration`, {
      method: "PUT",
      body: JSON.stringify({
        version: state.editingProduct.version,
        name: form.elements.name.value.trim(), name_en: form.elements.name_en.value.trim(), title_name: form.elements.title_name.value.trim(), title_name_en: form.elements.title_name_en.value.trim(),
        description: form.elements.description.value.trim(), description_en: form.elements.description_en.value.trim(), base_price: Math.max(0, toFiniteNumber(form.elements.base_price.value)), price_usd: Math.max(0, toFiniteNumber(form.elements.price_usd?.value)),
        sort_order: Math.max(0, Math.floor(toFiniteNumber(form.elements.sort_order.value))), enabled: form.elements.enabled.checked,
        colors, option_ids: optionIds, option_overrides: optionOverrides, motor_prices: motorPrices,
        specifications: Array.from($("#product-specifications-editor").querySelectorAll(".specification-row")).map((row, i) => ({ id: row.dataset.id || null, label: row.querySelector('[data-spec="label"]').value, label_en: row.querySelector('[data-spec="label_en"]').value, value: row.querySelector('[data-spec="value"]').value, value_en: row.querySelector('[data-spec="value_en"]').value, sort_order: i }))
      })
    });
    $("#product-dialog").close(); showToast("产品配置已保存"); await loadData();
  } catch (failure) {
    error.textContent = failure.message === "Failed to fetch"
      ? "无法连接 API，请确认 8001 端口服务已启动并重新登录后台"
      : failure.message;
    error.hidden = false;
  }
  finally { submit.disabled = false; submit.textContent = "保存产品"; }
}

function renderUsers() {
  $("#users-table").innerHTML = state.users.map((user) => `
    <tr>
      <td><div class="user-cell"><div class="avatar">${escapeHtml((user.display_name || user.email || "U").charAt(0).toUpperCase())}</div><strong>${escapeHtml(user.display_name || "未命名用户")}</strong></div></td>
      <td><div class="account-contact"><span>${escapeHtml(user.email || "未填写邮箱")}</span><span>${escapeHtml(user.phone ? `${user.phone_calling_code || ""} ${user.phone}` : "未填写手机号")}</span></div></td><td><span class="badge">${roleLabel(user.role)}</span></td>
      <td><span class="badge ${user.archived ? "off" : user.enabled ? "good" : "off"}">${user.archived ? "已归档" : user.enabled ? "正常" : "已停用"}</span></td>
      <td class="align-right">${user.archived ? `<button class="table-action" data-restore-user="${user.id}">恢复</button>` : `<span class="table-actions"><button class="table-action" data-edit-user="${user.id}">编辑资料</button><details class="table-actions-menu"><summary aria-label="更多账号操作">更多</summary><div><button class="table-action" data-edit-user-role="${user.id}">修改角色</button><button class="table-action" data-reset-user-password="${user.id}">重置密码</button><button class="table-action ${user.enabled ? "danger" : ""}" data-user-status="${user.id}" data-user-version="${user.version}" data-enabled="${!user.enabled}">${user.enabled ? "停用账号" : "启用账号"}</button><button class="table-action danger" data-archive-user="${user.id}">归档账号</button></div></details></span>`}</td>
    </tr>
  `).join("") || '<tr><td colspan="5" class="empty">该筛选条件下暂无账号</td></tr>';
  const pages = Math.max(1, Math.ceil(state.userTotal / state.userPageSize));
  $("#user-page-summary").textContent = `共 ${state.userTotal} 个账号 · 第 ${state.userPage}/${pages} 页`;
  $("#user-page-prev").disabled = state.userPage <= 1;
  $("#user-page-next").disabled = state.userPage >= pages;
}

const customerProfileList = { page: 1, retryPage: null, pageSize: 20, total: 0, loading: false, loaded: false, error: "", request: 0 };
let customerProfileSearchTimer;
async function loadCustomerProfiles(page = customerProfileList.page) {
  const request = ++customerProfileList.request;
  customerProfileList.retryPage = null;
  customerProfileList.loading = true;
  customerProfileList.error = "";
  renderCustomerProfiles();
  try {
    const query = new URLSearchParams({query: state.customerProfileQuery, page, page_size: customerProfileList.pageSize});
    if (typeof customerWorkspace !== "undefined") {
      query.set("scope", customerWorkspace.scope);
      query.set("ownership", customerWorkspace.ownership);
    }
    const result = await api(`${CUSTOMER_WORKSPACE_API}?${query}`);
    if (request !== customerProfileList.request) return;
    const lastPage = Math.max(1, Math.ceil(result.total / customerProfileList.pageSize));
    if (page > lastPage) return loadCustomerProfiles(lastPage);
    state.customerProfiles = result.items;
    customerProfileList.total = result.total;
    customerProfileList.page = page;
    customerProfileList.loaded = true;
    if (activeAdminView === "customer-profiles") syncCustomerWorkspaceUrl();
  } catch (error) {
    if (request === customerProfileList.request) {
      customerProfileList.retryPage = page;
      customerProfileList.error = error.message;
    }
  } finally {
    if (request === customerProfileList.request) { customerProfileList.loading = false; renderCustomerProfiles(); }
  }
}

function renderCustomerProfiles() {
  const target = $("#customer-profiles-table");
  if (!target) return;
  target.innerHTML = state.customerProfiles.map((profile) => {
    if (typeof customerWorkspaceRow === "function") return customerWorkspaceRow(profile);
    const linked = profile.linked_user_id
      ? `<span class="badge good">已关联账号</span><small class="business-cell-meta">${escapeHtml(profile.linked_user_display_name || profile.linked_user_email || "客户账号")}</small>`
      : '<span class="badge">手动客户</span>';
    return `<tr><td><strong>${escapeHtml(profile.display_name || "未命名客户")}</strong>${state.user?.role === "admin" ? `<small class="business-cell-meta">所属：${escapeHtml(profile.owner_name || "待分配")}</small>` : ""}</td><td>${renderCustomerLines(profile.display_name, profile.email, profile.phone, true)}${profile.address ? `<small class="business-cell-meta">${escapeHtml(profile.address)}</small>` : ""}</td><td>${linked}</td><td>${escapeHtml(formatDate(profile.updated_at))}</td><td class="align-right"><span class="table-actions"><button class="table-action" data-edit-customer-profile="${escapeHtml(profile.id)}">编辑</button><details class="table-actions-menu"><summary aria-label="更多客户资料操作">更多</summary><div><button class="table-action" data-customer-profile-history="${escapeHtml(profile.id)}">修改记录</button></div></details></span></td></tr>`;
  }).join("") || `<tr><td colspan="5" class="empty">${customerProfileList.loading ? "正在加载…" : customerProfileList.error ? "客户资料未加载，请重试" : "暂无匹配客户资料"}</td></tr>`;
  const pages = Math.max(1, Math.ceil(customerProfileList.total / customerProfileList.pageSize));
  const { error, loading, loaded, page } = customerProfileList;
  target.closest("table").setAttribute("aria-busy", String(loading));
  $("#customer-profile-status").textContent = error
    ? `${loaded ? "客户列表更新失败，保留上次结果。" : "客户列表加载失败。"} ${error}`
    : loading ? "正在加载客户列表…" : "";
  $("#customer-profile-retry").hidden = !customerProfileList.error;
  $("#customer-profile-page-info").textContent = loaded ? `共 ${customerProfileList.total} 条 · 第 ${page}/${pages} 页` : "";
  $("#customer-profile-prev").disabled = loading || Boolean(error) || page <= 1;
  $("#customer-profile-next").disabled = loading || Boolean(error) || page >= pages;
}

function shareQuoteLabel(share) {
  if (Number(share.own_quote_count) > 1) return "选择我的报价";
  if (share.own_latest_quote_id) return "打开我的报价";
  return Number(share.quote_count) > 0 ? "另建我的报价" : "报价";
}

function renderShares() {
  const isAdmin = state.user?.role === "admin";
  $("#shares-table").innerHTML = state.shares.map((share) => {
    const valid = share.active && new Date(share.expires_at) > new Date();
    const canReopen = isAdmin && !share.active && new Date(share.expires_at) > new Date();
    const quoteLabel = shareQuoteLabel(share);
    const more = valid
      ? `<button class="table-action" data-export-share="${escapeHtml(share.code)}">导出 PDF</button>
        <button class="table-action" data-quote-share="${escapeHtml(share.code)}">${quoteLabel}</button>
        ${isAdmin ? `<button class="table-action danger" data-close-share="${escapeHtml(share.id)}">关闭</button>` : ""}`
      : canReopen ? `<button class="table-action" data-open-share="${escapeHtml(share.id)}">重新启用</button>` : "";
    const view = `<button class="table-action" type="button" ${valid ? "data-lookup-share" : "data-view-inactive-share"}="${escapeHtml(share.code)}">查看</button>`;
    const actions = businessRowActions("更多分享操作", view, null, more);
    const itemCountLabel = renderShareItemSummary(share);
    const statusText = !share.active ? "已关闭" : valid ? "有效" : "已过期";
    return `<tr>
      <td>
        <button class="share-code-button" translate="no" data-lookup-share="${escapeHtml(share.code)}" ${valid ? "" : "disabled"}>${escapeHtml(share.code)}</button>
        <small class="business-cell-meta">创建日期：${formatShareDate(share.created_at)}</small>
        <small class="business-cell-meta">失效日期：${formatShareDate(share.expires_at)}</small>
      </td>
      <td data-label="发送人">${renderCustomerLines(share.sender_name, share.sender_email, share.sender_phone)}</td>
      <td class="share-list-note" data-label="分享备注"><div class="business-cell-clamp">${escapeHtml(share.note?.trim() || "—")}</div></td>
      <td data-label="分享内容">${itemCountLabel}</td>
      <td data-label="状态与访问">
        <div class="business-status-stack">
          <span class="badge ${valid ? "good" : "off"}">${statusText}</span>
          ${renderQuoteSourceStatus(share)}
          <span class="badge">${formatNumber(share.view_count || 0)} 次访问</span>
        </div>
      </td>
      <td class="align-right">${actions}</td>
    </tr>`;
  }).join("") || '<tr><td colspan="6" class="empty">暂无分享记录</td></tr>';
  const pages = Math.max(1, Math.ceil(state.shareTotal / state.sharePageSize));
  if ($("#share-page-summary")) $("#share-page-summary").textContent = `共 ${state.shareTotal} 条 · 第 ${state.sharePage}/${pages} 页`;
  if ($("#share-page-prev")) $("#share-page-prev").disabled = state.sharePage <= 1;
  if ($("#share-page-next")) $("#share-page-next").disabled = state.sharePage >= pages;
}

function renderShareItemSummary(share) {
  const hasTypedCounts = ["device_count", "kit_quantity", "tool_quantity", "accessory_quantity"].some((key) => Object.prototype.hasOwnProperty.call(share, key));
  const counts = hasTypedCounts
    ? { device: Number(share.device_count || 0), kit: Number(share.kit_quantity || 0), tool: Number(share.tool_quantity || 0), accessory: Number(share.accessory_quantity || 0) }
    : { other: Number(share.item_count || 0) };
  const models = share.document_version === 2 ? String(share.product_summary || "").split(",").map(name => name.trim()).filter(Boolean) : [];
  return renderCommerceCountLines(counts, models);
}

function formatCommerceCounts(counts) {
  return [[Number(counts.device || 0), "台设备"], [Number(counts.kit || 0), "件独立套件"], [Number(counts.tool || 0), "件工具"], [Number(counts.accessory || 0), "件附件"], [Number(counts.custom || 0), "项自定义"], [Number(counts.other || 0), "个其他项目"]]
    .filter(([count]) => Number.isSafeInteger(count) && count > 0)
    .map(([count, label]) => `${formatNumber(count)}\u00a0${label}`)
    .join(" · ");
}

function renderCommerceCountLines(counts, models = []) {
  const summary = formatCommerceCounts(counts);
  return summary ? `<div class="business-content-counts">${models.length ? `<strong class="business-cell-clamp" translate="no">${escapeHtml(models[0])}${models.length > 1 ? ` 等 ${models.length} 个机型` : ""}</strong>` : ""}<span>${escapeHtml(summary)}</span></div>` : '<span class="business-cell-empty">未包含有效项目</span>';
}

function renderCustomerLines(name, email, phone, detail = false) {
  if (detail) {
    const values = [name, email, phone].map(value => String(value || "").trim()).filter(Boolean);
    if (values.length) return `<span class="business-customer-lines">${values.map(value => `<span>${escapeHtml(value)}</span>`).join("")}</span>`;
  }
  const label = [name, email, phone].map(value => String(value || "").trim()).find(Boolean);
  return label ? `<span class="customer-name">${escapeHtml(label)}</span>` : '<span class="business-cell-empty">未填写</span>';
}

function renderQuoteCustomerLines(name, phone, email) {
  const text = value => escapeHtml(String(value || "").trim() || "—");
  return `<span class="business-customer-lines"><span class="customer-name">${text(name)}</span><span>${text(phone)}</span><span>${text(email)}</span></span>`;
}

function renderQuoteListSource(quote) {
  const code = String(quote.source_code || "").trim();
  let type = quote.source_type;
  if (type !== "share" && type !== "inquiry") {
    if (quote.source_inquiry_id || /^BTI-\d{8}-\d+$/i.test(code)) type = "inquiry";
    else if (quote.source_share_id || /^\d{6}$/.test(code)) type = "share";
  }
  const linked = type === "share" || type === "inquiry";
  const labels = { share: "分享记录", inquiry: "询价记录", direct: "直接创建" };
  const label = Object.hasOwn(labels, type) ? labels[type] : "未记录";
  const reference = code && linked
    ? `<br><span translate="no">${escapeHtml(code)}</span>` : "";
  return `<small class="business-cell-meta quote-list-source">来源于：${label}${reference}</small>`;
}

function renderQuotes() {
  const target = $("#quotes-table"); if (!target) return;
  target.innerHTML = state.quotes.map((quote) => {
    const priced = quote.published_summary || quote;
    const status = quote.lifecycle_status || "draft";
    const exported = status === "draft" && quote.exported_at;
    const statusLabel = exported ? "已导出" : quoteLifecycleLabel(status);
    const updateBadge = quote.has_unsent_changes ? '<span class="badge warn" title="当前报价有未发送修改">有更新</span>' : "";
    const viewAction = `<button class="table-action" type="button" data-view-quote="${escapeHtml(quote.id)}">查看</button>`;
    const editAction = status === "archived" ? "" : `<button class="table-action" type="button" data-edit-quote="${escapeHtml(quote.id)}">编辑</button>`;
    const secondary = status === "archived" ? `<button class="table-action" data-restore-quote="${escapeHtml(quote.id)}">恢复</button>` : "";
    const destructive = status === "draft" ? `<button class="table-action danger" data-delete-quote="${escapeHtml(quote.id)}">删除</button>` : `<button class="table-action danger" data-archive-quote="${escapeHtml(quote.id)}">归档</button>`;
    const exportAction = status === "archived" ? "" : `<button class="table-action" data-export-quote="${escapeHtml(quote.id)}">导出 PDF</button>`;
    const recipientStatus = !quote.recipient_user_id ? "未绑定账号 · 仅导出"
      : quote.recipient_available === false ? "收件账号不可用"
      : quote.price_pending ? "已绑定账号 · 待定价" : "已绑定注册账号";
    const pendingDelivery = readPendingDelivery(quote.id);
    const canSend = status !== "archived" && quote.recipient_user_id && quote.recipient_available !== false && !quote.price_pending;
    const deliverAction = pendingDelivery || canSend
      ? `<button class="table-action" data-quote-deliver="${escapeHtml(quote.id)}">${pendingDelivery ? "核对上次发送" : status === "sent" ? "重新发送" : "发送给客户"}</button>` : "";
    const copyAction = quote.has_recipient_history ? `<button class="table-action" data-copy-quote="${escapeHtml(quote.id)}">复制为新报价</button>` : "";
    const more = `${secondary}${exportAction}${deliverAction}${copyAction}<button class="table-action" data-quote-history="${escapeHtml(quote.id)}">版本与发送历史</button>${status === "archived" ? "" : destructive}`;
    const actions = businessRowActions("更多报价操作", viewAction, editAction, more, "报价已归档");
    const currency = escapeHtml(priced.currency || quote.currency || "CNY");
    const amount = (priced.price_pending ?? (priced.items || []).some(item => item.price_pending && !Number(item.price)))
      ? "待报价" : formatNumber(priced.total_price, {minimumFractionDigits: 2, maximumFractionDigits: 2});
    const overview = priced.order_overview;
    const versionLabel = quote.published_summary && quote.has_unsent_changes ? '<small class="business-cell-meta">上次发送</small>' : "";
    return `<tr><td>
      <button class="business-cell-title business-record-link" type="button" data-view-quote="${escapeHtml(quote.id)}">${escapeHtml(quote.title)}</button>
      <small class="business-cell-meta">更新于：${escapeHtml(formatDateTime(quote.updated_at))}</small>
      ${renderQuoteListSource(quote)}
    </td>
    <td data-label="经办人">${escapeHtml(quote.display_name || quote.email || quote.phone || "—")}</td>
    <td data-label="客户">${renderQuoteCustomerLines(quote.customer_name, quote.customer_phone, quote.customer_email)}<small class="business-cell-meta">${recipientStatus}</small></td>
    <td data-label="订单概览">${renderCommerceCountLines(overview?.counts || {}, overview?.models)}${versionLabel}</td>
    <td data-label="币种与金额" class="business-number-cell align-right">${currency} ${amount}${versionLabel}</td>
    <td data-label="状态"><div class="business-status-stack"><span class="badge ${status === "archived" ? "off" : status === "sent" ? "good" : ""}">${escapeHtml(statusLabel)}</span>${updateBadge}</div></td>
    <td class="align-right">${actions}</td></tr>`;
  }).join("") || '<tr><td colspan="7" class="empty">暂无报价单</td></tr>';
  const pages = Math.max(1, Math.ceil(state.quoteTotal / state.quotePageSize));
  $("#quote-page-summary").textContent = `共 ${state.quoteTotal} 条 · 第 ${state.quotePage}/${pages} 页`;
  $("#quote-page-prev").disabled = state.quotePage <= 1;
  $("#quote-page-next").disabled = state.quotePage >= pages;
}

function setQuotePage(result) {
  state.quotes = result?.items || [];
  state.quoteTotal = Number(result?.total ?? state.quotes.length);
  state.quotePage = Number(result?.page || 1);
}

async function loadQuotes(page, term) {
  const result = await pagedResponse("quotes", "quote", quoteListPath(), page, term);
  if (!result) return;
  setQuotePage(result);
  renderQuotes();
  syncBusinessFilterUrl();
}

function quoteDetailAmount(currency, amount, pending = false) {
  return pending ? "待报价" : `${escapeHtml(currency || "CNY")} ${formatNumber(amount, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
}

function positiveDetailInteger(value) {
  if (typeof value !== "number" && typeof value !== "string") return 0;
  if (typeof value === "string" && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return 0;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

function detailQuantity(item) {
  const value = item.quantity === undefined ? item.snapshot?.quantity : item.quantity;
  return value === undefined ? 1 : positiveDetailInteger(value);
}

function detailCategories(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const item = entry.snapshot || entry;
    const label = item.category_name || item.category_name_en || "未分类配置";
    const key = item.category_id || label;
    if (!groups.has(key)) groups.set(key, { label, items: [] });
    groups.get(key).items.push(entry);
  }
  return [...groups.values()];
}

function quoteDetailSections(quote, totalLabel = "总计", compareWith = null) {
  const rawItems = quote.items || [];
  const ordered = canonicalCommerceItems(rawItems.filter(item => item && typeof item === "object" && !Array.isArray(item)));
  const currency = quote.currency || "CNY";
  const kits = new Map();
  const other = { tool: [], accessory: [], custom: [], legacy: [], unresolved: [] };
  const numberedLabel = /^(?:设备|Device)\s*(\d+)\s*[·,，:：-]?\s*/i;
  const sequence = item => positiveDetailInteger(item.device_sequence) || positiveDetailInteger(String(item.device_label || "").trim().match(numberedLabel)?.[1]);
  const modelName = label => String(label || "").trim().replace(numberedLabel, "").trim();
  const devices = ordered.filter(item => item.kind === "product").map((item, index) => ({
    item, options: [], number: sequence(item) || index + 1,
    model: modelName(item.device_label || item.code || item.model || item.device || item.name),
  }));
  const parentOf = item => {
    const key = String(item.parent_device_key || item.device_key || "").trim();
    const number = sequence(item);
    const model = String(item.device_label || item.device || item.model || "").trim().toLowerCase();
    const matches = devices.filter(device => {
      if (key) return String(device.item.device_key || "").trim() === key;
      if (number > 0) return device.number === number;
      return model && ["device_label", "code", "model", "device", "name"].some(field => modelName(device.item[field]).toLowerCase() === model);
    });
    return matches.length === 1 ? matches[0] : null;
  };
  const visible = [];
  for (const item of ordered) {
    if (!detailQuantity(item)) continue;
    const type = commerceItemType(item);
    if (type === "standalone_kit") {
      const key = item.device_key || item.device_label || item.device || "";
      if (!kits.has(key)) kits.set(key, []);
      kits.get(key).push(item);
    } else if (other[type]) {
      other[type].push(item);
    } else if (["option", "surcharge"].includes(item.kind ?? "option")) {
      const parent = parentOf(item);
      if (parent && !detailQuantity(parent.item)) continue;
      if (parent) parent.options.push(item);
      else other.unresolved.push(item);
    } else if (item.kind !== "product") other.legacy.push(item);
    visible.push(item);
  }
  const price = item => Math.max(0, toFiniteNumber(item.price === undefined ? item.quoted_price : item.price));
  const centsFormat = new Intl.NumberFormat("en-US", { useGrouping:false, maximumFractionDigits:2, minimumFractionDigits:2 });
  const subtotalCents = item => Number(centsFormat.format(detailQuantity(item) * price(item)).replace(".", ""));
  const row = item => {
    const quantity = detailQuantity(item);
    const unit = item.kind === "product" ? "台" : "件";
    const name = item.kind === "product" ? "设备基础价格" : item.name;
    const pending = item.price_pending && !price(item);
    const gifted = item.auto_price_role === "free" && !price(item);
    return `<div role="row" class="quote-detail-price-row">
      <span role="cell">${catalogIdentityHtml(item.kind === "product" ? "" : item.code, name)}
        ${item.availability && item.availability !== "active" ? '<small class="inquiry-availability">历史快照</small>' : ""}</span>
      <span role="cell" data-label="数量">${formatNumber(quantity)} ${unit}</span>
      <span role="cell" data-label="单价">${gifted ? "赠送" : quoteDetailAmount(currency, price(item), pending)}</span>
      <strong role="cell" data-label="小计">${quoteDetailAmount(currency, subtotalCents(item) / 100, pending)}</strong>
    </div>`;
  };
  const table = (groups, label) => `<div class="quote-detail-price-table" role="table" aria-label="${escapeHtml(label)}">
    <div class="quote-detail-price-row quote-detail-price-head" role="row"><span role="columnheader">编号与名称</span><span role="columnheader">数量</span><span role="columnheader">单价</span><span role="columnheader">小计</span></div>
    ${groups.map(group => `<div role="rowgroup">
      ${group.label ? `<div class="quote-detail-category" role="row"><div role="rowheader" aria-colspan="4"><h4>${escapeHtml(group.label)}</h4></div></div>` : ""}
      ${group.items.map(row).join("")}</div>`).join("")}</div>`;
  const deviceCard = (label, groups, parameters = "") => `<section class="share-detail-group share-device-card quote-device-card">
    <header><h3 data-quote-detail-group>${escapeHtml(label)}</h3></header>${parameters}
    ${table(groups, label)}</section>`;
  const deviceSections = devices.filter(device => detailQuantity(device.item)).sort((a,b) => a.number - b.number).map(({item, options, number, model}) => {
    // Old quotes can have a captured category sequence without numeric category ranks.
    const categories = detailCategories(options.filter(line => !isBaseQuoteLine(line)));
    const categoryRank = group => detailCatalogRank(group.items[0], "category_sort_order");
    categories.sort((a, b) => categoryRank(a) - categoryRank(b));
    for (const group of categories) group.items.sort(compareDetailCatalogItems);
    const parameters = (Array.isArray(item.device_specifications) ? item.device_specifications : []).filter(entry => entry?.value)
      .map(entry => `<dt>${escapeHtml(entry.label || entry.key || "配置")}</dt><dd>${escapeHtml(entry.value)}</dd>`).join("");
    return deviceCard(`设备 ${number}${model ? ` · ${model}` : ""}`, [
      { label: "设备基础配置", items: [item, ...options.filter(isBaseQuoteLine)] },
      ...categories,
    ], parameters ? `<dl class="business-quote-fields">${parameters}</dl>` : "");
  }).join("");
  const kitSections = [...kits.values()].map(items => {
    const model = items[0].device_label || items[0].device;
    return deviceCard(model ? `适用于 ${model} 的测试套件` : "独立测试套件", detailCategories(items));
  }).join("");
  const catalogSections = [["tool", "维修工具"], ["accessory", "设备附件"], ["custom", "自定义项目"], ["legacy", "其他历史项目"], ["unresolved", "归属待确认的历史项目"]]
    .map(([key, label]) => other[key].length ? `<section class="share-detail-group business-detail-section"><header><h3 data-quote-detail-group>${label}</h3></header>${table([{ items: other[key] }], label)}</section>` : "").join("");
  const sections = deviceSections + kitSections + catalogSections || '<p class="empty">暂无报价项目</p>';
  const total = rawItems.length
    ? visible.reduce((cents, line) => cents + subtotalCents(line), 0) / 100
    : quote.total_price;
  const pending = rawItems.length ? visible.some(item => item.price_pending && !price(item)) : quote.price_pending;
  const amount = quoteDetailAmount(currency, total, pending);
  const comparison = compareWith ? `<dl class="quote-version-amounts"><div><dt>当前工作稿</dt><dd>${amount}</dd></div>
    <div><dt>上次发送</dt><dd>${quoteDetailAmount(compareWith.currency, compareWith.total_price, compareWith.price_pending)}</dd></div></dl>` : "";
  return comparison + sections + `<div class="business-quote-total"><strong>${escapeHtml(totalLabel)}</strong><strong>${amount}</strong></div>`;
}

function isBaseQuoteLine(item) {
  if (["tool", "accessory", "standalone_kit", "custom"].includes(item.kind)) return false;
  return item.kind === "product" || item.kind === "surcharge" || item.locked === true ||
    ["base_device", "base_power"].includes(item.configuration_role) || String(item.source_id || "").startsWith("base-");
}

async function viewQuoteDetails(quoteId) {
  return openBusinessDetail("quote", "报价详情", async ({body, footer, title, frame}) => {
    const quote = await api(`/api/v1/quotes/${encodeURIComponent(quoteId)}`);
    const published = quote.published_summary;
    title.textContent = quote.title || "报价详情";
    body.innerHTML = `<section class="share-detail-group quote-detail-customer">
      <dl class="business-quote-fields"><dt>客户</dt><dd>${renderQuoteCustomerLines(quote.customer_name, quote.customer_phone, quote.customer_email)}</dd>
      <dt>来源</dt><dd${quote.source_code ? ' class="detail-record-code" translate="no"' : ""}>${escapeHtml(quote.source_code || "直接创建")}</dd>
      </dl></section>
      ${quoteDetailSections(quote, published && quote.has_unsent_changes ? "当前工作稿总计" : "总计", quote.has_unsent_changes ? published : null)}`;
    const editable = quote.lifecycle_status !== "archived";
    const publishedView = published?.revision_id ? '<button class="table-action" type="button" data-business-published>查看最近发送版本</button>' : "";
    footer.innerHTML = `${businessActionMenu("更多报价详情操作", publishedView + '<button class="table-action" type="button" data-business-history>版本与发送历史</button>')}
      ${editable ? '<button class="button button-secondary" type="button" data-business-export>导出当前 PDF</button><button class="button button-primary" type="button" data-business-edit>编辑</button>' : ""}`;
    $("[data-business-published]", frame)?.addEventListener("click", () => openBusinessDetail("published-quote", "已发送报价", async ({body, title, footer}) => {
      const revisionId = published.revision_id;
      const result = await api(`/api/v1/staff/quotes/${encodeURIComponent(quoteId)}/history/${encodeURIComponent(revisionId)}`);
      const snapshot = result.quote;
      title.textContent = snapshot.title || "已发送报价";
      body.innerHTML = `<p class="business-detail-note"><strong>已发送版本</strong> · <span class="detail-record-code" translate="no">${escapeHtml(snapshot.quote_number || "—")}</span></p>
        ${quoteDetailSections(snapshot)}`;
      if (editable) {
        footer.innerHTML = '<button class="button button-secondary" type="button" data-export-published>导出此版本 PDF</button>';
        $("[data-export-published]", footer).addEventListener("click", event => void exportQuote({...snapshot, id:quoteId}, revisionId, event.currentTarget));
      }
    }));
    $("[data-business-history]", frame).addEventListener("click", () => void viewQuoteHistory(quoteId));
    $("[data-business-export]", frame)?.addEventListener("click", event => void exportQuote(quote, "", event.currentTarget));
    $("[data-business-edit]", frame)?.addEventListener("click", () => { frame.close(); void editQuote(quote); });
  });
}

function quoteLifecycleLabel(status) {
  return { draft: "草稿", sent: "已发送", archived: "已归档" }[status] || status || "草稿";
}

function pendingQuoteStorageKey(userId = state.user?.id) { return `boten_quote_pending:${userId}`; }
function readPendingQuoteOperation() {
  if (!state.user?.id) return null;
  try { const op = JSON.parse(sessionStorage.getItem(pendingQuoteStorageKey()) || "null"); return op?.payload?.idempotency_key ? op : null; }
  catch (_) { return null; }
}
// Availability is refreshed from the catalog. Never mutate the stored replay body.
function editableQuoteItems(items) {
  return items.map(({ availability, ...item }) => item);
}
function quotePayloadContent(payload) {
  const { quote_id, version, idempotency_key, ...content } = payload;
  return JSON.stringify({ ...content, items: editableQuoteItems(content.items) });
}
async function saveQuoteWithRecovery(payload, onRecovered = () => {}, onPending = () => {}) {
  const userId = state.user?.id;
  const session = sessionGeneration;
  if (!userId) throw new Error("请重新登录后恢复报价。");
  const storageKey = pendingQuoteStorageKey(userId);
  let pending = readPendingQuoteOperation();
  if (pending) {
    const old = pending.payload;
    if ((old.quote_id || null) !== (payload.quote_id || null)
      || (old.source_share_id || null) !== (payload.source_share_id || null)
      || (old.source_inquiry_id || null) !== (payload.source_inquiry_id || null)) {
      throw new Error("另有保存结果待确认的报价，请先恢复该报价再保存其他报价。");
    }
    let committed;
    try {
      const receipt = await api(`/api/v1/quotes/requests/${encodeURIComponent(old.idempotency_key)}`);
      if (receipt.status !== "completed" || !receipt.quote?.id) throw new Error("报价保存结果尚未确认，请稍后重试。");
      committed = receipt.quote;
    } catch (error) {
      if (error.status !== 404) throw error;
      // Absence may race the original commit. Only replay its exact immutable payload/key.
      try {
        committed = await api("/api/v1/quotes", { method: "POST", body: JSON.stringify(old) });
      } catch (replayError) {
        // A definite rejection resolves this operation as not committed. Keep
        // the editor draft, but do not replay its obsolete version forever.
        if (replayError.status >= 400 && replayError.status < 500 && ![408, 429].includes(replayError.status)) sessionStorage.removeItem(storageKey);
        throw replayError;
      }
    }
    if (state.user?.id !== userId || session !== sessionGeneration) throw new Error("登录状态已变化，请重新打开报价恢复结果。");
    if (!committed?.id || (!committed.version && committed.document_version !== 1)) throw new Error("报价保存结果不完整，请稍后重试确认。");
    onRecovered(committed);
    sessionStorage.removeItem(storageKey);
    if (quotePayloadContent(old) === quotePayloadContent(payload)) return committed;
    payload = { ...payload, quote_id: committed.id, version: committed.version };
  }
  const immutable = JSON.parse(JSON.stringify({ ...payload, idempotency_key: crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}` }));
  sessionStorage.setItem(storageKey, JSON.stringify({ payload: immutable }));
  onPending(immutable.idempotency_key);
  try {
    const committed = await api("/api/v1/quotes", { method: "POST", body: JSON.stringify(immutable) });
    if (state.user?.id !== userId || session !== sessionGeneration) throw new Error("登录状态已变化，请重新打开报价恢复结果。");
    if (!committed?.id || (!committed.version && committed.document_version !== 1)) throw new Error("报价保存结果不完整，请稍后重试确认。");
    sessionStorage.removeItem(storageKey);
    return committed;
  } catch (error) {
    if (error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) sessionStorage.removeItem(storageKey);
    throw error;
  }
}

function quoteEditorIsDirty(dialog) {
  const form = $("form", dialog);
  return Boolean(form?.dataset.initialSnapshot && form.dataset.initialSnapshot !== quoteEditorSnapshot(form));
}

function quoteEditorSnapshot(form) {
  const fields = Object.fromEntries(new FormData(form));
  // Catalog availability refreshes asynchronously, and add controls do not save until a row is added.
  for (const name of ["quote_add_kind", "quote_add_device", "quote_add_source"]) delete fields[name];
  fields.quote_items_state = editableQuoteItems(JSON.parse(fields.quote_items_state || "[]"));
  return JSON.stringify(fields);
}
async function confirmQuoteDiscard(dialog) {
  if (dialog.dataset.savePending === "true") return false;
  if (!quoteEditorIsDirty(dialog) && !readPendingQuoteOperation()) return true;
  return confirmAction("放弃未保存修改", readPendingQuoteOperation()
    ? "上次保存结果仍待确认。关闭后会保留待确认请求，重新登录或刷新时可恢复原提交内容；当前新修改尚未保存，确定关闭吗？"
    : "当前报价尚未保存，确定关闭吗？", "放弃修改");
}

function nameAdminDialogs(root = document) {
  const dialogs = root.matches?.("dialog") ? [root] : [...$$("dialog", root), ...(root.closest?.("dialog") ? [root.closest("dialog")] : [])];
  dialogs.forEach(dialog => {
    if (dialog.hasAttribute("aria-label") || dialog.hasAttribute("aria-labelledby")) return;
    const heading = $("h2, h1, h3", dialog);
    if (heading) { if (!heading.id) heading.id = `dialog-title-${crypto.randomUUID?.() || Math.random().toString(16).slice(2)}`; dialog.setAttribute("aria-labelledby", heading.id); }
  });
}

function inquiryStatusLabel(status) {
  return { new: "新询价", assigned: "已分配", contacted: "已联系", quoted: "已转报价", closed: "已完成", cancelled: "客户已取消" }[status] || status || "—";
}

const inquiryStageLabels = { waiting: "待接单", working: "跟进中", delivered: "已报价", ended: "已结束" };

function renderInquiryBusinessStatus(item) {
  const label = inquiryStageLabels[item.stage] || inquiryStatusLabel(item.status);
  const style = item.stage === "delivered" ? "good" : item.stage === "ended" ? "off" : "warn";
  return `<div class="business-status-stack inquiry-business-status"><span class="badge ${style}">${escapeHtml(label)}</span>
    ${item.assignee_name ? `<small>${escapeHtml(item.assignee_name)}</small>` : ""}</div>`;
}

function renderQuoteSourceStatus(item) {
  if (Number(item.sent_quote_count)) return '<span class="badge good">已发送报价</span>';
  if (Number(item.draft_quote_count) || Number(item.quote_count)) return '<span class="badge">已有草稿</span>';
  return item.historical_quote_count ? '<span class="badge off">历史报价已归档</span>' : '<span class="badge">未报价</span>';
}

function renderInquirySummary(item) {
  const parts = item.item_summary || [];
  const counts = { device: 0, kit: 0, tool: 0, accessory: 0, other: parts.length ? 0 : Number(item.item_count || 0) };
  parts.forEach((part) => {
    const count = Number(part.item_count);
    const amount = Number(part.item_type === "device_config" ? part.item_count : (part.quantity ?? part.item_count));
    if (!Number.isSafeInteger(amount) || amount <= 0) return;
    if (part.item_type === "device_config") counts.device += amount;
    else if (part.item_type === "standalone_kit") counts.kit += amount;
    else if (part.item_type === "tool") counts.tool += amount;
    else if (part.item_type === "accessory") counts.accessory += amount;
    else if (Number.isSafeInteger(count) && count > 0) counts.other += count;
  });
  return renderCommerceCountLines(counts, item.product_models || []);
}

function commerceItemType(item) {
  const explicit = item.item_type || item.itemType;
  if (["device_config", "standalone_kit", "tool", "accessory"].includes(explicit)) return explicit;
  if (item.kind === "custom") return "custom";
  if (item.kind === "standalone_kit") return "standalone_kit";
  if (item.kind === "tool") return "tool";
  if (item.kind === "accessory") return "accessory";
  return "device_config";
}

function normalizeCatalogCode(value) {
  const raw = String(value || "").trim().toUpperCase();
  const code = raw.replace(/\s+/g, "");
  const match = code.match(/^(BTE|BTK|BTC|BT)-?([A-Z0-9]+)$/);
  return match ? `${match[1]}-${match[2]}` : raw;
}

function catalogDisplayName(name, code) {
  let text = String(name || "").trim();
  const canonical = normalizeCatalogCode(code);
  const aliases = [String(code || "").trim(), canonical, canonical.replace(/-/g, "")].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const alias of aliases) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const updated = text.replace(new RegExp(`^${escaped}(?=$|[\\s·:：/\\\\|_—–-])(?:[\\s·:：/\\\\|_—–-]+)?`, "i"), "").trim();
    if (updated !== text) { text = updated; break; }
  }
  return text;
}

function catalogIdentityHtml(code, name, fallback = "未命名项目") {
  const normalizedCode = normalizeCatalogCode(code);
  const cleanName = catalogDisplayName(name, normalizedCode);
  return `<span class="catalog-item-identity">${normalizedCode ? `<small>${escapeHtml(normalizedCode)}</small>` : ""}<strong>${escapeHtml(cleanName || fallback)}</strong></span>`;
}

function detailCatalogRank(item, key) {
  // Envelope sort_order is the document position, not the captured catalog rank.
  const source = item.snapshot || item;
  const value = [source[key], source["catalog_" + key], item["catalog_" + key]]
    .find(v => v !== undefined && v !== null && v !== "");
  if (typeof value === "string" && !/^[+-]?[0-9]+(?:\.0+)?$/.test(value.trim())) return 2147483647;
  const rank = typeof value === "string" ? Number(value) : value;
  return Number.isInteger(rank) && rank >= -2147483648 && rank <= 2147483647 ? rank : 2147483647;
}

function compareDetailCatalogItems(left, right) {
  const byText = window.compareCatalogSortText;
  return detailCatalogRank(left, "category_sort_order") - detailCatalogRank(right, "category_sort_order")
    || detailCatalogRank(left, "sort_order") - detailCatalogRank(right, "sort_order")
    || byText(left.code || left.snapshot?.code, right.code || right.snapshot?.code)
    || byText(left.sort_name || left.snapshot?.sort_name || left.name || left.snapshot?.name, right.sort_name || right.snapshot?.sort_name || right.name || right.snapshot?.name);
}

function canonicalCommerceItems(items = []) {
  const typeOrder = { device_config: 0, standalone_kit: 1, tool: 2, accessory: 3, custom: 4 };
  return items.map((item, index) => ({ item, index })).sort((left, right) => {
    const leftType = commerceItemType(left.item); const rightType = commerceItemType(right.item);
    if (typeOrder[leftType] !== typeOrder[rightType]) return typeOrder[leftType] - typeOrder[rightType];
    if (leftType === "device_config" || leftType === "custom") return left.index - right.index;
    if (leftType === 'standalone_kit') {
      const model = item => String(item.device_key || item.snapshot?.product_id || item.device_label || item.device || '');
      const difference = model(left.item).localeCompare(model(right.item));
      if (difference) return difference;
    }
    return compareDetailCatalogItems(left.item, right.item) || left.index - right.index;
  }).map(({ item }) => item);
}

function aggregateCommerceItems(items = []) {
  const ordered = canonicalCommerceItems(items.filter(item => detailQuantity(item)));
  const groups = { devices: [], kits: [], tools: [], accessories: [] };
  ordered.forEach((item) => {
    const type = commerceItemType(item);
    if (type === "standalone_kit") groups.kits.push(item);
    else if (type === "tool") groups.tools.push(item);
    else if (type === "accessory") groups.accessories.push(item);
    else groups.devices.push(item);
  });
  return groups;
}

function renderStandaloneKitSections(entries) {
  const groups = new Map();
  entries.forEach(entry => {
    const snapshot = entry.snapshot || {};
    const key = snapshot.product_id || snapshot.product_model || "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  });
  return [...groups.values()].map(items => {
    const snapshot = items[0].snapshot || {};
    const model = snapshot.product_model || snapshot.product_id;
    const label = model ? `适用于 ${model} 的测试套件` : "独立测试套件";
    const categories = detailCategories(items).map(group => {
      const rows = group.items.map(entry => `<li>${catalogIdentityHtml(entry.snapshot?.code, entry.snapshot?.name || entry.display_name)}${entry.availability && entry.availability !== 'active' ? `<em>${escapeHtml(inquiryAvailabilityLabel(entry.availability))}</em>` : ''}<span class="share-item-quantity"><b>数量：</b>${formatNumber(detailQuantity(entry))}</span></li>`).join('');
      return `<section><header><h4>${escapeHtml(group.label)}</h4></header><ul>${rows}</ul></section>`;
    }).join("");
    const quantity = items.reduce((sum, entry) => sum + detailQuantity(entry), 0);
    return `<article class="share-device-block share-catalog-block"><section class="share-detail-group"><header><h3>${escapeHtml(label)}</h3><small>${items.length} 种 · ${formatNumber(quantity)} 件</small></header>${categories}</section></article>`;
  }).join('');
}

function renderDetailCatalogSections(groups, showAvailability = false) {
  return [[groups.tools, "维修工具"], [groups.accessories, "设备附件"]].map(([entries, label]) => {
    if (!entries.length) return "";
    const total = entries.reduce((sum, item) => sum + detailQuantity(item), 0);
    const rows = entries.map(entry => {
      const snapshot = entry.snapshot || {};
      const availability = entry.availability || "snapshot_only";
      const note = showAvailability && availability !== "active" ? `<em class="inquiry-availability">${escapeHtml(inquiryAvailabilityLabel(availability))}</em>` : "";
      return `<li>${catalogIdentityHtml(snapshot.code, snapshot.name || entry.display_name)}${note}<span class="share-item-quantity"><b>数量：</b>${formatNumber(detailQuantity(entry))}</span></li>`;
    }).join("");
    return `<article class="share-device-block share-catalog-block"><section class="share-detail-group"><header><h3>${label}</h3><small>${entries.length} 种 · ${formatNumber(total)} 件</small></header><ul>${rows}</ul></section></article>`;
  }).join("");
}

function inquirySourceSummary(item) {
  return item.source_type === "cart" ? "购物车" : item.source_type === "current_device" ? "设备页" : "--";
}

function inquiryContact(item) {
  return {
    name: item.customer_name_snapshot?.trim() || "",
    country: item.customer_country_name || item.customer_country_snapshot || "",
    phone: item.customer_phone_snapshot?.trim() || "",
    email: item.customer_email_snapshot?.trim() || "",
  };
}

function inquiryAvailabilityLabel(status) {
  return { active: "当前可用", inactive: "已停用，保留历史", missing: "目录已删除，保留历史", snapshot_only: "选配规则已变化，使用历史快照" }[status] || "使用历史快照";
}

function inquiryTimeline(item) {
  const first = item.first_quoted_at || item.quoted_at;
  const latest = item.latest_quoted_at;
  const repeated = first && latest && formatDateTime(first) !== formatDateTime(latest);
  const events = [["提交", item.created_at], ["接单", item.assigned_at], ["联系", item.contacted_at],
    [repeated ? "首次转报价" : "转报价", first || latest], ["最近转报价", repeated && latest]].filter(([, time]) => time);
  if (["closed", "cancelled"].includes(item.status)) {
    events.push([item.status === "cancelled" ? "客户已取消" : "业务员已完成", item.closed_at]);
  }
  return events.map(([label, time]) => `<li><span>${label}</span>${time ? `<time>${escapeHtml(formatDateTime(time))}</time>` : ""}</li>`).join("");
}

function takeInquiryAction(item, className) {
  if (item.status !== "new" || item.assigned_to || item.customer_owner_id && item.customer_owner_id !== state.user.id) return "";
  return `<button class="${className}" type="button" data-take-inquiry="${escapeHtml(item.id)}" data-inquiry-version="${escapeHtml(item.version)}">接单</button>`;
}

function inquiryQuoteAction(item, className) {
  if (item.stage === "ended" || ["closed", "cancelled"].includes(item.status)) return "";
  const own = item.own_latest_quote_id || item.quote_links?.find(quote => quote.own && quote.lifecycle_status !== "archived")?.id;
  if (own) {
    const count = Number(item.own_quote_count);
    const label = count > 1 ? `查看我的报价（${count}）` : "打开我的报价";
    return `<button class="${className}" type="button" data-open-inquiry-quote="${escapeHtml(own)}" data-inquiry-id="${escapeHtml(item.id)}">${label}</button>`;
  }
  if (item.stage === "delivered" || item.customer_owner_id && item.customer_owner_id !== state.user.id && state.user.role !== "admin") return "";
  return `<button class="${className}" type="button" data-quote-inquiry="${escapeHtml(item.id)}" data-inquiry-version="${escapeHtml(item.version)}" data-quote-count="${Number(item.quote_count) || 0}">转报价</button>`;
}

function renderInquiries() {
  const target = $("#inquiries-table");
  if (!target) return;
  target.innerHTML = state.inquiries.map((item) => {
    const id = escapeHtml(item.id);
    const contact = inquiryContact(item);
    const contactSummary = [contact.country, contact.phone].filter(Boolean).join(" · ");
    const note = item.message?.trim();
    const actions = businessRowActions("更多询价操作",
      `<button class="table-action" type="button" data-view-inquiry="${id}">查看</button>`,
      null,
      `${takeInquiryAction(item, "table-action")}${inquiryQuoteAction(item, "table-action")}
      <button class="table-action" data-export-inquiry="${id}" data-inquiry-number="${escapeHtml(item.inquiry_number)}">导出 PDF</button>`);
    return `<tr>
      <td>
        <button class="business-record-link" type="button" data-view-inquiry="${escapeHtml(item.id)}" translate="no">${escapeHtml(item.inquiry_number)}</button>
        <small class="business-cell-meta inquiry-list-submitted">${escapeHtml(inquirySourceSummary(item))} · ${escapeHtml(formatDateTime(item.created_at, {seconds:false}))}</small>
      </td>
      <td class="inquiry-list-contact" data-label="询价联系人">
        <div class="business-customer-lines">
          <span class="customer-name">${escapeHtml(contact.name || "未填写")}</span>
          ${contactSummary ? `<span>${escapeHtml(contactSummary)}</span>` : ""}
          ${contact.email ? `<span>${escapeHtml(contact.email)}</span>` : ""}
        </div>
      </td>
      <td class="inquiry-note-cell" data-label="询价备注">${note ? `<div class="inquiry-list-note business-cell-clamp">${escapeHtml(note)}</div>` : ""}</td>
      <td data-label="询价内容">${renderInquirySummary(item)}</td>
      <td data-label="业务进度">${renderInquiryBusinessStatus(item)}</td>
      <td class="align-right">${actions}</td>
    </tr>`;
  }).join("") || '<tr><td colspan="6" class="empty">暂无询价记录</td></tr>';
  const pages = Math.max(1, Math.ceil(state.inquiryTotal / state.inquiryPageSize));
  if ($("#inquiry-page-summary")) $("#inquiry-page-summary").textContent = `共 ${state.inquiryTotal} 条 · 第 ${state.inquiryPage}/${pages} 页`;
  if ($("#inquiry-page-prev")) $("#inquiry-page-prev").disabled = state.inquiryPage <= 1;
  if ($("#inquiry-page-next")) $("#inquiry-page-next").disabled = state.inquiryPage >= pages;
}

async function refreshInquiry(frame) {
  const focused = frame?.isConnected && frame.contains(document.activeElement);
  await Promise.all([frame?.isConnected && frame.reload(), activeAdminView === "inquiries" && loadData()]);
  if (focused && frame.isConnected && document.activeElement === document.body) {
    ($("footer .button-primary", frame) || $("[data-detail-close]", frame)).focus({preventScroll:true});
  }
}

async function takeInquiry(button) {
  const frame = button.closest("[data-detail-kind=inquiry]");
  try {
    await runButtonAction(button, "接单中…", async () => {
      await api(`/api/v1/staff/inquiries/${encodeURIComponent(button.dataset.takeInquiry)}`, { method: "PATCH", body: JSON.stringify({ version: Number(button.dataset.inquiryVersion), status: "assigned", assigned_to: state.user.id }) });
      await refreshInquiry(frame);
      showToast("已接单");
    });
  } catch (failure) {
    await showInquiryActionError(failure, frame);
  }
}

async function showInquiryActionError(failure, frame) {
  if (["INQUIRY_STATUS_CONFLICT", "INQUIRY_ACCESS_DENIED", "INQUIRY_TERMINAL", "CUSTOMER_ASSIGNED_ELSEWHERE"].includes(failure.code)) {
    await refreshInquiry(frame);
  }
  showToast(failure.code === "INQUIRY_STATUS_CONFLICT" ? "询价已更新，请核对当前进度" : failure.message, "error");
}

function canEditInquiry(inquiry) {
  return ["new", "assigned", "contacted", "quoted"].includes(inquiry.status) &&
    (state.user?.role === "admin" ||
      (!inquiry.customer_owner_id || inquiry.customer_owner_id === state.user?.id) &&
      (!inquiry.assigned_to || inquiry.assigned_to === state.user?.id));
}

function editInquiry(inquiryId) {
  const path = `/api/v1/staff/inquiries/${encodeURIComponent(inquiryId)}`;
  const detail = businessDetailDialog?.querySelector('[data-detail-kind="inquiry"]');
  return openBusinessDetail("inquiry-edit", "编辑询价处理信息", async ({body, footer, frame}) => {
    const inquiry = await api(path);
    if (!canEditInquiry(inquiry)) throw new Error("当前询价不可编辑");
    const isAdmin = state.user.role === "admin";
    const ownerId = inquiry.customer_owner_id;
    const assignees = isAdmin && !ownerId
      ? (await api("/api/v1/staff/customer-workspace/assignees")).items
      : [{id: ownerId || state.user.id, display_name: inquiry.assignee_name || (ownerId ? "客户所属业务员" : "当前业务员")}];
    const currentAssignee = inquiry.assigned_to || "";
    const statuses = [...new Set([inquiry.status, ...(["new", "assigned"].includes(inquiry.status) ? ["contacted"] : []), "closed"])];
    const owners = ownerId || inquiry.status !== "new" ? [...assignees] : [{id:"", display_name:"未分配"}, ...assignees];
    if (currentAssignee && !owners.some(person => person.id === currentAssignee) && !ownerId) {
      owners.push({id: currentAssignee, display_name: inquiry.assignee_name || "当前负责人"});
    }
    body.innerHTML = `<form id="inquiry-processing-form" class="business-detail-form">
      <label><span>处理状态</span><select name="status">${statuses.map(status =>
        `<option value="${status}">${escapeHtml(inquiryStatusLabel(status))}</option>`).join("")}</select></label>
      <label><span>负责人</span><select name="assigned_to">${owners.map(person =>
        `<option value="${escapeHtml(person.id)}"${person.id === currentAssignee ? " selected" : ""}>${escapeHtml(person.display_name || person.email)}</option>`).join("")}</select></label>
      <p data-processing-error role="alert" hidden></p></form>`;
    footer.innerHTML = '<button class="button button-primary" type="submit" form="inquiry-processing-form">保存</button>';
    const form = $("form", body);
    form.addEventListener("submit", event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      const errorBox = $("[data-processing-error]", body);
      errorBox.hidden = true;
      void runButtonAction(event.submitter, "保存中…", async () => {
        try {
          if (values.status !== inquiry.status || values.assigned_to !== currentAssignee) {
            await api(path, {method:"PATCH", body:JSON.stringify({...values, version:inquiry.version})});
          }
          if (frame.isConnected && detail) $("[data-detail-back]", frame).click();
          else frame.close();
          await refreshInquiry(detail);
          showToast("询价处理信息已保存");
        } catch (error) {
          if (["INQUIRY_STATUS_CONFLICT", "INQUIRY_ACCESS_DENIED", "INQUIRY_TERMINAL"].includes(error.code) && detail && frame.isConnected) {
            $("[data-detail-back]", frame).click();
            await showInquiryActionError(error, detail);
            return;
          }
          errorBox.textContent = error.message;
          errorBox.hidden = false;
        }
      });
    });
  });
}

async function viewInquiry(inquiryId) {
  return openBusinessDetail("inquiry", "询价详情", async ({body, title, footer, frame}) => {
    const inquiry = await api(`/api/v1/staff/inquiries/${encodeURIComponent(inquiryId)}?lang=${state.catalogLanguage === "en" ? "en" : "zh"}`);
    const inquiryGroups = aggregateCommerceItems(inquiry.items || []);
    const devices = inquiryGroups.devices.map((entry, index) => {
      const availability = String(entry.availability || "snapshot_only");
      const availabilityNote = availability === "active" ? "" : `<em class="inquiry-availability ${escapeHtml(availability)}">${escapeHtml(inquiryAvailabilityLabel(availability))}</em>`;
      return renderCommerceDeviceCard(entry, index, availabilityNote);
    }).join("");
    const catalogSections = renderDetailCatalogSections(inquiryGroups, true);
    const quotedBy = (inquiry.quoted_by || []).map((person) => person.display_name).filter(Boolean).join("、");
    const timeline = inquiryTimeline(inquiry);
    title.innerHTML = `询价记录 <span translate="no">${escapeHtml(inquiry.inquiry_number)}</span>`;
    const contact = inquiryContact(inquiry);
    const fields = [["姓名", contact.name], ["国家／地区", contact.country], ["电话", contact.phone], ["邮箱", contact.email]];
    const details = fields.filter(([, value]) => value)
      .map(([label, value]) => `<dt>${label}</dt><dd>${escapeHtml(value)}</dd>`).join("");
    const note = inquiry.message?.trim();
    const processing = `<strong>${escapeHtml(inquiryStageLabels[inquiry.stage] || inquiryStatusLabel(inquiry.status))}</strong>${inquiry.assignee_name ? `<small><b>负责人：</b>${escapeHtml(inquiry.assignee_name)}</small>` : ""}${quotedBy ? `<small><b>报价人：</b>${escapeHtml(quotedBy)}</small>` : ""}`;
    body.innerHTML = `<div class="inquiry-share-layout">
      <div class="share-device-summary">
        <div><h3 class="share-meta-title">本次询价联系方式</h3>${details ? `<dl class="business-quote-fields inquiry-contact-details">${details}</dl>` : '<small>未填写</small>'}</div>
        <div><h3 class="share-meta-title">业务进度</h3>${processing}</div>
      </div>
      ${note ? `<section class="share-note-block"><h3 class="share-meta-title">询价备注</h3><p>${escapeHtml(note)}</p></section>` : ""}
      ${devices}${renderStandaloneKitSections(inquiryGroups.kits)}${catalogSections}
      ${timeline ? `<section class="inquiry-timeline-section share-detail-group"><header><span>处理时间线</span></header><ol class="inquiry-timeline">${timeline}</ol></section>` : ""}
    </div>`;
    const ended = inquiry.stage === "ended" || ["closed", "cancelled"].includes(inquiry.status);
    let primary = takeInquiryAction(inquiry, "button button-primary") || inquiryQuoteAction(inquiry, "button button-primary");
    let more = "";
    if (!ended && canEditInquiry(inquiry)) {
      more += `<button class="table-action" type="button" data-edit-inquiry="${escapeHtml(inquiry.id)}">编辑处理信息</button>`;
      if (["new", "assigned"].includes(inquiry.status)) more += '<button class="table-action" type="button" data-inquiry-status="contacted">标记已联系</button>';
      more += '<button class="table-action" type="button" data-inquiry-status="closed">完成</button>';
    }
    for (const quote of inquiry.quote_links || []) {
      if (!quote.own && state.user.role !== "admin" || !ended && quote.own) continue;
      const label = ended ? "查看报价历史" : "查看关联报价";
      const owner = !quote.own && quote.display_name ? ` · ${quote.display_name}` : "";
      const number = quote.quote_number ? ` · ${quote.quote_number}` : "";
      const action = ended ? "data-inquiry-quote-history" : "data-view-quote";
      const link = `<button class="${primary ? "table-action" : "button button-primary"}" type="button" ${action}="${escapeHtml(quote.id)}" title="${escapeHtml(label + owner + number)}">${escapeHtml(primary ? label + owner + number : label)}</button>`;
      if (primary) more += link;
      else primary = link;
    }
    footer.innerHTML = businessActionMenu("更多询价详情操作", more) + primary;
    footer.querySelectorAll("[data-inquiry-quote-history]").forEach(button => {
      button.addEventListener("click", () => void viewQuoteHistory(button.dataset.inquiryQuoteHistory, {readOnly:true}));
    });
    footer.querySelectorAll("[data-inquiry-status]").forEach(button => {
      button.addEventListener("click", () => void runButtonAction(button, "保存中…", async () => {
        const status = button.dataset.inquiryStatus;
        const update = {version:inquiry.version, status};
        if (!inquiry.assigned_to && inquiry.customer_owner_id) update.assigned_to = inquiry.customer_owner_id;
        await api(`/api/v1/staff/inquiries/${encodeURIComponent(inquiry.id)}`, {method:"PATCH", body:JSON.stringify(update)});
        await refreshInquiry(frame);
        showToast(status === "closed" ? "询价已标记完成" : "已标记已联系");
      }).catch(error => showInquiryActionError(error, frame)));
    });
  });
}

function closeBusinessDetail(kind) {
  if (!kind || businessDetailDialog?.firstElementChild?.dataset.detailKind === kind) businessDetailDialog?.close();
}

async function quoteInquiry(button) {
  const inquiryId = button.dataset.quoteInquiry;
  const count = Number(button.dataset.quoteCount);
  const frame = button.closest("[data-detail-kind=inquiry]");
  if (count) {
    const confirmed = await confirmAction(
      "该询价已有报价",
      `已有 ${count} 份有效报价。是否继续创建属于你的报价单？`,
      "继续报价"
    );
    if (!confirmed) return;
  }
  try {
    await runButtonAction(button, "创建中…", async () => {
      const result = await api(`/api/v1/staff/inquiries/${encodeURIComponent(inquiryId)}/convert-to-quote`, { method: "POST", body: JSON.stringify({ version: Number(button.dataset.inquiryVersion), currency: "CNY", language: state.catalogLanguage === "en" ? "en" : "zh", idempotency_key: crypto.randomUUID?.() || `${Date.now()}-inquiry-quote` }) });
      await refreshInquiry(frame);
      if (frame && !frame.isConnected) return;
      if (result.inquiry.stage === "ended") {
        await viewQuoteHistory(result.quote.id, {readOnly:true});
        return;
      }
      await editQuote(result.quote, {inquiry:result.inquiry});
      showToast(result.reused ? "已打开你的现有报价" : "报价草稿已创建，请填写价格后保存或发送");
    });
  } catch (failure) {
    await showInquiryActionError(failure, frame);
  }
}

function quoteCustomerContext(quote = {}, fallbackInquiry = null) {
  const inquiry = fallbackInquiry || state.inquiries.find((item) =>
    (quote.source_inquiry_id && item.id === quote.source_inquiry_id)
    || (quote.source_document_id && item.id === quote.source_document_id)
    || (quote.id && item.own_latest_quote_id === quote.id)
  );
  const hasRecipient = Object.prototype.hasOwnProperty.call(quote, "recipient_user_id");
  const recipientUserId = hasRecipient ? quote.recipient_user_id || "" : inquiry?.created_by || "";
  return {
    customerName: quote.customer_name ?? inquiry?.customer_name_snapshot ?? inquiry?.customer_display_name ?? "",
    customerEmail: quote.customer_email ?? inquiry?.customer_email_snapshot ?? inquiry?.customer_email_current ?? "",
    customerPhone: quote.customer_phone ?? inquiry?.customer_phone_snapshot ?? inquiry?.customer_phone_current ?? "",
    customerAddress: quote.customer_address || "",
    customerProfileId: quote.customer_profile_id || "",
    recipientUserId,
    recipientIsInferred: !hasRecipient && Boolean(recipientUserId),
    recipientLabel: quote.recipient_display_name || inquiry?.customer_name_snapshot || inquiry?.customer_display_name || inquiry?.customer_email_snapshot || (recipientUserId ? "客户账号" : "")
  };
}

async function openInquiryQuote(button) {
  const frame = button.closest("[data-detail-kind=inquiry]");
  try {
    await runButtonAction(button, "打开中…", async () => {
      const inquiry = await api(`/api/v1/staff/inquiries/${encodeURIComponent(button.dataset.inquiryId)}`);
      if (frame && !frame.isConnected) return;
      if (inquiry.stage === "ended") {
        const histories = (inquiry.quote_links || []).filter(link => link.own);
        await refreshInquiry(frame);
        if (histories.length === 1 && histories[0].id === button.dataset.openInquiryQuote) {
          await viewQuoteHistory(histories[0].id, {readOnly:true});
        } else if (!frame) await viewInquiry(inquiry.id);
        return;
      }
      if (inquiry.own_quote_count > 1) {
        await openSourceQuoteList("inquiry", inquiry.id, inquiry.inquiry_number);
        return;
      }
      const own = inquiry.own_latest_quote_id || inquiry.quote_links?.find(link => link.own && link.lifecycle_status !== "archived")?.id;
      if (!own) {
        await refreshInquiry(frame);
        showToast("此询价当前没有你的有效报价");
        return;
      }
      const quote = await api(`/api/v1/quotes/${encodeURIComponent(own)}`);
      if (frame && !frame.isConnected) return;
      if (quote.lifecycle_status === "archived") {
        await refreshInquiry(frame);
        await viewQuoteHistory(quote.id, {readOnly:true});
      } else await editQuote(quote, {inquiry});
    });
  } catch (failure) { showToast(failure.message, "error"); }
}

let pdfExportPending = false;
function choosePdfOptions({ quote = false } = {}) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    const opener = document.activeElement;
    dialog.className = "pdf-language-dialog";
    dialog.setAttribute("aria-labelledby", "pdf-language-title");
    dialog.setAttribute("aria-describedby", "pdf-language-description");
    dialog.innerHTML = `<form method="dialog" class="pdf-language-card"><header><h2 id="pdf-language-title">导出 PDF</h2><button class="icon-button" value="cancel" aria-label="关闭">×</button></header><fieldset><legend>文件语言</legend><div class="pdf-language-options"><label><input type="radio" name="language" value="zh"><span>中文版</span></label><label><input type="radio" name="language" value="en"><span lang="en">English</span></label></div></fieldset><fieldset><legend>文件版式</legend><div class="pdf-language-options"><label><input type="radio" name="layout" value="text" checked><span>文字版</span></label><label><input type="radio" name="layout" value="illustrated"><span>图文版</span></label></div></fieldset>${quote ? '<fieldset><legend>价格显示</legend><div class="pdf-language-options"><label><input type="radio" name="price_mode" value="priced" checked><span>含价格</span></label><label><input type="radio" name="price_mode" value="unpriced"><span>无价格</span></label></div></fieldset>' : ""}<p id="pdf-language-description">仅影响本次文件，不改变原记录、币种或金额。</p><footer><button class="button button-secondary" value="cancel">取消</button><button class="button button-primary" value="export">导出</button></footer></form>`;
    dialog.querySelector(`input[value="${state.catalogLanguage === "en" ? "en" : "zh"}"]`).checked = true;
    document.body.appendChild(dialog);
    dialog.addEventListener("close", () => {
      const options = dialog.returnValue === "export" ? { language: dialog.querySelector('input[name="language"]:checked').value, layout: dialog.querySelector('input[name="layout"]:checked').value, ...(quote ? { priceMode: dialog.querySelector('input[name="price_mode"]:checked').value } : {}) } : null;
      dialog.remove(); if (opener?.isConnected) opener.focus(); resolve(options);
    }, { once: true });
    if (quote) {
      const updateImageHint = () => {
        dialog.querySelector("#pdf-language-description").textContent = dialog.querySelector('input[name="layout"]:checked').value === "illustrated"
          ? "图片优先使用当前目录图片，重新导出的图片可能与之前下载的文件不同。"
          : "仅影响本次文件，不改变原记录、币种或金额。";
      };
      dialog.querySelectorAll('input[name="layout"]').forEach(input => input.addEventListener("change", updateImageHint));
    }
    dialog.showModal();
    dialog.querySelector('input:checked').focus();
  });
}

async function exportInquiryPdf(button) {
  if (pdfExportPending) return;
  pdfExportPending = true;
  const inquiryId = button.dataset.exportInquiry;
  try {
    const options = await choosePdfOptions();
    if (!options) return;
    await runButtonAction(button, "导出中…", async () => {
      await downloadStaffPdf(`/api/v1/staff/inquiries/${encodeURIComponent(inquiryId)}/pdf?lang=${options.language}&layout=${options.layout}`);
      showToast("询价配置 PDF 已开始下载（不含价格）");
    });
  } catch (failure) { showToast(failure.message, "error"); }
  finally { pdfExportPending = false; }
}

let auditCursors = [];
let nextAuditCursor = null;
async function loadAudits(cursors) {
  const query = new URLSearchParams({ limit: 50 });
  if (cursors.length) query.set("before", cursors.at(-1));
  const result = await currentListResponse("audits", "/api/v1/admin/audit-logs?" + query);
  if (!result) return;
  state.audits = result.items || [];
  auditCursors = cursors;
  nextAuditCursor = result.next_cursor;
  renderAudits();
  $("#audit-page-summary").textContent = `第 ${cursors.length + 1} 页 · 本页 ${state.audits.length} 条${nextAuditCursor ? " · 还有更早记录" : " · 已到末页"}`;
  $("#audit-page-prev").disabled = !cursors.length;
  $("#audit-page-next").disabled = !nextAuditCursor;
}

function renderAudits() {
  const target = $("#audit-table"); if (!target) return;
  target.innerHTML = state.audits.map((item) => {
    const actor = item.display_name || item.email || item.phone || "已删除账号";
    const path = item.details?.path || `${item.entity_type}/${item.entity_id || ""}`;
    return `<tr><td>${escapeHtml(formatDateTime(item.created_at))}</td><td><strong>${escapeHtml(actor)}</strong><br><small>${item.role ? "当前角色 · " + escapeHtml(roleLabel(item.role)) : "角色未记录"}</small></td><td><span class="badge">${escapeHtml(item.action)}</span></td><td>${escapeHtml(path)}</td><td>${escapeHtml(item.details?.status ?? "未记录")}</td></tr>`;
  }).join("") || '<tr><td colspan="5" class="empty">暂无操作记录</td></tr>';
}

function switchView(view, updateHistory = true, discardConfirmed = false) {
  const catalogViews = {
    "config-catalog": { title: "配置目录", eyebrow: "CONFIGURATION CATALOG", description: "维护设备可勾选的扩展配置；参考价格用于后续报价默认单价。" },
    "tool-catalog": { title: "工具目录", eyebrow: "TOOL CATALOG", description: "维护可独立加入购物车、分享和报价的维修工具。" },
    "accessory-catalog": { title: "附件目录", eyebrow: "ACCESSORY CATALOG", description: "维护可独立加入购物车、分享和报价的设备附件。" }
  };
  const salesViews = ["dashboard", "products", ...Object.keys(catalogViews), "shares", "inquiries", "quotes", "customer-profiles"];
  if (state.user?.role === "sales" && !salesViews.includes(view)) view = "dashboard";
  const titles = { dashboard: "仪表盘", products: "设备目录", "config-catalog": "配置目录", "tool-catalog": "工具目录", "accessory-catalog": "附件目录", users: "账号管理", shares: "分享记录", inquiries: "询价列表", quotes: "报价管理", audit: "操作审计", "customer-profiles": "客户列表" };
  if (!Object.hasOwn(titles, view)) view = "dashboard";
  const previousView = activeAdminView;
  const editor = $(".quote-editor-dialog[open]");
  if (editor && previousView !== view && !discardConfirmed) {
    return confirmQuoteDiscard(editor).then(confirmed => {
      if (!confirmed) return;
      editor.close();
      editor.remove();
      return switchView(view, updateHistory, true);
    });
  }
  const changed = previousView !== view;
  if (changed) {
    cancelListSearches();
    const prefix = previousView === "users" ? "user" : businessFilterViews[previousView];
    if (prefix) listSearchField(prefix).value = state[prefix + "Query"];
    const previousList = adminListKey(previousView);
    if (Object.hasOwn(listRequests, previousList)) ++listRequests[previousList];
    if (previousView === "customer-profiles") {
      clearTimeout(customerProfileSearchTimer);
      ++customerProfileList.request;
    }
    if (previousView === "dashboard") ++dashboardState.request;
    ++viewGeneration;
    activeAdminView = view;
  }
  const catalogView = catalogViews[view];
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === view));
  $$(".view").forEach((panel) => panel.classList.toggle("active", panel.dataset.viewPanel === (catalogView ? "config-catalog" : view)));
  const viewTitle = $("#view-title");
  if (viewTitle) viewTitle.textContent = titles[view];
  if (catalogView) {
    if (changed) $("#catalog-home-image-action").hidden = true;
    $("#catalog-view-eyebrow").textContent = catalogView.eyebrow;
    $("#catalog-view-title").textContent = catalogView.title;
    $("#catalog-view-description").textContent = catalogView.description;
    const catalogAction = $("#add-config-category");
    delete catalogAction.dataset.addCatalogCategory;
    delete catalogAction.dataset.addCatalogItem;
    catalogAction.hidden = false;
    catalogAction.textContent = "添加分类";
    catalogAction.dataset.addCatalogCategory = "";
  }
  if (updateHistory && window.location.hash !== `#${view}`) window.location.hash = view;
  if ($("#primary-action")) $("#primary-action").hidden = true;
  closeSidebar();
  if (changed) return loadData();
}

async function setUserStatus(button) {
  const enabled = button.dataset.enabled === "true";
  if (!await confirmAction(enabled ? "启用账号" : "禁用账号", enabled ? "确定恢复该账号的访问权限吗？" : "确定禁用该账号并撤销其当前会话吗？", enabled ? "确认启用" : "确认禁用")) return;
  try { await runButtonAction(button, "处理中…", async () => { const result = await api(`/api/v1/admin/users/${button.dataset.userStatus}/status`, { method: "PATCH", body: JSON.stringify({ enabled, version: Number(button.dataset.userVersion) }) }); applyUserMutation(result); showToast(enabled ? "账号已启用" : "账号已停用"); void refreshUsersAfterMutation(); }); }
  catch (failure) { showToast(failure.message, "error"); }
}

function findUser(userId) { return state.users.find((item) => item.id === userId); }
function clearAccountErrors(form) {
  $$('[aria-invalid="true"]', form).forEach((field) => field.removeAttribute("aria-invalid"));
  $$("[data-field-error]", form).forEach((error) => { error.hidden = true; error.textContent = ""; });
  const summary = $(".form-error", form); if (summary) { summary.hidden = true; summary.textContent = ""; }
}
function showAccountError(form, failure, fallbackField = "") {
  clearAccountErrors(form);
  const fieldName = failure.field || fallbackField;
  const input = fieldName ? form.elements[fieldName] : null;
  const field = window.botenCountryPicker?.control(input) ?? input;
  const inline = fieldName ? $(`[data-field-error="${fieldName}"]`, form) : null;
  if (field && inline) { field.setAttribute("aria-invalid", "true"); inline.textContent = failure.message; inline.hidden = false; field.focus(); return; }
  const summary = $(".form-error", form); if (summary) { summary.textContent = failure.requestId ? `${failure.message}（编号 ${failure.requestId}）` : failure.message; summary.hidden = false; }
}
function prepareAccountDialog(dialog, user, trigger) {
  dialog._returnFocus = trigger || document.activeElement;
  const target = $("[data-account-target]", dialog); if (target) target.textContent = `${user.display_name || "未命名用户"} · ${user.email || `${user.phone_calling_code || ""} ${user.phone || ""}`}`;
  clearAccountErrors($("form", dialog)); dialog.showModal();
  requestAnimationFrame(() => $("input:not([type=hidden]), select, textarea", dialog)?.focus());
}
async function openUserEditor(user = null, trigger = null) {
  const session = sessionGeneration;
  const view = viewGeneration;
  if (!state.countries.length) {
    try {
      const countries = await api("/api/v1/auth/countries?lang=zh");
      if (session !== sessionGeneration || view !== viewGeneration) return;
      state.countries = countries.items || [];
    } catch (failure) {
      if (session === sessionGeneration && view === viewGeneration) showToast(failure.message, "error");
      return;
    }
  }
  const dialog = $("#user-dialog");
  if (dialog.open) return;
  const form = $("#user-form");
  const editing = Boolean(user);
  form.reset();
  form.elements.user_id.value = user?.id || "";
  form.elements.version.value = user?.version || "";
  form.elements.display_name.value = user?.display_name || "";
  form.elements.role.value = user?.role || "sales";
  form.elements.email.value = user?.email || "";
  form.elements.phone.value = user?.phone || "";
  form.elements.phone_country.replaceChildren(...state.countries.map(
    ({ name, code, calling_code }) => new Option(`${name} (${calling_code})`, code),
  ));
  form.elements.phone_country.value = user?.phone_country || "CN";
  window.botenCountryPicker?.mount(form.elements.phone_country, state.countries);
  updateAdminPhoneCallingCode();
  form.elements.password.required = !editing;
  $$('[data-create-only]', form).forEach((element) => { element.hidden = editing; });
  $("#user-dialog-eyebrow").textContent = editing ? "EDIT PROFILE" : "NEW ACCOUNT";
  $("#user-dialog-title").textContent = editing ? "编辑账号资料" : "创建账号";
  $("#create-user-submit").textContent = editing ? "保存资料" : "创建账号";
  clearAccountErrors(form); form.dataset.initialSnapshot = JSON.stringify(Object.fromEntries(new FormData(form)));
  dialog._returnFocus = trigger || document.activeElement; dialog.showModal(); requestAnimationFrame(() => form.elements.display_name.focus());
}

function updateAdminPhoneCallingCode() {
  const country = state.countries.find((item) => item.code === $("#user-form [name='phone_country']")?.value);
  const output = $("#admin-phone-calling-code");
  if (output) output.textContent = country?.calling_code || "—";
}

async function createUser(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (event.submitter?.value === "cancel") { form.closest("dialog")?.close(); return; }
  const data = Object.fromEntries(new FormData(form));
  const userId = data.user_id;
  delete data.user_id;
  data.display_name = data.display_name.trim();
  data.email = data.email.trim() || null; data.phone = data.phone.trim() || null; data.phone_country = data.phone ? data.phone_country : null;
  clearAccountErrors(form);
  if (!data.display_name) { showAccountError(form, new ApiError("请填写显示名称", { field: "display_name" })); return; }
  if (!data.email && !data.phone) { showAccountError(form, new ApiError("邮箱和手机号至少填写一项", { field: "email" })); return; }
  if (!userId && (!data.password || data.password.length < 8)) { showAccountError(form, new ApiError("密码至少需要 8 个字符", { field: "password" })); return; }
  const original = userId ? findUser(userId) : null;
  const selfSensitive = userId === state.user?.id && original && (data.email !== original.email || data.phone !== original.phone || data.phone_country !== original.phone_country);
  if (userId) { delete data.role; delete data.password; }
  else delete data.version;
  const submit = event.submitter;
  try { await runButtonAction(submit, "正在保存…", async () => { const result = await api(userId ? `/api/v1/admin/users/${userId}` : "/api/v1/admin/users", { method: userId ? "PATCH" : "POST", body: JSON.stringify(data) }); applyUserMutation(result, { created: !userId }); $("#user-dialog").close(); form.reset(); showToast(selfSensitive ? "登录信息已更新，请重新登录" : userId ? "账号资料已保存" : "账号创建成功"); if (selfSensitive) setTimeout(logout, 900); else void refreshUsersAfterMutation(); }); }
  catch (failure) { showAccountError(form, failure); }
}

function openRoleEditor(user, trigger) { const dialog = $("#user-role-dialog"), form = $("#user-role-form"); form.reset(); form.elements.user_id.value = user.id; form.elements.version.value = user.version; form.elements.role.value = user.role; form.dataset.initialSnapshot = JSON.stringify(Object.fromEntries(new FormData(form))); prepareAccountDialog(dialog, user, trigger); }
function openPasswordEditor(user, trigger) { const dialog = $("#user-password-dialog"), form = $("#user-password-form"); form.reset(); form.elements.user_id.value = user.id; form.elements.version.value = user.version; form.dataset.initialSnapshot = JSON.stringify(Object.fromEntries(new FormData(form))); prepareAccountDialog(dialog, user, trigger); }
function openArchiveEditor(user, trigger) { const dialog = $("#user-archive-dialog"), form = $("#user-archive-form"); form.reset(); form.elements.user_id.value = user.id; form.elements.version.value = user.version; form.dataset.initialSnapshot = JSON.stringify(Object.fromEntries(new FormData(form))); prepareAccountDialog(dialog, user, trigger); }
async function submitRole(event) { event.preventDefault(); const form = event.currentTarget, submit = event.submitter; if (submit?.value === "cancel") return; clearAccountErrors(form); try { await runButtonAction(submit, "保存中…", async () => { const result = await api(`/api/v1/admin/users/${form.elements.user_id.value}/role`, { method: "PATCH", body: JSON.stringify({ role: form.elements.role.value, version: Number(form.elements.version.value) }) }); applyUserMutation(result); form.closest("dialog").close(); showToast("账号角色已更新"); void refreshUsersAfterMutation(); }); } catch (failure) { showAccountError(form, failure); } }
async function submitPassword(event) { event.preventDefault(); const form = event.currentTarget, submit = event.submitter; if (submit?.value === "cancel") return; clearAccountErrors(form); if (form.elements.password.value !== form.elements.password_confirmation.value) { showAccountError(form, new ApiError("两次输入的新密码不一致", { field: "password_confirmation" })); return; } try { await runButtonAction(submit, "重置中…", async () => { const result = await api(`/api/v1/admin/users/${form.elements.user_id.value}/password`, { method: "PATCH", body: JSON.stringify({ password: form.elements.password.value, version: Number(form.elements.version.value) }) }); applyUserMutation(result); form.closest("dialog").close(); showToast("密码已重置，原有登录状态已撤销"); void refreshUsersAfterMutation(); }); } catch (failure) { showAccountError(form, failure); } }
async function submitArchive(event) { event.preventDefault(); const form = event.currentTarget, submit = event.submitter; if (submit?.value === "cancel") return; clearAccountErrors(form); try { await runButtonAction(submit, "归档中…", async () => { const result = await api(`/api/v1/admin/users/${form.elements.user_id.value}/archive`, { method: "POST", body: JSON.stringify({ reason: form.elements.reason.value.trim(), version: Number(form.elements.version.value) }) }); applyUserMutation(result); form.closest("dialog").close(); showToast("账号已归档，历史数据仍保留"); void refreshUsersAfterMutation(); }); } catch (failure) { showAccountError(form, failure); } }
async function restoreUser(button) { const user = findUser(button.dataset.restoreUser); if (!user || !await confirmAction("恢复账号", "恢复后账号将重新启用，但用户仍需重新登录。", "确认恢复")) return; try { await runButtonAction(button, "恢复中…", async () => { const result = await api(`/api/v1/admin/users/${user.id}/restore`, { method: "POST", body: JSON.stringify({ version: user.version }) }); applyUserMutation(result); showToast("账号已恢复"); void refreshUsersAfterMutation(); }); } catch (failure) { showToast(failure.message, "error"); } }

async function closeShare(button) {
  if (!await confirmAction("关闭分享码", "确定关闭这个分享码吗？关闭后将无法再次查询。", "确认关闭")) return;
  try { await runButtonAction(button, "关闭中…", async () => { await api(`/api/v1/admin/shares/${button.dataset.closeShare}/status`, { method: "PATCH", body: JSON.stringify({ active: false }) }); showToast("分享码已关闭"); await loadShares(); }); }
  catch (failure) { showToast(failure.message); }
}

async function reopenShare(button) {
  try { await runButtonAction(button, "启用中…", async () => { await api(`/api/v1/admin/shares/${button.dataset.openShare}/status`, { method: "PATCH", body: JSON.stringify({ active: true }) }); showToast("分享码已重新启用"); await loadShares(); }); }
  catch (failure) { showToast(failure.message, "error"); }
}

async function deleteQuote(button) {
  if (!await confirmAction("删除报价单", "确定永久删除这份报价单吗？", "确认删除")) return;
  try { await runButtonAction(button, "删除中…", async () => { await api(`/api/v1/quotes/${button.dataset.deleteQuote}`, { method: "DELETE" }); showToast("报价单已删除"); await loadData(); }); } catch (failure) { showToast(failure.message); }
}

async function archiveQuote(button) {
  const quote = state.quotes.find((item) => item.id === button.dataset.archiveQuote);
  if (!quote || !await confirmAction("归档报价单", "归档后不可编辑或再次发送，历史版本与发送记录会完整保留。", "确认归档")) return;
  try {
    await runButtonAction(button, "归档中…", async () => {
      await api(`/api/v1/staff/quotes/${encodeURIComponent(quote.id)}/archive`, { method: "POST", body: JSON.stringify({ version: Number(quote.version || 1) }) });
      showToast("报价单已归档，可随时恢复");
      await loadData();
    });
  } catch (failure) { showToast(failure.message, "error"); }
}

async function restoreQuote(button) {
  const quote = state.quotes.find((item) => item.id === button.dataset.restoreQuote);
  if (!quote || !await confirmAction("恢复报价单", "恢复后可继续编辑。已有发送记录会继续保留。", "确认恢复")) return;
  try {
    await runButtonAction(button, "恢复中…", async () => {
      await api(`/api/v1/staff/quotes/${encodeURIComponent(quote.id)}/restore`, { method: "POST", body: JSON.stringify({ version: Number(quote.version || 1) }) });
      showToast("报价单已恢复");
      await loadData();
    });
  } catch (failure) { showToast(failure.message, "error"); }
}

async function viewQuoteHistory(quoteId, {readOnly = false} = {}) {
  try {
    const history = await api(`/api/v1/staff/quotes/${encodeURIComponent(quoteId)}/history`);
    const revisionRows = (history.revisions || []).map((item) => `<li><strong>快照 R${escapeHtml(item.revision_number)}${item.record_version ? ` · 记录 V${escapeHtml(item.record_version)}` : ""}</strong><small>${escapeHtml({created: "首次保存", saved: "编辑保存", baseline: "编辑前留存", sent: "发送时留存", handoff: "转交前留存"}[item.event] || "发送时留存")} · ${escapeHtml(formatDateTime(item.created_at))} · ${escapeHtml(item.created_by_name || "—")}</small><button type="button" class="table-action" data-preview-revision="${escapeHtml(item.id)}">${readOnly ? "预览" : "预览与应用"}</button></li>`).join("") || '<li class="empty">暂无留存快照，保存后开始记录</li>';
    const deliveryRows = (history.deliveries || []).map((item) => {
      const state = item.status === "withdrawn" ? "已撤回" : item.notification_state === "read" ? "客户已查看" : "已发送未查看";
      const revision = item.revision_number ? `快照 R${item.revision_number}` : "旧版报价";
      return `<li><strong>${escapeHtml(item.recipient_name || "—")}</strong><small>${escapeHtml([revision, state, formatDateTime(item.delivered_at)].join(" · "))}</small></li>`;
    }).join("") || '<li class="empty">尚未发送给客户</li>';
    const dialog = document.createElement("dialog");
    dialog.className = "product-dialog quote-history-dialog";
    dialog.innerHTML = `<form method="dialog" class="dialog-card quote-history-card"><header><div><span class="eyebrow">QUOTATION HISTORY</span><h2>${escapeHtml(history.quote?.title || "报价历史")}</h2><p>${escapeHtml(history.quote?.quote_number || quoteId.slice(0, 8))}</p></div><button class="icon-button" value="close" aria-label="关闭">×</button></header><div class="quote-history-body"><section><h3>版本记录</h3><p class="business-cell-meta">V 为记录更新版本，R 为留存快照。只记录保存后的内容，未保存的编辑及历史未留存内容无法追溯。</p><ul>${revisionRows}</ul></section><section><h3>发送记录</h3><ul>${deliveryRows}</ul></section></div><footer><button class="button button-secondary" value="close">关闭</button></footer></form>`;
    dialog.addEventListener("click", (event) => {
      const button = event.target.closest("[data-preview-revision]");
      if (button) void previewQuoteRevision(quoteId, button.dataset.previewRevision, dialog, button, readOnly);
    });
    document.body.appendChild(dialog);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
  } catch (failure) { showToast(failure.message, "error"); }
}

async function previewQuoteRevision(quoteId, revisionId, historyDialog, button, readOnly) {
  try {
    await runButtonAction(button, "加载中…", async () => {
      const result = await api(`/api/v1/staff/quotes/${encodeURIComponent(quoteId)}/history/${encodeURIComponent(revisionId)}`);
      const quote = result.quote;
      const dialog = document.createElement("dialog");
      dialog.className = "product-dialog quote-history-preview";
      const help = readOnly ? "" : `<p class="business-cell-meta">应用将历史标题、客户资料、币种和报价项目载入当前报价编辑器，点击保存后才生效。不会撤回或替换客户已收到的版本。</p>${result.can_apply ? "" : '<p class="business-cell-meta">此报价已归档，仅可预览；需先恢复报价再应用。</p>'}`;
      const actions = readOnly ? "" : `<button type="button" class="button button-secondary" data-export-revision ${result.can_apply ? "" : "disabled"}>导出 PDF</button><button type="button" class="button button-primary" data-apply-revision ${result.can_apply ? "" : "disabled"}>应用到编辑器</button>`;
      dialog.innerHTML = `<form method="dialog" class="dialog-card"><header><div><span class="eyebrow">QUOTATION SNAPSHOT</span><h2>快照 R${escapeHtml(quote.revision?.revision_number)} · ${escapeHtml(quote.title)}</h2><p>${escapeHtml(quote.quote_number || "")} · ${escapeHtml(quote.currency)} · ${escapeHtml(formatDateTime(quote.revision?.created_at))}</p></div><button class="icon-button" value="close" aria-label="关闭">×</button></header><div class="quote-history-preview-body"><p>客户：${escapeHtml(quote.customer_name || "—")} · ${escapeHtml(quote.customer_email || "")} · ${escapeHtml(quote.customer_phone || "")}</p><p>地址：${escapeHtml(quote.customer_address || "—")}</p>${quoteDetailSections(quote)}${help}</div><footer><button class="button button-secondary" value="close">关闭</button>${actions}</footer></form>`;
      document.body.appendChild(dialog);
      dialog.addEventListener("close", () => { dialog.remove(); button?.focus(); }, {once: true});
      dialog.querySelector("[data-export-revision]")?.addEventListener("click", event => void exportQuote(quote, revisionId, event.currentTarget));
      dialog.querySelector("[data-apply-revision]")?.addEventListener("click", async (event) => {
        try {
          await runButtonAction(event.currentTarget, "打开中…", async () => {
            const current = await api(`/api/v1/quotes/${encodeURIComponent(quoteId)}`);
            if (current.lifecycle_status === "archived") throw new Error("报价已归档，请先恢复后再应用");
            if (Number(current.version) !== Number(result.current_version)) throw new Error("报价已被更新，请关闭预览并重新打开历史快照后再应用");
            const applied = {...current};
            for (const key of ["title", "items", "currency", "customer_name", "customer_email", "customer_phone", "customer_address", "language"]) applied[key] = quote[key];
            dialog.close(); historyDialog.close();
            await editQuote(applied);
            showToast("历史内容已载入，请检查后保存");
          });
        } catch (failure) { showToast(failure.message, "error"); }
      });
      dialog.showModal();
    });
  } catch (failure) { showToast(failure.status === 404 ? "未找到快照；若连接旧 API，请先更新后端以支持历史预览" : failure.message, "error"); }
}

function downloadStaffPdf(path) {
  return window.downloadBenchShopPdf(`${API_BASE}${path}`, { token: sessionStorage.getItem(TOKEN_KEY), accountId: state.user?.id, scope: "staff", language: "zh" });
}

async function exportQuote(quote, revisionId = "", button = null) {
  if (!quote?.id) { showToast("报价已保存，但未取得报价编号，请在报价管理中重试导出"); return false; }
  if (pdfExportPending) return false;
  pdfExportPending = true;
  try {
    const options = await choosePdfOptions({ quote: true });
    if (!options) return false;
    const download = () => downloadStaffPdf(`/api/v1/quotes/${encodeURIComponent(quote.id)}/pdf?lang=${options.language}&layout=${options.layout}&price_mode=${options.priceMode}${revisionId ? "&revision_id=" + encodeURIComponent(revisionId) : ""}`);
    if (button) await runButtonAction(button, "导出中…", download);
    else await download();
    if (!revisionId && $('[data-view-panel="quotes"].active')) void loadQuotes().catch(error => showToast(error.message, "error"));
    return true;
  } catch (error) {
    showToast(error.message);
    return false;
  }
  finally { pdfExportPending = false; }
}

function formatQuoteContact(name, email, phone) {
  return [name, email, phone].filter(Boolean).join(" · ") || "未填写";
}

function formatQuoteRecipient(account) {
  const phone = account.phone_e164 || account.phone || "";
  const email = account.email || "";
  const separator = email.lastIndexOf("@");
  const maskedEmail = separator > 0 ? `${email[0]}•••${email.slice(separator)}` : email && "••••";
  const maskedPhone = phone ? `•••• ${phone.slice(-4)}` : "";
  const name = [email, phone, account.phone].includes(account.display_name) ? "" : account.display_name;
  return formatQuoteContact(name || "已注册客户", maskedEmail, maskedPhone);
}

function pendingDeliveryKey(quoteId) {
  return `boten_quote_delivery:${state.user.id}:${quoteId}`;
}

function readPendingDelivery(quoteId) {
  if (!state.user?.id) return null;
  try {
    const operation = JSON.parse(sessionStorage.getItem(pendingDeliveryKey(quoteId)) || "null");
    return operation?.payload?.idempotency_key ? operation : null;
  } catch (_) { return null; }
}

async function deliverQuote(quoteId) {
  const session = sessionGeneration, view = viewGeneration;
  const userId = state.user?.id;
  if (!userId) return;
  const isSameSession = () => session === sessionGeneration && state.user?.id === userId;
  const isCurrent = () => isSameSession() && view === viewGeneration;
  const storageKey = pendingDeliveryKey(quoteId);
  const deliveryApi = `/api/v1/staff/quotes/${encodeURIComponent(quoteId)}`;
  let pending = readPendingDelivery(quoteId);
  const clearPending = () => {
    if (isSameSession() && readPendingDelivery(quoteId)?.payload.idempotency_key === pending.payload.idempotency_key) {
      sessionStorage.removeItem(storageKey);
    }
  };
  const finish = async (receipt, recovered) => {
    if (!isSameSession()) return;
    const {payload} = pending;
    if (!receipt?.revision_id || receipt.quote_id !== quoteId || receipt.recipient_user_id !== payload.recipient_user_id
        || receipt.idempotency_key !== payload.idempotency_key) {
      if (isCurrent()) renderQuotes();
      throw new Error("发送结果待核对，请稍后再查。");
    }
    clearPending();
    if (!isCurrent()) return;
    const status = receipt.status === "withdrawn" ? "此版本已撤回" : receipt.notification_state === "read" ? "客户已查看" : "客户尚未查看";
    showToast(recovered ? `已查到上次发送回执，${status}。` : "报价已发送给客户");
    await loadData();
  };
  const post = async () => {
    let receipt;
    try {
      receipt = await api(deliveryApi + "/deliver", {method: "POST", body: JSON.stringify(pending.payload)});
    } catch (error) {
      if (!isSameSession()) return;
      if (error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) {
        clearPending();
        if (isCurrent()) renderQuotes();
        throw error;
      }
      if (isCurrent()) renderQuotes();
      throw new Error("发送结果待核对，请选择「核对上次发送」。");
    }
    await finish(receipt, receipt?.replayed);
  };
  if (pending) {
    let receipt;
    try {
      receipt = await api(deliveryApi + "/deliveries/requests/" + encodeURIComponent(pending.payload.idempotency_key));
    } catch (error) {
      if (!isCurrent()) return;
      if (error.code !== "QUOTE_DELIVERY_REQUEST_NOT_FOUND") throw error;
      const retry = await confirmAction("重试上次发送", "暂未查到回执。确认后将按上次核对的收件账号与保存版本重试。", "重试上次发送",
        {details: pending.details, primary: true});
      if (retry && isCurrent()) await post();
      return;
    }
    return finish(receipt, true);
  }
  const quote = await api(`${STAFF_QUOTE_API}/${encodeURIComponent(quoteId)}?for_delivery=true`);
  if (!isCurrent()) return;
  const recipientId = quote.recipient_user_id;
  if (!recipientId) throw new Error("请先在客户信息中绑定并保存注册客户账号。");
  if (quote.recipient_available === false) throw new Error("收件账号已停用或不可用，请核对客户信息后重试。");
  if (quote.price_pending) throw new Error("报价包含待定价项目，请补齐并保存后再发送。");
  const inquiryId = quote.source_inquiry_id || (quote.source_type === "inquiry" ? quote.source_document_id : null);
  const review = quote.delivery_review;
  const account = review?.recipient;
  if (!account || account.id !== recipientId) throw new Error("收件账号已停用或不可用，请核对客户信息后重试。");
  const inquiry = inquiryId ? await api(`${STAFF_INQUIRY_API}/${encodeURIComponent(inquiryId)}`).catch(error => {
      if (error.status === 404) return null;
      throw error;
    }) : null;
  if (!isCurrent()) return;
  const details = [
    ["实际收件账号", formatQuoteRecipient(account)],
    ["本次报价金额", `${quote.currency} ${formatNumber(quote.total_price, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`],
  ];
  if (review.claim) details.push(["首次认领", `发送后由${review.claim.owner_name}跟进，同步接手 ${review.claim.inquiry_count} 条询价。`]);
  details.push(["报价单", quote.quote_number || quote.title], ["保存版本", String(quote.version)]);
  if (inquiry) details.push(["本次询价联系人", formatQuoteContact(inquiry.customer_name_snapshot, inquiry.customer_email_snapshot, inquiry.customer_phone_snapshot)]);
  details.push(["报价联系人", formatQuoteContact(quote.customer_name, quote.customer_email, quote.customer_phone)]);
  const checkContacts = async () => {
    if (await confirmAction("核对收件信息", "报价的邮箱或电话与绑定账号不一致。请核对并保存客户信息后再发送。", "核对客户信息", {details, primary: true}) && isCurrent()) {
      await editQuote(quote, {openCustomerInfo: true});
    }
  };
  if (!review.contact_matches) return checkContacts();
  const confirmed = await confirmAction("发送报价", "确认后，客户可在「我的报价单」查看并下载此版本。", "确认发送", { details, primary: true });
  if (!confirmed || !isCurrent()) return;
  if (readPendingDelivery(quoteId)) throw new Error("发送结果待核对，请选择「核对上次发送」。");
  pending = {
    payload: {recipient_user_id: recipientId, source_share_id: quote.source_share_id || null, version: quote.version, claim_token: review.claim_token,
      idempotency_key: crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`},
    details: details.filter(([label]) => label !== "报价联系人" && label !== "本次询价联系人"),
  };
  sessionStorage.setItem(storageKey, JSON.stringify(pending));
  try { await post(); } catch (error) {
    if (error.code === "QUOTE_RECIPIENT_CONTACT_MISMATCH" && isCurrent()) return checkContacts();
    throw error;
  }
}

// Track the active section in either the desktop list or the compact dialog body.
function bindQuoteScrollContext(dialog) {
  const list = $(".quote-edit-list", dialog);
  const body = $(".quote-editor-body", dialog);
  const head = $(".quote-edit-head", dialog);
  const context = $(".quote-scroll-context", dialog);
  let frame = 0;
  let closed = false;
  const update = () => {
    frame = 0;
    if (closed || !dialog.open) return;
    const host = getComputedStyle(list).overflowY === "visible" ? body : list;
    const headHeight = head.getBoundingClientRect().height;
    list.style.setProperty("--quote-head-height", `${headHeight}px`);
    // Reserve enough unoccluded space for a quantity field and its label.
    const contextHeight = parseFloat(getComputedStyle(context).getPropertyValue("--quote-context-height"));
    const compact = host.clientHeight < headHeight + contextHeight + 64;
    body.classList.toggle("is-quote-scroll-compact", compact);
    const markers = $$('[data-quote-context]', list);
    context.hidden = compact || !markers.length;
    if (context.hidden) return;
    const edge = context.getBoundingClientRect().bottom + 1;
    let active = markers[0];
    for (const marker of markers) {
      if (marker.getBoundingClientRect().top > edge) break;
      active = marker;
    }
    const label = active.dataset.quoteContext;
    if (context.firstElementChild.textContent !== label) {
      context.firstElementChild.textContent = label;
      context.title = label;
    }
  };
  const refresh = () => { if (!closed && !frame) frame = requestAnimationFrame(update); };
  list.addEventListener("scroll", refresh, { passive: true });
  body.addEventListener("scroll", refresh, { passive: true });
  const observer = new ResizeObserver(refresh);
  [list, body, head].forEach(element => observer.observe(element));
  dialog.addEventListener("close", () => {
    closed = true; cancelAnimationFrame(frame); observer.disconnect();
    list.removeEventListener("scroll", refresh); body.removeEventListener("scroll", refresh);
  }, { once: true });
  return refresh;
}

function autoPriceQuoteItems(items, catalog, currency) {
  const normalizeCode = value => String(value || "").replace(/[^a-z0-9]/gi, "").toUpperCase();
  const products = new Map((catalog.products || []).flatMap(record => [record.id, record.name].map(key => [normalizeCode(key), record])));
  const options = new Map((catalog.options || []).flatMap(record => [record.id, record.code].map(key => [normalizeCode(key), record])));
  const normalPrice = item => {
    const field = currency === "USD" ? "price_usd" : "price_cny";
    let value = item[field];
    if (!item.catalog_price_snapshot && (value === undefined || value === null || value === "")) {
      const map = item.kind === "product" ? products : options;
      const record = [item.source_id, item.code, item.name].map(normalizeCode).filter(Boolean).map(key => map.get(key)).find(Boolean);
      value = currency === "USD" ? record?.price_usd : record?.base_price ?? record?.price;
    }
    const number = Number(value);
    if (number === 0 && !item.catalog_price_snapshot && !isBaseQuoteLine(item)) return null;
    return value !== undefined && value !== null && value !== "" && Number.isFinite(number) && number >= 0 ? Math.round(number * 100) / 100 : null;
  };
  const deviceKey = item => item.parent_device_key || item.device_key || `sequence-${item.device_sequence || 0}`;
  const devices = new Map(items.filter(item => item.kind === "product").map(item => [deviceKey(item), item]));
  const quota = item => {
    if (item.kind !== "option") return null;
    const device = devices.get(deviceKey(item));
    const record = products.get(normalizeCode(device?.source_id));
    const model = [device?.code, device?.source_id, record?.name].map(normalizeCode).map(code => code.replace(/^BOTEN/, "")).find(code => /^(CR318S|CR318H|CR1016|CR518|BT618)$/.test(code));
    const category = item.category_id || options.get(normalizeCode(item.source_id))?.category_id;
    const cap = category === "heui" && ["CR318S", "CR318H", "CR1016"].includes(model) ? 2
      : category === "eui-eup" && ["CR1016", "CR518", "BT618"].includes(model) ? 10 : 0;
    return cap ? {key: JSON.stringify([deviceKey(item), category]), cap} : null;
  };
  // Only rejoin our own split lines, never independent selections or devices.
  const groups = [], byGroup = new Map();
  items.forEach((item, index) => {
    const key = item.auto_price_group && JSON.stringify([deviceKey(item), item.source_id, item.category_id, item.auto_price_group]);
    let group = key && byGroup.get(key);
    if (!group) {
      group = {members: [], index, quantity: 0, free: 0, quota: quota(item), reference: normalPrice(item)};
      groups.push(group);
      if (key) byGroup.set(key, group);
    }
    group.members.push({...item});
    group.quantity += item.quantity;
    group.manual = group.manual || Boolean(item.price_overridden);
  });
  // An incomplete currency price pool cannot be ranked safely. Leave that
  // device/category intact, including prior gifts, rather than grant twice.
  const blockedPools = new Set(groups.filter(group => group.quota && group.reference === null).map(group => group.quota.key));
  const retainedGifts = group => group.members.reduce((sum, item) => sum + (item.auto_price_role === "free" && item.price === 0 ? item.quantity : 0), 0);
  const pools = new Map();
  for (const group of groups) {
    if (!group.quota || blockedPools.has(group.quota.key)) continue;
    if (!pools.has(group.quota.key)) pools.set(group.quota.key, []);
    pools.get(group.quota.key).push(group);
  }
  for (const pool of pools.values()) {
    pool.sort((a, b) => a.reference - b.reference || a.index - b.index);
    // Frozen manual groups keep their actual gifts even if a cheaper selection
    // was added. Those gifts already spend the device's allowance.
    let remaining = Math.max(0, pool[0].quota.cap - pool.filter(group => group.manual).reduce((sum, group) => sum + retainedGifts(group), 0));
    for (const group of pool) {
      group.free = Math.min(remaining, group.quantity - (group.manual ? retainedGifts(group) : 0));
      remaining -= group.free;
    }
  }
  const result = {items: [], matched: 0, missing: 0, manual: 0, free: 0};
  for (const group of groups) {
    if (group.manual || group.reference === null || blockedPools.has(group.quota?.key)) {
      result.items.push(...group.members);
      result.free += retainedGifts(group);
      result[group.manual ? "manual" : "missing"] += group.members.length;
      continue;
    }
    result.matched += 1;
    const original = group.members[0];
    const base = {...original, quantity: group.quantity, price: group.reference, quoted_price: group.reference, reference_price: group.reference, price_pending: false, price_overridden: false};
    if (!group.quota) {
      delete base.auto_price_group;
      delete base.auto_price_role;
      result.items.push(base);
      continue;
    }
    const id = original.auto_price_group || Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
    result.free += group.free;
    if (group.free) result.items.push({...base, line_id: `${id}:free`, auto_price_group: id, auto_price_role: "free", quantity: group.free, price: 0, quoted_price: 0});
    if (group.quantity > group.free) result.items.push({...base, line_id: `${id}:charged`, auto_price_group: id, auto_price_role: "charged", quantity: group.quantity - group.free});
  }
  if (result.items.length > 1000) throw new Error("赠送拆分后超过1000行，请减少报价项目后重试。");
  return result;
}

function repriceQuoteItems(items, catalog, currency) {
  const normalizeCode = value => String(value || "").replace(/[^a-z0-9]/gi, "").toUpperCase();
  const products = new Map((catalog.products || []).flatMap(record => [record.id, record.name].map(key => [normalizeCode(key), record])));
  const options = new Map((catalog.options || []).flatMap(record => [record.id, record.code].map(key => [normalizeCode(key), record])));
  let repriced = 0, manual = 0;
  const resultItems = items.map((item) => {
    if (item.auto_price_role === "free" && item.auto_price_group && !item.price_overridden && !item.price_pending) {
      repriced += 1;
      return { ...item, price: 0, quoted_price: 0 };
    }
    if (item.price_overridden) { manual += 1; return item; }
    const map = item.kind === "product" ? products : options;
    const record = [item.source_id, item.code, item.name].map(normalizeCode).filter(Boolean).map(key => map.get(key)).find(Boolean);
    const captured = currency === "USD" ? item.price_usd : item.price_cny;
    const catalogPrice = currency === "USD" ? record?.price_usd : (item.kind === "product" ? record?.base_price : record?.price);
    const value = item.catalog_price_snapshot ? captured : captured ?? (isBaseQuoteLine(item) ? undefined : catalogPrice);
    const number = value == null || value === "" ? NaN : Number(value);
    if (item.catalog_price_snapshot && !Number.isFinite(number)) {
      return {...item, price:0, quoted_price:0, reference_price:null, price_pending:true};
    }
    if (!Number.isFinite(number) || number < 0) { manual += 1; return item.price_pending ? {...item, reference_price: 0} : item; }
    const rounded = Math.round(number * 100) / 100;
    const previousPrice = currency === "USD" ? item.price_cny : item.price_usd;
    const pending = item.catalog_price_snapshot
      ? Boolean(item.price_pending && previousPrice != null)
      : Boolean(item.price_pending) || (rounded === 0 && !isBaseQuoteLine(item));
    repriced += 1;
    return {
      ...item,
      price: pending ? 0 : rounded,
      quoted_price: pending ? 0 : rounded,
      price_pending: pending,
      reference_price: rounded,
      price_overridden: false,
    };
  });
  return { items: resultItems, repriced, manual };
}

function chooseQuoteSetting(title, content, applyLabel, cancelLabel) {
  const trigger = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "pdf-language-dialog quote-setting-dialog";
  dialog.setAttribute("aria-label", title);
  dialog.innerHTML = `<form method="dialog" class="pdf-language-card">
    <header><h2>${escapeHtml(title)}</h2><button class="icon-button" value="cancel" formnovalidate aria-label="${escapeHtml(cancelLabel)}">×</button></header>
    <div class="quote-setting-content">${content}</div>
    <footer><button class="button button-secondary" value="cancel" formnovalidate>${escapeHtml(cancelLabel)}</button><button class="button button-primary" value="apply">${escapeHtml(applyLabel)}</button></footer>
  </form>`;
  const form = $("form", dialog);
  form.addEventListener("submit", event => {
    const titleInput = form.elements.title;
    if (event.submitter?.value !== "apply" || !titleInput || titleInput.value.trim()) return;
    event.preventDefault();
    titleInput.value = "";
    titleInput.reportValidity();
  });
  document.body.appendChild(dialog);
  return new Promise(resolve => {
    dialog.addEventListener("close", () => {
      const values = dialog.returnValue === "apply" ? Object.fromEntries(new FormData(form)) : null;
      dialog.remove();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      resolve(values);
    }, { once: true });
    dialog.showModal();
  });
}

async function openQuoteEditor({ quoteId = null, quoteVersion = null, configId = null, title, items, currency = "CNY", sourceShareId = null, sourceInquiryId = null, sourceType = "direct", sourceDocumentVersion = null, sourceDocumentId = null, sourceCode = "", customerName = "", customerEmail = "", customerPhone = "", customerAddress = "", customerProfileId = "", customerMode = null, language = "zh", recipientUserId = "", recipientLabel = "", recipientIsInferred = false, recipientLocked = false, pendingRequestKey = "" }, {openCustomerInfo = false} = {}) {
  const pending = readPendingQuoteOperation();
  if (pending && pending.payload.idempotency_key !== pendingRequestKey) {
    await editQuote({ ...pending.payload, id: pending.payload.quote_id, pending_request_key: pending.payload.idempotency_key });
    showToast("已恢复上次保存结果待确认的报价，请先保存并确认该报价后再创建或编辑其他报价。", "error");
    return;
  }
  const opener = document.activeElement;
  let recipientNotice = "";
  if (recipientIsInferred && recipientUserId) {
    try {
      const result = await api(`/api/v1/staff/customers?customer_id=${encodeURIComponent(recipientUserId)}`);
      if (!result.items.some(customer => customer.id === recipientUserId)) {
        recipientUserId = "";
        recipientLabel = "";
        recipientNotice = "来源创建者不是有效客户账号，已保留报价客户资料。可保存和导出；发送前请在客户信息中选择接收账号。";
      }
    } catch (error) {
      showToast(`接收账号核验失败，请重试：${error.message}`, "error");
      return;
    }
  }
  let currentDeviceKey = null;
  let deviceSequence = 0;
  const normalizedItems = canonicalCommerceItems(items || []).map((item, index) => {
    const kind = item.kind || (commerceItemType(item) === "tool" ? "tool" : commerceItemType(item) === "accessory" ? "accessory" : "option");
    const lineId = item.line_id || `line-${crypto.randomUUID?.() || `${Date.now()}-${index}`}`;
    if (kind === "product") {
      deviceSequence = Number(item.device_sequence || deviceSequence + 1);
      currentDeviceKey = item.device_key || `device-${deviceSequence}-${lineId.slice(-8)}`;
    }
    return {
      ...item,
      kind,
      line_id: lineId,
      device_key: kind === "product" ? currentDeviceKey : item.device_key,
      parent_device_key: ["option", "surcharge"].includes(kind) ? (item.parent_device_key || currentDeviceKey) : null,
      device_sequence: ["product", "option", "surcharge"].includes(kind) ? Number(item.device_sequence || deviceSequence) : 0,
      availability: item.availability || "active",
      quantity: toPositiveInteger(item.quantity),
      price: Math.max(0, toFiniteNumber(item.quoted_price ?? item.price)),
      reference_price: item.catalog_price_snapshot && item.reference_price === null ? null
        : Math.max(0, toFiniteNumber(item.reference_price ?? (currency === "USD" ? item.price_usd : item.price_cny) ?? item.price)),
      price_overridden: Boolean(item.price_overridden)
    };
  });
  let displayLanguage = "zh";
  const copy = (zh, en) => displayLanguage === "en" ? en : zh;
  const originalItems = new Map(normalizedItems.map(item => [item.line_id, { ...item }]));
  let localizedItems = null;
  const dialog = document.createElement("dialog");
  dialog.className = "product-dialog quote-editor-dialog";
  dialog.dataset.dynamic = "true";
  dialog.dataset.warnUnsaved = "true";
  dialog.innerHTML = `<form method="dialog" class="dialog-card quote-editor-card">
    <input type="hidden" name="quote_items_state" />
    <header>
      <div><span class="eyebrow">QUOTATION</span><h2 data-quote-en="${quoteId ? "Edit quotation" : "Create quotation"}">${quoteId ? "修改报价" : "创建报价"}</h2></div>
      <div class="quote-window-actions">
        <span class="quote-fullscreen-actions">
          <button class="button button-secondary" type="button" data-quote-setting="title" data-quote-en="Quote title" aria-haspopup="dialog">报价单名称</button>
          <button class="button button-secondary" type="button" data-quote-setting="customer" data-quote-en="Customer info" aria-haspopup="dialog">客户信息</button>
          <button class="button button-secondary" type="button" data-quote-setting="currency" data-quote-en="Currency" aria-haspopup="dialog">选择币种</button>
          <button class="button button-secondary" type="button" data-quote-setting="auto" data-quote-en="Auto-price" aria-haspopup="dialog">自动填价</button>
        </span>
        <button class="button button-secondary" type="button" data-quote-setting="language" data-quote-en="Display language" aria-haspopup="dialog">显示语言</button>
        <button class="button button-secondary quote-fullscreen" type="button" aria-pressed="false">全屏填写</button>
        <button class="icon-button" value="cancel" formnovalidate aria-label="关闭">×</button>
      </div>
    </header>
    <div class="quote-editor-body">
    <div class="quote-editor-meta">
      <div class="quote-primary-row">
        <label class="quote-title-field"><span data-quote-en="Quote title">报价单名称</span><input name="title" autocomplete="off" placeholder="例如：客户 A · CR1016 设备报价" value="${escapeHtml(title || "")}" required /></label>
        <div class="quote-currency-row"><label class="quote-currency-field"><span data-quote-en="Currency">报价货币</span><select name="currency"><option value="CNY" data-quote-en="CNY · Chinese yuan" ${currency === "CNY" ? "selected" : ""}>CNY · 人民币</option><option value="USD" data-quote-en="USD · US dollar" ${currency === "USD" ? "selected" : ""}>USD · 美元</option></select></label><button class="button button-secondary quote-auto-price" type="button" data-quote-en="Auto-price">自动填价</button></div>
      </div>
      <div class="quote-customer-summary">
        <input name="customer_profile_id" type="hidden" value="${escapeHtml(customerProfileId)}" />
        <input name="customer_mode" type="hidden" value="${escapeHtml(customerMode || (sourceType === "share" || sourceType === "inquiry" ? "auto" : "manual"))}" />
        <input name="customer_name" type="hidden" value="${escapeHtml(customerName)}" />
        <input name="customer_email" type="hidden" value="${escapeHtml(customerEmail)}" />
        <input name="customer_phone" type="hidden" value="${escapeHtml(customerPhone)}" />
        <input name="customer_address" type="hidden" value="${escapeHtml(customerAddress)}" />
        <select name="recipient_user_id" hidden><option value="${escapeHtml(recipientUserId)}" selected>${escapeHtml(recipientLabel || customerName || customerEmail || "未选择客户")}</option></select>
        <span class="quote-customer-summary-label" data-quote-en="Customer info">客户信息</span>
        <div class="quote-customer-actions"><button class="button button-secondary quote-customer-search" type="button" data-quote-en="Customer info">客户信息</button><details class="quote-recipient-notice" ${recipientNotice ? "" : "hidden"}><summary aria-label="接收账号提示">!</summary><p>${escapeHtml(recipientNotice)}</p></details></div>
        <div class="quote-customer-summary-value">${renderQuoteCustomerLines(customerName || "尚未填写客户名称", customerPhone, customerEmail)}</div>
      </div>
    </div>
    <p class="quote-editor-error" role="alert" hidden></p>
    <p class="quote-pricing-notice" role="status" hidden></p>
    ${sourceType === "direct" ? `<div class="quote-picker-toolbar">
      <button type="button" class="button button-secondary" data-add-quote-products data-quote-en="Add equipment or products" aria-haspopup="dialog">添加设备或产品</button>
      <button type="button" class="button button-quiet" data-quote-custom data-quote-en="Custom item">自定义项目</button>
    </div>` : `<div class="quote-add-toolbar" aria-label="添加报价项目">
      <label><span data-quote-en="Item type">添加类型</span><select name="quote_add_kind"><option value="option" data-quote-en="Device option">设备可选配置</option><option value="tool" data-quote-en="Service tool">维修工具</option><option value="accessory" data-quote-en="Accessory">设备附件</option><option value="custom" data-quote-en="Custom item">自定义项目</option></select></label>
      <label class="quote-add-device-field"><span data-quote-en="Device">所属设备</span><select name="quote_add_device"></select></label>
      <label class="quote-add-source-field"><span data-quote-en="Select item">选择项目</span><select name="quote_add_source"></select></label>
      <button class="button button-secondary quote-add-item" type="button" data-quote-en="Add">添加</button>
    </div>`}
    <div class="quote-edit-list">
      <div class="quote-edit-head"><span data-quote-en="Product / Configuration">产品 / 配置</span><span data-quote-en="Quantity">数量</span><span data-quote-en="Unit price">单价</span><span data-quote-en="Actions">操作</span></div>
      <div class="quote-scroll-context" aria-label="当前设备与分类" hidden><span></span></div>
      <div id="quote-edit-rows"></div>
    </div>
    </div>
    <footer><div class="quote-total-row"><span data-quote-en="Total">合计</span><strong class="quote-total">0</strong></div><button class="button button-quiet" value="cancel" formnovalidate data-quote-en="Cancel">取消</button><button class="button button-primary" value="save" data-quote-en="Save quotation">保存报价</button></footer>
  </form>`;
  document.body.appendChild(dialog);
  const quoteForm = $("form", dialog);
  const titleInput = quoteForm.elements.title;
  const currencySelect = quoteForm.elements.currency;
  const staticCopy = $$("[data-quote-en]", dialog).map(node => [node, node.textContent]);
  const fullscreenLabel = () => dialog.classList.contains("is-fullscreen")
    ? copy("退出全屏", "Exit fullscreen") : copy("全屏填写", "Fullscreen");
  dialog.addEventListener("cancel", (event) => {
    if (dialog.classList.contains("is-fullscreen")) { event.preventDefault(); setQuoteFullscreen(false); return; }
    event.preventDefault();
    confirmQuoteDiscard(dialog).then((confirmed) => {
      if (confirmed) { dialog.close(); dialog.remove(); }
    });
  });
  dialog.addEventListener("close", () => { if (opener?.isConnected) opener.focus(); }, { once: true });
  const refreshQuoteContext = bindQuoteScrollContext(dialog);
  const fullscreenButton = $(".quote-fullscreen", dialog);
  const listElement = $(".quote-edit-list", dialog);
  const bodyElement = $(".quote-editor-body", dialog);
  const preserveQuoteScroll = (change) => {
    const scrollHost = () => getComputedStyle(listElement).overflowY === "visible" ? bodyElement : listElement;
    const host = scrollHost(), scroll = host.scrollTop;
    const visibleTop = () => Math.max(scrollHost().getBoundingClientRect().top, $(".quote-scroll-context", dialog).getBoundingClientRect().bottom);
    const top = visibleTop();
    const anchor = scroll > 0 ? [...dialog.querySelectorAll(".quote-edit-row")].find(row => row.getBoundingClientRect().bottom > top) : null;
    const offset = anchor ? anchor.getBoundingClientRect().top - top : 0;
    change();
    requestAnimationFrame(() => {
      const nextHost = scrollHost();
      if (nextHost === host) nextHost.scrollTop = scroll;
      else if (anchor) nextHost.scrollTop += anchor.getBoundingClientRect().top - visibleTop() - offset;
      else nextHost.scrollTop = 0;
      refreshQuoteContext();
    });
  };
  const setQuoteFullscreen = (enabled) => {
    preserveQuoteScroll(() => {
      dialog.classList.toggle("is-fullscreen", enabled);
      fullscreenButton.textContent = fullscreenLabel();
      fullscreenButton.setAttribute("aria-pressed", String(enabled));
    });
  };
  fullscreenButton.addEventListener("click", () => setQuoteFullscreen(!dialog.classList.contains("is-fullscreen")));
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && dialog.classList.contains("is-fullscreen")) {
      event.preventDefault(); event.stopPropagation(); setQuoteFullscreen(false);
    }
  });
  quoteForm.addEventListener("invalid", (event) => {
    if (dialog.classList.contains("is-fullscreen") && event.target.name === "title") {
      event.preventDefault();
      openTitleSetting();
    }
  }, true);
  const totalElement = $(".quote-total", dialog);
  const errorElement = $(".quote-editor-error", dialog);
  const setQuoteError = (message = "") => { errorElement.textContent = message; errorElement.hidden = !message; };
  const pricingNotice = $(".quote-pricing-notice", dialog);
  const setPricingNotice = (message = "") => { pricingNotice.textContent = message; pricingNotice.hidden = !message; };
  const markPricingChanged = () => setPricingNotice("数量、项目或币种已变化，请重新自动填价并核对赠送额度；保存以当前显示价格为准。");
  let referenceCatalog = null;
  let referenceRequest = null;
  let referenceReconciled = false;
  const visibleItemField = (item, key) => {
    if (displayLanguage === language || item.kind === "custom") return item[key];
    const original = originalItems.get(item.line_id);
    const translated = localizedItems?.get(item.line_id);
    if (translated && item[key] === original?.[key]) return translated[key] || item[key];
    if (item[key + "_" + displayLanguage]) return item[key + "_" + displayLanguage];
    const record = referenceCatalog?.options?.find(option => option.id === item.source_id);
    if (record && [record[key], record[key + "_en"]].includes(item[key])) return record[displayLanguage === "en" ? key + "_en" : key] || item[key];
    return item[key];
  };
  const itemStateInput = $("[name=quote_items_state]", dialog);
  const syncQuoteItemsFromInputs = () => {
    normalizedItems.forEach((item, index) => {
      const quantityInput = $(`[data-q="qty"][data-i="${index}"]`, dialog);
      const priceInput = $(`[data-q="price"][data-i="${index}"]`, dialog);
      if (quantityInput) item.quantity = toPositiveInteger(quantityInput.value);
      const nameInput = $(`[data-q="name"][data-i="${index}"]`, dialog);
      if (nameInput) item.name = nameInput.value;
      if (priceInput) {
        item.price_pending = priceInput.value === "";
        if (item.kind === "custom") {
          item.price_currency = $("[name=currency]", dialog).value;
        }
        item.price = Math.max(0, toFiniteNumber(priceInput.value));
        item.quoted_price = item.price;
        const automaticPrice = item.auto_price_role === "free" && item.auto_price_group ? 0 : toFiniteNumber(item.reference_price);
        item.price_overridden = item.kind === "custom" || (!item.price_pending &&
          (Boolean(item.price_overridden || item.zero_price_confirmed) || Math.abs(item.price - automaticPrice) >= 0.005));
      }
    });
    itemStateInput.value = JSON.stringify(normalizedItems);
    return normalizedItems.map((item) => ({ ...item }));
  };
  const isLockedQuoteLine = isBaseQuoteLine;
  const pendingQuoteLine = (item) => {
    if (Number(item.price) > 0) return false;
    if (item.price_pending) return true;
    if (item.zero_price_confirmed === true || item.kind === "custom" || (item.kind === "option" && item.auto_price_role === "free" && item.auto_price_group)) return false;
    if (sourceType === "inquiry" || sourceType === "share") return !isLockedQuoteLine(item) || item.reference_price > 0;
    return !isLockedQuoteLine(item) && item.price_pending !== false;
  };
  const quoteDeviceSpecifications = (item) => {
    const original = originalItems.get(item.line_id)?.device_specifications;
    const translated = displayLanguage === language ? null : localizedItems?.get(item.line_id)?.device_specifications;
    const specs = translated && JSON.stringify(original) === JSON.stringify(item.device_specifications)
      ? translated : item.device_specifications || [];
    const labels = { color: copy("外观颜色", "Appearance"), motor: copy("电机", "Motor"),
      power: copy("电源", "Power supply"), voltage: copy("电源", "Power supply"), channel: copy("通道", "Channel") };
    return specs.filter(entry => entry && (entry.value || entry.label))
      .map(entry => `${labels[entry.key] || entry.label || entry.key || copy("配置", "Configuration")}${copy("：", ": ")}${entry["value_" + displayLanguage] || entry.value || "—"}`).join(" · ");
  };
  const quoteDeviceKey = (item) => item.parent_device_key || item.device_key || `sequence-${item.device_sequence || 0}`;
  const orderQuoteDraftItems = () => {
    const order = (item, key) => Number(item[key] ?? Number.MAX_SAFE_INTEGER);
    const ranked = normalizedItems.map((item, index) => ({ item, index }));
    ranked.sort((a, b) => {
      const typeA = commerceItemType(a.item), typeB = commerceItemType(b.item);
      const typeRank = { device_config: 0, standalone_kit: 1, tool: 2, accessory: 3, custom: 4 };
      if (typeA !== typeB) return typeRank[typeA] - typeRank[typeB];
      if (typeA === "custom") return a.index - b.index;
      if (typeA !== "device_config") {
        const model = item => String(item.device_key || item.device_label || item.device || "");
        const byModel = typeA === "standalone_kit" ? model(a.item).localeCompare(model(b.item)) : 0;
        return byModel || compareDetailCatalogItems(a.item, b.item) || a.index - b.index;
      }
      const baseRank = item => item.kind === "product" ? 0 : isLockedQuoteLine(item) ? 1 : 2;
      return order(a.item, "device_sequence") - order(b.item, "device_sequence")
        || baseRank(a.item) - baseRank(b.item)
        || compareDetailCatalogItems(a.item, b.item)
        || a.index - b.index;
    });
    normalizedItems.splice(0, normalizedItems.length, ...ranked.map(entry => entry.item));
  };
  const quoteCategory = (item) => {
    if (isLockedQuoteLine(item) || item.kind === "surcharge") return { key: "base", label: copy("基础配置", "Base configuration") };
    const label = String(visibleItemField(item, "category_name") || item.category_name_en || "").trim();
    return { key: item.category_id ? `category-${item.category_id}` : label ? `name-${label}` : "uncategorized", label: label || copy("未分类配置", "Uncategorized") };
  };
  const quoteAvailabilityMarkup = (item) => item.availability && item.availability !== "active"
    ? `<small data-quote-availability><span class="quote-availability-warning">${item.availability === "inactive" ? copy("已停用", "Inactive") : item.availability === "missing" ? copy("已缺失", "Unavailable") : copy("仅历史快照", "Historical snapshot")}</span></small>` : "";
  const renderQuoteRows = () => {
    const rows = $("#quote-edit-rows", dialog);
    const list = $(".quote-edit-list", dialog);
    const body = $(".quote-editor-body", dialog);
    const scrollTop = list.scrollTop, bodyScrollTop = body.scrollTop;
    const devices = new Map(normalizedItems.filter(item => item.kind === "product").map(item => [quoteDeviceKey(item), item]));
    rows.innerHTML = normalizedItems.length ? normalizedItems.map((item, index) => {
      const type = commerceItemType(item);
      const previous = normalizedItems[index - 1];
      const startsGroup = !previous || commerceItemType(previous) !== type || (type === "device_config" && quoteDeviceKey(previous) !== quoteDeviceKey(item)) || (type === 'standalone_kit' && (previous.device_key !== item.device_key || previous.category_id !== item.category_id));
      const device = devices.get(quoteDeviceKey(item)) || item;
      const model = String((device.kind === "product" ? device.code : "") || device.device_label || device.device || "").replace(/^(?:设备|Device)\s*\d+\s*[·,，:：-]?\s*/i, "");
      const deviceLabel = `${copy("设备", "Device")} ${device.device_sequence || item.device_sequence || 1}${model ? ` · ${model}` : ""}`;
      const groupLabel = type === "standalone_kit" ? [item.device_label
        ? `${copy("单独选购 · 适用于", "Standalone kit · For")} ${item.device_label}` : copy("单独选购", "Standalone kit"),
        visibleItemField(item, "category_name")].filter(Boolean).join(" · ")
        : type === "tool" ? copy("维修工具", "Service tools") : type === "accessory" ? copy("设备附件", "Accessories") : type === "custom" ? copy("自定义项目", "Custom items") : deviceLabel;
      const category = quoteCategory(item);
      const startsCategory = type === "device_config" && (startsGroup || quoteCategory(previous).key !== category.key);
      const context = type === "device_config" ? `${groupLabel} · ${category.label}` : groupLabel;
      const deviceActions = startsGroup && sourceType === "direct" && item.kind === "product";
      const deviceKeyAttr = escapeHtml(item.device_key || "");
      const actions = deviceActions ? `<div class="quote-device-actions">
        <button type="button" class="table-action" data-device-options="${deviceKeyAttr}" aria-haspopup="dialog">${copy("添加选配", "Add options")}</button>
        <button type="button" class="table-action" data-copy-quote-device="${deviceKeyAttr}">${copy("复制设备", "Duplicate device")}</button>
        <button type="button" class="table-action" data-remove-quote-device="${deviceKeyAttr}">${copy("移除设备", "Remove device")}</button>
      </div>` : "";
      const groupHeading = startsGroup ? `<div class="quote-commerce-group-title${deviceActions ? " quote-device-heading" : ""}" data-quote-context="${escapeHtml(context)}"><span role="heading" aria-level="3">${escapeHtml(groupLabel)}</span>${actions}</div>` : "";
      const categoryHeading = startsCategory ? `<div class="quote-category-title" role="heading" aria-level="4" data-quote-context="${escapeHtml(context)}">${escapeHtml(category.label)}</div>` : "";
      const availability = quoteAvailabilityMarkup(item);
      const isFreeLine = item.auto_price_role === "free" && item.auto_price_group;
      const gift = pendingQuoteLine(item) ? `<small class="quote-pending-label">${copy("待报价", "Pending")}</small>` : isFreeLine && Number(item.price) === 0 ? `<small class="quote-gift-label">${copy("赠送", "Included free")}</small>` : "";
      const detail = item.kind === "product" ? quoteDeviceSpecifications(item) : "";
      const itemCode = normalizeCatalogCode(item.code);
      const itemName = catalogDisplayName(visibleItemField(item, "name"), itemCode);
      const lineName = item.kind === "product" ? copy("设备基础价格", "Device base price") : itemName || copy("未命名项目", "Unnamed item");
      const deleteButton = item.kind === "product"
        ? `<button class="table-action" type="button" data-edit-device-basics="${escapeHtml(item.device_key)}" aria-label="${escapeHtml(copy(`修改${deviceLabel}基础配置`, `Edit configuration for ${deviceLabel}`))}">${copy("修改配置", "Edit configuration")}</button>`
        : isLockedQuoteLine(item) ? `<span class="quote-base-lock">${copy("基础配置", "Base configuration")}</span>` : `<button class="table-action danger quote-line-delete" type="button" data-delete-quote-line="${index}" aria-label="${copy("删除", "Remove")} ${escapeHtml(itemName || lineName)}">${copy("删除", "Remove")}</button>`;
      const qtyLabel = copy("数量", "Quantity"), priceLabel = copy("单价", "Unit price");
      return `${groupHeading}${categoryHeading}<div class="quote-edit-row"><div class="quote-item-name">${availability}${itemCode && item.kind !== "product" ? `<small class="catalog-code">${escapeHtml(itemCode)}</small>` : ""}${item.kind === "custom" ? `<input type="text" data-q="name" data-i="${index}" aria-label="${copy("自定义项目名称", "Custom item name")}" placeholder="${copy("例如：运费", "Example: Shipping")}" maxlength="200" required value="${escapeHtml(item.name)}">` : `<strong>${escapeHtml(lineName)}</strong>`}${gift}${detail ? `<span>${escapeHtml(detail)}</span>` : ""}</div><label class="quote-numeric-field"><span>${qtyLabel}</span><input class="quote-qty-input" data-q="qty" data-i="${index}" aria-label="${qtyLabel}" type="number" min="1" step="1" value="${item.quantity}"></label><label class="quote-numeric-field"><span>${priceLabel}</span><input class="quote-price-input" data-q="price" data-i="${index}" aria-label="${priceLabel}" type="number" min="0" step="0.01" value="${pendingQuoteLine(item) ? "" : item.price}"></label><span class="quote-line-action">${deleteButton}</span></div>`;
    }).join("") : `<div class="quote-edit-empty">${copy("暂无可报价项目，请添加项目后保存。", "Add at least one item before saving the quotation.")}</div>`;
    itemStateInput.value = JSON.stringify(normalizedItems);
    list.scrollTop = scrollTop; body.scrollTop = bodyScrollTop;
    refreshQuoteContext();
  };
  const productLines = () => normalizedItems.filter((item) => item.kind === "product");
  const deviceLabelAtSequence = (label, sequence) => String(label || "").replace(/^(设备|Device)\s*\d+\b/i, (_, prefix) => `${prefix} ${sequence}`);
  const updateAddSelectors = () => {
    if (sourceType === "direct") return;
    const kind = $("[name=quote_add_kind]", dialog).value;
    const addToolbar = $(".quote-add-toolbar", dialog);
    const deviceField = $(".quote-add-device-field", dialog);
    const deviceSelect = $("[name=quote_add_device]", dialog);
    const selectedDeviceId = deviceSelect.value;
    const sourceSelect = $("[name=quote_add_source]", dialog);
    const selectedSourceId = sourceSelect.value;
    const products = productLines();
    deviceField.hidden = kind !== "option";
    $(".quote-add-source-field", dialog).hidden = kind === "custom";
    if (kind === "custom") return;
    addToolbar.classList.toggle("has-device", kind === "option");
    deviceSelect.innerHTML = products.map((item) => {
      const model = String(item.code || item.device_label || item.name || "").replace(/^(?:设备|Device)\s*\d+\s*[·,，:：-]?\s*/i, "");
      return `<option value="${escapeHtml(item.device_key)}">${escapeHtml(`${copy("设备", "Device")} ${item.device_sequence}${model ? ` · ${model}` : ""}`)}</option>`;
    }).join("");
    if (products.some(item => item.device_key === selectedDeviceId)) deviceSelect.value = selectedDeviceId;
    if (!referenceCatalog) {
      sourceSelect.innerHTML = `<option value="">${copy("正在读取目录…", "Loading catalog…")}</option>`;
      return;
    }
    let candidates = referenceCatalog.options || [];
    if (kind === "option") {
      const target = products.find((item) => item.device_key === deviceSelect.value) || products[0];
      candidates = candidates.filter((item) => item.catalog_type === "optional" && !["motor", "voltage", "channel"].includes(item.category_id) && item.product_ids?.includes(target?.source_id));
    } else {
      candidates = candidates.filter((item) => item.catalog_type === (kind === "tool" ? "tools" : "accessories"));
    }
    sourceSelect.innerHTML = candidates.length
      ? `<option value="">${copy("请选择", "Select an item")}</option>${candidates.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml([item.code, copy(item.name, item.name_en || item.name)].filter(Boolean).join(" · "))}</option>`).join("")}`
      : `<option value="">${copy("暂无可添加项目", "No items available")}</option>`;
    if (selectedSourceId && candidates.some((item) => String(item.id) === selectedSourceId)) sourceSelect.value = selectedSourceId;
  };
  const ensureReferenceCatalog = async () => {
    if (!referenceCatalog) {
      referenceRequest ||= api("/api/v1/staff/reference-prices").finally(() => { referenceRequest = null; });
      referenceCatalog = await referenceRequest;
    }
    if (!referenceReconciled) {
      syncQuoteItemsFromInputs();
      const productAvailability = referenceCatalog.product_availability || {};
      const optionAvailability = referenceCatalog.option_availability || {};
      const rowNames = $$("#quote-edit-rows .quote-item-name", dialog);
      normalizedItems.forEach((item, index) => {
        const sourceId = String(item.source_id || "");
        const states = item.kind === "product" ? productAvailability : optionAvailability;
        item.availability = sourceId ? states[sourceId] || "missing" : "snapshot_only";
        const rowName = rowNames[index];
        if (!rowName) return;
        rowName.querySelector("[data-quote-availability]")?.remove();
        rowName.insertAdjacentHTML("afterbegin", quoteAvailabilityMarkup(item));
        if (displayLanguage !== language && item.kind !== "custom" && item.kind !== "product") {
          rowName.querySelector("strong").textContent = catalogDisplayName(visibleItemField(item, "name"), normalizeCatalogCode(item.code)) || copy("未命名项目", "Unnamed item");
        }
      });
      referenceReconciled = true;
      itemStateInput.value = JSON.stringify(normalizedItems);
      refreshQuoteContext();
    }
    updateAddSelectors();
    return referenceCatalog;
  };
  const loadRecipients = async (query = "") => {
    const [accounts, profiles] = await Promise.all([
      api(`/api/v1/staff/customers?query=${encodeURIComponent(query)}`),
      api(`/api/v1/staff/customer-profiles?query=${encodeURIComponent(query)}`)
    ]);
    const profileRecords = (profiles.items || []).map((profile) => ({
      kind: "profile", id: `profile:${profile.id}`, profileId: profile.id, recipientId: profile.linked_user_id || "",
      display_name: profile.display_name, email: profile.email, phone: profile.phone, address: profile.address, version: profile.version
    }));
    const accountRecords = (accounts.items || []).map((account) => ({
      kind: "account", id: `account:${account.id}`, profileId: "", recipientId: account.id,
      display_name: account.display_name, email: account.email, phone: account.phone_e164 || account.phone, phone_e164: account.phone_e164, phone_country: account.phone_country, address: account.address || ""
    }));
    return [...profileRecords, ...accountRecords];
  };
  const openRecipientPicker = async (trigger) => {
    const picker = document.createElement("dialog");
    picker.className = "share-dialog quote-customer-picker";
    picker.setAttribute("aria-labelledby", "quote-customer-dialog-title");
    const fields = ["name", "phone", "email", "address"];
    let selectedId = $("[name=recipient_user_id]", dialog).value;
    let selectedProfileId = $("[name=customer_profile_id]", dialog).value;
    let selectedProfileVersion = null;
    let pickerBusy = false;
    let selectedLabel = $("[name=recipient_user_id]", dialog).selectedOptions[0]?.textContent || "";
    const initial = Object.fromEntries(fields.map((key) => [key, $(`[name=customer_${key}]`, dialog).value]));
    picker.innerHTML = `<form method="dialog" class="share-dialog-card quote-customer-picker-card"><header><div><span class="eyebrow">CUSTOMER</span><h2 id="quote-customer-dialog-title">客户信息</h2><p>搜索后应用资料；报价内修改不会覆盖已注册客户账号。</p></div><button class="icon-button" value="cancel" formnovalidate aria-label="关闭">×</button></header><div class="quote-customer-picker-body"><label class="quote-customer-picker-search"><span>搜索客户</span><input name="customer_query" type="search" autocomplete="off" placeholder="姓名、邮箱或手机号…" /></label><div class="quote-customer-picker-results" aria-live="polite"><div class="empty">输入姓名、电话或邮箱后显示匹配客户</div></div><div class="quote-customer-binding"><span class="quote-customer-binding-label"></span><label class="quote-customer-manual-toggle"><input name="manual_customer" type="checkbox" /><span>手动填写本次报价信息</span></label></div><div class="quote-customer-manual-fields">${fields.map((key) => `<label><span>${({ name: "姓名", phone: "电话", email: "邮箱", address: "地址" })[key]}</span>${key === "address" ? `<textarea name="manual_address" maxlength="500" rows="2" autocomplete="street-address">${escapeHtml(initial[key])}</textarea>` : `<input name="manual_${key}" type="${key === "email" ? "email" : key === "phone" ? "tel" : "text"}" maxlength="${key === "name" ? 100 : key === "email" ? 254 : 100}" autocomplete="${key === "phone" ? "tel" : key}" ${key === "email" ? 'spellcheck="false"' : ""} value="${escapeHtml(initial[key])}" ${key === "name" ? "required" : ""} />`}</label>`).join("")}</div><p class="quote-customer-feedback" role="status" aria-live="polite"></p></div><footer><button class="button button-secondary" type="button" data-save-customer-profile>保存客户资料</button><button class="button button-secondary" value="cancel" formnovalidate>取消</button><button class="button button-primary" value="apply">应用</button></footer></form>`;
    picker.querySelector(".quote-customer-manual-toggle").remove();
    if (displayLanguage === "en") {
      $("#quote-customer-dialog-title", picker).textContent = "Customer info";
      $("header p", picker).textContent = "Changes apply to this quotation only.";
      $("header .icon-button", picker).setAttribute("aria-label", "Close");
      $(".quote-customer-picker-search > span", picker).textContent = "Search customers";
      $("[name=customer_query]", picker).placeholder = "Name, phone or email";
      for (const [key, label] of Object.entries({ name: "Name", phone: "Phone", email: "Email", address: "Address" })) {
        $("[name=manual_" + key + "]", picker).previousElementSibling.textContent = label;
      }
      $("footer [value=cancel]", picker).textContent = "Cancel";
      $("footer [value=apply]", picker).textContent = "Apply";
      $("[data-save-customer-profile]", picker).textContent = "Save customer profile";
    }
    const switcher = document.createElement("fieldset");
    switcher.className = "quote-customer-modes";
    const autoAvailable = (sourceType === "share" && Boolean(sourceShareId)) || (sourceType === "inquiry" && Boolean(sourceInquiryId));
    switcher.innerHTML = `<legend>${copy("填写方式", "Entry method")}</legend><div role="radiogroup" aria-label="${copy("客户信息填写方式", "Customer details entry method")}">${[["auto", copy("自动", "Auto")], ["search", copy("搜索", "Search")], ["manual", copy("手动", "Manual")]].map(([value, label]) => `<label><input type="radio" name="customer_mode" value="${value}" ${value === "auto" && !autoAvailable ? "disabled" : ""}><span>${label}</span></label>`).join("")}</div>${autoAvailable ? "" : `<small class="quote-customer-source-note">${copy("没有可读取的询价或分享来源，自动填写不可用；已保存的报价客户信息不会因此改变。", "No inquiry or share is available to fill these details.")}</small>`}`;
    picker.querySelector(".quote-customer-picker-body").prepend(switcher);
    if (recipientNotice && !selectedId && dialog.classList.contains("is-fullscreen")) {
      const notice = document.createElement("p");
      notice.className = "quote-customer-feedback";
      notice.textContent = copy(recipientNotice, "The source creator has no valid customer account. You can save or export the quotation. Select a customer account before sending.");
      switcher.after(notice);
    }
    document.body.appendChild(picker);
    const input = $('[name="customer_query"]', picker);
    // Match the quote API limits; selecting an account does not relax them.
    for (const [key, limit] of Object.entries({ name: 200, email: 200, phone: 80, address: 500 })) {
      $(`[name=manual_${key}]`, picker).maxLength = limit;
    }
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") event.preventDefault();
    });
    const results = $(".quote-customer-picker-results", picker);
    const readDraft = () => Object.fromEntries(fields.map((key) => [key, $(`[name=manual_${key}]`, picker).value]));
    const profileDraft = () => { const values = readDraft(); return {display_name: values.name, email: values.email, phone: values.phone, address: values.address, linked_user_id: selectedId || null}; };
    const pickerFeedback = $(".quote-customer-feedback[role=status]", picker);
    const validatePicker = (forQuote = false) => {
      const invalid = validateProfileDraft(profileDraft(), forQuote);
      fields.forEach(key => { const input = $(`[name=manual_${key}]`, picker); input.removeAttribute("aria-invalid"); input.parentElement.querySelector(".field-error")?.remove(); });
      if (!invalid) return true;
      pickerFeedback.textContent = invalid.message;
      const input = $(`[name=manual_${invalid.field === "display_name" ? "name" : invalid.field}]`, picker);
      input.setAttribute("aria-invalid", "true"); input.focus();
      const error = document.createElement("small"); error.className = "field-error"; error.textContent = invalid.message; input.parentElement.appendChild(error);
      return false;
    };
    const lockedPickerAction = async action => {
      if (pickerBusy) return;
      pickerBusy = true;
      const controls = [...picker.querySelectorAll("input, textarea, button")].map(control => [control, control.disabled]);
      controls.forEach(([control]) => { control.disabled = true; });
      try { await action(); } catch (error) { pickerFeedback.textContent = error.message || "客户资料读取失败，请重试"; }
      finally { controls.forEach(([control, disabled]) => { control.disabled = disabled; }); pickerBusy = false; }
    };
    picker.addEventListener("cancel", event => { if (pickerBusy) event.preventDefault(); });
    const resolveSelectedProfile = async () => selectedProfileId
      ? api(`/api/v1/staff/customer-profiles/${encodeURIComponent(selectedProfileId)}`)
      : selectedId ? (await api(`/api/v1/staff/customer-profiles?linked_user_id=${encodeURIComponent(selectedId)}`)).items[0] : null;
    const reconcileProfile = async current => {
      if (!current) return true;
      const draft = profileDraft();
      const choice = profileValuesEqual(current, draft) ? "keep" : await reviewCustomerProfile(current, draft);
      if (!picker.open || !["load", "keep"].includes(choice)) return false;
      selectedProfileId = current.id; selectedProfileVersion = current.version;
      selectedId = current.linked_user_id || "";
      if (choice === "load") fields.forEach(key => { $(`[name=manual_${key}]`, picker).value = current[key === "name" ? "display_name" : key] || ""; });
      updateBinding();
      return true;
    };
    let mode = $("[name=customer_mode]", dialog).value;
    if (mode === "auto" && !autoAvailable) mode = "manual";
    const emptyDraft = () => ({ values: { name: "", phone: "", email: "", address: "" }, recipientId: "", profileId: "", version: null, label: "" });
    const modeDrafts = { auto: emptyDraft(), search: emptyDraft(), manual: emptyDraft() };
    modeDrafts[mode] = {
      values: { ...initial }, recipientId: mode === "manual" ? "" : selectedId,
      profileId: mode === "manual" ? "" : selectedProfileId,
      version: mode === "manual" ? null : selectedProfileVersion,
      label: mode === "manual" ? "" : selectedLabel
    };
    if (mode === "manual") { selectedId = ""; selectedProfileId = ""; selectedProfileVersion = null; selectedLabel = ""; }
    let autoLoaded = mode === "auto";
    let modeGeneration = 0;
    let baseline = JSON.stringify(readDraft());
    const setManualEditable = () => {
      fields.forEach((key) => { $(`[name=manual_${key}]`, picker).readOnly = mode !== "manual"; });
      picker.classList.toggle("is-manual", mode === "manual");
      picker.querySelector(".quote-customer-picker-search").hidden = mode !== "search";
      picker.querySelector(".quote-customer-picker-results").hidden = mode !== "search";
      picker.querySelector("[data-save-customer-profile]").hidden = mode !== "manual";
      picker.querySelector(`.quote-customer-modes input[value="${mode}"]`).checked = true;
    };
    const updateBinding = () => {
      $(".quote-customer-binding-label", picker).textContent = selectedId ? `接收账号：${selectedLabel}` : "未绑定账号，仅可保存和导出 PDF";
    };
    const loadSourceDraft = async (generation) => {
      if (autoLoaded || !autoAvailable) return;
      pickerFeedback.textContent = "正在读取来源单据保存的客户信息…";
      const applyButton = picker.querySelector('button[value="apply"]');
      applyButton.disabled = true;
      try {
        const source = sourceType === "inquiry"
          ? await api(`/api/v1/staff/inquiries/${encodeURIComponent(sourceInquiryId)}`)
          : await api(`/api/v1/staff/shares/${encodeURIComponent(sourceCode)}/preview`);
        const values = sourceType === "inquiry"
          ? { name: source.customer_name_snapshot || "", phone: source.customer_phone_snapshot || "", email: source.customer_email_snapshot || "", address: source.customer_address_snapshot || "" }
          : { name: source.customer_name || source.sender_name || "", phone: source.customer_phone || source.sender_phone || "", email: source.customer_email || source.sender_email || "", address: source.customer_address || "" };
        if (!values.name) throw new Error("来源客户信息不可用，请改用搜索或手动填写。");
        const accountId = source.created_by || "";
        const accounts = accountId ? await api(`/api/v1/staff/customers?customer_id=${encodeURIComponent(accountId)}`) : { items: [] };
        if (!picker.open || mode !== "auto" || generation !== modeGeneration) return;
        const account = (accounts.items || []).find(customer => customer.id === accountId);
        selectedId = account?.id || "";
        selectedLabel = account?.display_name || values.name;
        selectedProfileId = ""; selectedProfileVersion = null;
        fields.forEach(key => { $(`[name=manual_${key}]`, picker).value = values[key] || ""; });
        modeDrafts.auto = { values: { ...values }, recipientId: selectedId, profileId: "", version: null, label: selectedLabel };
        autoLoaded = true;
        baseline = JSON.stringify(readDraft());
        pickerFeedback.textContent = "已读取来源单据保存的客户信息。";
        updateBinding();
      } catch (error) {
        if (picker.open && mode === "auto" && generation === modeGeneration)
          pickerFeedback.textContent = error.message || "来源客户信息不可用，请改用搜索或手动填写。";
      } finally {
        if (picker.open && mode === "auto" && generation === modeGeneration) applyButton.disabled = false;
      }
    };
    switcher.addEventListener("change", (event) => {
      if (pickerBusy || event.target.name !== "customer_mode") return;
      modeDrafts[mode] = { values: readDraft(), recipientId: selectedId, profileId: selectedProfileId, version: selectedProfileVersion, label: selectedLabel };
      mode = event.target.value;
      const generation = ++modeGeneration;
      const draft = modeDrafts[mode];
      fields.forEach(key => { $(`[name=manual_${key}]`, picker).value = draft.values[key] || ""; });
      selectedId = draft.recipientId; selectedProfileId = draft.profileId;
      selectedProfileVersion = draft.version; selectedLabel = draft.label;
      ++searchVersion; clearTimeout(searchTimer);
      baseline = JSON.stringify(readDraft());
      setManualEditable(); updateBinding();
      if (mode === "search" && input.value.trim()) void search();
      if (mode === "auto") void loadSourceDraft(generation);
    });
    setManualEditable();
    updateBinding();
    let records = [];
    let searchVersion = 0;
    let searchTimer;
    const renderResults = () => {
      results.innerHTML = records.length ? records.map((customer) => `<button type="button" class="quote-customer-result" data-customer-id="${escapeHtml(customer.id)}"><span><strong>${escapeHtml(customer.display_name || customer.email || customer.phone || "未命名客户")} · ${customer.kind === "profile" ? "我的资料" : "注册客户"}</strong><small>${escapeHtml(customer.phone || "—")}</small><small>${escapeHtml(customer.email || "—")}</small></span><b aria-hidden="true">应用</b></button>`).join("") : '<div class="empty">没有找到匹配客户</div>';
    };
    const search = async () => {
      const query = input.value.trim();
      if (!query) {
        records = [];
        results.innerHTML = '<div class="empty">输入姓名、电话或邮箱后显示匹配客户</div>';
        return;
      }
      const version = ++searchVersion;
      results.innerHTML = '<div class="empty">正在搜索…</div>';
      try { const found = await loadRecipients(query); if (version !== searchVersion || !picker.open || mode !== "search") return; records = found; renderResults(); }
      catch (error) { if (version === searchVersion && picker.open) results.innerHTML = `<div class="empty">${escapeHtml(error.message || "客户读取失败，请重新搜索")}</div>`; }
    };
    input.addEventListener("input", () => { ++searchVersion; records = []; results.innerHTML = '<div class="empty">正在搜索…</div>'; clearTimeout(searchTimer); searchTimer = setTimeout(search, 250); });
    results.addEventListener("click", async (event) => {
      if (pickerBusy || mode !== "search") return;
      const button = event.target.closest("[data-customer-id]");
      if (!button) return;
      const customer = records.find((item) => String(item.id) === button.dataset.customerId);
      if (!customer) return;
      await lockedPickerAction(async () => {
      if (JSON.stringify(readDraft()) !== baseline && !await confirmAction("更换客户", "将替换当前填写的姓名、电话、邮箱和地址。", "替换")) return;
      if (!picker.open) return;
      selectedId = customer.recipientId || "";
      selectedProfileId = customer.profileId || "";
      selectedProfileVersion = customer.version || null;
      selectedLabel = customer.display_name || customer.name || customer.email || customer.phone || "未命名客户";
      const values = { name: selectedLabel, phone: customer.phone_e164 || customer.phone || "", email: customer.email || "", address: customer.address || "" };
      fields.forEach((key) => { $(`[name=manual_${key}]`, picker).value = values[key]; });
      baseline = JSON.stringify(readDraft());
      setManualEditable();
      updateBinding();
      if (!selectedProfileId && selectedId) await reconcileProfile(await resolveSelectedProfile());
      });
    });
    $('[data-save-customer-profile]', picker).addEventListener("click", async (event) => {
      if (pickerBusy || mode !== "manual" || !validatePicker()) return;
      await lockedPickerAction(async () => {
        try {
          const draft = { ...profileDraft(), linked_user_id: null };
          const profile = selectedProfileId
            ? await api(`/api/v1/staff/customer-profiles/${encodeURIComponent(selectedProfileId)}`, { method: "PUT", body: JSON.stringify({...draft, version: selectedProfileVersion}) })
            : await api("/api/v1/staff/customer-profiles", { method: "POST", body: JSON.stringify(draft) });
          selectedProfileId = profile.id;
          selectedProfileVersion = profile.version;
          pickerFeedback.textContent = "已保存到我的客户资料。点击应用后才会写入本次报价。";
        } catch (error) {
          pickerFeedback.textContent = error.message || "客户资料保存失败";
          if (error.status === 409) {
            const current = await resolveSelectedProfile();
            if (current && await reconcileProfile(current)) pickerFeedback.textContent = "资料已更新，请核对后重试。";
          }
        }
      });
    });
    $("form", picker).addEventListener("submit", (event) => {
      if (pickerBusy) { event.preventDefault(); return; }
      if (event.submitter?.value !== "apply") return;
      event.preventDefault();
      if (!validatePicker(true)) return;
      if (recipientLocked && selectedId !== (recipientUserId || "")) {
        pickerFeedback.textContent = copy("已发送报价如需更换收件人，请复制为新报价。", "Copy this sent quotation to change its recipient.");
        return;
      }
      const values = Object.fromEntries(Object.entries(readDraft()).map(([key, value]) => [key, value.trim()]));
      if (!values.name) { $(".quote-customer-feedback", picker).textContent = "请填写客户姓名。"; $('[name=manual_name]', picker).focus(); return; }
      fields.forEach((key) => { $(`[name=customer_${key}]`, dialog).value = values[key]; });
      $("[name=customer_profile_id]", dialog).value = selectedProfileId;
      $("[name=customer_mode]", dialog).value = mode;
      $("[name=recipient_user_id]", dialog).innerHTML = `<option value="${escapeHtml(selectedId)}" selected>${escapeHtml(selectedLabel || "手动客户")}</option>`;
      const notice = $(".quote-recipient-notice", dialog);
      notice.hidden = !recipientNotice || Boolean(selectedId);
      if (notice.hidden) notice.open = false;
      $(".quote-customer-summary", dialog).classList.toggle("is-manual", !selectedId);
      $(".quote-customer-summary-value", dialog).innerHTML = renderQuoteCustomerLines(values.name, values.phone, values.email);
      setQuoteError(); picker.close("apply");
    });
    picker.addEventListener("close", () => { clearTimeout(searchTimer); ++searchVersion; picker.remove(); trigger.focus({ preventScroll: true }); }, { once: true });
    picker.showModal();
    if (window.matchMedia("(min-width: 701px)").matches) requestAnimationFrame(() => (mode === "search" ? input : picker.querySelector(`.quote-customer-modes input[value="${mode}"]`)).focus());
    if (mode === "search") await search();
  };
  const collectQuoteItems = () => syncQuoteItemsFromInputs();
  const updateTotal = () => {
    const total = collectQuoteItems().reduce((sum, item) => sum + item.price * item.quantity, 0);
    const selectedCurrency = $("[name=currency]", dialog).value;
    const hasPending = normalizedItems.some(pendingQuoteLine);
    totalElement.textContent = hasPending ? copy("待报价", "Pending") : `${selectedCurrency} ${formatNumber(total, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return total;
  };
  let previousCurrency = currencySelect.value;
  const currencyWarning = () => copy("切换币种会清空自定义项目单价，需要重新核价。", "Changing currency clears custom item prices. Review and enter them again.");
  const needsCurrencyWarning = () => normalizedItems.some(item => item.kind === "custom" && !item.price_pending);
  let currencyChanging = false;
  const applyCurrency = async targetCurrency => {
    currencySelect.value = previousCurrency;
    if (targetCurrency === previousCurrency || currencyChanging) return;
    currencyChanging = true;
    try {
      const catalog = await ensureReferenceCatalog();
      if (!dialog.open) return;
      syncQuoteItemsFromInputs();
      const result = repriceQuoteItems(normalizedItems, catalog, targetCurrency);
      previousCurrency = targetCurrency;
      currencySelect.value = targetCurrency;
      for (const line of result.items.filter(item => item.kind === "custom")) {
        Object.assign(line, { price: 0, quoted_price: 0, price_pending: true, price_currency: targetCurrency });
      }
      normalizedItems.splice(0, normalizedItems.length, ...result.items);
      renderQuoteRows();
      updateTotal();
      setPricingNotice(copy(
        `币种已切换：${result.repriced} 行已按目录参考价重算，${result.manual} 行手动价格保留，请逐行核对后保存。`,
        `Currency changed: ${result.repriced} prices recalculated, ${result.manual} manual prices kept. Review before saving.`));
    } finally {
      currencyChanging = false;
    }
  };
  dialog.addEventListener("input", (event) => {
    setQuoteError();
    if (event.target.matches('[data-q="qty"]')) markPricingChanged();
    if (event.target === currencySelect) {
      if (currencySelect.value !== previousCurrency && needsCurrencyWarning() && !window.confirm(currencyWarning())) {
        currencySelect.value = previousCurrency;
      } else {
        applyCurrency(currencySelect.value).catch(error => setQuoteError(error.message));
      }
      return;
    }
    if (event.target.matches('[data-q="price"]')) {
      const item = normalizedItems[Number(event.target.dataset.i)];
      if (event.target.value !== "" && Number(event.target.value) === 0) item.zero_price_confirmed = true;
      else delete item.zero_price_confirmed;
      const row = event.target.closest('.quote-edit-row');
      const blank = event.target.value === "";
      const badge = row.querySelector('.quote-gift-label');
      if (badge) badge.hidden = blank || Number(event.target.value) !== 0;
      let pending = row.querySelector('.quote-pending-label');
      if (blank && !pending) {
        pending = document.createElement("small");
        pending.className = "quote-pending-label";
        pending.textContent = copy("待报价", "Pending");
        row.querySelector(".quote-item-name").append(pending);
      }
      if (pending) pending.hidden = !blank;
    }
    updateTotal();
  });
  dialog.addEventListener("change", updateTotal);
  const refreshDirectItems = () => {
    orderQuoteDraftItems();
    markPricingChanged();
    renderQuoteRows();
    updateTotal();
    setQuoteError();
  };
  const addCustomItem = () => {
    syncQuoteItemsFromInputs();
    normalizedItems.push({kind:"custom", line_id:`line-${quoteDraftKey()}`, name:"", quantity:1, price:0, price_pending:false, price_overridden:true});
    markPricingChanged();
    renderQuoteRows();
    updateTotal();
    $$('[data-q="name"]', dialog).at(-1)?.focus();
  };
  const requestCatalogLines = body => api("/api/v1/staff/quote-catalog/lines", {method:"POST", body:JSON.stringify(body)});
  let openingPicker = false;
  const openProductPicker = async (trigger, targetDeviceKey = null) => {
    if (openingPicker || currencyChanging) return;
    openingPicker = true;
    try {
      const catalog = await ensureReferenceCatalog();
      if (!dialog.open) return;
      const devices = productLines().map(device => ({...device, optional_config_ids: normalizedItems
        .filter(line => line.kind === "option" && line.parent_device_key === device.device_key).map(line => line.source_id)}));
      const session = quoteCatalogSession({catalog, devices, currency:currencySelect.value, language, requestLines:requestCatalogLines});
      await window.openQuoteProductPicker({
        catalog, devices, currency:currencySelect.value, lang:displayLanguage, targetDeviceKey,
        loadProduct:id => api(`/api/v1/products/${encodeURIComponent(id)}/snapshot?lang=${displayLanguage}`),
        previewDevice:session.previewDevice,
        onApply:async selections => {
          const next = await session.apply(syncQuoteItemsFromInputs(), selections);
          if (!dialog.open) return;
          normalizedItems.splice(0, normalizedItems.length, ...next);
          refreshDirectItems();
        },
      });
    } catch (error) {
      if (dialog.open) setQuoteError(error.message || copy("产品目录读取失败，请重试。", "Could not load the catalog. Try again."));
    } finally {
      openingPicker = false;
      if (dialog.open && !document.querySelector(".quote-product-picker[open]")) {
        const restore = targetDeviceKey ? $$("[data-device-options]", dialog).find(b => b.dataset.deviceOptions === targetDeviceKey) : trigger;
        restore?.focus({preventScroll:true});
      }
    }
  };
  $("[data-add-quote-products]", dialog)?.addEventListener("click", event => openProductPicker(event.currentTarget));
  $("[data-quote-custom]", dialog)?.addEventListener("click", addCustomItem);
  $("[name=quote_add_kind]", dialog)?.addEventListener("change", updateAddSelectors);
  $("[name=quote_add_device]", dialog)?.addEventListener("change", updateAddSelectors);
  $(".quote-add-item", dialog)?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    try {
      await runButtonAction(button, "添加中…", async () => {
        syncQuoteItemsFromInputs();
        const kind = $("[name=quote_add_kind]", dialog).value;
        if (kind === "custom") {
          addCustomItem();
          return;
        }
        const selectedSourceId = $("[name=quote_add_source]", dialog).value;
        const catalog = await ensureReferenceCatalog();
        const sourceId = selectedSourceId || $("[name=quote_add_source]", dialog).value;
        const record = (catalog.options || []).find((item) => item.id === sourceId);
        if (!record) { setQuoteError("请选择需要添加的有效目录项目。"); return; }
        const expectedCatalogType = kind === "tool" ? "tools" : kind === "accessory" ? "accessories" : "optional";
        if (record.catalog_type !== expectedCatalogType) { setQuoteError("所选项目与添加类型不一致，请重新选择。"); return; }
        markPricingChanged();
        const selectedCurrency = $("[name=currency]", dialog).value;
        const referencePrice = Math.max(0, toFiniteNumber(selectedCurrency === "USD" ? record.price_usd : record.price));
        const existing = normalizedItems.find((item) => item.kind === kind && item.source_id === record.id && (kind !== "option" || item.parent_device_key === $("[name=quote_add_device]", dialog).value));
        if (existing && ["tool", "accessory"].includes(kind)) {
          existing.quantity += 1;
          renderQuoteRows();
          updateTotal();
          showToast("该项目已存在，数量已增加 1");
          return;
        }
        if (existing) { setQuoteError("该设备已经包含这个配置。"); return; }
        const lineId = `line-${crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`}`;
        const name = language === "en" ? record.name_en || record.name : record.name;
        const newItem = {
          kind, line_id: lineId, source_id: record.id, image_path: record.image_path || "", code: record.code || "", name: name || record.code || "未命名项目",
          quantity: 1, price: referencePrice, quoted_price: referencePrice, reference_price: referencePrice,
          price_cny: Math.max(0, toFiniteNumber(record.price)), price_usd: Math.max(0, toFiniteNumber(record.price_usd)),
          price_overridden: false, availability: "active", category_id: record.category_id,
          category_name: language === "en" ? record.category_name_en || "" : record.category_name || "",
          category_name_en: record.category_name_en || "",
          category_sort_order: record.category_sort_order, sort_order: record.sort_order,
        };
        if (kind === "option") {
          const parentKey = $("[name=quote_add_device]", dialog).value;
          const parent = productLines().find((item) => item.device_key === parentKey);
          if (!parent) { setQuoteError("当前报价没有可关联的设备。"); return; }
          newItem.parent_device_key = parentKey;
          newItem.device_sequence = parent.device_sequence;
          newItem.device_label = parent.device_label || parent.code || parent.name;
          normalizedItems.push(newItem);
        } else {
          newItem.device_label = kind === "tool" ? "维修工具" : "设备附件";
          normalizedItems.push(newItem);
        }
        orderQuoteDraftItems();
        renderQuoteRows();
        updateAddSelectors();
        updateTotal();
        showToast("项目已添加，保存报价后生效");
      });
    } catch (error) { setQuoteError(error.message || "添加项目失败"); }
  });
  const removeQuoteDevice = async device => {
    const key = device.device_key;
    if (!key || !normalizedItems.includes(device)) return false;
    const group = normalizedItems.filter(item => item === device ||
      (["option", "surcharge"].includes(item.kind) && item.parent_device_key === key));
    const count = group.length - 1;
    if (!await confirmAction(copy("移除设备", "Remove device"), copy(
      `移除设备 ${device.device_sequence} · ${device.code} 及其 ${count} 条配置或费用明细？仅影响当前报价，保存后生效。`,
      `Remove device ${device.device_sequence} · ${device.code} and its ${count} associated lines? Only this quote changes when saved.`), copy("移除设备", "Remove device"))) return false;
    const remaining = normalizedItems.filter(item => !group.includes(item));
    normalizedItems.splice(0, normalizedItems.length, ...remaining);
    const positions = new Map(productLines().map((p, index) => [p.device_key, index + 1]));
    normalizedItems.forEach(item => {
      const position = positions.get(item.kind === "product" ? item.device_key : item.parent_device_key);
      if (position) {
        item.device_sequence = position;
        item.device_label = deviceLabelAtSequence(item.device_label, position);
      }
    });
    refreshDirectItems();
    updateAddSelectors();
    return true;
  };
  const focusQuoteAdd = () => $("[data-add-quote-products], [name=quote_add_kind]", dialog)?.focus({preventScroll:true});
  const editDeviceBasics = async (deviceKey) => {
    syncQuoteItemsFromInputs();
    const product = productLines().find(item => item.device_key === deviceKey);
    if (!product?.source_id) { setQuoteError("该设备缺少目录编号，无法修改基础配置。"); return; }
    let snapshot;
    try { snapshot = await api(`/api/v1/products/${encodeURIComponent(product.source_id)}/snapshot?lang=${language}`); }
    catch (error) { setQuoteError(`设备配置读取失败：${error.message}`); return; }
    const groups = (snapshot.base_option_groups || []).filter(group => ["motor", "channel", "power"].includes(group.type) && group.options?.length);
    const colors = snapshot.colors || [];
    if (!colors.length || !groups.length) { setQuoteError("当前设备缺少可编辑的颜色或基础配置目录。"); return; }
    const specifications = product.device_specifications || [];
    const currentValue = key => String(specifications.find(spec => spec.key === key)?.value || "").trim();
    const powerLine = normalizedItems.find(item => item.parent_device_key === deviceKey && (item.configuration_role === "base_power" || item.kind === "surcharge" && ["voltage", "power"].includes(item.category_id)));
    const formDialog = document.createElement("dialog");
    formDialog.className = "share-dialog quote-device-basics-dialog";
    const selectField = (field, label, options, value, required) => {
      const selected = options.find(option => option.id === value || option.code === value || option.name === value);
      return `<label><span>${escapeHtml(label)}</span><select name="${escapeHtml(field)}" ${required ? "required" : ""}><option value="">${value && !selected ? "原配置已不在目录，请重新选择" : "请选择"}</option>${options.map(option => `<option value="${escapeHtml(option.id || option.code)}" ${selected === option ? "selected" : ""}>${escapeHtml(option.name || option.code)}</option>`).join("")}</select></label>`;
    };
    formDialog.innerHTML = `<form class="share-dialog-card quote-device-basics-card"><header><div><span class="eyebrow">DEVICE</span><h2>修改设备基础配置</h2><p>${escapeHtml(product.device_label || product.code || product.name || "设备")}</p></div><button class="icon-button" type="button" data-close-basics aria-label="关闭">×</button></header><div class="quote-device-basics-fields">${selectField("color", "外观颜色", colors, currentValue("color"), true)}${groups.map(group => selectField(group.type, group.name, group.options, group.type === "power" ? powerLine?.source_id || currentValue("voltage") || currentValue("power") : currentValue(group.type), group.required || Boolean(currentValue(group.type === "power" ? "voltage" : group.type)))).join("")}</div><p class="quote-device-basics-feedback" role="alert" hidden></p><footer><button class="button button-danger" type="button" data-remove-basics>${copy("从报价中移除", "Remove from quote")}</button><button class="button button-secondary" type="button" data-close-basics>取消</button><button class="button button-primary" type="submit">应用</button></footer></form>`;
    document.body.appendChild(formDialog);
    let pending = false;
    const close = () => { if (!pending) formDialog.close(); };
    formDialog.querySelector("[data-remove-basics]").addEventListener("click", async () => {
      if (pending || !await removeQuoteDevice(product)) return;
      formDialog.close();
      focusQuoteAdd();
    });
    formDialog.querySelectorAll("[data-close-basics]").forEach(button => button.addEventListener("click", close));
    formDialog.addEventListener("cancel", event => { if (pending) event.preventDefault(); });
    formDialog.addEventListener("close", () => formDialog.remove(), { once: true });
    formDialog.querySelector("form").addEventListener("submit", async event => {
      event.preventDefault();
      if (pending) return;
      const form = event.currentTarget;
      if (!form.reportValidity()) return;
      const values = Object.fromEntries(new FormData(form));
      const feedback = form.querySelector(".quote-device-basics-feedback");
      pending = true; form.querySelectorAll("button, select").forEach(control => { control.disabled = true; }); feedback.hidden = true;
      try {
        if (product.catalog_price_snapshot) {
          const selections = {};
          for (const [key, value] of [["motor", values.motor], ["channel", values.channel], ["voltage", values.power]]) {
            if (value) selections[key] = value;
          }
          const {items} = await requestCatalogLines({kind:"product", product_id:product.source_id, color:values.color,
            device_key:deviceKey, device_sequence:product.device_sequence, selections, currency:currencySelect.value, language});
          const isBaseForDevice = line => line === product || (line.parent_device_key === deviceKey && line.kind === "surcharge");
          const oldBase = normalizedItems.filter(isBaseForDevice);
          const newBase = items.map(line => {
            const previous = oldBase.find(old => old.kind === line.kind && old.source_id === line.source_id);
            const result = {...line, line_id:previous?.line_id || "line-" + quoteDraftKey(), quantity:previous?.quantity ?? line.quantity};
            if (previous?.price_overridden) {
              Object.assign(result, {price:previous.price, quoted_price:previous.price, price_pending:previous.price_pending,
                price_overridden:true, zero_price_confirmed:previous.zero_price_confirmed});
            }
            return result;
          });
          const extras = normalizedItems.filter(line => !isBaseForDevice(line));
          normalizedItems.splice(0, normalizedItems.length, ...newBase, ...extras);
          refreshDirectItems();
          formDialog.close();
          return;
        }
        const payload = currencyCode => ({product_id:product.source_id,motor_option_id:values.motor || null,channel_option_id:values.channel || null,power_option_id:values.power || null,optional_config_ids:[],currency:currencyCode,lang:language});
        const [cny, usd] = await Promise.all(["CNY", "USD"].map(code => api("/api/v1/pricing/preview", {method:"POST",body:JSON.stringify(payload(code))})));
        const prices = {CNY:cny,USD:usd}, selectedCurrency = currencySelect.value, chosen = prices[selectedCurrency];
        const selectedColor = colors.find(color => color.code === values.color);
        if (!selectedColor) throw new Error("请选择有效的设备颜色。");
        const selectedGroup = type => groups.find(group => group.type === type);
        const selectedOption = type => selectedGroup(type)?.options.find(option => option.id === values[type]);
        const changedKeys = new Set(["color", ...groups.map(group => group.type === "power" ? "voltage" : group.type)]);
        if (changedKeys.has("voltage")) changedKeys.add("power");
        const newSpecs = specifications.filter(spec => !changedKeys.has(spec.key));
        newSpecs.push({key:"color",label:"外观颜色",value:selectedColor.name || selectedColor.code});
        for (const group of groups) {
          const option = selectedOption(group.type);
          if (option) newSpecs.push({key:group.type === "power" ? "voltage" : group.type,label:group.name,value:option.name});
        }
        const nextProduct = {...product,color_code:selectedColor.code,image_path:selectedColor.image?.path || selectedColor.image_path || "",device_specifications:newSpecs,price_cny:toFiniteNumber(cny.base_price),price_usd:toFiniteNumber(usd.base_price),reference_price:toFiniteNumber(chosen.base_price)};
        if (!product.price_overridden) nextProduct.price = nextProduct.quoted_price = nextProduct.reference_price;
        const nextItems = normalizedItems.map(item => item === product ? nextProduct : item);
        const power = selectedOption("power");
        const nextPowerPrice = code => toFiniteNumber(prices[code].lines.find(line => line.kind === "surcharge" && line.source_id === power?.id)?.amount);
        if (power) {
          const price = nextPowerPrice(selectedCurrency);
          const updatedPower = {...(powerLine || {}),kind:"surcharge",line_id:powerLine?.line_id || `line-${crypto.randomUUID?.() || Date.now()}`,source_id:power.id,name:power.name,code:"",parent_device_key:deviceKey,device_sequence:product.device_sequence,device_label:product.device_label,category_id:"voltage",category_name:selectedGroup("power").name,category_sort_order:-1,locked:true,configuration_role:"base_power",quantity:1,price_cny:nextPowerPrice("CNY"),price_usd:nextPowerPrice("USD"),reference_price:price,price:powerLine?.price_overridden ? powerLine.price : price};
          updatedPower.quoted_price = updatedPower.price;
          if (powerLine) nextItems.splice(nextItems.indexOf(powerLine),1,updatedPower);
          else nextItems.push(updatedPower);
        } else if (powerLine) nextItems.splice(nextItems.indexOf(powerLine),1);
        normalizedItems.splice(0,normalizedItems.length,...nextItems);
        orderQuoteDraftItems(); renderQuoteRows(); updateTotal();
        formDialog.close();
        showToast("基础配置已更新，保存报价后生效");
      } catch (error) { feedback.textContent = error.message || "基础价格读取失败，请重试"; feedback.hidden = false; }
      finally { pending = false; form.querySelectorAll("button, select").forEach(control => { control.disabled = false; }); }
    });
    formDialog.showModal();
  };
  $("#quote-edit-rows", dialog).addEventListener("click", async (event) => {
    const options = event.target.closest("[data-device-options]");
    if (options) { await openProductPicker(options, options.dataset.deviceOptions); return; }
    const deviceButton = event.target.closest("[data-copy-quote-device], [data-remove-quote-device]");
    if (deviceButton) {
      syncQuoteItemsFromInputs();
      const key = deviceButton.dataset.copyQuoteDevice || deviceButton.dataset.removeQuoteDevice;
      const group = normalizedItems.filter(item => item.kind === "product" ? item.device_key === key : item.parent_device_key === key);
      const device = group.find(item => item.kind === "product");
      if (!device) return;
      if (deviceButton.hasAttribute("data-remove-quote-device")) {
        if (await removeQuoteDevice(device)) focusQuoteAdd();
        return;
      }
      if (deviceButton.hasAttribute("data-copy-quote-device")) {
        if (normalizedItems.length + group.length > 1000) { setQuoteError("报价最多支持 1000 行。"); return; }
        const nextKey = `device-${quoteDraftKey()}`, nextSequence = Math.max(...productLines().map(p => p.device_sequence)) + 1;
        const priceGroups = new Map();
        for (const item of group) {
          const line = {...item, line_id:`line-${quoteDraftKey()}`, device_sequence:nextSequence};
          line.device_label = deviceLabelAtSequence(line.device_label, nextSequence);
          if (line.device_key === key) line.device_key = nextKey;
          if (line.kind === "product") line.device_key = nextKey;
          else line.parent_device_key = nextKey;
          if (line.auto_price_group) {
            if (!priceGroups.has(line.auto_price_group)) priceGroups.set(line.auto_price_group, quoteDraftKey());
            line.auto_price_group = priceGroups.get(line.auto_price_group);
          }
          normalizedItems.push(line);
        }
      }
      refreshDirectItems();
      $("[data-add-quote-products]", dialog).focus({preventScroll:true});
      return;
    }
    const editButton = event.target.closest("[data-edit-device-basics]");
    if (editButton) { await editDeviceBasics(editButton.dataset.editDeviceBasics); return; }
    const button = event.target.closest("[data-delete-quote-line]");
    if (!button) return;
    syncQuoteItemsFromInputs();
    const index = Number(button.dataset.deleteQuoteLine);
    const item = normalizedItems[index];
    if (!item || isLockedQuoteLine(item)) return;
    if (!await confirmAction("删除报价项目", `确定从当前报价中删除“${item.name || item.code || "该项目"}”吗？`, "确认删除")) return;
    normalizedItems.splice(index, 1);
    markPricingChanged();
    renderQuoteRows();
    updateAddSelectors();
    updateTotal();
  });
  $("#quote-edit-rows", dialog).addEventListener("wheel", (event) => {
    if (!event.target.matches(".quote-qty-input, .quote-price-input")) return;
    event.preventDefault();
    const list = $(".quote-edit-list", dialog);
    const scrollHost = getComputedStyle(list).overflowY === "visible" ? $(".quote-editor-body", dialog) : list;
    scrollHost.scrollTop += event.deltaY;
    scrollHost.scrollLeft += event.deltaX;
  }, { passive: false });
  $("#quote-edit-rows", dialog).addEventListener("keydown", (event) => {
    if (event.target.matches(".quote-qty-input, .quote-price-input") && ["ArrowUp", "ArrowDown"].includes(event.key)) event.preventDefault();
  });
  const openCustomer = trigger => openRecipientPicker(trigger).catch(error => setQuoteError(error.message));
  $(".quote-customer-search", dialog).addEventListener("click", event => openCustomer(event.currentTarget));
  const autoPrice = async button => {
    if (currencyChanging) { setQuoteError(copy("正在切换币种，请稍后自动填价。", "Wait for currency pricing to finish.")); return; }
    button.disabled = true;
    button.textContent = copy("读取中…", "Loading…");
    try {
      const prices = await ensureReferenceCatalog();
      const result = autoPriceQuoteItems(syncQuoteItemsFromInputs(), prices, $("[name=currency]", dialog).value);
      normalizedItems.splice(0, normalizedItems.length, ...result.items);
      renderQuoteRows();
      updateTotal();
      setPricingNotice(copy(
        `已填 ${result.matched} 项，当前赠送 ${result.free} 件；保留 ${result.manual} 行手动价格，${result.missing} 行因参考价不完整未重算。`,
        `Filled ${result.matched} lines, ${result.free} units included free, ${result.manual} manual prices kept, ${result.missing} missing references.`));
      showToast(copy("自动填价完成，请核对赠送数量与报价合计。", "Pricing applied. Check free quantities and the total."));
    } catch (error) { showToast(error.message); }
    finally { button.disabled = false; button.textContent = copy("自动填价", "Auto-price"); }
  };
  $(".quote-auto-price", dialog).addEventListener("click", event => autoPrice(event.currentTarget));
  const choose = (heading, markup, action = copy("应用", "Apply")) =>
    chooseQuoteSetting(heading, markup, action, copy("取消", "Cancel"));
  const radioChoices = (label, field, choices, selected) => `<fieldset aria-label="${label}"><div class="pdf-language-options">${choices
    .map(([value, text]) => `<label><input type="radio" name="${field}" value="${value}" ${value === selected ? "checked autofocus" : ""}><span>${escapeHtml(text)}</span></label>`).join("")}</div></fieldset>`;
  const openTitleSetting = async () => {
    const heading = copy("报价单名称", "Quote title");
    const values = await choose(heading, `<input name="title" aria-label="${heading}" value="${escapeHtml(titleInput.value)}" required autofocus>`);
    if (!values) return;
    titleInput.value = values.title.trim();
    setQuoteError();
  };
  const updateDisplayLanguage = async selected => {
    syncQuoteItemsFromInputs();
    displayLanguage = selected;
    dialog.lang = selected;
    for (const [node, zh] of staticCopy) node.textContent = copy(zh, node.dataset.quoteEn);
    fullscreenButton.textContent = fullscreenLabel();
    $(".quote-window-actions .icon-button", dialog).setAttribute("aria-label", copy("关闭", "Close"));
    titleInput.placeholder = copy("例如：客户 A · CR1016 设备报价", "Example: CR1016 quotation for Customer A");
    renderQuoteRows();
    updateAddSelectors();
    updateTotal();
    if (selected === language || !quoteId || localizedItems) return;
    try {
      const result = await api(`/api/v1/quotes/${encodeURIComponent(quoteId)}?display_language=${selected}`);
      if (!dialog.open || selected !== displayLanguage || (quoteVersion != null && result.version !== quoteVersion)) return;
      localizedItems = new Map((result.items || []).map(item => [item.line_id, item]));
      syncQuoteItemsFromInputs();
      renderQuoteRows();
    } catch (error) {
      if (dialog.open && selected === displayLanguage) {
        showToast(copy("报价译名读取失败，当前显示已有名称。", "Translation unavailable. Showing the available names."), "error");
      }
    }
  };
  $(".quote-window-actions", dialog).addEventListener("click", async event => {
    const button = event.target.closest("[data-quote-setting]");
    if (!button) return;
    switch (button.dataset.quoteSetting) {
      case "title":
        await openTitleSetting();
        break;
      case "customer":
        await openCustomer(button);
        break;
      case "currency": {
        const heading = copy("选择币种", "Choose currency");
        const choices = [...currencySelect.options].map(option => [option.value, option.textContent]);
        const warning = needsCurrencyWarning() ? `<p>${currencyWarning()}</p>` : "";
        const values = await choose(heading, radioChoices(heading, "currency", choices, currencySelect.value) + warning);
        if (values) await applyCurrency(values.currency).catch(error => setQuoteError(error.message));
        break;
      }
      case "auto": {
        const values = await choose(copy("自动填价", "Auto-price"),
          `<p>${copy(`按 ${currencySelect.value} 目录参考价填价并计算赠送额度，保留手动单价。`, `Use ${currencySelect.value} catalog prices and calculate free quantities. Manual prices are kept.`)}</p>`,
          copy("自动填价", "Apply prices"));
        if (values) await autoPrice(button);
        break;
      }
      case "language": {
        const heading = copy("显示语言", "Display language");
        const values = await choose(heading, radioChoices(heading, "language", [["zh", "中文"], ["en", "English"]], displayLanguage));
        if (values && values.language !== displayLanguage) await updateDisplayLanguage(values.language);
        break;
      }
    }
  });
  $("form", dialog).addEventListener("submit", async (event) => {
    const action = event.submitter?.value;
    if (action === "cancel") return;
    event.preventDefault();
    if (currencyChanging) { setQuoteError(copy("正在切换币种，请稍后保存。", "Wait for currency pricing to finish before saving.")); return; }
    const finalItems = collectQuoteItems();
    const total = updateTotal();
    const quoteTitle = $("[name=title]", dialog).value.trim();
    if (!quoteTitle) {
      if (dialog.classList.contains("is-fullscreen")) { await openTitleSetting(); return; }
      setQuoteError(copy("请填写报价单名称后再保存报价。", "Enter a quote title before saving."));
      $("[name=title]", dialog).focus();
      return;
    }
    if (!finalItems.length) { setQuoteError("请至少添加一个报价项目。"); return; }
    if (finalItems.some(item => item.kind === "custom" && !item.name.trim())) { setQuoteError("请填写自定义项目名称。"); return; }
    if (dialog.dataset.savePending === "true") return;
    dialog.dataset.savePending = "true";
    try { await runButtonAction(event.submitter, "正在保存…", async () => {
      const pending = readPendingQuoteOperation();
      if (pending && pending.payload.idempotency_key !== pendingRequestKey) throw new Error("其他报价仍有保存结果待确认，请刷新页面恢复原报价后重试。");
      const wasExisting = Boolean(quoteId);
      const submittedSnapshot = quoteEditorSnapshot(quoteForm);
      const saved = await saveQuoteWithRecovery({ supports_custom_items: true, quote_id: quoteId, version: quoteId ? quoteVersion : null, config_id: configId, title: quoteTitle, items: finalItems, total_price: total, currency: $("[name=currency]", dialog).value, source_share_id: sourceShareId, source_inquiry_id: sourceInquiryId, source_type: sourceType, source_document_version: sourceDocumentVersion, source_document_id: sourceDocumentId, source_code: sourceCode, customer_profile_id: $("[name=customer_profile_id]", dialog).value || null, customer_mode: $("[name=customer_mode]", dialog).value, recipient_user_id: $("[name=recipient_user_id]", dialog).value || null, customer_name: $("[name=customer_name]", dialog).value.trim(), customer_email: $("[name=customer_email]", dialog).value.trim(), customer_phone: $("[name=customer_phone]", dialog).value.trim(), customer_address: $("[name=customer_address]", dialog).value.trim(), language }, (committed) => { quoteId = committed.id; quoteVersion = committed.version; }, key => { pendingRequestKey = key; });
      quoteId = saved.id; quoteVersion = saved.version;
      if (submittedSnapshot !== quoteEditorSnapshot(quoteForm)) {
        setQuoteError("此前提交的内容已保存；保存期间的新修改仍在编辑器中，请再次保存。");
        return;
      }
      dialog.close(); dialog.remove();
      showToast(wasExisting ? "报价单已更新" : "报价单已保存");
      await loadData();
    }); } catch (error) {
      setQuoteError(readPendingQuoteOperation() ? `${error.message || "网络中断"}。保存结果待确认，草稿已保留；再次保存会先核对上次请求。` : (error.message || "保存报价失败，请检查填写内容后重试。"));
      const existingId = error.params?.existing_quote_id;
      if (error.code === "QUOTE_SOURCE_ALREADY_EXISTS" && existingId) {
        const open = document.createElement("button");
        open.type = "button";
        open.className = "table-action";
        open.textContent = "打开已有报价";
        errorElement.append(" ", open);
        open.addEventListener("click", () => runButtonAction(open, "正在打开…", async () => {
          if (!await confirmAction("打开已有报价", "继续将放弃本次未保存的修改。", "打开已有报价")) return;
          try {
            const existing = await api(`${STAFF_QUOTE_API}/${encodeURIComponent(existingId)}`);
            await editQuote(existing);
            dialog.close(); dialog.remove();
          } catch (failure) { showToast(failure.message, "error"); }
        }));
      }
    }
    finally { delete dialog.dataset.savePending; }
  });
  renderQuoteRows();
  updateAddSelectors();
  updateTotal();
  ensureReferenceCatalog().catch((error) => setQuoteError(`目录读取失败：${error.message}。历史项目仍可修改和保存。`));
  quoteForm.dataset.initialSnapshot = quoteEditorSnapshot(quoteForm);
  dialog.showModal();
  if (!openCustomerInfo) titleInput.focus();
  if (language === "en") void updateDisplayLanguage(displayLanguage);
  refreshQuoteContext();
  if (openCustomerInfo) $(".quote-customer-search", dialog).click();
}

async function editQuote(quote, options) {
  const customer = quoteCustomerContext(quote, options?.inquiry);
  await openQuoteEditor({ quoteId: quote.id, quoteVersion: quote.version, configId: quote.config_id, title: quote.title, items: quote.items, currency: quote.currency || "CNY", sourceShareId: quote.source_share_id, sourceInquiryId: quote.source_inquiry_id, sourceType: quote.source_type, sourceDocumentVersion: quote.source_document_version, sourceDocumentId: quote.source_document_id, sourceCode: quote.source_code, customerName: customer.customerName, customerEmail: customer.customerEmail, customerPhone: customer.customerPhone, customerAddress: customer.customerAddress || "", customerProfileId: customer.customerProfileId, customerMode: quote.customer_mode, language: quote.language || "zh", recipientUserId: customer.recipientUserId, recipientIsInferred: customer.recipientIsInferred, recipientLocked: quote.has_recipient_history, recipientLabel: customer.recipientLabel, pendingRequestKey: quote.pending_request_key || "" }, options);
}

function plainDescription(value) {
  return String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function renderCommerceDeviceCard(entry, index, availabilityNote = "") {
  const snapshot = entry.snapshot || {};
  const categoryList = (snapshot.categories || []).map(category => ({
    ...category, options: (category.options || []).filter(option => detailQuantity(option)).sort(compareDetailCatalogItems),
  })).sort((a, b) => detailCatalogRank(a, "sort_order") - detailCatalogRank(b, "sort_order"));
  const isConfiguredValue = (value) => {
    const normalized = String(value || "").trim().toLocaleLowerCase();
    return Boolean(normalized) && !["未配置", "未选择", "无", "none", "not configured", "not selected", "n/a", "—", "-"].includes(normalized);
  };
  const singleValue = (id) => {
    const category = categoryList.find((item) => item.id === id);
    return category?.options?.map((option) => String(option.name || "").trim()).filter(isConfiguredValue).join(" / ") || "";
  };
  const categories = categoryList.filter((category) => !["motor", "voltage", "power", "channel"].includes(category.id) && category.options?.length).map((category) => {
    const options = category.options.map((option) => {
      const description = plainDescription(option.description);
      return `<li>${catalogIdentityHtml(option.code, option.name, "未命名配置")}${description ? `<span>${escapeHtml(description)}</span>` : ""}</li>`;
    }).join("");
    return `<section><header><h4>${escapeHtml(category.name)}</h4><small>${category.options.length} 项</small></header><ul>${options}</ul></section>`;
  }).join("");
  const basics = [
    ["型号", snapshot.product?.name || ""],
    ["名称", snapshot.product?.title_name || ""],
    ["颜色", snapshot.color?.label || snapshot.color?.code || ""],
    ["电机", singleValue("motor")],
    ["电源", singleValue("voltage") || singleValue("power")],
    ["通道", singleValue("channel")]
  ].filter(([, value]) => isConfiguredValue(value)).map(([label, value]) => `<div><span>${label}</span><strong>${escapeHtml(value)}</strong></div>`).join("");
  return `<article class="share-detail-group share-device-card">
    <header><h3>设备 ${index + 1} · ${escapeHtml(snapshot.product?.name || entry.display_name || "未填写")}</h3>${availabilityNote}</header>
    <section><header><h4>设备信息</h4></header><div class="share-basic-list">${basics}</div></section>
    ${categories || '<p class="share-device-no-options">该设备未选择其他选配项目</p>'}
  </article>`;
}

function renderShareDetail(share) {
  const rawItems = share.items?.length || share.document_version === 2 ? share.items || []
    : share.snapshot?.product ? [{ item_type: "device_config", snapshot: share.snapshot, display_name: share.name }] : [];
  const groupedItems = aggregateCommerceItems(rawItems);
  const devices = groupedItems.devices.map((entry, index) => renderCommerceDeviceCard(entry, index)).join("");
  const catalogSections = renderDetailCatalogSections(groupedItems);
  const senderDetails = renderCustomerLines(share.sender_name, share.sender_email, share.sender_phone, true);
  const quoteCount = Number(share.quote_count || 0);
  const quotePeople = (share.quoted_by || []).map((person) => person.display_name).filter(Boolean).join("、");
  const quoteState = renderQuoteSourceStatus(share)
    + (quoteCount ? `<small>${formatNumber(quoteCount)} 份${quotePeople ? " · " + escapeHtml(quotePeople) : ""}</small>` : "");
  return `<div class="share-device-summary">
    <div><h3 class="share-meta-title">发送用户</h3>${senderDetails}</div>
    <div><h3 class="share-meta-title">报价状态</h3>${quoteState}</div>
  </div>
  <section class="share-note-block"><h3 class="share-meta-title">分享备注</h3><p>${share.note ? escapeHtml(share.note) : "无备注"}</p></section>
  ${devices}${renderStandaloneKitSections(groupedItems.kits)}${catalogSections}`;
}

function viewInactiveShare(share) {
  const label = share.status === "closed" || share.active === false ? "已关闭" : "已过期";
  return openBusinessDetail("share", "分享记录", ({body, title}) => {
    title.innerHTML = `分享记录 <span translate="no">${escapeHtml(share.code)}</span>`;
    body.innerHTML = `<div class="share-result-error"><strong>${label}</strong><span>${escapeHtml(share.title || share.name || "未命名分享")}</span>
      <span>创建日期：${escapeHtml(share.created_at ? formatDate(share.created_at) : "—")}</span>
      <span>失效日期：${escapeHtml(share.expires_at ? formatDate(share.expires_at) : "—")}</span>
      <span>此分享当前不可预览配置、导出或报价。</span></div>`;
  });
}

function staffSharePreview(code) {
  const language = state.catalogLanguage === "en" ? "en" : "zh";
  return api(`/api/v1/staff/shares/${encodeURIComponent(code)}/preview?lang=${language}&quote_currency=CNY`);
}

async function openSourceQuoteList(type, id, code) {
  if (!id) throw new Error("缺少来源记录，无法选择报价。");
  closeBusinessDetail();
  cancelListSearch("quote");
  Object.assign(state, {quoteSource:{type, id, code}, quoteQuery:"", quoteStatus:"all", quotePage:1, quoteCreatedFrom:"", quoteCreatedTo:""});
  $("#quote-filter-form").reset();
  syncBusinessFilterUrl();
  if (activeAdminView === "quotes") await loadQuotes();
  else await switchView("quotes");
  $("#quote-query").focus({preventScroll:true});
}

async function lookupShare(code) {
  if (!/^\d{6}$/.test(code)) { showToast("请输入6位数字分享码"); return; }
  return openBusinessDetail("share", `分享记录 ${code}`, async ({body, title, footer}) => {
    const share = await staffSharePreview(code);
    title.innerHTML = `分享记录 <span translate="no">${escapeHtml(code)}</span>`;
    body.innerHTML = renderShareDetail(share);
    const empty = !share.own_latest_quote_id && share.quote_items?.length === 0;
    if (empty) body.insertAdjacentHTML("beforeend", '<p class="business-detail-note">该分享没有可报价项目。</p>');
    footer.innerHTML = `<button class="button button-secondary" type="button" data-share-export>导出 PDF</button><button class="button button-primary" type="button" data-share-quote ${empty ? "disabled" : ""}>${shareQuoteLabel(share)}</button>`;
    $("[data-share-export]", footer).addEventListener("click", event => void exportSharePdf(code, event.currentTarget));
    $("[data-share-quote]", footer).addEventListener("click", event => void quoteShare(code, event.currentTarget));
  });
}

async function searchShare(event) {
  event.preventDefault();
  const input = $("#share-code");
  if (input) await lookupShare(input.value.trim());
}

function clearShareResult() {
  closeBusinessDetail("share");
  const result = $("#share-result");
  if (result) { result.hidden = true; result.innerHTML = ""; }
  const input = $("#share-code");
  if (input) input.value = "";
}

async function exportSharePdf(code, button = null) {
  if (pdfExportPending) return;
  pdfExportPending = true;
  try {
    const options = await choosePdfOptions();
    if (!options) return;
    const download = () => downloadStaffPdf(`/api/v1/shares/${encodeURIComponent(code)}/pdf?lang=${options.language}&layout=${options.layout}`);
    if (button) await runButtonAction(button, "导出中…", download);
    else await download();
  } catch (failure) { showToast(failure.message); }
  finally { pdfExportPending = false; }
}

async function quoteShare(code, trigger) {
  const session = sessionGeneration, view = viewGeneration;
  const isCurrent = () => session === sessionGeneration && view === viewGeneration && trigger.isConnected && trigger.closest("dialog")?.open !== false;
  await runButtonAction(trigger, "正在打开…", async () => {
    try {
      const share = await staffSharePreview(code);
      if (!isCurrent()) return;
      if (Number(share.own_quote_count) > 1) { await openSourceQuoteList("share", share.id, code); return; }
      if (share.own_latest_quote_id) {
        const quote = await api(`/api/v1/quotes/${encodeURIComponent(share.own_latest_quote_id)}`);
        if (!isCurrent()) return;
        if (quote.lifecycle_status === "archived") { showToast("该报价刚刚归档，请再次打开分享报价。"); return; }
        closeBusinessDetail("share");
        await editQuote(quote);
        return;
      }
      if (Number(share.quote_count) > 0 && !await confirmAction("该分享已有报价",
        `已有 ${Number(share.quote_count)} 份有效报价。是否创建属于你的报价单？`, "另建我的报价")) return;
      if (!isCurrent()) return;
      const items = share.quote_items || [];
      if (!items.length) { showToast(accountErrorText("QUOTE_SOURCE_SHARE_EMPTY"), "error"); return; }
      closeBusinessDetail("share");
      await openQuoteEditor({ configId: share.config_id, title: `分享配置 ${code}`, items, currency: "CNY", sourceShareId: share.id, sourceType: "share", sourceDocumentVersion: share.document_version || 1, sourceDocumentId: share.id, sourceCode: share.code || code, customerName: share.customer_name || share.sender_name || "", customerEmail: share.customer_email || share.sender_email || "", customerPhone: share.customer_phone || share.sender_phone || "", language: state.catalogLanguage === "en" ? "en" : "zh", recipientUserId: share.created_by || "", recipientIsInferred: true, recipientLabel: share.sender_name || share.customer_name || share.sender_email || "分享创建者" });
    } catch (failure) { if (session === sessionGeneration && view === viewGeneration) showToast(failure.message, "error"); }
  });
}

async function logout(event) {
  const editor = $(".quote-editor-dialog[open]");
  if (editor && event?.type === "click" && !await confirmQuoteDiscard(editor)) return;
  if (!$("#admin-session-dialog").open) {
    try { await api("/api/v1/auth/logout", { method: "POST" }); }
    catch (error) { if (error.status !== 401) { showToast(error.message, "error"); return; } }
  }
  closeAdminSessionDialog();
  resetAdminSession();
}

function resetAdminSession(message = "") {
  const editor = $(".quote-editor-dialog[open]");
  cancelListSearches();
  ++sessionGeneration;
  ++viewGeneration;
  activeAdminView = "";
  ++customerProfileList.request;
  state.countries = [];
  for (const [key, selector] of [
    ["users", "#users-table"], ["shares", "#shares-table"], ["inquiries", "#inquiries-table"],
    ["quotes", "#quotes-table"], ["customerProfiles", "#customer-profiles-table"], ["audits", "#audit-table"],
  ]) {
    state[key] = [];
    $(selector)?.replaceChildren();
  }
  Object.assign(customerProfileList, { page: 1, retryPage: null, total: 0, loaded: false, loading: false, error: "" });
  if (editor) { editor.close(); editor.remove(); }
  closeBusinessDetail();
  $$("dialog[open]").forEach(dialog => dialog.close());
  resetDashboard();
  window.botenBrowserSession.clearLegacyTokens();
  window.botenBrowserSession.watch(null);
  state.user = null; $("#admin-app").hidden = true; $("#login-page").hidden = false;
  $("#login-error").textContent = message;
  $("#login-error").hidden = !message;
}

function expireAdminSession() {
  if (!state.user || $("#admin-session-dialog").open) return;
  if (!$(".quote-editor-dialog[open]")) { resetAdminSession("登录已失效，请重新登录。"); return; }
  const recovery = $("#admin-session-dialog");
  const identifier = $("#login-identifier");
  recovery.prepend($("#login-form"));
  identifier.value = state.user.email || [state.user.phone_calling_code, state.user.phone].filter(Boolean).join("");
  identifier.readOnly = true;
  $("#login-password").value = "";
  $("#login-error").textContent = "请用同一账号重新登录，报价中未保存的内容已保留。";
  $("#login-error").hidden = false;
  recovery.showModal();
  $("#login-password").focus();
}

function closeAdminSessionDialog() {
  const recovery = $("#admin-session-dialog");
  if (!recovery.open) return;
  recovery.close();
  $("#login-page").append($("#login-form"));
  $("#login-identifier").readOnly = false;
}

function openSidebar() {
  // The mobile slide-in can take longer than the search debounce.
  if (activeAdminView === "users") cancelListSearch("user");
  $("#sidebar").classList.add("open");
  $("#sidebar-backdrop").hidden = false;
}
function closeSidebar() {
  const wasOpen = $("#sidebar").classList.contains("open");
  $("#sidebar").classList.remove("open");
  $("#sidebar-backdrop").hidden = true;
  const input = $("#user-search");
  if (wasOpen && activeAdminView === "users" && input.value.trim() !== state.userQuery) {
    input.dispatchEvent(new Event("input"));
  }
}
function setSidebarCollapsed(collapsed, persist = true) {
  const app = $("#admin-app");
  const toggle = $("#sidebar-collapse-toggle");
  const isCollapsed = Boolean(collapsed);
  app?.classList.toggle("sidebar-collapsed", isCollapsed);
  if (toggle) {
    const label = isCollapsed ? "展开侧边栏" : "折叠侧边栏";
    toggle.setAttribute("aria-expanded", String(!isCollapsed));
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
  }
  if (persist) localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(isCollapsed));
}
function setCategoryCollapsed(group, collapsed) {
  if (!group) return;
  const content = $(".catalog-group-content", group);
  const table = $(".config-catalog-table", group);
  const button = $("[data-collapse-category]", group);
  group.classList.toggle("collapsed", collapsed);
  // Remove the large table from layout completely. Relying on a class alone
  // can leave a stale grid/scroll extent after collapsing long categories.
  if (content) content.hidden = collapsed;
  if (table) table.hidden = collapsed;
  if (button?.classList.contains("catalog-collapse")) {
    button.textContent = collapsed ? "展开分类" : "折叠分类";
  }
  if (button) button.setAttribute("aria-expanded", String(!collapsed));
}

function restoreCollapsedCategories() {
  $$(".config-catalog-group").forEach((group) => {
    const id = group.dataset.catalogCategory || $("[data-collapse-category]", group)?.dataset.collapseCategory;
    setCategoryCollapsed(group, Boolean(id && state.collapsedCategories.has(id)));
  });
}

function bindEvents() {
  nameAdminDialogs();
  new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(node => { if (node.nodeType === 1) nameAdminDialogs(node); }))).observe(document.body, { childList: true, subtree: true });
  window.addEventListener("beforeunload", event => {
    if (!readPendingQuoteOperation() && !$$('.quote-editor-dialog[open]').some(quoteEditorIsDirty)) return;
    event.preventDefault(); event.returnValue = "";
  });
  document.addEventListener("click", event => {
    const cancel = event.target.closest('.quote-editor-dialog button[value="cancel"]');
    if (cancel) {
      event.preventDefault(); event.stopPropagation();
      const editor = cancel.closest("dialog");
      void confirmQuoteDiscard(editor).then(confirmed => { if (confirmed) { editor.close(); editor.remove(); } });
      return;
    }
    const link = event.target.closest("a[href]");
    const editor = $(".quote-editor-dialog[open]");
    if (!link || !editor || link.closest("dialog") || link.target === "_blank") return;
    event.preventDefault();
    void confirmQuoteDiscard(editor).then(confirmed => { if (confirmed) { editor.close(); editor.remove(); window.location.href = link.href; } });
  }, true);
  $("#login-form").addEventListener("submit", login);
  $("#logout-button").addEventListener("click", logout);
  $("#admin-session-exit").addEventListener("click", logout);
  $("#admin-session-dialog").addEventListener("cancel", event => event.preventDefault());
  $("#sidebar-collapse-toggle")?.addEventListener("click", () => setSidebarCollapsed(!$("#admin-app").classList.contains("sidebar-collapsed")));
  $$(".nav-item").forEach((item) => item.addEventListener("click", () => switchView(item.dataset.view)));
  if ($("#primary-action")) $("#primary-action").addEventListener("click", () => openUserEditor());
  $("#add-user-button").addEventListener("click", () => openUserEditor());
  $("#add-customer-profile")?.addEventListener("click", () => openCustomerProfileEditor());
  const searchCustomerProfiles = () => void switchCustomerWorkspace(customerWorkspace.scope, customerWorkspace.ownership, $("#customer-profile-query").value);
  $("#customer-profile-query")?.addEventListener("input", (event) => {
    clearTimeout(customerProfileSearchTimer);
    ++customerProfileList.request;
    customerProfileSearchTimer = setTimeout(searchCustomerProfiles, 300);
  });
  $("#customer-profile-filter")?.addEventListener("submit", (event) => {
    event.preventDefault(); clearTimeout(customerProfileSearchTimer); searchCustomerProfiles();
  });
  $("#customer-profile-reset")?.addEventListener("click", () => void switchCustomerWorkspace());
  function requestCustomerPage(page) {
    clearTimeout(customerProfileSearchTimer);
    if ($("#customer-profile-query").value.trim() !== state.customerProfileQuery) {
      searchCustomerProfiles();
    } else {
      void loadCustomerProfiles(page);
    }
  }
  $("#customer-profile-prev").addEventListener("click", () => requestCustomerPage(customerProfileList.page - 1));
  $("#customer-profile-next").addEventListener("click", () => requestCustomerPage(customerProfileList.page + 1));
  $("#customer-profile-retry").addEventListener("click", () => {
    $("#customer-profile-query").focus({ preventScroll: true });
    requestCustomerPage(customerProfileList.retryPage ?? customerProfileList.page);
  });
  $("#user-role-filter")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-user-role]");
    if (!button) return;
    state.userRoleFilter = button.dataset.userRole;
    $$("[data-user-role]", $("#user-role-filter")).forEach((item) => { const active = item === button; item.classList.toggle("active", active); item.setAttribute("aria-pressed", String(active)); });
    applyUserFilters();
  });
  const applyUserFilters = bindPagedSearch("users", "user", loadUsers);
  $("#user-status-filter")?.addEventListener("change", event => { state.userStatusFilter = event.target.value; applyUserFilters(); });
  $("#user-archived-filter")?.addEventListener("change", event => { state.userArchivedFilter = event.target.checked; applyUserFilters(); });
  $("#user-form").addEventListener("submit", createUser);
  $("#user-role-form").addEventListener("submit", submitRole);
  $("#user-password-form").addEventListener("submit", submitPassword);
  $("#user-archive-form").addEventListener("submit", submitArchive);
  $$(".account-dialog").forEach((dialog) => {
    dialog.addEventListener("close", () => { if (dialog._returnFocus?.isConnected) dialog._returnFocus.focus(); });
    dialog.addEventListener("cancel", (event) => { const form = $("form", dialog); const dirty = form?.dataset.initialSnapshot && form.dataset.initialSnapshot !== JSON.stringify(Object.fromEntries(new FormData(form))); if (!dirty) return; event.preventDefault(); confirmAction("放弃未保存修改", "当前修改尚未保存，确定关闭吗？", "放弃修改").then((confirmed) => { if (confirmed) dialog.close(); }); });
  });
  $("#user-form [name='phone_country']")?.addEventListener("change", updateAdminPhoneCallingCode);
  $("#product-form").addEventListener("submit", saveProduct);
  $("#config-option-form").addEventListener("submit", saveConfigOption);
  $("#delete-config-option").addEventListener("click", deleteCurrentConfigOption);
  $$(".editor-tab").forEach((button) => button.addEventListener("click", () => switchEditorTab(button.dataset.editorTab)));
  $(".editor-tabs")?.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const tabs = $$(".editor-tab", event.currentTarget); const current = tabs.indexOf(document.activeElement); if (current < 0) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    switchEditorTab(tabs[next].dataset.editorTab); tabs[next].focus();
  });
  $("#mapping-search")?.addEventListener("input", (event) => { if (!state.mappingEditor) return; state.mappingEditor.query = event.target.value; renderMappingEditor(); });
  $(".mapping-filters")?.addEventListener("click", (event) => { const button = event.target.closest("[data-mapping-filter]"); if (!button || !state.mappingEditor) return; state.mappingEditor.filter = button.dataset.mappingFilter; renderMappingEditor(); });
  $("#mapping-expand-all")?.addEventListener("click", () => { const editor = state.mappingEditor; if (!editor) return; editor.collapsed = editor.collapsed?.size ? new Set() : new Set(editor.categories.map((category) => category.id)); renderMappingEditor(); });
  $("#add-color-button").addEventListener("click", () => {
    $("#color-editor-list").insertAdjacentHTML("beforeend", colorEditorRow());
    const activeLanguage = $(".lang-toggle.active", $("#product-dialog"))?.dataset.lang || "zh";
    $$("[data-color-name-lang]", $("#color-editor-list").lastElementChild).forEach((label) => { label.hidden = label.dataset.colorNameLang !== activeLanguage; });
  });
  $("#code-search")?.addEventListener("submit", searchShare);
  $("#clear-share-result")?.addEventListener("click", clearShareResult);
  const applyShareFilters = bindPagedSearch("shares", "share", loadShares);
  $("#share-filter-reset")?.addEventListener("click", () => {
    $("#share-filter-form").reset();
    state.shareStatus = "active";
    state.shareProduct = state.shareCreatedFrom = state.shareCreatedTo = "";
    applyShareFilters();
  });
  $("#share-status-filter")?.addEventListener("change", () => {
    state.shareStatus = $("#share-status-filter").value;
    applyShareFilters();
  });
  const applyInquiryFilters = bindPagedSearch("inquiries", "inquiry", loadInquiries);
  $("#inquiry-filter-reset")?.addEventListener("click", () => {
    $("#inquiry-filter-form").reset();
    state.inquiryScope = state.inquiryCreatedFrom = state.inquiryCreatedTo = "";
    state.inquiryStatus = state.inquiryQueue = "all";
    applyInquiryFilters();
  });
  $("#inquiry-status-filter").addEventListener("change", event => {
    const value = event.target.value;
    const isStatus = Object.hasOwn(inquiryStageLabels, value) || value.startsWith("business_");
    if (!value.startsWith("business_")) event.target.querySelector("[data-legacy-status]")?.remove();
    state.inquiryStatus = isStatus ? value : "all";
    state.inquiryQueue = isStatus ? "all" : value;
    applyInquiryFilters();
  });
  const applyQuoteFilters = bindPagedSearch("quotes", "quote", loadQuotes);
  $("#quote-status-filter")?.addEventListener("change", () => {
    state.quoteStatus = $("#quote-status-filter").value;
    applyQuoteFilters();
  });
  $("#quote-filter-reset")?.addEventListener("click", () => {
    $("#quote-filter-form").reset();
    state.quoteSource = null;
    state.quoteStatus = "all";
    state.quoteCreatedFrom = state.quoteCreatedTo = "";
    applyQuoteFilters();
  });
  $("#new-quote-button")?.addEventListener("click", () => {
    openQuoteEditor({ title: "", items: [], sourceType: "direct" })
      .catch(error => showToast(error.message, "error"));
  });
  $("#refresh-audit")?.addEventListener("click", loadData);
  $("#audit-page-prev").addEventListener("click", () => {
    if (auditCursors.length) loadAudits(auditCursors.slice(0, -1)).catch(error => showToast(error.message, "error"));
  });
  $("#audit-page-next").addEventListener("click", () => {
    if (nextAuditCursor) loadAudits([...auditCursors, nextAuditCursor]).catch(error => showToast(error.message, "error"));
  });
  addLanguageToggles(); addProductButton();
  $("#menu-button").addEventListener("click", openSidebar);
  $("#sidebar-backdrop").addEventListener("click", closeSidebar);
  document.addEventListener("click", (event) => {
    const catalogMenuSummary = event.target.closest(".catalog-more > summary");
    if (catalogMenuSummary) {
      const catalogMenu = catalogMenuSummary.parentElement;
      setTimeout(() => { if (catalogMenu.open) { closeCatalogMoreMenus(catalogMenu); positionCatalogMoreMenu(catalogMenu); } }, 0);
    } else if (!event.target.closest(".catalog-more")) {
      closeCatalogMoreMenus();
    }
    const tableMenuSummary = event.target.closest(".table-actions-menu > summary");
    if (tableMenuSummary) {
      const tableMenu = tableMenuSummary.parentElement;
      setTimeout(() => {
        if (!tableMenu.open) return;
        closeTableActionMenus(tableMenu);
        positionTableActionMenu(tableMenu);
      }, 0);
    } else if (event.target.closest(".table-actions-menu > div button")) {
      const menu = event.target.closest(".table-actions-menu");
      requestAnimationFrame(() => {
        if (document.activeElement?.closest(".table-actions-menu") === menu) $("summary", menu)?.focus();
        menu.open = false;
      });
    } else if (!event.target.closest(".table-actions-menu")) {
      closeTableActionMenus();
    }
    const imageButton = event.target.closest("[data-pick-image]"); if (imageButton) { imageButton.closest(".image-path-control, .color-image-control")?.querySelector("[data-image-file]")?.click(); return; }
    const cancelButton = event.target.closest('button[value="cancel"]'); if (cancelButton) { const dialog = cancelButton.closest("dialog"); if (dialog) { if (dialog.classList.contains("confirm-dialog")) return; event.preventDefault(); const form = $("form", dialog); const shouldWarn = dialog.classList.contains("account-dialog") || dialog.dataset.warnUnsaved === "true"; const dirty = shouldWarn && form?.dataset.initialSnapshot && form.dataset.initialSnapshot !== JSON.stringify(Object.fromEntries(new FormData(form))); const closeAndRemove = () => { dialog.close(); if (dialog.dataset.dynamic === "true") dialog.remove(); }; if (dirty) { confirmAction("放弃未保存修改", "当前修改尚未保存，确定关闭吗？", "放弃修改").then((confirmed) => { if (confirmed) closeAndRemove(); }); } else closeAndRemove(); return; } }
    const userButton = event.target.closest("[data-user-status]"); if (userButton) setUserStatus(userButton);
    const editUserButton = event.target.closest("[data-edit-user]"); if (editUserButton) { const user = findUser(editUserButton.dataset.editUser); if (user) openUserEditor(user, editUserButton); }
    const roleButton = event.target.closest("[data-edit-user-role]"); if (roleButton) { const user = findUser(roleButton.dataset.editUserRole); if (user) openRoleEditor(user, roleButton); }
    const passwordButton = event.target.closest("[data-reset-user-password]"); if (passwordButton) { const user = findUser(passwordButton.dataset.resetUserPassword); if (user) openPasswordEditor(user, passwordButton); }
    const archiveButton = event.target.closest("[data-archive-user]"); if (archiveButton) { const user = findUser(archiveButton.dataset.archiveUser); if (user) openArchiveEditor(user, archiveButton); }
    const restoreButton = event.target.closest("[data-restore-user]"); if (restoreButton) restoreUser(restoreButton);
    const shareButton = event.target.closest("[data-close-share]"); if (shareButton) closeShare(shareButton);
    const reopenShareButton = event.target.closest("[data-open-share]"); if (reopenShareButton) reopenShare(reopenShareButton);
    const quoteButton = event.target.closest("[data-delete-quote]"); if (quoteButton) deleteQuote(quoteButton);
    const archiveQuoteButton = event.target.closest("[data-archive-quote]"); if (archiveQuoteButton) archiveQuote(archiveQuoteButton);
    const restoreQuoteButton = event.target.closest("[data-restore-quote]"); if (restoreQuoteButton) restoreQuote(restoreQuoteButton);
    const quoteHistoryButton = event.target.closest("[data-quote-history]"); if (quoteHistoryButton) viewQuoteHistory(quoteHistoryButton.dataset.quoteHistory);
    const quoteDeliverButton = event.target.closest("[data-quote-deliver]");
    const copyQuoteButton = event.target.closest("[data-copy-quote]");
    if (copyQuoteButton) {
      void api(`${STAFF_QUOTE_API}/${encodeURIComponent(copyQuoteButton.dataset.copyQuote)}`).then(quote => openQuoteEditor({
        title: `${quote.title}（副本）`, items: quote.items, currency: quote.currency, language: quote.language,
      })).catch(error => showToast(error.message, "error"));
    }
    if (quoteDeliverButton) {
      const session = sessionGeneration, view = viewGeneration;
      quoteDeliverButton.closest(".table-actions-menu")?.querySelector("summary")?.focus({ preventScroll: true });
      void runButtonAction(quoteDeliverButton, "核对中…", () => deliverQuote(quoteDeliverButton.dataset.quoteDeliver))
        .catch(failure => { if (session === sessionGeneration && view === viewGeneration) showToast(failure.message, "error"); });
    }
    const exportQuoteButton = event.target.closest("[data-export-quote]"); if (exportQuoteButton) { const quote = state.quotes.find((item) => item.id === exportQuoteButton.dataset.exportQuote); if (quote) exportQuote(quote, "", exportQuoteButton); }
    const editQuoteButton = event.target.closest("[data-edit-quote]"); if (editQuoteButton) { api(`/api/v1/quotes/${encodeURIComponent(editQuoteButton.dataset.editQuote)}`).then(editQuote).catch(error => showToast(error.message, "error")); }
    const editCustomerProfileButton = event.target.closest("[data-edit-customer-profile]"); if (editCustomerProfileButton) { const profile = state.customerProfiles.find((item) => item.id === editCustomerProfileButton.dataset.editCustomerProfile); if (profile) openCustomerProfileEditor(profile); }
    const customerProfileHistoryButton = event.target.closest("[data-customer-profile-history]"); if (customerProfileHistoryButton) viewCustomerProfileHistory(customerProfileHistoryButton.dataset.customerProfileHistory).catch((failure) => showToast(failure.message, "error"));
    const lookupButton = event.target.closest("[data-lookup-share]");
    if (lookupButton) {
      const input = $("#share-code");
      if (input) input.value = lookupButton.dataset.lookupShare;
      lookupShare(lookupButton.dataset.lookupShare);
    }
    const exportButton = event.target.closest("[data-export-share]"); if (exportButton) exportSharePdf(exportButton.dataset.exportShare, exportButton);
    const quoteActionButton = event.target.closest("[data-quote-share]"); if (quoteActionButton) void quoteShare(quoteActionButton.dataset.quoteShare, quoteActionButton);
    const viewQuoteButton = event.target.closest("[data-view-quote]"); if (viewQuoteButton) void viewQuoteDetails(viewQuoteButton.dataset.viewQuote);
    const viewInquiryButton = event.target.closest("[data-view-inquiry]"); if (viewInquiryButton) viewInquiry(viewInquiryButton.dataset.viewInquiry);
    const exportInquiryButton = event.target.closest("[data-export-inquiry]"); if (exportInquiryButton) exportInquiryPdf(exportInquiryButton);
    const takeInquiryButton = event.target.closest("[data-take-inquiry]"); if (takeInquiryButton) takeInquiry(takeInquiryButton);
    const quoteInquiryButton = event.target.closest("[data-quote-inquiry]"); if (quoteInquiryButton) quoteInquiry(quoteInquiryButton);
    const inactiveShare = event.target.closest("[data-view-inactive-share]");
    if (inactiveShare) {
      const share = state.shares.find(item => item.code === inactiveShare.dataset.viewInactiveShare);
      if (share) void viewInactiveShare(share);
    }
    const editInquiryButton = event.target.closest("[data-edit-inquiry]"); if (editInquiryButton) void editInquiry(editInquiryButton.dataset.editInquiry);
    const openInquiryQuoteButton = event.target.closest("[data-open-inquiry-quote]"); if (openInquiryQuoteButton) openInquiryQuote(openInquiryQuoteButton);
    const productButton = event.target.closest("[data-edit-product]"); if (productButton) openProductEditor(productButton.dataset.editProduct);
    const mappingNoteButton = event.target.closest("[data-edit-mapping-note]"); if (mappingNoteButton) openMappingNoteEditor(mappingNoteButton.dataset.editMappingNote);
    const mappingGroupButton = event.target.closest("[data-mapping-category]");
    if (mappingGroupButton && state.mappingEditor) { const id = mappingGroupButton.dataset.mappingCategory; if (state.mappingEditor.collapsed.has(id)) state.mappingEditor.collapsed.delete(id); else state.mappingEditor.collapsed.add(id); renderMappingEditor(); }
    const optionButton = event.target.closest("[data-edit-option]"); if (optionButton) openConfigOptionEditor(JSON.parse(optionButton.dataset.editOption));
    const addOptionButton = event.target.closest("[data-add-option]"); if (addOptionButton) { addOptionButton.closest(".catalog-more")?.removeAttribute("open"); addConfigOption(addOptionButton.dataset.addOption); }
    const categoryButton = event.target.closest("[data-edit-category]"); if (categoryButton) { categoryButton.closest(".catalog-more")?.removeAttribute("open"); editConfigCategory(JSON.parse(categoryButton.dataset.editCategory)); }
    const collapseButton = event.target.closest("[data-collapse-category]");
    if (collapseButton) {
      const group = collapseButton.closest(".config-catalog-group");
      const collapsed = !group.classList.contains("collapsed");
      const id = collapseButton.dataset.collapseCategory;
      setCategoryCollapsed(group, collapsed);
      if (collapsed) state.collapsedCategories.add(id);
      else state.collapsedCategories.delete(id);
      localStorage.setItem("boten-admin-collapsed-categories", JSON.stringify(Array.from(state.collapsedCategories)));
    }
    const languageButton = event.target.closest(".lang-toggle"); if (languageButton) toggleDialogLanguage(languageButton);
    const catalogLanguageButton = event.target.closest("[data-catalog-lang]"); if (catalogLanguageButton) localStorage.setItem("boten-admin-language", catalogLanguageButton.dataset.catalogLang);
    const colorButton = event.target.closest("[data-remove-color]");
    if (colorButton) {
      const rows = $$(".color-editor-row", $("#color-editor-list"));
      if (rows.length <= 1) { showToast("每台设备至少保留一种外观颜色"); return; }
      const row = colorButton.closest(".color-editor-row");
      const wasDefault = $('[data-color-field="is_default"]', row).checked;
      row.remove();
      if (wasDefault) $('[data-color-field="is_default"]', $("#color-editor-list")).checked = true;
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { closeTableActionMenus(); closeCatalogMoreMenus(null, true); }
    const target = event.target.closest?.("[data-collapse-category]");
    if (target && target.tagName !== "BUTTON" && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); target.click(); }
  });
  document.addEventListener("change", (event) => {
    const mappingCheckbox = event.target.closest('#mapping-editor input[type="checkbox"]');
    if (mappingCheckbox && state.mappingEditor) {
      if (mappingCheckbox.checked) state.mappingEditor.selected.add(mappingCheckbox.value);
      else state.mappingEditor.selected.delete(mappingCheckbox.value);
      renderMappingEditor();
      return;
    }
    const fileInput = event.target.closest("[data-image-file]");
    if (fileInput) uploadCatalogImage(fileInput.files?.[0], fileInput.closest(".image-path-control, .color-image-control"));
  });
  for (const [view, prefix] of Object.entries(businessFilterViews)) {
    const summary = $(`#${prefix}-scope-summary`);
    summary?.addEventListener("click", event => {
      const button = event.target.closest("[data-clear-business-filter]");
      if (button) clearBusinessFilter(view, button.dataset.clearBusinessFilter, summary);
    });
  }
  const restoreAdminHistoryView = () => {
    if ($("#admin-app")?.hidden) return;
    const view = window.location.hash.slice(1) || "dashboard";
    if (view === activeAdminView) return;
    if (view === "customer-profiles") restoreCustomerWorkspaceUrl();
    if (Object.hasOwn(businessFilterViews, view)) restoreBusinessFilterState();
    void switchView(view, false);
  };
  window.addEventListener("popstate", restoreAdminHistoryView);
  window.addEventListener("hashchange", restoreAdminHistoryView);
}

// Unified catalog editor cards.
function editorFieldControl(field) {
  if (field.type === "select") return `<select name="${escapeHtml(field.name)}">${field.options.map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join("")}</select>`;
  if (field.name === "image_path") {
    return `<div class="image-path-control"><input name="image_path" value="${escapeHtml(field.value || "")}" placeholder="${escapeHtml(field.placeholder || "上传图片或填写现有路径")}"><button class="button button-secondary" type="button" data-pick-image>上传</button><input type="file" accept="image/png,image/jpeg,image/webp" data-image-file hidden></div>`;
  }
  if (field.type === "textarea") return `<textarea name="${field.name}" rows="3" placeholder="${escapeHtml(field.placeholder || "")}">${escapeHtml(field.value || "")}</textarea>`;
  return `<input name="${field.name}" type="${field.type || "text"}" value="${escapeHtml(field.value || "")}" placeholder="${escapeHtml(field.placeholder || "")}" ${field.required ? "required" : ""}>`;
}

function catalogEditorCard({ title, fields, onSave, onDelete = null, size = "medium" }) {
  const dialog = document.createElement("dialog"); dialog.className = `catalog-editor-dialog catalog-editor-dialog--${size}`;
  const titleId = `catalog-editor-title-${Date.now()}`;
  dialog.setAttribute("aria-labelledby", titleId);
  dialog.innerHTML = `<form method="dialog" class="dialog-card catalog-editor-card"><header><div><span class="eyebrow">CATALOG EDITOR</span><h2 id="${titleId}">${escapeHtml(title)}</h2></div><div class="dialog-actions"><div class="catalog-language dialog-language" role="group" aria-label="编辑语言"><button type="button" class="lang-toggle active" data-lang="zh" aria-pressed="true">中文</button><button type="button" class="lang-toggle" data-lang="en" aria-pressed="false">EN</button></div><button class="icon-button" value="cancel" aria-label="关闭">×</button></div></header><div class="catalog-editor-body"><div class="form-grid">${fields.map(f => `<label data-card-lang="${f.lang || "all"}"><span>${escapeHtml(f.label)}</span>${editorFieldControl(f)}</label>`).join("")}</div></div><footer>${onDelete ? '<button class="button button-danger" type="button" data-delete-card>删除</button>' : ""}<button class="button button-quiet" value="cancel">取消</button><button class="button button-primary" value="default">保存</button></footer></form>`;
  document.body.appendChild(dialog); const form = dialog.querySelector("form");
  const opener = document.activeElement;
  dialog.addEventListener("close", () => opener?.focus(), { once: true });
  const setLang = lang => { dialog.querySelectorAll("[data-card-lang]").forEach(row => row.hidden = !(["all", lang].includes(row.dataset.cardLang))); dialog.querySelectorAll(".lang-toggle").forEach(b => { const active = b.dataset.lang === lang; b.classList.toggle("active", active); b.setAttribute("aria-pressed", String(active)); }); };
  dialog.querySelectorAll(".lang-toggle").forEach(b => b.addEventListener("click", () => setLang(b.dataset.lang))); setLang(state.catalogLanguage || "zh");
  dialog.querySelector("[data-delete-card]")?.addEventListener("click", async event => { try { await runButtonAction(event.currentTarget, "删除中…", async () => { if (await onDelete()) { dialog.close(); dialog.remove(); await loadData(); } }); } catch (error) { showToast(error.message); } });
  form.addEventListener("submit", async event => { event.preventDefault(); if (event.submitter?.value === "cancel") { dialog.close(); dialog.remove(); return; } const data = Object.fromEntries(new FormData(form)); const missing = fields.find(field => field.required && !String(data[field.name] || "").trim()); if (missing) { showToast(`请填写${missing.label}`); form.querySelector(`[name="${missing.name}"]`)?.focus(); return; } try { await runButtonAction(event.submitter, "正在保存…", async () => { await onSave(data); dialog.close(); dialog.remove(); await loadData(); }); } catch (error) { showToast(error.message); } }); dialog.showModal(); dialog.querySelector("input, textarea, select")?.focus();
}

function categoryCard(category = null) { catalogEditorCard({ title: category ? "编辑配置分类" : "添加配置分类", size:"small", fields: [{name:"name",label:"分类标题",lang:"zh",value:category?.name,placeholder:"例如：CRI 共轨套件",required:true},{name:"description",label:"分类描述",lang:"zh",type:"textarea",value:category?.description,placeholder:"例如：适用于共轨喷油器测试"},{name:"name_en",label:"分类标题",lang:"en",value:category?.name_en,placeholder:"例如：CRI Common Rail Kits"},{name:"description_en",label:"分类描述",lang:"en",type:"textarea",value:category?.description_en,placeholder:"例如：Kits for common rail injector testing"}], onSave: data => api(category ? `/api/v1/admin/config-catalog/categories/${category.id}` : "/api/v1/admin/config-catalog/categories", {method:category?"PATCH":"POST",body:JSON.stringify({...data,multiple:true,...(category ? {version:category.version} : {})})}), onDelete: category ? () => deleteConfigCategory(category) : null }); }

const PROFILE_FIELDS = {display_name: "客户名称", phone: "电话", email: "邮箱", address: "地址", linked_user_id: "关联账号"};
const PROFILE_LIMITS = {display_name: 200, phone: 80, email: 320, address: 500};

function validateProfileDraft(values, quote = false) {
  for (const [field, limit] of Object.entries(PROFILE_LIMITS)) {
    const text = String(values[field] || "").trim();
    const max = quote && field === "email" ? 200 : limit;
    if (text.length > max) return {field, message: `${PROFILE_FIELDS[field]}不能超过 ${max} 个字符${quote ? "（本次报价限制）" : ""}`};
    if (field === "display_name" && !text) return {field, message: "请填写客户名称"};
    if (field === "email" && text && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text)) return {field, message: "邮箱格式无效"};
  }
  return null;
}

function profileValuesEqual(a, b) {
  return Object.keys(PROFILE_FIELDS).every(key => String(a[key] || "") === String(b[key] || ""));
}

function profileDiffRows(current, draft) {
  return Object.entries(PROFILE_FIELDS).map(([key, label]) => `<tr${String(current[key] || "") !== String(draft[key] || "") ? ' class="profile-field-changed"' : ""}><th>${label}</th><td>${escapeHtml(current[key] || "—")}</td><td>${escapeHtml(draft[key] || "—")}</td></tr>`).join("");
}

function reviewCustomerProfile(current, draft) {
  const opener = document.activeElement;
  const review = document.createElement("dialog");
  review.className = "catalog-editor-dialog catalog-editor-dialog--medium";
  review.setAttribute("aria-label", "核对客户资料差异");
  review.innerHTML = `<form method="dialog" class="dialog-card catalog-editor-card"><header><h2>核对客户资料差异</h2><button class="icon-button" value="cancel" aria-label="关闭">×</button></header><div class="catalog-editor-body"><p>客户资料与本次输入不同。核对后选择；保留输入不会立即保存。</p><div class="table-wrap"><table class="customer-profile-diff-table"><thead><tr><th>字段</th><th>当前客户资料</th><th>本次输入</th></tr></thead><tbody>${profileDiffRows(current, draft)}</tbody></table></div></div><footer><button class="button button-quiet" value="cancel">取消</button><button class="button button-secondary" value="load">加载客户资料</button><button class="button button-primary" value="keep">已核对，保留本次输入</button></footer></form>`;
  document.body.appendChild(review);
  return new Promise(resolve => {
    review.addEventListener("close", () => { const choice = review.returnValue; review.remove(); opener?.focus(); resolve(choice); }, {once: true});
    review.showModal();
  });
}

function openCustomerProfileEditor(profile = null) {
  let current = profile ? {...profile} : null;
  const opener = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "catalog-editor-dialog catalog-editor-dialog--small customer-profile-editor";
  dialog.setAttribute("aria-label", profile ? "编辑客户资料" : "添加客户资料");
  dialog.innerHTML = `<form method="dialog" class="dialog-card catalog-editor-card" novalidate><header><h2>${profile ? "编辑客户资料" : "添加客户资料"}</h2><button class="icon-button" value="cancel" aria-label="关闭">×</button></header><div class="catalog-editor-body"><div class="form-grid">${Object.entries(PROFILE_LIMITS).map(([key, limit]) => `<label><span>${PROFILE_FIELDS[key]}</span>${key === "address" ? `<textarea name="${key}" maxlength="${limit}" rows="3">${escapeHtml(profile?.[key] || "")}</textarea>` : `<input name="${key}" type="${key === "email" ? "email" : key === "phone" ? "tel" : "text"}" maxlength="${limit}" value="${escapeHtml(profile?.[key] || "")}"${key === "display_name" ? " required" : ""}>`}<small class="field-error" data-profile-error="${key}" role="alert"></small></label>`).join("")}</div><p class="form-error" role="alert" hidden></p></div><footer><button class="button button-quiet" value="cancel">取消</button><button class="button button-primary" value="save">保存</button></footer></form>`;
  document.body.appendChild(dialog);
  const form = $("form", dialog);
  let saving = false;
  const feedback = $(".form-error", dialog);
  const writeValues = values => Object.keys(PROFILE_LIMITS).forEach(key => { form.elements[key].value = values[key] || ""; });
  const showFailure = error => {
    feedback.textContent = error.message; feedback.hidden = false;
    if (error.field && form.elements[error.field]) {
      form.elements[error.field].setAttribute("aria-invalid", "true");
      $(`[data-profile-error="${error.field}"]`, form).textContent = error.message;
      form.elements[error.field].focus();
    }
  };
  dialog.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
  dialog.addEventListener("close", () => { dialog.remove(); opener?.focus(); }, {once: true});
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (saving) return;
    if (event.submitter?.value === "cancel") { dialog.close(); return; }
    clearAccountErrors(form);
    $$('[data-profile-error]', form).forEach(error => { error.textContent = ""; });
    const draft = {...Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()])), linked_user_id: current?.linked_user_id || null};
    const invalid = validateProfileDraft(draft);
    if (invalid) { showFailure(invalid); return; }
    saving = true;
    const editingControls = [...form.querySelectorAll("input, textarea, button[value=cancel]")];
    editingControls.forEach(control => { control.disabled = true; });
    try {
      await runButtonAction(event.submitter, "正在保存…", async () => {
        await api(current ? `/api/v1/staff/customer-profiles/${encodeURIComponent(current.id)}` : "/api/v1/staff/customer-profiles", {method: current ? "PUT" : "POST", body: JSON.stringify({...draft, ...(current ? {version: current.version} : {})})});
        dialog.close();
        await loadCustomerProfiles();
      });
    } catch (error) {
      showFailure(error);
      if (error.status === 409 && current) {
        try {
          const latest = await api(`/api/v1/staff/customer-profiles/${encodeURIComponent(current.id)}`);
          const choice = await reviewCustomerProfile(latest, draft);
          if (choice === "load" || choice === "keep") {
            current = latest;
            if (choice === "load") writeValues(latest);
            feedback.textContent = "已核对当前版本，请再次点击保存。";
          }
        } catch (failure) { showFailure(failure); }
      }
    } finally { saving = false; editingControls.forEach(control => { control.disabled = false; }); }
  });
  dialog.showModal();
  form.elements.display_name.focus();
}

async function viewCustomerProfileHistory(profileId) {
  const opener = document.activeElement;
  const result = await api(`/api/v1/staff/customer-profiles/${encodeURIComponent(profileId)}/history`);
  const dialog = document.createElement("dialog");
  dialog.className = "catalog-editor-dialog catalog-editor-dialog--medium";
  dialog.dataset.dynamic = "true";
  dialog.setAttribute("aria-label", "客户资料修改记录");
  const items = result.items || [];
  const cards = items.map((entry, index) => {
    const snapshot = entry.snapshot || {}, previous = items[index + 1]?.snapshot;
    const fields = Object.entries(PROFILE_FIELDS).map(([key, label]) => {
      const changed = previous && String(previous[key] || "") !== String(snapshot[key] || "");
      return `<div${changed ? ' class="profile-field-changed"' : ""}><dt>${label}${changed ? " · 已修改" : ""}</dt><dd>${escapeHtml(snapshot[key] || (changed ? "已清空" : "未填写"))}</dd>${changed ? `<dd class="business-cell-meta">之前：${escapeHtml(previous[key] || "未填写")}</dd>` : ""}</div>`;
    }).join("");
    return `<article><strong>${entry.event === "created" ? "创建" : "修改"} · V${escapeHtml(snapshot.version || entry.revision_number)}</strong><small>${escapeHtml(formatDateTime(entry.created_at))} · ${escapeHtml(entry.changed_by_name || entry.changed_by)}</small><dl>${fields}</dl></article>`;
  }).join("");
  dialog.innerHTML = `<form method="dialog" class="dialog-card catalog-editor-card"><header><h2>客户资料修改记录</h2><button class="icon-button" value="cancel" aria-label="关闭">×</button></header><div class="catalog-editor-body"><div class="customer-profile-history">${cards || '<div class="empty">暂无修改记录</div>'}</div></div><footer><button class="button button-primary" value="cancel">关闭</button></footer></form>`;
  document.body.appendChild(dialog);
  dialog.addEventListener("close", () => { dialog.remove(); opener?.focus(); }, {once: true});
  dialog.showModal();
}


async function addConfigOption(categoryId) { catalogEditorCard({ title:"添加配置", size:"medium", fields:[{name:"code",label:"配置编号",lang:"all",placeholder:"例如：BTK-1019",required:true},{name:"name",label:"配置名称",lang:"zh",placeholder:"例如：共轨喷油器测试套件",required:true},{name:"description",label:"配置描述",lang:"zh",type:"textarea",placeholder:"例如：适用于 Bosch CRIN4.2"},{name:"name_en",label:"配置名称",lang:"en",placeholder:"例如：Injector Test Kit"},{name:"description_en",label:"配置描述",lang:"en",type:"textarea",placeholder:"例如：For Bosch CRIN4.2"},{name:"image_path",label:"配置图片",lang:"all",placeholder:"上传图片或填写现有路径"},{name:"price",label:"人民币单价",lang:"all",type:"number",placeholder:"例如：1500"},{name:"price_usd",label:"美元单价",lang:"all",type:"number",placeholder:"例如：210"}], onSave:data=>api("/api/v1/admin/config-catalog/options",{method:"POST",body:JSON.stringify({...data,category_id:categoryId,price:Number(data.price||0),price_usd:Number(data.price_usd||0),enabled:true})}) }); }

// Unified bilingual add-device editor.
function addProductButton() {
  const panel = $("#product-catalog-actions");
  if (!panel || $("#add-product-button")) return;
  const button = document.createElement("button");
  button.id = "add-product-button"; button.className = "button button-secondary"; button.textContent = "添加设备";
  button.addEventListener("click", () => catalogEditorCard({ title:"添加设备", size:"large", fields:[
    {name:"id",label:"设备编号",lang:"all",placeholder:"例如：CR999",required:true},
    {name:"name",label:"设备名称",lang:"zh",placeholder:"例如：BOTEN CR999",required:true},
    {name:"title_name",label:"产品标题",lang:"zh",placeholder:"例如：共轨喷油器试验台",required:true},
    {name:"description",label:"设备概况",lang:"zh",type:"textarea",placeholder:"例如：适用于共轨喷油器测试"},
    {name:"name_en",label:"设备名称",lang:"en",placeholder:"例如：BOTEN CR999"},
    {name:"title_name_en",label:"产品标题",lang:"en",placeholder:"例如：Common Rail Test Bench"},
    {name:"description_en",label:"设备概况",lang:"en",type:"textarea",placeholder:"例如：Designed for common rail testing"},
    {name:"base_price",label:"人民币单价",lang:"all",type:"number",placeholder:"例如：158000"},
    {name:"price_usd",label:"美元单价",lang:"all",type:"number",placeholder:"例如：22000"}
  ], onSave:data => api("/api/v1/admin/products",{method:"POST",body:JSON.stringify({...data,base_price:Number(data.base_price||0),price_usd:Number(data.price_usd||0)})}) }));
  panel.appendChild(button);
}

async function saveConfigOption(event) {
  event.preventDefault(); const form=event.currentTarget; if(event.submitter?.value==="cancel"){form.closest("dialog")?.close();return;}
  const payload={code:form.elements.code.value.trim(),name:form.elements.name.value.trim(),name_en:form.elements.name_en.value.trim(),image_path:form.elements.image_path.value.trim()||null,description:form.elements.description.value.trim(),description_en:form.elements.description_en.value.trim(),notes:form.elements.notes.value.trim(),price:Number(form.elements.price.value||0),price_usd:Number(form.elements.price_usd?.value||0),enabled:form.elements.enabled.checked};
  payload.version = Number(form.dataset.optionVersion);
  try{await runButtonAction(event.submitter,"正在保存…",async()=>{await api(`/api/v1/admin/config-catalog/options/${form.elements.option_id.value}`,{method:"PATCH",body:JSON.stringify(payload)});$("#config-option-dialog").close();showToast("配置条目已保存");await loadData();});}catch(failure){const error=$("#config-option-error");error.textContent=failure.code === "CATALOG_VERSION_CONFLICT" ? "该配置已更新，请关闭编辑窗口并刷新目录后重新编辑；本次修改未保存。" : failure.message;error.hidden=false;}
}

document.addEventListener("DOMContentLoaded", async () => {
  bindDashboardEvents();
  setSidebarCollapsed(localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true", false);
  restoreUserFilterState(); restoreBusinessFilterState(); bindEvents();
  window.addEventListener("online", () => { void checkApi(); void restoreSession(); });
  await checkApi(); await restoreSession();
});
document.addEventListener("click", (event) => {
  if (event.target.closest("[data-catalog-lang]")) setTimeout(renderProducts, 0);
});

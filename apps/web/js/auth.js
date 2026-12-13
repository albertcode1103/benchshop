const USER_TOKEN_KEY = "boten_user_token";
const ADMIN_TOKEN_KEY = "boten_admin_token";
let currentUser = null;
let homeSessionCheck;
let homeSessionUnavailable = false;
let authMode = "login";
let authIdentifierMode = localStorage.getItem("boten-language") === "en" ? "email" : "phone";
let pendingAuthenticatedAction = null;
const authSubscribers = [];
let phoneCountries = [];
const countryLists = new Map();
let authSubmitting = false;
const authText = (key, zh, en) => {
  const translated = window.botenI18n?.t(key);
  return translated && translated !== key ? translated : (localStorage.getItem("boten-language") === "en" ? en : zh);
};

function refreshAuthCopy() {
  const text = (key, zh, en) => authText(key, zh, en);
  const isEnglish = localStorage.getItem("boten-language") === "en";
  const isRegister = authMode === "register";
  document.querySelectorAll('[data-auth-text="name"]').forEach((item) => { item.textContent = text("name", "姓名", "Name"); });
  document.querySelectorAll('[data-auth-text="email"]').forEach((item) => {
    item.textContent = isRegister ? (isEnglish ? "Email (required)" : "邮箱（选填）") : text("email", "邮箱", "Email");
  });
  document.querySelectorAll('[data-auth-text="phone"]').forEach((item) => {
    item.textContent = isRegister ? (isEnglish ? "Phone (required)" : "手机号（必填）") : text("phone", "手机号", "Phone");
  });
  const countryLabel = text("countryRegion", "国家／地区", "Country / region");
  document.querySelectorAll('[data-auth-text="country"]').forEach((item) => { item.textContent = countryLabel; });
  document.querySelectorAll(".auth-method-tab").forEach((tab) => { tab.textContent = text(tab.dataset.authIdentifier, tab.dataset.authIdentifier === "email" ? "邮箱" : "手机号", tab.dataset.authIdentifier === "email" ? "Email" : "Phone"); });
  document.querySelector(".auth-method-tabs")?.setAttribute("aria-label", text("loginMethod", "登录方式", "Sign-in method"));
  document.getElementById("auth-name")?.setAttribute("placeholder", text("nameHint", "请输入姓名", "Your name"));
  document.getElementById("auth-email")?.setAttribute("placeholder", text("emailHint", "name@example.com", "name@example.com"));
  document.getElementById("auth-country")?.setAttribute("aria-label", countryLabel);
  document.getElementById("auth-phone")?.setAttribute("aria-label", text("phoneNumber", "实际手机号", "Phone number"));
  document.getElementById("auth-phone")?.setAttribute("placeholder", text("phoneHint", "1590000000", "1590000000"));
  document.getElementById("auth-password-label").textContent = text("password", "密码", "Password");
  document.getElementById("auth-password")?.setAttribute("placeholder", text("passwordHint", "至少 8 个字符", "8+ characters"));
  document.getElementById("auth-close")?.setAttribute("aria-label", text("close", "关闭", "Close"));
  document.getElementById("account-profile-entry").textContent = text("profileCenter", "个人中心", "Profile");
  document.getElementById("account-admin-entry").textContent = text("enterAdmin", "管理后台", "Admin");
  document.getElementById("account-share-entry").textContent = text("viewShare", "查看分享", "View Share");
  document.getElementById("account-logout").textContent = text("logout", "退出登录", "Sign out");
}

class AuthRequestError extends Error {
  constructor(message, { code = "REQUEST_FAILED", field = null, status = 0, requestId = "", retryAfter = 0 } = {}) {
    super(message); this.name = "AuthRequestError"; this.code = code; this.field = field; this.status = status; this.requestId = requestId; this.retryAfter = retryAfter;
  }
}

const AUTH_ERROR_COPY = {
  ACCOUNT_EMAIL_INVALID: ["请输入有效的邮箱地址。", "Enter a valid email address."],
  ACCOUNT_EMAIL_REQUIRED: ["请填写邮箱。", "Email is required."],
  ACCOUNT_EMAIL_DUPLICATE: ["该邮箱已被其他账号使用。", "This email is already used by another account."],
  ACCOUNT_PHONE_INVALID: ["手机号格式或长度与所选国家／地区不匹配。", "Enter a valid phone number for the selected country or region."],
  ACCOUNT_PHONE_REQUIRED: ["请选择国家／地区并填写手机号。", "Country or region and phone number are required."],
  ACCOUNT_PHONE_DUPLICATE: ["该手机号已被其他账号使用。", "This phone number is already used by another account."],
  ACCOUNT_PHONE_COUNTRY_INVALID: ["请选择有效的国家／地区。", "Select a valid country or region."],
  ACCOUNT_CONTACT_REQUIRED: ["邮箱和手机号至少保留一项。", "Keep at least an email address or phone number."],
  ACCOUNT_NAME_REQUIRED: ["请填写姓名。", "Enter your name."],
  ACCOUNT_PASSWORD_TOO_SHORT: ["密码至少需要 8 个字符。", "The password must contain at least 8 characters."],
  ACCOUNT_PASSWORD_TOO_LONG: ["密码不能超过 128 个字符。", "The password cannot exceed 128 characters."],
  ACCOUNT_CURRENT_PASSWORD_INVALID: ["当前密码不正确，请重新输入。", "The current password is incorrect. Try again."],
  ACCOUNT_PASSWORD_CONFIRMATION_MISMATCH: ["两次输入的新密码不一致。", "The new passwords do not match."],
  ACCOUNT_IDENTIFIER_REQUIRED: ["请填写邮箱或手机号。", "Enter an email address or phone number."],
  ACCOUNT_CREDENTIALS_INVALID: ["账号或密码不正确，请重新输入。", "The account or password is incorrect. Try again."],
  ACCOUNT_SESSION_EXPIRED: ["登录状态已失效，请重新登录。", "Your session has expired. Sign in again."],
  ACCOUNT_PERMISSION_DENIED: ["当前账号没有执行此操作的权限。", "Your account does not have permission for this action."],
  ACCOUNT_RATE_LIMITED: ["尝试次数过多，请稍后再试。", "Too many attempts. Try again later."],
  SHARE_CODE_INVALID: ["分享码必须是 6 位数字。", "The share code must contain 6 digits."],
  SHARE_NOT_FOUND: ["分享码不存在，请核对六位分享码后重试。", "The share code was not found. Check the six-digit code and try again."],
  SHARE_EXPIRED: ["分享码已过期，请联系分享者重新生成。", "This share code has expired. Ask the sender to create a new one."],
  SHARE_CLOSED: ["分享已被关闭，请联系分享者重新启用或生成新分享。", "This share was closed. Ask the sender to reopen it or create a new share."],
  SHARE_NO_AVAILABLE_ITEMS: ["该分享中没有当前可加入购物车的内容。", "This share has no items currently available to add."],
  ACCOUNT_VALIDATION_FAILED: ["请检查填写内容后重试。", "Check the entered information and try again."],
  SERVER_UNAVAILABLE: ["服务器暂时无法处理请求，请稍后重试。", "The server cannot complete the request right now. Try again later."],
  REQUEST_TIMEOUT: ["服务器响应超时，请确认网络后重试。", "The server took too long to respond. Check your connection and try again."],
  NETWORK_UNAVAILABLE: ["网络暂不可用，请检查连接或服务状态后重试。", "Network unavailable. Check your connection or service status and try again."]
};

function authErrorCopy(code) {
  const copy = AUTH_ERROR_COPY[code];
  return copy?.[localStorage.getItem("boten-language") === "en" ? 1 : 0];
}

async function authRequest(path, options = {}) {
  const token = sessionStorage.getItem(USER_TOKEN_KEY);
  const { timeout = 15000, onResponse, ...requestOptions } = options;
  const user = currentUser;
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(`${CATALOG_API_BASE}/api/v1${path}`, {
      ...requestOptions,
      headers: {
        "Content-Type": "application/json",
        "X-UI-Language": localStorage.getItem("boten-language") === "en" ? "en" : "zh-CN",
        ...window.botenBrowserSession.headers(CATALOG_API_BASE, token, path === "/auth/me" || path === "/auth/login" || path === "/auth/register" ? undefined : user?.id),
        ...(requestOptions.headers || {})
      },
      signal: controller.signal
    });
    if (response.ok) onResponse?.(response);
    if (response.status === 204) return null;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = body.error?.code || response.headers.get("X-Error-Code") || `HTTP_${response.status}`;
      if (code === "ACCOUNT_SESSION_EXPIRED" && user && currentUser === user && path !== "/auth/me") expireHomeSession();
      const requestId = body.request_id || response.headers.get("X-Request-ID") || "";
      const detail = typeof body.detail === "string" ? body.detail
        : (typeof body.detail?.message === "string" ? body.detail.message : "");
      const validationMessage = response.status === 422
        ? authText("requestValidationFailed", "提交内容校验失败，请检查填写内容并刷新页面后重试。", "The submitted content is invalid. Check the fields and refresh the page before retrying.") : "";
      const message = response.status >= 500 ? authErrorCopy("SERVER_UNAVAILABLE") : (authErrorCopy(code) || detail || validationMessage || `${authText("requestFailed", "请求失败", "Request failed")} (${response.status})`);
      throw new AuthRequestError(message, { code, field: body.error?.field, status: response.status, requestId, retryAfter: Number(response.headers.get("Retry-After") || 0) });
    }
    return body;
  } catch (failure) {
    if (failure instanceof AuthRequestError) throw failure;
    if (failure?.name === "AbortError") throw new AuthRequestError(authErrorCopy("REQUEST_TIMEOUT"), { code: "REQUEST_TIMEOUT" });
    throw new AuthRequestError(authErrorCopy("NETWORK_UNAVAILABLE"), { code: "NETWORK_UNAVAILABLE" });
  } finally {
    clearTimeout(timeoutHandle);
  }
}

function isAuthenticated() {
  return Boolean(currentUser && currentUser.role !== "guest");
}

function subscribeAuth(listener) {
  authSubscribers.push(listener);
}

function notifyAuth() {
  renderAccountState();
  authSubscribers.forEach((listener) => listener(currentUser));
}

function setAuthMode(mode) {
  authMode = mode;
  if (mode === "login") authIdentifierMode = localStorage.getItem("boten-language") === "en" ? "email" : "phone";
  refreshAuthCopy();
  document.querySelectorAll(".register-only").forEach((field) => { field.hidden = mode !== "register"; });
  document.getElementById("auth-name").required = mode === "register";
  document.getElementById("auth-title").textContent = mode === "register" ? authText("createAccount", "创建账号", "Create account") : authText("loginTitle", "登录账号", "Sign in");
  document.getElementById("auth-submit").textContent = mode === "register" ? authText("registerContinue", "注册并继续", "Register") : authText("login", "登录", "Sign in");
  document.getElementById("auth-password").autocomplete = mode === "register" ? "new-password" : "current-password";
  const isEnglish = localStorage.getItem("boten-language") === "en";
  document.getElementById("auth-mode-switch").innerHTML = mode === "register"
    ? `${isEnglish ? "Already have an account?" : "已有账号？"}<button class="auth-link" type="button" data-auth-mode="login">${authText("login", "登录", "Sign in")}</button>`
    : `${isEnglish ? "New here?" : "还没有账号？"}<button class="auth-link" type="button" data-auth-mode="register">${authText("register", "注册", "Register")}</button>`;
  refreshAuthIdentifierFields();
  document.getElementById("auth-error").hidden = true;
  window.botenWechatAuth?.refresh();
}

function setAuthIdentifierMode(mode) {
  authIdentifierMode = mode;
  refreshAuthIdentifierFields();
  document.getElementById("auth-error").hidden = true;
}

function refreshAuthIdentifierFields() {
  const isRegister = authMode === "register";
  const isEmail = authIdentifierMode === "email";
  const isEnglish = localStorage.getItem("boten-language") === "en";
  document.querySelectorAll(".auth-method-tab").forEach((tab) => { const active = tab.dataset.authIdentifier === authIdentifierMode; tab.classList.toggle("active", active); tab.setAttribute("aria-selected", String(active)); tab.tabIndex = active ? 0 : -1; });
  document.querySelector(".auth-method-tabs").hidden = isRegister;
  document.getElementById("auth-email-field").hidden = !isRegister && !isEmail;
  document.getElementById("auth-phone-field").hidden = !isRegister && isEmail;
  document.getElementById("auth-email").required = isRegister ? isEnglish : isEmail;
  document.getElementById("auth-phone").required = isRegister || !isEmail;
  document.getElementById("auth-country").required = isRegister || !isEmail;
  document.getElementById("auth-email").setAttribute("aria-required", String(isRegister ? isEnglish : isEmail));
  document.getElementById("auth-phone").setAttribute("aria-required", String(isRegister || !isEmail));
  document.getElementById("auth-country").setAttribute("aria-required", String(isRegister || !isEmail));
  window.botenCountryPicker?.sync(document.getElementById("auth-country"));
}

function authPhone(prefix = "auth") {
  const country = document.getElementById(`${prefix}-country`).value;
  const phone = document.getElementById(`${prefix}-phone`).value.trim().replace(/\s+/g, "");
  if (!country || !/^\d{4,15}$/.test(phone)) throw new Error(authText("invalidPhone", "请选择国家／地区并输入有效手机号", "Select a country or region and enter a valid phone number"));
  return { country, phone };
}

function authIdentifier() {
  return authIdentifierMode === "email" ? document.getElementById("auth-email").value.trim().toLowerCase() : "";
}

function updateCallingCode(prefix = "auth", empty = "—") {
  const country = phoneCountries.find((item) => item.code === document.getElementById(`${prefix}-country`)?.value);
  const output = document.getElementById(`${prefix}-calling-code`);
  if (output) output.textContent = country?.calling_code || empty;
}

function requestPhoneCountries(language) {
  if (!countryLists.has(language)) {
    const request = authRequest(`/auth/countries?lang=${language}`).then(body => {
      const items = body?.items;
      if (!Array.isArray(items) || !items.length || !items.every(item =>
        typeof item?.code === "string" && /^[A-Z]{2}$/.test(item.code) &&
        typeof item.name === "string" && item.name.trim() &&
        typeof item.calling_code === "string" && /^\+\d{1,3}$/.test(item.calling_code))) {
        throw new Error("Invalid country list");
      }
      return items;
    }).catch(error => {
      countryLists.delete(language);
      throw error;
    });
    countryLists.set(language, request);
  }
  return countryLists.get(language);
}

async function loadPhoneCountries() {
  const language = localStorage.getItem("boten-language") === "en" ? "en" : "zh";
  try {
    phoneCountries = await requestPhoneCountries(language);
  } catch (_) {
    phoneCountries = [{ code: "CN", name: language === "en" ? "China" : "中国", calling_code: "+86" }];
  }
  ["auth", "profile"].forEach((prefix) => {
    const select = document.getElementById(`${prefix}-country`);
    if (!select) return;
    const previous = select.value || localStorage.getItem("boten-phone-country") || "CN";
    select.replaceChildren(new Option(language === "en" ? "Select country or region" : "请选择国家／地区", ""));
    phoneCountries.forEach(({ name, code, calling_code }) => select.add(new Option(`${name} (${calling_code})`, code)));
    select.value = phoneCountries.some((item) => item.code === previous) ? previous : "";
    window.botenCountryPicker?.mount(select, phoneCountries, language);
    updateCallingCode(prefix);
  });
}

function openAuthDialog(mode = "login") {
  const dialog = document.getElementById("auth-dialog");
  if (isAuthenticated()) return;
  setAuthMode(mode);
  if (!dialog.open) dialog.showModal();
}

function closeAccountMenu({ restoreFocus = false } = {}) {
  const menu = document.getElementById("account-menu");
  const toggle = document.getElementById("account-toggle");
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  toggle?.setAttribute("aria-expanded", "false");
  if (restoreFocus) toggle?.focus();
}

function toggleAccountMenu() {
  if (!isAuthenticated()) {
    openAuthDialog("login");
    return;
  }
  const menu = document.getElementById("account-menu");
  const toggle = document.getElementById("account-toggle");
  const opening = Boolean(menu?.hidden);
  if (!menu) return;
  menu.hidden = !opening;
  toggle?.setAttribute("aria-expanded", String(opening));
  if (opening) menu.querySelector('[role="menuitem"]:not([hidden])')?.focus();
}

function requireLogin(action) {
  if (isAuthenticated()) {
    return Promise.resolve(action());
  }
  pendingAuthenticatedAction = action;
  openAuthDialog("login");
  return Promise.resolve(false);
}

function renderAccountState() {
  const label = document.getElementById("account-label");
  if (!label) return;
  const role = String(currentUser?.role || "").trim().toLowerCase();
  const canEnterAdmin = isAuthenticated() && (role === "admin" || role === "sales");
  const adminEntry = document.getElementById("account-admin-entry");
  adminEntry.toggleAttribute("hidden", !canEnterAdmin);
  adminEntry.setAttribute("aria-hidden", String(!canEnterAdmin));
  label.textContent = isAuthenticated() ? (currentUser.display_name || currentUser.email || currentUser.phone || authText("accountFallback", "账号", "Account")) : authText("login", "登录", "Sign in");
  document.getElementById("account-toggle")?.setAttribute("aria-label", isAuthenticated()
    ? `${authText("accountFallback", "账号", "Account")}: ${label.textContent}`
    : authText("login", "登录", "Sign in"));
  if (isAuthenticated()) {
    const display = currentUser.display_name || `BOTEN ${authText("user", "用户", "User")}`;
    document.getElementById("account-menu-name").textContent = display;
    document.getElementById("account-menu-contact").textContent = currentUser.email || [currentUser.phone_calling_code, currentUser.phone].filter(Boolean).join(" ") || "";
  } else closeAccountMenu();
}

function enterAdmin() {
  if (!isAuthenticated() || !["admin", "sales"].includes(currentUser.role)) return;
  const token = sessionStorage.getItem(USER_TOKEN_KEY);
  closeAccountMenu();
  if (token) sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
  const adminWindow = window.open("./admin/", "_blank");
  if (!adminWindow) return;
  adminWindow.focus();
}

async function submitAuth(event) {
  event.preventDefault();
  if (authSubmitting) return;
  authSubmitting = true;
  const error = document.getElementById("auth-error");
  const submit = document.getElementById("auth-submit");
  const password = document.getElementById("auth-password").value;
  error.hidden = true;
  document.querySelectorAll("#auth-form [aria-invalid]").forEach((field) => field.removeAttribute("aria-invalid"));
  submit.disabled = true;
  submit.setAttribute("aria-busy", "true");
  submit.textContent = authMode === "register" ? authText("registering", "注册中…", "Registering…") : authText("signingIn", "登录中…", "Signing in…");
  try {
    const isEnglish = localStorage.getItem("boten-language") === "en";
    if (authMode === "register" && !document.getElementById("auth-name").value.trim()) throw new Error(authText("nameHint", "请输入姓名", "Enter your name"));
    if (((authMode === "register" && isEnglish) || (authMode === "login" && authIdentifierMode === "email")) && !document.getElementById("auth-email").value.trim()) throw new Error(authText("emailHint", "请输入邮箱", "Enter your email"));
    if (!password) throw new Error(authText("passwordHint", "请输入密码", "Enter your password"));
    if (authMode === "register" && password.length < 8) throw new Error(authText("passwordHint", "密码至少 8 个字符", "Password must be at least 8 characters"));
    const payload = authMode === "register"
      ? {
          display_name: document.getElementById("auth-name").value.trim(),
          email: document.getElementById("auth-email").value.trim().toLowerCase() || null,
          password
        }
      : (authIdentifierMode === "email" ? { identifier: authIdentifier(), password } : { phone_country: authPhone().country, phone: authPhone().phone, password });
    if (authMode === "register") {
      const parsedPhone = authPhone();
      payload.phone_country = parsedPhone.country;
      payload.phone = parsedPhone.phone;
    }
    const result = window.botenWechatAuth?.pending()
      ? await window.botenWechatAuth.submit(authMode, payload)
      : await authRequest(`/auth/${authMode}`, { method: "POST", body: JSON.stringify(payload) });
    window.botenBrowserSession.clearLegacyTokens();
    if (result.session.token) sessionStorage.setItem(USER_TOKEN_KEY, result.session.token);
    currentUser = result.user;
    homeSessionUnavailable = false;
    window.botenBrowserSession.watch(result.session.expires_at, expireHomeSession);
    notifyAuth();
    const action = pendingAuthenticatedAction;
    pendingAuthenticatedAction = null;
    document.getElementById("auth-dialog").close();
    document.getElementById("auth-form").reset();
    if (action) await action();
  } catch (failure) {
    error.textContent = formatAuthError(failure, authMode === "register" ? "register" : "login");
    error.hidden = false;
    const candidates = authMode === "register"
      ? (localStorage.getItem("boten-language") === "en"
        ? [document.getElementById("auth-name"), document.getElementById("auth-email"), document.getElementById("auth-country"), document.getElementById("auth-phone"), document.getElementById("auth-password")]
        : [document.getElementById("auth-name"), document.getElementById("auth-country"), document.getElementById("auth-phone"), document.getElementById("auth-password"), document.getElementById("auth-email")])
      : [document.getElementById(authIdentifierMode === "email" ? "auth-email" : "auth-phone"), document.getElementById("auth-password")];
    const fieldMap = { display_name: "auth-name", email: "auth-email", phone_country: "auth-country", phone: "auth-phone", identifier: authIdentifierMode === "email" ? "auth-email" : "auth-phone", password: "auth-password" };
    const target = document.getElementById(fieldMap[failure.field]) || candidates.find((field) => field && !field.value.trim()) || (failure.code === "ACCOUNT_CREDENTIALS_INVALID" ? document.getElementById("auth-password") : candidates[0]);
    const field = window.botenCountryPicker?.control(target) ?? target;
    field?.setAttribute("aria-invalid", "true"); field?.focus();
  } finally {
    authSubmitting = false;
    submit.disabled = false;
    submit.removeAttribute("aria-busy");
    submit.textContent = authMode === "register" ? authText("registerContinue", "注册并继续", "Register") : authText("login", "登录", "Sign in");
    window.botenWechatAuth?.refresh();
  }
}

async function logoutUser() {
  try { await authRequest("/auth/logout", { method: "POST" }); }
  catch (error) {
    if (error.status !== 401) { window.alert(error.message); return; }
  }
  expireHomeSession();
}

function expireHomeSession() {
  window.botenBrowserSession.clearLegacyTokens();
  window.botenBrowserSession.watch(null);
  currentUser = null;
  pendingAuthenticatedAction = null;
  closeAccountMenu();
  const authDialog = document.getElementById("auth-dialog");
  if (authDialog?.open) authDialog.close();
  notifyAuth();
}

function restoreHomeSession() {
  if (homeSessionCheck) return homeSessionCheck;
  const previous = currentUser;
  homeSessionCheck = authRequest("/auth/me", { onResponse(response) {
    if (currentUser === previous) window.botenBrowserSession.watch(response.headers.get("X-BenchShop-Session-Expires"), expireHomeSession);
  } }).then((user) => {
    if (currentUser !== previous || authSubmitting) return;
    currentUser = user;
    homeSessionUnavailable = false;
    notifyAuth();
  }).catch((error) => {
    if (currentUser !== previous || authSubmitting) return;
    homeSessionUnavailable = error.status !== 401;
    if (!homeSessionUnavailable) expireHomeSession();
  }).finally(() => { homeSessionCheck = null; });
  return homeSessionCheck;
}

function formatAuthError(error, context = "login") {
  const lang = localStorage.getItem("boten-language") === "en";
  const translated = authErrorCopy(error?.code);
  if (translated) {
    if (error.code === "ACCOUNT_RATE_LIMITED" && error.retryAfter) return lang ? `${translated} Retry in about ${error.retryAfter} seconds.` : `${translated} 约 ${error.retryAfter} 秒后可重试。`;
    if (error.code === "SERVER_UNAVAILABLE" && error.requestId) return lang ? `${translated} Reference: ${error.requestId}` : `${translated} 问题编号：${error.requestId}`;
    return translated;
  }
  if (context === "password") return lang ? "Password change failed. Check your current password and requirements." : "修改密码失败，请检查当前密码和新密码要求。";
  if (context === "contact") return lang ? "Account details could not be saved. Check the fields and current password." : "账号信息保存失败，请检查填写内容和当前密码。";
  return error?.message || (lang ? "Unable to complete the request." : "操作未完成，请稍后重试。");
}

async function initAuth() {
  document.getElementById("account-toggle")?.addEventListener("click", async () => {
    if (homeSessionUnavailable) {
      await restoreHomeSession();
      if (homeSessionUnavailable) { window.alert(authErrorCopy("NETWORK_UNAVAILABLE")); return; }
    }
    if (currentUser?.role === "customer" && window.openAccountQuotes) window.openAccountQuotes();
    else toggleAccountMenu();
  });
  document.getElementById("auth-close")?.addEventListener("click", () => document.getElementById("auth-dialog").close());
  document.getElementById("auth-dialog")?.addEventListener("close", () => {
    // A restored action must only survive the successful-login path above.
    // Closing, cancelling, or abandoning the dialog never submits an inquiry.
    pendingAuthenticatedAction = null;
    window.botenWechatAuth?.cancel();
  });
  document.getElementById("account-logout")?.addEventListener("click", logoutUser);
  document.getElementById("account-profile-entry")?.addEventListener("click", () => { closeAccountMenu(); window.location.assign("./account/#profile"); });
  document.getElementById("account-share-entry")?.addEventListener("click", () => { closeAccountMenu(); window.openCustomerShareDialog?.(); });
  document.getElementById("auth-country")?.addEventListener("change", () => { localStorage.setItem("boten-phone-country", document.getElementById("auth-country").value); updateCallingCode("auth"); });
  document.getElementById("account-admin-entry")?.addEventListener("click", enterAdmin);
  document.getElementById("auth-form")?.addEventListener("submit", submitAuth);
  document.getElementById("auth-form")?.addEventListener("input", (event) => {
    event.target.removeAttribute?.("aria-invalid");
    const error = document.getElementById("auth-error"); if (error) error.hidden = true;
  });
  document.getElementById("auth-mode-switch")?.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-auth-mode]");
    if (trigger) setAuthMode(trigger.dataset.authMode);
  });
  document.querySelectorAll(".auth-method-tab").forEach((tab) => tab.addEventListener("click", () => setAuthIdentifierMode(tab.dataset.authIdentifier)));
  document.querySelector(".auth-method-tabs")?.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const tabs = Array.from(event.currentTarget.querySelectorAll(".auth-method-tab")); const current = tabs.indexOf(document.activeElement); if (current < 0) return;
    event.preventDefault(); const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    setAuthIdentifierMode(tabs[next].dataset.authIdentifier); tabs[next].focus();
  });
  document.getElementById("account-menu")?.addEventListener("keydown", (event) => {
    const items = Array.from(event.currentTarget.querySelectorAll('[role="menuitem"]:not([hidden]), [role="menuitemcheckbox"]:not([hidden])'));
    const current = items.indexOf(document.activeElement);
    if (event.key === "Escape") { event.preventDefault(); closeAccountMenu({ restoreFocus: true }); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) || !items.length) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (Math.max(current, 0) + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next].focus();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest(".account-menu-anchor")) closeAccountMenu();
  });
  await loadPhoneCountries();
  refreshAuthCopy();
  setAuthIdentifierMode(authIdentifierMode);

  await restoreHomeSession();
  window.addEventListener("online", restoreHomeSession);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && (currentUser || homeSessionUnavailable)) void restoreHomeSession();
  });
  notifyAuth();
  await window.botenWechatAuth?.init();
  const pageUrl = new URL(window.location.href);
  if (!currentUser && pageUrl.searchParams.get("auth") === "login") {
    pageUrl.searchParams.delete("auth");
    history.replaceState(null, "", `${pageUrl.pathname}${pageUrl.search}${pageUrl.hash}`);
    openAuthDialog("login");
  }
}

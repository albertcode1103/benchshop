(() => {
  const start = document.getElementById("wechat-auth-start");
  const status = document.getElementById("wechat-auth-status");
  const pendingKey = "boten-wechat-pending";
  const viewKey = "boten-wechat-return-view";
  const catalogDraftKey = "boten-wechat-catalog-draft";
  if (!start || !status) return;

  let enabled = false;
  let firstBinding = false;
  let feedback = "";
  const t = (zh, en) => localStorage.getItem("boten-language") === "en" ? en : zh;
  const request = (action, payload) => authRequest("/auth/wechat/" + action, {
    method: "POST", body: JSON.stringify(payload),
  });

  function refresh() {
    start.hidden = !enabled || firstBinding;
    start.textContent = t("微信快捷登录", "Sign in with WeChat");
    status.hidden = !firstBinding && !feedback;
    status.textContent = firstBinding
      ? t("微信授权已完成。登录已有账号或注册一次，即可绑定微信。", "WeChat authorized. Sign in to link an existing account, or create an account once.")
      : feedback;
    if (firstBinding) document.getElementById("auth-submit").textContent = authMode === "register"
      ? t("注册并绑定微信", "Register and link WeChat") : t("登录并绑定微信", "Sign in and link WeChat");
  }

  function resetPending() {
    firstBinding = false;
    sessionStorage.removeItem(pendingKey);
  }

  function cancel() {
    feedback = "";
    if (firstBinding) {
      resetPending();
      void request("cancel", {}).catch(() => {});
    }
    refresh();
  }

  function restoreScroll() {
    const saved = Number(sessionStorage.getItem(viewKey));
    sessionStorage.removeItem(viewKey);
    if (saved > 0) requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, saved)));
  }

  function saveCatalogDraft() {
    if (typeof catalogMarketplaceState === "undefined" || isAuthenticated()) return;
    const {pendingQuantities, pendingTypes} = catalogMarketplaceState;
    const draft = [...pendingQuantities].map(([id, quantity]) => [id, quantity, pendingTypes.get(id)]);
    sessionStorage.setItem(catalogDraftKey, JSON.stringify(draft));
  }

  function restoreCatalogDraft() {
    const saved = sessionStorage.getItem(catalogDraftKey);
    sessionStorage.removeItem(catalogDraftKey);
    if (!saved || typeof catalogMarketplaceState === "undefined" || isAuthenticated()) return;
    try {
      for (const [id, quantity, type] of JSON.parse(saved)) {
        if (typeof id !== "string" || !Number.isInteger(quantity) || quantity < 1 || quantity > 999 ||
            !["tools", "accessories"].includes(type)) continue;
        catalogMarketplaceState.pendingQuantities.set(id, quantity);
        catalogMarketplaceState.pendingTypes.set(id, type);
        catalogMarketplaceState.pendingVersions.set(id, {});
      }
    } catch (_) { /* A stale or malformed local draft can be ignored. */ }
  }

  start.addEventListener("click", () => {
    if (!enabled || firstBinding) return;
    saveCatalogDraft();
    sessionStorage.setItem(viewKey, String(window.scrollY || 0));
    const {pathname, search, hash} = location;
    location.assign("/api/v1/auth/wechat/start?return_to=" + encodeURIComponent(pathname + search + hash));
  });

  async function init() {
    if (!/MicroMessenger/i.test(navigator.userAgent) || location.protocol !== "https:" ||
        new URL(CATALOG_API_BASE || location.origin, location.href).origin !== location.origin) return;
    const url = new URL(location.href);
    const callback = url.searchParams.get("wechat");
    if (callback) {
      url.searchParams.delete("wechat");
      history.replaceState(history.state, "", url);
      restoreScroll();
      restoreCatalogDraft();
    }
    const hasPending = sessionStorage.getItem(pendingKey) === "1";
    try {
      enabled = (await authRequest("/auth/wechat/available", {timeout: 3000})).enabled;
      refresh();
      if (isAuthenticated()) {
        resetPending();
        if (callback === "finish" || hasPending) void request("cancel", {}).catch(() => {});
        return;
      }
      if (callback === "error" || (!enabled && (callback || hasPending))) {
        resetPending();
        feedback = t("微信登录未完成。可以重试或使用网站账号登录。", "WeChat sign-in did not finish. Try again or sign in with your account.");
        openAuthDialog("login");
        return;
      }
      if (!enabled || (callback !== "finish" && !hasPending)) return;
      const result = await request("finish", {});
      if (result.status === "needs_account") {
        firstBinding = true;
        sessionStorage.setItem(pendingKey, "1");
        openAuthDialog("login");
      } else {
        resetPending();
        sessionStorage.setItem(USER_TOKEN_KEY, result.session.token);
        currentUser = result.user;
        notifyAuth();
      }
    } catch (error) {
      if (!callback && !hasPending) return;
      resetPending();
      feedback = error.message || t("微信登录未完成。请重试。", "WeChat sign-in did not finish. Try again.");
      openAuthDialog("login");
    } finally {
      refresh();
    }
  }

  async function submit(mode, payload) {
    try {
      const result = await request("finish", {...payload, mode});
      resetPending();
      return result;
    } catch (error) {
      if (error.code === "WECHAT_FLOW_EXPIRED") resetPending();
      throw error;
    }
  }
  window.botenWechatAuth = {init, refresh, cancel, submit, pending: () => firstBinding};
})();

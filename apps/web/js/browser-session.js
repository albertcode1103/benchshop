window.botenBrowserSession = (() => {
  let expirationTimer;

  function headers(apiBase, token, accountId, scope = "browser") {
    const result = {};
    if (window.isSecureContext && new URL(apiBase || location.href, location.href).origin === location.origin) {
      result["X-BenchShop-Session"] = scope;
    }
    if (token) result.Authorization = `Bearer ${token}`;
    if (accountId) result["X-BenchShop-Account"] = accountId;
    return result;
  }

  function watch(expiresAt, expire) {
    clearTimeout(expirationTimer);
    const time = Date.parse(expiresAt);
    if (!Number.isFinite(time)) return;
    const delay = Math.max(time - Date.now(), 0);
    expirationTimer = setTimeout(() => {
      if (time <= Date.now()) expire();
      else watch(expiresAt, expire);
    }, Math.min(delay, 2_147_483_647));
  }

  function clearLegacyTokens() {
    sessionStorage.removeItem("boten_user_token");
    sessionStorage.removeItem("boten_admin_token");
  }

  return { headers, watch, clearLegacyTokens };
})();

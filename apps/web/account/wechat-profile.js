(() => {
  const panel = document.getElementById("profile-wechat-account");
  if (!panel || location.protocol !== "https:" || !sessionStorage.getItem(PROFILE_TOKEN_KEY)) return;
  const t = (zh, en) => profileLanguage === "en" ? en : zh;
  const info = document.getElementById("profile-wechat-info");
  const form = document.getElementById("profile-wechat-unlink");
  const password = document.getElementById("profile-wechat-password");
  const submit = document.getElementById("profile-wechat-submit");
  let available = false;

  function render(bound) {
    panel.hidden = !available && !bound;
    form.hidden = !bound;
    info.textContent = bound
      ? t("此账号已绑定微信。解绑会结束通过微信登录的会话。", "This account is linked to WeChat. Unlinking will end sessions started through WeChat.")
      : t("尚未绑定。在微信中打开网站，使用微信快捷登录可绑定此账号。", "Not linked. Open the site in WeChat and choose WeChat sign-in to link this account.");
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!confirmProfileReauthentication(form.id) ||
        !window.confirm(t("确认解绑微信？", "Unlink WeChat?"))) return;
    submit.disabled = true;
    setFormStatus("profile-wechat-status", t("正在解绑…", "Unlinking…"), "");
    try {
      const result = await profileRequest("/auth/wechat/unlink", {
        method: "POST", body: JSON.stringify({current_password: password.value}),
      });
      if (result.session_revoked) {
        returnToProfileSignIn("profile-wechat-status");
      } else {
        form.dataset.dirty = "false";
        render(false);
        setFormStatus("profile-wechat-status", t("已解绑微信。", "WeChat unlinked."), "success");
      }
    } catch (error) {
      setFormStatus("profile-wechat-status", profileSensitiveError(error), "error");
      password.focus();
    } finally {
      password.value = "";
      submit.disabled = false;
    }
  });

  Promise.all([
    profileRequest("/auth/wechat/available").catch(() => ({enabled: false})),
    profileRequest("/auth/wechat/binding"),
  ]).then(([feature, binding]) => {
    available = feature.enabled;
    document.getElementById("profile-wechat-title").textContent = t("微信登录", "WeChat sign-in");
    document.getElementById("profile-wechat-password-label").textContent = pc.currentPassword;
    submit.textContent = t("解绑微信", "Unlink WeChat");
    render(binding.bound);
  }).catch(() => {});
})();

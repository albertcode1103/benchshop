window.addEventListener("error", event => {
  if (!event.message && event.target?.tagName !== "SCRIPT") return;
  const status = document.getElementById("api-status");
  if (status) status.textContent = `后台脚本加载失败：${event.message || "请按 Ctrl+F5 刷新"}`;
}, true);

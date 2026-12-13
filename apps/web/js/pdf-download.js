window.downloadBenchShopPdf = async function downloadBenchShopPdf(url, { token, accountId, scope, language, canDownload = () => true }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  const english = language === "en";
  try {
    const response = await fetch(url, {
      headers: { ...window.botenBrowserSession.headers(url, token, accountId, scope), "X-UI-Language": english ? "en" : "zh-CN" },
      signal: controller.signal,
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(typeof error.detail === "string" ? error.detail :
        (english ? `PDF download failed (${response.status})` : `PDF 下载失败（${response.status}）`));
    }
    const file = await response.blob();
    if (!canDownload()) return null;
    const objectUrl = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] || "BOTEN.pdf";
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    return response.headers.get("X-Quote-Read-Version");
  } catch (error) {
    if (controller.signal.aborted) throw new Error(english ? "PDF download timed out. Please try again." : "PDF 下载超时，请重试。");
    if (error instanceof TypeError) throw new Error(english ? "Could not connect to download the PDF. Please try again." : "无法连接服务器下载 PDF，请重试。");
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

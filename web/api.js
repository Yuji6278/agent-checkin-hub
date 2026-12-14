"use strict";

const api = (() => {
  const forceMock = document.body.dataset.forceMock === "1";
  const url = new URL(location.href);
  const bootToken = url.searchParams.get("boot");
  if (url.searchParams.has("boot")) {
    url.searchParams.delete("boot");
    history.replaceState(null, "", url);
  }

  let csrfToken;
  let mock;
  async function request(path, method = "GET", payload) {
    if (forceMock && !mock) preview("system");
    if (mock) return mock(path, method, payload);
    const headers = {};
    const zip = payload instanceof Blob;
    if (csrfToken && method !== "GET") headers["X-CSRF-Token"] = csrfToken;
    if (payload !== undefined) headers["Content-Type"] = zip ? "application/zip" : "application/json";
    let response;
    try {
      response = await fetch("/api/v1" + path, {
        method, headers, body: zip ? payload : JSON.stringify(payload),
        credentials: "same-origin", cache: "no-store", redirect: "error",
        signal: AbortSignal.timeout(csrfToken ? 600000 : 5000)
      });
    } catch {
      throw Object.assign(new Error("本机服务连接中断，请重新核对操作结果"), {offline: true});
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) {
      const error = result.error || {};
      throw Object.assign(new Error(error.message || "请求失败 · HTTP " + response.status), {
        status: response.status,
        info: error.details || result.data || result.details || (error.conflict ? error : result),
        offline: !csrfToken && (result.ok === undefined || [404, 502, 503, 504].includes(response.status))
      });
    }
    return result.data;
  }

  function preview(theme) {
    mock = createPreview(theme);
    csrfToken = null;
  }

  async function connect(theme) {
    if (forceMock || url.protocol !== "http:" || url.hostname !== "127.0.0.1") return preview(theme);
    try {
      const session = await request("/session/bootstrap", "POST", bootToken ? {bootToken} : {});
      if (!session?.csrfToken) throw new Error("请从托盘重新打开控制台");
      csrfToken = session.csrfToken;
      await request("/health");
    } catch (error) {
      if (!error.offline) throw error;
      preview(theme);
    }
  }

  function pickPath({mode, accept, title, initialPath}) {
    return request("/system/pick-path", "POST", {mode, accept, title, initialPath});
  }

  return {connect, preview, request, pickPath, forceMock, get offline() { return Boolean(mock); }};
})();

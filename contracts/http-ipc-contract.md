# Agent Checkin Hub · HTTP API 与托盘 IPC 契约（v1）

本文件冻结 Node 24 核心后端、静态 Web 前端与超薄 C# 原生托盘壳三者之间的全部接口。

---

## 1. 双平面 `127.0.0.1` 端口架构

所有监听均严格绑定 IPv4 `127.0.0.1`（避免本机代理软件 Fake-IP 劫持 `localhost`）。

1. **管理界面端口（`adminPort`，默认 `37211`，可在设置中修改及恢复默认）**
   - 托管 `web/` 静态前端与 `/api/v1/*` 管理接口。
   - 严格校验 `Host` 等于 `127.0.0.1:<adminPort>`；禁止 `Access-Control-Allow-Origin: *`。
   - 状态变更请求（`POST`/`PUT`/`PATCH`/`DELETE`）必须校验 `Origin` 同源（为空或等于 `http://127.0.0.1:<adminPort>`）并校验会话令牌（托盘打开 `http://127.0.0.1:<adminPort>/?boot=<bootToken>` 时，后端换发 `HttpOnly; SameSite=Strict` 会话 Cookie 并在响应中提供 CSRF token；开发直启模式下也可通过 `/api/v1/session/bootstrap` 在同源上下文换取）。
2. **对外数据端口（`dataPort`，默认 `37212`，可在设置中修改及恢复默认）**
   - 仅暴露用户明确开启的插件只读路由（如 `GET /v1/endfield/card`）。
   - 必须返回：
     - `Content-Type: application/json; charset=utf-8`
     - `Access-Control-Allow-Origin: *`
     - `Cache-Control: no-store`
   - 具备两层限流：
     - **本地端口频控**：按路由配置（默认 5 秒窗口最多 10 次，超限返回 `429`）；
     - **上游官服刷新冷却**：内存快照在 `refreshCooldownSeconds`（默认 60 秒）内直接秒回缓存，不重复拉起插件请求上游；超过 `maxStaleSeconds`（默认 900 秒）且刷新失败时返回 `503`。

---

## 2. 管理端 REST API 清单（`/api/v1/*`）

所有 JSON 响应均采用 `{ "ok": true, "data": ... }` 或 `{ "ok": false, "error": { "code": "...", "message": "..." } }`。

### 会话与健康
- `GET /api/v1/health` → `{ version, uptimeSeconds, adminPort, dataPort, dataDir, deployDir }`
- `POST /api/v1/session/bootstrap` → 校验 `bootToken`（或本地同源模式）建立管理会话，返回 `{ csrfToken }`

### 总览与插件管理
- `GET /api/v1/overview`
  - 返回：`{ date, weekday, authSummary: { alive, expiring, failed, total }, checkinSummary: { done, total, pending, failed }, externalData: { port, enabledRoutes }, plugins: [...] }`
- `GET /api/v1/plugins` → 按 `sortOrder` 排序返回所有已扫描插件（含 `id, name, version, description, enabled, sortOrder, iconUrl, runtime, capabilities, schedule: { timeZone, resetTime, autoTime }, authUi, externalData: { enabled, routes, binding, cooldownSeconds, rateLimitSeconds }, accounts: [...], todayStatus: { authOk, checkinOk, lastRunAt, lastLogId, detailsSummary }`, `hasReadme`）
- `GET /api/v1/plugins/:id/icon` → 只读返回插件自带图标（`image/svg+xml` 或 `image/png`，强制 `X-Content-Type-Options: nosniff` 与 CSP 沙箱头）；无图标时返回 `404` 由前端显示默认图标
- `GET /api/v1/plugins/:id/readme` → 返回 `{ markdown }`
- `PATCH /api/v1/plugins/:id` → 修改 `{ enabled?, schedule?: { resetTime?, autoTime? }, externalData?: { enabled?, binding?, cooldownSeconds?, rateLimitSeconds? }, pluginConfig? }`
- `PUT /api/v1/plugins/order` → `{ ids: ["skland", "workbuddy", ...] }`
- `POST /api/v1/plugins/import` → 接收 ZIP 二进制流（`Content-Type: application/zip` 或 `application/octet-stream`，查询参数 `?overwrite=1` 可选），校验并解包安装，返回 `{ plugin, action: "installed" | "upgraded" }`；若冲突且未传 `overwrite=1`，返回 `409` 及 `{ conflict: true, existingVersion, incomingVersion, pluginId }`
- `DELETE /api/v1/plugins/:id` → 卸载非受保护插件（可选 `?purgeData=1`）

### 插件内账号与登录态管理
- `GET /api/v1/plugins/:id/accounts` → 返回账号列表（绝不含明文 secret，仅返回掩码预览、过期时间、保活状态、排序）
- `POST /api/v1/plugins/:id/accounts/configure` → 将前端声明式表单数据转发给插件 `auth.configure`，由主壳 DPAPI 加密落盘（或外挂模式仅存引用）
- `POST /api/v1/plugins/:id/accounts/verify` → 触发插件 `auth.verify`（支持指定 `accountId` 或全账号）
- `PUT /api/v1/plugins/:id/accounts/order` → `{ accountIds: [...] }`
- `DELETE /api/v1/plugins/:id/accounts/:accountId` → 删除托管账号及对应加密凭据

### 签到触发
- `POST /api/v1/checkin/all` → 触发所有已启用插件的完整签到批次，返回 `{ batchId, summary, results }`
- `POST /api/v1/plugins/:id/checkin` → 触发单插件测试签到，返回 `{ batchId, result }`

### 日志归档与统计图表
- `GET /api/v1/logs?plugin=&status=&date=&page=1&pageSize=20`
  - `pageSize` 支持 `20 | 50 | 100`
  - 返回：`{ total, page, pageSize, totalPages, items: [ { id, batchId, pluginId, pluginName, businessDate, runAt, trigger, authOk, checkinOk, isAnomaly, accounts: [...], attempts: [...], details } ] }`
- `GET /api/v1/stats?days=30`
  - `days` 允许范围 `7`–`120`（默认 `30`）
  - 返回：`{ days, maxDays: 120, calendar: [ { date, status: "ok"|"partial"|"failed"|"empty", checkinRate, authRate, doneTargets, totalTargets, aliveAccounts, totalAccounts } ], series: [ { date, checkinRate, authRate } ] }`

### 系统设置与目录操作
- `GET /api/v1/settings` → 返回 `{ adminPort, defaultAdminPort: 37211, dataPort, defaultDataPort: 37212, bootDelayMinutes, globalRateLimitSeconds, requestTimeoutSeconds, batchTimeoutSeconds, deployDir, dataDir, theme: "system"|"light"|"dark" }`
- `PATCH /api/v1/settings` → 更新端口/调度/超时/主题设置（端口变更即时尝试重绑，失败则回滚并明确提示占用错误）
- `POST /api/v1/settings/reset-port` → `{ target: "admin" | "data" }` 一键恢复默认端口（`37211` / `37212`）
- `POST /api/v1/system/open-dir` → `{ target: "deploy" | "data" }` 在 Windows 资源管理器中打开对应目录

---

## 3. 超薄 C# 托盘壳 ↔ Node 24 核心 IPC 契约

### 3.1 托盘壳拉起核心后台
- 启动命令：`node.exe src/core/main.mjs --tray-ipc --deploy-dir "<deployDir>" --data-dir "<dataDir>" --tray-exe "<AgentCheckin.exe>"`
- 托盘壳将该子进程纳入 Windows **Job Object**（`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`），确保托盘退出或异常终止时，Node 核心及其拉起的所有插件子进程全部被操作系统回收。

### 3.2 双向 NDJSON 消息（核心 `stdout` → 托盘，托盘 → 核心 `stdin`）
- **核心 → 托盘**：
  - `{ "type": "ready", "adminPort": 37211, "dataPort": 37212, "adminUrl": "http://127.0.0.1:37211/?boot=<token>", "hasAnomaly": false }`
  - `{ "type": "state", "hasAnomaly": true, "summaryText": "本日签到 3/4 · 保活异常 1" }`
  - `{ "type": "toast", "level": "ok" | "error", "title": "每日签到完成", "lines": ["..."], "detailUrl": "http://127.0.0.1:37211/?boot=<token>#logs/12", "durationSeconds": 12 }`
  - `{ "type": "error", "message": "管理界面端口 37211 已被占用" }`
- **托盘 → 核心**：
  - `{ "type": "open_ui" }` → 核心生成新鲜短期 `bootToken` 并回发 `{ "type": "open_url", "url": "http://127.0.0.1:37211/?boot=<token>" }`
  - `{ "type": "checkin_all" }` → 核心触发一轮手动全部签到
  - `{ "type": "shutdown" }` → 核心优雅停服并退出

### 3.3 原生 DPAPI 命令行模式（`AgentCheckin.exe`）
- 加密：`AgentCheckin.exe --dpapi protect`（`stdin` 读入 UTF-8 明文，`stdout` 输出 Base64 密文）
- 解密：`AgentCheckin.exe --dpapi unprotect`（`stdin` 读入 Base64 密文，`stdout` 输出 UTF-8 明文）
- 使用 `System.Security.Cryptography.ProtectedData`（`DataProtectionScope.CurrentUser`）与固定可选熵，不落盘、不打印日志。

# Agent Checkin Hub · 插件契约规范（v1）

本文件冻结 `agent-checkin-hub` 的插件目录结构、`plugin.json` 清单格式、子进程通信协议、三层返回信封与 ZIP 导入规范。所有内置插件与未来由 AI Agent 编写的第三方插件均须严格遵守本契约。

---

## 1. 目录结构

每个插件位于 `<deployRoot>/plugins/<pluginId>/`：

```text
plugins/<pluginId>/
├─ plugin.json          # 必填：插件清单
├─ icon.svg | icon.png  # 推荐：插件自带图标（供前端只读 <img> 渲染）
├─ worker.cjs | ...     # 必填：入口脚本
└─ README.md            # 必填：记录本插件自定义 details 与对外数据协议
```

- `pluginId` 必须匹配 `^[a-z0-9][a-z0-9_-]{1,31}$`，且与所在文件夹名一致。
- 主壳扫描到新插件后**仅解析 `plugin.json`**，默认处于 `enabled: false`（停用）状态，必须由用户在网页端手动启用后才会执行代码。

---

## 2. `plugin.json` 清单字段

```json
{
  "manifestVersion": 1,
  "id": "example",
  "name": "示例平台",
  "version": "1.0.0",
  "description": "离线模拟插件，用于验证主壳全链路与契约测试",
  "icon": "icon.svg",
  "runtime": {
    "type": "node",
    "entry": "worker.cjs"
  },
  "capabilities": [
    "accounts.list",
    "auth.configure",
    "auth.verify",
    "checkin.run",
    "data.query"
  ],
  "schedule": {
    "timeZone": "Asia/Shanghai",
    "resetTime": "00:00",
    "defaultAutoTime": "00:10"
  },
  "limits": {
    "timeoutSeconds": 90,
    "maxConcurrency": 1
  },
  "authUi": {
    "mode": "paste",
    "title": "添加示例凭据",
    "steps": [
      "打开目标平台页面并复制示例令牌",
      "粘贴到下方输入框，系统将自动识别并裁切"
    ],
    "links": [
      { "label": "打开示例页", "url": "https://example.com" }
    ],
    "fields": [
      { "key": "alias", "type": "text", "label": "账号备注", "required": true },
      { "key": "token", "type": "secret_paste", "label": "登录令牌 / JSON", "required": true }
    ]
  },
  "externalData": {
    "enabledByDefault": false,
    "routes": [
      {
        "id": "summary",
        "path": "/v1/example/card",
        "description": "只读示例状态卡片",
        "refreshCooldownSeconds": 60,
        "maxStaleSeconds": 900,
        "rateLimitWindowSeconds": 5,
        "rateLimitMaxRequests": 10
      }
    ]
  }
}
```

### `runtime.type` 允许值
- `node`：使用便携内置 `node.exe`（优先）或系统 `node.exe` 执行 `entry`。
- `electron-node`：使用经校验的外部 Electron 客户端可执行文件（如 WorkBuddy `WorkBuddy-app.exe`）加 `ELECTRON_RUN_AS_NODE=1` 执行 `entry`；支持插件或用户配置自定义路径。
- `python`：使用系统 `python` 执行 `entry`（缺失时明确报错提示，不拖垮其他插件）。
- `exe`：直接执行插件目录内的本地二进制（受路径逃逸校验）。

### `authUi.mode` 允许值
- `paste`：引导步骤 + 可点外链 + 自动识别/裁切的粘贴输入框（如森空岛）。
- `external_client`：外部客户端只读模式，支持自动探测路径 + 用户手动选择 `.exe` / 配置文件路径（如 WorkBuddy）。
- `oauth`：标准 OAuth 浏览器回调或二维码扫码轮询模式。
- `config`：普通配置项。
- `none`：免登录。

---

## 3. 子进程 JSON-over-stdio 协议

主壳按需拉起插件短生命周期子进程，执行完单次操作后进程立即退出。

### 主壳 → 插件（UTF-8 JSON 写入 `stdin` 并关闭）
```json
{
  "protocolVersion": 1,
  "requestId": "req-20261214-001",
  "operation": "checkin.run",
  "pluginId": "example",
  "dataDir": "C:\\Users\\...\\AppData\\Local\\AgentCheckin\\plugins\\example",
  "config": {},
  "accounts": [
    {
      "id": "acc-1",
      "label": "默认账号",
      "secret": "<已由主壳 DPAPI 解密后的内存字符串，仅当该插件使用托管保险库时传入>",
      "meta": {}
    }
  ],
  "payload": {}
}
```

### 支持的 `operation`
- `accounts.list`：发现/列出可管理账号（用于外部客户端自动发现或刷新列表）。
- `auth.configure`：接收前端声明式表单提交（`payload`），校验/裁切凭据并返回待托管的 `secretToStore`（由主壳用 DPAPI 加密存入 `%LocalAppData%\AgentCheckin\secrets\`，或外挂模式返回 `secretToStore: null` 表示不落盘）与账号元数据。
- `auth.verify`：仅执行账号保活检查，**不得提交签到**。
- `checkin.run`：执行当次真实签到与保活检查；`payload.skipAlreadyDoneTargets` 可传入当日日志已确认完成的目标 ID 列表，方便插件只做保活不重复发签到请求。
- `data.query`：按 `payload.routeId` / `payload.binding` 拉取脱敏外部展示数据（绝对不触发签到）。

---

## 4. 三层返回信封（Envelope v1）

插件将单个 UTF-8 JSON 输出到 `stdout`（诊断日志只写 `stderr`）：

```json
{
  "protocolVersion": 1,
  "requestId": "req-20261214-001",
  "pluginId": "example",
  "operation": "checkin.run",
  "coverage": {
    "complete": true,
    "expectedAccounts": 1,
    "reportedAccounts": 1,
    "warning": null
  },
  "accounts": [
    {
      "accountId": "acc-1",
      "label": "默认账号",
      "source": "managed",
      "auth": {
        "alive": true,
        "status": "alive",
        "expiresAt": null,
        "message": "登录态正常"
      },
      "targets": [
        {
          "targetId": "daily",
          "name": "每日签到",
          "status": "claimed",
          "retryable": false,
          "message": "签到成功",
          "details": {
            "rewards": ["示例积分 ×10"]
          }
        }
      ]
    }
  ],
  "details": {}
}
```

### 枚举约束
- **`auth.status`**：`alive` | `expiring` | `expired` | `auth_required` | `error`
  - `alive: true` 对应 `alive` 或 `expiring`（仍存活但临近到期）；其余均为 `alive: false`。
- **`targets[].status`**：
  - 成功类：`claimed`（本次新签成功）、`already_signed`（服务端明确确认已签）、`skipped_done_today`（当日日志已确认完成，本次仅保活）
  - 异常类：`failed`、`auth_required`、`unconfirmed`、`missing_target`、`timeout`、`protocol_error`、`crashed`
  - 特殊类：`not_applicable`（需明确业务依据，如活动未开启）
- **主壳绿灯综合判定规则**：
  1. `coverage.complete === true` 且至少覆盖所有预期账号；
  2. **保活全通过**：所有启用账号本次 `auth.alive === true`；
  3. **本日签到全通过**：结合本次结果与 SQLite 当前业务日（自插件 `resetTime` 起至当前时刻）的 `daily_results`，所有签到目标均为成功类状态。
  - 以上全部满足 → 绿灯正常；否则 → 异常（触发红色左下角汇总弹窗）。

---

## 5. ZIP 插件导入规范

- 压缩包根目录（或唯一顶层子目录）必须包含合法的 `plugin.json` 与声明的 `runtime.entry`。
- 解包严格拦截 `..` 路径穿越、绝对路径、符号链接与超大体积（默认上限 20 MB）。
- 若目标 `pluginId` 已存在：支持传入 `overwrite=true` 升级插件文件，并保留数据库中的账号、凭据、排序与定时设置。
- 新导入的插件默认 `enabled = false`。

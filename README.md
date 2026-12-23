<div align="center">

# Agent Checkin Hub

**轻量级 Windows 本机统一自动签到平台与桌面壁纸只读伴侣服务**

[![Version](https://img.shields.io/badge/version-v0.1.0-blue.svg)](https://github.com/Yuji6278/agent-checkin-hub/releases)
[![License: AGPLv3](https://img.shields.io/badge/license-AGPLv3-green.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4.svg)](#快速开始)
[![Runtime](https://img.shields.io/badge/runtime-Node%2024%20%7C%20Zero%20npm%20Deps-339933.svg)](#技术架构与安全边界)

[下载 Release 便携包](https://github.com/Yuji6278/agent-checkin-hub/releases) · [离线预览 Web 界面](web/preview.html) · [配套终末地动态壁纸](https://github.com/Yuji6278/endfield-wallpaper-si-badaling) · [插件扩展契约](contracts/plugin-contract.md)

</div>

平时低占用常驻 Windows 系统托盘，按业务日自动执行多平台签到与汇总通知；按需在浏览器打开本地控制台管理账号与统计日志，并可为 Wallpaper Engine 壁纸或其他桌面组件提供**零凭据、只读脱敏**数据接口。

---

## 界面预览

| 总览与插件管理（深色主题） | 森空岛账号管理与多游戏子路由 |
| :---: | :---: |
| ![总览与插件管理深色](preview/overview-dark.png) | ![森空岛账号管理抽屉](preview/accounts-skland.png) |

| 日志归档与 120 天统计图表 | 总览与插件管理（浅色主题） |
| :---: | :---: |
| ![日志归档与统计图表](preview/stats-logs.png) | ![总览与插件管理浅色](preview/overview-light.png) |

---

## 核心特性

- **极轻常驻 & 原生 Win11 体验**：绿色解压即用，自绘 Win11 Fluent 风格右键菜单与左下角汇总通知卡片（自动跟随系统浅色/深色主题、锁屏延迟展示）；退出托盘自动回收全部子进程，零孤儿残留；支持在设置中一键开关当前用户开机自启（默认关闭，无需管理员权限）。
- **拖拽导入的插件化体系**：主程序与平台插件完全解耦，支持在控制台直接拖入 `.zip` 插件包安装或覆盖升级（默认停用，确认说明后启用）；单插件以短生命周期子进程运行，跑完即退出释放内存，单平台异常不拖垮主程序。
- **三层判定与可视化归档**：区分「账号保活状态 / 签到执行结果 / 业务详情」，结合本地 SQLite 历史记录生成 7–120 天统计图表与分页日志。
- **零凭据桌面联动**：独立对外只读端口按白名单输出脱敏卡片数据（带冷却缓存与本地频控），壁纸与小组件无需接触任何账号密码或登录令牌。

---

## 快速开始

### 1. 下载与运行（推荐普通用户）

GitHub [Releases](https://github.com/Yuji6278/agent-checkin-hub/releases) 采用**主程序与插件独立分发**，按需下载、互不捆绑：

| 发布包 | 说明 | 使用方式 |
| :--- | :--- | :--- |
| **`AgentCheckin-v<ver>-win64-portable.zip`** | 软件本体绿色便携包（内置便携 `node.exe`，零环境依赖，不含插件） | 解压至任意**纯英文目录**，双击 `AgentCheckin.exe` 启动 |
| **`plugin-skland-v1.0.0.zip`** | 森空岛插件包 | 在 Web 控制台点击「导入插件 (.zip)」直接拖入安装 |
| **`plugin-workbuddy-v1.1.0.zip`** | WorkBuddy 插件包 | 在 Web 控制台点击「导入插件 (.zip)」直接拖入安装 |
| **`plugin-<id>-v<ver>.zip`** | 其他独立平台插件包 | 在 Web 控制台点击「导入插件 (.zip)」直接拖入安装 |

### 2. 已有插件

| 插件 ID | 名称 | 功能概要 | 对外只读子路由 |
| :--- | :--- | :--- | :--- |
| `skland` | **森空岛** | 覆盖《明日方舟》《明日方舟：终末地》《来自星尘》《泡姆泡姆》：账号凭据管理、角色绑定、每日自动签到与只读脱敏卡片数据 | `/v1/arknights/card/<短ID>`<br>`/v1/endfield/card/<短ID>`<br>`/v1/exastris/card/<短ID>`<br>`/v1/popucom/card/<短ID>` |
| `workbuddy` | **WorkBuddy** | WorkBuddy 单/多账号每日自动签到（兼容 `cc-switch` 备份，凭据仅在客户端内存中短暂解密、绝不落盘）与签到状态摘要 | `/v1/workbuddy/status` |

### 3. 与终末地副屏壁纸联动

天然兼容开源壁纸 **[endfield-wallpaper-si-badaling](https://github.com/Yuji6278/endfield-wallpaper-si-badaling)**：
1. 在控制台导入并启用「森空岛」插件，添加登录账号；
2. 打开「森空岛 → 账号管理」，复制终末地对应的专属子路由（如 `http://127.0.0.1:37212/v1/endfield/card/sk1`）；
3. 填入 Wallpaper Engine 右侧属性栏的「本地数据接口」即可零凭据实时展示理智、日常活跃与通行证进度。

### 4. 从源码运行与构建

前置要求：Windows 10/11 + [Node.js 24+](https://nodejs.org/)（无需安装 .NET SDK，自动复用系统内置 .NET Framework 4.x `csc.exe`）。

```powershell
# 1. 克隆仓库
git clone https://github.com/Yuji6278/agent-checkin-hub.git
cd agent-checkin-hub

# 2. 运行全部自动化测试（零外网请求）
npm test

# 3. 编译超薄 C# 托盘壳（生成 dist/AgentCheckin.exe，约 62 KB）
npm run build:tray

# 4. 生成分离式 Release 压缩包（输出至 dist/release/）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\package-release.ps1 -Version 0.1.0
```

> **离线前端预览**：无需启动后端，直接双击打开 [web/preview.html](web/preview.html) 即可在纯模拟数据下体验全部界面与交互。

---

## 技术架构与安全边界

采用 **超薄 C# 原生托盘壳（~62 KB）+ Node.js 24 核心后台（内置 `node:sqlite`，零第三方 npm 依赖）+ 零构建静态 Web 控制台 + JSON-over-stdio 短生命周期插件子进程**。

```mermaid
flowchart TB
    User["用户"] --> Tray["AgentCheckin.exe (~62 KB)<br/>Win11 托盘 · 弹窗 · Job Object · DPAPI · 文件选择器"]
    Tray <-->|NDJSON IPC| Core["Node.js 24 核心后台 (零外部依赖)"]
    Tray -->|一次性 bootToken| Web["浏览器静态 Web 控制台<br/>127.0.0.1:37211"]
    Web <-->|同源 Cookie + CSRF| Core

    subgraph CoreBox["核心后台"]
        Core --> DB[("SQLite (node:sqlite)<br/>配置 · 日志 · 本日完成态")]
        Core --> Vault["DPAPI 加密保险库<br/>%LocalAppData%\\AgentCheckin\\secrets"]
        Core --> Sched["业务日心跳调度器"]
        Core --> Runner["短生命周期子进程执行器"]
        Core --> Ext["对外只读数据端口<br/>127.0.0.1:37212"]
    end

    Runner --> P1["plugins/skland (森空岛)"]
    Runner --> P2["plugins/workbuddy (WorkBuddy)"]
    Runner --> Pn["plugins/&lt;自定义插件&gt;"]
    Ext -->|白名单脱敏快照 + 冷却缓存| WE["Wallpaper Engine 壁纸 / 本机小组件"]
```

- **双平面 `127.0.0.1` 安全隔离**：
  - **管理界面端口**（默认 `127.0.0.1:37211`，可修改）：严格校验 `Host` / 同源 `Origin`，由托盘下发一次性短期启动令牌换取 `HttpOnly; SameSite=Strict` 会话 Cookie 与 `X-CSRF-Token`，禁止跨域。
  - **对外只读端口**（默认 `127.0.0.1:37212`，可修改）：仅暴露显式启用的脱敏只读接口（`Access-Control-Allow-Origin: *`、`Cache-Control: no-store`），带全局刷新冷却窗口（默认 300s）与本地频控（默认 5s）。
- **Windows DPAPI 本机凭据保护**：托管凭据通过 `ProtectedData`（`CurrentUser` + 固定应用熵）加密存于 `%LocalAppData%\AgentCheckin\secrets\`，与源码及部署目录物理隔离，绝不明文落盘。

### 面向 AI Agent 与开发者的插件扩展

- 插件清单、三层返回信封与 ZIP 规范：[contracts/plugin-contract.md](contracts/plugin-contract.md)
- 双平面 HTTP API 与托盘 IPC 规范：[contracts/http-ipc-contract.md](contracts/http-ipc-contract.md)
- 机器可校验 Schema：[contracts/manifest.schema.json](contracts/manifest.schema.json) · [contracts/envelope.schema.json](contracts/envelope.schema.json)

```powershell
# 校验插件清单与目录合法性
node src/cli/agent-checkin.mjs plugin validate .\plugins\skland

# 对离线测试夹具运行 8 项契约自检
node src/cli/agent-checkin.mjs plugin test .\test\fixtures\example --offline

# 通过命令行安装或覆盖升级插件（保留账号配置）
node src/cli/agent-checkin.mjs plugin install .\dist\release\plugin-skland-v1.0.0.zip
```

> **私有插件隔离**：依赖第三方桌面客户端内部结构的私有插件可放于 `.gitignore` 忽略的 `local-plugins/<id>/`。`scripts/deploy.ps1` 会自动同步至本机运行目录；`scripts/package-release.ps1` 打公开 Release 时默认排除（如需一并打包可加 `-IncludeLocalPlugins`）。

### 目录结构

```text
agent-checkin-hub/
├─ contracts/          # 插件清单、三层信封、HTTP API 与托盘 IPC 契约
├─ plugins/            # 公开插件源码（skland, workbuddy）
├─ preview/            # README 预览截图
├─ scripts/            # 本机单向部署（deploy.ps1）与分离打包（package-release.ps1）
├─ src/
│  ├─ cli/             # 命令行校验、离线测试与安装工具
│  ├─ core/            # Node.js 24 核心后台（双端口、SQLite、调度、执行器、ZIP、DPAPI、开机自启）
│  └─ tray/            # 超薄 C# 原生托盘壳、Win11 菜单、左下角 Toast、Job Object、文件选择器
├─ test/               # 零网络自动化测试套件（node --test，含 test/fixtures/ 测试夹具）
└─ web/                # 零构建静态 Web 控制台与独立离线验收页 preview.html
```

---

## 许可证

本项目基于 [GNU Affero General Public License v3.0 (AGPLv3)](LICENSE) 开源。

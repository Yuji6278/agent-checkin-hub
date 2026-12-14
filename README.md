# Agent Checkin Hub

轻量级 Windows 本机统一自动签到平台与外部桌面联动伴侣服务。

采用 **超薄 C# 原生托盘壳（~62 KB）+ Node.js 24 核心后台（原生内置 SQLite，零第三方 npm 依赖）+ 零构建静态 Web 控制台 + 面向 AI Agent 扩展的短生命周期插件子进程架构**。平时低占用常驻系统托盘，按需在浏览器打开控制面板，并可为 Wallpaper Engine 壁纸或其他本机程序提供只读脱敏数据接口。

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

- **极轻常驻 & 原生 Win11 体验**：
  - 托盘壳直接复用 Windows 10/11 内置 .NET Framework 4.x 编译（无需安装 .NET SDK），启动即通过 Windows Job Object 托管后端进程树，退出托盘自动清场、零孤儿进程。
  - 自绘 Windows 11 Fluent 风格右键菜单与无焦点左下角汇总通知卡片，自动跟随系统浅色/深色主题，锁屏期间延迟展示。
  - 系统设置一键切换「开机自动启动」（**默认关闭**，开启后写入当前用户 `HKCU\...\Run`，无需管理员权限）。
- **面向 AI Agent 的标准化插件体系**：
  - 所有插件统一放在 `plugins/<id>/`，通过 `plugin.json` 声明运行时（`node` / `electron-node` / `python` / `exe`）、能力清单、声明式登录表单、自带图标与对外数据路由。
  - 插件按需以短生命周期子进程执行（JSON-over-stdio），跑完立即退出释放内存，单插件超时或崩溃绝不拖垮主壳与其他平台。
  - **三层判定模型**：插件如实返回「账号保活状态 / 签到执行结果 / 自由业务详情」，主壳结合本次结果与 SQLite 本日历史日志综合判定绿灯或异常，并生成近 7–120 天可视化统计图表与分页日志归档。
  - 支持 **Web 拖拽 `.zip` 导入（含同 ID 覆盖升级与路径穿越拦截）** 与 **CLI 命令行安装 / 校验 / 离线测试**，新导入插件默认停用，确认说明后手动启用。
- **双平面 `127.0.0.1` 安全隔离**：
  - **管理界面端口**（默认 `127.0.0.1:37211`，可修改/恢复默认）：严格校验 `Host` / 同源 `Origin`，由托盘下发一次性短期启动令牌换取 `HttpOnly; SameSite=Strict` 会话 Cookie 与 `X-CSRF-Token`，禁止跨域。
  - **对外数据端口**（默认 `127.0.0.1:37212`，可修改/恢复默认）：仅暴露用户显式开启的只读脱敏接口（支持 CORS `Access-Control-Allow-Origin: *` 与 `Cache-Control: no-store`），全局统一配置数据刷新冷却窗口（默认 300 秒）与本地频控窗口（默认 5 秒）。
  - 每个账号分配稳定短 ID（支持自定义英文小写/数字代码），修改短 ID 后专属子路由实时同步更新。
- **Windows DPAPI 本机凭据保护**：
  - 需要托管的凭据通过 `ProtectedData`（`DataProtectionScope.CurrentUser` + 固定应用熵）加密保存在 `%LocalAppData%\AgentCheckin\secrets\`，与源码和部署目录物理隔离，绝不以明文落盘。

---

## 系统架构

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
    Runner --> P2["plugins/example (离线参考)"]
    Runner --> Pn["plugins/&lt;自定义插件&gt;"]
    Ext -->|白名单脱敏快照 + 冷却缓存| WE["Wallpaper Engine 壁纸 / 本机小组件"]
```

---

## Release 分发与快速开始

本项目的 GitHub Release 采用 **主程序与插件独立分发**，用户按需下载、互不捆绑：

| 发布包 | 内容说明 | 安装方式 |
| :--- | :--- | :--- |
| **`AgentCheckin-v<ver>-win64-portable.zip`** | 软件本体绿色便携包（含 `AgentCheckin.exe`、Node 24 核心、Web 控制台与内置便携 `node.exe`，不含插件，零环境依赖） | 解压至任意全英文目录，双击 `AgentCheckin.exe` 启动 |
| **`plugin-skland-v1.0.0.zip`** | 森空岛插件包 | 在控制台点击「导入插件 (.zip)」直接拖入安装 |
| **`plugin-<id>-v<ver>.zip`** | 其他独立分发的平台插件包（按需在 Release 页面下载） | 在控制台点击「导入插件 (.zip)」直接拖入安装 |

### 从源码运行与构建
前置要求：Windows 10/11 + [Node.js 24+](https://nodejs.org/)（无需安装 .NET SDK，自动复用系统内置 `csc.exe`）。

```powershell
# 1. 克隆仓库
git clone https://github.com/Yuji6278/agent-checkin-hub.git
cd agent-checkin-hub

# 2. 运行全部自动化测试（零外网请求）
npm test

# 3. 编译超薄 C# 托盘壳（生成 dist/AgentCheckin.exe）
npm run build:tray

# 4. 生成 Release 压缩包（输出至 dist/release/）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\package-release.ps1 -Version 0.1.0
```

### 离线前端预览模式
无需启动后端，直接双击打开 [web/preview.html](web/preview.html) 即可在纯模拟数据下预览全部界面（含三态主题、120 天统计图表、多页日志归档、ZIP 导入与多游戏子路由交互）。

---

## 已有插件

| 插件 ID | 名称 | 功能概要 | 对外只读子路由 |
| :--- | :--- | :--- | :--- |
| `skland` | **森空岛** | 覆盖《明日方舟》《明日方舟：终末地》《来自星尘》《泡姆泡姆》四款游戏：统一管理账号凭据、角色绑定识别、每日自动签到与只读脱敏卡片数据输出 | `/v1/arknights/card/<短ID>`<br>`/v1/endfield/card/<短ID>`<br>`/v1/exastris/card/<短ID>`<br>`/v1/popucom/card/<短ID>` |
| `example` | **示例离线平台** | 零网络参考实现，支持模拟成功、已签、403、过期、超时、崩溃与脱敏校验 | `/v1/example/card/<短ID>` |

### 与终末地副屏壁纸联动
本平台天然兼容开源壁纸 [endfield-si-badaling-terminal](https://github.com/Yuji6278/endfield-si-badaling-terminal)（`companion_url` 规范）：
1. 在控制台导入并启用「森空岛」插件，添加登录账号；
2. 打开「森空岛 → 账号管理」，复制终末地对应的专属子路由（如 `http://127.0.0.1:37212/v1/endfield/card/sk1`）；
3. 填入 Wallpaper Engine 右侧属性栏的「本地数据接口」即可零凭据实时展示理智、日常活跃与通行证进度。

---

## 为 AI Agent 与开发者准备的插件扩展体系

详细协议见：
- 插件清单、三层返回信封与 ZIP 规范：[contracts/plugin-contract.md](contracts/plugin-contract.md)
- 双平面 HTTP API 与托盘 IPC 规范：[contracts/http-ipc-contract.md](contracts/http-ipc-contract.md)
- 机器可校验 Schema：[contracts/manifest.schema.json](contracts/manifest.schema.json) · [contracts/envelope.schema.json](contracts/envelope.schema.json)

### CLI 自检与安装命令

```powershell
# 校验插件清单与目录合法性
node src/cli/agent-checkin.mjs plugin validate .\plugins\skland

# 对参考插件运行 8 项离线契约测试（成功/部分失败/403/过期/超时/崩溃/跳签/脱敏）
node src/cli/agent-checkin.mjs plugin test .\plugins\example --offline

# 通过命令行安装独立插件 ZIP 包或本地插件目录（--overwrite 覆盖升级并保留账号配置）
node src/cli/agent-checkin.mjs plugin install .\dist\release\plugin-skland-v1.0.0.zip
```

> **私有插件提示**：如果你在本地编写了依赖第三方桌面客户端内部结构的私有插件，可将其放在 `.gitignore` 忽略的 `local-plugins/<id>/` 下。运行 `scripts/deploy.ps1` 时会自动同步到本机运行目录；使用 `scripts/package-release.ps1` 打公开 Release 时默认隔离（如需一并打成独立插件包，可追加 `-IncludeLocalPlugins` 参数）。

---

## 目录结构

```text
agent-checkin-hub/
├─ contracts/          # 冻结的插件清单、三层信封、HTTP API 与托盘 IPC 契约
├─ plugins/            # 已有插件源码（skland, example）
├─ preview/            # README 预览截图
├─ scripts/            # 一键部署（deploy.ps1）与 Release 分离打包（package-release.ps1）
├─ src/
│  ├─ cli/             # 命令行校验、离线测试与安装工具
│  ├─ core/            # Node.js 24 核心后台（双端口、SQLite、调度、执行器、ZIP、DPAPI、开机自启）
│  └─ tray/            # 超薄 C# 原生托盘壳、Win11 弹窗菜单、左下角 Toast、Job Object、文件选择器
├─ test/               # 零网络自动化测试套件（node --test）
└─ web/                # 零构建静态 Web 控制台与独立离线验收页 preview.html
```

---

## 许可证

本项目基于 [GNU Affero General Public License v3.0 (AGPLv3)](LICENSE) 开源。

# Agent Checkin Hub

轻量级 Windows 本机统一自动签到平台：超薄 C# 原生托盘壳（<100 KB）+ Node.js 24 核心后台（内置 SQLite）+ 零构建静态 Web 控制台 + 面向 AI Agent 扩展的标准化插件子进程体系。

## 目录分工

- `contracts/`：插件清单、三层返回信封、双平面 HTTP API 与托盘 IPC 契约。
- `src/core/`：Node.js 24 核心后台（双端口管理面/对外数据面、SQLite 存储、调度器、插件执行器、ZIP 导入器）。
- `src/cli/`：命令行工具（插件校验、离线测试、ZIP/目录安装）。
- `src/tray/`：超薄 C# 原生托盘壳、Job Object 进程托管、DPAPI 加密桥与左下角汇总弹窗。
- `web/`：零构建静态 Web 管理控制台。
- `plugins/`：内置示例插件与标准平台插件。

## 本机目录隔离约定

- 干净源码仓：`D:\AI\GithubProject\agent-checkin-hub`
- 常驻部署位：`D:\System Tools\AgentCheckin`
- 运行态数据与加密凭据：`%LocalAppData%\AgentCheckin\`（严禁进入 Git）

# AGENTS.md — Agent Checkin Hub

开发与扩展本仓库时须遵守以下约定：

1. **契约先行**：任何插件、后端或前端改动必须对齐 `contracts/plugin-contract.md` 与 `contracts/http-ipc-contract.md`。
2. **三处隔离**：严禁向本仓库提交真实 Cookie/Token、DPAPI 密文、SQLite `.db`、运行日志或本机绝对个人路径。
3. **双平面安全**：管理界面端口（默认 `37211`）严禁开启 `Access-Control-Allow-Origin: *`；对外数据端口（默认 `37212`）仅暴露用户显式开启的只读白名单脱敏快照，绝不触发签到。
4. **插件子进程隔离**：严禁在主进程直接 `require()` 用户插件；统一通过短生命周期子进程 JSON-over-stdio 调用并受超时与 Job Object 托管。
5. **三层结果模型**：插件如实返回「保活状态 / 签到结果 / 自定义详情」，主壳综合本次结果与 SQLite 本日日志判定绿灯或异常。

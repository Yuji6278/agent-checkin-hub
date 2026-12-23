# WorkBuddy 签到插件

支持本机 WorkBuddy 单账号与 `cc-switch` 多账号备份的每日自动签到与积分状态查询。

- 凭据仅在短生命周期 `WorkBuddy-app.exe`（`ELECTRON_RUN_AS_NODE=1`）内存中短暂解密与使用，绝不落盘、不写日志、不改写 `cc-switch` 配置文件。
- 支持单账号（无需安装 `cc-switch`）与多账号（只读 `cc-switch` 备份，执行前按 `uid` 自动去重）。
- 首次使用时在「账号管理 → 配置路径」确认或手动选择 WorkBuddy 客户端路径（以及可选的 `cc-switch` 备份文件路径）即可。

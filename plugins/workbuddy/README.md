# WorkBuddy 插件 (`workbuddy`)

以**外部客户端只读模式**接入 WorkBuddy 多账号每日签到（本机登录态 + `cc-switch` 备份账号）。

## 安全与只读红线

- 公开仓库中的本插件**不包含任何客户端内部密钥提取代码**，仅通过用户本机已有的外部适配器脚本在短生命周期 `WorkBuddy-app.exe`（`ELECTRON_RUN_AS_NODE=1`）中完成请求。
- 绝不向主壳 DPAPI 保险库落盘 WorkBuddy 明文令牌（`secretToStore: null`），绝不写回 `cc-switch` 账号文件。
- 自动在结果汇总阶段按稳定 `uid` 去重，并在 `cc-switch` 文件损坏时显式报告 `coverage.complete = false`，避免失败被本机账号成功掩盖。

## 路径配置

支持自动探测与手动指定以下三项路径（在管理网页账号抽屉中可随时修改）：
1. `exePath`：WorkBuddy 客户端路径（选顶层 `WorkBuddy.exe` 会自动解析最新 `versions/<ver>/WorkBuddy-app.exe`）。
2. `ccSwitchPath`：`%USERPROFILE%\.cc-switch\workbuddy_accounts.json`（严格只读）。
3. `workerScriptPath`：本机签到适配器脚本路径（默认探测客户端目录下的 `daily_check_in\checkin.cjs`）。

## 临期预警与自定义 `details`

- 距离 `expiresAt` ≤ 7 天时自动标记为 `expiring` 提醒去客户端续期；已过期标记 `expired`。
- `targets[].details` 包含 `todayCredit`（本日积分）、`streakDays`（连续天数）、`totalCredits`（总积分）与 `activityName`（活动名）。

## 只读数据接口

`GET /v1/workbuddy/status` 只读取适配器目录中的 `last-result.json`，不会启动签到或读取备份凭据。返回 `{ complete, accounts }`，每项仅含匿名序号 `label`、`checkinStatus`、`todayCredit`、`streakDays`、`totalCredits`、`authStatus` 与 `expiresAt`。这些数值来自最近一次保存的结果，不保证是今天的数据。绑定账号时仅返回该账号；无可用快照时网关返回 503。可在管理页关闭接口。

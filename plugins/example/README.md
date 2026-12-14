# 示例离线平台插件 (`example`)

本插件用于离线联调与契约验收，不访问外部网络。

## 支持的测试令牌
- `demo-ok`：保活正常 + 两个目标全部成功
- `demo-partial`：保活正常 + 主线成功、附加目标可重试失败
- `demo-403`：保活正常 + 模拟 HTTP 403 拒绝（验证 403 绝不被判为已签）
- `demo-expired`：模拟账号保活失效
- `demo-timeout`：模拟子进程超时
- `demo-crash`：模拟子进程异常退出

## 自定义 `details` 字段
- `targets[].details.rewards`：奖励文案数组
- 对外只读路由 `/v1/example/card`：返回与壁纸兼容的脱敏展示卡片结构

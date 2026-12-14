# 森空岛插件 (`skland`)

支持《明日方舟》与《明日方舟：终末地》双端每日签到、登录保活，以及为终末地副屏壁纸提供只读脱敏展示卡片数据。

## 登录方式（引导粘贴型）

默认自动识别：官方 JSON 的 `data.content` 和单行文本按 Token 处理，含 `cred` 的 JSON 按 Cred 处理。粘贴单行 Cred 时请手动选择 Cred。

1. **鹰角通行证 Token（推荐）**：在已登录森空岛的浏览器打开 `https://web-api.skland.com/account/info/hg`，直接复制整段 JSON 或 `data.content` 粘贴即可自动裁切。
2. **森空岛网页会话 Cred（备用）**：若官网要求设备验证，在 `https://www.skland.com/` 登录后打开 F12 → Application → Local Storage 复制 `SK_OAUTH_CRED_KEY`。

凭据由主壳通过 Windows DPAPI（`CurrentUser`）加密保存在 `%LocalAppData%\AgentCheckin\secrets\skland\`，插件本身不落盘任何明文凭据。

## 判定红线

- HTTP `403` 严格记为 `failed`，绝不视作 `already_signed`。
- `auth.verify` 仅校验会话与绑定角色，绝不提交签到。
- 本日已完成的目标在重复触发时自动跳过签到 POST，仅完成保活确认。

## 对外数据接口

- 路由：`GET http://127.0.0.1:<dataPort>/v1/endfield/card`，使用已绑定账号或首个账号。
- 专属路由：`/v1/endfield/card/<code>?role=<roleId>`，角色参数可省略。修改短 ID 后旧地址立即失效；刷新冷却及频控窗口使用主壳全局设置。
- 返回符合 `endfield-si-badaling-terminal` 的 `companion-api.md` 只读白名单脱敏 JSON：
  ```json
  {
    "user": { "name": "管理员", "uid": "100000001", "level": 60, "avatarUrl": "https://..." },
    "stats": {
      "stamina": { "cur": 180, "max": 240 },
      "daily": { "cur": 100, "max": 100 },
      "bp": { "cur": 45, "max": 60 }
    }
  }
  ```

配置、验证及签到成功读取绑定后，`account.meta.games` 列出游戏、角色、渠道和图标。来自星尘、泡姆泡姆仅展示，不新增签到目标。

## 自定义 `details` 字段

- `targets[].details.game`：游戏名（`明日方舟` / `终末地`）
- `targets[].details.role`：角色昵称
- `targets[].details.channel`：区服/渠道名
- `targets[].details.rewards`：奖励文案列表

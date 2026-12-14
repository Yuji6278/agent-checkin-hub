const plugins = [
  {
    id: "sk", name: "森空岛", enabled: true, schedule: "00:07", reset: "00:00",
    targets: ["明日方舟", "终末地"], route: "/v1/endfield/card", gateway: true,
    schema: { type: "paste", label: "引导粘贴", fields: [{ key: "sample", label: "登录信息样例" }] },
    accounts: [{ id: 1, name: "林间来信", source: "官服", roles: ["林间来信 · 官服", "北境 · 渠道服"] }],
    role: "林间来信 · 官服", reward: ["龙门币 × 500", "折金券 × 200"]
  },
  {
    id: "wb", name: "WorkBuddy", enabled: true, schedule: "00:05", reset: "00:00",
    targets: ["每日积分"], route: "/v1/workbuddy/points", gateway: false,
    schema: { type: "paths", label: "外部客户端只读", fields: [
      { key: "exe", label: "客户端程序", accept: ".exe", value: "D:\\AI\\WorkBuddy\\WorkBuddy.exe" },
      { key: "config", label: "cc-switch 配置", accept: ".db,.json", value: "C:\\Users\\Demo\\.cc-switch\\cc-switch.db" }
    ] },
    accounts: [{ id: 2, name: "本机账号", source: "WorkBuddy", expires: "2027-02-12" },
      { id: 3, name: "备份账号", source: "cc-switch", expires: "2026-12-19", warning: true }],
    reward: ["积分 +20"]
  },
  {
    id: "bili", name: "Bilibili", enabled: false, schedule: "08:00", reset: "00:00",
    targets: ["直播签到"], route: "/v1/bilibili/status", gateway: false,
    schema: { type: "oauth", label: "标准 OAuth / 扫码轮询", fields: [] },
    accounts: [{ id: 4, name: "示例用户", source: "OAuth" }], reward: ["经验 +10"]
  }
];

const settings = [
  { key: "delay", label: "开机延迟", value: 3, unit: "分钟", min: 0 },
  { key: "limit", label: "全局请求间隔", value: 5, unit: "秒", min: 1 },
  { key: "timeout", label: "请求超时", value: 10, unit: "秒", min: 1 }
];
const today = "2026-12-14";
const days = Array.from({ length: 30 }, (_, i) =>
  new Date(Date.UTC(2026, 11, i - 15)).toISOString().slice(0, 10));
const logs = [];
let serial = 4;

function snapshot(plugin, failed = [], offline = false) {
  return plugin.accounts.map(account => ({
    id: account.id, name: account.name,
    health: offline && failed.includes(account.id) ? "掉线" : account.warning ? "即将到期" : "正常",
    items: plugin.targets.map((name, index) => ({
      name, done: !failed.includes(account.id), reward: plugin.reward[index]
    }))
  }));
}

function record(plugin, date, time, type, accounts, attempts, day = date) {
  const bad = !accounts.length || accounts.some(a => a.health !== "正常" || a.items.some(t => !t.done));
  const entry = { id: ++serial, plugin: plugin.id, name: plugin.name, date, day, time, type, accounts, attempts, bad };
  logs.unshift(entry);
  return entry;
}

days.forEach((date, i) => {
  if ([0, 1, 11].includes(i)) return;
  for (const plugin of plugins.slice(0, 2).reverse()) {
    const failure = [8, 22].includes(i);
    const partial = plugin.id === "wb" && [4, 16, 19, 25, 29].includes(i);
    const failed = failure ? plugin.accounts.map(a => a.id) : partial ? [3] : [];
    const accounts = snapshot(plugin, failed, failure || (partial && i !== 29));
    if (i !== 29) accounts.forEach(a => { if (a.health === "即将到期") a.health = "正常"; });
    const attempts = failed.length ? ["首次请求 · HTTP 403", "+5 秒 · 重试 403", "+15 秒 · 重试结束"] :
      i % 6 ? ["首次请求 · 200 OK"] : ["首次请求 · 超时", "+5 秒 · 200 OK"];
    record(plugin, date, plugin.schedule + ":12", "自动签到", accounts, attempts);
  }
});

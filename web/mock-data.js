"use strict";

function createPreview(theme) {
  const settings = {
    theme, adminPort: 37211, dataPort: 37212, bootDelayMinutes: 3,
    globalRateLimitSeconds: 5, requestTimeoutSeconds: 10, batchTimeoutSeconds: 300,
    deployDir: "D:\\Apps\\AgentCheckin", dataDir: "%LocalAppData%\\AgentCheckin"
  };
  const day = offset => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  const today = day(0);
  let serial = 10;
  const logs = [];
  function plugin(id, name, description, mode, targets, accounts, path) {
    return {
      id, name, description, version: "1.0.0", enabled: false, accounts, targets, hasReadme: true,
      schedule: {autoTime: "08:00", resetTime: "00:00", timeZone: "Asia/Shanghai"},
      authUi: {mode}, externalData: {routes: path ? [{path}] : [], enabled: false}
    };
  }
  const sk = plugin("skland", "森空岛", "明日方舟 · 终末地", "paste", ["明日方舟","终末地"],
    [{id:"1", label:"林间来信", source:"官服", roles:["林间来信 · 官服","北境 · 渠道服"]}], "/v1/endfield/card");
  const wb = plugin("workbuddy", "WorkBuddy", "本机账号 · cc-switch 备份", "external_client", ["每日积分"],
    [{id:"2", label:"本机账号", source:"WorkBuddy"}, {id:"3", label:"备份账号", source:"cc-switch", expiresAt:day(5)}], "/v1/workbuddy/points");
  const bili = plugin("bilibili", "Bilibili", "直播签到 · OAuth 授权", "oauth", ["直播签到"],
    [{id:"4", label:"示例用户", source:"OAuth"}], "/v1/bilibili/status");
  const plugins = [sk, wb, bili];
  sk.iconUrl = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" fill="#202624"/><path d="M5 24 18 4l13 20-13 8z" fill="#def85d"/><path d="m9 23 9-14 3 5-6 9h6l3-5 3 5-9 5z" fill="#1a2121"/></svg>');
  wb.iconUrl = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" fill="#4369f6"/><path d="M5 10l7 16 6-12 6 12 7-16" fill="none" stroke="white" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="18" cy="8" r="3" fill="#83edff"/></svg>');
  bili.iconUrl = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" fill="#e581a1"/><path d="m12 6 5 5m7-5-5 5M8 11h20q3 0 3 3v12q0 3-3 3H8q-3 0-3-3V14q0-3 3-3M13 18v4m10-4v4" fill="none" stroke="white" stroke-width="3" stroke-linecap="round"/></svg>');
  sk.enabled = wb.enabled = sk.externalData.enabled = true;
  sk.schedule.autoTime = "00:07";
  wb.schedule.autoTime = "00:05";
  sk.externalData.binding = {accountId:"1", roleId:sk.accounts[0].roles[0]};
  sk.authUi.fields = [{key:"alias", label:"账号备注"}, {key:"token", label:"登录信息样例", type:"secret_paste", required:true}];
  sk.authUi.steps = ["使用虚构的登录信息，或点击下方按钮填入样例。"];
  wb.authUi.fields = [{key:"exe", label:"客户端程序", value:"D:\\Demo\\WorkBuddy.exe"},
    {key:"config", label:"配置文件", value:"D:\\Demo\\cc-switch.db"}];

  function businessDate(p) {
    return new Date().toTimeString().slice(0,5) < p.schedule.resetTime ? day(-1) : today;
  }

  function record(p, date, failure = false, partial = false, manual = false) {
    const previous = logs.find(l => l.pluginId === p.id && l.businessDate === date);
    const accounts = p.accounts.map(a => {
      const bad = failure || (partial && a.id === "3");
      const cached = previous?.accounts.find(item => item.accountId === a.id)?.targets;
      return {
        accountId:a.id, label:a.label,
        auth:{alive:!failure, status:failure ? "expired" : a.expiresAt && date === today ? "expiring" : "alive"},
        targets:p.targets.map((name,i) => ({
          name, status:bad ? "failed" : cached?.[i]?.status && cached[i].status !== "failed" ? "skipped_done_today" : "claimed",
          message:bad ? "请求失败 · 403" : "已完成"
        }))
      };
    });
    const authOk = accounts.length > 0 && !failure;
    const checkinOk = authOk && !partial;
    const entry = {
      id:++serial, pluginId:p.id, pluginName:p.name, businessDate:date,
      runAt:manual ? new Date().toISOString() : date+"T"+p.schedule.autoTime+":12",
      trigger:manual ? "手动签到" : "自动签到", accounts, authOk, checkinOk,
      isAnomaly:!authOk || !checkinOk, attempts:checkinOk ? ["请求完成"] : ["登录或请求异常，请检查账号"],
      details:{奖励: checkinOk ? (p === sk ? "龙门币 × 500 · 折金券 × 200" : "积分 +20") : "查看各目标结果"}
    };
    logs.unshift(entry);
    p.todayStatus = {authOk, checkinOk, lastLogId:entry.id};
    p.accounts.forEach((a,i) => a.auth = accounts[i].auth);
    return entry;
  }
  for (let i = 119; i >= 0; i--) {
    if (i % 23 === 12) continue;
    for (const p of [sk, wb]) record(p, day(-i), i%19 === 7, p === wb && i%5 === 0);
  }

  function stats(date) {
    const seen = new Set();
    const accounts = [];
    for (const log of logs) {
      if (log.businessDate !== date || seen.has(log.pluginId)) continue;
      seen.add(log.pluginId);
      accounts.push(...log.accounts);
    }
    const targets = accounts.flatMap(a => a.targets);
    const done = targets.filter(t => t.status !== "failed").length;
    const alive = accounts.filter(a => a.auth.alive).length;
    return {
      date, status: !targets.length ? "empty" : !done ? "failed" : done === targets.length ? "ok" : "partial",
      checkinRate:targets.length ? done/targets.length*100 : null,
      authRate:accounts.length ? alive/accounts.length*100 : null
    };
  }
  function overview() {
    const active = plugins.filter(p => p.enabled);
    const accounts = active.flatMap(p => p.accounts);
    const alive = accounts.filter(a => a.auth?.alive).length;
    const expiring = accounts.filter(a => a.auth?.status === "expiring").length;
    let done = 0, total = 0;
    for (const p of active) {
      const last = logs.find(l => l.businessDate === businessDate(p) && l.pluginId === p.id);
      total += p.accounts.length * p.targets.length;
      for (const a of p.accounts) {
        const row = last?.accounts.find(item => item.accountId === a.id);
        done += row?.targets.filter(t => t.status !== "failed").length || 0;
      }
    }
    return {
      date:today, weekday:new Date().toLocaleDateString("zh-CN",{weekday:"long"}),
      authSummary:{alive, expiring, failed:accounts.length-alive, total:accounts.length},
      checkinSummary:{done,total}, externalData:{port:settings.dataPort,enabledRoutes:active.filter(p=>p.externalData.enabled).length}
    };
  }

  function install(file, overwrite) {
    const name = file.name.slice(0,-4);
    const id = name.toLowerCase().replace(/[^a-z0-9_-]/g,"").slice(0,32) || "example";
    const existing = plugins.find(p => p.id === id);
    if (existing) {
      const incomingVersion = "1.0." + (Number(existing.version.split(".").pop()) + 1);
      if (!overwrite) throw Object.assign(new Error("发现同 ID 插件"), {
        status:409, info:{pluginId:id, existingVersion:existing.version, incomingVersion}
      });
      existing.version = incomingVersion;
      existing.enabled = false;
      return {plugin:existing, action:"upgraded"};
    }
    const item = plugin(id, name || "示例插件", "离线模拟导入", "config", ["每日签到"], []);
    item.authUi.fields = [{key:"alias", label:"账号备注", required:true}];
    plugins.push(item);
    return {plugin:item, action:"installed"};
  }

  function route(path, method, body) {
    const {pathname, searchParams} = new URL(path,"http://127.0.0.1");
    const query = Object.fromEntries(searchParams);
    switch (pathname) {
      case "/overview": return overview();
      case "/settings/reset-port":
        body = body.target === "admin" ? {adminPort:37211} : {dataPort:37212};
        // 与保存共用端口冲突校验
      case "/settings": {
        const next = {...settings,...body};
        if (next.adminPort === next.dataPort) throw new Error("两个服务需要使用不同端口");
        return Object.assign(settings, next);
      }
      case "/plugins": return plugins;
      case "/plugins/import": return install(body, query.overwrite);
      case "/plugins/order":
        plugins.sort((a,b) => body.ids.indexOf(a.id)-body.ids.indexOf(b.id));
        return plugins;
      case "/checkin/all":
        return {results:plugins.filter(p=>p.enabled).map(p=>record(p,businessDate(p),false,false,true))};
      case "/stats": {
        const days = Number(query.days);
        const calendar = Array.from({length:days}, (_,i)=>stats(day(i-days+1)));
        return {days, calendar, series:calendar};
      }
      case "/logs": {
        const page = Number(query.page), pageSize = Number(query.pageSize);
        const list = logs.filter(l => (!query.plugin || l.pluginId === query.plugin) &&
          (!query.date || query.date === l.businessDate) &&
          (!query.status || l.isAnomaly === (query.status === "anomaly")));
        return {page,pageSize,total:list.length,totalPages:Math.ceil(list.length/pageSize),
          items:list.slice((page-1)*pageSize,page*pageSize)};
      }
    }
    const [, , id, operation, action] = pathname.split("/");
    const p = plugins.find(item=>item.id === id);
    if (!operation) {
      if (method === "DELETE") return plugins.splice(plugins.indexOf(p),1);
      if (body.schedule) Object.assign(p.schedule,body.schedule);
      if (body.externalData) Object.assign(p.externalData,body.externalData);
      if (body.enabled !== undefined) p.enabled = body.enabled;
      if (body.pluginConfig) p.authUi.fields.forEach(f=>f.value=body.pluginConfig[f.key]);
      return p;
    }
    if (operation === "readme") return {markdown:p.name+" · "+p.description+"\n\n添加账号后，启用插件并选择每日自动签到时间。"};
    if (operation === "checkin") return {result:record(p,businessDate(p),false,false,true)};
    if (method === "DELETE") {
      p.accounts = p.accounts.filter(a=>a.id !== action);
      if (p.externalData.binding?.accountId === action) p.externalData.binding = null;
    }
    if (action === "order") p.accounts.sort((a,b)=>body.accountIds.indexOf(a.id)-body.accountIds.indexOf(b.id));
    if (action === "configure") {
      let account = p.accounts.find(a=>a.id === body.accountId);
      if (!account) {
        account = {id:String(++serial),source:"预览账号"};
        p.accounts.push(account);
      }
      account.label = body.alias || account.label || "示例账号 "+account.id;
      account.auth = {alive:true,status:"alive"};
      account.expiresAt = null;
    }
    if (action === "verify") return {authOk:p.accounts.filter(a=>!body.accountId || a.id===body.accountId).every(a=>a.auth?.alive),accounts:p.accounts};
    return p.accounts;
  }
  return async (path,method,body) => {
    if (path.includes("/checkin") || path.includes("/import")) await new Promise(resolve=>setTimeout(resolve,450));
    return structuredClone(route(path,method,body));
  };
}

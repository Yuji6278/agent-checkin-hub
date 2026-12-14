"use strict";

function createPreview(theme) {
  const settings = {
    theme, adminPort: 37211, dataPort: 37212, autoStart: false, autoStartAvailable: true, bootDelayMinutes: 2,
    dataCooldownSeconds: 300, globalRateLimitSeconds: 5, requestTimeoutSeconds: 90, batchTimeoutSeconds: 300,
    deployDir: "D:\\System Tools\\AgentCheckin", dataDir: "%LocalAppData%\\AgentCheckin"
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
      authUi: {mode}, externalData: {routes: [{path:path || `/v1/plugins/${id}/summary`}], enabled: true}
    };
  }
  const sk = plugin("skland", "森空岛", "明日方舟 · 终末地", "paste", ["明日方舟","终末地"],
    [{id:"1", label:"林间来信", source:"官服", meta:{games:skGames()}}], "/v1/endfield/card");
  sk.externalData.routes = [
    {id:"arknights-card", gameKey:"arknights", gameName:"明日方舟", path:"/v1/arknights/card"},
    {id:"endfield-card", gameKey:"endfield", gameName:"终末地", path:"/v1/endfield/card"},
    {id:"exastris-card", gameKey:"exastris", gameName:"来自星尘", path:"/v1/exastris/card"},
    {id:"popucom-card", gameKey:"popucom", gameName:"泡姆泡姆", path:"/v1/popucom/card"}
  ];
  const wb = plugin("workbuddy", "WorkBuddy", "本机账号 · cc-switch 备份", "external_client", ["每日积分"],
    [{id:"2", label:"本机账号", source:"WorkBuddy"}, {id:"3", label:"备份账号", source:"cc-switch", expiresAt:day(5)}], "/v1/workbuddy/status");
  const bili = plugin("bilibili", "Bilibili", "直播签到 · OAuth 授权", "oauth", ["直播签到"],
    [{id:"4", label:"示例用户", source:"OAuth"}], "/v1/bilibili/status");
  const example = plugin("example", "示例离线平台", "本地模拟 · 每日奖励", "config", ["每日签到"],
    [{id:"5", label:"演示账号", source:"离线样例"}], "/v1/example/card");
  const plugins = [sk, wb, example, bili];
  sk.iconUrl = "../plugins/skland/icon.png";
  wb.iconUrl = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="#1D4ED8"/><path d="M8 12.5L14.5 28L20 16.5L25.5 28L32 12.5" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="20" cy="9.5" r="2.6" fill="#7DD3FC"/></svg>');
  example.iconUrl = "../plugins/example/icon.svg";
  example.authUi.fields = [{key:"alias", label:"账号备注", required:true}];
  bili.accounts[0].auth = {alive:false,status:"expired"};
  bili.iconUrl = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" fill="#e581a1"/><path d="m12 6 5 5m7-5-5 5M8 11h20q3 0 3 3v12q0 3-3 3H8q-3 0-3-3V14q0-3 3-3M13 18v4m10-4v4" fill="none" stroke="white" stroke-width="3" stroke-linecap="round"/></svg>');
  sk.enabled = wb.enabled = example.enabled = true;
  sk.schedule.autoTime = "00:07";
  wb.schedule.autoTime = "00:05";
  sk.authUi.fields = [
    {key:"alias", label:"账号备注"},
    {key:"kind", type:"select", label:"凭据类型", required:true, defaultValue:"auto", options:[
      {value:"auto",label:"自动识别 / 官方凭证页 JSON（推荐）"},
      {value:"token",label:"鹰角通行证 Token"}, {value:"cred",label:"森空岛 Cred"}
    ]},
    {key:"token", label:"登录信息样例", type:"secret_paste", required:true}
  ];
  sk.authUi.steps = ["使用虚构的登录信息，或点击下方按钮填入样例。"];
  wb.authUi.steps = ["以下为模拟探测结果，可选择文件或所在文件夹。"];
  wb.authUi.fields = [
    {key:"exePath", type:"file_path", label:"WorkBuddy 客户端路径（优先自动检测，检测失败需要手动选择）", accept:".exe"},
    {key:"ccSwitchPath", type:"file_path", label:"cc-switch 备份文件路径（多账号可选，优先自动检测，检测失败需要手动选择）", accept:".json"}
  ];
  const detectedPaths = {exePath:"D:\\Apps\\WorkBuddy\\WorkBuddy.exe",ccSwitchPath:"C:\\Users\\Demo\\.cc-switch\\workbuddy_accounts.json"};

  function skGames() {
    return [["arknights","明日方舟","林间来信"],["endfield","终末地","北境"],
      ["exastris","来自星尘","晨星"],["popucom","泡姆泡姆","泡泡"]].map(([gameKey,gameName,label],i)=>
      ({gameKey,gameName,label,roleId:String(10001+i),channel:"官服",iconUrl:`../plugins/skland/icons/${gameKey}.png`}));
  }
  function syncRoutes(p) {
    const prefix = p===wb ? "wb" : p.id.replace(/[^a-z0-9]/g,"").slice(0,2) || "ex";
    for (const account of p.accounts) {
      if (!account.code) {
        let n = 1;
        while (p.accounts.some(a=>a.code===prefix+n)) n++;
        account.code = prefix+n;
      }
      account.iconUrl = p.iconUrl;
      account.subRoutes = p.externalData.routes.map(route=>{
        const path = route.path+"/"+account.code;
        return {
          id:route.id || route.path.split("/").pop(),
          label:p.name,
          gameKey:route.gameKey || null,
          gameName:route.gameName || null,
          iconUrl:route.gameKey ? `../plugins/skland/icons/${route.gameKey}.png` : null,
          path,
          url:`http://127.0.0.1:${settings.dataPort}${path}`
        };
      });
    }
  }
  plugins.forEach(syncRoutes);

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
          message:failure ? "账号掉线，请重新登录" : bad ? "请求失败 · 403" : "已完成"
        }))
      };
    });
    const authOk = accounts.length > 0 && !failure;
    const checkinOk = authOk && !partial;
    const entry = {
      id:++serial, pluginId:p.id, pluginName:p.name, businessDate:date,
      runAt:manual ? new Date().toISOString() : date+"T"+p.schedule.autoTime+":12",
      trigger:manual ? "手动签到" : "自动签到", accounts, authOk, checkinOk,
      isAnomaly:!authOk || !checkinOk, attempts:failure ? ["登录态失效，已停止提交"] : partial ? ["请求失败 · 403，检查账号权限"] :
        p === example && Number(date.slice(-2))%4===0 ? ["首次请求超时", "5 秒后重试成功"] : ["请求完成"],
      details:{奖励: checkinOk ? (p === sk ? "龙门币 × 500 · 折金券 × 200" : "积分 +20") : "查看各目标结果"}
    };
    logs.unshift(entry);
    p.todayStatus = {authOk, checkinOk, lastLogId:entry.id};
    p.accounts.forEach((a,i) => a.auth = accounts[i].auth);
    return entry;
  }
  for (let i = 119; i >= 0; i--) {
    const date = day(-i);
    record(wb, date, i%19 === 7, i%5 === 0);
    record(sk, date, i%19 === 7 || i%13 === 4);
    record(example, date, i%19 === 7);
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
      doneTargets:done, totalTargets:targets.length, aliveAccounts:alive, totalAccounts:accounts.length,
      checkinRate:targets.length ? Math.round(done/targets.length*100) : null,
      authRate:accounts.length ? Math.round(alive/accounts.length*100) : null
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
      case "/system/pick-path": {
        const ext = body.accept?.split(",")[0];
        const field = wb.authUi.fields.find(f=>f.accept.split(",").includes(ext));
        const path = detectedPaths[field?.key] || "D:\\Apps\\Demo\\client.exe";
        return {cancelled:false, path:body.mode==="folder" ? path.slice(0,path.lastIndexOf("\\")) : path};
      }
      case "/settings/reset-port":
        body = body.target === "admin" ? {adminPort:37211} : {dataPort:37212};
        // 与保存共用端口冲突校验
      case "/settings": {
        const next = {...settings,...body};
        if (next.adminPort === next.dataPort) throw new Error("两个服务需要使用不同端口");
        Object.assign(settings, next);
        plugins.forEach(syncRoutes);
        return settings;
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
        return {days, maxDays:120, calendar, series:calendar};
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
      if (body.pluginConfig) p.pluginConfig = {...body.pluginConfig};
      return p;
    }
    if (operation === "detect") return {detectedPaths:p===wb ? detectedPaths : {},details:{}};
    if (operation === "accounts" && method === "PATCH") {
      const account = p.accounts.find(a=>a.id===action);
      if (body.code !== undefined) {
        if (!/^[a-z0-9]{1,32}$/.test(body.code)) throw new Error("短 ID 格式不正确");
        if (p.accounts.some(a=>a!==account && a.code===body.code)) {
          throw Object.assign(new Error("同一插件下的短 ID 不能重复"),{status:409,code:"CODE_CONFLICT"});
        }
        account.code = body.code;
      }
      if (body.label !== undefined) account.label = body.label;
      syncRoutes(p);
      return {account,accounts:p.accounts};
    }
    if (operation === "readme") return {markdown:p.name+" · "+p.description+"\n\n添加账号后，启用插件并选择每日自动签到时间。"};
    if (operation === "checkin") return {result:record(p,businessDate(p),false,false,true)};
    if (method === "DELETE") {
      p.accounts = p.accounts.filter(a=>a.id !== action);
    }
    if (action === "order") p.accounts.sort((a,b)=>body.accountIds.indexOf(a.id)-body.accountIds.indexOf(b.id));
    if (action === "configure") {
      if (p===wb) p.pluginConfig = {exePath:body.exePath,ccSwitchPath:body.ccSwitchPath};
      let account = p.accounts.find(a=>a.id === body.accountId);
      if (!account) {
        account = {id:String(++serial),source:"预览账号"};
        if (p===sk) account.meta = {games:skGames()};
        p.accounts.push(account);
        syncRoutes(p);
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

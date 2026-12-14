"use strict";

const $ = selector => document.querySelector(selector);
const main = $("main");
const drawer = $("#drawer");
const modal = $("#modal");
const tabs = ["总览与插件", "日志与统计", "系统设置"];

const flashNode = $("#flash");
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const request = api.request;
let page = 0, current, editing, flashTimer, selected, pendingZip, imported;
let plugins = [], settings, summary, stats, archivePage;
let days = api.forceMock ? 120 : 30, metric = "checkinRate", busy = false;
let filters = {plugin:"", status:"", date:"", page:1, pageSize:20};
const esc = value => String(value ?? "").replace(/[&<>"']/g, c =>
  ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const base = p => "/plugins/"+encodeURIComponent(p.id);
const accountId = a => String(a.accountId ?? a.id);
const pad = n => String(n).padStart(2,"0");

const paths = {
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  chart: "M4 3v18h17M9 16v-5m5 5V5m5 11V9",
  settings: "M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",
  bell: "M5 10a7 7 0 0 1 14 0v5l2 3H3l2-3zM10 21h4",
  play: "M6 4l14 8-14 8z", up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6", close: "M6 6l12 12M6 18 18 6",
  shield: "M12 2 3 6v5q0 7 9 11 9-4 9-11V6zM8 12l3 3 5-6",
  calendar: "M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M8 15l3 3 5-5",
  server: "M3 4h18v6H3zM3 14h18v6H3zM7 7h1m-1 10h1",
  pencil: "M4 16 16 4l4 4L8 20l-5 1zM14 6l4 4",
  user: "M15 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M3 21a8 7 0 0 1 16 0M18 5q6 3 0 6m1 4q3 1 3 5",
  copy:"M9 9h12v12H9zM5 15H3V3h12v2",
  file:"M5 3h9l5 5v13H5zM14 3v6h5",
  folder:"M2 6h8l2 3h10v11H2z",
  plus: "M12 5v14M5 12h14", check:"M4 12l5 5L20 6"
};
function icon(name) {
  return `<svg class="icon icon-${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

function logo(p) {
  const path = "/api/v1"+base(p)+"/icon";
  const src = api.offline || p.iconUrl === path ? p.iconUrl : p.iconUrl ? path : null;
  return `<span class="logo">${icon("grid")}${src ? `<img alt="" src="${esc(src)}">` : ""}</span>`;
}
document.addEventListener("error", e => {
  if (e.target instanceof HTMLImageElement) e.target.remove();
}, true);
function button(action, label, glyph, css = "", disabled = false) {
  return `<button type="button" data-action="${action}" class="${css}" ${disabled ? "disabled" : ""}>${glyph ? icon(glyph) : ""}${label}</button>`;
}
function small(action, label, glyph, disabled = false) {
  return `<button type="button" data-action="${action}" title="${label}" aria-label="${label}" class="plain" ${disabled ? "disabled" : ""}>${icon(glyph)}</button>`;
}
function toggle(key, on, label) {
  return `<button class="switch" role="switch" aria-label="${label}" aria-checked="${on}" data-action="${key}" ></button>`;
}
function arrows(index, list) {
  return `<div class="arrows">${small("up","上移","up",index === 0)}${small("down","下移","down",index === list.length - 1)}</div>`;
}
function flash(message) {
  const node = flashNode;
  (modal.open ? modal : drawer.open ? drawer : document.body).append(node);
  node.textContent = message;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => node.textContent = "", 3000);
}

function ring(value, total, color) {
  const percent = total ? Math.round(value / total * 100) : 0;
  return `<svg class="ring ${color}" viewBox="0 0 80 80">
    <circle cx="40" cy="40" r="33" stroke="var(--line)"/>
    <circle cx="40" cy="40" r="33" pathLength="100" stroke="currentColor" transform="rotate(-90 40 40)" stroke-dasharray="${percent} 100"/>
    <text x="40" y="45" text-anchor="middle">${percent}%</text></svg>`;
}

function overview() {
  const {authSummary:a, checkinSummary:c, externalData:data} = summary;
  const active = plugins.filter(p=>p.enabled).length;
  const routes = Array.isArray(data.enabledRoutes) ? data.enabledRoutes.length : data.enabledRoutes;
  return `<div class="heading"><h1>今日总览</h1><span>${esc(summary.date)} · ${esc(summary.weekday)}</span>
    <div class="actions">${button("preview","预览左下角弹窗","bell")}${button("all","立即全部签到","play","primary",!active)}</div></div>
    <div class="metrics">
      <section><div><label>${icon("shield")}账号保活</label>
        <strong>${a.alive}<em> / ${a.total}</em></strong> 在线
        <small class="${a.failed?"red":a.expiring?"warn":"ok"}">${a.failed} 个异常 · ${a.expiring} 个即将到期</small></div>${ring(a.alive,a.total,"ok")}</section>
      <section><div><label>${icon("calendar")}本日签到</label>
        <strong>${c.done}<em> / ${c.total}</em></strong> 已完成
        <small>${c.total ? c.total-c.done+" 个目标待完成" : "暂无签到目标"}</small></div>${ring(c.done,c.total,"blue")}</section>
      <section><div><label>${icon("server")}对外数据接口</label>
        <strong>${routes}</strong> 路已开启<small>127.0.0.1:${data.port}</small></div>
        <div class="service">${icon("server")}</div></section>
    </div>
    <div class="heading sub"><h2>插件管理</h2><span>已启用 ${active} / ${plugins.length}</span>
      <div class="actions">${button("import","导入插件 (.zip)","plus","blue")}</div></div>
    ${plugins.map(pluginCard).join("") || "<section class='settings'>暂无插件，请导入 ZIP 包。</section>"}`;
}

function pluginCard(p,i) {
  const status = p.todayStatus || {};
  const data = p.externalData;
  const fresh = imported === p.id && !p.enabled;
  function badge(label, value) {
    if (!p.enabled) return `<span class="badge">${label} 停用</span>`;
    const waiting = value == null || (!status.lastRunAt && !status.lastLogId && !value);
    return `<span class="badge ${waiting?"":value?"ok":"red"}">${label} ${waiting?"待检查":value?"正常":"异常"}</span>`;
  }
  return `<section class="plugin ${fresh?"fresh":""}" data-id="${esc(p.id)}">
    <div class="top">
      ${arrows(i,plugins)}${logo(p)}
      <div class="identity"><h3>${esc(p.name)} <small>v${esc(p.version)}</small></h3><small>${p.accounts.length} 账号 · ${esc(p.description)}</small></div>
      <div class="badges">${badge("保活",status.authOk)}${badge("签到",status.checkinOk)}</div>
      <div class="actions">${button("accounts","账号管理","user")}${button("test","测试签到","play","",!p.enabled || p.capabilities && !p.capabilities.includes("checkin.run"))}</div>
      ${toggle("enabled",p.enabled,esc(p.name)+"启用")}
    </div>
    <div class="config">
      ${button("autoTime","自动签到 "+esc(p.schedule.autoTime || "未设置"),"pencil","plain")}
      ${button("resetTime","日切点 "+esc(p.schedule.resetTime),"pencil","plain")}
      <div class="row gateway">${toggle("gateway",data.enabled,esc(p.name)+"对外数据接口")}<span>对外数据接口<small>开启后可在账号管理中复制各账号专属子路由</small></span></div>
      <span class="hint blue">${fresh?"已导入，确认说明后可手动启用":""}</span>
      ${button("readme","插件说明",null,"plain",!p.hasReadme)}
      ${p.protected || p.isProtected ? "" : button("uninstall","卸载",null,"plain red")}
    </div>
  </section>`;
}

function panelTitle(title) {
  return `<div class="heading"><h2>${title}</h2>${small("close","关闭","close")}</div>`;
}
function popup(title, body) {
  modal.innerHTML = panelTitle(title) + body;
  modal.showModal();
}

function actions(label) {
  return `<footer>${button("close","取消")}<button class="primary">${label}</button></footer>`;
}
function editTime(key) {
  const [hour,minute] = (current.schedule[key] || "00:00").split(":");
  const options = (count,value)=>Array.from({length:count},(_,i)=>
    `<option ${pad(i)===value?"selected":""}>${pad(i)}</option>`).join("");
  popup(key==="autoTime"?"自动签到时间":"日切点",`<form data-form="time" data-key="${key}">
    <p>24 小时制 · ${esc(current.schedule.timeZone)}</p><div class="row time">
    <select name="hour" aria-label="小时">${options(24,hour)}</select> 时
    <select name="minute" aria-label="分钟">${options(60,minute)}</select> 分</div>${actions("保存")}</form>`);
}

function authLabel(a) {
  const status = a.auth?.status;
  return ({alive:"正常",expiring:"即将到期",expired:"已过期",auth_required:"需登录",error:"异常"})[status] || "待验活";
}
function games(a) {
  const list = a.meta?.games;
  if (!list?.length) return "";
  return `<div class="games">${list.map(game=>{
    const src = api.offline ? `../plugins/skland/icons/${game.gameKey}.png` : game.iconUrl;
    const image = /^(?:\.\.\/plugins\/skland\/icons|\/api\/v1\/plugins\/skland\/assets)\/[a-z0-9_-]+\.png$/.test(src)
      ? `<img src="${esc(src)}" alt="">` : "";
    return `<div class="row">${image}<div>${esc(game.gameName)}<small>${esc([game.label || game.roleId,game.channel].filter(Boolean).join(" · "))}</small></div></div>`;
  }).join("")}</div>`;
}
function accountRoutes(p,a) {
  return `<form data-form="code">
    <label>短 ID<input name="code" required pattern="[a-z0-9]{1,32}" value="${esc(a.code)}" autocomplete="off" spellcheck="false"></label>
    <button disabled>保存</button><small class="red" role="status"></small>
  </form>${(a.subRoutes || []).map(r=>{
    const src = r.gameKey ? (api.offline ? `../plugins/skland/icons/${r.gameKey}.png` : r.iconUrl) : "";
    const img = src && /^(?:\.\.\/plugins\/skland\/icons|\/api\/v1\/plugins\/skland\/assets)\/[a-z0-9_-]+\.png$/.test(src)
      ? `<img src="${esc(src)}" alt="">` : "";
    const tag = r.gameName ? `<span class="endpoint-tag">${img}${esc(r.gameName)}</span>` : "";
    return `<div class="row endpoint">${tag}<code>${esc(r.url)}</code>${button("copyRoute","复制子路由","copy","blue")}</div>`;
  }).join("")}
  ${p.externalData.enabled?"":"<small class='warn'>当前对外接口未开启</small>"}`;
}
function accountsPanel() {
  const p = current;
  const mode = p.authUi?.mode;
  drawer.innerHTML = panelTitle(esc(p.name)+" · 账号管理") +
    `<div class="row tools">${button("verify","全部验活","shield","",!p.accounts.length)}
      ${mode==="external_client"?button("paths","配置路径","settings"):""}
      ${mode && mode!=="none"?button("add","添加登录","plus","primary"):""}</div>
    ${p.accounts.map((a,i)=>`<section data-account="${esc(accountId(a))}">
      <div class="row">${arrows(i,p.accounts)}${logo(p)}
        <div><b>${esc(a.label)}</b><small>${esc(a.source)} ${esc(a.maskedSecret)} ${a.expiresAt?"· 到期 "+esc(a.expiresAt):""}</small></div>
        <span class="badge ${a.auth?.status==="alive"?"ok":"warn"}">${esc(authLabel(a))}</span>
      </div>
      ${p.id==="skland"?games(a):""}
      <div class="account-routes">${accountRoutes(p,a)}</div>
      <div class="row tools">${button("verify","手动验活","shield")}${mode && mode!=="none"?button("login","重新登录"):""}${button("delete","删除",null,"plain red")}</div>
    </section>`).join("") || "<p>暂无账号</p>"}`;
  if (!drawer.open) drawer.showModal();
}
async function login(action,a) {
  editing = a;
  const ui = current.authUi;
  let detected = {};
  if (ui.mode==="external_client") {
    try {
      detected = (await request(base(current)+"/detect")).detectedPaths || {};
    } catch (error) {
      if (error.offline) throw error;
      // 探测失败仍允许手动选择。
    }
  }
  const oauth = api.offline && ui.mode === "oauth";
  const fields = (ui.fields || []).map((f,i)=>{
    const secret = f.type?.startsWith("secret") || f.type==="password";
    const label = `<label for="field-${i}">${esc(f.label)}</label>`;
    const attrs = `id="field-${i}" name="${esc(f.key)}" ${f.required?"required":""}`;
    const saved = current.pluginConfig?.[f.key] || f.value;
    if (f.type==="select") {
      const options = f.options || [];
      const selected = saved || f.defaultValue || options[0]?.value;
      return `${label}<select ${attrs}>${options.map(o=>`<option value="${esc(o.value)}" ${o.value===selected?"selected":""}>${esc(o.label || o.value)}</option>`).join("")}</select>`;
    }
    const path = detected[f.key];
    const value = secret ? "" : f.key==="alias" && a ? a.label : saved || path || f.defaultValue || f.default || "";
    const picker = f.type==="file_path" || (!secret && ui.mode==="external_client" && /path|exe|config|路径|文件|目录/i.test(f.key+f.label));
    const input = `<input ${attrs} type="${secret?"password":"text"}" value="${esc(value)}" autocomplete="off" placeholder="${esc(f.placeholder)}">`;
    if (!picker) return label + input;
    return `${label}<div class="path-picker" data-index="${i}">${input}
      ${button("file","选择文件","file","blue")}${button("folder","选择文件夹","folder","blue")}</div>
      <small class="${path?"ok":"warn"}">${path?"已自动检测到":"未检测到，请手动选择"}${saved?" · 已优先填入保存的路径":""}</small>`;
  }).join("");
  popup(action==="paths"?"配置路径":esc(ui.title || (a?"重新登录":"添加登录")),`<form data-form="${action==="paths"?"paths":"login"}">
    <ol>${(ui.steps||[]).map(t=>`<li>${esc(t)}</li>`).join("")}</ol>
    ${(ui.links||[]).filter(l=>/^https?:\/\//i.test(l.url)).map(l=>`<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)} ↗</a>`).join(" ")}
    ${api.offline && ui.mode==="paste"?button("example","填入样例"):""}${fields}
    ${oauth?`<div id="oauth">${button("authorize","在浏览器中打开授权页")}</div>`:""}
    ${actions(action==="paths"?"保存路径":"确认登录")}</form>`);
  if (oauth) $("#modal .primary").disabled = true;
}

function charts() {
  const {calendar,series} = stats;
  const columns = days>70 ? 14 : 7;
  const height = Math.min(50,196/Math.ceil(days/columns));
  const width = 350/columns;
  const step = 520/Math.max(1,series.length);
  const x = i=>45+(i+0.5)*step;
  const y = v=>162-v*1.4;
  const percent = v=>v==null?"—":Math.round(v)+"%";
  const hint = d=>esc(d.date+" · 签到 "+percent(d.checkinRate)+" · 保活 "+percent(d.authRate));
  const keys = ["checkinRate","authRate"];
  function line(key) {
    const color = key==="authRate"?"var(--ok)":"var(--accent)";
    const path = series.map((d,i)=>{
      if (d[key]==null) return "";
      return (series[i-1]?.[key]==null?"M":"L")+x(i)+" "+y(d[key]);
    }).join(" ");
    return `<g stroke="${color}" opacity="${key===metric?1:0.23}" stroke-width="${key===metric?2.8:2}">
      <path d="${path}" fill="none"/>
      ${series.map((d,i)=>d[key]==null?"":`<circle cx="${x(i)}" cy="${y(d[key])}" r="${days>30?0.8:2.7}" fill="var(--card)"/>`).join("")}</g>`;
  }
  return `<div class="charts"><section><h3>签到与保活日历</h3>
    <svg viewBox="0 0 350 196" class="plot" aria-label="签到与保活日历">
      ${calendar.map((d,i)=>{
        const color = {ok:"#158364",partial:"#ad6208",failed:"#c44138",empty:"#8994a7"}[d.status];
        return `<g transform="translate(${i%columns*width},${Math.floor(i/columns)*height})" data-hint="${hint(d)}" data-date="${esc(d.date)}" tabindex="0" role="button" aria-label="${hint(d)}">
          <rect width="${width-4}" height="${Math.min(height-4,46)}" rx="5" fill="${color}"/>
          ${days>30?"":`<text x="${width/2-2}" y="${Math.min(height/2+2,27)}" fill="white" text-anchor="middle">${esc(d.date.slice(5))}</text>`}</g>`;
      }).join("")}</svg>
    <div class="legend"><span class="ok">● 全过</span><span class="warn">● 部分异常</span><span class="red">● 失败</span>● 无记录</div></section>
    <section><h3>每日最终结果</h3>
      <svg viewBox="0 0 590 196" class="plot" aria-label="签到成功率与保活健康度">
        ${[0,25,50,75,100].map(v=>`<path d="M45 ${y(v)}H565" stroke="var(--line)"/><text y="${y(v)+4}">${v}%</text>`).join("")}
        ${line(keys.find(k=>k!==metric))}${line(metric)}
        ${series.map((d,i)=>`${i%Math.ceil(days/10)===0?`<text text-anchor="middle" x="${x(i)}" y="186">${esc(d.date.slice(5))}</text>`:""}
          <rect x="${x(i)-step/2}" width="${step}" height="190" fill="transparent" tabindex="0" data-hint="${hint(d)}"/>`).join("")}
      </svg><div class="segment">${keys.map((key,i)=>`<button data-action="${key}" class="${i?"ok":"blue"}" aria-pressed="${metric===key}">● ${i?"保活健康度":"签到成功率"}</button>`).join("")}</div>
    </section></div>`;
}

function details(log) {
  const rows = log.accounts || [];
  const json = value=>`<pre>${esc(JSON.stringify(value,null,2))}</pre>`;
  const labels = {claimed:"签到成功",already_signed:"已签到",skipped_done_today:"今日已完成，跳过提交",failed:"签到失败",unconfirmed:"待确认",auth_required:"需登录"};
  return `<div class="details">
    <div><b>账号保活</b>${rows.map(a=>`<p>${esc(a.label)} · ${esc(authLabel(a))} ${esc(a.auth?.message)}</p>`).join("")||"暂无账号"}</div>
    <div><b>本日签到 · ${esc(log.businessDate)}</b>${rows.flatMap(a=>(a.targets||[]).map(t=>`<p>${esc(a.label)} / ${esc(t.name)} · ${esc(labels[t.status] || t.status)} ${esc(t.message)}</p>${t.details?json(t.details):""}`)).join("")}</div>
    <div><b>业务详情</b>${json(log.details)}</div>
    <div><b>重试轨迹</b>${json(log.attempts)}</div></div>`;
}
function archive() {
  const {items,total,page:position,totalPages} = archivePage;
  return `<div class="heading"><h1>日志与统计</h1>
    <form class="actions" data-form="range"><label>近 <input name="days" type="number" value="${days}" required min="7" max="120"> 天</label><button>应用</button></form></div>
    ${charts()}<section class="archive">
    <div class="heading"><h2>日志归档</h2><span>${total} 条</span>
    <div class="actions">
      <select data-filter="plugin" aria-label="插件"><option value="">全部插件</option>${plugins.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</select>
      <select data-filter="status" aria-label="状态"><option value="">全部状态</option><option value="anomaly">异常</option><option value="ok">正常</option></select>
      <input type="date" aria-label="日期" data-filter="date">${button("reset","重置")}</div></div>
    ${items.map(l=>{
      const open = selected===String(l.id);
      return `<button class="log" data-log="${esc(l.id)}" data-action="expand" aria-expanded="${open}">
        <span>${esc(new Date(l.runAt).toLocaleString("zh-CN",{hour12:false}))}</span><b>${esc(l.pluginName || l.pluginId)}</b>
        <span>${esc(({manual:"手动签到",auto:"自动签到",scheduled:"定时签到",startup:"开机签到"})[l.trigger] || l.trigger)}</span>
        <span class="${l.isAnomaly?"red":"ok"}">${l.isAnomaly?"异常":"正常"}</span>${icon(open?"up":"down")}</button>
        ${open?details(l):""}`;
    }).join("") || "<p>没有匹配的记录</p>"}
    <footer><select data-filter="pageSize" aria-label="单页条数">${[20,50,100].map(n=>`<option value="${n}">${n} 条/页</option>`).join("")}</select>
      ${button("prev","上一页",null,"",position<=1)} 第 ${position} / ${Math.max(1,totalPages)} 页 ${button("next","下一页",null,"",position>=totalPages)}</footer></section>`;
}

function system() {
  const timing = [
    ["bootDelayMinutes","开机延迟","分钟",0,1440,"开机后开始签到的时间，用于等待网络就绪",2],
    ["requestTimeoutSeconds","请求超时","秒",1,600,"单次请求等待服务器返回数据的时间，以防网速过慢",90],
    ["globalRateLimitSeconds","本地请求频控窗口","秒",1,300,"本地程序调用路由获取数据的许可时间间隔",5],
    ["dataCooldownSeconds","数据刷新冷却窗口","秒",5,3600,"本地程序调用路由获取数据时，在这一冷却时间内直接读缓存，不重复发请求",300]
  ];
  return `<h1>系统设置</h1><section class="settings"><h3>本机服务</h3>
    <small>仅监听 127.0.0.1，端口可选范围 1024–65535。管理界面更换端口后会自动跳转。</small>
    ${["admin","data"].map((target,i)=>`<form data-form="port" data-target="${target}" class="row">
      <label>${i?"对外数据端口":"管理界面端口"}：<input type="number" name="port" required min="1024" max="65535" value="${settings[target+"Port"]}"></label>
      <button>保存</button>${button("default","恢复默认")}<small>默认 ${37211+i}</small></form>`).join("")}
    <div class="row folder" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--line)"><div><b>开机自动启动</b>
      <small>登录 Windows 后在系统托盘静默启动后台服务（写入当前用户启动项，无需管理员权限）。</small></div>
      ${toggle("autoStart",Boolean(settings.autoStart),"开机自动启动")}</div>
    </section><form data-form="settings"><section class="settings"><h3>调度与请求</h3>
      <small>以下设置对所有插件生效。</small>
      ${timing.map(([key,label,unit,min,max,help,fallback])=>`<label>${label}<input type="number" required min="${min}" max="${max}" name="${key}" value="${settings[key] ?? fallback}">${unit}</label><small>${help}</small>`).join("")}
      <footer><button class="primary">保存设置</button></footer></section></form>
    <section class="settings"><h3>目录分层</h3>
      ${["deploy","data"].map((target,i)=>`<div class="row folder"><div><b>${i?"运行数据与凭据目录":"常驻部署目录"}</b>
      <code>${esc(settings[target+"Dir"])}</code>
      <small>${i?"运行配置、SQLite 日志和 DPAPI 加密凭据与源码分开存放，建议使用全英文路径。":"存放托盘程序、后台服务、控制台和已安装插件。"}</small></div>
      ${button(target,"在资源管理器打开","right")}</div>`).join("")}</section>`;
}

function importBox() {
  popup("导入插件 (.zip)",`<label class="drop">${icon("plus")}点击选择文件或拖入 .zip
    <input id="zip" type="file" accept=".zip"></label>
    <small>${api.offline?"离线模拟使用文件名作为插件 ID，重复选择可演示覆盖。":"包内需包含 plugin.json 和入口文件，最大 20 MB。"}</small>
    <footer>${api.offline?button("sample","使用示例包模拟导入"):""}${button("close","取消")}</footer>`);
}
async function upload(file, overwrite=false) {
  if (!file || !/\.zip$/i.test(file.name)) return flash("请选择 .zip 文件");
  if (!api.offline && file.size>20*1024*1024) return flash("插件包超过 20 MB");
  pendingZip = file;
  popup("导入插件",`<p>${esc(file.name)}</p><p id="progress" role="status">读取 ZIP…</p>`);
  let result;
  try {
    await file.slice(0,4).arrayBuffer();
    await new Promise(resolve=>setTimeout(resolve,250));
    $("#progress").textContent = "已读取 ZIP · 正在校验 plugin.json 与图标…";
    result = await request("/plugins/import"+(overwrite?"?overwrite=1":""),"POST",file);
  } catch (error) {
    if (error.status===409 && !overwrite && error.info?.pluginId) {
      const {pluginId,existingVersion,incomingVersion} = error.info;
      return popup("发现同 ID 插件",`<p>${esc(pluginId)} · ${esc(existingVersion)} → ${esc(incomingVersion)}</p>
        <p>覆盖升级（保留已有账号与配置）</p><small>升级后插件停用，确认说明后可手动启用。</small><footer>${button("close","取消")}${button("overwrite","确认覆盖升级",null,"primary")}</footer>`);
    }
    importBox();
    throw error;
  }
  modal.close();
  imported = result.plugin.id;
  try {
    if (result.plugin.enabled) await request(base(result.plugin),"PATCH",{enabled:false});
  } finally {
    await refresh();
  }
  const card = [...document.querySelectorAll(".plugin")].find(node=>node.dataset.id===imported);
  card?.scrollIntoView({block:"center"});
  flash("已导入，确认说明后可手动启用");
}
function notify(entry,bad,title,body) {
  $("aside").innerHTML = `<div class="notice ${bad?"danger":""}">${small("dismiss","关闭通知","close")}
    <button data-action="detail" data-log="${esc(entry?.id)}">
      <small>Agent Checkin Hub · ${entry?esc(entry.pluginName):"通知预览"}</small>
      <h3 class="${bad?"red":"ok"}">${icon(bad?"bell":"check")}${esc(title)}</h3>
      ${esc(body)}<small>${entry?"查看日志详情":"查看日志归档"} →</small>
    </button></div>`;
}
function logs(query) {
  return request("/logs?"+new URLSearchParams(query));
}
async function showLog(id) {
  $("aside").replaceChildren();
  const query = {plugin:"",status:"",date:"",pageSize:filters.pageSize,page:1};
  let result = await logs(query);
  while (id && !result.items.some(l=>String(l.id)===id) && query.page<result.totalPages) {
    query.page++;
    result = await logs(query);
  }
  stats = await request("/stats?days="+days);
  archivePage = result;
  filters = query;
  selected = id;
  page = 1;
  render();
  $(".details")?.scrollIntoView({block:"center"});
  if (id && !$(".details")) flash("日志已不存在");
}
async function checkin(p) {
  const control = p ? document.querySelector(`[data-id="${CSS.escape(p.id)}"] [data-action=test]`) : $("[data-action=all]");
  control.textContent = "正在签到…";
  flash("正在检查登录态并签到…");
  let batch;
  try {
    batch = await request(p?base(p)+"/checkin":"/checkin/all","POST",{});
    await refresh();
  } finally {
    if (control.isConnected) render();
  }
  const matches = batch.results || [batch.result];
  const entry = matches.find(l=>l?.isAnomaly) || matches[0];
  if (!entry) return flash("签到请求已结束，请查看日志归档");
  notify(entry,entry.isAnomaly,entry.isAnomaly?"签到结束 · 存在异常":"签到结束 · 全部正常",
    "本日签到 "+summary.checkinSummary.done+" / "+summary.checkinSummary.total+" 个目标已完成");
}

function render() {
  $("nav").innerHTML = tabs.map((t,i)=>button("tab"+i,t,["grid","chart","settings"][i],page===i?"active":"")).join("");
  main.innerHTML = [overview,archive,system][page]();
  document.querySelectorAll("[data-filter]").forEach(el=>el.value=filters[el.dataset.filter]);
  $("#tip").hidden = true;
}
function applyTheme(value) {
  $("#theme").value = value;
  document.body.classList.toggle("dark",value==="dark" || (value==="system" && systemDark.matches));
  try { localStorage.setItem("theme",value); } catch {}
}
systemDark.addEventListener("change",()=>applyTheme($("#theme").value));

async function refresh() {
  [summary,plugins,settings] = await Promise.all([request("/overview"),request("/plugins"),request("/settings")]);
  for (const p of plugins) p.externalData ??= {enabled:true, routes:[]};
  current = plugins.find(p=>p.id===current?.id);
  applyTheme(settings.theme || "system");
  $(".dot").textContent = api.forceMock?"独立前端验收模式（纯模拟数据）":api.offline?"离线预览模式":"本机运行中";
  $(".dot").classList.toggle("offline",api.offline);
  $("#theme").disabled = false;
  if (drawer.open && current) accountsPanel();
  render();
}
async function historyPage(query) {
  const result = await logs(query);
  filters = query;
  archivePage = result;
  selected = null;
  render();
}
async function patch(p,body) {
  await request(base(p),"PATCH",body);
  await refresh();
  flash("设置已保存");
}
async function saveSettings(body,target) {
  const result = target ? await request("/settings/reset-port","POST",{target}) : await request("/settings","PATCH",body);
  const next = result.settings || result;
  if (!api.offline && next.adminPort && next.adminPort!==settings.adminPort) {
    const origin = "http://127.0.0.1:"+next.adminPort;
    const url = new URL(result.redirectUrl || origin);
    if (url.origin !== origin) throw new Error("端口已更新，请从托盘重新打开");
    flash("端口已保存，正在跳转…");
    setTimeout(()=>location.replace(url),200);
    return;
  }
  settings = next;
  if (body?.theme) applyTheme(body.theme);
  const autoToggle = document.querySelector('[data-action="autoStart"]');
  if (autoToggle) autoToggle.setAttribute("aria-checked", String(Boolean(settings.autoStart)));
  const portTarget = target || (body?.adminPort ? "admin" : body?.dataPort ? "data" : null);
  if (portTarget) {
    const input = document.querySelector(`[data-target="${portTarget}"] [name=port]`);
    input.value = settings[portTarget+"Port"];
  }
  flash(api.offline?"已保存至本次预览":"设置已保存");
}

async function click(el) {
  const action = el.dataset.action;
  const p = plugins.find(item=>item.id===el.closest("[data-id]")?.dataset.id);
  const a = current?.accounts.find(item=>accountId(item)===el.closest("[data-account]")?.dataset.account);
  if (el.dataset.date) {
    await historyPage({...filters,date:el.dataset.date,page:1});
    return $(".archive").scrollIntoView();
  }
  if (action.startsWith("tab")) {
    const next = Number(action.at(-1));
    if (next===1) [stats,archivePage] = await Promise.all([request("/stats?days="+days),logs(filters)]);
    page = next;
    return refresh();
  }
  switch(action) {
    case "close": return el.closest("dialog").close();
    case "preview": return popup("预览左下角弹窗",`<p>选择 Windows 汇总通知样式</p><footer>${button("good","全部正常","check","ok")}${button("bad","存在异常","bell","red")}</footer>`);
    case "good":
    case "bad": {
      const bad = action==="bad";
      $("aside").replaceChildren();
      if (!api.offline) {
        const {native} = await request("/system/preview-toast","POST",{level:bad?"error":"ok"});
        if (native===true) {
          modal.close();
          return flash("已在桌面左下角展示");
        }
        if (native!==false) throw new Error("未收到通知预览结果");
      }
      const result = await logs({status:bad?"anomaly":"ok",page:1,pageSize:20});
      modal.close();
      return notify(result.items[0],bad,bad?"存在异常":"全部正常",bad?"请查看保活与签到异常详情":"账号保活与签到均正常");
    }
    case "dismiss": return $("aside").replaceChildren();
    case "detail": return showLog(el.dataset.log);
    case "expand": selected = selected===el.dataset.log?null:el.dataset.log; break;
    case "reset": return historyPage({...filters,plugin:"",status:"",date:"",page:1});
    case "prev":
    case "next":
      await historyPage({...filters,page:filters.page+(action==="prev"?-1:1)});
      return $(".archive").scrollIntoView();
    case "authRate":
    case "checkinRate": metric = action; break;
    case "all": return checkin();
    case "test": return checkin(p);
    case "file":
    case "folder": {
      const picker = el.closest(".path-picker");
      const field = current.authUi.fields[picker.dataset.index];
      const input = picker.querySelector("input");
      const result = await api.pickPath({mode:action, accept:field.accept, title:field.label, initialPath:input.value});
      if (result.cancelled || !result.path) return;
      input.value = result.path;
      if (api.offline) flash("已填入模拟路径，未访问本机文件");
      return;
    }
    case "copyRoute": {
      const code = el.closest(".endpoint").querySelector("code");
      try {
        await navigator.clipboard.writeText(code.textContent);
      } catch {
        window.getSelection().selectAllChildren(code);
        if (!document.execCommand("copy")) return flash("已选中地址，请按 Ctrl+C 复制");
      }
      return flash("接口地址已复制");
    }
    case "gateway": return patch(p,{externalData:{enabled:!p.externalData.enabled}});
    case "enabled":
      await patch(p,{enabled:!p.enabled});
      if (imported===p.id) imported = null;
      return;
    case "up":
    case "down": {
      const list = a?current.accounts:plugins;
      const ids = list.map(item=>a?accountId(item):item.id);
      const i = list.indexOf(a||p);
      const j = i+(action==="up"?-1:1);
      [ids[i],ids[j]] = [ids[j],ids[i]];
      if (a) await request(base(current)+"/accounts/order","PUT",{accountIds:ids});
      else await request("/plugins/order","PUT",{ids});
      return refresh();
    }
    case "accounts": {
      const list = await request(base(p)+"/accounts");
      p.accounts = list.accounts || list;
      current = p;
      return accountsPanel();
    }
    case "autoTime":
    case "resetTime": current = p; return editTime(action);
    case "add":
    case "paths":
    case "login": return login(action,a);
    case "verify": {
      const result = await request(base(current)+"/accounts/verify","POST",a?{accountId:accountId(a)}:{});
      await refresh();
      return flash(result.authOk?"验活通过":"登录态异常，请重新登录");
    }
    case "delete":
      editing = a;
      return popup("删除账号",`<p>确定移除「${esc(a.label)}」及托管凭据？</p><footer>${button("close","取消")}${button("remove","确认删除",null,"red")}</footer>`);
    case "remove":
      await request(base(current)+"/accounts/"+encodeURIComponent(accountId(editing)),"DELETE");
      modal.close();
      return refresh();
    case "readme": {
      const result = await request(base(p)+"/readme");
      return popup(esc(p.name)+" · 插件说明",`<pre>${esc(result.markdown)}</pre>`);
    }
    case "uninstall":
      current = p;
      return popup("卸载插件",`<p>确定卸载「${esc(p.name)}」？</p><label class="check-row"><input id="purgeData" type="checkbox" checked><span>删除账号与配置</span></label><footer>${button("close","取消")}${button("confirmUninstall","确认卸载",null,"red")}</footer>`);
    case "confirmUninstall": {
      const purge = $("#purgeData")?.checked ? "?purgeData=1" : "";
      await request(base(current)+purge,"DELETE");
      modal.close();
      return refresh();
    }
    case "example":
      $('#modal input[type=password]').value = "demo-example";
      return flash("已填入模拟登录信息");
    case "authorize":
      $("#oauth").innerHTML = "<p>模拟授权页 · 请求获取示例账号的签到授权</p>"+button("allow","允许授权");
      return;
    case "allow":
      $("#oauth").textContent = "已授权 · 正在轮询结果…";
      await new Promise(resolve=>setTimeout(resolve,500));
      $("#oauth").textContent = "授权成功";
      $("#modal .primary").disabled = false;
      return;
    case "autoStart":
      return saveSettings({autoStart:!settings.autoStart});
    case "default": return saveSettings(null,el.closest("form").dataset.target);
    case "deploy":
    case "data":
      if (api.offline) return flash("离线预览模式 · 连接本机服务后可打开目录");
      await request("/system/open-dir","POST",{target:action});
      return flash("已请求打开目录");
    case "import": return importBox();
    case "sample": return upload(new File([],"demo-checkin.zip"));
    case "overwrite": return upload(pendingZip,true);
  }
  render();
}

async function submit(form) {
  const fields = Object.fromEntries(new FormData(form));
  switch(form.dataset.form) {
    case "range":
      stats = await request("/stats?days="+Number(fields.days));
      days = Number(fields.days);
      return render();
    case "settings":
      return saveSettings(Object.fromEntries(Object.entries(fields).map(([key,v])=>[key,Number(v)])));
    case "port": return saveSettings({[form.dataset.target+"Port"]:Number(fields.port)});
    case "code": {
      const id = form.closest("[data-account]").dataset.account;
      const result = await request(base(current)+"/accounts/"+encodeURIComponent(id),"PATCH",{code:fields.code});
      current.accounts = result.accounts;
      form.parentElement.innerHTML = accountRoutes(current,result.account);
      return flash("短 ID 和专属子路由已更新");
    }
    case "time":
      await request(base(current),"PATCH",{schedule:{[form.dataset.key]:fields.hour+":"+fields.minute}});
      break;
    case "paths":
      await request(base(current),"PATCH",{pluginConfig:{...current.pluginConfig,...fields}});
      break;
    case "login":
      if (editing) fields.accountId = accountId(editing);
      await request(base(current)+"/accounts/configure","POST",fields);
      break;
  }
  modal.close();
  await refresh();
  flash("已保存");
}

async function perform(task) {
  if (busy) return;
  busy = true;
  document.body.setAttribute("aria-busy","true");
  try {
    await task();
  } catch (error) {
    if (error.offline && !api.offline) {
      modal.close();
      drawer.close();
      $("aside").replaceChildren();
      api.preview($("#theme").value);
      page = 0;
      await refresh();
    }
    $("#theme").value = settings?.theme || "system";
    if (!settings) main.textContent = "连接失败，请从托盘重新打开控制台。";
    flash(error.message);
  } finally {
    busy = false;
    document.body.removeAttribute("aria-busy");
  }
}
document.addEventListener("click",event=>{
  const el = event.target.closest("[data-action],[data-date]");
  if (el) perform(()=>click(el));
});
document.addEventListener("submit",event=>{
  event.preventDefault();
  perform(()=>submit(event.target));
});
drawer.addEventListener("input",event=>{
  const input = event.target;
  if (input.form?.dataset.form!=="code") return;
  const valid = /^[a-z0-9]{1,32}$/.test(input.value);
  input.setAttribute("aria-invalid",String(!valid));
  input.form.querySelector("small").textContent = valid ? "" : "请输入 1–32 位小写英文字母或数字";
  input.form.querySelector("button").disabled = !valid || input.value===input.defaultValue;
});
document.addEventListener("change",event=>{
  const el = event.target;
  const {filter} = el.dataset;
  if (el.id==="theme") return perform(()=>saveSettings({theme:el.value}));
  if (el.id==="zip") return perform(()=>upload(el.files[0]));
  if (filter) perform(()=>historyPage({...filters,[filter]:filter==="pageSize"?Number(el.value):el.value,page:1}));
});
for (const event of ["dragover","dragleave","drop"]) {
  document.addEventListener(event,e=>{
    e.preventDefault();
    const drop = $(".drop");
    if (!drop) return;
    drop.classList.toggle("drag",event==="dragover");
    if (event==="drop") perform(()=>upload(e.dataTransfer.files[0]));
  });
}
for (const dialog of [modal,drawer]) {
  dialog.addEventListener("cancel",e=>{ if (busy) e.preventDefault(); });
  dialog.addEventListener("close",()=>{
    if (dialog.open) return;
    if (dialog.contains(flashNode)) document.body.append(flashNode);
    dialog.replaceChildren();
    if (dialog===modal) pendingZip = null;
  });
}
function tooltip(event) {
  const node = event.target.closest("[data-hint]");
  const tip = $("#tip");
  tip.hidden = !node;
  if (!node) return;
  const rect = node.getBoundingClientRect();
  tip.textContent = node.dataset.hint;
  tip.style.left = Math.max(6,Math.min(innerWidth-tip.offsetWidth-8,rect.left))+"px";
  tip.style.top = Math.max(6,rect.top-40)+"px";
}
document.addEventListener("pointermove",tooltip);
document.addEventListener("focusin",tooltip);
document.addEventListener("keydown",e=>{
  if (e.target.dataset.date && ["Enter"," "].includes(e.key)) {
    e.preventDefault();
    e.target.dispatchEvent(new MouseEvent("click",{bubbles:true}));
  }
});

async function start() {
  let value = "system";
  try { value = localStorage.getItem("theme") || value; } catch {}
  if (!["system","dark","light"].includes(value)) value = "system";
  applyTheme(value);
  await api.connect(value);
  await refresh();
  await followHash();
}
async function followHash() {
  const id = location.hash.match(/^#logs\/(\d+)$/)?.[1];
  if (id) await showLog(id);
}
window.addEventListener("hashchange",()=>perform(followHash));
perform(start);

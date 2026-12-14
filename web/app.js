const $ = selector => document.querySelector(selector);
const main = $("main");
const drawer = $("#drawer");
const modal = $("#modal");
const tabs = ["总览与插件", "日志与统计", "系统设置"];
let page = 0, current, editing, running, selected, flashTimer, poll;
let filters = { plugin: "", status: "", date: "" };
const previewGood = logs.find(l => !l.bad);
const previewBad = logs.find(l => l.bad);
const paths = {
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  chart: "M4 3v18h17M9 16v-5m5 5V5m5 11V9",
  settings: "M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",
  moon: "M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
  bell: "M5 10a7 7 0 0 1 14 0v5l2 3H3l2-3zM10 21h4",
  play: "M6 4l14 8-14 8z", up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6", close: "M6 6l12 12M6 18 18 6",
  shield: "M12 2 3 6v5q0 7 9 11 9-4 9-11V6zM8 12l3 3 5-6",
  calendar: "M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M8 15l3 3 5-5",
  server: "M3 4h18v6H3zM3 14h18v6H3zM7 7h1m-1 10h1",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  user: "M15 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M3 21a8 7 0 0 1 16 0M18 5q6 3 0 6m1 4q3 1 3 5",
  spin: "M21 12a9 9 0 1 1-9-9", plus: "M12 5v14M5 12h14", check:"M4 12l5 5L20 6"
};
function icon(name) {
  return `<svg class="icon icon-${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}
function logo(id) {
  const marks = {
    sk: '<path d="M5 24 18 4l13 20-13 8z" fill="#def85d"/><path d="m9 23 9-14 3 5-6 9h6l3-5 3 5-9 5z" fill="#1a2121"/>',
    wb: '<path d="M5 10l7 16 6-12 6 12 7-16" fill="none" stroke="white" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="18" cy="8" r="3" fill="#83edff"/>',
    bili: '<path d="m12 6 5 5m7-5-5 5M8 11h20q3 0 3 3v12q0 3-3 3H8q-3 0-3-3V14q0-3 3-3M13 18v4m10-4v4" fill="none" stroke="white" stroke-width="3" stroke-linecap="round"/>'
  };
  return `<svg class="logo ${id}" viewBox="0 0 36 36" aria-hidden="true">${marks[id]}</svg>`;
}
function button(action, label, glyph, css = "", disabled = false) {
  return `<button type="button" data-action="${action}" class="${css}" ${disabled ? "disabled" : ""}>${glyph ? icon(glyph) : ""}${label}</button>`;
}
function small(action, label, glyph, disabled = false) {
  return `<button type="button" data-action="${action}" title="${label}" aria-label="${label}" class="plain" ${disabled ? "disabled" : ""}>${icon(glyph)}</button>`;
}
function toggle(key, on, label) {
  return `<button class="switch" role="switch" aria-label="${label}" aria-checked="${on}" data-action="${key}" ${running ? "disabled" : ""}></button>`;
}
function arrows(index, list) {
  return `<div class="arrows">${small("up","上移","up",index === 0 || running)}${small("down","下移","down",index === list.length - 1 || running)}</div>`;
}
function flash(message) {
  const node = flashNode;
  (drawer.open ? drawer : document.body).append(node);
  node.textContent = message;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => node.textContent = "", 3000);
}
function businessDay(p) {
  return p.reset > "14:30" ? days.at(-2) : today;
}
function totals(list) {
  let accounts = 0, warning = 0, done = 0, targets = 0;
  for (const p of list) {
    const last = logs.find(l => l.plugin === p.id && l.day === businessDay(p));
    for (const a of p.accounts) {
      accounts++;
      if (a.warning) warning++;
      targets += p.targets.length;
      done += last?.accounts.find(item => item.id === a.id)?.items.filter(t => t.done).length || 0;
    }
  }
  return { accounts, warning, done, targets };
}
function ring(value, total, color) {
  const percent = total ? Math.round(value / total * 100) : 0;
  return `<svg class="ring ${color}" viewBox="0 0 80 80">
    <circle cx="40" cy="40" r="33" stroke="var(--line)"/>
    <circle cx="40" cy="40" r="33" pathLength="100" stroke="currentColor" transform="rotate(-90 40 40)" stroke-dasharray="${percent} 100"/>
    <text x="40" y="45" text-anchor="middle">${percent}%</text></svg>`;
}
function overview() {
  const active = plugins.filter(p => p.enabled);
  const { accounts, warning, done, targets } = totals(active);
  const routes = plugins.filter(p => p.gateway).length;
  return `<div class="heading"><h1>今日总览</h1><span class="date">2026 年 12 月 14 日 · 星期一</span>
    <div class="actions">${button("preview","预览左下角弹窗","bell")}${button("all",running ? "正在签到" : "立即全部签到",running ? "spin" : "play","primary",running || !active.length)}</div></div>
    <div class="metrics">
      <section><div><label>${icon("shield")}账号保活</label>
        <strong>${accounts-warning}<em> / ${accounts}</em></strong> 正常
        <small class="${warning ? "warn" : "ok"}">${warning ? warning+" 个账号即将到期" : accounts ? "全部账号正常" : "暂无启用账号"}</small></div>${ring(accounts-warning,accounts,"ok")}</section>
      <section><div><label>${icon("calendar")}业务日签到</label>
        <strong>${done}<em> / ${targets}</em></strong> 已完成
        <small>${targets ? targets-done ? (targets-done)+" 个目标待完成" : "全部目标已完成" : "暂无签到目标"}</small></div>${ring(done,targets,"blue")}</section>
      <section><div><label>${icon("server")}只读数据网关</label>
        <strong>${routes}</strong> 路已开启<small>127.0.0.1:37212</small></div>
        <svg class="spark" viewBox="0 0 112 62" aria-label="模拟网关流量">
          <path d="M1 49H111M1 28H111M1 7H111" stroke="var(--line)"/>
          <path d="${routes ? "M1 46l10-5 9 2 9-15 10 9 8-4 9-21 10 21 9-6 8 9 9-18 9 5 10-12" : "M1 49H111"}" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" fill="none"/></svg></section>
    </div>
    <div class="heading sub"><h2>插件管理</h2><span>已启用 ${active.length} / ${plugins.length}</span></div>
    ${plugins.map(pluginCard).join("")}`;
}
function pluginCard(p, i) {
  const {accounts, warning, done, targets} = totals([p]);
  const info = p.id === "sk" ? p.targets.join(" · ") : p.id === "wb" ? "本机账号 · cc-switch 备份" : "示例扩展站 · "+p.schema.label;
  const health = warning ? warning+" 即将到期" : accounts ? "正常" : "无账号";
  const title = !p.enabled ? "停用不参与签到与异常统计" : warning ? "凭据 2026-12-19 到期 · 剩 5 天" : "";
  return `<section class="plugin" data-id="${p.id}">
    <div class="top">
      ${arrows(i, plugins)}${logo(p.id)}
      <div class="identity"><h3>${p.name}</h3><small>${accounts} 账号 · ${info}</small></div>
      <div class="badges">
        <span class="badge ${p.enabled && accounts ? warning ? "warn" : "ok" : ""}">保活 ${p.enabled ? health : "停用"}</span>
        <span class="badge ${p.enabled && targets ? done === targets ? "ok" : "warn" : ""}">签到 ${p.enabled ? done+" / "+targets : "停用"}</span>
      </div>
      <div class="actions">${button("accounts","账号管理","user","",running)}${button("test",running === p ? "签到中" : "测试签到",running === p ? "spin" : "play","",running || !p.enabled || !accounts)}</div>
      ${toggle("enabled",p.enabled,p.name+"启用")}
    </div>
    <div class="config">
      <label>${icon("clock")}自动签到<input type="time" data-key="schedule" value="${p.schedule}" ${running?"disabled":""}></label>
      <label>日切<input type="time" data-key="reset" value="${p.reset}" ${running?"disabled":""}></label>
      <div class="row gateway">${toggle("gateway",p.gateway,p.name+"只读网关")}${button("route","只读网关",p.open?"up":"down","plain")}</div>
      <span class="hint ${p.enabled ? "warn" : ""}">${title}</span>
    </div>
    ${p.open ? `<div class="route"><code>GET ${p.route}</code><span>缓存 60s · 频控 5s</span>
      ${p.id === "sk" ? `<label>副屏展示角色绑定<select data-key="role"><option value="">未绑定</option>${p.accounts.flatMap(a=>a.roles).map(r=>`<option ${p.role===r?"selected":""}>${r}</option>`).join("")}</select></label>` : ""}</div>` : ""}
  </section>`;
}

function panelTitle(title) {
  return `<div class="heading"><h2>${title}</h2>${small("close","关闭","close")}</div>`;
}
function popup(title, body) {
  modal.innerHTML = panelTitle(title) + body;
  modal.showModal();
}
function accountsPanel() {
  const p = current;
  drawer.innerHTML = panelTitle(p.name+" · 账号管理") +
    `<div class="row tools">${p.schema.label}${p.id === "wb" ? button("paths","配置路径","settings") : ""}
      ${button("add","添加登录","plus","primary")}</div>
    ${p.accounts.map((a,i)=>`<section data-account="${a.id}">
      <div class="row">${arrows(i,p.accounts)}
        <div><b>${a.name}</b><small>${a.source} · ${a.expires ? "到期 "+a.expires : p.targets.join(" / ")}</small></div>
        <span class="badge ${a.warning?"warn":"ok"}">${a.warning?"即将到期":"正常"}</span>
      </div>
      <div class="row tools">${button("verify",a.checked?"已验活 · 再次检查":"手动验活","shield")}${button("login","重新登录")}${button("delete","删除","","plain red")}</div>
    </section>`).join("") || "<p>暂无账号，请添加登录。</p>"}`;
  if (!drawer.open) drawer.showModal();
}
function login(action, account) {
  editing = account;
  const schema = current.schema;
  let content;
  if (schema.type === "paste") {
    content = `<ol><li>查看 <a href="https://www.skland.com/" target="_blank" rel="noopener">森空岛官网 ↗</a>（联网打开）。</li>
      <li>点击填入样例，或粘贴虚构的 JSON / SK_OAUTH_CRED_KEY 示例。</li>
      <li>核对脱敏预览后确认。请使用模拟数据。</li></ol>
      ${button("example","填入样例")}<label>${schema.fields[0].label}
      <textarea autocomplete="off" spellcheck="false" placeholder='{"code":0,"data":{"content":"demo-example"}}'></textarea></label>
      <p id="mask">等待输入</p>`;
  } else if (schema.type === "paths") {
    content = `<p>模拟自动检测 · 外部客户端只读。凭据仅内存解密、绝不落盘。</p>
      ${schema.fields.map(f=>`<label>${f.label}<div class="row">
        <input required id="${f.key}" type="text" autocomplete="off">
        <label class="browse">浏览<input type="file" accept="${f.accept}" data-path="${f.key}" hidden></label>
      </div></label>`).join("")}
      <small>浏览器仅提供文件名，浏览后显示模拟目录。可手动填写完整路径。</small>`;
  } else {
    content = `<p>标准 OAuth 授权 · 离线演示</p>
      ${button("authorize","在浏览器中打开授权页","right")}
      <div id="oauth">等待打开模拟授权页</div>`;
  }
  popup(action === "paths" ? "配置路径" : (account ? "重新登录" : "添加登录")+" · "+current.name,
    `<form id="login" data-mode="${action}">${content}<footer>${button("close","取消")}
      <button class="primary" id="confirm" ${schema.type !== "paths" ? "disabled" : ""}>${action==="paths"?"保存路径":"确认登录"}</button></footer></form>`);
  if (schema.type === "paths") schema.fields.forEach(f=>$("#"+f.key).value = f.value);
}
function maskSample(input) {
  const raw = input.value.trim();
  let value;
  try {
    const sample = JSON.parse(raw);
    if (sample?.code === 0) value = sample.data?.content;
    else value = sample?.SK_OAUTH_CRED_KEY;
  } catch {
    value = raw.match(/\bSK_OAUTH_CRED_KEY\s*[:=]\s*["']?([^;\s"']+)/)?.[1];
  }
  const valid = typeof value === "string" && value.trim().length >= 4;
  $("#confirm").disabled = !valid;
  $("#mask").textContent = valid ? "已识别 · "+value.trim()[0]+"••••••"+value.trim().slice(-1) :
    "请检查示例格式";
  if (valid) input.value = $("#mask").textContent.split(" · ")[1];
}
function saveLogin(form) {
  const p = current;
  if (p.schema.type === "paths") {
    const fields = p.schema.fields;
    const values = fields.map(f=>$("#"+f.key).value.trim());
    if (!/\.exe$/i.test(values[0]) || !/\.(db|json)$/i.test(values[1])) {
      $("form small").textContent = "请填写 .exe 程序和 .db 或 .json 配置文件路径";
      return;
    }
    fields.forEach((f,i)=>f.value = values[i]);
  }
  if (form.dataset.mode !== "paths") {
    const a = editing || { id: ++serial, name: "新账号 "+serial, source: p.schema.label };
    if (!editing) {
      if (p.id === "sk") a.roles = [a.name+" · 官服"];
      p.accounts.push(a);
    }
    if (p.id === "wb") a.expires = "2027-03-14";
    a.warning = false;
    a.checked = true;
  }
  modal.close();
  accountsPanel();
  render();
  flash(form.dataset.mode === "paths" ? "模拟路径已保存" : "模拟登录成功");
}
function notify(entry, title, body) {
  $("aside").innerHTML = `<div class="notice">${small("dismiss","关闭通知","close")}
    <button data-action="detail" data-log="${entry.id}">
      <small>Agent Checkin Hub · ${entry.time}</small>
      <h3 class="${entry.bad?"warn":"ok"}">${icon(entry.bad?"bell":"check")}${title}</h3>
      ${body}<small>查看日志详情 →</small>
    </button></div>`;
}
async function run(list) {
  const results = [];
  for (const p of list) {
    running = p;
    if (page === 0) render();
    flash(p.name+" · 正在检查登录态并签到…");
    await new Promise(resolve=>setTimeout(resolve,1050));
    const accounts = snapshot(p);
    const previous = logs.find(l=>l.day===businessDay(p) && l.plugin===p.id);
    for (const a of accounts) {
      const last = previous?.accounts.find(item=>item.id===a.id);
      a.items.forEach((item,i)=>item.cached = !!last?.items[i].done);
    }
    const attempts = !accounts.length ? ["缺少账号，任务跳过"] :
      accounts.every(a=>a.items.every(item=>item.cached)) ? ["命中当日日志，跳过重复提交"] : ["首次请求 · 200 OK"];
    const time = new Date(Date.UTC(2026,11,14,14,30,logs.filter(l=>l.type==="手动签到").length*2));
    results.push(record(p,today,time.toISOString().slice(11,19),"手动签到",accounts,attempts,businessDay(p)));
    flash(p.name+(accounts.length ? " · 签到完成" : " · 缺少账号"));
    if (page !== 2) render();
    await new Promise(resolve=>setTimeout(resolve,550));
  }
  running = null;
  if (page === 0) render();
  const issue = results.find(l=>l.bad);
  const {done,targets} = totals(list);
  notify(issue || results[0],issue?"签到结束 · 存在异常":"签到结束 · 全部正常",
    `${list.length} 个插件 · 已完成 ${done} / ${targets} 个目标${issue?" · 请检查 "+issue.name+" 账号":""}`);
}
function stats(day) {
  const seen = new Set();
  const accounts = [];
  for (const log of logs) {
    if (log.day !== day || seen.has(log.plugin)) continue;
    seen.add(log.plugin);
    accounts.push(...log.accounts);
  }
  const items = accounts.flatMap(a=>a.items);
  const score = items.length ? Math.round(items.filter(i=>i.done).length/items.length*100) : null;
  const health = accounts.length ? Math.round(accounts.filter(a=>a.health==="正常").length/accounts.length*100) : null;
  return { day, score, health, hint: day+(score===null?" · 未启用":` · 签到 ${score}% · 保活 ${health}%`) };
}
function charts() {
  const history = days.map(stats);
  const trend = history.slice(-14);
  const x = i => 45+i*40;
  const y = value => 162-value*1.4;
  const line = (key,color)=>`<g stroke="${color}" fill="var(--card)" stroke-width="2.5">
    <polyline fill="none" points="${trend.map((d,i)=>x(i)+","+y(d[key])).join(" ")}" />
    ${trend.map((d,i)=>`<circle cx="${x(i)}" cy="${y(d[key])}" r="3.5"/>`).join("")}</g>`;
  return `<div class="charts"><section><h3>签到与保活 · 近 30 天</h3>
    <svg viewBox="0 0 350 196" class="plot" aria-label="签到与保活日历">
      ${history.map(({day,score,health,hint},i)=>{
        const color = score===null?"#8895a8":score===0?"#c7493a":score+health===200?"#188467":"#b66a09";
        return `<g transform="translate(${i%7*50},${Math.floor(i/7)*39})" data-hint="${hint}" data-date="${day}" tabindex="0" role="button">
          <rect width="44" height="33" rx="6" fill="${color}"/><text x="22" y="21" fill="white" text-anchor="middle">${day.slice(8)==="01"?"12/1":day.slice(8)}</text></g>`;
      }).join("")}</svg>
      <div class="legend"><span class="ok">● 全过</span><span class="warn">● 部分异常</span><span class="red">● 失败</span>● 未启用</div></section>
    <section><h3>每日最终结果 · 近 14 天</h3>
      <svg viewBox="0 0 590 196" class="plot" aria-label="签到成功率与保活健康度">
        ${[0,25,50,75,100].map(v=>`<path d="M45 ${y(v)}H565" stroke="var(--line)"/><text y="${y(v)+4}">${v}%</text>`).join("")}
        ${line("score","var(--accent)")}${line("health","var(--ok)")}
        ${trend.map((d,i)=>`<text text-anchor="middle" x="${x(i)}" y="186">${d.day.slice(-2)}</text>
          <rect x="${x(i)-18}" width="36" height="190" fill="transparent" tabindex="0" data-hint="${d.hint}"/>`).join("")}
      </svg><div class="legend"><span class="blue">● 签到成功率</span><span class="ok">● 保活健康度</span></div>
    </section></div>`;
}

function details(log) {
  const rows = log.accounts;
  return `<div class="details">
    <div><b>账号保活</b>${rows.map(a=>`<p>${a.name} · ${a.health}</p>`).join("")||"暂无账号"}</div>
    <div><b>业务日签到 · ${log.day}</b>${rows.map(a=>a.items.map(t=>`<p>${a.name} / ${t.name} · ${t.cached?"本次跳过，当日日志已完成":t.done?"本次成功，已记入当日日志":"本次 403，当日无成功记录"}</p>`).join("")).join("")}</div>
    <div><b>业务详情</b>${rows.map(a=>a.items.map(t=>`<p>${a.name} / ${t.name} · ${t.done?t.reward:"未领取"}</p>`).join("")).join("")}</div>
    <div><b>重试轨迹</b>${log.attempts.map(t=>`<p>${t}</p>`).join("")}</div></div>`;
}
function archive() {
  const list = logs.filter(l=>(!filters.plugin || filters.plugin===l.plugin) &&
    (!filters.date || filters.date===l.date) && (!filters.status || (filters.status==="bad")===l.bad));
  return `<h1>日志与统计</h1>${charts()}<section class="archive">
    <div class="heading"><h2>日志归档</h2><span>${list.length} 条</span>
    <div class="actions">
      <select data-filter="plugin" aria-label="插件"><option value="">全部插件</option>${plugins.map(p=>`<option value="${p.id}">${p.name}</option>`).join("")}</select>
      <select data-filter="status" aria-label="状态"><option value="">全部状态</option><option value="bad">异常</option><option value="good">正常</option></select>
      <input type="date" aria-label="日期" data-filter="date">${button("reset","重置")}</div></div>
    ${list.map(l=>`<button class="log" data-log="${l.id}" data-action="expand" aria-expanded="${selected===l.id}">
        <span>${l.date} ${l.time}</span><b>${l.name}</b><span>${l.type}</span>
        <span class="${l.bad?"red":"ok"}">${l.bad?"异常":"正常"}</span>${icon(selected===l.id?"up":"down")}</button>
        ${selected===l.id?details(l):""}`).join("") || "<p>没有匹配的记录</p>"}</section>`;
}
function system() {
  return `<h1>系统设置</h1><section class="settings"><h3>本机服务</h3>
    <p>管理端口 <code>127.0.0.1:37211</code></p>
    <p>只读数据网关 <code>127.0.0.1:37212</code></p>
    <small>迁移时可沿用旧端口 37210</small></section>
    <form id="settings"><section class="settings"><h3>调度与请求</h3>
      ${settings.map(s=>`<label>${s.label}<input type="number" required min="${s.min}" max="1440" name="${s.key}" value="${s.value}">${s.unit}</label>`).join("")}
      <footer><button class="primary">保存设置</button></footer></section></form>
    <section class="settings"><h3>目录分层 · 只读</h3>
      <p>部署目录 <code>D:\\Apps\\AgentCheckin\\</code> 程序与插件</p>
      <p>用户目录 <code>%LocalAppData%\\AgentCheckin\\</code> 配置与日志</p></section>`;
}
function render() {
  $("nav").innerHTML = tabs.map((t,i)=>button("tab"+i,t,["grid","chart","settings"][i],page===i?"active":"")).join("");
  main.innerHTML = [overview,archive,system][page]();
  document.querySelectorAll("[data-filter]").forEach(el=>el.value=filters[el.dataset.filter]);
  $("#tip").hidden = true;
}
function theme() {
  const dark = document.body.classList.contains("dark");
  $("#theme").innerHTML = icon(dark?"sun":"moon");
  $("#theme").title = dark?"切换浅色":"切换深色";
}
document.addEventListener("click", event=>{
  const el = event.target.closest("[data-action],[data-date]");
  if (!el) return;
  const action = el.dataset.action;
  const p = plugins.find(item=>item.id===el.closest("[data-id]")?.dataset.id);
  const account = current?.accounts.find(a=>a.id===Number(el.closest("[data-account]")?.dataset.account));
  if (el.dataset.date) {
    filters.date = el.dataset.date;
    render();
    $(".archive").scrollIntoView({block:"start"});
    return;
  }
  if (action.startsWith("tab")) {
    page = Number(action.at(-1));
    return render();
  }
  switch (action) {
    case "theme": document.body.classList.toggle("dark"); return theme();
    case "close": return el.closest("dialog").close();
    case "preview": return popup("预览左下角弹窗",`<p>选择 Windows 汇总通知样式</p><footer>${button("good","全部正常","check","ok")}${button("bad","存在异常","bell","warn")}</footer>`);
    case "good":
      modal.close();
      return notify(previewGood,"全部正常","2 个插件 · 保活正常 · 4 / 4 个目标已完成");
    case "bad":
      modal.close();
      return notify(previewBad,"存在异常","3 / 4 个目标已完成 · WorkBuddy 备份账号 403");
    case "dismiss": $("aside").replaceChildren(); return;
    case "detail":
      $("aside").replaceChildren();
      page = 1;
      filters = {plugin:"",date:"",status:""};
      selected = Number(el.dataset.log);
      render();
      return $(".details").scrollIntoView({block:"center"});
    case "expand": selected = selected===Number(el.dataset.log)?null:Number(el.dataset.log); break;
    case "reset": filters = {plugin:"",date:"",status:""}; selected = null; break;
    case "all": return run(plugins.filter(item=>item.enabled));
    case "test": return run([p]);
    case "route": p.open = !p.open; break;
    case "gateway":
    case "enabled": p[action] = !p[action]; break;
    case "up":
    case "down": {
      const list = account ? current.accounts : plugins;
      const i = list.indexOf(account||p);
      const j = i+(action==="up"?-1:1);
      [list[i],list[j]] = [list[j],list[i]];
      if (account) accountsPanel();
      break;
    }
    case "accounts": current = p; return accountsPanel();
    case "add":
    case "paths":
    case "login": return login(action,account);
    case "verify":
      account.checked = true;
      accountsPanel();
      return flash(account.name+" · 验活通过"+(account.warning?"，凭据即将到期":""));
    case "delete":
      editing = account;
      return popup("删除账号",`<p>确定移除「${account.name}」？历史日志将保留。</p><footer>${button("close","取消")}${button("remove","确认删除","","red")}</footer>`);
    case "remove":
      current.accounts = current.accounts.filter(a=>a!==editing);
      if (editing.roles?.includes(current.role)) current.role = "";
      modal.close();
      accountsPanel();
      break;
    case "example":
      $("textarea").value = JSON.stringify({code:0,data:{content:"demo-example-1234"}});
      return maskSample($("textarea"));
    case "authorize": {
      el.disabled = true;
      $("#oauth").innerHTML = "<h3>Bilibili · 模拟授权页</h3><p>请求获取示例用户的签到授权</p>"+button("allow","允许授权","","primary");
      return;
    }
    case "allow":
      $("#oauth").textContent = "已授权 · 正在轮询结果…";
      poll = setTimeout(()=>{
        $("#oauth").textContent = "授权成功 · 示例用户";
        $("#confirm").disabled = false;
      },1000);
      return;
  }
  render();
});
modal.addEventListener("close",()=>{ clearTimeout(poll); modal.replaceChildren(); });
drawer.addEventListener("close",()=>document.body.append(flashNode));
document.addEventListener("input",e=>{
  if (e.target.matches("textarea")) maskSample(e.target);
});
document.addEventListener("change",e=>{
  const el = e.target;
  const {path, key, filter} = el.dataset;
  if (path && el.files.length) $("#"+path).value = "D:\\Demo\\"+el.files[0].name;
  if (filter) {
    filters[filter] = el.value;
    selected = null;
    render();
  }
  if (key) {
    const p = plugins.find(item=>item.id===el.closest("[data-id]").dataset.id);
    if (el.value || key==="role") p[key] = el.value;
    else el.value = p[key];
    flash("设置已更新");
    if (key==="reset") render();
  }
});
document.addEventListener("submit",e=>{
  e.preventDefault();
  if (e.target.id === "login") return saveLogin(e.target);
  settings.forEach(s=>s.value = Number(e.target.elements[s.key].value));
  flash("已保存至本次预览");
});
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
const flashNode = $("#flash");
theme();
render();

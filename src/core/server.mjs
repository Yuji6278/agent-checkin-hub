import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { pickPath } from './picker.mjs'
import { getAutoStart, setAutoStart } from './autostart.mjs'
import { batch } from './scheduler.mjs'
import { check, object, safeFile } from './plugins.mjs'
import { clock, daily, defaults, logs, stats } from './db.mjs'
import { maxBytes } from './importer.mjs'

const host = '127.0.0.1'
const token = () => randomBytes(32).toString('base64url')
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' }

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

async function read(req, zip = false) {
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > (zip ? maxBytes : 1024 * 1024)) {
      req.resume()
      check(false, '请求过大', 413, 'TOO_LARGE')
    }
    chunks.push(chunk)
  }
  const data = Buffer.concat(chunks)
  if (zip) return data
  if (!size) return {}
  try {
    const value = JSON.parse(data)
    if (object(value)) return value
  } catch {}
  check(false, 'JSON 格式无效')
}

function file(res, dir, name, icon = false) {
  const type = mime[path.extname(name)]
  check(typeof type === 'string', '文件不存在', 404)
  let data
  try {
    data = fs.readFileSync(safeFile(dir, name))
  } catch {
    check(false, '文件不存在', 404)
  }
  if (icon || type === 'image/svg+xml') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
  res.writeHead(200, { 'Content-Type': type })
  res.end(data)
}

async function api(hub, req, res, route, query, update, trayIpc) {
  const method = req.method
  const key = method + ' ' + route
  switch (key) {
    case 'GET /health': return { version: '0.1.0', uptimeSeconds: Math.floor(process.uptime()),
      adminPort: hub.settings.adminPort, dataPort: hub.settings.dataPort, dataDir: hub.dataDir, deployDir: hub.deployDir }
    case 'GET /overview': return hub.overview()
    case 'GET /plugins': return hub.list()
    case 'GET /settings': return { ...hub.settings, ...getAutoStart(hub) }
    case 'PATCH /settings': return update(await read(req))
    case 'POST /settings/reset-port': {
      const { target } = await read(req)
      check(['admin', 'data'].includes(target))
      const field = target + 'Port'
      return update({ [field]: defaults[field] })
    }
    case 'GET /logs': return logs(hub.db, query)
    case 'GET /stats': return stats(hub.db, Number(query.days ?? 30), clock({ resetTime: '00:00' }).date)
    case 'PUT /plugins/order': return hub.order((await read(req)).ids)
    case 'POST /plugins/import':
      check(/^application\/(zip|octet-stream)(;|$)/i.test(req.headers['content-type'] ?? ''), '请上传 ZIP', 415)
      return hub.install(await read(req, true), query.overwrite === '1')
    case 'POST /checkin/all': return batch(hub, 'manual', undefined, { notifyToast: false })
    case 'POST /system/pick-path': return pickPath(hub, await read(req))
    case 'POST /system/preview-toast': {
      const { level } = await read(req)
      check(['ok', 'error'].includes(level))
      if (trayIpc) hub.emit({ type: 'toast', level, title: level === 'ok' ? '每日签到完成' : '每日签到有异常',
        lines: [level === 'ok' ? '通知预览 · 签到成功，保活正常' : '通知预览 · 账号登录已过期，请重新登录'],
        detailUrl: hub.adminUrl() + '#logs', durationSeconds: 12 })
      return { native: trayIpc }
    }
    case 'POST /system/open-dir': {
      const { target } = await read(req)
      check(['deploy', 'data'].includes(target))
      const dir = path.resolve(target === 'deploy' ? hub.deployDir : hub.dataDir)
      fs.mkdirSync(dir, { recursive: true })
      if (trayIpc) hub.emit({ type: 'open_dir', path: dir })
      else {
        const child = spawn('explorer.exe', [dir], { windowsHide: false, detached: true, stdio: 'ignore' })
        await once(child, 'spawn')
        child.unref()
      }
      return {}
    }
  }
  const match = /^\/plugins\/([a-z0-9_-]+)(\/.*)?$/.exec(route)
  check(match, '接口不存在', 404)
  const [, id, suffix = ''] = match
  const manifest = hub.plugins.get(id)
  check(manifest, '插件不存在', 404)
  const input = ['POST', 'PATCH', 'PUT'].includes(method) ? await read(req) : {}
  const p = hub.plugin(id)
  switch (method + suffix) {
    case 'GET': return p
    case 'PATCH': return hub.patch(id, input)
    case 'DELETE': return hub.remove(id, query.purgeData === '1')
    case 'GET/detect': {
      const { details = {} } = await hub.execute(p, 'health.check', {}, [])
      return { detectedPaths: details?.detectedPaths ?? {}, details: details ?? {} }
    }
    case 'GET/icon':
      check(manifest.icon, '图标不存在', 404)
      return file(res, manifest.dir, manifest.icon, true)
    case 'GET/readme': return { markdown: fs.readFileSync(safeFile(manifest.dir, 'README.md'), 'utf8') }
    case 'GET/accounts': return p.accounts
    case 'POST/accounts/configure': return hub.execute(p, 'auth.configure', input, [])
    case 'POST/accounts/verify': {
      const selected = input.accountId ? p.accounts.filter(a => a.id === input.accountId) : p.accounts
      check(!input.accountId || selected.length, '账号不存在', 404)
      return hub.execute(p, 'auth.verify', input, selected)
    }
    case 'PUT/accounts/order': return hub.order(input.accountIds, id)
    case 'POST/checkin': {
      const { batchId, results } = await batch(hub, 'manual', [p], { notifyToast: false })
      return { batchId, result: results[0] }
    }
  }
  const asset = /^\/assets\/([a-zA-Z0-9_.-]+\.(?:png|svg))$/.exec(suffix)
  if (method === 'GET' && asset) return file(res, manifest.dir, 'icons/' + asset[1], true)
  if (method === 'PATCH' && /^\/accounts\/[^/]+$/.test(suffix)) {
    return hub.patchAccount(id, decodeURIComponent(suffix.slice(10)), input)
  }
  if (method === 'DELETE' && /^\/accounts\/[^/]+$/.test(suffix)) {
    return hub.deleteAccount(id, decodeURIComponent(suffix.slice(10)))
  }
  check(false, '接口不存在', 404)
}

async function snapshot(hub, req, { pathname, search, searchParams }) {
  check(req.method === 'GET', '仅允许 GET', 405)
  const matches = []
  for (const p of hub.list()) {
    if (!p.enabled || !p.externalData.enabled) continue
    for (const route of p.externalData.routes) {
      if (pathname === route.path) matches.push({ p, route })
      else if (pathname.startsWith(route.path + '/')) {
        const code = pathname.slice(route.path.length + 1)
        const account = p.accounts.find(a => a.code === code)
        if (account) matches.push({ p, route, account })
      }
    }
  }
  check(matches.length === 1, '路由未启用或冲突', 404)
  const [{ p, route, account }] = matches
  const saved = p.externalData.binding
  const selected = account ?? (saved?.accountId ? p.accounts.find(a => a.id === saved.accountId) : p.accounts[0])
  check(!saved?.accountId || selected, '绑定账号不可用', 503)
  const binding = selected ? { ...(!saved?.accountId || saved.accountId === selected.id ? saved : {}), accountId: selected.id } : saved
  if (search) {
    const role = searchParams.get('role')
    check(binding && role && /^\?role=[a-zA-Z0-9_-]{1,128}$/.test(search), '角色参数无效')
    check(!Array.isArray(selected?.meta?.roles) || selected.meta.roles.some(r => r.roleId === role), '角色不存在', 404)
    binding.roleId = role
    binding.roleLabel = null
  }
  const key = pathname + search
  const windowMs = hub.settings.globalRateLimitSeconds * 1000
  const cooldown = hub.settings.dataCooldownSeconds * 1000
  const stale = (route.maxStaleSeconds ?? 900) * 1000
  const now = Date.now()
  const cache = hub.snapshots.get(key) ?? { requests: [], attempted: 0, fetched: 0 }
  if (!hub.snapshots.has(key) && hub.snapshots.size >= 512) {
    const oldest = hub.snapshots.keys().next().value
    check(!hub.snapshots.get(oldest).pending, '请求过于频繁', 429, 'RATE_LIMITED')
    hub.snapshots.delete(oldest)
  }
  hub.snapshots.set(key, cache)
  cache.requests = cache.requests.filter(t => now - t < windowMs)
  check(cache.requests.length < (route.rateLimitMaxRequests ?? 10), '请求过于频繁', 429, 'RATE_LIMITED')
  cache.requests.push(now)
  if (!cache.pending && now - cache.attempted >= cooldown) {
    cache.attempted = now
    if (!hub.plugins.get(p.id).externalData?.routes?.length) {
      const { authOk, checkinOk, lastRunAt } = p.todayStatus
      cache.data = { pluginId: p.id, businessDate: clock(p.schedule).businessDate, authOk, checkinOk, lastRunAt }
      if (selected) {
        const targets = daily(hub.db, p.id, cache.data.businessDate).filter(t => t.account_id === selected.id)
        cache.data.authOk = selected.auth.alive
        cache.data.checkinOk = targets.length ? targets.every(t => t.done) : null
      }
      cache.fetched = now
    } else {
      cache.pending = hub.execute(p, 'data.query', { routeId: route.id, binding }, selected ? [selected] : [])
        .then(({ details }) => {
          if (details?.routeId === route.id && object(details.data)) {
            cache.data = details.data
            cache.fetched = Date.now()
          }
        }).catch(() => {}).finally(() => { cache.pending = null })
    }
  }
  await cache.pending
  check(cache.data && Date.now() - cache.fetched <= stale && hub.snapshots.get(key) === cache,
    '快照暂不可用', 503, 'UNAVAILABLE')
  return cache.data
}

export async function serveAdmin(hub, { trayIpc = false } = {}) {
  const sessions = new Map()
  const boots = new Map()
  const servers = new Map()
  let changing = false
  function issue(map, value) {
    for (const [key, item] of map) if (item.expires < Date.now()) map.delete(key)
    if (map.size >= 256) map.delete(map.keys().next().value)
    const key = token()
    map.set(key, value)
    return key
  }
  hub.adminUrl = () => 'http://' + host + ':' + hub.settings.adminPort + '/?boot=' +
    issue(boots, { expires: Date.now() + 120000 })
  async function admin(req, res, url) {
    const origin = 'http://' + host + ':' + hub.settings.adminPort
    check(req.headers.host === origin.slice(7) && url.origin === origin, 'Host 无效', 403, 'BAD_HOST')
    check(!req.headers.origin || req.headers.origin === origin, 'Origin 无效', 403, 'BAD_ORIGIN')
    if (!url.pathname.startsWith('/api/v1/')) {
      check(req.method === 'GET' || req.method === 'HEAD', '方法无效', 405)
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader('X-Frame-Options', 'DENY')
      return file(res, path.join(hub.deployDir, 'web'), decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    }
    const route = url.pathname.slice(7)
    const sid = /(?:^|;\s*)hub_session=([^;]+)/.exec(req.headers.cookie)?.[1]
    const session = sessions.get(sid)
    const valid = session && session.expires > Date.now()
    if (route === '/session/bootstrap' && req.method === 'POST') {
      const { bootToken } = await read(req)
      const boot = boots.get(bootToken)
      check(bootToken ? boot?.expires > Date.now() : valid || !trayIpc && req.headers.origin === origin,
        '启动令牌无效', 403, 'BAD_TOKEN')
      boots.delete(bootToken)
      const csrfToken = valid ? session.csrfToken : token()
      const key = valid ? sid : issue(sessions, { csrfToken, expires: Date.now() + 86400000 })
      res.setHeader('Set-Cookie', 'hub_session=' + key + '; HttpOnly; SameSite=Strict; Path=/')
      return send(res, 200, { ok: true, data: { csrfToken } })
    }
    if (req.method !== 'GET' || route !== '/health') check(valid, '请建立管理会话', 403, 'SESSION_REQUIRED')
    if (req.method !== 'GET') check(req.headers['x-csrf-token'] === session.csrfToken, 'CSRF 无效', 403, 'BAD_CSRF')
    const data = await api(hub, req, res, route, Object.fromEntries(url.searchParams), update, trayIpc)
    if (!res.headersSent) send(res, 200, { ok: true, data })
  }

  async function listen(field, port) {
    const external = field === 'dataPort'
    const server = http.createServer(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      if (external) res.setHeader('Access-Control-Allow-Origin', '*')
      try {
        check(servers.get(field) === server, '端口切换中', 503)
        const url = new URL(req.url, 'http://' + host + ':' + hub.settings[field])
        if (external) send(res, 200, await snapshot(hub, req, url))
        else await admin(req, res, url)
      } catch (error) {
        if (res.headersSent) return res.destroy()
        const info = error.status ? { code: error.code, message: error.message } :
          { code: 'INTERNAL', message: '处理请求失败' }
        if (error.conflict) Object.assign(info, { conflict: true, existingVersion: error.existingVersion,
          incomingVersion: error.incomingVersion, pluginId: error.pluginId })
        send(res, error.status ?? 500, { ok: false, error: info, data: error.conflict ? info : undefined })
      }
    })
    try {
      server.listen(port, host)
      await once(server, 'listening')
      return server
    } catch {
      check(false, (external ? '对外数据' : '管理界面') + '端口 ' + port + ' 已被占用或不可用', 409, 'PORT_IN_USE')
    }
  }

  async function update(input, initial = false) {
    check(!changing, '端口切换中', 409, 'BUSY')
    const next = { ...hub.settings, ...input }
    const limits = { adminPort: [1, 65535], dataPort: [1, 65535], bootDelayMinutes: [0, 1440],
      dataCooldownSeconds: [5, 3600], globalRateLimitSeconds: [1, 300], requestTimeoutSeconds: [1, 600], batchTimeoutSeconds: [1, 3600] }
    for (const [key, value] of Object.entries(input)) {
      if (key === 'theme') check(['system', 'light', 'dark'].includes(value))
      else if (key === 'autoStart') check(typeof value === 'boolean')
      else check(Object.hasOwn(limits, key) && Number.isInteger(value) &&
        value >= limits[key][0] && value <= limits[key][1])
    }
    if (!initial && Object.hasOwn(input, 'autoStart')) setAutoStart(hub, input.autoStart)
    const pending = new Map()
    changing = true
    try {
      for (const field of ['adminPort', 'dataPort']) {
        if (!initial && next[field] === hub.settings[field]) continue
        const server = await listen(field, next[field])
        pending.set(field, server)
        next[field] = server.address().port
      }
      if (!initial) {
        const settings = Object.fromEntries(Object.keys(defaults).map(k => [k, next[k]]))
        hub.db.prepare("INSERT OR REPLACE INTO settings VALUES('global',?)").run(JSON.stringify(settings))
      }
      hub.settings = next
      for (const [field, server] of pending) {
        servers.get(field)?.close()
        servers.set(field, server)
      }
      const withAuto = { ...next, ...getAutoStart(hub) }
      return pending.has('adminPort') && !initial ? { settings: withAuto, redirectUrl: hub.adminUrl() } : withAuto
    } catch (error) {
      for (const server of pending.values()) server.close()
      throw error
    } finally {
      changing = false
    }
  }
  await update({}, true)
  return { async close() {
    hub.shutdown.abort()
    await Promise.all([...servers.values()].map(server => new Promise(resolve => server.close(resolve))))
  } }
}

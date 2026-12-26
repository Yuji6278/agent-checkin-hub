import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { crc32, deflateRawSync } from 'node:zlib'
import { openDb, clock, record, register, logs, saveAuth } from '../src/core/db.mjs'
import { Hub } from '../src/core/hub.mjs'
import { pickPath } from '../src/core/picker.mjs'
import { getAutoStart, setAutoStart } from '../src/core/autostart.mjs'
import { serveAdmin } from '../src/core/server.mjs'
import { installPlugin } from '../src/core/importer.mjs'
import { scheduler, batch } from '../src/core/scheduler.mjs'

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'checkin-test-'))
function fixture() {
  const root = temporary()
  fs.mkdirSync(path.join(root, 'plugins'))
  fs.cpSync(path.resolve('test/fixtures/example'), path.join(root, 'plugins/example'), { recursive: true })
  const data = path.join(root, 'data')
  const hub = new Hub({ deployDir: root, dataDir: data, vault: { async set() {}, async get() { return 'demo-ok' }, delete() {} } })
  return { root, data, hub, clean: () => { hub.db.close(); fs.rmSync(root, { recursive: true, force: true }) } }
}
function zip(files, deflate = false) {
  const local = [], central = []
  let offset = 0
  for (const [name, contents] of Object.entries(files)) {
    const n = Buffer.from(name), data = Buffer.from(contents), sum = crc32(data)
    const payload = deflate ? deflateRawSync(data) : data
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(20, 4); head.writeUInt32LE(sum, 14)
    head.writeUInt16LE(deflate ? 8 : 0, 8)
    head.writeUInt32LE(payload.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26)
    local.push(head, n, payload)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6)
    c.writeUInt32LE(sum, 16); c.writeUInt16LE(deflate ? 8 : 0, 10)
    c.writeUInt32LE(payload.length, 20); c.writeUInt32LE(data.length, 24)
    c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42)
    central.push(c, n)
    offset += head.length + n.length + payload.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, directory, end])
}

test('SQLite business date, confirmed target accumulation and logs', () => {
  const dir = temporary(), db = openDb(dir)
  try {
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal')
    assert.equal(clock({ timeZone: 'Asia/Shanghai', resetTime: '04:00' }, new Date('2026-12-14T18:00:00Z')).businessDate, '2026-12-14')
    const plugin = { id: 'example', name: 'Example', accounts: [{ id: 'a' }] }
    register(db, { id: 'example' })
    const response = { coverage: { complete: true, expectedAccounts: 1, reportedAccounts: 1 },
      accounts: [{ accountId: 'a', label: 'A', auth: { alive: true, expiresAt: null }, targets: [
        { targetId: 'daily', status: 'claimed' }, { targetId: 'bonus', status: 'failed' }
      ] }], details: {} }
    const first = record(db, plugin, 1, 'manual', '2026-12-14', response, [])
    assert.equal(first.checkinOk, false)
    response.accounts[0].targets[1].status = 'already_signed'
    const second = record(db, plugin, 2, 'manual', '2026-12-14', response, [])
    assert.equal(second.checkinOk, true)
    assert.equal(logs(db, { page: 1, pageSize: 20, status: 'ok' }).total, 1)
    response.accounts[0].targets.forEach(t => { t.status = 'skipped_done_today' })
    assert.equal(record(db, plugin, 3, 'boot', '2026-12-15', response, []).checkinOk, false)
    response.coverage.complete = false
    assert.equal(record(db, plugin, 4, 'boot', '2026-12-14', response, []).isAnomaly, true)
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }) }
})

test('CLI validate, offline matrix, directory install and list', t => {
  const root = temporary()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, ['src/cli/agent-checkin.mjs',
    'plugin', ...args, '--deploy-dir', root, '--data-dir', path.join(root, 'data')], { windowsHide: true }))
  assert.equal(cli('validate', 'test/fixtures/example').valid, true)
  const { passed } = cli('test', 'test/fixtures/example', '--offline')
  assert.deepEqual(passed.sort(), ['ok','403','expired','partial','timeout','crash','skipAlreadyDone','redaction'].sort())
  assert.equal(cli('install', 'test/fixtures/example').action, 'installed')
  assert.equal(cli('list')[0].enabled, false)
  assert.equal(cli('install', 'test/fixtures/example', '--overwrite').action, 'upgraded')
})

test('ZIP import, conflict, overwrite preserving settings and traversal rejection', async t => {
  const root = temporary()
  const hub = new Hub({ deployDir: root, dataDir: root, vault: { async set() {} } })
  t.after(() => {
    hub.db.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const files = Object.fromEntries(fs.readdirSync('test/fixtures/example').map(name =>
    ['example/' + name, fs.readFileSync(path.join('test/fixtures/example', name))]))
  const archive = zip(files)
  assert.equal(hub.install(archive).plugin.enabled, false)
  assert.throws(() => hub.install(archive), { code: 'PLUGIN_CONFLICT', status: 409 })
  const p = hub.patch('example', { enabled: true, schedule: { autoTime: '04:20' } })
  await hub.execute(p, 'auth.configure', { alias: 'A', token: 'demo-ok' }, [])
  const upgrade = hub.install(zip(files, true), true)
  assert.equal(upgrade.action, 'upgraded')
  assert.equal(upgrade.plugin.enabled, false)
  assert.equal(upgrade.plugin.schedule.autoTime, '04:20')
  assert.equal(upgrade.plugin.accounts.length, 1)
  for (const filename of ['../escape', 'C:/escape', '/escape', '..\\escape', 'x:file']) {
    assert.throws(() => installPlugin(root, zip({ [filename]: 'bad' })))
  }
  assert.equal(fs.existsSync(path.join(root, 'escape')), false)
})

test('management session, account, checkin, data cache, rate limit and port rollback', async t => {
  const { hub, clean } = fixture()
  t.after(clean)
  hub.settings.adminPort = hub.settings.dataPort = 0
  const service = await serveAdmin(hub, { trayIpc: true })
  t.after(() => service.close())
  const launch = new URL(hub.adminUrl())
  const origin = launch.origin
  const base = origin + '/api/v1'
  const card = 'http://127.0.0.1:' + hub.settings.dataPort + '/v1/example/card'
  const wrong = http.get(base + '/health', { headers: { Host: 'wrong' } })
  const [bad] = await once(wrong, 'response')
  bad.resume()
  assert.equal(bad.statusCode, 403)
  assert.equal((await fetch(base + '/plugins')).status, 403)
  const headers = { origin, 'Content-Type': 'application/json' }
  const call = (route, method = 'GET', data, extra) => fetch(base + route, {
    method, headers: { ...headers, ...extra }, body: JSON.stringify(data)
  })
  const boot = { bootToken: launch.searchParams.get('boot') }
  const response = await call('/session/bootstrap', 'POST', boot)
  const cookie = response.headers.get('set-cookie')
  assert.match(cookie, /HttpOnly; SameSite=Strict/)
  headers.Cookie = cookie.split(';')[0]
  assert.equal((await call('/session/bootstrap', 'POST', boot)).status, 403)
  const plugin = '/plugins/example'
  assert.equal((await call(plugin, 'PATCH', {})).status, 403)
  headers['X-CSRF-Token'] = (await response.json()).data.csrfToken
  assert.equal((await call(plugin, 'PATCH', {}, { origin: 'http://wrong' })).status, 403)
  const events = []
  hub.emit = event => events.push(event)
  assert.equal((await call('/system/pick-path', 'POST', { mode: 'invalid' })).status, 400)
  assert.equal((await call('/system/open-dir', 'POST', { target: 'data' })).status, 200)
  assert.deepEqual(events.pop(), { type: 'open_dir', path: path.resolve(hub.dataDir) })
  const preview = await call('/system/preview-toast', 'POST', { level: 'error' })
  assert.deepEqual((await preview.json()).data, { native: true })
  assert.equal(events[0].type, 'toast')
  assert.equal(events.pop().level, 'error')
  const enabled = await call(plugin, 'PATCH', { enabled: true })
  assert.equal(enabled.status, 200)
  assert.equal(enabled.headers.get('access-control-allow-origin'), null)
  const configured = await call(plugin + '/accounts/configure', 'POST', { token: 'demo-ok', alias: 'Test' })
  assert.equal(configured.status, 200)
  assert(!JSON.stringify(await configured.json()).includes('demo-ok'))
  const verify = await call(plugin + '/accounts/verify', 'POST', {})
  assert.equal((await verify.json()).data.authOk, true)
  const first = await call(plugin + '/checkin', 'POST')
  assert.equal((await first.json()).data.result.checkinOk, true)
  const second = await call('/checkin/all', 'POST')
  assert.equal((await second.json()).data.results[0].accounts[0].targets[0].status, 'skipped_done_today')
  assert.deepEqual(events.map(e => e.type), ['state', 'state'])
  assert.equal((await call('/stats?days=7')).status, 200)
  assert.equal((await call('/logs?pageSize=21')).status, 400)
  assert.equal((await enabled.json()).data.externalData.enabled, true)
  assert.equal((await call(plugin, 'PATCH', { externalData: { enabled: false } })).status, 200)
  assert.equal((await fetch(card)).status, 404)
  assert.equal((await call(plugin, 'PATCH', { externalData: { enabled: true } })).status, 200)
  const firstCard = await fetch(card)
  assert.equal(firstCard.headers.get('access-control-allow-origin'), '*')
  assert.equal(firstCard.headers.get('cache-control'), 'no-store')
  assert.equal((await firstCard.json()).user.name, 'Test')
  const cache = hub.snapshots.get('/v1/example/card')
  hub.vault.get = async () => { throw new Error('offline') }
  for (let i = 1; i < 10; i++) assert.equal((await fetch(card)).status, 200)
  assert.equal((await fetch(card)).status, 429)
  cache.requests = []
  cache.attempted = 0
  cache.fetched = 0
  assert.equal((await fetch(card)).status, 503)
  assert.equal((await call('/logs')).status, 200)
  assert.equal(logs(hub.db, {}).total, 2)
  const conflict = await call('/settings', 'PATCH', { adminPort: hub.settings.dataPort })
  assert.equal(conflict.status, 409)
  assert.equal((await conflict.json()).error.code, 'PORT_IN_USE')
  assert.equal((await call('/settings')).status, 200)
  const free = http.createServer().listen(0, '127.0.0.1')
  await once(free, 'listening')
  const adminPort = free.address().port
  await new Promise(resolve => free.close(resolve))
  const updated = await call('/settings', 'PATCH', { adminPort })
  const { redirectUrl } = (await updated.json()).data
  assert.equal(new URL(redirectUrl).port, String(adminPort))
  assert.equal((await fetch(new URL('/api/v1/health', redirectUrl))).status, 200)
})

test('delayed boot, same-day suppression and aggregate anomaly notifications', async t => {
  const { hub, clean } = fixture()
  t.after(clean)
  const events = []
  hub.emit = event => events.push(event)
  hub.adminUrl = () => 'http://127.0.0.1:37211/?boot=test'
  const plugin = hub.patch('example', { enabled: true, schedule: { autoTime: '00:00' } })
  await hub.execute(plugin, 'auth.configure', { alias: 'Test', token: 'demo-ok' }, [])
  const start = Date.now()
  const timer = scheduler(hub, start)
  try {
    assert.equal(events.length, 0)
    hub.settings.bootDelayMinutes = 0
    await timer.tick()
    assert.equal(events[0].type, 'state')
    assert.equal(events[1].level, 'ok')
    await timer.tick()
    assert.equal(events.length, 2)
    hub.vault.get = async () => 'demo-expired'
    const { results } = await batch(hub)
    assert.equal(results[0].authOk, false)
    assert.equal(results[0].checkinOk, true)
    assert.equal(events.at(-1).level, 'error')
    assert.ok(events.at(-1).detailUrl.endsWith('#logs/' + results[0].id))
  } finally {
    await timer.stop()
  }
})

test('tray IPC emits fresh URLs and exits on shutdown', { timeout: 10000 }, async t => {
  const root = temporary()
  const db = openDb(root)
  db.prepare("INSERT INTO settings VALUES('global',?)").run(JSON.stringify({ adminPort: 0, dataPort: 0 }))
  db.close()
  const child = spawn(process.execPath, ['src/core/main.mjs', '--tray-ipc', '--deploy-dir', root,
    '--data-dir', root], { windowsHide: true })
  const exit = once(child, 'close')
  t.after(async () => {
    child.kill()
    await exit
    fs.rmSync(root, { recursive: true, force: true })
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const ready = JSON.parse((await lines.next()).value)
  assert.equal(ready.type, 'ready')
  child.stdin.write('{"type":"open_ui"}\n')
  const opened = JSON.parse((await lines.next()).value)
  assert.equal(opened.type, 'open_url')
  assert.notEqual(opened.url, ready.adminUrl)
  child.stdin.write('{"type":"shutdown"}\n')
  assert.equal((await exit)[0], 0)
})

test('native picker filters, cancellation and timeout options', async () => {
  const hub = { trayExe: 'tray.exe', shutdown: new AbortController() }
  const selected = path.resolve('fixture.exe')
  const result = await pickPath(hub, { mode: 'file', accept: '.exe,.js', title: '选择', initialPath: selected },
    async (exe, args, options) => {
      assert.equal(exe, hub.trayExe)
      assert.equal(args[0], '--pick-file')
      assert.match(args[args.indexOf('--filter') + 1], /[|][*]\.exe;[*]\.js[|]/)
      assert.equal(args[args.indexOf('--initial') + 1], selected)
      assert.equal(args[args.indexOf('--title') + 1], '选择')
      assert.equal(options.timeout, 120000)
      return { stdout: selected + '\r\n' }
    })
  assert.deepEqual(result, { path: selected, cancelled: false })
  assert.deepEqual(await pickPath(hub, { mode: 'folder' }, async (_, args) => {
    assert.equal(args[0], '--pick-folder')
    return { stdout: '' }
  }), { path: null, cancelled: true })
})

test('default SQLite summary is gated, cached, rate limited and never runs a worker', async t => {
  const { hub, clean } = fixture()
  t.after(clean)
  const manifest = hub.plugins.get('example')
  delete manifest.externalData
  manifest.capabilities = manifest.capabilities.filter(c => c !== 'data.query')
  hub.settings.adminPort = hub.settings.dataPort = 0
  const service = await serveAdmin(hub)
  t.after(() => service.close())
  const route = '/v1/plugins/example/summary'
  const url = 'http://127.0.0.1:' + hub.settings.dataPort + route
  assert.equal((await fetch(url)).status, 404)
  const p = hub.patch('example', { enabled: true })
  assert.equal(p.externalData.routes[0].id, 'default-summary')
  assert.equal(p.externalData.routes[0].path, route)
  const run = t.mock.method(hub, 'execute', () => assert.fail('worker started'))
  const response = await fetch(url)
  assert.equal(response.headers.get('access-control-allow-origin'), '*')
  const data = await response.json()
  assert.deepEqual(data, { pluginId: 'example', businessDate: clock(p.schedule).businessDate,
    authOk: null, checkinOk: null, lastRunAt: null })
  const cache = hub.snapshots.get(route)
  const attempted = cache.attempted
  for (let i = 1; i < 10; i++) assert.deepEqual(await (await fetch(url)).json(), data)
  assert.equal(cache.attempted, attempted)
  assert.equal((await fetch(url)).status, 429)
  assert.equal(run.mock.callCount(), 0)
  hub.patch('example', { externalData: { enabled: false } })
  register(hub.db, manifest)
  assert.equal((await fetch(url)).status, 404)
})

test('autoStart registry helper reads/writes HKCU Run cleanly and standalone preview returns native=false', async t => {
  const root = temporary()
  const fakeExe = path.join(root, 'AgentCheckin.exe')
  fs.writeFileSync(fakeExe, '')
  const calls = []
  let regValue = null
  const mockRunner = (cmd, args) => {
    calls.push([cmd, ...args])
    if (args[0] === 'add') regValue = args[args.indexOf('/d') + 1]
    if (args[0] === 'delete') regValue = null
    if (args[0] === 'query') {
      if (!regValue) throw new Error('not found')
      return `    AgentCheckinHub    REG_SZ    ${regValue}\r\n`
    }
    return ''
  }
  const hub = new Hub({ deployDir: root, dataDir: path.join(root, 'data'), trayExe: fakeExe })
  t.after(() => { hub.db.close(); fs.rmSync(root, { recursive: true, force: true }) })
  assert.deepEqual(getAutoStart(hub, mockRunner), { autoStart: false, autoStartAvailable: true })
  assert.deepEqual(setAutoStart(hub, true, mockRunner), { autoStart: true, autoStartAvailable: true })
  assert.equal(regValue, `"${fakeExe}"`)
  assert.deepEqual(setAutoStart(hub, false, mockRunner), { autoStart: false, autoStartAvailable: true })

  hub.settings.adminPort = hub.settings.dataPort = 0
  const service = await serveAdmin(hub)
  t.after(() => service.close())
  const origin = new URL(hub.adminUrl()).origin
  const boot = await fetch(origin + '/api/v1/session/bootstrap', { method: 'POST', headers: { origin } })
  const preview = await fetch(origin + '/api/v1/system/preview-toast', { method: 'POST',
    headers: { origin, Cookie: boot.headers.get('set-cookie').split(';')[0],
      'X-CSRF-Token': (await boot.json()).data.csrfToken }, body: JSON.stringify({ level: 'ok' }) })
  assert.deepEqual((await preview.json()).data, { native: false })
})

test('legacy account code migration is stable and auth updates preserve absent metadata', () => {
  const root = temporary()
  let db = openDb(root)
  try {
    db.exec(`DROP INDEX account_codes; ALTER TABLE accounts DROP COLUMN route_code;
      INSERT INTO accounts(plugin_id,account_id,sort_order) VALUES('skland','a',1),('skland','b',0),('workbuddy','c',0)`)
    db.close()
    db = openDb(root)
    const codes = () => db.prepare('SELECT route_code FROM accounts ORDER BY account_id').all().map(a => a.route_code)
    assert.deepEqual(codes(), ['sk2', 'sk1', 'wb1'])
    const account = { accountId: 'a', label: 'A', auth: { alive: true } }
    const meta = { games: [{ gameKey: 'endfield' }] }
    saveAuth(db, 'skland', { ...account, meta })
    saveAuth(db, 'skland', account)
    assert.deepEqual(JSON.parse(db.prepare("SELECT meta_json FROM accounts WHERE account_id='a'").get().meta_json), meta)
    db.close()
    db = openDb(root)
    assert.deepEqual(codes(), ['sk2', 'sk1', 'wb1'])
  } finally {
    db.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('disabled discovery, icon whitelist, account routes and global timing over HTTP', async t => {
  const { hub, root, clean } = fixture()
  t.after(clean)
  const icons = path.join(root, 'plugins/example/icons')
  fs.mkdirSync(icons)
  fs.copyFileSync('plugins/skland/icons/endfield.png', path.join(icons, 'game.png'))
  fs.copyFileSync('test/fixtures/example/icon.svg', path.join(icons, 'game.svg'))
  fs.writeFileSync(path.join(icons, 'bad.js'), 'not an image')
  hub.settings.adminPort = hub.settings.dataPort = 0
  const service = await serveAdmin(hub)
  t.after(() => service.close())
  const origin = new URL(hub.adminUrl()).origin
  const headers = { origin }
  const call = (route, method = 'GET', data) => fetch(origin + '/api/v1' + route, { headers, method, body: JSON.stringify(data) })
  const session = await call('/session/bootstrap', 'POST', {})
  headers.Cookie = session.headers.get('set-cookie').split(';')[0]
  headers['X-CSRF-Token'] = (await session.json()).data.csrfToken
  const plugin = '/plugins/example'
  const detection = (await (await call(plugin + '/detect')).json()).data
  assert.equal(detection.details.healthy, true)
  assert.deepEqual(detection.detectedPaths, {})
  assert.equal(hub.plugin('example').enabled, false)
  for (const ext of ['png', 'svg']) {
    const icon = await call(plugin + '/assets/game.' + ext)
    assert.equal(icon.status, 200)
    assert.equal(icon.headers.get('x-content-type-options'), 'nosniff')
    if (ext === 'svg') assert.match(icon.headers.get('content-security-policy'), /sandbox/)
    assert.deepEqual(Buffer.from(await icon.arrayBuffer()), fs.readFileSync(path.join(icons, 'game.' + ext)))
  }
  for (const name of ['bad.js', '..%2Ficon.svg', 'missing.png']) assert.equal((await call(plugin + '/assets/' + name)).status, 404)
  assert.equal(hub.settings.dataCooldownSeconds, 300)
  for (const dataCooldownSeconds of [4, 3601, 5.5]) assert.equal((await call('/settings', 'PATCH', { dataCooldownSeconds })).status, 400)
  assert.equal((await call('/settings', 'PATCH', { dataCooldownSeconds: 5, globalRateLimitSeconds: 1 })).status, 200)
  hub.patch('example', { enabled: true })
  const add = async accountId => (await (await call(plugin + '/accounts/configure', 'POST', { accountId, alias: accountId, token: 'demo-ok' })).json()).data.account
  const first = await add('first')
  const second = await add('second')
  assert.deepEqual([first.code, second.code], ['ex1', 'ex2'])
  const old = second.subRoutes[0].url
  assert.equal((await (await fetch(old)).json()).user.name, 'second')
  const edit = body => call(plugin + '/accounts/second', 'PATCH', body)
  for (const code of ['ABC', 'a-b', '', 'a'.repeat(33), 42]) assert.equal((await edit({ code })).status, 400)
  const conflict = await edit({ code: 'ex1' })
  assert.equal(conflict.status, 409)
  assert.equal((await conflict.json()).error.code, 'CODE_CONFLICT')
  const { account, accounts } = (await (await edit({ code: 'abc', label: 'Updated' })).json()).data
  assert.deepEqual(account, accounts[1])
  assert.equal(hub.snapshots.size, 0)
  assert.equal((await fetch(old)).status, 404)
  const route = account.subRoutes[0]
  assert.equal(route.path, '/v1/example/card/abc')
  assert.equal((await (await fetch(route.url)).json()).user.name, 'Updated')
  const cache = hub.snapshots.get(route.path)
  cache.requests = Array(10).fill(Date.now() - 2000)
  cache.attempted = Date.now() - 6000
  assert.equal((await fetch(route.url)).status, 200)
  assert.equal(cache.requests.length, 1)
  assert.ok(cache.attempted >= cache.requests[0])
  const run = t.mock.method(hub, 'execute', async (p, op, input, selected) => {
    assert.equal(op, 'data.query')
    assert.equal(selected[0].id, 'second')
    assert.equal(input.binding.accountId, 'second')
    return { details: { routeId: input.routeId, data: { role: input.binding.roleId } } }
  })
  for (const role of ['10', '20', '10']) assert.deepEqual(await (await fetch(route.url + '?role=' + role)).json(), { role })
  assert.equal(run.mock.callCount(), 2)
  assert.equal(hub.snapshots.size, 3)
})

test('worker non-zero exit surfaces redacted stderr message', async t => {
  const { hub, clean } = fixture()
  t.after(clean)
  const manifest = hub.plugins.get('example')
  const failWorker = path.join(manifest.dir, 'fail-stderr.cjs')
  fs.writeFileSync(failWorker, "process.stderr.write('认证失败：' + 'SUPER_SECRET_TOKEN_123' + '\\nsecond line\\n'); process.exit(1);\n")
  manifest.runtime = { type: 'node', entry: 'fail-stderr.cjs' }
  const plugin = hub.patch('example', { enabled: true })
  await assert.rejects(
    hub.execute(plugin, 'auth.configure', { alias: 'Test', token: JSON.stringify({ data: { content: 'SUPER_SECRET_TOKEN_123' } }) }, []),
    err => err.message === '认证失败：***' && err.status === 502 && err.code === 'crashed'
  )
})

test('stale unfinished placeholder targets are pruned after auth recovers', t => {
  const { hub, clean } = fixture()
  t.after(clean)
  const p = hub.patch('example', { enabled: true })
  hub.db.prepare("INSERT INTO accounts VALUES('example','acc1','主号','managed',0,NULL,NULL,NULL,'{}','{\"alive\":false,\"status\":\"auth_required\"}','ex1')").run()
  const plugin = hub.plugin('example')
  const fail = record(hub.db, plugin, null, 'auto', '2026-12-27', {
    coverage: { complete: true, expectedAccounts: 1, reportedAccounts: 1, warning: null },
    accounts: [{ accountId: 'acc1', label: '主号', auth: { alive: false, status: 'auth_required' },
      targets: [{ targetId: 'arknights_unavailable', status: 'auth_required' }, { targetId: 'endfield_unavailable', status: 'auth_required' }] }],
    details: {}
  }, [{ status: 'completed' }])
  assert.equal(fail.checkinOk, false)
  const ok = record(hub.db, hub.plugin('example'), null, 'manual', '2026-12-27', {
    coverage: { complete: true, expectedAccounts: 1, reportedAccounts: 1, warning: null },
    accounts: [{ accountId: 'acc1', label: '主号', auth: { alive: true, status: 'alive' },
      targets: [{ targetId: 'ark_1', status: 'claimed' }, { targetId: 'endfield_1', status: 'claimed' }] }],
    details: {}
  }, [{ status: 'completed' }])
  assert.equal(ok.checkinOk, true)
  assert.equal(ok.isAnomaly, false)
  const rows = hub.db.prepare("SELECT target_id, done FROM daily_results WHERE plugin_id='example' AND business_date='2026-12-27' ORDER BY target_id").all()
  assert.deepEqual(rows.map(r => [r.target_id, r.done]), [['ark_1', 1], ['endfield_1', 1]])
})

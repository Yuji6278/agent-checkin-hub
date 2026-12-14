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
import { openDb, clock, record, register, logs } from '../src/core/db.mjs'
import { Hub } from '../src/core/hub.mjs'
import { serveAdmin } from '../src/core/server.mjs'
import { installPlugin } from '../src/core/importer.mjs'
import { scheduler, batch } from '../src/core/scheduler.mjs'

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'checkin-test-'))
function fixture() {
  const root = temporary()
  fs.mkdirSync(path.join(root, 'plugins'))
  fs.cpSync(path.resolve('plugins/example'), path.join(root, 'plugins/example'), { recursive: true })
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
  assert.equal(cli('validate', 'plugins/example').valid, true)
  const { passed } = cli('test', 'plugins/example', '--offline')
  assert.deepEqual(passed.sort(), ['ok','403','expired','partial','timeout','crash','skipAlreadyDone','redaction'].sort())
  assert.equal(cli('install', 'plugins/example').action, 'installed')
  assert.equal(cli('list')[0].enabled, false)
  assert.equal(cli('install', 'plugins/example', '--overwrite').action, 'upgraded')
})

test('ZIP import, conflict, overwrite preserving settings and traversal rejection', async t => {
  const root = temporary()
  const hub = new Hub({ deployDir: root, dataDir: root, vault: { async set() {} } })
  t.after(() => {
    hub.db.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const files = Object.fromEntries(fs.readdirSync('plugins/example').map(name =>
    ['example/' + name, fs.readFileSync(path.join('plugins/example', name))]))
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
  assert.equal((await call('/stats?days=7')).status, 200)
  assert.equal((await call('/logs?pageSize=21')).status, 400)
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

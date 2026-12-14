import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createRequire } from 'node:module'
import { once } from 'node:events'

const require = createRequire(import.meta.url)

function startMockSkland({ arknightsStatus = 200, endfieldStatus = 200, endfieldCode = 0, endfieldMsg = '' } = {}) {
  const calls = []
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    calls.push({ method: req.method, path: url.pathname, query: url.search })
    res.setHeader('Content-Type', 'application/json')

    if (url.pathname === '/user/oauth2/v2/grant') {
      res.end(JSON.stringify({ status: 0, data: { code: 'mock-oauth-code' } }))
      return
    }
    if (url.pathname === '/api/v1/user/auth/generate_cred_by_code') {
      res.end(JSON.stringify({ code: 0, data: { cred: 'mock-cred', token: 'mock-sign-key' } }))
      return
    }
    if (url.pathname === '/api/v1/auth/refresh') {
      res.end(JSON.stringify({ code: 0, data: { token: 'mock-refresh-key' } }))
      return
    }
    if (url.pathname === '/api/v1/game/player/binding') {
      res.end(JSON.stringify({
        code: 0,
        data: {
          list: [
            { appCode: 'exastris', bindingList: [{ uid: '20001', nickName: '星尘', channelName: '官服' }] },
            { appCode: 'popucom', bindingList: [{ defaultRole: { roleId: '30001', nickname: '泡姆' } }] },
            {
              appCode: 'arknights',
              bindingList: [{ uid: '10001', channelMasterId: '1', channelName: '官服', nickName: '博士甲' }]
            },
            {
              appCode: 'endfield',
              bindingList: [{
                channelName: '官服',
                roles: [
                  { roleId: '90001', serverId: '1', nickname: '管理员一' },
                  { roleId: '90002', serverId: '1', nickname: '管理员二' }
                ]
              }]
            }
          ]
        }
      }))
      return
    }
    if (url.pathname === '/api/v1/game/attendance') {
      res.writeHead(arknightsStatus)
      res.end(JSON.stringify({
        code: 0,
        data: { awards: [{ resource: { name: '龙门币' }, count: 500 }] }
      }))
      return
    }
    if (url.pathname === '/api/v1/game/endfield/attendance') {
      res.writeHead(endfieldStatus)
      res.end(JSON.stringify({
        code: endfieldCode,
        message: endfieldMsg,
        data: endfieldCode === 0 ? { awards: [{ resource: { name: '折金券' }, count: 200 }] } : null
      }))
      return
    }
    if (url.pathname === '/api/v1/game/player/info') {
      res.end(JSON.stringify({
        code: 0,
        data: {
          status: {
            uid: url.searchParams.get('uid') || '10001',
            name: '博士甲',
            level: 120,
            avatar: { url: 'https://example.com/doc.png' },
            ap: { current: 112, max: 135 }
          },
          routine: {
            daily: { current: 100, total: 100 },
            weekly: { current: 500, total: 500 }
          }
        }
      }))
      return
    }
    if (url.pathname === '/api/v1/game/endfield/card/detail') {
      const roleId = url.searchParams.get('roleId')
      res.end(JSON.stringify({
        code: 0,
        data: {
          detail: {
            base: { name: roleId === '90002' ? '管理员二' : '管理员一', roleId, level: 60, avatarUrl: 'https://example.com/a.png' },
            dungeon: { curStamina: 186, maxStamina: 240 },
            dailyMission: { dailyActivation: 80, maxDailyActivation: 100 },
            bpSystem: { curLevel: 46, maxLevel: 60 },
            secretTokenShouldNotLeak: 'DO_NOT_EXPOSE'
          }
        }
      }))
      return
    }
    res.writeHead(404)
    res.end(JSON.stringify({ code: 404 }))
  })
  return { server, calls }
}

async function withMockServer(opts, fn) {
  const { server, calls } = startMockSkland(opts)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}`
  const prevSk = process.env.SKLAND_API_BASE
  const prevHg = process.env.HYPERGRYPH_API_BASE
  process.env.SKLAND_API_BASE = base
  process.env.HYPERGRYPH_API_BASE = base
  delete require.cache[require.resolve('../plugins/skland/worker.cjs')]
  const worker = require('../plugins/skland/worker.cjs')
  try {
    await fn(worker, calls)
  } finally {
    if (prevSk === undefined) delete process.env.SKLAND_API_BASE
    else process.env.SKLAND_API_BASE = prevSk
    if (prevHg === undefined) delete process.env.HYPERGRYPH_API_BASE
    else process.env.HYPERGRYPH_API_BASE = prevHg
    server.close()
  }
}

test('skland: parseCredentialInput trims JSON data.content and URL-encoded cred', () => {
  const { parseCredentialInput } = require('../plugins/skland/worker.cjs')
  assert.deepEqual(parseCredentialInput('plain', 'auto'), { kind: 'token', value: 'plain' })
  assert.deepEqual(parseCredentialInput('{"cred":"demo"}', 'auto'), { kind: 'cred', value: 'demo' })
  assert.deepEqual(parseCredentialInput('{"data":{"content":"demo"}}', 'auto'), { kind: 'token', value: 'demo' })
  assert.deepEqual(
    parseCredentialInput('{"code":0,"data":{"content":"abc123token"}}', 'token'),
    { kind: 'token', value: 'abc123token' }
  )
  assert.deepEqual(
    parseCredentialInput('cred%2Bvalue%3D%3D', 'cred'),
    { kind: 'cred', value: 'cred+value==' }
  )
})

test('skland: auth.verify never triggers attendance and checkin handles skipAlreadyDoneTargets', async () => {
  await withMockServer({}, async (worker, calls) => {
    const secret = JSON.stringify({ kind: 'token', value: 'demo-token-12345678' })
    const configured = await worker.handle({
      operation: 'auth.configure', payload: { kind: 'auto', token: 'demo-token-12345678' }
    })
    const meta = configured.accounts[0].meta
    assert.deepEqual(configured.details.meta, meta)
    assert.deepEqual(meta.games.map(g => g.gameKey), ['exastris', 'popucom', 'arknights', 'endfield', 'endfield'])
    assert.deepEqual(meta.games.map(g => g.roleId), ['20001', '30001', '10001', '90001', '90002'])
    assert.deepEqual(meta.roles.map(r => r.roleId), ['90001', '90002'])
    for (const game of meta.games) assert.equal(game.iconUrl, '/api/v1/plugins/skland/assets/' + game.gameKey + '.png')
    const verifyRes = await worker.handle({
      protocolVersion: 1, requestId: 'r1', pluginId: 'skland', operation: 'auth.verify',
      accounts: [{ id: 'acc1', label: '官服号', secret }]
    })
    assert.deepEqual(verifyRes.accounts[0].meta, meta)
    assert.equal(verifyRes.accounts[0].auth.alive, true)
    assert.equal(verifyRes.accounts[0].targets.length, 0)
    assert.ok(!calls.some(c => c.path.includes('attendance')))

    const runRes = await worker.handle({
      protocolVersion: 1, requestId: 'r2', pluginId: 'skland', operation: 'checkin.run',
      accounts: [{ id: 'acc1', label: '官服号', secret }],
      payload: { skipAlreadyDoneTargets: ['acc1:ark_10001_1'] }
    })
    assert.deepEqual(runRes.accounts[0].meta, meta)
    assert.equal(runRes.accounts[0].targets.length, 3)
    const ark = runRes.accounts[0].targets.find(t => t.targetId === 'ark_10001_1')
    const ef = runRes.accounts[0].targets.find(t => t.targetId === 'endfield_90001_1')
    assert.equal(ark.status, 'skipped_done_today')
    assert.equal(ef.status, 'claimed')
    assert.ok(!calls.some(c => c.path === '/api/v1/game/attendance'))
  })
})

test('skland: HTTP 403 without 10001 duplicate message is failed, while 403+10001 duplicate is already_signed', async () => {
  await withMockServer({ endfieldStatus: 403, endfieldCode: 403, endfieldMsg: 'Forbidden' }, async (worker) => {
    const secret = JSON.stringify({ kind: 'cred', value: 'demo-cred-12345678' })
    const res = await worker.handle({
      protocolVersion: 1, requestId: 'r3', pluginId: 'skland', operation: 'checkin.run',
      accounts: [{ id: 'acc1', label: '官服号', secret }]
    })
    const ef = res.accounts[0].targets.find(t => t.targetId === 'endfield_90001_1')
    assert.equal(ef.status, 'failed')
    assert.notEqual(ef.status, 'already_signed')
  })

  await withMockServer({ endfieldStatus: 403, endfieldCode: 10001, endfieldMsg: '请勿重复签到！' }, async (worker) => {
    const secret = JSON.stringify({ kind: 'cred', value: 'demo-cred-12345678' })
    const res = await worker.handle({
      protocolVersion: 1, requestId: 'r3b', pluginId: 'skland', operation: 'checkin.run',
      accounts: [{ id: 'acc1', label: '官服号', secret }]
    })
    const ef = res.accounts[0].targets.find(t => t.targetId === 'endfield_90001_1')
    assert.equal(ef.status, 'already_signed')
  })
})

test('skland: data.query returns sanitized companion-api card with role binding and no attendance', async () => {
  await withMockServer({}, async (worker, calls) => {
    const secret = JSON.stringify({ kind: 'token', value: 'demo-token-12345678' })
    const res = await worker.handle({
      protocolVersion: 1, requestId: 'r4', pluginId: 'skland', operation: 'data.query',
      accounts: [{ id: 'acc1', label: '官服号', secret }],
      payload: { routeId: 'endfield-card', binding: { accountId: 'acc1', roleId: '90002' } }
    })
    const card = res.details.data
    assert.equal(card.user.name, '管理员二')
    assert.equal(card.user.uid, '90002')
    assert.equal(card.user.level, 60)
    assert.deepEqual(card.stats.stamina, { cur: 186, max: 240 })
    assert.deepEqual(card.stats.daily, { cur: 80, max: 100 })
    assert.deepEqual(card.stats.bp, { cur: 46, max: 60 })
    assert.equal('secretTokenShouldNotLeak' in card, false)
    assert.ok(!calls.some(c => c.path.includes('attendance')))

    const arkRes = await worker.handle({
      protocolVersion: 1, requestId: 'r4b', pluginId: 'skland', operation: 'data.query',
      accounts: [{ id: 'acc1', label: '官服号', secret }],
      payload: { routeId: 'arknights-card' }
    })
    assert.equal(arkRes.details.data.game, 'arknights')
    assert.equal(arkRes.details.data.user.name, '博士甲')
    assert.deepEqual(arkRes.details.data.stats.ap, { cur: 112, max: 135 })
    assert.ok(!calls.some(c => c.path.includes('attendance')))
  })
})

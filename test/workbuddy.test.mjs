import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const wb = require('../plugins/workbuddy/worker.cjs')

test('workbuddy: resolves latest versions/<ver>/WorkBuddy-app.exe from top-level WorkBuddy.exe', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-resolve-'))
  try {
    fs.writeFileSync(path.join(tmp, 'WorkBuddy.exe'), '')
    fs.mkdirSync(path.join(tmp, 'versions', '5.12.1'), { recursive: true })
    fs.writeFileSync(path.join(tmp, 'versions', '5.12.1', 'WorkBuddy-app.exe'), '')
    fs.mkdirSync(path.join(tmp, 'versions', '5.13.1'), { recursive: true })
    fs.writeFileSync(path.join(tmp, 'versions', '5.13.1', 'WorkBuddy-app.exe'), '')

    const resolved = wb.resolveWorkBuddyExe(path.join(tmp, 'WorkBuddy.exe'))
    assert.equal(resolved.version, '5.13.1')
    assert.equal(resolved.exePath, path.join(tmp, 'versions', '5.13.1', 'WorkBuddy-app.exe'))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('workbuddy: deduplicates accounts by uid and surfaces cc-switch corruption as incomplete coverage', async () => {
  const now = Date.parse('2026-12-14T00:00:00Z')
  const env = await wb.handle({
    protocolVersion: 1,
    requestId: 'wb-1',
    pluginId: 'workbuddy',
    operation: 'checkin.run',
    accounts: []
  }, {
    nowMs: now,
    resolveClient: () => ({ exePath: 'C:\\Mock\\WorkBuddy-app.exe', baseDir: 'C:\\Mock', version: '5.13.1' }),
    resolveCcPath: () => 'C:\\Mock\\workbuddy_accounts.json',
    resolveScript: () => 'C:\\Mock\\checkin.cjs',
    readCcMeta: () => ({ exists: true, accounts: [], error: 'CC_SWITCH_UNREADABLE' }),
    runAdapter: async () => ({
      success: true,
      clientDir: '5.13.1',
      accounts: [
        {
          source: 'local', label: '大号', uid: 'uid-100', success: true, action: 'claimed',
          status: { today_checked_in: true, today_credit: 100, streak_days: 5 }
        },
        {
          source: 'ccswitch', label: '大号重复', uid: 'uid-100', success: true, action: 'already_checked_in',
          keyExpiresAt: '2026-12-19T00:00:00Z',
          status: { today_checked_in: true, today_credit: 100, streak_days: 5 }
        }
      ]
    })
  })

  assert.equal(env.accounts.length, 1)
  assert.equal(env.accounts[0].accountId, 'wb_uid-100')
  assert.equal(env.coverage.complete, false)
  assert.match(env.coverage.warning, /cc-switch/)
})

test('workbuddy: flags expiring <=7d, expired accounts, and keeps zero secrets in envelope', async () => {
  const now = Date.parse('2026-12-14T00:00:00Z')
  const env = await wb.handle({
    protocolVersion: 1,
    requestId: 'wb-2',
    pluginId: 'workbuddy',
    operation: 'checkin.run',
    accounts: [],
    payload: { skipAlreadyDoneTargets: ['wb_uid-1:daily-checkin'] }
  }, {
    nowMs: now,
    resolveClient: () => ({ exePath: 'C:\\Mock\\WorkBuddy-app.exe', baseDir: 'C:\\Mock', version: '5.13.1' }),
    resolveCcPath: () => 'C:\\Mock\\workbuddy_accounts.json',
    resolveScript: () => 'C:\\Mock\\checkin.cjs',
    readCcMeta: () => ({ exists: true, accounts: [{ uid: 'uid-2', label: '小号' }], error: null }),
    runAdapter: async () => ({
      success: false,
      clientDir: '5.13.1',
      accounts: [
        {
          source: 'local', label: '大号', uid: 'uid-1', success: true, action: 'already_checked_in',
          status: { today_checked_in: true, today_credit: 100, streak_days: 12 }
        },
        {
          source: 'ccswitch', label: '小号临期', uid: 'uid-2', success: true, action: 'claimed',
          keyExpiresAt: '2026-12-19T00:00:00Z',
          status: { today_checked_in: true, today_credit: 100, streak_days: 3 }
        },
        {
          source: 'ccswitch', label: '过期号', uid: 'uid-3', success: false, action: 'none',
          error: 'LOGIN_REQUIRED', keyExpiresAt: '2026-12-10T00:00:00Z'
        }
      ]
    })
  })

  assert.equal(env.coverage.complete, true)
  assert.equal(env.accounts[0].targets[0].status, 'skipped_done_today')
  assert.equal(env.accounts[1].auth.alive, true)
  assert.equal(env.accounts[1].auth.status, 'expiring')
  assert.equal(env.accounts[2].auth.alive, false)
  assert.equal(env.accounts[2].auth.status, 'expired')
  assert.equal(env.accounts[2].targets[0].status, 'auth_required')
  assert.equal(env.details.secretToStore, undefined)
})


test('workbuddy: status uses only last-result and whitelists anonymous typed fields', async () => {
  const env = await wb.handle({ requestId: 'wb-data', pluginId: 'workbuddy', operation: 'data.query',
    payload: { routeId: 'status' } }, {
    nowMs: Date.parse('2026-12-14T00:00:00Z'),
    resolveClient: () => null, resolveCcPath: () => null, resolveScript: () => null,
    readCcMeta: () => assert.fail('backup read'), runAdapter: () => assert.fail('adapter started'),
    readLastResult: () => ({ accounts: [{ uid: 'private', label: 'private', success: true, action: 'claimed',
      keyExpiresAt: '2026-12-19T00:00:00Z', token: 'private',
      status: { today_credit: 100, streak_days: 5, total_credits: 'private', activity_name: 'private' } }] })
  })
  assert.deepEqual(env.accounts, [])
  assert.deepEqual(env.details, { routeId: 'status', data: { complete: true, accounts: [{
    label: '账号 1', checkinStatus: 'claimed', todayCredit: 100, streakDays: 5, totalCredits: null,
    authStatus: 'expiring', expiresAt: '2026-12-19T00:00:00.000Z'
  }] } })
  assert(!JSON.stringify(env).includes('private'))
})

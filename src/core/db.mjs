import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { check } from './plugins.mjs'

export const defaults = {
  adminPort: 37211, dataPort: 37212, bootDelayMinutes: 2, dataCooldownSeconds: 300, globalRateLimitSeconds: 5,
  requestTimeoutSeconds: 90, batchTimeoutSeconds: 300, theme: 'system'
}

export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true })
  const db = new DatabaseSync(path.join(dataDir, 'hub.db'))
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS plugins(
      id TEXT PRIMARY KEY,enabled INTEGER DEFAULT 0,sort_order INTEGER,reset_time TEXT,auto_time TEXT,
      external_enabled INTEGER DEFAULT 1,external_binding TEXT DEFAULT 'null',cooldown_seconds INTEGER,
      rate_limit_seconds INTEGER,plugin_config_json TEXT DEFAULT '{}');
    CREATE TABLE IF NOT EXISTS accounts(
      plugin_id TEXT,account_id TEXT,label TEXT,source TEXT,sort_order INTEGER,masked_secret TEXT,
      secret_ref TEXT,expires_at TEXT,meta_json TEXT,auth_json TEXT,route_code TEXT,PRIMARY KEY(plugin_id,account_id));
    CREATE TABLE IF NOT EXISTS batches(id INTEGER PRIMARY KEY,run_at TEXT,trigger TEXT,summary_json TEXT);
    CREATE TABLE IF NOT EXISTS logs(
      id INTEGER PRIMARY KEY,batch_id INTEGER,plugin_id TEXT,plugin_name TEXT,business_date TEXT,
      run_at TEXT,trigger TEXT,auth_ok INTEGER,checkin_ok INTEGER,is_anomaly INTEGER,
      accounts_json TEXT,attempts_json TEXT,details_json TEXT);
    CREATE INDEX IF NOT EXISTS logs_today ON logs(plugin_id,business_date,id);
    CREATE TABLE IF NOT EXISTS daily_results(
      plugin_id TEXT,account_id TEXT,target_id TEXT,business_date TEXT,status TEXT,done INTEGER,
      PRIMARY KEY(plugin_id,account_id,target_id,business_date));
  `)
  transaction(db, () => {
    if (!db.prepare('PRAGMA table_info(accounts)').all().some(c => c.name === 'route_code')) {
      db.exec('ALTER TABLE accounts ADD COLUMN route_code TEXT')
    }
    const missing = db.prepare(`SELECT plugin_id,account_id FROM accounts WHERE route_code IS NULL OR route_code=''
      ORDER BY plugin_id,sort_order,account_id`).all()
    const assign = db.prepare('UPDATE accounts SET route_code=? WHERE plugin_id=? AND account_id=?')
    for (const a of missing) assign.run(nextCode(db, a.plugin_id), a.plugin_id, a.account_id)
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS account_codes ON accounts(plugin_id,route_code)')
  })
  return db
}

export function nextCode(db, id) {
  const prefix = id === 'workbuddy' ? 'wb' : id.replace(/[^a-z0-9]/g, '').slice(0, 2)
  const used = new Set(db.prepare('SELECT route_code FROM accounts WHERE plugin_id=?').all(id).map(a => a.route_code))
  let n = 1
  while (used.has(prefix + n)) n++
  return prefix + n
}

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function register(db, plugin) {
  db.prepare(`INSERT OR IGNORE INTO plugins(id,sort_order,reset_time,auto_time,external_enabled)
    VALUES (?,(SELECT coalesce(max(sort_order),-1)+1 FROM plugins),?,?,1)`)
    .run(plugin.id, plugin.schedule?.resetTime ?? '00:00', plugin.schedule?.defaultAutoTime ?? '00:10')
}

export function clock(schedule, now = new Date()) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: schedule.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(now)
  const { year, month, day, hour, minute } = Object.fromEntries(parts.map(p => [p.type, p.value]))
  const date = [year, month, day].join('-')
  const time = hour + ':' + minute
  const businessDate = time < schedule.resetTime ? shift(date, -1) : date
  return { date, time, businessDate }
}

function shift(date, days) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)
}

export function accounts(db, id) {
  return db.prepare('SELECT * FROM accounts WHERE plugin_id=? ORDER BY sort_order').all(id).map(a => ({
    id: a.account_id, code: a.route_code, accountId: a.account_id, label: a.label, source: a.source,
    maskedSecret: a.masked_secret, sortOrder: a.sort_order, expiresAt: a.expires_at,
    meta: JSON.parse(a.meta_json), auth: JSON.parse(a.auth_json)
  }))
}

export function saveAuth(db, id, account) {
  const existing = db.prepare('SELECT 1 FROM accounts WHERE plugin_id=? AND account_id=?').get(id, account.accountId)
  const meta = account.meta == null ? null : JSON.stringify(account.meta)
  if (existing) {
    db.prepare('UPDATE accounts SET label=?,auth_json=?,expires_at=?,meta_json=coalesce(?,meta_json) WHERE plugin_id=? AND account_id=?')
      .run(account.label, JSON.stringify(account.auth), account.auth.expiresAt ?? null, meta, id, account.accountId)
  } else {
    db.prepare(`INSERT INTO accounts VALUES(?,?,?,?,(SELECT coalesce(max(sort_order),-1)+1 FROM accounts WHERE plugin_id=?),NULL,NULL,?,?,?,?)`)
      .run(id, account.accountId, account.label, account.source ?? 'external', id,
        account.auth.expiresAt ?? null, meta ?? '{}', JSON.stringify(account.auth), nextCode(db, id))
  }
}

export function daily(db, id, date) {
  return db.prepare('SELECT * FROM daily_results WHERE plugin_id=? AND business_date=?').all(id, date)
}

export function covered(expected, response) {
  const { coverage, accounts } = response
  const ids = new Set(accounts.map(a => a.accountId))
  return coverage.complete && accounts.length > 0 && accounts.length === ids.size &&
    coverage.reportedAccounts === ids.size && coverage.expectedAccounts <= ids.size &&
    expected.every(a => ids.has(a.id))
}

export function record(db, plugin, batchId, trigger, businessDate, response, attempts) {
  return transaction(db, () => {
    const complete = covered(plugin.accounts, response)
    const reported = response.accounts
    const authOk = complete && reported.every(a => a.auth.alive)
    const upsert = db.prepare(`INSERT INTO daily_results VALUES(?,?,?,?,?,?)
      ON CONFLICT DO UPDATE SET status=excluded.status,done=excluded.done WHERE daily_results.done=0`)
    const delStale = db.prepare(`DELETE FROM daily_results
      WHERE plugin_id=? AND account_id=? AND business_date=? AND done=0 AND target_id=?`)
    for (const account of reported) {
      saveAuth(db, plugin.id, account)
      if (account.auth.alive && account.targets.length > 0) {
        const currentIds = new Set(account.targets.map(t => t.targetId))
        for (const prev of daily(db, plugin.id, businessDate)) {
          if (prev.account_id === account.accountId && !prev.done && !currentIds.has(prev.target_id)) {
            delStale.run(plugin.id, account.accountId, businessDate, prev.target_id)
          }
        }
      }
      for (const target of account.targets) {
        // Only server-confirmed successes can establish a new daily result.
        const done = ['claimed', 'already_signed'].includes(target.status)
        upsert.run(plugin.id, account.accountId, target.targetId, businessDate, target.status, +done)
      }
    }
    const rows = daily(db, plugin.id, businessDate)
    const checkinOk = complete && reported.every(a => {
      const targets = rows.filter(r => r.account_id === a.accountId)
      return targets.length > 0 && targets.every(r => r.done)
    })
    const isAnomaly = !authOk || !checkinOk
    const details = { ...response.details, coverage: response.coverage }
    const runAt = new Date().toISOString()
    const { lastInsertRowid: id } = db.prepare(`INSERT INTO logs VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(batchId, plugin.id, plugin.name, businessDate, runAt, trigger, +authOk, +checkinOk,
        +isAnomaly, JSON.stringify(reported), JSON.stringify(attempts), JSON.stringify(details))
    return { id, logId: id, batchId, pluginId: plugin.id, pluginName: plugin.name, runAt,
      businessDate, trigger, authOk, checkinOk, isAnomaly, accounts: reported, attempts, details }
  })
}

export function logs(db, query) {
  const page = Number(query.page ?? 1)
  const pageSize = Number(query.pageSize ?? 20)
  check(Number.isSafeInteger(page) && page > 0 && [20, 50, 100].includes(pageSize))
  check(!query.status || ['ok', 'anomaly'].includes(query.status))
  const filters = { plugin_id: query.plugin, business_date: query.date,
    is_anomaly: query.status ? +(query.status === 'anomaly') : undefined }
  const entries = Object.entries(filters).filter(([, v]) => v || v === 0)
  const where = entries.length ? ' WHERE ' + entries.map(([k]) => k + '=?').join(' AND ') : ''
  const args = entries.map(([, v]) => v)
  const { total } = db.prepare('SELECT count(*) total FROM logs' + where).get(...args)
  const items = db.prepare('SELECT * FROM logs' + where + ' ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(...args, pageSize, (page - 1) * pageSize).map(r => ({
      id: r.id, batchId: r.batch_id, pluginId: r.plugin_id, pluginName: r.plugin_name,
      businessDate: r.business_date, runAt: r.run_at, trigger: r.trigger, authOk: !!r.auth_ok,
      checkinOk: !!r.checkin_ok, isAnomaly: !!r.is_anomaly, accounts: JSON.parse(r.accounts_json),
      attempts: JSON.parse(r.attempts_json), details: JSON.parse(r.details_json)
    }))
  return { page, pageSize, total, totalPages: Math.ceil(total / pageSize), items }
}

export function stats(db, days, today) {
  check(Number.isInteger(days) && days >= 7 && days <= 120)
  const rate = (n, total) => total ? Math.round(100 * n / total) : null
  const targets = db.prepare('SELECT count(*) total,sum(done) done FROM daily_results WHERE business_date=?')
  const latest = db.prepare(`SELECT accounts_json,is_anomaly,details_json FROM logs WHERE id IN
    (SELECT max(id) FROM logs WHERE business_date=? GROUP BY plugin_id)`)
  const calendar = Array.from({ length: days }, (_, i) => {
    const date = shift(today, i + 1 - days)
    const { total: totalTargets, done } = targets.get(date)
    const doneTargets = done ?? 0
    const rows = latest.all(date)
    const aliveAccounts = rows.flatMap(r => JSON.parse(r.accounts_json)).filter(a => a.auth.alive).length
    const totalAccounts = rows.reduce((sum, r) => sum + Math.max(JSON.parse(r.accounts_json).length,
      JSON.parse(r.details_json).coverage.expectedAccounts), 0)
    let status = 'empty'
    if (rows.length) status = rows.every(r => !r.is_anomaly) ? 'ok' : doneTargets || aliveAccounts ? 'partial' : 'failed'
    return { date, status, doneTargets, totalTargets, aliveAccounts, totalAccounts,
      checkinRate: rate(doneTargets, totalTargets), authRate: rate(aliveAccounts, totalAccounts) }
  })
  return { days, maxDays: 120, calendar, series: calendar.map(({ date, checkinRate, authRate }) =>
    ({ date, checkinRate, authRate })) }
}

import fs from 'node:fs'
import path from 'node:path'
import { accounts, clock, covered, daily, defaults, openDb, record, register, saveAuth, transaction } from './db.mjs'
import { check, dataRoot, deployRoot, object, safeName, scanPlugins, timePattern } from './plugins.mjs'
import { createVault } from './vault.mjs'
import { redact, runWorker } from './runner.mjs'
import { installPlugin } from './importer.mjs'

export class Hub {
  busy = new Set()
  snapshots = new Map()
  shutdown = new AbortController()

  constructor({ deployDir = deployRoot, dataDir = dataRoot, trayExe, vault, emit = () => {} } = {}) {
    this.deployDir = deployDir
    this.dataDir = dataDir
    this.emit = emit
    this.trayExe = trayExe
    this.vault = vault ?? createVault(dataDir, trayExe)
    this.plugins = scanPlugins(deployDir)
    this.db = openDb(dataDir)
    for (const plugin of this.plugins.values()) register(this.db, plugin)
    const stored = this.db.prepare("SELECT value FROM settings WHERE key='global'").get()
    this.settings = { ...defaults, ...JSON.parse(stored?.value ?? '{}'),
      defaultAdminPort: defaults.adminPort, defaultDataPort: defaults.dataPort, deployDir, dataDir }
  }

  plugin(id) {
    const manifest = this.plugins.get(id)
    check(manifest, '插件不存在', 404, 'NOT_FOUND')
    const row = this.db.prepare('SELECT * FROM plugins WHERE id=?').get(id)
    const { name, version, description = '', icon, capabilities, runtime, authUi, externalData } = manifest
    const schedule = { timeZone: manifest.schedule?.timeZone ?? 'Asia/Shanghai',
      resetTime: row.reset_time, autoTime: row.auto_time }
    const last = this.db.prepare(`SELECT * FROM logs WHERE plugin_id=? AND business_date=?
      ORDER BY id DESC LIMIT 1`).get(id, clock(schedule).businessDate)
    const routes = externalData?.routes?.length ? externalData.routes : [{
      id: 'default-summary', path: `/v1/plugins/${id}/summary`, description: '本日签到与保活摘要（只读）',
      refreshCooldownSeconds: 60, maxStaleSeconds: 900, rateLimitMaxRequests: 10
    }]
    return { id, name, version, description, enabled: !!row.enabled, sortOrder: row.sort_order,
      iconUrl: icon ? '/api/v1/plugins/' + id + '/icon' : null, hasReadme: true,
      capabilities, runtime, authUi: authUi ?? { mode: 'none' }, schedule,
      accounts: accounts(this.db, id), pluginConfig: JSON.parse(row.plugin_config_json),
      externalData: { routes, enabled: !!row.external_enabled, binding: JSON.parse(row.external_binding),
        cooldownSeconds: row.cooldown_seconds ?? routes[0]?.refreshCooldownSeconds ?? 60,
        rateLimitSeconds: row.rate_limit_seconds ?? routes[0]?.rateLimitWindowSeconds ?? this.settings.globalRateLimitSeconds },
      todayStatus: { authOk: last ? !!last.auth_ok : null, checkinOk: last ? !!last.checkin_ok : null,
        lastRunAt: last?.run_at ?? null, lastLogId: last?.id ?? null,
        detailsSummary: last ? JSON.parse(last.details_json).summary ?? '' : '' } }
  }

  list() {
    return [...this.plugins.keys()].map(id => this.plugin(id)).sort((a, b) => a.sortOrder - b.sortOrder)
  }

  available(id) {
    check(!this.busy.has(id), '插件正在运行', 409, 'BUSY')
  }

  patch(id, body) {
    this.available(id)
    const p = this.plugin(id)
    const { enabled = p.enabled, schedule = {}, externalData = {}, pluginConfig = p.pluginConfig } = body
    const { resetTime = p.schedule.resetTime, autoTime = p.schedule.autoTime } = schedule ?? {}
    const { enabled: external = p.externalData.enabled, binding = p.externalData.binding,
      cooldownSeconds, rateLimitSeconds } = externalData ?? {}
    check(object(schedule) && object(externalData) && object(pluginConfig) &&
      JSON.stringify(redact(pluginConfig)) === JSON.stringify(pluginConfig))
    check(typeof enabled === 'boolean' && typeof external === 'boolean')
    check(typeof resetTime === 'string' && timePattern.test(resetTime) &&
      (autoTime === null || typeof autoTime === 'string' && timePattern.test(autoTime)))
    check(!external || !this.plugins.get(id).externalData?.routes?.length || p.capabilities.includes('data.query'))
    check(binding === null || object(binding) && Object.entries(binding).every(([k, v]) =>
      ['accountId', 'roleId', 'roleLabel'].includes(k) && (v === null || typeof v === 'string')))
    for (const [value, min, max] of [[cooldownSeconds, 5, 3600], [rateLimitSeconds, 1, 300]]) {
      check(value === undefined || Number.isInteger(value) && value >= min && value <= max)
    }
    this.db.prepare(`UPDATE plugins SET enabled=?,reset_time=?,auto_time=?,external_enabled=?,
      external_binding=?,cooldown_seconds=coalesce(?,cooldown_seconds),
      rate_limit_seconds=coalesce(?,rate_limit_seconds),plugin_config_json=? WHERE id=?`)
      .run(+enabled, resetTime, autoTime, +external, JSON.stringify(binding), cooldownSeconds ?? null,
        rateLimitSeconds ?? null, JSON.stringify(pluginConfig), id)
    this.snapshots.clear()
    return this.plugin(id)
  }

  install(source, overwrite) {
    const { plugin, action } = installPlugin(this.deployDir, source, overwrite, id => this.available(id))
    transaction(this.db, () => {
      register(this.db, plugin)
      this.db.prepare('UPDATE plugins SET enabled=0 WHERE id=?').run(plugin.id)
    })
    this.plugins.set(plugin.id, plugin)
    this.snapshots.clear()
    return { plugin: this.plugin(plugin.id), action }
  }

  remove(id, purge) {
    this.available(id)
    const p = this.plugin(id)
    const manifest = this.plugins.get(id)
    check(!manifest.protected, '受保护插件', 403)
    this.patch(id, { enabled: false, externalData: { enabled: false } })
    if (purge) {
      for (const a of p.accounts) this.vault.delete(id, a.id)
      fs.rmSync(path.join(this.dataDir, 'plugins', id), { recursive: true, force: true })
      transaction(this.db, () => {
        for (const table of ['accounts', 'logs', 'daily_results']) {
          this.db.prepare('DELETE FROM ' + table + ' WHERE plugin_id=?').run(id)
        }
        this.db.prepare('DELETE FROM plugins WHERE id=?').run(id)
      })
    }
    fs.rmSync(manifest.dir, { recursive: true })
    this.plugins.delete(id)
    return { id }
  }

  order(ids, pluginId) {
    const items = pluginId ? this.plugin(pluginId).accounts : this.list()
    check(Array.isArray(ids) && ids.length === items.length && items.every(item => ids.includes(item.id)))
    const statement = this.db.prepare(pluginId ?
      'UPDATE accounts SET sort_order=? WHERE account_id=? AND plugin_id=?' :
      'UPDATE plugins SET sort_order=? WHERE id=?')
    transaction(this.db, () => ids.forEach((id, i) => statement.run(i, id, ...pluginId ? [pluginId] : [])))
    this.snapshots.clear()
    return pluginId ? accounts(this.db, pluginId) : this.list()
  }

  deleteAccount(id, accountId) {
    this.available(id)
    const p = this.plugin(id)
    check(p.accounts.some(a => a.id === accountId), '账号不存在', 404)
    this.vault.delete(id, accountId)
    this.db.prepare('DELETE FROM accounts WHERE plugin_id=? AND account_id=?').run(id, accountId)
    if (p.externalData.binding?.accountId === accountId) {
      this.patch(id, { externalData: { enabled: false, binding: null } })
    }
    this.snapshots.clear()
    return accounts(this.db, id)
  }

  async execute(p, operation, payload, selected, signal) {
    check(p.enabled, '请先启用插件', 409, 'DISABLED')
    this.available(p.id)
    this.busy.add(p.id)
    try {
      const inputs = []
      for (const { id, label, meta } of selected) {
        const row = this.db.prepare('SELECT secret_ref FROM accounts WHERE plugin_id=? AND account_id=?').get(p.id, id)
        const secret = row.secret_ref ? await this.vault.get(p.id, id) : undefined
        inputs.push({ id, label, meta, secret })
      }
      const response = await runWorker(this.plugins.get(p.id), operation, {
        deployDir: this.deployDir, dataDir: this.dataDir, config: p.pluginConfig, accounts: inputs, payload,
        signal: signal ? AbortSignal.any([signal, this.shutdown.signal]) : this.shutdown.signal,
        timeoutMs: this.settings.requestTimeoutSeconds * 1000
      })
      if (operation === 'auth.configure') {
        check(response.accounts.length >= 1 && covered([], response))
        const { secretToStore, maskedSecret, meta = {}, pluginConfig } = response.details ?? {}
        if (pluginConfig && object(pluginConfig)) {
          const merged = { ...p.pluginConfig, ...pluginConfig }
          this.db.prepare('UPDATE plugins SET plugin_config_json=? WHERE id=?').run(JSON.stringify(merged), p.id)
        }
        let firstKey = null
        let sortBase = p.accounts.length
        for (const a of response.accounts) {
          const key = safeName(a.accountId)
          if (!firstKey) firstKey = key
          check(!p.accounts.some(item => item.id !== key && item.id.toLowerCase() === key.toLowerCase()))
          const old = p.accounts.find(item => item.id === key)
          const singleSecret = response.accounts.length === 1 ? secretToStore : null
          const singleMask = response.accounts.length === 1 ? maskedSecret : null
          const itemMeta = a.meta && object(a.meta) ? a.meta : (response.accounts.length === 1 ? meta : {})
          if (singleSecret) await this.vault.set(p.id, key, singleSecret)
          else if (old && response.accounts.length === 1) this.vault.delete(p.id, key)
          this.db.prepare(`INSERT OR REPLACE INTO accounts VALUES(?,?,?,?,?,?,?,?,?,?)`)
            .run(p.id, key, a.label, a.source ?? 'managed', old?.sortOrder ?? sortBase++,
              singleMask ?? null, singleSecret ? key : null, a.auth.expiresAt ?? null, JSON.stringify(itemMeta), JSON.stringify(a.auth))
        }
        this.snapshots.clear()
        const all = accounts(this.db, p.id)
        return { account: all.find(item => item.id === firstKey), accounts: all }
      }
      if (operation === 'auth.verify') {
        for (const a of response.accounts) saveAuth(this.db, p.id, a)
        return { accounts: accounts(this.db, p.id), authOk: covered(selected, response) && response.accounts.every(a => a.auth.alive) }
      }
      return response
    } finally {
      this.busy.delete(p.id)
    }
  }

  async checkin(p, batchId, trigger, signal) {
    const { businessDate } = clock(p.schedule)
    const skipAlreadyDoneTargets = daily(this.db, p.id, businessDate).filter(r => r.done)
      .map(r => r.account_id + ':' + r.target_id)
    let result
    const attempts = []
    try {
      result = await this.execute(p, 'checkin.run', { skipAlreadyDoneTargets }, p.accounts, signal)
      attempts.push({ status: 'completed' })
    } catch (error) {
      const status = error.status ? error.code : 'error'
      attempts.push({ status })
      result = { accounts: p.accounts.map(a => ({ accountId: a.id, label: a.label,
        auth: { alive: false, status: 'error' }, targets: [] })),
        coverage: { complete: false, expectedAccounts: p.accounts.length, reportedAccounts: 0, warning: status } }
    }
    return record(this.db, p, batchId, trigger, businessDate, result, attempts)
  }

  overview() {
    const plugins = this.list()
    const enabled = plugins.filter(p => p.enabled)
    const all = enabled.flatMap(p => p.accounts)
    const alive = all.filter(a => a.auth.alive).length
    const expiring = all.filter(a => a.auth.status === 'expiring').length
    const checkinSummary = { done: 0, total: 0, pending: 0, failed: 0 }
    for (const p of enabled) {
      const rows = daily(this.db, p.id, clock(p.schedule).businessDate)
      for (const a of p.accounts) {
        const targets = rows.filter(r => r.account_id === a.id)
        checkinSummary.total += targets.length || 1
        if (!targets.length) checkinSummary[p.todayStatus.lastLogId ? 'failed' : 'pending']++
        for (const t of targets) checkinSummary[t.done ? 'done' : 'failed']++
      }
    }
    const now = new Date()
    return { plugins, date: clock({ resetTime: '00:00' }, now).date,
      weekday: now.toLocaleDateString('zh-CN', { weekday: 'long' }),
      authSummary: { alive, expiring, total: all.length, failed: all.length - alive }, checkinSummary,
      externalData: { port: this.settings.dataPort,
        enabledRoutes: enabled.flatMap(p => p.externalData.enabled ? p.externalData.routes : []) } }
  }
}

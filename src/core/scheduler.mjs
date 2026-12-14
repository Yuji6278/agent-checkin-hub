import { clock } from './db.mjs'
import { check } from './plugins.mjs'

export function state(hub) {
  const { authSummary, checkinSummary, plugins } = hub.overview()
  const hasAnomaly = plugins.some(p => p.enabled &&
    (p.todayStatus.authOk === false || p.todayStatus.checkinOk === false))
  return { type: 'state', hasAnomaly,
    summaryText: `本日签到 ${checkinSummary.done}/${checkinSummary.total} · 保活异常 ${authSummary.failed}` }
}

export async function batch(hub, trigger = 'manual', plugins = hub.list().filter(p => p.enabled),
  { notifyToast = true } = {}) {
  check(plugins.every(p => p.enabled), '请先启用插件', 409)
  for (const p of plugins) hub.available(p.id)
  const { lastInsertRowid: batchId } = hub.db.prepare('INSERT INTO batches(run_at,trigger) VALUES(?,?)')
    .run(new Date().toISOString(), trigger)
  const deadline = AbortSignal.timeout(hub.settings.batchTimeoutSeconds * 1000)
  const results = await Promise.all(plugins.map(p => hub.checkin(p, batchId, trigger, deadline)))
  const failed = results.filter(r => r.isAnomaly)
  const summary = { total: results.length, failed: failed.length, ok: results.length - failed.length }
  hub.db.prepare('UPDATE batches SET summary_json=? WHERE id=?').run(JSON.stringify(summary), batchId)
  hub.emit(state(hub))
  if (notifyToast !== false && results.length) hub.emit({ type: 'toast', level: failed.length ? 'error' : 'ok',
    title: failed.length ? '每日签到有异常' : '每日签到完成',
    lines: results.map(r => r.pluginName + (r.isAnomaly ? ' · 异常' : ' · 正常')),
    detailUrl: hub.adminUrl() + '#logs/' + (failed[0] ?? results[0]).id, durationSeconds: 12 })
  return { batchId, summary, results }
}

export function scheduler(hub, started = Date.now()) {
  let boot = true
  let running
  async function tick(now = new Date()) {
    if (running || now - started < hub.settings.bootDelayMinutes * 60000) return
    const due = hub.list().filter(p => {
      if (!p.enabled || hub.busy.has(p.id) || !p.capabilities.includes('checkin.run')) return false
      const { time, businessDate } = clock(p.schedule, now)
      if (boot) {
        const passedToday = hub.db.prepare(`SELECT 1 FROM logs WHERE plugin_id=? AND business_date=?
          AND auth_ok=1 AND checkin_ok=1 LIMIT 1`).get(p.id, businessDate)
        return !passedToday
      }
      const { autoTime, resetTime } = p.schedule
      if (!autoTime) return false
      const offset = value => (value < resetTime ? '1' : '0') + value
      if (offset(time) < offset(autoTime)) return false
      const last = hub.db.prepare(`SELECT run_at FROM logs WHERE plugin_id=? AND business_date=?
        AND trigger IN ('boot','auto') ORDER BY id DESC LIMIT 1`).get(p.id, businessDate)
      return !last || offset(clock(p.schedule, new Date(last.run_at)).time) < offset(autoTime)
    })
    const trigger = boot ? 'boot' : 'auto'
    boot = false
    if (!due.length) return
    running = batch(hub, trigger, due)
    try {
      await running
    } finally {
      running = null
    }
  }
  const poll = () => tick().catch(() => hub.emit({ type: 'error', message: '调度执行失败' }))
  const timer = setInterval(poll, 25000)
  poll()
  return { tick, stop() {
    clearInterval(timer)
    return running
  } }
}

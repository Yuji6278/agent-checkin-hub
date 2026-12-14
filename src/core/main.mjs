import readline from 'node:readline'
import { parseArgs } from 'node:util'
import { Hub } from './hub.mjs'
import { serveAdmin } from './server.mjs'
import { scheduler, batch, state } from './scheduler.mjs'

const output = event => process.stdout.write(JSON.stringify(event) + '\n')

export async function start() {
  const { values } = parseArgs({ options: { 'tray-ipc': { type: 'boolean' },
    'deploy-dir': { type: 'string' }, 'data-dir': { type: 'string' }, 'tray-exe': { type: 'string' } } })
  const trayIpc = values['tray-ipc']
  const hub = new Hub({ deployDir: values['deploy-dir'], dataDir: values['data-dir'],
    trayExe: values['tray-exe'], emit: trayIpc ? output : undefined })
  let service
  try {
    service = await serveAdmin(hub, { trayIpc })
  } catch (error) {
    hub.db.close()
    throw error
  }
  output({ type: 'ready', adminPort: hub.settings.adminPort, dataPort: hub.settings.dataPort,
    adminUrl: hub.adminUrl(), hasAnomaly: state(hub).hasAnomaly })
  const clock = scheduler(hub)
  let closing = false
  let input
  const jobs = new Set()
  async function close() {
    if (closing) return
    closing = true
    input?.close()
    if (trayIpc) process.stdin.destroy()
    hub.shutdown.abort()
    await Promise.allSettled([clock.stop(), service.close(), ...jobs])
    hub.db.close()
  }
  if (trayIpc) {
    input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
    input.on('line', line => {
      if (closing) return
      try {
        const message = JSON.parse(line)
        if (message.type === 'open_ui') output({ type: 'open_url', url: hub.adminUrl() })
        if (message.type === 'checkin_all') {
          const job = batch(hub).catch(() => output({ type: 'error', message: '签到失败或正在运行' }))
          jobs.add(job)
          job.finally(() => jobs.delete(job))
        }
        if (message.type === 'shutdown') close()
      } catch {
        output({ type: 'error', message: '托盘 IPC 消息无效' })
      }
    })
    input.once('close', close)
  }
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
  return { hub, service, scheduler: clock, close }
}

if (import.meta.main) {
  start().catch(error => {
    output({ type: 'error', message: error.status ? error.message : '后台初始化失败' })
    process.exitCode = 1
  })
}

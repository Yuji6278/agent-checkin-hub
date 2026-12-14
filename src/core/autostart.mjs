import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { check } from './plugins.mjs'

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const VALUE_NAME = 'AgentCheckinHub'

export function resolveExePath(hub) {
  const candidates = [
    hub.trayExe,
    path.join(hub.deployDir, 'AgentCheckin.exe'),
    path.join(hub.deployDir, 'dist', 'AgentCheckin.exe')
  ].filter(Boolean)
  for (const item of candidates) {
    const full = path.resolve(item)
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return full
  }
  return null
}

export function getAutoStart(hub, runner = execFileSync) {
  const exe = resolveExePath(hub)
  if (process.platform !== 'win32') return { autoStart: false, autoStartAvailable: false }
  let enabled = false
  try {
    const out = String(runner('reg.exe', ['query', RUN_KEY, '/v', VALUE_NAME], {
      windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
    }))
    if (out.includes(VALUE_NAME)) {
      if (!exe) enabled = true
      else enabled = out.toLowerCase().includes(exe.toLowerCase())
    }
  } catch {
    enabled = false
  }
  return { autoStart: enabled, autoStartAvailable: Boolean(exe) }
}

export function setAutoStart(hub, enabled, runner = execFileSync) {
  check(process.platform === 'win32', '开机自启仅支持 Windows', 400)
  check(typeof enabled === 'boolean', 'autoStart 必须为布尔值', 400)
  const exe = resolveExePath(hub)
  if (enabled) {
    check(exe, '未找到 AgentCheckin.exe，请先编译或部署后再开启开机自启', 409, 'EXE_NOT_FOUND')
    runner('reg.exe', ['add', RUN_KEY, '/v', VALUE_NAME, '/t', 'REG_SZ', '/d', `"${exe}"`, '/f'], {
      windowsHide: true, stdio: 'ignore'
    })
  } else {
    try {
      runner('reg.exe', ['delete', RUN_KEY, '/v', VALUE_NAME, '/f'], {
        windowsHide: true, stdio: 'ignore'
      })
    } catch {
      // Already removed
    }
  }
  return getAutoStart(hub, runner)
}

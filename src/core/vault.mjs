import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { check, safeName } from './plugins.mjs'

function transform(trayExe, operation, input) {
  const native = trayExe && fs.existsSync(trayExe)
  check(native || process.platform === 'win32', 'DPAPI 需要 Windows', 503)
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $utf = New-Object System.Text.UTF8Encoding($false)
    [Console]::InputEncoding = $utf
    [Console]::OutputEncoding = $utf
    $inputText = [Console]::In.ReadToEnd()
    $entropy = $utf.GetBytes('agent-checkin-hub:vault:v1')
    if ('` + operation + `' -eq 'protect') {
      $bytes = [Security.Cryptography.ProtectedData]::Protect($utf.GetBytes($inputText), $entropy, 'CurrentUser')
      [Console]::Write([Convert]::ToBase64String($bytes))
    } else {
      $bytes = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($inputText), $entropy, 'CurrentUser')
      [Console]::Write($utf.GetString($bytes))
    }`
  return new Promise((resolve, reject) => {
    const child = spawn(native ? trayExe : 'powershell.exe',
      native ? ['--dpapi', operation] : ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 15000, stdio: ['pipe', 'pipe', 'ignore'] })
    const chunks = []
    const fail = () => reject(Object.assign(new Error('DPAPI 操作失败'), { status: 503, code: 'VAULT_ERROR' }))
    child.once('error', fail)
    child.stdout.on('data', chunk => chunks.push(chunk))
    child.once('close', code => code === 0 ? resolve(Buffer.concat(chunks).toString()) : fail())
    child.stdin.on('error', fail)
    child.stdin.end(input)
  })
}

export function createVault(dataDir, trayExe) {
  function file(plugin, id) {
    const root = path.join(dataDir, 'secrets')
    const dir = path.join(root, safeName(plugin))
    for (const folder of [root, dir]) {
      fs.mkdirSync(folder, { recursive: true })
      check(fs.lstatSync(folder).isDirectory())
    }
    const target = path.join(dir, safeName(id) + '.dpapi')
    check(!fs.existsSync(target) || fs.lstatSync(target).isFile())
    return target
  }
  return {
    async set(plugin, id, value) {
      const encrypted = (await transform(trayExe, 'protect', value)).trim()
      check(/^[\w+/]+=*$/.test(encrypted), 'DPAPI 密文无效', 503)
      const target = file(plugin, id)
      const temp = target + '.' + randomUUID()
      try {
        fs.writeFileSync(temp, encrypted, { flag: 'wx' })
        fs.renameSync(temp, target)
      } finally {
        fs.rmSync(temp, { force: true })
      }
    },
    get(plugin, id) {
      return transform(trayExe, 'unprotect', fs.readFileSync(file(plugin, id), 'utf8'))
    },
    delete(plugin, id) {
      fs.rmSync(file(plugin, id), { force: true })
    }
  }
}

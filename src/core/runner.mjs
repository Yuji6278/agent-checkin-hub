import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { check, object, safeFile, validEnvelope } from './plugins.mjs'

function command(plugin, deployDir, config) {
  const entry = safeFile(plugin.dir, plugin.runtime.entry)
  switch (plugin.runtime.type) {
    case 'exe': return [entry, []]
    case 'python': return ['python', [entry]]
    case 'electron-node': {
      const exe = config.exePath
      check(typeof exe === 'string' && path.isAbsolute(exe) && /\.exe$/i.test(exe) &&
        fs.existsSync(exe) && fs.statSync(exe).isFile(), '请配置有效的 Electron exePath')
      return [exe, [entry], { ...process.env, ELECTRON_RUN_AS_NODE: '1' }]
    }
    case 'node': {
      const node = path.join(deployDir, 'runtime/node/node.exe')
      return [fs.existsSync(node) ? node : process.execPath, [entry]]
    }
  }
}

export function redact(value, secrets = []) {
  function clean(text) {
    for (const secret of secrets) if (secret) text = text.replaceAll(secret, '***')
    return text
  }
  if (typeof value === 'string') return clean(value)
  if (Array.isArray(value)) return value.map(item => redact(item, secrets))
  if (value && typeof value === 'object') {
    const pairs = Object.entries(value).filter(([key]) =>
      !/token|secret|cookie|password|authorization|credential|^cred$|api[_-]?key/i.test(key))
    return Object.fromEntries(pairs.map(([k, v]) => [clean(k), redact(v, secrets)]))
  }
  return value
}

export async function runWorker(plugin, operation, options) {
  const { deployDir, dataDir, config = {}, accounts = [], payload = {}, signal, timeoutMs = 90000 } = options
  check(plugin.capabilities.includes(operation), '插件未声明此能力')
  check(!signal?.aborted, '执行超时', 504, 'timeout')
  const [exe, args, env] = command(plugin, deployDir, config)
  const work = path.join(dataDir, 'plugins', plugin.id)
  fs.mkdirSync(work, { recursive: true })
  const request = { protocolVersion: 1, requestId: randomUUID(), pluginId: plugin.id, operation,
    dataDir: work, config, accounts, payload }
  const inputSecrets = accounts.map(a => a.secret).filter(Boolean)
  if (operation === 'auth.configure') {
    for (const [k, v] of Object.entries(payload)) {
      if (typeof v !== 'string' || !/token|secret|password|cookie|cred/i.test(k)) continue
      inputSecrets.push(v)
      try {
        const parsed = JSON.parse(v)
        for (const inner of [parsed?.data?.content, parsed?.cred, parsed?.token, parsed?.value]) {
          if (typeof inner === 'string' && inner.length >= 6) inputSecrets.push(inner)
        }
      } catch {
        // Not JSON; raw string is already in inputSecrets.
      }
    }
  }
  const raw = await new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd: plugin.dir, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let failure
    const chunks = []
    const errChunks = []
    let size = 0
    let errSize = 0
    function stop(code) {
      failure ??= code
      child.kill('SIGKILL')
    }
    const abort = () => stop('timeout')
    const timer = setTimeout(abort, Math.min(timeoutMs, (plugin.limits?.timeoutSeconds ?? 600) * 1000))
    signal?.addEventListener('abort', abort, { once: true })
    child.stdin.on('error', () => stop('crashed'))
    child.once('error', () => { failure ??= 'runtime_error' })
    child.stdout.on('data', chunk => {
      size += chunk.length
      if (size > 1024 * 1024) stop('protocol_error')
      else chunks.push(chunk)
    })
    child.stderr.on('data', chunk => {
      if (errSize >= 4096) return
      const take = chunk.subarray(0, 4096 - errSize)
      errSize += take.length
      errChunks.push(take)
    })
    child.once('close', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (failure || code !== 0) {
        let message = failure === 'runtime_error' ? plugin.runtime.type + ' 运行时启动失败' : '插件执行失败'
        if (failure === 'timeout') {
          message = '插件执行超时'
        } else if (!failure && errChunks.length) {
          const detail = redact(Buffer.concat(errChunks).toString('utf8'), inputSecrets)
            .split(/\r?\n/).map(line => line.trim()).find(Boolean)
          if (detail) message = detail.slice(0, 240)
        }
        reject(Object.assign(new Error(message), { status: failure === 'timeout' ? 504 : 502, code: failure ?? 'crashed' }))
      } else resolve(Buffer.concat(chunks))
    })
    child.stdin.end(JSON.stringify(request))
  })
  let result
  try {
    result = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(raw))
  } catch {
    check(false, '插件输出无效', 502, 'protocol_error')
  }
  check(validEnvelope(result) && result.requestId === request.requestId &&
    result.pluginId === plugin.id && result.operation === operation &&
    result.accounts.every(a => a.auth.alive === ['alive', 'expiring'].includes(a.auth.status) &&
      new Set(a.targets.map(t => t.targetId)).size === a.targets.length), '插件信封无效', 502, 'protocol_error')
  const { secretToStore, maskedSecret } = result.details ?? {}
  const secrets = accounts.map(a => a.secret).filter(Boolean)
  if (operation === 'auth.configure') {
    check(secretToStore == null || typeof secretToStore === 'string')
    secrets.push(secretToStore, ...Object.entries(payload).filter(([k, v]) =>
      typeof v === 'string' && /token|secret|password|cookie|cred/i.test(k)).map(([, v]) => v))
  }
  const safe = { ...result, details: redact(result.details, secrets),
    coverage: { ...result.coverage, warning: redact(result.coverage.warning, secrets) },
    accounts: result.accounts.map(a => ({
      accountId: a.accountId, label: redact(a.label, secrets), source: a.source,
      ...(object(a.meta) ? { meta: redact(a.meta, secrets) } : {}),
      auth: { ...redact(a.auth, secrets), alive: a.auth.alive, status: a.auth.status },
      targets: a.targets.map(t => ({ ...redact(t, secrets), targetId: t.targetId, status: t.status }))
    })) }
  const sensitiveId = value => value && secrets.some(s => s && (s === value || s.length >= 6 && value.includes(s)))
  check(!safe.accounts.some(a => sensitiveId(a.accountId) || sensitiveId(a.source) ||
    a.targets.some(t => sensitiveId(t.targetId))), '返回标识无效', 502, 'protocol_error')
  if (operation === 'auth.configure') {
    safe.details ??= {}
    safe.details.secretToStore = secretToStore
    safe.details.maskedSecret = secretToStore ? (typeof maskedSecret === 'string' &&
      maskedSecret.includes('***') && !maskedSecret.includes(secretToStore) ? maskedSecret : '***') : null
  }
  return safe
}

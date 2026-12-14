import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { deployRoot, validatePlugin, check } from '../core/plugins.mjs'
import { runWorker } from '../core/runner.mjs'
import { Hub } from '../core/hub.mjs'

async function offline(plugin) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-checkin-'))
  const passed = []
  const run = (mode, payload = {}, timeoutMs = 5000) => runWorker(plugin, 'checkin.run', {
    deployDir: deployRoot, dataDir, payload, timeoutMs, config: { offline: true },
    accounts: [{ id: 'offline', label: 'Test', secret: 'demo-' + mode }]
  })
  try {
    for (const [mode, statuses] of Object.entries({
      ok: ['claimed', 'already_signed'], partial: ['claimed', 'failed'],
      403: ['failed', 'already_signed'], expired: ['auth_required', 'auth_required']
    })) {
      const response = await run(mode)
      assert.equal(response.coverage.complete, true)
      assert.equal(response.accounts[0].auth.alive, mode !== 'expired')
      assert.deepEqual(response.accounts[0].targets.map(t => t.status), statuses)
      assert(!JSON.stringify(response).includes('demo-' + mode))
      passed.push(mode)
    }
    await assert.rejects(run('crash'), { code: 'crashed' })
    passed.push('crash')
    await assert.rejects(run('timeout', {}, 500), { code: 'timeout' })
    passed.push('timeout')
    const skipped = await run('ok', { skipAlreadyDoneTargets: ['offline:daily-main', 'offline:daily-bonus'] })
    assert.deepEqual(skipped.accounts[0].targets.map(t => t.status), ['skipped_done_today', 'skipped_done_today'])
    passed.push('skipAlreadyDone')
    const configured = await runWorker(plugin, 'auth.configure', {
      deployDir: deployRoot, dataDir, config: { offline: true }, payload: { alias: 'Test', token: 'demo-ok' }
    })
    assert.equal(configured.details.secretToStore, 'demo-ok')
    delete configured.details.secretToStore
    assert(!JSON.stringify(configured).includes('demo-ok'))
    passed.push('redaction')
    return { id: plugin.id, passed }
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 })
  }
}

export async function main() {
  const { positionals: [group, action, target], values } = parseArgs({ allowPositionals: true, options: {
    offline: { type: 'boolean' }, overwrite: { type: 'boolean' },
    'deploy-dir': { type: 'string' }, 'data-dir': { type: 'string' }
  } })
  check(group === 'plugin' && ['list','validate','test','install'].includes(action), '用法 plugin list|validate|test|install')
  if (action === 'validate' || action === 'test') {
    const plugin = validatePlugin(path.resolve(target))
    if (action === 'validate') return { valid: true, id: plugin.id, version: plugin.version }
    check(values.offline, '测试需要 --offline')
    return offline(plugin)
  }
  const hub = new Hub({ deployDir: values['deploy-dir'], dataDir: values['data-dir'] })
  try {
    if (action === 'list') return hub.list().map(({ id, name, version, enabled }) => ({ id, name, version, enabled }))
    const { plugin, action: result } = hub.install(path.resolve(target), values.overwrite)
    return { id: plugin.id, version: plugin.version, action: result, enabled: plugin.enabled }
  } finally {
    hub.db.close()
  }
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await main()))
  } catch (error) {
    console.error(error.status ? error.message : '命令执行失败，请检查输入或离线场景')
    process.exitCode = 1
  }
}

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const deployRoot = path.resolve(import.meta.dirname, '../..')
export const dataRoot = path.join(process.env.LOCALAPPDATA || os.homedir(), 'AgentCheckin')
export const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/
export const object = value => !!value && typeof value === 'object' && !Array.isArray(value)

export function check(condition, message = '参数无效', status = 400, code = 'INVALID_INPUT') {
  if (!condition) throw Object.assign(new Error(message), { status, code })
}

// The frozen schemas use only this subset of JSON Schema.
function validator(name) {
  const schema = JSON.parse(fs.readFileSync(path.join(deployRoot, 'contracts', name + '.schema.json')))
  function matches(value, rule) {
    const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
    if (rule.type === 'integer') return Number.isInteger(value) &&
      value >= (rule.minimum ?? -Infinity) && value <= (rule.maximum ?? Infinity)
    if (rule.type && ![rule.type].flat().includes(type)) return false
    if ('const' in rule && value !== rule.const) return false
    if (rule.enum && !rule.enum.includes(value)) return false
    if (type === 'string') return value.length >= (rule.minLength ?? 0) &&
      value.length <= (rule.maxLength ?? Infinity) && (!rule.pattern || new RegExp(rule.pattern).test(value))
    if (type === 'array') return value.length >= (rule.minItems ?? 0) &&
      (!rule.items || value.every(item => matches(item, rule.items)))
    if (type === 'object') return (rule.required ?? []).every(key => Object.hasOwn(value, key)) &&
      Object.entries(rule.properties ?? {}).every(([key, sub]) => !Object.hasOwn(value, key) || matches(value[key], sub))
    return true
  }
  return value => matches(value, schema)
}
const validManifest = validator('manifest')
export const validEnvelope = validator('envelope')

export function safeName(name) {
  check(typeof name === 'string' && name && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name) &&
    !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(name), '文件名无效')
  return name
}

export function safeFile(root, relative) {
  let file = root
  check(fs.lstatSync(root).isDirectory(), '目录无效')
  for (const part of relative.split(/[\\/]/)) {
    file = path.join(file, safeName(part))
    check(!fs.lstatSync(file).isSymbolicLink(), '禁止符号链接')
  }
  check(fs.statSync(file).isFile(), '文件无效')
  return file
}

export function validatePlugin(dir, matchId = true) {
  try {
    const file = safeFile(dir, 'plugin.json')
    check(fs.statSync(file).size <= 256 * 1024)
    const m = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    check(validManifest(m), '插件清单不符合 v1 规范')
    safeName(m.id)
    check(!matchId || path.basename(dir) === m.id, '插件目录与 ID 不一致')
    safeFile(dir, m.runtime.entry)
    if (m.icon) safeFile(dir, m.icon)
    safeFile(dir, 'README.md')
    new Intl.DateTimeFormat('en', { timeZone: m.schedule?.timeZone })
    const routes = m.externalData?.routes ?? []
    for (const key of ['path', 'id']) check(new Set(routes.map(r => r[key])).size === routes.length)
    for (const link of m.authUi?.links ?? []) check(['http:', 'https:'].includes(new URL(link.url).protocol))
    return { ...m, dir }
  } catch (error) {
    if (error.status) throw error
    check(false, '插件文件缺失或格式无效')
  }
}

export function scanPlugins(deployDir) {
  const root = path.join(deployDir, 'plugins')
  fs.mkdirSync(root, { recursive: true })
  check(fs.lstatSync(root).isDirectory())
  const plugins = new Map()
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    try {
      const plugin = validatePlugin(path.join(root, entry.name))
      plugins.set(plugin.id, plugin)
    } catch {
      // A malformed package must not prevent startup of the other plugins.
    }
  }
  return plugins
}

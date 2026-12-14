import fs from 'node:fs'
import path from 'node:path'
import { crc32, inflateRawSync } from 'node:zlib'
import { check, safeName, validatePlugin } from './plugins.mjs'

export const maxBytes = 20 * 1024 * 1024

// Windows can retain the worker's working-directory handle briefly after exit.
function renameDirectory(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to)
      return
    } catch (error) {
      if (attempt === 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (attempt + 1))
    }
  }
}

function extract(zip, dir) {
  const u16 = offset => zip.readUInt16LE(offset)
  const u32 = offset => zip.readUInt32LE(offset)
  const end = zip.lastIndexOf(Buffer.from('504b0506', 'hex'))
  check(end >= 0 && end + 22 + u16(end + 20) === zip.length && !u32(end + 4))
  const count = u16(end + 10)
  let pos = u32(end + 16)
  check(count === u16(end + 8) && count <= 4096 && pos + u32(end + 12) === end)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let total = 0
  for (let i = 0; i < count; i++) {
    check(u32(pos) === 0x02014b50 && !(u16(pos + 8) & 1))
    const mode = u32(pos + 38)
    check([0, 4, 8].includes(mode >>> 28) && !(mode & 0x400), '禁止链接和特殊文件')
    const method = u16(pos + 10)
    const size = u32(pos + 24)
    const compressed = u32(pos + 20)
    total += size
    check(total <= maxBytes && [0, 8].includes(method), '解压体积超限或压缩方式无效')
    const local = u32(pos + 42)
    check(u32(local) === 0x04034b50 && u16(local + 8) === method && !(u16(local + 6) & 1))
    const name = zip.subarray(pos + 46, pos + 46 + u16(pos + 28))
    check(zip.subarray(local + 30, local + 30 + u16(local + 26)).equals(name))
    const start = local + 30 + name.length + u16(local + 28)
    check(start + compressed <= u32(end + 16))
    const relative = decoder.decode(name).replaceAll('\\', '/')
    const file = path.join(dir, ...relative.replace(/\/$/, '').split('/').map(safeName))
    const bytes = zip.subarray(start, start + compressed)
    const data = method === 8 ? inflateRawSync(bytes, { maxOutputLength: size || 1 }) : bytes
    check(data.length === size && crc32(data) === u32(pos + 16))
    if (relative.endsWith('/')) fs.mkdirSync(file, { recursive: true })
    else {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, data, { flag: 'wx' })
    }
    pos += 46 + name.length + u16(pos + 30) + u16(pos + 32)
  }
  check(pos === end)
}

function copyFolder(source, destination) {
  let total = 0
  let count = 0
  function copy(from, to) {
    for (const name of fs.readdirSync(from)) {
      const file = path.join(from, safeName(name))
      const target = path.join(to, name)
      const stat = fs.lstatSync(file)
      check(++count <= 4096 && (stat.isFile() || stat.isDirectory()))
      if (stat.isDirectory()) {
        fs.mkdirSync(target)
        copy(file, target)
      } else {
        total += stat.size
        check(total <= maxBytes, '插件超过 20 MB')
        fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL)
      }
    }
  }
  copy(source, destination)
}

export function installPlugin(deployDir, source, overwrite = false, beforeReplace = () => {}) {
  const root = path.join(deployDir, 'plugins')
  fs.mkdirSync(root, { recursive: true })
  check(fs.lstatSync(root).isDirectory())
  const temp = fs.mkdtempSync(path.join(root, '.install-'))
  let keepBackup = false
  try {
    let dir = path.join(temp, 'new')
    fs.mkdirSync(dir)
    if (!Buffer.isBuffer(source) && fs.lstatSync(source).isDirectory()) {
      const relative = path.relative(fs.realpathSync(source), fs.realpathSync(temp))
      check(relative.startsWith('..' + path.sep) || path.isAbsolute(relative), '安装源不能包含安装目录')
      copyFolder(source, dir)
    } else {
      if (!Buffer.isBuffer(source)) {
        const stat = fs.lstatSync(source)
        check(stat.isFile() && stat.size <= maxBytes)
        source = fs.readFileSync(source)
      }
      check(source.length <= maxBytes, '插件超过 20 MB')
      extract(source, dir)
    }
    if (!fs.existsSync(path.join(dir, 'plugin.json'))) {
      const entries = fs.readdirSync(dir)
      check(entries.length === 1)
      dir = path.join(dir, entries[0])
    }
    const plugin = validatePlugin(dir, false)
    const dest = path.join(root, plugin.id)
    const backup = path.join(temp, 'old')
    const exists = fs.existsSync(dest)
    if (exists) {
      const old = validatePlugin(dest)
      if (!overwrite) throw Object.assign(new Error('插件已存在'), {
        status: 409, code: 'PLUGIN_CONFLICT', conflict: true, pluginId: plugin.id,
        existingVersion: old.version, incomingVersion: plugin.version
      })
    }
    beforeReplace(plugin.id)
    if (exists) renameDirectory(dest, backup)
    try {
      renameDirectory(dir, dest)
    } catch (error) {
      if (exists) {
        keepBackup = true
        renameDirectory(backup, dest)
        keepBackup = false
      }
      throw error
    }
    return { plugin: { ...plugin, dir: dest }, action: exists ? 'upgraded' : 'installed' }
  } catch (error) {
    if (error.status) throw error
    check(false, '插件包无效或无法安装')
  } finally {
    if (!keepBackup) fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

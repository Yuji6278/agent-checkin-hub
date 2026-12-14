import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { check } from './plugins.mjs'

const run = promisify(execFile)
const dialog = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$initial = $env:HUB_INITIAL
if ($initial -and [IO.File]::Exists($initial)) { $initial = [IO.Path]::GetDirectoryName($initial) }
if ($env:HUB_MODE -eq 'file') {
  $d = New-Object System.Windows.Forms.OpenFileDialog
  $d.Title = $env:HUB_TITLE
  $d.Filter = $env:HUB_FILTER
  if ($initial) { $d.InitialDirectory = $initial }
} else {
  $d = New-Object System.Windows.Forms.FolderBrowserDialog
  $d.Description = $env:HUB_TITLE
  if ($initial) { $d.SelectedPath = $initial }
}
try {
  if ($d.ShowDialog() -eq [Windows.Forms.DialogResult]::OK) {
    if ($env:HUB_MODE -eq 'file') { [Console]::Write($d.FileName) }
    else { [Console]::Write($d.SelectedPath) }
  }
} finally { $d.Dispose() }`

export async function pickPath(hub, { mode, accept = '', title = '', initialPath = '' }, execute = run) {
  check(['file', 'folder'].includes(mode))
  check([accept, title, initialPath].every(v => typeof v === 'string' && !v.includes('\0')) &&
    accept.length <= 256 && title.length <= 512 && initialPath.length <= 8192)
  const extensions = accept.split(',').map(s => s.trim()).filter(Boolean)
  check(extensions.every(s => /^\.[a-z0-9._-]+$/i.test(s)), '扩展名格式无效')
  const mask = extensions.map(s => '*' + s).join(';')
  const filter = (mask ? `匹配文件 (${mask})|${mask}|` : '') + '所有文件 (*.*)|*.*'
  const options = { windowsHide: true, timeout: 120000, signal: hub.shutdown.signal, encoding: 'utf8' }
  let exe = hub.trayExe, args
  if (exe) {
    args = ['--pick-' + mode, '--filter', filter]
    if (title) args.push('--title', title)
    if (initialPath) args.push('--initial', initialPath)
  } else {
    check(process.platform === 'win32', '需要 Windows 文件选择器', 501, 'UNSUPPORTED')
    exe = 'powershell.exe'
    args = ['-NoProfile', '-NonInteractive', '-STA', '-Command', dialog]
    options.env = { ...process.env, HUB_MODE: mode, HUB_FILTER: filter, HUB_TITLE: title, HUB_INITIAL: initialPath }
  }
  try {
    const { stdout } = await execute(exe, args, options)
    const selected = stdout.trim()
    return { path: selected || null, cancelled: !selected }
  } catch (error) {
    if (error.killed) check(false, '路径选择超时', 504, 'TIMEOUT')
    check(false, '无法打开路径选择器', 502, 'PICK_FAILED')
  }
}

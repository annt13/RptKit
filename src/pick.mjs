// The Windows "open file" dialog for a schema. The page's own file input gives no path, and a report stores one.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { t } from './lang.mjs'

// A hidden topmost window owns the dialog, or it would open behind Orca. The path travels as base64
// because the console's code page would lose Vietnamese letters. PowerShell is not DPI aware, so Windows
// would stretch the dialog and blur it: -4 is "per monitor, version 2", set before the first window.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -Namespace Rpt -Name Dpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);'
  [void][Rpt.Dpi]::SetProcessDpiAwarenessContext([IntPtr](-4))
} catch { } # an older Windows shows it blurred
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; FormBorderStyle = 'None'; StartPosition = 'CenterScreen'; Width = 1; Height = 1 }
$owner.Show(); $owner.Activate()
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = $env:RPT_PICK_TITLE
$dialog.Filter = $env:RPT_PICK_FILTER
if ($env:RPT_PICK_DIR) { $dialog.InitialDirectory = $env:RPT_PICK_DIR }
if ($dialog.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dialog.FileName))) }
$owner.Dispose()
`
const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe')

function show(near) {
  const folder = near.map((path) => dirname(path)).find((path) => path !== '.' && existsSync(path)) ?? ''
  const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-STA', '-Command', SCRIPT], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, RPT_PICK_TITLE: t('Chọn file schema', 'Choose a schema file'), RPT_PICK_FILTER: `${t('File schema', 'Schema files')} (*.xsd;*.xml)|*.xsd;*.xml`, RPT_PICK_DIR: folder }
  })
  let out = '', err = ''
  child.stdout.on('data', (d) => (out += d))
  child.stderr.on('data', (d) => (err += d))
  const done = new Promise((resolve) => {
    const failed = (why) => ({ error: t(`Không mở được hộp chọn file: ${why}`, `Could not open the file dialog: ${why}`) })
    child.on('error', (e) => resolve(failed(e.message)))
    child.on('close', (code) => resolve(code && !child.killed ? failed(err.trim().slice(0, 300) || t(`mã ${code}`, `code ${code}`)) : { path: out ? Buffer.from(out, 'base64').toString('utf8') : null }))
  })
  return { child, done }
}

/** One dialog at a time. A person may take minutes and one Orca request may not, so `wait` is asked again. */
export function createPicker() {
  let open = null
  let next = 0
  return {
    /** `near`: files whose folder to start in; the first that exists is used. */
    start(near = []) {
      open?.child.kill() // asked again, or left over from a closed tab
      open = { id: ++next, ...show(near.filter((p) => typeof p === 'string' && p)) }
      return { pick: open.id }
    },
    async wait(id, ms = 20_000) {
      const mine = open
      if (mine?.id !== id) return { path: null }
      let timer
      const answer = await Promise.race([mine.done, new Promise((r) => { timer = setTimeout(r, ms, { waiting: true }) })])
      clearTimeout(timer)
      return answer
    },
    stop() { open?.child.kill(); open = null }
  }
}

// The real Windows dialog, driven through UI Automation. It shows on screen for a few seconds.
// node test/pick.mjs
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPicker } from '../src/pick.mjs'
import { setLang } from '../src/lang.mjs'

// The messages checked below are the Vietnamese ones.
setLang('vi')

const dir = mkdtempSync(join(tmpdir(), 'rptpick-')), file = join(dir, 'sơ đồ dược.xsd')
writeFileSync(file, '<x/>')
let failed = 0
const check = (what, ok, why = '') => { if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : why) }
/** Finds the dialog; types `name` and opens it, or cancels. Prints whether it is above other windows. */
const drive = (name) => execFileSync('powershell', ['-NoProfile', '-STA', '-Command', `
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i); [DllImport("user32.dll")] public static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h); [DllImport("user32.dll")] public static extern int GetAwarenessFromDpiAwarenessContext(IntPtr c); [DllImport("user32.dll")] public static extern int GetDpiForWindow(IntPtr h); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, string l); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l); [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h, int i); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);'
$h = [IntPtr]::Zero
for ($i = 0; $i -lt 60 -and $h -eq [IntPtr]::Zero; $i++) { Start-Sleep -Milliseconds 250; $h = [W.U]::FindWindowEx([IntPtr]::Zero, [IntPtr]::Zero, '#32770', $env:T_TITLE) }
if ($h -eq [IntPtr]::Zero) { 'none'; exit }
Start-Sleep -Milliseconds 1200
$top = ([W.U]::GetWindowLong($h, -20) -band 8) -ne 0
$listed = [Windows.Automation.AutomationElement]::FromHandle($h).FindFirst('Descendants', (New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::ListItem)))
"awareness=$([W.U]::GetAwarenessFromDpiAwarenessContext([W.U]::GetWindowDpiAwarenessContext($h))) dpi=$([W.U]::GetDpiForWindow($h)) top=$top foreground=$([W.U]::GetForegroundWindow() -eq $h) listed=$($null -ne $listed)"
if ($env:T_NAME) {
  $combo = [W.U]::GetDlgItem($h, 0x47c)
  $edit = [W.U]::FindWindowEx([W.U]::FindWindowEx($combo, [IntPtr]::Zero, 'ComboBox', $null), [IntPtr]::Zero, 'Edit', $null)
  [void][W.U]::SendMessage($edit, 0xC, [IntPtr]::Zero, $env:T_NAME)
  [void][W.U]::PostMessage($h, 0x111, [IntPtr]1, [IntPtr]::Zero)
} else { [void][W.U]::PostMessage($h, 0x111, [IntPtr]2, [IntPtr]::Zero) }
`], { env: { ...process.env, T_TITLE: 'Chọn file schema', T_NAME: name }, encoding: 'utf8', timeout: 40_000 }).trim()

const picker = createPicker()
try {
  let { pick } = picker.start(['Z:\\khong co\\a.xsd', join(dir, 'cu.xsd')])
  check('a short wait says so', (await picker.wait(pick, 50)).waiting === true)
  let seen = drive('sơ đồ dược.xsd'); console.log('    ', seen)
  check('the dialog is above other windows', /top=True/.test(seen), seen)
  check('Windows does not stretch it, which blurs', /awareness=2/.test(seen), seen)
  // Only the name is typed, so the path is right only if the dialog began in the folder asked for.
  let answer = await picker.wait(pick, 10_000)
  check('the full path comes back, letters intact', answer.path === file, JSON.stringify(answer))
  ;({ pick } = picker.start([file]))
  seen = drive(''); answer = await picker.wait(pick, 10_000)
  check('closing it gives no path', answer.path === null, JSON.stringify(answer))
  const old = picker.start([file]).pick
  ;({ pick } = picker.start([file]))
  check('an older dialog is given up', (await picker.wait(old, 1000)).path === null)
  picker.stop()
} finally {
  picker.stop()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
process.exitCode = failed ? 1 : 0

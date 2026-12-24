// The plugin ships the C# source of rpt-host.exe, not the program: it is compiled on first use, outside
// the plugin's folder (Orca checks that its files have not changed), once for each version of the source.
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { t } from './lang.mjs'

const source = fileURLToPath(new URL('../host/', import.meta.url))
const windir = process.env.SystemRoot ?? 'C:\\Windows'
const powershell = join(windir, 'System32\\WindowsPowerShell\\v1.0\\powershell.exe')

function target() {
  const hash = createHash('sha256')
  for (const name of readdirSync(source).filter((n) => /\.(cs|ps1)$/.test(n)).sort()) hash.update(name).update(readFileSync(join(source, name)))
  const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
  return join(local, 'RptKit', 'host', hash.digest('hex').slice(0, 16), 'rpt-host.exe')
}

async function build(exe) {
  // Built under another name and then renamed, so a half-written program is never started.
  const dir = dirname(exe), temp = join(dir, `${randomUUID()}.exe`)
  try {
    await mkdir(dir, { recursive: true })
    await new Promise((resolve, reject) => {
      execFile(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(source, 'build.ps1'), '-Out', temp],
        // The compiler writes temporary files; a stripped environment would send them to C:\Windows.
        { windowsHide: true, timeout: 120_000,
          env: { ...process.env, windir, TEMP: dir, TMP: dir } },
        (error, stdout, stderr) => error ? reject(new Error(`${stderr}\n${stdout}`.trim().slice(0, 1000) || error.message)) : resolve())
    })
    // The editor and the MCP server may build at the same time: the first one's program stays.
    await rename(temp, exe).catch((e) => { if (!existsSync(exe)) throw e })
  } catch (e) {
    throw new Error(t(`Không biên dịch được rpt-host.exe. ${e.message}`, `Could not build rpt-host.exe. ${e.message}`))
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
}

let building = null
/** The path of rpt-host.exe, compiling it first when it is not there. */
export async function hostExe() {
  if (process.platform !== 'win32') throw new Error(t('Crystal Reports chỉ chạy trên Windows.', 'Crystal Reports runs on Windows only.'))
  const exe = target()
  if (!existsSync(exe)) {
    building ??= build(exe).finally(() => { building = null })
    await building
  }
  return exe
}

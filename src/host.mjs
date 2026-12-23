// One bin/rpt-host.exe behind stdin/stdout, shared by the editor's worker, the batch engine and the MCP server.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { getLang, t } from './lang.mjs'

export const exe = fileURLToPath(new URL('../bin/rpt-host.exe', import.meta.url))

/** One rpt-host.exe, started on first use and again after it stops. */
export class Host {
  child = null
  nextId = 0
  waiting = new Map()

  /** `env`: extra variables, such as a private TEMP for the host's working copies. */
  constructor({ env } = {}) {
    this.env = env
  }

  start(log) {
    if (process.platform !== 'win32') throw new Error(t('Crystal Reports chỉ chạy trên Windows.', 'Crystal Reports runs on Windows only.'))
    if (!existsSync(exe)) throw new Error(t('Thiếu bin/rpt-host.exe. Chạy host/build.ps1.', 'bin/rpt-host.exe is missing. Run host/build.ps1.'))
    const child = spawn(exe, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...this.env } })
    this.child = child
    createInterface({ input: child.stdout }).on('line', (line) => {
      const message = JSON.parse(line)
      this.waiting.get(message.id)?.(message)
      this.waiting.delete(message.id)
    })
    child.stderr.on('data', (d) => log(String(d).slice(0, 2000)))
    child.stdin.on('error', () => {})
    const ended = (why) => {
      if (this.child !== child) return
      this.child = null
      for (const done of this.waiting.values()) done({ error: t(`Crystal dừng đột ngột (${why}). Kiểm tra Crystal runtime 64-bit.`, `Crystal stopped unexpectedly (${why}). Check the 64-bit Crystal runtime.`), crashed: true })
      this.waiting.clear()
    }
    child.on('error', (e) => ended(e.message))
    child.on('exit', (code) => ended(t(`mã ${code}`, `code ${code}`)))
  }

  send(log, cmd, args, timeoutMs = 0) {
    if (!this.child) this.start(log)
    const child = this.child
    return new Promise((resolve) => {
      const id = ++this.nextId
      const timer = timeoutMs && setTimeout(() => child.kill(), timeoutMs)
      this.waiting.set(id, (message) => { clearTimeout(timer); resolve(message) })
      child.stdin.write(`${JSON.stringify({ ...args, id, cmd, lang: getLang() })}\n`)
    })
  }

  async stop() {
    const child = this.child
    this.child = null
    if (!child) return
    const gone = new Promise((r) => child.once('exit', r))
    child.stdin.end()
    await Promise.race([gone, new Promise((r) => setTimeout(r, 1500))])
    child.kill()
  }
}

// One rpt-host.exe behind stdin/stdout, shared by the editor's worker, the batch engine and the MCP server.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { hostExe } from './build.mjs'
import { getLang, t } from './lang.mjs'

/** One rpt-host.exe, started on first use and again after it stops. */
export class Host {
  child = null
  nextId = 0
  stops = 0
  waiting = new Map()

  /** `env`: extra variables, such as a private TEMP for the host's working copies. */
  constructor({ env } = {}) {
    this.env = env
  }

  start(exe, log) {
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

  async send(log, cmd, args, timeoutMs = 0) {
    if (!this.child) {
      const stops = this.stops
      const exe = await hostExe()
      // Stopped while the program was being built: starting it now would leave it running.
      if (stops !== this.stops) return { error: t('Crystal đã dừng.', 'Crystal was stopped.'), crashed: true }
      if (!this.child) this.start(exe, log)
    }
    const child = this.child
    return new Promise((resolve) => {
      const id = ++this.nextId
      const timer = timeoutMs && setTimeout(() => child.kill(), timeoutMs)
      this.waiting.set(id, (message) => { clearTimeout(timer); resolve(message) })
      child.stdin.write(`${JSON.stringify({ ...args, id, cmd, lang: getLang() })}\n`)
    })
  }

  async stop() {
    this.stops++
    const child = this.child
    this.child = null
    if (!child) return
    const gone = new Promise((r) => child.once('exit', r))
    child.stdin.end()
    await Promise.race([gone, new Promise((r) => setTimeout(r, 1500))])
    child.kill()
  }
}

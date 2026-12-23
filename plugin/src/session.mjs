// One report opened from a path: edit, check, and save without ever leaving a half-written or
// silently damaged file behind. Used by the MCP server and the batch engine; the editor does not
// use it, because Orca owns the editor's file.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { hashOf } from './backups.mjs'
import { Host } from './host.mjs'
import { t } from './lang.mjs'

const TIMEOUT = 120_000

const OWNER = 'crystal-editor-owner.json'
/** A temporary folder that says which process it belongs to, so a later run can tell a leftover. */
export function ownedTempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  writeFileSync(join(dir, OWNER), JSON.stringify({ app: 'crystal-report-editor', pid: process.pid }))
  return dir
}
const alive = (pid) => {
  try { process.kill(pid, 0); return true } catch (e) { return e.code !== 'ESRCH' }
}
/**
 * Removes the working folders a killed process left: they hold copies of reports. Only folders
 * carrying our own mark, and only once that process is gone; anything else stays.
 */
export function sweepWorkspaces() {
  let names = []
  try { names = readdirSync(tmpdir()).filter((n) => /^orca-rpt-(ai-)?\w{6}$/.test(n)) } catch { return }
  for (const name of names) {
    const dir = join(tmpdir(), name)
    try {
      const owner = JSON.parse(readFileSync(join(dir, OWNER), 'utf8'))
      if (owner.app === 'crystal-report-editor' && Number.isInteger(owner.pid) && owner.pid > 0 && !alive(owner.pid)) rmSync(dir, { recursive: true, force: true })
    } catch { /* no mark, or in use: not ours to remove */ }
  }
}

/** A folder for working copies, and hosts that keep their own temporary files inside it. */
export function createWorkspace() {
  const dir = ownedTempDir('orca-rpt-ai-')
  return {
    dir,
    host: () => new Host({ env: { TEMP: dir, TMP: dir } }),
    temp: (type = 'rpt') => join(dir, `${randomUUID()}.${type}`),
    remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

/** Crystal's messages name our temporary files and quote whole formulas; only the reason is worth reading. */
export const tidy = (message) => String(message)
  .replace(/Error in File [^\r\n]*[\r\n]*/g, '')
  .replace(/Error in formula [^\r\n]*:\s*\r?\n'[\s\S]*'\s*\r?\n/g, t('Lỗi công thức: ', 'Formula error: '))
  .replace(/\s*Details: errorKind\S*/g, '')
  .replace(/[A-Za-z]:\\[^\r\n:]*orca-rpt[^\r\n:]*/g, 'report')
  .trim()

/**
 * Takes server, database and user names out of a message: Crystal and the drivers may quote them,
 * and what an AI client reads leaves this machine.
 */
export function hideSources(message, secrets = []) {
  let out = String(message).replace(/\b(DSN|DBQ|Server|Data Source|Initial Catalog|Database|UID|User ID|PWD|Password)\s*=\s*(\{[^}]*\}|[^;'"\r\n]*)/gi, '$1=***')
  for (const s of [...secrets].sort((a, b) => b.length - a.length)) out = out.replaceAll(s, '***')
  return out
}

/** What names a model's database connections. */
export function sourceNames(model) {
  return (model?.data?.tables ?? []).filter((t) => !t.xml).flatMap((t) => [t.conn?.server, t.conn?.database, t.conn?.user]).filter((s) => s && s.length >= 3)
}

export async function ask(host, cmd, args, timeoutMs = TIMEOUT) {
  const answer = await host.send(() => {}, cmd, args, timeoutMs)
  if (answer.crashed || answer.gone) throw Object.assign(new Error(answer.crashed ? tidy(answer.error) : t('Report không còn mở trong Crystal.', 'The report is no longer open in Crystal.')), { lost: true })
  if (answer.error) throw new Error(tidy(answer.error))
  return answer.result
}

/** Replaces `target` in one step, and only while it still holds what `expected` hashes to. */
export async function replaceFile(target, bytes, expected) {
  // Beside the target: a rename is atomic only within one volume.
  const temp = join(dirname(target), `~${randomUUID()}.orca-tmp`)
  try {
    const file = await open(temp, 'wx')
    try {
      await file.writeFile(bytes)
      await file.sync()
    } finally {
      await file.close()
    }
    for (let attempt = 0; ; attempt++) {
      if (hashOf(await readFile(target)) !== expected) throw new Error(t('File đã đổi trên đĩa sau khi mở, nên không ghi đè.', 'The file changed on disk after it was opened, so it was not overwritten.'))
      try {
        await rename(temp, target)
        return
      } catch (e) {
        // Virus scanners and indexers hold new files for a moment.
        if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw new Error(t(`Không ghi được file (chỉ đọc hoặc đang bị chương trình khác giữ): ${e.code ?? e.message}`, `Could not write the file (it is read-only or held by another program): ${e.code ?? e.message}`))
        await new Promise((r) => setTimeout(r, 100 * (attempt + 1)))
      }
    }
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
}

export async function isReadOnly(path) {
  return ((await stat(path)).mode & 0o200) === 0
}

// ---- comparing what the report holds with what a saved copy of it holds ----

const byName = (list) => new Map(list.map((x) => [x.name, x]))
// The host words these in the language of each command, which may change between two reads: only
// whether they are there is compared.
const unworded = (key, value) => (key === 'locked' || key === 'fixed' ? !!value : value)
const text = (value) => JSON.stringify(value, unworded)

/** Every difference as "part:name:property" with both values. */
function differences(live, saved) {
  const out = new Map()
  const add = (key, a, b) => out.set(key, text([a ?? null, b ?? null]))
  for (const part of ['objects', 'sections', 'formulas']) {
    const a = byName(live[part]), b = byName(saved[part])
    for (const name of new Set([...a.keys(), ...b.keys()])) {
      const x = a.get(name), y = b.get(name)
      if (!x || !y) { add(`${part}:${name}`, !!x, !!y); continue }
      for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
        // Crystal counts the uses of a formula again when it opens a report.
        if (part === 'formulas' && key === 'used') continue
        if (text({ [key]: x[key] }) !== text({ [key]: y[key] })) add(`${part}:${name}:${key}`, x[key], y[key])
      }
    }
  }
  for (const key of ['fields', 'width', 'height', 'margins', 'page']) if (JSON.stringify(live[key]) !== JSON.stringify(saved[key])) add(key, live[key], saved[key])
  for (const key of new Set([...Object.keys(live.data), ...Object.keys(saved.data)])) if (text({ [key]: live.data[key] }) !== text({ [key]: saved.data[key] })) add(`data:${key}`, live.data[key], saved.data[key])
  return out
}
/**
 * What the saved copy lost, leaving out what an untouched copy does too. Only the very same change
 * of value is excused: an edit to a property that Crystal also rewrites by itself must not hide.
 */
export function unexplained(live, again, first, second) {
  const noise = differences(first, second)
  return [...differences(live, again)].filter(([key, values]) => noise.get(key) !== values).map(([key]) => key)
}

export class Session {
  revision = 0
  scopes = new Set([''])
  secrets = new Set() // connection names seen in this report, to keep out of messages

  static async open(path, { host, workspace, backups }) {
    const session = new Session()
    Object.assign(session, { host, workspace, backups, id: randomUUID() })
    session.path = await realpath(path)
    session.original = await readFile(session.path)
    session.hash = hashOf(session.original)
    await session.load(session.id, session.original)
    return session
  }

  /** Opens a copy of `bytes` in the host under `doc`: the file on disk is never held open. */
  async load(doc, bytes) {
    const path = this.workspace.temp()
    await writeFile(path, bytes)
    try {
      return this.note(await ask(this.host, 'open', { doc, path }))
    } catch (e) {
      e.message = hideSources(e.message, this.secrets)
      throw e
    } finally {
      await rm(path, { force: true }).catch(() => {})
    }
  }

  async call(cmd, args = {}) {
    if (this.dead) throw new Error(this.dead)
    try {
      return await ask(this.host, cmd, { ...args, doc: this.id })
    } catch (e) {
      if (e.lost) throw new Error(this.lose(e.message))
      await this.learnSources()
      throw new Error(hideSources(e.message, this.secrets))
    }
  }
  note(model) {
    for (const s of sourceNames(model)) this.secrets.add(s)
    return model
  }
  /** Subreports have connections of their own, which nothing may have asked for yet. */
  async learnSources() {
    if (this.learnt) return
    this.learnt = true
    try {
      const main = this.note(await ask(this.host, 'model', { doc: this.id, scope: null }))
      for (const scope of main.data.subs) this.note(await ask(this.host, 'model', { doc: this.id, scope }))
    } catch { /* the host has dropped the report: what is known has to do */ }
  }
  lose(why) {
    return (this.dead = `${why} ${t('Các sửa chưa lưu của report này đã mất; file trên đĩa không đổi. Hãy đóng rồi mở lại.', 'Unsaved edits of this report are lost; the file on disk is unchanged. Close it and open it again.')}`)
  }

  async model(scope = '') { return this.note(await this.call('model', { scope: scope || null })) }
  async edit(ops, scope = '') {
    const patch = await this.call('edit', { ops, scope: scope || null })
    this.note(patch.model ?? patch)
    this.scopes.add(scope)
    this.revision++
    return patch
  }
  async undo(redo = false) {
    const before = await this.call(redo ? 'redo' : 'undo')
    this.revision++
    return before
  }
  check(text, name = '__orca_check', scope = '') { return this.call('check', { name, text, scope: scope || null }) }
  places(scope = '') { return this.call('places', { scope: scope || null }) }
  checkFilter(text, group, scope = '') { return this.call('checkFilter', { text, group, scope: scope || null }) }

  /** Saves what is in memory to a temporary file and returns its bytes, for previews and verification. */
  async snapshot() {
    const path = this.workspace.temp()
    try {
      // A failed save makes the host drop the report on the next call, which call() then explains.
      await this.call('save', { path })
      return await readFile(path)
    } finally {
      await rm(path, { force: true }).catch(() => {})
    }
  }

  /** The saved bytes, after reopening them and finding everything that was in memory. */
  async verified() {
    try {
      return await this.compareSaved()
    } catch (e) {
      // Some of the calls below go to the host directly, and Crystal may name a server in its message.
      e.message = hideSources(e.message, this.secrets)
      throw e
    }
  }

  async compareSaved() {
    const scopes = [...this.scopes]
    const live = []
    for (const scope of scopes) live.push(await this.model(scope))
    const bytes = await this.snapshot()
    const reread = async (doc, content) => {
      try {
        await this.load(doc, content)
        const models = []
        for (const scope of scopes) models.push(await ask(this.host, 'model', { doc, scope: scope || null }))
        return models
      } catch (e) {
        if (e.lost) throw new Error(this.lose(e.message))
        throw new Error(t(`Bản đã lưu không mở lại được, nên không ghi đè: ${e.message}`, `The saved copy does not open again, so the file was not overwritten: ${e.message}`))
      } finally {
        await this.host.send(() => {}, 'close', { doc }, TIMEOUT)
      }
    }
    const again = await reread(`${this.id}-v`, bytes)
    let lost = scopes.flatMap((_, i) => [...differences(live[i], again[i]).keys()].map((d) => `${scopes[i]}/${d}`))
    if (lost.length) {
      // Some reports read differently after any save. Only what an untouched copy keeps may be blamed on the edits.
      const doc = `${this.id}-n`
      const first = await reread(doc, this.original)
      const path = this.workspace.temp()
      await this.load(doc, this.original)
      try {
        await ask(this.host, 'save', { doc, path })
        const second = await reread(doc, await readFile(path))
        lost = scopes.flatMap((_, i) => unexplained(live[i], again[i], first[i], second[i]).map((d) => `${scopes[i]}/${d}`))
      } finally {
        await this.host.send(() => {}, 'close', { doc }, TIMEOUT)
        await rm(path, { force: true }).catch(() => {})
      }
    }
    if (lost.length) {
      const what = `${lost.slice(0, 5).map((d) => d.replace(/^\//, '')).join(', ')}${lost.length > 5 ? '…' : ''}`
      throw new Error(t(`Crystal không giữ được thay đổi khi lưu (${what}), nên không ghi đè file.`, `Crystal did not keep the changes when saving (${what}), so the file was not overwritten.`))
    }
    return bytes
  }

  /** Backs up the original, then puts `bytes` in its place. */
  async commit(bytes) {
    if (hashOf(await readFile(this.path)) !== this.hash) throw new Error(t('File đã đổi trên đĩa sau khi mở, nên không ghi đè. Hãy đóng rồi mở lại.', 'The file changed on disk after it was opened, so it was not overwritten. Close it and open it again.'))
    if (await isReadOnly(this.path)) throw new Error(t('File đang đặt chỉ đọc.', 'The file is read-only.'))
    try {
      const history = await this.backups.keep(this.original)
      await this.backups.link(history, bytes)
    } catch (e) {
      throw new Error(t(`Không sao lưu được bản gốc nên không lưu: ${e.message}`, `Could not back up the original, so nothing was saved: ${e.message}`))
    }
    await replaceFile(this.path, bytes, this.hash)
    this.original = bytes
    this.hash = hashOf(bytes)
  }

  async save() {
    const bytes = await this.verified()
    await this.commit(bytes)
    return bytes
  }

  async close() {
    if (!this.dead) await this.host.send(() => {}, 'close', { doc: this.id }, TIMEOUT)
    this.dead ??= t('Report đã đóng.', 'The report is closed.')
  }
}

// Keeps the version of a report from before each editing session.
// The editor never learns a file's path, so versions are linked by content: every version
// handed to Orca is remembered by its hash, and opening one of them finds the same history.
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { t } from './lang.mjs'

const KEEP = 10
const REMEMBER = 20000

export const hashOf = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 32)

/** Virus scanners and indexers hold new files for a moment, so one refusal is not yet a failure. */
export async function renameRetry(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to)
    } catch (e) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e
      await new Promise((r) => setTimeout(r, 100 * (attempt + 1)))
    }
  }
}

export const defaultBackupRoot = () => process.env.ORCA_RPT_BACKUPS ?? join(process.env.LOCALAPPDATA ?? homedir(), 'OrcaCrystalReport', 'backups')

export function createBackups(root) {
  const indexFile = join(root, 'index.json')
  let index = null
  let seen = 0 // when the index file was last read
  let loading = null
  let writing = Promise.resolve()

  // The MCP server and the editor's worker share the folder, so another process may have written the index.
  async function read() {
    const at = await stat(indexFile).then((s) => s.mtimeMs, () => 0)
    if (index && at === seen) return
    try {
      index = new Map([...(index ?? []), ...JSON.parse(await readFile(indexFile, 'utf8'))])
      seen = at
    } catch {
      index ??= new Map()
    }
  }
  const load = () => (loading ??= read().finally(() => (loading = null)))
  function store() {
    // Not chained on a failure: one bad write must not stop every later one.
    writing = writing.catch(() => {}).then(async () => {
      while (index.size > REMEMBER) index.delete(index.keys().next().value)
      await mkdir(root, { recursive: true })
      const next = `${indexFile}.${process.pid}.new`
      await writeFile(next, JSON.stringify([...index]))
      await renameRetry(next, indexFile)
    })
    return writing
  }
  const files = async (history) => (await readdir(join(root, history)).catch(() => [])).filter((f) => /^\d{8}-\d{6}_\w{8}\.rpt$/.test(f)).sort()

  return {
    /** Saves `original` unless this history already holds it, and returns the history's id. */
    async keep(original) {
      await load()
      const hash = hashOf(original)
      const history = index.get(hash) ?? hash
      const have = await files(history)
      if (!have.some((f) => f.includes(`_${hash.slice(0, 8)}.`))) {
        const d = new Date()
        const two = (n) => String(n).padStart(2, '0')
        const name = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}_${hash.slice(0, 8)}.rpt`
        await mkdir(join(root, history), { recursive: true })
        await writeFile(join(root, history, name), original)
        // The first version stays for good; after it, the newest ones.
        for (const old of [...have, name].slice(1, -(KEEP - 1))) await rm(join(root, history, old), { force: true })
      }
      index.set(hash, history)
      await store()
      return history
    },
    /** Links a new version of the report to its history. */
    async link(history, bytes) {
      await load()
      const hash = hashOf(bytes)
      if (index.get(hash) === history) return
      index.delete(hash)
      index.set(hash, history)
      await store()
    },
    async list(bytes) {
      await load()
      const history = index.get(hashOf(bytes))
      if (!history) return []
      const all = await files(history)
      return Promise.all(all.reverse().map(async (file) => ({ file, size: (await stat(join(root, history, file))).size })))
    },
    async read(bytes, file) {
      await load()
      const history = index.get(hashOf(bytes))
      if (!history || !(await files(history)).includes(file)) throw new Error(t('Không tìm thấy bản sao lưu.', 'Backup not found.'))
      return readFile(join(root, history, file))
    }
  }
}

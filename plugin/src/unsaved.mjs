// Which files an editor tab holds unsaved edits for, so that a batch (or the MCP server, which is
// another process) does not overwrite them. The editor never learns a path: tabs are remembered by
// the hashes of the versions they have seen. Kept on disk because Orca stops idle workers.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { hashOf, renameRetry } from './backups.mjs'

const STALE = 7 * 24 * 3600_000 // a tab that vanished without closing must not block its file for good

export function createUnsaved(root) {
  // Beside the backups folder, which holds only backups.
  const file = `${root}.unsaved.json`
  let writing = Promise.resolve()
  const load = async () => {
    try { return JSON.parse(await readFile(file, 'utf8')) } catch { return {} }
  }
  function change(work) {
    writing = writing.then(async () => {
      const all = await load()
      work(all)
      for (const [id, tab] of Object.entries(all)) if (Date.now() - tab.at > STALE) delete all[id]
      await mkdir(dirname(file), { recursive: true })
      await writeFile(`${file}.${process.pid}.new`, JSON.stringify(all))
      await renameRetry(`${file}.${process.pid}.new`, file)
    }).catch(() => {})
    return writing
  }
  const note = (id, bytes, restart) => change((all) => {
    const hash = hashOf(bytes)
    const seen = restart ? [] : all[id]?.seen ?? []
    all[id] = { seen: [...seen.filter((h) => h !== hash), hash].slice(-50), latest: hash, at: Date.now() }
  })
  return {
    /** `fresh`: the bytes came from disk; otherwise the worker restarted and they may hold unsaved edits. */
    opened: (id, bytes, fresh) => note(id, bytes, fresh),
    changed: (id, bytes) => note(id, bytes, false),
    closed: (id) => change((all) => delete all[id]),
    /** No tab is taken to hold edits over this content any more. */
    release: (hash) => change((all) => {
      for (const tab of Object.values(all)) if (tab.latest !== hash) tab.seen = tab.seen.filter((h) => h !== hash)
    }),
    /** True when some tab started from this content and has changed it since. */
    async holds(hash) {
      await writing
      return Object.values(await load()).some((t) => t.latest !== hash && t.seen.includes(hash) && Date.now() - t.at <= STALE)
    }
  }
}

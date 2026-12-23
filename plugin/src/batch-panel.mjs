// The worker side of "Sửa nhiều file". A run takes minutes and one Orca request may not, so a run is
// started by one request and followed by polling.
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { createBatch } from './batch.mjs'
import { t } from './lang.mjs'
import { createPicker } from './pick.mjs'

const ANSWER = 500_000 // characters of rows in one answer; Orca takes at most 1 MiB

async function browse(path) {
  if (!path) {
    const drives = [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `${c}:\\`).filter(existsSync)
    return { path: '', parent: null, folders: [{ name: t('Thư mục của tôi', 'My folder'), path: homedir() }, ...drives.map((d) => ({ name: d, path: d }))], reports: 0 }
  }
  const full = resolve(path)
  let entries
  try { entries = await readdir(full, { withFileTypes: true }) } catch (e) {
    throw new Error(e.code === 'ENOENT' ? t('Không tìm thấy thư mục này.', 'Folder not found.') : t(`Không đọc được thư mục: ${e.code ?? e.message}`, `Could not read the folder: ${e.code ?? e.message}`))
  }
  const folders = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$')).map((e) => ({ name: e.name, path: resolve(full, e.name) }))
  return {
    path: full,
    parent: dirname(full) === full ? '' : dirname(full),
    folders: folders.sort((a, b) => a.name.localeCompare(b.name, 'vi')).slice(0, 1000),
    reports: entries.filter((e) => e.isFile() && /\.rpt$/i.test(e.name)).length
  }
}

export function createBatchPanel(log) {
  const batch = createBatch()
  const picker = createPicker()
  let job = null // the one run in progress or just finished
  let plan = null // the last dry run, which apply writes
  let next = 0

  function start(kind, work) {
    if (job?.running) throw new Error(t('Đang chạy một lần sửa khác. Hãy đợi hoặc bấm Hủy.', 'Another batch run is in progress. Wait for it or click Cancel.'))
    const mine = { id: ++next, kind, running: true, total: 0, rows: [], stop: new AbortController() }
    job = mine
    const options = {
      signal: mine.stop.signal,
      onTotal: (n) => (mine.total = n),
      onBatch: (id) => (mine.batchId = id),
      // `i` names a row in apply's list of files left out.
      onRow: (r) => mine.rows.push({ i: mine.rows.length, path: r.path, file: r.file, status: r.status, count: r.count ?? 0, changes: r.changes ?? [], notes: r.notes ?? [], skipped: r.skipped, held: r.held })
    }
    mine.done = work(options)
      .then((result) => {
        if (kind !== 'dry') mine.batchId = result.id
        if (kind === 'check') mine.changes = result.changes
        mine.cancelled = result.cancelled
      })
      .catch((e) => { mine.error = e.message; log(`batch ${kind} failed: ${e.message}`) })
      .finally(() => (mine.running = false))
    return { job: mine.id }
  }

  const actions = {
    browse: ({ path }) => browse(path),
    pick: ({ near }) => picker.start(near),
    picked: ({ pick }) => picker.wait(pick),
    dry: ({ folder, pattern, recursive, condition, changes }) => {
      if (!folder) throw new Error(t('Hãy chọn thư mục.', 'Choose a folder.'))
      plan = null
      return start('dry', async (options) => {
        const made = await batch.dryRun({ folder: resolve(folder), pattern, recursive, condition, changes }, options)
        // The rows as the person sees them: `i` in apply's list of files left out means these,
        // even after another run has taken the job.
        plan = { ...made, job: job.id, listed: job.rows }
        return made
      })
    },
    apply: ({ job: from, without = [] }) => {
      if (!plan || plan.job !== from) throw new Error(t('Kết quả chạy thử đã cũ. Hãy chạy thử lại.', 'The dry run is out of date. Run it again.'))
      const left = new Set(plan.listed.filter((r) => without.includes(r.i)).map((r) => r.path))
      const made = plan
      const only = made.rows.filter((r) => r.status === 'change' && !left.has(r.path)).map((r) => r.path)
      if (!only.length) throw new Error(t('Không có file nào để sửa.', 'There are no files to change.'))
      const answer = start('apply', (options) => batch.apply(made, { ...options, only }))
      plan = null // a dry run is applied once: the files are different afterwards
      return answer
    },
    // What a restore would do, shown before the person confirms it.
    check: ({ batchId }) => start('check', (options) => batch.restore(batchId, { ...options, dry: true })),
    restore: ({ batchId }) => start('restore', (options) => batch.restore(batchId, options)),
    forget: async ({ batchId }) => {
      if (job?.running) throw new Error(t('Đang chạy một lần sửa. Hãy đợi xong rồi xóa bản sao lưu.', 'A batch run is in progress. Wait for it to finish, then delete the backup.'))
      await batch.forget(batchId)
      return {}
    },
    release: async ({ job: id, i }) => {
      const row = job?.id === id && !job.running ? job.rows[i] : null
      if (!row?.held) throw new Error(t('Kết quả này đã cũ. Hãy chạy lại.', 'This result is out of date. Run it again.'))
      await batch.release(row.path)
      row.held = false
      return {}
    },
    status: ({ job: id, after = 0 }) => {
      if (!job || job.id !== id) return { gone: true }
      const rows = []
      let size = 0
      for (let i = after; i < job.rows.length && size < ANSWER; i++) {
        const { path, ...row } = job.rows[i]
        size += JSON.stringify(row).length
        rows.push(row)
      }
      const { kind, running, total, error, batchId, cancelled, changes } = job
      return { kind, running, total, done: job.rows.length, rows, error, batchId, cancelled, changes }
    },
    cancel: () => { job?.stop.abort(); return {} },
    history: async () => ({ batches: (await batch.history(100)).map(({ paths, ...b }) => b), usage: await batch.usage() })
  }

  return {
    async handle({ action, ...args }) {
      try {
        if (!Object.hasOwn(actions, action)) throw new Error(`Unknown batch action: ${action}`)
        return await actions[action](args)
      } catch (e) {
        return { error: e.message }
      }
    },
    /** The files in hand are finished first, so none is left half done. */
    async stop() {
      picker.stop()
      job?.stop.abort()
      await job?.done
    }
  }
}

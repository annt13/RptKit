// Passes requests from the editor to bin/rpt-host.exe. Report bytes travel in base64 parts
// because one Orca message holds at most 1 MiB (64 KiB on the way in, which the editor gzips).
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { createBackups, defaultBackupRoot } from './backups.mjs'
import { createBatchPanel } from './batch-panel.mjs'
import { Host } from './host.mjs'
import { createUnsaved } from './unsaved.mjs'

const PART = 480 * 1024 // a multiple of 3, so parts join as one base64 string
const unzip = promisify(gunzip)

const editing = new Host()
const printing = new Host() // previews run apart, so a crash there cannot lose an edit
const uploads = new Map() // editor id -> parts received
const answers = new Map() // editor id -> last large answer
const open = new Map() // editor id -> { original, history, latest }
const pdfs = new Map() // editor id -> preview PDF
let dir = null
let batch = null
const tempFile = (type = 'rpt') => join((dir ??= mkdtempSync(join(tmpdir(), 'orca-rpt-'))), `${randomUUID()}.${type}`)

/** First part now; the editor asks for the rest with rpt.part. */
function reply(doc, buffer) {
  const parts = Math.max(1, Math.ceil(buffer.length / PART))
  if (parts > 1) answers.set(doc, buffer)
  return { parts, data: buffer.subarray(0, PART).toString('base64') }
}

export default function activate(orca) {
  const log = (text) => orca.log(text)
  const backups = createBackups(defaultBackupRoot())
  const unsaved = createUnsaved(defaultBackupRoot())
  batch = createBatchPanel(log)
  orca.panels.handle('rpt.batch', batch.handle)

  async function backUp(state, saved) {
    try {
      state.history ??= await backups.keep(state.original)
      await backups.link(state.history, saved)
      state.original = null
    } catch (e) {
      log(`backup failed: ${e.message}`)
      return `Không tạo được bản sao lưu: ${e.message}`
    }
  }

  async function run(doc, cmd, args, uploaded) {
    const files = []
    const temp = (type) => (files.push(tempFile(type)), files.at(-1))
    const ask = async (host, name, input, timeoutMs) => {
      const answer = await host.send(log, name, { ...input, doc }, timeoutMs)
      if (answer.gone) throw Object.assign(new Error('gone'), { gone: true })
      if (answer.error) throw new Error(answer.error)
      return answer.result
    }
    const json = (value) => Buffer.from(JSON.stringify(value))
    const state = open.get(doc)
    try {
      switch (cmd) {
        case 'open': {
          const path = temp()
          await writeFile(path, uploaded)
          const model = await ask(editing, 'open', { path })
          // After a worker restart the editor sends its latest version back; that is not a new session.
          open.set(doc, { original: args.fresh ? uploaded : null, history: args.fresh ? null : args.history, latest: uploaded })
          await unsaved.opened(doc, uploaded, args.fresh)
          return { buffer: json(model) }
        }
        case 'save': {
          const path = temp()
          await ask(editing, 'save', { path })
          const buffer = await readFile(path)
          let warning
          if (state && (state.original || state.history)) warning = await backUp(state, buffer)
          if (state) state.latest = buffer
          await unsaved.changed(doc, buffer)
          return { buffer, warning, history: state?.history ?? undefined }
        }
        case 'backups': return { buffer: json(state ? await backups.list(state.latest) : []) }
        case 'restore': return { buffer: await backups.read(state?.latest ?? Buffer.alloc(0), args.file) }
        case 'preview': {
          const path = temp()
          await ask(editing, 'save', { path })
          const pdf = tempFile('pdf')
          const old = pdfs.get(doc)
          pdfs.set(doc, pdf)
          if (old) await rm(old, { force: true })
          return { buffer: json(await ask(printing, 'preview', { path, pdf, rows: args.rows }, 90_000)) }
        }
        case 'page': {
          const path = temp('png')
          await ask(printing, 'page', { path, index: args.index, width: args.width }, 30_000)
          return { buffer: await readFile(path) }
        }
        case 'pdf': return { buffer: await readFile(pdfs.get(doc)) }
        default: return { buffer: json(await ask(editing, cmd, args) ?? null) }
      }
    } finally {
      for (const f of files) await rm(f, { force: true }).catch(() => {})
    }
  }

  orca.panels.handle('rpt.upload', ({ index, data }, { panel }) => {
    if (index === 0) uploads.set(panel.id, [])
    const parts = uploads.get(panel.id)
    if (parts?.length !== index) return { restart: true }
    parts.push(Buffer.from(data, 'base64'))
    return {}
  })

  orca.panels.handle('rpt.part', ({ index }, { panel }) => {
    const buffer = answers.get(panel.id)
    if (!buffer) return { restart: true }
    const data = buffer.subarray(index * PART, (index + 1) * PART).toString('base64')
    if ((index + 1) * PART >= buffer.length) answers.delete(panel.id)
    return { data }
  })

  orca.panels.handle('rpt.call', async ({ cmd, args: text }, { panel }) => {
    const doc = panel.id
    try {
      // Without args in the message, they came as an upload; so does the report for 'open'.
      const parts = cmd === 'open' || text === undefined ? uploads.get(doc) : null
      if (parts !== null) uploads.delete(doc)
      if (parts === undefined) return { gone: true }
      const uploaded = parts && (await unzip(Buffer.concat(parts)))
      const { buffer, ...rest } = await run(doc, cmd, JSON.parse(text ?? uploaded.toString()), uploaded)
      return { ...reply(doc, buffer), ...rest }
    } catch (e) {
      return e.gone ? { gone: true } : { error: e.message }
    } finally {
      if (cmd === 'close') {
        uploads.delete(doc)
        answers.delete(doc)
        open.delete(doc)
        await unsaved.closed(doc)
        const pdf = pdfs.get(doc)
        pdfs.delete(doc)
        if (pdf) await rm(pdf, { force: true }).catch(() => {})
      }
    }
  })
}

export async function deactivate() {
  await Promise.all([editing.stop(), printing.stop(), batch?.stop()])
  open.clear()
  pdfs.clear()
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = null
}

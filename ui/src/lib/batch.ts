// "Sửa nhiều file": what was chosen, the run in progress and its rows. Kept outside React, so that
// closing the dialog does not lose a run.
import { report } from '@/core'

export type ChangeType = 'replaceText' | 'font' | 'replaceFormula' | 'schema' | 'props'
export type Change = { key: number; type: ChangeType; find: string; replace: string; matchCase: boolean; from: string; name: string; size: string; path: string; match: string; prop: string; value: string }
export type BatchRow = { i: number; file: string; status: 'change' | 'nochange' | 'filtered' | 'error' | 'unopenable' | 'skip' | 'done'; count: number; changes: string[]; notes: string[]; skipped?: number; held?: boolean }
export type Run = { job: number; kind: 'dry' | 'apply' | 'check' | 'restore'; running: boolean; total: number; done: number; rows: BatchRow[]; error?: string; batchId?: string; cancelled?: boolean; changes?: Made[] }
/** A change as a past batch recorded it. */
export type Made = { type: ChangeType; find?: string; replace?: string; from?: string; name?: string; size?: number; path?: string; match?: string; set?: Record<string, unknown> }
export type Folders = { path: string; parent: string | null; folders: { name: string; path: string }[]; reports: number }
export type Past = { id: string; at: number; folder: string; files: number; bytes: number; changes: Made[] }

const FOLDER_KEY = 'crystal-editor-batch-folder'
const saved = () => { try { return localStorage.getItem(FOLDER_KEY) ?? '' } catch { return '' } }

export const batch = {
  open: false,
  folder: saved(),
  pattern: '',
  recursive: true,
  condition: { text: '', font: '', field: '' },
  changes: [] as Change[],
  run: null as Run | null,
  /** A run was asked for and has not answered yet. */
  starting: false,
  /** The settings the dry run on screen was made from. */
  asked: '',
  /** Rows of the dry run the person unticked. */
  without: new Set<number>(),
  past: [] as Past[],
  /** What all batch backups take on this machine. */
  usage: { count: 0, bytes: 0 },
  error: ''
}
let version = 0
const listeners = new Set<() => void>()
export const subscribeBatch = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const batchVersion = () => version
export function redraw() { version++; for (const fn of listeners) fn() }

async function ask<T>(action: string, args: object = {}): Promise<T> {
  for (;;) {
    try {
      const answer = (await orca.plugin.request('rpt.batch', { action, ...args } as never, { timeoutMs: 60_000 })) as T & { error?: string }
      // A status carries the error of the run; the others mean the request itself failed.
      if (answer.error && action !== 'status') throw new Error(answer.error)
      return answer
    } catch (e) {
      const error = e as { code?: string; retryAfterMs?: number }
      if (error.code !== 'rate_limited') throw e
      await new Promise((r) => setTimeout(r, error.retryAfterMs ?? 300))
    }
  }
}

let serial = 0
export function addChange(type: ChangeType) {
  batch.changes.push({ key: ++serial, type, find: '', replace: '', matchCase: true, from: '', name: '', size: '', path: '', match: '', prop: 'sup', value: 'true' })
  stale()
}
export function removeChange(key: number) {
  batch.changes = batch.changes.filter((c) => c.key !== key)
  stale()
}
/** What was tried no longer matches what is asked for, so it cannot be applied. */
export function stale() {
  if (batch.run?.kind === 'dry' && !batch.run.running) batch.run = null
  batch.error = ''
  redraw()
}
export function setFolder(path: string) {
  batch.folder = path
  try { localStorage.setItem(FOLDER_KEY, path) } catch { /* kept in memory */ }
  stale()
}

const COLOR = /^#[0-9a-f]{6}$/i
function toChange(c: Change) {
  if (c.type === 'replaceText' || c.type === 'replaceFormula') return { type: c.type, find: c.find, replace: c.replace, matchCase: c.matchCase }
  if (c.type === 'font') return { type: c.type, ...(c.from && { from: c.from }), ...(c.name && { name: c.name }), ...(c.size && { size: Number(c.size) }) }
  if (c.type === 'schema') return { type: c.type, path: c.path.trim().replace(/^"|"$/g, '') }
  const value = c.prop === 'color' ? (COLOR.test(c.value) ? c.value : '#000000') : c.prop === 'al' || c.prop === 'size' ? Number(c.value) : c.value === 'true'
  return { type: c.type, match: c.match.trim(), set: { [c.prop]: value } }
}

async function follow(job: number) {
  const run = batch.run!
  while (batch.run === run && run.job === job) {
    const s = await ask<Run & { gone?: boolean }>('status', { job, after: run.rows.length })
    if (s.gone) { run.running = false; run.error = 'Orca đã khởi động lại phần xử lý. Xem "Các lần sửa trước" để khôi phục nếu cần.'; break }
    run.rows.push(...s.rows)
    Object.assign(run, { total: s.total, done: s.done, error: s.error, batchId: s.batchId, changes: s.changes, cancelled: s.cancelled, running: s.running || run.rows.length < s.done })
    redraw()
    if (!run.running) break
    await new Promise((r) => setTimeout(r, 400))
  }
  redraw()
  if (run.kind === 'apply' || run.kind === 'restore') await loadPast()
}

async function begin(kind: Run['kind'], args: object) {
  batch.error = ''
  batch.starting = true // locks the form from the click on, not only once the worker answers
  redraw()
  try {
    // Edits still on their way to the worker must count as unsaved.
    await report?.sync().catch(() => {})
    const { job } = await ask<{ job: number }>(kind, args)
    batch.run = { job, kind, running: true, total: 0, done: 0, rows: [] }
    batch.starting = false
    redraw()
    await follow(job)
  } catch (e) {
    batch.error = (e as Error).message
    batch.starting = false
    if (batch.run) batch.run.running = false
    redraw()
  }
}
function settings() {
  const condition = Object.fromEntries(Object.entries(batch.condition).filter(([, v]) => v.trim()))
  return { folder: batch.folder.trim().replace(/^"|"$/g, ''), pattern: batch.pattern.trim(), recursive: batch.recursive, condition, changes: batch.changes.map(toChange) }
}
export function dryRun() {
  batch.without.clear()
  const asked = settings()
  batch.asked = JSON.stringify(asked)
  return begin('dry', asked)
}
/** What the button acts on. Unticked files belong to the dry run only: a restore takes its whole batch. */
export const chosenRows = () => {
  const run = batch.run
  if (run?.kind !== 'dry' && run?.kind !== 'check') return []
  return run.rows.filter((r) => r.status === 'change' && (run.kind === 'check' || !batch.without.has(r.i)))
}
export function apply() {
  // What is written has to be what the form on screen says.
  if (JSON.stringify(settings()) !== batch.asked) {
    batch.run = null
    batch.error = 'Thiết lập đã đổi sau khi chạy thử. Hãy chạy thử lại.'
    return redraw()
  }
  return begin('apply', { job: batch.run!.job, without: [...batch.without] })
}
/** Restoring takes two steps: first what it would do, then the person confirms. */
export const checkRestore = (batchId: string) => begin('check', { batchId })
export const restore = (batchId: string) => begin('restore', { batchId })
export async function forget(batchId: string) {
  try { await ask('forget', { batchId }) } catch (e) { batch.error = (e as Error).message }
  await loadPast()
}
export const cancel = () => ask('cancel').catch(() => {})
/** Lets go of a file that is wrongly taken for open with unsaved edits. */
export async function release(row: BatchRow) {
  try {
    await ask('release', { job: batch.run!.job, i: row.i })
    row.held = false
    row.notes = ['Đã bỏ khóa. Hãy chạy lại (chạy thử hoặc khôi phục) để áp dụng cho file này.']
  } catch (e) { batch.error = (e as Error).message }
  redraw()
}
export const browse = (path: string) => ask<Folders>('browse', { path })
/** The path chosen in the Windows dialog, or null when it was closed. `near`: files whose folder to start in. */
export async function pickSchema(near: string[]): Promise<string | null> {
  const { pick } = await ask<{ pick: number }>('pick', { near })
  for (;;) {
    const answer = await ask<{ path?: string | null; waiting?: boolean }>('picked', { pick })
    if (!answer.waiting) return answer.path ?? null
  }
}
export async function loadPast() {
  try {
    const { batches, usage } = await ask<{ batches: Past[]; usage: typeof batch.usage }>('history')
    Object.assign(batch, { past: batches, usage })
  } catch { batch.past = [] }
  redraw()
}
export function openBatch() {
  batch.open = true
  redraw()
  void loadPast()
}
export function closeBatch() {
  batch.open = false
  redraw()
}

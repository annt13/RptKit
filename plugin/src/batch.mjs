// The same changes over many report files: dry run, apply with backups, and restore of a whole batch.
// Every file goes through Session, so it is either replaced by a verified copy or not touched.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { createBackups, defaultBackupRoot, hashOf, renameRetry } from './backups.mjs'
import { Session, createWorkspace, isReadOnly, replaceFile, sweepWorkspaces } from './session.mjs'
import { createUnsaved } from './unsaved.mjs'

const MAX_FILES = 10_000
const SHOWN = 40 // change lines kept per file
const RECYCLE = 60 // files a host handles before it is replaced, to keep its memory small
const HELD = 'Đang mở trong editor và có sửa chưa lưu.'

// ---- choosing files ----

/** `*` and `?` matched by hand: as a regular expression a few stars against a long name take minutes. */
function wildcard(pattern) {
  const fold = (s) => s.normalize('NFC').toLowerCase()
  const p = fold(pattern)
  return {
    test(name) {
      const s = fold(name)
      let i = 0, j = 0, star = -1, from = 0
      while (i < s.length) {
        if (p[j] === '*') { star = j++; from = i }
        else if (j < p.length && (p[j] === '?' || p[j] === s[i])) { i++; j++ }
        else if (star >= 0) { j = star + 1; i = ++from } // let the last star take one more
        else return false
      }
      while (p[j] === '*') j++
      return j === p.length
    }
  }
}

/** Report files under `folder`. Links and junctions are not followed. */
export async function listFiles(folder, { pattern = '*.rpt', recursive = true } = {}) {
  const match = wildcard((pattern || '*.rpt').normalize('NFC'))
  const out = []
  async function walk(dir, top) {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch (e) {
      if (top) throw new Error(e.code === 'ENOENT' ? 'Không tìm thấy thư mục này.' : `Không đọc được thư mục: ${e.code ?? e.message}`)
      return
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length > MAX_FILES) return
      const path = join(dir, e.name)
      if (e.isDirectory()) { if (recursive) await walk(path, false) }
      else if (e.isFile() && /\.rpt$/i.test(e.name) && match.test(e.name.normalize('NFC'))) out.push(path)
    }
  }
  await walk(folder, true)
  if (out.length > MAX_FILES) throw new Error(`Thư mục có hơn ${MAX_FILES} report. Hãy chọn thư mục nhỏ hơn hoặc lọc theo tên.`)
  return out
}

// ---- what to change ----

const string = (v, what) => {
  if (typeof v !== 'string' || v === '') throw new Error(`Thiếu ${what}.`)
  return v
}
const PROPS = { sup: 'boolean', grow: 'boolean', b: 'boolean', i: 'boolean', u: 'boolean', color: 'string', bg: 'string', bc: 'string', font: 'string', csup: 'string', size: 'number', al: 'number', x: 'number', y: 'number', w: 'number', h: 'number', fmt: 'object' }
const PROP_NAMES = { sup: 'ẩn', grow: 'tự giãn', b: 'đậm', i: 'nghiêng', u: 'gạch chân', color: 'màu chữ', bg: 'màu nền', bc: 'màu viền', font: 'font', csup: 'điều kiện ẩn', size: 'cỡ chữ', al: 'căn lề', x: 'trái', y: 'trên', w: 'rộng', h: 'cao', fmt: 'định dạng' }
/** A value as a person reads it. */
const shown = (key, v) => (typeof v === 'boolean' ? (v ? 'bật' : 'tắt') : key === 'al' ? ['theo kiểu dữ liệu', 'trái', 'giữa', 'phải', 'đều'][v] ?? v : typeof v === 'string' ? `"${short(v)}"` : short(JSON.stringify(v)))

/** Refuses a list of changes that cannot mean anything, before any file is opened. */
export function validate(changes, condition = {}) {
  if (!Array.isArray(changes) || !changes.length) throw new Error('Chưa chọn thay đổi nào.')
  for (const c of changes) {
    switch (c?.type) {
      case 'replaceText': case 'replaceFormula':
        string(c.find, 'chữ cần tìm')
        if (typeof c.replace !== 'string') throw new Error('Thiếu chữ thay thế.')
        if (c.type === 'replaceText' && /[{}\r\n]/.test(c.find + c.replace)) throw new Error('Tìm và thay trong text không dùng được dấu { } hoặc xuống dòng: field nhúng được giữ nguyên.')
        break
      case 'font':
        if (!c.name && c.size === undefined) throw new Error('Hãy nhập font hoặc cỡ chữ mới.')
        if (c.size !== undefined && !(c.size >= 1 && c.size <= 200)) throw new Error('Cỡ chữ phải từ 1 đến 200.')
        break
      case 'schema':
        if (!/\.(xsd|xml)$/i.test(string(c.path, 'đường dẫn file schema'))) throw new Error('File schema phải là .xsd hoặc .xml.')
        break
      case 'props': {
        string(c.match, 'tên đối tượng (dùng được * và ?)')
        const set = Object.entries(c.set ?? {})
        if (!set.length) throw new Error('Chưa chọn thuộc tính cần đặt.')
        for (const [key, value] of set) {
          if (!Object.hasOwn(PROPS, key)) throw new Error(`Không đặt hàng loạt được thuộc tính "${key}".`)
          if (typeof value !== PROPS[key]) throw new Error(`Giá trị của "${key}" sai kiểu.`)
        }
        break
      }
      default: throw new Error(`Không biết loại thay đổi "${c?.type}".`)
    }
  }
  for (const [key, value] of Object.entries(condition)) {
    if (!['text', 'font', 'field'].includes(key)) throw new Error(`Không biết điều kiện "${key}".`)
    if (typeof value !== 'string') throw new Error('Điều kiện phải là chữ.')
  }
}

const fold = (s) => String(s ?? '').normalize('NFC').toLocaleLowerCase('vi')

/** Every format a text or field shows, as [font, size, bold, italic, underline]. */
const runsOf = (o) => o.runs ?? (o.font === undefined ? [] : [[o.font, o.size, o.b, o.i, o.u]])
const format = ([name, size, b, i, u]) => `${name} ${size}${b ? ' đậm' : ''}${i ? ' nghiêng' : ''}${u ? ' gạch chân' : ''}`
const formats = (runs) => runs.slice(0, 6).map(format).join('; ') + (runs.length > 6 ? `; … (${runs.length} định dạng)` : '')

/** `models`: the report first, then its subreports. `places`: every place of them that can name a field. */
function matches(models, places, { text, font, field }) {
  const objects = models.flatMap((m) => m.objects)
  if (text && !objects.some((o) => fold(o.text).includes(fold(text)))) return false
  if (font && !objects.some((o) => runsOf(o).some(([name]) => fold(name) === fold(font)))) return false
  if (field && !places.some((p) => fold(p.text).includes(fold(field)))) return false
  return true
}

/** Replaces every occurrence; Vietnamese may be stored composed or decomposed, so both are looked for. */
function replaceAll(text, find, to, matchCase) {
  const forms = [...new Set([find, find.normalize('NFC'), find.normalize('NFD')])].map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  let count = 0
  const next = text.replace(new RegExp(forms.join('|'), matchCase ? 'g' : 'gi'), () => (count++, to))
  return { next, count }
}
const short = (s) => (s.length > 60 ? `${s.slice(0, 57)}…` : s).replace(/\s*\r?\n\s*/g, ' ⏎ ')

/** The part of `before` and `after` around what differs, so a long formula stays readable. */
function around(before, after) {
  let i = 0
  while (i < before.length && before[i] === after[i]) i++
  const from = Math.max(0, i - 20)
  const cut = (s) => (from ? '…' : '') + short(s.slice(from))
  return `"${cut(before)}" → "${cut(after)}"`
}

/** One change applied to one report or subreport: each item is its own edit, so a refused one is only skipped. */
async function applyChange(session, change, scope, model, log) {
  const where = (name) => (scope ? `${scope} › ${name}` : name)
  const attempt = async (op, line) => {
    try {
      const patch = await session.edit([op], scope)
      log.change(line)
      if (patch.model) Object.assign(model, patch.model)
      else {
        for (const part of ['objects', 'sections', 'formulas']) {
          for (const x of patch[part] ?? []) {
            const at = model[part].findIndex((y) => y.name === x.name)
            if (at >= 0) model[part][at] = x
          }
        }
        if (patch.data) model.data = patch.data
      }
    } catch (e) {
      if (session.dead) throw e
      log.refuse(`${line}: ${e.message}`)
    }
  }
  const matchCase = change.matchCase !== false

  if (change.type === 'replaceText') {
    for (const o of [...model.objects]) {
      if (o.text === undefined) continue
      // Embedded fields are left alone: only the typed text around them is searched.
      let count = 0
      const next = o.text.split(/(\{[^{}]*\})/).map((part, i) => {
        if (i % 2) return part
        const r = replaceAll(part, change.find, change.replace, matchCase)
        count += r.count
        return r.next
      }).join('')
      if (count && next !== o.text) await attempt({ op: 'set', name: o.name, props: { text: next } }, `Text ${where(o.name)}: ${around(o.text, next)}`)
    }
  } else if (change.type === 'font') {
    for (const o of [...model.objects]) {
      const runs = runsOf(o)
      // One object may mix formats: only the runs in the old font change, and only their name and size.
      const next = runs.map((r) => {
        if (change.from && fold(r[0]) !== fold(change.from)) return r
        const [name, size, ...style] = r
        return [change.name || name, change.size ?? size, ...style]
      })
      const changed = next.map((r, i) => r[0] !== runs[i][0] || r[1] !== runs[i][1])
      if (!changed.includes(true)) continue
      let line = `Font ${where(o.name)}: `
      if (runs.length === 1) line += `${format(runs[0])} → ${format(next[0])}`
      else {
        const sizes = [...new Set(runs.map((r) => r[1]))]
        const mixed = change.size !== undefined && sizes.length > 1 ? `đang trộn cỡ chữ ${sizes.join(', ')}` : 'đối tượng có nhiều định dạng'
        const list = runs.map((r, i) => (changed[i] ? `${format(r)} → ${format(next[i])}` : `${format(r)} giữ nguyên`))
        line += `(${mixed}) ${list.slice(0, 6).join('; ')}${list.length > 6 ? `; … (${list.length} định dạng)` : ''}`
      }
      const runFont = { ...(change.from && { from: change.from }), ...(change.name && { name: change.name }), ...(change.size !== undefined && { size: change.size }) }
      await attempt({ op: 'set', name: o.name, props: { runFont } }, line)
    }
  } else if (change.type === 'replaceFormula') {
    const each = async (text, what, op, name) => {
      const r = replaceAll(text ?? '', change.find, change.replace, matchCase)
      if (!r.count || r.next === text) return
      const line = `${what}: ${around(text, r.next)}`
      // Old reports often hold formulas that never compiled here (the application fills them in).
      // Say so, rather than blame the replacement.
      if (name && (await problem(session, text, name, scope))) return log.refuse(`${line}: công thức này vốn đã lỗi trên máy này nên không sửa hàng loạt được`)
      await attempt(op(r.next), line)
    }
    for (const f of [...model.formulas]) await each(f.text, `Công thức @${where(f.name)}`, (text) => ({ op: 'formula', name: f.name, text }), f.name)
    await each(model.data.filter, where('Lọc dòng'), (text) => ({ op: 'filter', text }))
    await each(model.data.groupFilter, where('Lọc nhóm'), (text) => ({ op: 'filter', group: true, text }))
    for (const o of [...model.objects]) {
      if (o.csup) await each(o.csup, `Điều kiện ẩn ${where(o.name)}`, (csup) => ({ op: 'set', name: o.name, props: { csup } }))
      if (o.ccolor) await each(o.ccolor, `Màu theo điều kiện ${where(o.name)}`, (ccolor) => ({ op: 'set', name: o.name, props: { ccolor } }))
    }
    for (const s of [...model.sections]) if (s.csup) await each(s.csup, `Điều kiện ẩn section ${where(s.name)}`, (csup) => ({ op: 'section', name: s.name, csup }))
    for (const r of [...(model.data.running ?? [])]) {
      for (const [key, what] of [['eval', 'điều kiện tính'], ['reset', 'điều kiện đặt lại']]) {
        const c = r[key]
        if (c?.formula) await each(c.formula, `Running total #${where(r.name)}, ${what}`, (formula) => ({ op: 'runningEdit', name: r.name, [key]: { t: c.t, formula } }))
      }
    }
    // A match this cannot rewrite must still be told: the file is not "unchanged" for the person.
    const places = await placesOf(session, scope)
    if (!places) log.note(`${scope ? `Subreport ${scope}: ` : ''}không đọc được hết các chỗ dùng công thức, nên có thể còn "${short(change.find)}" ở chỗ chưa kiểm tra`)
    for (const p of places ?? []) {
      if (!p.edit && replaceAll(p.text, change.find, '', matchCase).count) log.note(`Còn "${short(change.find)}" ở ${scope ? `${scope} › ` : ''}${p.label}: không sửa hàng loạt được`)
    }
  } else if (change.type === 'schema') {
    const tables = model.data.tables
    // The host would swap a database connection for the file; only the editor's Data tab may do that.
    if (tables.some((t) => !t.xml)) throw new Error(`${scope ? `Subreport ${scope}: ` : ''}Report có bảng không phải kiểu dataset (XML). Hãy đổi kết nối trong editor.`)
    if (!tables.length || tables.every((t) => t.at.toLowerCase() === change.path.toLowerCase())) return
    try {
      await session.edit([{ op: 'schema', path: change.path }], scope).then((p) => Object.assign(model, p.model))
      log.change(`${scope ? `${scope} › ` : ''}Schema của ${tables.length} bảng → ${change.path}`)
    } catch (e) {
      // A report must not end up with half of its parts on the new schema.
      throw new Error(`${scope ? `Subreport ${scope}: ` : ''}${e.message}`)
    }
  } else if (change.type === 'props') {
    const match = wildcard(change.match)
    for (const o of [...model.objects]) {
      if (!match.test(o.name)) continue
      const column = { font: 0, size: 1, b: 2, i: 3, u: 4 }
      // A font setting is already in place only when every run has it, not just the first.
      const same = (key, value) => (key in column && o.runs ? o.runs.every((r) => r[column[key]] === value) : JSON.stringify(o[key] ?? o.fmt?.[key]) === JSON.stringify(value))
      const props = Object.fromEntries(Object.entries(change.set).filter(([key, value]) => key === 'fmt' || !same(key, value)))
      if (props.fmt) {
        props.fmt = Object.fromEntries(Object.entries(props.fmt).filter(([key, value]) => o.fmt?.[key] !== value))
        if (!Object.keys(props.fmt).length) delete props.fmt
      }
      if (!Object.keys(props).length) continue
      const textual = ['font', 'size', 'b', 'i', 'u'].filter((k) => k in props)
      if (textual.length && o.font === undefined) { log.refuse(`${where(o.name)}: đối tượng này không có chữ`); continue }
      const mixed = textual.length && o.runs ? ` (đối tượng có nhiều định dạng: ${formats(o.runs)}; tất cả nhận giá trị mới)` : ''
      await attempt({ op: 'set', name: o.name, props }, `${where(o.name)}: ${Object.keys(props).map((k) => `${PROP_NAMES[k]} → ${shown(k, props[k])}`).join(', ')}${mixed}`)
    }
  }
}

/** Null when a report cannot list them: told on that file, never a reason to fail it. */
const placesOf = (session, scope) => session.places(scope).catch((e) => {
  if (session.dead) throw e
  return null
})

// Crystal throws on some formula names that old reports do have; those are checked under a plain name.
const problem = (session, text, name, scope) => session.check(text, name, scope).catch((e) => {
  if (session.dead) throw e
  return session.check(text, undefined, scope)
})

/** Formulas of a model that do not compile, to see whether an edit broke one that used another. */
async function broken(session, scope, model) {
  const out = new Set()
  for (const f of model.formulas) if (f.text.trim() && (await problem(session, f.text, f.name, scope))) out.add(f.name)
  return out
}

/**
 * Applies the changes to one report in memory and returns what would be written.
 * status: change | nochange | filtered | error | unopenable | skip
 */
export async function changeReport(path, { host, workspace, backups, changes, condition, write, expected }) {
  const row = { status: 'nochange', changes: [], count: 0, notes: [] }
  let session
  try {
    if (await isReadOnly(path)) return { ...row, status: 'skip', notes: ['File đang đặt chỉ đọc.'] }
    try {
      session = await Session.open(path, { host, workspace, backups })
    } catch (e) {
      return { ...row, status: 'unopenable', notes: [`Crystal không mở được: ${e.message}`] }
    }
    row.hash = session.hash
    if (expected && expected !== session.hash) return { ...row, status: 'skip', notes: ['File đã đổi sau khi chạy thử. Hãy chạy thử lại.'] }
    const main = await session.model()
    const scopes = ['', ...main.data.subs]
    const models = [main]
    for (const s of scopes.slice(1)) models.push(await session.model(s))
    const places = []
    let unread = false
    if (condition?.field) for (const s of scopes) {
      const found = await placesOf(session, s)
      if (found) places.push(...found)
      else unread = true
    }
    // "Uses no such field" cannot be said of a report that was not read through.
    if (condition && Object.values(condition).some(Boolean) && !matches(models, places, condition)) {
      return unread ? { ...row, status: 'skip', notes: ['Không đọc được hết các chỗ dùng field của file này, nên không biết có khớp điều kiện không.'] } : { ...row, status: 'filtered' }
    }
    const log = {
      refused: 0, left: 0,
      change(line) { row.count++; if (row.changes.length < SHOWN) row.changes.push(line) },
      note(line) { this.left++; if (row.notes.length < SHOWN) row.notes.push(line) },
      refuse(line) { this.refused++; if (row.notes.length < SHOWN) row.notes.push(`Bỏ qua ${line}`) }
    }
    const formulas = changes.some((c) => c.type === 'replaceFormula')
    const before = []
    if (formulas) for (const [i, s] of scopes.entries()) before.push(await broken(session, s, models[i]))
    for (const change of changes) for (const [i, s] of scopes.entries()) await applyChange(session, change, s, models[i], log)
    // The list is cut, so the count is told on its own.
    row.skipped = log.refused + log.left
    if (row.skipped > row.notes.length) row.notes.push(`…và ${row.skipped - row.notes.length} mục bỏ qua nữa không liệt kê.`)
    if (!row.count) return { ...row, status: log.refused ? 'error' : log.left ? 'skip' : 'nochange' }
    if (formulas) {
      for (const [i, s] of scopes.entries()) {
        const worse = [...(await broken(session, s, await session.model(s)))].filter((n) => !before[i].has(n))
        if (worse.length) throw new Error(`Công thức sẽ bị hỏng: ${worse.slice(0, 5).map((n) => `@${n}`).join(', ')}. Không lưu file này.`)
      }
    }
    const bytes = await session.verified()
    row.status = 'change'
    const warning = write && (await write(session, bytes))
    if (warning) row.notes.push(warning)
    return row
  } catch (e) {
    return { ...row, status: 'error', notes: [e.message, ...row.notes] }
  } finally {
    await session?.close().catch(() => {})
  }
}

// ---- the run over many files ----

/** Gives each item to one of `size` hosts; stops handing out new ones once `signal` is aborted. */
async function pool(items, size, workspace, signal, work) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    let host = workspace.host(), used = 0
    while (next < items.length && !signal?.aborted) {
      const i = next++
      if (++used > RECYCLE) { await host.stop(); host = workspace.host(); used = 1 }
      await work(items[i], i, host)
    }
    await host.stop()
  }))
}

export function createBatch({ root = defaultBackupRoot(), hosts = 2, allow = async () => {} } = {}) {
  sweepWorkspaces()
  const backups = createBackups(root)
  const unsaved = createUnsaved(root)
  const size = Math.max(1, Math.min(4, Math.floor(hosts) || 2))
  const batches = join(root, 'batches')
  // backups.keep reads and then writes its folder, so the hosts take turns.
  let turn = Promise.resolve()
  const inTurn = (work) => {
    const run = turn.then(work)
    turn = run.catch(() => {})
    return run
  }
  const shared = { keep: (b) => inTurn(() => backups.keep(b)), link: (h, b) => inTurn(() => backups.link(h, b)) }

  async function run(files, signal, work) {
    const workspace = createWorkspace()
    try {
      await pool(files, size, workspace, signal, (item, i, host) => work(item, i, host, workspace))
    } finally {
      workspace.remove()
    }
  }

  async function one(path, expected, host, workspace, plan, write) {
    try {
      await allow(path)
      if (await unsaved.holds(hashOf(await readFile(path)))) return { status: 'skip', changes: [], count: 0, held: true, notes: [HELD] }
    } catch (e) {
      return { status: 'error', changes: [], count: 0, notes: [e.message] }
    }
    return changeReport(path, { host, workspace, backups: shared, changes: plan.changes, condition: plan.condition, expected, write })
  }

  /** What would happen, file by file. Writes nothing to the folder. */
  async function dryRun({ folder, pattern, recursive, condition, changes }, { signal, onRow = () => {}, onTotal = () => {} } = {}) {
    validate(changes, condition)
    await allow(folder)
    const files = await listFiles(folder, { pattern, recursive })
    const plan = { id: randomUUID(), folder, changes, condition, total: files.length, rows: [] }
    onTotal(files.length)
    await run(files, signal, async (path, i, host, workspace) => {
      const row = { path, file: relative(folder, path), ...(await one(path, undefined, host, workspace, plan)) }
      plan.rows[i] = row
      onRow(row)
    })
    plan.rows = plan.rows.filter(Boolean)
    plan.cancelled = !!signal?.aborted
    return plan
  }

  const manifestPath = (id) => {
    if (!/^[\w-]{1,80}$/.test(id)) throw new Error('Mã lần sửa không hợp lệ.')
    return join(batches, id, 'manifest.json')
  }
  let writing = Promise.resolve()
  function store(manifest) {
    // Not chained on a failure: one bad write must not fail every file after it.
    writing = writing.catch(() => {}).then(async () => {
      const file = manifestPath(manifest.id)
      await mkdir(join(batches, manifest.id), { recursive: true })
      await writeFile(`${file}.new`, JSON.stringify(manifest))
      await renameRetry(`${file}.new`, file)
    })
    return writing
  }

  /** Writes the changes of a dry run. `only`: paths to limit it to. */
  async function apply(plan, { only, signal, onRow = () => {}, onTotal = () => {}, onBatch = () => {} } = {}) {
    const chosen = plan.rows.filter((r) => r.status === 'change' && (!only || only.includes(r.path)))
    if (!chosen.length) throw new Error('Không có file nào để sửa.')
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
    const manifest = { id: `${stamp}-${randomUUID().slice(0, 8)}`, at: Date.now(), folder: plan.folder, changes: plan.changes, files: [] }
    await store(manifest)
    // Told before the first file, so that a run which fails later can still be undone.
    onBatch(manifest.id)
    onTotal(chosen.length)
    const rows = []
    await run(chosen, signal, async (planned, i, host, workspace) => {
      const row = { path: planned.path, file: planned.file, ...(await one(planned.path, planned.hash, host, workspace, plan, async (session, bytes) => {
        const entry = { path: session.path, file: planned.file, copy: `${i}.rpt`, before: session.hash, after: hashOf(bytes), done: false }
        // The batch keeps its own copy: the editor's history drops old versions.
        await writeFile(join(batches, manifest.id, entry.copy), session.original, { flag: 'wx' })
        manifest.files.push(entry)
        // Recorded before the file changes, so that a crash in between can still be restored.
        try {
          await store(manifest)
          await session.commit(bytes)
        } catch (e) {
          manifest.files.splice(manifest.files.indexOf(entry), 1) // the file was not touched
          throw e
        }
        entry.done = true
        // The file is replaced now: nothing after this may report it as failed.
        return store(manifest).then(() => undefined, (e) => `Đã sửa file, nhưng không cập nhật được nhật ký (${e.code ?? e.message}). Vẫn khôi phục được.`)
      })) }
      if (row.status === 'change') row.status = 'done'
      else if (row.status === 'nochange' || row.status === 'filtered') row.status = 'skip'
      rows[i] = row
      onRow(row)
    })
    return { id: manifest.id, total: chosen.length, rows: rows.filter(Boolean), cancelled: !!signal?.aborted }
  }

  async function read(id) {
    try { return JSON.parse(await readFile(manifestPath(id), 'utf8')) } catch { throw new Error('Không tìm thấy lần sửa hàng loạt này.') }
  }

  /**
   * Puts back the originals of one batch, only where the file still holds what the batch wrote.
   * `dry`: only tells which files that would be.
   */
  async function restore(id, { dry, signal, onRow = () => {}, onTotal = () => {} } = {}) {
    const manifest = await read(id)
    onTotal(manifest.files.length)
    const rows = []
    for (const entry of manifest.files) {
      if (signal?.aborted) break
      const row = { path: entry.path, file: entry.file, status: dry ? 'change' : 'done', notes: [] }
      try {
        await allow(entry.path)
        const now = hashOf(await readFile(entry.path))
        if (now === entry.before) { row.notes.push('File đã đúng bản gốc.'); if (dry) row.status = 'skip' }
        else if (now !== entry.after) { row.status = 'skip'; row.notes.push('File đã được sửa sau lần này nên không khôi phục đè lên.') }
        else if (await unsaved.holds(now)) { row.status = 'skip'; row.held = true; row.notes.push(HELD) }
        else {
          const original = await readFile(join(batches, id, entry.copy))
          if (hashOf(original) !== entry.before) throw new Error('Bản sao lưu bị hỏng.')
          if (dry) { rows.push(row); onRow(row); continue }
          await replaceFile(entry.path, original, now)
          // Restored already; only the editor's history of it would be missing.
          await shared.keep(original).then((h) => shared.link(h, original)).catch(() => row.notes.push('Đã khôi phục, nhưng không ghi được lịch sử sao lưu.'))
        }
      } catch (e) {
        row.status = 'error'
        row.notes.push(e.code === 'ENOENT' ? 'Không còn file này.' : e.message)
      }
      rows.push(row)
      onRow(row)
    }
    return { id, changes: manifest.changes, total: manifest.files.length, rows, cancelled: !!signal?.aborted }
  }

  /** Bytes the originals of one batch take. */
  async function sizeOf(id) {
    const names = await readdir(join(batches, id)).catch(() => [])
    const sizes = await Promise.all(names.map((n) => stat(join(batches, id, n)).then((s) => s.size, () => 0)))
    return sizes.reduce((a, b) => a + b, 0)
  }
  /** What all batch backups take. Nothing ever deletes them by itself. */
  async function usage() {
    const ids = await readdir(batches).catch(() => [])
    let bytes = 0
    for (const id of ids) bytes += await sizeOf(id)
    return { count: ids.length, bytes }
  }
  /** Deletes the originals one batch kept: it cannot be restored afterwards. */
  async function forget(id) {
    await read(id) // only a batch of ours, by a valid id
    await rm(join(batches, id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }

  /** Past batches, newest first. */
  async function history(limit = 20) {
    const ids = (await readdir(batches).catch(() => [])).sort().reverse()
    const out = []
    for (const id of ids) {
      if (out.length >= limit) break
      const m = await read(id).catch(() => null)
      if (m?.files.length) out.push({ id, at: m.at, folder: m.folder, changes: m.changes, files: m.files.length, bytes: await sizeOf(id), paths: m.files.map((f) => f.path) })
    }
    return out
  }

  /** For a tab that is gone but still blocks its file: the person says so. */
  const release = async (path) => unsaved.release(hashOf(await readFile(path)))

  return { dryRun, apply, restore, history, read, usage, forget, release }
}

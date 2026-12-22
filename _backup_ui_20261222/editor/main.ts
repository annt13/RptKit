import { css } from './style'
import { Report, toBase64, type Backup, type Fmt, type Formula, type Model, type Obj, type Op, type Patch, type Section } from './report'
import { complete } from './complete'
import { dataView, forgetDrafts } from './data'

const TWIP = 15 // twips in one CSS pixel
const CM = 567 // twips in one centimetre
const LINE = 3, BOX = 4
const KINDS: Record<number, string> = { 1: 'Field', 2: 'Text', 3: 'Đường kẻ', 4: 'Khung', 5: 'Subreport', 6: 'Hình', 7: 'Biểu đồ', 8: 'Cross-tab', 9: 'Hình (DB)', 10: 'Bản đồ', 11: 'OLAP', 12: 'Tiêu đề cột', 13: 'Flash' }
const SECTIONS: Record<number, string> = { 1: 'Đầu báo cáo', 2: 'Đầu trang', 3: 'Đầu nhóm', 4: 'Chi tiết', 5: 'Cuối nhóm', 7: 'Cuối trang', 8: 'Cuối báo cáo' }

type Props = Partial<HTMLElement> & Record<string, unknown>
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const el = Object.assign(document.createElement(tag), props)
  el.append(...children)
  return el
}
const isDrawing = (o: Obj) => o.kind === LINE || o.kind === BOX
const hasFont = (o: Obj) => o.font !== undefined

// ---- state ----
let model: Model
let zoom = 1
let snap = true
let tab: 'props' | 'objects' | 'fields' | 'formulas' | 'data' | 'backups' = 'props'
let preview: { rows: number; pages: number; replaced: string[] } | null = null
let section: string | null = null
let formula: string | null = null
const objects = new Map<string, Obj>()
const nodes = new Map<string, HTMLElement>()
const sectionNodes = new Map<string, HTMLElement>()
const selected = new Set<string>()
/** Pictures inserted in this session, shown as they are; others stay placeholders (the SDK gives no image data). */
const images = new Map<string, string>()

// ---- layout ----
document.head.append(h('style', { textContent: css }))
const bar = h('div', { id: 'bar' })
const view = h('div', { id: 'view', tabIndex: 0 })
const paper = h('div', { id: 'paper' })
const pages = h('div', { id: 'pages' })
const tabs = h('div', { id: 'tabs' })
const body = h('div', { id: 'body' })
const status = h('span', { id: 'status', textContent: 'Đang mở…' })
const toast = h('div', { id: 'toast' })
toast.setAttribute('role', 'alert')
view.append(paper)
bar.append(status)
// Orca's page has elements of its own in the body, so the layout lives in one box.
document.body.append(h('div', { id: 'app' }, bar, view, h('div', { id: 'side' }, tabs, body)), toast)

let toastTimer = 0
function fail(e: unknown) {
  toast.textContent = e instanceof Error ? e.message : String(e)
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.textContent = '' }, 7000) as unknown as number
}

// ---- Orca document ----
if (!orca.document) throw new Error('This file runs as a custom editor')
const file = await orca.document.session<ArrayBuffer>({
  decode: (c) => (c.kind === 'bytes' ? c.bytes : new ArrayBuffer(0)),
  encode: (bytes) => ({ kind: 'bytes', bytes }),
  debounceMs: 0
})
const readOnly = file.readOnly
const original = file.value.slice(0)
const report = new Report(async (bytes) => {
  file.change(bytes)
  await file.flush()
})
report.onSync = (s) => {
  status.textContent = s === 'saving' ? 'Đang cập nhật…' : s === 'ready' ? 'Đã cập nhật · Ctrl+S để lưu' : 'Lỗi cập nhật'
  if (s !== 'saving' && s !== 'ready') fail(s)
}
report.onProgress = (done) => { status.textContent = `Đang mở… ${Math.round(done * 100)}%` }
report.onWarning = fail
report.onReload = (m, lost) => {
  show(m)
  if (lost) fail('Crystal vừa khởi động lại; thay đổi cuối cùng chưa kịp ghi nhận. Hãy kiểm tra lại.')
}
orca.on('editor.flush', () => report.sync())
file.onReplace((bytes) => void openBytes(bytes))
addEventListener('pagehide', () => report.close())

async function openBytes(bytes: ArrayBuffer) {
  status.textContent = 'Đang mở…'
  try {
    const m = await report.open(bytes)
    forgetDrafts()
    if (!model) zoom = Math.max(.6, Math.min(1, Math.floor((view.clientWidth - 140) / (m.width / TWIP) * 20) / 20))
    show(m)
    status.textContent = `${objects.size} đối tượng`
  } catch (e) {
    status.textContent = 'Không mở được'
    paper.replaceChildren(h('p', { className: 'err', textContent: `Không mở được report.\n${(e as Error).message}` }))
  }
}

async function run(work: () => Promise<Patch>, after?: (p: Patch) => void) {
  if (readOnly) return
  try {
    const patch = await work()
    apply(patch)
    after?.(patch)
  } catch (e) {
    fail(e)
    redraw() // put anything drawn ahead of the answer back
  }
}
const edit = (ops: Op[], after?: (p: Patch) => void) => (ops.length ? run(() => report.edit(ops), after) : Promise.resolve())
const setProps = (props: Partial<Obj>, only: (o: Obj) => boolean = () => true) =>
  edit(chosen().filter(only).map((o) => ({ op: 'set', name: o.name, props })))

// ---- drawing ----
const chosen = () => [...selected].map((n) => objects.get(n)).filter((o): o is Obj => !!o)
const sectionOf = (name: string) => model.sections.find((s) => s.name === name)
function offset(name: string) {
  let y = 0
  for (const s of model.sections) { if (s.name === name) return y; y += s.h }
  return y
}

function show(m: Model) {
  if (preview) { preview = null; view.replaceChildren(paper) }
  model = m
  objects.clear()
  for (const o of m.objects) objects.set(o.name, o)
  for (const n of selected) if (!objects.has(n)) selected.delete(n)
  if (section && !sectionOf(section)) section = null
  redraw()
  drawBar()
  drawSide()
}

/** Group sections carry the number of their group, plus a letter when it has several: "Đầu nhóm 2b". */
function groupLabel(s: Section): string | null {
  const g = model.data.groups.findIndex((x) => x.secs.includes(s.name))
  if (g < 0) return null
  const alike = model.sections.filter((x) => x.kind === s.kind && model.data.groups[g]!.secs.includes(x.name))
  return `${SECTIONS[s.kind]} ${g + 1}${alike.length > 1 ? String.fromCharCode(97 + alike.indexOf(s) % 26) : ''}`
}

function redraw() {
  nodes.clear()
  sectionNodes.clear()
  const all = document.createDocumentFragment()
  const counts: Record<string, number> = {}
  let tiny = 0
  for (const s of model.sections) {
    const n = (counts[s.kind] = (counts[s.kind] ?? 0) + 1)
    const many = model.sections.filter((x) => x.kind === s.kind).length > 1
    const label = h('div', { className: 'lab', textContent: groupLabel(s) ?? SECTIONS[s.kind] + (many ? ` ${n}` : ''), title: s.name })
    // Sections too low for their name get a small mark each, side by side.
    tiny = s.h / TWIP < 16 ? tiny + 1 : 0
    label.dataset.name = s.name
    if (tiny) {
      label.classList.add('tiny')
      label.dataset.name = `${label.textContent} · ${s.name}`
      label.textContent = ''
      label.style.left = `${-14 * tiny}px`
    }
    label.onclick = () => { selected.clear(); section = s.name; tab = 'props'; mark(); drawSide() }
    const el = h('div', { className: 'sec' }, label)
    if (!readOnly) {
      const grip = h('div', { className: 'grip', title: 'Kéo để đổi chiều cao' })
      grip.onpointerdown = (e) => resizeSection(e, s.name)
      el.append(grip)
    }
    el.dataset.sec = s.name
    sectionNodes.set(s.name, el)
    styleSection(s)
    all.append(el)
  }
  for (const o of objects.values()) draw(o)
  paper.replaceChildren(all)
  paper.style.setProperty('zoom', String(zoom))
  mark()
}

function styleSection(s: Section) {
  const el = sectionNodes.get(s.name)!
  el.style.width = `${model.width / TWIP}px`
  el.style.height = `${s.h / TWIP}px`
  el.classList.toggle('sup', s.sup)
  el.style.backgroundColor = s.bg && !s.sup ? s.bg : ''
  // Keep together is on in nearly every report, so it gets no mark.
  const flags = [s.npb && 'trang mới trước', s.npa && 'trang mới sau', s.blank && 'ẩn nếu trống', s.under && 'nằm dưới', s.bottom && 'in cuối trang', s.csup && `ẩn khi: ${s.csup}`].filter(Boolean)
  const label = el.firstElementChild as HTMLElement
  label.classList.toggle('flag', flags.length > 0)
  label.title = [label.dataset.name, ...flags].join('\n')
}

const shortName = (ds: string): string => {
  // Totals and group names: Sum ({Table.Field}, {Table.Group})
  const total = /^(\w+) \(\{([^}]+)\}/.exec(ds)
  if (total) return `${total[1] === 'GroupName' ? 'Nhóm' : total[1]}: ${shortName(total[2]!)}`
  const inner = ds.replace(/^\{|\}$/g, '')
  return /^[@?#%]/.test(inner) ? inner : inner.slice(inner.lastIndexOf('.') + 1)
}
const LINES = ['none', 'solid', 'double', 'dashed', 'dotted']
const ALIGN = ['', 'left', 'center', 'right', 'justify', 'right']

function draw(o: Obj) {
  nodes.get(o.name)?.remove()
  const el = h('div', { className: `o k${o.kind}` })
  el.dataset.name = o.name
  const s = el.style
  place(el, o)
  if (o.sup) el.classList.add('sup')
  if (o.csup || o.ccolor) el.classList.add('cond')
  if (o.locked) el.classList.add('locked')
  if (isDrawing(o)) {
    const pen = `${Math.max(1, (o.thick ?? 20) / 20)}px ${LINES[o.style ?? 1]} ${o.color ?? '#000'}`
    if (o.kind === BOX) { s.border = pen; if (o.fill) s.backgroundColor = o.fill }
    else {
      // A wider transparent area makes a thin line easy to grab.
      const flat = o.y2 === o.y && o.sec2 === o.sec
      const stroke = h('div')
      stroke.style.cssText = flat ? `position:absolute;left:0;right:0;top:3px;border-top:${pen}` : `position:absolute;top:0;bottom:0;left:3px;border-left:${pen}`
      el.append(stroke)
    }
  } else if (o.text !== undefined || o.ds !== undefined && o.kind !== 9) {
    el.textContent = o.text !== undefined ? o.text.replace(/\{[^{}]+\}/g, (f) => `{${shortName(f)}}`) : shortName(o.ds!)
    s.fontFamily = `"${o.font}", serif`
    s.fontSize = `${(o.size ?? 10) * 96 / 72}px`
    if (o.b) s.fontWeight = '700'
    if (o.i) s.fontStyle = 'italic'
    if (o.u) s.textDecoration = 'underline'
    s.color = o.color ?? '#000'
    s.textAlign = ALIGN[o.al ?? 0] ?? ''
    if (o.rot) { s.writingMode = 'vertical-rl'; if (o.rot === 1) s.transform = 'rotate(180deg)' }
  } else {
    el.classList.add('ph')
    el.textContent = KINDS[o.kind] ?? 'Đối tượng'
    const image = o.kind === 6 && images.get(o.name)
    if (image) { el.textContent = ''; s.background = `url("${image}") center / 100% 100% no-repeat` }
  }
  if (o.bg) s.backgroundColor = o.bg
  o.border?.forEach((b, i) => { if (b) s.setProperty(`border-${['left', 'top', 'right', 'bottom'][i]}`, `1px ${LINES[b]} ${o.bc ?? '#000'}`) })
  el.title = `${KINDS[o.kind]} · ${o.name}${o.ds ? ` · ${o.ds}` : ''}${o.csup ? `\nẨn khi: ${o.csup}` : ''}${o.ccolor ? `\nMàu: ${o.ccolor}` : ''}`
  nodes.set(o.name, el)
  sectionNodes.get(o.sec)?.append(el)
}

function place(el: HTMLElement, o: Obj) {
  let { x, y } = o, w = o.w, height = o.h
  if (isDrawing(o)) {
    w = o.x2! - x
    height = offset(o.sec2 || o.sec) + o.y2! - offset(o.sec) - y
  }
  const s = el.style
  let left = x / TWIP, top = y / TWIP, pw = w / TWIP, ph = height / TWIP
  if (o.kind === LINE) { if (height === 0) { top -= 3; ph = 7 } else { left -= 3; pw = 7 } }
  s.left = `${left}px`; s.top = `${top}px`; s.width = `${pw}px`; s.height = `${ph}px`
}

/** For changes that make Crystal save and read the report again, which takes about a second. */
async function slowEdit(op: Op, after?: (p: Patch) => void) {
  const was = status.textContent
  status.textContent = 'Đang xử lý…'
  body.classList.add('busy')
  try { await edit([op], after) } finally {
    body.classList.remove('busy')
    if (status.textContent === 'Đang xử lý…') status.textContent = was
  }
}
async function enter(scope: string | null) {
  try {
    const m = await report.enter(scope)
    selected.clear()
    section = null
    formula = null
    forgetDrafts()
    show(m)
    view.scrollTop = 0
  } catch (e) { fail(e) }
}

function apply(p: Patch) {
  if (p.model) {
    if (p.model.scope !== model.scope) { selected.clear(); section = null; formula = null; forgetDrafts() }
    if (p.added?.length) { selected.clear(); for (const n of p.added) selected.add(n); section = null }
    show(p.model)
    return
  }
  if (p.data) model.data = p.data
  model.canUndo = p.canUndo
  model.canRedo = p.canRedo
  if (p.layout) {
    model.sections = p.layout
    if (section && !sectionOf(section)) section = null
    redraw()
  }
  for (const n of p.removed) { objects.delete(n); selected.delete(n); nodes.get(n)?.remove(); nodes.delete(n) }
  for (const s of p.sections) {
    const i = model.sections.findIndex((x) => x.name === s.name)
    if (i >= 0) { model.sections[i] = s; styleSection(s) }
  }
  for (const f of p.formulas) {
    const i = model.formulas.findIndex((x) => x.name === f.name)
    if (i >= 0) model.formulas[i] = f
    else model.formulas.push(f)
  }
  if (p.formulasRemoved?.length) model.formulas = model.formulas.filter((f) => !p.formulasRemoved!.includes(f.name))
  for (const o of p.objects) { objects.set(o.name, o); draw(o) }
  if (p.sections.length) for (const o of objects.values()) if (isDrawing(o) && o.sec2 !== o.sec) draw(o)
  if (p.added?.length) { selected.clear(); for (const n of p.added) selected.add(n); section = null }
  mark()
  drawBar()
  if (tab === 'props' || tab === 'objects' || p.data) drawSide()
}

const HANDLES = [['nw', 0, 0], ['n', .5, 0], ['ne', 1, 0], ['e', 1, .5], ['se', 1, 1], ['s', .5, 1], ['sw', 0, 1], ['w', 0, .5]] as const
function mark() {
  paper.querySelectorAll('.h').forEach((el) => el.remove())
  for (const [n, el] of nodes) el.classList.toggle('sel', selected.has(n))
  for (const [n, el] of sectionNodes) el.firstElementChild!.classList.toggle('on', section === n && !selected.size)
  if (selected.size !== 1 || readOnly) return
  const o = chosen()[0]
  const el = o && nodes.get(o.name)
  if (!o || !el || o.rot || o.locked) return
  const flat = o.kind === LINE ? (o.y2 === o.y && o.sec2 === o.sec ? 'ew' : 'ns') : ''
  for (const [dir, fx, fy] of HANDLES) {
    if (flat && (dir.length > 1 || !flat.includes(dir))) continue
    const dot = h('div', { className: 'h' })
    dot.style.cssText = `left:calc(${fx * 100}% - 4px);top:calc(${fy * 100}% - 4px);cursor:${dir}-resize`
    dot.dataset.dir = dir
    el.append(dot)
  }
}

// ---- mouse ----
type Box = { l: number; t: number; r: number; b: number }
const boxOf = (o: Obj): Box => {
  const top = offset(o.sec) + o.y
  return isDrawing(o) ? { l: o.x, t: top, r: o.x2!, b: offset(o.sec2 || o.sec) + o.y2! } : { l: o.x, t: top, r: o.x + o.w, b: top + o.h }
}
const around = (list: Box[]): Box => ({
  l: Math.min(...list.map((b) => b.l)), t: Math.min(...list.map((b) => b.t)), r: Math.max(...list.map((b) => b.r)), b: Math.max(...list.map((b) => b.b))
})
/** Pulls a dragged box onto the edges and centres of the objects that stay put. */
function guides(moving: Obj[]) {
  const names = new Set(moving.map((o) => o.name))
  const xs = new Set<number>(), ys = new Set<number>()
  for (const o of objects.values()) {
    if (names.has(o.name)) continue
    const b = boxOf(o)
    for (const v of [b.l, b.r, Math.round((b.l + b.r) / 2)]) xs.add(v)
    for (const v of [b.t, b.b, Math.round((b.t + b.b) / 2)]) ys.add(v)
  }
  const start = around(moving.map(boxOf))
  const lineX = h('div', { id: 'guide-x' }), lineY = h('div', { id: 'guide-y' })
  const pull = (d: number, free: number, edges: number[], lines: Set<number>, line: HTMLElement, side: 'left' | 'top', gutter: number) => {
    let best = (5 * TWIP) / zoom, out = d, at: number | null = null
    for (const v of lines) for (const e of edges) {
      const gap = Math.abs(v - e - free)
      if (gap < best) { best = gap; out = v - e; at = v }
    }
    if (at === null) line.remove()
    else { line.style[side] = `${at / TWIP + gutter}px`; if (!line.isConnected) paper.append(line) }
    return out
  }
  return {
    move(dx: number, dy: number, freeX: number, freeY: number): [number, number] {
      return [
        pull(dx, freeX, [start.l, start.r, (start.l + start.r) / 2], xs, lineX, 'left', 104),
        pull(dy, freeY, [start.t, start.b, (start.t + start.b) / 2], ys, lineY, 'top', 0)
      ]
    },
    clear() { lineX.remove(); lineY.remove() }
  }
}

const grid = (twips: number, free: boolean) => (snap && !free ? Math.round(twips / 60) * 60 : Math.round(twips))
function drag(e: PointerEvent, move: (dx: number, dy: number, e: PointerEvent) => void, end: (moved: boolean) => void) {
  const target = view
  let moved = false
  target.setPointerCapture(e.pointerId)
  const toTwips = TWIP / zoom
  const onMove = (m: PointerEvent) => {
    if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 3) return
    moved = true
    move((m.clientX - e.clientX) * toTwips, (m.clientY - e.clientY) * toTwips, m)
  }
  const stop = () => {
    target.removeEventListener('pointermove', onMove)
    target.removeEventListener('pointerup', stop)
    target.removeEventListener('pointercancel', stop)
    end(moved)
  }
  target.addEventListener('pointermove', onMove)
  target.addEventListener('pointerup', stop)
  target.addEventListener('pointercancel', stop)
}

/** The props an object needs to sit at a new place; lines and boxes carry their far end along. */
function movedTo(o: Obj, dx: number, dy: number): Partial<Obj> {
  const bottom = isDrawing(o) ? o.y2! : o.y + o.h
  const limit = sectionOf(isDrawing(o) ? o.sec2 || o.sec : o.sec)!.h
  dx = Math.max(dx, -o.x)
  dy = Math.min(Math.max(dy, -o.y), Math.max(0, limit - bottom))
  return isDrawing(o) ? { x: o.x + dx, x2: o.x2! + dx, y: o.y + dy, y2: o.y2! + dy } : { x: o.x + dx, y: o.y + dy }
}
const setOps = (changes: [Obj, Partial<Obj>][]): Op[] => changes.map(([o, props]) => ({ op: 'set', name: o.name, props }))

view.addEventListener('pointerdown', (e) => {
  const target = e.target as HTMLElement
  if (preview || !model || e.button !== 0 || target.closest('textarea,.lab,.grip')) return
  view.focus({ preventScroll: true })
  e.preventDefault()
  if (target.dataset.dir) return resize(e, target.dataset.dir)
  const name = target.closest<HTMLElement>('.o')?.dataset.name
  if (!name) return band(e)
  section = null
  if (e.shiftKey || e.ctrlKey) { if (!selected.delete(name)) selected.add(name) }
  else if (!selected.has(name)) { selected.clear(); selected.add(name) }
  if (tab === 'formulas' || tab === 'backups') tab = 'props'
  mark(); drawBar(); drawSide()
  if (readOnly || !selected.has(name) || chosen().some((o) => o.locked)) return
  const items = chosen()
  let changes: [Obj, Partial<Obj>][] = []
  let into: string | null = null
  const only = items.length === 1 && !isDrawing(items[0]!) ? items[0]! : null
  const guide = guides(items)
  drag(e, (dx, dy, m) => {
    const lead = objects.get(name)!
    const freeX = dx, freeY = dy
    dx = grid(lead.x + dx, m.altKey) - lead.x
    dy = grid(lead.y + dy, m.altKey) - lead.y
    if (snap && !m.altKey) [dx, dy] = guide.move(dx, dy, freeX, freeY).map(Math.round) as [number, number]
    else guide.clear()
    into = null
    if (only) {
      // One object may be carried into another section.
      const at = offset(only.sec) + only.y + dy
      const s = model.sections.find((q) => at >= offset(q.name) && at < offset(q.name) + q.h)
      if (s && s.name !== only.sec && s.h >= only.h) {
        into = s.name
        const y = Math.min(at - offset(s.name), s.h - only.h)
        changes = [[only, { x: Math.max(0, only.x + dx), y }]]
        place(nodes.get(only.name)!, { ...only, ...changes[0]![1], y: y + offset(s.name) - offset(only.sec) })
        return
      }
    }
    changes = items.map((o) => [o, movedTo(o, dx, dy)])
    for (const [o, p] of changes) place(nodes.get(o.name)!, { ...o, ...p })
  }, (moved) => {
    guide.clear()
    if (!moved) return
    if (into) void edit([{ op: 'move', name: only!.name, sec: into, ...changes[0]![1] }])
    else void edit(setOps(changes))
  })
})

function resize(e: PointerEvent, dir: string) {
  const o = chosen()[0]!
  const far = isDrawing(o)
  let props: Partial<Obj> = {}
  drag(e, (dx, dy, m) => {
    let left = o.x, top = o.y, right = far ? o.x2! : o.x + o.w, bottom = far ? o.y2! : o.y + o.h
    const cross = far && o.sec2 !== o.sec
    if (dir.includes('w')) left = Math.max(0, Math.min(grid(left + dx, m.altKey), right - 30))
    if (dir.includes('e')) right = Math.max(grid(right + dx, m.altKey), left + 30)
    if (dir.includes('n')) top = Math.max(0, cross ? grid(top + dy, m.altKey) : Math.min(grid(top + dy, m.altKey), bottom - 30))
    if (dir.includes('s')) bottom = Math.min(Math.max(grid(bottom + dy, m.altKey), cross ? 0 : top + 30), sectionOf(far ? o.sec2 || o.sec : o.sec)!.h)
    props = far ? { x: left, y: top, x2: right, y2: bottom } : { x: left, y: top, w: right - left, h: bottom - top }
    place(nodes.get(o.name)!, { ...o, ...props })
  }, (moved) => { if (moved) void edit(setOps([[o, props]])) })
}

function band(e: PointerEvent) {
  const box = h('div', { id: 'band' })
  const keep = e.shiftKey || e.ctrlKey ? new Set(selected) : new Set<string>()
  const base = paper.getBoundingClientRect()
  const rect = { l: 0, t: 0, r: 0, b: 0 }
  drag(e, (_x, _y, m) => {
    if (!box.isConnected) paper.append(box)
    rect.l = Math.min(e.clientX, m.clientX); rect.r = Math.max(e.clientX, m.clientX)
    rect.t = Math.min(e.clientY, m.clientY); rect.b = Math.max(e.clientY, m.clientY)
    box.style.cssText = `left:${(rect.l - base.left) / zoom}px;top:${(rect.t - base.top) / zoom}px;width:${(rect.r - rect.l) / zoom}px;height:${(rect.b - rect.t) / zoom}px`
  }, (moved) => {
    box.remove()
    selected.clear()
    section = null
    for (const n of keep) selected.add(n)
    if (moved) for (const [n, el] of nodes) {
      const r = el.getBoundingClientRect()
      if (r.left >= rect.l && r.right <= rect.r && r.top >= rect.t && r.bottom <= rect.b) selected.add(n)
    }
    mark(); drawBar(); if (tab === 'props') drawSide()
  })
}

/** A section may not be shorter than what stands in it. */
const minHeight = (name: string) => Math.max(0, ...[...objects.values()].map((o) =>
  isDrawing(o) ? Math.max(o.sec === name ? o.y : 0, o.sec2 === name ? o.y2! : 0) : o.sec === name ? o.y + o.h : 0))
function resizeSection(e: PointerEvent, name: string) {
  e.preventDefault()
  e.stopPropagation()
  const was = sectionOf(name)!.h, min = minHeight(name)
  let next = was
  drag(e, (_dx, dy, m) => {
    next = Math.max(min, grid(was + dy, m.altKey))
    sectionNodes.get(name)!.style.height = `${next / TWIP}px`
  }, (moved) => { if (moved) void edit([{ op: 'section', name, h: next }]) })
}

view.addEventListener('dblclick', (e) => {
  const o = objects.get((e.target as HTMLElement).closest<HTMLElement>('.o')?.dataset.name ?? '')
  if (o?.sub) return void enter(o.sub)
  if (!o || readOnly) return
  if (o.text !== undefined) return o.locked ? fail(o.locked) : editText(o)
  if (o.ds?.startsWith('{@')) { formula = o.ds.slice(2, -1); tab = 'formulas'; drawSide() }
})
function editText(o: Obj) {
  const el = nodes.get(o.name)!
  const input = h('textarea', { value: o.text! })
  let done = false
  const finish = (keep: boolean) => {
    if (done) return
    done = true
    input.remove()
    if (keep && input.value !== o.text) void edit([{ op: 'set', name: o.name, props: { text: input.value } }])
    view.focus({ preventScroll: true })
  }
  input.onblur = () => finish(true)
  input.onkeydown = (e) => {
    e.stopPropagation()
    if (e.key === 'Escape') finish(false)
    if (e.key === 'Enter' && e.ctrlKey) finish(true)
  }
  el.append(input)
  input.focus()
  input.select()
}

view.addEventListener('dragover', (e) => { if (!readOnly) e.preventDefault() })
view.addEventListener('drop', (e) => {
  e.preventDefault()
  const ds = e.dataTransfer?.getData('text/plain')
  const el = (e.target as HTMLElement).closest<HTMLElement>('.sec')
  if (!ds || !el) return
  const r = el.getBoundingClientRect()
  add(el.dataset.sec!, (e.clientX - r.left) * TWIP / zoom, (e.clientY - r.top) * TWIP / zoom, ds)
})
function add(sec: string, x: number, y: number, ds?: string) {
  const height = Math.min(255, sectionOf(sec)!.h)
  void edit([{
    op: 'add', sec, x: grid(Math.max(0, x), false), y: Math.max(0, Math.min(grid(y, false), sectionOf(sec)!.h - height)),
    w: 1800, h: height, ...(ds ? { ds } : { text: 'Văn bản' })
  }], (p) => { const o = objects.get(p.added![0]!); if (!ds && o) editText(o) })
}
/** Where a new object goes when nobody pointed: the chosen section, else the first roomy one on screen. */
function target(min: number) {
  const top = view.getBoundingClientRect().top
  const sec = section ?? chosen()[0]?.sec ?? model.sections.find((s) => s.h >= min && sectionNodes.get(s.name)!.getBoundingClientRect().bottom > top)?.name
  if (!sec) fail('Chưa có section nào đủ cao. Kéo mép dưới của section để nới ra.')
  return sec
}
function addHere(ds?: string) {
  const sec = target(255)
  if (sec) add(sec, 60, 0, ds)
}
function addShape(shape: 'line' | 'box') {
  const sec = target(shape === 'box' ? 240 : 60)
  if (!sec) return
  const room = sectionOf(sec)!.h
  if (shape === 'box' && room < 120) return fail('Section này quá thấp để vẽ khung. Kéo mép dưới để nới ra.')
  const x2 = Math.min(3060, model.width)
  const at = shape === 'line' ? { y: Math.min(60, room), y2: Math.min(60, room) } : { y: 30, y2: Math.min(room - 30, 630) }
  void edit([{ op: 'add', shape, sec, x: 60, x2, ...at }])
}

const PICTURE_MB = 3
const picker = h('input', { type: 'file', accept: '.png,.jpg,.jpeg,.bmp,.tif,.tiff' })
picker.onchange = async () => {
  const file = picker.files?.[0]
  picker.value = ''
  const sec = file && target(0)
  if (!file || !sec) return
  if (file.size > PICTURE_MB * 1e6) return fail(`Ảnh lớn hơn ${PICTURE_MB} MB. Hãy thu nhỏ ảnh trước khi chèn.`)
  let w = 0, height = 0
  try {
    // At 96 dpi a pixel is 15 twips; a logo starts at most 6 x 3 cm, and no wider than the page.
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, 3400 / (bitmap.width * TWIP), 1700 / (bitmap.height * TWIP), (model.width - 60) / (bitmap.width * TWIP))
    w = Math.max(15, Math.round(bitmap.width * TWIP * scale)); height = Math.max(15, Math.round(bitmap.height * TWIP * scale))
    bitmap.close()
  } catch { /* TIFF: Edge cannot read it, so Crystal picks the size */ }
  const ops: Op[] = []
  if (height > sectionOf(sec)!.h) ops.push({ op: 'section', name: sec, h: height })
  ops.push({ op: 'picture', sec, x: 60, y: 0, ext: file.name.split('.').pop()!.toLowerCase(), data: toBase64(new Uint8Array(await file.arrayBuffer())), ...(w ? { w, h: height } : {}) })
  const url = URL.createObjectURL(file)
  status.textContent = 'Đang chèn ảnh…'
  await edit(ops, (p) => { for (const n of p.added ?? []) { images.set(n, url); const o = objects.get(n); if (o) draw(o) } mark() })
}

const addSection = (after: string) => edit([{ op: 'addSection', after, h: 300 }], (p) => {
  const made = p.sections.find((s) => s.name !== after)
  if (made) { selected.clear(); section = made.name; mark(); drawBar(); drawSide() }
})
const deleteSection = (name: string) => edit([{ op: 'deleteSection', name }], () => { section = null; drawSide() })

// ---- commands ----
const remove = () => edit(chosen().map((o) => ({ op: 'delete', name: o.name })))
const duplicate = () => edit(chosen().filter((o) => !isDrawing(o) || o.sec === o.sec2).map((o) => {
  const p = movedTo(o, 120, 120)
  return { op: 'add', copy: o.name, sec: o.sec, x: p.x, y: p.y }
}))
function nudge(dx: number, dy: number) { void edit(setOps(chosen().map((o) => [o, movedTo(o, dx, dy)]))) }
async function copy(cut = false) {
  if (!selected.size) return
  try {
    await report.copy([...selected])
    if (cut) await remove()
    status.textContent = 'Đã chép'
  } catch (e) { fail(e) }
}
/** Into the chosen section, else the section each object came from, made taller when needed. */
async function paste() {
  if (readOnly) return
  try {
    const clips = await report.clipboard()
    if (!clips.length) return fail('Chưa có gì để dán.')
    const target = section ?? null
    const need = new Map<string, number>()
    const ops: Op[] = []
    clips.forEach((c, clip) => {
      const s = (target ? sectionOf(target) : model.sections.find((q) => q.name === c.sec && q.kind === c.secKind) ?? model.sections.find((q) => q.kind === c.secKind)) ?? model.sections[0]!
      const taken = [...objects.values()].some((o) => o.sec === s.name && o.x === c.x && o.y === c.y)
      const x = c.x + (taken ? 120 : 0), y = c.y + (taken ? 120 : 0)
      need.set(s.name, Math.max(need.get(s.name) ?? 0, y + (isDrawing(c) ? c.y2! - c.y : c.h)))
      ops.push({ op: 'add', clip, sec: s.name, x, y })
    })
    const grow = [...need].filter(([n, height]) => height > sectionOf(n)!.h).map(([name, height]) => ({ op: 'section', name, h: height }))
    await edit([...grow, ...ops])
  } catch (e) { fail(e) }
}
function distribute(axis: 'x' | 'y') {
  const size = axis === 'x' ? 'w' : 'h'
  const list = chosen().filter((o) => !isDrawing(o)).sort((a, b) => a[axis] - b[axis])
  if (list.length < 3) return fail('Chọn ít nhất 3 đối tượng để chia đều.')
  if (axis === 'y' && list.some((o) => o.sec !== list[0]!.sec)) return fail('Chia đều theo chiều dọc cần các đối tượng cùng section.')
  const first = list[0]!, last = list.at(-1)!
  const space = (last[axis] + last[size] - first[axis] - list.reduce((n, o) => n + o[size], 0)) / (list.length - 1)
  if (space < 0) return fail('Các đối tượng đang chồng lên nhau, không đủ chỗ để chia đều.')
  let at = first[axis]
  void edit(setOps(list.map((o): [Obj, Partial<Obj>] => { const v = Math.max(0, Math.round(at)); at += o[size] + space; return [o, { [axis]: v }] }).slice(1, -1)))
}
function align(how: 'left' | 'right' | 'top' | 'width' | 'height') {
  const list = chosen().filter((o) => !isDrawing(o))
  const lead = list[0]
  if (!lead) return
  void edit(setOps(list.slice(1).map((o) => [o,
    how === 'left' ? { x: lead.x } : how === 'right' ? { x: Math.max(0, lead.x + lead.w - o.w) }
      : how === 'height' ? { h: Math.min(lead.h, Math.max(15, sectionOf(o.sec)!.h - o.y)) }
      : how === 'top' ? { y: Math.min(lead.y, Math.max(0, sectionOf(o.sec)!.h - o.h)) } : { w: lead.w }])))
}
function setZoom(z: number) { zoom = Math.min(3, Math.max(.3, Math.round(z * 10) / 10)); sizePages(); paper.style.setProperty('zoom', String(zoom)); drawBar() }
const undo = () => run(() => report.undo())
const redo = () => run(() => report.redo())

addEventListener('keydown', (e) => {
  const typing = (e.target as HTMLElement).closest('input,textarea,select')
  const ctrl = e.ctrlKey || e.metaKey
  const key = e.key.toLowerCase()
  if (ctrl && key === 'f') { e.preventDefault(); find.focus(); find.select(); return }
  if (typing || !model) return
  if (preview) { if (key === 'escape') closePreview(); return }
  const step = e.shiftKey ? 150 : 15
  const act = ctrl && key === 'z' ? (e.shiftKey ? redo : undo)
    : ctrl && key === 'y' ? redo
    : ctrl && key === 'd' ? duplicate
    : ctrl && key === 'c' ? () => copy()
    : ctrl && key === 'x' && !readOnly ? () => copy(true)
    : ctrl && key === 'v' ? paste
    : ctrl && key === 'a' ? () => { for (const n of objects.keys()) selected.add(n); mark(); drawBar(); drawSide() }
    : ctrl ? null
    : key === 'delete' ? remove
    : key === 'escape' ? () => { selected.clear(); section = null; mark(); drawBar(); drawSide() }
    : key === 'f2' && selected.size === 1 && !readOnly ? () => { const o = chosen()[0]!; if (o.text !== undefined && !o.locked) editText(o) }
    : selected.size && key === 'arrowleft' ? () => nudge(-step, 0)
    : selected.size && key === 'arrowright' ? () => nudge(step, 0)
    : selected.size && key === 'arrowup' ? () => nudge(0, -step)
    : selected.size && key === 'arrowdown' ? () => nudge(0, step)
    : null
  if (act) { e.preventDefault(); void act() }
})
view.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); setZoom(zoom + (e.deltaY < 0 ? .1 : -.1)) } }, { passive: false })

// ---- toolbar ----
const find = h('input', { type: 'search', placeholder: 'Tìm text, field… (Ctrl+F)' })
let hit = -1
find.oninput = () => { hit = -1 }
find.onkeydown = (e) => {
  if (e.key !== 'Enter') return
  const q = find.value.trim().toLocaleLowerCase('vi')
  const hits = [...objects.values()].filter((o) => q && `${o.text ?? ''} ${o.ds ?? ''} ${o.name}`.toLocaleLowerCase('vi').includes(q))
  if (!hits.length) return fail('Không tìm thấy.')
  hit = (hit + (e.shiftKey ? hits.length - 1 : 1) + hits.length) % hits.length
  const o = hits[Math.max(hit, 0)]!
  selected.clear(); selected.add(o.name); section = null
  mark(); drawBar(); drawSide()
  nodes.get(o.name)!.scrollIntoView({ block: 'center', inline: 'center' })
}
const button = (text: string, title: string, onclick: () => unknown, disabled = false, on = false) => {
  const b = h('button', { textContent: text, title, onclick, disabled, className: on ? 'on' : '' })
  b.setAttribute('aria-label', title)
  return b
}
const gap = () => h('span', { className: 'gap' })
function drawBar() {
  if (!model) return
  if (preview) return drawPreviewBar()
  const none = readOnly || !selected.size
  const several = readOnly || selected.size < 2
  const inside = model.scope === null ? [] : [button('← Report chính', 'Quay lại report chính', () => enter(null)), h('span', { className: 'crumb', textContent: model.scope, title: `Đang sửa subreport ${model.scope}` }), gap()]
  bar.replaceChildren(...inside,
    button('↶', 'Hoàn tác (Ctrl+Z)', undo, readOnly || !model.canUndo), button('↷', 'Làm lại (Ctrl+Y)', redo, readOnly || !model.canRedo), gap(),
    button('+ Text', 'Thêm text', () => addHere(), readOnly), button('+ Kẻ', 'Thêm đường kẻ', () => addShape('line'), readOnly),
    button('+ Khung', 'Thêm khung', () => addShape('box'), readOnly), button('+ Hình', 'Chèn hình hoặc logo (PNG, JPG, BMP)', () => picker.click(), readOnly), gap(),
    button('Nhân đôi', 'Nhân đôi (Ctrl+D)', duplicate, none), button('Xóa', 'Xóa (Delete)', remove, none), gap(),
    button('⇤', 'Căn trái theo đối tượng chọn đầu tiên', () => align('left'), several), button('⇥', 'Căn phải', () => align('right'), several),
    button('⤒', 'Căn mép trên', () => align('top'), several), button('↔', 'Cùng chiều rộng', () => align('width'), several), button('↕', 'Cùng chiều cao', () => align('height'), several),
    button('⋯', 'Chia đều khoảng cách ngang', () => distribute('x'), readOnly || selected.size < 3), button('⋮', 'Chia đều khoảng cách dọc', () => distribute('y'), readOnly || selected.size < 3), gap(),
    button('Lưới', 'Bám lưới (giữ Alt để tắt tạm)', () => { snap = !snap; drawBar() }, false, snap),
    button('−', 'Thu nhỏ', () => setZoom(zoom - .1)), button(`${Math.round(zoom * 100)}%`, 'Về 100%', () => setZoom(1)), button('+', 'Phóng to (Ctrl+lăn chuột)', () => setZoom(zoom + .1)), gap(),
    find, button('Sao lưu', 'Các bản trước khi sửa', () => { tab = 'backups'; drawSide() }, false, tab === 'backups'),
    button('Xem trước', 'Xem bản in với dữ liệu giả', () => openPreview(5)), status)
}
async function restore(read: () => Promise<ArrayBuffer>) {
  try {
    show(await report.replace(await read()))
    status.textContent = 'Đã khôi phục · Ctrl+S để lưu'
  } catch (e) { fail(e) }
}

// ---- preview ----
const PAGE = 1400 // pixels a page is drawn at
async function openPreview(rows: number) {
  status.textContent = 'Đang tạo bản xem trước…'
  try {
    preview = { rows, ...(await report.preview(rows)) }
  } catch (e) {
    status.textContent = ''
    return fail(`Không tạo được bản xem trước.\n${(e as Error).message}`)
  }
  const seen = new IntersectionObserver((entries) => {
    for (const x of entries) if (x.isIntersecting) { seen.unobserve(x.target); void drawPage(x.target as HTMLCanvasElement) }
  }, { root: view, rootMargin: '600px' })
  const made = Array.from({ length: Math.min(preview.pages, 200) }, (_, i) => {
    const c = h('canvas', { width: PAGE, height: Math.round(PAGE * 1.414) })
    c.dataset.page = String(i)
    c.setAttribute('aria-label', `Trang ${i + 1}`)
    return c
  })
  pages.replaceChildren(...made)
  view.replaceChildren(pages)
  view.scrollTop = 0
  sizePages()
  for (const c of made) seen.observe(c)
  status.textContent = `${preview.pages} trang · dữ liệu giả`
  drawBar()
  drawSide()
}
async function drawPage(canvas: HTMLCanvasElement) {
  try {
    const png = await report.page(Number(canvas.dataset.page), PAGE)
    const image = await createImageBitmap(new Blob([png as BufferSource], { type: 'image/png' }))
    canvas.width = image.width
    canvas.height = image.height
    canvas.getContext('2d')!.drawImage(image, 0, 0)
    canvas.dataset.drawn = '1'
    sizePages()
  } catch (e) { fail(e) }
}
function sizePages() {
  if (!preview) return
  const sheet = (model.width + model.margins[0]! + model.margins[2]!) / TWIP
  pages.querySelectorAll('canvas').forEach((c) => { c.style.width = `${sheet * zoom}px` })
}
function closePreview() {
  preview = null
  view.replaceChildren(paper)
  pages.replaceChildren()
  paper.style.setProperty('zoom', String(zoom))
  status.textContent = `${objects.size} đối tượng`
  drawBar()
  drawSide()
}
async function savePdf() {
  try {
    const data = await report.pdf()
    await orca.files?.saveAs({ suggestedName: 'xem-truoc.pdf', mimeType: 'application/pdf', data })
  } catch (e) { fail(e) }
}
function drawPreviewBar() {
  const rows = h('select', { title: 'Số dòng dữ liệu giả' }, ...[1, 5, 20, 50, 200].map((n) => h('option', { value: String(n), textContent: `${n} dòng` })))
  rows.value = String(preview!.rows)
  rows.onchange = () => void openPreview(+rows.value)
  bar.replaceChildren(button('← Quay lại sửa', 'Quay lại sửa (Esc)', closePreview), gap(), rows, button('Làm mới', 'Tạo lại', () => openPreview(preview!.rows)),
    button('Lưu PDF', 'Lưu bản xem trước', savePdf, !orca.files), gap(),
    button('−', 'Thu nhỏ', () => setZoom(zoom - .1)), button(`${Math.round(zoom * 100)}%`, 'Về 100%', () => setZoom(1)), button('+', 'Phóng to', () => setZoom(zoom + .1)), status)
}

// ---- side panel ----
function drawSide() {
  if (preview) {
    tabs.replaceChildren(h('b', { textContent: 'Xem trước' }))
    body.replaceChildren(note(`Dữ liệu ở đây là giả, không lấy từ database.${model.data.filter || model.data.groupFilter ? ' Điều kiện lọc của report được bỏ qua, vì dữ liệu giả sẽ không khớp.' : ''}`), ...(preview.replaced.length
      ? [note('Các công thức sau không chạy được với dữ liệu giả hoặc trên máy này, nên chỉ hiện tên hoặc số 0:'), ...preview.replaced.map((n) => h('div', { textContent: `@${n}` }))] : []))
    return
  }
  tabs.replaceChildren(...([['props', 'Thuộc tính'], ['objects', 'Đối tượng'], ['fields', 'Field'], ['formulas', 'Công thức'], ['data', 'Dữ liệu']] as const).map(([id, text]) =>
    button(text, text, () => { tab = id; drawSide() }, false, tab === id)))
  body.replaceChildren(...(tab === 'props' ? propsView() : tab === 'objects' ? objectsView() : tab === 'fields' ? fieldsView() : tab === 'backups' ? backupsView() : tab === 'data' ? dataView(ui) : formulasView()))
  if (readOnly) body.querySelectorAll<HTMLInputElement>('input:not([type=search]),textarea,select').forEach((el) => { el.disabled = true })
}
const row = (label: string, control: HTMLElement) => h('label', { className: 'row' }, h('span', { className: 'muted', textContent: label }), control)
const note = (text: string) => h('div', { className: 'muted', textContent: text })
function check(text: string, value: boolean, set: (v: boolean) => unknown) {
  const box = h('input', { type: 'checkbox', checked: value })
  box.onchange = () => set(box.checked)
  return h('label', {}, box, ` ${text}`)
}
function number(value: number | undefined, set: (v: number) => unknown, step = .1) {
  const input = h('input', { type: 'number', step: String(step), value: value === undefined ? '' : String(+value.toFixed(2)) })
  input.onchange = () => { if (input.value !== '' && Number.isFinite(+input.value)) void set(+input.value) }
  return input
}
function color(value: string | null | undefined, set: (v: string) => unknown) {
  const input = h('input', { type: 'color', value: value ?? '#ffffff' })
  input.onchange = () => set(input.value)
  return input
}

function propsView(): HTMLElement[] {
  const list = chosen()
  if (!list.length) {
    const s = section && sectionOf(section)
    if (s) {
      const flag = (key: 'npb' | 'npa' | 'keep' | 'blank' | 'under' | 'bottom', text: string) => check(text, !!s[key], (v) => edit([{ op: 'section', name: s.name, [key]: v }]))
      const used = [...objects.values()].some((o) => o.sec === s.name || o.sec2 === s.name)
      return [
        h('b', { textContent: `${SECTIONS[s.kind]} · ${s.name}` }),
        row('Cao (cm)', number(s.h / CM, (v) => edit([{ op: 'section', name: s.name, h: Math.max(minHeight(s.name), Math.round(v * CM)) }]))),
        check('Ẩn section', s.sup, (v) => edit([{ op: 'section', name: s.name, sup: v }])),
        group('Khi in', flag('npb', 'Sang trang mới trước'), flag('npa', 'Sang trang mới sau'), flag('keep', 'Giữ trên cùng một trang'),
          flag('blank', 'Ẩn nếu trống'), flag('under', 'Nằm dưới các section sau (underlay)'), flag('bottom', 'In ở cuối trang')),
        group('Điều kiện', ...condition('Ẩn section khi công thức đúng:', s.csup, (v) => edit([{ op: 'section', name: s.name, csup: v }]),
          [['Từ trang 2', 'PageNumber > 1'], ['Dòng chẵn', 'RecordNumber mod 2 = 0']])),
        h('div', { className: 'line' }, button('+ Section bên dưới', 'Thêm section trống bên dưới, cùng loại', () => addSection(s.name), readOnly),
          button('Xóa section', used ? 'Section còn đối tượng: xóa hoặc chuyển chúng đi trước' : 'Xóa section trống này', () => deleteSection(s.name), readOnly || used))
      ]
    }
    return [note('Bấm vào đối tượng để sửa. Bấm đúp vào text để gõ trực tiếp.'), note('Shift+bấm hoặc quét chuột: chọn nhiều. Phím mũi tên: dịch từng chút, thêm Shift để dịch nhanh.'), note('Bấm tên section bên trái để đổi chiều cao hoặc ẩn section.')]
  }
  const same = <K extends keyof Obj>(key: K, from = list): Obj[K] | undefined => (from.every((o) => o[key] === from[0]?.[key]) ? from[0]?.[key] : undefined)
  const out: HTMLElement[] = []
  const one = list.length === 1 ? list[0]! : null
  out.push(h('b', { textContent: one ? `${KINDS[one.kind]} · ${one.name}` : `${list.length} đối tượng` }))
  if (one?.ds) out.push(note(one.ds))
  if (one?.sub) out.push(button('Mở subreport để sửa', 'Mở subreport (bấm đúp)', () => enter(one.sub!)))
  const locked = list.find((o) => o.locked)?.locked
  if (locked) return [...out, h('div', { className: 'err', textContent: locked })]
  if (one?.ds?.startsWith('{@')) out.push(button('Sửa công thức', 'Sửa công thức', () => { formula = one.ds!.slice(2, -1); tab = 'formulas'; drawSide() }))
  if (one?.text !== undefined) {
    const input = h('textarea', { value: one.text })
    input.onchange = () => void setProps({ text: input.value })
    out.push(input)
  }
  const cell = (label: string, el: HTMLElement) => h('label', {}, h('span', { className: 'muted', textContent: label }), el)
  if (list.every((o) => !isDrawing(o))) {
    const size = (key: 'x' | 'y' | 'w' | 'h') => number(same(key) === undefined ? undefined : same(key)! / CM, (v) => {
      const t = Math.max(key === 'w' || key === 'h' ? 15 : 0, Math.round(v * CM))
      return edit(setOps(list.map((o) => {
        const room = sectionOf(o.sec)!.h
        return [o, { [key]: key === 'y' ? Math.min(t, Math.max(0, room - o.h)) : key === 'h' ? Math.min(t, Math.max(15, room - o.y)) : t }]
      })))
    })
    out.push(h('div', { className: 'two' }, cell('X', size('x')), cell('Y', size('y')), cell('R', size('w')), cell('C', size('h'))), note('Đơn vị cm · R: rộng, C: cao'))
  }
  const fonts = list.filter(hasFont)
  if (fonts.length) {
    const name = h('input', { value: same('font', fonts) ?? '', placeholder: 'Nhiều font' })
    name.setAttribute('list', 'fonts')
    name.onchange = () => { if (name.value.trim()) void setProps({ font: name.value.trim() }, hasFont) }
    out.push(row('Font', name), row('Cỡ chữ', number(same('size', fonts), (v) => (v > 0 ? setProps({ size: v }, hasFont) : 0), .5)))
    const flag = (key: 'b' | 'i' | 'u', text: string, title: string) => {
      const on = fonts.every((o) => o[key])
      return button(text, title, () => setProps({ [key]: !on }, hasFont), readOnly, on)
    }
    out.push(h('div', { className: 'line' }, flag('b', 'B', 'Đậm'), flag('i', 'I', 'Nghiêng'), flag('u', 'U', 'Gạch chân')))
    const al = same('al', fonts)
    out.push(h('div', { className: 'line' }, ...([[1, 'Trái'], [2, 'Giữa'], [3, 'Phải'], [4, 'Đều']] as const).map(([v, text]) =>
      button(text, `Căn ${text.toLowerCase()}`, () => setProps({ al: v }, hasFont), readOnly, al === v))))
  }
  const colored = (o: Obj) => hasFont(o) || isDrawing(o)
  if (list.some(colored)) out.push(row('Màu', color(list.find(colored)!.color ?? '#000000', (v) => setProps({ color: v }, colored))))
  if (fonts.length) {
    const clear = button('Bỏ nền', 'Bỏ màu nền', () => setProps({ bg: null }, hasFont), readOnly)
    out.push(row('Nền', h('div', { className: 'two' }, color(same('bg', fonts), (v) => setProps({ bg: v }, hasFont)), clear)))
  }
  const lines = list.filter(isDrawing)
  if (lines.length) {
    const style = h('select', {}, ...['', 'Liền', 'Đôi', 'Gạch', 'Chấm'].map((t, i) => h('option', { value: String(i), textContent: t, hidden: !i })))
    style.value = String(same('style', lines) ?? 0)
    style.onchange = () => void setProps({ style: +style.value }, isDrawing)
    const thick = same('thick', lines)
    out.push(row('Nét', style), row('Dày (pt)', number(thick === undefined ? undefined : thick / 20, (v) => setProps({ thick: Math.max(1, Math.round(v * 20)) }, isDrawing), .25)))
  }
  out.push(check('Ẩn (Suppress)', list.every((o) => o.sup), (v) => setProps({ sup: v })))
  if (fonts.length) out.push(check('Tự giãn chiều cao (Can Grow)', fonts.every((o) => o.grow), (v) => setProps({ grow: v }, hasFont)))
  const fields = list.filter((o) => o.kind === 1 && o.fmt)
  const numbers = fields.filter((o) => o.fmt!.dp !== undefined)
  const dates = fields.filter((o) => o.fmt!.order !== undefined)
  if (numbers.length && numbers.length === list.length) out.push(group('Định dạng số', ...numberFormat(numbers)))
  if (dates.length && dates.length === list.length) out.push(group('Định dạng ngày', ...dateFormat(dates)))
  if (fields.length === list.length) out.push(check('Ẩn nếu trùng dòng trên', fields.every((o) => o.fmt!.dup), (v) => editFormat(fields, { dup: v })))
  const boxed = list.filter((o) => !isDrawing(o))
  if (boxed.length === list.length) out.push(group('Viền', ...borders(boxed)))
  const csup = same('csup') ?? (list.some((o) => o.csup) ? null : '')
  const conditions = condition('Ẩn khi công thức đúng:', csup, (v) => setProps({ csup: v }), [
    ...(numbers.length === list.length ? [['Bằng 0', 'CurrentFieldValue = 0']] as [string, string][] : []),
    ...(fields.length === list.length ? [['Trống', 'IsNull(CurrentFieldValue)']] as [string, string][] : []),
    ['Từ trang 2', 'PageNumber > 1']])
  if (fields.length === list.length) {
    const ccolor = same('ccolor') ?? (list.some((o) => o.ccolor) ? null : '')
    conditions.push(...condition('Màu chữ theo công thức:', ccolor, (v) => setProps({ ccolor: v }),
      numbers.length === list.length ? [['Âm thì đỏ', 'if CurrentFieldValue < 0 then crRed else crBlack']] : [['Đỏ khi trống', 'if IsNull(CurrentFieldValue) then crRed else crBlack']]))
  }
  out.push(group('Điều kiện', ...conditions))
  return out
}

const opened = new Set<string>(['Điều kiện lọc'])
/** A part of the side panel that opens on click and stays open while the panel redraws. */
function group(title: string, ...children: HTMLElement[]) {
  const box = h('details', { open: opened.has(title) }, h('summary', { textContent: title }), h('div', { className: 'grp' }, ...children))
  box.ontoggle = () => { if (box.open) opened.add(title); else opened.delete(title) }
  return box
}

/** A condition formula with ready-made examples; value null means the chosen objects differ. */
function condition(label: string, value: string | null | undefined, set: (text: string) => unknown, examples: [string, string][]): HTMLElement[] {
  const area = h('textarea', { className: 'code small', value: value ?? '', spellcheck: false, placeholder: value === null ? 'Mỗi đối tượng một khác' : 'Ví dụ: {Table.SoTien} = 0' })
  const apply = () => set(area.value.trim())
  area.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey && !e.defaultPrevented) { e.preventDefault(); void apply() } })
  return [note(label), complete(area, () => [...model.fields.map((f) => f.ds), ...model.formulas.map((f) => `{@${f.name}}`)]),
    h('div', { className: 'line' }, ...examples.map(([text, code]) => button(text, code, () => { area.value = code; area.focus() }, readOnly)),
      button('Áp dụng', 'Áp dụng (Ctrl+Enter)', apply, readOnly), button('Bỏ', 'Bỏ điều kiện', () => set(''), readOnly || value === '' || value === undefined))]
}

const editFormat = (list: Obj[], fmt: Fmt) => edit(list.map((o) => ({ op: 'set', name: o.name, props: { fmt } })))
function select(options: [number, string][], value: number | undefined, set: (v: number) => unknown) {
  const el = h('select', {}, ...options.map(([v, text]) => h('option', { value: String(v), textContent: text })))
  if (value === undefined || !options.some(([v]) => v === value)) el.append(h('option', { value: '', textContent: value === undefined ? 'Nhiều giá trị' : 'Khác', selected: true, hidden: true }))
  else el.value = String(value)
  el.onchange = () => { if (el.value !== '') void set(+el.value) }
  return el
}
function textInput(value: string | undefined, set: (v: string) => unknown, size = 4) {
  const el = h('input', { value: value ?? '', placeholder: value === undefined ? '…' : '' })
  el.style.width = `${size + 2}ch`
  el.onchange = () => set(el.value)
  return el
}
const sameFmt = <K extends keyof Fmt>(list: Obj[], key: K): Fmt[K] | undefined => list.every((o) => o.fmt![key] === list[0]!.fmt![key]) ? list[0]!.fmt![key] : undefined
const matches = (f: Fmt, preset: Fmt) => Object.entries(preset).every(([k, v]) => f[k as keyof Fmt] === v)

const NUMBERS: [string, Fmt][] = [
  ['Theo Windows', { sys: true }],
  ['1.234.567', { dp: 0, thou: true, ts: '.', dsym: ',' }],
  ['1.234.567,89', { dp: 2, thou: true, ts: '.', dsym: ',' }],
  ['1,234,567', { dp: 0, thou: true, ts: ',', dsym: '.' }],
  ['1,234,567.89', { dp: 2, thou: true, ts: ',', dsym: '.' }],
  ['1234567', { dp: 0, thou: false }]
]
/** How Crystal would print -1234567.891 with these settings, roughly. */
function sampleNumber(f: Fmt) {
  if (f.sys) return 'theo cài đặt vùng của Windows'
  const show = (v: number) => {
    const [whole, part] = Math.abs(v).toFixed(f.dp ?? 2).split('.')
    let text = (f.thou ? whole!.replace(/\B(?=(\d{3})+(?!\d))/g, f.ts || ',') : whole!) + (part ? (f.dsym || '.') + part : '')
    const money = f.cur ? f.cs ?? '' : ''
    const lead = (f.cpos ?? 0) < 2, inside = f.cpos === 0 || f.cpos === 2
    if (money && inside) text = lead ? money + text : text + money
    if (v < 0) text = f.neg === 2 ? `${text}-` : f.neg === 3 ? `(${text})` : f.neg === 0 ? text : `-${text}`
    if (money && !inside) text = lead ? money + text : text + money
    return text
  }
  return `${show(1234567.891)} · ${show(-1234567.891)}${f.zero ? ' · ẩn số 0' : ''}`
}
function numberFormat(list: Obj[]): HTMLElement[] {
  const f = list[0]!.fmt!
  const one = list.every((o) => JSON.stringify(o.fmt) === JSON.stringify(f))
  // Any setting but the first turns off Windows' format, or it would have no effect.
  const set = (fmt: Fmt) => editFormat(list, 'sys' in fmt ? fmt : { sys: false, ...fmt })
  const preset = one ? NUMBERS.findIndex(([, p]) => (f.sys ? !!p.sys : !p.sys && matches(f, p))) : -1
  const presets = select(NUMBERS.map(([text], i) => [i, text]), one ? preset : undefined, (i) => set(NUMBERS[i]![1]))
  if (preset < 0 && one) presets.querySelector<HTMLOptionElement>('option[value=""]')!.textContent = 'Tùy chỉnh'
  const v = <K extends keyof Fmt>(k: K) => sameFmt(list, k)
  const decimals = number(v('dp'), (n) => set({ dp: Math.max(0, Math.min(10, Math.round(n))) }), 1)
  const thou = check('Phân cách nghìn', !!v('thou'), (on) => set({ thou: on }))
  return [row('Kiểu', presets),
    row('Số lẻ', h('div', { className: 'line' }, decimals, thou)),
    row('Ký hiệu', h('div', { className: 'line' }, note('nghìn'), textInput(v('ts'), (t) => set({ ts: t }), 2), note('thập phân'), textInput(v('dsym'), (t) => set({ dsym: t }), 2))),
    row('Số âm', select([[1, '-123'], [2, '123-'], [3, '(123)'], [0, '123 (bỏ dấu)']], v('neg'), (n) => set({ neg: n }))),
    row('Tiền tệ', h('div', { className: 'line' }, select([[0, 'Không'], [1, 'Có ký hiệu'], [2, 'Sát số']], v('cur'), (n) => set({ cur: n, ...(n && !f.cs ? { cs: 'đ' } : {}) })),
      textInput(v('cs'), (t) => set({ cs: t }), 3))),
    row('Vị trí', select([[0, 'Trước, trong dấu âm'], [1, 'Trước, ngoài dấu âm'], [2, 'Sau, trong dấu âm'], [3, 'Sau, ngoài dấu âm']], v('cpos'), (n) => set({ cpos: n }))),
    check('Ẩn nếu bằng 0', !!v('zero'), (on) => set({ zero: on })),
    note(one ? `Ví dụ: ${sampleNumber(f)}` : 'Các field đang chọn có định dạng khác nhau.')]
}

const DATES: [string, Fmt][] = [
  ['Theo Windows (ngắn)', { sys: true, dsys: 1 }],
  ['Theo Windows (dài)', { sys: false, dsys: 0 }],
  ['dd/MM/yyyy', { order: 1, day: 1, month: 1, year: 1, s1: '/', s2: '/' }],
  ['d/M/yyyy', { order: 1, day: 0, month: 0, year: 1, s1: '/', s2: '/' }],
  ['dd/MM/yy', { order: 1, day: 1, month: 1, year: 0, s1: '/', s2: '/' }],
  ['dd-MM-yyyy', { order: 1, day: 1, month: 1, year: 1, s1: '-', s2: '-' }],
  ['dd.MM.yyyy', { order: 1, day: 1, month: 1, year: 1, s1: '.', s2: '.' }],
  ['dd tháng MM năm yyyy', { order: 1, day: 1, month: 1, year: 1, s1: ' tháng ', s2: ' năm ' }],
  ['MM/dd/yyyy', { order: 2, day: 1, month: 1, year: 1, s1: '/', s2: '/' }],
  ['yyyy-MM-dd', { order: 0, day: 1, month: 1, year: 1, s1: '-', s2: '-' }]
]
function sampleDate(f: Fmt) {
  if (f.sys || f.dsys !== 2) return 'theo cài đặt vùng của Windows'
  const day = f.day === 2 ? '' : f.day === 1 ? '05' : '5'
  const month = ['3', '03', 'thg 3', 'tháng 3', ''][f.month ?? 0]!
  const year = ['24', '2024', ''][f.year ?? 1]!
  const parts = f.order === 0 ? [year, month, day] : f.order === 2 ? [month, day, year] : [day, month, year]
  return parts.filter(Boolean).reduce((all, p, i) => all + (i === 1 ? f.s1 ?? '' : i === 2 ? f.s2 ?? '' : '') + p, '')
}
function dateFormat(list: Obj[]): HTMLElement[] {
  const f = list[0]!.fmt!
  const one = list.every((o) => JSON.stringify(o.fmt) === JSON.stringify(f))
  // Which parts of a date-time show is apart from how the date looks.
  const set = (fmt: Fmt) => editFormat(list, 'dto' in fmt ? fmt : 'sys' in fmt || 'dsys' in fmt ? { sys: false, ...fmt } : { sys: false, dsys: 2, ...fmt })
  const preset = !one ? -1 : f.sys ? 0 : f.dsys === 0 ? 1 : f.dsys === 2 ? DATES.findIndex(([, p], i) => i > 1 && matches(f, p)) : -1
  const presets = select(DATES.map(([text], i) => [i, text]), one ? preset : undefined, (i) => set({ ...(i > 1 ? { dsys: 2 } : {}), ...DATES[i]![1] }))
  if (preset < 0 && one) presets.querySelector<HTMLOptionElement>('option[value=""]')!.textContent = 'Tùy chỉnh'
  const v = <K extends keyof Fmt>(k: K) => sameFmt(list, k)
  const out: HTMLElement[] = [row('Kiểu', presets)]
  if (list.some((o) => o.vt === 15)) out.push(row('Hiện', select([[0, 'Ngày và giờ'], [2, 'Chỉ ngày'], [3, 'Chỉ giờ'], [1, 'Giờ rồi ngày']], v('dto'), (n) => set({ dto: n }))))
  out.push(
    row('Thứ tự', select([[1, 'Ngày tháng năm'], [2, 'Tháng ngày năm'], [0, 'Năm tháng ngày']], v('order'), (n) => set({ order: n }))),
    h('div', { className: 'line' }, select([[1, '05'], [0, '5'], [2, 'Bỏ ngày']], v('day'), (n) => set({ day: n })),
      select([[1, '03'], [0, '3'], [2, 'Tên ngắn'], [3, 'Tên đầy đủ'], [4, 'Bỏ tháng']], v('month'), (n) => set({ month: n })),
      select([[1, '2024'], [0, '24'], [2, 'Bỏ năm']], v('year'), (n) => set({ year: n }))),
    row('Phân cách', h('div', { className: 'line' }, textInput(v('s1'), (t) => set({ s1: t }), 6), textInput(v('s2'), (t) => set({ s2: t }), 6))),
    note(one ? `Ví dụ: ${sampleDate(f)}` : 'Các field đang chọn có định dạng khác nhau.'))
  return out
}

const SIDES = ['Trái', 'Trên', 'Phải', 'Dưới']
function borders(list: Obj[]): HTMLElement[] {
  const of = (o: Obj) => o.border ?? [0, 0, 0, 0]
  const style = h('select', {}, ...['Liền', 'Đôi', 'Gạch', 'Chấm'].map((text, i) => h('option', { value: String(i + 1), textContent: text })))
  style.value = String(list.flatMap(of).find((b) => b) || 1)
  const setSides = (change: (b: number[]) => number[]) => edit(list.map((o) => ({ op: 'set', name: o.name, props: { border: change([...of(o)]) } })))
  style.onchange = () => void setSides((b) => b.map((x) => (x ? +style.value : 0)))
  const sides = SIDES.map((text, i) => {
    const on = list.every((o) => of(o)[i])
    return button(text, `Viền ${text.toLowerCase()}`, () => setSides((b) => { b[i] = on ? 0 : +style.value; return b }), readOnly, on)
  })
  return [h('div', { className: 'line' }, ...sides),
    h('div', { className: 'line' }, button('Đủ 4 cạnh', 'Viền cả 4 cạnh', () => setSides(() => [1, 1, 1, 1].map(() => +style.value)), readOnly),
      button('Bỏ viền', 'Bỏ viền', () => setSides(() => [0, 0, 0, 0]), readOnly)),
    row('Kiểu', style), row('Màu viền', color(list.find((o) => o.bc)?.bc ?? '#000000', (v) => setProps({ bc: v }, (o) => !isDrawing(o))))]
}

/** A search box over a list; draws at most 300 rows so huge schemas stay quick. */
function searchList<T>(items: T[], text: (t: T) => string, make: (t: T) => HTMLElement, query = '') {
  const box = h('input', { type: 'search', placeholder: `Tìm trong ${items.length} mục…`, value: query })
  const list = h('div', { className: 'list' })
  const fill = () => {
    const q = box.value.trim().toLocaleLowerCase('vi')
    const hits = items.filter((t) => text(t).toLocaleLowerCase('vi').includes(q))
    list.replaceChildren(...hits.slice(0, 300).map(make))
    if (hits.length > 300) list.append(note(`Còn ${hits.length - 300} mục, hãy gõ để lọc.`))
  }
  box.oninput = fill
  fill()
  return [box, list]
}
let objectQuery = ''
function objectsView(): HTMLElement[] {
  const label = (o: Obj) => (o.text !== undefined ? o.text.replace(/\s+/g, ' ').trim() : o.ds ? shortName(o.ds) : KINDS[o.kind]!) || '(trống)'
  const order = new Map(model.sections.map((s, i) => [s.name, i]))
  const items = [...objects.values()].sort((a, b) => order.get(a.sec)! - order.get(b.sec)! || a.y - b.y || a.x - b.x)
  const [box, list] = searchList(items, (o) => `${label(o)} ${o.name} ${o.ds ?? ''} ${KINDS[o.kind]}`, (o) => {
    const el = h('div', { className: `item${selected.has(o.name) ? ' on' : ''}`, title: `${KINDS[o.kind]} · ${o.name} · ${o.sec}` }, h('span', { textContent: label(o) }), h('span', { className: 'muted', textContent: ` ${o.sup ? 'ẩn · ' : ''}${o.name}` }))
    el.onclick = (e) => {
      if (!e.ctrlKey && !e.shiftKey) selected.clear()
      if (!selected.delete(o.name)) selected.add(o.name)
      section = null
      mark(); drawBar()
      list!.querySelectorAll('.item').forEach((x) => x.classList.remove('on'))
      if (selected.has(o.name)) el.classList.add('on')
      nodes.get(o.name)!.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    el.ondblclick = () => { tab = 'props'; drawSide() }
    return el
  }, objectQuery)
  box!.addEventListener('input', () => { objectQuery = (box as HTMLInputElement).value })
  return [note('Bấm để chọn, kể cả thứ bị che. Bấm đúp để xem thuộc tính.'), box!, list!]
}

function backupsView(): HTMLElement[] {
  const list = h('div', { className: 'list' }, note('Đang đọc…'))
  const entry = (text: string, read: () => Promise<ArrayBuffer>) => h('div', { className: 'row', style: 'grid-template-columns:1fr auto' } as unknown as Props, h('span', { textContent: text }), button('Khôi phục', `Khôi phục ${text}`, () => restore(read), readOnly))
  const when = (b: Backup) => b.file.replace(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d).*/, '$3/$2/$1 $4:$5')
  void report.backups().then((all) => list.replaceChildren(...(all.length
    ? all.map((b) => entry(when(b), async () => (await report.readBackup(b.file)).slice().buffer as ArrayBuffer)) : [note('Chưa có. Bản đầu tiên được tạo ngay khi bạn sửa report.')])), fail)
  return [entry('Lúc mở tab này', async () => original.slice(0)), h('b', { textContent: 'Bản sao lưu' }), list,
    note('Lưu trên máy này, trong %LOCALAPPDATA%\\OrcaCrystalReport\\backups. Giữ bản đầu tiên và 9 bản mới nhất của mỗi report.')]
}
function fieldsView(): HTMLElement[] {
  const items = [...model.fields, ...model.formulas.map((f) => ({ ds: `{@${f.name}}`, type: 'Formula' }))]
  return [note('Kéo field vào trang, hoặc bấm đúp để thêm.'), ...searchList(items, (f) => f.ds, (f) => {
    const el = h('div', { className: 'item', textContent: f.ds.slice(1, -1), title: `${f.ds} · ${f.type}`, draggable: !readOnly })
    el.ondragstart = (e) => e.dataTransfer!.setData('text/plain', f.ds)
    el.ondblclick = () => addHere(f.ds)
    return el
  })]
}
const NEW = '\u0000new' // the formula being written, not yet in the report
const fieldNames = () => [...model.fields.map((f) => f.ds), ...model.formulas.map((f) => `{@${f.name}}`)]
function newFormula(): HTMLElement[] {
  const name = h('input', { placeholder: 'ten_cong_thuc' })
  const code = h('textarea', { className: 'code', spellcheck: false, placeholder: 'Ví dụ: {Table.SoLuong} * {Table.DonGia}' })
  const message = h('div')
  const text = () => code.value.replace(/\r?\n/g, '\r\n')
  const test = async () => {
    try {
      const error = await report.check('', text())
      message.className = error ? 'err' : 'muted'
      message.textContent = error ?? 'Công thức hợp lệ.'
      return !error
    } catch (e) { fail(e); return false }
  }
  const create = async () => {
    if (!name.value.trim()) { name.focus(); return fail('Hãy đặt tên cho công thức.') }
    if (await test()) await edit([{ op: 'formulaAdd', name: name.value.trim(), text: text() }], () => { formula = name.value.trim(); tab = 'formulas'; drawSide() })
  }
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey && !e.defaultPrevented) void create() })
  return [h('b', { textContent: 'Công thức mới' }), row('Tên', name), note('Chữ không dấu, số và dấu _. Sau khi tạo không đổi tên được.'),
    complete(code, fieldNames), h('div', { className: 'line' }, button('Kiểm tra', 'Kiểm tra cú pháp', test), button('Tạo', 'Tạo công thức (Ctrl+Enter)', create, readOnly),
      button('Hủy', 'Hủy', () => { formula = null; drawSide() })), message]
}
function formulasView(): HTMLElement[] {
  const top = button('+ Công thức mới', 'Tạo công thức mới', () => { formula = NEW; drawSide() }, readOnly)
  if (formula === NEW) return newFormula()
  const current = model.formulas.find((f) => f.name === formula)
  const list = searchList(model.formulas, (f) => `${f.name} ${f.text}`, (f: Formula) => {
    const el = h('div', { className: `item${f.name === formula ? ' on' : ''}`, textContent: f.name, title: f.used ? 'Đang dùng' : 'Chưa dùng' })
    el.onclick = () => { formula = f.name; drawSide() }
    return el
  })
  if (!current) return [top, ...(model.formulas.length ? list : [note('Report này không có công thức.')])]
  const code = h('textarea', { className: 'code', value: current.text.replace(/\r\n?/g, '\n'), spellcheck: false })
  const message = h('div')
  const test = async () => {
    try {
      const error = await report.check(current.name, code.value)
      message.className = error ? 'err' : 'muted'
      message.textContent = error ?? 'Công thức hợp lệ.'
      return !error
    } catch (e) { fail(e); return false }
  }
  const save = async () => { if (await test()) await edit([{ op: 'formula', name: current.name, text: code.value.replace(/\n/g, '\r\n') }], () => { message.textContent = 'Đã áp dụng.' }) }
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey && !e.defaultPrevented) void save() })
  const remove = () => edit([{ op: 'formulaDelete', name: current.name }], () => { formula = null; drawSide(); status.textContent = `Đã xóa @${current.name}` })
  return [top, ...list, h('b', { textContent: `@${current.name}` }), complete(code, fieldNames),
    h('div', { className: 'line' }, button('Kiểm tra', 'Kiểm tra cú pháp', test), button('Áp dụng', 'Áp dụng (Ctrl+Enter)', save, readOnly),
      button('Xóa', current.used ? 'Đang có field dùng công thức này trên report' : 'Xóa công thức', remove, readOnly || current.used > 0)), message]
}

const ui = {
  h, row, note, check, button, select, group, fail, edit, slowEdit, enter, report, readOnly,
  model: () => model,
  fieldNames,
  redraw: () => drawSide(),
  say: (text: string) => { status.textContent = text },
  /** The one chosen field, to start a total with. */
  chosenField: () => { const o = chosen(); return o.length === 1 && o[0]!.ds?.startsWith('{') ? o[0]!.ds : '' },
  showObject: (name: string) => { nodes.get(name)?.scrollIntoView({ block: 'center', inline: 'nearest' }) },
  showSection: (name: string) => { selected.clear(); section = name; mark(); drawBar(); sectionNodes.get(name)?.scrollIntoView({ block: 'center' }) }
}
export type Ui = typeof ui
document.body.append(h('datalist', { id: 'fonts' }, ...['Times New Roman', 'Arial', 'Tahoma', 'Calibri', 'Verdana', 'Courier New', '.VnTime', 'VNI-Times'].map((value) => h('option', { value }))))
await openBytes(file.value)

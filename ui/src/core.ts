// The editor's state, the design surface and every command. React draws the toolbar and the side
// panel from `state` and re-renders on `emit()`; the design surface is drawn by hand here, because
// dragging must not wait for React to compare hundreds of objects.
import { Report, toBase64, type RealRequest, type Printed, type Model, type Obj, type Op, type Patch, type Section } from './lib/report'
import { BOX, LINE, TWIP, isDrawing, shortName } from './lib/constants'
import { lang, setLang, t } from './i18n'

/** The two side panels: one lists what the report has, the other shows what is chosen. */
export type PanelId = 'list' | 'detail'
export type ListTab = 'fields' | 'objects' | 'formulas'
export type Tab = 'props' | 'data' | 'backups'
export type DataSource = 'fake' | 'xml' | 'db'
export type Preview = Printed & { rows: number; source: DataSource }

/** The status line is kept as a function, so that it follows a change of language. `done`: it says what a command did. */
export type Status = { text: () => string; done?: boolean }

export const state = {
  model: undefined as unknown as Model,
  zoom: 1,
  snap: true,
  /** The dotted frame around every object. */
  frames: true,
  tab: 'props' as Tab,
  list: 'fields' as ListTab,
  /** Why the report could not be opened. */
  failed: '',
  preview: null as Preview | null,
  /** The real data source whose settings are open in the preview toolbar. */
  ask: null as 'xml' | 'db' | null,
  section: null as string | null,
  formula: null as string | null,
  status: { text: () => t().core.opening } as Status,
  toast: '',
  busy: false,
  readOnly: false
}
export const objects = new Map<string, Obj>()
export const selected = new Set<string>()
/** Pictures inserted in this session, shown as they are; others stay placeholders (the SDK gives no image data). */
const images = new Map<string, string>()
const nodes = new Map<string, HTMLElement>()
const sectionNodes = new Map<string, HTMLElement>()
/** Elements React owns that the keyboard needs. */
export const refs = { find: null as HTMLInputElement | null }

// ---- store ----
let version = 0
const listeners = new Set<() => void>()
export const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const getVersion = () => version
export function emit() { version++; for (const fn of listeners) fn() }
export function say(text: () => string, done = false) { state.status = { text, done }; emit() }

let toastTimer = 0
export function fail(e: unknown) {
  state.toast = e instanceof Error ? e.message : String(e)
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { state.toast = ''; emit() }, 7000) as unknown as number
  emit()
}

// ---- light or dark, for this editor only ----
// Orca's own theme stays as it is; the editor follows it until the person picks one here.
const THEME_KEY = 'crystal-editor-theme'
export type Theme = 'light' | 'dark'
function savedTheme(): Theme | null {
  try { const t = localStorage.getItem(THEME_KEY); return t === 'light' || t === 'dark' ? t : null } catch { return null }
}
export let theme: Theme | null = savedTheme()
/** What the editor shows now: the picked theme, else Orca's (Orca puts `dark` on <html>). */
export const shownTheme = (): Theme => theme ?? (document.documentElement.classList.contains('dark') ? 'dark' : 'light')
function paintTheme() {
  if (theme) document.documentElement.dataset.theme = theme
  else delete document.documentElement.dataset.theme
}
paintTheme()
export function setTheme(next: Theme) {
  theme = next
  // The frame may refuse storage; the choice then lasts until the tab closes.
  try { localStorage.setItem(THEME_KEY, next) } catch { /* kept in memory */ }
  paintTheme()
  emit()
}

// ---- language ----
/** A preview keeps the report as it is, so the model is read again only once it closes. */
let oldWords = false
/** Draws everything again in the other language. */
export function switchLang() {
  setLang(lang() === 'vi' ? 'en' : 'vi')
  if (state.preview) { oldWords = true; relabelPreview() }
  redraw()
  emit()
  if (!state.preview) void readAgain()
}
/** Some texts inside the model come from the worker: why an object is locked or a parameter cannot change. */
async function readAgain() {
  if (!state.model) return
  try { show(await report.enter(state.model.scope)) } catch (e) { fail(e) }
}

// ---- the side panels: open or closed, how wide, which side ----
const PANELS_KEY = 'crystal-editor-panels'
export const PANEL = { list: { min: 200, usual: 232 }, detail: { min: 264, usual: 280 }, max: 640, page: 240 }
export type Panels = Record<PanelId, { open: boolean; width: number }> & { swapped: boolean }
const inRange = (id: PanelId, w: number) => Math.round(Math.min(PANEL.max, Math.max(PANEL[id].min, w)))
function savedPanels(): Panels {
  let was: Partial<Panels> = {}
  try { was = JSON.parse(localStorage.getItem(PANELS_KEY) ?? '{}') as Partial<Panels> } catch { /* start as usual */ }
  const one = (id: PanelId) => ({ open: was[id]?.open !== false, width: Number.isFinite(was[id]?.width) ? inRange(id, was[id]!.width) : PANEL[id].usual })
  return { list: one('list'), detail: one('detail'), swapped: was.swapped === true }
}
export let panels = savedPanels()
function savePanels(next: Panels) {
  panels = next
  // The frame may refuse storage; the layout then lasts until the tab closes.
  try { localStorage.setItem(PANELS_KEY, JSON.stringify(panels)) } catch { /* kept in memory */ }
  emit()
}
/** In a narrow tab a panel lies over the page, one at a time, and starts closed; that is not remembered. */
const narrowTab = matchMedia('(max-width: 767px)')
let over: PanelId | null = null
narrowTab.addEventListener('change', () => { over = null; emit() })
export const isNarrow = () => narrowTab.matches
/** The preview has no use for the list. */
export const isOpen = (id: PanelId) => !(id === 'list' && state.preview) && (isNarrow() ? over === id : panels[id].open)
export function setOpen(id: PanelId, open: boolean) {
  if (isNarrow()) { over = open ? id : null; emit() }
  else savePanels({ ...panels, [id]: { ...panels[id], open } })
}
export const togglePanel = (id: PanelId) => setOpen(id, !isOpen(id))
export const swapPanels = () => savePanels({ ...panels, swapped: !panels.swapped })
/** The widest a panel may be here, so that the page always keeps some room. */
const room = () => (isNarrow() ? innerWidth * .85 : isOpen('list') && isOpen('detail') ? (innerWidth - PANEL.page) / 2 : innerWidth - PANEL.page)
/** The same limit for the stylesheet, which follows the tab as it is resized. */
export const roomCss = () => (isNarrow() ? '85vw' : isOpen('list') && isOpen('detail') ? `calc(50vw - ${PANEL.page / 2}px)` : `calc(100vw - ${PANEL.page}px)`)
export const fitPanel = (id: PanelId, w: number) => Math.round(Math.min(inRange(id, w), room()))
export const setWidth = (id: PanelId, w: number) => savePanels({ ...panels, [id]: { ...panels[id], width: fitPanel(id, w) } })

// ---- elements of the design surface ----
type Props = Partial<HTMLElement> & Record<string, unknown>
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const el = Object.assign(document.createElement(tag), props)
  el.append(...children)
  return el
}
export const view = h('div', { id: 'view', tabIndex: 0 })
const paper = h('div', { id: 'paper' })
const pages = h('div', { id: 'pages' })
view.append(paper)

// ---- object frames: an aid for editing that can be put away to see the page ----
const FRAMES_KEY = 'crystal-editor-frames'
try { state.frames = localStorage.getItem(FRAMES_KEY) !== 'off' } catch { /* shown, as usual */ }
const paintFrames = () => paper.classList.toggle('bare', !state.frames)
paintFrames()
export function toggleFrames() {
  state.frames = !state.frames
  // The frame may refuse storage; the choice then lasts until the tab closes.
  try { localStorage.setItem(FRAMES_KEY, state.frames ? 'on' : 'off') } catch { /* kept in memory */ }
  paintFrames()
  emit()
}

// ---- Orca document ----
export let report: Report
let original: ArrayBuffer

export async function start() {
  if (!orca.document) throw new Error('This file runs as a custom editor')
  const file = await orca.document.session<ArrayBuffer>({
    decode: (c) => (c.kind === 'bytes' ? c.bytes : new ArrayBuffer(0)),
    encode: (bytes) => ({ kind: 'bytes', bytes }),
    debounceMs: 0
  })
  state.readOnly = file.readOnly
  original = file.value.slice(0)
  report = new Report(async (bytes) => {
    file.change(bytes)
    await file.flush()
  })
  report.onSync = (s) => {
    // A command may have said what it did ("Đã xóa @x") while the file was being written: keep that.
    const told = state.status.done ? state.status.text : null
    say(s === 'saving' ? () => t().core.updating : s === 'ready' ? () => `${told ? told() : t().core.updated} · ${t().core.toSave}` : () => t().core.updateFailed)
    if (s !== 'saving' && s !== 'ready') fail(s)
  }
  report.onProgress = (done) => say(() => t().core.openingShare(Math.round(done * 100)))
  report.onWarning = fail
  report.onReload = (m, lost, why) => {
    // The new worker holds no preview; asking it to drop one could drop the one being made right now.
    if (state.preview) { state.preview = null; view.replaceChildren(paper) }
    show(m)
    if (why) fail(t().core.editsLost(why))
    else if (lost) fail(t().core.restarted)
  }
  orca.on('editor.flush', () => report.sync())
  orca.on('theme', () => emit()) // the switch shows Orca's new theme while none is picked
  file.onReplace((bytes) => void openBytes(bytes))
  addEventListener('pagehide', () => report.close())
  await openBytes(file.value)
}

async function openBytes(bytes: ArrayBuffer) {
  state.failed = ''
  say(() => t().core.opening)
  try {
    const m = await report.open(bytes)
    forgetDrafts()
    if (!state.model) state.zoom = Math.max(.5, Math.min(1, widthZoom(m)))
    show(m)
    sayCount()
  } catch (e) {
    if (state.model) fail(e)
    else state.failed = (e as Error).message
    say(() => t().core.openFailed)
  }
}

function sayCount() {
  const count = objects.size
  say(() => t().common.objects(count))
}

export const openAgain = () => openBytes(original.slice(0))

/** Text typed in the side panel but not applied yet; it must survive the panel being drawn again. */
export const drafts = new Map<string, string>()
const forgetters = new Set<() => void>()
export const onForget = (fn: () => void) => forgetters.add(fn)
function forgetDrafts() { drafts.clear(); for (const fn of forgetters) fn() }

async function run(work: () => Promise<Patch>, after?: (p: Patch) => void) {
  if (state.readOnly) return
  try {
    const patch = await work()
    apply(patch)
    after?.(patch)
  } catch (e) {
    fail(e)
    redraw() // put anything drawn ahead of the answer back
  }
}
export const edit = (ops: Op[], after?: (p: Patch) => void) => (ops.length ? run(() => report.edit(ops), after) : Promise.resolve())
export const setProps = (props: Partial<Obj>, only: (o: Obj) => boolean = () => true) =>
  edit(chosen().filter(only).map((o) => ({ op: 'set', name: o.name, props })))
export const setOps = (changes: [Obj, Partial<Obj>][]): Op[] => changes.map(([o, props]) => ({ op: 'set', name: o.name, props }))

// ---- drawing ----
export const chosen = () => [...selected].map((n) => objects.get(n)).filter((o): o is Obj => !!o)
export const sectionOf = (name: string) => state.model.sections.find((s) => s.name === name)
function offset(name: string) {
  let y = 0
  for (const s of state.model.sections) { if (s.name === name) return y; y += s.h }
  return y
}

function show(m: Model) {
  if (state.preview) dropPreview()
  state.model = m
  objects.clear()
  for (const o of m.objects) objects.set(o.name, o)
  for (const n of selected) if (!objects.has(n)) selected.delete(n)
  if (state.section && !sectionOf(state.section)) state.section = null
  redraw()
  emit()
}

/** Group sections carry the number of their group, plus a letter when it has several: "Đầu nhóm 2b". */
function groupLabel(s: Section): string | null {
  const { model } = state
  const g = model.data.groups.findIndex((x) => x.secs.includes(s.name))
  if (g < 0) return null
  const alike = model.sections.filter((x) => x.kind === s.kind && model.data.groups[g]!.secs.includes(x.name))
  return `${t().sections[s.kind]} ${g + 1}${alike.length > 1 ? String.fromCharCode(97 + alike.indexOf(s) % 26) : ''}`
}

export function sectionLabel(s: Section) {
  const alike = state.model.sections.filter((x) => x.kind === s.kind)
  return groupLabel(s) ?? t().sections[s.kind] + (alike.length > 1 ? ` ${alike.indexOf(s) + 1}` : '')
}

const GUTTER = 100 // pixels left of the paper for the names of the sections, at any zoom
/** Left and right page margins in pixels. A subreport has none of its own. */
const sideMargins = (m: Model) => [m.margins[0], m.margins[2]].map((v) => (m.scope === null ? Math.max(0, v ?? 0) / TWIP : 0)) as [number, number]
/** The zoom, in steps of 5%, at which the whole width of the page can be seen. */
const widthZoom = (m: Model) => Math.floor((view.clientWidth - GUTTER - 40) / (m.width / TWIP + sideMargins(m).reduce((x, y) => x + y)) * 20) / 20
const LABEL = 20
/** Zooms the paper. The names of the sections stay the same size, so where they fit changes too. */
function paintZoom() {
  const { model, zoom } = state
  paper.style.setProperty('zoom', String(zoom))
  if (!model) return
  const [left, right] = sideMargins(model)
  paper.style.setProperty('--z', String(zoom))
  paper.style.setProperty('--ml', `${left}px`)
  paper.style.setProperty('--mr', `${right}px`)
  let y = 0, free = 0
  for (const s of model.sections) {
    const label = sectionNodes.get(s.name)?.firstElementChild as HTMLElement | undefined
    if (!label) continue
    const text = sectionLabel(s)
    // Sections lower than their name push it down, under the name before it.
    const top = Math.max(y, free)
    label.style.top = `${top - y}px`
    label.textContent = text
    y += s.h / TWIP * zoom
    free = top + LABEL
    label.title = [`${text} · ${s.name}`, ...label.title.split('\n').slice(1)].join('\n')
  }
}

function redraw() {
  const { model } = state
  if (!model) return
  nodes.clear()
  sectionNodes.clear()
  const all = document.createDocumentFragment()
  all.append(h('div', { className: 'sheet' }))
  for (const s of model.sections) {
    const label = h('div', { className: 'lab' })
    label.onclick = () => { selected.clear(); state.section = s.name; state.tab = 'props'; mark(); emit() }
    const el = h('div', { className: 'sec' }, label)
    if (!state.readOnly) {
      const grip = h('div', { className: 'grip', title: t().core.dragHeight })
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
  paintZoom()
  mark()
}

function styleSection(s: Section) {
  const el = sectionNodes.get(s.name)!
  el.style.width = `${state.model.width / TWIP}px`
  el.style.height = `${s.h / TWIP}px`
  el.classList.toggle('sup', s.sup)
  el.style.backgroundColor = s.bg && !s.sup ? s.bg : ''
  // Keep together is on in nearly every report, so it gets no mark.
  const words = t().core.flags
  const flags = [s.npb && words.npb, s.npa && words.npa, s.blank && words.blank, s.under && words.under, s.bottom && words.bottom, s.csup && t().core.suppressWhen(s.csup)].filter(Boolean)
  const label = el.firstElementChild as HTMLElement
  label.classList.toggle('flag', flags.length > 0)
  label.classList.toggle('off', s.sup)
  label.title = [label.title.split('\n')[0], ...flags].join('\n')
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
    // Only the writing turns: borders, background and handles stay where the box is.
    if (o.rot) el.replaceChildren(h('div', { className: o.rot === 1 ? 'turn up' : 'turn', textContent: el.textContent }))
  } else {
    el.classList.add('ph')
    el.textContent = t().kinds[o.kind] ?? t().common.object
    const image = o.kind === 6 && images.get(o.name)
    if (image) { el.textContent = ''; s.background = `url("${image}") center / 100% 100% no-repeat` }
  }
  if (o.bg) s.backgroundColor = o.bg
  o.border?.forEach((b, i) => { if (b) s.setProperty(`border-${['left', 'top', 'right', 'bottom'][i]}`, `1px ${LINES[b]} ${o.bc ?? '#000'}`) })
  el.title = `${t().kinds[o.kind]} · ${o.name}${o.ds ? ` · ${o.ds}` : ''}${o.csup ? `\n${t().core.hiddenWhen(o.csup)}` : ''}${o.ccolor ? `\n${t().core.colorWhen(o.ccolor)}` : ''}`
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
export async function slowEdit(op: Op | Op[], after?: (p: Patch) => void) {
  const was = state.status
  state.busy = true
  say(() => t().core.working)
  const working = state.status
  try { await edit(Array.isArray(op) ? op : [op], after) } finally {
    state.busy = false
    if (state.status === working) state.status = was
    emit()
  }
}
export async function enter(scope: string | null) {
  try {
    const m = await report.enter(scope)
    selected.clear()
    state.section = null
    state.formula = null
    forgetDrafts()
    show(m)
    view.scrollTop = 0
  } catch (e) { fail(e) }
}

function apply(p: Patch) {
  const { model } = state
  if (p.model) {
    if (p.model.scope !== model.scope) { selected.clear(); state.section = null; state.formula = null; forgetDrafts() }
    if (p.added?.length) { selected.clear(); for (const n of p.added) selected.add(n); state.section = null }
    show(p.model)
    return
  }
  if (p.data) model.data = p.data
  model.canUndo = p.canUndo
  model.canRedo = p.canRedo
  if (p.layout) {
    model.sections = p.layout
    if (state.section && !sectionOf(state.section)) state.section = null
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
  if (p.sections.length) paintZoom()
  if (p.sections.length) for (const o of objects.values()) if (isDrawing(o) && o.sec2 !== o.sec) draw(o)
  if (p.added?.length) { selected.clear(); for (const n of p.added) selected.add(n); state.section = null }
  // Copy the lists React reads, so components that compare them see a change.
  model.sections = [...model.sections]
  model.formulas = [...model.formulas]
  mark()
  emit()
}

const HANDLES = [['nw', 0, 0], ['n', .5, 0], ['ne', 1, 0], ['e', 1, .5], ['se', 1, 1], ['s', .5, 1], ['sw', 0, 1], ['w', 0, .5]] as const
/** Shows the selection on the page. Callers that change the selection also call emit(). */
export function mark() {
  paper.querySelectorAll('.h').forEach((el) => el.remove())
  for (const [n, el] of nodes) el.classList.toggle('sel', selected.has(n))
  for (const [n, el] of sectionNodes) el.firstElementChild!.classList.toggle('on', state.section === n && !selected.size)
  if (selected.size !== 1 || state.readOnly) return
  const o = chosen()[0]
  const el = o && nodes.get(o.name)
  if (!o || !el || o.locked) return
  const flat = o.kind === LINE ? (o.y2 === o.y && o.sec2 === o.sec ? 'ew' : 'ns') : ''
  for (const [dir, fx, fy] of HANDLES) {
    if (flat && (dir.length > 1 || !flat.includes(dir))) continue
    const dot = h('div', { className: 'h' })
    dot.style.cssText = `left:calc(${fx * 100}% - 4px);top:calc(${fy * 100}% - 4px);cursor:${dir}-resize`
    dot.dataset.dir = dir
    el.append(dot)
  }
}
/** Changes the selection from outside the page (lists, search) and shows it. */
export function choose(names: string[], add = false) {
  if (!add) selected.clear()
  for (const n of names) selected.add(n)
  state.section = null
  mark()
  emit()
}
export function toggleChosen(name: string, add: boolean) {
  if (!add) selected.clear()
  if (!selected.delete(name)) selected.add(name)
  state.section = null
  mark()
  emit()
  nodes.get(name)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
export function clearSelection() { selected.clear(); state.section = null; mark(); emit() }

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
    let best = (5 * TWIP) / state.zoom, out = d, at: number | null = null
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
        pull(dx, freeX, [start.l, start.r, (start.l + start.r) / 2], xs, lineX, 'left', GUTTER / state.zoom + sideMargins(state.model)[0]),
        pull(dy, freeY, [start.t, start.b, (start.t + start.b) / 2], ys, lineY, 'top', 0)
      ]
    },
    clear() { lineX.remove(); lineY.remove() }
  }
}

const grid = (twips: number, free: boolean) => (state.snap && !free ? Math.round(twips / 60) * 60 : Math.round(twips))
function drag(e: PointerEvent, move: (dx: number, dy: number, e: PointerEvent) => void, end: (moved: boolean) => void) {
  const target = view
  let moved = false
  target.setPointerCapture(e.pointerId)
  const toTwips = TWIP / state.zoom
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

view.addEventListener('pointerdown', (e) => {
  const target = e.target as HTMLElement
  if (state.preview || !state.model || e.button !== 0 || target.closest('textarea,.lab,.grip')) return
  view.focus({ preventScroll: true })
  e.preventDefault()
  if (target.dataset.dir) return resize(e, target.dataset.dir)
  const name = target.closest<HTMLElement>('.o')?.dataset.name
  if (!name) return band(e)
  state.section = null
  if (e.shiftKey || e.ctrlKey) { if (!selected.delete(name)) selected.add(name) }
  else if (!selected.has(name)) { selected.clear(); selected.add(name) }
  if (state.tab === 'backups') state.tab = 'props'
  mark(); emit()
  if (state.readOnly || !selected.has(name) || chosen().some((o) => o.locked)) return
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
    if (state.snap && !m.altKey) [dx, dy] = guide.move(dx, dy, freeX, freeY).map(Math.round) as [number, number]
    else guide.clear()
    into = null
    if (only) {
      // One object may be carried into another section.
      const at = offset(only.sec) + only.y + dy
      const s = state.model.sections.find((q) => at >= offset(q.name) && at < offset(q.name) + q.h)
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
  const zoom = state.zoom
  drag(e, (_x, _y, m) => {
    if (!box.isConnected) paper.append(box)
    rect.l = Math.min(e.clientX, m.clientX); rect.r = Math.max(e.clientX, m.clientX)
    rect.t = Math.min(e.clientY, m.clientY); rect.b = Math.max(e.clientY, m.clientY)
    box.style.cssText = `left:${(rect.l - base.left) / zoom}px;top:${(rect.t - base.top) / zoom}px;width:${(rect.r - rect.l) / zoom}px;height:${(rect.b - rect.t) / zoom}px`
  }, (moved) => {
    box.remove()
    selected.clear()
    state.section = null
    for (const n of keep) selected.add(n)
    if (moved) for (const [n, el] of nodes) {
      const r = el.getBoundingClientRect()
      if (r.left >= rect.l && r.right <= rect.r && r.top >= rect.t && r.bottom <= rect.b) selected.add(n)
    }
    mark(); emit()
  })
}

/** A section may not be shorter than what stands in it. */
export const minHeight = (name: string) => Math.max(0, ...[...objects.values()].map((o) =>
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

export function openFormula(name: string) { state.formula = name; setList('formulas') }

view.addEventListener('dblclick', (e) => {
  const o = objects.get((e.target as HTMLElement).closest<HTMLElement>('.o')?.dataset.name ?? '')
  if (o?.sub) return void enter(o.sub)
  if (!o || state.readOnly) return
  if (o.text !== undefined) return o.locked ? fail(o.locked) : editText(o)
  if (o.ds?.startsWith('{@')) openFormula(o.ds.slice(2, -1))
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

view.addEventListener('dragover', (e) => { if (!state.readOnly) e.preventDefault() })
view.addEventListener('drop', (e) => {
  e.preventDefault()
  const ds = e.dataTransfer?.getData('text/plain')
  const el = (e.target as HTMLElement).closest<HTMLElement>('.sec')
  if (!ds || !el) return
  const r = el.getBoundingClientRect()
  add(el.dataset.sec!, (e.clientX - r.left) * TWIP / state.zoom, (e.clientY - r.top) * TWIP / state.zoom, ds)
})
/** `before`: ops the new object needs, in the same undo step. */
function add(sec: string, x: number, y: number, ds?: string, before: Op[] = []) {
  const height = Math.min(255, sectionOf(sec)!.h) || 255 // the host makes room in a flat section
  void edit([...before, {
    op: 'add', sec, x: grid(Math.max(0, x), false), y: Math.max(0, Math.min(grid(y, false), sectionOf(sec)!.h - height)),
    w: 1800, h: height, ...(ds ? { ds } : { text: t().core.newText })
  }], (p) => { const o = objects.get(p.added![0]!); if (!ds && o) editText(o) })
}
/** Where a new object goes when nobody pointed: the chosen section, else the first roomy one on screen. */
function target(min: number) {
  const top = view.getBoundingClientRect().top
  const sec = state.section ?? chosen()[0]?.sec ?? state.model.sections.find((s) => s.h >= min && sectionNodes.get(s.name)!.getBoundingClientRect().bottom > top)?.name
  if (!sec) fail(t().core.noRoomySection)
  return sec
}
export function addHere(ds?: string, before?: Op[]) {
  const sec = target(255)
  if (sec) add(sec, 60, 0, ds, before)
}
export function addShape(shape: 'line' | 'box') {
  const sec = target(shape === 'box' ? 240 : 60)
  if (!sec) return
  const room = sectionOf(sec)!.h
  if (shape === 'box' && room < 120) return fail(t().core.lowForBox)
  const x2 = Math.min(3060, state.model.width)
  const at = shape === 'line' ? { y: Math.min(60, room), y2: Math.min(60, room) } : { y: 30, y2: Math.min(room - 30, 630) }
  void edit([{ op: 'add', shape, sec, x: 60, x2, ...at }])
}

const PICTURE_MB = 3
export async function addPicture(file: File) {
  const sec = target(0)
  if (!sec) return
  if (file.size > PICTURE_MB * 1e6) return fail(t().core.pictureTooBig(PICTURE_MB))
  let w = 0, height = 0
  try {
    // At 96 dpi a pixel is 15 twips; a logo starts at most 6 x 3 cm, and no wider than the page.
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, 3400 / (bitmap.width * TWIP), 1700 / (bitmap.height * TWIP), (state.model.width - 60) / (bitmap.width * TWIP))
    w = Math.max(15, Math.round(bitmap.width * TWIP * scale)); height = Math.max(15, Math.round(bitmap.height * TWIP * scale))
    bitmap.close()
  } catch { /* TIFF: Edge cannot read it, so Crystal picks the size */ }
  const ops: Op[] = []
  if (height > sectionOf(sec)!.h) ops.push({ op: 'section', name: sec, h: height })
  ops.push({ op: 'picture', sec, x: 60, y: 0, ext: file.name.split('.').pop()!.toLowerCase(), data: toBase64(new Uint8Array(await file.arrayBuffer())), ...(w ? { w, h: height } : {}) })
  const url = URL.createObjectURL(file)
  say(() => t().core.insertingPicture)
  await edit(ops, (p) => { for (const n of p.added ?? []) { images.set(n, url); const o = objects.get(n); if (o) draw(o) } mark() })
}

export const addSection = (after: string) => edit([{ op: 'addSection', after, h: 300 }], (p) => {
  const made = p.sections.find((s) => s.name !== after)
  if (made) { selected.clear(); state.section = made.name; mark(); emit() }
})
export const deleteSection = (name: string) => edit([{ op: 'deleteSection', name }], () => { state.section = null; emit() })

// ---- commands ----
export const remove = () => {
  const gone = chosen()
  const ops = gone.map((o) => ({ op: 'delete', name: o.name }))
  return gone.some((o) => o.sub) ? slowEdit(ops) : edit(ops) // the host saves and reads back to drop a subreport
}
export const duplicate = () => edit(chosen().filter((o) => !isDrawing(o) || o.sec === o.sec2).map((o) => {
  const p = movedTo(o, 120, 120)
  return { op: 'add', copy: o.name, sec: o.sec, x: p.x, y: p.y }
}))
function nudge(dx: number, dy: number) { void edit(setOps(chosen().map((o) => [o, movedTo(o, dx, dy)]))) }
export async function copy(cut = false) {
  if (!selected.size) return
  try {
    await report.copy([...selected])
    if (cut) await remove()
    say(() => t().core.copied, true)
  } catch (e) { fail(e) }
}
/** Into the chosen section, else the section each object came from, made taller when needed. */
export async function paste() {
  if (state.readOnly) return
  try {
    const clips = await report.clipboard()
    if (!clips.length) return fail(t().core.nothingToPaste)
    const { model } = state
    const into = state.section ?? null
    const need = new Map<string, number>()
    const ops: Op[] = []
    clips.forEach((c, clip) => {
      const s = (into ? sectionOf(into) : model.sections.find((q) => q.name === c.sec && q.kind === c.secKind) ?? model.sections.find((q) => q.kind === c.secKind)) ?? model.sections[0]!
      const taken = [...objects.values()].some((o) => o.sec === s.name && o.x === c.x && o.y === c.y)
      const x = c.x + (taken ? 120 : 0), y = c.y + (taken ? 120 : 0)
      need.set(s.name, Math.max(need.get(s.name) ?? 0, y + (isDrawing(c) ? c.y2! - c.y : c.h)))
      ops.push({ op: 'add', clip, sec: s.name, x, y })
    })
    const grow = [...need].filter(([n, height]) => height > sectionOf(n)!.h).map(([name, height]) => ({ op: 'section', name, h: height }))
    await edit([...grow, ...ops])
  } catch (e) { fail(e) }
}
export function distribute(axis: 'x' | 'y') {
  const size = axis === 'x' ? 'w' : 'h'
  const list = chosen().filter((o) => !isDrawing(o)).sort((a, b) => a[axis] - b[axis])
  if (list.length < 3) return fail(t().core.needThree)
  if (axis === 'y' && list.some((o) => o.sec !== list[0]!.sec)) return fail(t().core.needOneSection)
  const first = list[0]!, last = list.at(-1)!
  const space = (last[axis] + last[size] - first[axis] - list.reduce((n, o) => n + o[size], 0)) / (list.length - 1)
  if (space < 0) return fail(t().core.overlapping)
  let at = first[axis]
  void edit(setOps(list.map((o): [Obj, Partial<Obj>] => { const v = Math.max(0, Math.round(at)); at += o[size] + space; return [o, { [axis]: v }] }).slice(1, -1)))
}
export function align(how: 'left' | 'right' | 'top' | 'width' | 'height') {
  const list = chosen().filter((o) => !isDrawing(o))
  const lead = list[0]
  if (!lead) return
  void edit(setOps(list.slice(1).map((o) => [o,
    how === 'left' ? { x: lead.x } : how === 'right' ? { x: Math.max(0, lead.x + lead.w - o.w) }
      : how === 'height' ? { h: Math.min(lead.h, Math.max(15, sectionOf(o.sec)!.h - o.y)) }
      : how === 'top' ? { y: Math.min(lead.y, Math.max(0, sectionOf(o.sec)!.h - o.h)) } : { w: lead.w }])))
}
export const setZoom = (z: number) => zoomTo(Math.round(z * 10) / 10)
/** Zooms so that the page, or the preview of it, is as wide as the room it has. */
export function fitWidth() {
  zoomTo(state.preview ? Math.floor((view.clientWidth - 28) / sheetWidth() * 20) / 20 : widthZoom(state.model))
  view.scrollLeft = 0
}
function zoomTo(z: number) {
  state.zoom = Math.min(3, Math.max(.3, z))
  sizePages()
  paintZoom()
  emit()
}
export function toggleSnap() { state.snap = !state.snap; emit() }
export const undo = () => run(() => report.undo())
export const redo = () => run(() => report.redo())
/** Asking for a tab also opens the panel, or the click would seem to do nothing. */
export function setTab(tab: Tab) { state.tab = tab; if (isOpen('detail')) emit(); else setOpen('detail', true) }
export function setList(tab: ListTab) { state.list = tab; if (isOpen('list')) emit(); else setOpen('list', true) }
export function selectAll() { for (const n of objects.keys()) selected.add(n); mark(); emit() }

addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement
  const typing = el.closest('input,textarea,select')
  const ctrl = e.ctrlKey || e.metaKey
  const key = e.key.toLowerCase()
  if (ctrl && key === 'f') { e.preventDefault(); refs.find?.focus(); refs.find?.select(); return }
  if (ctrl && e.code === 'Backslash') { e.preventDefault(); if (!e.shiftKey) togglePanel('detail'); else if (!state.preview) togglePanel('list'); return }
  if (typing || !state.model) return
  // An open menu or pop-up keeps its keys.
  if (el.closest('[role=menu],[role=dialog]')) return
  if (state.preview) { if (key === 'escape') closePreview(); return }
  // Tabs move between themselves with the arrow keys.
  if (key.startsWith('arrow') && el.closest('[role=tab],[role=tablist]')) return
  const { readOnly } = state
  const step = e.shiftKey ? 150 : 15
  const act = ctrl && key === 'z' ? (e.shiftKey ? redo : undo)
    : ctrl && key === 'y' ? redo
    : ctrl && key === 'd' ? duplicate
    : ctrl && key === 'c' ? () => copy()
    : ctrl && key === 'x' && !readOnly ? () => copy(true)
    : ctrl && key === 'v' ? paste
    : ctrl && key === 'a' ? selectAll
    : ctrl ? null
    : key === 'delete' ? remove
    : key === 'escape' ? clearSelection
    : key === 'f2' && selected.size === 1 && !readOnly ? () => { const o = chosen()[0]!; if (o.text !== undefined && !o.locked) editText(o) }
    : selected.size && key === 'arrowleft' ? () => nudge(-step, 0)
    : selected.size && key === 'arrowright' ? () => nudge(step, 0)
    : selected.size && key === 'arrowup' ? () => nudge(0, -step)
    : selected.size && key === 'arrowdown' ? () => nudge(0, step)
    : null
  if (act) { e.preventDefault(); void act() }
})
view.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); setZoom(state.zoom + (e.deltaY < 0 ? .1 : -.1)) } }, { passive: false })

let hit = -1
export const resetFind = () => { hit = -1 }
export function findNext(query: string, back: boolean) {
  const q = query.trim().toLocaleLowerCase('vi')
  const hits = [...objects.values()].filter((o) => q && `${o.text ?? ''} ${o.ds ?? ''} ${o.name}`.toLocaleLowerCase('vi').includes(q))
  if (!hits.length) return fail(t().core.notFound)
  hit = (hit + (back ? hits.length - 1 : 1) + hits.length) % hits.length
  const o = hits[Math.max(hit, 0)]!
  choose([o.name])
  nodes.get(o.name)!.scrollIntoView({ block: 'center', inline: 'center' })
}

export async function restore(read: () => Promise<ArrayBuffer>) {
  try {
    show(await report.replace(await read()))
    say(() => `${t().core.restored} · ${t().core.toSave}`)
  } catch (e) { fail(e) }
}
export const readOriginal = async () => original.slice(0)

// ---- preview ----
const PAGE = 1400 // pixels a page is drawn at
/** What the last real-data preview asked for, so that "Refresh" asks again. Kept in memory only. */
let lastReal: RealRequest | null = null
export async function openPreview(rows: number) {
  const was = state.status
  say(() => t().core.makingPreview)
  try {
    state.preview = { rows, source: 'fake', ...(await report.preview(rows)) }
    state.ask = null
  } catch (e) {
    state.status = was
    return fail(`${t().core.previewFailed}\n${(e as Error).message}`)
  }
  showPages()
}
/** Throws with a message for the form that asked; the preview shown before stays. */
export async function openReal(request: RealRequest) {
  const was = state.status
  say(() => t().core.makingRealPreview)
  try {
    const printed = await report.previewReal(request)
    lastReal = { ...request, logins: undefined } // the worker remembers the passwords
    state.preview = { rows: state.preview?.rows ?? 5, source: request.source, ...printed }
    state.ask = null
  } catch (e) {
    state.status = was
    emit()
    throw e
  }
  showPages()
}
export async function refreshPreview() {
  const p = state.preview!
  if (p.source === 'fake' || !lastReal) return openPreview(p.rows)
  try { await openReal(lastReal) } catch (e) { fail(`${t().core.previewFailed}\n${(e as Error).message}`) }
}
export const realFile = () => (lastReal?.source === 'xml' ? lastReal.file?.trim().replace(/^"|"$/g, '').split(/[\\/]/).at(-1) : undefined) ?? t().core.chosenFile
export const sourceText = (s: DataSource) => (s === 'fake' ? t().core.fakeData : s === 'db' ? t().core.realDb : t().core.realFrom(realFile()))

/** Says what is shown, and everything that is not quite as the report has it. */
function banner(p: Preview) {
  const lines = [
    ...(p.notes ?? []),
    ...(p.replaced.length ? [t().core.namesPrinted(p.replaced.map((n) => '@' + n).join(', '))] : [])
  ]
  if (p.source === 'fake' || !lines.length) return []
  return [h('div', { className: 'note', role: 'note' }, ...lines.map((text) => h('p', {}, text)))]
}
function showPages() {
  const shown = state.preview!
  const seen = new IntersectionObserver((entries) => {
    for (const x of entries) if (x.isIntersecting) { seen.unobserve(x.target); void drawPage(x.target as HTMLCanvasElement) }
  }, { root: view, rootMargin: '600px' })
  const made = Array.from({ length: Math.min(shown.pages, 200) }, (_, i) => {
    const c = h('canvas', { width: PAGE, height: Math.round(PAGE * 1.414) })
    c.dataset.page = String(i)
    c.setAttribute('aria-label', t().core.page(i + 1))
    return c
  })
  pages.replaceChildren(...banner(shown), ...made)
  view.replaceChildren(pages)
  view.scrollTop = 0
  sizePages()
  for (const c of made) seen.observe(c)
  say(() => `${t().core.pages(shown.pages)} · ${sourceText(shown.source)}`)
}
/** The words around the printed pages; the pages themselves stay as they were made. */
function relabelPreview() {
  pages.querySelector('.note')?.remove()
  pages.prepend(...banner(state.preview!))
  pages.querySelectorAll('canvas').forEach((c) => c.setAttribute('aria-label', t().core.page(Number(c.dataset.page) + 1)))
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
const sheetWidth = () => (state.model.width + state.model.margins[0]! + state.model.margins[2]!) / TWIP
function sizePages() {
  if (!state.preview) return
  const sheet = sheetWidth()
  pages.querySelectorAll('canvas').forEach((c) => { c.style.width = `${sheet * state.zoom}px` })
}
/** Takes the printed pages away here and in the worker, so real data does not stay around. */
function dropPreview() {
  state.preview = null
  state.ask = null
  view.replaceChildren(paper)
  pages.replaceChildren()
  void report.previewClose().catch(() => {})
}
export function closePreview() {
  dropPreview()
  paintZoom()
  sayCount()
  if (oldWords) { oldWords = false; void readAgain() }
}
export async function savePdf() {
  try {
    const data = await report.pdf()
    await orca.files?.saveAs({ suggestedName: t().core.pdfName, mimeType: 'application/pdf', data })
  } catch (e) { fail(e) }
}

// ---- for the side panel ----
export const fieldNames = () => [...state.model.fields.map((f) => f.ds), ...state.model.formulas.map((f) => `{@${f.name}}`)]
/** The one chosen field, to start a total with. */
export const chosenField = () => { const o = chosen(); return o.length === 1 && o[0]!.ds?.startsWith('{') ? o[0]!.ds : '' }
export const showObject = (name: string) => { nodes.get(name)?.scrollIntoView({ block: 'center', inline: 'nearest' }) }
export const showSection = (name: string) => { selected.clear(); state.section = name; mark(); emit(); sectionNodes.get(name)?.scrollIntoView({ block: 'center' }) }
export const chooseSection = (name: string | null) => { state.section = name; emit() }

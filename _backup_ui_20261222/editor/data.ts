// The "Dữ liệu" tab: filters, sorting, groups, totals, parameters, data source and subreports.
import { complete } from './complete'
import type { Ui } from './main'
import type { Param, Sort } from './report'

const DATES: [number, string][] = [[0, 'Từng ngày'], [1, 'Tuần'], [2, 'Hai tuần'], [3, 'Nửa tháng'], [4, 'Tháng'], [5, 'Quý'], [6, 'Nửa năm'], [7, 'Năm'], [8, 'Giây'], [9, 'Phút'], [10, 'Giờ'], [11, 'Sáng/chiều']]
const TOTALS: [number, string][] = [[0, 'Tổng (Sum)'], [6, 'Đếm (Count)'], [9, 'Đếm không trùng'], [1, 'Trung bình'], [4, 'Lớn nhất'], [5, 'Nhỏ nhất']]
const TYPES: [number, string][] = [[11, 'Chữ'], [6, 'Số'], [7, 'Tiền tệ'], [9, 'Ngày'], [15, 'Ngày giờ'], [10, 'Giờ'], [8, 'Đúng/sai']]

/** Text typed but not applied yet; it must survive the panel being drawn again after another edit. */
const drafts = new Map<string, string>()
type Form = Param & { isNew: boolean; text: string }
let form: Form | null = null
export function forgetDrafts() { drafts.clear(); form = null }

const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n')
const lf = (s: string) => s.replace(/\r\n?/g, '\n')
const short = (ds: string) => ds.replace(/^\{|\}$/g, '')

export function dataView(ui: Ui): HTMLElement[] {
  const { h, note, group } = ui
  const { data, scope } = ui.model()
  const names = h('datalist', { id: 'ds' }, ...ui.fieldNames().map((value) => h('option', { value })))
  return [names,
    group('Điều kiện lọc', ...filterBox(ui, false), ...filterBox(ui, true)),
    group('Sắp xếp', ...sorts(ui)),
    group('Nhóm', ...groups(ui)),
    group('Tổng cộng', ...totals(ui)),
    group('Parameter', ...params(ui)),
    group('Nguồn dữ liệu', ...source(ui)),
    ...(scope === null ? [group('Subreport', ...(data.subs.length
      ? [note('Bấm đúp vào subreport trên trang cũng mở được.'), ...data.subs.map((s) => ui.button(s, `Mở subreport ${s}`, () => ui.enter(s)))]
      : [note('Report này không có subreport.')]))] : [])]
}

/** An input that takes a field of the report, typed in full or in part. */
function picker({ h, model, fieldNames, fail }: Ui, value = '') {
  const input = h('input', { value, placeholder: 'Gõ để tìm field…' })
  input.setAttribute('list', 'ds')
  input.setAttribute('aria-label', 'Field')
  const read = (): string | null => {
    const q = input.value.trim().toLowerCase()
    if (!q) { input.focus(); fail('Hãy chọn field.'); return null }
    const all = [...new Set(fieldNames())]
    const exact = all.find((n) => n.toLowerCase() === q || short(n).toLowerCase() === q)
    const hits = exact ? [exact] : all.filter((n) => n.toLowerCase().includes(q))
    if (hits.length === 1) return hits[0]!
    input.focus()
    fail(hits.length ? `Có ${hits.length} field khớp "${input.value}". Hãy gõ rõ hơn.` : `${model().scope === null ? 'Report' : 'Subreport'} này không có field "${input.value}".`)
    return null
  }
  return { input, read }
}

function filterBox(ui: Ui, isGroup: boolean): HTMLElement[] {
  const { h, note, button, readOnly, report, fail } = ui
  const key = isGroup ? 'groupFilter' : 'filter'
  const now = lf(ui.model().data[key])
  const area = h('textarea', { className: 'code small', spellcheck: false, value: drafts.get(key) ?? now, placeholder: isGroup ? 'Ví dụ: Sum({Table.SoTien}, {Table.Khoa}) > 0' : 'Ví dụ: {Table.SoTien} > 0' })
  area.setAttribute('aria-label', isGroup ? 'Lọc nhóm' : 'Lọc dòng')
  area.addEventListener('input', () => { if (area.value === now) drafts.delete(key); else drafts.set(key, area.value) })
  const message = h('div')
  const test = async () => {
    try {
      const error = await report.checkFilter(crlf(area.value), isGroup)
      message.className = error ? 'err' : 'muted'
      message.textContent = error ?? 'Điều kiện hợp lệ.'
      return !error
    } catch (e) { fail(e); return false }
  }
  const set = (text: string) => ui.edit([{ op: 'filter', group: isGroup, text: crlf(text.trim()) }], () => { drafts.delete(key); ui.redraw() })
  const apply = async () => { if (await test()) await set(area.value) }
  area.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey && !e.defaultPrevented) { e.preventDefault(); void apply() } })
  return [note(isGroup ? 'Lọc nhóm: chỉ in nhóm thỏa điều kiện (dùng được Sum, Count…)' : 'Lọc dòng: chỉ lấy dòng thỏa điều kiện'), complete(area, ui.fieldNames),
    h('div', { className: 'line' }, button('Kiểm tra', 'Kiểm tra cú pháp', test), button('Áp dụng', 'Áp dụng (Ctrl+Enter)', apply, readOnly),
      button('Bỏ', isGroup ? 'Bỏ lọc nhóm' : 'Bỏ lọc dòng', () => set(''), readOnly || !now)), message]
}

function swap<T>(list: T[], a: number, b: number) { const next = [...list]; [next[a], next[b]] = [next[b]!, next[a]!]; return next }
const mini = (ui: Ui, ...args: Parameters<Ui['button']>) => { const b = ui.button(...args); b.classList.add('mini'); return b }

function sorts(ui: Ui): HTMLElement[] {
  const { h, note, button, readOnly } = ui
  const { sorts, groups } = ui.model().data
  const set = (list: Sort[]) => ui.edit([{ op: 'sorts', list }])
  const { input, read } = picker(ui)
  const add = () => { const ds = read(); if (ds) void set([...sorts, { ds, dir: 0 }]) }
  input.onkeydown = (e) => { if (e.key === 'Enter') add() }
  return [
    ...(groups.length ? [note('Nhóm được sắp xếp trước, rồi tới các field dưới đây.')] : []),
    ...(sorts.length ? sorts.map((s, i) => h('div', { className: 'line' }, h('span', { className: 'name', textContent: short(s.ds), title: s.ds }),
      mini(ui, s.dir === 1 ? 'Giảm' : 'Tăng', `Đổi chiều sắp xếp ${short(s.ds)}`, () => set(sorts.map((x, j) => (j === i ? { ...x, dir: x.dir === 1 ? 0 : 1 } : x))), readOnly),
      mini(ui, '↑', 'Ưu tiên hơn', () => set(swap(sorts, i, i - 1)), readOnly || i === 0),
      mini(ui, '↓', 'Ưu tiên sau', () => set(swap(sorts, i, i + 1)), readOnly || i === sorts.length - 1),
      mini(ui, '×', `Bỏ sắp xếp ${short(s.ds)}`, () => set(sorts.filter((_, j) => j !== i)), readOnly))) : [note('Chưa sắp xếp dòng.')]),
    h('div', { className: 'line' }, input, mini(ui, '+ Thêm', 'Thêm sắp xếp', add, readOnly))]
}

function groups(ui: Ui): HTMLElement[] {
  const { h, note, readOnly, slowEdit } = ui
  const { groups } = ui.model().data
  const adding = picker(ui)
  const add = () => { const ds = adding.read(); if (ds) void slowEdit({ op: 'groupAdd', ds }) }
  adding.input.onkeydown = (e) => { if (e.key === 'Enter') add() }
  const cards = groups.map((g, index) => {
    const name = h('button', { className: 'name', textContent: `${index + 1}. ${short(g.ds)}`, title: `${g.ds}\nBấm để tới đầu nhóm` })
    name.onclick = () => ui.showSection(g.secs[0]!)
    const controls = [ui.select([[0, 'Tăng dần'], [1, 'Giảm dần'], [2, 'Thứ tự gốc']], g.dir, (dir) => slowEdit({ op: 'groupEdit', index, dir }))]
    if (g.date !== undefined) controls.push(ui.select(DATES, g.date, (date) => slowEdit({ op: 'groupEdit', index, date })))
    const next = picker(ui)
    next.input.placeholder = 'Đổi sang field…'
    const change = () => { const ds = next.read(); if (ds) void slowEdit({ op: 'groupEdit', index, ds }) }
    next.input.onkeydown = (e) => { if (e.key === 'Enter') change() }
    return h('div', { className: 'card' },
      h('div', { className: 'line' }, name, mini(ui, '↑', 'Đưa nhóm ra ngoài', () => slowEdit({ op: 'groupMove', index, to: index - 1 }), readOnly || index === 0),
        mini(ui, '↓', 'Đưa nhóm vào trong', () => slowEdit({ op: 'groupMove', index, to: index + 1 }), readOnly || index === groups.length - 1),
        mini(ui, '×', `Xóa nhóm ${short(g.ds)} cùng mọi thứ trong đầu và cuối nhóm`, () => slowEdit({ op: 'groupDelete', index }, () => ui.say(`Đã xóa nhóm ${short(g.ds)} · Ctrl+Z để lấy lại`)), readOnly)),
      h('div', { className: 'line' }, ...controls),
      g.custom ? note('Nhóm theo khoảng tự đặt; chỉ sửa khoảng được trong Crystal Designer.') : h('div', { className: 'line' }, next.input, mini(ui, 'Đổi', 'Đổi field nhóm', change, readOnly)))
  })
  return [...(cards.length ? cards : [note('Report chưa có nhóm.')]), note('Nhóm mới nằm trong cùng, kèm vùng Đầu nhóm và Cuối nhóm.'),
    h('div', { className: 'line' }, adding.input, mini(ui, '+ Thêm', 'Thêm nhóm', add, readOnly))]
}

function totals(ui: Ui): HTMLElement[] {
  const { h, row, note, button, readOnly } = ui
  const { groups } = ui.model().data
  const { input, read } = picker(ui, ui.chosenField())
  const how = h('select', {}, ...TOTALS.map(([v, text]) => h('option', { value: String(v), textContent: text })))
  const where = h('select', {}, h('option', { value: '-1', textContent: 'Cuối báo cáo' }), ...groups.map((g, i) => h('option', { value: String(i), textContent: `Cuối nhóm ${i + 1}: ${short(g.ds)}` })))
  const add = () => {
    const ds = read()
    if (ds) void ui.slowEdit({ op: 'summary', ds, how: +how.value, group: +where.value }, (p) => {
      const made = p.model?.objects.find((o) => o.name === p.added?.[0])
      if (!made) return
      ui.showObject(made.name)
      ui.say(p.model!.sections.find((s) => s.name === made.sec)?.sup ? 'Đã thêm, nhưng section chứa nó đang ẩn' : 'Đã thêm field tổng')
    })
  }
  return [note('Field tổng được đặt thẳng cột với field chi tiết, theo cùng định dạng.'), row('Field', input), row('Phép tính', how), row('Đặt ở', where),
    button('+ Thêm field tổng', 'Thêm field tổng', add, readOnly)]
}

const valueText = (p: Param) => p.values.map((x) => (x.d ? `${x.v} | ${x.d}` : x.v)).join('\n')
function params(ui: Ui): HTMLElement[] {
  const { h, note, button, readOnly } = ui
  const { params } = ui.model().data
  if (form && !form.isNew && !params.some((p) => p.name === form!.name)) form = null
  const list = params.map((p) => {
    const el = h('div', { className: `item${form && !form.isNew && form.name === p.name ? ' on' : ''}`, textContent: p.name, title: p.prompt || p.name })
    el.onclick = () => { form = form?.name === p.name && !form.isNew ? null : { ...p, isNew: false, text: valueText(p) }; ui.redraw() }
    return el
  })
  const top = button('+ Parameter mới', 'Tạo parameter mới', () => {
    form = { isNew: true, text: '', name: '', vt: 11, prompt: '', multi: false, range: 1, custom: true, optional: false, values: [], ranges: false, fixed: null }
    ui.redraw()
  }, readOnly)
  return [...(params.length ? list : [note(ui.model().scope === null ? 'Report không có parameter.' : 'Subreport không có parameter.')]),
    ...(ui.model().scope === null ? [top] : []), ...(form ? [paramForm(ui, form)] : [])]
}
function paramForm(ui: Ui, p: Form): HTMLElement {
  const { h, row, note, button, check, readOnly } = ui
  if (p.fixed) return h('div', { className: 'card' }, h('b', { textContent: `?${p.name}` }), note(p.prompt), note(p.fixed))
  const text = (value: string, set: (v: string) => void, placeholder = '') => { const el = h('input', { value, placeholder }); el.oninput = () => set(el.value); return el }
  const was = p.isNew ? null : ui.model().data.params.find((x) => x.name === p.name)!
  const type = ui.select(TYPES, p.vt, (v) => { p.vt = v; if (was && v !== was.vt) p.text = ''; ui.redraw() })
  const values = h('textarea', { value: p.text, spellcheck: false, placeholder: p.vt === 9 ? '31/12/2024 | Cuối năm' : p.vt === 8 ? 'true | Có\nfalse | Không' : 'NT | Nội trú\nNG | Ngoại trú' })
  values.setAttribute('aria-label', 'Giá trị chọn sẵn')
  values.oninput = () => { p.text = values.value }
  const save = () => {
    if (p.isNew && !p.name.trim()) return ui.fail('Hãy đặt tên cho parameter.')
    const name = p.name.trim()
    const op: Record<string, unknown> & { op: string } = { op: p.isNew ? 'paramAdd' : 'paramEdit', name }
    // Only what changed: the rest of an old parameter stays exactly as it was.
    for (const key of ['vt', 'prompt', 'multi', 'range', 'custom', 'optional'] as const) if (!was || p[key] !== was[key]) op[key] = p[key]
    if (!was || p.vt !== was.vt || p.text !== valueText(was)) op.values = p.text.split('\n').filter((l) => l.trim()).map((l) => { const at = l.indexOf(' | '); return at < 0 ? { v: l, d: '' } : { v: l.slice(0, at), d: l.slice(at + 3).trim() } })
    if (Object.keys(op).length === 2) return ui.say('Đã lưu, không có gì thay đổi')
    void ui.slowEdit(op, (patch) => {
      const now = patch.model?.data.params.find((x) => x.name === name)
      form = now ? { ...now, isNew: false, text: valueText(now) } : null
      ui.redraw()
    })
  }
  return h('div', { className: 'card' }, h('b', { textContent: p.isNew ? 'Parameter mới' : `?${p.name}` }),
    ...(p.isNew ? [row('Tên', text(p.name, (v) => { p.name = v }, 'MaKhoa')), note('Chữ không dấu, số và dấu _. Sau khi tạo không đổi tên được.')] : []),
    row('Lời nhắc', text(p.prompt, (v) => { p.prompt = v }, 'Chọn khoa')), row('Kiểu', type),
    row('Nhận', ui.select([[1, 'Từng giá trị'], [0, 'Khoảng (từ–đến)'], [2, 'Cả hai']], p.range, (v) => { p.range = v })),
    check('Chọn được nhiều giá trị', p.multi, (v) => { p.multi = v }), check('Cho gõ giá trị ngoài danh sách', p.custom, (v) => { p.custom = v }),
    check('Không bắt buộc nhập', p.optional, (v) => { p.optional = v }),
    ...(p.ranges ? [note('Danh sách chọn sẵn có khoảng giá trị; chỉ sửa danh sách được trong Crystal Designer.')] : [note('Giá trị chọn sẵn, mỗi dòng một giá trị, có thể thêm " | mô tả":'), values]),
    h('div', { className: 'line' }, button(p.isNew ? 'Tạo' : 'Lưu', p.isNew ? 'Tạo parameter' : 'Lưu parameter', save, readOnly),
      p.isNew ? button('Hủy', 'Hủy parameter mới', () => { form = null; ui.redraw() }) : button('Xóa', 'Xóa parameter', () => ui.slowEdit({ op: 'paramDelete', name: p.name }), readOnly)))
}

function source(ui: Ui): HTMLElement[] {
  const { h, note, button, readOnly } = ui
  const { tables } = ui.model().data
  if (!tables.length) return [note('Không có bảng nào.')]
  const cards = tables.map((t) => h('div', { className: 'card' }, h('b', { textContent: t.alias === t.name ? t.alias : `${t.alias} (${t.name})` }),
    note(`${t.kind} · ${t.fields} field`), h('div', { className: 'muted path', textContent: t.at || 'Không ghi vị trí file' })))
  if (tables.some((t) => !t.xml)) return [...cards, note('Kiểu kết nối này chỉ đổi được trong Crystal Designer.')]
  const input = h('input', { value: drafts.get('schema') ?? '', placeholder: 'D:\\Schema\\BaoCao.xsd', spellcheck: false })
  input.setAttribute('aria-label', 'File schema')
  input.oninput = () => { drafts.set('schema', input.value) }
  const apply = () => ui.slowEdit({ op: 'schema', path: input.value }, () => { drafts.delete('schema'); ui.redraw(); ui.say('Đã đổi schema cho mọi bảng') })
  input.onkeydown = (e) => { if (e.key === 'Enter') void apply() }
  return [...cards, note('Đổi file schema (.xsd, .xml) cho mọi bảng, cũng là cách nhận cột mới. Dán đường dẫn đầy đủ của file trên máy này:'), input,
    button('Đổi schema', 'Đổi schema cho mọi bảng', apply, readOnly)]
}

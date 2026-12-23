// The "Dữ liệu" tab: filters, sorting, groups, totals, parameters, data source and subreports.
import type * as React from 'react'
import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Database, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react'
import * as core from '@/core'
import { state, drafts, objects, edit, slowEdit, report } from '@/core'
import type { Obj, Param, Sort, Table } from '@/lib/report'
import { shortName } from '@/lib/constants'
import { Btn, Card, Check, CodeArea, Group, Line, Mini, Note, Row, Select, Title, Unsaved, ctrlEnter, itemClass } from '@/components/common'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { NativeSelect } from '@/components/ui/native-select'
import { cn } from '@/lib/utils'
import { SchemaPicker } from '@/components/SchemaPicker'
import { RunningTotals } from './Running'

const DATES: [number, string][] = [[0, 'Từng ngày'], [1, 'Tuần'], [2, 'Hai tuần'], [3, 'Nửa tháng'], [4, 'Tháng'], [5, 'Quý'], [6, 'Nửa năm'], [7, 'Năm'], [8, 'Giây'], [9, 'Phút'], [10, 'Giờ'], [11, 'Sáng/chiều']]
const TOTALS: [number, string][] = [[0, 'Tổng (Sum)'], [6, 'Đếm (Count)'], [9, 'Đếm không trùng'], [1, 'Trung bình'], [4, 'Lớn nhất'], [5, 'Nhỏ nhất']]
const TYPES: [number, string][] = [[11, 'Chữ'], [6, 'Số'], [7, 'Tiền tệ'], [9, 'Ngày'], [15, 'Ngày giờ'], [10, 'Giờ'], [8, 'Đúng/sai']]

type Form = Param & { isNew: boolean; text: string }
let form: Form | null = null
core.onForget(() => { form = null })

const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n')
const lf = (s: string) => s.replace(/\r\n?/g, '\n')
const short = (ds: string) => ds.replace(/^\{|\}$/g, '')
const many = (n: number, noun: string) => (n ? `${n} ${noun}` : 'Không có')

/** One line of a list: what it is, then its actions. */
const Item = ({ name, title, children, onClick }: { name: string; title: string; children?: React.ReactNode; onClick?: () => unknown }) => (
  <div className="line flex h-7 items-center gap-1 rounded-md pl-2 hover:bg-accent">
    {onClick
      ? <button type="button" className="name min-w-0 flex-1 truncate text-left font-mono hover:underline" title={title} onClick={() => void onClick()}>{name}</button>
      : <span className="name min-w-0 flex-1 truncate font-mono" title={title}>{name}</span>}
    {children}
  </div>
)
type Action = { text: string; icon: React.ReactNode; run: () => unknown; disabled?: boolean; danger?: boolean }
const More = ({ label, actions }: { label: string; actions: Action[] }) => (
  <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={label} title="Thêm thao tác" disabled={state.readOnly}><Ellipsis /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      {actions.map((a) => <DropdownMenuItem key={a.text} danger={a.danger} disabled={a.disabled} onSelect={() => void a.run()}>{a.icon}{a.text}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
)
const shown = new Set<string>()
core.onForget(() => shown.clear())
/** A quiet "add" line that turns into the form it stands for, and stays open for the next one. */
function Adder({ id, text, children }: { id: string; text: string; children: React.ReactNode }) {
  const [, force] = useState(0)
  if (shown.has(id)) return <>{children}</>
  return <Button variant="ghost" className="justify-start px-2 text-muted-foreground" disabled={state.readOnly} onClick={() => { shown.add(id); force((n) => n + 1) }}><Plus />{text}</Button>
}

export function DataPanel() {
  const { data, scope } = state.model
  return (
    <>
      <datalist id="ds">{core.fieldNames().filter((v) => !v.startsWith('{#')).map((value, i) => <option key={i} value={value} />)}</datalist>
      <Group title="Điều kiện lọc" sum={drafts.has('filter') || drafts.has('groupFilter') ? <span className="text-warning">Chưa áp dụng</span> : many([data.filter, data.groupFilter].filter((x) => x.trim()).length, 'điều kiện')}>
        <FilterBox isGroup={false} />
        {data.groupFilter.trim() || drafts.has('groupFilter') ? <FilterBox isGroup /> : <Adder id="groupFilter" text="Thêm lọc nhóm"><FilterBox isGroup /></Adder>}
      </Group>
      <Group title="Sắp xếp" sum={many(data.sorts.length, 'field')}><Sorts /></Group>
      <Group title="Nhóm" sum={data.groups.map((g) => shortName(g.ds)).join(', ') || 'Không có'}><Groups /></Group>
      <Group title="Tổng cộng" sum={many(totals().length, 'field')}><Totals /></Group>
      <Group title="Running total" sum={many(data.running.length, 'running total')}><RunningTotals /></Group>
      <Group title="Parameter" sum={many(data.params.length, 'parameter')}><Params /></Group>
      <Group title="Nguồn dữ liệu" sum={data.tables[0]?.at.split(/[\\/]/).at(-1) || many(data.tables.length, 'bảng')}><Source /></Group>
      {scope === null && (
        <Group title="Subreport" sum={many(data.subs.length, 'subreport')}>
          {data.subs.length ? (
            <>
              <Note>Bấm đúp vào subreport trên trang cũng mở được.</Note>
              {data.subs.map((s) => <Btn key={s} size="xs" className="justify-start" label={`Mở subreport ${s}`} onClick={() => core.enter(s)}>{s}</Btn>)}
            </>
          ) : <Note>Report này không có subreport.</Note>}
        </Group>
      )}
    </>
  )
}

/** An input that takes a field of the report, typed in full or in part. */
function usePicker() {
  const ref = useRef<HTMLInputElement>(null)
  const read = (): string | null => {
    const input = ref.current!
    const q = input.value.trim().toLowerCase()
    if (!q) { input.focus(); core.fail('Hãy chọn field.'); return null }
    const all = [...new Set(core.fieldNames())]
    const exact = all.find((n) => n.toLowerCase() === q || short(n).toLowerCase() === q)
    const hits = exact ? [exact] : all.filter((n) => n.toLowerCase().includes(q))
    if (hits.length === 1) return hits[0]!
    input.focus()
    core.fail(hits.length ? `Có ${hits.length} field khớp "${input.value}". Hãy gõ rõ hơn.` : `${state.model.scope === null ? 'Report' : 'Subreport'} này không có field "${input.value}".`)
    return null
  }
  return { ref, read }
}
const PickerInput = ({ inputRef, onEnter, defaultValue = '', placeholder = 'Gõ để tìm field…' }: {
  inputRef: React.Ref<HTMLInputElement>; onEnter: () => unknown; defaultValue?: string; placeholder?: string
}) => <Input ref={inputRef} list="ds" aria-label="Field" placeholder={placeholder} defaultValue={defaultValue} className="min-w-0 flex-1"
  onKeyDown={(e) => { if (e.key === 'Enter') void onEnter() }} />

function FilterBox({ isGroup }: { isGroup: boolean }) {
  const key = isGroup ? 'groupFilter' : 'filter'
  const now = lf(state.model.data[key])
  const area = useRef<HTMLTextAreaElement>(null)
  const [message, setMessage] = useState('')
  const dirty = drafts.has(key)
  const keep = (v: string) => {
    if (v === now) drafts.delete(key)
    else drafts.set(key, v)
    if (drafts.has(key) !== dirty) core.emit()
  }
  const undo = () => { area.current!.value = now; setMessage(''); keep(now) }
  const apply = async () => {
    const text = area.current!.value
    try {
      const error = text.trim() && await report.checkFilter(crlf(text), isGroup)
      setMessage(error || '')
      if (!error) await edit([{ op: 'filter', group: isGroup, text: crlf(text.trim()) }], () => { drafts.delete(key); core.emit() })
    } catch (e) { core.fail(e) }
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Note>{isGroup ? 'Chỉ in nhóm thỏa điều kiện (dùng được Sum, Count…).' : 'Chỉ lấy dòng thỏa điều kiện.'}</Note>
      <CodeArea key={now} areaRef={area} defaultValue={drafts.get(key) ?? now} aria-label={isGroup ? 'Lọc nhóm' : 'Lọc dòng'} className="small min-h-14"
        placeholder={isGroup ? 'Ví dụ: Sum({Table.SoTien}, {Table.Khoa}) > 0' : 'Ví dụ: {Table.SoTien} > 0'}
        onInput={keep} onKeyDown={ctrlEnter(apply)} />
      {message && <div className="err whitespace-pre-wrap text-destructive">{message}</div>}
      {dirty && <Unsaved onUndo={undo} onApply={apply} disabled={state.readOnly} />}
    </div>
  )
}

function swap<T>(list: T[], a: number, b: number) { const next = [...list]; [next[a], next[b]] = [next[b]!, next[a]!]; return next }

function Sorts() {
  const { readOnly } = state
  const { sorts, groups } = state.model.data
  const set = (list: Sort[]) => edit([{ op: 'sorts', list }])
  const { ref, read } = usePicker()
  const add = () => { const ds = read(); if (ds) void set([...sorts, { ds, dir: 0 }]) }
  return (
    <>
      {groups.length > 0 && <Note>Nhóm được sắp xếp trước, rồi tới các field dưới đây.</Note>}
      {sorts.length > 0 && (
        <div className="flex flex-col gap-1">
          {sorts.map((s, i) => (
            <Item key={s.ds} name={short(s.ds)} title={s.ds}>
              <Mini variant="ghost" className="text-muted-foreground" label={`Đổi chiều sắp xếp ${short(s.ds)}`} onClick={() => set(sorts.map((x, j) => (j === i ? { ...x, dir: x.dir === 1 ? 0 : 1 } : x)))} disabled={readOnly}>{s.dir === 1 ? 'Giảm' : 'Tăng'}</Mini>
              <More label={`Thao tác với ${short(s.ds)}`} actions={[
                { text: 'Ưu tiên hơn', icon: <ArrowUp />, run: () => set(swap(sorts, i, i - 1)), disabled: i === 0 },
                { text: 'Ưu tiên sau', icon: <ArrowDown />, run: () => set(swap(sorts, i, i + 1)), disabled: i === sorts.length - 1 },
                { text: 'Bỏ sắp xếp', icon: <Trash2 />, run: () => set(sorts.filter((_, j) => j !== i)), danger: true }]} />
            </Item>
          ))}
        </div>
      )}
      <Adder id="sort" text="Thêm field sắp xếp">
        <div className="flex items-center gap-1">
          <PickerInput inputRef={ref} onEnter={add} />
          <Btn label="Thêm sắp xếp" className="px-2" onClick={add} disabled={readOnly}>Thêm</Btn>
        </div>
      </Adder>
    </>
  )
}

function GroupCard({ index }: { index: number }) {
  const { readOnly } = state
  const { groups } = state.model.data
  const g = groups[index]!
  const next = usePicker()
  const change = () => { const ds = next.read(); if (ds) void slowEdit({ op: 'groupEdit', index, ds }) }
  const [editing, setEditing] = useState(false)
  const text = `${index + 1}. ${short(g.ds)}`
  return (
    <div className={cn('card', editing && 'flex flex-col gap-1.5 rounded-md border pb-2')}>
      <Item name={text} title={`${g.ds}\nBấm để tới đầu nhóm`} onClick={() => core.showSection(g.secs[0]!)}>
        <Mini variant="ghost" className="text-muted-foreground" label={`Đổi chiều nhóm ${short(g.ds)}`} disabled={readOnly} onClick={() => slowEdit({ op: 'groupEdit', index, dir: g.dir === 0 ? 1 : 0 })}>{['Tăng', 'Giảm'][g.dir] ?? 'Gốc'}</Mini>
        <More label={`Thao tác với nhóm ${index + 1}`} actions={[
          { text: editing ? 'Đóng phần sửa' : 'Sửa nhóm', icon: <Pencil />, run: () => setEditing(!editing) },
          { text: 'Đưa nhóm ra ngoài', icon: <ArrowUp />, run: () => slowEdit({ op: 'groupMove', index, to: index - 1 }), disabled: index === 0 },
          { text: 'Đưa nhóm vào trong', icon: <ArrowDown />, run: () => slowEdit({ op: 'groupMove', index, to: index + 1 }), disabled: index === groups.length - 1 },
          { text: 'Xóa nhóm và phần đầu, cuối nhóm', icon: <Trash2 />, danger: true, run: () => slowEdit({ op: 'groupDelete', index }, () => core.say(`Đã xóa nhóm ${short(g.ds)} · Ctrl+Z để lấy lại`)) }]} />
      </Item>
      {editing && (
        <div className="flex flex-col gap-1.5 px-2">
          <div className="flex gap-1">
            <Select aria-label="Chiều sắp xếp nhóm" options={[[0, 'Tăng dần'], [1, 'Giảm dần'], [2, 'Thứ tự gốc']]} value={g.dir} set={(dir) => slowEdit({ op: 'groupEdit', index, dir })} />
            {g.date !== undefined && <Select aria-label="Gom ngày theo" options={DATES} value={g.date} set={(date) => slowEdit({ op: 'groupEdit', index, date })} />}
          </div>
          {g.custom ? <Note>Nhóm theo khoảng tự đặt; chỉ sửa khoảng được trong Crystal Designer.</Note> : (
            <div className="flex items-center gap-1">
              <PickerInput inputRef={next.ref} onEnter={change} placeholder="Đổi sang field…" />
              <Btn label="Đổi field nhóm" className="px-2" onClick={change} disabled={readOnly}>Đổi</Btn>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function Groups() {
  const { groups } = state.model.data
  const adding = usePicker()
  const add = () => { const ds = adding.read(); if (ds) void slowEdit({ op: 'groupAdd', ds }) }
  return (
    <>
      {groups.length > 0 && <div className="flex flex-col gap-1">{groups.map((g, i) => <GroupCard key={`${i}:${g.ds}`} index={i} />)}</div>}
      <Adder id="group" text="Thêm nhóm">
        <Note>Nhóm mới nằm trong cùng, kèm vùng Đầu nhóm và Cuối nhóm.</Note>
        <div className="flex items-center gap-1">
          <PickerInput inputRef={adding.ref} onEnter={add} />
          <Btn label="Thêm nhóm" className="px-2" onClick={add} disabled={state.readOnly}>Thêm</Btn>
        </div>
      </Adder>
    </>
  )
}

/** Total fields on the page: Sum ({Table.Field}, {Table.Group}). */
const totals = () => [...objects.values()].filter((o: Obj) => /^(?!GroupName)\w+ \(\{/.test(o.ds ?? ''))
const sectionName = (o: Obj) => { const s = core.sectionOf(o.sec); return s ? core.sectionLabel(s) : o.sec }
function Totals() {
  const { groups } = state.model.data
  const { ref, read } = usePicker()
  const how = useRef<HTMLSelectElement>(null), where = useRef<HTMLSelectElement>(null)
  const add = () => {
    const ds = read()
    if (ds) void slowEdit({ op: 'summary', ds, how: +how.current!.value, group: +where.current!.value }, (p) => {
      const made = p.model?.objects.find((o) => o.name === p.added?.[0])
      if (!made) return
      core.showObject(made.name)
      core.say(p.model!.sections.find((s) => s.name === made.sec)?.sup ? 'Đã thêm, nhưng section chứa nó đang ẩn' : 'Đã thêm field tổng')
    })
  }
  return (
    <>
      {totals().length > 0 && (
        <div className="flex flex-col gap-1">
          {totals().map((o) => (
            <Item key={o.name} name={shortName(o.ds!)} title={`${o.ds}\nBấm để tới field này`} onClick={() => { core.choose([o.name]); core.showObject(o.name) }}>
              <span className="shrink-0 pr-2 text-muted-foreground">{sectionName(o)}</span>
            </Item>
          ))}
        </div>
      )}
      <Adder id="total" text="Thêm field tổng">
        <Note>Field tổng được đặt thẳng cột với field chi tiết, theo cùng định dạng.</Note>
        <Row label="Field"><PickerInput inputRef={ref} onEnter={add} defaultValue={core.chosenField()} /></Row>
        <Row label="Phép tính"><NativeSelect ref={how}>{TOTALS.map(([v, text]) => <option key={v} value={String(v)}>{text}</option>)}</NativeSelect></Row>
        <Row label="Đặt ở">
          <NativeSelect ref={where}>
            <option value="-1">Cuối báo cáo</option>
            {groups.map((g, i) => <option key={i} value={String(i)}>Cuối nhóm {i + 1}: {short(g.ds)}</option>)}
          </NativeSelect>
        </Row>
        <Btn label="Thêm field tổng" onClick={add} disabled={state.readOnly} />
      </Adder>
    </>
  )
}

const valueText = (p: Param) => p.values.map((x) => (x.d ? `${x.v} | ${x.d}` : x.v)).join('\n')
function Params() {
  const { scope } = state.model
  const list = state.model.data.params
  if (form && !form.isNew && !list.some((p) => p.name === form!.name)) form = null
  return (
    <>
      {list.length ? (
        <div className="flex flex-col gap-1">
          {list.map((p) => (
            <div key={p.name} className={cn(itemClass(!!form && !form.isNew && form.name === p.name), 'font-mono')} title={p.prompt || p.name}
              onClick={() => { form = form?.name === p.name && !form.isNew ? null : { ...p, isNew: false, text: valueText(p) }; core.emit() }}>
              <span className="name min-w-0 flex-1 truncate">?{p.name}</span><span className="shrink-0 font-sans font-normal text-muted-foreground">{TYPES.find(([v]) => v === p.vt)?.[1]}</span>
            </div>
          ))}
        </div>
      ) : <Note>{scope === null ? 'Report không có parameter.' : 'Subreport không có parameter.'}</Note>}
      {scope === null && (
        <Button variant="ghost" className="justify-start px-2 text-muted-foreground" aria-label="Tạo parameter mới" disabled={state.readOnly} onClick={() => {
          form = { isNew: true, text: '', name: '', vt: 11, prompt: '', multi: false, range: 1, custom: true, optional: false, values: [], ranges: false, fixed: null }
          core.emit()
        }}><Plus />Tạo parameter</Button>
      )}
      {form && <ParamForm key={form.isNew ? '\u0000new' : form.name} p={form} />}
    </>
  )
}
function ParamForm({ p }: { p: Form }) {
  const { readOnly } = state
  const [, force] = useState(0)
  if (p.fixed) return <Card><Title>?{p.name}</Title><Note>{p.prompt}</Note><Note>{p.fixed}</Note></Card>
  const was = p.isNew ? null : state.model.data.params.find((x) => x.name === p.name)!
  const save = () => {
    if (p.isNew && !p.name.trim()) return core.fail('Hãy đặt tên cho parameter.')
    const name = p.name.trim()
    const op: Record<string, unknown> & { op: string } = { op: p.isNew ? 'paramAdd' : 'paramEdit', name }
    // Only what changed: the rest of an old parameter stays exactly as it was.
    for (const key of ['vt', 'prompt', 'multi', 'range', 'custom', 'optional'] as const) if (!was || p[key] !== was[key]) op[key] = p[key]
    if (!was || p.vt !== was.vt || p.text !== valueText(was)) op.values = p.text.split('\n').filter((l) => l.trim()).map((l) => { const at = l.indexOf(' | '); return at < 0 ? { v: l, d: '' } : { v: l.slice(0, at), d: l.slice(at + 3).trim() } })
    if (Object.keys(op).length === 2) return core.say('Đã lưu, không có gì thay đổi')
    void slowEdit(op, (patch) => {
      const now = patch.model?.data.params.find((x) => x.name === name)
      form = now ? { ...now, isNew: false, text: valueText(now) } : null
      core.emit()
    })
  }
  return (
    <Card>
      <Title>{p.isNew ? 'Parameter mới' : `?${p.name}`}</Title>
      {p.isNew && (
        <>
          <Row label="Tên"><Input defaultValue={p.name} placeholder="MaKhoa" onInput={(e) => { p.name = e.currentTarget.value }} /></Row>
          <Note>Chữ không dấu, số và dấu _. Sau khi tạo không đổi tên được.</Note>
        </>
      )}
      <Row label="Lời nhắc"><Input defaultValue={p.prompt} placeholder="Chọn khoa" onInput={(e) => { p.prompt = e.currentTarget.value }} /></Row>
      <Row label="Kiểu"><Select options={TYPES} value={p.vt} set={(v) => { p.vt = v; if (was && v !== was.vt) p.text = ''; force((n) => n + 1) }} /></Row>
      <Row label="Nhận"><Select options={[[1, 'Từng giá trị'], [0, 'Khoảng (từ–đến)'], [2, 'Cả hai']]} value={p.range} set={(v) => { p.range = v; force((n) => n + 1) }} /></Row>
      <Check text="Chọn được nhiều giá trị" value={p.multi} set={(v) => { p.multi = v; force((n) => n + 1) }} />
      <Check text="Cho gõ giá trị ngoài danh sách" value={p.custom} set={(v) => { p.custom = v; force((n) => n + 1) }} />
      <Check text="Không bắt buộc nhập" value={p.optional} set={(v) => { p.optional = v; force((n) => n + 1) }} />
      {p.ranges ? <Note>Danh sách chọn sẵn có khoảng giá trị; chỉ sửa danh sách được trong Crystal Designer.</Note> : (
        <>
          <Note>Giá trị chọn sẵn, mỗi dòng một giá trị, có thể thêm " | mô tả":</Note>
          <Textarea key={`${p.vt}:${p.text === '' ? 'empty' : 'kept'}`} defaultValue={p.text} spellCheck={false} aria-label="Giá trị chọn sẵn" className="font-mono"
            placeholder={p.vt === 9 ? '31/12/2024 | Cuối năm' : p.vt === 8 ? 'true | Có\nfalse | Không' : 'NT | Nội trú\nNG | Ngoại trú'}
            onInput={(e) => { p.text = e.currentTarget.value }} />
        </>
      )}
      <Line>
        <Btn size="xs" variant="default" label={p.isNew ? 'Tạo parameter' : 'Lưu parameter'} onClick={save} disabled={readOnly}>{p.isNew ? 'Tạo' : 'Lưu'}</Btn>
        {p.isNew
          ? <Btn size="xs" variant="ghost" label="Hủy parameter mới" onClick={() => { form = null; core.emit() }}>Hủy</Btn>
          : <Btn size="xs" variant="destructive" label="Xóa parameter" onClick={() => slowEdit({ op: 'paramDelete', name: p.name })} disabled={readOnly}>Xóa</Btn>}
      </Line>
    </Card>
  )
}

function Source() {
  const { tables, subs } = state.model.data
  const input = useRef<HTMLInputElement>(null)
  if (!tables.length) return <Note>Không có bảng nào.</Note>
  const groups = new Map<string, Table[]>()
  for (const t of tables) groups.set(t.conn.key, [...(groups.get(t.conn.key) ?? []), t])
  const sql = tables.some((t) => !t.xml)
  const apply = () => slowEdit({ op: 'schema', path: input.current!.value, subs: sql }, () => { drafts.delete('schema'); if (input.current) input.current.value = ''; core.say(sql ? 'Đã chuyển về dataset XML' : 'Đã đổi schema cho mọi bảng') })
  return (
    <>
      {[...groups].map(([key, list]) => <ConnectionCard key={key} tables={list} subs={state.model.scope === null && subs.length > 0} />)}
      <Note>{sql
        ? 'Chuyển mọi bảng về dataset XML: file .xsd hoặc .xml phải có đủ các cột. Chọn file trên máy này hoặc dán đường dẫn đầy đủ:'
        : 'Đổi file schema (.xsd, .xml) cho mọi bảng, cũng là cách nhận cột mới. Chọn file trên máy này hoặc dán đường dẫn đầy đủ:'}</Note>
      <Input ref={input} aria-label="File schema" defaultValue={drafts.get('schema') ?? ''} placeholder="D:\Schema\BaoCao.xsd" spellCheck={false} className="font-mono"
        onInput={(e) => { drafts.set('schema', e.currentTarget.value) }} onKeyDown={(e) => { if (e.key === 'Enter') void apply() }} />
      <SchemaPicker disabled={state.readOnly} typed={() => input.current?.value ?? ''} current={tables.find((t) => t.xml)?.at}
        onPick={(path) => { drafts.set('schema', path); if (input.current) { input.current.value = path; input.current.focus() } }} />
      <Btn label="Đổi schema cho mọi bảng" onClick={apply} disabled={state.readOnly}>Đổi schema</Btn>
    </>
  )
}

const CONNECTIONS = { xml: 'Dataset (XML)', dsn: 'ODBC, DSN', string: 'ODBC, chuỗi kết nối', oledb: 'OLE DB', other: 'Kiểu khác' }
/** The tables that share one connection, and how to move them to another. */
function ConnectionCard({ tables, subs }: { tables: Table[]; subs: boolean }) {
  const c = tables[0]!.conn
  const [open, setOpen] = useState(false)
  const server = c.type === 'oledb' || c.type === 'dsn' || c.type === 'string' ? c.server : tables[0]!.at
  const facts: [string, string][] = c.type === 'xml' ? [] : [
    [c.type === 'dsn' ? 'DSN' : c.type === 'string' ? 'Chuỗi' : 'Server', server], ['Provider', c.provider], ['Database', c.database], ['User', c.windows ? '(tài khoản Windows)' : c.user]]
  return (
    <Card>
      {tables.map((t) => (
        <div key={t.alias} className="flex items-center gap-1.5">
          <Database className="size-3.5 shrink-0 text-muted-foreground" /><Title>{t.alias === t.name ? t.alias : `${t.alias} (${t.name})`}</Title>
          <span className="ml-auto shrink-0 text-muted-foreground">{t.fields} field</span>
        </div>
      ))}
      <Note>{CONNECTIONS[c.type]} · {tables[0]!.kind}</Note>
      {c.type === 'xml'
        ? <div className="muted path break-all text-muted-foreground">{tables[0]!.at || 'Không ghi vị trí file'}</div>
        : facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="muted break-all text-muted-foreground">{k}: <span className="text-foreground">{v}</span></div>)}
      {open
        ? <ConnectForm tables={tables} subs={subs} done={() => setOpen(false)} />
        : <Button variant="outline" size="xs" disabled={state.readOnly} onClick={() => setOpen(true)}>{c.type === 'xml' ? 'Chuyển sang SQL/ODBC…' : 'Đổi kết nối…'}</Button>}
    </Card>
  )
}

/** The password stays in this form until it is sent; it is never kept in drafts or shown again. */
function ConnectForm({ tables, subs, done }: { tables: Table[]; subs: boolean; done: () => void }) {
  const was = tables[0]!.conn
  const [type, setType] = useState(was.type === 'dsn' || was.type === 'string' || was.type === 'oledb' ? was.type : 'dsn')
  const [windows, setWindows] = useState(was.windows)
  const [all, setAll] = useState(true)
  const [alias, setAlias] = useState('')
  const form = useRef<HTMLDivElement>(null)
  const same = type === was.type
  const apply = () => {
    const read = (name: string) => form.current!.querySelector<HTMLInputElement>(`[data-f="${name}"]`)?.value ?? ''
    const op = { op: 'connect', key: was.key, alias, subs: subs && all && !alias, type, windows: windows && type !== 'dsn',
      server: read('server'), database: read('database'), provider: read('provider'), user: read('user'), password: read('password') }
    void slowEdit(op, () => { done(); core.say('Đã đổi kết nối, đã kiểm tra đủ bảng và cột') })
  }
  const box = (name: string, label: string, initial: string, extra: React.ComponentProps<typeof Input> = {}) => (
    <Row label={label}><Input key={`${type}-${name}`} data-f={name} aria-label={label} defaultValue={initial} spellCheck={false} autoComplete="off" onKeyDown={(e) => { if (e.key === 'Enter') apply() }} {...extra} /></Row>
  )
  return (
    <div ref={form} className="flex flex-col gap-1.5 border-t pt-1.5">
      <Row label="Nguồn">
        <NativeSelect aria-label="Kiểu kết nối" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
          <option value="dsn">ODBC, tên DSN</option>
          <option value="string">ODBC, chuỗi kết nối</option>
          <option value="oledb">OLE DB (SQL Server…)</option>
        </NativeSelect>
      </Row>
      {type === 'oledb' && box('provider', 'Provider', same ? was.provider : 'SQLOLEDB')}
      {box('server', type === 'dsn' ? 'DSN' : type === 'string' ? 'Chuỗi' : 'Server', same ? was.server : '', { placeholder: type === 'string' ? 'Driver={…};Server=…' : '' })}
      {box('database', 'Database', same ? was.database : '')}
      {type !== 'dsn' && <Check text="Đăng nhập Windows" value={windows} set={setWindows} />}
      {(!windows || type === 'dsn') && (
        <>
          {box('user', 'User', was.user)}
          {box('password', 'Mật khẩu', '', { type: 'password' })}
        </>
      )}
      {type === 'string' && <Note>Không ghi UID, PWD trong chuỗi: chuỗi được lưu vào file report.</Note>}
      {tables.length > 1 && (
        <Row label="Bảng">
          <NativeSelect aria-label="Bảng cần đổi" value={alias} onChange={(e) => setAlias(e.target.value)}>
            <option value="">Tất cả {tables.length} bảng</option>
            {tables.map((t) => <option key={t.alias} value={t.alias}>{t.alias}</option>)}
          </NativeSelect>
        </Row>
      )}
      {subs && !alias && <Check text="Cả bảng cùng kết nối trong subreport" value={all} set={setAll} />}
      <Note>Mật khẩu chỉ giữ trong bộ nhớ, không lưu vào report.</Note>
      <Note className="text-warning">Chưa thử với SQL Server thật. Bảng giữ nguyên database và schema đang ghi (database đổi theo ô trên); hãy xem bản in với dữ liệu thật để kiểm tra trước khi dùng.</Note>
      <Line>
        <Btn size="xs" variant="default" label="Thử kết nối và đổi" onClick={apply} disabled={state.readOnly} />
        <Btn size="xs" variant="ghost" label="Hủy đổi kết nối" onClick={done}>Hủy</Btn>
      </Line>
    </div>
  )
}

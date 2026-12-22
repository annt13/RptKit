// The "Dữ liệu" tab: filters, sorting, groups, totals, parameters, data source and subreports.
import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Database, Plus, X } from 'lucide-react'
import * as core from '@/core'
import { state, drafts, edit, slowEdit, report } from '@/core'
import type { Param, Sort } from '@/lib/report'
import { Btn, Card, Check, CodeArea, Group, Line, Mini, Note, Row, Select, Title, ctrlEnter, itemClass } from '@/components/common'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { NativeSelect } from '@/components/ui/native-select'
import { cn } from '@/lib/utils'

const DATES: [number, string][] = [[0, 'Từng ngày'], [1, 'Tuần'], [2, 'Hai tuần'], [3, 'Nửa tháng'], [4, 'Tháng'], [5, 'Quý'], [6, 'Nửa năm'], [7, 'Năm'], [8, 'Giây'], [9, 'Phút'], [10, 'Giờ'], [11, 'Sáng/chiều']]
const TOTALS: [number, string][] = [[0, 'Tổng (Sum)'], [6, 'Đếm (Count)'], [9, 'Đếm không trùng'], [1, 'Trung bình'], [4, 'Lớn nhất'], [5, 'Nhỏ nhất']]
const TYPES: [number, string][] = [[11, 'Chữ'], [6, 'Số'], [7, 'Tiền tệ'], [9, 'Ngày'], [15, 'Ngày giờ'], [10, 'Giờ'], [8, 'Đúng/sai']]

type Form = Param & { isNew: boolean; text: string }
let form: Form | null = null
core.onForget(() => { form = null })

const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n')
const lf = (s: string) => s.replace(/\r\n?/g, '\n')
const short = (ds: string) => ds.replace(/^\{|\}$/g, '')

export function DataPanel() {
  const { data, scope } = state.model
  return (
    <>
      <datalist id="ds">{core.fieldNames().map((value, i) => <option key={i} value={value} />)}</datalist>
      <Group title="Điều kiện lọc"><FilterBox isGroup={false} /><FilterBox isGroup /></Group>
      <Group title="Sắp xếp"><Sorts /></Group>
      <Group title="Nhóm"><Groups /></Group>
      <Group title="Tổng cộng"><Totals /></Group>
      <Group title="Parameter"><Params /></Group>
      <Group title="Nguồn dữ liệu"><Source /></Group>
      {scope === null && (
        <Group title="Subreport">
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
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)
  const test = async () => {
    try {
      const error = await report.checkFilter(crlf(area.current!.value), isGroup)
      setMessage({ error: !!error, text: error ?? 'Điều kiện hợp lệ.' })
      return !error
    } catch (e) { core.fail(e); return false }
  }
  const set = (text: string) => edit([{ op: 'filter', group: isGroup, text: crlf(text.trim()) }], () => { drafts.delete(key); setMessage(null); core.emit() })
  const apply = async () => { if (await test()) await set(area.current!.value) }
  return (
    <div className="flex flex-col gap-1.5">
      <Note>{isGroup ? 'Lọc nhóm: chỉ in nhóm thỏa điều kiện (dùng được Sum, Count…)' : 'Lọc dòng: chỉ lấy dòng thỏa điều kiện'}</Note>
      <CodeArea key={now} areaRef={area} defaultValue={drafts.get(key) ?? now} aria-label={isGroup ? 'Lọc nhóm' : 'Lọc dòng'} className="small min-h-12"
        placeholder={isGroup ? 'Ví dụ: Sum({Table.SoTien}, {Table.Khoa}) > 0' : 'Ví dụ: {Table.SoTien} > 0'}
        onInput={(v) => { if (v === now) drafts.delete(key); else drafts.set(key, v) }} onKeyDown={ctrlEnter(apply)} />
      <Line>
        <Btn size="xs" label="Kiểm tra cú pháp" onClick={test}>Kiểm tra</Btn>
        <Btn size="xs" variant="default" label="Áp dụng (Ctrl+Enter)" onClick={apply} disabled={state.readOnly}>Áp dụng</Btn>
        <Btn size="xs" label={isGroup ? 'Bỏ lọc nhóm' : 'Bỏ lọc dòng'} onClick={() => set('')} disabled={state.readOnly || !now}>Bỏ</Btn>
      </Line>
      {message && <div className={message.error ? 'err whitespace-pre-wrap text-destructive' : 'muted text-muted-foreground'}>{message.text}</div>}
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
      {sorts.length ? sorts.map((s, i) => (
        <div key={s.ds} className="line flex items-center gap-1">
          <span className="name min-w-0 flex-1 truncate font-mono" title={s.ds}>{short(s.ds)}</span>
          <Mini label={`Đổi chiều sắp xếp ${short(s.ds)}`} onClick={() => set(sorts.map((x, j) => (j === i ? { ...x, dir: x.dir === 1 ? 0 : 1 } : x)))} disabled={readOnly}>{s.dir === 1 ? 'Giảm' : 'Tăng'}</Mini>
          <Mini label="Ưu tiên hơn" onClick={() => set(swap(sorts, i, i - 1))} disabled={readOnly || i === 0}><ArrowUp /></Mini>
          <Mini label="Ưu tiên sau" onClick={() => set(swap(sorts, i, i + 1))} disabled={readOnly || i === sorts.length - 1}><ArrowDown /></Mini>
          <Mini label={`Bỏ sắp xếp ${short(s.ds)}`} onClick={() => set(sorts.filter((_, j) => j !== i))} disabled={readOnly}><X /></Mini>
        </div>
      )) : <Note>Chưa sắp xếp dòng.</Note>}
      <div className="flex items-center gap-1">
        <PickerInput inputRef={ref} onEnter={add} />
        <Mini label="Thêm sắp xếp" onClick={add} disabled={readOnly}><Plus />Thêm</Mini>
      </div>
    </>
  )
}

function GroupCard({ index }: { index: number }) {
  const { readOnly } = state
  const { groups } = state.model.data
  const g = groups[index]!
  const next = usePicker()
  const change = () => { const ds = next.read(); if (ds) void slowEdit({ op: 'groupEdit', index, ds }) }
  return (
    <Card>
      <div className="flex items-center gap-1">
        <button type="button" className="name min-w-0 flex-1 truncate text-left font-medium hover:underline" title={`${g.ds}\nBấm để tới đầu nhóm`}
          onClick={() => core.showSection(g.secs[0]!)}>{index + 1}. {short(g.ds)}</button>
        <Mini label="Đưa nhóm ra ngoài" onClick={() => slowEdit({ op: 'groupMove', index, to: index - 1 })} disabled={readOnly || index === 0}><ArrowUp /></Mini>
        <Mini label="Đưa nhóm vào trong" onClick={() => slowEdit({ op: 'groupMove', index, to: index + 1 })} disabled={readOnly || index === groups.length - 1}><ArrowDown /></Mini>
        <Mini label={`Xóa nhóm ${short(g.ds)} cùng mọi thứ trong đầu và cuối nhóm`} disabled={readOnly}
          onClick={() => slowEdit({ op: 'groupDelete', index }, () => core.say(`Đã xóa nhóm ${short(g.ds)} · Ctrl+Z để lấy lại`))}><X /></Mini>
      </div>
      <div className="flex gap-1">
        <Select options={[[0, 'Tăng dần'], [1, 'Giảm dần'], [2, 'Thứ tự gốc']]} value={g.dir} set={(dir) => slowEdit({ op: 'groupEdit', index, dir })} />
        {g.date !== undefined && <Select options={DATES} value={g.date} set={(date) => slowEdit({ op: 'groupEdit', index, date })} />}
      </div>
      {g.custom ? <Note>Nhóm theo khoảng tự đặt; chỉ sửa khoảng được trong Crystal Designer.</Note> : (
        <div className="flex items-center gap-1">
          <PickerInput inputRef={next.ref} onEnter={change} placeholder="Đổi sang field…" />
          <Mini label="Đổi field nhóm" onClick={change} disabled={readOnly}>Đổi</Mini>
        </div>
      )}
    </Card>
  )
}

function Groups() {
  const { groups } = state.model.data
  const adding = usePicker()
  const add = () => { const ds = adding.read(); if (ds) void slowEdit({ op: 'groupAdd', ds }) }
  return (
    <>
      {groups.length ? groups.map((g, i) => <GroupCard key={`${i}:${g.ds}`} index={i} />) : <Note>Report chưa có nhóm.</Note>}
      <Note>Nhóm mới nằm trong cùng, kèm vùng Đầu nhóm và Cuối nhóm.</Note>
      <div className="flex items-center gap-1">
        <PickerInput inputRef={adding.ref} onEnter={add} />
        <Mini label="Thêm nhóm" onClick={add} disabled={state.readOnly}><Plus />Thêm</Mini>
      </div>
    </>
  )
}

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
      <Note>Field tổng được đặt thẳng cột với field chi tiết, theo cùng định dạng.</Note>
      <Row label="Field"><PickerInput inputRef={ref} onEnter={add} defaultValue={core.chosenField()} /></Row>
      <Row label="Phép tính"><NativeSelect ref={how}>{TOTALS.map(([v, text]) => <option key={v} value={String(v)}>{text}</option>)}</NativeSelect></Row>
      <Row label="Đặt ở">
        <NativeSelect ref={where}>
          <option value="-1">Cuối báo cáo</option>
          {groups.map((g, i) => <option key={i} value={String(i)}>Cuối nhóm {i + 1}: {short(g.ds)}</option>)}
        </NativeSelect>
      </Row>
      <Btn size="xs" variant="default" label="Thêm field tổng" onClick={add} disabled={state.readOnly}><Plus />Thêm field tổng</Btn>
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
        <div className="flex flex-col">
          {list.map((p) => (
            <div key={p.name} className={cn(itemClass(!!form && !form.isNew && form.name === p.name), 'font-mono')} title={p.prompt || p.name}
              onClick={() => { form = form?.name === p.name && !form.isNew ? null : { ...p, isNew: false, text: valueText(p) }; core.emit() }}>{p.name}</div>
          ))}
        </div>
      ) : <Note>{scope === null ? 'Report không có parameter.' : 'Subreport không có parameter.'}</Note>}
      {scope === null && (
        <Btn size="xs" label="Tạo parameter mới" disabled={state.readOnly} onClick={() => {
          form = { isNew: true, text: '', name: '', vt: 11, prompt: '', multi: false, range: 1, custom: true, optional: false, values: [], ranges: false, fixed: null }
          core.emit()
        }}><Plus />Parameter mới</Btn>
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
  const { tables } = state.model.data
  const input = useRef<HTMLInputElement>(null)
  if (!tables.length) return <Note>Không có bảng nào.</Note>
  const cards = tables.map((t) => (
    <Card key={t.alias}>
      <div className="flex items-center gap-1.5"><Database className="size-3.5 text-muted-foreground" /><Title>{t.alias === t.name ? t.alias : `${t.alias} (${t.name})`}</Title></div>
      <Note>{t.kind} · {t.fields} field</Note>
      <div className="muted path break-all text-muted-foreground">{t.at || 'Không ghi vị trí file'}</div>
    </Card>
  ))
  if (tables.some((t) => !t.xml)) return <>{cards}<Note>Kiểu kết nối này chỉ đổi được trong Crystal Designer.</Note></>
  const apply = () => slowEdit({ op: 'schema', path: input.current!.value }, () => { drafts.delete('schema'); if (input.current) input.current.value = ''; core.say('Đã đổi schema cho mọi bảng') })
  return (
    <>
      {cards}
      <Note>Đổi file schema (.xsd, .xml) cho mọi bảng, cũng là cách nhận cột mới. Dán đường dẫn đầy đủ của file trên máy này:</Note>
      <Input ref={input} aria-label="File schema" defaultValue={drafts.get('schema') ?? ''} placeholder="D:\Schema\BaoCao.xsd" spellCheck={false} className="font-mono"
        onInput={(e) => { drafts.set('schema', e.currentTarget.value) }} onKeyDown={(e) => { if (e.key === 'Enter') void apply() }} />
      <Btn size="xs" label="Đổi schema cho mọi bảng" onClick={apply} disabled={state.readOnly}>Đổi schema</Btn>
    </>
  )
}

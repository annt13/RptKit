// The "Running total" part of the data tab.
import { useState } from 'react'
import { Plus } from 'lucide-react'
import * as core from '@/core'
import { state, slowEdit } from '@/core'
import type { Condition, Op, Running } from '@/lib/report'
import { shortName } from '@/lib/constants'
import { Btn, Card, CodeArea, Line, Note, Row, Select, Title, itemClass } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

const HOW: [number, string][] = [[0, 'Tổng (Sum)'], [6, 'Đếm (Count)'], [9, 'Đếm không trùng'], [1, 'Trung bình'], [4, 'Lớn nhất'], [5, 'Nhỏ nhất']]
const EVALUATE: [number, string][] = [[0, 'Mọi dòng'], [1, 'Khi field đổi'], [2, 'Khi đổi nhóm'], [3, 'Theo công thức']]
const RESET: [number, string][] = [[0, 'Không bao giờ'], [1, 'Khi field đổi'], [2, 'Khi đổi nhóm'], [3, 'Theo công thức']]

type Form = { isNew: boolean; name: string; ds: string; how: number; eval: Condition; reset: Condition }
let form: Form | null = null
core.onForget(() => { form = null })

const copy = (r: Running): Form => ({ isNew: false, name: r.name, ds: r.ds, how: r.how, eval: { ...r.eval }, reset: { ...r.reset } })
const lf = (s: string) => s.replace(/\r\n?/g, '\n')
/** What the host gets: only the parts the condition's kind uses. */
const condition = (c: Condition): Condition =>
  c.t === 1 ? { t: 1, ds: c.ds ?? '' } : c.t === 2 ? { t: 2, group: c.group ?? 0 } : c.t === 3 ? { t: 3, formula: lf(c.formula ?? '').replace(/\n/g, '\r\n') } : { t: 0 }

/** Operations Crystal can do on a field of this type. A formula's type is not known here; the host checks it. */
function operations(ds: string, now: number) {
  const type = state.model.fields.find((f) => f.ds === ds)?.type
  const number = !type || /^(Int|Number|Currency|Decimal)/.test(type)
  const ordered = number || /^(String|Date|Time)/.test(type!)
  return HOW.filter(([v]) => v === now || ((v === 0 || v === 1) ? number : (v === 4 || v === 5) ? ordered : true))
}
/** A field typed in full or without its braces. */
const typed = (text: string) => {
  const q = text.trim().toLowerCase()
  return core.fieldNames().find((n) => n.toLowerCase() === q || n.slice(1, -1).toLowerCase() === q) ?? text.trim()
}

export function RunningTotals() {
  const list = state.model.data.running
  if (form && !form.isNew && !list.some((r) => r.name === form!.name)) form = null
  return (
    <>
      {list.length > 0 && (
        <div className="flex flex-col gap-1">
          {list.map((r) => (
            <div key={r.name} className={cn(itemClass(!!form && !form.isNew && form.name === r.name), 'font-mono')} title={`{#${r.name}}`}
              draggable={!state.readOnly} onDragStart={(e) => e.dataTransfer.setData('text/plain', `{#${r.name}}`)}
              onClick={() => { form = form?.name === r.name && !form.isNew ? null : copy(r); core.emit() }}>
              <span className="name min-w-0 flex-1 truncate">#{r.name}</span>
              <span className="min-w-0 shrink truncate font-sans font-normal text-muted-foreground">{HOW.find(([v]) => v === r.how)?.[1] ?? 'Phép khác'} {shortName(r.ds)}</span>
            </div>
          ))}
        </div>
      )}
      <Button variant="ghost" className="justify-start px-2 text-muted-foreground" aria-label="Tạo running total mới" disabled={state.readOnly} onClick={() => {
        const chosen = core.chosenField()
        form = { isNew: true, name: '', ds: chosen.startsWith('{#') ? '' : chosen, how: 0, eval: { t: 0 }, reset: { t: 0 } }
        core.emit()
      }}><Plus />Tạo running total</Button>
      {form && <RunningForm key={form.isNew ? '\u0000new' : form.name} f={form} />}
    </>
  )
}

function RunningForm({ f }: { f: Form }) {
  const { readOnly } = state
  const [, force] = useState(0)
  const redraw = () => force((n) => n + 1)
  const was = f.isNew ? null : state.model.data.running.find((r) => r.name === f.name)!
  const save = () => {
    const name = f.name.trim()
    if (!name) return core.fail('Hãy đặt tên cho running total.')
    if (!f.ds.trim()) return core.fail('Hãy chọn field.')
    const op: Record<string, unknown> & { op: string } = { op: was ? 'runningEdit' : 'runningAdd', name }
    // Only what changed: the rest of an old running total stays exactly as it was.
    const ds = typed(f.ds)
    if (!was || ds !== was.ds) op.ds = ds
    if (!was || f.how !== was.how) op.how = f.how
    for (const key of ['eval', 'reset'] as const) {
      const next = condition(f[key])
      if (next.t === 1) next.ds = typed(next.ds!)
      if (!was || JSON.stringify(next) !== JSON.stringify(condition(was[key]))) op[key] = next
    }
    if (Object.keys(op).length === 2) return core.say('Đã lưu, không có gì thay đổi')
    void slowEdit(op, (patch) => {
      const now = patch.model?.data.running.find((r) => r.name === name)
      form = now ? copy(now) : null
      core.emit()
      core.say(was ? `Đã sửa #${name}` : `Đã tạo #${name}. Bấm "Đặt lên trang" hoặc kéo vào trang`)
    })
  }
  return (
    <Card>
      <Title>{f.isNew ? 'Running total mới' : `#${f.name}`}</Title>
      {f.isNew && (
        <>
          <Row label="Tên"><Input defaultValue={f.name} placeholder="stt" onInput={(e) => { f.name = e.currentTarget.value }} /></Row>
          <Note>Chữ không dấu, số và dấu _. Sau khi tạo không đổi tên được.</Note>
        </>
      )}
      <Row label="Field"><Input list="ds" aria-label="Field được tính" defaultValue={f.ds} placeholder="Gõ để tìm field…" onInput={(e) => { f.ds = typed(e.currentTarget.value); redraw() }} /></Row>
      <Row label="Phép tính"><Select aria-label="Phép tính" options={operations(f.ds, f.how)} value={f.how} set={(v) => { f.how = v; redraw() }} /></Row>
      <When label="Tính" options={EVALUATE} value={f.eval} change={redraw} />
      <When label="Đặt lại" options={RESET} value={f.reset} change={redraw} />
      <Line>
        <Btn size="xs" variant="default" label={f.isNew ? 'Tạo running total' : 'Lưu running total'} onClick={save} disabled={readOnly}>{f.isNew ? 'Tạo' : 'Lưu'}</Btn>
        {f.isNew
          ? <Btn size="xs" variant="ghost" label="Hủy running total mới" onClick={() => { form = null; core.emit() }}>Hủy</Btn>
          : <Btn size="xs" label="Đặt lên trang" onClick={() => place(f.name)} disabled={readOnly} />}
        {!f.isNew && <Btn size="xs" label="Đặt dạng field" onClick={() => placeField(f.name)} disabled={readOnly} />}
        {was && <Btn size="xs" variant="destructive" label="Xóa running total" disabled={readOnly}
          onClick={() => remove(f.name)}>Xóa</Btn>}
      </Line>
      {was && <Note>Đặt lên trang: ô chữ {`{#${f.name}}`}, không định dạng số được và không chuyển section được. Đặt dạng field: field của công thức trả về running total, định dạng số/ngày được.</Note>}
    </Card>
  )
}

/** Formulas that only hand on this running total. */
const wrappers = (name: string) => state.model.formulas.filter((f) => f.text.trim().toLowerCase() === `{#${name}}`.toLowerCase())

/** Into the chosen section; with nothing chosen, beside the records it counts. */
function place(name: string, ds = `{#${name}}`, before?: Op[]) {
  if (!state.section && !core.chosen().length) state.section = state.model.sections.find((s) => s.kind === 4 && !s.sup && s.h >= 255)?.name ?? null
  core.addHere(ds, before)
}

/** Crystal gives a running total no field object of its own, so a formula that returns it is placed instead. */
function placeField(name: string) {
  const made = wrappers(name)[0]
  if (made) return place(name, `{@${made.name}}`)
  const base = `rt_${name.replace(/[^A-Za-z0-9_]/g, '_')}`
  const taken = new Set(state.model.formulas.map((f) => f.name.toLowerCase()))
  let formula = base
  for (let i = 2; taken.has(formula.toLowerCase()); i++) formula = `${base}_${i}`
  place(name, `{@${formula}}`, [{ op: 'formulaAdd', name: formula, text: `{#${name}}` }])
}

/** The formulas made above go with it; Crystal refuses while a field still shows one. */
function remove(name: string) {
  const ops: Op[] = [...wrappers(name).map((f) => ({ op: 'formulaDelete', name: f.name })), { op: 'runningDelete', name }]
  void slowEdit(ops, () => core.say(`Đã xóa #${name} · Ctrl+Z để lấy lại`))
}

/** When to add up, or when to start again. */
function When({ label, options, value, change }: { label: string; options: [number, string][]; value: Condition; change: () => void }) {
  const { groups } = state.model.data
  return (
    <>
      <Row label={label}><Select aria-label={label} options={options} value={value.t} set={(t) => { value.t = t; change() }} /></Row>
      {value.t === 1 && <Row label="Field"><Input list="ds" aria-label={`${label}: field`} defaultValue={value.ds ?? ''} placeholder="Gõ để tìm field…" onInput={(e) => { value.ds = e.currentTarget.value }} /></Row>}
      {value.t === 2 && (groups.length
        ? <Row label="Nhóm"><Select aria-label={`${label}: nhóm`} options={groups.map((g, i): [number, string] => [i, `${i + 1}: ${shortName(g.ds)}`])} value={value.group ?? (value.group = 0)} set={(v) => { value.group = v; change() }} /></Row>
        : <Note>Report chưa có nhóm nào.</Note>)}
      {value.t === 3 && <CodeArea defaultValue={lf(value.formula ?? '')} aria-label={`${label}: công thức`} className="small min-h-14" placeholder="Ví dụ: {Table.SoTien} > 0" onInput={(v) => { value.formula = v }} />}
    </>
  )
}

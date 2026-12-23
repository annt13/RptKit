// The "Running total" part of the data tab.
import { useState } from 'react'
import { Plus } from 'lucide-react'
import * as core from '@/core'
import { t } from '@/i18n'
import { state, slowEdit } from '@/core'
import type { Condition, Op, Running } from '@/lib/report'
import { shortName } from '@/lib/constants'
import { Btn, Card, CodeArea, Line, Note, Row, Select, Title, itemClass } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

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
  return t().common.how.filter(([v]) => v === now || ((v === 0 || v === 1) ? number : (v === 4 || v === 5) ? ordered : true))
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
              <span className="min-w-0 shrink truncate font-sans font-normal text-muted-foreground">{t().common.how.find(([v]) => v === r.how)?.[1] ?? t().running.otherHow} {shortName(r.ds)}</span>
            </div>
          ))}
        </div>
      )}
      <Button variant="ghost" className="justify-start px-2 text-muted-foreground" aria-label={t().running.newLabel} disabled={state.readOnly} onClick={() => {
        const chosen = core.chosenField()
        form = { isNew: true, name: '', ds: chosen.startsWith('{#') ? '' : chosen, how: 0, eval: { t: 0 }, reset: { t: 0 } }
        core.emit()
      }}><Plus />{t().running.createNew}</Button>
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
    if (!name) return core.fail(t().running.needName)
    if (!f.ds.trim()) return core.fail(t().data.chooseField)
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
    if (Object.keys(op).length === 2) return core.say(() => t().common.nothingChanged, true)
    void slowEdit(op, (patch) => {
      const now = patch.model?.data.running.find((r) => r.name === name)
      form = now ? copy(now) : null
      core.emit()
      core.say(() => (was ? t().running.edited(name) : t().running.created(name)), true)
    })
  }
  return (
    <Card>
      <Title>{f.isNew ? t().running.title : `#${f.name}`}</Title>
      {f.isNew && (
        <>
          <Row label={t().common.name}><Input defaultValue={f.name} placeholder={t().running.nameExample} onInput={(e) => { f.name = e.currentTarget.value }} /></Row>
          <Note>{t().common.badName}</Note>
        </>
      )}
      <Row label="Field"><Input list="ds" aria-label={t().running.field} defaultValue={f.ds} placeholder={t().common.searchFields} onInput={(e) => { f.ds = typed(e.currentTarget.value); redraw() }} /></Row>
      <Row label={t().data.operation}><Select aria-label={t().data.operation} options={operations(f.ds, f.how)} value={f.how} set={(v) => { f.how = v; redraw() }} /></Row>
      <When label={t().running.evaluateLabel} options={t().running.evaluate} value={f.eval} change={redraw} />
      <When label={t().running.resetLabel} options={t().running.reset} value={f.reset} change={redraw} />
      <Line>
        <Btn size="xs" variant="default" label={f.isNew ? t().running.createNew : t().running.saveLabel} onClick={save} disabled={readOnly}>{f.isNew ? t().common.create : t().common.save}</Btn>
        {f.isNew
          ? <Btn size="xs" variant="ghost" label={t().running.cancel} onClick={() => { form = null; core.emit() }}>{t().common.cancel}</Btn>
          : <Btn size="xs" label={t().running.place} onClick={() => place(f.name)} disabled={readOnly} />}
        {!f.isNew && <Btn size="xs" label={t().running.placeAsField} onClick={() => placeField(f.name)} disabled={readOnly} />}
        {was && <Btn size="xs" variant="destructive" label={t().running.delete} disabled={readOnly}
          onClick={() => remove(f.name)}>{t().common.remove}</Btn>}
      </Line>
      {was && <Note>{t().running.placeHint(`{#${f.name}}`)}</Note>}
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
  void slowEdit(ops, () => core.say(() => t().running.deleted(name), true))
}

/** When to add up, or when to start again. */
function When({ label, options, value, change }: { label: string; options: [number, string][]; value: Condition; change: () => void }) {
  const { groups } = state.model.data
  return (
    <>
      <Row label={label}><Select aria-label={label} options={options} value={value.t} set={(t) => { value.t = t; change() }} /></Row>
      {value.t === 1 && <Row label="Field"><Input list="ds" aria-label={t().running.fieldOf(label)} defaultValue={value.ds ?? ''} placeholder={t().common.searchFields} onInput={(e) => { value.ds = e.currentTarget.value }} /></Row>}
      {value.t === 2 && (groups.length
        ? <Row label={t().running.group}><Select aria-label={t().running.groupOf(label)} options={groups.map((g, i): [number, string] => [i, `${i + 1}: ${shortName(g.ds)}`])} value={value.group ?? (value.group = 0)} set={(v) => { value.group = v; change() }} /></Row>
        : <Note>{t().running.noGroups}</Note>)}
      {value.t === 3 && <CodeArea defaultValue={lf(value.formula ?? '')} aria-label={t().running.formulaOf(label)} className="small min-h-14" placeholder={t().running.formulaExample} onInput={(v) => { value.formula = v }} />}
    </>
  )
}

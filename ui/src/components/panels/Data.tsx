// The "Data" tab: filters, sorting, groups, totals, parameters, data source and subreports.
import type * as React from 'react'
import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Database, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react'
import * as core from '@/core'
import { t } from '@/i18n'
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

type Form = Param & { isNew: boolean; text: string }
let form: Form | null = null
core.onForget(() => { form = null })

const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n')
const lf = (s: string) => s.replace(/\r\n?/g, '\n')
const short = (ds: string) => ds.replace(/^\{|\}$/g, '')
const many = (n: number, noun: keyof ReturnType<typeof t>['data']['count']) => (n ? t().data.count[noun](n) : t().common.none)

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
    <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={label} title={t().data.more} disabled={state.readOnly}><Ellipsis /></Button></DropdownMenuTrigger>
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
      <Group id="filter" title={t().data.filter} sum={drafts.has('filter') || drafts.has('groupFilter') ? <span className="text-warning">{t().common.unapplied}</span> : many([data.filter, data.groupFilter].filter((x) => x.trim()).length, 'condition')}>
        <FilterBox isGroup={false} />
        {data.groupFilter.trim() || drafts.has('groupFilter') ? <FilterBox isGroup /> : <Adder id="groupFilter" text={t().data.addGroupFilter}><FilterBox isGroup /></Adder>}
      </Group>
      <Group id="sort" title={t().data.sort} sum={many(data.sorts.length, 'field')}><Sorts /></Group>
      <Group id="group" title={t().data.groups} sum={data.groups.map((g) => shortName(g.ds)).join(', ') || t().common.none}><Groups /></Group>
      <Group id="totals" title={t().data.totals} sum={many(totals().length, 'field')}><Totals /></Group>
      <Group id="running" title={t().data.runningTotal} sum={many(data.running.length, 'running')}><RunningTotals /></Group>
      <Group id="params" title={t().data.parameter} sum={many(data.params.length, 'parameter')}><Params /></Group>
      <Group id="source" title={t().data.dataSource} sum={data.tables[0]?.at.split(/[\\/]/).at(-1) || many(data.tables.length, 'table')}><Source /></Group>
      {scope === null && (
        <Group id="subreport" title={t().data.subreport} sum={many(data.subs.length, 'subreport')}>
          {data.subs.length ? (
            <>
              <Note>{t().data.subHint}</Note>
              {data.subs.map((s) => <Btn key={s} size="xs" className="justify-start" label={t().data.openSub(s)} onClick={() => core.enter(s)}>{s}</Btn>)}
            </>
          ) : <Note>{t().data.noSubs}</Note>}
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
    if (!q) { input.focus(); core.fail(t().data.chooseField); return null }
    const all = [...new Set(core.fieldNames())]
    const exact = all.find((n) => n.toLowerCase() === q || short(n).toLowerCase() === q)
    const hits = exact ? [exact] : all.filter((n) => n.toLowerCase().includes(q))
    if (hits.length === 1) return hits[0]!
    input.focus()
    core.fail(hits.length ? t().data.manyMatch(hits.length, input.value) : t().data.noField(state.model.scope !== null, input.value))
    return null
  }
  return { ref, read }
}
const PickerInput = ({ inputRef, onEnter, defaultValue = '', placeholder = t().common.searchFields }: {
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
      <Note>{isGroup ? t().data.groupFilterHint : t().data.filterHint}</Note>
      <CodeArea key={now} areaRef={area} defaultValue={drafts.get(key) ?? now} aria-label={isGroup ? t().data.groupFilterLabel : t().data.filterLabel} className="small min-h-14"
        placeholder={t().common.exampleFormula(isGroup ? t().common.sampleGroupSelect : t().common.sampleSelect)}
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
      {groups.length > 0 && <Note>{t().data.sortedAfterGroups}</Note>}
      {sorts.length > 0 && (
        <div className="flex flex-col gap-1">
          {sorts.map((s, i) => (
            <Item key={s.ds} name={short(s.ds)} title={s.ds}>
              <Mini variant="ghost" className="text-muted-foreground" label={t().data.sortDirection(short(s.ds))} onClick={() => set(sorts.map((x, j) => (j === i ? { ...x, dir: x.dir === 1 ? 0 : 1 } : x)))} disabled={readOnly}>{s.dir === 1 ? t().data.descending : t().data.ascending}</Mini>
              <More label={t().data.actionsFor(short(s.ds))} actions={[
                { text: t().data.moveUp, icon: <ArrowUp />, run: () => set(swap(sorts, i, i - 1)), disabled: i === 0 },
                { text: t().data.moveDown, icon: <ArrowDown />, run: () => set(swap(sorts, i, i + 1)), disabled: i === sorts.length - 1 },
                { text: t().data.unsort, icon: <Trash2 />, run: () => set(sorts.filter((_, j) => j !== i)), danger: true }]} />
            </Item>
          ))}
        </div>
      )}
      <Adder id="sort" text={t().data.addSortField}>
        <div className="flex items-center gap-1">
          <PickerInput inputRef={ref} onEnter={add} />
          <Btn label={t().data.addSort} className="px-2" onClick={add} disabled={readOnly}>{t().common.add}</Btn>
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
      <Item name={text} title={`${g.ds}\n${t().data.goToGroup}`} onClick={() => core.showSection(g.secs[0]!)}>
        <Mini variant="ghost" className="text-muted-foreground" label={t().data.groupDirection(short(g.ds))} disabled={readOnly} onClick={() => slowEdit({ op: 'groupEdit', index, dir: g.dir === 0 ? 1 : 0 })}>{[t().data.ascending, t().data.descending][g.dir] ?? t().data.original}</Mini>
        <More label={t().data.groupActions(index + 1)} actions={[
          { text: editing ? t().data.closeGroup : t().data.editGroup, icon: <Pencil />, run: () => setEditing(!editing) },
          { text: t().data.groupOut, icon: <ArrowUp />, run: () => slowEdit({ op: 'groupMove', index, to: index - 1 }), disabled: index === 0 },
          { text: t().data.groupIn, icon: <ArrowDown />, run: () => slowEdit({ op: 'groupMove', index, to: index + 1 }), disabled: index === groups.length - 1 },
          { text: t().data.deleteGroup, icon: <Trash2 />, danger: true, run: () => slowEdit({ op: 'groupDelete', index }, () => core.say(() => t().data.groupDeleted(short(g.ds)), true)) }]} />
      </Item>
      {editing && (
        <div className="flex flex-col gap-1.5 px-2">
          <div className="flex gap-1">
            <Select aria-label={t().data.groupOrder} options={t().data.orders} value={g.dir} set={(dir) => slowEdit({ op: 'groupEdit', index, dir })} />
            {g.date !== undefined && <Select aria-label={t().data.dateBy} options={t().data.dates} value={g.date} set={(date) => slowEdit({ op: 'groupEdit', index, date })} />}
          </div>
          {g.custom ? <Note>{t().data.customGroup}</Note> : (
            <div className="flex items-center gap-1">
              <PickerInput inputRef={next.ref} onEnter={change} placeholder={t().data.changeToField} />
              <Btn label={t().data.changeGroupField} className="px-2" onClick={change} disabled={readOnly}>{t().common.change}</Btn>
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
      <Adder id="group" text={t().data.addGroup}>
        <Note>{t().data.newGroupHint}</Note>
        <div className="flex items-center gap-1">
          <PickerInput inputRef={adding.ref} onEnter={add} />
          <Btn label={t().data.addGroup} className="px-2" onClick={add} disabled={state.readOnly}>{t().common.add}</Btn>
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
      const hidden = p.model!.sections.find((s) => s.name === made.sec)?.sup
      core.say(() => (hidden ? t().data.totalHidden : t().data.totalAdded), true)
    })
  }
  return (
    <>
      {totals().length > 0 && (
        <div className="flex flex-col gap-1">
          {totals().map((o) => (
            <Item key={o.name} name={shortName(o.ds!)} title={`${o.ds}\n${t().data.goToField}`} onClick={() => { core.choose([o.name]); core.showObject(o.name) }}>
              <span className="shrink-0 pr-2 text-muted-foreground">{sectionName(o)}</span>
            </Item>
          ))}
        </div>
      )}
      <Adder id="total" text={t().data.addTotal}>
        <Note>{t().data.totalHint}</Note>
        <Row label="Field"><PickerInput inputRef={ref} onEnter={add} defaultValue={core.chosenField()} /></Row>
        <Row label={t().data.operation}><NativeSelect ref={how}>{t().common.how.map(([v, text]) => <option key={v} value={String(v)}>{text}</option>)}</NativeSelect></Row>
        <Row label={t().data.placeAt}>
          <NativeSelect ref={where}>
            <option value="-1">{t().data.reportFooter}</option>
            {groups.map((g, i) => <option key={i} value={String(i)}>{t().data.groupFooter(i + 1, short(g.ds))}</option>)}
          </NativeSelect>
        </Row>
        <Btn label={t().data.addTotal} onClick={add} disabled={state.readOnly} />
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
              <span className="name min-w-0 flex-1 truncate">?{p.name}</span><span className="shrink-0 font-sans font-normal text-muted-foreground">{t().data.types.find(([v]) => v === p.vt)?.[1]}</span>
            </div>
          ))}
        </div>
      ) : <Note>{scope === null ? t().data.noParams : t().data.noSubParams}</Note>}
      {scope === null && (
        <Button variant="ghost" className="justify-start px-2 text-muted-foreground" aria-label={t().data.newParamLabel} disabled={state.readOnly} onClick={() => {
          form = { isNew: true, text: '', name: '', vt: 11, prompt: '', multi: false, range: 1, custom: true, optional: false, values: [], ranges: false, fixed: null }
          core.emit()
        }}><Plus />{t().data.createParam}</Button>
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
    if (p.isNew && !p.name.trim()) return core.fail(t().data.nameParam)
    const name = p.name.trim()
    const op: Record<string, unknown> & { op: string } = { op: p.isNew ? 'paramAdd' : 'paramEdit', name }
    // Only what changed: the rest of an old parameter stays exactly as it was.
    for (const key of ['vt', 'prompt', 'multi', 'range', 'custom', 'optional'] as const) if (!was || p[key] !== was[key]) op[key] = p[key]
    if (!was || p.vt !== was.vt || p.text !== valueText(was)) op.values = p.text.split('\n').filter((l) => l.trim()).map((l) => { const at = l.indexOf(' | '); return at < 0 ? { v: l, d: '' } : { v: l.slice(0, at), d: l.slice(at + 3).trim() } })
    if (Object.keys(op).length === 2) return core.say(() => t().common.nothingChanged, true)
    void slowEdit(op, (patch) => {
      const now = patch.model?.data.params.find((x) => x.name === name)
      form = now ? { ...now, isNew: false, text: valueText(now) } : null
      core.emit()
    })
  }
  return (
    <Card>
      <Title>{p.isNew ? t().data.newParam : `?${p.name}`}</Title>
      {p.isNew && (
        <>
          <Row label={t().common.name}><Input defaultValue={p.name} placeholder={t().data.paramName} onInput={(e) => { p.name = e.currentTarget.value }} /></Row>
          <Note>{t().common.badName}</Note>
        </>
      )}
      <Row label={t().data.prompt}><Input defaultValue={p.prompt} placeholder={t().data.promptExample} onInput={(e) => { p.prompt = e.currentTarget.value }} /></Row>
      <Row label={t().common.kind}><Select options={t().data.types} value={p.vt} set={(v) => { p.vt = v; if (was && v !== was.vt) p.text = ''; force((n) => n + 1) }} /></Row>
      <Row label={t().data.accepts}><Select options={t().data.ranges} value={p.range} set={(v) => { p.range = v; force((n) => n + 1) }} /></Row>
      <Check text={t().data.multi} value={p.multi} set={(v) => { p.multi = v; force((n) => n + 1) }} />
      <Check text={t().data.custom} value={p.custom} set={(v) => { p.custom = v; force((n) => n + 1) }} />
      <Check text={t().data.optional} value={p.optional} set={(v) => { p.optional = v; force((n) => n + 1) }} />
      {p.ranges ? <Note>{t().data.hasRanges}</Note> : (
        <>
          <Note>{t().data.valuesHint}</Note>
          <Textarea key={`${p.vt}:${p.text === '' ? 'empty' : 'kept'}`} defaultValue={p.text} spellCheck={false} aria-label={t().data.values} className="font-mono"
            placeholder={p.vt === 9 ? t().data.dateValues : p.vt === 8 ? t().data.boolValues : t().data.textValues}
            onInput={(e) => { p.text = e.currentTarget.value }} />
        </>
      )}
      <Line>
        <Btn size="xs" variant="default" label={p.isNew ? t().data.createParam : t().data.saveParam} onClick={save} disabled={readOnly}>{p.isNew ? t().common.create : t().common.save}</Btn>
        {p.isNew
          ? <Btn size="xs" variant="ghost" label={t().data.cancelParam} onClick={() => { form = null; core.emit() }}>{t().common.cancel}</Btn>
          : <Btn size="xs" variant="destructive" label={t().data.deleteParam} onClick={() => slowEdit({ op: 'paramDelete', name: p.name })} disabled={readOnly}>{t().common.remove}</Btn>}
      </Line>
    </Card>
  )
}

function Source() {
  const { tables, subs } = state.model.data
  const input = useRef<HTMLInputElement>(null)
  if (!tables.length) return <Note>{t().data.noTables}</Note>
  const groups = new Map<string, Table[]>()
  for (const x of tables) groups.set(x.conn.key, [...(groups.get(x.conn.key) ?? []), x])
  const sql = tables.some((x) => !x.xml)
  const apply = () => slowEdit({ op: 'schema', path: input.current!.value, subs: sql }, () => { drafts.delete('schema'); if (input.current) input.current.value = ''; core.say(() => (sql ? t().data.backToXml : t().data.schemaChanged), true) })
  return (
    <>
      {[...groups].map(([key, list]) => <ConnectionCard key={key} tables={list} subs={state.model.scope === null && subs.length > 0} />)}
      <Note>{sql ? t().data.toXmlHint : t().data.schemaHint}</Note>
      <Input ref={input} aria-label={t().data.schemaFile} defaultValue={drafts.get('schema') ?? ''} placeholder={t().data.schemaExample} spellCheck={false} className="font-mono"
        onInput={(e) => { drafts.set('schema', e.currentTarget.value) }} onKeyDown={(e) => { if (e.key === 'Enter') void apply() }} />
      <SchemaPicker disabled={state.readOnly} typed={() => input.current?.value ?? ''} current={tables.find((x) => x.xml)?.at}
        onPick={(path) => { drafts.set('schema', path); if (input.current) { input.current.value = path; input.current.focus() } }} />
      <Btn label={t().data.changeSchemaLabel} onClick={apply} disabled={state.readOnly}>{t().data.changeSchema}</Btn>
    </>
  )
}

/** The tables that share one connection, and how to move them to another. */
function ConnectionCard({ tables, subs }: { tables: Table[]; subs: boolean }) {
  const c = tables[0]!.conn
  const [open, setOpen] = useState(false)
  const server = c.type === 'oledb' || c.type === 'dsn' || c.type === 'string' ? c.server : tables[0]!.at
  const facts: [string, string][] = c.type === 'xml' ? [] : [
    [c.type === 'dsn' ? 'DSN' : c.type === 'string' ? t().data.connectionString : 'Server', server], ['Provider', c.provider], ['Database', c.database], ['User', c.windows ? t().data.windowsAccount : c.user]]
  return (
    <Card>
      {tables.map((x) => (
        <div key={x.alias} className="flex items-center gap-1.5">
          <Database className="size-3.5 shrink-0 text-muted-foreground" /><Title>{x.alias === x.name ? x.alias : `${x.alias} (${x.name})`}</Title>
          <span className="ml-auto shrink-0 text-muted-foreground">{t().data.count.field(x.fields)}</span>
        </div>
      ))}
      <Note>{t().data.connections[c.type]} · {tables[0]!.kind}</Note>
      {c.type === 'xml'
        ? <div className="muted path break-all text-muted-foreground">{tables[0]!.at || t().data.noLocation}</div>
        : facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="muted break-all text-muted-foreground">{k}: <span className="text-foreground">{v}</span></div>)}
      {open
        ? <ConnectForm tables={tables} subs={subs} done={() => setOpen(false)} />
        : <Button variant="outline" size="xs" disabled={state.readOnly} onClick={() => setOpen(true)}>{c.type === 'xml' ? t().data.toSql : t().data.changeConnection}</Button>}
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
    void slowEdit(op, () => { done(); core.say(() => t().data.connected, true) })
  }
  const box = (name: string, label: string, initial: string, extra: React.ComponentProps<typeof Input> = {}) => (
    <Row label={label}><Input key={`${type}-${name}`} data-f={name} aria-label={label} defaultValue={initial} spellCheck={false} autoComplete="off" onKeyDown={(e) => { if (e.key === 'Enter') apply() }} {...extra} /></Row>
  )
  return (
    <div ref={form} className="flex flex-col gap-1.5 border-t pt-1.5">
      <Row label={t().data.source}>
        <NativeSelect aria-label={t().data.connectionKind} value={type} onChange={(e) => setType(e.target.value as typeof type)}>
          <option value="dsn">{t().data.dsnName}</option>
          <option value="string">{t().data.odbcString}</option>
          <option value="oledb">{t().data.oledbServer}</option>
        </NativeSelect>
      </Row>
      {type === 'oledb' && box('provider', 'Provider', same ? was.provider : 'SQLOLEDB')}
      {box('server', type === 'dsn' ? 'DSN' : type === 'string' ? t().data.connectionString : 'Server', same ? was.server : '', { placeholder: type === 'string' ? 'Driver={…};Server=…' : '' })}
      {box('database', 'Database', same ? was.database : '')}
      {type !== 'dsn' && <Check text={t().data.windowsLogin} value={windows} set={setWindows} />}
      {(!windows || type === 'dsn') && (
        <>
          {box('user', 'User', was.user)}
          {box('password', t().data.password, '', { type: 'password' })}
        </>
      )}
      {type === 'string' && <Note>{t().data.noPassword}</Note>}
      {tables.length > 1 && (
        <Row label={t().data.table}>
          <NativeSelect aria-label={t().data.tableToChange} value={alias} onChange={(e) => setAlias(e.target.value)}>
            <option value="">{t().data.allTables(tables.length)}</option>
            {tables.map((x) => <option key={x.alias} value={x.alias}>{x.alias}</option>)}
          </NativeSelect>
        </Row>
      )}
      {subs && !alias && <Check text={t().data.subTables} value={all} set={setAll} />}
      <Note>{t().data.passwordKept}</Note>
      <Note className="text-warning">{t().data.untested}</Note>
      <Line>
        <Btn size="xs" variant="default" label={t().data.tryConnect} onClick={apply} disabled={state.readOnly} />
        <Btn size="xs" variant="ghost" label={t().data.cancelConnect} onClick={done}>{t().common.cancel}</Btn>
      </Line>
    </div>
  )
}

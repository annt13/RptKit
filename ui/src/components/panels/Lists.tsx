// The Objects, Fields, Formulas and Backups tabs.
import { memo, useEffect, useRef, useState } from 'react'
import { Box, Calendar, FileClock, Hash, ImageIcon, Minus, Plus, RotateCcw, SquareFunction, Type } from 'lucide-react'
import * as core from '@/core'
import { lang, t, type Lang } from '@/i18n'
import { state, objects, selected, edit, report } from '@/core'
import type { Backup, Field, Formula, Obj } from '@/lib/report'
import { shortName } from '@/lib/constants'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Btn, CodeArea, Line, Note, Unsaved, Row, SearchList, Title, ctrlEnter, itemClass } from '@/components/common'
import { Input } from '@/components/ui/input'

const typeIcon = (type: string) => type === 'Formula' ? <SquareFunction /> : /num|curr|int/i.test(type) ? <Hash /> : /date|time/i.test(type) ? <Calendar /> : <Type />
const kindIcon = (o: Obj) => o.kind === 2 ? <Type /> : o.kind === 1 ? (o.ds?.startsWith('{@') ? <SquareFunction /> : <Hash />) : o.kind === 3 ? <Minus /> : o.kind === 6 || o.kind === 9 ? <ImageIcon /> : <Box />

let objectQuery = ''
export function ObjectsPanel() {
  const label = (o: Obj) => (o.text !== undefined ? o.text.replace(/\s+/g, ' ').trim() : o.ds ? shortName(o.ds) : t().kinds[o.kind]!) || t().lists.empty
  const order = new Map(state.model.sections.map((s, i) => [s.name, i]))
  const names = new Map(state.model.sections.map((s) => [s.name, core.sectionLabel(s)]))
  const items = [...objects.values()].sort((a, b) => order.get(a.sec)! - order.get(b.sec)! || a.y - b.y || a.x - b.x)
  return (
    <SearchList items={items} noun="object" query={objectQuery} onQuery={(q) => { objectQuery = q }} heading={(o) => names.get(o.sec) ?? o.sec}
      text={(o) => `${label(o)} ${o.name} ${o.ds ?? ''} ${t().kinds[o.kind]}`}
      render={(o) => (
        <div key={o.name} className={itemClass(selected.has(o.name))} title={`${label(o)}\n${t().kinds[o.kind]} · ${o.name}`}
          onClick={(e) => core.toggleChosen(o.name, e.ctrlKey || e.shiftKey)} onDoubleClick={() => core.setTab('props')}>
          {kindIcon(o)}<span className="min-w-0 flex-1 truncate">{label(o)}</span><span className="muted max-w-1/2 shrink-0 truncate font-normal text-muted-foreground"> {o.sup ? `${t().lists.hidden} · ` : ''}{o.name}</span>
        </div>
      )} />
  )
}

// This list stays open beside the page, so it must not be compared again on every click there.
// `lang` is there so that a change of language draws the list again.
const FieldList = memo(function FieldList({ fields, formulas, readOnly }: { fields: Field[]; formulas: Formula[]; readOnly: boolean; lang: Lang }) {
  const items = [...fields, ...formulas.map((f) => ({ ds: `{@${f.name}}`, type: 'Formula' }))]
  return (
    <SearchList items={items} noun="field" hint={t().lists.dragHint} text={(f) => f.ds} render={(f) => (
      <div key={f.ds} className={itemClass(false)} title={`${f.ds} · ${f.type}\n${t().lists.dragTitle}`} draggable={!readOnly}
        onDragStart={(e) => e.dataTransfer.setData('text/plain', f.ds)} onDoubleClick={() => core.addHere(f.ds)}>
        {typeIcon(f.type)}<span className="min-w-0 flex-1 truncate">{shortName(f.ds)}</span>
      </div>
    )} />
  )
})
export const FieldsPanel = () => <FieldList fields={state.model.fields} formulas={state.model.formulas} readOnly={state.readOnly} lang={lang()} />

const NEW = '\u0000new' // the formula being written, not yet in the report

/** The worker's complaint about a formula, or which of the editor's own messages to show. */
type Verdict = { error: string } | { done: 'valid' | 'applied' }
function useCheck(check: () => Promise<string | null>) {
  const [message, setMessage] = useState<Verdict | null>(null)
  const test = async () => {
    try {
      const error = await check()
      setMessage(error ? { error } : { done: 'valid' })
      return !error
    } catch (e) { core.fail(e); return false }
  }
  const box = message && <div className={cn('error' in message ? 'err text-destructive' : 'muted text-muted-foreground', 'whitespace-pre-wrap')}>{'error' in message ? message.error : t().lists[message.done]}</div>
  return { test, box, setMessage }
}

function NewFormula() {
  const name = useRef<HTMLInputElement>(null)
  const code = useRef<HTMLTextAreaElement>(null)
  const text = () => code.current!.value.replace(/\r?\n/g, '\r\n')
  const { test, box } = useCheck(() => report.check('', text()))
  const create = async () => {
    const n = name.current!.value.trim()
    if (!n) { name.current!.focus(); return core.fail(t().lists.nameFormula) }
    if (await test()) await edit([{ op: 'formulaAdd', name: n, text: text() }], () => core.openFormula(n))
  }
  return (
    <div className="flex flex-col gap-1.5 p-3">
      <Title>{t().lists.newFormula}</Title>
      <Row label={t().common.name}><Input ref={name} placeholder={t().lists.formulaName} /></Row>
      <Note>{t().common.badName}</Note>
      <CodeArea areaRef={code} defaultValue="" className="min-h-48" placeholder={t().lists.formulaExample} onKeyDown={ctrlEnter(create)} />
      <Line>
        <Btn size="xs" label={t().lists.checkLabel} onClick={test}>{t().lists.check}</Btn>
        <Btn size="xs" variant="default" label={t().lists.createFormulaKey} onClick={create} disabled={state.readOnly}>{t().common.create}</Btn>
        <Btn size="xs" variant="ghost" label={t().common.cancel} onClick={() => { state.formula = null; core.emit() }} />
      </Line>
      {box}
    </div>
  )
}

function FormulaEditor({ current }: { current: Formula }) {
  const code = useRef<HTMLTextAreaElement>(null)
  const { test, box, setMessage } = useCheck(() => report.check(current.name, code.current!.value))
  const was = current.text.replace(/\r\n?/g, '\n')
  const [dirty, setDirty] = useState(false)
  const undo = () => { code.current!.value = was; setDirty(false); setMessage(null) }
  const save = async () => {
    if (await test()) await edit([{ op: 'formula', name: current.name, text: code.current!.value.replace(/\n/g, '\r\n') }], () => { setDirty(false); setMessage({ done: 'applied' }) })
  }
  const remove = () => edit([{ op: 'formulaDelete', name: current.name }], () => { state.formula = null; core.say(() => t().lists.deleted(current.name), true) })
  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-t p-3">
      <Title>@{current.name}</Title>
      <CodeArea key={current.text} areaRef={code} defaultValue={was} className="min-h-48" onInput={(v) => setDirty(v !== was)} onKeyDown={ctrlEnter(save)} />
      {dirty && <Unsaved onUndo={undo} onApply={save} disabled={state.readOnly} />}
      <Line>
        <Btn size="xs" label={t().lists.checkLabel} onClick={test}>{t().lists.check}</Btn>
        <Btn size="xs" variant="destructive" label={current.used ? t().lists.formulaUsed : t().lists.deleteFormula} onClick={remove}
          disabled={state.readOnly || current.used > 0}>{t().common.remove}</Btn>
      </Line>
      {box}
    </div>
  )
}

export function FormulasPanel() {
  const { model, formula } = state
  if (formula === NEW) return <NewFormula />
  const current = model.formulas.find((f) => f.name === formula)
  return (
    <>
      <SearchList items={model.formulas} noun="formula" text={(f) => `${f.name} ${f.text}`}
        action={<Button variant="ghost" size="icon" aria-label={t().lists.createFormula} title={t().lists.createFormula} onClick={() => { state.formula = NEW; core.emit() }} disabled={state.readOnly}><Plus /></Button>}
        render={(f) => (
          <div key={f.name} className={itemClass(f.name === formula)} title={f.name} onClick={() => { state.formula = f.name === formula ? null : f.name; core.emit() }}>
            <SquareFunction /><span className="name min-w-0 flex-1 truncate">{f.name}</span>
            <span className="shrink-0 font-normal text-muted-foreground">{f.used ? t().lists.inUse : t().lists.unused}</span>
          </div>
        )} />
      {current && <FormulaEditor key={current.name} current={current} />}
    </>
  )
}

export function BackupsPanel() {
  const [all, setAll] = useState<Backup[] | null>(null)
  useEffect(() => { void report.backups().then(setAll, core.fail) }, [])
  const when = (b: Backup) => b.file.replace(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d).*/, '$3/$2/$1 $4:$5')
  const entry = (text: string, read: () => Promise<ArrayBuffer>) => (
    <div key={text} className="row flex items-center gap-2 rounded-md px-1 py-0.5 hover:bg-accent/50">
      <FileClock className="size-3.5 text-muted-foreground" />
      <span className="flex-1">{text}</span>
      <Btn size="xs" label={t().lists.restoreThis(text)} onClick={() => core.restore(read)} disabled={state.readOnly}><RotateCcw />{t().common.restore}</Btn>
    </div>
  )
  return (
    <div className="flex flex-col gap-2 p-3">
      {entry(t().lists.openedAt, core.readOriginal)}
      <Title>{t().lists.backups}</Title>
      <div className="list flex flex-col gap-1">
        {all === null ? <Note>{t().lists.reading}</Note>
          : all.length ? all.map((b) => entry(when(b), async () => (await report.readBackup(b.file)).slice().buffer as ArrayBuffer))
          : <Note>{t().lists.noBackups}</Note>}
      </div>
      <Note className="break-words">{t().lists.backupsKept}</Note>
    </div>
  )
}

export function PreviewPanel() {
  const { model, preview } = state
  const { source, replaced, notes } = preview!
  const fake = source === 'fake'
  return (
    <div className="flex flex-col gap-2 p-3">
      {fake
        ? <Note>{t().lists.fakeNote}{model.data.filter || model.data.groupFilter ? ` ${t().lists.filterIgnored}` : ''}</Note>
        : (
          <>
            <p className="font-semibold text-warning">{t().lists.viewing(core.sourceText(source))}</p>
            <Note>{t().lists.realNote}</Note>
            {notes?.map((n) => <Note key={n}>{n}</Note>)}
          </>
        )}
      {replaced.length > 0 && (
        <>
          <Note>{fake ? t().lists.replacedFake : t().lists.replacedReal}</Note>
          {replaced.map((n) => <div key={n} className="font-mono">@{n}</div>)}
        </>
      )}
    </div>
  )
}

import {
  AlignCenter, AlignEndVertical, AlignHorizontalSpaceAround, AlignJustify, AlignLeft, AlignRight, AlignStartHorizontal, AlignStartVertical, AlignVerticalSpaceAround,
  Bold, CopyPlus, Italic, MousePointerClick, MoveHorizontal, MoveVertical, PanelBottom, PanelLeft, PanelRight, PanelTop, Trash2, Underline, X
} from 'lucide-react'
import type * as React from 'react'
import * as core from '@/core'
import { t } from '@/i18n'
import { state, objects, edit, setProps, setOps, sectionOf } from '@/core'
import type { Fmt, Obj } from '@/lib/report'
import { CM, hasFont, isDrawing } from '@/lib/constants'
import { Button } from '@/components/ui/button'
import {
  Block, Btn, Check, CodeArea, ColorField, Field, Flag, Group, Head, Line, Note, NumberField, NumberIn, Row, Segments, Select, SmallText, TextBox, Unsaved, ctrlEnter
} from '@/components/common'
import { PageSetup } from '@/components/panels/Page'
import { useRef, useState } from 'react'

/** A condition formula with ready-made examples; value null means the chosen objects differ. */
function Condition({ label, value, set, examples }: { label: string; value: string | null | undefined; set: (text: string) => unknown; examples: [string, string][] }) {
  const area = useRef<HTMLTextAreaElement>(null)
  const [dirty, setDirty] = useState(false)
  const was = value ?? ''
  const put = (text: string) => { area.current!.value = text; setDirty(text !== was) }
  // The box is made anew once the report has the text; a refused one stays, still unapplied.
  const apply = () => set(area.current!.value.trim())
  const { readOnly } = state
  return (
    <>
      <Note>{label}</Note>
      <CodeArea areaRef={area} defaultValue={was} className="small min-h-12" onInput={(v) => setDirty(v !== was)}
        placeholder={value === null ? t().props.differs : t().common.exampleFormula(t().common.sampleSuppress)} onKeyDown={ctrlEnter(apply)} />
      {dirty && <Unsaved onUndo={() => put(was)} onApply={apply} disabled={readOnly} />}
      <Line className="[&>button]:flex-none">
        {examples.map(([text, code]) => <Btn key={text} size="xs" variant="secondary" label={code} disabled={readOnly}
          onClick={() => { put(code); area.current!.focus() }}>{text}</Btn>)}
        {was !== '' && <Btn size="xs" variant="ghost" label={t().props.removeCondition} onClick={() => set('')} disabled={readOnly} />}
      </Line>
    </>
  )
}
const summary = (...values: (string | null | undefined)[]) => values.some((v) => v || v === null) ? t().props.some : t().common.none

function SectionProps({ name }: { name: string }) {
  const s = sectionOf(name)!
  const { readOnly } = state
  const flag = (key: 'npb' | 'npa' | 'keep' | 'blank' | 'under' | 'bottom', text: string) =>
    <Check text={text} value={!!s[key]} set={(v) => edit([{ op: 'section', name: s.name, [key]: v }])} />
  const printing = [s.npb, s.npa, s.keep, s.blank, s.under, s.bottom].filter(Boolean).length
  const used = [...objects.values()].some((o) => o.sec === s.name || o.sec2 === s.name)
  return (
    <>
      <Head kind="Section" name={core.sectionLabel(s)} />
      <Block title={t().props.size}>
        <NumberIn wide label={t().common.height} value={s.h / CM} set={(v) => edit([{ op: 'section', name: s.name, h: Math.max(core.minHeight(s.name), Math.round(v * CM)) }])} />
      </Block>
      <Block title={t().props.display}>
        <Check text={t().props.suppressSection} value={s.sup} set={(v) => edit([{ op: 'section', name: s.name, sup: v }])} />
      </Block>
      <Group id="print" title={t().props.whenPrinting} sum={printing ? t().props.options(printing) : t().props.normal}>
        {flag('npb', t().props.npb)}{flag('npa', t().props.npa)}{flag('keep', t().props.keep)}
        {flag('blank', t().props.blank)}{flag('under', t().props.under)}{flag('bottom', t().props.bottom)}
      </Group>
      <Group id="condition" title={t().props.condition} sum={summary(s.csup)}>
        <Condition key={s.csup ?? ''} label={t().props.sectionCondition} value={s.csup} set={(v) => edit([{ op: 'section', name: s.name, csup: v }])}
          examples={[[t().props.fromPage2, 'PageNumber > 1'], [t().props.evenRows, 'RecordNumber mod 2 = 0']]} />
      </Group>
      <Block title={t().props.addRemove}>
        <Btn label={t().props.addSectionLabel} onClick={() => core.addSection(s.name)} disabled={readOnly}>{t().props.addSection}</Btn>
        <Btn variant="destructive" label={used ? t().props.sectionUsed : t().props.deleteEmptySection}
          onClick={() => core.deleteSection(s.name)} disabled={readOnly || used}>{t().props.deleteSection}</Btn>
      </Block>
    </>
  )
}

export function PropsPanel() {
  const list = core.chosen()
  const { readOnly } = state
  if (!list.length) {
    if (state.section && sectionOf(state.section)) return <SectionProps key={state.section} name={state.section} />
    return (
      <>
        <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
          <MousePointerClick className="size-5 text-muted-foreground" />
          <b className="font-medium">{t().props.nothingChosen}</b>
          <Note className="text-pretty">{t().props.nothingChosenHint}</Note>
        </div>
        <PageSetup />
        <dl className="mx-3 grid grid-cols-[1fr_auto] gap-y-2 border-t pt-3 text-muted-foreground">
          <dt>{t().props.helpEdit}</dt><dd>{t().props.helpEditKey}</dd>
          <dt>{t().props.helpAdd}</dt><dd>{t().props.helpAddKey}</dd>
          <dt>{t().props.helpNudge}</dt><dd>{t().props.helpNudgeKey}</dd>
          <dt>{t().props.helpFind}</dt><dd>{t().props.helpFindKey}</dd>
        </dl>
      </>
    )
  }
  const same = <K extends keyof Obj>(key: K, from = list): Obj[K] | undefined => (from.every((o) => o[key] === from[0]?.[key]) ? from[0]?.[key] : undefined)
  const one = list.length === 1 ? list[0]! : null
  const locked = list.find((o) => o.locked)?.locked
  const head = (
    <>
      <Head kind={one ? t().kinds[one.kind]! : t().props.chosen} name={one ? one.name : t().common.objects(list.length)}>
        <Button variant="ghost" size="icon" aria-label={t().props.duplicate} title={t().props.duplicate} disabled={readOnly || !!locked} onClick={() => void core.duplicate()}><CopyPlus /></Button>
        <Button variant="ghost" size="icon" aria-label={t().props.delete} title={t().props.delete} disabled={readOnly || !!locked} onClick={() => void core.remove()}><Trash2 /></Button>
      </Head>
      {one?.ds && (
        <Block title={t().props.source}>
          <div className="flex items-center gap-1.5">
            <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1.5 font-mono" title={one.ds}>{one.ds}</code>
            {one.ds.startsWith('{@') && <Btn className="px-2" label={t().props.editFormula} onClick={() => core.openFormula(one.ds!.slice(2, -1))} />}
          </div>
        </Block>
      )}
      {one?.sub && <Block title="Subreport"><Btn label={t().props.openSubLabel} onClick={() => core.enter(one.sub!)}>{t().props.openSub}</Btn></Block>}
    </>
  )
  if (locked) return <>{head}<div className="err border-t px-3 py-2.5 whitespace-pre-wrap text-destructive">{locked}</div></>

  const fonts = list.filter(hasFont)
  const colored = (o: Obj) => hasFont(o) || isDrawing(o)
  const lines = list.filter(isDrawing)
  const fields = list.filter((o) => o.kind === 1 && o.fmt)
  const numbers = fields.filter((o) => o.fmt!.dp !== undefined)
  const dates = fields.filter((o) => o.fmt!.order !== undefined)
  const boxed = list.filter((o) => !isDrawing(o))
  const size = (key: 'x' | 'y' | 'w' | 'h', label: string) => <NumberIn label={label} wide={label.length > 1} value={same(key) === undefined ? undefined : same(key)! / CM} set={(v) => {
    const at = Math.max(key === 'w' || key === 'h' ? 15 : 0, Math.round(v * CM))
    return edit(setOps(list.map((o) => {
      const room = sectionOf(o.sec)!.h
      return [o, { [key]: key === 'y' ? Math.min(at, Math.max(0, room - o.h)) : key === 'h' ? Math.min(at, Math.max(15, room - o.y)) : at }]
    })))
  }} />
  const style = (key: 'b' | 'i' | 'u', icon: React.ReactNode, title: string) => {
    const on = fonts.every((o) => o[key])
    return <Flag label={title} on={on} disabled={readOnly} onClick={() => setProps({ [key]: !on }, hasFont)}>{icon}</Flag>
  }
  const al = same('al', fonts)
  const csup = same('csup') ?? (list.some((o) => o.csup) ? null : '')
  const ccolor = same('ccolor') ?? (list.some((o) => o.ccolor) ? null : '')
  const thick = same('thick', lines)
  const colors = list.filter(colored)
  const colorBox = <ColorField label={t().common.color} value={same('color', colors) === undefined && colors.some((o) => o.color) ? undefined : same('color', colors) ?? '#000000'} set={(v) => setProps({ color: v }, colored)} />
  return (
    <>
      {head}
      {list.length > 1 && (
        <Block title={t().props.arrange}>
          <Segments>
            {ARRANGE.map(([id, icon, run, least]) => <Flag key={id} label={t().props[id]} on={false} disabled={readOnly || list.length < least} onClick={run}>{icon}</Flag>)}
          </Segments>
          <Note>{t().props.arrangeHint}</Note>
        </Block>
      )}
      {one?.text !== undefined && <Block title={t().props.content}><TextBox value={one.text} commit={(v) => setProps({ text: v })} aria-label={t().props.content} className="min-h-12" rows={2} /></Block>}
      {list.every((o) => !isDrawing(o)) && (
        <Block title={t().props.positionSize}>
          <div className="two grid grid-cols-2 gap-1.5">{size('x', 'X')}{size('y', 'Y')}{size('w', t().common.width)}{size('h', t().common.height)}</div>
        </Block>
      )}
      {fonts.length > 0 && (
        <Block title={t().props.font}>
          <div className="grid grid-cols-[minmax(0,1fr)_64px] gap-1.5">
            <Field list="fonts" aria-label="Font" value={same('font', fonts) ?? ''} placeholder={t().props.manyFonts} commit={(v) => { if (v.trim()) return setProps({ font: v.trim() }, hasFont) }} />
            <NumberField aria-label={t().props.fontSize} title={t().props.fontSize} className="tabular-nums" value={same('size', fonts)} step={.5} set={(v) => (v > 0 ? setProps({ size: v }, hasFont) : 0)} />
          </div>
          <div className="grid grid-cols-[3fr_4fr] gap-1.5">
            <Segments>{style('b', <Bold />, t().props.bold)}{style('i', <Italic />, t().props.italic)}{style('u', <Underline />, t().props.underline)}</Segments>
            <Segments>
              {t().props.textAlign.map(([v, label]) => [v, label, [<AlignLeft />, <AlignCenter />, <AlignRight />, <AlignJustify />][v - 1]] as const).map(([v, label, icon]) =>
                <Flag key={v} label={label} on={al === v} disabled={readOnly} onClick={() => setProps({ al: v }, hasFont)}>{icon}</Flag>)}
            </Segments>
          </div>
          <Row label={t().props.rotate}>
            <Segments>
              {([[0, '0°'], [1, '90°'], [2, '270°']] as const).map(([v, text]) =>
                <Flag key={v} label={t().props.rotateTo(text)} on={same('rot', fonts) === v} disabled={readOnly} onClick={() => setProps({ rot: v }, hasFont)}>{text}</Flag>)}
            </Segments>
          </Row>
          <div className="grid grid-cols-2 gap-1.5">
            {colorBox}
            <div className="flex min-w-0 gap-0.5 [&>label]:flex-1">
              <ColorField label={t().props.background} value={fonts.every((o) => !o.bg) ? null : same('bg', fonts)} set={(v) => setProps({ bg: v }, hasFont)} />
              {fonts.some((o) => o.bg) && <Button variant="ghost" size="icon" className="w-5" aria-label={t().props.noBackground} title={t().props.noBackground} disabled={readOnly} onClick={() => void setProps({ bg: null }, hasFont)}><X /></Button>}
            </div>
          </div>
        </Block>
      )}
      {lines.length > 0 && (
        <Block title={t().props.stroke}>
          {!fonts.length && colorBox}
          <Row label={t().common.kind}><Select options={t().common.lineStyles} value={same('style', lines)} other="" set={(v) => setProps({ style: v }, isDrawing)} /></Row>
          <Row label={t().props.thickness}><NumberField value={thick === undefined ? undefined : thick / 20} step={.25} set={(v) => setProps({ thick: Math.max(1, Math.round(v * 20)) }, isDrawing)} /></Row>
        </Block>
      )}
      {numbers.length > 0 && numbers.length === list.length && <Group id="number" title={t().format.number} sum={sampleNumber(numbers[0]!.fmt!, true)}><NumberFormat list={numbers} /></Group>}
      {dates.length > 0 && dates.length === list.length && <Group id="date" title={t().format.date} sum={sampleDate(dates[0]!.fmt!)}><DateFormat list={dates} /></Group>}
      <Block title={t().props.display}>
        <Check text={t().props.suppress} value={list.every((o) => o.sup)} set={(v) => setProps({ sup: v })} />
        {fonts.length > 0 && <Check text={t().props.canGrow} value={fonts.every((o) => o.grow)} set={(v) => setProps({ grow: v }, hasFont)} />}
        {fields.length === list.length && <Check text={t().props.suppressDuplicated} value={fields.every((o) => o.fmt!.dup)} set={(v) => editFormat(fields, { dup: v })} />}
      </Block>
      {boxed.length === list.length && <Group id="border" title={t().props.border} sum={borderSummary(boxed)}><Borders list={boxed} /></Group>}
      <Group id="condition" title={t().props.condition} sum={summary(csup, ccolor)}>
        <Condition key={`h${csup}`} label={t().props.suppressCondition} value={csup} set={(v) => setProps({ csup: v })} examples={[
          ...(numbers.length === list.length ? [[t().props.isZero, 'CurrentFieldValue = 0']] as [string, string][] : []),
          ...(fields.length === list.length ? [[t().props.isEmpty, 'IsNull(CurrentFieldValue)']] as [string, string][] : []),
          [t().props.fromPage2, 'PageNumber > 1']]} />
        {fields.length === list.length && (
          <Condition key={`c${ccolor}`} label={t().props.colorCondition} value={ccolor} set={(v) => setProps({ ccolor: v })}
            examples={numbers.length === list.length ? [[t().props.redIfNegative, 'if CurrentFieldValue < 0 then crRed else crBlack']] : [[t().props.redIfEmpty, 'if IsNull(CurrentFieldValue) then crRed else crBlack']]} />
        )}
      </Group>
    </>
  )
}

type Arrange = 'alignLeft' | 'alignRight' | 'alignTop' | 'sameWidth' | 'sameHeight' | 'spreadX' | 'spreadY'
const ARRANGE: [Arrange, React.ReactNode, () => void, number][] = [
  ['alignLeft', <AlignStartVertical />, () => core.align('left'), 2],
  ['alignRight', <AlignEndVertical />, () => core.align('right'), 2],
  ['alignTop', <AlignStartHorizontal />, () => core.align('top'), 2],
  ['sameWidth', <MoveHorizontal />, () => core.align('width'), 2],
  ['sameHeight', <MoveVertical />, () => core.align('height'), 2],
  ['spreadX', <AlignHorizontalSpaceAround />, () => core.distribute('x'), 3],
  ['spreadY', <AlignVerticalSpaceAround />, () => core.distribute('y'), 3]
]

const editFormat = (list: Obj[], fmt: Fmt) => edit(list.map((o) => ({ op: 'set', name: o.name, props: { fmt } })))
const sameFmt = <K extends keyof Fmt>(list: Obj[], key: K): Fmt[K] | undefined => list.every((o) => o.fmt![key] === list[0]!.fmt![key]) ? list[0]!.fmt![key] : undefined
const matches = (f: Fmt, preset: Fmt) => Object.entries(preset).every(([k, v]) => f[k as keyof Fmt] === v)

/** A null label is Windows' own format, named in the language of the editor. */
const NUMBERS: [string | null, Fmt][] = [
  [null, { sys: true }],
  ['1.234.567', { dp: 0, thou: true, ts: '.', dsym: ',' }],
  ['1.234.567,89', { dp: 2, thou: true, ts: '.', dsym: ',' }],
  ['1,234,567', { dp: 0, thou: true, ts: ',', dsym: '.' }],
  ['1,234,567.89', { dp: 2, thou: true, ts: ',', dsym: '.' }],
  ['1234567', { dp: 0, thou: false }]
]
/** How Crystal would print -1234567.891 with these settings, roughly. */
function sampleNumber(f: Fmt, short = false) {
  if (f.sys) return short ? t().format.windows : t().format.windowsRegion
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
  if (short) return show(1234567.891)
  return `${show(1234567.891)} · ${show(-1234567.891)}${f.zero ? ` · ${t().format.zeroHidden}` : ''}`
}
function NumberFormat({ list }: { list: Obj[] }) {
  const f = list[0]!.fmt!
  const one = list.every((o) => JSON.stringify(o.fmt) === JSON.stringify(f))
  // Any setting but the first turns off Windows' format, or it would have no effect.
  const set = (fmt: Fmt) => editFormat(list, 'sys' in fmt ? fmt : { sys: false, ...fmt })
  const preset = one ? NUMBERS.findIndex(([, p]) => (f.sys ? !!p.sys : !p.sys && matches(f, p))) : -1
  const v = <K extends keyof Fmt>(k: K) => sameFmt(list, k)
  return (
    <>
      <Row label={t().common.kind}><Select options={NUMBERS.map(([text], i) => [i, text ?? t().format.windows])} value={one ? preset : undefined} other={one ? t().format.custom : undefined} set={(i) => set(NUMBERS[i]![1])} /></Row>
      <Row label={t().format.decimals}>
        <div className="flex items-center gap-2">
          <NumberField value={v('dp')} step={1} className="w-14" set={(n) => set({ dp: Math.max(0, Math.min(10, Math.round(n))) })} />
          <Check text={t().format.thousands} value={!!v('thou')} set={(on) => set({ thou: on })} />
        </div>
      </Row>
      <Row label={t().format.symbols}>
        <div className="flex items-center gap-1">
          <Note>{t().format.thousandsMark}</Note><SmallText value={v('ts')} set={(t) => set({ ts: t })} size={2} />
          <Note>{t().format.decimalMark}</Note><SmallText value={v('dsym')} set={(t) => set({ dsym: t })} size={2} />
        </div>
      </Row>
      <Row label={t().format.negative}><Select options={t().format.negatives} value={v('neg')} set={(n) => set({ neg: n })} /></Row>
      <Row label={t().format.currency}>
        <div className="flex items-center gap-1">
          <Select options={t().format.currencies} value={v('cur')} set={(n) => set({ cur: n, ...(n && !f.cs ? { cs: 'đ' } : {}) })} />
          <SmallText value={v('cs')} set={(t) => set({ cs: t })} size={3} />
        </div>
      </Row>
      <Row label={t().format.position}><Select options={t().format.positions} value={v('cpos')} set={(n) => set({ cpos: n })} /></Row>
      <Check text={t().format.hideZero} value={!!v('zero')} set={(on) => set({ zero: on })} />
      <Note className="rounded-md bg-muted px-2 py-1">{one ? t().format.example(sampleNumber(f)) : t().format.differ}</Note>
    </>
  )
}

/** A label that is a key of `t().format` is translated; the others are the pattern itself. */
const DATES: [string, Fmt][] = [
  ['windowsShort', { sys: true, dsys: 1 }],
  ['windowsLong', { sys: false, dsys: 0 }],
  ['dd/MM/yyyy', { order: 1, day: 1, month: 1, year: 1, s1: '/', s2: '/' }],
  ['d/M/yyyy', { order: 1, day: 0, month: 0, year: 1, s1: '/', s2: '/' }],
  ['dd/MM/yy', { order: 1, day: 1, month: 1, year: 0, s1: '/', s2: '/' }],
  ['dd-MM-yyyy', { order: 1, day: 1, month: 1, year: 1, s1: '-', s2: '-' }],
  ['dd.MM.yyyy', { order: 1, day: 1, month: 1, year: 1, s1: '.', s2: '.' }],
  ['dd tháng MM năm yyyy', { order: 1, day: 1, month: 1, year: 1, s1: ' tháng ', s2: ' năm ' }],
  ['MM/dd/yyyy', { order: 2, day: 1, month: 1, year: 1, s1: '/', s2: '/' }],
  ['yyyy-MM-dd', { order: 0, day: 1, month: 1, year: 1, s1: '-', s2: '-' }]
]
const dateLabel = (text: string) => (text === 'windowsShort' || text === 'windowsLong' ? t().format[text] : text)
function sampleDate(f: Fmt) {
  if (f.sys || f.dsys !== 2) return t().format.windowsRegion
  const day = f.day === 2 ? '' : f.day === 1 ? '05' : '5'
  const month = ['3', '03', t().format.monthShort, t().format.monthLong, ''][f.month ?? 0]!
  const year = ['24', '2024', ''][f.year ?? 1]!
  const parts = f.order === 0 ? [year, month, day] : f.order === 2 ? [month, day, year] : [day, month, year]
  return parts.filter(Boolean).reduce((all, p, i) => all + (i === 1 ? f.s1 ?? '' : i === 2 ? f.s2 ?? '' : '') + p, '')
}
function DateFormat({ list }: { list: Obj[] }) {
  const f = list[0]!.fmt!
  const one = list.every((o) => JSON.stringify(o.fmt) === JSON.stringify(f))
  // Which parts of a date-time show is apart from how the date looks.
  const set = (fmt: Fmt) => editFormat(list, 'dto' in fmt ? fmt : 'sys' in fmt || 'dsys' in fmt ? { sys: false, ...fmt } : { sys: false, dsys: 2, ...fmt })
  const preset = !one ? -1 : f.sys ? 0 : f.dsys === 0 ? 1 : f.dsys === 2 ? DATES.findIndex(([, p], i) => i > 1 && matches(f, p)) : -1
  const v = <K extends keyof Fmt>(k: K) => sameFmt(list, k)
  return (
    <>
      <Row label={t().common.kind}><Select options={DATES.map(([text], i) => [i, dateLabel(text)])} value={one ? preset : undefined} other={one ? t().format.custom : undefined}
        set={(i) => set({ ...(i > 1 ? { dsys: 2 } : {}), ...DATES[i]![1] })} /></Row>
      {list.some((o) => o.vt === 15) && <Row label={t().format.show}><Select options={t().format.dateTimeParts} value={v('dto')} set={(n) => set({ dto: n })} /></Row>}
      <Row label={t().format.order}><Select options={t().format.orders} value={v('order')} set={(n) => set({ order: n })} /></Row>
      <Line>
        <Select aria-label={t().format.day} options={[[1, '05'], [0, '5'], [2, t().format.noDay]]} value={v('day')} set={(n) => set({ day: n })} />
        <Select aria-label={t().format.month} options={t().format.months} value={v('month')} set={(n) => set({ month: n })} />
        <Select aria-label={t().format.year} options={[[1, '2024'], [0, '24'], [2, t().format.noYear]]} value={v('year')} set={(n) => set({ year: n })} />
      </Line>
      <Row label={t().format.separators}>
        <div className="flex gap-1"><SmallText value={v('s1')} set={(t) => set({ s1: t })} size={6} /><SmallText value={v('s2')} set={(t) => set({ s2: t })} size={6} /></div>
      </Row>
      <Note className="rounded-md bg-muted px-2 py-1">{one ? t().format.example(sampleDate(f)) : t().format.differ}</Note>
    </>
  )
}

const SIDES = [['left', <PanelLeft />], ['top', <PanelTop />], ['right', <PanelRight />], ['bottom', <PanelBottom />]] as const
function borderSummary(list: Obj[]) {
  const counts = new Set(list.map((o) => (o.border ?? []).filter(Boolean).length))
  const n = [...counts][0]!
  return counts.size > 1 ? t().common.mixed : n === 4 ? t().format.allSides : n ? t().format.sides(n) : t().common.none
}
function Borders({ list }: { list: Obj[] }) {
  const { readOnly } = state
  const of = (o: Obj) => o.border ?? [0, 0, 0, 0]
  const kind = useRef(list.flatMap(of).find((b) => b) || 1)
  const setSides = (change: (b: number[]) => number[]) => edit(list.map((o) => ({ op: 'set', name: o.name, props: { border: change([...of(o)]) } })))
  return (
    <>
      <Segments>
        {SIDES.map(([side, icon], i) => {
          const on = list.every((o) => of(o)[i])
          return <Flag key={side} label={t().format.borderSide[side]} on={on} disabled={readOnly} onClick={() => setSides((b) => { b[i] = on ? 0 : kind.current; return b })}>{icon}</Flag>
        })}
      </Segments>
      <Line>
        <Btn size="xs" label={t().format.allSidesLabel} onClick={() => setSides(() => [1, 1, 1, 1].map(() => kind.current))} disabled={readOnly}>{t().format.allSides}</Btn>
        <Btn size="xs" label={t().format.noBorder} onClick={() => setSides(() => [0, 0, 0, 0])} disabled={readOnly} />
      </Line>
      <Row label={t().common.kind}><Select options={t().common.lineStyles} value={kind.current}
        set={(v) => { kind.current = v; return setSides((b) => b.map((x) => (x ? v : 0))) }} /></Row>
      <ColorField label={t().format.borderColor} value={list.find((o) => o.bc)?.bc ?? '#000000'} set={(v) => setProps({ bc: v }, (o) => !isDrawing(o))} />
    </>
  )
}

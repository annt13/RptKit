import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Italic, Underline } from 'lucide-react'
import * as core from '@/core'
import { state, objects, edit, setProps, setOps, sectionOf } from '@/core'
import type { Fmt, Obj } from '@/lib/report'
import { CM, KINDS, SECTIONS, hasFont, isDrawing } from '@/lib/constants'
import {
  Btn, Check, CodeArea, ColorField, Field, Flag, Group, Line, Note, NumberField, Row, Select, SmallText, TextBox, Title, ctrlEnter
} from '@/components/common'
import { useRef } from 'react'

/** A condition formula with ready-made examples; value null means the chosen objects differ. */
function Condition({ label, value, set, examples }: { label: string; value: string | null | undefined; set: (text: string) => unknown; examples: [string, string][] }) {
  const area = useRef<HTMLTextAreaElement>(null)
  const apply = () => set(area.current!.value.trim())
  const { readOnly } = state
  return (
    <>
      <Note>{label}</Note>
      <CodeArea key={value ?? '\u0000'} areaRef={area} defaultValue={value ?? ''} className="small min-h-12"
        placeholder={value === null ? 'Mỗi đối tượng một khác' : 'Ví dụ: {Table.SoTien} = 0'} onKeyDown={ctrlEnter(apply)} />
      <Line>
        {examples.map(([text, code]) => <Btn key={text} size="xs" variant="secondary" label={code} disabled={readOnly}
          onClick={() => { area.current!.value = code; area.current!.focus() }}>{text}</Btn>)}
        <Btn size="xs" variant="default" label="Áp dụng (Ctrl+Enter)" onClick={apply} disabled={readOnly}>Áp dụng</Btn>
        <Btn size="xs" label="Bỏ điều kiện" onClick={() => set('')} disabled={readOnly || value === '' || value === undefined}>Bỏ</Btn>
      </Line>
    </>
  )
}

function SectionProps({ name }: { name: string }) {
  const s = sectionOf(name)!
  const { readOnly } = state
  const flag = (key: 'npb' | 'npa' | 'keep' | 'blank' | 'under' | 'bottom', text: string) =>
    <Check text={text} value={!!s[key]} set={(v) => edit([{ op: 'section', name: s.name, [key]: v }])} />
  const used = [...objects.values()].some((o) => o.sec === s.name || o.sec2 === s.name)
  return (
    <>
      <Title>{SECTIONS[s.kind]} · {s.name}</Title>
      <Row label="Cao (cm)"><NumberField value={s.h / CM} set={(v) => edit([{ op: 'section', name: s.name, h: Math.max(core.minHeight(s.name), Math.round(v * CM)) }])} /></Row>
      <Check text="Ẩn section" value={s.sup} set={(v) => edit([{ op: 'section', name: s.name, sup: v }])} />
      <Group title="Khi in">
        {flag('npb', 'Sang trang mới trước')}{flag('npa', 'Sang trang mới sau')}{flag('keep', 'Giữ trên cùng một trang')}
        {flag('blank', 'Ẩn nếu trống')}{flag('under', 'Nằm dưới các section sau (underlay)')}{flag('bottom', 'In ở cuối trang')}
      </Group>
      <Group title="Điều kiện">
        <Condition label="Ẩn section khi công thức đúng:" value={s.csup} set={(v) => edit([{ op: 'section', name: s.name, csup: v }])}
          examples={[['Từ trang 2', 'PageNumber > 1'], ['Dòng chẵn', 'RecordNumber mod 2 = 0']]} />
      </Group>
      <Line className="pt-1">
        <Btn size="xs" label="Thêm section trống bên dưới, cùng loại" onClick={() => core.addSection(s.name)} disabled={readOnly}>+ Section bên dưới</Btn>
        <Btn size="xs" variant="destructive" label={used ? 'Section còn đối tượng: xóa hoặc chuyển chúng đi trước' : 'Xóa section trống này'}
          onClick={() => core.deleteSection(s.name)} disabled={readOnly || used}>Xóa section</Btn>
      </Line>
    </>
  )
}

export function PropsPanel() {
  const list = core.chosen()
  const { readOnly } = state
  if (!list.length) {
    if (state.section && sectionOf(state.section)) return <SectionProps key={state.section} name={state.section} />
    return (
      <div className="flex flex-col gap-2">
        <Note>Bấm vào đối tượng để sửa. Bấm đúp vào text để gõ trực tiếp.</Note>
        <Note>Shift+bấm hoặc quét chuột: chọn nhiều. Phím mũi tên: dịch từng chút, thêm Shift để dịch nhanh.</Note>
        <Note>Bấm tên section bên trái để đổi chiều cao hoặc ẩn section.</Note>
      </div>
    )
  }
  const same = <K extends keyof Obj>(key: K, from = list): Obj[K] | undefined => (from.every((o) => o[key] === from[0]?.[key]) ? from[0]?.[key] : undefined)
  const one = list.length === 1 ? list[0]! : null
  const locked = list.find((o) => o.locked)?.locked
  const head = (
    <>
      <Title>{one ? `${KINDS[one.kind]} · ${one.name}` : `${list.length} đối tượng`}</Title>
      {one?.ds && <Note className="break-all font-mono">{one.ds}</Note>}
      {one?.sub && <Btn size="xs" label="Mở subreport (bấm đúp)" onClick={() => core.enter(one.sub!)}>Mở subreport để sửa</Btn>}
    </>
  )
  if (locked) return <>{head}<div className="err whitespace-pre-wrap text-destructive">{locked}</div></>

  const fonts = list.filter(hasFont)
  const colored = (o: Obj) => hasFont(o) || isDrawing(o)
  const lines = list.filter(isDrawing)
  const fields = list.filter((o) => o.kind === 1 && o.fmt)
  const numbers = fields.filter((o) => o.fmt!.dp !== undefined)
  const dates = fields.filter((o) => o.fmt!.order !== undefined)
  const boxed = list.filter((o) => !isDrawing(o))
  const size = (key: 'x' | 'y' | 'w' | 'h') => <NumberField aria-label={key} value={same(key) === undefined ? undefined : same(key)! / CM} set={(v) => {
    const t = Math.max(key === 'w' || key === 'h' ? 15 : 0, Math.round(v * CM))
    return edit(setOps(list.map((o) => {
      const room = sectionOf(o.sec)!.h
      return [o, { [key]: key === 'y' ? Math.min(t, Math.max(0, room - o.h)) : key === 'h' ? Math.min(t, Math.max(15, room - o.y)) : t }]
    })))
  }} />
  const cell = (label: string, el: React.ReactNode) =>
    <label className="grid grid-cols-[14px_1fr] items-center gap-1"><span className="muted text-muted-foreground">{label}</span>{el}</label>
  const style = (key: 'b' | 'i' | 'u', icon: React.ReactNode, title: string) => {
    const on = fonts.every((o) => o[key])
    return <Flag label={title} on={on} disabled={readOnly} onClick={() => setProps({ [key]: !on }, hasFont)}>{icon}</Flag>
  }
  const al = same('al', fonts)
  const csup = same('csup') ?? (list.some((o) => o.csup) ? null : '')
  const ccolor = same('ccolor') ?? (list.some((o) => o.ccolor) ? null : '')
  const thick = same('thick', lines)
  return (
    <>
      {head}
      {one?.ds?.startsWith('{@') && <Btn size="xs" label="Sửa công thức" onClick={() => core.openFormula(one.ds!.slice(2, -1))} />}
      {one?.text !== undefined && <TextBox value={one.text} commit={(v) => setProps({ text: v })} aria-label="Nội dung" />}
      {list.every((o) => !isDrawing(o)) && (
        <>
          <div className="two grid grid-cols-2 gap-1.5">{cell('X', size('x'))}{cell('Y', size('y'))}{cell('R', size('w'))}{cell('C', size('h'))}</div>
          <Note>Đơn vị cm · R: rộng, C: cao</Note>
        </>
      )}
      {fonts.length > 0 && (
        <>
          <Row label="Font"><Field list="fonts" value={same('font', fonts) ?? ''} placeholder="Nhiều font" commit={(v) => { if (v.trim()) return setProps({ font: v.trim() }, hasFont) }} /></Row>
          <Row label="Cỡ chữ"><NumberField value={same('size', fonts)} step={.5} set={(v) => (v > 0 ? setProps({ size: v }, hasFont) : 0)} /></Row>
          <Line>
            {style('b', <Bold />, 'Đậm')}{style('i', <Italic />, 'Nghiêng')}{style('u', <Underline />, 'Gạch chân')}
            <span className="w-1" />
            {([[1, 'Trái', <AlignLeft />], [2, 'Giữa', <AlignCenter />], [3, 'Phải', <AlignRight />], [4, 'Đều', <AlignJustify />]] as const).map(([v, text, icon]) =>
              <Flag key={v} label={`Căn ${text.toLowerCase()}`} on={al === v} disabled={readOnly} onClick={() => setProps({ al: v }, hasFont)}>{icon}</Flag>)}
          </Line>
        </>
      )}
      {list.some(colored) && <Row label="Màu"><ColorField value={list.find(colored)!.color ?? '#000000'} set={(v) => setProps({ color: v }, colored)} /></Row>}
      {fonts.length > 0 && (
        <Row label="Nền">
          <div className="grid grid-cols-2 gap-1.5">
            <ColorField value={same('bg', fonts)} set={(v) => setProps({ bg: v }, hasFont)} />
            <Btn size="sm" label="Bỏ màu nền" onClick={() => setProps({ bg: null }, hasFont)} disabled={readOnly}>Bỏ nền</Btn>
          </div>
        </Row>
      )}
      {lines.length > 0 && (
        <>
          <Row label="Nét"><Select options={[[1, 'Liền'], [2, 'Đôi'], [3, 'Gạch'], [4, 'Chấm']]} value={same('style', lines)} other="" set={(v) => setProps({ style: v }, isDrawing)} /></Row>
          <Row label="Dày (pt)"><NumberField value={thick === undefined ? undefined : thick / 20} step={.25} set={(v) => setProps({ thick: Math.max(1, Math.round(v * 20)) }, isDrawing)} /></Row>
        </>
      )}
      <Check text="Ẩn (Suppress)" value={list.every((o) => o.sup)} set={(v) => setProps({ sup: v })} />
      {fonts.length > 0 && <Check text="Tự giãn chiều cao (Can Grow)" value={fonts.every((o) => o.grow)} set={(v) => setProps({ grow: v }, hasFont)} />}
      {numbers.length > 0 && numbers.length === list.length && <Group title="Định dạng số"><NumberFormat list={numbers} /></Group>}
      {dates.length > 0 && dates.length === list.length && <Group title="Định dạng ngày"><DateFormat list={dates} /></Group>}
      {fields.length === list.length && <Check text="Ẩn nếu trùng dòng trên" value={fields.every((o) => o.fmt!.dup)} set={(v) => editFormat(fields, { dup: v })} />}
      {boxed.length === list.length && <Group title="Viền"><Borders list={boxed} /></Group>}
      <Group title="Điều kiện">
        <Condition label="Ẩn khi công thức đúng:" value={csup} set={(v) => setProps({ csup: v })} examples={[
          ...(numbers.length === list.length ? [['Bằng 0', 'CurrentFieldValue = 0']] as [string, string][] : []),
          ...(fields.length === list.length ? [['Trống', 'IsNull(CurrentFieldValue)']] as [string, string][] : []),
          ['Từ trang 2', 'PageNumber > 1']]} />
        {fields.length === list.length && (
          <Condition label="Màu chữ theo công thức:" value={ccolor} set={(v) => setProps({ ccolor: v })}
            examples={numbers.length === list.length ? [['Âm thì đỏ', 'if CurrentFieldValue < 0 then crRed else crBlack']] : [['Đỏ khi trống', 'if IsNull(CurrentFieldValue) then crRed else crBlack']]} />
        )}
      </Group>
    </>
  )
}

const editFormat = (list: Obj[], fmt: Fmt) => edit(list.map((o) => ({ op: 'set', name: o.name, props: { fmt } })))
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
function NumberFormat({ list }: { list: Obj[] }) {
  const f = list[0]!.fmt!
  const one = list.every((o) => JSON.stringify(o.fmt) === JSON.stringify(f))
  // Any setting but the first turns off Windows' format, or it would have no effect.
  const set = (fmt: Fmt) => editFormat(list, 'sys' in fmt ? fmt : { sys: false, ...fmt })
  const preset = one ? NUMBERS.findIndex(([, p]) => (f.sys ? !!p.sys : !p.sys && matches(f, p))) : -1
  const v = <K extends keyof Fmt>(k: K) => sameFmt(list, k)
  return (
    <>
      <Row label="Kiểu"><Select options={NUMBERS.map(([text], i) => [i, text])} value={one ? preset : undefined} other={one ? 'Tùy chỉnh' : undefined} set={(i) => set(NUMBERS[i]![1])} /></Row>
      <Row label="Số lẻ">
        <div className="flex items-center gap-2">
          <NumberField value={v('dp')} step={1} className="w-14" set={(n) => set({ dp: Math.max(0, Math.min(10, Math.round(n))) })} />
          <Check text="Phân cách nghìn" value={!!v('thou')} set={(on) => set({ thou: on })} />
        </div>
      </Row>
      <Row label="Ký hiệu">
        <div className="flex items-center gap-1">
          <Note>nghìn</Note><SmallText value={v('ts')} set={(t) => set({ ts: t })} size={2} />
          <Note>thập phân</Note><SmallText value={v('dsym')} set={(t) => set({ dsym: t })} size={2} />
        </div>
      </Row>
      <Row label="Số âm"><Select options={[[1, '-123'], [2, '123-'], [3, '(123)'], [0, '123 (bỏ dấu)']]} value={v('neg')} set={(n) => set({ neg: n })} /></Row>
      <Row label="Tiền tệ">
        <div className="flex items-center gap-1">
          <Select options={[[0, 'Không'], [1, 'Có ký hiệu'], [2, 'Sát số']]} value={v('cur')} set={(n) => set({ cur: n, ...(n && !f.cs ? { cs: 'đ' } : {}) })} />
          <SmallText value={v('cs')} set={(t) => set({ cs: t })} size={3} />
        </div>
      </Row>
      <Row label="Vị trí"><Select options={[[0, 'Trước, trong dấu âm'], [1, 'Trước, ngoài dấu âm'], [2, 'Sau, trong dấu âm'], [3, 'Sau, ngoài dấu âm']]} value={v('cpos')} set={(n) => set({ cpos: n })} /></Row>
      <Check text="Ẩn nếu bằng 0" value={!!v('zero')} set={(on) => set({ zero: on })} />
      <Note className="rounded-md bg-muted px-2 py-1">{one ? `Ví dụ: ${sampleNumber(f)}` : 'Các field đang chọn có định dạng khác nhau.'}</Note>
    </>
  )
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
function DateFormat({ list }: { list: Obj[] }) {
  const f = list[0]!.fmt!
  const one = list.every((o) => JSON.stringify(o.fmt) === JSON.stringify(f))
  // Which parts of a date-time show is apart from how the date looks.
  const set = (fmt: Fmt) => editFormat(list, 'dto' in fmt ? fmt : 'sys' in fmt || 'dsys' in fmt ? { sys: false, ...fmt } : { sys: false, dsys: 2, ...fmt })
  const preset = !one ? -1 : f.sys ? 0 : f.dsys === 0 ? 1 : f.dsys === 2 ? DATES.findIndex(([, p], i) => i > 1 && matches(f, p)) : -1
  const v = <K extends keyof Fmt>(k: K) => sameFmt(list, k)
  return (
    <>
      <Row label="Kiểu"><Select options={DATES.map(([text], i) => [i, text])} value={one ? preset : undefined} other={one ? 'Tùy chỉnh' : undefined}
        set={(i) => set({ ...(i > 1 ? { dsys: 2 } : {}), ...DATES[i]![1] })} /></Row>
      {list.some((o) => o.vt === 15) && <Row label="Hiện"><Select options={[[0, 'Ngày và giờ'], [2, 'Chỉ ngày'], [3, 'Chỉ giờ'], [1, 'Giờ rồi ngày']]} value={v('dto')} set={(n) => set({ dto: n })} /></Row>}
      <Row label="Thứ tự"><Select options={[[1, 'Ngày tháng năm'], [2, 'Tháng ngày năm'], [0, 'Năm tháng ngày']]} value={v('order')} set={(n) => set({ order: n })} /></Row>
      <Line>
        <Select aria-label="Ngày" options={[[1, '05'], [0, '5'], [2, 'Bỏ ngày']]} value={v('day')} set={(n) => set({ day: n })} />
        <Select aria-label="Tháng" options={[[1, '03'], [0, '3'], [2, 'Tên ngắn'], [3, 'Tên đầy đủ'], [4, 'Bỏ tháng']]} value={v('month')} set={(n) => set({ month: n })} />
        <Select aria-label="Năm" options={[[1, '2024'], [0, '24'], [2, 'Bỏ năm']]} value={v('year')} set={(n) => set({ year: n })} />
      </Line>
      <Row label="Phân cách">
        <div className="flex gap-1"><SmallText value={v('s1')} set={(t) => set({ s1: t })} size={6} /><SmallText value={v('s2')} set={(t) => set({ s2: t })} size={6} /></div>
      </Row>
      <Note className="rounded-md bg-muted px-2 py-1">{one ? `Ví dụ: ${sampleDate(f)}` : 'Các field đang chọn có định dạng khác nhau.'}</Note>
    </>
  )
}

const SIDES = ['Trái', 'Trên', 'Phải', 'Dưới']
function Borders({ list }: { list: Obj[] }) {
  const { readOnly } = state
  const of = (o: Obj) => o.border ?? [0, 0, 0, 0]
  const kind = useRef(list.flatMap(of).find((b) => b) || 1)
  const setSides = (change: (b: number[]) => number[]) => edit(list.map((o) => ({ op: 'set', name: o.name, props: { border: change([...of(o)]) } })))
  return (
    <>
      <Line>
        {SIDES.map((text, i) => {
          const on = list.every((o) => of(o)[i])
          return <Flag key={text} label={`Viền ${text.toLowerCase()}`} on={on} disabled={readOnly} onClick={() => setSides((b) => { b[i] = on ? 0 : kind.current; return b })}>{text}</Flag>
        })}
      </Line>
      <Line>
        <Btn size="xs" label="Viền cả 4 cạnh" onClick={() => setSides(() => [1, 1, 1, 1].map(() => kind.current))} disabled={readOnly}>Đủ 4 cạnh</Btn>
        <Btn size="xs" label="Bỏ viền" onClick={() => setSides(() => [0, 0, 0, 0])} disabled={readOnly} />
      </Line>
      <Row label="Kiểu"><Select options={[[1, 'Liền'], [2, 'Đôi'], [3, 'Gạch'], [4, 'Chấm']]} value={kind.current}
        set={(v) => { kind.current = v; return setSides((b) => b.map((x) => (x ? v : 0))) }} /></Row>
      <Row label="Màu viền"><ColorField value={list.find((o) => o.bc)?.bc ?? '#000000'} set={(v) => setProps({ bc: v }, (o) => !isDrawing(o))} /></Row>
    </>
  )
}

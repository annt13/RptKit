// The Đối tượng, Field, Công thức and Sao lưu tabs.
import { memo, useEffect, useRef, useState } from 'react'
import { Box, Calendar, FileClock, Hash, ImageIcon, Minus, Plus, RotateCcw, SquareFunction, Type } from 'lucide-react'
import * as core from '@/core'
import { state, objects, selected, edit, report } from '@/core'
import type { Backup, Field, Formula, Obj } from '@/lib/report'
import { KINDS, shortName } from '@/lib/constants'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Btn, CodeArea, Line, Note, Unsaved, Row, SearchList, Title, ctrlEnter, itemClass } from '@/components/common'
import { Input } from '@/components/ui/input'

const typeIcon = (type: string) => type === 'Formula' ? <SquareFunction /> : /num|curr|int/i.test(type) ? <Hash /> : /date|time/i.test(type) ? <Calendar /> : <Type />
const kindIcon = (o: Obj) => o.kind === 2 ? <Type /> : o.kind === 1 ? (o.ds?.startsWith('{@') ? <SquareFunction /> : <Hash />) : o.kind === 3 ? <Minus /> : o.kind === 6 || o.kind === 9 ? <ImageIcon /> : <Box />

let objectQuery = ''
export function ObjectsPanel() {
  const label = (o: Obj) => (o.text !== undefined ? o.text.replace(/\s+/g, ' ').trim() : o.ds ? shortName(o.ds) : KINDS[o.kind]!) || '(trống)'
  const order = new Map(state.model.sections.map((s, i) => [s.name, i]))
  const names = new Map(state.model.sections.map((s) => [s.name, core.sectionLabel(s)]))
  const items = [...objects.values()].sort((a, b) => order.get(a.sec)! - order.get(b.sec)! || a.y - b.y || a.x - b.x)
  return (
    <SearchList items={items} noun="đối tượng" query={objectQuery} onQuery={(q) => { objectQuery = q }} heading={(o) => names.get(o.sec) ?? o.sec}
      text={(o) => `${label(o)} ${o.name} ${o.ds ?? ''} ${KINDS[o.kind]}`}
      render={(o) => (
        <div key={o.name} className={itemClass(selected.has(o.name))} title={`${label(o)}\n${KINDS[o.kind]} · ${o.name}`}
          onClick={(e) => core.toggleChosen(o.name, e.ctrlKey || e.shiftKey)} onDoubleClick={() => core.setTab('props')}>
          {kindIcon(o)}<span className="min-w-0 flex-1 truncate">{label(o)}</span><span className="muted max-w-1/2 shrink-0 truncate font-normal text-muted-foreground"> {o.sup ? 'ẩn · ' : ''}{o.name}</span>
        </div>
      )} />
  )
}

// This list stays open beside the page, so it must not be compared again on every click there.
const FieldList = memo(function FieldList({ fields, formulas, readOnly }: { fields: Field[]; formulas: Formula[]; readOnly: boolean }) {
  const items = [...fields, ...formulas.map((f) => ({ ds: `{@${f.name}}`, type: 'Formula' }))]
  return (
    <SearchList items={items} noun="field" hint="Kéo vào trang, hoặc bấm đúp để thêm." text={(f) => f.ds} render={(f) => (
      <div key={f.ds} className={itemClass(false)} title={`${f.ds} · ${f.type}\nKéo vào trang, hoặc bấm đúp để thêm`} draggable={!readOnly}
        onDragStart={(e) => e.dataTransfer.setData('text/plain', f.ds)} onDoubleClick={() => core.addHere(f.ds)}>
        {typeIcon(f.type)}<span className="min-w-0 flex-1 truncate">{shortName(f.ds)}</span>
      </div>
    )} />
  )
})
export const FieldsPanel = () => <FieldList fields={state.model.fields} formulas={state.model.formulas} readOnly={state.readOnly} />

const NEW = '\u0000new' // the formula being written, not yet in the report

function useCheck(check: () => Promise<string | null>) {
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)
  const test = async () => {
    try {
      const error = await check()
      setMessage({ error: !!error, text: error ?? 'Công thức hợp lệ.' })
      return !error
    } catch (e) { core.fail(e); return false }
  }
  const box = message && <div className={cn(message.error ? 'err text-destructive' : 'muted text-muted-foreground', 'whitespace-pre-wrap')}>{message.text}</div>
  return { test, box, setMessage }
}

function NewFormula() {
  const name = useRef<HTMLInputElement>(null)
  const code = useRef<HTMLTextAreaElement>(null)
  const text = () => code.current!.value.replace(/\r?\n/g, '\r\n')
  const { test, box } = useCheck(() => report.check('', text()))
  const create = async () => {
    const n = name.current!.value.trim()
    if (!n) { name.current!.focus(); return core.fail('Hãy đặt tên cho công thức.') }
    if (await test()) await edit([{ op: 'formulaAdd', name: n, text: text() }], () => core.openFormula(n))
  }
  return (
    <div className="flex flex-col gap-1.5 p-3">
      <Title>Công thức mới</Title>
      <Row label="Tên"><Input ref={name} placeholder="ten_cong_thuc" /></Row>
      <Note>Chữ không dấu, số và dấu _. Sau khi tạo không đổi tên được.</Note>
      <CodeArea areaRef={code} defaultValue="" className="min-h-48" placeholder="Ví dụ: {Table.SoLuong} * {Table.DonGia}" onKeyDown={ctrlEnter(create)} />
      <Line>
        <Btn size="xs" label="Kiểm tra cú pháp" onClick={test}>Kiểm tra</Btn>
        <Btn size="xs" variant="default" label="Tạo công thức (Ctrl+Enter)" onClick={create} disabled={state.readOnly}>Tạo</Btn>
        <Btn size="xs" variant="ghost" label="Hủy" onClick={() => { state.formula = null; core.emit() }} />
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
    if (await test()) await edit([{ op: 'formula', name: current.name, text: code.current!.value.replace(/\n/g, '\r\n') }], () => { setDirty(false); setMessage({ error: false, text: 'Đã áp dụng.' }) })
  }
  const remove = () => edit([{ op: 'formulaDelete', name: current.name }], () => { state.formula = null; core.say(`Đã xóa @${current.name}`) })
  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-t p-3">
      <Title>@{current.name}</Title>
      <CodeArea key={current.text} areaRef={code} defaultValue={was} className="min-h-48" onInput={(v) => setDirty(v !== was)} onKeyDown={ctrlEnter(save)} />
      {dirty && <Unsaved onUndo={undo} onApply={save} disabled={state.readOnly} />}
      <Line>
        <Btn size="xs" label="Kiểm tra cú pháp" onClick={test}>Kiểm tra</Btn>
        <Btn size="xs" variant="destructive" label={current.used ? 'Đang có field dùng công thức này trên report' : 'Xóa công thức'} onClick={remove}
          disabled={state.readOnly || current.used > 0}>Xóa</Btn>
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
      <SearchList items={model.formulas} noun="công thức" text={(f) => `${f.name} ${f.text}`}
        action={<Button variant="ghost" size="icon" aria-label="Tạo công thức mới" title="Tạo công thức mới" onClick={() => { state.formula = NEW; core.emit() }} disabled={state.readOnly}><Plus /></Button>}
        render={(f) => (
          <div key={f.name} className={itemClass(f.name === formula)} title={f.name} onClick={() => { state.formula = f.name === formula ? null : f.name; core.emit() }}>
            <SquareFunction /><span className="name min-w-0 flex-1 truncate">{f.name}</span>
            <span className="shrink-0 font-normal text-muted-foreground">{f.used ? 'Đang dùng' : 'Chưa dùng'}</span>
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
      <Btn size="xs" label={`Khôi phục ${text}`} onClick={() => core.restore(read)} disabled={state.readOnly}><RotateCcw />Khôi phục</Btn>
    </div>
  )
  return (
    <div className="flex flex-col gap-2 p-3">
      {entry('Lúc mở tab này', core.readOriginal)}
      <Title>Bản sao lưu</Title>
      <div className="list flex flex-col gap-1">
        {all === null ? <Note>Đang đọc…</Note>
          : all.length ? all.map((b) => entry(when(b), async () => (await report.readBackup(b.file)).slice().buffer as ArrayBuffer))
          : <Note>Chưa có. Bản đầu tiên được tạo ngay khi bạn sửa report.</Note>}
      </div>
      <Note className="break-words">Lưu trên máy này, trong %LOCALAPPDATA%\OrcaCrystalReport\backups. Giữ bản đầu tiên và 9 bản mới nhất của mỗi report.</Note>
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
        ? <Note>Dữ liệu ở đây là giả, không lấy từ database.{model.data.filter || model.data.groupFilter ? ' Điều kiện lọc của report được bỏ qua, vì dữ liệu giả sẽ không khớp.' : ''}</Note>
        : (
          <>
            <p className="font-semibold text-warning">Đang xem {core.sourceText(source)}.</p>
            <Note>Điều kiện lọc, sắp xếp và công thức của report được áp dụng như khi in thật. Dữ liệu không được lưu vào report và bị xóa khi đóng xem trước.</Note>
            {notes?.map((n) => <Note key={n}>{n}</Note>)}
          </>
        )}
      {replaced.length > 0 && (
        <>
          <Note>{fake ? 'Các công thức sau không chạy được với dữ liệu giả hoặc trên máy này, nên chỉ hiện tên hoặc số 0:' : 'Các công thức sau không chạy được trên máy này, nên in tên công thức thay cho giá trị:'}</Note>
          {replaced.map((n) => <div key={n} className="font-mono">@{n}</div>)}
        </>
      )}
    </div>
  )
}

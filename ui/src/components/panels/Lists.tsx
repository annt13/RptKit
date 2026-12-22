// The Đối tượng, Field, Công thức and Sao lưu tabs.
import { useEffect, useRef, useState } from 'react'
import { FileClock, Plus, RotateCcw } from 'lucide-react'
import * as core from '@/core'
import { state, objects, selected, edit, report } from '@/core'
import type { Backup, Formula, Obj } from '@/lib/report'
import { KINDS, shortName } from '@/lib/constants'
import { cn } from '@/lib/utils'
import { Btn, Card, CodeArea, Line, Note, Row, SearchList, Title, ctrlEnter, itemClass } from '@/components/common'
import { Input } from '@/components/ui/input'

let objectQuery = ''
export function ObjectsPanel() {
  const label = (o: Obj) => (o.text !== undefined ? o.text.replace(/\s+/g, ' ').trim() : o.ds ? shortName(o.ds) : KINDS[o.kind]!) || '(trống)'
  const order = new Map(state.model.sections.map((s, i) => [s.name, i]))
  const items = [...objects.values()].sort((a, b) => order.get(a.sec)! - order.get(b.sec)! || a.y - b.y || a.x - b.x)
  return (
    <>
      <Note>Bấm để chọn, kể cả thứ bị che. Bấm đúp để xem thuộc tính.</Note>
      <SearchList items={items} query={objectQuery} onQuery={(q) => { objectQuery = q }}
        text={(o) => `${label(o)} ${o.name} ${o.ds ?? ''} ${KINDS[o.kind]}`}
        render={(o) => (
          <div key={o.name} className={itemClass(selected.has(o.name))} title={`${KINDS[o.kind]} · ${o.name} · ${o.sec}`}
            onClick={(e) => core.toggleChosen(o.name, e.ctrlKey || e.shiftKey)} onDoubleClick={() => core.setTab('props')}>
            <span>{label(o)}</span><span className="muted text-muted-foreground"> {o.sup ? 'ẩn · ' : ''}{o.name}</span>
          </div>
        )} />
    </>
  )
}

export function FieldsPanel() {
  const { model, readOnly } = state
  const items = [...model.fields, ...model.formulas.map((f) => ({ ds: `{@${f.name}}`, type: 'Formula' }))]
  return (
    <>
      <Note>Kéo field vào trang, hoặc bấm đúp để thêm.</Note>
      <SearchList items={items} text={(f) => f.ds} render={(f) => (
        <div key={f.ds} className={cn(itemClass(false), 'font-mono')} title={`${f.ds} · ${f.type}`} draggable={!readOnly}
          onDragStart={(e) => e.dataTransfer.setData('text/plain', f.ds)} onDoubleClick={() => core.addHere(f.ds)}>{f.ds.slice(1, -1)}</div>
      )} />
    </>
  )
}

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
    <>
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
    </>
  )
}

function FormulaEditor({ current }: { current: Formula }) {
  const code = useRef<HTMLTextAreaElement>(null)
  const { test, box, setMessage } = useCheck(() => report.check(current.name, code.current!.value))
  const save = async () => {
    if (await test()) await edit([{ op: 'formula', name: current.name, text: code.current!.value.replace(/\n/g, '\r\n') }], () => setMessage({ error: false, text: 'Đã áp dụng.' }))
  }
  const remove = () => edit([{ op: 'formulaDelete', name: current.name }], () => { state.formula = null; core.say(`Đã xóa @${current.name}`) })
  return (
    <Card className="mt-1">
      <Title>@{current.name}</Title>
      <CodeArea key={current.text} areaRef={code} defaultValue={current.text.replace(/\r\n?/g, '\n')} className="min-h-48" onKeyDown={ctrlEnter(save)} />
      <Line>
        <Btn size="xs" label="Kiểm tra cú pháp" onClick={test}>Kiểm tra</Btn>
        <Btn size="xs" variant="default" label="Áp dụng (Ctrl+Enter)" onClick={save} disabled={state.readOnly}>Áp dụng</Btn>
        <Btn size="xs" variant="destructive" label={current.used ? 'Đang có field dùng công thức này trên report' : 'Xóa công thức'} onClick={remove}
          disabled={state.readOnly || current.used > 0}>Xóa</Btn>
      </Line>
      {box}
    </Card>
  )
}

export function FormulasPanel() {
  const { model, formula } = state
  if (formula === NEW) return <NewFormula />
  const current = model.formulas.find((f) => f.name === formula)
  return (
    <>
      <Btn size="xs" label="Tạo công thức mới" onClick={() => { state.formula = NEW; core.emit() }} disabled={state.readOnly}><Plus />Công thức mới</Btn>
      {model.formulas.length
        ? <SearchList items={model.formulas} text={(f) => `${f.name} ${f.text}`} render={(f) => (
            <div key={f.name} className={cn(itemClass(f.name === formula), 'font-mono', !f.used && 'text-muted-foreground')} title={f.used ? 'Đang dùng' : 'Chưa dùng'}
              onClick={() => { state.formula = f.name; core.emit() }}>{f.name}</div>
          )} />
        : <Note>Report này không có công thức.</Note>}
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
    <>
      {entry('Lúc mở tab này', core.readOriginal)}
      <Title>Bản sao lưu</Title>
      <div className="list flex flex-col gap-0.5">
        {all === null ? <Note>Đang đọc…</Note>
          : all.length ? all.map((b) => entry(when(b), async () => (await report.readBackup(b.file)).slice().buffer as ArrayBuffer))
          : <Note>Chưa có. Bản đầu tiên được tạo ngay khi bạn sửa report.</Note>}
      </div>
      <Note>Lưu trên máy này, trong %LOCALAPPDATA%\OrcaCrystalReport\backups. Giữ bản đầu tiên và 9 bản mới nhất của mỗi report.</Note>
    </>
  )
}

export function PreviewPanel() {
  const { model, preview } = state
  return (
    <>
      <Note>Dữ liệu ở đây là giả, không lấy từ database.{model.data.filter || model.data.groupFilter ? ' Điều kiện lọc của report được bỏ qua, vì dữ liệu giả sẽ không khớp.' : ''}</Note>
      {preview!.replaced.length > 0 && (
        <>
          <Note>Các công thức sau không chạy được với dữ liệu giả hoặc trên máy này, nên chỉ hiện tên hoặc số 0:</Note>
          {preview!.replaced.map((n) => <div key={n} className="font-mono">@{n}</div>)}
        </>
      )}
    </>
  )
}

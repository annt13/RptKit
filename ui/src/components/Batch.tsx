// "Sửa nhiều file": folder, filter, changes, the dry-run table, then apply, progress, cancel, restore.
import type * as React from 'react'
import { useState, useSyncExternalStore } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, CornerLeftUp, Folder, FolderOpen, Plus, Trash2, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import * as b from '@/lib/batch'
import { batch, redraw, stale, type BatchRow, type Change, type ChangeType, type Folders, type Made, type Past } from '@/lib/batch'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Btn, Card, Line, Note, Row } from '@/components/common'
import { SchemaPicker } from '@/components/SchemaPicker'

const TYPES: [ChangeType, string][] = [
  ['replaceText', 'Tìm và thay chữ'], ['font', 'Đổi font, cỡ chữ'], ['replaceFormula', 'Tìm và thay trong công thức'],
  ['schema', 'Đổi file schema (XSD/XML)'], ['props', 'Đặt thuộc tính theo tên đối tượng']
]
const PROPS: [string, string, [string, string][] | null][] = [
  ['sup', 'Ẩn', [['true', 'Ẩn'], ['false', 'Hiện']]], ['grow', 'Tự giãn chiều cao', [['true', 'Bật'], ['false', 'Tắt']]],
  ['b', 'Chữ đậm', [['true', 'Bật'], ['false', 'Tắt']]], ['i', 'Chữ nghiêng', [['true', 'Bật'], ['false', 'Tắt']]], ['u', 'Gạch chân', [['true', 'Bật'], ['false', 'Tắt']]],
  ['al', 'Căn lề', [['1', 'Trái'], ['2', 'Giữa'], ['3', 'Phải'], ['4', 'Đều']]], ['color', 'Màu chữ', null]
]
const STATUS: Record<BatchRow['status'], [string, string]> = {
  change: ['Sẽ sửa', ''], done: ['Xong', ''], nochange: ['Không đổi', 'text-muted-foreground'], filtered: ['Không khớp', 'text-muted-foreground'],
  skip: ['Bỏ qua', 'text-warning'], error: ['Lỗi', 'text-destructive'], unopenable: ['Không mở được', 'text-destructive']
}

const Section = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <section className="flex flex-col gap-1.5 border-b px-3 py-2.5">
    <h3 className="font-semibold">{title} {hint && <span className="font-normal text-muted-foreground">{hint}</span>}</h3>
    {children}
  </section>
)
function Text({ label, value, set, ...rest }: { label: string; value: string; set: (v: string) => void } & Omit<React.ComponentProps<typeof Input>, 'value'>) {
  return <Row label={label}><Input aria-label={label} value={value} onChange={(e) => { set(e.target.value); stale() }} {...rest} /></Row>
}
function Tick({ text, on, set }: { text: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <label className="flex min-h-7 cursor-pointer items-center gap-2">
      <Checkbox checked={on} onCheckedChange={(v) => { set(v === true); stale() }} />
      <span>{text}</span>
    </label>
  )
}

function FolderPicker() {
  const [at, setAt] = useState<Folders | null>(null)
  const [error, setError] = useState('')
  const go = async (path: string) => {
    try { setError(''); setAt(await b.browse(path)) } catch (e) { setError((e as Error).message); if (!at) setAt(await b.browse('')) }
  }
  return (
    <>
      <Line className="flex-nowrap [&>button]:flex-none">
        <Input aria-label="Thư mục" placeholder="D:\BaoCao" value={batch.folder} onChange={(e) => b.setFolder(e.target.value)} />
        <Btn label="Duyệt thư mục" onClick={() => (at ? setAt(null) : go(batch.folder.trim()))}><FolderOpen />Duyệt</Btn>
      </Line>
      {error && <Note className="text-destructive">{error}</Note>}
      {at && (
        <Card>
          <div className="flex items-center gap-1">
            {at.parent !== null && <Btn label="Lên một cấp" variant="ghost" size="icon-xs" onClick={() => go(at.parent!)}><CornerLeftUp /></Btn>}
            <b className="min-w-0 flex-1 truncate font-semibold" title={at.path}>{at.path || 'Máy này'}</b>
            {at.path && <Btn label="Chọn thư mục này" variant="default" size="xs" onClick={() => { b.setFolder(at.path); setAt(null) }}>Chọn{at.reports ? ` (${at.reports} report)` : ''}</Btn>}
          </div>
          <div className="folders flex max-h-40 flex-col overflow-auto">
            {at.folders.map((f) => (
              <button key={f.path} type="button" className="flex h-6 shrink-0 items-center gap-1.5 rounded px-1.5 text-left hover:bg-accent" onClick={() => void go(f.path)}>
                <Folder className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{f.name}</span>
              </button>
            ))}
            {!at.folders.length && <Note className="px-1.5">Không có thư mục con.</Note>}
          </div>
        </Card>
      )}
    </>
  )
}

function ChangeCard({ c }: { c: Change }) {
  const set = <K extends keyof Change>(key: K) => (value: Change[K]) => { c[key] = value; stale() }
  const prop = PROPS.find(([key]) => key === c.prop)!
  return (
    <Card>
      <div className="flex items-center gap-1">
        <b className="min-w-0 flex-1 truncate font-semibold">{TYPES.find(([t]) => t === c.type)![1]}</b>
        <Btn label="Bỏ thay đổi này" variant="ghost" size="icon-xs" onClick={() => b.removeChange(c.key)}><Trash2 /></Btn>
      </div>
      {(c.type === 'replaceText' || c.type === 'replaceFormula') && (
        <>
          <Text label="Tìm" value={c.find} set={set('find')} className={cn(c.type === 'replaceFormula' && 'font-mono')} />
          <Text label="Thay bằng" value={c.replace} set={set('replace')} className={cn(c.type === 'replaceFormula' && 'font-mono')} />
          <Tick text="Phân biệt chữ hoa, chữ thường" on={c.matchCase} set={set('matchCase')} />
          <Note>{c.type === 'replaceText' ? 'Chỉ tìm trong chữ gõ sẵn của text; field nhúng trong text được giữ nguyên.' : 'Sửa công thức, điều kiện lọc, điều kiện ẩn, màu theo điều kiện và điều kiện running total. Chỗ khác có chữ cần tìm được liệt kê, không sửa. Công thức sai cú pháp sau khi thay thì không sửa.'}</Note>
        </>
      )}
      {c.type === 'font' && (
        <>
          <Text label="Font cũ" value={c.from} set={set('from')} list="fonts" placeholder="Để trống: mọi font" />
          <Text label="Font mới" value={c.name} set={set('name')} list="fonts" placeholder="Để trống: giữ nguyên" />
          <Text label="Cỡ mới" value={c.size} set={set('size')} type="number" min={1} max={200} placeholder="Giữ nguyên" />
        </>
      )}
      {c.type === 'schema' && (
        <>
          <Text label="File mới" value={c.path} set={set('path')} placeholder="D:\Schema\dulieu.xsd" />
          <SchemaPicker typed={() => c.path} onPick={set('path')} />
          <Note>Mọi bảng của report trỏ sang file này. File phải có đủ bảng và cột đang dùng.</Note>
        </>
      )}
      {c.type === 'props' && (
        <>
          <Text label="Tên" value={c.match} set={set('match')} placeholder="Text* hoặc Field12" />
          <Row label="Thuộc tính">
            <NativeSelect aria-label="Thuộc tính" value={c.prop} onChange={(e) => { c.prop = e.target.value; c.value = PROPS.find(([key]) => key === c.prop)![2]?.[0]![0] ?? '#000000'; stale() }}>
              {PROPS.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
            </NativeSelect>
          </Row>
          <Row label="Giá trị">
            {prop[2]
              ? <NativeSelect aria-label="Giá trị" value={c.value} onChange={(e) => set('value')(e.target.value)}>{prop[2].map(([v, text]) => <option key={v} value={v}>{text}</option>)}</NativeSelect>
              : <Input type="color" aria-label="Giá trị" value={c.value} onChange={(e) => set('value')(e.target.value)} />}
          </Row>
          <Note>Dấu * thay cho nhiều ký tự, ? cho một ký tự. Tên đối tượng xem ở cột trái, tab Đối tượng.</Note>
        </>
      )}
    </Card>
  )
}

function Form() {
  // Nothing may change while a run reads these settings.
  const busy = batch.starting || !!batch.run?.running
  return (
    <div className="flex w-90 shrink-0 flex-col overflow-auto border-r max-md:w-full max-md:shrink max-md:border-r-0">
      <fieldset disabled={busy} className={cn('contents', busy && '[&_section]:opacity-60')}>
      <Section title="1. Thư mục">
        <FolderPicker />
        <Tick text="Gồm cả thư mục con" on={batch.recursive} set={(v) => { batch.recursive = v }} />
        <Text label="Tên file" value={batch.pattern} set={(v) => { batch.pattern = v }} placeholder="Mọi file, hoặc BaoCao*.rpt" />
      </Section>
      <Section title="2. Chỉ những file" hint="(bỏ trống: tất cả)">
        <Text label="Có chữ" value={batch.condition.text} set={(v) => { batch.condition.text = v }} />
        <Text label="Dùng font" value={batch.condition.font} set={(v) => { batch.condition.font = v }} list="fonts" />
        <Text label="Dùng field" value={batch.condition.field} set={(v) => { batch.condition.field = v }} placeholder="Table.Field" />
      </Section>
      <Section title="3. Thay đổi">
        {batch.changes.map((c) => <ChangeCard key={c.key} c={c} />)}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="outline" aria-label="Thêm thay đổi"><Plus />Thêm thay đổi</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {TYPES.map(([type, text]) => <DropdownMenuItem key={type} onSelect={() => b.addChange(type)}>{text}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      </Section>
      <div className="flex flex-col gap-1.5 px-3 py-2.5">
        <Btn label="Chạy thử" variant="default" disabled={busy || !batch.folder.trim() || !batch.changes.length} onClick={b.dryRun} />
        <Note>{busy ? 'Đang chạy: các ô tạm khóa. Bấm Hủy ở bên kết quả nếu muốn đổi.' : 'Chạy thử chỉ đọc file và cho biết sẽ đổi gì. Chưa file nào bị sửa.'}</Note>
      </div>
      </fieldset>
    </div>
  )
}

const PROP_WORDS: Record<string, string> = { sup: 'ẩn', grow: 'tự giãn', b: 'chữ đậm', i: 'chữ nghiêng', u: 'gạch chân', al: 'căn lề', color: 'màu chữ' }
/** A change of a past batch, in words. */
function describe(c: Made) {
  if (c.type === 'replaceText' || c.type === 'replaceFormula') return `Thay "${c.find}" bằng "${c.replace}" trong ${c.type === 'replaceText' ? 'chữ' : 'công thức và điều kiện'}`
  if (c.type === 'font') return `Đổi ${c.from ? `font ${c.from}` : 'mọi font'}${c.name ? ` thành ${c.name}` : ''}${c.size ? `, cỡ ${c.size}` : ''}`
  if (c.type === 'schema') return `Đổi file schema sang ${c.path}`
  return `Đặt ${Object.entries(c.set ?? {}).map(([k, v]) => `${PROP_WORDS[k] ?? k} = ${typeof v === 'boolean' ? (v ? 'bật' : 'tắt') : JSON.stringify(v)}`).join(', ')} cho đối tượng tên "${c.match}"`
}
const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`)

function PastBatches() {
  const [drop, setDrop] = useState<string | null>(null)
  if (!batch.past.length) return null
  const what = (p: Past) => p.changes.map(describe).join('; ')
  return (
    <div className="border-t">
      <h3 className="px-3 pt-2.5 font-semibold">Các lần sửa trước</h3>
      <Note className="px-3 pb-1">Bản sao lưu đang chiếm {size(batch.usage.bytes)}. Không tự xóa; bạn có thể xóa từng lần.</Note>
      {batch.past.map((p) => (
        <div key={p.id} className="past flex flex-col border-b px-3 py-1">
          <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="shrink-0 tabular-nums">{new Date(p.at).toLocaleString('vi-VN')}</span>
            <span className="min-w-24 flex-1 truncate text-muted-foreground" title={p.folder}>{p.folder}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{p.files} file · {size(p.bytes)}</span>
            <Btn label="Khôi phục lần này" variant="outline" size="xs" onClick={() => b.checkRestore(p.id)}>Khôi phục…</Btn>
            <Btn label="Xóa bản sao lưu của lần này" variant="ghost" size="icon-xs" onClick={() => setDrop(drop === p.id ? null : p.id)}><Trash2 /></Btn>
          </div>
          <div className="truncate text-muted-foreground" title={what(p)}>{what(p)}</div>
          {drop === p.id && (
            <div className="flex flex-wrap items-center gap-1.5 py-1">
              <span className="text-warning">Xóa bản gốc của {p.files} file thì không khôi phục được lần này nữa.</span>
              <Btn label="Đồng ý xóa bản sao lưu" variant="destructive" size="xs" onClick={() => { setDrop(null); void b.forget(p.id) }}>Xóa</Btn>
              <Btn label="Không xóa" variant="outline" size="xs" onClick={() => setDrop(null)}>Thôi</Btn>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

function ResultRow({ row, pick, restoring }: { row: BatchRow; pick: boolean; restoring: boolean }) {
  const [open, setOpen] = useState(false)
  const [release, setRelease] = useState(false)
  const [word, color] = STATUS[row.status]
  const text = restoring && row.status === 'change' ? 'Sẽ khôi phục' : word
  const more = row.changes.length + row.notes.length > 0
  return (
    <div className="result border-b" data-file={row.file} data-status={row.status}>
      <div className="flex min-h-7 items-center gap-2 px-3">
        <span className="flex w-4 shrink-0 justify-center">
          {pick && row.status === 'change' && <Checkbox aria-label={`Sửa ${row.file}`} checked={!batch.without.has(row.i)}
            onCheckedChange={(v) => { if (v === true) batch.without.delete(row.i); else batch.without.add(row.i); redraw() }} />}
        </span>
        <button type="button" className="flex h-7 min-w-0 flex-1 items-center gap-1 text-left" aria-expanded={open} disabled={!more} onClick={() => setOpen(!open)}>
          {more ? (open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />) : <span className="w-3.5 shrink-0" />}
          <span className="truncate" title={row.file}>{row.file}</span>
        </button>
        {/* The reason shows without opening the row. */}
        {row.status !== 'change' && row.status !== 'done' && row.notes[0] && <span className="min-w-0 flex-[2] truncate text-muted-foreground max-lg:hidden" title={row.notes[0]}>{row.notes[0]}</span>}
        {row.count > 0 && <span className="shrink-0 text-muted-foreground tabular-nums">{row.count} thay đổi</span>}
        {(row.status === 'change' || row.status === 'done') && !!(row.skipped || row.notes.length) && <span className="shrink-0 text-warning">{row.skipped || row.notes.length} bỏ qua</span>}
        {row.held && <Btn label={`Bỏ khóa ${row.file}`} variant="outline" size="xs" onClick={() => setRelease(!release)}>Bỏ khóa…</Btn>}
        <span className={cn('w-24 shrink-0 text-right font-medium', color)}>{text}</span>
      </div>
      {row.held && release && (
        <div className="flex flex-wrap items-center gap-1.5 pr-3 pb-2 pl-9">
          <span className="min-w-0 flex-1 basis-64 text-warning">Chỉ bỏ khóa khi chắc không còn tab nào đang sửa file này (ví dụ Orca bị đóng đột ngột). Nếu tab đó còn mở, lần lưu của nó sẽ ghi đè kết quả sửa hàng loạt.</span>
          <Btn label="Đồng ý bỏ khóa" variant="destructive" size="xs" onClick={() => { setRelease(false); void b.release(row) }}>Bỏ khóa file này</Btn>
          <Btn label="Giữ khóa" variant="outline" size="xs" onClick={() => setRelease(false)}>Thôi</Btn>
        </div>
      )}
      {open && (
        <div className="flex flex-col gap-0.5 pr-3 pb-2 pl-14 break-words">
          {row.changes.map((c, i) => <div key={i}>{c}</div>)}
          {row.count > row.changes.length && row.changes.length > 0 && <Note>…và {row.count - row.changes.length} thay đổi nữa.</Note>}
          {row.notes.map((n, i) => <div key={`n${i}`} className="whitespace-pre-wrap text-warning">{n}</div>)}
        </div>
      )}
    </div>
  )
}

const PAGE = 300
const HEADINGS = { dry: ['Đang chạy thử', 'Kết quả chạy thử'], apply: ['Đang áp dụng', 'Đã áp dụng'], check: ['Đang kiểm tra', 'Sẽ khôi phục'], restore: ['Đang khôi phục', 'Đã khôi phục'] }

function Results() {
  const run = batch.run
  const [confirm, setConfirm] = useState<number | null>(null)
  // What of a long list is shown: a name to search for, one status, one page. Kept for one run.
  const [view, setView] = useState({ job: 0, name: '', status: '', page: 0 })
  if (!run) {
    return (
      <div className="results flex min-w-0 flex-1 flex-col overflow-auto max-md:flex-none max-md:overflow-visible">
        {batch.error && <Note className="border-b px-3 py-2 whitespace-pre-wrap text-destructive">{batch.error}</Note>}
        <Note className="px-3 py-3">Chọn thư mục và thay đổi ở bên trái, rồi bấm Chạy thử. Kết quả từng file hiện ở đây.</Note>
        <PastBatches />
      </div>
    )
  }
  const counts = new Map<BatchRow['status'], number>()
  for (const r of run.rows) counts.set(r.status, (counts.get(r.status) ?? 0) + 1)
  // Files with nothing to do are only counted: a folder holds thousands of them.
  const listed = run.rows.filter((r) => r.status !== 'nochange' && r.status !== 'filtered')
  const chosen = b.chosenRows().length
  const at = view.job === run.job ? view : { job: run.job, name: '', status: '', page: 0 }
  const query = at.name.trim().toLocaleLowerCase('vi')
  const found = listed.filter((r) => (!at.status || r.status === at.status) && (!query || r.file.toLocaleLowerCase('vi').includes(query)))
  const pages = Math.max(1, Math.ceil(found.length / PAGE))
  const page = Math.min(at.page, pages - 1)
  const ready = run.kind === 'dry' && !run.running
  return (
    <div className="results flex min-h-0 min-w-0 flex-1 flex-col max-md:min-h-96 max-md:flex-none">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5" role="status">
        <b className="font-semibold">{HEADINGS[run.kind][run.running ? 0 : 1]}{run.cancelled ? ' (đã hủy giữa chừng)' : ''}</b>
        <span className="text-muted-foreground tabular-nums">{run.done}/{run.total} file</span>
        {[...counts].map(([status, n]) => <span key={status} className={cn('tabular-nums', STATUS[status][1])}>{run.kind === 'check' && status === 'change' ? 'Sẽ khôi phục' : STATUS[status][0]}: {n}</span>)}
        {run.running && <Btn label="Hủy" variant="destructive" size="xs" className="ml-auto" onClick={b.cancel} />}
      </div>
      {run.running && (
        <div role="progressbar" aria-valuemax={run.total} aria-valuenow={run.done} className="h-0.5 shrink-0 bg-muted">
          <div className="h-full bg-primary transition-[width]" style={{ width: `${run.total ? (run.done / run.total) * 100 : 0}%` }} />
        </div>
      )}
      {(run.error || batch.error) && <Note className="shrink-0 border-b px-3 py-2 whitespace-pre-wrap text-destructive">{run.error || batch.error}</Note>}
      {run.kind === 'check' && run.changes && (
        <div className="max-h-24 shrink-0 overflow-auto border-b px-3 py-1.5">
          <Note>Lần sửa này đã:</Note>
          {run.changes.map((c, i) => <div key={i} className="break-words">{describe(c)}</div>)}
          <Note>File được sửa thêm sau lần đó sẽ được giữ nguyên.</Note>
        </div>
      )}
      {listed.length > 10 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-1.5">
          <Input aria-label="Lọc theo tên file" placeholder="Lọc theo tên file" className="h-7 min-w-32 flex-1" value={at.name} onChange={(e) => setView({ ...at, name: e.target.value, page: 0 })} />
          <NativeSelect aria-label="Lọc theo trạng thái" wrapperClassName="max-w-40" value={at.status} onChange={(e) => setView({ ...at, status: e.target.value, page: 0 })}>
            <option value="">Mọi trạng thái</option>
            {[...counts.keys()].filter((s) => s !== 'nochange' && s !== 'filtered').map((s) => <option key={s} value={s}>{run.kind === 'check' && s === 'change' ? 'Sẽ khôi phục' : STATUS[s][0]}</option>)}
          </NativeSelect>
          {pages > 1 && (
            <span className="flex items-center gap-1 tabular-nums">
              <Btn label="Trang trước" variant="outline" size="icon-xs" disabled={page === 0} onClick={() => setView({ ...at, page: page - 1 })}><ChevronLeft /></Btn>
              {page * PAGE + 1}–{Math.min(found.length, (page + 1) * PAGE)} / {found.length}
              <Btn label="Trang sau" variant="outline" size="icon-xs" disabled={page >= pages - 1} onClick={() => setView({ ...at, page: page + 1 })}><ChevronRight /></Btn>
            </span>
          )}
        </div>
      )}
      <div key={`${run.job}-${page}`} className="min-h-0 flex-1 overflow-auto">
        {found.slice(page * PAGE, (page + 1) * PAGE).map((r) => <ResultRow key={`${run.job}-${r.i}`} row={r} pick={ready && run.kind === 'dry'} restoring={run.kind === 'check'} />)}
        {listed.length > 0 && !found.length && <Note className="px-3 py-3">Không file nào khớp bộ lọc.</Note>}
        {!run.running && !listed.length && !run.error && <Note className="px-3 py-3">{run.kind === 'check' ? 'Không còn file nào để khôi phục.' : 'Không file nào cần sửa.'}</Note>}
      </div>
      {!run.running && (
        <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-1.5 border-t px-3 py-1.5">
          <Btn label="Xong, soạn lần khác" variant="ghost" onClick={() => { batch.run = null; batch.error = ''; redraw() }} />
          <span className="ml-auto" />
          {ready && confirm === run.job && <span className="text-warning">Sẽ ghi vào {chosen} file (bản gốc được sao lưu).</span>}
          {ready && confirm === run.job && <Btn label="Thôi" variant="outline" onClick={() => setConfirm(null)} />}
          {ready && (
            <Btn label={confirm === run.job ? `Đồng ý, sửa ${chosen} file` : `Áp dụng cho ${chosen} file`} variant="default" disabled={!chosen}
              onClick={() => { if (confirm !== run.job) return setConfirm(run.job); setConfirm(null); return b.apply() }} />
          )}
          {/* Also after a run that failed: whatever it changed can be undone. */}
          {run.kind === 'apply' && run.batchId && (run.error || run.rows.some((r) => r.status === 'done')) && (
            <Btn label="Khôi phục lần vừa sửa" variant="destructive" onClick={() => b.checkRestore(run.batchId!)}>Khôi phục lần vừa sửa…</Btn>
          )}
          {run.kind === 'check' && run.batchId && (
            <Btn label={`Đồng ý, khôi phục ${chosen} file`} variant="destructive" disabled={!chosen} onClick={() => b.restore(run.batchId!)} />
          )}
        </div>
      )}
    </div>
  )
}

export function BatchDialog() {
  useSyncExternalStore(b.subscribeBatch, b.batchVersion)
  return (
    <Dialog.Root open={batch.open} onOpenChange={(open) => { if (!open) b.closeBatch() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content aria-describedby={undefined} id="batch"
          className="fixed inset-3 z-40 flex flex-col overflow-hidden rounded-lg border bg-background text-xs text-foreground shadow-lg outline-none">
          <div className="flex h-10 shrink-0 items-center gap-2 border-b pr-1.5 pl-3">
            <Dialog.Title className="text-sm font-semibold">Sửa nhiều file</Dialog.Title>
            <span className="min-w-0 flex-1 truncate text-muted-foreground max-md:hidden">File đang có sửa chưa lưu trong editor được bỏ qua.</span>
            <span className="ml-auto" />
            <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="Đóng"><X /></Button></Dialog.Close>
          </div>
          <div className="flex min-h-0 flex-1 max-md:flex-col max-md:overflow-auto [&>div:first-child]:max-md:overflow-visible">
            <Form />
            <Results />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

// The settings of a preview with real data: the file or the connection, and the parameters. Opens under the preview toolbar.
import { useEffect, useRef, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { Popover } from 'radix-ui'
import * as core from '@/core'
import { report, state } from '@/core'
import { toBase64, type PrintInfo, type PrintParam, type RealRequest } from '@/lib/report'
import { Note, Row } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'

/** Larger files are read straight from their path, which is faster than sending them through the editor. */
const PICK_LIMIT = 8 * 1024 * 1024

type Entry = { v?: string; from?: string; to?: string }
// Kept while the editor is open so the same preview is one click away. Nothing here is stored on disk.
const typed = { file: '', picked: null as { name: string; data: string } | null, params: new Map<string, Entry>() }
core.onForget(() => { typed.file = ''; typed.picked = null; typed.params.clear() })

export function RealData({ source }: { source: 'xml' | 'db' }) {
  const open = state.ask === source
  return (
    <Popover.Root open={open} onOpenChange={(v) => { state.ask = v ? source : null; core.emit() }}>
      <Popover.Trigger asChild>
        <Button variant="outline" size="xs" aria-label="Dữ liệu và tham số" title="Dữ liệu và tham số"><SlidersHorizontal /><span className="max-md:hidden">Dữ liệu & tham số</span></Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} collisionPadding={8} aria-label="Xem trước với dữ liệu thật"
          onInteractOutside={(e) => e.preventDefault()}
          className="z-50 flex max-h-(--radix-popover-content-available-height) w-90 flex-col gap-2 overflow-auto rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-md outline-none">
          <Form source={source} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

const keyOf = (p: PrintParam) => `${p.sub ?? ''}\u0000${p.name}`

function Form({ source }: { source: 'xml' | 'db' }) {
  const [info, setInfo] = useState<PrintInfo | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState(typed.picked?.name ?? '')
  const picker = useRef<HTMLInputElement>(null)
  const logins = useRef(new Map<string, { user: string; password: string }>())
  useEffect(() => {
    let gone = false
    report.previewInfo().then((i) => { if (!gone) setInfo(i) }, (e) => { if (!gone) setError((e as Error).message) })
    return () => { gone = true }
  }, [])

  const pick = async (file: File) => {
    setError('')
    if (file.size > PICK_LIMIT) return setError(`File lớn hơn ${PICK_LIMIT / 1024 / 1024} MB. Hãy dán đường dẫn đầy đủ của file vào ô phía trên.`)
    typed.picked = { name: file.name, data: toBase64(new Uint8Array(await file.arrayBuffer())) }
    typed.file = ''
    setPicked(file.name)
  }

  const show = async () => {
    if (!info) return
    setError('')
    const params: RealRequest['params'] = info.params.map((p) => {
      const e = typed.params.get(keyOf(p)) ?? {}
      const values = p.range === 'RangeValue' ? (e.from || e.to ? [{ from: e.from ?? '', to: e.to ?? '' }] : [])
        : p.multi ? (e.v ?? '').split('\n').filter((l) => l.trim()).map((v) => ({ v }))
        // An empty text is a value; an empty number or date is not.
        : e.v !== undefined && e.v !== '' || p.kind === 'String' && !p.optional ? [{ v: e.v ?? '' }] : []
      return { name: p.name, sub: p.sub, values }
    })
    const request: RealRequest = { source, params }
    if (source === 'xml') {
      if (typed.file.trim()) request.file = typed.file
      else if (typed.picked) { request.data = typed.picked.data; request.file = typed.picked.name }
      else return setError('Hãy dán đường dẫn file XML hoặc bấm Chọn file.')
    } else request.logins = info.connections.map((c) => ({ key: c.key, user: logins.current.get(c.key)?.user ?? c.user, password: logins.current.get(c.key)?.password ?? '' }))
    setBusy(true)
    try { await core.openReal(request) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const enter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void show() } }
  return (
    <>
      <h3 className="font-semibold">{source === 'xml' ? 'Dữ liệu thật từ file XML' : 'Dữ liệu thật từ kết nối của report'}</h3>
      {source === 'xml' ? (
        <>
          <Note>File do DataSet.WriteXml ghi ra (nên kèm schema). Dữ liệu chỉ ở trên máy này và bị xóa khi đóng xem trước.</Note>
          <Input aria-label="Đường dẫn file dữ liệu" placeholder="D:\DuLieu\BaoCao.xml" defaultValue={typed.file} spellCheck={false} className="font-mono"
            onInput={(e) => { typed.file = e.currentTarget.value }} onKeyDown={enter} />
          <div className="flex items-center gap-2">
            <Button variant="outline" size="xs" onClick={() => picker.current?.click()}>Chọn file…</Button>
            <span className="min-w-0 truncate text-muted-foreground" title={picked}>{picked && !typed.file ? picked : 'hoặc dán đường dẫn ở trên'}</span>
          </div>
          <input ref={picker} type="file" accept=".xml" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pick(f) }} />
        </>
      ) : info?.connections.map((c) => (
        <div key={c.key} className="flex flex-col gap-1.5 rounded-md border p-2">
          <div className="truncate font-mono" title={`${c.server}${c.database ? ` · ${c.database}` : ''}`}>{c.server}{c.database && ` · ${c.database}`}</div>
          {c.windows ? <Note>Đăng nhập bằng tài khoản Windows.</Note> : (
            <>
              <Row label="User"><Input aria-label="User" defaultValue={logins.current.get(c.key)?.user ?? c.user} autoComplete="off" onKeyDown={enter}
                onInput={(e) => { logins.current.set(c.key, { password: logins.current.get(c.key)?.password ?? '', user: e.currentTarget.value }) }} /></Row>
              <Row label="Mật khẩu"><Input aria-label="Mật khẩu" type="password" autoComplete="off" placeholder={c.remembered ? 'đã nhớ trong phiên này' : ''} onKeyDown={enter}
                onInput={(e) => { logins.current.set(c.key, { user: logins.current.get(c.key)?.user ?? c.user, password: e.currentTarget.value }) }} /></Row>
            </>
          )}
        </div>
      ))}
      {!info && !error && <Note>Đang đọc tham số của report…</Note>}
      {info && info.params.length > 0 && <h4 className="border-t pt-2 font-semibold">Tham số</h4>}
      {info?.params.map((p) => <ParamInput key={keyOf(p)} p={p} onEnter={enter} />)}
      {error && <div role="alert" className="err max-h-40 shrink-0 overflow-auto whitespace-pre-wrap text-destructive">{error}</div>}
      <Button aria-label="Xem với dữ liệu thật" disabled={!info || busy} onClick={() => void show()}>{busy ? 'Đang tạo…' : 'Xem'}</Button>
    </>
  )
}

const TYPES = { String: 'chữ', Number: 'số', Currency: 'tiền', Boolean: 'đúng/sai', Date: 'ngày, 31/12/2024', DateTime: 'ngày giờ', Time: 'giờ, 13:30' }

function ParamInput({ p, onEnter }: { p: PrintParam; onEnter: (e: React.KeyboardEvent) => void }) {
  const key = keyOf(p)
  // The first of the parameter's own values is offered; a yes/no always shows a value.
  if (!typed.params.has(key)) typed.params.set(key, p.kind === 'Boolean' ? { v: p.values[0]?.v ?? 'true' } : { v: p.multi ? '' : p.values[0]?.v ?? '' })
  const entry = typed.params.get(key)!
  const list = p.values.length ? `values-${key}` : undefined
  const label = `${p.prompt || p.name}${p.sub ? ` (${p.sub})` : ''}`
  const input = (field: 'v' | 'from' | 'to', name: string) => <Input aria-label={name} list={list} defaultValue={entry[field] ?? ''} placeholder={TYPES[p.kind]} onInput={(e) => { entry[field] = e.currentTarget.value }} onKeyDown={onEnter} />
  return (
    <div className="flex flex-col gap-1">
      <span className="text-muted-foreground">{label}{p.optional ? ' (không bắt buộc)' : ''}</span>
      {list && <datalist id={list}>{p.values.map((x) => <option key={x.v} value={x.v}>{x.d}</option>)}</datalist>}
      {p.range === 'RangeValue' ? (
        <div className="flex gap-1">{input('from', `${label} từ`)}{input('to', `${label} đến`)}</div>
      ) : p.kind === 'Boolean' ? (
        <NativeSelect aria-label={label} defaultValue={entry.v} onChange={(e) => { entry.v = e.target.value }}><option value="true">Đúng</option><option value="false">Sai</option></NativeSelect>
      ) : p.multi ? (
        <Textarea aria-label={label} placeholder={`Mỗi dòng một giá trị (${TYPES[p.kind]})`} defaultValue={entry.v} onInput={(e) => { entry.v = e.currentTarget.value }} />
      ) : input('v', label)}
    </div>
  )
}

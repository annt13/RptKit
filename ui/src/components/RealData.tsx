// The settings of a preview with real data: the file or the connection, and the parameters. Opens under the preview toolbar.
import { useEffect, useRef, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { Popover } from 'radix-ui'
import * as core from '@/core'
import { t } from '@/i18n'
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
        <Button variant="outline" size="xs" aria-label={t().real.settings} title={t().real.settings}><SlidersHorizontal /><span className="max-md:hidden">{t().real.settingsShort}</span></Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} collisionPadding={8} aria-label={t().real.popover}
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
  // From the worker as it is, or one of the editor's own messages, read when shown.
  const [error, setError] = useState<string | { text: () => string }>('')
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
    if (file.size > PICK_LIMIT) return setError({ text: () => t().real.tooBig(PICK_LIMIT / 1024 / 1024) })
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
      else return setError({ text: () => t().real.needFile })
    } else request.logins = info.connections.map((c) => ({ key: c.key, user: logins.current.get(c.key)?.user ?? c.user, password: logins.current.get(c.key)?.password ?? '' }))
    setBusy(true)
    try { await core.openReal(request) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const enter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void show() } }
  return (
    <>
      <h3 className="font-semibold">{source === 'xml' ? t().real.fromXml : t().real.fromDb}</h3>
      {source === 'xml' ? (
        <>
          <Note>{t().real.xmlNote}</Note>
          <Input aria-label={t().real.pathLabel} placeholder={t().real.pathExample} defaultValue={typed.file} spellCheck={false} className="font-mono"
            onInput={(e) => { typed.file = e.currentTarget.value }} onKeyDown={enter} />
          <div className="flex items-center gap-2">
            <Button variant="outline" size="xs" onClick={() => picker.current?.click()}>{t().common.chooseFile}</Button>
            <span className="min-w-0 truncate text-muted-foreground" title={picked}>{picked && !typed.file ? picked : t().real.orPaste}</span>
          </div>
          <input ref={picker} type="file" accept=".xml" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pick(f) }} />
        </>
      ) : info?.connections.map((c) => (
        <div key={c.key} className="flex flex-col gap-1.5 rounded-md border p-2">
          <div className="truncate font-mono" title={`${c.server}${c.database ? ` · ${c.database}` : ''}`}>{c.server}{c.database && ` · ${c.database}`}</div>
          {c.windows ? <Note>{t().real.windowsLogin}</Note> : (
            <>
              <Row label="User"><Input aria-label="User" defaultValue={logins.current.get(c.key)?.user ?? c.user} autoComplete="off" onKeyDown={enter}
                onInput={(e) => { logins.current.set(c.key, { password: logins.current.get(c.key)?.password ?? '', user: e.currentTarget.value }) }} /></Row>
              <Row label={t().real.password}><Input aria-label={t().real.password} type="password" autoComplete="off" placeholder={c.remembered ? t().real.remembered : ''} onKeyDown={enter}
                onInput={(e) => { logins.current.set(c.key, { user: logins.current.get(c.key)?.user ?? c.user, password: e.currentTarget.value }) }} /></Row>
            </>
          )}
        </div>
      ))}
      {!info && !error && <Note>{t().real.readingParams}</Note>}
      {info && info.params.length > 0 && <h4 className="border-t pt-2 font-semibold">{t().real.params}</h4>}
      {info?.params.map((p) => <ParamInput key={keyOf(p)} p={p} onEnter={enter} />)}
      {error && <div role="alert" className="err max-h-40 shrink-0 overflow-auto whitespace-pre-wrap text-destructive">{typeof error === 'string' ? error : error.text()}</div>}
      <Button aria-label={t().real.showLabel} disabled={!info || busy} onClick={() => void show()}>{busy ? t().real.making : t().real.show}</Button>
    </>
  )
}

function ParamInput({ p, onEnter }: { p: PrintParam; onEnter: (e: React.KeyboardEvent) => void }) {
  const key = keyOf(p)
  // The first of the parameter's own values is offered; a yes/no always shows a value.
  if (!typed.params.has(key)) typed.params.set(key, p.kind === 'Boolean' ? { v: p.values[0]?.v ?? 'true' } : { v: p.multi ? '' : p.values[0]?.v ?? '' })
  const entry = typed.params.get(key)!
  const list = p.values.length ? `values-${key}` : undefined
  const label = `${p.prompt || p.name}${p.sub ? ` (${p.sub})` : ''}`
  const input = (field: 'v' | 'from' | 'to', name: string) => <Input aria-label={name} list={list} defaultValue={entry[field] ?? ''} placeholder={t().real.types[p.kind]} onInput={(e) => { entry[field] = e.currentTarget.value }} onKeyDown={onEnter} />
  return (
    <div className="flex flex-col gap-1">
      <span className="text-muted-foreground">{label}{p.optional ? ` (${t().real.optional})` : ''}</span>
      {list && <datalist id={list}>{p.values.map((x) => <option key={x.v} value={x.v}>{x.d}</option>)}</datalist>}
      {p.range === 'RangeValue' ? (
        <div className="flex gap-1">{input('from', t().real.from(label))}{input('to', t().real.to(label))}</div>
      ) : p.kind === 'Boolean' ? (
        <NativeSelect aria-label={label} defaultValue={entry.v} onChange={(e) => { entry.v = e.target.value }}><option value="true">{t().real.yes}</option><option value="false">{t().real.no}</option></NativeSelect>
      ) : p.multi ? (
        <Textarea aria-label={label} placeholder={t().real.perLine(t().real.types[p.kind])} defaultValue={entry.v} onInput={(e) => { entry.v = e.currentTarget.value }} />
      ) : input('v', label)}
    </div>
  )
}

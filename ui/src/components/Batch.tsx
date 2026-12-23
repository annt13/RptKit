// Batch edit: folder, filter, changes, the dry-run table, then apply, progress, cancel, restore.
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
import { lang, t } from '@/i18n'

const TYPES: ChangeType[] = ['replaceText', 'font', 'replaceFormula', 'schema', 'props']
/** The settable properties: key, name, choices (null: a colour). Made when drawn, for the language. */
function props(): [keyof ReturnType<typeof t>['batch']['props'], [string, string][] | null][] {
  const { on, off, hide, showIt, aligns } = t().batch
  const toggle: [string, string][] = [['true', on], ['false', off]]
  return [
    ['sup', [['true', hide], ['false', showIt]]], ['grow', toggle], ['b', toggle], ['i', toggle], ['u', toggle],
    ['al', [['1', aligns.left], ['2', aligns.center], ['3', aligns.right], ['4', aligns.justify]]], ['color', null]
  ]
}
const COLORS: Record<BatchRow['status'], string> = {
  change: '', done: '', nochange: 'text-muted-foreground', filtered: 'text-muted-foreground',
  skip: 'text-warning', error: 'text-destructive', unopenable: 'text-destructive'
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
        <Input aria-label={t().batch.folder} placeholder={t().batch.folderExample} value={batch.folder} onChange={(e) => b.setFolder(e.target.value)} />
        <Btn label={t().batch.browseLabel} onClick={() => (at ? setAt(null) : go(batch.folder.trim()))}><FolderOpen />{t().batch.browse}</Btn>
      </Line>
      {error && <Note className="text-destructive">{error}</Note>}
      {at && (
        <Card>
          <div className="flex items-center gap-1">
            {at.parent !== null && <Btn label={t().batch.up} variant="ghost" size="icon-xs" onClick={() => go(at.parent!)}><CornerLeftUp /></Btn>}
            <b className="min-w-0 flex-1 truncate font-semibold" title={at.path}>{at.path || t().batch.thisPc}</b>
            {at.path && <Btn label={t().batch.chooseThisFolder} variant="default" size="xs" onClick={() => { b.setFolder(at.path); setAt(null) }}>{t().batch.chooseFolder(at.reports)}</Btn>}
          </div>
          <div className="folders flex max-h-40 flex-col overflow-auto">
            {at.folders.map((f) => (
              <button key={f.path} type="button" className="flex h-6 shrink-0 items-center gap-1.5 rounded px-1.5 text-left hover:bg-accent" onClick={() => void go(f.path)}>
                <Folder className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{f.name}</span>
              </button>
            ))}
            {!at.folders.length && <Note className="px-1.5">{t().batch.noSubfolders}</Note>}
          </div>
        </Card>
      )}
    </>
  )
}

function ChangeCard({ c }: { c: Change }) {
  const set = <K extends keyof Change>(key: K) => (value: Change[K]) => { c[key] = value; stale() }
  const prop = props().find(([key]) => key === c.prop)!
  return (
    <Card>
      <div className="flex items-center gap-1">
        <b className="min-w-0 flex-1 truncate font-semibold">{t().batch.types[c.type]}</b>
        <Btn label={t().batch.removeChange} variant="ghost" size="icon-xs" onClick={() => b.removeChange(c.key)}><Trash2 /></Btn>
      </div>
      {(c.type === 'replaceText' || c.type === 'replaceFormula') && (
        <>
          <Text label={t().batch.find} value={c.find} set={set('find')} className={cn(c.type === 'replaceFormula' && 'font-mono')} />
          <Text label={t().batch.replaceWith} value={c.replace} set={set('replace')} className={cn(c.type === 'replaceFormula' && 'font-mono')} />
          <Tick text={t().batch.matchCase} on={c.matchCase} set={set('matchCase')} />
          <Note>{c.type === 'replaceText' ? t().batch.textHint : t().batch.formulaHint}</Note>
        </>
      )}
      {c.type === 'font' && (
        <>
          <Text label={t().batch.oldFont} value={c.from} set={set('from')} list="fonts" placeholder={t().batch.anyFont} />
          <Text label={t().batch.newFont} value={c.name} set={set('name')} list="fonts" placeholder={t().batch.sameFont} />
          <Text label={t().batch.newSize} value={c.size} set={set('size')} type="number" min={1} max={200} placeholder={t().batch.sameSize} />
        </>
      )}
      {c.type === 'schema' && (
        <>
          <Text label={t().batch.newFile} value={c.path} set={set('path')} placeholder={t().batch.schemaExample} />
          <SchemaPicker typed={() => c.path} onPick={set('path')} />
          <Note>{t().batch.schemaHint}</Note>
        </>
      )}
      {c.type === 'props' && (
        <>
          <Text label={t().common.name} value={c.match} set={set('match')} placeholder={t().batch.matchExample} />
          <Row label={t().batch.property}>
            <NativeSelect aria-label={t().batch.property} value={c.prop} onChange={(e) => { c.prop = e.target.value; c.value = props().find(([key]) => key === c.prop)![1]?.[0]![0] ?? '#000000'; stale() }}>
              {props().map(([key]) => <option key={key} value={key}>{t().batch.props[key]}</option>)}
            </NativeSelect>
          </Row>
          <Row label={t().batch.value}>
            {prop[1]
              ? <NativeSelect aria-label={t().batch.value} value={c.value} onChange={(e) => set('value')(e.target.value)}>{prop[1].map(([v, text]) => <option key={v} value={v}>{text}</option>)}</NativeSelect>
              : <Input type="color" aria-label={t().batch.value} value={c.value} onChange={(e) => set('value')(e.target.value)} />}
          </Row>
          <Note>{t().batch.wildcardHint}</Note>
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
      <Section title={t().batch.step1}>
        <FolderPicker />
        <Tick text={t().batch.subfolders} on={batch.recursive} set={(v) => { batch.recursive = v }} />
        <Text label={t().batch.fileName} value={batch.pattern} set={(v) => { batch.pattern = v }} placeholder={t().batch.fileExample} />
      </Section>
      <Section title={t().batch.step2} hint={t().batch.step2Hint}>
        <Text label={t().batch.hasText} value={batch.condition.text} set={(v) => { batch.condition.text = v }} />
        <Text label={t().batch.usesFont} value={batch.condition.font} set={(v) => { batch.condition.font = v }} list="fonts" />
        <Text label={t().batch.usesField} value={batch.condition.field} set={(v) => { batch.condition.field = v }} placeholder="Table.Field" />
      </Section>
      <Section title={t().batch.step3}>
        {batch.changes.map((c) => <ChangeCard key={c.key} c={c} />)}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="outline" aria-label={t().batch.addChange}><Plus />{t().batch.addChange}</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {TYPES.map((type) => <DropdownMenuItem key={type} onSelect={() => b.addChange(type)}>{t().batch.types[type]}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      </Section>
      <div className="flex flex-col gap-1.5 px-3 py-2.5">
        <Btn label={t().batch.dryRun} variant="default" disabled={busy || !batch.folder.trim() || !batch.changes.length} onClick={b.dryRun} />
        <Note>{busy ? t().batch.locked : t().batch.dryRunHint}</Note>
      </div>
      </fieldset>
    </div>
  )
}

/** A change of a past batch, in words. */
function describe(c: Made) {
  const words = t().batch
  if (c.type === 'replaceText' || c.type === 'replaceFormula') return words.didReplace(c.find!, c.replace!, c.type === 'replaceText')
  if (c.type === 'font') return words.didFont(c.from, c.name, c.size)
  if (c.type === 'schema') return words.didSchema(c.path!)
  return words.didSet(Object.entries(c.set ?? {}).map(([k, v]) => `${words.propWords[k] ?? k} = ${typeof v === 'boolean' ? (v ? words.wordOn : words.wordOff) : JSON.stringify(v)}`).join(', '), c.match!)
}
const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`)

function PastBatches() {
  const [drop, setDrop] = useState<string | null>(null)
  if (!batch.past.length) return null
  const what = (p: Past) => p.changes.map(describe).join('; ')
  return (
    <div className="border-t">
      <h3 className="px-3 pt-2.5 font-semibold">{t().batch.past}</h3>
      <Note className="px-3 pb-1">{t().batch.usage(size(batch.usage.bytes))}</Note>
      {batch.past.map((p) => (
        <div key={p.id} className="past flex flex-col border-b px-3 py-1">
          <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="shrink-0 tabular-nums">{new Date(p.at).toLocaleString(lang() === 'vi' ? 'vi-VN' : 'en-GB')}</span>
            <span className="min-w-24 flex-1 truncate text-muted-foreground" title={p.folder}>{p.folder}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{t().batch.files(p.files)} · {size(p.bytes)}</span>
            <Btn label={t().batch.restoreThisLabel} variant="outline" size="xs" onClick={() => b.checkRestore(p.id)}>{t().batch.restoreEllipsis}</Btn>
            <Btn label={t().batch.dropBackupLabel} variant="ghost" size="icon-xs" onClick={() => setDrop(drop === p.id ? null : p.id)}><Trash2 /></Btn>
          </div>
          <div className="truncate text-muted-foreground" title={what(p)}>{what(p)}</div>
          {drop === p.id && (
            <div className="flex flex-wrap items-center gap-1.5 py-1">
              <span className="text-warning">{t().batch.dropWarning(p.files)}</span>
              <Btn label={t().batch.confirmDrop} variant="destructive" size="xs" onClick={() => { setDrop(null); void b.forget(p.id) }}>{t().common.remove}</Btn>
              <Btn label={t().batch.dontDrop} variant="outline" size="xs" onClick={() => setDrop(null)}>{t().common.keep}</Btn>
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
  const color = COLORS[row.status]
  const text = restoring && row.status === 'change' ? t().batch.willRestore : t().batch.status[row.status]
  const notes = row.released ? [t().batch.unlocked] : row.notes
  const more = row.changes.length + notes.length > 0
  return (
    <div className="result border-b" data-file={row.file} data-status={row.status}>
      <div className="flex min-h-7 items-center gap-2 px-3">
        <span className="flex w-4 shrink-0 justify-center">
          {pick && row.status === 'change' && <Checkbox aria-label={t().batch.pickFile(row.file)} checked={!batch.without.has(row.i)}
            onCheckedChange={(v) => { if (v === true) batch.without.delete(row.i); else batch.without.add(row.i); redraw() }} />}
        </span>
        <button type="button" className="flex h-7 min-w-0 flex-1 items-center gap-1 text-left" aria-expanded={open} disabled={!more} onClick={() => setOpen(!open)}>
          {more ? (open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />) : <span className="w-3.5 shrink-0" />}
          <span className="truncate" title={row.file}>{row.file}</span>
        </button>
        {/* The reason shows without opening the row. */}
        {row.status !== 'change' && row.status !== 'done' && notes[0] && <span className="min-w-0 flex-[2] truncate text-muted-foreground max-lg:hidden" title={notes[0]}>{notes[0]}</span>}
        {row.count > 0 && <span className="shrink-0 text-muted-foreground tabular-nums">{t().batch.changes(row.count)}</span>}
        {(row.status === 'change' || row.status === 'done') && !!(row.skipped || notes.length) && <span className="shrink-0 text-warning">{t().batch.skipped(row.skipped || notes.length)}</span>}
        {row.held && <Btn label={t().batch.unlockLabel(row.file)} variant="outline" size="xs" onClick={() => setRelease(!release)}>{t().batch.unlockEllipsis}</Btn>}
        <span className={cn('w-24 shrink-0 text-right font-medium', color)}>{text}</span>
      </div>
      {row.held && release && (
        <div className="flex flex-wrap items-center gap-1.5 pr-3 pb-2 pl-9">
          <span className="min-w-0 flex-1 basis-64 text-warning">{t().batch.unlockWarning}</span>
          <Btn label={t().batch.confirmUnlock} variant="destructive" size="xs" onClick={() => { setRelease(false); void b.release(row) }}>{t().batch.unlockThis}</Btn>
          <Btn label={t().batch.keepLock} variant="outline" size="xs" onClick={() => setRelease(false)}>{t().common.keep}</Btn>
        </div>
      )}
      {open && (
        <div className="flex flex-col gap-0.5 pr-3 pb-2 pl-14 break-words">
          {row.changes.map((c, i) => <div key={i}>{c}</div>)}
          {row.count > row.changes.length && row.changes.length > 0 && <Note>{t().batch.moreChanges(row.count - row.changes.length)}</Note>}
          {notes.map((n, i) => <div key={`n${i}`} className="whitespace-pre-wrap text-warning">{n}</div>)}
        </div>
      )}
    </div>
  )
}

const PAGE = 300

function Results() {
  const run = batch.run
  const [confirm, setConfirm] = useState<number | null>(null)
  // What of a long list is shown: a name to search for, one status, one page. Kept for one run.
  const [view, setView] = useState({ job: 0, name: '', status: '', page: 0 })
  const error = batch.outdated ? t().batch.settingsChanged : batch.error
  if (!run) {
    return (
      <div className="results flex min-w-0 flex-1 flex-col overflow-auto max-md:flex-none max-md:overflow-visible">
        {error && <Note className="border-b px-3 py-2 whitespace-pre-wrap text-destructive">{error}</Note>}
        <Note className="px-3 py-3">{t().batch.start}</Note>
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
  const runError = run.gone ? t().batch.restarted : run.error
  return (
    <div className="results flex min-h-0 min-w-0 flex-1 flex-col max-md:min-h-96 max-md:flex-none">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5" role="status">
        <b className="font-semibold">{t().batch.headings[run.kind][run.running ? 0 : 1]}{run.cancelled ? t().batch.cancelled : ''}</b>
        <span className="text-muted-foreground tabular-nums">{run.done}/{run.total} file</span>
        {[...counts].map(([status, n]) => <span key={status} className={cn('tabular-nums', COLORS[status])}>{run.kind === 'check' && status === 'change' ? t().batch.willRestore : t().batch.status[status]}: {n}</span>)}
        {run.running && <Btn label={t().common.cancel} variant="destructive" size="xs" className="ml-auto" onClick={b.cancel} />}
      </div>
      {run.running && (
        <div role="progressbar" aria-valuemax={run.total} aria-valuenow={run.done} className="h-0.5 shrink-0 bg-muted">
          <div className="h-full bg-primary transition-[width]" style={{ width: `${run.total ? (run.done / run.total) * 100 : 0}%` }} />
        </div>
      )}
      {(runError || error) && <Note className="shrink-0 border-b px-3 py-2 whitespace-pre-wrap text-destructive">{runError || error}</Note>}
      {run.kind === 'check' && run.changes && (
        <div className="max-h-24 shrink-0 overflow-auto border-b px-3 py-1.5">
          <Note>{t().batch.did}</Note>
          {run.changes.map((c, i) => <div key={i} className="break-words">{describe(c)}</div>)}
          <Note>{t().batch.laterKept}</Note>
        </div>
      )}
      {listed.length > 10 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-1.5">
          <Input aria-label={t().batch.filterName} placeholder={t().batch.filterName} className="h-7 min-w-32 flex-1" value={at.name} onChange={(e) => setView({ ...at, name: e.target.value, page: 0 })} />
          <NativeSelect aria-label={t().batch.filterStatus} wrapperClassName="max-w-40" value={at.status} onChange={(e) => setView({ ...at, status: e.target.value, page: 0 })}>
            <option value="">{t().batch.anyStatus}</option>
            {[...counts.keys()].filter((s) => s !== 'nochange' && s !== 'filtered').map((s) => <option key={s} value={s}>{run.kind === 'check' && s === 'change' ? t().batch.willRestore : t().batch.status[s]}</option>)}
          </NativeSelect>
          {pages > 1 && (
            <span className="flex items-center gap-1 tabular-nums">
              <Btn label={t().batch.previousPage} variant="outline" size="icon-xs" disabled={page === 0} onClick={() => setView({ ...at, page: page - 1 })}><ChevronLeft /></Btn>
              {page * PAGE + 1}–{Math.min(found.length, (page + 1) * PAGE)} / {found.length}
              <Btn label={t().batch.nextPage} variant="outline" size="icon-xs" disabled={page >= pages - 1} onClick={() => setView({ ...at, page: page + 1 })}><ChevronRight /></Btn>
            </span>
          )}
        </div>
      )}
      <div key={`${run.job}-${page}`} className="min-h-0 flex-1 overflow-auto">
        {found.slice(page * PAGE, (page + 1) * PAGE).map((r) => <ResultRow key={`${run.job}-${r.i}`} row={r} pick={ready && run.kind === 'dry'} restoring={run.kind === 'check'} />)}
        {listed.length > 0 && !found.length && <Note className="px-3 py-3">{t().batch.noMatch}</Note>}
        {!run.running && !listed.length && !runError && <Note className="px-3 py-3">{run.kind === 'check' ? t().batch.nothingToRestore : t().batch.nothingToChange}</Note>}
      </div>
      {!run.running && (
        <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-1.5 border-t px-3 py-1.5">
          <Btn label={t().batch.again} variant="ghost" onClick={() => { batch.run = null; batch.error = ''; batch.outdated = false; redraw() }} />
          <span className="ml-auto" />
          {ready && confirm === run.job && <span className="text-warning">{t().batch.willWrite(chosen)}</span>}
          {ready && confirm === run.job && <Btn label={t().common.keep} variant="outline" onClick={() => setConfirm(null)} />}
          {ready && (
            <Btn label={confirm === run.job ? t().batch.confirmApply(chosen) : t().batch.applyTo(chosen)} variant="default" disabled={!chosen}
              onClick={() => { if (confirm !== run.job) return setConfirm(run.job); setConfirm(null); return b.apply() }} />
          )}
          {/* Also after a run that failed: whatever it changed can be undone. */}
          {run.kind === 'apply' && run.batchId && (runError || run.rows.some((r) => r.status === 'done')) && (
            <Btn label={t().batch.restoreLastLabel} variant="destructive" onClick={() => b.checkRestore(run.batchId!)}>{t().batch.restoreLast}</Btn>
          )}
          {run.kind === 'check' && run.batchId && (
            <Btn label={t().batch.confirmRestore(chosen)} variant="destructive" disabled={!chosen} onClick={() => b.restore(run.batchId!)} />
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
            <Dialog.Title className="text-sm font-semibold">{t().batch.title}</Dialog.Title>
            <span className="min-w-0 flex-1 truncate text-muted-foreground max-md:hidden">{t().batch.unsavedSkipped}</span>
            <span className="ml-auto" />
            <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label={t().batch.close}><X /></Button></Dialog.Close>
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

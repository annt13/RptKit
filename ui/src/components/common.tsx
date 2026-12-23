import * as React from 'react'
import { useCallback, useRef, useState, useSyncExternalStore } from 'react'
import { getVersion, state, subscribe } from '@/core'
import { cn } from '@/lib/utils'
import { Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { NativeSelect } from '@/components/ui/native-select'
import { Toggle } from '@/components/ui/toggle'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { complete } from '@/lib/complete'
import { t } from '@/i18n'

/** Re-renders the caller whenever the editor state changes. */
export const useEditor = () => useSyncExternalStore(subscribe, getVersion)

type BtnProps = Omit<React.ComponentProps<typeof Button>, 'onClick'> & { label: string; onClick: () => unknown }
/** A button whose accessible name and tooltip is `label`; the visible text may be shorter. */
export function Btn({ label, onClick, children, ...rest }: BtnProps) {
  return <Button aria-label={label} title={label} onClick={() => void onClick()} {...rest}>{children ?? label}</Button>
}
export function Mini(props: BtnProps) {
  return <Btn size="xs" {...props} className={cn('mini px-1.5', props.className)} />
}
/** One choice in a `Segments` strip that shows whether it is on. */
export function Flag({ label, on, onClick, children, disabled, className }: { label: string; on: boolean; onClick: () => unknown; children: React.ReactNode; disabled?: boolean; className?: string }) {
  return (
    <Toggle size="xs" aria-label={label} title={label} pressed={on} disabled={disabled} onPressedChange={() => void onClick()}
      className={cn('min-w-0 flex-1 rounded-[5px] text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-sm', className)}>{children}</Toggle>
  )
}
export const Segments = ({ children }: { children: React.ReactNode }) => <div className="flex min-w-0 gap-0.5 rounded-md bg-muted p-0.5">{children}</div>
/** A part of a panel under a small heading. */
export const Block = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="flex flex-col gap-1.5 border-t px-3 py-2.5">
    <h3 className="flex h-5 items-center font-semibold text-muted-foreground">{title}</h3>
    {children}
  </section>
)
/** What a panel is about, with its actions at the right. */
export const Head = ({ kind, name, children }: { kind: string; name: string; children?: React.ReactNode }) => (
  <div className="flex h-10 shrink-0 items-center gap-1.5 pr-1.5 pl-3">
    <span className="shrink-0 text-muted-foreground">{kind}</span>
    <b className="min-w-0 flex-1 truncate font-semibold" title={name}>{name}</b>
    {children}
  </div>
)

export const Note = ({ children, className }: { children: React.ReactNode; className?: string }) =>
  <div className={cn('muted text-muted-foreground', className)}>{children}</div>
export const Line = ({ children, className }: { children: React.ReactNode; className?: string }) =>
  <div className={cn('line flex flex-wrap items-center gap-1 [&>button]:flex-1', className)}>{children}</div>
export const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="row grid grid-cols-[76px_minmax(0,1fr)] items-center gap-1.5">
    <span className="muted text-muted-foreground">{label}</span>
    {children}
  </label>
)
export const Title = ({ children }: { children: React.ReactNode }) => <b className="truncate font-semibold">{children}</b>
export const Card = ({ children, className }: { children: React.ReactNode; className?: string }) =>
  <div className={cn('card flex flex-col gap-1.5 rounded-md border bg-card p-2', className)}>{children}</div>

/** Ticks at once, like a native checkbox, and falls back to the report's value if the edit fails. */
export function Check({ text, value, set, disabled }: { text: string; value: boolean | 'indeterminate'; set: (v: boolean) => unknown; disabled?: boolean }) {
  const [on, setOn] = useState(value)
  const latest = useRef(value)
  latest.current = value
  React.useEffect(() => setOn(value), [value])
  return (
    <label className="flex min-h-7 cursor-pointer items-center gap-2">
      <Checkbox checked={on} disabled={disabled} onCheckedChange={(v) => {
        setOn(v === true)
        void Promise.resolve(set(v === true)).finally(() => setOn(latest.current))
      }} />
      <span>{text}</span>
    </label>
  )
}

/** Hands the value over on the element's own `change` event: after typing (on Enter or leaving
 *  the box), a click on the arrows, or closing the colour picker; never once per keystroke. */
function useCommit<T extends HTMLInputElement | HTMLTextAreaElement>(commit: (v: string) => unknown) {
  const latest = useRef(commit)
  latest.current = commit
  return useCallback((el: T | null) => { if (el) el.onchange = () => void latest.current(el.value) }, [])
}

type FieldProps = Omit<React.ComponentProps<'input'>, 'value' | 'defaultValue' | 'ref'> & { value: string; commit: (v: string) => unknown }
/** A text box that shows `value` and reports what was typed once, when it is done. */
export function Field({ value, commit, ...rest }: FieldProps) {
  return <Input key={value} defaultValue={value} ref={useCommit<HTMLInputElement>(commit)} {...rest} />
}
export function NumberField({ value, set, step = .1, ...rest }: { value: number | undefined; set: (v: number) => unknown; step?: number } & Omit<React.ComponentProps<'input'>, 'value' | 'step'>) {
  return <Field type="number" step={String(step)} value={value === undefined ? '' : String(+value.toFixed(2))} {...rest}
    commit={(v) => { if (v !== '' && Number.isFinite(+v)) return set(+v) }} />
}
/** The name of the setting sits inside its box, before the value. */
export function NumberIn({ label, wide, ...rest }: { label: string; wide?: boolean } & React.ComponentProps<typeof NumberField>) {
  return (
    <label className="relative block min-w-0">
      <span className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-muted-foreground">{label}</span>
      <NumberField {...rest} aria-label={label} placeholder={rest.value === undefined ? t().common.mixed : ''} className={cn('tabular-nums', wide ? 'pl-11' : 'pl-7')} />
    </label>
  )
}
/** undefined: the chosen objects differ. null: no colour. */
export function ColorField({ label, value, set }: { label: string; value: string | null | undefined; set: (v: string) => unknown }) {
  const v = value ?? '#ffffff'
  return (
    <label title={label} className="relative flex h-7 min-w-0 items-center gap-1.5 rounded-md border border-input bg-background px-1.5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/40 hover:bg-accent">
      <span className="size-4 shrink-0 rounded-sm border" style={{ background: value ?? 'linear-gradient(to top right, transparent 46%, #dc2626 46% 54%, transparent 54%)' }} />
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="ml-auto truncate tabular-nums">{value === undefined ? t().common.other : value ?? t().common.noColor}</span>
      <input type="color" key={v} aria-label={label} defaultValue={v} ref={useCommit<HTMLInputElement>(set)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
    </label>
  )
}
export function SmallText({ value, set, size = 4 }: { value: string | undefined; set: (v: string) => unknown; size?: number }) {
  return <Field value={value ?? ''} placeholder={value === undefined ? '…' : ''} commit={set} style={{ width: `${size + 3}ch` }} className="flex-none px-1.5" />
}
export function TextBox({ value, commit, ...rest }: Omit<React.ComponentProps<'textarea'>, 'value' | 'defaultValue' | 'ref'> & { value: string; commit: (v: string) => unknown }) {
  return <Textarea key={value} defaultValue={value} ref={useCommit<HTMLTextAreaElement>(commit)} {...rest} />
}

/** A native select; a value it does not list shows as `other` ("Multiple values" when undefined). */
export function Select({ options, value, set, other, className, ...rest }: {
  options: [number, string][]; value: number | undefined; set: (v: number) => unknown; other?: string; className?: string
} & Omit<React.ComponentProps<'select'>, 'value' | 'defaultValue'>) {
  const known = value !== undefined && options.some(([v]) => v === value)
  return (
    <NativeSelect key={known ? String(value) : ''} defaultValue={known ? String(value) : ''} className={className}
      onChange={(e) => { if (e.target.value !== '') void set(+e.target.value) }} {...rest}>
      {!known && <option value="" hidden>{other ?? (value === undefined ? t().common.manyValues : t().common.other)}</option>}
      {options.map(([v, text]) => <option key={v} value={String(v)}>{text}</option>)}
    </NativeSelect>
  )
}

const opened = new Set<string>(['filter', 'sort', 'group', 'number', 'date'])
/** A part of the side panel that opens on click and stays open while the panel redraws. */
export function Group({ id, title, sum, children }: { id: string; title: string; sum?: React.ReactNode; children: React.ReactNode }) {
  const [, force] = useState(0)
  return (
    <Accordion type="multiple" data-group={title} value={opened.has(id) ? [id] : []}
      onValueChange={(v) => { if (v.length) opened.add(id); else opened.delete(id); force((n) => n + 1) }}>
      <AccordionItem value={id}>
        <AccordionTrigger sum={sum}>{title}</AccordionTrigger>
        <AccordionContent forceMount>{children}</AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}

/** Unapplied text gets these two buttons; text that is already in the report needs none. */
export function Unsaved({ onUndo, onApply, disabled }: { onUndo: () => unknown; onApply: () => unknown; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-warning"><span className="size-1.5 shrink-0 rounded-full bg-current" /><span className="truncate">{t().common.unapplied}</span></span>
      <Btn variant="ghost" className="px-2" label={t().common.revert} onClick={onUndo} />
      <Btn variant="default" label={t().common.applyKey} onClick={onApply} disabled={disabled}>{t().common.apply}</Btn>
    </div>
  )
}

/** A search box over a list; draws at most 300 rows so huge schemas stay quick. */
export function SearchList<T>({ items, noun, text, render, heading, query = '', onQuery, action, hint }: {
  items: T[]; noun: 'field' | 'object' | 'formula'; text: (t: T) => string; render: (t: T) => React.ReactNode
  /** Rows that follow each other with the same heading stand under it once. */
  heading?: (t: T) => string
  query?: string; onQuery?: (q: string) => void; action?: React.ReactNode; hint?: string
}) {
  const [q, setQ] = useState(query)
  const words = t().search[noun]
  const needle = q.trim().toLocaleLowerCase('vi')
  const hits = needle ? items.filter((t) => text(t).toLocaleLowerCase('vi').includes(needle)) : items
  let last = ''
  return (
    <>
      <div className="flex shrink-0 items-center gap-1 p-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" placeholder={words.placeholder(items.length)} value={q} className="pl-7" onChange={(e) => { setQ(e.target.value); onQuery?.(e.target.value) }} />
        </div>
        {action}
      </div>
      {hint && <Note className="shrink-0 px-4 pb-1.5 text-pretty">{hint}</Note>}
      <div className="list flex min-h-24 flex-1 flex-col gap-1 overflow-auto px-2 pb-2">
        {hits.slice(0, 300).map((t, i) => {
          const h = heading?.(t) ?? '', first = h !== last
          last = h
          return first ? <React.Fragment key={`h${i}`}><div className="shrink-0 px-2 pt-2 font-semibold text-muted-foreground">{h}</div>{render(t)}</React.Fragment> : render(t)
        })}
        {!hits.length && <Note className="px-2 py-4 text-center">{needle ? words.noMatch(q.trim()) : words.empty}</Note>}
        {hits.length > 300 && <Note className="px-2">{words.more(hits.length - 300)}</Note>}
      </div>
    </>
  )
}
export const itemClass = (on: boolean) =>
  cn('item flex h-7 shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 hover:bg-accent hover:text-accent-foreground [&>svg]:size-3.5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground', on && 'on bg-secondary font-medium text-secondary-foreground')

/** A formula box with suggestions: fields after "{", functions after two letters. */
export function CodeArea({ defaultValue, onKeyDown, onInput, areaRef, className, ...rest }: {
  defaultValue: string; onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void; onInput?: (v: string) => void
  areaRef?: React.Ref<HTMLTextAreaElement>; className?: string
} & Omit<React.ComponentProps<'textarea'>, 'defaultValue' | 'onKeyDown' | 'onInput' | 'ref'>) {
  const area = useRef<HTMLTextAreaElement | null>(null)
  const [pop, setPop] = useState<{ items: { text: string; hint: string }[]; at: number; start: number } | null>(null)
  const list = useRef<HTMLDivElement>(null)
  React.useEffect(() => { list.current?.children[pop?.at ?? 0]?.scrollIntoView({ block: 'nearest' }) }, [pop])
  const accept = (i: number) => {
    const el = area.current, item = pop?.items[i]
    if (!el || !item || !pop) return
    el.setRangeText(item.text, pop.start, el.selectionStart, 'end')
    setPop(null)
    el.focus()
    onInput?.(el.value)
  }
  const setRef = (el: HTMLTextAreaElement | null) => {
    area.current = el
    if (typeof areaRef === 'function') areaRef(el)
    else if (areaRef) (areaRef as React.RefObject<HTMLTextAreaElement | null>).current = el
  }
  return (
    <div className="ac relative">
      <Textarea ref={setRef} defaultValue={defaultValue} spellCheck={false} className={cn('code font-mono whitespace-pre', className)} {...rest}
        onInput={(e) => {
          const el = e.currentTarget
          const found = complete(el.value.slice(0, el.selectionStart), state.model ? () => namesOf() : () => [])
          setPop(found.items.length ? { ...found, at: 0 } : null)
          onInput?.(el.value)
        }}
        onBlur={() => setPop(null)}
        onKeyDown={(e) => {
          if (pop?.items.length) {
            const n = pop.items.length
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setPop({ ...pop, at: (pop.at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n }); return }
            if ((e.key === 'Enter' && !e.ctrlKey) || e.key === 'Tab') { e.preventDefault(); accept(pop.at); return }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPop(null); return }
          }
          onKeyDown?.(e)
        }} />
      {pop && (
        <div ref={list} role="listbox" className="pop absolute inset-x-0 top-full z-30 mt-1 max-h-44 overflow-auto rounded-md border bg-popover p-1 font-mono text-popover-foreground shadow-md">
          {pop.items.map((item, i) => (
            <div key={item.hint} role="option" aria-selected={i === pop.at} className={cn('item truncate rounded px-1.5 py-0.5', i === pop.at && 'on bg-accent text-accent-foreground')}
              onPointerDown={(e) => { e.preventDefault(); accept(i) }}>{item.hint}</div>
          ))}
        </div>
      )}
    </div>
  )
}
const namesOf = () => [...state.model.fields.map((f) => f.ds), ...state.model.formulas.map((f) => `{@${f.name}}`)]

/** Runs a handler on Ctrl+Enter. */
export const ctrlEnter = (fn: () => unknown) => (e: React.KeyboardEvent) => {
  if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); void fn() }
}

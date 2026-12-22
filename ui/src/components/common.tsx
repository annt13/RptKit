import * as React from 'react'
import { useCallback, useRef, useState, useSyncExternalStore } from 'react'
import { getVersion, state, subscribe } from '@/core'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { NativeSelect } from '@/components/ui/native-select'
import { Toggle } from '@/components/ui/toggle'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { complete } from '@/lib/complete'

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
/** A button that shows whether its setting is on. */
export function Flag({ label, on, onClick, children, disabled, className }: { label: string; on: boolean; onClick: () => unknown; children: React.ReactNode; disabled?: boolean; className?: string }) {
  return (
    <Toggle variant="outline" size="xs" aria-label={label} title={label} pressed={on} disabled={disabled} onPressedChange={() => void onClick()}
      className={cn('flex-1 data-[state=on]:border-ring', className)}>{children}</Toggle>
  )
}

export const Note = ({ children, className }: { children: React.ReactNode; className?: string }) =>
  <div className={cn('muted text-muted-foreground', className)}>{children}</div>
export const Line = ({ children, className }: { children: React.ReactNode; className?: string }) =>
  <div className={cn('line flex flex-wrap items-center gap-1 [&>button]:flex-1', className)}>{children}</div>
export const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="row grid grid-cols-[72px_minmax(0,1fr)] items-center gap-1.5">
    <span className="muted text-muted-foreground">{label}</span>
    {children}
  </label>
)
export const Title = ({ children }: { children: React.ReactNode }) => <b className="truncate text-[13px] font-semibold">{children}</b>
export const Card = ({ children, className }: { children: React.ReactNode; className?: string }) =>
  <div className={cn('card flex flex-col gap-1.5 rounded-md border bg-card p-2', className)}>{children}</div>

/** Ticks at once, like a native checkbox, and falls back to the report's value if the edit fails. */
export function Check({ text, value, set, disabled }: { text: string; value: boolean | 'indeterminate'; set: (v: boolean) => unknown; disabled?: boolean }) {
  const [on, setOn] = useState(value)
  const latest = useRef(value)
  latest.current = value
  React.useEffect(() => setOn(value), [value])
  return (
    <label className="flex cursor-pointer items-center gap-2 py-0.5">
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
export function ColorField({ value, set }: { value: string | null | undefined; set: (v: string) => unknown }) {
  const v = value ?? '#ffffff'
  return <input type="color" key={v} defaultValue={v} ref={useCommit<HTMLInputElement>(set)}
    className="h-7 w-full cursor-pointer rounded-md border border-input bg-background p-0.5" />
}
export function SmallText({ value, set, size = 4 }: { value: string | undefined; set: (v: string) => unknown; size?: number }) {
  return <Field value={value ?? ''} placeholder={value === undefined ? '…' : ''} commit={set} style={{ width: `${size + 3}ch` }} className="flex-none px-1.5" />
}
export function TextBox({ value, commit, ...rest }: Omit<React.ComponentProps<'textarea'>, 'value' | 'defaultValue' | 'ref'> & { value: string; commit: (v: string) => unknown }) {
  return <Textarea key={value} defaultValue={value} ref={useCommit<HTMLTextAreaElement>(commit)} {...rest} />
}

/** A native select; a value it does not list shows as `other` ("Nhiều giá trị" when undefined). */
export function Select({ options, value, set, other, className, ...rest }: {
  options: [number, string][]; value: number | undefined; set: (v: number) => unknown; other?: string; className?: string
} & Omit<React.ComponentProps<'select'>, 'value' | 'defaultValue'>) {
  const known = value !== undefined && options.some(([v]) => v === value)
  return (
    <NativeSelect key={known ? String(value) : ''} defaultValue={known ? String(value) : ''} className={className}
      onChange={(e) => { if (e.target.value !== '') void set(+e.target.value) }} {...rest}>
      {!known && <option value="" hidden>{other ?? (value === undefined ? 'Nhiều giá trị' : 'Khác')}</option>}
      {options.map(([v, text]) => <option key={v} value={String(v)}>{text}</option>)}
    </NativeSelect>
  )
}

const opened = new Set<string>(['Điều kiện lọc'])
/** A part of the side panel that opens on click and stays open while the panel redraws. */
export function Group({ title, children }: { title: string; children: React.ReactNode }) {
  const [, force] = useState(0)
  return (
    <Accordion type="multiple" data-group={title} value={opened.has(title) ? [title] : []}
      onValueChange={(v) => { if (v.length) opened.add(title); else opened.delete(title); force((n) => n + 1) }}>
      <AccordionItem value={title}>
        <AccordionTrigger>{title}</AccordionTrigger>
        <AccordionContent forceMount>{children}</AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}

/** A search box over a list; draws at most 300 rows so huge schemas stay quick. */
export function SearchList<T>({ items, text, render, query = '', onQuery }: {
  items: T[]; text: (t: T) => string; render: (t: T) => React.ReactNode; query?: string; onQuery?: (q: string) => void
}) {
  const [q, setQ] = useState(query)
  const needle = q.trim().toLocaleLowerCase('vi')
  const hits = needle ? items.filter((t) => text(t).toLocaleLowerCase('vi').includes(needle)) : items
  return (
    <>
      <Input type="search" placeholder={`Tìm trong ${items.length} mục…`} value={q} onChange={(e) => { setQ(e.target.value); onQuery?.(e.target.value) }} />
      <div className="list -mx-1 min-h-24 flex-1 overflow-auto">
        {hits.slice(0, 300).map(render)}
        {hits.length > 300 && <Note className="px-1">Còn {hits.length - 300} mục, hãy gõ để lọc.</Note>}
      </div>
    </>
  )
}
export const itemClass = (on: boolean) =>
  cn('item flex-none cursor-pointer truncate rounded px-1.5 py-1 hover:bg-accent hover:text-accent-foreground', on && 'on bg-accent text-accent-foreground')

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

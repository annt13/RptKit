import type * as React from 'react'
import { useLayoutEffect, useRef } from 'react'
import * as core from '@/core'
import { state, selected, type PanelId } from '@/core'
import { cn } from '@/lib/utils'
import { t } from '@/i18n'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PropsPanel } from '@/components/panels/Props'
import { BackupsPanel, FieldsPanel, FormulasPanel, ObjectsPanel, PreviewPanel } from '@/components/panels/Lists'
import { DataPanel } from '@/components/panels/Data'

/** Drag to resize, drag well past the smallest width to close, double-click for the usual width. */
function Resizer({ id, right, label }: { id: PanelId; right: boolean; label: string }) {
  const { width } = core.panels[id]
  const drag = useRef<{ x: number; from: number; to: number } | null>(null)
  const put = (w: number) => document.getElementById('app')!.style.setProperty(`--${id}`, `${w}px`)
  const shown = (el: HTMLElement) => el.parentElement!.getBoundingClientRect().width
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const from = shown(e.currentTarget)
    drag.current = { x: e.clientX, from, to: from }
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    d.to = d.from + (e.clientX - d.x) * (right ? -1 : 1)
    // Straight to CSS: React would compare every panel row on each move.
    put(core.fitPanel(id, d.to))
  }
  const end = () => {
    const d = drag.current
    drag.current = null
    if (!d || d.to === d.from) return
    // React skips a style it thinks unchanged, so put its own value back first.
    put(width)
    if (d.to < core.PANEL[id].min - 80) core.setOpen(id, false)
    else core.setWidth(id, d.to)
  }
  const key = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0
    if (!step) return
    // The editor would nudge the selected objects with the same key.
    e.preventDefault(); e.stopPropagation()
    core.setWidth(id, shown(e.currentTarget) + (right ? -step : step))
  }
  return (
    <div role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0} data-resizer={id}
      aria-valuenow={width} aria-valuemin={core.PANEL[id].min} aria-valuemax={core.PANEL.max}
      title={t().side.resize}
      className={cn('absolute inset-y-0 z-10 w-1.5 cursor-col-resize touch-none border-l-2 border-transparent outline-none transition-colors hover:border-ring focus-visible:border-ring active:border-ring',
        // Always just right of the border, where neither side has its scrollbar.
        right ? 'left-0' : '-right-1.5')}
      // Otherwise the browser may take it for dragging selected text, and cut the resize short.
      onMouseDown={(e) => { e.preventDefault(); e.currentTarget.focus() }}
      onPointerDown={down} onPointerMove={move} onPointerUp={end} onLostPointerCapture={end} onKeyDown={key}
      onDoubleClick={() => core.setWidth(id, core.PANEL[id].usual)} />
  )
}

/** Closed means hidden, not removed: a half-written formula survives. */
function Panel({ id, label, resize, tabs, bodyId, children }: { id: PanelId; label: string; resize: string; tabs: React.ReactNode; bodyId: string; children: React.ReactNode }) {
  const body = useRef<HTMLDivElement>(null)
  // A read-only file: every box shows its value but takes no input (search boxes still work).
  useLayoutEffect(() => {
    if (state.readOnly) body.current?.querySelectorAll<HTMLInputElement>('input:not([type=search]),textarea,select').forEach((el) => { el.disabled = true })
  })
  const right = (id === 'detail') !== core.panels.swapped
  return (
    <aside id={`${id}-panel`} aria-label={label} style={{ width: `min(var(--${id}), var(--room))` }}
      className={cn('relative flex min-h-0 shrink-0 flex-col bg-background', right ? 'border-l' : 'border-r', !core.isOpen(id) && 'hidden',
        // In a narrow tab it lies over the page.
        'max-md:absolute max-md:inset-y-0 max-md:z-20 max-md:shadow-lg', right ? 'max-md:right-0' : 'max-md:left-0')}>
      <Resizer id={id} right={right} label={resize} />
      <div className="shrink-0 border-b px-3">{tabs}</div>
      <div id={bodyId} ref={body} className={cn('flex min-h-0 flex-1 flex-col overflow-auto', state.busy && 'busy pointer-events-none opacity-60')}>
        {state.model ? children : !state.failed && (
          <div aria-hidden className="flex flex-col gap-3 p-3">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-7 animate-pulse rounded-md bg-muted" />)}</div>
        )}
      </div>
    </aside>
  )
}

export function ListPanel() {
  const lists = [['fields', t().side.fields], ['objects', t().side.objects], ['formulas', t().side.formulas]] as const
  return (
    <Panel id="list" bodyId="list-body" label={t().side.lists} resize={t().side.listWidth} tabs={
      <Tabs value={state.list} onValueChange={(v) => core.setList(v as core.ListTab)}>
        <TabsList id="list-tabs">{lists.map(([id, text]) => <TabsTrigger key={id} value={id}>{text}</TabsTrigger>)}</TabsList>
      </Tabs>
    }>
      {state.list === 'fields' ? <FieldsPanel /> : state.list === 'objects' ? <ObjectsPanel /> : <FormulasPanel />}
    </Panel>
  )
}

export function DetailPanel() {
  const { tab, preview, model } = state
  const details = [['props', t().side.props], ['data', t().side.data], ['backups', t().side.backups]] as const
  return (
    <Panel id="detail" bodyId="body" label={t().side.details} resize={t().side.detailWidth} tabs={preview
      ? <div id="tabs" className="flex h-9 items-center font-semibold">{t().side.preview}</div>
      : (
        <Tabs value={tab} onValueChange={(v) => core.setTab(v as core.Tab)}>
          {/* Backups are asked for on the toolbar; their tab shows only while they do. */}
          <TabsList id="tabs">{details.filter(([id]) => id !== 'backups' || tab === id).map(([id, text]) => <TabsTrigger key={id} value={id}>{text}</TabsTrigger>)}</TabsList>
        </Tabs>
      )}>
      {preview ? <PreviewPanel />
        // A new selection starts a fresh form, so nothing typed for the last one carries over.
        : tab === 'props' ? <PropsPanel key={[...selected].join('\u0000') + '\u0001' + (state.section ?? '')} />
        : tab === 'data' ? <DataPanel key={model?.scope ?? ''} />
        : <BackupsPanel />}
    </Panel>
  )
}

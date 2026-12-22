import { useLayoutEffect, useRef } from 'react'
import * as core from '@/core'
import { state, selected } from '@/core'
import { cn } from '@/lib/utils'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PropsPanel } from '@/components/panels/Props'
import { BackupsPanel, FieldsPanel, FormulasPanel, ObjectsPanel, PreviewPanel } from '@/components/panels/Lists'
import { DataPanel } from '@/components/panels/Data'

const TABS = [['props', 'Thuộc tính'], ['objects', 'Đối tượng'], ['fields', 'Field'], ['formulas', 'Công thức'], ['data', 'Dữ liệu']] as const

function Panel() {
  switch (state.tab) {
    // A new selection starts a fresh form, so nothing typed for the last one carries over.
    case 'props': return <PropsPanel key={[...selected].join('\u0000') + '\u0001' + (state.section ?? '')} />
    case 'objects': return <ObjectsPanel />
    case 'fields': return <FieldsPanel />
    case 'formulas': return <FormulasPanel />
    case 'data': return <DataPanel key={state.model.scope ?? ''} />
    case 'backups': return <BackupsPanel />
  }
}

export function Side() {
  const body = useRef<HTMLDivElement>(null)
  // A read-only file: every box shows its value but takes no input (search boxes still work).
  useLayoutEffect(() => {
    if (state.readOnly) body.current?.querySelectorAll<HTMLInputElement>('input:not([type=search]),textarea,select').forEach((el) => { el.disabled = true })
  })
  if (!state.model) return <div id="side" className="border-l" />
  return (
    <div id="side" className="flex min-h-0 flex-col border-l bg-background">
      <div className="border-b px-2 py-1.5">
        {state.preview
          ? <div id="tabs" className="flex h-7 items-center px-1 font-semibold">Xem trước</div>
          : (
            <Tabs value={state.tab} onValueChange={(v) => core.setTab(v as core.Tab)}>
              <TabsList id="tabs">{TABS.map(([id, text]) => <TabsTrigger key={id} value={id}>{text}</TabsTrigger>)}</TabsList>
            </Tabs>
          )}
      </div>
      <div id="body" ref={body} className={cn('flex flex-1 flex-col gap-2 overflow-auto p-2.5', state.busy && 'busy pointer-events-none opacity-60')}>
        {state.preview ? <PreviewPanel /> : <Panel />}
      </div>
    </div>
  )
}

import type * as React from 'react'
import { FileX2 } from 'lucide-react'
import * as core from '@/core'
import { state, view } from '@/core'
import { t } from '@/i18n'
import { Btn, useEditor } from '@/components/common'
import { Toolbar, Toast } from '@/components/Toolbar'
import { StatusBar } from '@/components/StatusBar'
import { DetailPanel, ListPanel } from '@/components/Side'
import { BatchDialog } from '@/components/Batch'
import { TooltipProvider } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

const FONTS = ['Times New Roman', 'Arial', 'Tahoma', 'Calibri', 'Verdana', 'Courier New', '.VnTime', 'VNI-Times']

/** Lies over the empty design surface until there is a report to draw. */
function Waiting() {
  if (state.model) return null
  if (!state.failed) {
    return (
      <div aria-hidden className="absolute inset-0 overflow-hidden bg-muted p-4 pl-29">
        <div className="flex h-96 max-w-3xl flex-col gap-3 border bg-white p-8">
          {['w-1/3', 'mx-auto w-1/2', 'w-full', 'w-full', 'w-2/3'].map((w, i) => <div key={i} className={cn('h-6 animate-pulse rounded bg-neutral-100', w)} />)}
        </div>
      </div>
    )
  }
  return (
    <div className="absolute inset-0 grid place-items-center overflow-auto bg-muted p-6">
      <div className="err flex max-w-sm flex-col items-center gap-2 text-center">
        <FileX2 className="size-6 text-muted-foreground" />
        <b className="text-sm font-semibold">{t().app.openFailed}</b>
        <p className="break-words whitespace-pre-wrap text-muted-foreground">{state.failed}</p>
        <Btn label={t().app.retry} variant="default" className="mt-2" onClick={core.openAgain} />
      </div>
    </div>
  )
}

export function App() {
  useEditor()
  const { list, detail, swapped } = core.panels
  return (
    <TooltipProvider>
      {/* Orca's page has elements of its own in the body, so the layout lives in one box. */}
      <div id="app" style={{ '--list': `${list.width}px`, '--detail': `${detail.width}px`, '--room': core.roomCss() } as React.CSSProperties}
        className="fixed inset-0 flex flex-col bg-background text-foreground">
        <Toolbar />
        <div className={cn('relative flex min-h-0 flex-1', swapped && 'flex-row-reverse')}>
          <ListPanel />
          {/* The design surface is drawn by core.ts; React only gives it its place. */}
          <div className="relative flex min-w-0 flex-1">
            <div className="contents" ref={(el) => { if (el && view.parentElement !== el) el.append(view) }} />
            <Waiting />
          </div>
          <DetailPanel />
        </div>
        <StatusBar />
      </div>
      <BatchDialog />
      <Toast />
      <datalist id="fonts">{FONTS.map((f) => <option key={f} value={f} />)}</datalist>
    </TooltipProvider>
  )
}

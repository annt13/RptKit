import { useEditor } from '@/components/common'
import { Toolbar, Toast } from '@/components/Toolbar'
import { Side } from '@/components/Side'
import { TooltipProvider } from '@/components/ui/tooltip'
import { view } from '@/core'

const FONTS = ['Times New Roman', 'Arial', 'Tahoma', 'Calibri', 'Verdana', 'Courier New', '.VnTime', 'VNI-Times']

export function App() {
  useEditor()
  return (
    <TooltipProvider>
      {/* Orca's page has elements of its own in the body, so the layout lives in one box. */}
      <div id="app" className="fixed inset-0 grid grid-cols-[minmax(0,1fr)_288px] grid-rows-[auto_minmax(0,1fr)] bg-background text-foreground">
        <Toolbar />
        {/* The design surface is drawn by core.ts; React only gives it its place. */}
        <div className="contents" ref={(el) => { if (el && view.parentElement !== el) el.append(view) }} />
        <Side />
      </div>
      <Toast />
      <datalist id="fonts">{FONTS.map((f) => <option key={f} value={f} />)}</datalist>
    </TooltipProvider>
  )
}

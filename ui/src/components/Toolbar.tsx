import * as React from 'react'
import { useRef } from 'react'
import {
  ArrowLeft, ArrowLeftRight, ClipboardPaste, Copy, Eye, FileDown, Files, History, ImagePlus, Keyboard, Minus, Moon, MoveHorizontal, PanelLeft, PanelRight, Redo2, RefreshCw,
  Grid3x3, Search, Square, SquareDashed, Sun, Type, Undo2, ZoomIn, ZoomOut
} from 'lucide-react'
import { Popover } from 'radix-ui'
import * as core from '@/core'
import { openBatch } from '@/lib/batch'
import { selected, state, type PanelId } from '@/core'
import { lang, t } from '@/i18n'
import { cn } from '@/lib/utils'
import { RealData } from '@/components/RealData'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Separator } from '@/components/ui/separator'
import { Toggle } from '@/components/ui/toggle'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** A button with a tooltip. The span keeps the tooltip working while the button is disabled. */
export function Tool({ label, onClick, disabled, children, text, variant = 'ghost', small, className }: {
  label: string; onClick: () => unknown; disabled?: boolean; children?: React.ReactNode; text?: React.ReactNode
  variant?: React.ComponentProps<typeof Button>['variant']; small?: boolean; className?: string
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0">
          <Button variant={variant} size={text ? (small ? 'xs' : 'sm') : small ? 'icon-xs' : 'icon'} aria-label={label} disabled={disabled}
            className={cn(!text && "[&_svg:not([class*='size-'])]:size-4", className)} onClick={() => void onClick()}>
            {children}{text}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
export const Gap = () => <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-4" />

/** Opens and closes the panel on that side of the window. */
function PanelToggle({ side }: { side: 'left' | 'right' }) {
  const id: PanelId = (side === 'left') !== core.panels.swapped ? 'list' : 'detail'
  const open = core.isOpen(id)
  const Icon = side === 'left' ? PanelLeft : PanelRight
  const name = id === 'list' ? t().toolbar.fieldColumn : t().toolbar.propsColumn
  const key = id === 'list' ? 'Ctrl+Shift+\\' : 'Ctrl+\\'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0">
          <Toggle aria-label={name[0]!.toUpperCase() + name.slice(1)} pressed={open} disabled={id === 'list' && !!state.preview}
            onPressedChange={() => core.togglePanel(id)} className="[&_svg:not([class*='size-'])]:size-4"><Icon /></Toggle>
        </span>
      </TooltipTrigger>
      <TooltipContent>{(open ? t().toolbar.closeColumn : t().toolbar.openColumn)(name, key)}</TooltipContent>
    </Tooltip>
  )
}

/** Light or dark for this editor alone; Orca keeps its own. */
function ThemeButton() {
  const dark = core.shownTheme() === 'dark'
  return <Tool label={dark ? t().toolbar.toLight : t().toolbar.toDark} onClick={() => core.setTheme(dark ? 'light' : 'dark')}>{dark ? <Sun /> : <Moon />}</Tool>
}
/** Shows the language in use; a click changes to the other one. */
const LangButton = () => <Tool label={t().toolbar.otherLang} onClick={core.switchLang} text={lang().toUpperCase()} className="w-7 px-0" />
const FitButton = () => <Tool label={t().toolbar.fitWidth} onClick={core.fitWidth} disabled={!state.model} className="max-md:hidden"><MoveHorizontal /></Tool>

const Zoom = () => (
  <>
    <Tool label={t().toolbar.zoomOut} onClick={() => core.setZoom(state.zoom - .1)}><ZoomOut /></Tool>
    <Tool label={t().toolbar.zoomReset} onClick={() => core.setZoom(1)} text={`${Math.round(state.zoom * 100)}%`} className="w-11 px-0 tabular-nums" />
    <Tool label={t().toolbar.zoomIn} onClick={() => core.setZoom(state.zoom + .1)}><ZoomIn /></Tool>
  </>
)

/** An on/off aid of the design surface: an icon, with what it does in the tooltip. */
function Aid({ label, hint, pressed, onToggle, children }: { label: string; hint: string; pressed: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0">
          <Toggle aria-label={label} pressed={pressed} onPressedChange={onToggle} className="[&_svg:not([class*='size-'])]:size-4">{children}</Toggle>
        </span>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  )
}

function KeysButton() {
  return (
    <Popover.Root>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex shrink-0 max-md:hidden">
            <Popover.Trigger asChild><Button variant="ghost" size="icon" aria-label={t().toolbar.shortcuts} className="[&_svg:not([class*='size-'])]:size-4"><Keyboard /></Button></Popover.Trigger>
          </span>
        </TooltipTrigger>
        <TooltipContent>{t().toolbar.shortcuts}</TooltipContent>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={4} collisionPadding={8} aria-label={t().toolbar.shortcuts}
          className="z-50 max-h-(--radix-popover-content-available-height) w-80 overflow-auto rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-md outline-none animate-in fade-in-0 zoom-in-95">
          <h3 className="mb-1.5 font-semibold">{t().toolbar.shortcuts}</h3>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5">
            {t().toolbar.keys.map(([what, keys]) => <React.Fragment key={what}><dt className="text-muted-foreground">{what}</dt><dd className="text-right">{keys}</dd></React.Fragment>)}
          </dl>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function PreviewTools() {
  const { rows, source } = state.preview!
  const real = state.ask ?? (source === 'fake' ? null : source)
  const hasDb = state.model.data.tables.length > 0 && state.model.data.tables.every((x) => !x.xml)
  return (
    <>
      <Tool label={t().toolbar.backToEditKey} onClick={core.closePreview} text={t().toolbar.backToEdit} variant="outline"><ArrowLeft /></Tool>
      <Gap />
      <NativeSelect title={t().toolbar.previewData} aria-label={t().toolbar.previewData} wrapperClassName="flex-none w-32" value={real ?? 'fake'}
        onChange={(e) => {
          const v = e.target.value as core.DataSource
          if (v !== 'fake') { state.ask = v; core.emit(); return }
          state.ask = null
          if (source !== 'fake') void core.openPreview(rows)
          else core.emit()
        }}>
        <option value="fake">{t().toolbar.fakeData}</option>
        <option value="xml">{t().toolbar.xmlData}</option>
        {hasDb && <option value="db">{t().toolbar.dbData}</option>}
      </NativeSelect>
      {real ? <RealData source={real} /> : (
        <NativeSelect title={t().toolbar.fakeRows} aria-label={t().toolbar.fakeRows} wrapperClassName="flex-none w-24" key={rows} defaultValue={String(rows)}
          onChange={(e) => void core.openPreview(+e.target.value)}>
          {[1, 5, 20, 50, 200].map((n) => <option key={n} value={String(n)}>{t().toolbar.rows(n)}</option>)}
        </NativeSelect>
      )}
      <Tool label={t().toolbar.remake} onClick={core.refreshPreview} text={<span className="max-md:hidden">{t().toolbar.refresh}</span>}><RefreshCw /></Tool>
      <Tool label={t().toolbar.savePreview} onClick={core.savePdf} disabled={!orca.files} text={t().toolbar.savePdf}><FileDown /></Tool>
      <span className="ml-auto" />
      <Zoom />
      <FitButton />
    </>
  )
}

function EditTools() {
  const picker = useRef<HTMLInputElement>(null)
  const { model, readOnly } = state
  const off = !model
  return (
    <>
      {model && model.scope !== null && (
        <>
          <Tool label={t().toolbar.backToMain} onClick={() => core.enter(null)} text={t().toolbar.mainReport} variant="outline"><ArrowLeft /></Tool>
          <span className="crumb max-w-48 min-w-0 truncate px-1.5 font-semibold" title={t().toolbar.editingSub(model.scope)}>{model.scope}</span>
          <Gap />
        </>
      )}
      <Tool label={t().toolbar.undo} onClick={core.undo} disabled={readOnly || !model?.canUndo}><Undo2 /></Tool>
      <Tool label={t().toolbar.redo} onClick={core.redo} disabled={readOnly || !model?.canRedo}><Redo2 /></Tool>
      <Gap />
      <Tool label={t().toolbar.copy} onClick={() => core.copy()} disabled={off || !selected.size} className="max-md:hidden"><Copy /></Tool>
      <Tool label={t().toolbar.paste} onClick={core.paste} disabled={off || readOnly} className="max-md:hidden"><ClipboardPaste /></Tool>
      <span className="flex items-center max-md:hidden"><Gap /></span>
      <Tool label={t().toolbar.addText} onClick={() => core.addHere()} disabled={off || readOnly}><Type /></Tool>
      <Tool label={t().toolbar.addLine} onClick={() => core.addShape('line')} disabled={off || readOnly}><Minus /></Tool>
      <Tool label={t().toolbar.addBox} onClick={() => core.addShape('box')} disabled={off || readOnly}><Square /></Tool>
      <Tool label={t().toolbar.addPicture} onClick={() => picker.current?.click()} disabled={off || readOnly}><ImagePlus /></Tool>
      <input ref={picker} type="file" accept=".png,.jpg,.jpeg,.bmp,.tif,.tiff" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void core.addPicture(f) }} />
      <div className="relative ml-auto max-w-48 min-w-9 flex-1 basis-9">
        <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input ref={(el) => { core.refs.find = el }} type="search" disabled={off} aria-label={t().toolbar.findLabel} title={t().toolbar.findTitle} placeholder={t().toolbar.findPlaceholder} className="pl-7"
          onInput={core.resetFind}
          onKeyDown={(e) => { if (e.key === 'Enter') core.findNext(e.currentTarget.value, e.shiftKey) }} />
      </div>
      <Aid label={t().toolbar.snap} hint={t().toolbar.snapHint(state.snap)} pressed={state.snap} onToggle={core.toggleSnap}><Grid3x3 /></Aid>
      <Aid label={t().toolbar.frames} hint={state.frames ? t().toolbar.framesOn : t().toolbar.framesOff} pressed={state.frames} onToggle={core.toggleFrames}><SquareDashed /></Aid>
      <Gap />
      <Zoom />
      <FitButton />
      <Gap />
      <Tool label={t().toolbar.backups} onClick={() => core.setTab('backups')} disabled={off}
        variant={core.isOpen('detail') && state.tab === 'backups' ? 'secondary' : 'ghost'}><History /></Tool>
      <Tool label={t().toolbar.previewFake} onClick={() => core.openPreview(5)} disabled={off} text={<span className="max-[560px]:hidden">{t().toolbar.preview}</span>} variant="default" className="mx-1 px-2.5"><Eye /></Tool>
    </>
  )
}

export function Toolbar() {
  return (
    // One row where it fits; in a narrow tab the tools go on to a second row rather than past the edge.
    <header id="bar" className="flex min-h-10 shrink-0 flex-wrap items-center gap-0.5 border-b px-1.5 py-1">
      <PanelToggle side="left" />
      <Gap />
      {state.preview ? <PreviewTools /> : <EditTools />}
      {!state.preview && <Tool label={t().toolbar.batch} onClick={openBatch} text={<span className="max-xl:hidden">{t().toolbar.batch}</span>}><Files /></Tool>}
      {!state.preview && <KeysButton />}
      <ThemeButton />
      <LangButton />
      <Tool label={t().toolbar.swap} onClick={core.swapPanels}><ArrowLeftRight /></Tool>
      <PanelToggle side="right" />
    </header>
  )
}

export function Toast() {
  return (
    <div id="toast" role="alert"
      className={cn('fixed bottom-11 left-3.5 z-50 max-w-[60%] rounded-lg border border-destructive/60 bg-popover px-3 py-2 whitespace-pre-wrap text-popover-foreground shadow-lg',
        'animate-in fade-in-0 slide-in-from-bottom-2', !state.toast && 'hidden')}>
      {state.toast}
    </div>
  )
}

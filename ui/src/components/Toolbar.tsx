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
  const name = id === 'list' ? 'cột Field' : 'cột Thuộc tính'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0">
          <Toggle aria-label={name[0]!.toUpperCase() + name.slice(1)} pressed={open} disabled={id === 'list' && !!state.preview}
            onPressedChange={() => core.togglePanel(id)} className="[&_svg:not([class*='size-'])]:size-4"><Icon /></Toggle>
        </span>
      </TooltipTrigger>
      <TooltipContent>{open ? 'Đóng' : 'Mở'} {name} ({id === 'list' ? 'Ctrl+Shift+\\' : 'Ctrl+\\'})</TooltipContent>
    </Tooltip>
  )
}

/** Light or dark for this editor alone; Orca keeps its own. */
function ThemeButton() {
  const dark = core.shownTheme() === 'dark'
  return <Tool label={dark ? 'Chuyển sang sáng' : 'Chuyển sang tối'} onClick={() => core.setTheme(dark ? 'light' : 'dark')}>{dark ? <Sun /> : <Moon />}</Tool>
}
const FitButton = () => <Tool label="Vừa chiều rộng trang" onClick={core.fitWidth} disabled={!state.model} className="max-md:hidden"><MoveHorizontal /></Tool>

const Zoom = () => (
  <>
    <Tool label="Thu nhỏ" onClick={() => core.setZoom(state.zoom - .1)}><ZoomOut /></Tool>
    <Tool label="Về 100%" onClick={() => core.setZoom(1)} text={`${Math.round(state.zoom * 100)}%`} className="w-11 px-0 tabular-nums" />
    <Tool label="Phóng to (Ctrl+lăn chuột)" onClick={() => core.setZoom(state.zoom + .1)}><ZoomIn /></Tool>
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

const KEYS: [string, string][] = [
  ['Lưu', 'Ctrl+S'], ['Hoàn tác / Làm lại', 'Ctrl+Z / Ctrl+Y'],
  ['Chép / Cắt / Dán', 'Ctrl+C / X / V'], ['Nhân đôi', 'Ctrl+D'], ['Xóa', 'Delete'],
  ['Chọn tất cả', 'Ctrl+A'], ['Chọn thêm', 'Shift hoặc Ctrl+bấm'], ['Bỏ chọn', 'Esc'],
  ['Sửa chữ', 'F2 hoặc bấm đúp'], ['Nhích / nhích xa', 'Mũi tên / Shift+mũi tên'], ['Tắt bám lưới tạm thời', 'Giữ Alt khi kéo'],
  ['Tìm', 'Ctrl+F'], ['Phóng to, thu nhỏ', 'Ctrl+lăn chuột'], ['Cột Field', 'Ctrl+Shift+\\'], ['Cột Thuộc tính', 'Ctrl+\\']
]
function KeysButton() {
  return (
    <Popover.Root>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex shrink-0 max-md:hidden">
            <Popover.Trigger asChild><Button variant="ghost" size="icon" aria-label="Phím tắt" className="[&_svg:not([class*='size-'])]:size-4"><Keyboard /></Button></Popover.Trigger>
          </span>
        </TooltipTrigger>
        <TooltipContent>Phím tắt</TooltipContent>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={4} collisionPadding={8} aria-label="Phím tắt"
          className="z-50 max-h-(--radix-popover-content-available-height) w-80 overflow-auto rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-md outline-none animate-in fade-in-0 zoom-in-95">
          <h3 className="mb-1.5 font-semibold">Phím tắt</h3>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5">
            {KEYS.map(([what, keys]) => <React.Fragment key={what}><dt className="text-muted-foreground">{what}</dt><dd className="text-right">{keys}</dd></React.Fragment>)}
          </dl>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function PreviewTools() {
  const { rows, source } = state.preview!
  const real = state.ask ?? (source === 'fake' ? null : source)
  const hasDb = state.model.data.tables.length > 0 && state.model.data.tables.every((t) => !t.xml)
  return (
    <>
      <Tool label="Quay lại sửa (Esc)" onClick={core.closePreview} text="Quay lại sửa" variant="outline"><ArrowLeft /></Tool>
      <Gap />
      <NativeSelect title="Dữ liệu xem trước" aria-label="Dữ liệu xem trước" wrapperClassName="flex-none w-32" value={real ?? 'fake'}
        onChange={(e) => {
          const v = e.target.value as core.DataSource
          if (v !== 'fake') { state.ask = v; core.emit(); return }
          state.ask = null
          if (source !== 'fake') void core.openPreview(rows)
          else core.emit()
        }}>
        <option value="fake">Dữ liệu giả</option>
        <option value="xml">File XML (thật)</option>
        {hasDb && <option value="db">Kết nối report (thật)</option>}
      </NativeSelect>
      {real ? <RealData source={real} /> : (
        <NativeSelect title="Số dòng dữ liệu giả" aria-label="Số dòng dữ liệu giả" wrapperClassName="flex-none w-24" key={rows} defaultValue={String(rows)}
          onChange={(e) => void core.openPreview(+e.target.value)}>
          {[1, 5, 20, 50, 200].map((n) => <option key={n} value={String(n)}>{n} dòng</option>)}
        </NativeSelect>
      )}
      <Tool label="Tạo lại" onClick={core.refreshPreview} text={<span className="max-md:hidden">Làm mới</span>}><RefreshCw /></Tool>
      <Tool label="Lưu bản xem trước" onClick={core.savePdf} disabled={!orca.files} text="Lưu PDF"><FileDown /></Tool>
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
          <Tool label="Quay lại report chính" onClick={() => core.enter(null)} text="Report chính" variant="outline"><ArrowLeft /></Tool>
          <span className="crumb max-w-48 min-w-0 truncate px-1.5 font-semibold" title={`Đang sửa subreport ${model.scope}`}>{model.scope}</span>
          <Gap />
        </>
      )}
      <Tool label="Hoàn tác (Ctrl+Z)" onClick={core.undo} disabled={readOnly || !model?.canUndo}><Undo2 /></Tool>
      <Tool label="Làm lại (Ctrl+Y)" onClick={core.redo} disabled={readOnly || !model?.canRedo}><Redo2 /></Tool>
      <Gap />
      <Tool label="Chép (Ctrl+C)" onClick={() => core.copy()} disabled={off || !selected.size} className="max-md:hidden"><Copy /></Tool>
      <Tool label="Dán (Ctrl+V)" onClick={core.paste} disabled={off || readOnly} className="max-md:hidden"><ClipboardPaste /></Tool>
      <span className="flex items-center max-md:hidden"><Gap /></span>
      <Tool label="Thêm text" onClick={() => core.addHere()} disabled={off || readOnly}><Type /></Tool>
      <Tool label="Thêm đường kẻ" onClick={() => core.addShape('line')} disabled={off || readOnly}><Minus /></Tool>
      <Tool label="Thêm khung" onClick={() => core.addShape('box')} disabled={off || readOnly}><Square /></Tool>
      <Tool label="Chèn hình hoặc logo (PNG, JPG, BMP)" onClick={() => picker.current?.click()} disabled={off || readOnly}><ImagePlus /></Tool>
      <input ref={picker} type="file" accept=".png,.jpg,.jpeg,.bmp,.tif,.tiff" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void core.addPicture(f) }} />
      <div className="relative ml-auto max-w-48 min-w-9 flex-1 basis-9">
        <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input ref={(el) => { core.refs.find = el }} type="search" disabled={off} aria-label="Tìm text, field" title="Tìm text, field (Ctrl+F)" placeholder="Tìm (Ctrl+F)" className="pl-7"
          onInput={core.resetFind}
          onKeyDown={(e) => { if (e.key === 'Enter') core.findNext(e.currentTarget.value, e.shiftKey) }} />
      </div>
      <Aid label="Bám lưới (giữ Alt để tắt tạm)" hint={`Bám lưới ${state.snap ? 'đang bật' : 'đang tắt'} · giữ Alt để tắt tạm khi kéo`} pressed={state.snap} onToggle={core.toggleSnap}><Grid3x3 /></Aid>
      <Aid label="Khung đối tượng" hint={state.frames ? 'Đang hiện khung đối tượng' : 'Đang ẩn khung, rê chuột vào đối tượng để thấy'} pressed={state.frames} onToggle={core.toggleFrames}><SquareDashed /></Aid>
      <Gap />
      <Zoom />
      <FitButton />
      <Gap />
      <Tool label="Các bản trước khi sửa" onClick={() => core.setTab('backups')} disabled={off}
        variant={core.isOpen('detail') && state.tab === 'backups' ? 'secondary' : 'ghost'}><History /></Tool>
      <Tool label="Xem bản in với dữ liệu giả" onClick={() => core.openPreview(5)} disabled={off} text={<span className="max-[560px]:hidden">Xem trước</span>} variant="default" className="mx-1 px-2.5"><Eye /></Tool>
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
      {!state.preview && <Tool label="Sửa nhiều file" onClick={openBatch} text={<span className="max-xl:hidden">Sửa nhiều file</span>}><Files /></Tool>}
      {!state.preview && <KeysButton />}
      <ThemeButton />
      <Tool label="Đổi chỗ hai cột trái và phải" onClick={core.swapPanels}><ArrowLeftRight /></Tool>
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

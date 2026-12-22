import * as React from 'react'
import { useRef } from 'react'
import {
  AlignEndVertical, AlignHorizontalSpaceAround, AlignStartHorizontal, AlignStartVertical, AlignVerticalSpaceAround, ArrowLeft,
  CopyPlus, Eye, FileDown, Grid3x3, History, ImagePlus, Minus, MoveHorizontal, MoveVertical, Redo2, RefreshCw, Search, Square,
  Moon, Sun, Trash2, Type, Undo2, ZoomIn, ZoomOut
} from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import * as core from '@/core'
import { state, selected } from '@/core'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Separator } from '@/components/ui/separator'
import { Toggle } from '@/components/ui/toggle'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** An icon button with a tooltip. The span keeps the tooltip working while the button is disabled. */
function Tool({ label, onClick, disabled, children, text, variant = 'ghost' }: {
  label: string; onClick: () => unknown; disabled?: boolean; children?: React.ReactNode; text?: string
  variant?: React.ComponentProps<typeof Button>['variant']
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <Button variant={variant} size={text ? 'sm' : 'icon'} aria-label={label} disabled={disabled} onClick={() => void onClick()}>
            {children}{text}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
const Gap = () => <Separator orientation="vertical" className="mx-1" />

function Zoom() {
  return (
    <div className="flex items-center">
      <Tool label="Thu nhỏ" onClick={() => core.setZoom(state.zoom - .1)}><ZoomOut /></Tool>
      <Tool label="Về 100%" onClick={() => core.setZoom(1)} text={`${Math.round(state.zoom * 100)}%`} />
      <Tool label="Phóng to (Ctrl+lăn chuột)" onClick={() => core.setZoom(state.zoom + .1)}><ZoomIn /></Tool>
    </div>
  )
}
const Status = () => <span id="status" className="ml-auto truncate pl-2 text-muted-foreground">{state.status}</span>

/** Light or dark for this editor only; Orca's own theme is left alone. */
function ThemeSwitch() {
  const dark = core.shownTheme() === 'dark'
  const label = dark ? 'Đang tối · bấm để chuyển sang sáng' : 'Đang sáng · bấm để chuyển sang tối'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <label className="flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-muted-foreground hover:bg-accent">
          <Sun className={cn('size-3.5', !dark && 'text-foreground')} />
          <Switch aria-label="Giao diện tối" checked={dark} onCheckedChange={(on) => core.setTheme(on ? 'dark' : 'light')} />
          <Moon className={cn('size-3.5', dark && 'text-foreground')} />
        </label>
      </TooltipTrigger>
      <TooltipContent>{label}{core.theme ? '' : '\n(hiện đang theo Orca)'}</TooltipContent>
    </Tooltip>
  )
}

function PreviewBar() {
  const rows = state.preview!.rows
  return (
    <>
      <Tool label="Quay lại sửa (Esc)" onClick={core.closePreview} text="Quay lại sửa" variant="outline"><ArrowLeft /></Tool>
      <Gap />
      <NativeSelect title="Số dòng dữ liệu giả" aria-label="Số dòng dữ liệu giả" wrapperClassName="flex-none w-24" key={rows} defaultValue={String(rows)}
        onChange={(e) => void core.openPreview(+e.target.value)}>
        {[1, 5, 20, 50, 200].map((n) => <option key={n} value={String(n)}>{n} dòng</option>)}
      </NativeSelect>
      <Tool label="Tạo lại" onClick={() => core.openPreview(rows)} text="Làm mới"><RefreshCw /></Tool>
      <Tool label="Lưu bản xem trước" onClick={core.savePdf} disabled={!orca.files} text="Lưu PDF"><FileDown /></Tool>
      <Gap />
      <Zoom />
      <ThemeSwitch />
      <Status />
    </>
  )
}

export function Toolbar() {
  const picker = useRef<HTMLInputElement>(null)
  const { model, readOnly } = state
  if (!model) return <div id="bar" className="col-span-2 flex h-10 items-center border-b px-2"><Status /></div>
  const none = readOnly || !selected.size
  const several = readOnly || selected.size < 2
  return (
    <div id="bar" className="col-span-2 flex flex-wrap items-center gap-0.5 border-b px-2 py-1">
      {state.preview ? <PreviewBar /> : (
        <>
          {model.scope !== null && (
            <>
              <Tool label="Quay lại report chính" onClick={() => core.enter(null)} text="Report chính" variant="outline"><ArrowLeft /></Tool>
              <span className="crumb max-w-48 truncate px-1.5 font-semibold" title={`Đang sửa subreport ${model.scope}`}>{model.scope}</span>
              <Gap />
            </>
          )}
          <Tool label="Hoàn tác (Ctrl+Z)" onClick={core.undo} disabled={readOnly || !model.canUndo}><Undo2 /></Tool>
          <Tool label="Làm lại (Ctrl+Y)" onClick={core.redo} disabled={readOnly || !model.canRedo}><Redo2 /></Tool>
          <Gap />
          <Tool label="Thêm text" onClick={() => core.addHere()} disabled={readOnly}><Type /></Tool>
          <Tool label="Thêm đường kẻ" onClick={() => core.addShape('line')} disabled={readOnly}><Minus /></Tool>
          <Tool label="Thêm khung" onClick={() => core.addShape('box')} disabled={readOnly}><Square /></Tool>
          <Tool label="Chèn hình hoặc logo (PNG, JPG, BMP)" onClick={() => picker.current?.click()} disabled={readOnly}><ImagePlus /></Tool>
          <input ref={picker} type="file" accept=".png,.jpg,.jpeg,.bmp,.tif,.tiff" hidden
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void core.addPicture(f) }} />
          <Gap />
          <Tool label="Nhân đôi (Ctrl+D)" onClick={core.duplicate} disabled={none}><CopyPlus /></Tool>
          <Tool label="Xóa (Delete)" onClick={core.remove} disabled={none}><Trash2 /></Tool>
          <Gap />
          <Tool label="Căn trái theo đối tượng chọn đầu tiên" onClick={() => core.align('left')} disabled={several}><AlignStartVertical /></Tool>
          <Tool label="Căn phải" onClick={() => core.align('right')} disabled={several}><AlignEndVertical /></Tool>
          <Tool label="Căn mép trên" onClick={() => core.align('top')} disabled={several}><AlignStartHorizontal /></Tool>
          <Tool label="Cùng chiều rộng" onClick={() => core.align('width')} disabled={several}><MoveHorizontal /></Tool>
          <Tool label="Cùng chiều cao" onClick={() => core.align('height')} disabled={several}><MoveVertical /></Tool>
          <Tool label="Chia đều khoảng cách ngang" onClick={() => core.distribute('x')} disabled={readOnly || selected.size < 3}><AlignHorizontalSpaceAround /></Tool>
          <Tool label="Chia đều khoảng cách dọc" onClick={() => core.distribute('y')} disabled={readOnly || selected.size < 3}><AlignVerticalSpaceAround /></Tool>
          <Gap />
          <Tooltip>
            <TooltipTrigger asChild>
              <Toggle aria-label="Bám lưới (giữ Alt để tắt tạm)" pressed={state.snap} onPressedChange={core.toggleSnap}><Grid3x3 /></Toggle>
            </TooltipTrigger>
            <TooltipContent>Bám lưới (giữ Alt để tắt tạm)</TooltipContent>
          </Tooltip>
          <Zoom />
          <Gap />
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input ref={(el) => { core.refs.find = el }} type="search" placeholder="Tìm text, field… (Ctrl+F)" className="w-44 pl-7"
              onInput={core.resetFind}
              onKeyDown={(e) => { if (e.key === 'Enter') core.findNext(e.currentTarget.value, e.shiftKey) }} />
          </div>
          <Tool label="Các bản trước khi sửa" onClick={() => core.setTab('backups')} text="Sao lưu"
            variant={state.tab === 'backups' ? 'secondary' : 'ghost'}><History /></Tool>
          <Tool label="Xem bản in với dữ liệu giả" onClick={() => core.openPreview(5)} text="Xem trước" variant="default"><Eye /></Tool>
          <ThemeSwitch />
          <Status />
        </>
      )}
    </div>
  )
}

export function Toast() {
  return (
    <div id="toast" role="alert"
      className={cn('fixed bottom-3.5 left-3.5 z-50 max-w-[60%] rounded-lg border border-destructive/60 bg-popover px-3 py-2 whitespace-pre-wrap text-popover-foreground shadow-lg',
        'animate-in fade-in-0 slide-in-from-bottom-2', !state.toast && 'hidden')}>
      {state.toast}
    </div>
  )
}

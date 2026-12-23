import { ArrowLeftRight, Grid3x3, SquareDashed, ZoomIn, ZoomOut } from 'lucide-react'
import * as core from '@/core'
import { state, selected } from '@/core'
import { Tool, Gap } from '@/components/Toolbar'
import { Toggle } from '@/components/ui/toggle'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** What just happened on the left; how the page is shown on the right. */
export function StatusBar() {
  const picked = state.preview || !selected.size ? '' : selected.size === 1 ? [...selected][0] : `${selected.size} đối tượng`
  return (
    <footer id="foot" className="flex h-8 shrink-0 items-center gap-1 border-t pr-1.5 pl-3 text-muted-foreground">
      <span id="status" role="status" title={state.status} className="min-w-0 truncate">{state.status}</span>
      {picked && <span className="min-w-0 truncate max-md:hidden">· Đang chọn {picked}</span>}
      <span className="ml-auto" />
      {!state.preview && (
        <>
          <Tooltip>
            <TooltipTrigger asChild>
              <Toggle size="xs" aria-label="Khung đối tượng" pressed={state.frames} onPressedChange={core.toggleFrames}
                className="data-[state=on]:bg-transparent data-[state=on]:text-foreground hover:data-[state=on]:bg-accent"><SquareDashed /><span className="max-md:hidden">Khung</span></Toggle>
            </TooltipTrigger>
            <TooltipContent>{state.frames ? 'Đang hiện khung đối tượng' : 'Đang ẩn khung, rê chuột vào đối tượng để thấy'}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Toggle size="xs" aria-label="Bám lưới (giữ Alt để tắt tạm)" pressed={state.snap} onPressedChange={core.toggleSnap}
                className="data-[state=on]:bg-transparent data-[state=on]:text-foreground hover:data-[state=on]:bg-accent"><Grid3x3 /><span className="max-md:hidden">Bám lưới</span></Toggle>
            </TooltipTrigger>
            <TooltipContent>{state.snap ? 'Đang bật' : 'Đang tắt'} · giữ Alt để tắt tạm khi kéo</TooltipContent>
          </Tooltip>
          <Gap />
        </>
      )}
      <Tool small label="Thu nhỏ" onClick={() => core.setZoom(state.zoom - .1)}><ZoomOut /></Tool>
      <Tool small label="Về 100%" onClick={() => core.setZoom(1)} text={`${Math.round(state.zoom * 100)}%`} className="w-11 px-0 text-foreground tabular-nums" />
      <Tool small label="Phóng to (Ctrl+lăn chuột)" onClick={() => core.setZoom(state.zoom + .1)}><ZoomIn /></Tool>
      <Gap />
      <Tool small label="Đổi chỗ hai cột trái và phải" onClick={core.swapPanels}><ArrowLeftRight /></Tool>
    </footer>
  )
}

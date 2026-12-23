import { state, selected } from '@/core'

/** What just happened, and what is selected. */
export function StatusBar() {
  const picked = state.preview || !selected.size ? '' : selected.size === 1 ? [...selected][0] : `${selected.size} đối tượng`
  return (
    <footer id="foot" className="flex h-8 shrink-0 items-center gap-1 border-t px-3 text-muted-foreground">
      <span id="status" role="status" title={state.status} className="min-w-0 truncate">{state.status}</span>
      {picked && <span className="min-w-0 truncate max-md:hidden">· Đang chọn {picked}</span>}
    </footer>
  )
}

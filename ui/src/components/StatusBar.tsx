import { state, selected } from '@/core'
import { t } from '@/i18n'

/** What just happened, and what is selected. */
export function StatusBar() {
  const picked = state.preview || !selected.size ? '' : selected.size === 1 ? [...selected][0] : t().common.objects(selected.size)
  const status = state.status.text()
  return (
    <footer id="foot" className="flex h-8 shrink-0 items-center gap-1 border-t px-3 text-muted-foreground">
      <span id="status" role="status" title={status} className="min-w-0 truncate">{status}</span>
      {picked && <span className="min-w-0 truncate max-md:hidden">· {t().side.selected(picked)}</span>}
    </footer>
  )
}

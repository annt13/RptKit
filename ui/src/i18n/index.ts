// The language of the editor. Read `t()` where a text is shown, never once while a module loads:
// the language can change while the editor is open.
import { en } from './en'
import { vi } from './vi'

export type Lang = 'vi' | 'en'
const KEY = 'crystal-editor-lang'

function savedLang(): Lang | null {
  try { const l = localStorage.getItem(KEY); return l === 'vi' || l === 'en' ? l : null } catch { return null }
}
let current: Lang = savedLang() ?? (navigator.language.toLowerCase().startsWith('vi') ? 'vi' : 'en')

export const lang = (): Lang => current
export const t = (): typeof vi => (current === 'vi' ? vi : en)
/** Only stores the choice; `switchLang` in core also draws the editor again. */
export function setLang(next: Lang) {
  current = next
  // The frame may refuse storage; the choice then lasts until the tab closes.
  try { localStorage.setItem(KEY, next) } catch { /* kept in memory */ }
}

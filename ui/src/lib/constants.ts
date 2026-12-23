import { t } from '../i18n'
import type { Obj } from './report'

export const TWIP = 15 // twips in one CSS pixel
export const CM = 567 // twips in one centimetre
export const LINE = 3, BOX = 4

export const isDrawing = (o: Obj) => o.kind === LINE || o.kind === BOX
export const hasFont = (o: Obj) => o.font !== undefined

export const shortName = (ds: string): string => {
  // Totals and group names: Sum ({Table.Field}, {Table.Group})
  const total = /^(\w+) \(\{([^}]+)\}/.exec(ds)
  if (total) return `${total[1] === 'GroupName' ? t().groupName : total[1]}: ${shortName(total[2]!)}`
  const inner = ds.replace(/^\{|\}$/g, '')
  return /^[@?#%]/.test(inner) ? inner : inner.slice(inner.lastIndexOf('.') + 1)
}

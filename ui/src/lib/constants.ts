import type { Obj } from './report'

export const TWIP = 15 // twips in one CSS pixel
export const CM = 567 // twips in one centimetre
export const LINE = 3, BOX = 4
export const KINDS: Record<number, string> = { 1: 'Field', 2: 'Text', 3: 'Đường kẻ', 4: 'Khung', 5: 'Subreport', 6: 'Hình', 7: 'Biểu đồ', 8: 'Cross-tab', 9: 'Hình (DB)', 10: 'Bản đồ', 11: 'OLAP', 12: 'Tiêu đề cột', 13: 'Flash' }
export const SECTIONS: Record<number, string> = { 1: 'Đầu báo cáo', 2: 'Đầu trang', 3: 'Đầu nhóm', 4: 'Chi tiết', 5: 'Cuối nhóm', 7: 'Cuối trang', 8: 'Cuối báo cáo' }

export const isDrawing = (o: Obj) => o.kind === LINE || o.kind === BOX
export const hasFont = (o: Obj) => o.font !== undefined

export const shortName = (ds: string): string => {
  // Totals and group names: Sum ({Table.Field}, {Table.Group})
  const total = /^(\w+) \(\{([^}]+)\}/.exec(ds)
  if (total) return `${total[1] === 'GroupName' ? 'Nhóm' : total[1]}: ${shortName(total[2]!)}`
  const inner = ds.replace(/^\{|\}$/g, '')
  return /^[@?#%]/.test(inner) ? inner : inner.slice(inner.lastIndexOf('.') + 1)
}

// Keeps every file the server touches inside the folders given with --root.
import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { t } from '../src/lang.mjs'

const inside = (root, path) => {
  const rel = relative(root, path)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

export async function createRoots(folders) {
  if (!folders.length) throw new Error(t('Cần ít nhất một --root <thư mục>.', 'At least one --root <folder> is required.'))
  const roots = []
  for (const folder of folders) roots.push({ given: resolve(folder), real: await realpath(resolve(folder)) })

  const outside = () => new Error(t('Đường dẫn nằm ngoài các thư mục được phép (--root).', 'The path is outside the allowed folders (--root).'))
  return {
    list: roots.map((r) => r.real),
    /** The real path of an existing file or folder inside a root. A relative path starts at the first root. */
    async resolve(path) {
      if (typeof path !== 'string' || !path || path.includes('\0')) throw new Error(t('Thiếu đường dẫn.', 'Missing path.'))
      const full = resolve(roots[0].real, path)
      // Checked before the disk is touched: merely looking up a network path would contact that server.
      // A colon after the drive names an alternate data stream.
      if (full.slice(2).includes(':') || !roots.some((r) => inside(r.real, full) || inside(r.given, full))) throw outside()
      let real
      try { real = await realpath(full) } catch (e) { throw new Error(e.code === 'ENOENT' ? t(`Không tìm thấy: ${path}`, `Not found: ${path}`) : t(`Không đọc được ${path}: ${e.code}`, `Could not read ${path}: ${e.code}`)) }
      // A link or junction inside a root may lead anywhere.
      if (!roots.some((r) => inside(r.real, real))) throw outside()
      return real
    },
    /** How a path is shown to the client: relative to its root. */
    show(path) {
      const root = roots.find((r) => inside(r.real, path))
      return root ? relative(root.real, path) || '.' : path
    }
  }
}

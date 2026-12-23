// Looks through the folders of this machine by way of the worker: a file input of the page gives no path.
import { useEffect, useRef, useState } from 'react'
import { CornerLeftUp, FileCode, Folder, FolderOpen } from 'lucide-react'
import { browse, type Folders } from '@/lib/batch'
import { Btn, Card, Note } from '@/components/common'

const rowClass = 'flex h-6 shrink-0 items-center gap-1.5 rounded px-1.5 text-left hover:bg-accent'

/** The folder shown, or null while closed. */
export function useBrowse(files = false) {
  const [at, setAt] = useState<Folders | null>(null)
  const [error, setError] = useState('')
  const go = async (path: string) => {
    try { setError(''); setAt(await browse(path, files)) } catch (e) {
      setError((e as Error).message)
      if (!at) setAt(await browse('', files).catch(() => null))
    }
  }
  /** Opens at the first of `paths` that can be read, else at the list of drives. */
  const start = async (paths: string[]) => {
    setError('')
    for (const path of paths) try { return setAt(await browse(path, files)) } catch { /* the next one */ }
    await go('')
  }
  return { at, error, go, start, close: () => { setAt(null); setError('') } }
}

export function BrowseList({ nav, action, onFile }: { nav: ReturnType<typeof useBrowse>; action?: (at: Folders) => React.ReactNode; onFile?: (path: string) => void }) {
  const { at, error, go } = nav
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (at) box.current?.scrollIntoView({ block: 'nearest' }) }, [at])
  return (
    <>
      {error && <Note className="text-destructive">{error}</Note>}
      {at && (
        <Card>
          <div className="flex items-center gap-1">
            {at.parent !== null && <Btn label="Lên một cấp" variant="ghost" size="icon-xs" onClick={() => go(at.parent!)}><CornerLeftUp /></Btn>}
            <b className="min-w-0 flex-1 truncate font-semibold" title={at.path}>{at.path || 'Máy này'}</b>
            {action?.(at)}
          </div>
          <div ref={box} className="folders flex max-h-40 flex-col overflow-auto">
            {at.folders.map((f) => (
              <button key={f.path} type="button" title={f.name} className={rowClass} onClick={() => void go(f.path)}>
                <Folder className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{f.name}</span>
              </button>
            ))}
            {onFile && at.files?.map((f) => (
              <button key={f.path} type="button" title={f.name} className={rowClass} onClick={() => onFile(f.path)}>
                <FileCode className="size-3.5 shrink-0 text-primary" /><span className="truncate">{f.name}</span>
              </button>
            ))}
            {onFile
              ? at.path && !at.files?.length && <Note className="px-1.5">Không có file .xsd hoặc .xml ở đây.</Note>
              : !at.folders.length && <Note className="px-1.5">Không có thư mục con.</Note>}
          </div>
        </Card>
      )}
    </>
  )
}

let last = '' // folder of the last file chosen, for the next one
const folderOf = (path: string) => path.trim().replace(/[^\\/]*$/, '')

/** "Chọn file…" for a schema. `typed`: what the box holds. `current`: the report's own schema. */
export function SchemaPicker({ typed, current = '', onPick, disabled }: { typed: () => string; current?: string; onPick: (path: string) => void; disabled?: boolean }) {
  const nav = useBrowse(true)
  // A network path written in a report is not contacted just because the list was opened.
  const own = /^[a-z]:[\\/]/i.test(current) ? current : ''
  return (
    <>
      <Btn variant="outline" label="Chọn file trên máy này" disabled={disabled}
        onClick={() => (nav.at ? nav.close() : nav.start([typed(), own, last].map(folderOf).filter(Boolean)))}><FolderOpen />Chọn file…</Btn>
      <BrowseList nav={nav} onFile={(path) => { last = path; nav.close(); onPick(path) }} />
    </>
  )
}

import { useState } from 'react'
import { FolderOpen } from 'lucide-react'
import * as core from '@/core'
import { pickSchema } from '@/lib/batch'
import { Btn } from '@/components/common'
import { t } from '@/i18n'

let last = '' // the last file chosen: the next dialog starts in its folder

/** "Choose file…": the Windows dialog. `typed`: what the box holds. `current`: the report's own schema. */
export function SchemaPicker({ typed, current = '', onPick, disabled }: { typed: () => string; current?: string; onPick: (path: string) => void; disabled?: boolean }) {
  const [busy, setBusy] = useState(false)
  const pick = async () => {
    setBusy(true)
    try {
      // A network path written in a report is not contacted just because the dialog was opened.
      const own = /^[a-z]:[\\/]/i.test(current) ? current : ''
      const path = await pickSchema([typed().trim().replace(/^"|"$/g, ''), own, last])
      if (path) { last = path; onPick(path) }
    } catch (e) { const { message } = e as Error; core.say(() => message) } finally { setBusy(false) }
  }
  return <Btn variant="outline" label={t().picker.button} disabled={disabled || busy} onClick={pick}><FolderOpen />{busy ? t().picker.choosing : t().common.chooseFile}</Btn>
}

// Page setup of the report, shown on the Properties tab while nothing is chosen.
import { useState } from 'react'
import * as core from '@/core'
import { t } from '@/i18n'
import { state, objects } from '@/core'
import type { Page } from '@/lib/report'
import { CM, isDrawing } from '@/lib/constants'
import { Btn, Flag, Group, Note, NumberIn, Row, Segments, Select } from '@/components/common'

const PAPERS = ['A4', 'A5', 'A3', 'Letter', 'custom'] as const
const UNIT_KEY = 'crystal-editor-unit'
type Unit = 'mm' | 'cm'
const savedUnit = (): Unit => { try { return localStorage.getItem(UNIT_KEY) === 'cm' ? 'cm' : 'mm' } catch { return 'mm' } }

/** Objects that reach past the printable width. Half a millimetre over is common and prints fine. */
const outside = () => [...objects.values()].filter((o) => (isDrawing(o) ? Math.max(o.x, o.x2!) : o.x + o.w) > state.model.width + 30).map((o) => o.name)

export function PageSetup() {
  const page = state.model.page
  if (!page) return <Note className="border-t px-3 py-2.5">{t().page.mainOnly}</Note>
  return <Setup page={page} />
}

function Setup({ page }: { page: Page }) {
  const { readOnly, model } = state
  const [unit, setUnit] = useState(savedUnit)
  // "Custom" only shows the two size boxes; the report changes when one of them does.
  const [asked, setAsked] = useState(false)
  const per = unit === 'cm' ? CM : CM / 10
  const show = (twips: number) => +(twips / per).toFixed(unit === 'cm' ? 2 : 1)
  const set = (change: Record<string, unknown>) => core.slowEdit({ op: 'page', ...change })
  const at = PAPERS.indexOf(page.paper as (typeof PAPERS)[number])
  const name = page.paper === 'custom' ? t().page.custom : page.paper || page.label || t().page.otherSize
  const over = outside()
  const size = (key: 'w' | 'h', label: string) => (
    <NumberIn wide label={label} step={unit === 'cm' ? .1 : 1} value={show(page[key])}
      set={(v) => set({ paper: 'custom', w: page.w, h: page.h, [key]: Math.round(v * per) })} />
  )
  const margin = (i: number, label: string) => (
    <NumberIn wide label={label} step={unit === 'cm' ? .1 : 1} value={show(model.margins[i]!)}
      // The other three go back exactly as they are, not rounded to what the boxes show.
      set={(v) => set({ margins: model.margins.map((m, j) => (j === i ? Math.round(v * per) : m)) })} />
  )
  return (
    <>
      {over.length > 0 && (
        <div role="alert" className="flex flex-col items-start gap-1.5 border-t px-3 py-2.5 text-warning">
          <span>{t().page.outside(over.length, `${show(model.width)} ${unit}`)}</span>
          <Btn size="xs" variant="secondary" label={t().page.chooseThem} onClick={() => core.choose(over)} />
        </div>
      )}
      <Group id="pageSetup" title={t().page.setup} sum={`${name} · ${page.orient === 2 ? t().page.landscape : t().page.portrait}`}>
        <Row label={t().page.paper}>
          <Select aria-label={t().page.paper} disabled={readOnly} options={PAPERS.map((p, i) => [i, p === 'custom' ? t().page.custom : p])}
            value={at < 0 ? undefined : at} other={name}
            set={(i) => { setAsked(PAPERS[i] === 'custom'); if (PAPERS[i] !== 'custom' && PAPERS[i] !== page.paper) return set({ paper: PAPERS[i] }) }} />
        </Row>
        {(asked || page.paper === 'custom') && <div className="grid grid-cols-2 gap-1.5">{size('w', t().common.width)}{size('h', t().common.height)}</div>}
        <Row label={t().page.orientation}>
          <Segments>
            <Flag label={t().page.portraitLabel} on={page.orient === 1} disabled={readOnly} onClick={() => page.orient !== 1 && set({ orient: 1 })}>{t().page.portrait}</Flag>
            <Flag label={t().page.landscapeLabel} on={page.orient === 2} disabled={readOnly} onClick={() => page.orient !== 2 && set({ orient: 2 })}>{t().page.landscape}</Flag>
          </Segments>
        </Row>
        <Note>{t().page.margins(unit)}</Note>
        <div className="grid grid-cols-2 gap-1.5">{margin(0, t().common.left)}{margin(1, t().common.top)}{margin(2, t().common.right)}{margin(3, t().common.bottom)}</div>
        <Row label={t().page.unit}>
          <Segments>
            {(['mm', 'cm'] as const).map((u) => (
              <Flag key={u} label={t().page.unitLabel(u)} on={unit === u} onClick={() => {
                // The frame may refuse storage; the choice then lasts until the panel closes.
                try { localStorage.setItem(UNIT_KEY, u) } catch { /* kept in memory */ }
                setUnit(u)
              }}>{u}</Flag>
            ))}
          </Segments>
        </Row>
        {page.byPrinter && <Note className="text-pretty">{t().page.byPrinter}</Note>}
        {page.printer !== '' && (
          <Note className="text-pretty">
            {t().page.printer(page.printer, page.paper === 'custom')}
          </Note>
        )}
      </Group>
    </>
  )
}

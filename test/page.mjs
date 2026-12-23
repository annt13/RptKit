// Page setup and text rotation over real reports, on temporary copies.
// node test/page.mjs <folder> [count] [shard/shards]   Prints counts and problems, never report content.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [folder, count = '100', shard = '0/1'] = process.argv.slice(2)
const [part, parts] = shard.split('/').map(Number)
const all = readdirSync(folder).filter((f) => /\.rpt$/i.test(f)).sort()
const step = Math.max(1, Math.floor(all.length / +count))
const files = all.filter((_, i) => i % step === 0).slice(0, +count).filter((_, i) => i % parts === part)
const dir = mkdtempSync(join(tmpdir(), 'rptpg-'))
const start = () => {
  const child = spawn(join(import.meta.dirname, '../bin/rpt-host.exe'), { env: { ...process.env, TEMP: dir, TMP: dir } })
  child.stderr.on('data', (d) => console.error(String(d)))
  createInterface({ input: child.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); waiting.delete(m.id) })
  child.on('exit', (c) => { if (child !== host) return; for (const w of waiting.values()) w({ error: 'HOST EXIT ' + c }); waiting.clear() })
  return child
}
let id = 0
const waiting = new Map()
const slow = []
let host = start()
async function call(cmd, args) {
  const m = await new Promise((r) => { waiting.set(++id, r); host.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n') })
  if (m.error) throw new Error(`${cmd}: ${m.error}`)
  return m.result
}
const edit = (ops, scope = null) => call('edit', { doc: 'a', scope, ops })
/** The message when Crystal or the host refuses, else null. */
const refusal = async (ops, scope) => { try { await edit(ops, scope); return null } catch (e) { return e.message } }

const problems = {}
const note = (what, f) => (problems[what] ??= []).push(f)
const clean = (s) => s.replace(/\{[^}]*\}/g, '{…}').replace(/@\S+/g, '@…').replace(/[A-Z]:\\\S+/g, '…').slice(0, 170)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
// Uses of a formula are counted again on opening; section widths follow the page.
const tidy = (m) => ({ objects: m.objects, sections: m.sections, formulas: m.formulas.map((x) => [x.name, x.text]), fields: m.fields, data: m.data, page: m.page, size: [m.width, m.height], margins: m.margins })
const shape = (m) => JSON.stringify(tidy(m))
const body = (m) => JSON.stringify([m.objects, m.sections, m.formulas.map((x) => [x.name, x.text]), m.data])
const near = (a, b) => Math.abs(a - b) <= 6
const SIZES = { A3: [16838, 23811], A4: [11906, 16838], A5: [8391, 11906], Letter: [12240, 15840] }
const turned = (name, orient) => (orient === 2 ? SIZES[name].toReversed() : SIZES[name])

let ok = 0, n = 0, previews = 0, pageEdits = 0, rotated = 0
const seen = {}
const count1 = (k) => (seen[k] = (seen[k] ?? 0) + 1)
for (const [index, f] of files.entries()) {
  const src = join(dir, 'a.rpt'), out = join(dir, `b${id}.rpt`)
  let mark = 'open'
  const before = Object.values(problems).flat().filter((x) => x === f).length
  try {
    copyFileSync(join(folder, f), src)
    let m
    try {
      m = await call('open', { doc: 'a', path: src })
      await call('save', { doc: 'a', path: out })
      // An untouched report keeps its page.
      const again = await call('open', { doc: 'b', path: out })
      await call('close', { doc: 'b' })
      if (!same([m.page, m.margins, m.width, m.height], [again.page, again.margins, again.width, again.height])) note('page differs after an untouched save', f)
      // Some reports cannot be saved a second time or reopened: nothing to do with page setup.
      m = await call('open', { doc: 'a', path: src })
    } catch (e) { note(`(skipped) ${clean(e.message)}`, f); await call('close', { doc: 'a' }).catch(() => {}); continue }
    n++
    const first = shape(m)
    const page = m.page
    if (!page) { note('no page info', f); continue }
    count1(page.paper === 'custom' ? 'custom size' : page.byPrinter ? 'paper of a printer driver' : page.paper || 'other named paper')
    if (page.printer) count1('with saved printer')
    if (page.w !== m.width + m.margins[0] + m.margins[2]) note('page width is not content plus margins', f)

    /** Makes one page change, saves, reopens, checks, then undo, redo, undo. */
    const change = async (what, op, want, keepsPrinter) => {
      mark = what
      const t = performance.now()
      let p
      try { p = await edit([{ op: 'page', ...op }]) } catch (e) {
        note(`(refused) ${what}: ${clean(e.message)}`, f)
        if (shape(await call('model', { doc: 'a' })) !== first) note(`${what}: a refused change left something behind`, f)
        return
      }
      slow.push(performance.now() - t)
      pageEdits++
      if (!p.model) { if (want) note(`${what}: no new model`, f); return }
      const now = p.model
      await call('save', { doc: 'a', path: out })
      const again = await call('open', { doc: 'b', path: out })
      await call('close', { doc: 'b' })
      for (const [key, value] of Object.entries(tidy(now))) if (!same(value, tidy(again)[key]) && key !== 'formulas' && key !== 'fields') note(`${what}: ${key} differ after save`, f)
      if (want.w && !(near(again.page.w, want.w) && near(again.page.h, want.h))) note(`${what}: wrong size`, f)
      if (want.margins && !want.margins.every((v, i) => near(again.margins[i], v))) note(`${what}: wrong margins`, f)
      if (!want.margins && !m.margins.every((v, i) => near(again.margins[i], v))) note(`${what}: margins moved`, f)
      if (body(again) !== body(m)) note(`${what}: objects or sections changed`, f)
      if (keepsPrinter && again.page.printer !== page.printer) note(`${what}: saved printer lost`, f)
      await call('undo', { doc: 'a' })
      if (shape(await call('model', { doc: 'a' })) !== first) note(`${what}: undo differs`, f)
      await call('redo', { doc: 'a' })
      if (shape(await call('model', { doc: 'a' })) !== shape(now)) note(`${what}: redo differs`, f)
      await call('undo', { doc: 'a' })
    }

    const flip = page.orient === 2 ? 1 : 2
    const pick = ['A5', 'A4', 'A3', 'Letter'][index % 4]
    const name = pick !== page.paper ? pick : pick === 'A5' ? 'A4' : 'A5'
    const [w, h] = turned(name, page.orient)
    await change('orientation', { orient: flip }, { w: page.h, h: page.w }, page.paper === 'custom')
    await change('paper', { paper: name }, { w, h })
    await change('paper and orientation', { paper: name, orient: flip }, { w: turned(name, flip)[0], h: turned(name, flip)[1] })
    await change('custom size', { paper: 'custom', w: 6000 + (index % 5) * 1500, h: 9000 }, { w: 6000 + (index % 5) * 1500, h: 9000 }, true)
    const margins = [300, 400, 500, 600].map((v, i) => Math.min(v, Math.floor((i % 2 ? page.h : page.w) / 4)))
    await change('margins', { margins }, { margins }, true)

    // A second change on top of a custom size: swapping sides, then back to a standard paper.
    mark = 'custom then turn'
    if (!(await refusal([{ op: 'page', paper: 'custom', w: 7000, h: 5000 }]))) {
      const turn = (await edit([{ op: 'page', orient: 1 }])).model
      if (!turn || !near(turn.page.w, 5000) || !near(turn.page.h, 7000) || turn.page.orient !== 1) note('custom page not turned', f)
      const std = (await edit([{ op: 'page', paper: 'A4', orient: 1 }])).model
      if (!std || std.page.paper !== 'A4' || !near(std.page.w, 11906)) note('custom page not back to A4', f)
      for (let i = 0; i < 3; i++) await call('undo', { doc: 'a' })
      if (shape(await call('model', { doc: 'a' })) !== first) note('custom chain: undo differs', f)
    }

    mark = 'page refusals'
    for (const bad of [{ margins: [page.w, 0, 0, 0] }, { margins: [-5, 0, 0, 0] }, { paper: 'custom', w: 100, h: 9000 }, { paper: 'B9' }, { orient: 3 }])
      if (!(await refusal([{ op: 'page', ...bad }]))) note('bad page accepted: ' + Object.keys(bad)[0], f)
    if (m.data.subs.length) {
      if (!(await refusal([{ op: 'page', orient: flip }], m.data.subs[0]))) note('page change accepted in a subreport', f)
      await call('model', { doc: 'a', scope: null })
    }
    const nothing = await edit([{ op: 'page', orient: page.orient, margins: m.margins }])
    if (shape(await call('model', { doc: 'a' })) !== first || !nothing) note('setting what is already there changed something', f)
    await call('undo', { doc: 'a' })

    mark = 'rotation'
    const turnable = m.objects.filter((o) => o.font !== undefined && !o.locked)
    if (turnable.length) {
      const bare = (list) => JSON.stringify(list.map(({ rot, ...o }) => o))
      let undos = 0
      for (const rot of [1, 2, 0]) {
        const why = await refusal(turnable.map((o) => ({ op: 'set', name: o.name, props: { rot } })))
        if (why) { note(`(refused) rotation ${rot}: ${clean(why)}`, f); continue }
        undos++
        await call('save', { doc: 'a', path: out })
        const again = await call('open', { doc: 'b', path: out })
        await call('close', { doc: 'b' })
        // A report keeps its page, printer and all, when only objects are edited.
        if (!same([again.page, again.margins], [m.page, m.margins])) note(`rotation ${rot}: page settings changed`, f)
        const names = new Set(turnable.map((o) => o.name))
        const got = again.objects.filter((o) => names.has(o.name))
        if (got.length !== turnable.length || got.some((o) => (o.rot ?? 0) !== rot)) note(`rotation ${rot} lost after save`, f)
        if (bare(again.objects) !== bare(m.objects)) note(`rotation ${rot}: other properties changed`, f)
        if (rot === 1) rotated += got.length
      }
      for (let i = 0; i < undos; i++) await call('undo', { doc: 'a' })
      if (shape(await call('model', { doc: 'a' })) !== first) note('rotation undo differs', f)
      if (undos) {
        await call('redo', { doc: 'a' })
        if ((await call('model', { doc: 'a' })).objects.find((o) => o.name === turnable[0].name)?.rot !== 1) note('rotation redo differs', f)
        await call('undo', { doc: 'a' })
      }
      if (!(await refusal([{ op: 'set', name: turnable[0].name, props: { rot: 3 } }]))) note('180 degrees accepted', f)
    }
    const line = m.objects.find((o) => o.kind === 3)
    if (line && !(await refusal([{ op: 'set', name: line.name, props: { rot: 1 } }]))) note('rotating a line accepted', f)

    // The printed page has the shape the editor shows.
    if (index % 6 === 0) {
      mark = 'preview'
      for (const op of [{ paper: 'A5', orient: 2 }, { paper: 'custom', w: 5000, h: 9000 }]) {
        if (await refusal([{ op: 'page', ...op }])) continue
        const now = await call('model', { doc: 'a' })
        await call('save', { doc: 'a', path: out })
        try {
          await call('preview', { doc: 'p', path: out, pdf: join(dir, 'p.pdf'), rows: 1 })
          await call('page', { doc: 'p', index: 0, width: 800, path: join(dir, 'p.png') })
          const png = readFileSync(join(dir, 'p.png'))
          const ratio = png.readUInt32BE(20) / png.readUInt32BE(16)
          previews++
          if (Math.abs(ratio - now.page.h / now.page.w) > 0.01) note(`printed page has another shape (${op.paper})`, f)
        } catch (e) { note(`(preview failed) ${clean(e.message)}`, f) }
        await call('undo', { doc: 'a' })
      }
    }

    mark = 'undo all'
    for (let i = 0; i < 40; i++) if (!(await call('undo', { doc: 'a' })).canUndo) break
    if (shape(await call('model', { doc: 'a' })) !== first) note('undo all differs', f)
    await call('save', { doc: 'a', path: out })
    await call('close', { doc: 'a' })
    if (Object.entries(problems).filter(([k]) => !k.startsWith('(')).flatMap(([, v]) => v).filter((x) => x === f).length === before) ok++
  } catch (e) {
    note(`${mark} | ${clean(e.message)}`, f)
    if (/HOST EXIT/.test(e.message)) host = start()
  }
}
host.stdin.end()
console.log(`${ok}/${n} reports passed (${files.length - n} skipped: Crystal cannot open or save them untouched)`)
console.log(`${pageEdits} page changes, ${rotated} objects rotated, ${previews} printed pages measured`)
console.log('kinds of paper:', Object.entries(seen).map(([k, v]) => `${k}: ${v}`).join(', '))
for (const [k, v] of Object.entries(problems)) console.log(`${v.length}x ${k}\n    ${[...new Set(v)].slice(0, 4).join(', ')}`)
if (slow.length) console.log(`page change: ${Math.round(slow.reduce((a, b) => a + b) / slow.length)} ms avg, ${Math.round(Math.max(...slow))} max`)
if (host.exitCode === null) await new Promise((r) => host.on('exit', r))
rmSync(dir, { recursive: true, force: true })

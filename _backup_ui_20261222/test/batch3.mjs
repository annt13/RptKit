// Formats, conditions, borders, sections, shapes, pictures and formulas over real reports, on temporary copies.
// node test/batch3.mjs <folder> [count] [shard/shards]   Prints counts and problems, never report content.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

const [folder, count = '100', shard = '0/1'] = process.argv.slice(2)
const [part, parts] = shard.split('/').map(Number)
const all = readdirSync(folder).filter((f) => /\.rpt$/i.test(f)).sort()
const step = Math.max(1, Math.floor(all.length / +count))
const files = all.filter((_, i) => i % step === 0).slice(0, +count).filter((_, i) => i % parts === part)
const dir = mkdtempSync(join(tmpdir(), 'rpt3-'))
const host = spawn(join(import.meta.dirname, '../bin/rpt-host.exe'))
host.stderr.on('data', (d) => console.error(String(d)))
let id = 0
const waiting = new Map()
createInterface({ input: host.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)(m); waiting.delete(m.id) })
host.on('exit', (c) => { for (const w of waiting.values()) w({ error: 'HOST EXIT ' + c }) })
async function call(cmd, args) {
  const m = await new Promise((r) => { waiting.set(++id, r); host.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n') })
  if (m.error) throw new Error(`${cmd}: ${m.error}`)
  return m.result
}
const edit = (ops) => call('edit', { doc: 'a', ops })
const refused = async (ops) => { try { await edit(ops); return false } catch { return true } }

// A 4x2 PNG, made here so no file is needed.
function png() {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
  const chunk = (type, data) => { const t = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(t.length + 8); out.writeUInt32BE(data.length); t.copy(out, 4); out.writeUInt32BE(crc(t), t.length + 4); return out }
  const head = Buffer.alloc(13); head.writeUInt32BE(4); head.writeUInt32BE(2, 4); head[8] = 8; head[9] = 2
  const rows = Buffer.alloc(2 * 13); rows.fill(200); rows[0] = 0; rows[13] = 0
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}
const picture = png().toString('base64')

const problems = {}
const note = (what, f) => (problems[what] ??= []).push(f)
const byName = (list, n) => list.find((o) => o.name === n)
let ok = 0, n = 0
const NUM = (vt) => vt <= 7 || vt === 16 || vt === 17 || vt === 18
for (const f of files) {
  const src = join(dir, 'a.rpt'), out = join(dir, `b${id}.rpt`)
  let mark = 'open'
  try {
    copyFileSync(join(folder, f), src)
    const m = await call('open', { doc: 'a', path: src })
    try { await call('save', { doc: 'a', path: out }) } catch { continue } // Crystal cannot save it even untouched
    n++
    const num = m.objects.find((o) => o.kind === 1 && !o.locked && NUM(o.vt) && o.fmt?.dp !== undefined)
    const date = m.objects.find((o) => o.kind === 1 && !o.locked && (o.vt === 9 || o.vt === 15) && o.fmt?.order !== undefined)
    const text = m.objects.find((o) => o.kind === 2 && !o.locked)
    const field = m.objects.find((o) => o.kind === 1 && !o.locked)
    const expect = [] // [name, key, value] to find again after saving
    mark = 'format'
    if (num) {
      const fmt = { sys: false, dp: 0, thou: true, ts: '.', dsym: ',', cur: 1, cs: 'đ', cpos: 3, zero: true, neg: 1 }
      const p = await edit([{ op: 'set', name: num.name, props: { fmt } }])
      const got = byName(p.objects, num.name).fmt
      if (Object.entries(fmt).some(([k, v]) => got[k] !== v)) note('number format not applied', f)
      const u = await call('undo', { doc: 'a' })
      if (JSON.stringify(byName(u.objects, num.name)) !== JSON.stringify(num)) note('number format undo differs', f)
      await call('redo', { doc: 'a' })
      expect.push([num.name, 'fmt', fmt])
    }
    if (date) {
      const fmt = { sys: false, dsys: 2, order: 1, day: 1, month: 1, year: 1, s1: '/', s2: '/', ...(date.vt === 15 ? { dto: 2 } : {}) }
      const p = await edit([{ op: 'set', name: date.name, props: { fmt } }])
      if (Object.entries(fmt).some(([k, v]) => byName(p.objects, date.name).fmt[k] !== v)) note('date format not applied', f)
      expect.push([date.name, 'fmt', fmt])
    }
    mark = 'conditions'
    if (text) {
      if (!(await refused([{ op: 'set', name: text.name, props: { csup: '{nope.nothing} > 1' } }]))) note('bad condition accepted', f)
      const props = { csup: 'PageNumber > 1', border: [1, 0, 0, 2], bc: '#ff0000' }
      const p = await edit([{ op: 'set', name: text.name, props }])
      const o = byName(p.objects, text.name)
      if (o.csup !== props.csup || JSON.stringify(o.border) !== '[1,0,0,2]' || o.bc !== '#ff0000') note('text condition/border not applied', f)
      expect.push([text.name, 'csup', props.csup], [text.name, 'border', props.border])
    }
    if (field) {
      const ccolor = 'if CurrentFieldValue = CurrentFieldValue then crRed else crBlack'
      if (await refused([{ op: 'set', name: field.name, props: { ccolor } }])) note('colour condition refused', f)
      else expect.push([field.name, 'ccolor', ccolor])
    }
    mark = 'section format'
    const detail = m.sections.find((s) => s.kind === 4) ?? m.sections[0]
    const flags = { npb: true, keep: true, blank: true, csup: 'RecordNumber < 0' }
    const ps = await edit([{ op: 'section', name: detail.name, ...flags }])
    const sec = ps.sections[0]
    if (Object.entries(flags).some(([k, v]) => sec[k] !== v)) note('section flags not applied', f)
    mark = 'add section'
    const pa = await edit([{ op: 'addSection', after: detail.name, h: 600 }])
    if (!pa.layout || pa.layout.length !== m.sections.length + 1) { note('section not added', f); throw new Error('no section') }
    const added = pa.layout[pa.layout.findIndex((s) => s.name === detail.name) + 1]
    if (added.kind !== detail.kind || added.h !== 600) note('new section wrong', f)
    mark = 'shapes'
    const pl = await edit([
      { op: 'add', shape: 'line', sec: added.name, x: 100, y: 60, x2: 3000, y2: 60 },
      { op: 'add', shape: 'box', sec: added.name, x: 100, y: 120, x2: 3000, y2: 500 },
      { op: 'picture', sec: added.name, x: 3200, y: 0, ext: 'png', data: picture, w: 600, h: 300 }
    ])
    if (pl.added.length !== 3) note(`shapes added ${pl.added.length}`, f)
    const pic = pl.objects.find((o) => o.kind === 6)
    if (!pic || pic.w !== 600 || pic.h !== 300) note('picture size', f)
    await call('undo', { doc: 'a' })
    const pr = await call('redo', { doc: 'a' })
    if (pr.objects.length !== 3) note('redo of shapes', f)
    mark = 'delete section'
    if (!(await refused([{ op: 'deleteSection', name: added.name }]))) note('deleted a section with objects', f)
    mark = 'formulas'
    if (!(await refused([{ op: 'formulaAdd', name: 'orca thu', text: '1' }]))) note('bad formula name accepted', f)
    if (!(await refused([{ op: 'formulaAdd', name: 'orca_bad', text: '{nope.x} +' }]))) note('bad formula text accepted', f)
    const pf = await edit([{ op: 'formulaAdd', name: 'orca_thu', text: '1 + 2' }])
    if (pf.formulas[0]?.name !== 'orca_thu') note('formula not added', f)
    const unused = m.formulas.find((x) => x.used === 0 && !m.formulas.some((g) => g !== x && g.text.toLowerCase().includes(`{@${x.name.toLowerCase()}}`)))
    if (unused) {
      try {
        const pd = await edit([{ op: 'formulaDelete', name: unused.name }])
        if (!pd.formulasRemoved.includes(unused.name)) note('formula not removed', f)
        expect.push([null, 'noFormula', unused.name])
      } catch (e) { note('formula delete refused (may be right): ' + e.message.slice(0, 60), f) }
    }
    const used = m.formulas.find((x) => x.used > 0)
    if (used && !(await refused([{ op: 'formulaDelete', name: used.name }]))) note('deleted a formula in use', f)
    mark = 'section removed'
    // Removing a section used to make the next save drop other sections' print options.
    await edit([{ op: 'addSection', after: added.name }])
    await call('undo', { doc: 'a' })
    mark = 'save'
    await call('save', { doc: 'a', path: out })
    mark = 'reopen'
    const again = await call('open', { doc: 'b', path: out })
    for (const [name, key, v] of expect) {
      if (key === 'noFormula') { if (again.formulas.some((x) => x.name === v)) note('deleted formula back after save', f); continue }
      const o = byName(again.objects, name)
      const got = key === 'fmt' ? Object.fromEntries(Object.keys(v).map((k) => [k, o?.fmt?.[k]])) : o?.[key]
      if (JSON.stringify(got) !== JSON.stringify(v)) note(`${key} lost after save`, f)
    }
    const s2 = byName(again.sections, detail.name)
    if (Object.entries(flags).some(([k, v]) => s2[k] !== v)) note('section flags lost after save', f)
    const s3 = again.sections.find((s) => s.name === added.name)
    if (!s3 || again.objects.filter((o) => o.sec === added.name).length !== 3) note('new section or its objects lost', f)
    if (!again.formulas.some((x) => x.name === 'orca_thu')) note('new formula lost', f)
    await call('close', { doc: 'b' })
    mark = 'undo all'
    // Back to the start, then the report must still save.
    for (let i = 0; i < 40; i++) { const u = await call('undo', { doc: 'a' }); if (!u.canUndo) break }
    const back = await call('model', { doc: 'a' })
    if (back.sections.length !== m.sections.length || back.objects.length !== m.objects.length || back.formulas.length !== m.formulas.length) note('undo all differs', f)
    await call('save', { doc: 'a', path: out + '2' })
    await call('close', { doc: 'a' })
    ok++
  } catch (e) { note(`${mark} | ${e.message.slice(0, 160)}`, f); if (/HOST EXIT/.test(e.message)) break }
}
host.stdin.end()
console.log(`${ok}/${n} reports passed (${files.length - n} skipped: Crystal cannot save them untouched)`)
for (const [k, v] of Object.entries(problems)) console.log(`${v.length}x ${k}\n    ${v.slice(0, 3).join(', ')}`)
if (host.exitCode === null) await new Promise((r) => host.on('exit', r))
rmSync(dir, { recursive: true, force: true })

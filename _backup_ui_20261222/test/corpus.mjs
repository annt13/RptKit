// Runs the host over a sample of real reports, always on temporary copies.
// node test/corpus.mjs <folder> [count] [shard/shards]   Prints counts and timings, never report content.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { copyFileSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [folder, count = '100', shard = '0/1'] = process.argv.slice(2)
const [part, parts] = shard.split('/').map(Number)
const all = readdirSync(folder).filter((f) => /\.rpt$/i.test(f)).sort()
const step = Math.max(1, Math.floor(all.length / +count))
const files = all.filter((_, i) => i % step === 0).slice(0, +count).filter((_, i) => i % parts === part)
const dir = mkdtempSync(join(tmpdir(), 'rpt-'))
const host = spawn(join(import.meta.dirname, '../bin/rpt-host.exe'))
host.stderr.on('data', (d) => console.error(String(d)))
let id = 0
const waiting = new Map()
createInterface({ input: host.stdout }).on('line', (l) => {
  const m = JSON.parse(l)
  waiting.get(m.id)(m)
  waiting.delete(m.id)
})
host.on('exit', (c) => { for (const w of waiting.values()) w({ error: 'HOST EXIT ' + c }) })
const times = {}
async function call(cmd, args) {
  const t = performance.now()
  const m = await new Promise((r) => { waiting.set(++id, r); host.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n') })
  ;(times[cmd] ??= []).push(performance.now() - t)
  if (m.error) throw new Error(`${cmd}: ${m.error}`)
  return m.result
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const problems = {}
const note = (what, f) => (problems[what] ??= []).push(f)
let ok = 0, objects = 0, refused = 0, unsavable = 0
for (const f of files) {
  const src = join(dir, 'a.rpt'), out = join(dir, `b${id}.rpt`)
  let mark = 'open'
  try {
    copyFileSync(join(folder, f), src)
    const m = await call('open', { doc: 'a', path: src })
    objects += m.objects.length
    try { await call('save', { doc: 'a', path: out }) } catch { unsavable++; continue } // Crystal cannot save it even untouched
    if (new Set(m.objects.map((o) => o.name)).size !== m.objects.length) note('duplicate object names', f)
    const byName = (list, n) => list.find((o) => o.name === n)
    const text = m.objects.find((o) => o.kind === 2 && o.text.trim() && !o.locked)
    const mixed = m.objects.find((o) => o.kind === 2 && o.text.includes('{') && !o.locked)
    const field = m.objects.find((o) => o.kind === 1 && !o.locked)
    const line = m.objects.find((o) => o.kind === 3)
    const ops = []
    if (text) ops.push({ op: 'set', name: text.name, props: { text: text.text + ' Ệ', b: !text.b, x: text.x + 15 } })
    if (mixed && mixed !== text) ops.push({ op: 'set', name: mixed.name, props: { text: 'Mới ' + mixed.text } })
    if (field) ops.push({ op: 'set', name: field.name, props: { size: 13, w: field.w + 15 } })
    if (line) ops.push({ op: 'set', name: line.name, props: { x: line.x + 15, x2: line.x2 + 15 } })
    mark = 'edit'
    const sec = m.sections.find((s) => s.h > 300)
    if (ops.length) {
      const p = await call('edit', { doc: 'a', ops })
      for (const o of ops) for (const [k, v] of Object.entries(o.props))
        if (byName(p.objects, o.name)[k] !== v) note(`kind ${byName(m.objects, o.name).kind}: ${k} not applied`, f)
      mark = 'undo'
      const u = await call('undo', { doc: 'a' })
      for (const o of ops) if (!same(byName(u.objects, o.name), byName(m.objects, o.name))) note(`undo differs, kind ${byName(m.objects, o.name).kind}`, f)
      await call('redo', { doc: 'a' })
    }
    if (sec) {
      mark = 'add'
      const adds = [{ op: 'add', sec: sec.name, x: 0, y: 0, w: 1000, h: 240, text: 'Thử' }]
      if (m.fields[0]) adds.push({ op: 'add', sec: sec.name, x: 0, y: 0, w: 1000, h: 240, ds: m.fields[0].ds })
      const a = await call('edit', { doc: 'a', ops: adds })
      if (a.added.length !== adds.length || a.objects.length !== adds.length) note('add missing', f)
      mark = 'section'
      await call('edit', { doc: 'a', ops: [{ op: 'section', name: sec.name, h: sec.h + 150 }] })
    }
    mark = 'delete'
    const kinds = new Map(m.objects.filter((o) => o.kind !== 5).map((o) => [o.kind + (o.ds?.replace(/[^@#?]/g, '')[0] ?? ''), o.name]))
    const state = await call('model', { doc: 'a' })
    for (const name of kinds.values()) { await call('edit', { doc: 'a', ops: [{ op: 'delete', name }] }); await call('undo', { doc: 'a' }) }
    const sorted = (x) => [...x.objects].sort((p, q) => (p.name < q.name ? -1 : 1))
    const after = await call('model', { doc: 'a' })
    // A field added in this session gets Crystal's defaults when added back. They only differ in
    // settings Crystal ignores: the separators it left empty, or numbers shown as Windows formats them.
    for (const o of after.objects) {
      const was = state.objects.find((x) => x.name === o.name)
      if (!o.fmt || !was?.fmt) continue
      if (o.fmt.sys && was.fmt.sys) { o.fmt = was.fmt; continue }
      for (const k of ['ts', 'dsym']) if (!was.fmt[k]) o.fmt[k] = was.fmt[k]
    }
    if (!same(sorted(state), sorted(after))) note('undo of delete is not exact: ' + sorted(state).flatMap((o, i) => Object.keys(o).filter((k) => !same(o[k], sorted(after)[i]?.[k])).map((k) => `${o.kind}.${k} ${o[k]}>${sorted(after)[i]?.[k]}`)).slice(0, 4), f)
    mark = 'formula'
    const fx = m.formulas.find((x) => x.text.trim())
    if (fx) try { await call('edit', { doc: 'a', ops: [{ op: 'formula', name: fx.name, text: fx.text + '\r\n// x' }] }) } catch (e) { refused++ } // already broken in the file
    mark = 'save'
    await call('save', { doc: 'a', path: out })
    mark = 'reopen'
    const again = await call('open', { doc: 'b', path: out })
    for (const o of ops) for (const [k, v] of Object.entries(o.props))
      if (byName(again.objects, o.name)?.[k] !== v) note(`kind ${byName(m.objects, o.name).kind}: ${k} lost after save`, f)
    if (sec && again.objects.length <= m.objects.length) note('added objects lost after save', f)
    await call('close', { doc: 'b' }); await call('close', { doc: 'a' })
    ok++
  } catch (e) { note(`${mark} | ${e.message.slice(0, 160)}`, `${f} (${statSync(join(folder, f)).size})`); if (/HOST EXIT/.test(e.message)) break }
}
host.stdin.end()
console.log(`${ok}/${files.length} reports passed, ${objects} objects, ${refused} formulas already broken, ${unsavable} files Crystal cannot save even untouched`)
for (const [k, v] of Object.entries(times)) { v.sort((a, b) => a - b); console.log(k.padEnd(6), 'median', v[v.length >> 1].toFixed(0), 'p95', v[Math.floor(v.length * 0.95)].toFixed(0), 'max', v.at(-1).toFixed(0), 'ms') }
for (const [k, v] of Object.entries(problems)) console.log(`${v.length}x ${k}\n    ${v.slice(0, 3).join(', ')}`)
if (host.exitCode === null) await new Promise((r) => host.on('exit', r))
rmSync(dir, { recursive: true, force: true })

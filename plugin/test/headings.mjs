// An edit must not move objects it did not touch: each kind of edit, then undo and redo, saved and reopened.
// node test/headings.mjs <folder> [count] [shard/shards]   Prints counts and problems, never report content.
// RPT_HOST=<exe> runs another build. ONLY=font,move limits the operations.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [folder, count = '100', shard = '0/1'] = process.argv.slice(2)
const [part, parts] = shard.split('/').map(Number)
const all = readdirSync(folder).filter((f) => /\.rpt$/i.test(f)).sort()
const step = Math.max(1, Math.floor(all.length / +count))
const files = all.filter((_, i) => i % step === 0).slice(0, +count).filter((_, i) => i % parts === part)
const only = process.env.ONLY?.split(',')
const exe = process.env.RPT_HOST ?? join(import.meta.dirname, '../bin/rpt-host.exe')
const dir = mkdtempSync(join(tmpdir(), 'rpthd-'))
let id = 0
const waiting = new Map()
let host
const start = () => {
  const child = spawn(exe, { env: { ...process.env, TEMP: dir, TMP: dir } })
  child.stderr.on('data', (d) => console.error(String(d)))
  createInterface({ input: child.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); waiting.delete(m.id) })
  child.on('exit', (c) => { if (child !== host) return; for (const w of waiting.values()) w({ error: 'HOST EXIT ' + c }); waiting.clear() })
  return child
}
host = start()
async function call(cmd, args) {
  let timer
  const m = await new Promise((r) => {
    waiting.set(++id, r)
    // A hung Crystal call ends the host, so one report cannot stall the run.
    timer = setTimeout(() => host.kill(), 180_000)
    host.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n')
  })
  clearTimeout(timer)
  if (m.error) throw new Error(`${cmd}: ${m.error}`)
  return m.result
}

const clean = (s) => s.replace(/\{[^}]*\}/g, '{…}').replace(/@\S+/g, '@…').replace(/[A-Z]:\\\S+/g, '…').slice(0, 150)
const problems = {}
/** Reports where a text or column heading came out wrong, per operation: the damage this test is mainly about. */
const texts = {}
let running = ''
const note = (what, f) => (problems[what] ??= []).push(f)

// Redo imports a picture again, under a new name.
const map = (m) => {
  const out = new Map(m.objects.map((o) => (o.kind === 6 ? ['picture ' + [o.sec, o.x, o.y, o.w, o.h].join(), JSON.stringify({ ...o, name: undefined })] : [o.name, JSON.stringify(o)])))
  for (const s of m.sections) out.set('section ' + s.name, JSON.stringify(s))
  return out
}
/** Names that differ between two models. */
const differing = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k))

let src, out
/** What differs, as kinds of objects and names of properties: never values. */
const what = (a, b, keys) => [...new Set(keys.map((k) => {
  const x = a.has(k) ? JSON.parse(a.get(k)) : null, y = b.has(k) ? JSON.parse(b.get(k)) : null
  const who = k.startsWith('section ') ? 'section' : 'kind ' + (x ?? y).kind
  return who + ':' + (!x ? 'appeared' : !y ? 'gone' : [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((p) => JSON.stringify(x[p]) !== JSON.stringify(y[p])).join('+'))
}))].sort().join(', ')
/**
 * Differences that are Crystal's way, not damage: it fills in the format of a field just added,
 * and makes a section taller to fit a border.
 */
const harmless = (a, b, first, k) => {
  if (!a.has(k) || !b.has(k)) return false
  const x = JSON.parse(a.get(k)), y = JSON.parse(b.get(k))
  if (k.startsWith('section ')) return y.h > x.h && JSON.stringify({ ...x, h: 0 }) === JSON.stringify({ ...y, h: 0 })
  return !first.has(k) && JSON.stringify({ ...x, fmt: 0 }) === JSON.stringify({ ...y, fmt: 0 })
}
let unstable = new Set()
/**
 * Saves, reopens and compares: the file with the screen, the file with what it should equal (`want`),
 * and everything the edit did not aim at (`aimed`) with the report as opened.
 */
const verify = async (label, f, first, want, aimed) => {
  const live = map(await call('model', { doc: 'a' }))
  const saved = await reopen()
  const off = (a, b) => differing(a, b).filter((k) => !unstable.has(k) && !harmless(a, b, first, k))
  let fine = true
  const fail = (text, a, b, keys) => {
    if (!keys.length) return
    fine = false
    const detail = what(a, b, keys)
    note(`${label}: ${text} [${detail}]`, f)
    if (/kind (2|12):/.test(detail)) (texts[running] ??= new Set()).add(f)
  }
  fail('saved file differs from the screen', live, saved, off(live, saved))
  if (want) fail('saved file differs from before', want, saved, off(want, saved))
  if (aimed) fail('an object the edit did not aim at changed', first, saved, off(first, saved).filter((k) => !aimed.has(k) && first.has(k) && !k.startsWith('section ')))
  return { saved, fine }
}
/** The objects a batch is about. */
const aims = (ops) => new Set(ops.map((o) => o.name ?? o.copy).filter(Boolean))
const reopen = async () => {
  await call('save', { doc: 'a', path: out })
  const m = await call('open', { doc: 'b', path: out })
  await call('close', { doc: 'b' })
  return map(m)
}

// Each operation returns its batch of edits for a model, or null when the report has nothing to apply it to.
const fieldsOf = (m) => m.objects.filter((o) => o.kind === 1 && !o.locked)
const every = (m, props) => {
  const list = fieldsOf(m).map((o) => ({ op: 'set', name: o.name, props: props(o) })).filter((o) => o.props)
  return list.length ? list : null
}
const of = (m, kind) => m.sections.find((s) => s.kind === kind)
const movable = (m) => fieldsOf(m).find((o) => !(o.ds ?? '').includes('{#'))
const headings = (m) => m.objects.filter((o) => (o.kind === 2 || o.kind === 12) && !o.locked && of(m, 2)?.name === o.sec)
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const OPS = {
  font: (m) => every(m, (o) => ({ b: !o.b })),
  size: (m) => every(m, (o) => ({ size: (o.size ?? 10) + 1 })),
  colour: (m) => every(m, (o) => ({ color: o.color === '#112233' ? '#332211' : '#112233' })),
  format: (m) => every(m, (o) => (o.fmt?.dp !== undefined ? { fmt: { sys: false, dp: o.fmt.dp === 1 ? 2 : 1 } } : o.fmt?.order !== undefined ? { fmt: { sys: false, dsys: 2, order: o.fmt.order === 1 ? 2 : 1 } } : null)),
  position: (m) => every(m, (o) => ({ x: o.x + 15 })),
  width: (m) => every(m, (o) => ({ w: o.w + 45 })),
  border: (m) => every(m, () => ({ border: [1, 1, 1, 1] })),
  condition: (m) => every(m, () => ({ csup: 'RecordNumber < 0', ccolor: 'if CurrentFieldValue = CurrentFieldValue then crRed else crBlack' })),
  'one drag': (m) => { const o = movable(m); return o ? [{ op: 'set', name: o.name, props: { x: o.x + 120, y: o.y } }] : null },
  move: (m) => {
    const o = movable(m)
    const to = o && (m.sections.find((s) => s.kind === 1 && s.name !== o.sec) ?? m.sections.find((s) => s.name !== o.sec))
    return to ? [{ op: 'move', name: o.name, sec: to.name, x: o.x, y: 0 }] : null
  },
  add: (m) => {
    const sec = of(m, 2) ?? m.sections[0]
    const list = [{ op: 'add', sec: sec.name, x: 0, y: 0, w: 900, h: 220, text: 'Thử' }]
    if (m.fields[0]) list.push({ op: 'add', sec: sec.name, x: 960, y: 0, w: 900, h: 220, ds: m.fields[0].ds })
    return list
  },
  duplicate: (m) => { const o = movable(m); return o ? [{ op: 'add', copy: o.name, sec: o.sec, x: o.x + 60, y: o.y }] : null },
  delete: (m) => { const list = fieldsOf(m).slice(0, 2).map((o) => ({ op: 'delete', name: o.name })); return list.length ? list : null },
  picture: (m) => [{ op: 'picture', sec: (of(m, 2) ?? m.sections[0]).name, x: 0, y: 0, ext: 'png', data: PNG, w: 300, h: 300 }],
  formula: (m) => {
    const f = m.formulas.find((x) => x.used > 0 && x.text.trim())
    return f ? [{ op: 'formula', name: f.name, text: f.text + '\r\n// x' }] : null
  },
  'formula add': () => [{ op: 'formulaAdd', name: 'orca_thu', text: '1 + 2' }],
  'group add': (m) => { const o = movable(m); return o?.ds?.startsWith('{') && !o.ds.startsWith('{@') ? [{ op: 'groupAdd', ds: o.ds }] : null },
  summary: (m) => {
    const o = fieldsOf(m).find((o) => o.fmt?.dp !== undefined && of(m, 4)?.name === o.sec && o.ds?.startsWith('{'))
    return o ? [{ op: 'summary', ds: o.ds, how: 0, group: -1 }] : null
  },
  'heading drag': (m) => headings(m).map((o) => ({ op: 'set', name: o.name, props: { x: o.x + 30 } })),
  // Text first, then its field: moving the field must not move the text a second time.
  together: (m) => { const list = [...headings(m), ...fieldsOf(m)].map((o) => ({ op: 'set', name: o.name, props: { x: o.x + 15, w: o.w + 15 } })); return list.length ? list : null },
  text: (m) => { const t = m.objects.find((o) => o.kind === 2 && !o.locked); return t ? [{ op: 'set', name: t.name, props: { b: !t.b } }] : null }
}

const tally = {}
let n = 0, edits = 0
const bad = new Set()
let at = 0, clock = Date.now()
for (const f of files) {
  // Progress goes to stderr, so a long run shows where it is.
  if (at) console.error(`${at}/${files.length} done, last ${Math.round((Date.now() - clock) / 1000)} s, ${bad.size} failed`)
  at++; clock = Date.now()
  src = join(dir, 'a.rpt'); out = join(dir, `b${id}.rpt`)
  let m, first, base
  try {
    copyFileSync(join(folder, f), src)
    m = await call('open', { doc: 'a', path: src })
    first = map(m)
    base = await reopen()
  } catch (e) { note(`(skipped) ${clean(e.message)}`, f); await call('close', { doc: 'a' }).catch(() => {}); if (/HOST EXIT/.test(e.message)) host = start(); continue }
  n++
  // Objects that already change on an untouched save say nothing about an edit.
  unstable = new Set(differing(first, base))
  if (unstable.size) note('(already differs after an untouched save)', f)

  /** Runs one scenario on a fresh copy of the report and counts it. */
  const scenario = async (name, run) => {
    if (only && !only.includes(name)) return
    running = name
    try {
      const m = await call('open', { doc: 'a', path: src })
      let wrong = false, ran = false
      const check = async (label, want, aimed) => {
        const r = await verify(label, f, first, want, aimed)
        if (!r.fine) wrong = true
        return r.saved
      }
      /** An edit, or null when Crystal or the host refuses it. */
      const edit = async (ops, scope = null) => {
        ran = true
        const t = (tally[name] ??= { done: 0, refused: 0, bad: 0 })
        try { const r = await call('edit', { doc: 'a', scope, ops }); t.done++; edits++; return r }
        catch (e) { t.refused++; note(`(refused) ${name}: ${clean(e.message)}`, f); return null }
      }
      await run(m, edit, check)
      if (ran && wrong) { (tally[name] ??= { done: 0, refused: 0, bad: 0 }).bad++; bad.add(f) }
    } catch (e) {
      note(`${name} | ${clean(e.message)}`, f); bad.add(f)
      if (/HOST EXIT/.test(e.message)) host = start()
    }
  }

  for (const [name, make] of Object.entries(OPS))
    await scenario(name, async (m, edit, check) => {
      const ops = make(m)
      if (!ops) return
      if (!ops.length) return
      const patch = await edit(ops)
      if (!patch) return void (await check(`${name} refused`, first))
      // Headings that leave with a deleted field are meant to.
      const after = await check(`${name} apply`, undefined, new Set([...aims(ops), ...(patch.removed ?? [])]))
      for (const op of ops.filter((o) => o.op === 'set')) {
        const got = JSON.parse(after.get(op.name) ?? '{}')
        const wrong = Object.keys(op.props).filter((p) => 'xywh'.includes(p) && Math.abs(got[p] - op.props[p]) > 1)
        if (wrong.length) { note(`${name}: asked ${wrong.join('+')} not saved for kind ${got.kind}`, f); bad.add(f) }
      }
      await call('undo', { doc: 'a' })
      await check(`${name} undo`, first)
      await call('redo', { doc: 'a' })
      await check(`${name} redo`, after)
    })

  // Save between edits, then walk back and forth: what one save settled, the next edit may unsettle.
  await scenario('chain', async (m, edit, check) => {
    const states = [first], aimed = new Set()
    for (const step of ['font', 'position', 'add', 'delete', 'colour']) {
      const ops = OPS[step](await call('model', { doc: 'a' }))
      const patch = ops && await edit(ops)
      if (!patch) continue
      for (const k of [...aims(ops), ...(patch.removed ?? [])]) aimed.add(k)
      states.push(await check(`chain ${step}`, undefined, aimed))
    }
    if (states.length === 1) return
    for (let i = states.length - 2; i >= 0; i--) { await call('undo', { doc: 'a' }); await check('chain undo', states[i]) }
    for (let i = 1; i < states.length; i++) await call('redo', { doc: 'a' })
    await check('chain redo', states.at(-1))
  })

  // Fields inside a subreport have headings too, and saving must settle every report that was edited.
  await scenario('subreport', async (m, edit) => {
    for (const sub of m.data.subs.slice(0, 2)) {
      const inner = await call('model', { doc: 'a', scope: sub })
      const ops = OPS.font(inner)
      if (!ops) continue
      const was = map(inner)
      if (!(await edit(ops, sub))) continue
      const live = map(await call('model', { doc: 'a', scope: sub }))
      await call('model', { doc: 'a', scope: null })
      await call('save', { doc: 'a', path: out })
      const main = map(await call('open', { doc: 'b', path: out }))
      const saved = map(await call('model', { doc: 'b', scope: sub }))
      await call('close', { doc: 'b' })
      const off = differing(live, saved).filter((k) => !harmless(live, saved, was, k))
      const outside = differing(first, main).filter((k) => !unstable.has(k))
      if (off.length || outside.length) {
        note(`subreport: saved file differs [${what(live, saved, off)}|${what(first, main, outside)}]`, f)
        bad.add(f); tally.subreport.bad++
      }
      await call('undo', { doc: 'a' })
    }
  })
  await call('close', { doc: 'a' }).catch(() => {})
}
host.stdin.end()
console.log(`${n - bad.size}/${n} reports passed (${files.length - n} skipped: Crystal cannot open or save them untouched), ${edits} batches of edits`)
console.log('reports per operation (done/refused/wrong):', Object.entries(tally).map(([k, t]) => `${k} ${t.done}/${t.refused}/${t.bad}`).join(', '))
for (const [k, v] of Object.entries(problems)) console.log(`${v.length}x ${k}\n    ${[...new Set(v)].slice(0, 4).join(', ')}`)
console.log('texts damaged, reports per operation:', JSON.stringify(Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, [...v]]))))
console.log('failed:', JSON.stringify([...bad]))
if (host.exitCode === null) await new Promise((r) => host.on('exit', r))
rmSync(dir, { recursive: true, force: true })
if (bad.size) process.exitCode = 1

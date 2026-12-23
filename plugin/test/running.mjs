// Running totals over real reports, on temporary copies: settings, placing, refusals, undo, save and reopen,
// and the values Crystal computes over known rows (running-values.cs).
// node test/running.mjs <folder> [count] [shard/shards]   Prints counts and problems, never report content.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [folder, count = '90', shard = '0/1'] = process.argv.slice(2)
const [part, parts] = shard.split('/').map(Number)
const all = readdirSync(folder).filter((f) => /\.rpt$/i.test(f)).sort()
const step = Math.max(1, Math.floor(all.length / +count))
const files = all.filter((_, i) => i % step === 0).slice(0, +count).filter((_, i) => i % parts === part)
const dir = mkdtempSync(join(tmpdir(), 'rptrt-'))

// The value reader is built here, so the plugin ships nothing extra.
const windir = process.env.windir
const reader = join(dir, 'values.exe')
const dll = (name) => {
  for (const gac of ['GAC_64', 'GAC_MSIL']) {
    const root = join(windir, 'Microsoft.NET/assembly', gac, name)
    try { return join(root, readdirSync(root)[0], `${name}.dll`) } catch { /* the other one */ }
  }
  throw new Error(`Missing ${name}`)
}
execFileSync(join(windir, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', '/platform:x64', `/out:${reader}`,
  ...['CrystalDecisions.CrystalReports.Engine', 'CrystalDecisions.Shared'].map((n) => `/r:${dll(n)}`), join(import.meta.dirname, 'running-values.cs')])

let host, id = 0
const waiting = new Map()
function start() {
  host = spawn(join(import.meta.dirname, '../bin/rpt-host.exe'), { env: { ...process.env, TEMP: dir, TMP: dir } })
  const mine = host
  host.stderr.on('data', (d) => console.error(String(d).slice(0, 300)))
  createInterface({ input: host.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)(m); waiting.delete(m.id) })
  host.on('exit', (c) => { if (mine === host) for (const w of waiting.values()) w({ error: 'HOST EXIT ' + c }) })
}
start()
async function call(cmd, args) {
  const m = await new Promise((r) => { waiting.set(++id, r); host.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n') })
  if (m.error) throw new Error(`${cmd}: ${m.error}`)
  return m.result
}
const slow = {}
const unprinted = {}
const skip = (reason) => (unprinted[reason] = (unprinted[reason] ?? 0) + 1)
const edit = async (ops, scope = null) => {
  const t = performance.now()
  try { return await call('edit', { doc: 'a', scope, ops }) } finally { (slow[ops[0].op] ??= []).push(performance.now() - t) }
}
const refusal = async (ops, scope) => { try { await edit(ops, scope); return null } catch (e) { if (/HOST EXIT/.test(e.message)) throw e; return e.message } }

const problems = {}
const note = (what, f) => (problems[what] ??= []).push(f)
const clean = (s) => s.replace(/\{[^}]*\}/g, '{…}').replace(/[@#]\S+/g, '…').replace(/[A-Z]:\\\S+/g, '…').slice(0, 170)
const shape = (m) => JSON.stringify([m.sections, m.objects, m.formulas.map((x) => [x.name, x.text]), m.fields, { ...m.data, running: m.data.running.map((r) => r) }])
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const NUM = /^(Int|Number|Currency|Decimal)/
const NEVER = { t: 0 }

/** What Crystal printed for each record: object name -> value. */
function printed(path, names) {
  const xml = join(dir, 'values.xml')
  rmSync(xml, { force: true })
  const r = spawnSync(reader, [path, '12', xml], { timeout: 90_000, env: { ...process.env, TEMP: dir, TMP: dir } })
  if (r.status !== 0) { skip(clean(String(r.stdout ?? '').split('\n')[0].trim() || 'reader stopped').replace(/b\d+ \d+_\d+_\S+/, '…')); return null }
  const blocks = readFileSync(xml, 'utf8').split('<Details').slice(1).map((b) => b.split('</Details>')[0])
  // Subreports have details of their own.
  return blocks.filter((b) => b.includes(`Name="${names[0]}"`)).map((block) => Object.fromEntries(names.map((n) => {
    const field = new RegExp(`<Field Name="${n}" [^>]*>(?:(?!</Field>)[\\s\\S])*?<Value>([^<]*)</Value>`).exec(block)
    const text = new RegExp(`<Text Name="${n}">\\s*<TextValue>([^<]*)</TextValue>`).exec(block)
    return [n, field?.[1] ?? text?.[1]]
  })))
}
/** The running total as it should be, record by record. */
function expected(rows, how, evaluate, reset) {
  let seen = []
  return rows.map((row, i) => {
    const prev = rows[i - 1]
    if (i === 0 || reset(row, prev)) seen = []
    if (evaluate(row, prev, i)) seen.push(row.v)
    if (!seen.length) return 0
    const sum = seen.reduce((a, b) => a + b, 0)
    return how === 0 ? sum : how === 1 ? sum / seen.length : how === 4 ? Math.max(...seen) : how === 5 ? Math.min(...seen) : how === 6 ? seen.length : new Set(seen).size
  })
}

let ok = 0, n = 0, subs = 0, proven = 0, totals = 0, existing = 0, formulaKept = 0, unreadable = 0
for (const f of files) {
  const src = join(dir, 'a.rpt'), out = join(dir, `b${id}.rpt`)
  let mark = 'open'
  const before = Object.values(problems).flat().filter((x) => x === f).length
  try {
    if (host.exitCode !== null) start()
    copyFileSync(join(folder, f), src)
    let m
    try { m = await call('open', { doc: 'a', path: src }); await call('save', { doc: 'a', path: out }) } catch (e) { note(`(skipped) ${clean(e.message)}`, f); continue }
    n++
    const first = shape(m)
    const table = m.fields.filter((x) => !/^\{[?@#]/.test(x.ds))
    const grouped = new Set(m.data.groups.map((g) => g.ds))
    const strings = table.filter((x) => x.type === 'String' && !grouped.has(x.ds))
    const num = table.find((x) => NUM.test(x.type) && !grouped.has(x.ds))
    const str = strings[0], by = strings[1] ?? strings[0]
    const detail = m.sections.find((s) => s.kind === 4)
    const reopen = async (what, scope = null) => {
      const live = await call('model', { doc: 'a', scope })
      await call('save', { doc: 'a', path: out })
      let again = await call('open', { doc: 'b', path: out })
      if (scope) again = await call('model', { doc: 'b', scope })
      await call('close', { doc: 'b' })
      for (const k of ['data', 'sections', 'fields']) {
        const [x, y] = [live, again].map((v) => (k === 'data' ? { ...v.data, running: v.data.running.map((r) => r) } : v[k]))
        if (!same(x, y)) note(`${what}: ${k} differ after save`, f)
      }
      if (!same(live.objects.map((o) => [o.name, o.ds, o.text]).sort(), again.objects.map((o) => [o.name, o.ds, o.text]).sort())) note(`${what}: objects differ after save`, f)
      return again
    }
    const total = (model, name) => model.data.running.find((r) => r.name === name)
    const undoTo = async (depth) => { for (let i = 0; i < depth; i++) await call('undo', { doc: 'a' }) }

    mark = 'existing'
    // Old running totals keep what is not touched, above all formula conditions (they crash the SDK unless wrapped).
    for (const old of m.data.running.slice(0, 3)) {
      existing++
      const hasFormula = old.eval.t === 3 || old.reset.t === 3
      const reset = old.reset.t === 0 && m.data.groups.length ? { t: 2, group: 0 } : NEVER
      const why = await refusal([{ op: 'runningEdit', name: old.name, reset }])
      if (why) { note(`(existing edit refused) ${clean(why)}`, f); continue }
      const again = await reopen('existing edit')
      const now = total(again, old.name)
      if (!now || now.reset.t !== reset.t || now.how !== old.how || now.ds !== old.ds || !same(now.eval, old.eval)) note('existing running total changed more than asked', f)
      else if (hasFormula) formulaKept++
      if (!same(again.data.running.filter((r) => r.name !== old.name).map((r) => r), m.data.running.filter((r) => r.name !== old.name).map((r) => r))) note('other running totals changed', f)
      await undoTo(1)
      if (shape(await call('model', { doc: 'a' })) !== first) note('undo of existing edit differs', f)
    }

    if (num && str && detail) {
      mark = 'create'
      const a = num.ds, s = str.ds
      let p = await edit([{ op: 'runningAdd', name: 'orca_a', ds: a, how: 0, eval: NEVER, reset: NEVER }])
      if (!total(p.model, 'orca_a') || !p.model.fields.some((x) => x.ds === '{#orca_a}')) note('running total not listed', f)
      await edit([{ op: 'runningAdd', name: 'orca_b', ds: a, how: 6, reset: { t: 1, ds: s } }])
      await edit([{ op: 'runningAdd', name: 'orca_c', ds: s, how: 9, eval: { t: 3, formula: `// ghi chú\r\n${a} > 3` }, reset: { t: 3, formula: `${a} = 1` } }])
      await reopen('create')
      mark = 'refusals'
      for (const [why, op] of [['same name', { op: 'runningAdd', name: 'ORCA_A', ds: a }], ['bad name', { op: 'runningAdd', name: 'a b', ds: a }],
        ['sum of text', { op: 'runningAdd', name: 'orca_x', ds: s, how: 0 }], ['bad formula', { op: 'runningAdd', name: 'orca_x', ds: a, eval: { t: 3, formula: `${a} >` } }],
        ['number formula', { op: 'runningAdd', name: 'orca_x', ds: a, reset: { t: 3, formula: '1 + 1' } }], ['no group', { op: 'runningAdd', name: 'orca_x', ds: a, reset: { t: 2, group: 99 } }],
        ['total of a total', { op: 'runningAdd', name: 'orca_x', ds: '{#orca_a}', how: 6 }], ['itself', { op: 'runningEdit', name: 'orca_a', eval: { t: 3, formula: '{#orca_a} > 0' } }]])
        if (!(await refusal([op]))) note(`accepted: ${why}`, f)
      totals += 3

      mark = 'edit'
      await edit([{ op: 'runningEdit', name: 'orca_a', how: 4, eval: { t: 1, ds: s }, reset: { t: 3, formula: `${a} = 2` } }])
      await edit([{ op: 'runningEdit', name: 'orca_a', how: 1 }]) // the formula kept here is the one just read back
      let again = await reopen('edit')
      if (total(again, 'orca_a')?.reset.formula !== `${a} = 2` || total(again, 'orca_a')?.how !== 1 || total(again, 'orca_c')?.eval.formula !== `// ghi chú\r\n${a} > 3`) note('condition formula lost', f)

      mark = 'place'
      p = await edit([{ op: 'add', sec: detail.name, ds: '{#orca_a}', x: 0, y: 0, w: 900, h: 221 }])
      const placed = p.added[0]
      again = await reopen('place')
      if (again.objects.find((o) => o.name === placed)?.text !== '{#orca_a}') note('placed running total lost', f)
      if (!(await refusal([{ op: 'runningDelete', name: 'orca_a' }]))) note('deleted a running total on the page', f)
      const other = m.sections.find((q) => q.name !== detail.name)
      if (other && !(await refusal([{ op: 'move', name: placed, sec: other.name, x: 0, y: 0 }]))) note('running total moved to another section', f)
      await undoTo(1)
      if ((await call('model', { doc: 'a' })).objects.some((o) => o.name === placed)) note('undo of place', f)
      const redone = await call('redo', { doc: 'a' })
      if (!redone.objects.some((o) => o.name === placed)) note('redo of place', f)
      await reopen('redo place')
      await edit([{ op: 'delete', name: placed }])
      await reopen('delete the text')
      await edit([{ op: 'runningDelete', name: 'orca_a' }])
      again = await reopen('delete')
      if (total(again, 'orca_a') || again.fields.some((x) => x.ds === '{#orca_a}')) note('running total back after delete', f)
      await undoTo(1)
      if (!total(await call('model', { doc: 'a' }), 'orca_a')) note('undo of delete', f)
      await reopen('undo delete')
      await call('redo', { doc: 'a' })
      await reopen('redo delete')

      mark = 'formula guards'
      await edit([{ op: 'formulaAdd', name: 'orca_f', text: `${a} * 2` }, { op: 'runningAdd', name: 'orca_d', ds: '{@orca_f}' }])
      if (!/Running total/.test((await refusal([{ op: 'formulaDelete', name: 'orca_f' }])) ?? '')) note('deleted a formula a running total uses', f)
      if (!(await refusal([{ op: 'formula', name: 'orca_f', text: `Sum(${a})` }]))) note('total in a summed formula accepted', f)
      await edit([{ op: 'formulaAdd', name: 'orca_g', text: '{#orca_b} + 1' }])
      if (!(await refusal([{ op: 'runningDelete', name: 'orca_b' }]))) note('deleted a running total a formula uses', f)
      await reopen('formula guards')

      mark = 'formula field' // the way to place a running total with a number format
      await edit([{ op: 'runningAdd', name: 'orca_h', ds: a, how: 0 }])
      const wrap = [{ op: 'formulaAdd', name: 'rt_orca_h', text: '{#orca_h}' }, { op: 'add', sec: detail.name, ds: '{@rt_orca_h}', x: 0, y: 0, w: 900, h: 221 }]
      const field = (await edit(wrap)).added[0]
      await edit([{ op: 'set', name: field, props: { fmt: { sys: false, dp: 3 } } }])
      const kept = (await reopen('formula field')).objects.find((o) => o.name === field)
      if (kept?.ds !== '{@rt_orca_h}' || kept.fmt?.dp !== 3 || kept.fmt.sys !== false) note('formula field or its format lost', f)
      if (!(await refusal([{ op: 'runningDelete', name: 'orca_h' }]))) note('deleted a running total a placed formula returns', f)
      if (!(await refusal([{ op: 'formulaDelete', name: 'rt_orca_h' }, { op: 'runningDelete', name: 'orca_h' }]))) note('deleted a formula that is on the page', f)
      await edit([{ op: 'delete', name: field }])
      const gone = await refusal([{ op: 'formulaDelete', name: 'rt_orca_h' }, { op: 'runningDelete', name: 'orca_h' }])
      if (gone) note(`(formula and running total not deleted together) ${clean(gone)}`, f)
      else {
        const after = await reopen('delete formula and running total')
        if (total(after, 'orca_h') || after.formulas.some((x) => x.name === 'rt_orca_h')) note('formula or running total back after delete', f)
        await undoTo(1)
        const back = await reopen('undo of that delete')
        if (!total(back, 'orca_h') || !back.formulas.some((x) => x.name === 'rt_orca_h')) note('undo of the joint delete', f)
      }

      mark = 'undo all'
      for (let i = 0; i < 40; i++) if (!(await call('undo', { doc: 'a' })).canUndo) break
      if (shape(await call('model', { doc: 'a' })) !== first) note('undo all differs', f)

      mark = 'values'
      // An outer group on a text column gives runs of records to reset on.
      const why = await refusal([{ op: 'groupAdd', ds: by.ds, at: 0 }])
      if (why) note(`(values: no group) ${clean(why)}`, f)
      else {
        const big = `${a} > 3`, one = `${a} = 1`
        const cases = [
          ['sum', 0, NEVER, NEVER], ['perGroup', 0, NEVER, { t: 2, group: 0 }], ['count', 6, NEVER, { t: 1, ds: by.ds }], ['distinct', 9, NEVER, NEVER],
          ['max', 4, NEVER, { t: 2, group: 0 }], ['min', 5, NEVER, { t: 2, group: 0 }], ['avg', 1, NEVER, { t: 2, group: 0 }],
          ['formulaEval', 0, { t: 3, formula: big }, { t: 2, group: 0 }], ['formulaReset', 0, NEVER, { t: 3, formula: one }],
          ['onChange', 6, { t: 1, ds: by.ds }, NEVER], ['onGroup', 0, { t: 2, group: 0 }, NEVER],
        ]
        await edit(cases.map(([k, how, evaluate, reset]) => ({ op: 'runningAdd', name: `orca_${k}`, ds: a, how, eval: evaluate, reset })))
        const add = async (ds) => (await edit([{ op: 'add', sec: detail.name, ds, x: 0, y: 0, w: 900, h: 221 }])).added[0]
        const value = await add(a), key = await add(by.ds)
        const names = []
        for (const [k] of cases) names.push(await add(`{#orca_${k}}`))
        // The same totals through a formula field, which can be formatted.
        const fields = []
        for (const [k] of cases) {
          await edit([{ op: 'formulaAdd', name: `rtv_${k}`, text: `{#orca_${k}}` }])
          fields.push(await add(`{@rtv_${k}}`))
        }
        await call('save', { doc: 'a', path: out })
        const got = printed(out, [value, key, ...names, ...fields])
        if (got && (got.length !== 12 || got.some((r) => r[value] === undefined || r[key] === undefined))) skip(`${got.length} printed records of 12`)
        if (!got || got.length !== 12 || got.some((r) => r[value] === undefined || r[key] === undefined)) unreadable++
        else {
          const rows = got.map((r) => ({ v: parseFloat(r[value].replace(/,/g, '')), k: r[key] }))
          if (new Set(rows.map((r) => r.k)).size < 2) note('(values: one group only)', f)
          const changed = (row, prev) => !prev || row.k !== prev.k, never = () => false, always = () => true
          const rule = {
            sum: [always, never], perGroup: [always, changed], count: [always, changed], distinct: [always, never], max: [always, changed], min: [always, changed], avg: [always, changed],
            formulaEval: [(r) => r.v > 3, changed], formulaReset: [always, (r) => r.v === 1], onChange: [changed, never], onGroup: [changed, never],
          }
          let right = 0
          cases.forEach(([k, how], i) => {
            const want = expected(rows, how, ...rule[k])
            const have = got.map((r) => parseFloat((r[names[i]] ?? '').replace(/,/g, '') || '0'))
            const same = (name) => want.every((w, j) => Math.abs(w - parseFloat((got[j][name] ?? '').replace(/,/g, '') || '0')) < 0.006)
            if (!same(fields[i])) note(`value wrong through a formula: ${k}`, f)
            if (want.every((w, j) => Math.abs(w - have[j]) < 0.006)) right++
            else note(`value wrong: ${k}`, f)
          })
          if (right === cases.length) proven++
        }
        mark = 'group guard'
        if (!/running total/i.test((await refusal([{ op: 'groupDelete', index: 0 }])) ?? '')) note('deleted a group a running total resets on', f)
        const groups = (await call('model', { doc: 'a' })).data.groups.length
        if (groups > 1 && !(await refusal([{ op: 'groupMove', index: 0, to: groups - 1 }]))) {
          if (total(await reopen('group move'), 'orca_perGroup')?.reset.group !== groups - 1) note('running total did not follow its group', f)
        }
      }
      for (let i = 0; i < 40; i++) if (!(await call('undo', { doc: 'a' })).canUndo) break
      if (shape(await call('model', { doc: 'a' })) !== first) note('undo all differs', f)
    } else note('(no number and text field, or no detail section)', f)

    mark = 'subreport'
    for (const name of m.data.subs.slice(0, 2)) {
      const s = await call('model', { doc: 'a', scope: name })
      const q = s.fields.find((x) => !/^\{[?@#]/.test(x.ds) && NUM.test(x.type)) ?? s.fields.find((x) => !/^\{[?@#]/.test(x.ds) && x.type === 'String')
      const sec = s.sections.find((x) => x.kind === 4)
      if (!q || !sec) continue
      subs++
      const sub = shape(s)
      await edit([{ op: 'runningAdd', name: 'orca_sub', ds: q.ds, how: 6, eval: { t: 3, formula: `not isnull(${q.ds})` } }], name)
      const p = await edit([{ op: 'add', sec: sec.name, ds: '{#orca_sub}', x: 0, y: 0, w: 900, h: 221 }], name)
      const again = await reopen('subreport', name)
      if (!total(again, 'orca_sub') || !again.objects.some((o) => o.name === p.added[0])) note('subreport running total lost', f)
      if (!(await refusal([{ op: 'runningDelete', name: 'orca_sub' }], name))) note('subreport: deleted one on the page', f)
      if (total(await call('model', { doc: 'a', scope: null }), 'orca_sub')) note('subreport running total leaked into the report', f)
      await edit([{ op: 'delete', name: p.added[0] }, { op: 'runningDelete', name: 'orca_sub' }], name)
      await reopen('subreport delete', name)
      for (let i = 0; i < 6; i++) if (!(await call('undo', { doc: 'a', scope: name })).canUndo) break
      if (shape(await call('model', { doc: 'a', scope: name })) !== sub) note('subreport undo differs', f)
      await call('model', { doc: 'a', scope: null })
    }

    mark = 'final save'
    await call('save', { doc: 'a', path: out })
    await call('close', { doc: 'a' })
    if (Object.entries(problems).filter(([k]) => !k.startsWith('(')).flatMap(([, v]) => v).filter((x) => x === f).length === 0 && before === 0) ok++
  } catch (e) { note(`${mark} | ${clean(e.message)}`, f) }
}
host.stdin.end()
console.log(`${ok}/${n} reports passed (${files.length - n} skipped: Crystal cannot open or save them untouched)`)
console.log(`${existing} existing running totals edited (${formulaKept} with formula conditions kept), ${totals} created, ${subs} subreports`)
console.log(`values: ${proven} reports with all 11 kinds correct, ${unreadable} could not be printed over known rows`)
for (const [k, v] of Object.entries(unprinted)) console.log(`  not printable ${v}x: ${k}`)
for (const [k, v] of Object.entries(problems)) console.log(`${v.length}x ${k}\n    ${[...new Set(v)].slice(0, 4).join(', ')}`)
if (process.env.TIMES) for (const [k, v] of Object.entries(slow)) console.log(`${k}: ${Math.round(v.reduce((a, b) => a + b) / v.length)} ms avg, ${Math.round(Math.max(...v))} max`)
if (host.exitCode === null) await new Promise((r) => host.on('exit', r))
rmSync(dir, { recursive: true, force: true })

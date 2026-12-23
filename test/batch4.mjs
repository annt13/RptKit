// Filters, sorting, groups, summaries, parameters, schema and subreports over real reports, on temporary copies.
// node test/batch4.mjs <folder> [count] [shard/shards]   Prints counts and problems, never report content.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The messages checked below are the Vietnamese ones.
process.env.RPTKIT_LANG = 'vi'

const [folder, count = '100', shard = '0/1'] = process.argv.slice(2)
const [part, parts] = shard.split('/').map(Number)
const all = readdirSync(folder).filter((f) => /\.rpt$/i.test(f)).sort()
const step = Math.max(1, Math.floor(all.length / +count))
const files = all.filter((_, i) => i % step === 0).slice(0, +count).filter((_, i) => i % parts === part)
const dir = mkdtempSync(join(tmpdir(), 'rpt4-'))
const host = spawn(join(import.meta.dirname, '../bin/rpt-host.exe'), { env: { ...process.env, TEMP: dir, TMP: dir } })
host.stderr.on('data', (d) => console.error(String(d)))
let id = 0
const waiting = new Map()
const slow = {}
createInterface({ input: host.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)(m); waiting.delete(m.id) })
host.on('exit', (c) => { for (const w of waiting.values()) w({ error: 'HOST EXIT ' + c }) })
async function call(cmd, args) {
  const m = await new Promise((r) => { waiting.set(++id, r); host.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n') })
  if (m.error) throw new Error(`${cmd}: ${m.error}`)
  return m.result
}
const edit = async (ops, scope = null) => {
  const t = performance.now()
  try { return await call('edit', { doc: 'a', scope, ops }) } finally { (slow[ops[0].op] ??= []).push(performance.now() - t) }
}
/** The message when Crystal or the host refuses, else null. */
const refusal = async (ops, scope) => { try { await edit(ops, scope); return null } catch (e) { return e.message } }

const problems = {}
const note = (what, f) => (problems[what] ??= []).push(f)
// Names of fields and temporary files stay out of the output.
const clean = (s) => s.replace(/\{[^}]*\}/g, '{…}').replace(/@\S+/g, '@…').replace(/[A-Z]:\\\S+/g, '…').slice(0, 170)
const shape = (m) => JSON.stringify([m.sections, m.objects, m.formulas.map((x) => [x.name, x.text]), m.fields, m.data])
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const NUM = /^(Int|Number|Currency|Decimal)/
let ok = 0, n = 0, subs = 0
for (const f of files) {
  const src = join(dir, 'a.rpt'), out = join(dir, `b${id}.rpt`)
  let mark = 'open'
  try {
    copyFileSync(join(folder, f), src)
    let m
    try { m = await call('open', { doc: 'a', path: src }); await call('save', { doc: 'a', path: out }) } catch (e) { note(`(skipped) ${clean(e.message)}`, f); continue } // Crystal cannot open or save it even untouched
    n++
    const first = shape(m)
    const table = m.fields.filter((x) => !/^\{[?@#]/.test(x.ds))
    const taken = new Set([...m.data.groups, ...m.data.sorts].map((x) => x.ds))
    const free = table.filter((x) => !taken.has(x.ds) && !/Blob|Memo|Bitmap|Picture|Unknown/.test(x.type))
    const str = free.find((x) => x.type === 'String'), num = free.find((x) => NUM.test(x.type)), date = free.find((x) => /^Date/.test(x.type))
    /** Saves, reads the copy back and compares what the editor was told with what the file holds. */
    const reopen = async (what, scope = null) => {
      // Crystal counts the uses of a formula again when it opens a report, so the counts may differ.
      const tidy = (x) => ({ ...x, formulas: x.formulas.map((q) => [q.name, q.text]) })
      const live = tidy(await call('model', { doc: 'a', scope }))
      await call('save', { doc: 'a', path: out })
      let again = await call('open', { doc: 'b', path: out })
      if (scope) again = await call('model', { doc: 'b', scope })
      await call('close', { doc: 'b' })
      again = tidy(again)
      for (const k of ['data', 'sections', 'formulas', 'fields']) if (!same(live[k], again[k])) note(`${what}: ${k} differ after save`, f)
      if (live.objects.length !== again.objects.length) note(`${what}: objects differ after save`, f)
      return again
    }
    const back = async (what, was) => {
      const u = await call('undo', { doc: 'a' })
      const now = await call('model', { doc: 'a' })
      if (shape(now) !== was) note(`${what}: undo differs`, f)
      return u
    }

    mark = 'filter'
    const any = table[0]
    if (any) {
      const text = `// ghi chú\r\nnot isnull(${any.ds})`
      const p = await edit([{ op: 'filter', text }])
      if (p.data?.filter !== text) note('filter not applied', f)
      const again = await reopen('filter')
      if (again.data.filter !== text) note('filter lost after save', f)
      await back('filter', first)
      for (const bad of ['1 + 1', `${any.ds} =`, `Count(${any.ds}) > 1`]) if (!(await refusal([{ op: 'filter', text: bad }]))) note('bad filter accepted', f)
      await edit([{ op: 'filter', group: true, text: `Count(${any.ds}) > 0` }])
      if ((await reopen('group filter')).data.groupFilter !== `Count(${any.ds}) > 0`) note('group filter lost', f)
      await back('group filter', first)
    }

    mark = 'sorts'
    const list = [...m.data.sorts, ...[str, num].filter(Boolean).map((x, i) => ({ ds: x.ds, dir: i }))]
    if (list.length) {
      const p = await edit([{ op: 'sorts', list: list.toReversed() }])
      if (!same((p.data ?? p.model.data).sorts, list.toReversed())) note('sorts not applied', f)
      await reopen('sorts')
      await edit([{ op: 'sorts', list: [] }])
      const bare = await reopen('no sorts')
      if (bare.data.sorts.length) note('sorts back after save', f)
      if (!same(bare.data.groups, m.data.groups)) note('sorting changed the groups', f)
      await call('undo', { doc: 'a' })
      await back('sorts', first)
      if (!(await refusal([{ op: 'sorts', list: [list[0], list[0]] }]))) note('same sort twice accepted', f)
    }

    mark = 'section format kept'
    // Structure changes must not lose print options set just before.
    const detail = m.sections.find((s) => s.kind === 4)
    const flags = { npa: true, blank: true, csup: 'RecordNumber < 0' }
    if (detail) await edit([{ op: 'section', name: detail.name, ...flags }])
    const flagged = shape(await call('model', { doc: 'a' }))
    const kept = (x) => { const s = x.sections.find((q) => q.name === detail?.name); return !s || Object.entries(flags).every(([k, v]) => s[k] === v) }

    mark = 'groups'
    const by = str ?? num
    if (by) {
      const p = await edit([{ op: 'groupAdd', ds: by.ds, dir: 1 }])
      const g = p.model.data.groups
      if (g.length !== m.data.groups.length + 1 || g.at(-1).ds !== by.ds || g.at(-1).dir !== 1) note('group not added', f)
      if (p.model.sections.length !== m.sections.length + 2 || g.at(-1).secs.length !== 2) note('group sections wrong', f)
      if (!p.model.objects.some((o) => o.sec === g.at(-1).secs[0] && /^GroupName/.test(o.ds ?? ''))) note('no group name in header', f)
      if (!kept(p.model)) note('section flags lost by group add', f)
      const again = await reopen('group add')
      if (!kept(again)) note('section flags lost after group add and save', f)
      if (!(await refusal([{ op: 'groupAdd', ds: by.ds }]))) note('same group twice accepted', f)
      const last = g.length - 1
      if (num) {
        mark = 'summary'
        for (const [group, kind] of [[last, 5], [-1, 8]]) {
          const why = await refusal([{ op: 'summary', ds: num.ds, how: 0, group }])
          if (why) { note(`summary refused: ${clean(why)}`, f); continue }
          const now = await call('model', { doc: 'a' })
          const made = now.objects.find((o) => /^Sum/.test(o.ds ?? '') && o.ds.includes(num.ds) && now.sections.find((s) => s.name === o.sec).kind === kind)
          if (!made) note('summary in the wrong place', f)
          else if (group >= 0 && !now.data.groups[group].secs.includes(made.sec)) note('summary in another group', f)
          const third = await edit([{ op: 'summary', ds: num.ds, how: 0, group }]) // again: a second field on the same total
          if (third.added?.length !== 1) note('second summary field missing', f)
          await reopen('summary')
          await call('undo', { doc: 'a' })
          await call('undo', { doc: 'a' })
          const r = await call('redo', { doc: 'a' })
          if (!r.model || r.model.objects.length !== now.objects.length) note('summary redo differs', f)
          await call('undo', { doc: 'a' })
        }
      }
      mark = 'group edit'
      if (last > 0) {
        const q = await edit([{ op: 'groupMove', index: last, to: 0 }])
        if (q.model.data.groups[0].ds !== by.ds) note('group not moved', f)
        await reopen('group move')
        await call('undo', { doc: 'a' })
      }
      if (date) {
        const q = await edit([{ op: 'groupEdit', index: last, ds: date.ds, date: 4 }])
        if (q.model.data.groups[last].ds !== date.ds || q.model.data.groups[last].date !== 4) note('group by month not applied', f)
        const q2 = await edit([{ op: 'groupEdit', index: last, date: 7, dir: 0 }])
        if (q2.model.data.groups[last].date !== 7 || q2.model.data.groups[last].dir !== 0) note('group by year not applied', f)
        await reopen('group edit')
        await call('undo', { doc: 'a' })
        await call('undo', { doc: 'a' })
      }
      mark = 'group delete'
      const no = await refusal([{ op: 'groupDelete', index: last }])
      // Formulas that were waiting for such a group now depend on it.
      if (no) note(`${/sẽ bị hỏng/.test(no) ? '(right) ' : ''}new group kept: ${clean(no)}`, f)
      else {
        const d = { model: await call('model', { doc: 'a' }) }
        if (d.model.data.groups.length !== last || d.model.sections.length !== m.sections.length) note('group not deleted', f)
        if (!kept(await reopen('group delete'))) note('section flags lost after group delete', f)
        await call('undo', { doc: 'a' })
      }
      await back('group add', flagged)
    }
    if (m.data.groups.length) {
      mark = 'existing group'
      const why = await refusal([{ op: 'groupDelete', index: 0 }])
      if (why) note(`existing group kept: ${clean(why)}`, f)
      else { await reopen('existing group delete'); await back('existing group delete', flagged) }
      const g = m.data.groups[0]
      await edit([{ op: 'groupEdit', index: 0, dir: g.dir === 1 ? 0 : 1 }])
      if ((await reopen('group direction')).data.groups[0].dir === g.dir) note('group direction lost', f)
      await back('group direction', flagged)
    }

    mark = 'parameters'
    const values = [{ v: 'A', d: 'Loại A' }, { v: 'B', d: '' }]
    await edit([{ op: 'paramAdd', name: 'orca_p', vt: 11, prompt: 'Chọn loại', multi: true, values }])
    let prm = (await reopen('parameter add')).data.params.find((x) => x.name === 'orca_p')
    if (!prm || prm.prompt !== 'Chọn loại' || !prm.multi || !same(prm.values, values)) note('parameter lost', f)
    if (!(await refusal([{ op: 'paramAdd', name: 'ORCA_P', vt: 11 }]))) note('same parameter twice accepted', f)
    if (str) {
      await edit([{ op: 'filter', text: `${str.ds} = {?orca_p}` }])
      if (!/lọc/.test(await refusal([{ op: 'paramDelete', name: 'orca_p' }]) ?? '')) note('deleted a parameter the filter uses', f)
      await call('undo', { doc: 'a' })
    }
    await edit([{ op: 'paramEdit', name: 'orca_p', vt: 9, multi: false, values: [{ v: '31/12/2024' }] }])
    prm = (await reopen('parameter edit')).data.params.find((x) => x.name === 'orca_p')
    if (prm?.vt !== 9 || prm.multi || prm.values[0]?.v !== '2024-12-31') note('parameter edit lost', f)
    if (!(await refusal([{ op: 'paramEdit', name: 'orca_p', values: [{ v: 'abc' }] }]))) note('bad date accepted', f)
    await edit([{ op: 'paramDelete', name: 'orca_p' }])
    if ((await reopen('parameter delete')).data.params.some((x) => x.name === 'orca_p')) note('parameter back after delete', f)
    for (let i = 0; i < 2; i++) await call('undo', { doc: 'a' })
    await back('parameter add', flagged)

    mark = 'schema'
    if (m.data.tables.length && m.data.tables.every((t) => t.xml)) {
      const xs = (t) => (t === 'String' ? 'string' : /^Date/.test(t) ? 'dateTime' : t === 'Boolean' ? 'boolean' : t === 'Int16s' ? 'short' : t === 'Int32s' ? 'int' : t === 'Currency' || t === 'Decimal' ? 'decimal' : t === 'Blob' ? 'base64Binary' : 'double')
      const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
      const xsd = (extra, skip) => `<?xml version="1.0" encoding="utf-8"?><xs:schema id="NewDataSet" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:msdata="urn:schemas-microsoft-com:xml-msdata"><xs:element name="NewDataSet" msdata:IsDataSet="true"><xs:complexType><xs:choice minOccurs="0" maxOccurs="unbounded">${
        [...new Map(m.data.tables.map((t) => [t.name, t])).values()].map((t) => `<xs:element name="${esc(t.name)}"><xs:complexType><xs:sequence>${
          [...new Map(table.map((x) => [x.ds, x])).values()].filter((x) => x.ds.startsWith(`{${t.alias}.`) && x.ds !== skip).map((x) => `<xs:element name="${esc(x.ds.slice(t.alias.length + 2, -1))}" type="xs:${xs(x.type)}" minOccurs="0"/>`).join('')
        }${extra ? '<xs:element name="orca_moi" type="xs:string" minOccurs="0"/>' : ''}</xs:sequence></xs:complexType></xs:element>`).join('')}</xs:choice></xs:complexType></xs:element></xs:schema>`
      // Column names with spaces and the like are not XML names, so this test cannot write them.
      const plain = table.every((x) => /^\{[\p{L}\w]+\.[\p{L}_][\p{L}\w]*\}$/u.test(x.ds)) && m.data.tables.every((t) => /^[\p{L}_][\p{L}\w]*$/u.test(t.name))
      if (!plain) note('(schema skipped: names are not XML names)', f)
      else {
        const good = join(dir, 'moi.xsd'), bad = join(dir, 'thieu.xsd')
        writeFileSync(good, xsd(true))
        const why = await refusal([{ op: 'schema', path: `"${good}"` }])
        if (why) note(`schema refused: ${clean(why)}`, f)
        else {
          const again = await reopen('schema')
          if (!again.fields.some((x) => /\.orca_moi\}$/.test(x.ds))) note('new column missing', f)
          if (again.data.tables.some((t) => t.at !== good)) note('schema path not kept', f)
          if (again.objects.length !== m.objects.length) note('schema lost objects', f)
          await back('schema', flagged)
        }
        const used = m.objects.find((o) => o.kind === 1 && table.some((x) => x.ds === o.ds))
        if (used) {
          writeFileSync(bad, xsd(false, used.ds))
          if (!/thiếu cột/.test(await refusal([{ op: 'schema', path: bad }]) ?? '')) note('schema without a used column accepted', f)
        }
      }
      if (!(await refusal([{ op: 'schema', path: join(dir, 'khongco.xsd') }]))) note('missing schema file accepted', f)
    }

    mark = 'subreport'
    for (const name of m.data.subs.slice(0, 3)) {
      subs++
      const s = await call('model', { doc: 'a', scope: name })
      if (s.scope !== name) note('subreport not opened', f)
      const sub = shape(s)
      const text = s.objects.find((o) => o.kind === 2 && !o.locked), sec = s.sections.find((x) => x.kind === 4)
      const ops = [{ op: 'section', name: sec.name, h: sec.h + 600 }, { op: 'add', sec: sec.name, x: 60, y: 0, w: 1800, h: 240, text: 'Thử' }, { op: 'formulaAdd', name: 'orca_sub', text: '1 + 1' }]
      if (text) ops.push({ op: 'set', name: text.name, props: { b: !text.b } })
      const p = await edit(ops, name)
      await reopen('subreport', name)
      const mainNow = await call('undo', { doc: 'a', scope: null }) // undo from the main report goes to the subreport
      if (mainNow.model?.scope !== name || shape(mainNow.model) !== sub) note('subreport undo differs', f)
      const r = await call('redo', { doc: 'a', scope: name })
      if (!r.objects.some((o) => o.name === p.added[0])) note('subreport redo differs', f)
      const del = await edit([{ op: 'delete', name: p.added[0] }, { op: 'formulaDelete', name: 'orca_sub' }], name)
      if (!del.removed.includes(p.added[0])) note('subreport delete', f)
      const sf = s.fields.find((x) => !/^\{[?@#]/.test(x.ds) && !s.data.groups.some((g) => g.ds === x.ds) && x.type === 'String')
      if (sf) {
        const why = await refusal([{ op: 'groupAdd', ds: sf.ds }], name)
        if (why) note(`subreport group refused: ${clean(why)}`, f)
        else { if ((await reopen('subreport group', name)).data.groups.length !== s.data.groups.length + 1) note('subreport group lost', f); await call('undo', { doc: 'a', scope: name }) }
      }
      if (shape(await call('model', { doc: 'a', scope: null })) !== flagged) note('main report changed by a subreport edit', f)
      await call('undo', { doc: 'a', scope: name })
      await call('undo', { doc: 'a', scope: name })
      if (shape(await call('model', { doc: 'a', scope: name })) !== sub) note('subreport undo all differs', f)
    }

    mark = 'undo all'
    for (let i = 0; i < 60; i++) if (!(await call('undo', { doc: 'a', scope: null })).canUndo) break
    if (shape(await call('model', { doc: 'a', scope: null })) !== first) note('undo all differs', f)
    await call('save', { doc: 'a', path: out })
    await call('close', { doc: 'a' })
    if (Object.entries(problems).filter(([k]) => !/^\(|^existing group kept|^summary refused/.test(k)).flatMap(([, v]) => v).filter((x) => x === f).length === 0) ok++
  } catch (e) { note(`${mark} | ${clean(e.message)}`, f); if (/HOST EXIT/.test(e.message)) break }
}
host.stdin.end()
console.log(`${ok}/${n} reports passed, ${subs} subreports (${files.length - n} skipped: Crystal cannot open or save them untouched)`)
for (const [k, v] of Object.entries(problems)) console.log(`${v.length}x ${k}\n    ${[...new Set(v)].slice(0, 3).join(', ')}`)
if (process.env.TIMES) for (const [k, v] of Object.entries(slow)) console.log(`${k}: ${Math.round(v.reduce((a, b) => a + b) / v.length)} ms avg, ${Math.round(Math.max(...v))} max`)
if (host.exitCode === null) await new Promise((r) => host.on('exit', r))
rmSync(dir, { recursive: true, force: true })

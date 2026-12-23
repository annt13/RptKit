// Previews with real data and SQL/ODBC connections over real reports, on temporary copies, with invented data.
// node test/source.mjs <folder> [count] [shard/shards]   Prints counts and problems, never report content.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ACCESS, accessMaker, merge, tablesOf, writeXml, writeXsd } from './data.mjs'

// The messages checked below are the Vietnamese ones.
process.env.RPTKIT_LANG = 'vi'

const [folder, count = '100', shard = '0/1'] = process.argv.slice(2)
const [part, parts] = shard.split('/').map(Number)
const all = readdirSync(folder).filter((f) => /\.rpt$/i.test(f)).sort()
const step = Math.max(1, Math.floor(all.length / +count))
const files = all.filter((_, i) => i % step === 0).slice(0, +count).filter((_, i) => i % parts === part)
const dir = mkdtempSync(join(tmpdir(), 'rptsrc-'))
const PASSWORD = 'Zq7-secret-Pw9'

let host, id = 0, heard = '' // everything the host ever answered or logged, to prove the password is not in it
const waiting = new Map()
function start() {
  host = spawn(join(import.meta.dirname, '../bin/rpt-host.exe'), { env: { ...process.env, TEMP: dir, TMP: dir } })
  host.stderr.on('data', (d) => { heard += d })
  createInterface({ input: host.stdout }).on('line', (l) => { heard += l; const m = JSON.parse(l); waiting.get(m.id)?.(m); waiting.delete(m.id) })
  host.on('exit', (c) => { for (const w of waiting.values()) w({ error: 'HOST EXIT ' + c }); waiting.clear() })
}
start()
async function call(cmd, args) {
  if (host.exitCode !== null) start()
  const m = await new Promise((r) => { waiting.set(++id, r); host.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n') })
  if (m.error) throw new Error(m.error)
  return m.result
}

const problems = {}, outcomes = {}
const note = (what, f) => (problems[what] ??= []).push(f)
const tally = (what) => { outcomes[what] = (outcomes[what] ?? 0) + 1 }
// Names of fields, tables and files stay out of the output.
const clean = (s) => s.replace(/\{[^}]*\}/g, '{…}').replace(/@\S+/g, '@…').replace(/[A-Z]:\\[^\n;]*/g, '…').replace(/(cột[^:]*|bảng|Công thức|tham số|table) [^:\n.]+/gi, '$1 …').replace(/\s+/g, ' ').slice(0, 150)
const access = accessMaker()

/** Refusals, parameters, OLE DB and bad input, on a few reports with one table. */
async function edges(f, m, tables, out) {
  const t = tables[0], xml = join(dir, 'e.xml'), csv = join(dir, 'e.csv')
  const str = m.fields.find((x) => x.type === 'String' && !/^\{[?@#]/.test(x.ds)), num = m.fields.find((x) => x.type === 'Number' && !/^\{[?@#]/.test(x.ds))
  const key = m.data.tables[0].conn.key
  const model = async () => shape(await call('model', { doc: 'a', scope: null }))
  const before = await model()
  const refused = async (what, run, pattern) => {
    try { await run(); note(`edge: ${what} was accepted`, f) }
    catch (e) {
      if (!pattern.test(e.message)) note(`edge: ${what}: ${clean(e.message)}`, f)
      else tally(`edge: ${what} refused`)
      if (e.message.includes(PASSWORD)) note('password in an error message', f)
    }
  }
  const connect = (op) => () => call('edit', { doc: 'a', scope: null, ops: [{ op: 'connect', key, type: 'string', user: '', password: '', subs: true, ...op }] })
  const good = join(dir, `e${n}.accdb`), short = join(dir, `f${n}.accdb`), locked = join(dir, `g${n}.accdb`)
  await access.make(good, tables)
  await access.make(short, [{ ...t, columns: t.columns.slice(1) }])
  await access.make(locked, tables, PASSWORD)
  await refused('a source missing a column', connect({ server: ACCESS + short }), /thiếu cột/)
  await refused('a password inside the connection string', connect({ server: ACCESS + good + ';PWD=' + PASSWORD }), /Đừng ghi/)
  await refused('a wrong password', connect({ server: ACCESS + locked, password: 'x' + PASSWORD }), /Không kết nối được/)
  await refused('a database that is not there', connect({ server: ACCESS + join(dir, 'none.accdb') }), /Không kết nối được/)
  if (await model() !== before) note('edge: a refused connection changed the report', f)

  // OLE DB, through the Access provider: the same way SQL Server is reached.
  await connect({ type: 'oledb', provider: 'Microsoft.ACE.OLEDB.12.0', server: good })()
  await call('save', { doc: 'a', path: out })
  const ole = await call('open', { doc: 'b', path: out })
  await call('close', { doc: 'b' })
  if (ole.data.tables[0].conn.type !== 'oledb' || ole.data.tables[0].conn.server !== good) note('edge: OLE DB connection lost after save', f)
  writeXml(xml, tables)
  const print = async (extra) => call('preview', { doc: 'p', path: out, csv, source: 'xml', file: xml, params: [], ...extra })
  await print()
  const fromXml = lines(csv)
  await print({ source: 'db', logins: {} })
  if (lines(csv) !== fromXml) note('edge: OLE DB values differ from XML', f)
  else tally('edge: OLE DB same values')
  await call('undo', { doc: 'a' })
  if (await model() !== before) note('edge: undo of OLE DB differs', f)

  // A parameter the report's filter uses.
  await call('edit', { doc: 'a', scope: null, ops: [{ op: 'paramAdd', name: 'orca_p', vt: 11 }] })
  await call('edit', { doc: 'a', scope: null, ops: [{ op: 'filter', text: `${str.ds} = {?orca_p}` }] })
  await call('save', { doc: 'a', path: out })
  const info = await call('printInfo', { doc: 'p', path: out })
  if (!info.params.some((p) => p.name === 'orca_p' && p.kind === 'String')) note('edge: parameter not listed', f)
  const given = (v) => [...answers(info.params.filter((p) => p.name !== 'orca_p')), { name: 'orca_p', sub: null, values: [{ v }] }]
  await print({ params: given('ALPHA2') })
  if (/ALPHA[13]/.test(lines(csv))) note('edge: parameter not applied', f)
  else tally('edge: parameter applied')
  await refused('a parameter without a value', () => print({ params: [] }), /tham số/)
  await refused('a value that matches nothing', () => print({ params: given('nothing') }), /Không còn dòng nào/)
  await call('undo', { doc: 'a' }); await call('undo', { doc: 'a' })
  await call('save', { doc: 'a', path: out })

  // Bad files.
  writeXml(xml, [{ ...t, name: t.name + '_other' }, { ...t, name: 'second' }])
  await refused('a file without the table', () => print(), /Thiếu bảng/)
  writeFileSync(xml, '<NewDataSet><a>')
  await refused('a broken file', () => print(), /không phải XML/)
  writeFileSync(xml, '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///c:/windows/win.ini">]><NewDataSet><Table><a>&e;</a></Table></NewDataSet>')
  await refused('a file with a DTD', () => print(), /XML/)
  if (num) {
    const column = num.ds.slice(1, -1).split(/\.(.*)/)[1]
    writeXml(xml, [t], { withSchema: false })
    writeFileSync(xml, readFileSync(xml, 'utf8').replace(new RegExp(`<${column}>[^<]*</`, 'g'), `<${column}>1,5</`))
    await refused('text in a number column', () => print(), /sai kiểu/)
  }
  writeXml(xml, [t], { rows: 0 })
  await refused('a file without rows', () => print(), /không có dòng nào|Thiếu bảng/i)
}

const value = { String: 'ALPHA1', Number: '1001', Currency: '1001', Boolean: 'true', Date: '2024-03-01', DateTime: '2024-03-01 01:30:00', Time: '01:00' }
const answers = (params) => params.map((p) => ({ name: p.name, sub: p.sub, values: [p.range === 'RangeValue' ? { from: value[p.kind], to: value[p.kind] } : { v: value[p.kind] }] }))
// The print time is on many reports: that is the clock, not the data.
const lines = (file) => readFileSync(file, 'latin1').replace(/\d\d?:\d\d([:.]\d\d)?/g, 'time').split(/\r?\n/).filter(Boolean).sort().join('\n')
const shape = (m) => JSON.stringify([m.fields.map((f) => f.ds.toLowerCase()).sort(), m.objects.map((o) => [o.name, o.ds, o.text, o.x, o.y]), m.formulas.map((f) => [f.name, f.text]), m.data.filter, m.data.groups, m.data.sorts])

let n = 0, shown = 0, odbc = 0, edged = 0, inside = 0
for (const f of files) {
  const src = join(dir, 'a.rpt'), out = join(dir, `o${n}.rpt`), xml = join(dir, `d${n}.xml`), csv = join(dir, `p${n}.csv`)
  let mark = 'open'
  try {
    copyFileSync(join(folder, f), src)
    let m
    try { m = await call('open', { doc: 'a', path: src }); await call('save', { doc: 'a', path: out }) } catch { tally('skipped: Crystal cannot open or save it'); continue }
    n++
    const models = [m]
    for (const sub of m.data.subs) models.push(await call('model', { doc: 'a', scope: sub }))
    await call('model', { doc: 'a', scope: null })
    const perScope = models.map(tablesOf)
    const tables = merge(perScope)
    if (!tables.length || tables.some((t) => !t.columns.length)) { tally('skipped: no tables'); continue }
    const single = models.length === 1 && tables.length === 1

    const print = async (path, extra = {}) => {
      const info = await call('printInfo', { doc: 'p', path })
    rmSync(csv, { force: true }) // never compare against an earlier print
      return call('preview', { doc: 'p', path, csv, source: 'xml', file: xml, params: answers(info.params), ...extra })
    }

    // A column with no value in any row only exists in a file that carries its schema.
    const withSchema = n % 2 === 0 || tables.some((t) => t.columns.some((c) => /Blob|Picture|Bitmap|Unknown/.test(c.type)))
    // ---- real data from a file ----
    mark = 'xml'
    writeXml(xml, tables, { withSchema })
    let printed = null
    try {
      const info = await print(out)
      printed = info.csvFailed ? null : lines(csv)
      if (info.csvFailed) tally('note: PDF printed, Crystal cannot export this one to CSV so values are not compared')
      shown++
      tally(info.replaced.length ? 'xml: printed, unavailable formulas named' : 'xml: printed')
      if (!(info.pages >= 1)) note('xml: no pages', f)
      const fieldsShown = m.objects.some((o) => /^\{[^@?#]/.test(o.ds ?? ''))
      if (fieldsShown && !/ALPHA\d|1[,. ]?00\d|2024|3\/0?\d/.test(printed)) tally('xml: note - no invented value visible in the CSV')
    } catch (e) {
      if (/không chạy được/.test(e.message)) tally('xml: refused, formula fails on invented data')
      else if (/Không còn dòng nào/.test(e.message)) tally('xml: every row filtered out (said so)')
      else note(`xml: ${clean(e.message)}`, f)
    }
    const info = await call('printInfo', { doc: 'p', path: out })
    if (info.savedData) tally('note: report carries saved data')

    if (printed !== null) {
      // The report's own filter is applied as it is.
      mark = 'filter'
      const str = models[0].fields.find((x) => x.type === 'String' && !/^\{[?@#]/.test(x.ds))
      if (str && !m.data.filter.trim()) {
        const run = async (text) => {
          await call('edit', { doc: 'a', scope: null, ops: [{ op: 'filter', text }] })
          await call('save', { doc: 'a', path: out })
          try { return await print(out) } finally { await call('undo', { doc: 'a' }) }
        }
        try {
          await run(`${str.ds} = 'ALPHA2'`)
          // With one table, only the matching row may be printed.
          const kept = lines(csv)
          if (single && /ALPHA[13]/.test(kept)) note('filter: rows it excludes were printed', f)
          if (kept.includes('ALPHA2')) tally('filter: the matching row is on the page')
          try { const none = await run(`${str.ds} = 'no such value'`); if (!none.notes?.some((x) => /Không còn dòng nào/.test(x))) note('filter: nothing left was not said', f) }
          catch (e) { if (!/Không còn dòng nào/.test(e.message)) throw e }
          tally('filter applied, and nothing left said')
        } catch (e) { note(`filter: ${clean(e.message)}`, f) }
        await call('save', { doc: 'a', path: out })
      }
      // A missing column is named, not filled with nothing.
      mark = 'missing'
      const used = models[0].objects.map((o) => o.ds).find((ds) => /^\{[^@?#][^{}]*\.[^{}]*\}$/.test(ds ?? ''))
      if (used) {
        const [alias, column] = used.slice(1, -1).split(/\.(.*)/)
        const table = models[0].data.tables.find((t) => t.alias === alias)
        if (table) {
          writeXml(xml, tables.map((t) => (t.name === table.name ? { ...t, columns: t.columns.filter((c) => c.name !== column) } : t)))
          try { await print(out); note('a missing used column was accepted', f) }
          catch (e) { if (e.message.includes(column)) tally('missing column named'); else note(`missing: ${clean(e.message)}`, f) }
          writeXml(xml, tables, { withSchema })
        }
      }
    }

    mark = 'edges'
    const names = models[0].fields.filter((x) => !/^\{[?@#]/.test(x.ds))
    if (single && edged < 4 && printed !== null && !m.data.filter.trim() && names.some((x) => x.type === 'String') && tables[0].columns.every((c) => /^[A-Za-z_]\w*$/.test(c.name) && !/Blob|Picture|Bitmap|Unknown/.test(c.type))) {
      edged++
      await edges(f, m, tables, out)
      await call('save', { doc: 'a', path: out })
    }

    // ---- one subreport alone ----
    mark = 'subreport'
    const inner = models[1]?.data.tables[0]
    if (inner && inside < 4) {
      const sub = m.data.subs[0], file = join(dir, `sub${n}.accdb`), kept = join(dir, `sub${n}.rpt`)
      try {
        await access.make(file, merge([perScope[1]]))
        const main = shape(await call('model', { doc: 'a', scope: null })), was = shape(await call('model', { doc: 'a', scope: sub }))
        await call('edit', { doc: 'a', scope: sub, ops: [{ op: 'connect', key: inner.conn.key, type: 'string', server: ACCESS + file, user: '', password: '' }] })
        inside++
        await call('save', { doc: 'a', path: kept })
        const opened = await call('open', { doc: 'b', path: kept })
        const there = await call('model', { doc: 'b', scope: sub })
        await call('close', { doc: 'b' })
        if (!there.data.tables.some((t) => t.conn.type === 'string')) note('subreport: connection lost after save', f)
        if (opened.data.tables.some((t) => t.conn.type !== 'xml')) note('subreport: the main report changed too', f)
        try { await call('preview', { doc: 'p', path: kept, source: 'db', logins: {}, params: [] }); note('subreport: printed a report that is partly a dataset from its connection', f) }
        catch (e) { if (!/dataset/.test(e.message)) note(`subreport: ${clean(e.message)}`, f); else tally('subreport: switched alone; partly-dataset report not printed from connection') }
        await call('undo', { doc: 'a' })
        if (shape(await call('model', { doc: 'a', scope: sub })) !== was || shape(await call('model', { doc: 'a', scope: null })) !== main) note('subreport: undo differs', f)
      } catch (e) { tally(`subreport: switch refused: ${clean(e.message)}`) }
      await call('model', { doc: 'a', scope: null })
    }

    // ---- the same data from a database through ODBC ----
    mark = 'database'
    const db = join(dir, `db${n}.accdb`)
    const password = n % 2 ? PASSWORD : ''
    try { await access.make(db, tables, password) } catch { tally('odbc: skipped, Access cannot hold these tables'); continue }
    const before = shape(await call('model', { doc: 'a', scope: null }))
    const connect = { op: 'connect', key: m.data.tables[0].conn.key, type: 'string', server: ACCESS + db, user: '', password, subs: true }
    // Tables of one report may name different schema files: each is its own connection.
    const keys = [...new Set(models.flatMap((x) => x.data.tables.map((t) => t.conn.key)))]
    let edits = 0
    try {
      for (const key of keys) {
        if (!(await call('model', { doc: 'a', scope: null })).data.tables.some((t) => t.conn.key === key) && keys.length > 1 && models[0].data.tables.every((t) => t.conn.key !== key)) continue
        await call('edit', { doc: 'a', scope: null, ops: [{ ...connect, key }] })
        edits++
      }
    } catch (e) {
      tally(`odbc: switch refused: ${clean(e.message)}`)
      while (edits--) await call('undo', { doc: 'a' })
      if (shape(await call('model', { doc: 'a', scope: null })) !== before) note('a refused switch changed the report', f)
      continue
    }
    // Subreports that had a connection of their own.
    for (const sub of m.data.subs) {
      for (const t of (await call('model', { doc: 'a', scope: sub })).data.tables) {
        if (t.conn.type !== 'xml') continue
        try { await call('edit', { doc: 'a', scope: sub, ops: [{ ...connect, key: t.conn.key, subs: false }] }); edits++ } catch { /* already switched with its neighbour */ }
      }
    }
    odbc++
    const live = await call('model', { doc: 'a', scope: null })
    const saved = join(dir, `s${n}.rpt`)
    await call('save', { doc: 'a', path: saved })
    let again = await call('open', { doc: 'b', path: saved })
    if (again.data.tables.some((t) => t.conn.type !== 'string')) note('odbc: connection lost after save', f)
    if (shape(again) !== shape(live)) note('odbc: report differs after reopening', f)
    for (const sub of m.data.subs) if ((await call('model', { doc: 'b', scope: sub })).data.tables.some((t) => t.conn.type !== 'string')) note('odbc: subreport connection not saved', f)
    await call('close', { doc: 'b' })
    const bytes = readFileSync(saved)
    if (bytes.includes(PASSWORD) || bytes.includes(Buffer.from(PASSWORD, 'utf16le'))) note('password written into the .rpt', f)
    if ((await call('printInfo', { doc: 'p', path: saved })).savedData) note('data saved into the .rpt', f)

    mark = 'database preview'
    const logins = Object.fromEntries((await call('printInfo', { doc: 'p', path: saved })).connections.map((c) => [c.key, { user: '', password }]))
    if (password) {
      try { await print(saved, { source: 'db', logins: {} }); note('printed without the password', f) }
      catch (e) { if (!/đăng nhập/.test(e.message)) tally(`odbc: without password: ${clean(e.message)}`) }
    }
    try {
      await print(saved, { source: 'db', logins })
      if (printed !== null) {
        if (lines(csv) === printed) tally('odbc: same values as from XML')
        else { note('odbc: values differ from XML', f); if (process.env.KEEP) { writeFileSync(csv + '.xmlv', printed); writeFileSync(csv + '.dbv', lines(csv)) } }
      } else tally('odbc: printed (XML had not)')
    } catch (e) {
      if (printed === null && /không chạy được|Không còn dòng/.test(e.message)) tally('odbc: refused like XML')
      else note(`database preview: ${clean(e.message)}`, f)
    }

    // ---- and back to the dataset ----
    mark = 'back'
    const xsd = join(dir, `x${n}.xsd`)
    writeXsd(xsd, tables)
    for (let i = 0; i < edits; i++) await call('undo', { doc: 'a' })
    if (shape(await call('model', { doc: 'a', scope: null })) !== before) note('undo of the switch differs', f)
    for (let i = 0; i < edits; i++) await call('redo', { doc: 'a' })
    if (shape(await call('model', { doc: 'a', scope: null })) !== shape(live)) note('redo of the switch differs', f)
    try {
      await call('edit', { doc: 'a', scope: null, ops: [{ op: 'schema', path: xsd, subs: true }] })
      const home = join(dir, `h${n}.rpt`)
      await call('save', { doc: 'a', path: home })
      again = await call('open', { doc: 'b', path: home })
      if (again.data.tables.some((t) => t.conn.type !== 'xml')) note('back: still not a dataset after save', f)
      await call('close', { doc: 'b' })
      if (printed !== null) {
        await print(home)
        if (lines(csv) === printed) tally('back to XML: same values')
        else note('back to XML: values differ', f)
      }
    } catch (e) { note(`back: ${clean(e.message)}`, f) }
    mark = 'close'
    await call('close', { doc: 'a' })
  } catch (e) { note(`${mark}: ${clean(e.message)}`, f) }
}
if (heard.includes(PASSWORD)) note('password appeared in an answer or the log', '-')
access.stop()
host.stdin.end()
await new Promise((r) => (host.exitCode === null ? host.on('exit', r) : r()))
if (process.env.KEEP) console.log('kept', dir); else try { rmSync(dir, { recursive: true, force: true }) } catch { /* Crystal may still hold a file for a moment */ }
console.log(`reports ${n}, printed from XML ${shown}, switched to ODBC ${odbc}`)
for (const [k, v] of Object.entries(outcomes).sort()) console.log(`  ${v}  ${k}`)
const list = Object.entries(problems)
console.log(list.length ? `PROBLEMS (${list.length} kinds)` : 'no problems')
for (const [k, v] of list) console.log(`  ${v.length}× ${k}   e.g. ${v.slice(0, 2).join(', ')}`)

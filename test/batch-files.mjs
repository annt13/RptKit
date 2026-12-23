// Batch editing over many copies of real reports: dry run, apply, reopen, restore, and what goes wrong on the way.
// node test/batch-files.mjs <folder> [count] [shard/shards]   Prints counts and problems, never report content.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBatch } from '../src/batch.mjs'
import { Session, createWorkspace } from '../src/session.mjs'
import { createUnsaved } from '../src/unsaved.mjs'
import { setLang } from '../src/lang.mjs'

// The messages checked below are the Vietnamese ones.
setLang('vi')

const [folder, count = '90', shard = '0/1'] = process.argv.slice(2)
const [part, parts] = shard.split('/').map(Number)
const all = readdirSync(folder).filter((f) => /\.rpt$/i.test(f)).sort()
const step = Math.max(1, Math.floor(all.length / +count))
const picked = all.filter((_, i) => i % step === 0).slice(0, +count).filter((_, i) => i % parts === part)

const base = mkdtempSync(join(tmpdir(), 'rptbatch-'))
// A TEMP of its own, so that other runs on this computer do not show up in the count of leftovers.
mkdirSync(join(base, 'tmp'))
process.env.TEMP = process.env.TMP = join(base, 'tmp')
const dir = join(base, 'files'), backups = join(base, 'backups'), outside = join(base, 'outside')
for (const d of [dir, join(dir, 'sub'), outside]) mkdirSync(d)
const hash = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
let passed = 0, failed = 0
const check = (what, ok, more = '') => { ok ? passed++ : failed++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : String(more).slice(0, 300)) }
const clean = (s) => String(s).replace(/"[^"]*"/g, '"…"').replace(/\{[^}]*\}/g, '{…}').replace(/@\S+/g, '@…').slice(0, 170)
const tally = (rows) => rows.reduce((n, r) => ((n[r.status] = (n[r.status] ?? 0) + 1), n), {})
const tmpOrca = () => readdirSync(tmpdir()).filter((f) => f.startsWith('orca-rpt-ai-')).length
const tempBefore = tmpOrca()

// Half of the files in a subfolder, so that the walk is used.
const paths = picked.map((f, i) => { const p = join(dir, i % 2 ? 'sub' : '', `${String(i).padStart(3, '0')}.rpt`); copyFileSync(join(folder, f), p); return p })
const names = new Map(paths.map((p, i) => [p, picked[i]]))
writeFileSync(join(dir, '000a-broken.rpt'), 'not a report')
copyFileSync(paths[0], join(outside, 'o.rpt'))
symlinkSync(outside, join(dir, 'link'), 'junction')
const everything = () => [join(dir, '000a-broken.rpt'), join(outside, 'o.rpt'), ...paths]
const snapshot = () => new Map(everything().map((p) => [p, hash(p)]))

const TEXT = ' ::'
const changes = [
  { type: 'font', from: 'Times New Roman', name: 'Arial' },
  { type: 'replaceText', find: ':', replace: TEXT },
  { type: 'replaceFormula', find: ' then ', replace: ' Then ' },
  { type: 'props', match: 'Text*', set: { grow: true } }
]

/** The objects of a report and its subreports, by place and name. */
async function read(path, ws, host) {
  const s = await Session.open(path, { host, workspace: ws })
  try {
    const main = await s.model()
    const out = new Map()
    for (const scope of ['', ...main.data.subs]) for (const o of (scope ? await s.model(scope) : main).objects) out.set(`${scope}/${o.name}`, o)
    return out
  } finally {
    await s.close()
  }
}

try {
  const before = snapshot()
  const batch = createBatch({ root: backups, hosts: 2 })
  const unsaved = createUnsaved(backups)

  // ---- refusals before any file is opened ----
  const refused = async (what, args) => check(what, await batch.dryRun({ folder: dir, ...args }).then(() => false, () => true))
  await refused('no changes is refused', { changes: [] })
  await refused('unknown change is refused', { changes: [{ type: 'format' }] })
  await refused('braces in a text replacement are refused', { changes: [{ type: 'replaceText', find: '{a}', replace: 'b' }] })
  await refused('unknown property is refused', { changes: [{ type: 'props', match: '*', set: { password: 'x' } }] })
  await refused('missing folder is refused', { folder: join(base, 'none'), changes })

  // ---- an editor tab with unsaved edits ----
  const held = paths[1]
  await unsaved.opened('tab', readFileSync(held), true)
  await unsaved.changed('tab', Buffer.from('edited'))
  // ---- a read-only file ----
  const locked = paths[2]
  chmodSync(locked, 0o444)

  // ---- dry run ----
  let t = performance.now()
  const plan = await batch.dryRun({ folder: dir, changes })
  const dryTime = (performance.now() - t) / 1000
  console.log('dry run', JSON.stringify(tally(plan.rows)), `${dryTime.toFixed(0)} s`)
  check('every report file is listed, links are not followed', plan.rows.length === paths.length + 1, `${plan.rows.length}`)
  check('dry run changes no byte', everything().every((p) => hash(p) === before.get(p)))
  const row = (p) => plan.rows.find((r) => r.path === p)
  check('broken file is listed as unopenable', row(join(dir, '000a-broken.rpt')).status === 'unopenable')
  check('file with unsaved editor edits is skipped', row(held).status === 'skip' && /chưa lưu/.test(row(held).notes[0]), JSON.stringify(row(held)))
  check('read-only file is skipped', row(locked).status === 'skip' && /chỉ đọc/.test(row(locked).notes[0]))
  const planned = plan.rows.filter((r) => r.status === 'change')
  check('most files would change', planned.length > paths.length * .6, `${planned.length}/${paths.length}`)
  for (const r of plan.rows.filter((r) => r.status === 'error')) console.log('  dry-run error', names.get(r.path) ?? r.file, clean(r.notes[0]))
  const skipped = plan.rows.flatMap((r) => (r.status === 'change' ? r.notes : []))
  console.log(`  items skipped inside changed files: ${skipped.length}`)
  for (const [why, n] of Object.entries(skipped.reduce((m, s) => { const k = clean(s.slice(s.lastIndexOf(': ') + 2)); m[k] = (m[k] ?? 0) + 1; return m }, {})).slice(0, 8)) console.log(`    ${n} × ${why}`)

  // ---- a file changed after the dry run, then apply ----
  const changed = planned[1].path
  const edited = Buffer.concat([readFileSync(changed), Buffer.alloc(16)])
  writeFileSync(changed, edited)
  t = performance.now()
  const run = await batch.apply(plan)
  console.log('apply', JSON.stringify(tally(run.rows)), `${((performance.now() - t) / 1000).toFixed(0)} s`)
  const stale = run.rows.find((r) => r.path === changed)
  check('file changed on disk is left alone', stale.status === 'skip' && readFileSync(changed).equals(edited), JSON.stringify(stale))
  writeFileSync(changed, readFileSync(join(folder, names.get(changed))))
  const done = run.rows.filter((r) => r.status === 'done')
  check('every planned file is written', done.length === planned.length - 1, `${done.length}/${planned.length - 1} ${clean(run.rows.find((r) => r.status === 'error')?.notes[0])}`)
  check('files not planned are untouched', paths.filter((p) => !done.some((r) => r.path === p) && p !== changed).every((p) => hash(p) === before.get(p)))
  check('no temporary file is left in the folders', [dir, join(dir, 'sub')].every((d) => readdirSync(d).every((f) => !f.endsWith('.orca-tmp'))))

  // ---- reopen and compare with what the originals said ----
  const ws = createWorkspace()
  let host = ws.host(), compared = 0, wrong = []
  const expectText = (s) => s.split(/(\{[^{}]*\})/).map((x, i) => (i % 2 ? x : x.replaceAll(':', TEXT))).join('')
  for (const r of done) {
    try {
      const was = await read(join(folder, names.get(r.path)), ws, host), now = await read(r.path, ws, host)
      const bad = []
      if (was.size !== now.size) bad.push('object count')
      const skippedHere = r.notes.length > 0
      for (const [key, a] of was) {
        const b = now.get(key)
        if (!b) { bad.push('lost object'); continue }
        if (a.locked || skippedHere) continue
        if (a.text !== undefined && b.text !== expectText(a.text)) bad.push('text')
        // Old reports also spell it "times New Roman": the font names are matched without case.
        if (a.font?.toLowerCase() === 'times new roman' ? b.font !== 'Arial' : a.font !== b.font) bad.push('font')
        if (a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h || a.ds !== b.ds || a.size !== b.size) bad.push('unrelated property')
      }
      compared++
      if (bad.length) wrong.push(`${names.get(r.path)}: ${[...new Set(bad)].join(', ')}`)
    } catch (e) {
      wrong.push(`${names.get(r.path)}: ${clean(e.message)}`)
      await host.stop(); host = ws.host()
    }
  }
  await host.stop(); ws.remove()
  console.log(`  reopened and compared: ${compared}`)
  check('every written file holds exactly the changes', wrong.length === 0, wrong.slice(0, 6).join('; '))

  // ---- restore ----
  const touched = done[0].path, keep = readFileSync(touched)
  writeFileSync(touched, Buffer.concat([keep, Buffer.alloc(16)]))
  const back = await batch.restore(run.id)
  console.log('restore', JSON.stringify(tally(back.rows)))
  check('a file edited after the batch is not overwritten', back.rows.find((r) => r.path === touched).status === 'skip' && readFileSync(touched).length === keep.length + 16)
  writeFileSync(touched, keep)
  const rest = await batch.restore(run.id)
  check('restore can be run again', rest.rows.every((r) => r.status === 'done'), JSON.stringify(tally(rest.rows)))
  check('restore gives byte-identical files', paths.every((p) => hash(p) === before.get(p)), paths.filter((p) => hash(p) !== before.get(p)).map((p) => names.get(p)).slice(0, 5).join())
  check('the batch is in the history', (await batch.history()).some((b) => b.id === run.id && b.files === done.length))
  check('a made-up batch id is refused', await batch.restore('..\\..\\x').then(() => false, () => true))

  // ---- cancel ----
  const stop = new AbortController()
  const some = await batch.dryRun({ folder: dir, changes: [changes[3]] })
  let seen = 0
  const cancelled = await batch.apply(some, { signal: stop.signal, onRow: () => { if (++seen === 3) stop.abort() } })
  const wrote = cancelled.rows.filter((r) => r.status === 'done')
  check('cancel stops the run after the files in hand', cancelled.cancelled && cancelled.rows.length < cancelled.total && cancelled.rows.length <= 5, `${cancelled.rows.length}/${cancelled.total}`)
  check('after cancel every file is whole: written or untouched', paths.filter((p) => !wrote.some((r) => r.path === p)).every((p) => hash(p) === before.get(p)))
  await batch.restore(cancelled.id)
  check('cancelled batch restores byte-identical', paths.every((p) => hash(p) === before.get(p)))

  // ---- Crystal dies in the middle of an apply ----
  const again = await batch.dryRun({ folder: dir, changes: [changes[3]] })
  let n = 0, killed = 0
  const hostPids = () => execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} AND Name='rpt-host.exe'").ProcessId`]).toString().split(/\s+/).filter(Boolean).map(Number)
  const hurt = await batch.apply(again, { onRow: () => { if (++n === 4) { const [pid] = hostPids(); if (pid) { process.kill(pid); killed++ } } } })
  console.log('apply with a killed host', JSON.stringify(tally(hurt.rows)))
  const ok = hurt.rows.filter((r) => r.status === 'done')
  check('a dead host fails at most its own file, the others are written', killed === 1 && hurt.rows.length === hurt.total && hurt.total - ok.length <= 2, `${killed} ${ok.length}/${hurt.total}`)
  check('failed files are untouched', hurt.rows.filter((r) => r.status !== 'done').every((r) => hash(r.path) === before.get(r.path)))
  await batch.restore(hurt.id)
  check('that batch restores byte-identical', paths.every((p) => hash(p) === before.get(p)))

  // ---- conditions and schema ----
  const none = await batch.dryRun({ folder: dir, condition: { text: 'zz-no-report-says-this' }, changes: [changes[3]] })
  check('a condition nothing meets changes nothing', none.rows.every((r) => r.status !== 'change'), JSON.stringify(tally(none.rows)))
  const font = await batch.dryRun({ folder: dir, pattern: '00*.rpt', condition: { font: 'times new roman' }, changes: [changes[3]] })
  check('name pattern and font condition narrow the files', font.total <= 11 && font.total > 0 && font.rows.some((r) => r.status === 'change'), JSON.stringify(tally(font.rows)))

  // A schema made from one report's own tables, for three copies of it; the other report lacks those tables.
  const schemaDir = join(base, 'schema')
  mkdirSync(schemaDir)
  const ws2 = createWorkspace()
  const host2 = ws2.host()
  let source = null, fields = null
  for (const p of paths) {
    const s = await Session.open(p, { host: host2, workspace: ws2 }).catch(() => null)
    if (!s) continue
    const m = await s.model()
    await s.close()
    if (m.data.subs.length || !m.data.tables.length || !m.data.tables.every((x) => x.xml)) continue
    source = p
    fields = { tables: m.data.tables, fields: m.fields.filter((f) => !/^\{[?@#]/.test(f.ds)) }
    break
  }
  await host2.stop(); ws2.remove()
  if (source) {
    const TYPES = { String: 'string', Int32s: 'int', Int16s: 'short', Int8s: 'byte', Number: 'double', Currency: 'decimal', Boolean: 'boolean', Date: 'date', DateTime: 'dateTime', Time: 'time' }
    const escape = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
    const element = (name) => escape(name.replace(/ /g, '_x0020_'))
    const tables = fields.tables.map((t) => `<xs:element name="${element(t.name)}"><xs:complexType><xs:sequence>${fields.fields.filter((f) => f.ds.startsWith(`{${t.alias}.`)).map((f) => `<xs:element name="${element(f.ds.slice(t.alias.length + 2, -1))}" type="xs:${TYPES[f.type] ?? 'base64Binary'}" minOccurs="0"/>`).join('')}</xs:sequence></xs:complexType></xs:element>`).join('')
    const xsd = join(schemaDir, 'moi.xsd')
    writeFileSync(xsd, `<?xml version="1.0" encoding="utf-8"?><xs:schema id="DS" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:msdata="urn:schemas-microsoft-com:xml-msdata"><xs:element name="DS" msdata:IsDataSet="true"><xs:complexType><xs:choice minOccurs="0" maxOccurs="unbounded">${tables}</xs:choice></xs:complexType></xs:element></xs:schema>`)
    const d2 = join(base, 'schemarun')
    mkdirSync(d2)
    for (const i of [0, 1, 2]) copyFileSync(source, join(d2, `s${i}.rpt`))
    const otherXsd = join(schemaDir, 'khac.xsd')
    writeFileSync(otherXsd, '<?xml version="1.0"?><xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="Khac"><xs:complexType><xs:sequence><xs:element name="A" type="xs:string"/></xs:sequence></xs:complexType></xs:element></xs:schema>')
    const wrongPlan = await batch.dryRun({ folder: d2, changes: [{ type: 'schema', path: otherXsd }, changes[3]] })
    check('a schema without the tables fails each file with a reason', wrongPlan.rows.every((r) => r.status === 'error' && r.notes[0]), JSON.stringify(tally(wrongPlan.rows)))
    const schemaPlan = await batch.dryRun({ folder: d2, changes: [{ type: 'schema', path: xsd }] })
    check('schema change is planned', schemaPlan.rows.every((r) => r.status === 'change'), clean(schemaPlan.rows[0].notes[0] ?? JSON.stringify(tally(schemaPlan.rows))))
    const schemaRun = await batch.apply(schemaPlan)
    check('schema change is written', schemaRun.rows.every((r) => r.status === 'done'), clean(schemaRun.rows[0].notes[0]))
    const second = await batch.dryRun({ folder: d2, changes: [{ type: 'schema', path: xsd }] })
    check('after reopening, the files already point at the new schema', second.rows.every((r) => r.status === 'nochange'), JSON.stringify(tally(second.rows)))
    await batch.restore(schemaRun.id)
    check('schema batch restores byte-identical', [0, 1, 2].every((i) => hash(join(d2, `s${i}.rpt`)) === before.get(source)))
  } else console.log('  (no report with dataset tables and no subreport in this shard: schema not tried)')

  check('nothing outside the folder changed', hash(join(outside, 'o.rpt')) === before.get(join(outside, 'o.rpt')))
  check('working folders are removed', tmpOrca() <= tempBefore, `${tempBefore} → ${tmpOrca()}`)
  chmodSync(locked, 0o666)
} finally {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  console.log(`files ${picked.length}: ${passed} passed, ${failed} failed`)
  process.exitCode = failed ? 1 : 0
}

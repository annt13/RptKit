// Regression tests for the findings of the review of the merged branch. Works on copies only.
// node test/review.mjs <folder of reports> [section ...]   Sections: b1 s1 s2 s3 s6 m1 m2 m3 m4 m5 m6 m8 m9 xsd
// INSPECT=<rpt-host.exe> reads reports back with that build, so that this file can also judge an older one.
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createBackups } from '../src/backups.mjs'
import { createBatch, listFiles } from '../src/batch.mjs'
import { createBatchPanel } from '../src/batch-panel.mjs'
import { createUnsaved } from '../src/unsaved.mjs'
import * as sessions from '../src/session.mjs'
import { setLang } from '../src/lang.mjs'

// The messages checked below are the Vietnamese ones.
process.env.RPTKIT_LANG = 'vi'
setLang('vi')
const { Session, createWorkspace } = sessions

const reports = resolve(process.argv[2])
const only = process.argv.slice(3)
const work = mkdtempSync(join(tmpdir(), 'rptreview-'))
let passed = 0, failed = 0
const check = (what, ok, more = '') => {
  if (ok) passed++
  else failed++
  console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more).slice(0, 400))
}
/** A new folder holding copies of the named reports. */
function copies(name, ...files) {
  const dir = join(work, name)
  mkdirSync(dir, { recursive: true })
  for (const f of files) copyFileSync(join(reports, f), join(dir, f))
  return dir
}
const batch = (name) => createBatch({ root: join(work, `${name}-backups`, 'backups'), hosts: 1 })

/** Models of a report and its subreports, read by a host of its own. */
async function inspect(path) {
  const exe = process.env.INSPECT ?? fileURLToPath(new URL('../bin/rpt-host.exe', import.meta.url))
  const child = spawn(exe, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let id = 0
  const send = async (cmd, args) => {
    child.stdin.write(`${JSON.stringify({ ...args, cmd, id: ++id, doc: 'i' })}\n`)
    const answer = JSON.parse((await lines.next()).value)
    if (answer.error) throw new Error(answer.error)
    return answer.result
  }
  const copy = join(work, `inspect-${Date.now()}-${Math.random().toString(36).slice(2)}.rpt`)
  copyFileSync(path, copy)
  try {
    const main = await send('open', { path: copy })
    const models = [main]
    for (const sub of main.data.subs) models.push(await send('model', { scope: sub }))
    return models
  } finally {
    child.stdin.end()
    rmSync(copy, { force: true })
  }
}
const runsOf = (o) => o.runs ?? (o.font === undefined ? [] : [[o.font, o.size, o.b, o.i, o.u]])
const fonts = (models) => new Map(models.flatMap((m, s) => m.objects.filter((o) => o.font !== undefined).map((o) => [`${s}/${o.name}`, runsOf(o)])))
const set = (runs) => JSON.stringify([...new Set(runs.map((r) => JSON.stringify(r)))].sort())
/** Objects whose formats are not the old ones passed through `expected`. */
const wrong = (before, after, expected) => [...before].filter(([name, runs]) => set(runs.map(expected)) !== set(after.get(name) ?? [])).map(([name]) => name)

/** Runs `work` on a report opened by the engine of this build, and saves what it leaves when asked to. */
async function edit(path, work, save = false) {
  const workspace = createWorkspace(), host = workspace.host()
  const backups = { keep: async () => '', link: async () => {} }
  try {
    const session = await Session.open(path, { host, workspace, backups })
    const out = await work(session, await session.model())
    if (save) await session.save()
    return out
  } finally {
    await host.stop()
    workspace.remove()
  }
}

/** The worker side of the dialog, with its own backups and three copies of one report. */
function panelOn(name) {
  process.env.ORCA_RPT_BACKUPS = join(work, `${name}-panel`, 'backups')
  const dir = copies(name)
  for (const f of ['a.rpt', 'b.rpt', 'c.rpt']) copyFileSync(join(reports, 'BaoCaoI.rpt'), join(dir, f))
  const panel = createBatchPanel(() => {})
  /** Sends one request and, when it starts a run, follows it to the end. */
  const ask = async (action, args = {}) => {
    const answer = await panel.handle({ action, ...args })
    if (answer.error) throw new Error(answer.error)
    if (answer.job === undefined) return answer
    for (;;) {
      const status = await panel.handle({ action: 'status', job: answer.job })
      if (status.running) { await new Promise((r) => setTimeout(r, 100)); continue }
      if (status.error) throw new Error(status.error)
      if (action === 'dry') ask.dryJob = answer.job
      ask.last = { ...status, job: answer.job }
      return status
    }
  }
  const sup = (f) => !readFileSync(join(dir, f)).equals(readFileSync(join(reports, 'BaoCaoI.rpt')))
  return { panel, ask, dir, sup }
}

const sections = {
  /** S1: replacing in formulas reaches running total conditions, and tells what it cannot reach. */
  async s1() {
    const file = 'BangTTluong_nscl.rpt', dir = copies('running', file)
    const plan = await batch('running').dryRun({ folder: dir, changes: [{ type: 'replaceFormula', find: '>0', replace: '>5' }] })
    const row = plan.rows[0]
    check('running total condition is changed', row.status === 'change' && row.changes.some((l) => /Running total #RTotal0/.test(l)), [row.status, row.changes, row.notes])
    await batch('running').apply(plan)
    const after = (await inspect(join(dir, file)))[0].data.running.find((r) => r.name === 'RTotal0')
    check('and the file holds the new condition', after?.eval.formula?.includes('>5'), after)

    // A name that only a sort or a group holds cannot be rewritten: the file must not read as unchanged.
    const other = copies('sorted', 'Bangchamcong_.rpt'), path = join(other, 'Bangchamcong_.rpt')
    const only = await edit(path, async (session, model) => {
      const used = JSON.stringify([model.objects, model.formulas, model.sections, model.data.filter, model.data.groupFilter, model.data.sorts, model.data.groups, model.data.running])
      const ds = model.fields.map((f) => f.ds).find((d) => d.startsWith('{') && !d.startsWith('{?') && !used.includes(d.slice(1, -1)))
      await session.edit([{ op: 'sorts', list: [{ ds, dir: 0 }] }])
      return ds
    }, true)
    const left = (await batch('sorted').dryRun({ folder: other, changes: [{ type: 'replaceFormula', find: only.slice(1, -1), replace: 'Khac.Field' }] })).rows[0]
    check('a match it cannot change is listed, not reported as no change', left.status === 'skip' && left.notes.some((n) => /Sắp xếp/.test(n)), [only, left.status, left.notes])
  },

  /** S2: "uses field" looks where nothing on the page shows the field. */
  async s2() {
    const uses = async (name, make) => {
      const dir = copies(name, 'Bangchamcong_.rpt'), path = join(dir, 'Bangchamcong_.rpt')
      const ds = await edit(path, async (session, model) => {
        const ds = model.fields.filter((f) => f.ds.startsWith('{')).map((f) => f.ds).find((d) => !JSON.stringify([model.objects, model.formulas, model.sections, model.data.filter, model.data.sorts, model.data.groups, model.data.running]).includes(d))
        await make(session, model, ds)
        return ds
      }, true)
      const plan = await batch(name).dryRun({ folder: dir, condition: { field: ds.slice(1, -1) }, changes: [{ type: 'props', match: '*', set: { sup: true } }] })
      check(`"uses field" finds a field only in ${name}`, plan.rows[0].status === 'change', [ds, plan.rows[0].status, plan.rows[0].notes])
    }
    await uses('the record selection', (s, m, ds) => s.edit([{ op: 'filter', text: `${ds} = ${ds}` }]))
    await uses('a sort', (s, m, ds) => s.edit([{ op: 'sorts', list: [{ ds, dir: 0 }] }]))
    await uses('a section condition', (s, m, ds) => s.edit([{ op: 'section', name: m.sections[0].name, csup: `IsNull(${ds})` }]))
    await uses('a running total', (s, m, ds) => s.edit([{ op: 'runningAdd', name: 'rvTest', ds, how: 9 }]))
  },

  /** S3: a rename that Windows refuses must not fail the run, or call a replaced file a failure. */
  async s3() {
    const rename = fsp.rename
    /** Refuses renames onto `name` while `refuse` says so. */
    const failing = (name, refuse) => {
      let n = 0
      fsp.rename = async (from, to) => {
        if (String(to).endsWith(name) && refuse(++n)) throw Object.assign(new Error('EPERM: injected'), { code: 'EPERM' })
        return rename(from, to)
      }
      syncBuiltinESMExports()
    }
    const six = (name) => {
      const dir = copies(name)
      for (let i = 1; i <= 6; i++) copyFileSync(join(reports, 'BaoCaoI.rpt'), join(dir, `r${i}.rpt`))
      return dir
    }
    const bytes = (dir) => readdirSync(dir).filter((f) => f.endsWith('.rpt')).map((f) => readFileSync(join(dir, f)))
    const run = async (name, refuse) => {
      const dir = six(name), engine = batch(name), was = bytes(dir)
      const plan = await engine.dryRun({ folder: dir, changes: [{ type: 'props', match: '*', set: { sup: true } }] })
      let id
      failing('manifest.json', refuse)
      let result
      try { result = await engine.apply(plan, { onBatch: (b) => (id = b) }) } finally { failing('nothing', () => false) }
      const changed = bytes(dir).map((b, i) => !b.equals(was[i]))
      return { dir, engine, was, changed, rows: result.rows, id: result.id ?? id }
    }
    const once = await run('once', (n) => n === 3)
    check('one refused rename: every file is done', once.rows.every((r) => r.status === 'done') && once.changed.every(Boolean), once.rows.map((r) => [r.status, r.notes[0]]))

    // Refused for good after the first file is recorded: that file is replaced, the rest cannot be recorded.
    const stuck = await run('stuck', (n) => n > 2)
    const truthful = stuck.rows.every((r, i) => (r.status === 'done') === stuck.changed[i])
    check('refused for good: a replaced file is never reported as failed', truthful && stuck.changed.some(Boolean), stuck.rows.map((r, i) => [r.status, stuck.changed[i], r.notes[0]]))
    await stuck.engine.restore(stuck.id)
    check('and the batch can still be restored', bytes(stuck.dir).every((b, i) => b.equals(stuck.was[i])))

    const root = join(work, 'index', 'backups'), backups = createBackups(root)
    failing('index.json', (n) => n <= 6)
    const first = await backups.keep(Buffer.from('one')).then(() => 'kept', () => 'refused')
    await backups.keep(Buffer.from('two')).catch(() => {})
    failing('nothing', () => false)
    check('a failed index write is reported', first === 'refused', first)
    let index = ''
    try { index = readFileSync(join(root, 'index.json'), 'utf8') } catch {}
    check('and the next one still writes the index', JSON.parse(index || '[]').length === 2, index)
  },

  /** M1: a malformed notification must not end the MCP server. */
  async m1() {
    const server = spawn(process.execPath, [fileURLToPath(new URL('../mcp/server.mjs', import.meta.url)), '--root', copies('mcp')], { stdio: ['pipe', 'pipe', 'ignore'] })
    const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]()
    for (const params of ['null', '5', '"x"', '[]']) server.stdin.write(`{"jsonrpc":"2.0","method":"notifications/cancelled","params":${params}}\n`)
    server.stdin.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n')
    const answer = await Promise.race([lines.next().then((l) => l.value), new Promise((r) => setTimeout(r, 10_000))])
    check('the server answers after malformed notifications', answer && JSON.parse(answer).id === 1, answer ?? 'no answer')
    server.stdin.end()
    server.kill()
  },

  /** M2: a name pattern with many stars must not freeze the process. */
  async m2() {
    const dir = copies('names')
    writeFileSync(join(dir, `${'a'.repeat(40)}.rpt`), '')
    writeFileSync(join(dir, 'Bao cao 1.rpt'), '')
    const started = Date.now()
    const found = await listFiles(dir, { pattern: `${'*a'.repeat(9)}*b` })
    check('many stars against a long name answer at once', found.length === 0 && Date.now() - started < 2000, `${Date.now() - started} ms`)
    const names = async (pattern) => (await listFiles(dir, { pattern })).length
    check('* and ? still match as before', [await names('bao*'), await names('Bao cao ?.rpt'), await names('*.rpt'), await names('Bao?.rpt'), await names('*cao*1*')].join() === '1,1,2,0,1')
  },

  /** M3: the number of skipped items is not cut with the list. */
  async m3() {
    let file
    for (const f of readdirSync(reports).filter((f) => f.endsWith('.rpt')).slice(0, 200)) {
      const models = await inspect(join(reports, f)).catch(() => null)
      if (models?.[0].objects.filter((o) => o.font === undefined).length > 45) { file = f; break }
    }
    const dir = copies('many', file)
    const row = (await batch('many').dryRun({ folder: dir, changes: [{ type: 'props', match: '*', set: { b: true } }] })).rows[0]
    check('more than 40 skipped items are all counted', row.skipped > 45 && row.notes.length <= 41 && /nữa không liệt kê/.test(row.notes.at(-1)), [file, row.skipped, row.notes.length])
  },

  /** M4 and M5, through the requests the editor makes. */
  async m4() {
    const { panel, ask, dir, sup } = panelOn('left')
    const changes = [{ type: 'props', match: '*', set: { sup: true } }]
    const other = copies('other', 'BaoCaoI.rpt')
    await ask('dry', { folder: other, changes })
    const before = await ask('apply', { job: ask.dryJob })
    const dry = await ask('dry', { folder: dir, changes })
    const unticked = dry.rows.findIndex((r) => r.file === 'b.rpt')
    await ask('restore', { batchId: before.batchId }) // another tab: its rows replace the job's
    const applied = await ask('apply', { job: ask.dryJob, without: [unticked] })
    check('an unticked file stays unticked after another run', applied.rows.map((r) => r.file).sort().join() === 'a.rpt,c.rpt' && !sup('b.rpt'), applied.rows.map((r) => [r.file, r.status]))
    await panel.stop()
  },

  async m5() {
    const { panel, ask, dir } = panelOn('held')
    const unsaved = createUnsaved(process.env.ORCA_RPT_BACKUPS)
    const bytes = readFileSync(join(dir, 'a.rpt'))
    await unsaved.opened('gone-tab', bytes, true)
    await unsaved.changed('gone-tab', Buffer.from('edited in the tab'))
    const changes = [{ type: 'props', match: '*', set: { sup: true } }]
    const held = await ask('dry', { folder: dir, pattern: 'a.rpt', changes })
    check('a file a tab holds is skipped and can be released', held.rows[0].status === 'skip' && held.rows[0].held === true, held.rows[0])
    await ask('release', { job: ask.dryJob, i: 0 })
    const free = await ask('dry', { folder: dir, pattern: 'a.rpt', changes })
    check('once released it is changed', free.rows[0].status === 'change', free.rows[0])
    await panel.stop()
  },

  /** M6: the folders a killed process left are removed at the next start, and nothing else. */
  async m6() {
    const code = `import(${JSON.stringify(new URL('../src/session.mjs', import.meta.url).href)}).then((s) => { console.log(s.createWorkspace().dir); `
    const child = (rest) => spawn(process.execPath, ['-e', code + rest], { stdio: ['ignore', 'pipe', 'inherit'] })
    const line = async (c) => (await createInterface({ input: c.stdout })[Symbol.asyncIterator]().next()).value
    const killed = child('process.kill(process.pid) })'), running = child('setTimeout(() => {}, 60000) })')
    const left = await line(killed), used = await line(running)
    await new Promise((r) => (killed.exitCode !== null || killed.signalCode ? r() : killed.once('exit', r)))
    const unmarked = mkdtempSync(join(tmpdir(), 'orca-rpt-ai-'))
    batch('sweep') // a start of the batch engine sweeps
    check('the folder of a killed process is removed', !existsSync(left), left)
    check('the folder of a running one and an unmarked one stay', existsSync(used) && existsSync(unmarked))
    running.kill()
    await new Promise((r) => running.once('exit', r))
    sessions.sweepWorkspaces()
    rmSync(unmarked, { recursive: true, force: true }) // made by this test
  },

  /** M8: a property Crystal rewrites by itself must not excuse a lost edit of it. */
  async m8() {
    const model = (w) => ({ objects: [{ name: 'Text1', w }], sections: [], formulas: [], data: {} })
    // Untouched, 100 is saved as 101. Edited to 300, the save brings back 101.
    check('a lost edit of a noisy property is caught', sessions.unexplained(model(300), model(101), model(100), model(101)).join() === 'objects:Text1:w')
    check('the noise itself is still excused', sessions.unexplained(model(100), model(101), model(100), model(101)).length === 0)
  },

  /** M9: an error met while verifying a save names no server. */
  async m9() {
    const session = new Session()
    const empty = { objects: [], sections: [], formulas: [], data: { subs: [], tables: [] } }
    let reads = 0
    session.workspace = createWorkspace()
    session.id = 's'
    session.host = {
      send: async (log, cmd, args) => {
        if (cmd === 'save') writeFileSync(args.path, 'saved')
        // The first read is the live model; the second is of the copy opened again.
        if (cmd === 'model' && ++reads === 2) return { error: 'Logon failed. Server=db-secret-01;UID=admin9' }
        return { result: empty }
      }
    }
    const message = await session.verified().then(() => '', (e) => e.message)
    session.workspace.remove()
    check('verification errors hide the server and user', /Logon failed/.test(message) && !/db-secret-01|admin9/.test(message), message)
  },

  /** S6: the rule for a table's database and schema (qualify.cs); there is no SQL Server to try it on. */
  async s6() {
    const root = fileURLToPath(new URL('..', import.meta.url)), exe = join(work, 'qualify.exe')
    const build = readFileSync(join(root, 'host', 'build.ps1'), 'utf8')
    const gac = join(process.env.windir, 'Microsoft.NET', 'assembly')
    // The same references as the host: it is compiled in whole, with the test as the entry point.
    const names = [...build.match(/\$refs = ([\s\S]*?)\|/)[1].matchAll(/'([\w.]+)'/g)].map((m) => m[1])
    const dll = (name) => ['GAC_64', 'GAC_MSIL'].flatMap((g) => {
      const at = join(gac, g, name)
      return existsSync(at) ? readdirSync(at).map((v) => join(at, v, `${name}.dll`)).filter(existsSync) : []
    })[0]
    const refs = [...names.map(dll), ...['Foundation', 'Storage', 'Data'].map((n) => join(process.env.windir, 'System32', 'WinMetadata', `Windows.${n}.winmd`)),
      dll('System.Runtime'), dll('System.Runtime.InteropServices.WindowsRuntime')]
    execFileSync(join(process.env.windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
      ['/nologo', '/platform:x64', '/target:exe', '/main:QualifyTest', `/out:${exe}`, '/r:System.Web.Extensions.dll', ...refs.map((r) => `/r:${r}`), join(root, 'host', '*.cs'), join(root, 'test', 'qualify.cs')], { stdio: 'pipe' })
    let out
    try { out = execFileSync(exe, { encoding: 'utf8' }) } catch (e) { out = e.stdout || e.message }
    check('database and schema are kept, and dropped only where there are none', out.trim() === 'all kept', out)
  },

  /** A schema that includes or imports another cannot fetch from the network or read outside its folder. */
  async xsd() {
    const hits = []
    const server = createServer((q, r) => { hits.push(q.url); r.end('<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"/>') }).listen(0)
    await new Promise((r) => server.once('listening', r))
    const at = `http://127.0.0.1:${server.address().port}`
    const dir = join(work, 'schema', 'inside')
    mkdirSync(dir, { recursive: true })
    const xs = 'xmlns:xs="http://www.w3.org/2001/XMLSchema"'
    const table = (name) => `<xs:element name="${name}"><xs:complexType><xs:sequence><xs:element name="c" type="xs:string"/></xs:sequence></xs:complexType></xs:element>`
    const schema = (head) => `<?xml version="1.0"?><xs:schema ${xs}>${head}${table('here')}</xs:schema>`
    writeFileSync(join(dir, '..', 'outside.xsd'), `<xs:schema ${xs}>${table('outside')}</xs:schema>`)
    writeFileSync(join(dir, 'beside.xsd'), `<xs:schema ${xs}>${table('beside')}</xs:schema>`)
    writeFileSync(join(dir, 'deeper.xsd'), schema(`<xs:include schemaLocation="${at}/deep.xsd"/>`))
    const bad = {
      web: `<xs:include schemaLocation="${at}/a.xsd"/>`, import: `<xs:import namespace="urn:x" schemaLocation="${at}/b.xsd"/>`,
      above: '<xs:include schemaLocation="../outside.xsd"/>', absolute: `<xs:include schemaLocation="${join(dir, '..', 'outside.xsd')}"/>`,
      share: '<xs:include schemaLocation="\\\\127.0.0.1\\share\\a.xsd"/>', second: '<xs:include schemaLocation="deeper.xsd"/>'
    }
    const workspace = createWorkspace(), host = workspace.host()
    try {
      copyFileSync(join(reports, 'BaoCaoI.rpt'), join(work, 'schema', 'r.rpt'))
      const session = await Session.open(join(work, 'schema', 'r.rpt'), { host, workspace })
      const read = async (name, head) => {
        writeFileSync(join(dir, `${name}.xsd`), schema(head))
        return session.edit([{ op: 'schema', path: join(dir, `${name}.xsd`) }]).then(() => 'applied', (e) => e.message)
      }
      for (const [name, head] of Object.entries(bad)) {
        const answer = await read(name, head)
        check(`schema refused: ${name}`, /Chỉ được trỏ tới file/.test(answer), answer)
      }
      const fine = await read('fine', '<xs:include schemaLocation="beside.xsd"/>')
      check('a file beside it may be included', !/Chỉ được trỏ|Không đọc được/.test(fine), fine)
      check('nothing was fetched', hits.length === 0, hits)
    } finally {
      await host.stop()
      workspace.remove()
      server.close()
    }
  },

  /** B1: a batch font or size change touches only the runs that match, and says so. */
  async b1() {
    const run = async (name, file, change, expected, listed) => {
      const dir = copies(name, file), path = join(dir, file)
      const before = fonts(await inspect(path))
      const engine = batch(name)
      const plan = await engine.dryRun({ folder: dir, changes: [{ type: 'font', ...change }] })
      const row = plan.rows[0]
      check(`${name}: the dry run finds the file`, row.status === 'change', [row.status, row.notes])
      await engine.apply(plan)
      const after = fonts(await inspect(path))
      const bad = wrong(before, after, expected)
      check(`${name}: only the matching runs change`, row.status === 'change' && bad.length === 0, bad.map((n) => [n, before.get(n), after.get(n)]))
      listed?.(row, before)
    }
    const mixed = (before) => [...before].filter(([, runs]) => runs.length > 1).map(([n]) => n.split('/')[1])
    await run('font', 'Khamtienmeap.rpt', { from: 'Times New Roman', name: 'Tahoma' },
      ([name, ...rest]) => [name.toLowerCase() === 'times new roman' ? 'Tahoma' : name, ...rest],
      (row, before) => check('font: the dry run shows the run that stays', row.changes.some((l) => /Arial 10.*giữ nguyên/.test(l)), [mixed(before), row.changes]))
    await run('size', 'd_dutruthang_auto.rpt', { size: 11 }, ([name, , ...style]) => [name, 11, ...style],
      (row) => check('size: the dry run says the object mixes sizes', row.changes.some((l) => /trộn cỡ chữ/.test(l)), row.changes))
    // The old font is only in a later run of an object, which used to be skipped.
    await run('later', 'Khamtienmeap.rpt', { from: 'Arial', name: 'Verdana' },
      ([name, ...rest]) => [name.toLowerCase() === 'arial' ? 'Verdana' : name, ...rest])

    const dir = copies('filter', 'Khamtienmeap.rpt')
    const plan = await batch('filter').dryRun({ folder: dir, condition: { font: 'arial' }, changes: [{ type: 'props', match: '*', set: { sup: false, b: true } }] })
    check('filter: "uses font" looks at every run', plan.rows[0].status !== 'filtered', plan.rows[0].status)

    const workspace = createWorkspace(), host = workspace.host()
    try {
      const session = await Session.open(join(dir, 'Khamtienmeap.rpt'), { host, workspace })
      const read = async () => JSON.stringify([...fonts([await session.model()])])
      const was = await read()
      const target = (await session.model()).objects.find((o) => o.runs)
      await session.edit([{ op: 'set', name: target?.name, props: { runFont: { from: 'Arial', name: 'Verdana', size: 9 } } }])
      const now = await read()
      await session.undo()
      const undone = await read()
      await session.undo(true)
      check('undo and redo of a run change', now !== was && undone === was && (await read()) === now)
    } catch (e) {
      check('undo and redo of a run change', false, e.message)
    } finally {
      await host.stop()
      workspace.remove()
    }
  }
}

for (const [name, section] of Object.entries(sections)) {
  if (only.length && !only.includes(name)) continue
  try { await section() } catch (e) { check(`${name} ran to the end`, false, e.message) }
}
rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
console.log(`${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)

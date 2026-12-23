// Regression tests for the findings of the review of the merged branch. Works on copies only.
// node test/review.mjs <folder of reports> [section ...]   Sections: b1 s1 s2 s3
// INSPECT=<rpt-host.exe> reads reports back with that build, so that this file can also judge an older one.
import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createBackups } from '../src/backups.mjs'
import { createBatch } from '../src/batch.mjs'
import { Session, createWorkspace } from '../src/session.mjs'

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

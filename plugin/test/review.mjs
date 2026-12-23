// Regression tests for the findings of the review of the merged branch. Works on copies only.
// node test/review.mjs <folder of reports> [section ...]   Sections: b1
// INSPECT=<rpt-host.exe> reads reports back with that build, so that this file can also judge an older one.
import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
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

const sections = {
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

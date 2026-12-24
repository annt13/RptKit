// Deleting subreports, and groups holding one, on temporary copies. The SDK corrupts memory when a subreport that
// was opened is removed, so every case also closes the report and wants the host to end by itself, with code 0.
// node test/subreport.mjs [folder] [count]   Without a folder it makes its own report. Prints counts and problems only.
import { execFileSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [folder, count = '20'] = process.argv.slice(2)
const dir = mkdtempSync(join(tmpdir(), 'rptsub-'))

function make() {
  const windir = process.env.windir ?? 'C:\\Windows', exe = join(dir, 'make.exe')
  const dll = (name) => {
    for (const gac of ['GAC_64', 'GAC_MSIL']) {
      const root = join(windir, 'Microsoft.NET/assembly', gac, name)
      if (existsSync(root)) return join(root, readdirSync(root)[0], `${name}.dll`)
    }
    throw new Error(`Missing ${name}`)
  }
  const ras = ['ClientDoc', 'Controllers', 'DataDefModel', 'ReportDefModel', 'CommonObjectModel', 'CommLayer'].map((n) => `CrystalDecisions.ReportAppServer.${n}`)
  execFileSync(join(windir, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', '/codepage:65001', '/platform:x64', `/out:${exe}`, '/r:System.Data.dll', '/r:System.Xml.dll',
    ...['CrystalDecisions.CrystalReports.Engine', 'CrystalDecisions.Shared', ...ras].map((n) => `/r:${dll(n)}`), join(import.meta.dirname, 'subreport-make.cs')])
  execFileSync(exe, [dir])
  return join(dir, 'made.rpt')
}

let hosts = 0
class Host {
  waiting = new Map(); id = 0; code = null
  constructor() {
    const temp = join(dir, `t${++hosts}`)
    mkdirSync(temp)
    this.child = spawn(join(import.meta.dirname, '../bin/rpt-host.exe'), { windowsHide: true, env: { ...process.env, TEMP: temp, TMP: temp, RPTKIT_LANG: 'en' } })
    this.child.stdin.on('error', () => {})
    this.ended = new Promise((r) => this.child.on('exit', (code) => { this.code = code; for (const w of this.waiting.values()) w({ error: 'HOST EXIT' }); r(code) }))
    createInterface({ input: this.child.stdout }).on('line', (l) => { const m = JSON.parse(l); this.waiting.get(m.id)(m); this.waiting.delete(m.id) })
  }
  async call(cmd, args = {}) {
    if (this.code !== null) throw new Error(`${cmd}: HOST EXIT`)
    const m = await new Promise((r) => { this.waiting.set(++this.id, r); this.child.stdin.write(JSON.stringify({ id: this.id, cmd, doc: 'a', scope: null, ...args }) + '\n') })
    if (m.error) throw new Error(`${cmd}: ${m.error}`)
    return m.result
  }
  /** Closes the report and the host: a corrupted one stops here with another code. */
  async end() {
    try { await this.call('close') } catch { /* the code tells */ }
    this.child.stdin.end()
    const timer = setTimeout(() => this.child.kill(), 15_000)
    const code = await this.ended
    clearTimeout(timer)
    return code
  }
}

/** The whole report as the editor sees it, each subreport too. */
async function everything(host) {
  const all = { '': await host.call('model') }
  for (const name of all[''].data.subs) all[name] = await host.call('model', { scope: name })
  await host.call('model')
  return all
}
const plain = (m) => { const { canUndo, canRedo, ...rest } = m; return rest }
/** `all` without the subreports, objects and group that were deleted. */
function without(all, subs, { objects = [], group } = {}) {
  const out = {}
  for (const [name, m] of Object.entries(all)) if (!subs.includes(name)) out[name] = structuredClone(plain(m))
  const main = out['']
  const secs = group === undefined ? [] : main.data.groups.splice(group, 1)[0].secs
  main.sections = main.sections.filter((s) => !secs.includes(s.name))
  main.objects = main.objects.filter((o) => !subs.includes(o.sub) && !objects.includes(o.name) && !secs.includes(o.sec))
  main.data.subs = main.data.subs.filter((s) => !subs.includes(s))
  return out
}
const text = (all) => JSON.stringify(Object.fromEntries(Object.entries(all).map(([k, m]) => [k, plain(m)])))

const problems = {}
const note = (what, f) => (problems[what] ??= []).push(f)
let done = 0
async function scenario(what, file, steps) {
  const host = new Host(), copy = join(dir, `${what.replace(/\W+/g, '-')}-${hosts}.rpt`), saved = `${copy}.out.rpt`
  copyFileSync(file, copy)
  const label = `${what}: ${folder ? file.split(/[\\/]/).pop() : 'made'}`
  try {
    await host.call('open', { path: copy })
    const before = await everything(host) // opens every subreport, which is what the SDK cannot take
    const named = (sub) => before[''].objects.find((o) => o.sub === sub).name
    const edit = (ops, scope = null) => host.call('edit', { ops, scope })
    const del = (...subs) => edit(subs.map((s) => ({ op: 'delete', name: named(s) })))
    const wanted = await steps({ host, before, edit, del, named })
    if (text(await everything(host)) !== text(wanted)) note('editor differs', label)
    await host.call('save', { path: saved })
    const reader = new Host()
    try {
      await reader.call('open', { path: saved })
      if (text(await everything(reader)) !== text(wanted)) note('saved file differs', label)
      if (!((await reader.call('preview', { doc: 'p', path: saved, rows: 5 })).pages > 0)) note('does not print', label)
    } finally { if (await reader.end() !== 0) note('saved file crashes the host', label) }
  } catch (e) { note(e.message.replace(/[A-Z]:\\\S+/g, '…').slice(0, 170), label) }
  if (await host.end() !== 0) note('host crashed', label)
  done++
}

const jobs = []
if (!folder) {
  const made = make()
  const add = (what, steps) => jobs.push(() => scenario(what, made, steps))
  add('plain', async ({ before, del }) => { await del('one'); return without(before, ['one']) })
  add('linked', async ({ before, del }) => { await del('two'); return without(before, ['two']) })
  add('in a group header', async ({ before, del }) => { await del('grouped'); return without(before, ['grouped']) })
  add('group holding one', async ({ before, edit }) => { await edit([{ op: 'groupDelete', index: 0 }]); return without(before, ['grouped'], { group: 0 }) })
  add('all at once', async ({ before, del }) => { await del('one', 'two', 'three', 'grouped'); return without(before, ['one', 'two', 'three', 'grouped']) })
  add('one by one, opened between', async ({ host, before, del }) => { for (const s of ['one', 'two', 'three']) { await del(s); await everything(host) } return without(before, ['one', 'two', 'three']) })
  add('with a text', async ({ before, edit, named }) => {
    await edit([{ op: 'delete', name: 'Title' }, { op: 'delete', name: named('one') }, { op: 'delete', name: 'Bottom' }])
    return without(before, ['one'], { objects: ['Title', 'Bottom'] })
  })
  add('undo', async ({ host, before, del }) => { await del('one'); await host.call('undo'); return before })
  add('undo and redo', async ({ host, before, del }) => { await del('two'); await host.call('undo'); await everything(host); await host.call('redo'); return without(before, ['two']) })
  add('undo the group', async ({ host, before, edit }) => { await edit([{ op: 'groupDelete', index: 0 }]); await host.call('undo'); return before })
  add('undo back into the subreport', async ({ host, before, edit, del }) => {
    await edit([{ op: 'set', name: 'Inside', props: { text: 'Changed' } }], 'one')
    await del('one')
    await host.call('undo')
    if ((await host.call('model', { scope: 'one' })).objects.find((o) => o.name === 'Inside').text !== 'Changed') throw new Error('edit inside the subreport lost by undo')
    await host.call('undo', { scope: 'one' })
    return before
  })
  add('refused batch', async ({ before, edit, named }) => {
    const refused = await edit([{ op: 'delete', name: named('one') }, { op: 'delete', name: 'nothing' }]).then(() => false, (e) => { if (/HOST EXIT/.test(e.message)) throw e; return true })
    if (!refused) throw new Error('an unknown object was deleted')
    return before
  })
} else {
  const files = readdirSync(folder).filter((f) => /\.rpt$/i.test(f)).sort()
  let found = 0
  for (const f of files) {
    if (found >= +count) break
    const host = new Host()
    let subs = []
    try { subs = (await host.call('open', { path: (copyFileSync(join(folder, f), join(dir, 'look.rpt')), join(dir, 'look.rpt')) })).data.subs } catch { /* Crystal cannot open it */ }
    await host.end()
    if (!subs.length) continue
    found++
    jobs.push(() => scenario('first', join(folder, f), async ({ before, del }) => { await del(subs[0]); return without(before, [subs[0]]) }))
    jobs.push(() => scenario('undo', join(folder, f), async ({ host, before, del }) => { await del(...subs); await host.call('undo'); return before }))
  }
}
const total = jobs.length
await Promise.all([1, 2, 3, 4].map(async () => { for (let job; (job = jobs.shift());) await job() }))
rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
for (const [what, where] of Object.entries(problems)) console.log(`${what} (${where.length}): ${where.slice(0, 5).join('; ')}`)
console.log(`${done}/${total} cases run, ${Object.values(problems).flat().length} problems`)
process.exit(total && !Object.keys(problems).length ? 0 : 1)

// Two older bugs: objects added to a section of no height stopped the report printing, and the
// editor's close never reached the host. On temporary copies.
// node test/flat.mjs <folder> [count]   Prints counts only.
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { Host } from '../src/host.mjs'
import activate, { deactivate } from '../src/worker.mjs'

const [src, wanted = '40'] = process.argv.slice(2)
const dir = mkdtempSync(join(tmpdir(), 'rptflat-'))
process.env.ORCA_RPT_BACKUPS = join(dir, 'backups')
const all = readdirSync(src).filter((f) => /\.rpt$/i.test(f)).sort()
const names = all.filter((_, i) => i % Math.max(1, Math.floor(all.length / +wanted)) === 0).slice(0, +wanted)
const host = new Host()
const call = async (cmd, args) => { const r = await host.send(() => {}, cmd, args, 90_000); if (r.error) throw new Error(r.error); return r.result }
const count = {}
const tally = (k) => (count[k] = (count[k] ?? 0) + 1)
const work = join(dir, 'w.rpt'), saved = join(dir, 's.rpt')
const prints = async () => { try { await call('preview', { doc: 'p', path: saved, rows: 3 }); return true } catch { return false } }
let failed = 0

try {
  for (const f of names) {
    copyFileSync(join(src, f), work)
    let m
    try { m = await call('open', { doc: 'a', path: work }); await call('save', { doc: 'a', path: saved }) } catch { tally('unopenable'); continue }
    const flat = m.sections.find((s) => s.h === 0)
    if (!flat) { tally('no flat section'); continue }
    if (!(await prints())) { tally('does not print as it is'); continue }
    const field = m.fields.find((x) => !/^\{[?#]/.test(x.ds))
    const ops = [{ op: 'add', sec: flat.name, x: 0, y: 0, w: 1800, h: 0, text: 'A' }, field && { op: 'add', sec: flat.name, x: 1900, y: 0, w: 1800, h: 0, ds: field.ds }].filter(Boolean)
    try {
      const open = () => call('open', { doc: 'a', path: work })
      await open()
      const patch = await call('edit', { doc: 'a', scope: null, ops })
      await call('save', { doc: 'a', path: saved })
      const now = await call('open', { doc: 'b', path: saved })
      const room = now.sections.find((s) => s.name === flat.name).h
      const ok = patch.sections.some((s) => s.name === flat.name && s.h > 0) && room > 0
        && patch.added.every((n) => now.objects.find((o) => o.name === n)?.h > 0) && (await prints())
      const back = await call('undo', { doc: 'a' })
      await call('save', { doc: 'a', path: saved })
      const undone = await call('open', { doc: 'b', path: saved })
      const restored = back.sections.some((s) => s.name === flat.name && s.h === 0) && undone.sections.find((s) => s.name === flat.name).h === 0 && undone.objects.length === m.objects.length
      await call('redo', { doc: 'a' })
      await call('save', { doc: 'a', path: saved })
      const good = ok && restored && (await prints())
      if (!good) failed++
      tally(good ? 'room made, printed, undone and redone' : `FAIL ${f}: added ${ok}, undo ${restored}`)
    } catch (e) { failed++; tally(`FAIL ${f}: ${e.message.replace(/[A-Z]:\\.*/g, '').slice(0, 80)}`) }
  }

  // close, sent as the editor sends it, has to reach the host without an error.
  const handlers = {}
  activate({ log: () => {}, panels: { handle: (name, fn) => (handlers[name] = fn) } })
  const panel = { id: 'flat-test' }
  copyFileSync(join(src, names[0]), work)
  await handlers['rpt.upload']({ index: 0, data: gzipSync(readFileSync(work)).toString('base64') }, { panel })
  await handlers['rpt.call']({ cmd: 'open', args: JSON.stringify({ fresh: true }) }, { panel })
  const closed = await handlers['rpt.call']({ cmd: 'close', args: '{}' }, { panel })
  const after = await handlers['rpt.call']({ cmd: 'model', args: '{}' }, { panel })
  if (closed.error || !after.gone) { failed++; tally(`FAIL close: ${closed.error ?? 'the report stayed open'}`) } else tally('close reached the host')
} finally {
  await deactivate()
  await host.stop()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
}
console.log(count)
process.exitCode = failed ? 1 : 0

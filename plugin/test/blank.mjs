// Blank lines in text objects, which once crashed Crystal while saving, on temporary copies.
// node test/blank.mjs <folder> [count]   Prints counts only. "The report field type is not valid"
// is an old column heading that refuses every change.
import { tmpdir } from 'node:os'
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { Host } from '../src/host.mjs'
import { join } from 'node:path'
const [src, wanted = '50'] = process.argv.slice(2)
const out = mkdtempSync(join(tmpdir(), 'rptblank-'))
const host = new Host()
const names = readdirSync(src).filter((f) => /\.rpt$/i.test(f)).sort().filter((_, i, all) => i % Math.max(1, Math.floor(all.length / +wanted)) === 0).slice(0, +wanted)
const count = {}
const tally = (k) => (count[k] = (count[k] ?? 0) + 1)
const work = join(out, 'w.rpt'), saved = join(out, 's.rpt')
const call = async (cmd, a) => { const r = await host.send(() => {}, cmd, a, 60000); if (r.error) throw new Error(r.crashed ? 'CRASH' : r.error); return r.result }
const cases = {
  'new blank line': ['A\n\nB'],
  'add a line, change both sides of a blank': ['A\n\nB', 'A1\n\nB1\nC'],
  'remove a line, change both sides of a blank': ['A\n\nB\nC', 'A1\n\nB1'],
  'blank at the ends': ['\nA\n', '\n\nA2'],
  'all blank': ['\n\n'],
  'emptied': ['']
}
for (const f of names) {
  copyFileSync(join(src, f), work)
  let m
  try { m = await call('open', { doc: 'a', path: work }) } catch { tally('unopenable'); continue }
  const t = m.objects.find((o) => o.text !== undefined && !o.locked && !o.text.includes('{'))
  if (!t) { tally('no plain text'); continue }
  for (const [what, steps] of Object.entries(cases)) {
    try {
      await call('open', { doc: 'a', path: work })
      for (const text of steps) await call('edit', { doc: 'a', scope: null, ops: [{ op: 'set', name: t.name, props: { text } }] })
      await call('save', { doc: 'a', path: saved })
      const again = await call('open', { doc: 'b', path: saved })
      const got = again.objects.find((o) => o.name === t.name)?.text
      tally(`${what}: ${got === steps.at(-1) ? 'ok' : 'saved text differs ' + JSON.stringify(got)}`)
    } catch (e) { tally(`${what}: ${e.message.slice(0, 60).replace(/[A-Z]:\\.*/, '')}`) }
  }
}
await host.stop()
rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
console.log(count)
process.exitCode = Object.keys(count).some((k) => !/: ok$|field type is not valid|^unopenable|^no plain text/.test(k)) ? 1 : 0

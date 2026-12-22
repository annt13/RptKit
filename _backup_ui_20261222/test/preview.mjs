// Previews a sample of real reports (copies, made-up data). node test/preview.mjs <folder> <count> <shard/shards>
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { copyFileSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const [folder, count = '80', shard = '0/1'] = process.argv.slice(2)
const [part, parts] = shard.split('/').map(Number)
const all = readdirSync(folder).filter((f) => /\.rpt$/i.test(f)).sort()
const step = Math.max(1, Math.floor(all.length / +count))
const files = all.filter((_, i) => i % step === 1 % step).slice(0, +count).filter((_, i) => i % parts === part)
const dir = mkdtempSync(join(tmpdir(), 'rpt-'))
let ok = 0, replaced = 0
const times = [], problems = []
for (const f of files) {
  if (!globalThis.host || host.exitCode !== null) {
    globalThis.host = spawn(join(import.meta.dirname, '../bin/rpt-host.exe'))
    globalThis.lines = createInterface({ input: host.stdout })[Symbol.asyncIterator]()
  }
  const call = async (m) => { host.stdin.write(JSON.stringify({ id: 1, doc: 'a', ...m }) + '\n'); const l = await lines.next(); if (l.done) throw new Error('HOST EXIT'); const r = JSON.parse(l.value); if (r.error) throw new Error(r.error); return r.result }
  const path = join(dir, 'a.rpt'), png = join(dir, 'a.png'), t = performance.now()
  copyFileSync(join(folder, f), path)
  try {
    const info = await call({ cmd: 'preview', path, pdf: join(dir, 'a.pdf'), rows: 5 })
    await call({ cmd: 'page', index: 0, width: 1400, path: png })
    if (!info.pages || !statSync(png).size) throw new Error('empty page')
    ok++; if (info.replaced.length) replaced++
    times.push(performance.now() - t)
  } catch (e) { problems.push(`${f}: ${e.message.replace(/\s+/g, ' ').slice(0, 200)}`) }
}
globalThis.host?.stdin.end()
times.sort((a, b) => a - b)
console.log(`${ok}/${files.length} previewed, ${replaced} with stand-in formulas, median ${times[times.length >> 1]?.toFixed(0)} max ${times.at(-1)?.toFixed(0)} ms`)
for (const p of problems) console.log('  ' + p)
await new Promise((r) => (host.exitCode === null ? host.on('exit', r) : r()))
rmSync(dir, { recursive: true, force: true })

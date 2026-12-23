// Orca refuses a whole answer that holds anything but JSON, an undefined property included. The other
// tests call the handlers directly and never notice, so here every answer is checked the way Orca does.
// node test/answers.mjs <file.rpt>   Works on a copy in memory; the file is only read.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const dir = mkdtempSync(join(tmpdir(), 'rptanswers-'))
process.env.ORCA_RPT_BACKUPS = join(dir, 'backups')
const { default: activate, deactivate } = await import('../src/worker.mjs')

/** Where `value` stops being JSON, or null. */
function notJson(value, at = 'answer') {
  if (value === null || ['string', 'boolean'].includes(typeof value) || Number.isFinite(value)) return null
  if (typeof value !== 'object') return `${at} is ${typeof value}`
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return `${at} is a ${value.constructor?.name}`
  for (const [key, inner] of Object.entries(value)) { const bad = notJson(inner, `${at}.${key}`); if (bad) return bad }
  return null
}

const handlers = {}
let failed = 0
const check = (what, ok, why = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${why}`}`) }
async function ask(name, input, what) {
  const answer = await handlers[name](input, { panel: { id: 'answers' } })
  const bad = notJson(answer)
  if (what || bad) check(what ?? name, !bad && !answer.error && !answer.gone, bad ?? answer.error ?? 'gone')
  return answer
}
const call = (cmd, args = {}) => ask('rpt.call', { cmd, args: JSON.stringify(args) }, cmd)

try {
  activate({ log: (t) => console.log('[worker]', t), panels: { handle: (name, fn) => (handlers[name] = fn) } })
  await ask('rpt.upload', { index: 0, data: gzipSync(readFileSync(process.argv[2])).toString('base64') }, 'upload')
  const read = async (first) => {
    const parts = [first.data]
    for (let index = 1; index < first.parts; index++) parts.push((await ask('rpt.part', { index })).data)
    return Buffer.concat(parts.map((p) => Buffer.from(p, 'base64')))
  }
  const model = JSON.parse(await read(await call('open', { fresh: true })))
  const o = model.objects.find((x) => !x.locked && x.x > 100 && x.x2 === undefined)
  await call('edit', { scope: null, ops: [{ op: 'set', name: o.name, props: { x: o.x - 15 } }] })
  const saved = await call('save')
  check('the saved report arrives whole', (await read(saved)).subarray(0, 4).toString('hex') === 'd0cf11e0')
  for (const cmd of ['undo', 'redo', 'backups']) await read(await call(cmd, { scope: null }))

  // Sửa nhiều file: an empty folder is enough to see what an unfinished and a finished run answer.
  await ask('rpt.batch', { action: 'browse', path: dir }, 'batch browse')
  await ask('rpt.batch', { action: 'browse', path: dir, files: true }, 'batch browse for a schema')
  const { job } = await ask('rpt.batch', { action: 'dry', folder: dir, changes: [{ type: 'replaceText', find: 'a', replace: 'b' }] }, 'batch dry run')
  for (let i = 0; i < 100; i++) {
    const s = await handlers['rpt.batch']({ action: 'status', job }, { panel: { id: 'answers' } })
    if (s.running) { await new Promise((r) => setTimeout(r, 50)); continue }
    check('batch status', !notJson(s), notJson(s))
    break
  }
  await call('close')
} finally {
  await deactivate()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
process.exitCode = failed ? 1 : 0

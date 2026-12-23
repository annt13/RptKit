// The MCP server driven by a real stdio client, on temporary copies of real reports.
// node test/mcp.mjs <report folder>     Prints checks and counts, never report content.
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Host } from '../src/host.mjs'
import { ask, hideSources } from '../src/session.mjs'
import { ACCESS, accessMaker, tablesOf } from './data.mjs'

// The messages checked below are the Vietnamese ones.
process.env.RPTKIT_LANG = 'vi'

const source = process.argv[2]
const base = mkdtempSync(join(tmpdir(), 'rptmcp-'))
const root = join(base, 'root'), second = join(base, 'second'), outside = join(base, 'outside'), backups = join(base, 'backups'), temp = join(base, 'temp')
for (const d of [root, second, outside, backups, temp, join(root, 'many')]) mkdirSync(d)
const hash = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
let passed = 0, failed = 0
const check = (what, ok, more = '') => { ok ? passed++ : failed++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : String(more).slice(0, 300)) }

const names = readdirSync(source).filter((f) => /\.rpt$/i.test(f)).sort()
const sample = names.filter((_, i) => i % Math.floor(names.length / 60) === 0)

function client(args, env = {}) {
  const server = spawn(process.execPath, [join(import.meta.dirname, '../mcp/server.mjs'), ...args], { env: { ...process.env, ORCA_RPT_BACKUPS: backups, TEMP: temp, TMP: temp, ...env } })
  const waiting = new Map(), notes = [], stray = []
  let err = ''
  server.stderr.on('data', (d) => (err += d))
  createInterface({ input: server.stdout }).on('line', (line) => {
    let m
    try { m = JSON.parse(line) } catch { return stray.push(line) }
    if (m.method) return notes.push(m)
    waiting.get(m.id)?.(m)
    waiting.delete(m.id)
  })
  const exited = new Promise((r) => server.on('exit', r))
  let id = 0
  const send = (message) => server.stdin.write(`${typeof message === 'string' ? message : JSON.stringify(message)}\n`)
  const request = (method, params, wanted = ++id) => new Promise((resolve) => { waiting.set(wanted, resolve); send({ jsonrpc: '2.0', id: wanted, method, ...(params && { params }) }) })
  return {
    server, notes, stray, send, request, exited,
    stderr: () => err,
    /** Calls a tool and returns its parsed text answer, or { error }. */
    async tool(name, args, meta) {
      const m = await request('tools/call', { name, arguments: args, ...(meta && { _meta: meta }) })
      if (m.error) return { rpc: m.error }
      const content = m.result.content
      const text = content.find((c) => c.type === 'text').text
      if (m.result.isError) return { error: text }
      return { ...JSON.parse(text), image: content.find((c) => c.type === 'image') }
    },
    async stop() { server.stdin.end(); return exited }
  }
}
const hostsOf = (pid) => execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid} AND Name='rpt-host.exe'").ProcessId`]).toString().split(/\s+/).filter(Boolean).map(Number)

try {
  const c = client(['--root', root, '--root', second])
  // ---- protocol ----
  const hello = await c.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  check('initialize keeps a known version', hello.result?.protocolVersion === '2025-06-18' && hello.result.capabilities.tools, JSON.stringify(hello))
  c.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  check('unknown version gets the newest legacy one', (await c.request('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion === '2025-11-25')
  check('ping', JSON.stringify((await c.request('ping')).result) === '{}')
  const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} }
  const found = await c.request('server/discover', { _meta: meta })
  check('server/discover', found.result?.supportedVersions?.includes('2026-07-28') && found.result.resultType === 'complete' && found.result.ttlMs > 0, JSON.stringify(found))
  const modern = await c.request('tools/list', { _meta: meta })
  check('modern tools/list', modern.result.resultType === 'complete' && modern.result.cacheScope && modern.result.tools.length === 13, modern.result?.tools?.length)
  check('every tool has an object schema and a description', modern.result.tools.every((t) => t.inputSchema.type === 'object' && t.description.length > 20))
  const listed = JSON.stringify(modern.result.tools)
  check('tool list is moderate', listed.length < 28_000, listed.length)
  check('report text is called untrusted', /untrusted data/.test(listed))
  check('unsupported modern version', (await c.request('tools/list', { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } })).error?.code === -32022)
  check('missing capabilities', (await c.request('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } })).error?.code === -32602)
  check('unknown method', (await c.request('resources/list')).error?.code === -32601)
  check('unknown tool', (await c.tool('nope', {})).rpc?.code === -32602)
  const parse = new Promise((r) => { const seen = c.server.stdout; const on = (d) => { if (String(d).includes('-32700')) { seen.off('data', on); r(true) } }; seen.on('data', on) })
  c.send('{not json')
  check('parse error', await parse)

  // ---- pick a report with text and formulas ----
  let chosen, opened
  for (const f of sample) {
    copyFileSync(join(source, f), join(root, 'a.rpt'))
    opened = await c.tool('open_report', { path: 'a.rpt' })
    if (opened.error) continue
    const texts = await c.tool('get_report', { report: opened.report, part: 'objects', limit: 200 })
    if (texts.items.filter((o) => o.text).length >= 3 && opened.formulas >= 1) { chosen = f; break }
    await c.tool('close_report', { report: opened.report })
  }
  check('found a report to work on', !!chosen)
  const file = join(root, 'a.rpt'), original = readFileSync(file)
  const r = opened.report
  check('summary lists sections and counts', opened.sections.length > 2 && opened.objects > 0 && JSON.stringify(opened).length < 20_000)

  // ---- path escapes ----
  copyFileSync(join(source, chosen), join(outside, 'secret.rpt'))
  symlinkSync(outside, join(root, 'junction'), 'junction')
  for (const [what, path] of [['absolute path outside', join(outside, 'secret.rpt')], ['dot-dot', '..\\outside\\secret.rpt'], ['junction', 'junction\\secret.rpt'],
    ['network path', '\\\\example.invalid\\share\\x.rpt'], ['device path', '\\\\?\\' + join(outside, 'secret.rpt')], ['alternate stream', 'a.rpt:x.rpt']]) {
    const t = performance.now()
    const out = await c.tool('open_report', { path })
    check(`${what} is refused`, /ngoài các thư mục|Không/.test(out.error ?? ''), JSON.stringify(out))
    if (what === 'network path') check('network path refused without a lookup', performance.now() - t < 1500)
  }
  check('list_reports does not follow the junction', (await c.tool('list_reports', {})).items.every((p) => !p.includes('junction')))
  check('batch on a junction folder is refused', /ngoài/.test((await c.tool('batch_preview', { folder: 'junction', changes: [{ type: 'font', name: 'Arial' }] })).error ?? ''))
  check('only .rpt opens', /\.rpt/.test((await c.tool('open_report', { path: 'many' })).error ?? ''))

  // ---- bad input ----
  check('missing argument', /path is required/.test((await c.tool('open_report', {})).error))
  check('extra argument', /not a known/.test((await c.tool('open_report', { path: 'a.rpt', x: 1 })).error))
  check('unknown op', /unknown op/.test((await c.tool('edit_report', { report: r, ops: [{ op: 'format_disk' }] })).error))
  check('wrong type', /must be an integer/.test((await c.tool('edit_report', { report: r, ops: [{ op: 'section', name: 'x', h: 'tall' }] })).error))
  check('unknown report', /open_report/.test((await c.tool('get_report', { report: 'r99', part: 'summary' })).error))
  check('unknown object', (await c.tool('edit_report', { report: r, ops: [{ op: 'delete', name: 'Nope99' }] })).error?.includes('Nope99'))
  for (const [what, op] of [['password key', { op: 'schema', path: 'a.xsd', password: 'x' }], ['password in a value', { op: 'filter', text: "'server=a;pwd=b' = ''" }]]) {
    const out = await c.tool('edit_report', { report: r, ops: [op] })
    check(`${what} is refused`, /mật khẩu|not a known/.test(out.error ?? ''), JSON.stringify(out))
  }
  check('schema path outside is refused', /ngoài/.test((await c.tool('edit_report', { report: r, ops: [{ op: 'schema', path: join(outside, 'x.xsd') }] })).error ?? ''))

  // ---- reading ----
  const objects = await c.tool('get_report', { report: r, part: 'objects', limit: 2 })
  check('objects are paged', objects.items.length === 2 && objects.nextOffset === 2 && objects.total === opened.objects)
  const texts = (await c.tool('get_report', { report: r, part: 'objects', limit: 200 })).items.filter((o) => o.text && !o.locked && !o.text.includes('…'))
  const target = texts[0]
  check('one object by name', (await c.tool('get_report', { report: r, part: 'objects', name: target.name })).name === target.name)
  const data = await c.tool('get_report', { report: r, part: 'data' })
  check('no connection details or parameter values', data.tables.every((t) => t.at === undefined && !/[\\/]/.test(t.source?.xmlDataset ?? '')) && data.params.every((p) => p.values === undefined))
  check('find', (await c.tool('find_in_report', { report: r, query: target.name })).items.some((h) => h.name === target.name))
  check('check_formula accepts', (await c.tool('check_formula', { report: r, text: '1 + 1' })).valid === true)
  check('check_formula refuses', (await c.tool('check_formula', { report: r, text: '1 +' })).valid === false)

  // ---- editing, undo, preview, save ----
  check('nothing to undo yet', (await c.tool('undo_redo', { report: r, action: 'undo' })).ok === false)
  check('nothing to save yet', (await c.tool('save_report', { report: r })).saved === false)
  const edit = await c.tool('edit_report', { report: r, ops: [{ op: 'set', name: target.name, props: { text: 'MCP thử', b: true } }, { op: 'formulaAdd', name: 'mcp_test', text: '1 + 1' }] })
  check('edit', edit.ok === true, edit.error)
  const atomic = await c.tool('edit_report', { report: r, ops: [{ op: 'set', name: target.name, props: { x: 0 } }, { op: 'formulaAdd', name: 'bad', text: '1 +' }] })
  check('a failing op undoes the whole call', atomic.error && (await c.tool('get_report', { report: r, part: 'objects', name: target.name })).x === target.x, atomic.error)
  check('undo', (await c.tool('undo_redo', { report: r, action: 'undo' })).ok && (await c.tool('get_report', { report: r, part: 'objects', name: target.name })).text === target.text)
  check('redo', (await c.tool('undo_redo', { report: r, action: 'redo' })).ok && (await c.tool('get_report', { report: r, part: 'objects', name: target.name })).text === 'MCP thử')
  const shot = await c.tool('preview_page', { report: r, width: 700 })
  check('preview is a PNG with made-up data', shot.image?.mimeType === 'image/png' && Buffer.from(shot.image.data, 'base64').subarray(1, 4).toString() === 'PNG' && shot.madeUpData, shot.error)
  check('preview page out of range', /trang/.test((await c.tool('preview_page', { report: r, page: 9999 })).error ?? ''))
  check('unsaved close is refused', /discard/.test((await c.tool('close_report', { report: r })).error ?? ''))
  check('the file is untouched before save', Buffer.compare(readFileSync(file), original) === 0)
  const saved = await c.tool('save_report', { report: r })
  check('save', saved.saved === true, saved.error)
  check('the file changed', Buffer.compare(readFileSync(file), original) !== 0)
  const kept = readdirSync(backups, { recursive: true }).filter((f) => f.endsWith('.rpt'))
  check('the original is backed up', kept.some((f) => Buffer.compare(readFileSync(join(backups, f)), original) === 0))
  check('no temporary file beside the report', readdirSync(root).every((f) => !f.endsWith('.orca-tmp')))
  await c.tool('close_report', { report: r })
  const again = await c.tool('open_report', { path: 'a.rpt' })
  check('saved edits are there after reopening', (await c.tool('get_report', { report: again.report, part: 'objects', name: target.name })).text === 'MCP thử'
    && (await c.tool('get_report', { report: again.report, part: 'formulas', name: 'mcp_test' })).text === '1 + 1')

  // ---- the file changes on disk under an open report ----
  await c.tool('edit_report', { report: again.report, ops: [{ op: 'set', name: target.name, props: { x: target.x + 15 } }] })
  writeFileSync(file, original)
  const stale = await c.tool('save_report', { report: again.report })
  check('save is refused when the file changed on disk', /đã đổi trên đĩa/.test(stale.error ?? ''), JSON.stringify(stale))
  check('the other content stays', Buffer.compare(readFileSync(file), original) === 0)
  await c.tool('close_report', { report: again.report, discard: true })

  // ---- rpt-host dies ----
  const before = await c.tool('open_report', { path: 'a.rpt' })
  copyFileSync(file, join(second, 'b.rpt'))
  const other = await c.tool('open_report', { path: join(second, 'b.rpt') })
  check('a second root works', !!other.report, other.error)
  await c.tool('edit_report', { report: before.report, ops: [{ op: 'set', name: target.name, props: { x: target.x + 30 } }] })
  const hosts = hostsOf(c.server.pid)
  check('each open report has its own host', hosts.length >= 2, hosts.length)
  // The first host started after the closed ones belongs to the first open report.
  for (const pid of hosts) process.kill(pid)
  await new Promise((r) => setTimeout(r, 500))
  const lost = await c.tool('get_report', { report: before.report, part: 'summary' })
  check('a crash is a tool error that says edits are lost', /đã mất/.test(lost.error ?? ''), JSON.stringify(lost))
  check('save after a crash is refused', !!(await c.tool('save_report', { report: before.report })).error)
  check('the file is untouched by the crash', Buffer.compare(readFileSync(file), original) === 0)
  const back = await c.tool('open_report', { path: 'a.rpt' })
  check('reopening works after a crash', back.objects > 0 && back.report !== before.report, back.error)
  check('preview works after a crash', !!(await c.tool('preview_page', { report: back.report })).image)
  for (const id of [back.report, other.report]) await c.tool('close_report', { report: id, discard: true })

  // ---- batch ----
  const originals = new Map()
  for (const [i, f] of sample.slice(0, 6).entries()) { const p = join(root, 'many', `m${i}.rpt`); copyFileSync(join(source, f), p); originals.set(p, hash(p)) }
  writeFileSync(join(root, 'many', 'broken.rpt'), 'not a report')
  const changes = [{ type: 'props', match: '*', set: { grow: true } }]
  const plan = await c.tool('batch_preview', { folder: 'many', changes }, { progressToken: 'p1' })
  check('batch preview', plan.willChange >= 1 && plan.files === 7 && plan.counts.unopenable === 1, JSON.stringify(plan.counts ?? plan))
  check('progress notifications', c.notes.filter((n) => n.method === 'notifications/progress' && n.params.progressToken === 'p1').length === 7)
  check('dry run changed nothing', [...originals].every(([p, h]) => hash(p) === h))
  check('wrong confirm count is refused', /confirmCount/.test((await c.tool('batch_apply', { planId: plan.planId, confirmCount: 999 })).error ?? ''))
  const done = await c.tool('batch_apply', { planId: plan.planId, confirmCount: plan.willChange })
  check('batch apply', done.counts?.done === plan.willChange, JSON.stringify(done.counts ?? done))
  check('batch list', (await c.tool('batch_restore', {})).batches.some((b) => b.batchId === done.batchId))
  const restored = await c.tool('batch_restore', { batchId: done.batchId })
  check('batch restore gives the same bytes', restored.counts?.done === plan.willChange && [...originals].every(([p, h]) => hash(p) === h), JSON.stringify(restored))
  check('password in a batch is refused', /mật khẩu|not a known/.test((await c.tool('batch_preview', { folder: 'many', changes: [{ type: 'props', match: '*', set: { password: 'x' } }] })).error ?? ''))

  // ---- cancel ----
  c.send({ jsonrpc: '2.0', id: 'slow', method: 'tools/call', params: { name: 'batch_preview', arguments: { folder: 'many', changes } } })
  c.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'slow' } })
  let answered = false
  c.server.stdout.on('data', (d) => { if (String(d).includes('"slow"')) answered = true })
  check('the server answers after a cancel', (await c.tool('list_reports', {})).total >= 1)
  check('a cancelled request gets no answer', !answered)

  // ---- page setup, rotation and running totals ----
  {
    copyFileSync(join(source, chosen), join(root, 'p.rpt'))
    const o = await c.tool('open_report', { path: 'p.rpt' })
    const get = (part, extra) => c.tool('get_report', { report: o.report, part, ...extra })
    const fields = (await get('fields', { limit: 200 })).items.filter((x) => !/^\{[?@#]/.test(x.ds))
    const turned = (await get('objects', { limit: 200 })).items.find((x) => x.text && !x.locked && !x.text.includes('…'))
    const before = (await get('summary')).page
    const orient = before.orient === 1 ? 2 : 1
    const done = await c.tool('edit_report', { report: o.report, ops: [{ op: 'page', paper: 'A4', orient }] })
    check('page setup', done.ok === true && (await get('summary')).page.orient === orient, done.error)
    check('rotation', (await c.tool('edit_report', { report: o.report, ops: [{ op: 'set', name: turned.name, props: { rot: 2 } }] })).ok === true)
    const total = await c.tool('edit_report', { report: o.report, ops: [{ op: 'runningAdd', name: 'mcp_rt', ds: fields[0].ds, how: 6 }] })
    check('running total', total.ok === true && (await get('data')).running.some((r) => r.name === 'mcp_rt'), total.error)
    const changed = await c.tool('edit_report', { report: o.report, ops: [{ op: 'runningEdit', name: 'mcp_rt', how: 9 }] })
    check('running total changed', changed.ok === true && (await get('data')).running.find((r) => r.name === 'mcp_rt').how === 9, changed.error)
    check('bad rotation is refused', /must be one of/.test((await c.tool('edit_report', { report: o.report, ops: [{ op: 'set', name: turned.name, props: { rot: 45 } }] })).error ?? ''))
    const saved = await c.tool('save_report', { report: o.report })
    check('save verifies page, rotation and running total', saved.saved === true, saved.error)
    await c.tool('close_report', { report: o.report })
    const again = await c.tool('open_report', { path: 'p.rpt' })
    const read = (part, extra) => c.tool('get_report', { report: again.report, part, ...extra })
    check('they are there after reopening', (await read('summary')).page.orient === orient && (await read('objects', { name: turned.name })).rot === 2
      && (await read('data')).running.find((r) => r.name === 'mcp_rt')?.how === 9)
    const gone = await c.tool('edit_report', { report: again.report, ops: [{ op: 'runningDelete', name: 'mcp_rt' }] })
    check('running total deleted', gone.ok === true && !(await read('data')).running.some((r) => r.name === 'mcp_rt'), gone.error)
    await c.tool('close_report', { report: again.report, discard: true })
  }

  // ---- a report on a database connection: nothing about the connection may get out ----
  {
    const secretDir = join(base, 'SECRETSRV_q7x'), db = join(secretDir, 'SECRETDB_q7x.accdb')
    mkdirSync(secretDir)
    mkdirSync(join(root, 'sql'))
    const file = join(root, 'sql', 's.rpt'), work = join(base, 'work.rpt')
    const host = new Host(), access = accessMaker()
    let made = false
    for (const f of sample) {
      copyFileSync(join(source, f), work)
      try {
        const m = await ask(host, 'open', { doc: 'a', path: work })
        const tables = tablesOf(m)
        if (m.data.subs.length || tables.length !== 1 || !tables[0].columns.length) continue
        rmSync(db, { force: true })
        await access.make(db, tables)
        await ask(host, 'edit', { doc: 'a', scope: null, ops: [{ op: 'connect', key: m.data.tables[0].conn.key, type: 'string', server: ACCESS + db, user: '', password: '', subs: true }] })
        await ask(host, 'save', { doc: 'a', path: file })
        const now = await ask(host, 'open', { doc: 'b', path: file })
        made = JSON.stringify(now.data.tables).includes('q7x')
        if (made) break
      } catch { /* this report does not take the connection: try the next */ }
    }
    access.stop()
    await host.stop()
    check('made a report on an ODBC connection', made)
    const heard = []
    const tool = async (name, args) => {
      const out = await c.tool(name, args)
      heard.push(JSON.stringify({ ...out, image: undefined }))
      return out
    }
    const o = await tool('open_report', { path: 'sql/s.rpt' })
    for (const part of ['summary', 'sections', 'objects', 'formulas', 'fields', 'data']) await tool('get_report', { report: o.report, part, limit: 200 })
    for (const query of ['q7x', 'Access', 'a']) await tool('find_in_report', { report: o.report, query })
    const data = await tool('get_report', { report: o.report, part: 'data' })
    check('a database table is only named as one', data.tables.every((t) => t.source === 'database connection (hidden)' && !t.conn && !t.at), JSON.stringify(data.tables))
    check('connect is not an op', /unknown op/.test((await tool('edit_report', { report: o.report, ops: [{ op: 'connect', key: 'x' }] })).error ?? ''))
    writeFileSync(join(root, 'sql', 'x.xsd'), '<x/>')
    check('schema cannot replace a connection', /editor/.test((await tool('edit_report', { report: o.report, ops: [{ op: 'schema', path: 'sql/x.xsd' }] })).error ?? ''))
    check('no real-data preview', /not a known/.test((await tool('preview_page', { report: o.report, source: 'db' })).error ?? ''))
    check('preview with made-up data works', !!(await tool('preview_page', { report: o.report })).image)
    for (const ops of [[{ op: 'delete', name: 'Nope99' }], [{ op: 'formulaAdd', name: 'bad', text: '1 +' }], [{ op: 'filter', text: '{Nope.x} = 1' }]])
      await tool('edit_report', { report: o.report, ops })
    await tool('edit_report', { report: o.report, ops: [{ op: 'formulaAdd', name: 'mcp_sql', text: '1' }] })
    check('a database report saves', (await tool('save_report', { report: o.report })).saved === true)
    await tool('close_report', { report: o.report })
    const bytes = readFileSync(file)
    const plan = await tool('batch_preview', { folder: 'sql', changes: [{ type: 'schema', path: 'sql/x.xsd' }] })
    check('batch leaves a connection alone', plan.willChange === 0 && plan.counts.error === 1 && Buffer.compare(bytes, readFileSync(file)) === 0, JSON.stringify(plan))
    check('no answer names the server or database', !heard.join().includes('q7x'), heard.find((t) => t.includes('q7x')))
    const quoted = hideSources("ODBC: DSN=abc;UID=sa; cannot open C:\\SECRETSRV_q7x\\y on host SECRETSRV_q7x", ['SECRETSRV_q7x'])
    check('a driver message loses names', !/q7x|abc|=sa/.test(quoted), quoted)
  }

  check('stdout holds only protocol messages', c.stray.length === 0, c.stray[0])
  const running = hostsOf(c.server.pid)
  check('exits when stdin closes', (await c.stop()) === 0)
  await new Promise((r) => setTimeout(r, 2000))
  check('no host is left behind', running.every((pid) => { try { process.kill(pid, 0); return false } catch { return true } }))
  check('no working copy is left behind', readdirSync(temp).filter((f) => f.startsWith('orca-rpt')).length === 0, readdirSync(temp).join())

  const bad = client(['--root', join(base, 'nowhere')])
  check('a missing root stops the server', (await bad.exited) === 2)
} finally {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  console.log(`${passed} passed, ${failed} failed`)
  process.exitCode = failed ? 1 : 0
}

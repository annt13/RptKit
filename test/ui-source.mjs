// UI test of real-data previews and SQL/ODBC connections: the real editor and worker in headless Edge, on a copy, with invented data.
// Needs playwright-core: set UI_DEPS to a folder where it is installed (npm i playwright-core).
import http from 'node:http'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { ACCESS, accessMaker, tablesOf, writeXml, writeXsd } from './data.mjs'
// The worker's temporary files go to a folder of their own, so that the test can look into it.
const T = mkdtempSync(process.env.TEMP + '/rptui-'); process.env.TEMP = process.env.TMP = T
const B = mkdtempSync(T + '/rptbk-'); process.env.ORCA_RPT_BACKUPS = B
const D = mkdtempSync(T + '/data-')
const PASSWORD = 'Zq7-secret-Pw9'
const deps = createRequire((process.env.UI_DEPS ?? '.') + '/package.json')
const { chromium } = deps('playwright-core')
// The editor is the built bundle: run `npm run build` in ../ui first.
const answers = [] // every answer the frame got, to prove no password comes back
const P = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')
const src = process.argv[2] // a report with one table that has a text field, and no record filter
const sent = []; let limited = 0
let bytes = readFileSync(src), edits = 0
const handlers = new Map()
const worker = await import('file:///' + P + 'src/worker.mjs')
worker.default({ log: (t) => console.log('[worker]', t), panels: { handle: (n, f) => handlers.set(n, f) } })
const themes = { light: '--orca-background:#fff;--orca-foreground:#18181b;--orca-muted:#f1f1f4;--orca-muted-foreground:#71717a;--orca-accent:#e4e4e7;--orca-accent-foreground:#18181b;--orca-border:#e4e4e7;--orca-ring:#3b82f6;--orca-destructive:#dc2626;--orca-popover:#fff;--orca-popover-foreground:#18181b;', dark: '--orca-background:#18181b;--orca-foreground:#eee;--orca-muted:#27272a;--orca-muted-foreground:#a1a1aa;--orca-accent:#3f3f46;--orca-accent-foreground:#fff;--orca-border:#3f3f46;--orca-ring:#3b82f6;--orca-destructive:#f87171;--orca-popover:#27272a;--orca-popover-foreground:#eee;' }
const page0 = (t) => `<!doctype html><meta charset=utf-8><style>:root{${themes[t]}--orca-font-sans:"Segoe UI";--orca-font-mono:Consolas}</style><script>
const flushers=[];window.flushAll=()=>Promise.all(flushers.map(f=>f()));
window.orca={on:(e,f)=>{if(e==='editor.flush')flushers.push(f);return{dispose(){}}},plugin:{request:async(name,input)=>{const r=await fetch('/req',{method:'POST',body:JSON.stringify({name,input,p:location.search||'?1'})});const j=await r.json();if(j.throw)throw Object.assign(new Error(j.throw),{code:j.code,retryAfterMs:j.retryAfterMs});return j.ok}},
document:{session:async(o)=>{let v=o.decode({kind:'bytes',bytes:await(await fetch('/file')).arrayBuffer()});return{value:v,readOnly:false,change(n){this.next=n},async flush(){await fetch('/file',{method:'POST',body:o.encode(this.next).bytes})},onReplace(){}}}}}
</script><body><div style=height:700px></div><script type=module src=/main.js></script>`
const server = http.createServer(async (q, r) => {
  const chunks = []; for await (const c of q) chunks.push(c); const body = Buffer.concat(chunks)
  if (q.url === '/req') {
    const { name, input, p } = JSON.parse(body)
    const now = Date.now(); while (sent[0] < now - 1e4) sent.shift()
    if (body.length > 65536) { console.log('TOO LARGE', name, body.length); return r.end(JSON.stringify({ throw: 'message too large' })) }
    if (sent.length >= 120) { limited++; return r.end(JSON.stringify({ throw: 'slow', code: 'rate_limited', retryAfterMs: sent[0] + 1e4 - now })) }
    sent.push(now)
    let out; try { out = { ok: await handlers.get(name)(input, { panel: { id: p } }) } } catch (e) { out = { throw: e.message } }
    const text = JSON.stringify(out); answers.push(text); if (text.length > 1048576 || body.length > 1048576) console.log('TOO BIG', text.length, body.length)
    return r.end(text)
  }
  if (q.url === '/file') { if (q.method === 'POST') { bytes = body; edits++; return r.end() } return r.end(bytes) }
  const m = /^\/(\w+)(\.js)?$/.exec(q.url.split('?')[0])
  if (m && m[1] === 'main') { r.setHeader('content-type', 'text/javascript'); return r.end(readFileSync(P + 'dist/main.js')) }
  r.setHeader('content-type', 'text/html'); r.end(page0(q.url.slice(1).split('?')[0] || 'light'))
}).listen(0)
const url = `http://localhost:${server.address().port}/`
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'vi-VN' })
page.on('pageerror', (e) => console.log('PAGE ERROR', e.message)); page.on('console', (m) => m.type() === 'error' && console.log('console', m.text()))
const t0 = performance.now(), check = (what, ok, more = '') => console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more)
const quiet = async (g = page) => { await g.waitForTimeout(80); await g.waitForFunction(() => /Đã|đối tượng|trang/.test(document.querySelector('#status').textContent), null, { timeout: 15000 }).catch(async () => console.log('STATUS', await g.textContent('#status'))); await g.waitForTimeout(250) }
const toast = (g = page) => g.textContent('#toast'), count = (g = page) => g.locator('.o').count(), flush = (g = page) => g.evaluate(() => window.flushAll())
const first = Buffer.from(bytes)
await page.goto(url + 'light?1'); await page.waitForSelector('.o')

// ---- invented data for this report ----
async function read(path) {
  const host = spawn(P + 'bin/rpt-host.exe')
  const lines = createInterface({ input: host.stdout })[Symbol.asyncIterator]()
  host.stdin.write(JSON.stringify({ id: 1, cmd: 'open', doc: 'a', path }) + '\n')
  const answer = JSON.parse((await lines.next()).value)
  host.stdin.end()
  return answer.result
}
writeFileSync(join(D, 'a.rpt'), bytes)
const model = await read(join(D, 'a.rpt'))
const tables = tablesOf(model)
const field = model.fields.find((f) => f.type === 'String' && !/^\{[?@#]/.test(f.ds)).ds
const xml = join(D, 'du lieu.xml'), xsd = join(D, 'so do.xsd'), db = join(D, 'kho.accdb')
writeXml(xml, tables); writeXsd(xsd, tables)
const access = accessMaker(); await access.make(db, tables, PASSWORD); access.stop()

const status = () => page.textContent('#status')
const form = page.getByRole('dialog', { name: 'Xem trước với dữ liệu thật' })
const source = page.getByLabel('Dữ liệu xem trước')
const drawn = () => page.waitForSelector('canvas[data-drawn]', { timeout: 60000 }).then(() => true, () => false)
const shown = async (pattern) => { await page.waitForFunction((p) => new RegExp(p).test(document.querySelector('#status').textContent) || document.querySelector('[role=dialog] [role=alert]'), pattern.source, { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(200); return pattern.test(await status()) }
const alert = async () => { await form.getByRole('alert').waitFor({ timeout: 60000 }).catch(() => {}); return (await form.getByRole('alert').textContent().catch(() => '')) }
const show = () => form.getByRole('button', { name: 'Xem với dữ liệu thật' }).click()
/** Files the worker left behind: previews and uploaded data must not stay. */
const leftovers = () => readdirSync(T, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.startsWith('orca-rpt-')).map((d) => d.name).flatMap((d) => readdirSync(join(T, d))).filter((f) => /\.(pdf|png|xml|csv)$/i.test(f))
const openGroup = async (title) => { const d = page.locator(`[data-group="${title}"]`); if ((await d.locator('[data-slot=accordion-item]').getAttribute('data-state')) !== 'open') await d.locator('[data-slot=accordion-trigger]').click(); return d.locator('[data-slot=accordion-content]') }
const dataTab = () => page.click('#tabs button:has-text("Dữ liệu")')
const settle = async () => { await page.waitForFunction(() => !document.querySelector('#body.busy'), null, { timeout: 30000 }); await quiet() }
const preview = async () => { await page.click('[aria-label="Xem bản in với dữ liệu giả"]'); await drawn() }
const back = () => page.getByRole('button', { name: 'Quay lại sửa (Esc)' }).click()

// --- made-up data stays the default
await preview()
check('made-up preview first', /dữ liệu giả/.test(await status()) && (await source.inputValue()) === 'fake', await status())
check('no database offered for a dataset report', (await source.locator('option').count()) === 2)
// --- data from a file
await source.selectOption('xml'); await form.waitFor()
check('form asks for a file', (await form.getByLabel('Đường dẫn file dữ liệu').count()) === 1)
await show(); check('no file said', /đường dẫn|Chọn file/.test(await alert()), await alert())
await form.getByLabel('Đường dẫn file dữ liệu').fill('C:\\khong\\co.xml'); await show()
await page.waitForFunction(() => /Không tìm thấy/.test(document.querySelector('[role=dialog] [role=alert]')?.textContent), null, { timeout: 30000 }).catch(() => {})
check('missing file said, preview unchanged', /Không tìm thấy file/.test(await alert()) && /dữ liệu giả/.test(await status()), await alert())
check('the preview shown before can still be saved', (await handlers.get('rpt.call')({ cmd: 'pdf', args: '{}' }, { panel: { id: '?1' } })).data?.startsWith('JVBER'))
await form.getByLabel('Đường dẫn file dữ liệu').fill('"' + xml + '"'); await show()
check('real data by path', (await shown(/dữ liệu THẬT từ du lieu\.xml/)) && (await drawn()) && (await form.count()) === 0, await status())
await page.screenshot({ path: 'source-a-xml.png' })
check('rows choice hidden for real data', (await page.getByLabel('Số dòng dữ liệu giả').count()) === 0)
await page.getByRole('button', { name: 'Tạo lại' }).click(); await page.waitForTimeout(100)
check('refresh asks the same again', (await shown(/THẬT từ du lieu\.xml/)) && (await drawn()), await toast())
// A picked file travels through the editor.
await page.getByRole('button', { name: 'Dữ liệu và tham số' }).click(); await form.waitFor()
await form.getByLabel('Đường dẫn file dữ liệu').fill('')
const picked = join(D, 'chon.xml'); writeXml(picked, tables)
await form.locator('input[type=file]').setInputFiles(picked); await page.waitForTimeout(300); await show()
check('real data by picked file', (await shown(/THẬT từ chon\.xml/)) && (await drawn()), await status())
check('uploaded data deleted at once', !leftovers().some((f) => f.endsWith('.xml')), leftovers())
await source.selectOption('fake'); await page.waitForTimeout(100)
check('back to made-up data', (await shown(/dữ liệu giả/)) && (await drawn()))
await back()
check('nothing left after closing', !(await new Promise((r) => setTimeout(() => r(leftovers().length), 500))), leftovers())
// --- a parameter in the report's filter
await dataTab()
let g = await openGroup('Parameter')
await g.getByRole('button', { name: 'Tạo parameter mới' }).click()
await g.locator('.row', { hasText: 'Tên' }).locator('input').fill('orca_loai'); await g.locator('.row', { hasText: 'Lời nhắc' }).locator('input').fill('Chọn loại')
await page.getByLabel('Giá trị chọn sẵn').fill('ALPHA2 | Loại hai\nALPHA3'); await g.getByRole('button', { name: 'Tạo parameter', exact: true }).click(); await settle()
await openGroup('Điều kiện lọc')
await page.getByLabel('Lọc dòng', { exact: true }).fill(`${field} = {?orca_loai}`); await page.getByLabel('Lọc dòng', { exact: true }).press('Control+Enter'); await quiet()
await preview()
await source.selectOption('xml'); await form.waitFor()
const value = form.getByLabel('Chọn loại')
await value.waitFor()
check('parameter offered with its default', (await value.inputValue()) === 'ALPHA2', await value.inputValue())
await form.getByLabel('Đường dẫn file dữ liệu').fill(xml); await value.fill('khong co'); await show()
await page.waitForFunction(() => /Không còn dòng/.test(document.querySelector('[role=dialog] [role=alert]')?.textContent), null, { timeout: 60000 }).catch(() => {})
check('nothing left after filtering said', /Không còn dòng nào/.test(await alert()), await alert())
await value.fill('ALPHA3'); await show()
check('parameter value used', (await shown(/THẬT/)) && (await drawn()), await toast())
await back()
// --- switching to ODBC
g = await openGroup('Nguồn dữ liệu')
await g.getByRole('button', { name: 'Chuyển sang SQL/ODBC…' }).click()
await g.getByLabel('Kiểu kết nối').selectOption('string')
await g.getByLabel('Chuỗi', { exact: true }).fill(ACCESS + db)
await g.getByLabel('Mật khẩu').fill('sai-' + PASSWORD)
await g.getByRole('button', { name: 'Thử kết nối và đổi' }).click(); await settle()
check('wrong password refused without repeating it', /Không kết nối được/.test(await toast()) && !(await toast()).includes(PASSWORD), await toast())
await g.getByLabel('Mật khẩu').fill(PASSWORD)
await g.getByRole('button', { name: 'Thử kết nối và đổi' }).click(); await settle()
check('switched to ODBC', /ODBC, chuỗi kết nối/.test(await g.textContent()) && (await g.getByLabel('Mật khẩu').count()) === 0, await toast())
check('password is not on the page', !(await page.content()).includes(PASSWORD))
await page.screenshot({ path: 'source-b-connection.png' })
await preview()
await source.selectOption('db'); await form.waitFor()
const secret = form.getByLabel('Mật khẩu')
await secret.waitFor()
check('password remembered, not shown', (await secret.inputValue()) === '' && /đã nhớ/.test(await secret.getAttribute('placeholder')))
await form.getByLabel('Chọn loại').fill('ALPHA2'); await show()
check('real data from the connection', (await shown(/dữ liệu THẬT từ kết nối/)) && (await drawn()), (await status()) + (await alert()))
await page.screenshot({ path: 'source-c-database.png' })
await back()
// --- the password is in no file and in no answer
await flush()
check('password not in the saved report', !bytes.includes(PASSWORD) && !bytes.includes(Buffer.from(PASSWORD, 'utf16le')))
check('password never sent back to the editor', !answers.some((a) => a.includes(PASSWORD)))
const after = join(D, 'b.rpt'); writeFileSync(after, bytes)
check('saved report is connected, holds no data', (await read(after)).data.tables.every((t) => t.conn.type === 'string'))
// --- reopened: the password is asked again, and a logon without it is refused
await page.goto(url + 'dark?2'); await page.waitForSelector('.o')
await preview(); await source.selectOption('db'); await form.waitFor(); await secret.waitFor()
check('new session does not know the password', (await secret.getAttribute('placeholder')) === '')
await form.getByLabel('Chọn loại').fill('ALPHA2'); await show()
check('logon without password refused', /Không đăng nhập được/.test(await alert()), await alert())
await secret.fill(PASSWORD); await show()
check('logon with the password typed', (await shown(/THẬT từ kết nối/)) && (await drawn()), await alert())
await page.screenshot({ path: 'source-d-dark.png' })
await back()
// --- and back to the dataset
await dataTab(); g = await openGroup('Nguồn dữ liệu')
// The Windows dialog itself is tested by pick.mjs; here it is answered for: first slowly, then closed.
const real = handlers.get('rpt.batch'), asked = []; let result = xsd
handlers.set('rpt.batch', (input, context) => {
  if (input.action === 'pick') { asked.push(input.near); return { pick: 1 } }
  if (input.action === 'picked') return asked.at(-1).polled ? { path: result } : (asked.at(-1).polled = true, { waiting: true })
  return real(input, context)
})
const box = g.getByLabel('File schema'), choose = g.getByRole('button', { name: 'Chọn file trên máy này' })
await box.fill(join(D, 'x.xsd')); await choose.click(); await page.waitForTimeout(500)
check('schema chosen in the dialog', (await box.inputValue()) === xsd, await box.inputValue())
check('dialog starts near what was typed', asked[0][0] === join(D, 'x.xsd'), asked[0])
result = null; await choose.click(); await page.waitForTimeout(500)
check('closing the dialog changes nothing', (await box.inputValue()) === xsd && (await choose.isEnabled()))
handlers.set('rpt.batch', real)
await g.getByRole('button', { name: 'Đổi schema cho mọi bảng' }).click(); await settle()
check('back to the dataset', /Dataset \(XML\)/.test(await g.textContent()), await toast())
await page.locator('#view').focus(); await page.keyboard.press('Control+z'); await settle()
check('undo returns to ODBC', /ODBC/.test(await (await openGroup('Nguồn dữ liệu')).textContent()), await toast())
// --- closing the editor leaves nothing
await preview(); await source.selectOption('xml'); await form.waitFor(); await form.getByLabel('Đường dẫn file dữ liệu').fill(xml); await form.getByLabel('Chọn loại').fill('ALPHA2'); await show(); await shown(/THẬT/)
await handlers.get('rpt.call')({ cmd: 'close', args: '{}' }, { panel: { id: '?2' } })
check('nothing left after the editor closes', !leftovers().length, leftovers())
check('no rate limit reached', !limited)
await browser.close(); server.close(); await worker.deactivate()
try { rmSync(T, { recursive: true, force: true }) } catch { /* Edge or Crystal may hold a file for a moment */ }
process.exit()

// UI test: the real editor and worker in headless Edge, with a stand-in for Orca's frame API. Works on copies only.
// Needs playwright-core: set UI_DEPS to a folder where it is installed (npm i playwright-core).
import http from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
const B = mkdtempSync(process.env.TEMP + '/rptbk-'); process.env.ORCA_RPT_BACKUPS = B
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const deps = createRequire((process.env.UI_DEPS ?? '.') + '/package.json')
const { chromium } = deps('playwright-core')
// The editor is the built bundle: run `npm run build` in ../ui first.
const P = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')
const src = process.argv[2] // a report with a group and a subreport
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
    const text = JSON.stringify(out); if (text.length > 1048576 || body.length > 1048576) console.log('TOO BIG', text.length, body.length)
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
const sel = async (name) => { await page.evaluate((n) => document.querySelector(`.o[data-name="${n}"]`).scrollIntoView({ block: 'center' }), name); await page.click(`.o[data-name="${name}"]`, { force: true }); await page.waitForTimeout(120) }
const openGroup = async (title) => { const d = page.locator(`[data-group="${title}"]`); if ((await d.locator('[data-slot=accordion-item]').getAttribute('data-state')) !== 'open') await d.locator('[data-slot=accordion-trigger]').click(); return d.locator('[data-slot=accordion-content]') }
const slow = async () => { await page.waitForFunction(() => !document.querySelector('#body.busy'), null, { timeout: 30000 }); await quiet() }
const press = async (where, name) => { await where.getByRole('button', { name, exact: true }).click(); await slow() }
/** Forms that start as an "add" line. */
const reveal = async (g, text) => { const b = g.getByRole('button', { name: text, exact: true }); if (!(await g.locator('input').count())) { await b.click(); await page.waitForTimeout(80) } }
const menu = async (g, of, item) => { await g.getByRole('button', { name: of }).last().click(); await page.getByRole('menuitem', { name: item }).click() }
const dataTab = () => page.click('#tabs button:has-text("Dữ liệu")')
await dataTab()
check('tabs fit in both columns', await page.evaluate(() => ['#tabs', '#list-tabs'].every((s) => { const t = document.querySelector(s); return t.scrollWidth <= t.clientWidth })))
check('nothing to apply yet', (await page.getByRole('button', { name: 'Áp dụng (Ctrl+Enter)' }).count()) === 0)
const FIELD = await page.evaluate(() => [...document.querySelectorAll('#ds option')].map((o) => o.value).filter((v) => /^\{[^?@#]/.test(v)))
// --- filter
let g = await openGroup('Điều kiện lọc')
const filter = () => page.getByLabel('Lọc dòng', { exact: true })
await filter().fill('1 + 1'); await g.getByRole('button', { name: 'Áp dụng (Ctrl+Enter)' }).click(); await quiet()
check('filter must be true or false', /đúng hoặc sai/.test(await g.textContent()), await g.textContent())
const text = `not isnull(${FIELD[0]})`
await filter().fill(text); await filter().press('Control+Enter'); await quiet()
check('filter applied', (await filter().inputValue()) === text && (await g.getByRole('button', { name: 'Áp dụng (Ctrl+Enter)' }).count()) === 0, await toast())
await filter().fill(text + ' // nháp')
// --- sorting
g = await openGroup('Sắp xếp')
const rows = async () => g.locator('.name').count(), before = await rows()
const grouped = await page.evaluate(() => [...document.querySelectorAll('.card button.name')].map((e) => e.title.split('\n')[0]))
const free = FIELD.filter((x) => !grouped.includes(x))
await reveal(g, 'Thêm field sắp xếp')
for (const ds of free.slice(0, 2)) { await g.locator('input').fill(ds); await g.getByRole('button', { name: 'Thêm sắp xếp' }).click(); await quiet() }
check('two sorts added', (await rows()) === before + 2, await toast())
check('draft filter survives', (await filter().inputValue()).endsWith('// nháp'))
await g.locator('input').fill('khong_co_field'); await g.getByRole('button', { name: 'Thêm sắp xếp' }).click()
check('unknown field refused', /không có field/.test(await toast()), await toast())
await menu(g, /^Thao tác với/, 'Ưu tiên hơn'); await quiet()
check('sort moved up', (await g.locator('.name').nth(before).getAttribute('title')) === free[1])
await page.screenshot({ path: '4a-filter-sort.png' })
// --- group
g = await openGroup('Nhóm')
const secs = await page.locator('.sec').count(), cards = await g.locator('.card').count()
await reveal(g, 'Thêm nhóm'); await g.locator('input').last().fill(free[2]); await press(g, 'Thêm nhóm')
check('group added with its sections', (await g.locator('.card').count()) === cards + 1 && (await page.locator('.sec').count()) === secs + 2, await toast())
await g.locator('.card').last().locator('button.name').click(); await page.waitForTimeout(150)
const head = await page.evaluate(() => document.querySelector('.lab.on')?.parentElement.dataset.sec)
check('group header shown, with the group name', !!head && (await page.locator(`.sec[data-sec="${head}"] .o`).count()) === 1)
await menu(g, /^Thao tác với nhóm/, 'Sửa nhóm')
await g.locator('.card').last().locator('select').first().selectOption({ label: 'Giảm dần' }); await slow()
check('group direction', (await g.locator('.card').last().locator('select').first().inputValue()) === '1', await toast())
await page.screenshot({ path: '4b-group.png' })
// --- total
const objs = await count()
g = await openGroup('Tổng cộng')
await reveal(g, 'Thêm field tổng'); await g.locator('input').fill(free[2]); await g.locator('select').first().selectOption({ label: 'Đếm (Count)' }); await g.locator('select').last().selectOption(String(cards)); await press(g, 'Thêm field tổng')
check('total added and chosen', (await count()) === objs + 1 && (await page.locator('.o.sel').count()) === 1, await toast())
check('total listed', (await g.locator('.line').count()) > 0)
// --- parameter
g = await openGroup('Parameter')
await g.getByRole('button', { name: 'Tạo parameter mới' }).click()
await g.locator('.row', { hasText: 'Tên' }).locator('input').fill('orca_loai'); await g.locator('.row', { hasText: 'Lời nhắc' }).locator('input').fill('Chọn loại')
await page.getByLabel('Giá trị chọn sẵn').fill('A | Loại A\nB'); await press(g, 'Tạo parameter')
check('parameter created', (await g.locator('.item .name', { hasText: /^\?orca_loai$/ }).count()) === 1 && (await page.getByLabel('Giá trị chọn sẵn').inputValue()) === 'A | Loại A\nB', await toast())
await page.screenshot({ path: '4c-parameter.png' })
await filter().fill(`${free.find(Boolean)} = {?orca_loai}`); const bound = await filter().inputValue()
await filter().press('Control+Enter'); await quiet()
const accepted = (await (await openGroup('Điều kiện lọc')).getByRole('button', { name: 'Áp dụng (Ctrl+Enter)' }).count()) === 0 && !/Error|Lỗi/i.test(await toast())
if (accepted && (await filter().inputValue()) === bound) { await press(await openGroup('Parameter'), 'Xóa parameter'); check('parameter in use kept', /lọc đang dùng|đang được dùng/.test(await toast()) || (await g.locator('.item .name', { hasText: /^\?orca_loai$/ }).count()) === 1, await toast()) }
// --- schema
g = await openGroup('Nguồn dữ liệu')
await page.getByLabel('File schema').fill('C:\\khong\\co.xsd'); await press(g, 'Đổi schema cho mọi bảng')
check('missing schema file refused', /Không tìm thấy file/.test(await toast()), await toast())
// --- subreport
await flush()
const main = await count()
g = await openGroup('Subreport'); await g.getByRole('button').first().click(); await quiet()
check('subreport open', (await page.locator('.crumb').count()) === 1 && (await page.locator('#body [data-group="Subreport"]').count()) === 0, await toast())
await page.screenshot({ path: '4d-subreport.png' })
const inside = await count()
await page.evaluate(() => [...document.querySelectorAll('.sec')].find((s) => s.getBoundingClientRect().height > 17)?.querySelector('.lab').click())
await page.click('[aria-label="Thêm text"]'); await quiet(); await page.keyboard.press('Escape'); await page.waitForTimeout(100)
check('text added in the subreport', (await count()) === inside + 1, await toast())
await page.getByRole('button', { name: 'Quay lại report chính' }).click(); await quiet()
check('main report unchanged', (await count()) === main && (await page.locator('.crumb').count()) === 0)
await page.locator('#view').focus(); await page.keyboard.press('Control+z'); await quiet()
check('undo goes to the subreport', (await page.locator('.crumb').count()) === 1 && (await count()) === inside, [await count(), inside])
await page.keyboard.press('Control+y'); await quiet()
check('redo in the subreport', (await count()) === inside + 1)
// --- all of it is in the file
await flush(); await page.goto(url + 'dark?2'); await page.waitForSelector('.o'); await dataTab()
check('main report first after reopening', (await page.locator('.crumb').count()) === 0 && (await count()) === main)
check('filter kept', (await filter().inputValue()).length > 5)
check('sorts kept', (await (await openGroup('Sắp xếp')).locator('.name').count()) === before + 2)
check('group kept', (await (await openGroup('Nhóm')).locator('.card').count()) === cards + 1)
check('parameter kept', (await (await openGroup('Parameter')).locator('.item .name', { hasText: /^\?orca_loai$/ }).count()) === 1)
await (await openGroup('Subreport')).getByRole('button').first().click(); await quiet()
check('subreport text kept', (await count()) === inside + 1)
await page.getByRole('button', { name: 'Quay lại report chính' }).click(); await quiet(); await openGroup('Nhóm')
await page.screenshot({ path: '4e-dark.png' })
// --- the edited report still prints
await page.click('[aria-label="Xem bản in với dữ liệu giả"]'); await page.waitForSelector('canvas[data-drawn]', { timeout: 60000 }).catch(() => {})
check('preview works', (await page.locator('canvas[data-drawn]').count()) > 0, await toast())
await browser.close(); server.close(); await worker.deactivate(); rmSync(B, { recursive: true, force: true }); process.exit()

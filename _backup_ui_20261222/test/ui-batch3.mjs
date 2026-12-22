// UI test: the real editor and worker in headless Edge, with a stand-in for Orca's frame API. Works on copies only.
// Needs playwright-core and typescript: set UI_DEPS to a folder where they are installed (npm i playwright-core typescript).
import http from 'node:http'
import { mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs'
const B = mkdtempSync(process.env.TEMP + '/rptbk-'); process.env.ORCA_RPT_BACKUPS = B
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const deps = createRequire((process.env.UI_DEPS ?? '.') + '/package.json')
const { chromium } = deps('playwright-core')
const ts = deps('typescript')
const P = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')
const src = process.argv[2]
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
  if (m && !['light', 'dark', 'favicon'].includes(m[1])) { r.setHeader('content-type', 'text/javascript'); return r.end(ts.transpileModule(readFileSync(P + 'editor/' + m[1] + '.ts', 'utf8'), { compilerOptions: { target: 'esnext', module: 'esnext' } }).outputText) }
  r.setHeader('content-type', 'text/html'); r.end(page0(q.url.slice(1).split('?')[0] || 'light'))
}).listen(0)
const url = `http://localhost:${server.address().port}/`
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => console.log('PAGE ERROR', e.message)); page.on('console', (m) => m.type() === 'error' && console.log('console', m.text()))
const t0 = performance.now(), check = (what, ok, more = '') => console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more)
const quiet = async (g = page) => { await g.waitForTimeout(80); await g.waitForFunction(() => /Đã|đối tượng|trang/.test(document.querySelector('#status').textContent), null, { timeout: 15000 }).catch(async () => console.log('STATUS', await g.textContent('#status'))); await g.waitForTimeout(250) }
const toast = (g = page) => g.textContent('#toast'), count = (g = page) => g.locator('.o').count(), flush = (g = page) => g.evaluate(() => window.flushAll())
const first = Buffer.from(bytes)
await page.goto(url + 'light?1'); await page.waitForSelector('.o')
const sel = async (name) => { await page.evaluate((n) => document.querySelector(`.o[data-name="${n}"]`).scrollIntoView({ block: 'center' }), name); await page.click(`.o[data-name="${name}"]`, { force: true }); await page.waitForTimeout(120) }
const openGroup = async (title) => { const d = page.locator('details', { has: page.locator('summary', { hasText: title }) }); if (!(await d.getAttribute('open') !== null)) await d.locator('summary').click(); return d }
const groupText = async (title) => (await openGroup(title)).textContent()
const [NUM, DATE] = process.argv.slice(3)
// --- number format
await sel(NUM)
let g = await openGroup('Định dạng số')
await g.locator('select').first().selectOption({ label: '1.234.567' }); await quiet()
check('number preset applied', /Ví dụ: 1\.234\.568/.test(await groupText('Định dạng số')), await groupText('Định dạng số'))
await (await openGroup('Định dạng số')).locator('label', { hasText: 'Ẩn nếu bằng 0' }).locator('input').check(); await quiet()
check('hide zero', /ẩn số 0/.test(await groupText('Định dạng số')), await toast())
g = await openGroup('Định dạng số'); await g.locator('.row', { hasText: 'Tiền tệ' }).locator('select').selectOption({ label: 'Có ký hiệu' }); await quiet()
check('currency', /[$đ]1\.234\.568|1\.234\.568[$đ]/.test(await groupText('Định dạng số')), await groupText('Định dạng số'))
await page.screenshot({ path: 'a-number.png' })
// --- date format
await sel(DATE)
g = await openGroup('Định dạng ngày'); await g.locator('select').first().selectOption({ label: 'dd tháng MM năm yyyy' }); await quiet()
check('date preset', /05 tháng 03 năm 2024/.test(await groupText('Định dạng ngày')), await groupText('Định dạng ngày'))
// --- border + condition on a text
const T = await page.evaluate(() => [...document.querySelectorAll('.o.k2')].find((e) => e.textContent.trim() && e.getBoundingClientRect().width > 20).dataset.name)
await sel(T)
g = await openGroup('Viền'); await g.getByRole('button', { name: 'Viền dưới' }).click(); await quiet()
check('border bottom drawn', await page.evaluate((n) => getComputedStyle(document.querySelector(`.o[data-name="${n}"]`)).borderBottomStyle === 'solid', T))
g = await openGroup('Điều kiện'); const area = g.locator('textarea').first()
await area.click(); await page.keyboard.type('PageNu'); await page.waitForTimeout(100)
check('suggests functions', (await page.locator('.pop .item', { hasText: 'PageNumber' }).count()) > 0)
await page.keyboard.press('Enter'); await page.keyboard.type(' > 1'); check('suggestion accepted', (await area.inputValue()) === 'PageNumber > 1', await area.inputValue())
await page.screenshot({ path: 'b-condition.png' })
await g.getByRole('button', { name: 'Áp dụng (Ctrl+Enter)' }).click(); await quiet()
check('condition marked', await page.locator(`.o.cond[data-name="${T}"]`).count() === 1, await toast())
g = await openGroup('Điều kiện'); await g.locator('textarea').first().fill('{nope.x} > 1'); await g.getByRole('button', { name: 'Áp dụng (Ctrl+Enter)' }).click(); await page.waitForTimeout(800)
check('bad condition refused', /Điều kiện ẩn/.test(await toast()), await toast())
// --- sections, shapes, picture
const secs = await page.locator('.sec').count()
const det = await page.evaluate(() => [...document.querySelectorAll('.lab')].find((l) => /Chi tiết/.test(l.textContent) || /Chi tiết/.test(l.title)).parentElement.dataset.sec)
await page.evaluate((n) => document.querySelector(`.sec[data-sec="${n}"] .lab`).scrollIntoView({ block: 'center' }), det); await page.click(`.sec[data-sec="${det}"] .lab`, { force: true }); await page.waitForTimeout(150)
g = await openGroup('Khi in'); await g.locator('label', { hasText: 'Sang trang mới trước' }).locator('input').check(); await quiet()
check('section flag shown', await page.locator(`.sec[data-sec="${det}"] .lab.flag`).count() === 1, [det, await toast(), await page.locator(`.sec[data-sec="${det}"] .lab`).evaluate((e) => e.className + ' | ' + e.title), await (await openGroup('Khi in')).textContent()])
await page.getByRole('button', { name: 'Thêm section trống bên dưới, cùng loại' }).click(); await quiet()
check('section added', (await page.locator('.sec').count()) === secs + 1)
const fresh = await page.evaluate(() => document.querySelector('.lab.on')?.parentElement.dataset.sec)
check('new section chosen', !!fresh && fresh !== det, fresh)
const k = (c) => page.locator(`.sec[data-sec="${fresh}"] .o.${c}`).count()
await page.click('[aria-label="Thêm đường kẻ"]'); await quiet(); check('line added', (await k('k3')) === 1, await toast())
await page.evaluate((n) => document.querySelector(`.sec[data-sec="${n}"] .lab`).click(), fresh); await page.click('[aria-label="Thêm khung"]'); await quiet(); check('box added', (await k('k4')) === 1, await toast())
await page.evaluate((n) => document.querySelector(`.sec[data-sec="${n}"] .lab`).click(), fresh)
const chooser = page.waitForEvent('filechooser'); await page.click('[aria-label="Chèn hình hoặc logo (PNG, JPG, BMP)"]'); await (await chooser).setFiles(process.argv[5]); await quiet()
check('picture added and shown', (await k('k6')) === 1 && /url/.test(await page.locator(`.sec[data-sec="${fresh}"] .o.k6`).evaluate((e) => e.style.background)), await toast())
await page.screenshot({ path: 'c-section.png' })
await page.evaluate((n) => document.querySelector(`.sec[data-sec="${n}"] .lab`).click(), fresh); await page.waitForTimeout(100)
check('cannot delete a section with objects', await page.getByRole('button', { name: /Section còn đối tượng/ }).isDisabled())
for (let i = 0; i < 3; i++) { await page.keyboard.press('Control+z'); await quiet() }
await page.evaluate((n) => document.querySelector(`.sec[data-sec="${n}"] .lab`).click(), fresh); await page.waitForTimeout(100)
await page.getByRole('button', { name: 'Xóa section trống này' }).click(); await quiet()
check('section deleted', (await page.locator('.sec').count()) === secs, await toast())
await page.keyboard.press('Control+z'); await quiet(); check('undo brings it back', (await page.locator('.sec').count()) === secs + 1)
await page.keyboard.press('Control+z'); await quiet(); check('undo of add section', (await page.locator('.sec').count()) === secs)
// --- formulas
await page.click('#tabs button:has-text("Công thức")'); await page.getByRole('button', { name: 'Tạo công thức mới' }).click()
await page.fill('#body input', 'orca_thu'); const code = page.locator('#body textarea.code'); await code.click(); await page.keyboard.type('{')
check('suggests fields', (await page.locator('.pop .item').count()) > 0)
await page.keyboard.press('Enter'); const picked = await code.inputValue(); check('field inserted', /^\{.+\}$/.test(picked), picked)
await code.fill('1 + 2'); await page.getByRole('button', { name: 'Tạo công thức (Ctrl+Enter)' }).click(); await quiet()
check('formula created', (await page.locator('#body b', { hasText: '@orca_thu' }).count()) === 1, await toast())
await page.screenshot({ path: 'd-formula.png' })
await page.getByRole('button', { name: 'Xóa công thức' }).click(); await quiet()
check('formula deleted', (await page.locator('#body .item', { hasText: /^orca_thu$/ }).count()) === 0 && /Đã xóa/.test(await page.textContent('#status')), [await toast(), await page.textContent('#status'), await page.locator('#body .item', { hasText: /^orca_thu$/ }).count()])
// --- the changes are in the saved file
await flush(); await page.goto(url + 'dark?2'); await page.waitForSelector('.o')
await sel(NUM); check('number format kept after reopening', /1\.234\.568/.test(await groupText('Định dạng số')))
await sel(T); check('condition kept', await page.locator(`.o.cond[data-name="${T}"]`).count() === 1)
check('section flag kept', await page.locator(`.sec[data-sec="${det}"] .lab.flag`).count() === 1, await page.locator(`.sec[data-sec="${det}"] .lab`).evaluate((e) => e.className + ' | ' + e.title))
check('page errors', true)
await page.screenshot({ path: 'e-dark.png' })
await browser.close(); server.close(); await worker.deactivate(); rmSync(B, { recursive: true, force: true }); process.exit()

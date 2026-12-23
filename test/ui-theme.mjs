// UI test: the toolbar's light/dark, copy, paste, fit width and shortcut buttons. Works on copies only.
// Needs playwright-core: set UI_DEPS to a folder where it is installed (npm i playwright-core).
import http from 'node:http'
import { mkdtempSync } from 'node:fs'
process.env.ORCA_RPT_BACKUPS = mkdtempSync(process.env.TEMP + '/rptbk-')
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const deps = createRequire((process.env.UI_DEPS ?? '.') + '/package.json')
const { chromium } = deps('playwright-core')
// The editor is the built bundle: run `npm run build` in ../ui first.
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
window.orca={on:(e,f)=>{if(e==='editor.flush')flushers.push(f);return{dispose(){}}},plugin:{request:async(name,input)=>{const r=await fetch('/req',{method:'POST',body:JSON.stringify({name,input})});const j=await r.json();if(j.throw)throw Object.assign(new Error(j.throw),{code:j.code,retryAfterMs:j.retryAfterMs});return j.ok}},
document:{session:async(o)=>{let v=o.decode({kind:'bytes',bytes:await(await fetch('/file')).arrayBuffer()});return{value:v,readOnly:false,change(n){this.next=n},async flush(){await fetch('/file',{method:'POST',body:o.encode(this.next).bytes})},onReplace(){}}}}}
</script><body><div style=height:700px></div><script type=module src=/main.js></script>`
const server = http.createServer(async (q, r) => {
  const chunks = []; for await (const c of q) chunks.push(c); const body = Buffer.concat(chunks)
  if (q.url === '/req') {
    const { name, input } = JSON.parse(body)
    const now = Date.now(); while (sent[0] < now - 1e4) sent.shift()
    if (body.length > 65536) { console.log('TOO LARGE', name, body.length); return r.end(JSON.stringify({ throw: 'message too large' })) }
    if (sent.length >= 120) { limited++; return r.end(JSON.stringify({ throw: 'slow', code: 'rate_limited', retryAfterMs: sent[0] + 1e4 - now })) }
    sent.push(now)
    let out; try { out = { ok: await handlers.get(name)(input, { panel: { id: 'p1' } }) } } catch (e) { out = { throw: e.message } }
    const text = JSON.stringify(out); if (text.length > 1048576 || body.length > 1048576) console.log('TOO BIG', text.length, body.length)
    return r.end(text)
  }
  if (q.url === '/file') { if (q.method === 'POST') { bytes = body; edits++; return r.end() } return r.end(bytes) }
  const m = /^\/(\w+)(\.js)?$/.exec(q.url)
  if (m && m[1] === 'main') { r.setHeader('content-type', 'text/javascript'); return r.end(readFileSync(P + 'dist/main.js')) }
  r.setHeader('content-type', 'text/html'); r.end(page0(q.url.slice(1) || 'light'))
}).listen(0)
const url = `http://localhost:${server.address().port}/`
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'vi-VN' })
page.on('pageerror', (e) => console.log('PAGE ERROR', e.message)); page.on('console', (m) => m.type() === 'error' && console.log('console', m.text()))
const t0 = performance.now()
await page.goto(url + 'light'); await page.waitForSelector('.o', { timeout: 80000 }); console.log('open to drawn', Math.round(performance.now() - t0), 'ms;', await page.locator('.o').count(), 'objects')
await page.screenshot({ path: '1-open.png' }); console.log((bytes.length / 1e6).toFixed(1) + ' MB,', sent.length, 'messages, waits', limited)
const check = (what, ok, more = '') => console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more)
const bg = () => page.evaluate(() => getComputedStyle(document.querySelector('#app')).backgroundColor)
const sw = page.getByRole('button', { name: /^Chuyển sang (sáng|tối)$/ })
check('follows Orca at first', (await sw.getAttribute('aria-label')) === 'Chuyển sang tối' && !(await page.evaluate(() => document.documentElement.dataset.theme)))
const light = await bg()
await sw.click(); await page.waitForTimeout(150)
check('button turns the editor dark', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark' && (await bg()) !== light, await bg())
await page.screenshot({ path: 't-dark.png' })
await page.reload(); await page.waitForSelector('.o', { timeout: 80000 })
check('choice kept after reopening', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark' && (await sw.getAttribute('aria-label')) === 'Chuyển sang sáng')
await sw.click(); await page.waitForTimeout(150)
check('and back to light', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light' && (await bg()) === light, await bg())
await page.screenshot({ path: 't-light.png' })
const button = (name) => page.getByRole('button', { name, exact: true })
check('light/dark is on the toolbar', await page.locator('#bar').getByRole('button', { name: 'Chuyển sang tối' }).count() === 1)
check('nothing to copy yet', await button('Chép (Ctrl+C)').isDisabled())
await page.evaluate(() => { const o = [...document.querySelectorAll('.o:not(.locked):not(.k3):not(.k4)')].find((e) => { const r = e.getBoundingClientRect(); return r.width && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e }); o.id = 'pick' })
await page.locator('#pick').click()
const count = await page.locator('.o').count()
await button('Chép (Ctrl+C)').click(); await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Đã chép'))
await button('Dán (Ctrl+V)').click()
await page.waitForFunction((n) => document.querySelectorAll('.o').length > n, count, { timeout: 8000 }).catch(() => {})
check('copy and paste add one object', await page.locator('.o').count() === count + 1, [count, await page.locator('.o').count(), await page.locator('#toast').textContent()])
await button('Phím tắt').click(); await page.waitForTimeout(250)
check('shortcuts shown', await page.getByRole('dialog', { name: 'Phím tắt' }).isVisible())
await page.screenshot({ path: 't-keys.png' })
await page.keyboard.press('Escape'); await page.waitForTimeout(250)
check('Esc closes them and keeps the selection', await page.getByRole('dialog').count() === 0 && await page.locator('.o.sel').count() === 1)
// Fit: the paper fills the room to within a step of 5%, without a sideways scrollbar.
const fits = (sel) => page.evaluate((s) => { const v = document.querySelector('#view'), r = document.querySelector(s).getBoundingClientRect(), b = v.getBoundingClientRect(); return [r.right <= b.left + v.clientWidth, v.scrollWidth <= v.clientWidth, r.right > b.left + v.clientWidth * .85] }, sel)
await button('Cột Field').click(); await button('Cột Thuộc tính').click()
await button('Vừa chiều rộng trang').click(); await page.waitForTimeout(200)
check('page fits the width', (await fits('.sheet')).every(Boolean), await fits('.sheet'))
await page.screenshot({ path: 't-fit.png' })
await button('Xem bản in với dữ liệu giả').click(); await page.waitForSelector('canvas[data-drawn]', { timeout: 25000 })
await button('Vừa chiều rộng trang').click(); await page.waitForTimeout(200)
check('preview fits the width', (await fits('#pages canvas')).every(Boolean), await fits('#pages canvas'))
await sw.click(); await page.waitForTimeout(150)
check('light/dark works in the preview', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark')
await page.screenshot({ path: 't-preview.png' })
await page.keyboard.press('Escape')
for (const width of [768, 500]) {
  await page.setViewportSize({ width, height: 800 }); await page.waitForTimeout(200)
  check(`toolbar fits in ${width}px, in at most two rows`, await page.evaluate(() => { const e = document.querySelector('#bar'); return e.scrollWidth <= e.clientWidth && e.offsetHeight <= 76 }))
  await page.screenshot({ path: `t-${width}.png` })
}
await browser.close(); server.close(); await worker.deactivate(); process.exit()

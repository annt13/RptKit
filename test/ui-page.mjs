// UI test: page setup and text rotation in the real editor. Works on copies only.
// node test/ui-page.mjs <copy of a report>   Needs playwright-core: set UI_DEPS. See ui-batch4.mjs.
import http from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
const B = mkdtempSync(process.env.TEMP + '/rptbk-'); process.env.ORCA_RPT_BACKUPS = B
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const deps = createRequire((process.env.UI_DEPS ?? '.') + '/package.json')
const { chromium } = deps('playwright-core')
// The editor is the built bundle: run `npm run build` in ../ui first.
const P = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')
const src = process.argv[2] // an A4 portrait report without a saved printer, with fields that reach near the right edge
const sent = []; let limited = 0, asked = 0, answered = 0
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
    sent.push(now); asked++
    let out; try { out = { ok: await handlers.get(name)(input, { panel: { id: p } }) } } catch (e) { out = { throw: e.message } }
    answered++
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
const slow = async () => { await page.waitForTimeout(150); await page.waitForFunction(() => !document.querySelector('#body.busy'), null, { timeout: 30000 }); await quiet() }
const press = async (where, name) => { await where.getByRole('button', { name, exact: true }).click(); await slow() }
/** Forms that start as an "add" line. */
const reveal = async (g, text) => { const b = g.getByRole('button', { name: text, exact: true }); if (!(await g.locator('input').count())) { await b.click(); await page.waitForTimeout(80) } }
const menu = async (g, of, item) => { await g.getByRole('button', { name: of }).last().click(); await page.getByRole('menuitem', { name: item }).click() }
const group = () => openGroup('Thiết lập trang')
const summary = () => page.locator('[data-group="Thiết lập trang"] [data-slot=accordion-trigger]').textContent()
const sheet = () => page.evaluate(() => parseFloat(document.querySelector('.sec').style.width))
/** Where every object sits, to see that nothing was moved or resized. */
const places = () => page.evaluate(() => [...document.querySelectorAll('.o')].map((e) => e.dataset.name + ':' + e.style.cssText.match(/(left|top|width|height):[^;]+/g)?.join()).sort().join('|'))
const clear = async () => { await page.locator('#view').focus(); await page.keyboard.press('Escape'); await page.waitForTimeout(150) }
/** Undo does not mark the editor busy, so wait for the worker's answer: a page change can take seconds. */
const undo = async () => {
  const before = asked; await page.locator('#view').focus(); await page.keyboard.press('Control+z')
  for (const end = Date.now() + 30000; (asked === before || answered < asked) && Date.now() < end;) await page.waitForTimeout(50)
  await slow()
}
const pick = async (select, label) => { await select.selectOption({ label }); await slow() }
const type = async (box, v) => { await box.fill(v); await box.press('Enter'); await slow() }
let g = await group()
const paper = () => page.getByLabel('Khổ giấy', { exact: true })
const width0 = await sheet(), places0 = await places(), sum0 = await summary()
check('page setup shown with nothing chosen', /A4 · Dọc/.test(sum0), sum0)
const box = (name) => g.getByRole('spinbutton', { name, exact: true })
const left0 = await box('Trái').inputValue()
await page.screenshot({ path: 'p-a4.png' })
// --- orientation
await g.getByRole('button', { name: 'Giấy ngang' }).click(); await slow()
check('landscape widens the page', (await sheet()) > width0 * 1.3 && /Ngang/.test(await summary()), [await sheet(), await summary(), await toast()])
check('objects stay put', (await places()) === places0)
await undo()
check('undo restores the page', (await sheet()) === width0 && (await summary()) === sum0, [await sheet(), await summary()])
// --- smaller paper: warn, move nothing
g = await group()
await pick(paper(), 'A5')
check('A5 narrows the page', (await sheet()) < width0 * .8 && /A5/.test(await summary()), [await summary(), await toast()])
const warning = page.locator('#body [role=alert]')
check('warns about objects outside', (await warning.count()) === 1 && /đối tượng nằm ngoài/.test(await warning.textContent()))
check('nothing moved or shrunk', (await places()) === places0)
await page.screenshot({ path: 'p-a5-warning.png' })
const told = +(await warning.textContent()).match(/\d+/)[0]
await warning.getByRole('button').click(); await page.waitForTimeout(150)
check('warning selects those objects', (await page.locator('.o.sel').count()) === told, [told, await page.locator('.o.sel').count()])
await clear(); await undo()
check('no warning after undo', (await sheet()) === width0 && (await warning.count()) === 0)
// --- margins and units
g = await group()
await type(box('Trái'), '20')
check('left margin set in mm', (await box('Trái').inputValue()) === '20' && (await sheet()) !== width0, [await box('Trái').inputValue(), await toast()])
await g.getByRole('button', { name: 'Đơn vị cm' }).click(); await page.waitForTimeout(100)
check('same margin in cm', (await box('Trái').inputValue()) === '2', await box('Trái').inputValue())
await type(box('Trái'), '50')
check('margin wider than the paper refused', /quá rộng/.test(await toast()), await toast())
await undo(); g = await group()
await g.getByRole('button', { name: 'Đơn vị mm' }).click()
check('margin undone', (await box('Trái').inputValue()) === left0 && (await sheet()) === width0, [await box('Trái').inputValue(), left0])
// --- custom size
await paper().selectOption({ label: 'Tùy chỉnh' }); await page.waitForTimeout(150)
check('choosing custom changes nothing yet', (await sheet()) === width0 && (await box('Rộng').count()) === 1)
await type(box('Rộng'), '250')
check('custom width applied', (await box('Rộng').inputValue()) === '250' && /Tùy chỉnh/.test(await summary()) && (await sheet()) > width0, [await summary(), await toast()])
await g.getByRole('button', { name: 'Giấy ngang' }).click(); await slow()
check('custom page turns', (await box('Cao').inputValue()) === '250', await box('Cao').inputValue())
// --- rotation: one object
const names = await page.evaluate(() => [...document.querySelectorAll('.o.k1, .o.k2')].filter((e) => !e.classList.contains('locked')).map((e) => e.dataset.name))
await sel(names[0])
const turn = (a) => page.locator('#body').getByRole('button', { name: 'Xoay chữ ' + a, exact: true })
const node = (n) => page.locator('.o[data-name="' + n + '"]')
await turn('90°').click(); await quiet()
check('text turned 90', (await node(names[0]).locator('.turn.up').count()) === 1 && (await turn('90°').getAttribute('data-state')) === 'on', await toast())
check('a turned object keeps its handles', (await node(names[0]).locator('.h').count()) > 0)
check('box itself not turned', (await node(names[0]).evaluate((e) => e.style.transform)) === '')
// --- rotation: several
await page.click('.o[data-name="' + names[1] + '"]', { modifiers: ['Shift'], force: true }); await page.waitForTimeout(150)
check('mixed angles show none', (await page.locator('#body [aria-label^="Xoay chữ"][data-state=on]').count()) === 0)
await turn('270°').click(); await quiet()
const turned = async (n) => (await node(n).locator('.turn:not(.up)').count()) === 1
check('both turned 270', (await turned(names[0])) && (await turned(names[1])), await toast())
await page.screenshot({ path: 'p-rotate.png' })
await undo()
check('one undo turns both back', (await node(names[0]).locator('.turn.up').count()) === 1 && (await node(names[1]).locator('.turn').count()) === 0)
await page.locator('#view').focus(); await page.keyboard.press('Control+y'); await quiet()
check('redo', (await turned(names[0])) && (await turned(names[1])))
// --- all of it is in the file
await clear(); await flush(); await page.goto(url + 'dark?2'); await page.waitForSelector('.o')
g = await group()
check('page kept', /Tùy chỉnh · Ngang/.test(await summary()) && (await box('Cao').inputValue()) === '250', [await summary()])
check('rotation kept', (await turned(names[0])) && (await turned(names[1])))
await page.screenshot({ path: 'p-dark.png' })
// --- the edited report prints at that size
await page.click('[aria-label="Xem bản in với dữ liệu giả"]'); await page.waitForSelector('canvas[data-drawn]', { timeout: 60000 }).catch(() => {})
const ratio = await page.evaluate(() => { const c = document.querySelector('canvas[data-drawn]'); return c ? c.height / c.width : 0 })
check('preview is landscape', ratio > 0 && ratio < 1, [ratio, await toast()])
await browser.close(); server.close(); await worker.deactivate(); rmSync(B, { recursive: true, force: true }); process.exit()

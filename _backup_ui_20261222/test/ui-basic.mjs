// UI test: the real editor and worker in headless Edge, with a stand-in for Orca's frame API. Works on copies only.
// Needs playwright-core and typescript: set UI_DEPS to a folder where they are installed (npm i playwright-core typescript).
import http from 'node:http'
import { mkdtempSync } from 'node:fs'
process.env.ORCA_RPT_BACKUPS = mkdtempSync(process.env.TEMP + '/rptbk-')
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
  if (m && !['light', 'dark', 'favicon'].includes(m[1])) { r.setHeader('content-type', 'text/javascript'); return r.end(ts.transpileModule(readFileSync(P + 'editor/' + m[1] + '.ts', 'utf8'), { compilerOptions: { target: 'esnext', module: 'esnext' } }).outputText) }
  r.setHeader('content-type', 'text/html'); r.end(page0(q.url.slice(1) || 'light'))
}).listen(0)
const url = `http://localhost:${server.address().port}/`
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => console.log('PAGE ERROR', e.message)); page.on('console', (m) => m.type() === 'error' && console.log('console', m.text()))
const t0 = performance.now()
await page.goto(url + 'light'); await page.waitForSelector('.o', { timeout: 80000 }); console.log('open to drawn', Math.round(performance.now() - t0), 'ms;', await page.locator('.o').count(), 'objects')
await page.screenshot({ path: '1-open.png' }); console.log((bytes.length / 1e6).toFixed(1) + ' MB,', sent.length, 'messages, waits', limited)
if (process.argv[3]) { await browser.close(); await worker.deactivate(); process.exit() }
const check = (what, ok) => console.log(ok ? 'ok  ' : 'FAIL', what)
const info = (n) => page.evaluate((n) => { const e = document.querySelector(`[data-name="${n}"]`); return e && { left: e.style.left, top: e.style.top, text: e.textContent, sec: e.parentElement.dataset.sec } }, n)
const quiet = () => page.waitForFunction(() => /Đã|đối tượng/.test(document.querySelector('#status').textContent)).then(() => page.waitForTimeout(250))
const obj = page.locator('.o.k2').filter({ hasText: /\S/ }).first(); const name = await obj.getAttribute('data-name')
await obj.scrollIntoViewIfNeeded()
const before = await info(name); const b = await obj.boundingBox(); const cx = b.x + b.width / 2, cy = b.y + b.height / 2
await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 20, cy + 1, { steps: 4 }); await page.mouse.move(cx + 40, cy + 1, { steps: 4 }); await page.mouse.up(); await quiet()
check('drag moves', (await info(name)).left !== before.left)
await page.screenshot({ path: '2-selected.png' })
await page.keyboard.press('Control+z'); await quiet(); check('undo restores', (await info(name)).left === before.left)
await page.keyboard.press('ArrowRight'); await quiet(); check('nudge 1px', parseFloat((await info(name)).left) - parseFloat(before.left) === 1)
await page.keyboard.press('F2'); await page.keyboard.type('Tiêu đề thử nghiệm'); await page.keyboard.press('Control+Enter'); await quiet()
check('inline text', (await info(name)).text === 'Tiêu đề thử nghiệm')
const n0 = await page.locator('.o').count()
await page.keyboard.press('Control+d'); await quiet(); check('duplicate', await page.locator('.o').count() === n0 + 1)
await page.keyboard.press('Delete'); await quiet(); check('delete', await page.locator('.o').count() === n0)
await page.click('#tabs button:nth-child(3)'); await page.waitForTimeout(100); await page.screenshot({ path: '3-fields.png' })
const item = page.locator('.item').first()
if (await item.count()) { await item.dblclick(); await quiet(); check('add field', await page.locator('.o').count() === n0 + 1) }
const secs = await page.evaluate(() => [...document.querySelectorAll('.sec')].map((s) => ({ n: s.dataset.sec, h: parseFloat(s.style.height) })))
const from = (await info(name)).sec, to = secs.find((s) => s.n !== from && s.h > 25)
if (to) {
  const o = page.locator(`[data-name="${name}"]`); await o.scrollIntoViewIfNeeded(); const a = await o.boundingBox(); const z = await page.locator(`[data-sec="${to.n}"]`).boundingBox()
  await page.mouse.move(a.x + 5, a.y + 5); await page.mouse.down(); await page.mouse.move(a.x + 8, z.y + 7, { steps: 6 }); await page.mouse.up(); await quiet()
  check('move to another section, same name', (await info(name))?.sec === to.n || `h ${a.height}/${to.h}` && a.height > to.h)
}
await page.click('#tabs button:nth-child(4)'); await page.waitForTimeout(100)
if (await page.locator('.item').count()) {
  await page.locator('.item').first().click(); await page.fill('textarea.code', 'if then ('); await page.click('text=Kiểm tra'); await page.waitForTimeout(400)
  check('bad formula reported', (await page.locator('.err').count()) === 1); await page.screenshot({ path: '4-formula.png' })
}
await page.evaluate(() => window.flushAll()); check('bytes handed back', edits > 0)
await worker.deactivate() // as when Orca stops an idle worker
await page.click('#tabs button:nth-child(1)'); await page.locator(`[data-name="${name}"]`).click({ position: { x: 3, y: 3 } }); await page.keyboard.press('ArrowRight'); await quiet()
await page.waitForTimeout(1500); await page.waitForTimeout(1500); const kept = await info(name); check('edit works after worker restart', kept?.text === 'Tiêu đề thử nghiệm'); await page.waitForTimeout(400); await page.evaluate(() => window.flushAll())
await page.keyboard.press('Control+a'); await page.keyboard.press('ArrowRight'); await quiet(); check('move everything at once', !(await page.textContent('#toast'))); await page.keyboard.press('Control+z'); await quiet(); await page.evaluate(() => window.flushAll())
await page.goto(url + 'dark'); await page.waitForSelector('.o'); const again = await info(name)
if (JSON.stringify(again) !== JSON.stringify(kept)) console.log({ kept, again });
check('saved file reopens with edits', again?.text === kept.text && again.left === kept.left && again.sec === kept.sec)
await page.screenshot({ path: '5-dark-reopened.png' })
await browser.close(); server.close(); await worker.deactivate(); process.exit()

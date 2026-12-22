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
const n0 = await count(), texts = page.locator('.o.k2').filter({ hasText: /\S/ })
check('no backup before an edit', readdirSync(B).length === 0)
// guides: drag one text near another's left edge
await page.locator('.o.k2').first().scrollIntoViewIfNeeded()
const pair = await page.evaluate(() => { const v = document.querySelector('#view').getBoundingClientRect(); const a = [...document.querySelectorAll('.o.k2')].map((e) => ({ n: e.dataset.name, r: e.getBoundingClientRect(), s: e.parentElement.dataset.sec })).filter((x) => x.r.right < v.right - 60 && x.r.bottom < v.bottom - 20 && x.r.width > 12); return a.length > 1 && [a[0], a[1]].map((x) => ({ n: x.n, x: x.r.x, y: x.r.y, w: x.r.width, h: x.r.height })) })
const [A] = pair; await page.mouse.move(A.x + A.w / 2, A.y + A.h / 2); await page.mouse.down(); let lines = 0
for (let i = 1; i < 40; i++) { await page.mouse.move(A.x + A.w / 2 + i * 2, A.y + A.h / 2); lines = Math.max(lines, await page.locator('#guide-x,#guide-y').count()) }
await page.screenshot({ path: '6-guides.png' }); await page.mouse.up(); await quiet()
check('guides show while dragging', lines > 0); check('guides gone after', (await page.locator('#guide-x,#guide-y').count()) === 0)
await flush(); const hist = readdirSync(B).filter((f) => f !== 'index.json')
check('one backup, equal to the original', hist.length === 1 && readdirSync(B + '/' + hist[0]).length === 1 && readFileSync(B + '/' + hist[0] + '/' + readdirSync(B + '/' + hist[0])[0]).equals(first))
// copy, paste, cut
await page.keyboard.press('Control+c'); await quiet(); await page.keyboard.press('Control+v'); await quiet(); check('copy + paste', (await count()) === n0 + 1, await toast())
await page.keyboard.press('Control+x'); await quiet(); check('cut', (await count()) === n0, await toast()); await page.keyboard.press('Control+v'); await quiet(); check('paste after cut', (await count()) === n0 + 1, await toast())
// another tab
const other = await browser.newPage({ viewport: { width: 1280, height: 800 } }); const keep = bytes; bytes = readFileSync(process.argv[3] ?? src)
await other.goto(url + 'light?2'); await other.waitForSelector('.o'); const m0 = await count(other); await other.click('#view', { position: { x: 5, y: 5 } }); await other.keyboard.press('Control+v'); await quiet(other)
check('paste into another report', (await count(other)) === m0 + 1, await toast(other)); await flush(other); bytes = keep; await other.goto('about:blank'); await other.close(); await flush()
// same height, distribute
await page.keyboard.press('Escape'); const names = await texts.evaluateAll((l) => l.slice(0, 60).map((e) => [e.dataset.name, e.parentElement.dataset.sec])); const sec = names.find(([, s]) => names.filter((x) => x[1] === s).length > 2)?.[1]
await page.click('#tabs button:nth-child(2)'); await page.waitForTimeout(150); await page.screenshot({ path: '7-objects.png' })
check('object list', (await page.locator('.list .item').count()) === Math.min(300, await count()))
for (const [n] of names.filter((x) => x[1] === sec).slice(0, 3)) await page.locator('.list .item', { hasText: n }).filter({ has: page.locator('span.muted', { hasText: new RegExp('(^|\\s)' + n + '$') }) }).first().click({ modifiers: ['Control'] })
check('list selects three', (await page.locator('.o.sel').count()) === 3)
await page.click('[aria-label="Chia đều khoảng cách ngang"]'); await quiet(); const gaps = await page.locator('.o.sel').evaluateAll((l) => { const b = l.map((e) => [parseFloat(e.style.left), parseFloat(e.style.width)]).sort((p, q) => p[0] - q[0]); return [b[1][0] - b[0][0] - b[0][1], b[2][0] - b[1][0] - b[1][1]] })
check('distribute evenly', Math.abs(gaps[0] - gaps[1]) < .3 || /chồng/.test(await toast()), gaps); await page.click('[aria-label="Cùng chiều cao"]'); await quiet(); check('same height', !/lỗi|Error|not/i.test(await toast()), await toast())
// preview
let t = performance.now(); await page.click('[aria-label="Xem bản in với dữ liệu giả"]'); await page.waitForSelector('canvas[data-drawn]', { timeout: 25000 }); console.log('preview', Math.round(performance.now() - t), 'ms'); await page.screenshot({ path: '8-preview.png' })
await page.keyboard.press('Delete'); await page.keyboard.press('Escape'); await page.waitForTimeout(100); const n1 = await count(); check('back from preview, nothing deleted', n1 >= n0, n1)
// backups survive a restart and a reopened tab
await flush(); await worker.deactivate(); await page.goto(url + 'dark?3'); await page.waitForSelector('.o'); await page.click('[aria-label="Các bản trước khi sửa"]'); await page.waitForTimeout(400); await page.screenshot({ path: '9-backups.png' })
check('history found again after reopening', (await page.locator('.list button').count()) === 1); await page.locator('.list button').first().click(); await page.waitForFunction(() => /Đã khôi phục/.test(document.querySelector('#status').textContent), null, { timeout: 15000 }).catch(async () => console.log(await toast()))
check('restore gives the original bytes', bytes.equals(first)); check('objects as at first', (await count()) === n0)
await browser.close(); server.close(); await worker.deactivate(); rmSync(B, { recursive: true, force: true }); process.exit()

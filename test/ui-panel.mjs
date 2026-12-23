// UI test: opening, closing, resizing and swapping the two side columns. Works on copies only.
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
const box = (sel) => page.locator(sel).boundingBox()
const near = (a, b) => Math.abs(a - b) <= 1
const button = (name) => page.getByRole('button', { name, exact: true })
const toggles = { list: button('Cột Field'), detail: button('Cột Thuộc tính') }
const panel = (id) => page.locator(`#${id}-panel`), shown = (id) => panel(id).isVisible()
const width = async (id) => (await box(`#${id}-panel`)).width
/** Drags the inner edge; a positive number makes the column wider, whichever side it is on. */
const drag = async (id, wider) => {
  const r = await box(`[data-resizer=${id}]`), x = r.x + r.width / 2, y = r.y + 300, dx = (await box(`#${id}-panel`)).x > 1 ? -wider : wider
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y, { steps: 6 }); await page.mouse.up()
}
const fills = async () => { let sum = (await box('#view')).width; for (const id of ['list', 'detail']) if (await shown(id)) sum += await width(id); return near(sum, page.viewportSize().width) }
const USUAL = { list: 232, detail: 280 }, MIN = { list: 200, detail: 264 }

check('both columns open at first', near(await width('list'), 232) && near((await box('#list-panel')).x, 0) && near(await width('detail'), 280) && near((await box('#detail-panel')).x, 1000) && await fills())
check('bars keep one row', await page.evaluate(() => document.querySelector('#bar').offsetHeight <= 41 && document.querySelector('#foot').offsetHeight <= 33))
check('every section shows its name, none on top of another', await page.evaluate(() => { const l = [...document.querySelectorAll('.lab')].map((e) => [e.textContent, e.getBoundingClientRect()]); return l.every(([t, r], i) => t && r.height > 18 && (!i || r.top >= l[i - 1][1].bottom - 1)) }))
for (const id of ['list', 'detail']) {
  await drag(id, 60)
  check(id + ': drag widens', near(await width(id), USUAL[id] + 60) && await fills(), await width(id))
  await drag(id, 900)
  check(id + ': the page keeps its room', (await box('#view')).width >= 239 && await width(id) <= 640 && await fills(), [await width(id), (await box('#view')).width])
  await page.screenshot({ path: `p-${id}-wide.png` })
  await page.locator(`[data-resizer=${id}]`).dblclick()
  check(id + ': double-click restores', near(await width(id), USUAL[id]), await width(id))
  await drag(id, -60)
  check(id + ': stops at the smallest', near(await width(id), MIN[id]), await width(id))
  check(id + ': tabs and rows fit at the smallest', await panel(id).evaluate((p) => { const l = p.querySelector('[role=tablist]'), b = p.children[p.children.length - 1]; return l.scrollWidth <= l.clientWidth && b.scrollWidth <= b.clientWidth }))
  await toggles[id].click()
  check(id + ': the button closes it, the page takes the room', !(await shown(id)) && await fills())
  await page.keyboard.press(id === 'list' ? 'Control+Shift+Backslash' : 'Control+Backslash')
  check(id + ': the shortcut opens it, width kept', await shown(id) && near(await width(id), MIN[id]))
  await drag(id, -150) // stays inside the window
  check(id + ': dragging far in closes it', !(await shown(id)) && await fills())
  await toggles[id].click()
  await page.locator(`[data-resizer=${id}]`).dblclick()
}
await toggles.list.click(); await toggles.detail.click()
check('both closed: the page has it all', near((await box('#view')).width, 1280))
await page.screenshot({ path: 'p-closed.png' })
await toggles.list.click(); await toggles.detail.click()

// Arrow keys on the edge resize; they must not nudge the selected object.
await page.evaluate(() => { const o = [...document.querySelectorAll('.o:not(.locked)')].find((e) => { const r = e.getBoundingClientRect(); return r.width && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e }); o.id = 'pick' })
await page.locator('#pick').click()
check('an object is selected', await page.locator('.o.sel').count() === 1)
const before = edits
await page.locator('[data-resizer=detail]').focus(); await page.keyboard.press('ArrowLeft')
await page.locator('[data-resizer=list]').focus(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(500)
await page.evaluate(() => window.flushAll())
check('arrow keys resize, objects stay', near(await width('detail'), 296) && near(await width('list'), 248) && edits === before, [await width('detail'), await width('list'), edits - before])

await button('Đổi chỗ hai cột trái và phải').click()
check('columns swap sides', near((await box('#detail-panel')).x, 0) && near((await box('#view')).x, 296) && near((await box('#list-panel')).x, 1032) && await fills())
await drag('detail', 50); await drag('list', 40)
check('and still resize there', near(await width('detail'), 346) && near(await width('list'), 288), [await width('detail'), await width('list')])
await page.screenshot({ path: 'p-swapped.png' })

// Text being written survives closing and swapping.
await page.getByRole('tab', { name: 'Công thức' }).click()
await button('Tạo công thức mới').click()
await page.locator('#list-body textarea').fill('1 + 1')
await toggles.list.click(); await toggles.list.click()
await button('Đổi chỗ hai cột trái và phải').click()
check('unsaved formula kept', (await page.locator('#list-body textarea').inputValue()) === '1 + 1')
await toggles.detail.click(); await button('Các bản trước khi sửa').click()
check('asking for the backups opens their column', await shown('detail') && near(await width('detail'), 346))

await button('Đổi chỗ hai cột trái và phải').click(); await toggles.list.click()
await page.reload(); await page.waitForSelector('.o', { timeout: 80000 })
check('all kept after reopening', !(await shown('list')) && near((await box('#detail-panel')).x, 0) && near(await width('detail'), 346))
await toggles.list.click()
check('width of the closed one kept too', near(await width('list'), 288))
await button('Xem bản in với dữ liệu giả').click(); await page.waitForSelector('canvas[data-drawn]', { timeout: 25000 })
check('preview hides the list', !(await shown('list')) && await toggles.list.isDisabled())
await page.keyboard.press('Escape'); await page.waitForTimeout(150)
check('and brings it back', await shown('list'))

// A narrow tab: the columns lie over the page, one at a time.
await page.setViewportSize({ width: 500, height: 800 }); await page.reload(); await page.waitForSelector('.o', { timeout: 80000 })
check('narrow tab starts with the page alone', !(await shown('list')) && !(await shown('detail')) && near((await box('#view')).width, 500))
check('narrow tab: nothing sticks out', await page.evaluate(() => ['#bar', '#foot'].every((s) => { const e = document.querySelector(s); return e.scrollWidth <= e.clientWidth })))
await toggles.list.click(); await toggles.detail.click()
check('one column at a time, over the page', !(await shown('list')) && await shown('detail') && near((await box('#view')).width, 500))
await page.screenshot({ path: 'p-500.png' })
await page.setViewportSize({ width: 1280, height: 800 }); await page.reload(); await page.waitForSelector('.o', { timeout: 80000 })
check('wide again: as it was left', await shown('list') && await shown('detail') && near(await width('detail'), 346))
await browser.close(); server.close(); await worker.deactivate(); process.exit()

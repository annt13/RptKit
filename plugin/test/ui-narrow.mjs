// UI test: the toolbar in narrow tabs, with a subreport and while previewing, in both themes. Works on copies only.
// node test/ui-narrow.mjs <copy of a report with a subreport>   Also writes screenshots to the current folder.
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
const check = (what, ok, more = '') => console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more)
const button = (name) => page.getByRole('button', { name, exact: true })
const open = async (theme, width) => { await page.setViewportSize({ width, height: 800 }); await page.goto(url + theme); await page.waitForSelector('.o', { timeout: 80000 }) }
const openGroup = async (title) => { const d = page.locator(`[data-group="${title}"]`); if ((await d.locator('[data-slot=accordion-item]').getAttribute('data-state')) !== 'open') await d.locator('[data-slot=accordion-trigger]').click(); return d.locator('[data-slot=accordion-content]') }
/** What sticks out of a bar: controls past its edges, or lying on one another. */
const broken = () => page.evaluate(() => ['#bar', '#foot'].flatMap((s) => {
  const bar = document.querySelector(s), b = bar.getBoundingClientRect()
  const list = [...bar.querySelectorAll('button, select, input')].map((e) => [e.getAttribute('aria-label') || e.textContent, e.getBoundingClientRect()]).filter(([, r]) => r.width)
  const out = list.filter(([, r]) => r.left < b.left - 1 || r.right > b.right + 1).map(([n]) => `${s} outside: ${n}`)
  const over = list.slice(1).filter(([, r], i) => r.left < list[i][1].right - 1 && r.top < list[i][1].bottom && r.right > list[i][1].left).map(([n]) => `${s} overlaps: ${n}`)
  return [...out, ...over, ...(bar.offsetHeight > (innerWidth > 768 ? 41 : 75) ? [`${s} is ${bar.offsetHeight}px high`] : [])]
}))
for (const theme of ['light', 'dark']) {
  for (const width of [1280, 768, 500, 420, 360]) {
    await open(theme, width)
    let bad = await broken()
    check(`${theme} ${width}: editing`, !bad.length, bad.join('; '))
    await page.screenshot({ path: `n-${theme}-${width}-edit.png` })
    await button('Xem bản in với dữ liệu giả').click(); await page.waitForSelector('canvas[data-drawn]', { timeout: 60000 })
    bad = await broken()
    check(`${theme} ${width}: preview`, !bad.length, bad.join('; '))
    await page.screenshot({ path: `n-${theme}-${width}-preview.png` })
    await page.getByLabel('Dữ liệu xem trước', { exact: true }).selectOption('xml'); await page.waitForTimeout(300)
    bad = await broken()
    check(`${theme} ${width}: preview with real data`, !bad.length, bad.join('; '))
    await page.screenshot({ path: `n-${theme}-${width}-real.png` })
    await page.keyboard.press('Escape'); await page.waitForTimeout(200); await page.keyboard.press('Escape'); await page.waitForTimeout(200)
  }
  // The data tab, everything folded, then its narrowest.
  await open(theme, 1280)
  await page.click('#tabs button:has-text("Dữ liệu")')
  const titles = await page.locator('#detail-panel [data-group]').evaluateAll((l) => l.map((e) => e.dataset.group))
  console.log('data tab:', titles.join(' | '))
  await page.screenshot({ path: `n-${theme}-data.png` })
  // Inside a subreport the bar also names it.
  await (await openGroup('Subreport')).getByRole('button').first().click(); await page.waitForSelector('.crumb')
  for (const width of [1280, 768, 500, 420, 360]) {
    await page.setViewportSize({ width, height: 800 }); await page.waitForTimeout(400)
    const bad = await broken()
    check(`${theme} ${width}: subreport`, !bad.length, bad.join('; '))
    await page.screenshot({ path: `n-${theme}-${width}-sub.png` })
  }
  await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(200)
  await button('Quay lại report chính').click(); await page.waitForTimeout(800)
}
await browser.close(); server.close(); await worker.deactivate(); rmSync(B, { recursive: true, force: true }); process.exit()

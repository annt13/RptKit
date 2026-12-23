// UI test of running totals: the real editor and worker in headless Edge, with a stand-in for Orca's frame API. Works on copies only.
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
const src = process.argv[2] // a report with a group and a subreport, e.g. d_donthuocb_duckhang.rpt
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
const RT = "Running total"
/** Undo and redo go back to a saved copy here, which takes longer than other edits. */
const until = async (ok) => { for (let i = 0; i < 100 && !(await ok()); i++) await page.waitForTimeout(100) }
const listed = (g, name) => g.locator(".item .name", { hasText: new RegExp("^#" + name + "$") }).count()
const texts = (name) => page.locator(".o", { hasText: "{#" + name + "}" }).count()
const nameBox = (g) => g.locator(".row", { hasText: "Tên" }).locator("input")
const pick = (label) => page.getByLabel(label, { exact: true })
const FIELD = await page.evaluate(() => [...document.querySelectorAll("#ds option")].map((o) => o.value).filter((v) => /^\{[^?@#]/.test(v)))
let g = await openGroup(RT)
const had = await g.locator(".item").count()
// --- create
await g.getByRole("button", { name: "Tạo running total mới" }).click()
await press(g, "Tạo running total")
check("a name is asked for", /đặt tên/.test(await toast()), await toast())
await nameBox(g).fill("orca_stt")
await pick("Field được tính").fill(FIELD[0])
await pick("Phép tính").selectOption({ label: "Đếm (Count)" })
await pick("Đặt lại").selectOption({ label: "Khi đổi nhóm" })
await pick("Tính").selectOption({ label: "Theo công thức" })
await pick("Tính: công thức").fill("1 +")
await press(g, "Tạo running total")
check("bad condition formula refused", /Công thức tính/.test(await toast()) && (await listed(g, "orca_stt")) === 0, await toast())
check("typed formula survives the refusal", (await pick("Tính: công thức").inputValue()) === "1 +")
await pick("Tính: công thức").fill("not isnull(" + FIELD[0] + ")")
await press(g, "Tạo running total")
check("created and listed", (await listed(g, "orca_stt")) === 1 && (await g.locator(".item").count()) === had + 1, await toast())
check("settings read back", (await pick("Đặt lại").inputValue()) === "2" && (await pick("Tính").inputValue()) === "3")
await page.screenshot({ path: "r1-created.png" })
// --- place
const objs = await count()
await press(g, "Đặt lên trang")
check("placed on the page", (await count()) === objs + 1 && (await texts("orca_stt")) === 1 && (await page.locator(".o.sel").count()) === 1, await toast())
// Beside the records when a detail section has the height for it, and never flat: a flat object stops printing.
check("placed where it can be printed", await page.evaluate(() => { const el = document.querySelector(".o.sel"); const tall = [...document.querySelectorAll(".sec")].some((s) => /^Chi tiết/.test(s.querySelector(".lab").textContent) && parseFloat(s.style.height) >= 17); return parseFloat(el.style.height) > 0 && (!tall || /^Chi tiết/.test(el.parentElement.querySelector(".lab").textContent)) }))
await press(g, "Xóa running total")
check("delete refused while it is on the page", /đang được dùng/.test(await toast()) && (await listed(g, "orca_stt")) === 1, await toast())
await page.locator("#view").focus(); await page.keyboard.press("Control+z"); await until(async () => (await texts("orca_stt")) === 0); await quiet()
check("undo takes it off", (await count()) === objs && (await texts("orca_stt")) === 0, await toast())
await page.keyboard.press("Control+y"); await until(async () => (await texts("orca_stt")) === 1); await quiet()
check("redo puts it back", (await texts("orca_stt")) === 1, await toast())
// --- from the field list
await page.click("#list-tabs button:has-text(\"Field\")")
const row = page.locator(".item[draggable=true]", { hasText: "#orca_stt" }).last()
await page.getByPlaceholder(/^Tìm trong .* field$/).fill("orca_stt")
check("in the field list", (await row.count()) === 1)
const tall = await page.evaluate(() => [...document.querySelectorAll(".sec")].find((s) => s.getBoundingClientRect().height > 30).dataset.sec)
await page.locator(`.sec[data-sec="${tall}"]`).scrollIntoViewIfNeeded()
await row.dragTo(page.locator(`.sec[data-sec="${tall}"]`), { targetPosition: { x: 200, y: 8 } }); await until(async () => (await texts("orca_stt")) === 2); await slow()
check("dragged from the field list", (await texts("orca_stt")) === 2, await toast())
await page.screenshot({ path: "r2-placed.png" })
// --- edit
g = await openGroup(RT)
if (!(await pick("Phép tính").count())) await g.locator(".item", { hasText: "#orca_stt" }).click()
await pick("Phép tính").selectOption({ label: "Đếm không trùng" })
await pick("Đặt lại").selectOption({ label: "Khi field đổi" })
await pick("Đặt lại: field").fill(FIELD[0])
await pick("Tính").selectOption({ label: "Mọi dòng" })
await press(g, "Lưu running total")
check("changed", /Đếm không trùng/.test(await g.locator(".item", { hasText: "#orca_stt" }).textContent()) && (await pick("Đặt lại").inputValue()) === "1", await toast())
await press(g, "Lưu running total")
check("nothing to change is said", /không có gì thay đổi/.test(await page.textContent("#status")), await page.textContent("#status"))
// --- delete
await flush()
// From the object list: on the page another object may lie on top of the text.
await page.click("#list-tabs button:has-text(\"Đối tượng\")")
for (let i = 0; i < 3 && (await texts("orca_stt")); i++) {
  const left = await texts("orca_stt")
  await page.locator(".item", { hasText: "{#orca_stt}" }).first().click()
  await page.locator("#view").focus(); await page.keyboard.press("Delete"); await until(async () => (await texts("orca_stt")) < left); await quiet()
}
check("both taken off the page", (await texts("orca_stt")) === 0, await toast())
g = await openGroup(RT)
if (!(await pick("Phép tính").count())) await g.locator(".item", { hasText: "#orca_stt" }).click()
await press(g, "Xóa running total")
check("deleted", (await listed(g, "orca_stt")) === 0, await toast())
await page.locator("#view").focus(); await page.keyboard.press("Control+z"); await openGroup(RT); await until(async () => (await listed(await openGroup(RT), "orca_stt")) === 1); await quiet()
check("undo brings it back", (await listed(await openGroup(RT), "orca_stt")) === 1, await toast())
await (await openGroup(RT)).getByRole("button", { name: "Tạo running total mới" }).click()
await nameBox(await openGroup(RT)).fill("orca_giu"); await pick("Field được tính").fill(FIELD[0]); await pick("Phép tính").selectOption({ label: "Đếm (Count)" })
await press(await openGroup(RT), "Tạo running total")
await press(await openGroup(RT), "Đặt lên trang"); await until(async () => (await texts("orca_giu")) === 1); await quiet()
check("second one placed", (await texts("orca_giu")) === 1, await toast())
// --- subreport
await flush()
g = await openGroup("Subreport"); await g.getByRole("button").first().click(); await quiet()
check("subreport open", (await page.locator(".crumb").count()) === 1, await toast())
const inner = await page.evaluate(() => [...document.querySelectorAll("#ds option")].map((o) => o.value).filter((v) => /^\{[^?@#]/.test(v)))
const sub = await openGroup(RT)
await sub.getByRole("button", { name: "Tạo running total mới" }).click()
await nameBox(sub).fill("orca_sub"); await pick("Field được tính").fill(inner[0]); await pick("Phép tính").selectOption({ label: "Đếm (Count)" })
await press(sub, "Tạo running total")
check("created in the subreport", (await listed(sub, "orca_sub")) === 1, await toast())
await press(sub, "Đặt lên trang"); await until(async () => (await texts("orca_sub")) === 1); await quiet()
check("placed in the subreport", (await texts("orca_sub")) === 1, await toast())
await page.getByRole("button", { name: "Quay lại report chính" }).click(); await quiet()
check("main report has its own", (await listed(await openGroup(RT), "orca_sub")) === 0 && (await listed(await openGroup(RT), "orca_giu")) === 1)
// --- all of it is in the file
await flush(); await page.goto(url + "dark?2"); await page.waitForSelector(".o"); await dataTab()
g = await openGroup(RT)
check("kept after reopening", (await listed(g, "orca_giu")) === 1 && (await listed(g, "orca_stt")) === 1 && (await texts("orca_giu")) === 1)
await g.locator(".item", { hasText: "#orca_giu" }).click()
await page.screenshot({ path: "r3-dark.png" })
await (await openGroup("Subreport")).getByRole("button").first().click(); await quiet()
check("subreport kept", (await listed(await openGroup(RT), "orca_sub")) === 1 && (await texts("orca_sub")) === 1)
await page.getByRole("button", { name: "Quay lại report chính" }).click(); await quiet()
// --- the edited report still prints
await page.click("[aria-label=\"Xem bản in với dữ liệu giả\"]"); await page.waitForSelector("canvas[data-drawn]", { timeout: 60000 }).catch(() => {})
console.log("STATE", await page.textContent("#status"), "|", await toast(), "|", await page.locator("canvas").count(), await page.locator(".crumb").count()); await page.screenshot({ path: "r4-preview.png" })
check("preview works", (await page.locator("canvas[data-drawn]").count()) > 0, await toast())
await browser.close(); server.close(); await worker.deactivate(); rmSync(B, { recursive: true, force: true }); process.exit()

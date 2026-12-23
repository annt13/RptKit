// UI test of "Sửa nhiều file": the real editor and worker in headless Edge, with a stand-in for Orca's frame API.
// node test/ui-files.mjs <report folder> [screenshot.png]   Works on copies only; needs playwright-core (UI_DEPS).
import http from 'node:http'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [source, shot = 'ui-files.png'] = process.argv.slice(2)
const base = mkdtempSync(join(tmpdir(), 'rptuif-'))
const folder = join(base, 'bao cao'), backups = join(base, 'backups')
mkdirSync(folder)
process.env.ORCA_RPT_BACKUPS = backups
const deps = createRequire((process.env.UI_DEPS ?? '.') + '/package.json')
const { chromium } = deps('playwright-core')
// The editor is the built bundle: run `npm run build` in ../ui first.
const P = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')

const names = readdirSync(source).filter((f) => /\.rpt$/i.test(f)).sort()
const picked = names.filter((_, i) => i % Math.floor(names.length / 40) === 0).slice(0, 30)
const files = picked.map((f, i) => { const p = join(folder, `bc${String(i).padStart(2, '0')}.rpt`); copyFileSync(join(source, f), p); return p })
writeFileSync(join(folder, 'hong.rpt'), 'not a report')
const hash = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const original = new Map(files.map((p) => [p, hash(p)]))
const untouched = () => files.every((p) => hash(p) === original.get(p))

const sent = []
let bytes = null
const handlers = new Map()
const worker = await import('file:///' + P + 'src/worker.mjs')
worker.default({ log: (t) => console.log('[worker]', t.slice(0, 200)), panels: { handle: (n, f) => handlers.set(n, f) } })
const page0 = `<!doctype html><meta charset=utf-8><style>:root{--orca-background:#fff;--orca-foreground:#18181b;--orca-muted:#f1f1f4;--orca-muted-foreground:#71717a;--orca-accent:#e4e4e7;--orca-border:#e4e4e7;--orca-ring:#3b82f6;--orca-popover:#fff;--orca-font-sans:"Segoe UI";--orca-font-mono:Consolas}</style><script>
window.orca={on:()=>({dispose(){}}),plugin:{request:async(name,input)=>{const r=await fetch('/req',{method:'POST',body:JSON.stringify({name,input})});const j=await r.json();if(j.throw)throw Object.assign(new Error(j.throw),{code:j.code,retryAfterMs:j.retryAfterMs});return j.ok}},
document:{session:async(o)=>{let v=o.decode({kind:'bytes',bytes:await(await fetch('/file')).arrayBuffer()});return{value:v,readOnly:false,change(n){this.next=n},async flush(){},onReplace(){}}}}}
</script><body><div style=height:700px></div><script type=module src=/main.js></script>`
const server = http.createServer(async (q, r) => {
  const chunks = []
  for await (const c of q) chunks.push(c)
  const body = Buffer.concat(chunks)
  if (q.url === '/req') {
    const { name, input } = JSON.parse(body)
    // Orca's own limits: 64 KiB per message from a frame, 120 messages in 10 s, 1 MiB back.
    const now = Date.now()
    while (sent[0] < now - 1e4) sent.shift()
    if (body.length > 65536) { console.log('TOO LARGE', name, body.length); return r.end(JSON.stringify({ throw: 'message too large' })) }
    if (sent.length >= 120) return r.end(JSON.stringify({ throw: 'slow', code: 'rate_limited', retryAfterMs: sent[0] + 1e4 - now }))
    sent.push(now)
    let out
    try { out = { ok: await handlers.get(name)(input, { panel: { id: 'p1' } }) } } catch (e) { out = { throw: e.message } }
    const text = JSON.stringify(out)
    if (text.length > 1048576) console.log('TOO BIG', text.length)
    return r.end(text)
  }
  if (q.url === '/file') return r.end(bytes)
  if (q.url === '/main.js') { r.setHeader('content-type', 'text/javascript'); return r.end(readFileSync(P + 'dist/main.js')) }
  r.setHeader('content-type', 'text/html')
  r.end(page0)
}).listen(0)

let passed = 0, failed = 0
const check = (what, ok, more = '') => { ok ? passed++ : failed++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : String(more).slice(0, 300)) }
const browser = await chromium.launch({ channel: 'msedge' })
try {
  // The editor shows one of the files of the folder.
  const { createBatch } = await import('file:///' + P + 'src/batch.mjs')
  const probe = await createBatch({ root: join(base, 'probe') }).dryRun({ folder, changes: [{ type: 'props', match: 'Text*', set: { grow: true } }] })
  const openFile = probe.rows.find((r) => r.status === 'change').path
  bytes = readFileSync(openFile)
  const openName = openFile.slice(folder.length + 1)

  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'vi-VN' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto(`http://localhost:${server.address().port}/`)
  await page.waitForSelector('.o')
  const dialog = page.locator('#batch')
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const finished = () => page.waitForFunction(() => { const s = document.querySelector('#batch [role=status] b'); return s && !s.textContent.startsWith('Đang') }, null, { timeout: 180_000 })
  const rows = (status) => dialog.locator(`.result[data-status="${status}"]`)
  const row = (name) => dialog.locator(`.result[data-file="${name}"]`)
  const addChange = async (text) => { await button('Thêm thay đổi').click(); await page.getByRole('menuitem', { name: text }).click() }
  const dry = async () => { await button('Chạy thử').click(); await finished() }
  const heading = (text) => page.waitForFunction((t) => document.querySelector('#batch [role=status] b')?.textContent === t, text, { timeout: 180_000 })
  /** The same view in Orca's light and dark colours. */
  const dark = '--orca-background:#18181b;--orca-foreground:#eee;--orca-muted:#27272a;--orca-muted-foreground:#a1a1aa;--orca-accent:#3f3f46;--orca-border:#3f3f46;--orca-popover:#27272a;'
  const both = async (name) => {
    await page.screenshot({ path: shot.replace(/\.png$/, `-${name}-light.png`) })
    const style = await page.addStyleTag({ content: `:root{${dark}}` })
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await page.waitForTimeout(150)
    await page.screenshot({ path: shot.replace(/\.png$/, `-${name}-dark.png`) })
    await style.evaluate((e) => e.remove())
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
  }
  /** Restores in two steps: what it would do, then the confirmation. */
  const restoreLast = async (expected, shots) => {
    await button('Khôi phục lần vừa sửa').click()
    await heading('Sẽ khôi phục')
    if (shots) {
      check('restoring first shows what the batch did and writes nothing', !untouched() && /Đặt tự giãn = bật/.test(await dialog.textContent()), await dialog.textContent())
      await both(shots)
    }
    await button(`Đồng ý, khôi phục ${expected} file`).click()
    await heading('Đã khôi phục')
  }

  await page.getByRole('button', { name: 'Sửa nhiều file', exact: true }).click()
  check('toolbar opens the dialog', await dialog.isVisible())
  check('cannot try without a folder and a change', await button('Chạy thử').isDisabled())

  await dialog.getByLabel('Thư mục', { exact: true }).fill(join(base, 'khong co'))
  await addChange('Đặt thuộc tính theo tên đối tượng')
  await dialog.getByLabel('Tên', { exact: true }).fill('Text*')
  await dialog.getByLabel('Thuộc tính', { exact: true }).selectOption('grow')
  await button('Chạy thử').click()
  await page.waitForFunction(() => /Không tìm thấy thư mục/.test(document.querySelector('#batch').textContent), null, { timeout: 30_000 }).catch(() => {})
  check('a missing folder is explained in Vietnamese', /Không tìm thấy thư mục/.test(await dialog.textContent()))

  await dialog.getByLabel('Thư mục', { exact: true }).fill(base)
  await button('Duyệt thư mục').click()
  await dialog.locator('.folders button', { hasText: 'bao cao' }).click()
  await button('Chọn thư mục này').click()
  check('folder chosen by browsing', (await dialog.getByLabel('Thư mục', { exact: true }).inputValue()) === folder, await dialog.getByLabel('Thư mục', { exact: true }).inputValue())

  await dry()
  const count = await rows('change').count()
  check('dry run table lists what would change', count > 10, count)
  check('dry run changes no byte', untouched())
  check('the broken file is listed, not fatal', (await row('hong.rpt').getAttribute('data-status')) === 'unopenable')
  await rows('change').first().locator('button[aria-expanded]').click()
  check('a row opens to show its changes', /tự giãn/.test(await rows('change').first().textContent()))
  await page.screenshot({ path: shot })

  // Leave one file out, then apply with the count in the button.
  const skipped = await rows('change').nth(1).getAttribute('data-file')
  await rows('change').nth(1).getByRole('checkbox').click()
  check('the button names the count', await button(`Áp dụng cho ${count - 1} file`).isVisible())
  await button(`Áp dụng cho ${count - 1} file`).click()
  check('a second click is asked for, nothing written yet', untouched() && await button(`Đồng ý, sửa ${count - 1} file`).isVisible())
  await button(`Đồng ý, sửa ${count - 1} file`).click()
  await finished()
  check('applied', (await rows('done').count()) === count - 1, `${await rows('done').count()}/${count - 1}`)
  check('the file left out is untouched', hash(join(folder, skipped)) === original.get(join(folder, skipped)))
  check('the others changed', files.filter((p) => hash(p) !== original.get(p)).length === count - 1)
  await restoreLast(count - 1, 'restore')
  check('restore gives byte-identical files', untouched())

  // ---- cancel ----
  await button('Xong, soạn lần khác').click()
  check('past runs are listed', (await dialog.locator('.past').count()) === 1)
  await dry()
  const n = await rows('change').count()
  await button(`Áp dụng cho ${n} file`).click()
  await button(`Đồng ý, sửa ${n} file`).click()
  await button('Hủy').waitFor({ timeout: 10_000 })
  check('the form is locked while a run is going', await dialog.getByLabel('Thư mục', { exact: true }).isDisabled() && await button('Thêm thay đổi').isDisabled() && await dialog.getByLabel('Tên', { exact: true }).isDisabled())
  await both('running')
  await button('Hủy').click({ timeout: 10_000 })
  await finished()
  const done = await rows('done').count()
  check('cancel stops part way', done < n && /đã hủy/.test(await dialog.locator('[role=status]').textContent()), `${done}/${n}`)
  check('files are whole after cancel', files.filter((p) => hash(p) !== original.get(p)).length === done)
  check('the form is open again', await button('Thêm thay đổi').isEnabled())
  if (done) await restoreLast(done)
  check('restored after cancel', untouched())

  // ---- past batches: space, a confirmed restore, deleting one ----
  await button('Xong, soạn lần khác').click()
  const past = dialog.locator('.past')
  check('past batches show what they changed and the space they take', /Đặt tự giãn = bật cho đối tượng tên "Text\*"/.test(await past.first().textContent()) && /Bản sao lưu đang chiếm [\d.]+ (KB|MB)/.test(await dialog.textContent()), await dialog.textContent())
  const batches = await past.count()
  await past.last().getByRole('button', { name: 'Xóa bản sao lưu của lần này' }).click()
  check('deleting a backup asks first', (await past.count()) === batches && await button('Đồng ý xóa bản sao lưu').isVisible())
  await both('past')
  await button('Đồng ý xóa bản sao lưu').click()
  await page.waitForFunction((n) => document.querySelectorAll('#batch .past').length === n, batches - 1, { timeout: 30_000 }).catch(() => {})
  check('the chosen backup is deleted', (await past.count()) === batches - 1)
  await past.first().getByRole('button', { name: 'Khôi phục lần này' }).click()
  await heading('Sẽ khôi phục')
  check('a past batch already restored has nothing left to restore', await button('Đồng ý, khôi phục 0 file').isDisabled())
  await button('Xong, soạn lần khác').click()

  // ---- the open report has unsaved edits ----
  await button('Đóng').click()
  check('dialog closes', !(await dialog.isVisible()))
  await page.locator('.o').first().click({ force: true })
  await page.locator('#view').focus()
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => /Ctrl\+S/.test(document.querySelector('#status').textContent), null, { timeout: 30_000 })
  await page.getByRole('button', { name: 'Sửa nhiều file', exact: true }).click()
  if (await button('Xong, soạn lần khác').count()) await button('Xong, soạn lần khác').click()
  check('the form is remembered', (await dialog.getByLabel('Tên', { exact: true }).inputValue()) === 'Text*')
  await dry()
  check('the file with unsaved edits is skipped and says so', (await row(openName).getAttribute('data-status')) === 'skip' && /chưa lưu/.test(await row(openName).textContent()), await row(openName).textContent().catch(() => 'no row'))
  await row(openName).getByRole('button', { name: `Bỏ khóa ${openName}` }).click()
  check('letting a held file go warns first', /ghi đè kết quả/.test(await row(openName).textContent()))
  await both('held')
  await button('Đồng ý bỏ khóa').click()
  await page.waitForFunction((n) => /Đã bỏ khóa/.test(document.querySelector(`#batch .result[data-file="${n}"]`).textContent), openName, { timeout: 30_000 }).catch(() => {})
  await dry()
  check('once released it is no longer skipped', (await row(openName).getAttribute('data-status')) !== 'skip', await row(openName).textContent().catch(() => 'no row'))
  // Changing a change throws the old result away, so it cannot be applied by mistake.
  await dialog.getByLabel('Tên', { exact: true }).fill('Field*')
  check('editing the form drops the old result', (await dialog.getByRole('button', { name: /Áp dụng cho/ }).count()) === 0)

  // ---- the other kinds of change, a condition ----
  await button('Bỏ thay đổi này').click()
  await addChange('Đổi font, cỡ chữ')
  await dialog.getByLabel('Font cũ').fill('Times New Roman')
  await dialog.getByLabel('Font mới').fill('Arial')
  await addChange('Tìm và thay chữ')
  await dialog.getByLabel('Tìm', { exact: true }).fill(':')
  await dialog.getByLabel('Thay bằng').fill(' :')
  await addChange('Tìm và thay trong công thức')
  await addChange('Đổi file schema (XSD/XML)')
  check('five kinds of change are offered', (await dialog.getByRole('button', { name: 'Bỏ thay đổi này' }).count()) === 4)
  await dialog.getByRole('button', { name: 'Bỏ thay đổi này' }).nth(3).click()
  await dialog.getByRole('button', { name: 'Bỏ thay đổi này' }).nth(2).click()
  await dialog.getByLabel('Dùng font').fill('Times New Roman')
  await dry()
  check('font and text changes are planned', (await rows('change').count()) > 5, await rows('change').count())
  check('still nothing written', untouched())

  for (const [w, h, name] of [[700, 800, 'narrow'], [1280, 800, 'dark']]) {
    await page.setViewportSize({ width: w, height: h })
    if (name === 'dark') await page.evaluate(() => { document.documentElement.classList.add('dark'); document.documentElement.dataset.theme = 'dark' })
    await page.waitForTimeout(200)
    const fits = await page.evaluate(() => { const d = document.querySelector('#batch'); return d.scrollWidth <= d.clientWidth })
    check(`${name}: no sideways scrolling`, fits)
    await dialog.locator('.results .result').first().scrollIntoViewIfNeeded()
    check(`${name}: results are reachable`, (await dialog.locator('.results').boundingBox()).height > 150 && await dialog.locator('.results .result').first().isVisible())
    await page.screenshot({ path: shot.replace(/\.png$/, `-${name}.png`) })
  }
  // ---- a long list: pages and a filter, so that every file can be seen ----
  const many = join(base, 'nhieu')
  mkdirSync(many)
  for (let i = 0; i < 320; i++) writeFileSync(join(many, `h${String(i).padStart(3, '0')}.rpt`), 'not a report')
  await page.setViewportSize({ width: 1280, height: 800 })
  await dialog.getByLabel('Thư mục', { exact: true }).fill(many)
  await dialog.getByLabel('Dùng font').fill('')
  await dry()
  check('the first page holds 300 files', (await dialog.locator('.result').count()) === 300 && /1–300 \/ 320/.test(await dialog.textContent()), await dialog.locator('.result').count())
  await both('paged')
  await button('Trang sau').click()
  check('the rest is on the next page', (await dialog.locator('.result').count()) === 20 && await row('h319.rpt').count() === 1)
  await dialog.getByLabel('Lọc theo tên file').fill('h31')
  check('a name filter narrows the list', (await dialog.locator('.result').count()) === 10, await dialog.locator('.result').count())
  await page.setViewportSize({ width: 700, height: 800 })
  await page.waitForTimeout(200)
  check('the long list fits a narrow tab', await page.evaluate(() => { const d = document.querySelector('#batch'); return d.scrollWidth <= d.clientWidth }))
  await page.screenshot({ path: shot.replace(/\.png$/, '-paged-narrow.png') })
  check('no page errors', errors.length === 0, errors.join(' | '))
} finally {
  await browser.close()
  await worker.deactivate()
  server.close()
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  console.log(`${passed} passed, ${failed} failed`)
  process.exitCode = failed ? 1 : 0
}

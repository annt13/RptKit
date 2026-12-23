// The open report: talks to the worker and keeps Orca's copy of the file up to date.
import { lang, t } from '../i18n'
export type Obj = {
  name: string; kind: number; sec: string; x: number; y: number; w: number; h: number
  locked?: string; sup?: boolean; grow?: boolean; al?: number; rot?: number; text?: string; ds?: string
  font?: string; size?: number; b?: boolean; i?: boolean; u?: boolean; color?: string | null; bg?: string | null
  border?: number[]; bc?: string | null; x2?: number; y2?: number; sec2?: string; style?: number; thick?: number; fill?: string | null
  /** Field value type (Crystal's CrFieldValueTypeEnum). */
  vt?: number; fmt?: Fmt
  /** Formulas: suppress when true; font colour (fields only). */
  csup?: string; ccolor?: string
  /** Name of the subreport this object shows. */
  sub?: string
}
/** Number and date settings of a field. sys: Windows formats it. */
export type Fmt = {
  sys?: boolean; dup?: boolean
  dp?: number; thou?: boolean; ts?: string; dsym?: string; neg?: number; cur?: number; cs?: string; cpos?: number; zero?: boolean
  dsys?: number; order?: number; day?: number; month?: number; year?: number; s1?: string; s2?: string; dto?: number
}
export type Section = {
  name: string; kind: number; h: number; sup: boolean; bg: string | null
  npb?: boolean; npa?: boolean; keep?: boolean; blank?: boolean; under?: boolean; bottom?: boolean; csup?: string
}
export type Formula = { name: string; text: string; used: number }
export type Field = { ds: string; type: string }
export type Sort = { ds: string; dir: number }
/** secs: header and footer sections. date: Crystal's CrDateConditionEnum. custom: grouped in named ranges, made in the Designer. */
export type Group = Sort & { type: string; secs: string[]; date?: number; custom?: boolean }
export type Param = {
  name: string; vt: number; prompt: string; multi: boolean; range: number; custom: boolean; optional: boolean
  values: { v: string; d: string }[]
  /** Some default values are ranges, which are not shown. */
  ranges: boolean
  /** Why it cannot be changed here. */
  fixed: string | null
}
export type Condition = { t: number; ds?: string; group?: number; formula?: string }
export type Running = { name: string; ds: string; how: number; eval: Condition; reset: Condition }
/** How a table is connected; no password ever comes back. `key` is shared by tables on one connection. */
export type Conn = { type: 'xml' | 'dsn' | 'string' | 'oledb' | 'other'; provider: string; server: string; database: string; user: string; windows: boolean; key: string }
export type Table = { name: string; alias: string; fields: number; kind: string; xml: boolean; at: string; conn: Conn }
export type PrintParam = {
  name: string; sub: string | null; prompt: string; kind: 'String' | 'Number' | 'Currency' | 'Boolean' | 'Date' | 'DateTime' | 'Time'
  multi: boolean; range: 'DiscreteValue' | 'RangeValue' | 'DiscreteAndRangeValue'; optional: boolean; values: { v: string; d: string }[]
}
export type PrintInfo = { params: PrintParam[]; connections: (Conn & { remembered: boolean })[]; db: boolean }
export type ParamValue = { name: string; sub: string | null; values: ({ v: string } | { from: string; to: string })[] }
export type RealRequest = { source: 'xml' | 'db'; file?: string; data?: string; params: ParamValue[]; logins?: { key: string; user: string; password: string }[] }
export type Printed = { pages: number; replaced: string[]; notes?: string[] }
export type Data = { filter: string; groupFilter: string; groups: Group[]; sorts: Sort[]; params: Param[]; tables: Table[]; subs: string[]; running: Running[] }
type Undoable = { canUndo: boolean; canRedo: boolean }
/** The whole page in twips. paper: A4, A5, A3, Letter, custom, or "" for any other. */
export type Page = {
  paper: string; w: number; h: number; orient: number
  /** Crystal's name for the paper; byPrinter: only a printer driver knows its size. */
  label: string; byPrinter: boolean
  /** Printer the report remembers, or "". */
  printer: string
}
export type Model = Undoable & {
  width: number; height: number; margins: number[]
  /** null in a subreport. */
  page: Page | null
  sections: Section[]; objects: Obj[]; formulas: Formula[]; fields: Field[]
  data: Data
  /** The subreport shown, or null for the report itself. */
  scope: string | null
}
export type Patch = Undoable & {
  objects: Obj[]; removed: string[]; sections: Section[]; formulas: Formula[]; formulasRemoved?: string[]; added?: string[]
  /** Every section, in order, when sections were added or removed. */
  layout?: Section[]
  data?: Data
  /** The whole report, after a change to its structure. Then only `added` comes with it. */
  model?: Model
}
export type Op = Record<string, unknown> & { op: string }
export type Clip = Obj & { secKind: number }
export type Backup = { file: string; size: number }
type Answer = { warning?: string; history?: string; parts?: number; data?: string; error?: string; gone?: boolean; restart?: boolean }

// Orca takes at most 64 KiB per message from a frame (answers may be 1 MiB), and 120 messages in 10 s.
const PART = 45 * 1024 // 60 KiB as base64
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function request(name: string, input: object): Promise<Answer> {
  for (;;) {
    try {
      return (await orca.plugin.request(name, { ...input, lang: lang() } as never, { timeoutMs: 120_000 })) as Answer
    } catch (e) {
      const error = e as { code?: string; retryAfterMs?: number }
      if (error.code !== 'rate_limited') throw e
      await wait(error.retryAfterMs ?? 200)
    }
  }
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
function fromBase64(text: string): Uint8Array {
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

async function gzip(bytes: BufferSource): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
}

export class Report {
  private queue: Promise<unknown> = Promise.resolve()
  private bytes = new ArrayBuffer(0)
  private dirty = false
  private timer = 0
  private history: string | undefined
  /** The subreport being edited. Every edit names it, so none can land in the wrong report. */
  private scope: string | null = null
  onWarning: (text: string) => void = () => {}
  /** Called after the report was read again: the worker was restarted, or `why` the last edits could not be saved. */
  onReload: (model: Model, lostEdits: boolean, why?: string) => void = () => {}
  /** Share of a large report sent so far, 0 to 1. */
  onProgress: (done: number) => void = () => {}
  onSync: (state: 'saving' | 'ready' | string) => void = () => {}

  constructor(private readonly publish: (bytes: ArrayBuffer) => Promise<void>) {}

  /** One request at a time: edits must reach Crystal in the order they were made. */
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work)
    this.queue = run.catch(() => {})
    return run
  }

  private async raw(cmd: string, args: object = {}): Promise<Uint8Array | null> {
    // Args go as text: Orca also limits how many objects one message holds.
    const text = JSON.stringify(args)
    const large = text.length > 15_000 // up to 3 bytes a character, plus escapes
    if (large) await this.upload(await gzip(new TextEncoder().encode(text)))
    const first = await request('rpt.call', large ? { cmd } : { cmd, args: text })
    if (first.gone) return null
    if (first.error !== undefined) throw new Error(first.error)
    this.history = first.history ?? this.history
    if (first.warning) this.onWarning(first.warning)
    const parts = [fromBase64(first.data!)]
    for (let index = 1; index < first.parts!; index++) {
      const part = await request('rpt.part', { index })
      if (part.restart) return null
      parts.push(fromBase64(part.data!))
    }
    if (parts.length === 1) return parts[0]!
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of parts) { all.set(p, at); at += p.length }
    return all
  }

  private async upload(all: Uint8Array): Promise<void> {
    for (let index = 0; index * PART < all.length; index++) {
      const answer = await request('rpt.upload', { index, data: toBase64(all.subarray(index * PART, (index + 1) * PART)) })
      if (answer.restart) index = -1
      else if (all.length > PART * 20) this.onProgress(Math.min(1, ((index + 1) * PART) / all.length))
    }
  }

  private async load(fresh = false): Promise<Model> {
    await this.upload(await gzip(this.bytes))
    const result = await this.raw('open', { fresh, history: this.history })
    if (!result) throw new Error(t().report.sendFailed)
    const model = JSON.parse(new TextDecoder().decode(result)) as Model
    if (this.scope === null) return model
    const inner = await this.raw('model', { scope: this.scope })
    if (!inner) throw new Error(t().report.disconnected)
    return JSON.parse(new TextDecoder().decode(inner)) as Model
  }

  /** Orca stops idle workers. Read the last synced bytes again, then the caller retries. */
  private async recover(why?: string): Promise<void> {
    const lost = this.dirty
    this.dirty = false
    this.onReload(await this.load(), lost, why)
  }

  /** `fresh`: the file as Orca opened it, to be backed up before the first change. */
  open(bytes: ArrayBuffer, fresh = true): Promise<Model> {
    return this.enqueue(async () => {
      clearTimeout(this.timer)
      this.dirty = false
      this.bytes = bytes
      this.scope = null
      if (fresh) this.history = undefined
      return this.load(fresh)
    })
  }

  private call<T>(cmd: string, args: object, changes: boolean): Promise<T> {
    return this.enqueue(async () => {
      let result = await this.raw(cmd, args)
      if (!result) {
        await this.recover()
        result = await this.raw(cmd, args)
      }
      if (!result) throw new Error(t().report.disconnected)
      if (changes) this.touch()
      return JSON.parse(new TextDecoder().decode(result)) as T
    })
  }
  private async change(cmd: string, args: object = {}): Promise<Patch> {
    const patch = await this.call<Patch>(cmd, { ...args, scope: this.scope }, true)
    // Undo may have gone to another subreport.
    if (patch.model) this.scope = patch.model.scope
    return patch
  }
  edit(ops: Op[]) { return this.change('edit', { ops }) }
  undo() { return this.change('undo') }
  redo() { return this.change('redo') }
  check(name: string, text: string) { return this.call<string | null>('check', { name, text, scope: this.scope }, false) }
  checkFilter(text: string, group: boolean) { return this.call<string | null>('checkFilter', { text, group, scope: this.scope }, false) }
  copy(names: string[]) { return this.call<number>('copy', { names, scope: this.scope }, false) }
  /** Shows a subreport, or the report itself for null. */
  async enter(scope: string | null) {
    const model = await this.call<Model>('model', { scope }, false)
    this.scope = scope
    return model
  }
  clipboard() { return this.call<Clip[]>('clipboard', {}, false) }
  backups() { return this.call<Backup[]>('backups', {}, false) }

  private binary(cmd: string, args: object): Promise<Uint8Array> {
    return this.enqueue(async () => {
      const bytes = await this.raw(cmd, args)
      if (!bytes) throw new Error(t().report.stalePreview)
      return bytes
    })
  }
  readBackup(file: string) { return this.binary('restore', { file }) }
  async preview(rows: number) {
    await this.sync()
    return this.call<Printed>('preview', { rows }, false)
  }
  async previewReal(request: RealRequest) {
    await this.sync()
    return this.call<Printed>('preview', request, false)
  }
  async previewInfo() {
    await this.sync()
    return this.call<PrintInfo>('previewInfo', {}, false)
  }
  /** The worker then deletes the printed data. */
  previewClose() { return this.call<boolean>('previewClose', {}, false) }
  page(index: number, width: number) { return this.binary('page', { index, width }) }
  pdf() { return this.binary('pdf', {}) }

  /** Replaces the whole report, as an edit the person can still undo by not saving. */
  replace(bytes: ArrayBuffer): Promise<Model> {
    return this.enqueue(async () => {
      clearTimeout(this.timer)
      this.dirty = false
      this.bytes = bytes
      this.scope = null
      const model = await this.load()
      await this.publish(bytes)
      return model
    })
  }
  close() { void request('rpt.call', { cmd: 'close', args: '{}' }).catch(() => {}) }

  private touch() {
    this.dirty = true
    this.onSync('saving')
    clearTimeout(this.timer)
    // Large reports take longer to write, so wait for a longer pause.
    this.timer = setTimeout(() => void this.sync().catch(() => {}), this.bytes.byteLength > 2e6 ? 900 : 150) as unknown as number
  }

  /** Hands the current report to Orca; Ctrl+S then writes it to disk. */
  sync(): Promise<void> {
    clearTimeout(this.timer)
    return this.enqueue(async () => {
      if (!this.dirty) return
      try {
        const saved = await this.raw('save')
        if (!saved) return await this.recover()
        this.bytes = saved.buffer as ArrayBuffer
        this.dirty = false
        await this.publish(this.bytes)
        this.onSync('ready')
      } catch (e) {
        // Crystal has already dropped the edit, so show the last good report again.
        this.dirty = true
        this.onSync((e as Error).message)
        await this.recover((e as Error).message)
        throw e
      }
    })
  }
}

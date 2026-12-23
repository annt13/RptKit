// Invented data for the source tests: the tables a report asks for, as a DataSet XML file, an XSD, or an Access database.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const ROWS = 3
const TYPES = {
  String: ['xs:string', 'text(255)', (i) => `ALPHA${i}`],
  TransientMemo: ['xs:string', 'longtext', (i) => `ALPHA${i}`],
  PersistentMemo: ['xs:string', 'longtext', (i) => `ALPHA${i}`],
  Number: ['xs:double', 'double', (i) => 1000 + i],
  Currency: ['xs:decimal', 'currency', (i) => 1000 + i],
  Int8s: ['xs:short', 'smallint', (i) => i], Int8u: ['xs:short', 'smallint', (i) => i],
  Int16s: ['xs:short', 'smallint', (i) => 1000 + i], Int16u: ['xs:int', 'integer', (i) => 1000 + i],
  Int32s: ['xs:int', 'integer', (i) => 1000 + i], Int32u: ['xs:int', 'integer', (i) => 1000 + i],
  Boolean: ['xs:boolean', 'bit', (i) => i % 2 === 1],
  Date: ['xs:dateTime', 'datetime', (i) => `2024-03-0${i}T00:00:00`],
  DateTime: ['xs:dateTime', 'datetime', (i) => `2024-03-0${i}T0${i}:30:00`],
  Time: ['xs:duration', 'datetime', (i) => `PT${i}H`]
}
const binary = ['xs:base64Binary', 'longbinary', () => null]
const typeOf = (t) => TYPES[t] ?? binary

/** The tables of one report or subreport, from the editor's model. */
export function tablesOf(model) {
  return model.data.tables.map((t) => ({
    name: t.name,
    columns: model.fields.filter((f) => f.ds.startsWith(`{${t.alias}.`)).map((f) => ({ name: f.ds.slice(t.alias.length + 2, -1), type: f.type }))
  }))
}
/** Subreports often use tables of the same name with other columns: one table holds them all. */
export function merge(lists) {
  const all = new Map()
  for (const t of lists.flat()) {
    const have = all.get(t.name.toLowerCase()) ?? { name: t.name, columns: [] }
    all.set(t.name.toLowerCase(), have)
    for (const c of t.columns) if (!have.columns.some((x) => x.name.toLowerCase() === c.name.toLowerCase())) have.columns.push(c)
  }
  return [...all.values()]
}

const xmlName = (s) => s.replace(/[^\p{L}\p{N}_.\-]|^[\p{N}.\-]/gu, (c) => `_x${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}_`)
const text = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
function schema(tables) {
  return `<xs:schema id="NewDataSet" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:msdata="urn:schemas-microsoft-com:xml-msdata"><xs:element name="NewDataSet" msdata:IsDataSet="true"><xs:complexType><xs:choice maxOccurs="unbounded">${tables.map((t) =>
    `<xs:element name="${xmlName(t.name)}"><xs:complexType><xs:sequence>${t.columns.map((c) => `<xs:element name="${xmlName(c.name)}" type="${typeOf(c.type)[0]}" minOccurs="0"/>`).join('')}</xs:sequence></xs:complexType></xs:element>`).join('')}</xs:choice></xs:complexType></xs:element></xs:schema>`
}
export function writeXsd(path, tables) {
  writeFileSync(path, `<?xml version="1.0"?>${schema(tables)}`)
}
/** What DataSet.WriteXml writes, with or without the schema inside. */
export function writeXml(path, tables, { withSchema = true, rows = ROWS } = {}) {
  let body = ''
  for (const t of tables) {
    for (let i = 1; i <= rows; i++) {
      body += `<${xmlName(t.name)}>${t.columns.map((c) => {
        const v = typeOf(c.type)[2](i)
        return v === null ? '' : `<${xmlName(c.name)}>${text(v)}</${xmlName(c.name)}>`
      }).join('')}</${xmlName(t.name)}>`
    }
  }
  writeFileSync(path, `<?xml version="1.0"?><NewDataSet>${withSchema ? schema(tables) : ''}${body}</NewDataSet>`)
}

/** A long-lived PowerShell that makes the databases. */
export function accessMaker() {
  const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'access.ps1')], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  return {
    async make(path, tables, password = '') {
      const value = (c, i) => {
        const v = typeOf(c.type)[2](i)
        if (c.type === 'Time') return `1899-12-30 0${i}:00:00`
        return typeof v === 'string' ? v.replace('T', ' ') : v
      }
      const spec = { path, password, tables: tables.map((t) => ({ name: t.name, columns: t.columns.map((c) => ({ name: c.name, sql: typeOf(c.type)[1] })), rows: Array.from({ length: ROWS }, (_, i) => t.columns.map((c) => value(c, i + 1))) })) }
      child.stdin.write(`${JSON.stringify(spec)}\n`)
      const answer = (await lines.next()).value
      if (answer !== 'ok') throw new Error(answer)
    },
    stop() { child.stdin.end() }
  }
}
export const ACCESS = 'Driver={Microsoft Access Driver (*.mdb, *.accdb)};Dbq='

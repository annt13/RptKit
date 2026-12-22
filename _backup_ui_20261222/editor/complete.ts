// Suggestions while typing a Crystal formula: fields after "{", functions after two letters.
const FUNCTIONS = `Abs(x) Average(field) Asc(s) AscW(s) BooleanVar CBool(x) CCur(x) CDate(x) CDateTime(x) CDbl(x) CStr(x) Ceiling(x)
Choose(i, a, b) Chr(n) ChrW(n) Count(field) CurrencyVar CurrentDate CurrentDateTime CurrentFieldValue CurrentTime DataDate
Date(y, m, d) DateAdd("d", n, date) DateDiff("d", from, to) DatePart("m", date) DateSerial(y, m, d) DateTime(date, time) DateTimeVar
DateValue(x) DateVar Day(date) DayOfWeek(date) DefaultAttribute DistinctCount(field) EvaluateAfter({@f}) Filter(list, s) Floor(x)
GroupNumber Hour(t) IIF(cond, a, b) InRepeatedGroupHeader InStr(s, find) InStrRev(s, find) Int(x) IsDate(s) IsDateTime(s) IsNull(field)
IsNumeric(s) Join(list, sep) LastDayOfLastMonth Left(s, n) Len(s) Local LowerCase(s) Maximum(field) Mid(s, start, n) Minimum(field)
Minute(t) Month(date) MonthName(m) Next(field) NextIsNull(field) NumberVar NumericText(s) OnFirstRecord OnLastRecord PageNofM
PageNumber Previous(field) PreviousIsNull(field) PrintDate PrintTime ProperCase(s) RecordNumber Remainder(a, b) Replace(s, find, by)
ReplicateString(s, n) ReportTitle Right(s, n) Round(x, n) Second(t) Sgn(x) Shared Space(n) Split(s, sep) Sqr(x) StrCmp(a, b) StrReverse(s)
StringVar Sum(field) Switch(cond, a, cond2, b) Time(h, m, s) ToNumber(s) ToText(x) ToWords(x) TotalPageCount Trim(s) TrimLeft(s)
TrimRight(s) Truncate(x) UpperCase(s) Val(s) WeekdayName(d) WhilePrintingRecords WhileReadingRecords Year(date)
crBlack crBlue crGray crGreen crMaroon crNavy crNoColor crRed crSilver crTeal crWhite crYellow Color(r, g, b)`
  .split(/\s+(?![^()]*\))/).filter(Boolean)

type Item = { text: string; hint: string }

/** Wraps a textarea with a suggestion list. `names` gives the fields of the report as {table.field}. */
export function complete(area: HTMLTextAreaElement, names: () => string[]): HTMLElement {
  const box = document.createElement('div')
  box.className = 'ac'
  const list = document.createElement('div')
  list.className = 'pop'
  list.setAttribute('role', 'listbox')
  box.append(area)
  let items: Item[] = []
  let at = 0
  let start = 0

  const close = () => { items = []; list.remove() }
  const render = () => {
    list.replaceChildren(...items.map((item, i) => {
      const el = document.createElement('div')
      el.className = `item${i === at ? ' on' : ''}`
      el.textContent = item.hint
      el.setAttribute('role', 'option')
      el.onpointerdown = (e) => { e.preventDefault(); at = i; accept() }
      return el
    }))
    if (!list.isConnected) box.append(list)
    list.children[at]?.scrollIntoView({ block: 'nearest' })
  }
  const suggest = () => {
    const before = area.value.slice(0, area.selectionStart)
    const brace = /\{[^{}\s]*$/.exec(before)
    const word = /[A-Za-z_]\w*$/.exec(before)
    if (brace) {
      const q = brace[0].slice(1).toLowerCase()
      start = brace.index
      items = names().filter((n) => n.toLowerCase().includes(q)).slice(0, 30).map((n) => ({ text: n, hint: n }))
    } else if (word && word[0].length >= 2 && !/\{[^}]*$/.test(before)) {
      const q = word[0].toLowerCase()
      start = word.index
      items = FUNCTIONS.filter((f) => f.toLowerCase().startsWith(q) && f.split('(')[0]!.toLowerCase() !== q).slice(0, 30)
        .map((f) => ({ text: f.includes('(') ? `${f.split('(')[0]}(` : f, hint: f }))
    } else items = []
    at = 0
    if (items.length) render(); else close()
  }
  const accept = () => {
    const item = items[at]
    if (!item) return
    const end = area.selectionStart
    area.setRangeText(item.text, start, end, 'end')
    close()
    area.focus()
    area.dispatchEvent(new Event('input'))
  }
  area.addEventListener('input', (e) => { if (e.isTrusted) suggest() })
  area.addEventListener('keydown', (e) => {
    if (!items.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') at = (at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
    else if ((e.key === 'Enter' && !e.ctrlKey) || e.key === 'Tab') accept()
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
    e.stopPropagation()
    if (items.length) render()
  }, true)
  area.addEventListener('blur', close)
  return box
}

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

export type Suggestion = { text: string; hint: string }

/** What to offer for the text before the caret: fields after "{", functions after two letters. */
export function complete(before: string, names: () => string[]): { items: Suggestion[]; start: number } {
  const brace = /\{[^{}\s]*$/.exec(before)
  const word = /[A-Za-z_]\w*$/.exec(before)
  if (brace) {
    const q = brace[0].slice(1).toLowerCase()
    return { start: brace.index, items: names().filter((n) => n.toLowerCase().includes(q)).slice(0, 30).map((n) => ({ text: n, hint: n })) }
  }
  if (word && word[0].length >= 2 && !/\{[^}]*$/.test(before)) {
    const q = word[0].toLowerCase()
    return {
      start: word.index,
      items: FUNCTIONS.filter((f) => f.toLowerCase().startsWith(q) && f.split('(')[0]!.toLowerCase() !== q).slice(0, 30)
        .map((f) => ({ text: f.includes('(') ? `${f.split('(')[0]}(` : f, hint: f }))
    }
  }
  return { start: 0, items: [] }
}

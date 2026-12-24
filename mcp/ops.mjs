// The edit operations an AI client may send, one entry each. To add an op of the host, add it here:
// the tool's schema, the input check and the list in the description all come from this table.
const str = (description) => ({ type: 'string', ...(description && { description }) })
const int = (description) => ({ type: 'integer', ...(description && { description }) })
const bool = (description) => ({ type: 'boolean', ...(description && { description }) })
const object = (properties, required = [], description) => ({ type: 'object', properties, required, additionalProperties: false, ...(description && { description }) })
const oneOf = (values, description) => ({ type: 'integer', enum: values, description })

const format = object({
  sys: bool('let Windows format it'), dup: bool('hide when repeated'), dp: int('decimal places'), thou: bool('thousands separator'),
  ts: str('thousands symbol'), dsym: str('decimal symbol'), neg: int('negatives: 0 none, 1 -1, 2 1-, 3 (1)'), cur: int('currency symbol: 0 none, 1 fixed, 2 floating'),
  cs: str('currency symbol'), cpos: int(), zero: bool('hide when zero'), dsys: int('date: 0 Windows long, 2 custom'), order: int('0 y-m-d, 1 d-m-y, 2 m-d-y'),
  day: int(), month: int(), year: int(), s1: str(), s2: str(), dto: int('datetime: 0 both, 2 date only, 3 time only')
}, [], 'Number or date format (fields only). Set sys:false for custom settings.')

const props = object({
  x: int(), y: int(), w: int(), h: int(), x2: int('lines and boxes'), y2: int('lines and boxes'), thick: int('line width'), style: int('line: 1 solid, 2 double, 3 dashed, 4 dotted'),
  sup: bool('hidden'), grow: bool('can grow'), bg: str('#rrggbb, "" for none'), bc: str('border colour'),
  border: { type: 'array', items: { type: 'integer' }, description: 'left, top, right, bottom: 0 none, 1 solid, 2 double, 3 dashed, 4 dotted' },
  csup: str('Crystal formula: hide when true, "" removes'), ccolor: str('Crystal formula giving the font colour (fields only)'), fmt: format,
  text: str('text objects: one line per paragraph, embedded fields as {table.field}'), al: int('1 left, 2 centre, 3 right, 4 justified'),
  rot: oneOf([0, 1, 2], 'rotate text or field: 0 none, 1 = 90 degrees, 2 = 270 degrees'), color: str('#rrggbb'), font: str(), size: { type: 'number' }, b: bool(), i: bool(), u: bool()
})

const name = str('object, section, formula or parameter name, as listed by get_report')
const condition = object({
  t: oneOf([0, 1, 2, 3], '0 every record (eval) / never (reset), 1 when a field changes, 2 when a group changes, 3 when a formula is true'),
  ds: str('t=1: the field'), group: int('t=2: group index, 0 is the outermost'), formula: str('t=3: Crystal formula giving true or false')
}, ['t'])
const running = {
  name: str('running total name (letters, digits, _); no # or braces'), ds: str('field or formula to count'),
  how: oneOf([0, 1, 4, 5, 6, 9], '0 sum, 1 average, 4 max, 5 min, 6 count, 9 distinct count'), eval: condition, reset: condition
}
const sec = str('section name')
const ds = str('field in formula form, e.g. {Table.Field}, {@Formula}, {?Parameter}')

/** op -> [what it does, its properties, required ones] */
export const OPS = {
  set: ['Change properties of one object.', { name, props }, ['name', 'props']],
  delete: ['Delete one object. Deleting a subreport object also removes the subreport inside it.', { name }, ['name']],
  move: ['Move an object to another section.', { name, sec, x: int(), y: int() }, ['name', 'sec', 'x', 'y']],
  add: ['Add a text (text,w,h), a field (ds,w,h), a line or box (shape,x2,y2) or a copy of an object (copy).',
    { sec, x: int(), y: int(), w: int(), h: int(), text: str(), ds, shape: { type: 'string', enum: ['line', 'box'] }, x2: int(), y2: int(), copy: str('name of the object to copy') }, ['sec', 'x', 'y']],
  picture: ['Insert a picture from base64 data.', { sec, x: int(), y: int(), w: int(), h: int(), ext: { type: 'string', enum: ['png', 'jpg', 'jpeg', 'bmp', 'tif', 'tiff'] }, data: str('base64') }, ['sec', 'x', 'y', 'ext', 'data']],
  section: ['Change a section: either h (height) alone, or print options.', { name, h: int(), sup: bool('hidden'), npb: bool('new page before'), npa: bool('new page after'), keep: bool('keep together'), blank: bool('hide when blank'), under: bool('underlay'), bottom: bool('print at page bottom'), csup: str('formula: hide when true') }, ['name']],
  addSection: ['Add a section below another in the same area.', { after: sec, h: int() }, ['after']],
  deleteSection: ['Delete an empty section.', { name }, ['name']],
  formula: ['Replace the text of a formula (Crystal syntax; refused if it does not compile).', { name, text: str() }, ['name', 'text']],
  formulaAdd: ['Create a formula. The name has letters, digits and _ only.', { name, text: str() }, ['name', 'text']],
  formulaDelete: ['Delete an unused formula.', { name }, ['name']],
  filter: ['Set the record selection formula, or the group selection formula with group:true. "" removes it.', { text: str(), group: bool() }, ['text']],
  sorts: ['Replace the record sort list.', { list: { type: 'array', items: object({ ds, dir: oneOf([0, 1], '0 ascending, 1 descending') }, ['ds', 'dir']) } }, ['list']],
  groupAdd: ['Add a group.', { ds, at: int('position, default last'), dir: oneOf([0, 1, 2]), date: int('date fields: 0 day, 1 week, 4 month, 5 quarter, 7 year') }, ['ds']],
  groupEdit: ['Change the field, date period or direction of a group.', { index: int('0 is the outermost group'), ds, date: int(), dir: oneOf([0, 1, 2]) }, ['index']],
  groupMove: ['Change the nesting order of groups.', { index: int(), to: int() }, ['index', 'to']],
  groupDelete: ['Remove a group.', { index: int() }, ['index']],
  summary: ['Put a total on the report.', { ds, how: oneOf([0, 1, 4, 5, 6, 9], '0 sum, 1 average, 4 max, 5 min, 6 count, 9 distinct count'), group: int('group index, or -1 for the report footer') }, ['ds', 'how']],
  paramAdd: ['Create a parameter.', { name, vt: oneOf([6, 7, 8, 9, 10, 11, 15], '6 number, 7 currency, 8 boolean, 9 date, 10 time, 11 string, 15 datetime'), prompt: str(), multi: bool(), custom: bool(), optional: bool(), range: oneOf([0, 1, 2], '0 range, 1 discrete, 2 both'), values: { type: 'array', items: object({ v: str(), d: str() }, ['v']) } }, ['name']],
  paramEdit: ['Change a parameter; leave out `values` to keep the existing default values.', { name, vt: oneOf([6, 7, 8, 9, 10, 11, 15]), prompt: str(), multi: bool(), custom: bool(), optional: bool(), range: oneOf([0, 1, 2]), values: { type: 'array', items: object({ v: str(), d: str() }, ['v']) } }, ['name']],
  paramDelete: ['Delete an unused parameter.', { name }, ['name']],
  runningAdd: ['Create a running total (default: sum of every record, never reset). Place it with add ds "{#name}" (a text object, no number format), or, to format it, formulaAdd text "{#name}" then add ds "{@thatFormula}".', running, ['name', 'ds']],
  runningEdit: ['Change a running total; what is left out stays.', running, ['name']],
  runningDelete: ['Delete an unused running total.', { name: running.name }, ['name']],
  page: ['Page setup of the main report. Objects are not moved or resized.', { paper: { type: 'string', enum: ['A4', 'A5', 'A3', 'Letter', 'custom'] }, w: int('custom paper width, twips'), h: int('custom paper height, twips'), orient: oneOf([1, 2], '1 portrait, 2 landscape'), margins: { type: 'array', items: { type: 'integer' }, description: 'left, top, right, bottom in twips' } }, []],
  schema: ['Point every table at another XSD or XML file (dataset reports only).', { path: str('path of the .xsd/.xml inside an allowed folder') }, ['path']]
}

export const opSchema = {
  anyOf: Object.entries(OPS).map(([op, [description, properties, required]]) =>
    ({ type: 'object', description, properties: { op: { type: 'string', const: op }, ...properties }, required: ['op', ...required], additionalProperties: false }))
}

const SECRET_KEY = /pass|pwd|secret|credential|token|connectionstring|api_?key/i
const SECRET_TEXT = /\b(password|pwd)\s*=/i
/** No op may carry a database password: it would pass through the AI service. */
export function findSecret(value, key = '') {
  if (SECRET_KEY.test(key)) return true
  if (typeof value === 'string') return key !== 'data' && SECRET_TEXT.test(value)
  return !!value && typeof value === 'object' && Object.entries(value).some(([k, v]) => findSecret(v, k))
}

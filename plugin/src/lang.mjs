// The language of what a person or an AI client is told. One setting per process: the editor sends it
// with every request, the MCP server takes --lang, and both start from RPTKIT_LANG.
let lang = process.env.RPTKIT_LANG === 'vi' ? 'vi' : 'en'

export const getLang = () => lang
export function setLang(next) {
  if (next === 'vi' || next === 'en') lang = next
}
/** Called where the text is used, never while a module loads: the language may change in between. */
export const t = (vi, en) => (lang === 'vi' ? vi : en)

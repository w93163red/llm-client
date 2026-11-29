import { extname } from 'node:path'

const literal = /\u00b7/
const entity = /&(?:middot|centerdot;|#0*183(?![0-9])|#x0*b7(?![0-9a-f]))/i
const cssEscape = /(?:^|[^\\])(?:\\\\)*\\(?:0{4}b7|0{0,3}b7(?![0-9a-f]))/i
const cssSources = new Set(['.css', '.html', '.svg'])

export function middleDotLines(text: string, path: string): number[] {
  const css = cssSources.has(extname(path).toLowerCase())
  return text.split('\n').flatMap((line, index) =>
    literal.test(line) || entity.test(line) || (css && cssEscape.test(line)) ? [index + 1] : [],
  )
}

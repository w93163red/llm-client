export interface IgnoreRule {
  readonly negate: boolean
  readonly dirOnly: boolean
  readonly match: RegExp
}

const REGEX_SPECIAL = /[.+^${}()|\\/]/g

function classAt(glob: string, start: number): { readonly source: string; readonly end: number } | null {
  let end = start + 1
  if (glob[end] === '!' || glob[end] === '^') end += 1
  if (glob[end] === ']') end += 1
  while (end < glob.length && glob[end] !== ']') end += 1
  if (end >= glob.length) return null
  const body = glob.slice(start + 1, end)
  const negated = body.startsWith('!') || body.startsWith('^')
  return { source: `[${negated ? '^' : ''}${(negated ? body.slice(1) : body).replace(/\\/g, '\\\\')}]`, end }
}

function globSource(glob: string): string {
  let out = ''
  for (let at = 0; at < glob.length; at++) {
    const char = glob.charAt(at)
    if (char === '*') {
      const edge = at === 0 || glob[at - 1] === '/'
      if (glob[at + 1] !== '*') {
        out += '[^/]*'
      } else if (edge && glob[at + 2] === '/') {
        out += '(?:.*/)?'
        at += 2
      } else if (edge && at + 2 === glob.length) {
        out += '.*'
        at += 1
      } else {
        out += '[^/]*'
        at += 1
      }
    } else if (char === '?') {
      out += '[^/]'
    } else if (char === '[') {
      const found = classAt(glob, at)
      if (found === null) {
        out += '\\['
      } else {
        out += found.source
        at = found.end
      }
    } else if (char === '\\' && at + 1 < glob.length) {
      at += 1
      out += glob.charAt(at).replace(REGEX_SPECIAL, '\\$&')
    } else {
      out += char.replace(REGEX_SPECIAL, '\\$&')
    }
  }
  return out
}

function ruleOf(line: string): IgnoreRule | null {
  let text = line.replace(/\r$/, '').replace(/(?<!\\)\s+$/, '')
  if (text === '' || text.startsWith('#')) return null
  const negate = text.startsWith('!')
  if (negate) text = text.slice(1)
  const dirOnly = text.endsWith('/')
  if (dirOnly) text = text.slice(0, -1)
  if (text === '') return null
  const anchored = text.includes('/')
  const body = globSource(text.startsWith('/') ? text.slice(1) : text)
  return { negate, dirOnly, match: new RegExp(anchored ? `^${body}$` : `(?:^|/)${body}$`) }
}

export function parseGitignore(text: string): IgnoreRule[] {
  return text.split('\n').flatMap((line) => ruleOf(line) ?? [])
}

export interface IgnoreLayer {
  readonly rules: readonly IgnoreRule[]
  readonly base: string
}

export function isIgnored(layers: readonly IgnoreLayer[], path: string, isDirectory: boolean): boolean {
  let ignored = false
  for (const layer of layers) {
    const local = layer.base === '' ? path : path.slice(layer.base.length + 1)
    for (const rule of layer.rules) {
      if (rule.dirOnly && !isDirectory) continue
      if (rule.match.test(local)) ignored = !rule.negate
    }
  }
  return ignored
}

export interface MathPiece {
  readonly start: number
  readonly end: number
  readonly raw: string
  readonly tex: string
  readonly display: boolean
  readonly pending: boolean
  readonly fence: readonly string[] | null
}

const INLINE_LIMIT = 2000
const DISPLAY_LIMIT = 20_000
export const MAY_HAVE_MATH = /\$|\\[([]|\\begin\{|^(?:`{3,}|~{3,})[ \t]*(?:math|latex|tex)\b/im
const BLANK_LINE = /\n[ \t]*\n/
const OPEN_FENCE = /^( {0,3})((?:>[ \t]?)*)( {0,3})(`{3,}|~{3,})(.*)$/
const SPACE = /\s/
const DIGIT = /[0-9]/

const BLOCK_ENVS = ['equation', 'align', 'alignat', 'gather', 'multline', 'flalign', 'eqnarray', 'split', 'aligned', 'gathered', 'alignedat']
const INLINE_ENVS = ['cases', 'dcases', 'rcases', 'matrix', 'pmatrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix', 'smallmatrix', 'array']
const ENV_BEGIN = new RegExp(`^\\\\begin\\{(${[...BLOCK_ENVS.map((name) => `${name}\\*?`), ...INLINE_ENVS].join('|')})\\}`)
const LINE_START = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?$/

type Range = readonly [start: number, end: number]

interface Fence {
  readonly start: number
  readonly rangeEnd: number
  readonly end: number
  readonly bodyStart: number
  readonly bodyEnd: number
  readonly info: string
  readonly closed: boolean
  readonly flush: boolean
  readonly terminated: boolean
}

function scanFences(source: string): Fence[] {
  const fences: Fence[] = []
  let at = 0
  let open: { readonly start: number; readonly mark: string; readonly info: string; readonly flush: boolean } | null = null
  for (const line of source.split('\n')) {
    const next = at + line.length + 1
    if (open === null) {
      const fence = OPEN_FENCE.exec(line)
      const mark = fence?.[4]
      if (mark !== undefined && !(mark.startsWith('`') && (fence?.[5] ?? '').includes('`'))) {
        open = { start: at, mark, info: (fence?.[5] ?? '').trim(), flush: fence?.[1] === '' && fence[2] === '' && fence[3] === '' }
      }
    } else {
      const close = new RegExp(`^ {0,3}(?:>[ \\t]?)*[ ]{0,3}${open.mark[0] === '`' ? '`' : '~'}{${String(open.mark.length)},}[ \\t]*$`).exec(line)
      if (close !== null) {
        const bodyStart = source.indexOf('\n', open.start) + 1
        fences.push({ ...open, rangeEnd: Math.min(next, source.length), end: at + line.length, bodyStart, bodyEnd: Math.max(bodyStart, at - 1), closed: true, terminated: at + line.length < source.length })
        open = null
      }
    }
    at = next
  }
  if (open !== null) {
    const bodyStart = Math.min(source.length, source.indexOf('\n', open.start) + 1 || source.length)
    fences.push({ ...open, rangeEnd: source.length, end: source.length, bodyStart, bodyEnd: source.length, closed: false, terminated: false })
  }
  return fences
}

export function fencedRanges(source: string): Range[] {
  return scanFences(source).map((fence) => [fence.start, fence.rangeEnd])
}

function inlineRanges(source: string, fenced: readonly Range[], streaming: boolean): Range[] {
  const ranges: Range[] = []
  const insideFence = (index: number): Range | undefined => fenced.find(([start, end]) => index >= start && index < end)
  let i = 0
  while (i < source.length) {
    const fence = insideFence(i)
    if (fence !== undefined) {
      i = fence[1]
      continue
    }
    const char = source[i]
    if (char === '\\') {
      i += 2
      continue
    }
    if (char !== '`') {
      i++
      continue
    }
    let run = 1
    while (source[i + run] === '`') run++
    const blank = BLANK_LINE.exec(source.slice(i + run))
    const limit = blank === null ? source.length : i + run + blank.index
    let close = -1
    for (let j = i + run; j < limit; j++) {
      if (source[j] !== '`') continue
      let length = 1
      while (source[j + length] === '`') length++
      if (length === run) {
        close = j + length
        break
      }
      j += length - 1
    }
    if (close === -1) {
      if (streaming && blank === null) ranges.push([i, source.length])
      i += run
    } else {
      ranges.push([i, close])
      i = close
    }
  }
  return ranges
}

export function codeRanges(source: string, streaming = false): Range[] {
  const fenced = fencedRanges(source)
  return [...fenced, ...inlineRanges(source, fenced, streaming)].sort((a, b) => a[0] - b[0])
}

function overlaps(code: readonly Range[], start: number, end: number): boolean {
  return code.some(([from, to]) => from < end && start < to)
}

function stripQuoteMarks(tex: string): string {
  const lines = tex.split('\n')
  const rest = lines.slice(1)
  return rest.length > 0 && rest.every((line) => /^\s*>/.test(line)) ? [lines[0] ?? '', ...rest.map((line) => line.replace(/^\s*>+ ?/, ''))].join('\n') : tex
}

function closeBackslash(source: string, from: number, closer: string): number {
  const limit = Math.min(source.length, from + DISPLAY_LIMIT)
  for (let j = from; j < limit - 1; j++) {
    const char = source[j]
    if (char === '\n' && /^\n[ \t]*\n/.test(source.slice(j, j + 200))) return -1
    if (char !== '\\') continue
    if (source[j + 1] === closer) return j
    j++
  }
  return -1
}

function closeDouble(source: string, from: number): number {
  const limit = Math.min(source.length, from + DISPLAY_LIMIT)
  for (let j = from; j < limit - 1; j++) {
    const char = source[j]
    if (char === '\n' && /^\n[ \t]*\n/.test(source.slice(j, j + 200))) return -1
    if (char === '\\') j++
    else if (char === '$' && source[j + 1] === '$') return j
  }
  return -1
}

function closeSingle(source: string, from: number, streaming: boolean): number {
  const limit = Math.min(source.length, from + INLINE_LIMIT)
  for (let j = from; j < limit; j++) {
    const char = source[j]
    if (char === '\n' && /^\n[ \t]*\n/.test(source.slice(j, j + 200))) return -1
    if (char === '\\') {
      j++
      continue
    }
    if (char !== '$') continue
    if (streaming && j + 1 === source.length) return -1
    const before = source[j - 1] ?? ' '
    const after = source[j + 1] ?? ' '
    return !SPACE.test(before) && !DIGIT.test(after) ? j : -1
  }
  return -1
}

function closeEnv(source: string, from: number, name: string): number {
  const region = source.slice(from, from + DISPLAY_LIMIT)
  const blank = BLANK_LINE.exec(region)
  const limit = blank === null ? region.length : blank.index
  const mark = new RegExp(`\\\\(begin|end)\\{${name.replace('*', '\\*')}\\}`, 'g')
  let depth = 1
  for (let found = mark.exec(region); found !== null && found.index < limit; found = mark.exec(region)) {
    depth += found[1] === 'begin' ? 1 : -1
    if (depth === 0) return from + found.index
  }
  return -1
}

function canStillClose(source: string, from: number): boolean {
  return source.length - from <= DISPLAY_LIMIT && !BLANK_LINE.test(source.slice(from))
}

function findBareMath(source: string, streaming: boolean): MathPiece[] {
  const code = codeRanges(source, streaming)
  const pieces: MathPiece[] = []
  const take = (start: number, end: number, innerStart: number, innerEnd: number, display: boolean): boolean => {
    const inner = source.slice(innerStart, innerEnd)
    if (inner.trim() === '' || overlaps(code, start, end)) return false
    pieces.push({ start, end, raw: source.slice(start, end), tex: stripQuoteMarks(inner).trim(), display, pending: false, fence: null })
    return true
  }
  const hold = (start: number, bodyStart: number, display: boolean): boolean => {
    if (!streaming || !canStillClose(source, bodyStart) || overlaps(code, start, source.length)) return false
    pieces.push({ start, end: source.length, raw: source.slice(start), tex: stripQuoteMarks(source.slice(bodyStart)).trim(), display, pending: true, fence: null })
    return true
  }
  let i = 0
  while (i < source.length) {
    const skip = code.find(([from, to]) => from <= i && i < to)
    if (skip !== undefined) {
      i = skip[1]
      continue
    }
    const char = source[i]
    const next = source[i + 1]
    if (char === '\\') {
      if (next === '(' || next === '[') {
        const close = closeBackslash(source, i + 2, next === '(' ? ')' : ']')
        if (close !== -1 && take(i, close + 2, i + 2, close, next === '[')) {
          i = close + 2
          continue
        }
        if (close === -1 && hold(i, i + 2, next === '[')) break
      } else if (next === 'b') {
        const env = ENV_BEGIN.exec(source.slice(i, i + 30))
        const name = env?.[1]
        if (env !== null && name !== undefined) {
          const close = closeEnv(source, i + env[0].length, name)
          const display = !INLINE_ENVS.includes(name) || LINE_START.test(source.slice(source.lastIndexOf('\n', i - 1) + 1, i))
          if (close !== -1) {
            const end = close + `\\end{${name}}`.length
            if (take(i, end, i, end, display)) {
              i = end
              continue
            }
          } else if (hold(i, i, display)) break
        }
      }
      i += 2
      continue
    }
    if (char === '$') {
      if (next === '$') {
        const close = closeDouble(source, i + 2)
        if (close !== -1 && take(i, close + 2, i + 2, close, true)) {
          i = close + 2
          continue
        }
        if (close === -1 && hold(i, i + 2, true)) break
        i += 2
        continue
      }
      if (next !== undefined && !SPACE.test(next)) {
        const close = closeSingle(source, i + 1, streaming)
        if (close !== -1 && take(i, close + 1, i + 1, close, false)) {
          i = close + 1
          continue
        }
      }
    }
    i++
  }
  return pieces
}

const FENCE_LANGUAGES = new Set(['math', 'latex', 'tex'])

function displayFormulas(body: string): string[] | null {
  const pieces = findBareMath(body, false)
  let at = 0
  for (const piece of pieces) {
    if (!piece.display || body.slice(at, piece.start).trim() !== '') return null
    at = piece.end
  }
  return pieces.length > 0 && body.slice(at).trim() === '' ? pieces.map((piece) => piece.tex) : null
}

function findFenceMath(source: string, streaming: boolean): MathPiece[] {
  const pieces: MathPiece[] = []
  for (const fence of scanFences(source)) {
    const language = fence.info.split(/\s+/)[0]?.toLowerCase() ?? ''
    if (!fence.closed || !fence.flush || !FENCE_LANGUAGES.has(language) || (streaming && !fence.terminated)) continue
    const body = source.slice(fence.bodyStart, fence.bodyEnd).trim()
    if (body === '' || body.length > DISPLAY_LIMIT) continue
    const formulas = language === 'math' ? [body] : displayFormulas(body)
    if (formulas === null) continue
    pieces.push({ start: fence.start, end: fence.end, raw: source.slice(fence.start, fence.end), tex: body, display: true, pending: false, fence: formulas })
  }
  return pieces
}

export function findMath(source: string, streaming = false, fences = true): MathPiece[] {
  if (!MAY_HAVE_MATH.test(source)) return []
  const bare = findBareMath(source, streaming)
  return fences ? [...bare, ...findFenceMath(source, streaming)].sort((a, b) => a.start - b.start) : bare
}

export type TextPart = { readonly kind: 'text'; readonly value: string } | { readonly kind: 'math'; readonly piece: MathPiece }

export function splitMath(text: string, streaming = false, accept: (piece: MathPiece) => boolean = () => true): TextPart[] {
  const parts: TextPart[] = []
  let at = 0
  for (const piece of findMath(text, streaming).filter(accept)) {
    if (piece.start > at) parts.push({ kind: 'text', value: text.slice(at, piece.start) })
    parts.push({ kind: 'math', piece })
    at = piece.end
  }
  if (at < text.length) parts.push({ kind: 'text', value: text.slice(at) })
  return parts
}

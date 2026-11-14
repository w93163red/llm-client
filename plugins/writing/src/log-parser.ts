import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { LatexIssue } from '@mishu/protocol'

const WRAP_COLUMN = 79
const ERROR_WINDOW = 40
const DETAIL_LINES = 12
const BOX_DETAIL_LINES = 3

const BANG = /^! (.*)$/
const FILE_LINE_ERROR = /^((?:\.{0,2}\/)?[^\s:][^:]*\.[A-Za-z0-9]{1,5}):(\d+): (.+)$/
const SOURCE_CONTEXT = /^l\.(\d+) ?(.*)$/
const WARNING = /^(LaTeX(?: Font)?|LaTeX3|(?:Package|Class|Module) \S+) Warning: (.*)$/
const ENGINE_WARNING = /^(?:pdfTeX|LuaTeX|XeTeX|pdfTeX) warning(?: \([^)]*\))?: (.*)$/
const BOX = /^(?:Overfull|Underfull) \\[hv]box \(.*\)/
const MISSING_CHARACTER = /^Missing character: .*$/
const CONTINUATION = /^\([^()]+\)\s{2,}(.*)$/
const ON_INPUT_LINE = /\s*on input line (\d+)/
const AT_LINES = /lines? (\d+)|detected at line (\d+)/
const SUMMARY_ONLY = new Set(['LaTeX Warning: There were undefined references.', 'LaTeX Warning: There were multiply-defined labels.'])
const CONSEQUENCES = /^(Emergency stop\.|==> Fatal error occurred.*|No pages of output\.)$/
const LOADED_FILE = /^(?:\.{1,2}\/|\/)[^\s()\\"]*|^[^\s()\\"]*\/[^\s()\\"]*|^[^\s()\\"/]+\.(?:tex|sty|cls|clo|def|cfg|fd|aux|bbl|ltx|ldf|cnf|lbx|cbx|bbx|dbx|bst|toc|lof|lot|out|code|sed)(?![\w.])/

export interface LogOptions {
  readonly rootDir: string
  readonly projectDir: string
}

export function unwrap(text: string): string[] {
  const physical = text.replace(/\r\n?/g, '\n').split('\n')
  const lines: string[] = []
  for (const [index, line] of physical.entries()) {
    const previous = physical[index - 1]
    const joins = previous !== undefined && previous.length === WRAP_COLUMN && !previous.endsWith('...') && !line.startsWith('!') && lines.length > 0
    const last = lines.length - 1
    if (joins) lines[last] = `${lines[last] ?? ''}${line}`
    else lines.push(line)
  }
  return lines
}

function insideProject(rawPath: string, options: LogOptions): string | null {
  const absolute = isAbsolute(rawPath) ? rawPath : resolve(options.rootDir, rawPath)
  const inside = relative(options.projectDir, absolute)
  if (inside === '' || inside.startsWith(`..${sep}`) || inside === '..' || isAbsolute(inside)) return null
  return inside.split(sep).join('/')
}

class FileStack {
  readonly #files: string[] = []
  #anonymous = 0

  current(): string | undefined {
    return this.#files[this.#files.length - 1]
  }

  scan(line: string): void {
    for (let at = 0; at < line.length; at++) {
      const char = line[at]
      if (char === '(') {
        const named = LOADED_FILE.exec(line.slice(at + 1))
        if (named === null) this.#anonymous++
        else {
          this.#files.push(named[0])
          at += named[0].length
        }
      } else if (char === ')') {
        if (this.#anonymous > 0) this.#anonymous--
        else if (this.#files.length > 0) this.#files.pop()
      }
    }
  }
}

function stripLatexErrorPrefix(message: string): string {
  return message.replace(/^LaTeX Error: /, '')
}

function lineOfWarning(message: string): number | null {
  const onInput = ON_INPUT_LINE.exec(message)
  if (onInput?.[1] !== undefined) return Number(onInput[1])
  const range = AT_LINES.exec(message)
  const found = range?.[1] ?? range?.[2]
  return found === undefined ? null : Number(found)
}

function withoutLineSuffix(message: string): string {
  return message.replace(ON_INPUT_LINE, '').replace(/\s+\.$/, '.').trim()
}

export function parseLatexLog(text: string, options: LogOptions): LatexIssue[] {
  const lines = unwrap(text)
  const stack = new FileStack()
  const issues: LatexIssue[] = []
  const seen = new Set<string>()

  const here = (): string | null => {
    const raw = stack.current()
    return raw === undefined ? null : insideProject(raw, options)
  }
  const push = (issue: LatexIssue): void => {
    const key = `${issue.level}\0${issue.file ?? ''}\0${String(issue.line)}\0${issue.message}`
    if (seen.has(key)) return
    seen.add(key)
    issues.push(issue)
  }
  const until = (from: number, stop: (line: string) => boolean, limit: number): number => {
    let at = from
    while (at < lines.length && at - from < limit && !stop(lines[at] ?? '')) at++
    return at
  }

  let at = 0
  while (at < lines.length) {
    const line = lines[at] ?? ''
    const bang = BANG.exec(line)
    const fileLine = bang === null ? FILE_LINE_ERROR.exec(line) : null
    if (bang !== null || fileLine !== null) {
      const message = stripLatexErrorPrefix((bang?.[1] ?? fileLine?.[3] ?? '').trim())
      const contextAt = until(at + 1, (next) => SOURCE_CONTEXT.test(next), ERROR_WINDOW)
      const context = SOURCE_CONTEXT.exec(lines[contextAt] ?? '')
      const afterContext = context === null ? at + 1 : contextAt + 2
      const blank = until(afterContext, (next) => next.trim() === '', ERROR_WINDOW)
      if (!CONSEQUENCES.test(message)) {
        const sourceLine = fileLine?.[2] ?? context?.[1]
        const detailEnd = Math.min(blank, at + 1 + DETAIL_LINES)
        const detail = lines.slice(at + 1, detailEnd).join('\n').trim()
        push({
          level: 'error',
          message,
          file: fileLine?.[1] === undefined ? here() : insideProject(fileLine[1], options),
          line: sourceLine === undefined ? null : Number(sourceLine),
          ...(detail === '' ? {} : { detail }),
        })
      }
      at = blank + 1
      continue
    }
    if (/^Runaway argument/.test(line)) {
      const contextAt = until(at + 1, (next) => SOURCE_CONTEXT.test(next), ERROR_WINDOW)
      const context = SOURCE_CONTEXT.exec(lines[contextAt] ?? '')
      push({ level: 'error', message: line.replace(/\?$/, ''), file: here(), line: context?.[1] === undefined ? null : Number(context[1]) })
      at = until(contextAt + 1, (next) => next.trim() === '', ERROR_WINDOW) + 1
      continue
    }
    if (BOX.test(line)) {
      const end = until(at + 1, (next) => next.trim() === '', BOX_DETAIL_LINES + 1)
      const detail = lines.slice(at + 1, end).join('\n').trim()
      push({ level: 'box', message: line, file: here(), line: lineOfWarning(line), ...(detail === '' ? {} : { detail }) })
      at = end + 1
      continue
    }
    const warning = WARNING.exec(line)
    if (warning !== null && !SUMMARY_ONLY.has(line)) {
      const parts = [warning[2] ?? '']
      let next = at + 1
      for (let following = CONTINUATION.exec(lines[next] ?? ''); following !== null; following = CONTINUATION.exec(lines[next] ?? '')) {
        parts.push(following[1] ?? '')
        next++
      }
      const joined = parts.join(' ')
      push({ level: 'warning', message: withoutLineSuffix(joined), file: here(), line: lineOfWarning(joined) })
      at = next
      continue
    }
    if (SUMMARY_ONLY.has(line)) {
      at++
      continue
    }
    const engineWarning = ENGINE_WARNING.exec(line)
    if (engineWarning !== null) {
      push({ level: 'warning', message: withoutLineSuffix(engineWarning[1] ?? ''), file: here(), line: lineOfWarning(line) })
      at++
      continue
    }
    if (MISSING_CHARACTER.test(line)) {
      push({ level: 'warning', message: line.trim(), file: here(), line: null })
      at++
      continue
    }
    stack.scan(line)
    at++
  }
  return issues
}

const LATEXMK_PROBLEM = /^Latexmk: (Could not find file .*|No file name\(s\) specified.*)$/
const LATEXMK_RETURN_CODE = /^\S+: Command for '[^']+' gave return code \d+$/

export function parseLatexmkFailure(stdout: string): LatexIssue[] {
  const found: LatexIssue[] = []
  for (const raw of stdout.split('\n')) {
    const line = raw.trim()
    const problem = LATEXMK_PROBLEM.exec(line)?.[1]
    if (problem !== undefined) found.push({ level: 'error', message: problem, file: null, line: null })
    else if (LATEXMK_RETURN_CODE.test(line)) found.push({ level: 'error', message: line, file: null, line: null })
  }
  return found
}

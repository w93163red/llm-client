import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseLatexLog, parseLatexmkFailure, unwrap } from '../src/log-parser.ts'

const fixture = (name: string): string => readFileSync(join(import.meta.dirname, 'fixtures', 'logs', name), 'utf8')
const options = { rootDir: '/work/paper', projectDir: '/work/paper' }

describe('latex log parser on real latexmk logs', () => {
  it('finds nothing in the log of a clean build', () => {
    expect(parseLatexLog(fixture('clean.log'), options)).toEqual([])
  })

  it('reads a -file-line-error log: citations, a reference, one error with its line, one overfull box', () => {
    const issues = parseLatexLog(fixture('broken-file-line-error.log'), options)

    expect(issues.map(({ level, message, file, line }) => ({ level, message, file, line }))).toEqual([
      { level: 'warning', message: "Citation `knuth84' on page 1 undefined.", file: 'main.tex', line: 9 },
      { level: 'warning', message: "Citation `nobody99' on page 1 undefined.", file: 'main.tex', line: 9 },
      { level: 'warning', message: "Reference `sec:missing' on page 1 undefined.", file: 'main.tex', line: 11 },
      { level: 'error', message: 'Undefined control sequence.', file: 'main.tex', line: 17 },
      { level: 'box', message: 'Overfull \\hbox (344.93884pt too wide) in paragraph at lines 9--20', file: 'main.tex', line: 9 },
    ])
    expect(issues[3]?.detail).toContain('l.17 ... has a deliberate mistake: \\undefinedmacro')
  })

  it('reads the "!" form of the same error, where the line comes from the l.NN context', () => {
    const errors = parseLatexLog(fixture('broken-bang.log'), options).filter((issue) => issue.level === 'error')

    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({ message: 'Undefined control sequence.', file: 'main.tex', line: 17 })
  })

  it('attributes an error to the included file through the file stack, and joins a message wrapped at 79 columns', () => {
    const [error, ...rest] = parseLatexLog(fixture('multifile.log'), options)

    expect(rest).toEqual([])
    expect(error).toMatchObject({ level: 'error', message: '\\begin{itemize} on input line 4 ended by \\end{enumerate}.', file: 'sections/intro.tex', line: 4 })
  })

  it('gives no file for a path outside the project, so the UI never tries to open it', () => {
    const issues = parseLatexLog(fixture('multifile.log'), { rootDir: '/elsewhere/paper', projectDir: '/work/paper' })

    expect(issues[0]).toMatchObject({ level: 'error', file: null, line: 4 })
  })
})

describe('log details', () => {
  it('unwraps only lines that are exactly 79 columns and not an ellipsis', () => {
    const wide = 'x'.repeat(79)

    expect(unwrap(`${wide}\ncontinued\nshort\nnext`)).toEqual([`${wide}continued`, 'short', 'next'])
    expect(unwrap(`${wide.slice(0, 76)}...\nkept`)).toEqual([`${wide.slice(0, 76)}...`, 'kept'])
    expect(unwrap(`${wide}\n! error`)).toEqual([wide, '! error'])
  })

  it('joins the (package) continuation lines of a package warning into one message', () => {
    const log = ['(./main.tex', "Package hyperref Warning: Token not allowed in a PDF string (Unicode):", "(hyperref)                removing `\\hbox' on input line 20.", '', ')'].join('\n')

    expect(parseLatexLog(log, options)).toEqual([
      { level: 'warning', message: "Token not allowed in a PDF string (Unicode): removing `\\hbox'.", file: 'main.tex', line: 20 },
    ])
  })

  it('reads a runaway argument and the engine warnings', () => {
    const log = ['(./main.tex', 'Runaway argument?', '{abc', '! File ended while scanning use of \\foo.', '<inserted text> ', '                \\par', 'l.9 ', '', 'pdfTeX warning (ext4): destination with the same identifier (name{page.1}) has been already used', ')'].join('\n')
    const issues = parseLatexLog(log, options)

    expect(issues.map(({ level, message, line }) => ({ level, message, line }))).toEqual([
      { level: 'error', message: 'Runaway argument', line: 9 },
      { level: 'warning', message: 'destination with the same identifier (name{page.1}) has been already used', line: null },
    ])
  })

  it('does not report the consequences of an error as errors of their own', () => {
    const log = ['(./main.tex', '! Emergency stop.', '<*> main.tex', '', '!  ==> Fatal error occurred, no output PDF file produced!'].join('\n')

    expect(parseLatexLog(log, options)).toEqual([])
  })

  it('reports each distinct message once', () => {
    const line = "LaTeX Warning: Citation `a' on page 1 undefined on input line 4."

    expect(parseLatexLog(`(./main.tex\n${line}\n\n${line}\n`, options)).toHaveLength(1)
  })
})

describe('latexmk output when there is no usable log', () => {
  it('turns a missing root file, as latexmk 4.88 words it, into an error', () => {
    const stdout = ['Latexmk: This is Latexmk, John Collins, 9 March 2026. Version 4.88.', '', '------------', "Latexmk: Could not find file 'nothing.tex'.", '-- Use the -f option to force complete processing.'].join('\n')

    expect(parseLatexmkFailure(stdout).map((issue) => issue.message)).toEqual(["Could not find file 'nothing.tex'."])
  })

  it('reads the real latexmk output of a failed build', () => {
    const messages = parseLatexmkFailure(fixture('broken-latexmk-stdout.txt')).map((issue) => issue.message)

    expect(messages).toEqual(["pdflatex: Command for 'pdflatex' gave return code 1"])
  })
})

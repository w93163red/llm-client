import { execFileSync } from 'node:child_process'
import { appendFile, readFile, symlink, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LatexState } from '@mishu/protocol'
import { WritingError, WritingService } from '../src/service.ts'
import { copyPaper, fakeLatexmk, remove, scratch, waitFor, writeFiles } from './helpers.ts'

let dir = ''
let service: WritingService | undefined

beforeEach(async () => {
  dir = await scratch()
})
afterEach(async () => {
  await service?.close()
  service = undefined
  await remove(dir)
})

const LOGS = join(import.meta.dirname, 'fixtures', 'logs')

async function open(cwd: string, env: NodeJS.ProcessEnv, extra: { debounceMs?: number; platform?: NodeJS.Platform; auto?: boolean } = {}): Promise<WritingService> {
  service = await WritingService.open({ sessions: { get: (id) => (id === 's1' || id === 's2' ? { cwd } : undefined) }, settingsPath: join(dir, 'data', 'settings.json'), env, debounceMs: extra.debounceMs ?? 50, ...(extra.platform === undefined ? {} : { platform: extra.platform }) })
  if (extra.auto !== true) await service.updateSettings({ autoBuild: false })
  return service
}

const script = (lines: readonly string[]): string => lines.join('\n')
const OUT_DIR = 'for a in "$@"; do case "$a" in -outdir=*) out="${a#-outdir=}";; esac; done; out="${out:-.}"; mkdir -p "$out"'

async function failingLatexmk(): Promise<{ readonly env: NodeJS.ProcessEnv; readonly calls: string }> {
  const bin = join(dir, 'bin')
  await fakeLatexmk(bin, script([OUT_DIR, 'echo "$@" >> "$CALLS"', 'printf "%%PDF-1.4 fake" > "$out/main.pdf"', 'cp "$LOG" "$out/main.log"', 'exit 12']))
  const calls = join(dir, 'calls.txt')
  return { env: { PATH: `${bin}${delimiter}/usr/bin${delimiter}/bin`, CALLS: calls, LOG: join(LOGS, 'broken-file-line-error.log') }, calls }
}

const finished = (id: string, run: () => Promise<LatexState>): Promise<LatexState> =>
  waitFor(async () => {
    const state = await run()
    return state.build.state === 'building' || state.build.state === 'idle' ? undefined : state
  }, `the build of ${id}`)

describe('writing service without TeX', () => {
  it('says so with an install hint for the platform, still finds the project, and lists PDFs', async () => {
    const paper = await copyPaper('clean', dir)
    await writeFile(join(paper, 'notes.pdf'), '%PDF-1.4')
    const writing = await open(paper, { PATH: '' }, { platform: 'linux' })

    const state = await writing.state('s1')

    expect(state.tools).toMatchObject({ available: false })
    expect(state.tools.available ? '' : state.tools.hint).toContain('sudo apt install latexmk')
    expect(state.project).toEqual({ roots: [{ path: 'main.tex', engine: null }], latexmkrc: false })
    expect((await writing.pdfs('s1')).files.map((file) => file.path)).toEqual(['notes.pdf'])
    await expect(writing.build('s1', {})).rejects.toMatchObject({ code: 'conflict' })
  })

  it('gives the macOS hint with the texbin folder on a Mac', async () => {
    const writing = await open(dir, { PATH: '' }, { platform: 'darwin' })

    const { tools } = await writing.state('s1')

    expect(tools.available ? '' : tools.hint).toContain('/Library/TeX/texbin')
  })
})

describe('building', () => {
  it('builds into the build folder and shows the parsed log with files and lines', async () => {
    const paper = await copyPaper('broken', dir)
    const { env, calls } = await failingLatexmk()
    const writing = await open(paper, env)

    const started = await writing.build('s1', {})
    const done = await finished('the run', () => writing.state('s1'))

    expect(started.build.state).toBe('building')
    expect(done.build).toMatchObject({ state: 'failed', root: 'main.tex', engine: 'pdflatex', engineSource: 'default', pdf: { path: 'build/main.pdf', size: 13 }, run: 1 })
    expect(done.build.issues.filter((issue) => issue.level === 'error')).toMatchObject([{ message: 'Undefined control sequence.', file: 'main.tex', line: 17 }])
    expect(await readFile(calls, 'utf8')).toBe('-pdf -interaction=nonstopmode -file-line-error -synctex=1 -outdir=build main.tex\n')
  })

  it('takes the engine from the magic comment before the session choice, and the session choice before the default', async () => {
    await writeFiles(dir, { 'a/main.tex': '% !TEX program = xelatex\n\\documentclass{article}', 'b/main.tex': '\\documentclass{article}' })
    const { env, calls } = await failingLatexmk()
    const writing = await open(dir, env)

    await writing.build('s1', { root: 'a/main.tex', engine: 'lualatex' })
    const magic = await finished('a', () => writing.state('s1'))
    await writing.build('s1', { root: 'b/main.tex', engine: 'lualatex' })
    const session = await waitFor(async () => {
      const state = await writing.state('s1')
      return state.build.root === 'b/main.tex' && state.build.state === 'failed' ? state : undefined
    }, 'the second build')

    expect(magic.build).toMatchObject({ engine: 'xelatex', engineSource: 'magic-comment' })
    expect(session.build).toMatchObject({ engine: 'lualatex', engineSource: 'session' })
    expect((await readFile(calls, 'utf8')).split('\n').filter(Boolean).map((call) => call.split(' ')[0])).toEqual(['-xelatex', '-lualatex'])
  })

  it('uses the default engine of the settings when nothing else says', async () => {
    const paper = await copyPaper('clean', dir)
    const { env, calls } = await failingLatexmk()
    const writing = await open(paper, env)
    await writing.updateSettings({ engine: 'xelatex', buildDir: 'out', synctex: false })

    await writing.build('s1', {})
    await finished('the run', () => writing.state('s1'))

    expect(await readFile(calls, 'utf8')).toBe('-xelatex -interaction=nonstopmode -file-line-error -outdir=out main.tex\n')
  })

  it('does not pass -outdir when the latexmkrc sets the output folder, and finds the PDF there', async () => {
    const paper = await copyPaper('clean', dir)
    await writeFile(join(paper, 'latexmkrc'), "$out_dir = 'artifacts';\n")
    const { env, calls } = await failingLatexmk()
    const writing = await open(paper, env)

    await writing.build('s1', {})
    const done = await finished('the run', () => writing.state('s1'))

    expect(await readFile(calls, 'utf8')).toBe('-pdf -interaction=nonstopmode -file-line-error -synctex=1 main.tex\n')
    expect(done.build.pdf?.path).toBe('main.pdf')
  })

  it('cancels a running build when a new one starts, and only the new one reports', async () => {
    const paper = await copyPaper('clean', dir)
    const bin = join(dir, 'bin')
    await fakeLatexmk(bin, script([OUT_DIR, 'echo $$ >> "$PIDS"', 'if [ ! -f "$FAST" ]; then sleep 60; fi', 'printf "%%PDF-1.4" > "$out/main.pdf"', 'echo "(./main.tex" > "$out/main.log"', 'exit 0']))
    const pids = join(dir, 'pids.txt')
    const fast = join(dir, 'fast')
    const writing = await open(paper, { PATH: `${bin}${delimiter}/usr/bin${delimiter}/bin`, PIDS: pids, FAST: fast })

    await writing.build('s1', {})
    const firstPid = Number((await waitFor(async () => (await readFile(pids, 'utf8').catch(() => '')).trim() || undefined, 'the first latexmk')).split('\n')[0])
    await writeFile(fast, '')
    await writing.build('s1', {})
    const done = await finished('the second run', () => writing.state('s1'))

    expect(done.build).toMatchObject({ state: 'ok', run: 2 })
    expect(() => process.kill(firstPid, 0)).toThrow()
  })

  it('runs the builds of two sessions in the same folder one after the other, so they never write the same files at once', async () => {
    const paper = await copyPaper('clean', dir)
    const bin = join(dir, 'bin')
    await fakeLatexmk(bin, script([OUT_DIR, 'echo "start $$" >> "$ORDER"', 'sleep 0.4', 'echo "end $$" >> "$ORDER"', 'printf "%%PDF-1.4" > "$out/main.pdf"', 'echo "(./main.tex" > "$out/main.log"']))
    const order = join(dir, 'order.txt')
    const writing = await open(paper, { PATH: `${bin}${delimiter}/usr/bin${delimiter}/bin`, ORDER: order })

    await Promise.all([writing.build('s1', {}), writing.build('s2', {})])
    await finished('s1', () => writing.state('s1'))
    await finished('s2', () => writing.state('s2'))

    expect((await readFile(order, 'utf8')).split('\n').filter(Boolean).map((line) => line.split(' ')[0])).toEqual(['start', 'end', 'start', 'end'])
  })

  it('cancels on request and reports the cancelled state', async () => {
    const paper = await copyPaper('clean', dir)
    const bin = join(dir, 'bin')
    await fakeLatexmk(bin, script(['echo started >> "$MARK"', 'sleep 60']))
    const mark = join(dir, 'mark')
    const writing = await open(paper, { PATH: `${bin}${delimiter}/usr/bin${delimiter}/bin`, MARK: mark })

    await writing.build('s1', {})
    await waitFor(async () => (await readFile(mark, 'utf8').catch(() => '')) || undefined, 'the build to start')
    writing.cancel('s1')

    expect((await finished('the cancelled run', () => writing.state('s1'))).build.state).toBe('cancelled')
  })
})

describe('auto build', () => {
  it('rebuilds once after a burst of edits to .tex, .bib, .sty and .cls files, and not for other files or the build folder', async () => {
    const paper = await copyPaper('clean', dir)
    const { env, calls } = await failingLatexmk()
    const writing = await open(paper, env, { auto: true })
    await writing.state('s1')
    await new Promise((resolve) => setTimeout(resolve, 900))
    const before = await readFile(calls, 'utf8').catch(() => '')

    await appendFile(join(paper, 'main.tex'), '% 1\n')
    await appendFile(join(paper, 'refs.bib'), '% 2\n')
    await writeFile(join(paper, 'x.sty'), '% 3\n')
    await writeFile(join(paper, 'y.cls'), '% 4\n')
    await writeFile(join(paper, 'figure2.png'), 'png')
    await writeFiles(paper, { 'build/main.aux': 'aux', 'build/ignored.tex': 'tex' })
    await waitFor(async () => ((await readFile(calls, 'utf8').catch(() => '')) !== before ? true : undefined), 'the rebuild')
    await new Promise((resolve) => setTimeout(resolve, 400))

    expect((await readFile(calls, 'utf8')).split('\n').filter(Boolean)).toHaveLength(before.split('\n').filter(Boolean).length + 1)
  })

  it('waits for a quiet moment: a second edit before the pause ends moves the build back', async () => {
    const paper = await copyPaper('clean', dir)
    const { env, calls } = await failingLatexmk()
    const writing = await open(paper, env, { debounceMs: 400, auto: true })
    await writing.state('s1')

    await new Promise((resolve) => setTimeout(resolve, 900))
    const before = await readFile(calls, 'utf8').catch(() => '')
    await appendFile(join(paper, 'main.tex'), '% first\n')
    await new Promise((resolve) => setTimeout(resolve, 250))
    await appendFile(join(paper, 'main.tex'), '% second\n')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(await readFile(calls, 'utf8').catch(() => '')).toBe(before)
    await waitFor(async () => ((await readFile(calls, 'utf8').catch(() => '')) !== before ? true : undefined), 'the build after the quiet moment')

    expect((await readFile(calls, 'utf8')).split('\n').filter(Boolean)).toHaveLength(before.split('\n').filter(Boolean).length + 1)
  })

  it('does not build for a .tex file written inside the build folder', async () => {
    const paper = await copyPaper('clean', dir)
    const { env, calls } = await failingLatexmk()
    const writing = await open(paper, env, { auto: true })
    await writing.state('s1')

    await new Promise((resolve) => setTimeout(resolve, 900))
    const before = await readFile(calls, 'utf8').catch(() => '')
    await writeFiles(paper, { 'build/generated.tex': 'tex', 'node_modules/pkg/x.tex': 'tex' })
    await new Promise((resolve) => setTimeout(resolve, 600))

    expect(await readFile(calls, 'utf8').catch(() => '')).toBe(before)
  })

  it('does nothing when auto build is off', async () => {
    const paper = await copyPaper('clean', dir)
    const { env, calls } = await failingLatexmk()
    const writing = await open(paper, env, { auto: true })
    await writing.updateSettings({ autoBuild: false })
    await writing.state('s1')

    await appendFile(join(paper, 'main.tex'), '% edit\n')
    await new Promise((resolve) => setTimeout(resolve, 500))

    expect(await readFile(calls, 'utf8').catch(() => '')).toBe('')
  })
})

describe('serving files only from the session folder', () => {
  it('refuses a PDF, a source file and a symlink outside the folder, with or without a session', async () => {
    const paper = await copyPaper('clean', dir)
    await writeFiles(dir, { 'secret/outside.pdf': '%PDF-1.4', 'secret/notes.tex': 'secret' })
    await symlink(join(dir, 'secret', 'outside.pdf'), join(paper, 'link.pdf'))
    const writing = await open(paper, { PATH: '' })

    await expect(writing.pdfFile('s1', '../secret/outside.pdf')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(writing.pdfFile('s1', join(dir, 'secret', 'outside.pdf'))).rejects.toMatchObject({ code: 'forbidden' })
    await expect(writing.pdfFile('s1', 'link.pdf')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(writing.source('s1', '../secret/notes.tex', 1)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(writing.pdfFile('nope', 'main.pdf')).rejects.toBeInstanceOf(WritingError)
    await expect(writing.pdfFile('nope', 'main.pdf')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('serves only .pdf files as PDFs and only text files as source', async () => {
    const paper = await copyPaper('clean', dir)
    const writing = await open(paper, { PATH: '' })

    await expect(writing.pdfFile('s1', 'main.tex')).rejects.toMatchObject({ code: 'bad-request' })
    await expect(writing.source('s1', 'figure.png', 1)).rejects.toMatchObject({ code: 'bad-request' })
    expect(await writing.source('s1', 'main.tex', 11)).toMatchObject({ path: 'main.tex', line: 11, first: 3, lines: expect.arrayContaining(['\\section{Introduction}']) as string[] })
  })
})

const hasTex = (() => {
  try {
    execFileSync('latexmk', ['-v'], { stdio: 'ignore' })
    execFileSync('synctex', ['help'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

describe.skipIf(!hasTex)('with a real TeX distribution', () => {
  it('builds the clean paper, finds nothing wrong, and SyncTeX names the line under a click on the PDF', async () => {
    const paper = await copyPaper('clean', dir)
    const writing = await open(paper, process.env)

    await writing.build('s1', {})
    const done = await waitFor(async () => {
      const state = await writing.state('s1')
      return state.build.state === 'building' ? undefined : state
    }, 'the real build', 120_000)

    expect(done.build).toMatchObject({ state: 'ok', pdf: { path: 'build/main.pdf' }, synctex: true, issues: [] })
    expect(await writing.synctex('s1', { page: 1, x: 150, y: 300, pdf: 'build/main.pdf' })).toEqual({ path: 'main.tex', line: 11, column: null })
  }, 130_000)

  it('builds the broken paper and reports the error at its line', async () => {
    const paper = await copyPaper('broken', dir)
    const writing = await open(paper, process.env)

    await writing.build('s1', {})
    const done = await waitFor(async () => {
      const state = await writing.state('s1')
      return state.build.state === 'building' ? undefined : state
    }, 'the real build', 120_000)

    expect(done.build.state).toBe('failed')
    expect(done.build.issues.filter((issue) => issue.level === 'error')).toMatchObject([{ message: 'Undefined control sequence.', file: 'main.tex', line: 17 }])
    expect(done.build.pdf?.path).toBe('build/main.pdf')
  }, 130_000)
})

import { readFile, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { latexmkArgs, runLatexmk } from '../src/build.ts'
import type { BuildSpec } from '../src/build.ts'
import { fakeLatexmk, remove, scratch, waitFor, writeFiles } from './helpers.ts'

let dir = ''
beforeEach(async () => {
  dir = await scratch()
})
afterEach(async () => {
  await remove(dir)
})

const spec = (extra: Partial<BuildSpec> = {}): BuildSpec => ({ rootDir: dir, rootFile: 'main.tex', engine: 'pdflatex', outDir: 'build', passOutDir: true, synctex: true, ...extra })

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const pidFrom = (file: string): Promise<number> =>
  waitFor(async () => {
    const text = (await readFile(join(dir, file), 'utf8').catch(() => '')).trim()
    return text === '' ? undefined : Number(text)
  }, file)

describe('latexmk command line', () => {
  it('builds into the build folder with the engine flag, file:line:error and SyncTeX', () => {
    expect(latexmkArgs(spec())).toEqual(['-pdf', '-interaction=nonstopmode', '-file-line-error', '-synctex=1', '-outdir=build', 'main.tex'])
    expect(latexmkArgs(spec({ engine: 'xelatex' }))[0]).toBe('-xelatex')
    expect(latexmkArgs(spec({ engine: 'lualatex' }))[0]).toBe('-lualatex')
  })

  it('leaves out -outdir when the project latexmkrc owns the output folder, SyncTeX when it is off, and the file when there is no root', () => {
    expect(latexmkArgs(spec({ passOutDir: false, synctex: false, rootFile: null }))).toEqual(['-pdf', '-interaction=nonstopmode', '-file-line-error'])
  })
})

describe('running latexmk', () => {
  it('reports the exit code, the output tail, the PDF and the log of a finished run', async () => {
    const latexmk = await fakeLatexmk(join(dir, 'bin'), 'mkdir -p build; echo hello from latexmk; printf "%%PDF-1.4" > build/main.pdf; echo "log text" > build/main.log; exit 12')

    const outcome = await runLatexmk(latexmk, spec(), {}, new AbortController().signal)

    expect(outcome).toMatchObject({ end: 'failed', exitCode: 12, output: 'hello from latexmk\n', log: 'log text\n', pdf: { path: join(dir, 'build', 'main.pdf'), size: 8 } })
  })

  it('keeps the last good PDF when a failed run wrote none, and does not read a stale log', async () => {
    await writeFiles(dir, { 'build/main.pdf': '%PDF-old', 'build/main.log': 'stale' })
    const old = new Date(Date.now() - 3600_000)
    await utimes(join(dir, 'build', 'main.log'), old, old)
    await utimes(join(dir, 'build', 'main.pdf'), old, old)
    const latexmk = await fakeLatexmk(join(dir, 'bin'), 'echo "Latexmk: Could not find file"; exit 11')

    const outcome = await runLatexmk(latexmk, spec(), {}, new AbortController().signal)

    expect(outcome).toMatchObject({ end: 'failed', log: null, pdf: { path: join(dir, 'build', 'main.pdf') } })
  })

  it('passes the environment on but not the MISHU_ variables', async () => {
    const latexmk = await fakeLatexmk(join(dir, 'bin'), 'echo "$KEPT|$MISHU_PASSWORD_HASH"')

    const outcome = await runLatexmk(latexmk, spec(), { KEPT: 'yes', MISHU_PASSWORD_HASH: 'secret', PATH: process.env['PATH'] }, new AbortController().signal)

    expect(outcome.output).toBe('yes|\n')
  })

  it('kills the whole process group when the build is cancelled', async () => {
    const latexmk = await fakeLatexmk(join(dir, 'bin'), 'sleep 60 & echo $! > child.pid; echo $$ > parent.pid; wait')
    const controller = new AbortController()

    const running = runLatexmk(latexmk, spec(), { PATH: process.env['PATH'] }, controller.signal)
    const childPid = await pidFrom('child.pid')
    const parentPid = await pidFrom('parent.pid')
    controller.abort()
    const outcome = await running

    expect(outcome).toMatchObject({ end: 'cancelled', pdf: null, log: null })
    await waitFor(() => (alive(childPid) || alive(parentPid) ? undefined : true), 'both processes to exit')
  })

  it('reports a latexmk that cannot start as a failed run with the reason', async () => {
    const outcome = await runLatexmk(join(dir, 'no-such-latexmk'), spec(), {}, new AbortController().signal)

    expect(outcome).toMatchObject({ end: 'failed', exitCode: null })
    expect(outcome.output).toContain('ENOENT')
  })
})

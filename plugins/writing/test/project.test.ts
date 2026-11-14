import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { detectProject, rcOutDir } from '../src/project.ts'
import { copyPaper, remove, scratch, writeFiles } from './helpers.ts'

let dir = ''
beforeEach(async () => {
  dir = await scratch()
})
afterEach(async () => {
  await remove(dir)
})

describe('project detection', () => {
  it('finds nothing in a folder without TeX', async () => {
    await writeFiles(dir, { 'notes.md': 'hello', 'code.py': 'print(1)' })

    expect(await detectProject(dir, 'build')).toBeNull()
  })

  it('finds the root of a paper by its \\documentclass and not the included file', async () => {
    const paper = await copyPaper('multifile', dir)

    expect(await detectProject(paper, 'build')).toEqual({ roots: [{ path: 'main.tex', engine: null }], latexmkrc: false })
  })

  it('finds a root in a subfolder, ranks main.tex first, and reads the engine from the magic comment', async () => {
    await writeFiles(dir, {
      'paper/main.tex': '% !TEX program = xelatex\n\\documentclass{article}',
      'slides/talk.tex': '\\documentclass{beamer}',
      'other.tex': '\\documentclass{article}',
    })

    expect(await detectProject(dir, 'build')).toEqual({
      roots: [
        { path: 'other.tex', engine: null },
        { path: 'paper/main.tex', engine: 'xelatex' },
        { path: 'slides/talk.tex', engine: null },
      ],
      latexmkrc: false,
    })
  })

  it('treats the target of a % !TEX root comment as a root even when only the chapter is in the folder listing order', async () => {
    await writeFiles(dir, { 'main.tex': '\\documentclass{book}', 'chapters/one.tex': '% !TEX root = ../main.tex\n\\chapter{One}' })

    expect((await detectProject(dir, 'build'))?.roots.map((root) => root.path)).toEqual(['main.tex'])
  })

  it('ignores a root comment that points outside the folder', async () => {
    await writeFiles(dir, { 'chapter.tex': '% !TEX root = ../../elsewhere/main.tex\n\\chapter{One}' })

    expect(await detectProject(dir, 'build')).toBeNull()
  })

  it('detects a project from a latexmkrc alone', async () => {
    await writeFiles(dir, { latexmkrc: "@default_files = ('thesis.tex');" })

    expect(await detectProject(dir, 'build')).toEqual({ roots: [], latexmkrc: true })
  })

  it('does not look inside the build folder, node_modules or hidden folders', async () => {
    await writeFiles(dir, {
      'build/old.tex': '\\documentclass{article}',
      'node_modules/pkg/x.tex': '\\documentclass{article}',
      '.cache/y.tex': '\\documentclass{article}',
    })

    expect(await detectProject(dir, 'build')).toBeNull()
  })
})

describe('latexmkrc output folder', () => {
  it('reads $out_dir and $aux_dir set to a string, and nothing else', () => {
    expect(rcOutDir("$out_dir = 'out';")).toBe('out')
    expect(rcOutDir('  $aux_dir="aux";')).toBe('aux')
    expect(rcOutDir('# $out_dir = "x";\n$pdf_mode = 1;')).toBeNull()
    expect(rcOutDir('$out_dir = "$ENV{HOME}/x";')).toBeNull()
  })
})

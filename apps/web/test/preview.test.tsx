import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LatexState, SlotEntryView } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { memoryStorage } from './fixtures.ts'

afterEach(() => { vi.unstubAllGlobals() })

describe('the Preview tab', () => {
  it('opens a source excerpt, keeps the LaTeX build and its PDF action, and previews Markdown in the same tab', async () => {
    vi.stubGlobal('localStorage', memoryStorage())
    window.location.hash = '#/sessions/s-vitest'
    const api = createMockApi()
    const preview: SlotEntryView = { plugin: 'writing', id: 'preview', order: 4, payload: { label: 'Preview' } }
    const { build: emptyBuild, settings } = await api.writing.latex('s-vitest')
    const project: LatexState = {
      tools: { available: true, synctex: true },
      project: { roots: [{ path: 'main.tex', engine: null }], latexmkrc: false },
      root: 'main.tex',
      build: emptyBuild,
      settings,
    }
    const pdf = { path: 'build/main.pdf', size: 10, mtimeMs: 5 }
    const built: LatexState = {
      ...project,
      build: { ...emptyBuild, state: 'ok', root: 'main.tex', pdf, run: 1 },
    }
    const source = vi.fn(() => Promise.resolve({ path: 'main.tex', first: 1, line: 1, lines: ['\\documentclass{article}'] }))
    let current = project
    const build = vi.fn(() => {
      current = built
      return Promise.resolve(current)
    })
    const markdown = { path: 'guide.md', size: 15, mtimeMs: 5, text: '# Project guide' }
    render(<App api={{
      ...api,
      slot: async (name) => name === 'panel.tab' ? [...await api.slot(name), preview] : api.slot(name),
      projectDirectory: () => Promise.resolve({ entries: [{ name: 'main.tex', kind: 'file' }, { name: 'guide.md', kind: 'file' }], truncated: false }),
      writing: {
        ...api.writing,
        build,
        latex: () => Promise.resolve(current),
        markdown: () => Promise.resolve(markdown),
        markdowns: () => Promise.resolve({ files: [markdown], truncated: false }),
        source,
      },
    }} />)

    fireEvent.click(await screen.findByRole('tab', { name: 'Files' }))
    fireEvent.click(await screen.findByRole('button', { name: 'main.tex' }))
    const excerpt = await screen.findByTestId('preview-excerpt')
    expect(within(excerpt).getByText('Source excerpt')).toBeTruthy()
    expect(await within(excerpt).findByText('documentclass{article}', { exact: false })).toBeTruthy()
    expect(source).toHaveBeenCalledWith('s-vitest', 'main.tex', 1)

    const format = screen.getByRole('group', { name: 'Preview format' })
    expect(within(format).getAllByRole('button').map((button) => button.textContent)).toEqual(['PDF', 'LaTeX', 'Markdown', 'Source'])
    fireEvent.click(within(format).getByRole('button', { name: 'LaTeX' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Build' }))
    expect(build).toHaveBeenCalledWith('s-vitest', undefined)
    fireEvent.click(await screen.findByRole('button', { name: 'Show PDF' }))
    await waitFor(() => { expect(within(screen.getByRole('group', { name: 'Preview format' })).getByRole('button', { name: 'PDF' }).getAttribute('aria-pressed')).toBe('true') })
    expect(screen.getByTestId('pdf-panel')).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'Files' }))
    fireEvent.click(await screen.findByRole('button', { name: 'guide.md' }))
    await waitFor(() => { expect(screen.getByTestId('markdown-doc').textContent).toContain('Project guide') })
    expect(within(screen.getByRole('group', { name: 'Preview format' })).getByRole('button', { name: 'Markdown' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getAllByRole('tab', { name: 'Preview' })).toHaveLength(1)
    expect(screen.queryByRole('tab', { name: /^(PDF|LaTeX|Markdown)$/ })).toBeNull()
  })
})

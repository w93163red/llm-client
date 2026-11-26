import { LatexBuild } from '@mishu/protocol'
import type { LatexState, WritingSettings } from '@mishu/protocol'
import { mediaUrlOf, pdfUrlOf } from './writing.ts'
import type { WritingApi } from './writing.ts'

const UNAVAILABLE = 'LaTeX needs the Mishu server. The mock API has no files to build.'

export function createMockWriting(): WritingApi {
  let settings: WritingSettings = { engine: 'pdflatex', autoBuild: true, buildDir: 'build', synctex: true, math: true }
  const idle = LatexBuild.parse({ state: 'idle', startedAt: null, finishedAt: null, root: null, engine: 'pdflatex', engineSource: 'default', pdf: null, synctex: false, issues: [], output: '', run: 0 })
  const state = (): LatexState => ({ tools: { available: false, hint: UNAVAILABLE }, project: null, root: null, build: idle, settings })
  return {
    settings: () => Promise.resolve(settings),
    updateSettings: (patch) => {
      settings = { ...settings, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) }
      return Promise.resolve(settings)
    },
    pdfs: () => Promise.resolve({ files: [], truncated: false }),
    pdfInfo: () => Promise.reject(new Error(UNAVAILABLE)),
    pdfUrl: pdfUrlOf,
    markdowns: () => Promise.resolve({ files: [], truncated: false }),
    markdown: () => Promise.reject(new Error(UNAVAILABLE)),
    mediaUrl: mediaUrlOf,
    latex: () => Promise.resolve(state()),
    build: () => Promise.reject(new Error(UNAVAILABLE)),
    cancel: () => Promise.resolve(),
    source: () => Promise.reject(new Error(UNAVAILABLE)),
    synctex: () => Promise.resolve(null),
  }
}

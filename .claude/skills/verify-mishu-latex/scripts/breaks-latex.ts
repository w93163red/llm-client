import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak } from '../../../../scripts/verify/breaks.ts'

interface Break extends BaseBreak {
  readonly test: string
}

const W = 'plugins/writing/src'
const WT = 'plugins/writing/test'
const WEB = 'apps/web/src'
const SERVER_TEST = 'apps/server/test/writing.test.ts'

const BREAKS: readonly Break[] = [
  { name: 'a path outside the folder is accepted', file: `${W}/confine.ts`, from: 'if (!isInside(root, resolved.real))', to: 'if (false as boolean)', test: `${WT}/confine.test.ts` },
  { name: 'a symlink is not resolved', file: `${W}/confine.ts`, from: 'const real = await realpath(probe)', to: 'const real = probe', test: `${WT}/confine.test.ts` },
  { name: 'a sibling folder with the same prefix counts as inside', file: `${W}/confine.ts`, from: '(!path.startsWith(`..${sep}`) && path !== \'..\' && !isAbsolute(path))', to: '(path !== \'..\' && !isAbsolute(path))', test: `${WT}/confine.test.ts` },
  { name: 'any file is served as a PDF', file: `${W}/files.ts`, from: "if (!/\\.pdf$/i.test(requested))", to: 'if (false as boolean)', test: `${WT}/service.test.ts` },
  { name: 'the log is not unwrapped at 79 columns', file: `${W}/log-parser.ts`, from: 'previous.length === WRAP_COLUMN', to: 'previous.length === 0', test: `${WT}/log-parser.test.ts` },
  { name: 'the consequences of an error are reported as errors', file: `${W}/log-parser.ts`, from: 'if (!CONSEQUENCES.test(message))', to: 'if (true as boolean)', test: `${WT}/log-parser.test.ts` },
  { name: 'the same message is reported twice', file: `${W}/log-parser.ts`, from: 'if (seen.has(key)) return', to: '', test: `${WT}/log-parser.test.ts` },
  { name: 'a file outside the project gets a name', file: `${W}/log-parser.ts`, from: "if (inside === '' || inside.startsWith(`..${sep}`) || inside === '..' || isAbsolute(inside)) return null", to: "if (inside === '') return null", test: `${WT}/log-parser.test.ts` },
  { name: 'the build folder is searched for roots', file: `${W}/project.ts`, from: 'entry.name !== buildDir &&', to: '', test: `${WT}/project.test.ts` },
  { name: 'a commented \\documentclass counts', file: `${W}/magic.ts`, from: "line.replace(/(?<!\\\\)%.*$/, '')", to: 'line', test: `${WT}/magic.test.ts` },
  { name: 'magic comments are read from the whole file', file: `${W}/magic.ts`, from: 'const HEAD_LINES = 20', to: 'const HEAD_LINES = 100000', test: `${WT}/magic.test.ts` },
  { name: 'cancel kills only the parent process', file: `${W}/build.ts`, from: 'process.kill(-pid, signal)', to: 'process.kill(pid, signal)', test: `${WT}/build.test.ts` },
  { name: 'MISHU_ variables reach latexmk', file: `${W}/build.ts`, from: "filter(([key]) => !key.startsWith('MISHU_'))", to: 'filter(() => true)', test: `${WT}/build.test.ts` },
  { name: 'the build folder is never passed', file: `${W}/build.ts`, from: '...(spec.passOutDir ? [`-outdir=${spec.outDir}`] : []),', to: '', test: `${WT}/build.test.ts` },
  { name: 'a stale log is read', file: `${W}/build.ts`, from: 'logInfo.mtimeMs >= since - 1000', to: 'true', test: `${WT}/build.test.ts` },
  { name: 'the engine comes from the session before the magic comment', file: `${W}/service.ts`, from: 'magic.engine ?? entry.engine ?? this.#settings.engine', to: 'entry.engine ?? magic.engine ?? this.#settings.engine', test: `${WT}/service.test.ts` },
  { name: 'two sessions of one folder build at the same time', file: `${W}/service.ts`, from: 'await Promise.all([previous, folderTail])', to: 'await previous', test: `${WT}/service.test.ts` },
  { name: 'a new build does not cancel the running one', file: `${W}/service.ts`, from: '    entry.controller?.abort()\n    const previous = entry.current', to: '    const previous = entry.current', test: `${WT}/service.test.ts` },
  { name: 'the build folder is watched', file: `${W}/service.ts`, from: 'segment === buildDir', to: 'false', test: `${WT}/service.test.ts` },
  { name: 'every edit starts its own build', file: `${W}/service.ts`, from: '        clearTimeout(entry.timer)\n        entry.timer = setTimeout', to: '        entry.timer = setTimeout', test: `${WT}/service.test.ts` },
  { name: 'a build folder may be a path', file: 'packages/protocol/src/writing.ts', from: "export const BUILD_DIR_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,39}$/", to: 'export const BUILD_DIR_NAME = /^.*$/', test: SERVER_TEST },
  { name: 'the PDF is served as HTML', file: 'apps/server/src/writing.ts', from: "'content-type': 'application/pdf'", to: "'content-type': 'text/html'", test: SERVER_TEST },
  { name: 'the PDF is served without nosniff', file: 'apps/server/src/writing.ts', from: "      'x-content-type-options': 'nosniff',\n", to: '', test: SERVER_TEST },
  { name: 'a single dollar closes before a digit', file: `${WEB}/math/find.ts`, from: '!SPACE.test(before) && !DIGIT.test(after)', to: '!SPACE.test(before)', test: 'apps/web/test/math-find.test.ts' },
  { name: 'a single dollar closes after a space', file: `${WEB}/math/find.ts`, from: '!SPACE.test(before) && !DIGIT.test(after)', to: '!DIGIT.test(after)', test: 'apps/web/test/math-find.test.ts' },
  { name: 'a formula may contain a backtick', file: `${WEB}/math/find.ts`, from: "inner.trim() === '' || inner.includes('`') ||", to: "inner.trim() === '' ||", test: 'apps/web/test/math-find.test.ts' },
  { name: 'math inside a fenced block is drawn', file: `${WEB}/math/find.ts`, from: 'return [...fenced, ...inlineRanges(source, fenced)]', to: 'return [...inlineRanges(source, fenced)]', test: 'apps/web/test/math-find.test.ts' },
  { name: 'math inside an indented code block is drawn', file: `${WEB}/math/render.ts`, from: 'if (codeDepth > 0) return escapeHtml(piece.raw)', to: '', test: 'apps/web/test/markdown-math.test.ts' },
  { name: 'math in a link address is drawn', file: `${WEB}/math/render.ts`, from: "return match.replace(inTag, (_found, k: string) => escapeHtml(masked.pieces[Number(k)]?.raw ?? ''))", to: 'return match', test: 'apps/web/test/markdown-math.test.ts' },
  { name: 'a .pdf code span is not a button', file: `${WEB}/conversation/markdown.ts`, from: 'const html = linkPdfPaths(', to: 'const html = (', test: 'apps/web/test/markdown-math.test.ts' },
  { name: 'the math switch is ignored', file: `${WEB}/math/useMath.ts`, from: 'const wanted = math && MAY_HAVE_MATH.test(text)', to: 'const wanted = MAY_HAVE_MATH.test(text)', test: 'apps/web/test/writing-ui.test.tsx' },
  { name: 'a read of a file that is not a PDF opens the PDF tab', file: `${WEB}/conversation/derive.ts`, from: "return /\\.pdf$/i.test(summary.text) ? summary.text : null", to: 'return summary.text', test: 'apps/web/test/pdf-panel.test.tsx' },
  { name: 'the PDF reloads on the first sight of a change', file: `${WEB}/state/usePdfFiles.ts`, from: 'seen !== published && seen === previous', to: 'seen !== published', test: 'apps/web/test/pdf-panel.test.tsx' },
  { name: 'the engine stays changeable when the file names one', file: `${WEB}/components/LatexPanel.tsx`, from: "disabled={building || current.engineSource === 'magic-comment'}", to: 'disabled={building}', test: 'apps/web/test/writing-ui.test.tsx' },
  { name: 'a build folder that is a path is saved', file: `${WEB}/components/settings/WritingSettings.tsx`, from: 'if (draft !== null && !invalid && draft !== value)', to: 'if (draft !== null && draft !== value)', test: 'apps/web/test/writing-ui.test.tsx' },
  { name: 'Send to composer does nothing', file: `${WEB}/components/Composer.tsx`, from: 'if (quoted === null || quoted.nonce === quotedSeen.current) return', to: 'return', test: 'apps/web/test/writing-ui.test.tsx' },
  { name: 'the bundle puts PDF.js in the first chunk', file: `${WEB}/components/PdfPanel.tsx`, from: "const PdfViewerHost = lazyNamed(() => import('./PdfViewerHost.tsx'), 'PdfViewerHost')", to: "import { PdfViewerHost } from './PdfViewerHost.tsx'", test: 'apps/web/test/bundle-writing.test.ts' },
]

const root = resolve(import.meta.dirname, '../../../..')

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => b.test,
  test: (b) => {
    const run = spawnSync('npx', ['vitest', 'run', b.test], { cwd: root, encoding: 'utf8' })
    const line = /^\s*(?:×|✗|FAIL).*$/m.exec(run.stdout)?.[0]?.trim() ?? ''
    return { red: run.status === 1 && line !== '', line: line.slice(0, 200) }
  },
})

import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak } from '../../../../scripts/verify/breaks.ts'

interface Break extends BaseBreak {
  readonly test: string
}

const WEB = 'apps/web/src'
const FIND = `${WEB}/math/find.ts`
const FIND_TEST = 'apps/web/test/math-find.test.ts'
const MD_TEST = 'apps/web/test/markdown-math.test.ts'
const PLACES = 'apps/web/test/math-places.test.tsx'
const MACROS_TEST = 'apps/web/test/math-macros.test.ts'
const FENCE_TEST = 'apps/web/test/math-fence.test.tsx'
const RENDER = `${WEB}/math/render.ts`
const FAKE = 'packages/acp-fake-agent'

const BREAKS: readonly Break[] = [
  { name: 'a bare environment is not looked for', file: FIND, from: "} else if (next === 'b') {", to: '} else if (false as boolean) {', test: FIND_TEST },
  { name: 'a matrix inside a sentence is drawn as display math', file: FIND, from: '!INLINE_ENVS.includes(name) ||', to: '', test: FIND_TEST },
  { name: 'an environment closes at the first end tag of any depth', file: FIND, from: "depth += found[1] === 'begin' ? 1 : -1", to: 'depth -= 1', test: FIND_TEST },
  { name: 'an environment may reach across a blank line', file: FIND, from: 'const limit = blank === null ? region.length : blank.index', to: 'const limit = region.length', test: FIND_TEST },
  { name: 'every \\begin is taken as math, not only the known environments', file: FIND, from: "const ENV_BEGIN = new RegExp(`^\\\\\\\\begin\\\\{(${[...BLOCK_ENVS.map((name) => `${name}\\\\*?`), ...INLINE_ENVS].join('|')})\\\\}`)", to: 'const ENV_BEGIN = /^\\\\begin\\{([A-Za-z]+\\*?)\\}/', test: FIND_TEST },
  { name: 'an unclosed display delimiter is not held while streaming', file: FIND, from: 'if (!streaming || !canStillClose(source, bodyStart) || overlaps(code, start, source.length)) return false', to: 'if (true as boolean) return false', test: FIND_TEST },
  { name: 'a pending delimiter is held across a blank line', file: FIND, from: 'return source.length - from <= DISPLAY_LIMIT && !BLANK_LINE.test(source.slice(from))', to: 'return source.length - from <= DISPLAY_LIMIT', test: FIND_TEST },
  { name: 'a closing dollar at the end of the stream is taken before the next character is known', file: FIND, from: 'if (streaming && j + 1 === source.length) return -1', to: '', test: FIND_TEST },
  { name: 'an unclosed backtick does not shield math while streaming', file: FIND, from: 'if (streaming && blank === null) ranges.push([i, source.length])', to: '', test: FIND_TEST },
  { name: 'streaming is not passed to the masking step', file: `${WEB}/conversation/markdown.ts`, from: 'maskMath(source, streaming)', to: 'maskMath(source)', test: MD_TEST },
  { name: 'a block break is taken before a list marker', file: `${WEB}/conversation/markdown.ts`, from: ' && !LIST_MARKER.test(line)', to: '', test: MD_TEST },
  { name: 'a blank line inside a fenced block splits the message', file: `${WEB}/conversation/markdown.ts`, from: 'if (!fences.some(([from, to]) => lineStart > from && lineStart < to)) blank = true', to: 'blank = true', test: MD_TEST },
  { name: 'the message is not split into blocks', file: `${WEB}/components/Markdown.tsx`, from: 'useMemo(() => splitBlocks(text), [text])', to: 'useMemo(() => [text], [text])', test: PLACES },
  { name: 'a formula KaTeX rejects shows no error mark', file: `${WEB}/math/render.ts`, from: "className: `math ${kind} math-error`, html: escapeHtml(piece.raw), title: MATH_ERROR_TITLE", to: "className: `math ${kind}`, html: escapeHtml(piece.raw), title: undefined", test: MD_TEST },
  { name: 'a pending piece is drawn as a formula', file: `${WEB}/math/render.ts`, from: 'if (piece.pending) return', to: 'if (false as boolean) return', test: MD_TEST },
  { name: 'the source of a formula is not kept for copying', file: `${WEB}/math/render.ts`, from: 'data-math="${escapeHtml(piece.raw)}"', to: '', test: MD_TEST },
  { name: 'copy puts the rendered text on the clipboard', file: `${WEB}/math/copy.ts`, from: "if (raw !== null) return raw", to: "if (raw === null) return ''", test: PLACES },
  { name: 'copy does not widen a selection that lies inside one formula', file: `${WEB}/math/copy.ts`, from: 'if (first !== null) range.setStartBefore(first)', to: '', test: PLACES },
  { name: 'copy is not installed by the transcript', file: `${WEB}/components/Transcript.tsx`, from: '  useMathCopy()\n', to: '', test: PLACES },
  { name: 'the thinking text is shown without math', file: `${WEB}/components/ReasoningRow.tsx`, from: '<MathText text={text} streaming={streaming} />', to: '{text}', test: PLACES },
  { name: 'the thinking summary is cut inside a formula', file: `${WEB}/components/ReasoningRow.tsx`, from: '(piece) => piece.start < SUMMARY_CHARS && piece.end > SUMMARY_CHARS', to: '() => false', test: PLACES },
  { name: 'the thinking summary does not know the row is streaming', file: `${WEB}/components/ReasoningRow.tsx`, from: 'summary={<MathText text={summarize(flat)} streaming={streaming} inline />}', to: 'summary={<MathText text={summarize(flat)} inline />}', test: PLACES },
  { name: 'a plan entry is shown without math', file: `${WEB}/components/PlanRow.tsx`, from: '<MathText text={entry.content} inline />', to: '{entry.content}', test: PLACES },
  { name: 'display math in a plan entry takes its own line', file: `${WEB}/components/PlanRow.tsx`, from: '<MathText text={entry.content} inline />', to: '<MathText text={entry.content} />', test: PLACES },
  { name: 'the stylesheet does not restart the equation numbers', file: `${WEB}/math/math.css`, from: '.math-scope { counter-reset: katexEqnNo; }\n', to: '', test: PLACES },
  { name: 'pipe tables are not drawn as tables', file: `${WEB}/conversation/markdown.ts`, from: 'extensions: [gfmTable()], htmlExtensions: [gfmTableHtml()]', to: 'extensions: [], htmlExtensions: []', test: MD_TEST },
  { name: 'a message does not take the equation-number scope', file: `${WEB}/components/Markdown.tsx`, from: "className={cx(styles['md'], 'math-scope')}", to: "className={styles['md']}", test: PLACES },
  { name: 'a thinking text does not take the equation-number scope', file: `${WEB}/components/ReasoningRow.tsx`, from: "cx(styles['output'], 'math-scope')", to: "styles['output']", test: PLACES },
  { name: '\\label breaks the formula', file: `${WEB}/math/macros.ts`, from: "'\\\\label': ignoreArgument,", to: '', test: MACROS_TEST },
  { name: '\\eqref loses its parentheses', file: `${WEB}/math/macros.ts`, from: "'\\\\eqref': reference('(', ')'),", to: "'\\\\eqref': reference('', ''),", test: MACROS_TEST },
  { name: 'multline is not renamed to an environment KaTeX has', file: `${WEB}/math/macros.ts`, from: "{ multline: 'gathered', flalign: 'align', eqnarray: 'align' }", to: '{}', test: MACROS_TEST },
  { name: 'a latex or tex fence is not drawn, only math', file: FIND, from: "new Set(['math', 'latex', 'tex'])", to: "new Set(['math'])", test: FENCE_TEST },
  { name: 'the language of a fence is matched with its case', file: FIND, from: "?.toLowerCase() ?? ''", to: "?.trim() ?? ''", test: FENCE_TEST },
  { name: 'a full document is drawn when text comes before a formula (preamble, section, prose)', file: FIND, from: "if (!piece.display || body.slice(at, piece.start).trim() !== '') return null", to: 'if (!piece.display) return null', test: FENCE_TEST },
  { name: 'a full document is drawn when text comes after the last formula', file: FIND, from: "return pieces.length > 0 && body.slice(at).trim() === '' ? pieces.map((piece) => piece.tex) : null", to: 'return pieces.length > 0 ? pieces.map((piece) => piece.tex) : null', test: FENCE_TEST },
  { name: 'a latex fence with inline math only is drawn as display math', file: FIND, from: 'if (!piece.display || body.slice', to: 'if (body.slice', test: FENCE_TEST },
  { name: 'an unclosed fence is drawn', file: FIND, from: 'if (!fence.closed || !fence.flush', to: 'if (!fence.flush', test: FENCE_TEST },
  { name: 'a fence inside a list item or a quote is drawn', file: FIND, from: '!fence.flush || !FENCE_LANGUAGES', to: '!FENCE_LANGUAGES', test: FENCE_TEST },
  { name: 'a fence is drawn before its closing line is complete while streaming', file: FIND, from: ' || (streaming && !fence.terminated)', to: '', test: FENCE_TEST },
  { name: 'an empty math fence is drawn', file: FIND, from: "if (body === '' || body.length > DISPLAY_LIMIT) continue", to: 'if (body.length > DISPLAY_LIMIT) continue', test: FENCE_TEST },
  { name: 'a fence body of any length is drawn', file: FIND, from: "if (body === '' || body.length > DISPLAY_LIMIT) continue", to: "if (body === '') continue", test: FENCE_TEST },
  { name: 'the fence languages are not looked for by the quick test', file: FIND, from: '|^(?:`{3,}|~{3,})[ \\t]*(?:math|latex|tex)\\b/im', to: '/', test: FENCE_TEST },
  { name: 'findMath cannot leave fences out', file: FIND, from: 'return fences ? [...bare, ...findFenceMath(source, streaming)]', to: 'return true ? [...bare, ...findFenceMath(source, streaming)]', test: FENCE_TEST },
  { name: 'a fence KaTeX cannot draw is drawn anyway', file: RENDER, from: 'piece.fence === null || piece.fence.every((tex) => render(tex, true) !== null)', to: 'true', test: FENCE_TEST },
  { name: 'the masking step does not drop a fence the renderer rejects', file: RENDER, from: 'filter((piece) => render === null || canDraw(piece, render))', to: 'filter(() => true)', test: FENCE_TEST },
  { name: 'the markdown step does not tell the masking step which renderer it has', file: `${WEB}/conversation/markdown.ts`, from: 'maskMath(source, streaming, math)', to: 'maskMath(source, streaming)', test: FENCE_TEST },
  { name: 'a drawn fence shares its paragraph with the text around it', file: RENDER, from: "const gap = piece.fence === null ? '' : '\\n\\n'", to: "const gap = ''", test: FENCE_TEST },
  { name: 'the source of a fence is not escaped', file: RENDER, from: '<code class="math-fence-source">${escapeHtml(piece.tex)}</code>', to: '<code class="math-fence-source">${piece.tex}</code>', test: FENCE_TEST },
  { name: 'a drawn fence has no copy button', file: RENDER, from: '${toggle}${copy}', to: '${toggle}', test: FENCE_TEST },
  { name: 'a fence in a one-line summary is drawn', file: `${WEB}/components/MathText.tsx`, from: '(inline ? piece.fence === null : canDraw(piece, render))', to: 'canDraw(piece, render)', test: FENCE_TEST },
  { name: 'a fence the renderer rejects is drawn in a bubble', file: `${WEB}/components/MathText.tsx`, from: '(inline ? piece.fence === null : canDraw(piece, render))', to: '(inline ? piece.fence === null : true)', test: FENCE_TEST },
  { name: 'the toggle never goes back to the formula', file: `${WEB}/math/fences.ts`, from: "const showSource = fence.getAttribute('data-view') !== 'source'", to: 'const showSource = true', test: FENCE_TEST },
  { name: 'Copy puts the whole markdown fence on the clipboard', file: `${WEB}/math/fences.ts`, from: "fence.querySelector('.math-fence-source')?.textContent ?? ''", to: "fence.getAttribute('data-math') ?? ''", test: FENCE_TEST },
  { name: 'the transcript does not install the fence buttons', file: `${WEB}/components/Transcript.tsx`, from: '  useMathFences()\n', to: '', test: FENCE_TEST },
  { name: 'the fake agent ignores the chunk size of stream-chunks', file: `${FAKE}/src/agent.ts`, from: 'at += size', to: 'at += 1', test: `${FAKE}/test/agent.test.ts` },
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

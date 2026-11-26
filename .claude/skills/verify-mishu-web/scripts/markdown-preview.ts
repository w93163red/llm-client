import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { png } from '../../../../scripts/verify/png.ts'
import type { Pixel } from '../../../../scripts/verify/png.ts'

export const PANEL = '[data-testid="markdown-panel"]'
export const PAGE = '[data-testid="markdown-page"]'
export const DOC = '[data-testid="markdown-doc"]'
export const FILE = '[data-testid="markdown-file"]'
export const TAB = '[data-testid="panel-tab-markdown"]'

export const HEADING = 'Mishu Notes'
export const EDITED_HEADING = 'Mishu Notes, edited live'
export const ADDED_HEADING = 'Added live'
export const SCRIPT_LINE = '<script>window.__markdownPwned = 1</script>'
export const TARGET_HEADING = 'Section 12'

const FILLER_SECTIONS = 24

const chart: Pixel = (x, y) => {
  const bars = [0.35, 0.6, 0.45, 0.85, 0.7]
  const bar = Math.floor(x / 48)
  const inBar = bars[bar] !== undefined && x % 48 >= 8 && x % 48 < 40 && y >= 120 * (1 - (bars[bar] ?? 0))
  return inBar ? [37, 99, 235] : [226, 232, 240]
}

function matrix(): string[] {
  const columns = Array.from({ length: 16 }, (_, index) => String.fromCharCode(97 + index))
  const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`
  return [row(columns), row(columns.map(() => '---')), row(columns.map((_, index) => String(index)))]
}

function readme(): string {
  const filler = Array.from({ length: FILLER_SECTIONS }, (_, index) => `## Section ${String(index + 1)}\n\nParagraph ${String(index + 1)} of the long file. It exists so that the page scrolls and the scroll position can be checked across an edit.\n`).join('\n')
  return [
    `# ${HEADING}`,
    '',
    'Read [next](docs/next.md), visit [the web](https://example.com/mishu) or [jump](#section-12).',
    '',
    '## Results',
    '',
    '| Run | Score | Note |',
    '| --- | ----- | ---- |',
    '| alpha | 0.91 | first pass |',
    '| beta | 0.87 | second pass with a deliberately long note that makes this table wider than a narrow panel can show at once |',
    '',
    '```python',
    'def score(run):',
    '    return run.hits / run.total',
    '```',
    '',
    'Inline math $a^2 + b^2 = c^2$ sits in a sentence, and display math follows.',
    '',
    '$$\\int_0^1 x^2 \\, dx = \\frac{1}{3}$$',
    '',
    '![chart](img/chart.png)',
    '',
    SCRIPT_LINE,
    '',
    '## Matrix',
    '',
    ...matrix(),
    '',
    filler,
  ].join('\n')
}

export interface MarkdownFixture {
  readonly folder: string
  readonly empty: string
  readonly readme: string
  readonly next: string
}

export function writeFixture(scratch: string): MarkdownFixture {
  const folder = join(scratch, 'markdown-session')
  const empty = join(scratch, 'markdown-empty')
  rmSync(folder, { recursive: true, force: true })
  rmSync(empty, { recursive: true, force: true })
  mkdirSync(join(folder, 'docs'), { recursive: true })
  mkdirSync(join(folder, 'img'), { recursive: true })
  mkdirSync(empty, { recursive: true })
  const next = join(folder, 'docs', 'next.md')
  const main = join(folder, 'README.md')
  writeFileSync(join(folder, 'img', 'chart.png'), png(240, 120, chart))
  writeFileSync(join(folder, '.gitignore'), 'ignored.md\n')
  writeFileSync(join(folder, 'ignored.md'), '# Ignored\n')
  writeFileSync(next, '# Next page\n\nThis is the second document. Go [back](../README.md).\n')
  writeFileSync(main, readme())
  const now = Date.now() / 1000
  utimesSync(next, now - 60, now - 60)
  utimesSync(main, now, now)
  return { folder, empty, readme: main, next }
}

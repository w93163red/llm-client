import { readFileSync } from 'node:fs'
import { decodePng } from '../../../../scripts/verify/png.ts'
import type { Page } from './cdp.ts'
import type { ScenarioContext } from './scenario.ts'

export const NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', dsh: 'DeepSeek Harness', pi: 'Pi', fake: 'Fake agent' }

export interface Mark {
  readonly agent: string
  readonly label: string | null
  readonly width: number
  readonly height: number
  readonly text: string
  readonly fill: string
  readonly left: number
  readonly top: number
}

const MARKS_IN = (selector: string) => `[...document.querySelectorAll(${JSON.stringify(selector)})].flatMap((place) => [...place.querySelectorAll('svg[role="img"][data-agent]')].map((svg) => {
  const box = svg.getBoundingClientRect()
  return { agent: svg.dataset.agent, label: svg.getAttribute('aria-label'), width: box.width, height: box.height, text: svg.textContent, fill: getComputedStyle(svg.querySelector('path')).fill, left: box.left, top: box.top }
}))`

export const marksIn = (page: Page, selector: string) => page.eval<Mark[]>(MARKS_IN(selector))

export function wellFormed(check: ScenarioContext['check'], place: string, found: readonly Mark[], size: number): void {
  check(`${place}: shows at least one mark`, found.length > 0, found.length)
  check(`${place}: every mark is a ${String(size)}px image named after its agent`, found.every((m) => m.width === size && m.height === size && m.label === NAMES[m.agent]), found)
  check(`${place}: no mark carries a letter`, found.every((m) => m.text === ''), found)
  check(`${place}: every mark is filled`, found.every((m) => m.fill !== 'none' && m.fill !== 'rgba(0, 0, 0, 0)'), found)
}

const MIN_INK = 0.08
const MAX_INK = 0.85
const INK_STEP = 90
const MARK_PIXELS = 16

export function checkInk(check: ScenarioContext['check'], label: string, image: string, marks: readonly Mark[]): void {
  const raster = decodePng(readFileSync(image))
  for (const mark of marks) {
    const x0 = Math.round(mark.left)
    const y0 = Math.round(mark.top)
    const background = raster.pixel(x0 - 3, y0 + MARK_PIXELS / 2)
    let ink = 0
    for (let y = y0; y < y0 + MARK_PIXELS; y++) {
      for (let x = x0; x < x0 + MARK_PIXELS; x++) {
        const p = raster.pixel(x, y)
        if (Math.abs(p[0] - background[0]) + Math.abs(p[1] - background[1]) + Math.abs(p[2] - background[2]) >= INK_STEP) ink += 1
      }
    }
    const ratio = ink / (MARK_PIXELS * MARK_PIXELS)
    check(`${label} ${NAMES[mark.agent] ?? mark.agent}: the 16px mark is neither blank nor a blob (ink ${ratio.toFixed(2)})`, ratio >= MIN_INK && ratio <= MAX_INK, ratio)
  }
}

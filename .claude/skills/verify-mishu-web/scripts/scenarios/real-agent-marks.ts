import { join } from 'node:path'
import { checkInk, marksIn, wellFormed } from '../marks.ts'
import { gate, openNewSessionSettings, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-agent-marks needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const dir = join(info.scratch, 'real-agent-marks')

  for (const theme of ['light', 'dark'] as const) {
    await page.goto(`${base}?theme=${theme}#/new`)
    await page.waitForSelector('[data-testid="new-session"]')
    await page.waitFor('document.querySelector("[data-testid=session-settings]").textContent.trim() !== "No agent available"')
    await openNewSessionSettings(page)
    await page.click('[data-testid="agent-picker"]')
    await page.waitForSelector('[data-testid^="agent-option-"]')
    const options = await marksIn(page, '[data-testid^="agent-option-"]')
    wellFormed(check, `${theme} agent menu`, options, 16)
    check(`${theme} agent menu: the fake agent has a mark`, options.some((m) => m.agent === 'fake'), options.map((m) => m.agent))
    const shapes = await page.eval<string[]>(`[...document.querySelectorAll('[data-testid^="agent-option-"] svg[role="img"] path')].map((p) => p.getAttribute('d'))`)
    check(`${theme} agent menu: the marks differ in shape`, new Set(shapes).size === options.length, shapes.length)
    await shot(`agent-menu-${theme}`)
    checkInk(check, theme, join(dir, `agent-menu-${theme}.png`), options)
  }

  const session = await startFakeSession({ page, base, run: info, message: 'marks' })
  for (const theme of ['light', 'dark'] as const) {
    await page.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
    await gate({ page, check }, `${theme}: the session is shown`, `document.querySelector('[data-testid="agent-chip"]') !== null`)
    const header = await marksIn(page, '[data-testid="agent-chip"]')
    wellFormed(check, `${theme} header of ${session.title}`, header, 16)
    check(`${theme} header: the chip reads Fake agent with the fake mark`, header.length === 1 && header[0]?.agent === 'fake' && (await page.text('[data-testid="agent-chip"]')) === 'Fake agent')
    wellFormed(check, `${theme} session row`, await marksIn(page, '[data-testid="session-row"]'), 16)
    wellFormed(check, `${theme} composer`, await marksIn(page, '[data-testid="composer"]'), 16)
    await shot(`session-${theme}`)
  }
}

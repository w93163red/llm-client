import { join } from 'node:path'
import { checkInk, marksIn, wellFormed } from '../marks.ts'
import { gate, mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const dir = join(info.scratch, 'agent-marks')
  const marks = (selector: string) => marksIn(page, selector)
  const wellFormedHere = (place: string, found: Parameters<typeof wellFormed>[2], size: number) => { wellFormed(check, place, found, size) }

  for (const theme of ['light', 'dark'] as const) {
    await page.goto(mockUrl(base, `&theme=${theme}`, '#/sessions/s-fix-flaky'))
    await gate({ page, check }, `${theme}: the session opens`, 'document.querySelector("[data-testid=agent-chip]") !== null && document.querySelector("[data-testid=tool-row]") !== null')
    if ((await page.count('button[aria-label="Show sidebar"]')) > 0) await page.click('button[aria-label="Show sidebar"]')
    await page.waitForSelector('[data-testid="session-row"]')
    const rows = await marks('[data-testid="session-row"]')
    wellFormedHere(`${theme} session row`, rows, 16)
    check(`${theme} session row: Claude Code, Codex and OpenCode each have their own mark`, ['claude', 'codex', 'opencode'].every((id) => rows.some((m) => m.agent === id)), rows.map((m) => m.agent))
    wellFormedHere(`${theme} Active list`, await marks('[data-testid="active-row"]'), 13)
    const header = await marks('[data-testid="agent-chip"]')
    wellFormedHere(`${theme} header`, header, 16)
    check(`${theme} header: the chip reads Claude Code with the Claude mark`, header.length === 1 && header[0]?.agent === 'claude' && (await page.text('[data-testid="agent-chip"]')) === 'Claude Code')
    wellFormedHere(`${theme} composer`, await marks('[data-testid="composer"]'), 16)
    wellFormedHere(`${theme} tool row of a delegated task`, await marks('[data-testid="tool-row"]'), 13)
    await shot(`chat-${theme}`)

    await page.click('[data-testid="child-chip"]')
    await page.waitForSelector('[data-testid="tasks-view"]')
    wellFormedHere(`${theme} Tasks tab`, await marks('[data-testid="tasks-view"]'), 13)
    await shot(`tasks-${theme}`)
    await page.click('[data-testid="panel-tab-messages"]')
    await page.waitForSelector('[data-testid="messages-view"]')
    wellFormedHere(`${theme} Messages tab`, await marks('[data-testid="messages-view"]'), 13)
    await shot(`messages-${theme}`)

    await page.goto(mockUrl(base, `&theme=${theme}`, '#/sessions/s-tracing'))
    await page.waitForSelector('[data-testid="approval-card"]')
    wellFormedHere(`${theme} approval card`, await marks('[data-testid="approval-card"]'), 16)
    await shot(`approval-${theme}`)

    await page.goto(mockUrl(base, `&theme=${theme}`, '#/sessions/s-ci'))
    await page.waitForSelector('[data-testid="parent-link"]')
    wellFormedHere(`${theme} header of a delegated session`, await marks('[data-testid="parent-link"]'), 13)
    await shot(`child-header-${theme}`)

    await page.goto(mockUrl(base, `&theme=${theme}`, '#/new'))
    await page.waitForSelector('[data-testid="session-settings"]')
    wellFormedHere(`${theme} new-session bar`, await marks('[data-testid="session-settings"]'), 16)
    await page.click('[data-testid="session-settings"]')
    await page.waitForSelector('[data-testid="agent-picker"]')
    await page.click('[data-testid="agent-picker"]')
    await page.waitForSelector('[data-testid^="agent-option-"]')
    await page.waitStill('[data-testid="agent-option-pi"]')
    const options = await marks('[data-testid^="agent-option-"]')
    wellFormedHere(`${theme} agent menu`, options, 16)
    check(`${theme} agent menu: one mark per listed agent`, options.length === (await page.count('[data-testid^="agent-option-"]')), options.length)
    const shapes = await page.eval<string[]>(`[...document.querySelectorAll('[data-testid^="agent-option-"] svg[role="img"] path')].map((p) => p.getAttribute('d'))`)
    check(`${theme} agent menu: the marks differ in shape`, new Set(shapes).size === options.length, shapes.length)
    await shot(`agent-menu-${theme}`)

    checkInk(check, theme, join(dir, `agent-menu-${theme}.png`), options)
    check(`${theme} agent menu: Pi is listed with its own mark, named Pi`, await page.eval<boolean>(`(() => { const row = document.querySelector('[data-testid="agent-option-pi"]'); return row !== null && row.querySelector('svg[role="img"][data-agent="pi"][aria-label="Pi"]') !== null })()`))

    await page.click('[data-testid="agent-option-pi"]')
    await page.waitForSelector('[data-testid="agent-current"]')
    check(`${theme} new-session bar: choosing Pi shows Pi with its mark and offers to ask before edits`, (await page.text('[data-testid="agent-current"]')) === 'Pi' && (await page.count('[data-testid="agent-picker"] svg[data-agent="pi"]')) === 1 && (await page.count('[data-testid="strict-toggle"]')) === 1)
    await shot(`agent-pi-${theme}`)
  }

  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-fix-flaky'))
  await page.waitForSelector('[data-testid="rail-settings"]')
  await page.click('[data-testid="rail-settings"]')
  await page.waitForSelector('nav[aria-label="Settings pages"] a[href="#/settings/skills"]')
  await page.click('nav[aria-label="Settings pages"] a[href="#/settings/skills"]')
  await page.waitForSelector('[data-testid="skill-row"]')
  wellFormedHere('Skills settings', await marks('[data-testid="settings"]'), 13)
  await page.eval('document.querySelector("[data-testid=skill-row]").scrollIntoView({ block: "center" })')
  await shot('skills-settings')
}

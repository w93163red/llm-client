import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light'))
  await page.waitForSelector('[data-testid="session-row"]')
  await page.waitFor('document.querySelector("[data-testid=transcript]")?.textContent.includes("Root cause")')

  check('left rail has the five entries', JSON.stringify(await page.eval('[...document.querySelectorAll("nav[aria-label=App] button")].map((b) => b.getAttribute("aria-label")).filter((l) => !l.startsWith("Theme"))')) === JSON.stringify(['Chat', 'Search', 'Plugins', 'Terminal', 'Settings']))
  check('sidebar brand reads Mishu', (await page.text('aside[aria-label=Sessions]'))?.includes('Mishu') === true)
  const folders = await page.texts('[data-testid="folder-group"] button[aria-expanded]')
  check('folders are grouped by working folder', folders.some((f) => f.startsWith('relay-sdk')) && folders.some((f) => f.startsWith('docs-site')), folders)
  const chip = await page.texts('[data-testid="child-chip"]')
  check('the parent row carries a child-count chip of 3 and no nested rows', chip.length === 1 && chip[0] === '3', chip)
  check('the sidebar omits the Agent bridge status row', (await page.count('[data-testid="bridge-widget"]')) === 0)
  check('header has no duplicate New session button', (await page.count('main > header button[aria-label="New session"]')) === 0)
  check('header crumbs show folder and session title', (await page.text('header'))?.includes('relay-sdk/Fix flaky retry test') === true)
  check('header has the agent chip with the Claude mark and no letter', (await page.text('[data-testid="agent-chip"]')) === 'Claude Code' && (await page.count('[data-testid="agent-chip"] svg[role="img"][data-agent="claude"]')) === 1)
  check('composer shows context meter and one settings control that names the model', (await page.text('[data-testid="context-meter"]')) === 'Context 14%' && (await page.text('[data-testid="config-settings"]'))?.startsWith('claude-opus-5-5') === true)
  check('the composer shows no other option control until the settings open', (await page.count('[data-testid^="config-row-"]')) === 0 && (await page.count('[data-testid="config-settings"]')) === 1)
  await shot('chat-light')

  const sidebarEntry = await page.eval<{ shown: boolean; opacity: string; label: string }>(`(() => {
    const button = [...document.querySelectorAll('aside[aria-label=Sessions] button')].find((b) => b.textContent.trim() === 'New session')
    if (button === undefined) return { shown: false, opacity: '', label: '' }
    const rect = button.getBoundingClientRect()
    return { shown: rect.width > 0 && rect.height > 0 && !button.matches(':hover'), opacity: getComputedStyle(button).opacity, label: button.textContent.trim() }
  })()`)
  check('the sidebar has a New session row that is visible without hovering', sidebarEntry.shown && sidebarEntry.opacity === '1', sidebarEntry)
  await page.click('aside[aria-label=Sessions] button:has(> svg.lucide-square-pen)')
  await page.waitForSelector('[data-testid="new-session"]')
  check('the sidebar New session row opens the new-session screen at #/new', await page.eval<string>('location.hash') === '#/new')
  check('the sidebar New session row is marked current while drafting', await page.count('aside[aria-label=Sessions] button[aria-current="page"]') === 1)
  await page.click('button[aria-label="Hide sidebar"]')
  await page.waitForSelector('main > header button[aria-label="Show sidebar"]')
  check('with the sidebar hidden the header has a New session button', await page.count('main > header button[aria-label="New session"]') === 1)
  await page.click('main > header button[aria-label="Show sidebar"]')
  await page.waitForSelector('aside[aria-label=Sessions]')
  await page.click('[data-testid="session-row"]')
  await page.waitFor('document.querySelector("[data-testid=transcript]") !== null')
  await page.click('button[aria-label="Hide sidebar"]')
  await page.click('main > header button[aria-label="New session"]')
  await page.waitForSelector('[data-testid="new-session"]')
  check('the header New session button opens the new-session screen', await page.eval<string>('location.hash') === '#/new')
  await shot('header-new-session')
  await page.click('main > header button[aria-label="Show sidebar"]')
  await page.waitForSelector('aside[aria-label=Sessions]')

  const newSession = 'button[aria-label="New session in docs-site"]'
  const group = `[data-testid="folder-group"]:has(${newSession})`
  const folder = `${group} button[aria-expanded]`
  const session = `${group} [data-testid="session-row"]`
  const hover = async (selector: string) => {
    const position = await page.eval<{ x: number; y: number }>(`(() => {
      const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
      return { x: rect.left + 35, y: rect.top + rect.height / 2 }
    })()`)
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position })
    await page.waitFor(`document.querySelector(${JSON.stringify(selector)}).matches(':hover')`)
  }

  await hover(session)
  const sessionFill = await page.eval<string>(`getComputedStyle(document.querySelector(${JSON.stringify(session)})).backgroundColor`)
  await hover(folder)
  const directory = await page.eval<{ fill: string; coversActions: boolean; matchesSession: boolean }>(`(() => {
    const row = document.querySelector(${JSON.stringify(folder)}).parentElement
    const session = document.querySelector(${JSON.stringify(session)})
    const bounds = row.getBoundingClientRect()
    const sessionBounds = session.getBoundingClientRect()
    const actions = [...row.querySelectorAll('button')].slice(1)
    return {
      fill: getComputedStyle(row).backgroundColor,
      coversActions: actions.length === 2 && actions.every((button) => button.getBoundingClientRect().right <= bounds.right),
      matchesSession: bounds.left === sessionBounds.left && bounds.right === sessionBounds.right &&
        bounds.height === sessionBounds.height && getComputedStyle(row).borderRadius === getComputedStyle(session).borderRadius
    }
  })()`)
  check('the full directory row highlights through both actions, using the same bounds and fill as a session row',
    directory.fill === sessionFill && sessionFill !== 'rgba(0, 0, 0, 0)' && directory.coversActions && directory.matchesSession,
    { directory, sessionFill })
  await shot('folder-hover')

  await page.click(newSession)
  await page.waitForSelector('[data-testid="folder-trigger"][title$="/docs-site"]')
  check('a folder button opens a new session in that folder', await page.count('[data-testid="new-session"]') === 1)

  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false })
  try {
    await page.goto(mockUrl(base, '&theme=light'))
    await page.waitFor('document.querySelector("[data-sidebar-overlay]") !== null && innerWidth === 360')
    await page.click(newSession)
    await page.waitForSelector('[data-testid="folder-trigger"][title$="/docs-site"]')
    check('the folder action at 360 px opens the draft and closes the sidebar overlay', await page.count('main > header button[aria-label="Show sidebar"]') === 1)
    await shot('new-session-narrow')
  } finally {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  }
}

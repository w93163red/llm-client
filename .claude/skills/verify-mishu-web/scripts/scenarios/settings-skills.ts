import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-fix-flaky'))
  await page.waitForSelector('[data-testid="review-row"]')
  const row = (await page.text('[data-testid="review-row"]')) ?? ''
  check('the transcript shows the review event as "Skill review: patched <skill>"', row === 'Skill review: patched rebuild-app-from-spec-document', row)
  const order = await page.eval<string[]>(
    `[...document.querySelectorAll('[data-testid="user-bubble"], [data-testid="review-row"]')].map((e) => e.dataset.testid === 'review-row' ? 'review' : 'user')`,
  )
  check('the row sits between the two turns', order.join(',') === 'user,review,user', order)
  await page.eval('document.querySelector("[data-testid=review-row]").scrollIntoView({ block: "center" })')
  await shot('transcript-row')

  await page.click('[data-testid="rail-settings"]')
  await page.waitForSelector('[data-testid="settings"]')
  check('the rail Settings button opens a dialog named Settings', (await page.eval<string>('(() => { const dialog = document.querySelector("[role=dialog]"); return document.getElementById(dialog.getAttribute("aria-labelledby")).textContent })()')) === 'Settings')
  const nav = await page.texts('nav[aria-label="Settings pages"] a')
  check('the nav lists General, then what plugins contribute: Skills', nav.join(',') === 'General,Skills', nav)
  await page.click('nav[aria-label="Settings pages"] a[href="#/settings/skills"]')
  await page.waitForSelector('[data-testid="skill-row"]')
  const controls = await page.eval<string[]>(`[...document.querySelectorAll('[data-testid="settings"] [role="switch"], [data-testid="settings"] input[type="text"], [data-testid="settings"] [role="radio"]')].map((e) => e.getAttribute('aria-label') ?? e.textContent)`)
  for (const label of ['Review the skill library during sessions', 'Tool calls before a review', 'Inline', 'Background fork', 'Also review subagent sessions']) {
    check(`the page has the control "${label}"`, controls.includes(label), controls)
  }
  check('the review log lists three reviews', (await page.count('[data-testid="review-entry"]')) === 3)
  check('the skill table lists ten skills: five of the library and five pulled from sources', (await page.count('[data-testid="skill-row"]')) === 10)
  const adopted = (await page.text('[data-testid="skill-adopted"]')) ?? ''
  check('an adopted skill shows the real folder it came from', adopted.includes('Adopted from ') && adopted.includes('.zcode/skills/paper-writing'), adopted)
  check('a skill the user registry sets says so and its auto-update switch is locked', (await page.text('[data-testid="skill-registry"]')) === 'Set in your registry' && (await page.eval<boolean>('document.querySelector(\'[aria-label="Auto-update paper-writing"]\').disabled')))
  await page.type('input[aria-label="Skill folder path"]', '/home/demo/.zcode/skills/research-paper-writing')
  await page.click('form:has(input[aria-label="Skill folder path"]) button[type="submit"]')
  await page.waitFor('document.querySelector(\'[data-testid="skill-row"][data-skill="research-paper-writing"]\') !== null')
  check('adopting a folder by path adds it to the table with its path', ((await page.text('[data-testid="skill-row"][data-skill="research-paper-writing"] [data-testid="skill-adopted"]')) ?? '').includes('/home/demo/.zcode/skills/research-paper-writing'))
  await page.eval('document.querySelector(\'[data-testid="snapshots"]\').scrollIntoView({ block: "center" })')
  await shot('adopted-and-copies')
  await page.click('[data-testid="snapshot-row"] button[aria-label^="Restore paper-writing"]')
  check('Restore asks first', (await page.count('[data-testid="snapshot-row"] button')) === 2)
  await page.eval('[...document.querySelectorAll(\'[data-testid="snapshot-row"] button\')].find((b) => b.textContent === "Restore now").click()')
  await page.waitFor('document.querySelectorAll(\'[data-testid="snapshot-row"]\').length === 2')
  check('restoring keeps what was there as a new copy', true)
  await page.click('[role="radio"]:nth-of-type(2)')
  await page.waitFor('document.querySelector(\'[aria-label="Wait until idle"]\') !== null')
  check('choosing Background fork reveals Wait until idle', true)
  await shot('settings-light')

  await page.goto(mockUrl(base, '&theme=dark', '#/settings/skills/dotfiles'))
  await page.waitFor('document.querySelector(\'[data-testid="skill-row"][data-focused="true"]\')?.dataset.skill === "dotfiles"')
  check('a settings link with a skill name marks that skill row', true)
  await shot('settings-dark')
  await page.click('button[aria-label="Close"]')
  await page.waitFor('document.querySelector("[data-testid=settings]") === null')
  check('Close returns to the app', true)
}

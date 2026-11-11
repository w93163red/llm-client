import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light'))
  await page.waitForSelector('[data-testid="working-row"]')
  const working = await page.text('[data-testid="working-row"]')
  check('working row names the agent, elapsed time and background shells', /^Claude Code is working, \d+m \d+s1 shell in background$/.test(working ?? ''), working)
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.includes("stress loop is still going"))', 15000)
  check('assistant text streamed in as markdown with inline code', (await page.count('[data-testid="assistant-text"] code')) >= 2)
  check('tool rows exist, one per call', (await page.count('[data-testid="tool-row"]')) === 8, await page.count('[data-testid="tool-row"]'))

  await page.click('button[aria-label="New session"]')
  await page.waitForSelector('[data-testid="new-session"]')
  await page.type('textarea[aria-label="Message"]', 'say hi from the verifier')
  await shot('typed')
  await page.waitFor('!document.querySelector("[data-testid=start-button]").disabled')
  await page.click('[data-testid="start-button"]')
  await page.waitFor('location.hash.startsWith("#/sessions/s-new-")')
  await page.waitForSelector('[data-testid="composer"]')
  await page.waitFor('document.querySelector("[data-testid=user-bubble]")?.textContent === "say hi from the verifier"')
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent.includes("scripted reply from the mock backend")', 15000)
  check('the sent message shows as a user bubble', (await page.text('[data-testid="user-bubble"]')) === 'say hi from the verifier')
  check('a reply streamed back', (await page.text('[data-testid="assistant-text"]'))?.includes('You asked: "say hi from the verifier"') === true)
  await shot('reply')
}

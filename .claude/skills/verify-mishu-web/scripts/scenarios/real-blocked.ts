import { activeChildrenOf, directive, sendInComposer, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const TITLE = `lead-blocked-${String(Date.now() % 1_000_000)}`

export const run: Scenario = async (context) => {
  const { page, base, run: info, shot, check } = context
  if (info.mode === 'mock') throw new Error('real-blocked needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const parent = await startFakeSession({ page, base, run: info, message: TITLE })

  await sendInComposer(page, directive('assign', { agent: 'fake', prompt: 'edit notes.txt please' }))
  await page.waitFor(`[...document.querySelectorAll('[data-testid="active-row"]')].some((r) => r.dataset.group === "needs-you" && r.textContent.includes("from ${TITLE}"))`, 15000)
  const [child] = await activeChildrenOf(page, TITLE)
  const childId = child?.id ?? ''
  check('the child waiting for approval is in the Active list as needs-you', child?.group === 'needs-you' && child.text.includes('needs you'), child)

  await sendInComposer(page, directive('send_message', { to: childId, message: 'after approval' }))
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.startsWith("tool send_message returned: Message"))', 20000)
  await page.waitForSelector('[data-testid="panel-tab-messages"]', 15000)
  await page.click('[data-testid="panel-tab-messages"]')
  await page.waitForSelector('[data-testid="message-row"][data-state="blocked"]', 15000)
  const blocked = (await page.text('[data-testid="message-row"][data-state="blocked"]')) ?? ''
  check('the message is blocked while the receiver waits on the user', blocked.includes('after approval') && blocked.includes('Held while Assignment: edit notes.txt please waits for your approval'), blocked)
  await shot('blocked')

  await page.click(`[data-testid="active-row"][data-session-id="${childId}"]`)
  await page.waitForSelector('[data-testid="approval-card"]', 15000)
  check('the approval stays on the child: no code path answers it from the message', (await page.count('[data-testid="approval-card"]')) === 1)
  await page.click('[data-testid="permission-allow_once"]')
  await page.waitFor('document.querySelector("[data-testid=approval-card]") === null', 15000)

  await page.goto(`${base}?theme=light#/sessions/${parent.id}`)
  await page.waitForSelector('[data-testid="panel-tab-messages"]')
  await page.waitForSelector('[data-testid="panel-tab-messages"]', 15000)
  await page.click('[data-testid="panel-tab-messages"]')
  await page.waitFor('[...document.querySelectorAll("[data-testid=message-row]")].some((r) => r.textContent.includes("after approval") && r.dataset.state === "delivered")', 30000)
  check('after the user answers the child, the blocked message is delivered', true)
  await shot('delivered-after-approval')
}

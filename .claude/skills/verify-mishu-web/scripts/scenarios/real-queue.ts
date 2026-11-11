import { activeChildrenOf, directive, inBothThemes, sendInComposer, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const TITLE = `lead-queue-${String(Date.now() % 1_000_000)}`

export const run: Scenario = async (context) => {
  const { page, base, run: info, check } = context
  if (info.mode === 'mock') throw new Error('real-queue needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await startFakeSession({ page, base, run: info, message: TITLE })

  await sendInComposer(page, directive('assign', { agent: 'fake', prompt: 'slow' }))
  await page.waitFor(`[...document.querySelectorAll('[data-testid="active-row"]')].some((r) => r.textContent.includes("from ${TITLE}"))`, 15000)
  const [child] = await activeChildrenOf(page, TITLE)
  const childId = child?.id ?? ''
  check('the assigned child is busy', child?.group === 'running', child)

  await sendInComposer(page, directive('send_message', { to: childId, message: 'second thing' }))
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.startsWith("tool send_message returned: Message"))', 20000)
  check('send_message was accepted for the busy child', true)

  await page.waitForSelector('[data-testid="panel-tab-messages"]', 15000)
  await page.click('[data-testid="panel-tab-messages"]')
  await page.waitForSelector('[data-testid="message-row"][data-state="queued"]', 15000)
  const queued = (await page.text('[data-testid="message-row"][data-state="queued"]')) ?? ''
  check('the message shows as queued with the receiver named', queued.includes('second thing') && queued.includes('Queued until Assignment: slow is idle'), queued)
  check('the tab chip counts the waiting message', ((await page.text('[data-testid="panel-tab-messages"]')) ?? '').endsWith('1'))
  await inBothThemes(context, 'queued')

  await page.waitFor('[...document.querySelectorAll("[data-testid=message-row]")].some((r) => r.textContent.includes("second thing") && r.dataset.state === "delivered")', 40000)
  check('the same message turns delivered when the child goes idle, without a reload', true)

  await page.goto(`${base}?theme=light#/sessions/${childId}`)
  await page.waitFor(`[...document.querySelectorAll('[data-testid="user-bubble"]')].some((b) => b.textContent.startsWith("Message from agent session") && b.textContent.endsWith("second thing"))`, 15000)
  check('the child received it as a prompt that says it came from an agent', true)
}

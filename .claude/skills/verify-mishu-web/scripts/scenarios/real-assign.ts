import { activeChildrenOf, directive, inBothThemes, sendInComposer, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const TITLE = `lead-assign-${String(Date.now() % 1_000_000)}`
const ANSWER = 'part 1 part 2 part 3 part 4 part 5 part 6 part 7 part 8 part 9 part 10'

export const run: Scenario = async (context) => {
  const { page, base, run: info, check } = context
  if (info.mode === 'mock') throw new Error('real-assign needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await startFakeSession({ page, base, run: info, message: TITLE })

  await sendInComposer(page, directive('assign', { agent: 'fake', prompt: 'slow' }))
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.startsWith("tool assign returned: Assigned to session"))', 20000)
  check('assign returned at once with the child session id', true)

  await page.waitFor(`[...document.querySelectorAll('[data-testid="active-row"]')].some((r) => r.textContent.includes("from ${TITLE}"))`, 15000)
  const [child] = await activeChildrenOf(page, TITLE)
  check('the running child is in the Active list under "running"', child?.group === 'running', child)
  check('the Active second line names the agent and the caller', child?.text.includes(`Fake agent, from ${TITLE}`) === true, child)
  await inBothThemes(context, 'active-running')

  await page.waitForSelector('[data-testid="panel-tab-tasks"]', 15000)
  await page.click('[data-testid="panel-tab-tasks"]')
  await page.waitForSelector('[data-testid="task-row"]')
  const running = (await page.text('[data-testid="task-row"]')) ?? ''
  check('Tasks shows the assignment as running', running.includes('Assignment: slow') && running.includes('assign') && running.includes('running'), running)

  await page.waitForSelector('[data-testid="panel-tab-messages"]', 15000)
  await page.click('[data-testid="panel-tab-messages"]')
  await page.waitForSelector('[data-testid="messages-view"]')
  check('Messages starts empty', (await page.count('[data-testid="message-row"]')) === 0)

  await page.waitForSelector('[data-testid="message-row"][data-state="delivered"]', 30000)
  check('the answer arrives as a delivered message without a reload', true)
  const message = (await page.text('[data-testid="message-row"]')) ?? ''
  check('the message names the sender and the receiver', message.includes('Assignment: slow') && message.includes(TITLE), message)
  check('the message carries the child answer', message.includes(ANSWER), message)
  const state = (await page.text('[data-testid="message-state"]')) ?? ''
  check('the state line says Delivered', state.startsWith('Delivered'), state)
  await page.waitFor(`[...document.querySelectorAll('[data-testid="user-bubble"]')].some((b) => b.textContent.startsWith("Result of a task you assigned"))`, 15000)
  check('the caller transcript shows the result prompt', true)

  await page.waitForSelector('[data-testid="panel-tab-tasks"]', 15000)
  await page.click('[data-testid="panel-tab-tasks"]')
  await page.waitFor('document.querySelector("[data-testid=task-row]")?.dataset.state === "done"', 15000)
  check('the Tasks row moved from running to done without a reload', true)

  await page.click('[data-testid="panel-tab-messages"]')
  await inBothThemes(context, 'messages')
}
